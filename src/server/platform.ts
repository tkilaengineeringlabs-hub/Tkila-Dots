import { reconcileProjectWrite } from './agent-runs/project-recovery.js';
import { DeveloperService } from './developer/service.js';
import { AgentRunner } from './agent-runs/runner.js';
import { lastValueFrom, toArray } from 'rxjs';
import { ConnectorRegistry } from './connectors/registry.js';
import { defaultEngineRegistry } from './engines/descriptors.js';
import { EngineRouter } from './engines/router.js';
import type { EngineRegistry } from './engines/contract.js';
import { codexAdapter } from './engines/codex.js';
import { openCodeAdapter } from './engines/opencode.js';
import { ComputerService } from './computer-service.js';
import { PageService } from './page-service.js';
import { randomUUID } from 'node:crypto';
import {
  CopilotKitIntelligence,
  CopilotRuntime,
  createCopilotHonoHandler,
  type CopilotHonoApp,
} from '@copilotkit/runtime/v2';
import { createSlackChannel } from './slack-channel.js';
export { slackIdentity } from './slack-channel.js';
import { Store } from './store.js';
import type { Task } from '../shared/types.js';
import type { AgentRun } from '../shared/agent-runs.js';
import { WorkspaceStore } from './workspace.js';
import { DotAgent } from './dot-agent.js';
import { runThreadTurn } from './headless.js';
import { setupStatus, type PlatformConfig } from './platform-config.js';
import { validateRuntimeScope } from './runtime-scope.js';
import { learningSelector } from './learning.js';
export class Platform {
  private channelStartupFailed = false;
  readonly developer: DeveloperService;
  readonly agentRunner: AgentRunner;
  readonly connectors: ConnectorRegistry;
  readonly engines: EngineRegistry;
  readonly engineRouter: EngineRouter;
  readonly pages: PageService;
  readonly computers: ComputerService;
  readonly intelligence?: CopilotKitIntelligence;
  readonly handler?: CopilotHonoApp;
  constructor(
    readonly store: Store,
    readonly workspace: WorkspaceStore,
    readonly config: PlatformConfig,
  ) {
    this.developer = new DeveloperService(workspace);
    this.connectors = new ConnectorRegistry(workspace, store, config);
    this.connectors.setDeveloper(this.developer);
    this.engines = defaultEngineRegistry(
      { codex: codexAdapter, opencode: openCodeAdapter },
      {
        env: process.env,
        resolveCredential: (reference) => this.engineCredential(reference),
        opencodePath: config.opencodePath,
        codexPath: config.codexPath,
      },
    );
    this.engineRouter = new EngineRouter({
      engines: this.engines,
      store: this.workspace.engines,
      getContext: async (connectionId, signal) => {
        const connection = this.workspace.engines.connection(connectionId);
        if (!connection) throw new Error('Engine connection not found.');
        if (!connection.enabled)
          throw new Error('Engine connection is disabled.');
        const credential = this.engineCredential(connection.credentialRef);
        if (connection.credentialRef && !credential)
          throw new Error('Engine connection credential is not available.');
        return {
          ownerId: this.workspace.ownerId,
          connection,
          credential,
          signal,
        };
      },
      onJobUpdate: async (jobId, patch) => {
        this.workspace.engines.updateJob(jobId, patch);
      },
      onAttemptUpdate: async (attemptId, patch) => {
        this.workspace.engines.updateAttempt(attemptId, patch);
      },
      onEvent: async (jobId, event, attemptId) => {
        this.workspace.engines.addEvent(jobId, event, attemptId ?? null);
      },
      onCheckpoint: async (
        jobId,
        attemptId,
        payload,
        summary,
        safeToResume,
      ) => {
        this.workspace.engines.addCheckpoint(jobId, attemptId, {
          payload,
          summary,
          safeToResume,
        });
      },
    });
    const secrets = Object.entries(config)
      .filter(([key]) => /key|secret|token/i.test(key))
      .map(([, value]) => (typeof value === 'string' ? value : ''));
    workspace.runs.configure(this.connectors.google.vault);
    workspace.runs.protectSecrets(secrets);
    workspace.engines.configure(this.connectors.google.vault);
    workspace.engines.protectSecrets(secrets);
    for (const key of ['maxIterations', 'maxToolCalls', 'timeoutMs'] as const) {
      const value = config.agentRunLimits?.[key];
      if (value !== undefined && Number.isSafeInteger(value) && value > 0)
        workspace.runs.limits[key] = value;
    }
    this.connectors.recoverRunApprovals();
    for (const task of store
      .tasks()
      .filter(
        (task) =>
          task.phase === 'waiting_approval' &&
          !task.approvalAction?.connectorApprovalId,
      )) {
      const run = workspace.runs.byTask(task.id);
      if (run?.status !== 'recovery_required') continue;
      try {
        for (const call of workspace.runs.pendingEffects(run.id, true)) {
          const matches = task.approvalAction
            ? workspace.runs.matchesCall(
                run.id,
                call.callId,
                task.approvalAction.tool,
                task.approvalAction.input,
              )
            : call.tool === 'request_task_approval' &&
              call.args?.question === task.approval;
          if (!matches) continue;
          workspace.runs.result(
            run.id,
            call.callId,
            {
              status: 'waiting_approval',
              question: task.approval,
              executed: false,
            },
            true,
          );
          const messages = workspace.runs.restore(run.id);
          if (messages) workspace.runs.save(run.id, messages);
          break;
        }
      } catch {
        // Locked or incomplete evidence must not prevent backend startup.
        workspace.runs.set(run.id, 'recovery_required', 'checkpoint_invalid');
      }
    }
    workspace.runs.recoverPending();
    for (const task of store.tasks()) {
      const run =
        workspace.runs.byTask(task.id) ??
        (['queued', 'running', 'paused'].includes(task.status)
          ? this.ensureTaskRun(task)
          : undefined);
      if (run) {
        if (
          task.status === 'running' &&
          !workspace.runs.messages(run.id) &&
          run.status === 'queued'
        )
          workspace.runs.set(run.id, 'recovery_required', 'missing_checkpoint');
        store.recoverAgentTask(task, workspace.runs.get(run.id)!);
      }
    }
    this.agentRunner = new AgentRunner(
      workspace,
      store,
      this.connectors,
      (run, signal) => this.executeRun(run, signal),
      (run, pending) =>
        reconcileProjectWrite(workspace, this.developer, run, pending),
    );
    this.computers = new ComputerService(
      workspace,
      config,
      () => store.settings().paused,
    );
    for (const id of workspace.pendingDeletedDotIds()) {
      store.identifyDotTasks(id, workspace.dotTaskIds(id));
      store.deleteDotWork(id);
      for (const run of workspace.runs.list().filter((run) => run.dotId === id))
        workspace.runs.set(run.id, 'cancelled');
      for (const row of workspace.connectors.listApprovals(id))
        workspace.connectors.invalidateApproval(String(row.id));
      if (
        !this.computers.configured &&
        !workspace.projects.sandboxes(id).length
      )
        workspace.deleteDotData(id);
    }
    this.pages = new PageService(workspace, () => {
      this.requireReady();
      return this.intelligence!;
    });
    if (!config.intelligenceKey) return;
    this.intelligence = new CopilotKitIntelligence({
      apiKey: config.intelligenceKey,
      apiUrl: config.intelligenceApiUrl,
      wsUrl: config.intelligenceWsUrl,
      getLearningContainerId: learningSelector(
        workspace,
        config.slackDotId ?? workspace.dots()[0]?.id,
      ),
    });
    const channels = [];
    if (
      config.slackChannel &&
      config.slackTeam &&
      config.slackUsers.length &&
      workspace.dots().length &&
      !(
        config.slackDotId &&
        workspace.deletedDotIds().includes(config.slackDotId)
      )
    ) {
      const dotId = config.slackDotId ?? workspace.dots()[0]?.id;
      if (!dotId || !workspace.dot(dotId))
        throw new Error('SLACK_DOT_ID does not identify an existing Dot.');
      const slack = createSlackChannel({
        name: config.slackChannel,
        config,
        ownerId: workspace.ownerId,
        paused: () => store.settings().paused,
        agent: () =>
          new DotAgent(store, workspace, config, dotId, true, this.connectors),
      });
      channels.push(slack);
    }
    const runtime = new CopilotRuntime({
      intelligence: this.intelligence,
      identifyUser: async () => ({
        id: workspace.ownerId,
        name: 'OpenDots owner',
      }),
      agents: async () =>
        Object.fromEntries(
          workspace
            .dots()
            .map((dot) => [
              dot.id,
              new DotAgent(
                store,
                workspace,
                config,
                dot.id,
                false,
                this.connectors,
              ),
            ]),
        ),
      channels,
      generateThreadNames: true,
    });
    this.handler = createCopilotHonoHandler({
      runtime,
      basePath: '/api/copilotkit',
      cors: { origin: [] },
    });
  }
  /** Resolves engine credential references without exposing their values. */
  engineCredential(reference: string | null): string | null {
    if (!reference || !reference.startsWith('env:')) return null;
    const name = reference.slice(4);
    const configured: Record<string, string | undefined> = {
      DEEPSEEK_API_KEY: this.config.deepseekApiKey,
      JULES_API_KEY: this.config.julesApiKey,
      NVIDIA_API_KEY: this.config.nvidiaApiKey,
      OPENAI_API_KEY: this.config.apiKey,
    };
    return configured[name] ?? process.env[name] ?? null;
  }

