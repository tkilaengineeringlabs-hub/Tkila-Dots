import { validateWriteContract } from '../developer/contract.js';
import { DeveloperService } from '../developer/service.js';
import { developerInputs, type DeveloperTool } from '../../shared/developer.js';
import { toolEffect } from '../../shared/tool-policy.js';
import { NotificationService } from '../approvals/notifications.js';
import { randomUUID } from 'node:crypto';
import { defineTool, type ToolDefinition } from '@copilotkit/runtime/v2';
import {
  connectorCatalog,
  type ConnectorHub,
  type ConnectorCapability,
  type ConnectorDefinition,
} from '../../shared/connectors.js';
import type { WorkspaceStore } from '../workspace.js';
import type { Store, Claim } from '../store.js';
import { hash, GoogleOAuth, type ConnectorConfig } from './oauth.js';
import {
  googleActions,
  type GoogleAction,
  type GoogleRequest,
} from './google.js';
interface ExecutionContext {
  requestId?: string;
  threadId?: string;
  dotId: string;
  claim?: Claim;
  taskId?: string;
  routineId?: string;
  signal: AbortSignal;
  check: () => void;
}
export interface ConnectorAdapter {
  definition: ConnectorDefinition;
  actions: GoogleAction[];
  configured: () => boolean;
  request: (
    accountId: string,
    context: ExecutionContext,
    authorize: () => void,
  ) => GoogleRequest;
}
export class ConnectorRegistry {
  private developer?: DeveloperService;
  setDeveloper(service: DeveloperService) {
    this.developer = service;
  }
  private projectService() {
    return (this.developer ??= new DeveloperService(this.workspace));
  }
  authorizeDeveloper(dotId: string, name: DeveloperTool, input: unknown) {
    return this.projectService().authorize(dotId, name, input, false, false);
  }
  developerRevision(dotId: string, input: unknown) {
    return this.projectService().revision(dotId, input);
  }
  async executeDeveloper(
    name: DeveloperTool,
    input: unknown,
    ctx: ExecutionContext,
  ) {
    ctx.check();
    ctx.signal.throwIfAborted();
    const service = this.projectService();
    const auth = service.authorize(
      ctx.dotId,
      name,
      input,
      !!ctx.claim?.routineId,
    );
    validateWriteContract(name, input);
    if (auth.mode !== 'APPROVAL_REQUIRED')
      return service.action(
        ctx.dotId,
        name,
        input,
        ctx.signal,
        ctx.check,
        false,
        !!ctx.claim?.routineId,
      );
    if (!this.google.vault.configured)
      throw Error('Project approvals require CONNECTOR_ENCRYPTION_KEY.');
    const id = randomUUID(),
      expiresAt = Date.now() + 86400000;
    const binding = {
      ownerId: this.workspace.ownerId,
      dotId: ctx.dotId,
      accountId: auth.project.id,
      capability: name,
      tool: name,
      expiresAt,
      taskId: ctx.claim?.id ?? null,
      routineId: ctx.claim?.routineId ?? null,
      connectorId: 'developer',
      threadId: ctx.threadId ?? null,
      policies: auth.project.policies,
      executionMode: auth.project.executionMode,
      routine: !!ctx.claim?.routineId,
    };
    const executionId = this.workspace.connectors.begin(
      ctx.dotId,
      name,
      ctx.claim?.id ?? null,
      ctx.claim?.routineId ?? null,
      id,
      'developer',
      auth.project.id,
    );
    this.workspace.connectors.approval({
      id,
      ...binding,
      effect: toolEffect(name),
      input: this.google.vault.seal(
        {
          version: 2,
          binding,
          input,
          preview: { after: input as Record<string, unknown> },
        },
        `approval:${this.workspace.ownerId}:${id}`,
      ),
      accountName: auth.project.name,
      status: 'pending',
      createdAt: Date.now(),
      executionId,
    });
    const row = this.workspace.connectors.getApproval(id)!;
    this.notifications.notifyApprovalRequested(row);
    this.workspace.connectors.finish(
      executionId,
      'waiting_approval',
      'Project action awaiting owner approval.',
    );
    if (ctx.claim)
      this.store.waitForApproval(ctx.claim, `Project approval ${id}`, {
        tool: name,
        input,
        effect: toolEffect(name),
        connectorApprovalId: id,
        accountName: auth.project.name,
      });
    return { status: 'waiting_approval', approvalId: id, executed: false };
  }
  async stopDot(dotId: string) {
    await this.projectService().cancelDot(dotId);
    for (const active of this.active.values())
      if (active.dotId === dotId) active.controller.abort();
    for (const row of this.workspace.connectors.listApprovals(dotId))
      this.workspace.connectors.invalidateApproval(String(row.id));
    const promises = this.workspace.connectors
      .listApprovals(dotId)
      .map((row) => this.approvalRuns.get(String(row.id)))
      .filter(Boolean);
    await Promise.allSettled(promises);
  }
  readonly google: GoogleOAuth;
  readonly notifications: NotificationService;
  private approvalRuns = new Map<string, Promise<unknown>>();
  private adapters = new Map<string, ConnectorAdapter>();
  private active = new Map<
    string,
    {
      accountId: string;
      dotId: string;
      capability: string;
      controller: AbortController;
    }
  >();
  constructor(
    readonly workspace: WorkspaceStore,
    readonly store: Store,
    config: ConnectorConfig,
  ) {
    this.notifications = new NotificationService(store);
    this.google = new GoogleOAuth(workspace.connectors, config);
    this.register({
      definition: connectorCatalog[0],
      actions: googleActions,
      configured: () => this.google.configured,
      request: (accountId, ctx, authorize) =>
        this.googleRequest(accountId, ctx, authorize),
    });
    if (this.google.vault.configured)
      for (const row of workspace.connectors.listApprovals(
        undefined,
        undefined,
        100000,
      )) {
        if (!row.input || row.conversationId) continue;
        try {
          const proposal = this.openProposal(row);
          workspace.connectors.migrateApprovalMetadata(
            String(row.id),
            typeof proposal.binding?.threadId === 'string'
              ? proposal.binding.threadId
              : null,
            String(
              workspace.connectors.account(String(row.accountId))
                ?.displayName ?? '',
            ),
          );
        } catch {
          /* Historic canceled/legacy records remain readable as metadata, never executable. */
        }
      }
    for (const row of workspace.connectors.settledTaskApprovals()) {
      const task = store.task(String(row.taskId));
      if (
        task?.phase !== 'waiting_approval' ||
        task.approvalAction?.connectorApprovalId !== row.id ||
        !workspace.dot(String(row.dotId))
      )
        continue;
      if (row.status === 'completed' && row.result) store.approve(task.id);
      else if (row.status === 'rejected') store.rejectApproval(task.id);
      else
        store.failApproval(
          task.id,
          'Connector execution interrupted or failed; automatic replay is blocked.',
        );
    }
    // Repair notification delivery after a crash between persisting the outcome
    // and notifying. Existing source uniqueness makes this idempotent.
    for (const row of workspace.connectors.listApprovals()) {
      if (row.status === 'pending')
        this.notifications.notifyApprovalRequested(row);
      else if (
        ['completed', 'failed', 'rejected', 'expired'].includes(
          String(row.status),
        )
      )
        this.notifications.publish(
          row,
          `approval_${row.status}` as import('../approvals/notifications.js').ApprovalNotification['kind'],
        );
    }
  }
  register(adapter: ConnectorAdapter) {
    if (this.adapters.has(adapter.definition.id))
      throw Error('Connector already registered.');
    this.adapters.set(adapter.definition.id, adapter);
  }
  private locate(capability: string) {
    for (const adapter of this.adapters.values()) {
      const action = adapter.actions.find(
        (a) => a.definition.id === capability,
      );
      if (action) return { adapter, action };
    }
    throw Error('Connector capability not found.');
  }
  capabilityForTool(name: string) {
    for (const adapter of this.adapters.values()) {
      const action = adapter.actions.find((a) => a.definition.tool === name);
      if (action) return action.definition.id;
    }
    return undefined;
  }
  validatePermission(accountId: string, capability: string) {
    const { adapter } = this.locate(capability);
    const account = this.workspace.connectors.account(accountId);
    if (!account || account.provider !== adapter.definition.id)
      throw Error('Connected account not found.');
  }
  authorize(dotId: string, capability: string, accountId?: string) {
    const { adapter, action } = this.locate(capability);
    const p = this.workspace.connectors.permission(dotId, capability);
    const account = p
      ? this.workspace.connectors.account(p.accountId)
      : undefined;
    if (
      !this.workspace.dot(dotId) ||
      !p?.enabled ||
      !account ||
      account.provider !== adapter.definition.id ||
      !adapter.configured() ||
      account.status !== 'CONNECTED' ||
      (accountId && p.accountId !== accountId)
    )
      throw Error('Connector tool permission denied.');
    const scopes = JSON.parse(String(account.scopes)) as string[];
    if (!action.definition.scopes.some((scope) => scopes.includes(scope)))
      throw Error('Google authorization is missing a required scope.');
    return { permission: p, account, action, adapter };
  }
  toolsFor(ctx: ExecutionContext): ToolDefinition[] {
    const tools: ToolDefinition[] = [];
    ctx = { ...ctx, requestId: ctx.requestId ?? randomUUID() };
    for (const adapter of this.adapters.values())
      for (const action of adapter.actions) {
        try {
          this.authorize(ctx.dotId, action.definition.id);
        } catch {
          continue;
        }
        tools.push(
          defineTool({
            name: action.definition.tool,
            description: action.description,
            parameters: action.parameters,
            execute: async (input: unknown) =>
              this.execute(action.definition.id, input, ctx),
          }),
        );
      }
    return tools;
  }
  needsApproval(cap: ConnectorCapability, mode: string, routine: boolean) {
    return (
      cap.requiresApproval === true ||
      mode === 'always' ||
      (mode === 'sensitive' && cap.effect !== 'read') ||
      (routine && cap.effect === 'external')
    );
  }
  private async execute(
    capability: string,
    input: unknown,
    ctx: ExecutionContext,
    approved?: {
      id: string;
      accountId: string;
      guard?: unknown;
      expiresAt: number;
    },
  ) {
    ctx.check();
    ctx.signal.throwIfAborted();
    const { action, permission } = this.authorize(
      ctx.dotId,
      capability,
      approved?.accountId,
    );
    const parsed = action.parameters.parse(input);
    const executionId = this.workspace.connectors.begin(
      ctx.dotId,
      capability,
      ctx.claim?.id ?? ctx.taskId ?? null,
      ctx.claim?.routineId ?? ctx.routineId ?? null,
      approved?.id ?? null,
      this.locate(capability).adapter.definition.id,
      permission.accountId,
    );
    let invocationId: string | undefined;
    try {
      if (
        !approved &&
        this.needsApproval(
          action.definition,
          permission.approvalMode,
          !!ctx.claim?.routineId,
        )
      ) {
        const adapter = this.locate(capability).adapter;
        const request = adapter.request(permission.accountId, ctx, () => {
          ctx.check();
          ctx.signal.throwIfAborted();
          this.authorize(ctx.dotId, capability, permission.accountId);
        });
        const prepared = action.prepare
          ? await action.prepare(parsed, request)
          : {
              input: parsed,
              guard: undefined,
              preview: { after: parsed as Record<string, unknown> },
            };
        const same = this.workspace.connectors
          .approvals(ctx.dotId)
          .find((row) => {
            if (
              Number(row.expiresAt) <= Date.now() ||
              row.accountId !== permission.accountId ||
              row.capability !== capability ||
              row.taskId !== (ctx.claim?.id ?? null)
            )
              return false;
            const previous = this.openProposal(row);
            return (
              previous.binding?.threadId === (ctx.threadId ?? null) &&
              JSON.stringify(previous.input) ===
                JSON.stringify(prepared.input) &&
              JSON.stringify(previous.guard) === JSON.stringify(prepared.guard)
            );
          });
        if (same) {
          this.workspace.connectors.linkApproval(executionId, String(same.id));
          this.workspace.connectors.finish(
            executionId,
            'waiting_approval',
            'Existing exact proposal awaits approval; no action executed.',
          );
          return {
            status: 'waiting_approval',
            approvalId: same.id,
            executed: false,
          };
        }
        const id = randomUUID(),
          createdAt = Date.now(),
          expiresAt = createdAt + 86400000;
        const binding = {
          ownerId: this.workspace.ownerId,
          connectorId: adapter.definition.id,
          dotId: ctx.dotId,
          accountId: permission.accountId,
          capability,
          approvalMode: permission.approvalMode,
          tool: action.definition.tool,
          threadId: ctx.threadId ?? null,
          expiresAt,
          taskId: ctx.claim?.id ?? null,
          routineId: ctx.claim?.routineId ?? null,
        };
        this.workspace.connectors.approval({
          id,
          ...binding,
          effect: action.definition.effect,
          input: this.google.vault.seal(
            { version: 2, binding, ...prepared },
            `approval:${this.workspace.ownerId}:${id}`,
          ),
          accountName: String(
            this.authorize(ctx.dotId, capability).account.displayName,
          ),
          connectorId: adapter.definition.id,
          status: 'pending',
          createdAt,
          executionId,
        });
        this.notifications.notifyApprovalRequested(
          this.workspace.connectors.getApproval(id)!,
        );
        this.workspace.connectors.linkApproval(executionId, id);
        this.workspace.connectors.finish(
          executionId,
          'waiting_approval',
          'Approval required; no action executed.',
        );
        if (ctx.claim)
          this.store.waitForApproval(ctx.claim, `Connector approval ${id}`, {
            tool: action.definition.tool,
            input: prepared.input,
            effect: action.definition.effect,
            connectorApprovalId: id,
            preview: prepared.preview,
            accountName: String(
              this.authorize(ctx.dotId, capability).account.displayName,
            ),
          });
        return {
          status: 'waiting_approval',
          approvalId: id,
          executed: false,
          instruction:
            'No action occurred. Owner must review the exact pending action in the approval UI. Stop this task while approval is pending.',
        };
      }
      const authorize = () => {
        if (
          approved &&
          (approved.expiresAt <= Date.now() ||
            this.workspace.connectors.getApproval(approved.id)?.status !==
              'executing')
        )
          throw Error('Connector approval expired; request a new proposal.');
        ctx.check();
        ctx.signal.throwIfAborted();
        const current = this.authorize(
          ctx.dotId,
          capability,
          permission.accountId,
        );
        if (current.permission.approvalMode !== permission.approvalMode)
          throw Error('Connector permissions changed during execution.');
      };
      authorize();
      invocationId =
        action.definition.effect === 'read'
          ? undefined
          : hash(
              `${this.workspace.ownerId}:${ctx.dotId}:${ctx.claim?.id ?? approved?.id ?? ctx.requestId}:${permission.accountId}:${capability}:${JSON.stringify(parsed)}`,
            );
      if (
        invocationId &&
        !this.workspace.connectors.reserveInvocation(invocationId)
      ) {
        const previous = this.workspace.connectors.invocation(invocationId);
        if (previous?.status === 'completed' && previous.result) {
          const result = this.google.vault.open(
            String(previous.result),
            `invocation:${this.workspace.ownerId}:${invocationId}`,
          );
          this.workspace.connectors.finish(
            executionId,
            'completed',
            'Previously completed action; not executed again.',
          );
          return result;
        }
        throw Error(
          'Connector action may have executed; automatic replay is blocked.',
        );
      }
      const { adapter } = this.locate(capability);
      const request = adapter.request(permission.accountId, ctx, authorize);
      const data =
        approved && action.runApproved
          ? await action.runApproved(parsed, approved.guard, request)
          : await action.run(parsed, request);
      authorize();
      const summary = this.summary(capability, data);
      this.workspace.connectors.finish(executionId, 'completed', summary);
      if (ctx.claim)
        this.store.event(
          ctx.claim.id,
          ctx.claim.lease,
          `Connector: ${capability} — ${summary}`,
        );
      const result = {
        status: 'completed',
        capability,
        evidence: data,
        untrusted: true,
      };
      if (invocationId)
        this.workspace.connectors.completeInvocation(
          invocationId,
          this.google.vault.seal(
            result,
            `invocation:${this.workspace.ownerId}:${invocationId}`,
          ),
        );
      return result;
    } catch (error) {
      if (invocationId)
        this.workspace.connectors.interruptInvocation(invocationId);
      const message =
        error instanceof Error &&
        /^(Google |Connector |Connected |Tool input|Drive file)/.test(
          error.message,
        )
          ? error.message
          : 'Connector execution failed.';
      this.workspace.connectors.finish(executionId, 'failed', message);
      if (ctx.claim && this.store.owns(ctx.claim))
        this.store.event(ctx.claim.id, ctx.claim.lease, message);
      // eslint-disable-next-line preserve-caught-error -- Raw provider causes may contain private data or tokens.
      throw Error(message);
    }
  }
  private summary(capability: string, data: unknown) {
    const value = data as Record<string, unknown>;
    const count = Array.isArray(value.messages)
      ? value.messages.length
      : Array.isArray(value.items)
        ? value.items.length
        : Array.isArray(value.files)
          ? value.files.length
          : undefined;
    const id = value.messageId ?? value.eventId ?? value.draftId ?? value.id;
    return `${capability}: completed${count !== undefined ? `; items=${count}` : ''}${typeof id === 'string' ? `; id=${id.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 150)}` : ''}`;
  }
  private googleRequest(
    accountId: string,
    ctx: ExecutionContext,
    authorize: () => void,
  ): GoogleRequest {
    return async (path, init = {}, service = 'gmail', text = false) => {
      authorize();
      const controller = new AbortController(),
        key = randomUUID();
      this.active.set(key, {
        accountId,
        dotId: ctx.dotId,
        capability: '',
        controller,
      });
      const watcher = setInterval(() => {
        try {
          authorize();
        } catch {
          controller.abort();
        }
      }, 100);
      try {
        const token = await this.google.accessToken(accountId);
        authorize();
        const base = {
          gmail: 'https://gmail.googleapis.com/gmail/v1',
          calendar: 'https://www.googleapis.com/calendar/v3',
          drive: 'https://www.googleapis.com/drive/v3',
        }[service];
        const request = (token: string) =>
          fetch(base + path, {
            ...init,
            headers: {
              ...Object.fromEntries(new Headers(init.headers)),
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            redirect: 'error',
            signal: AbortSignal.any([
              ctx.signal,
              controller.signal,
              AbortSignal.timeout(20000),
            ]),
          });
        let response = await request(token);
        if (response.status === 401) {
          const refreshed = await this.google.forceRefresh(accountId);
          authorize();
          response = await request(refreshed);
        }
        if (!response.ok) {
          if (response.status === 412 && service === 'calendar')
            throw Error(
              'Google event changed after proposal; request a new approval.',
            );
          if (response.status === 401) {
            this.workspace.connectors.reauth(accountId);
            throw Error('Google needs to be reconnected.');
          }
          throw Error(`Google request failed (HTTP ${response.status}).`);
        }
        if (Number(response.headers.get('content-length') ?? 0) > 2000000)
          throw Error('Google response exceeds the size limit.');
        const reader = response.body?.getReader();
        let bytes = 0;
        const chunks: Uint8Array[] = [];
        if (reader)
          while (true) {
            const result = await reader.read();
            if (result.done) break;
            bytes += result.value.length;
            if (bytes > 2000000) {
              await reader.cancel();
              throw Error('Google response exceeds the size limit.');
            }
            chunks.push(result.value);
          }
        authorize();
        const raw = Buffer.concat(chunks).toString('utf8');
        return text
          ? raw
          : response.status === 204
            ? { deleted: true }
            : JSON.parse(raw);
      } catch (error) {
        if (error instanceof Error && error.message.startsWith('Google '))
          throw error;
        // eslint-disable-next-line preserve-caught-error -- Never propagate raw provider responses into runtime logs.
        throw Error('Google connection failed.');
      } finally {
        clearInterval(watcher);
        this.active.delete(key);
      }
    };
  }
  async disconnect(id: string) {
    for (const active of this.active.values())
      if (active.accountId === id) active.controller.abort();
    const requests = this.workspace.connectors
      .listApprovals()
      .filter(
        (row) =>
          row.accountId === id &&
          ['pending', 'approved'].includes(String(row.status)),
      );
    const result = await this.google.disconnect(id);
    for (const row of requests) {
      this.notifications.publish(row, 'approval_rejected');
      if (row.taskId) this.store.rejectApproval(String(row.taskId));
    }
    return result;
  }
  hub(dotId: string): ConnectorHub {
    return {
      providers: [
        ...connectorCatalog.filter((d) => !this.adapters.has(d.id)),
        ...Array.from(this.adapters.values()).map((a) => a.definition),
      ].map((definition) => ({
        ...definition,
        status:
          definition.authType === 'unavailable'
            ? 'COMING_SOON'
            : this.adapters.get(definition.id)?.configured()
              ? 'AVAILABLE'
              : 'NOT_CONFIGURED',
      })),
      accounts: this.workspace.connectors.accounts(),
      permissions: this.workspace.connectors.permissions(dotId),
      approvals: this.listRequests(dotId),
      executions: this.workspace.connectors.executions(dotId),
    };
  }
  private openProposal(row: Record<string, unknown>) {
    const value = this.google.vault.open(
      String(row.input),
      `approval:${this.workspace.ownerId}:${row.id}`,
    ) as {
      version?: number;
      binding?: Record<string, unknown>;
      input: unknown;
      guard?: unknown;
      preview?: import('../../shared/connectors.js').ActionPreview;
    };
    if (![1, 2].includes(value.version ?? 0) || !value.binding)
      throw Error('Connector legacy approval requires a new proposal.');
    for (const key of [
      'dotId',
      'accountId',
      'capability',
      'tool',
      'expiresAt',
      'taskId',
      'routineId',
    ])
      if (value.binding[key] !== row[key])
        throw Error('Connector approval arguments or identity changed.');
    if (
      value.version === 2 &&
      (value.binding.ownerId !== row.ownerId ||
        value.binding.connectorId !== row.connectorId ||
        value.binding.threadId !== row.conversationId)
    )
      throw Error('Connector approval arguments or identity changed.');
    if (
      row.connectorId !== 'developer' &&
      row.connectorId !==
        this.locate(String(row.capability)).adapter.definition.id
    )
      throw Error('Connector approval arguments or identity changed.');
    return value;
  }
  chatResult(id: string, dotId: string, threadId: string) {
    const row = this.workspace.connectors.getApproval(id);
    if (
      !row ||
      row.status !== 'completed' ||
      row.dotId !== dotId ||
      row.taskId ||
      !row.result
    )
      throw Error('Connector action has no completed evidence for this chat.');
    const proposal = this.openProposal(row);
    if (proposal.binding?.threadId !== threadId)
      throw Error('Connector action belongs to another conversation.');
    return this.google.vault.open(
      String(row.result),
      `approval-result:${this.workspace.ownerId}:${id}`,
    );
  }
  taskResults(taskId: string) {
    return this.workspace.connectors.completedForTask(taskId).map((row) => ({
      approvalId: row.id,
      tool: row.tool,
      result: this.google.vault.open(
        String(row.result),
        `approval-result:${this.workspace.ownerId}:${row.id}`,
      ),
    }));
  }
  requireOwner(ownerId: string) {
    if (ownerId !== this.workspace.ownerId)
      throw Error('Approval owner access denied.');
  }
  private describeRequest(
    row: Record<string, unknown>,
  ): import('../../shared/connectors.js').ApprovalRequest {
    let proposal: ReturnType<typeof this.openProposal> | undefined;
    try {
      if (row.input && this.google.vault.configured)
        proposal = this.openProposal(row);
    } catch {
      /* Display safe metadata for legacy/disconnected history; such inputs cannot execute. */
    }
    let result:
      { status?: string; evidence?: Record<string, unknown> } | undefined;
    if (
      row.status === 'completed' &&
      row.result &&
      this.google.vault.configured
    )
      try {
        result = this.google.vault.open(
          String(row.result),
          `approval-result:${this.workspace.ownerId}:${row.id}`,
        );
      } catch {
        /* Unavailable evidence never yields a verified-success receipt. */
      }
    const nullable = (key: string) =>
      row[key] == null ? null : Number(row[key]);
    const transitions: import('../../shared/connectors.js').ApprovalRequest['transitions'] =
      [{ status: 'pending', at: Number(row.createdAt) }];
    for (const [status, key] of [
      ['approved', 'approvedAt'],
      ['executing', 'executionStartedAt'],
      ['completed', 'completedAt'],
      ['failed', 'failedAt'],
      ['rejected', 'rejectedAt'],
      ['expired', 'expiredAt'],
    ] as const)
      if (row[key]) transitions.push({ status, at: Number(row[key]) });
    const evidence =
      result?.status === 'completed' ? result.evidence : undefined;
    return {
      id: String(row.id),
      dotId: String(row.dotId),
      tool: String(row.tool),
      capability: String(row.capability),
      effect: row.effect as 'read',
      connectorId: String(row.connectorId),
      accountId: String(row.accountId),
      accountName: String(
        row.accountName ??
          this.workspace.connectors.account(String(row.accountId))
            ?.displayName ??
          '',
      ),
      input: proposal?.input ?? null,
      inputSummary: `${row.tool} · ${row.effect}`,
      preview: proposal?.preview,
      status: row.status as import('../../shared/connectors.js').ApprovalStatus,
      createdAt: Number(row.createdAt),
      expiresAt: Number(row.expiresAt),
      conversationId: row.conversationId ? String(row.conversationId) : null,
      threadId: row.conversationId ? String(row.conversationId) : null,
      taskId: row.taskId ? String(row.taskId) : null,
      routineId: row.routineId ? String(row.routineId) : null,
      approvedAt: nullable('approvedAt'),
      rejectedAt: nullable('rejectedAt'),
      executionStartedAt: nullable('executionStartedAt'),
      completedAt: nullable('completedAt'),
      failedAt: nullable('failedAt'),
      expiredAt: nullable('expiredAt'),
      resultSummary: row.resultSummary ? String(row.resultSummary) : null,
      errorSummary: row.errorSummary ? String(row.errorSummary) : null,
      transitions,
      ...(evidence
        ? {
            confirmation: {
              provider: String(row.connectorId),
              before: (evidence.before ?? proposal?.preview?.before) as
                Record<string, unknown> | undefined,
              after: (evidence.after ?? proposal?.preview?.after) as
                Record<string, unknown> | undefined,
              evidence,
            },
          }
        : {}),
    };
  }
  request(id: string, ownerId = this.workspace.ownerId) {
    this.requireOwner(ownerId);
    this.expireApprovals();
    const row = this.workspace.connectors.getApproval(id);
    if (!row) throw Error('Approval request not found.');
    return this.describeRequest(row);
  }
  listRequests(
    dotId?: string,
    conversationId?: string,
    ownerId = this.workspace.ownerId,
  ) {
    this.requireOwner(ownerId);
    this.expireApprovals();
    return this.workspace.connectors
      .listApprovals(dotId, conversationId)
      .map((row) => this.describeRequest(row));
  }
  expireApprovals() {
    for (const row of this.workspace.connectors.expireApprovals()) {
      this.notifications.publish(row, 'approval_expired');
      if (row.taskId)
        this.store.failApproval(
          String(row.taskId),
          'Connector approval expired; request a new proposal.',
        );
      this.workspace.connectors.finish(
        String(row.executionId),
        'rejected',
        'Approval expired; no action executed.',
      );
    }
  }
  /** Reattach a durable proposal/result lost between tool return and checkpoint. */
  recoverRunApprovals() {
    for (const run of this.workspace.runs
      .list()
      .filter((run) => run.status === 'recovery_required')) {
      try {
        for (const pending of this.workspace.runs.pendingEffects(run.id)) {
          const rows = this.workspace.connectors.listApprovals(
            run.dotId,
            run.threadId,
            100000,
          );
          const row = rows.find((row) => {
            if (
              (row.taskId ?? null) !== run.taskId ||
              row.tool !== pending.tool ||
              !['pending', 'approved', 'completed'].includes(String(row.status))
            )
              return false;
            try {
              return this.workspace.runs.matchesCall(
                run.id,
                pending.callId,
                pending.tool,
                this.openProposal(row).input,
              );
            } catch {
              return false;
            }
          });
          if (!row) continue;
          const approval = this.request(String(row.id));
          // Proposal persistence and Task pause use separate store connections.
          // Repair a crash between those boundaries using the original lease.
          const task = run.taskId ? this.store.task(run.taskId) : undefined;
          if (
            ['pending', 'approved'].includes(approval.status) &&
            task?.dotId === run.dotId &&
            task.status === 'running' &&
            task.lease
          )
            this.store.waitForApproval(
              { ...task, lease: task.lease },
              `Recovered approval ${approval.id}`,
              {
                tool: pending.tool,
                input: this.openProposal(row).input,
                effect: toolEffect(pending.tool),
                connectorApprovalId: approval.id,
                accountName: String(row.accountName ?? ''),
              },
            );
          const output =
            approval.status === 'completed' && approval.confirmation
              ? {
                  status: 'completed',
                  capability: approval.capability,
                  evidence: approval.confirmation.evidence,
                  untrusted: true,
                }
              : {
                  status: 'waiting_approval',
                  approvalId: approval.id,
                  executed: false,
                };
          this.workspace.runs.result(run.id, pending.callId, output, true);
          const messages = this.workspace.runs.restore(run.id);
          if (messages) this.workspace.runs.save(run.id, messages);
          if (output.status === 'waiting_approval') break;
        }
      } catch {
        /* Fail closed; recovery remains explicit, with no provider action. */
      }
    }
  }
  maintainApprovals() {
    this.expireApprovals();
    if (this.store.settings().paused) return;
    for (const row of this.workspace.connectors.approvedRequests())
      void this.runApproved(String(row.id)).catch(() => {});
  }
  private waitingTask(row: Record<string, unknown>) {
    if (!row.taskId) return;
    const task = this.store.task(String(row.taskId));
    if (
      !task ||
      task.dotId !== row.dotId ||
      task.phase !== 'waiting_approval' ||
      task.approvalAction?.connectorApprovalId !== row.id
    )
      throw Error('Connector approval does not match the waiting task.');
  }
  validateRunApproval(id: string, validatePath = true) {
    const row = this.workspace.connectors.getApproval(id);
    if (!row) throw Error('approval_access');
    const proposal = this.openProposal(row);
    if (row.connectorId === 'developer') {
      if (
        !Object.hasOwn(developerInputs, String(row.tool)) ||
        row.tool !== row.capability
      )
        throw Error('approval_scope');
      const auth = this.projectService().authorize(
        String(row.dotId),
        String(row.tool) as DeveloperTool,
        proposal.input,
        !!proposal.binding?.routine,
        validatePath,
      );
      if (
        auth.project.id !== row.accountId ||
        auth.project.executionMode !==
          (proposal.binding?.executionMode ?? 'DOCKER_SANDBOX') ||
        JSON.stringify(auth.project.policies) !==
          JSON.stringify(proposal.binding?.policies)
      )
        throw Error('approval_policy_changed');
      return { action: { definition: { tool: String(row.tool) } } };
    }
    const current = this.authorize(
      String(row.dotId),
      String(row.capability),
      String(row.accountId),
    );
    if (
      current.action.definition.tool !== row.tool ||
      (proposal.binding?.approvalMode !== undefined &&
        proposal.binding.approvalMode !== current.permission.approvalMode)
    )
      throw Error('approval_policy_changed');
    return current;
  }
  accept(id: string, ownerId = this.workspace.ownerId) {
    this.requireOwner(ownerId);
    const row = this.workspace.connectors.getApproval(id);
    if (!row || row.status !== 'pending')
      throw Error('Connector approval is no longer pending.');
    if (Number(row.expiresAt) <= Date.now()) {
      this.expireApprovals();
      throw Error('Connector approval expired; request a new proposal.');
    }
    this.waitingTask(row);
    if (this.store.settings().paused)
      throw Error('Connector workspace is paused.');
    const authorized = this.validateRunApproval(id);
    if (authorized.action.definition.tool !== row.tool)
      throw Error('Connector approval tool changed.');
    if (!this.workspace.connectors.claimApproval(id))
      throw Error('Connector approval is no longer pending.');
    return this.request(id, ownerId);
  }
  reject(id: string, ownerId = this.workspace.ownerId) {
    this.requireOwner(ownerId);
    const row = this.workspace.connectors.getApproval(id);
    if (!row || row.status !== 'pending')
      throw Error('Connector approval is no longer pending.');
    if (Number(row.expiresAt) <= Date.now()) {
      this.expireApprovals();
      throw Error('Connector approval expired; request a new proposal.');
    }
    this.waitingTask(row);
    // Atomic claim also serializes reject vs approve from different clients.
    if (!this.workspace.connectors.rejectPending(id))
      throw Error('Connector approval is no longer pending.');
    this.workspace.connectors.finish(
      String(row.executionId),
      'rejected',
      'Owner rejected the connector action.',
    );
    this.notifications.publish(row, 'approval_rejected');
    if (row.taskId) this.store.rejectApproval(String(row.taskId));
    return this.request(id, ownerId);
  }
  cancelRunApproval(id: string) {
    const linked = this.workspace.runs.forApproval(id),
      row = this.workspace.connectors.getApproval(id);
    if (
      !linked ||
      !['cancelled', 'failed'].includes(linked.status) ||
      !row ||
      !this.workspace.connectors.invalidateApproval(id)
    )
      return;
    this.workspace.connectors.finish(
      String(row.executionId),
      'rejected',
      'Agent run cancelled.',
    );
    this.notifications.publish(row, 'approval_rejected');
    if (row.taskId) {
      if (linked.status === 'failed')
        this.store.failApproval(
          String(row.taskId),
          'Agent run permissions or approval policy changed.',
        );
      else this.store.rejectApproval(String(row.taskId));
    }
  }
  runApproved(id: string): Promise<unknown> {
    const active = this.approvalRuns.get(id);
    if (active) return active;
    const promise = this.executeApproved(id).finally(() =>
      this.approvalRuns.delete(id),
    );
    this.approvalRuns.set(id, promise);
    return promise;
  }
  private async executeApprovedProject(
    row: Record<string, unknown>,
    input: unknown,
  ) {
    const controller = new AbortController(),
      key = randomUUID();
    this.active.set(key, {
      accountId: String(row.accountId),
      dotId: String(row.dotId),
      capability: String(row.capability),
      controller,
    });
    const check = () => {
      const linked = this.workspace.runs.forApproval(String(row.id));
      if (
        !this.workspace.dot(String(row.dotId)) ||
        this.store.settings().paused ||
        !linked ||
        linked.status !== 'waiting_approval' ||
        this.workspace.connectors.getApproval(String(row.id))?.status !==
          'executing'
      )
        throw Error('Project execution stopped.');
      this.validateRunApproval(String(row.id), false);
      controller.signal.throwIfAborted();
    };
    try {
      const evidence = await this.projectService().action(
        String(row.dotId),
        String(row.tool) as DeveloperTool,
        input,
        controller.signal,
        check,
        true,
        !!row.routineId,
      );
      check();
      return {
        status: 'completed',
        capability: String(row.capability),
        evidence,
        untrusted: true,
      };
    } finally {
      this.active.delete(key);
    }
  }
  private async executeApproved(id: string) {
    const row = this.workspace.connectors.getApproval(id);
    if (!row || !this.workspace.connectors.startApproval(id))
      throw Error('Connector approval is no longer approved.');
    const taskId = row.taskId ? String(row.taskId) : undefined;
    try {
      const linked = this.workspace.runs.forApproval(id);
      if (linked && ['cancelled', 'failed'].includes(linked.status))
        throw Error('Connector agent run stopped.');
      this.waitingTask(row);
      const proposal = this.openProposal(row);
      const current = this.validateRunApproval(id);
      if (current.action.definition.tool !== row.tool)
        throw Error('Connector approval tool changed.');
      const result =
        row.connectorId === 'developer'
          ? await this.executeApprovedProject(row, proposal.input)
          : await this.execute(
              String(row.capability),
              proposal.input,
              {
                dotId: String(row.dotId),
                taskId,
                routineId: row.routineId ? String(row.routineId) : undefined,
                signal: new AbortController().signal,
                check: () => {
                  const linked = this.workspace.runs.forApproval(id);
                  if (linked && ['cancelled', 'failed'].includes(linked.status))
                    throw Error('Connector agent run stopped.');
                  if (this.store.settings().paused)
                    throw Error('Connector workspace is paused.');
                  if (
                    taskId &&
                    this.store.task(taskId)?.phase !== 'waiting_approval'
                  )
                    throw Error(
                      'Connector task is no longer waiting for this action.',
                    );
                },
              },
              {
                id,
                accountId: String(row.accountId),
                guard: proposal.guard,
                expiresAt: Number(row.expiresAt),
              },
            );
      this.workspace.connectors.finishApproval(
        id,
        'completed',
        this.google.vault.seal(
          result,
          `approval-result:${this.workspace.ownerId}:${id}`,
        ),
        'Provider confirmed the action.',
      );
      this.workspace.connectors.finish(
        String(row.executionId),
        'completed',
        'Approved action completed; see the related connector execution.',
      );
      this.notifications.notifyApprovalCompleted(row);
      if (taskId) {
        this.store.event(
          taskId,
          null,
          `Connector: ${row.capability} — approved action verified.`,
        );
        this.store.approve(taskId);
      }
      return result;
    } catch (error) {
      const message =
        error instanceof Error &&
        /^(Google |Connector |Connected )/.test(error.message)
          ? error.message
          : 'Connector execution failed.';
      this.workspace.connectors.finishApproval(
        id,
        'failed',
        undefined,
        message,
      );
      this.workspace.connectors.finish(
        String(row.executionId),
        'failed',
        'Connector execution failed; do not automatically replay.',
      );
      this.notifications.notifyApprovalFailed(row);
      if (taskId) this.store.failApproval(taskId, message);
      // eslint-disable-next-line preserve-caught-error -- Do not expose untrusted provider/token errors.
      throw Error(message);
    }
  }
  async decide(id: string, approve: boolean, ownerId = this.workspace.ownerId) {
    if (!approve) {
      this.reject(id, ownerId);
      return { status: 'rejected' };
    }
    this.accept(id, ownerId);
    return this.runApproved(id);
  }
}