  /** Queue identity is shared by Tasks, Routines and the original DotAgent. */
  ensureTaskRun(task: Task) {
    if (
      task.kind !== 'dot' ||
      !task.dotId ||
      !task.threadId ||
      !this.workspace.dot(task.dotId)
    )
      return;
    this.workspace.requireThread(task.threadId, task.dotId);
    return this.workspace.runs.ensure({
      dotId: task.dotId,
      threadId: task.threadId,
      taskId: task.id,
      routineId: task.routineId ?? null,
      sourceType: task.routineId ? 'routine' : 'task',
      sourceId: task.id,
      objective: task.prompt,
    });
  }
  private async executeRun(
    run: AgentRun,
    signal: AbortSignal,
    prompt = run.objective,
  ) {
    signal.throwIfAborted();
    const agent = new DotAgent(
      this.store,
      this.workspace,
      this.config,
      run.dotId,
      false,
      this.connectors,
      run.id,
    );
    const stop = () => agent.abortRun();
    signal.addEventListener('abort', stop, { once: true });
    try {
      const events = await lastValueFrom(
        agent
          .run({
            threadId: run.threadId,
            runId: run.id,
            state: {},
            context: [],
            tools: [],
            forwardedProps: {},
            messages: [{ id: run.sourceId, role: 'user', content: prompt }],
          })
          .pipe(toArray()),
      );
      const current = this.workspace.runs.get(run.id)!;
      if (
        events.some((e) => e.type === 'RUN_ERROR') &&
        ['queued', 'running'].includes(current.status)
      )
        this.workspace.runs.set(run.id, 'failed', 'model_failed');
    } finally {
      signal.removeEventListener('abort', stop);
    }
  }
  setup() {
    return setupStatus(
      this.config,
      this.handler?.channels?.status().overall ??
        (this.config.slackChannel ? 'setup_required' : 'not_configured'),
      this.channelStartupFailed,
    );
  }
  requireReady() {
    const missing = this.setup().missing;
    if (missing.length)
      throw new Error(
        `Setup required: ${missing.join(', ')}. Conversations require CopilotKit Intelligence.`,
      );
  }
  async start() {
    await this.developer.recover();
    for (const id of this.workspace.pendingDeletedDotIds()) {
      await this.computers.stopForDeletion(id);
      this.store.deleteDotWork(id);
      this.workspace.deleteDotData(id);
    }
    if (this.handler?.channels) {
      try {
        await this.handler.channels.ready({ timeoutMs: 15000 });
        this.channelStartupFailed = false;
      } catch (error) {
        this.channelStartupFailed = true;
        throw error;
      }
    }
  }
  async stop() {
    await this.handler?.channels?.stop();
  }
  async createConversation(dotId: string, title: string, taskOnly = false) {
    this.requireReady();
    if (!this.workspace.dot(dotId)) throw new Error('Dot not found.');
    const id = randomUUID();
    try {
      await this.intelligence!.createThread({
        threadId: id,
        userId: this.workspace.ownerId,
        agentId: dotId,
        name: title,
      });
    } catch {
      throw new Error(
        'Intelligence could not create this conversation. Check the runtime key and connection.',
      );
    }
    return this.workspace.bindThread(id, dotId, title, taskOnly);
  }
  async history(threadId: string): Promise<string> {
    this.requireReady();
    this.workspace.requireThread(threadId);
    const history = await this.intelligence!.getThreadMessages({
      threadId,
      userId: this.workspace.ownerId,
    });
    return history.messages
      .filter((message) => ['user', 'assistant'].includes(message.role))
      .slice(-12)
      .map(
        (message) =>
          `${message.role}: ${typeof message.content === 'string' ? message.content : ''}`,
      )
      .join('\n')
      .slice(-12000);
  }
  async handle(request: Request): Promise<Response> {
    if (!this.handler)
      return Response.json(
        { error: 'Setup required: INTELLIGENCE_API_KEY.' },
        { status: 503 },
      );
    let body: unknown;
    if (request.method !== 'GET' && request.method !== 'HEAD')
      body = await request
        .clone()
        .json()
        .catch(() => null);
    try {
      validateRuntimeScope(request, this.workspace, body);
    } catch (error) {
      return Response.json(
        {
          error:
            error instanceof Error
              ? error.message
              : 'Conversation scope denied.',
        },
        { status: 403 },
      );
    }
    return this.handler.fetch(request);
  }
  async turn(
    threadId: string,
    prompt: string,
    signal: AbortSignal,
    metadata?: Record<string, unknown>,
  ): Promise<string> {
    this.requireReady();
    const thread = this.workspace.requireThread(threadId);
    if (
      metadata?.opendotsSource === 'dot_task' &&
      typeof metadata.taskId === 'string'
    ) {
      const task = this.store.task(metadata.taskId);
      if (
        !task ||
        task.threadId !== threadId ||
        task.dotId !== thread.dotId ||
        task.status !== 'running'
      )
        throw Error('Task execution scope denied.');
      const run = this.ensureTaskRun(task)!;
      await this.executeRun(run, signal, prompt);
      const current = this.workspace.runs.get(run.id)!;
      if (current.status === 'completed') return current.result ?? '';
      if (['waiting_approval', 'waiting_tool'].includes(current.status))
        return '';
      throw Error('Agent run did not complete. Review its activity.');
    }
    return runThreadTurn(
      this.config.runtimeUrl,
      this.config.ownerToken
        ? { Authorization: `Bearer ${this.config.ownerToken}` }
        : {},
      thread.dotId,
      threadId,
      prompt,
      signal,
      metadata,
    );
  }
}
