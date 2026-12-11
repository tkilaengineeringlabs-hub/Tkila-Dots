import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import type {
  EngineArtifact,
  EngineCapabilities,
  EngineCapabilityReport,
  EngineConnectionCheck,
  EngineEvent,
  EngineHealth,
  EngineModelDescriptor,
  EngineProviderDescriptor,
  EngineRunResult,
  EngineSession,
  EngineTaskRequest,
  EngineUsage,
  ReasoningLevel,
} from '../../shared/engines.js';
import { reasoningLevels } from '../../shared/engines.js';
import {
  EngineAdapterError,
  engineErrorInfo,
  type EngineAdapter,
  type EngineAdapterContext,
  type EngineAdapterDependencies,
  type EngineCommandOptions,
  type EngineCommandResult,
} from './contract.js';
import { defaultEngineDescriptors } from './descriptors.js';
import { runEngineCommand } from './process.js';

const defaultTimeoutMs = 15 * 60 * 1000;
const defaultModelOutputLimit = 8 * 1024 * 1024;
const codexCapabilities: EngineCapabilities = defaultEngineDescriptors.find(
  (engine) => engine.id === 'codex',
)!.capabilities;
const reasoningSet = new Set<string>(reasoningLevels);
const codexProvider: EngineProviderDescriptor = {
  id: 'openai',
  name: 'OpenAI',
  kind: 'native',
  baseUrl: null,
  documentationUrl: 'https://developers.openai.com/codex/',
};

interface ParsedRun {
  sessionId: string | null;
  summary: string;
  usage: EngineUsage | null;
  events: EngineEvent[];
  artifacts: EngineArtifact[];
  error: ReturnType<typeof engineErrorInfo> | null;
  status: EngineRunResult['status'];
}

interface SessionCache {
  events: EngineEvent[];
  artifacts: EngineArtifact[];
  status: EngineRunResult['status'];
  updatedAt: number;
}

function stringValue(value: unknown) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function numberValue(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function recordValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function positiveInteger(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : null;
}

function configString(
  connection: EngineAdapterContext['connection'],
  key: string,
) {
  const value = connection.config[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !value.trim())
    throw new EngineAdapterError(
      'invalid_request',
      `Codex connection setting ${key} must be a non-empty string.`,
    );
  return value.trim();
}

function configPositiveInteger(
  connection: EngineAdapterContext['connection'],
  key: string,
) {
  const value = connection.config[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0)
    throw new EngineAdapterError(
      'invalid_request',
      `Codex connection setting ${key} must be a positive integer.`,
    );
  return value;
}

function credentialFor(
  context: EngineAdapterContext,
  dependencies: EngineAdapterDependencies,
) {
  if (context.credential) return context.credential;
  const reference = context.connection.credentialRef;
  if (!reference) return null;
  if (reference.startsWith('env:'))
    return dependencies.env[reference.slice(4)] ?? null;
  return dependencies.resolveCredential(reference);
}

const safeEnvironment = new Set([
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'TMPDIR',
  'TMP',
  'TEMP',
  'LANG',
  'LC_ALL',
  'TERM',
  'COLORTERM',
  'NO_COLOR',
  'CODEX_HOME',
  'CODEX_CA_CERTIFICATE',
  'SSL_CERT_FILE',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'XDG_STATE_HOME',
]);

function commandEnvironment(
  dependencies: EngineAdapterDependencies,
  credential: string | null,
) {
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(dependencies.env))
    if (typeof value === 'string' && safeEnvironment.has(key)) env[key] = value;
  if (credential) env.CODEX_API_KEY = credential;
  else delete env.CODEX_API_KEY;
  return env;
}

function errorMessage(value: unknown) {
  const record = recordValue(value);
  return (
    stringValue(record?.message) ??
    stringValue(value) ??
    stringValue(record?.error) ??
    null
  );
}

function errorCode(
  message: string,
): ReturnType<typeof engineErrorInfo>['code'] {
  if (
    /usage limit|hit your usage limit|upgrade to pro|purchase more credits/i.test(
      message,
    )
  )
    return 'quota_exhausted';
  if (/rate limit|429|too many requests/i.test(message)) return 'rate_limited';
  if (/quota|billing|insufficient/i.test(message)) return 'quota_exhausted';
  if (
    /api key|unauthori[sz]ed|forbidden|authentication|401|403|not logged in/i.test(
      message,
    )
  )
    return 'auth';
  if (/timeout|timed out/i.test(message)) return 'timeout';
  if (/capacity|overloaded|unavailable|503/i.test(message)) return 'capacity';
  if (/network|fetch failed|econn|enotfound/i.test(message)) return 'network';
  return 'unknown';
}

function sandboxMode(connection: EngineAdapterContext['connection']) {
  const value = configString(connection, 'sandboxMode') ?? 'workspace-write';
  if (value !== 'read-only' && value !== 'workspace-write')
    throw new EngineAdapterError(
      'invalid_request',
      'Codex sandboxMode must be read-only or workspace-write.',
    );
  return value;
}

function approvalConfig(request: EngineTaskRequest) {
  if (request.approvalMode === 'never')
    return {
      approvalPolicy: 'never',
      approvalsReviewer: null,
    } as const;
  if (
    request.autonomy === 'autonomous' &&
    request.approvalMode === 'risk_based'
  )
    return {
      approvalPolicy: 'on-request',
      approvalsReviewer: 'auto_review',
    } as const;
  return {
    approvalPolicy: 'on-request',
    approvalsReviewer: 'user',
  } as const;
}

export function parseCodexModels(
  output: string,
  discoveredAt = Date.now(),
): {
  models: EngineModelDescriptor[];
  providers: EngineProviderDescriptor[];
} {
  const value = recordValue(JSON.parse(output));
  const records = Array.isArray(value?.models) ? value.models : [];
  const models: EngineModelDescriptor[] = [];
  for (const entry of records) {
    const data = recordValue(entry);
    if (!data) continue;
    if (data.visibility === 'hide') continue;
    const modelId = stringValue(data.slug);
    if (!modelId) continue;
    const levels = Array.isArray(data.supported_reasoning_levels)
      ? data.supported_reasoning_levels.flatMap((level) => {
          const record = recordValue(level);
          const effort = stringValue(record?.effort);
          return effort && reasoningSet.has(effort)
            ? [effort as ReasoningLevel]
            : [];
        })
      : [];
    models.push({
      engineId: 'codex',
      providerId: codexProvider.id,
      modelId,
      displayName: stringValue(data.display_name) ?? modelId,
      reasoningLevels: [...new Set(levels)],
      toolCalling: stringValue(data.tool_mode) ? true : null,
      contextWindow: positiveInteger(data.context_window),
      outputLimit: null,
      discoveredAt,
    });
  }
  return {
    models: models.sort(
      (left, right) =>
        left.providerId.localeCompare(right.providerId) ||
        left.modelId.localeCompare(right.modelId),
    ),
    providers: [codexProvider],
  };
}

function addFileChange(
  item: Record<string, unknown>,
  sessionId: string | null,
  artifacts: EngineArtifact[],
) {
  const changes = Array.isArray(item.changes) ? item.changes : [];
  for (const change of changes) {
    const record = recordValue(change);
    const path = stringValue(record?.path);
    if (!path) continue;
    artifacts.push({
      kind: 'file',
      uri: `codex://thread/${sessionId ?? 'pending'}/${encodeURIComponent(path)}`,
      name: path,
      metadata: { change: stringValue(record?.kind) },
    });
  }
}

function parseEvent(
  value: Record<string, unknown>,
  state: {
    sessionId: string | null;
    lastText: string;
    lastTool: string;
    error: string | null;
    usage: { input: number; output: number; total: number };
    usageSeen: boolean;
    events: EngineEvent[];
    artifacts: EngineArtifact[];
  },
) {
  const createdAt = Date.now();
  if (value.type === 'thread.started') {
    state.sessionId = stringValue(value.thread_id) ?? state.sessionId;
    state.events.push({
      type: 'lifecycle',
      status: null,
      summary: 'Codex thread started.',
      data: { threadId: state.sessionId },
      createdAt,
    });
    return;
  }
  if (value.type === 'turn.started') {
    state.events.push({
      type: 'lifecycle',
      status: 'running',
      summary: 'Codex turn started.',
      data: null,
      createdAt,
    });
    return;
  }
  if (
    value.type === 'item.started' ||
    value.type === 'item.updated' ||
    value.type === 'item.completed'
  ) {
    const item = recordValue(value.item);
    if (!item) return;
    const itemType = stringValue(item.type) ?? 'item';
    const phase = value.type.slice('item.'.length);
    if (itemType === 'agent_message') {
      const text = stringValue(item.text);
      if (text) state.lastText = text;
      state.events.push({
        type: 'message',
        status: null,
        summary: (text ?? 'Codex agent message').slice(0, 500),
        data: { phase },
        createdAt,
      });
    } else if (itemType === 'reasoning') {
      state.events.push({
        type: 'status',
        status: null,
        summary: 'Codex reasoning updated.',
        data: { phase },
        createdAt,
      });
    } else if (itemType === 'command_execution') {
      const command = stringValue(item.command) ?? 'command';
      state.lastTool = `${command} (${stringValue(item.status) ?? phase})`;
      state.events.push({
        type: 'command',
        status: null,
        summary: state.lastTool.slice(0, 500),
        data: {
          phase,
          command,
          status: stringValue(item.status),
          exitCode: numberValue(item.exit_code),
        },
        createdAt,
      });
    } else if (itemType === 'file_change') {
      addFileChange(item, state.sessionId, state.artifacts);
      const changes = Array.isArray(item.changes)
        ? item.changes.flatMap((change) => {
            const record = recordValue(change);
            const path = stringValue(record?.path);
            return path ? [path] : [];
          })
        : [];
      state.events.push({
        type: 'file',
        status: null,
        summary: changes.length
          ? `Codex changed ${changes.join(', ')}`.slice(0, 500)
          : 'Codex reported file changes.',
        data: { phase, changes },
        createdAt,
      });
    } else if (itemType === 'mcp_tool_call') {
      const tool = `${stringValue(item.server) ?? 'mcp'}:${stringValue(item.tool) ?? 'tool'}`;
      state.lastTool = `${tool} (${stringValue(item.status) ?? phase})`;
      state.events.push({
        type: 'tool',
        status: null,
        summary: state.lastTool.slice(0, 500),
        data: {
          phase,
          server: stringValue(item.server),
          tool: stringValue(item.tool),
          status: stringValue(item.status),
        },
        createdAt,
      });
    } else if (itemType === 'web_search') {
      state.lastTool = `web_search (${stringValue(item.status) ?? phase})`;
      state.events.push({
        type: 'tool',
        status: null,
        summary: state.lastTool,
        data: {
          phase,
          query: stringValue(item.query),
          status: stringValue(item.status),
        },
        createdAt,
      });
    } else if (itemType === 'todo_list') {
      state.events.push({
        type: 'status',
        status: null,
        summary: 'Codex updated its task plan.',
        data: {
          phase,
          items: Array.isArray(item.items) ? item.items : [],
        },
        createdAt,
      });
    } else {
      state.events.push({
        type: 'status',
        status: null,
        summary: `Codex ${itemType} ${phase}.`,
        data: { phase, itemType },
        createdAt,
      });
    }
    return;
  }
  if (value.type === 'turn.completed') {
    const usage = recordValue(value.usage);
    state.usage.input += numberValue(usage?.input_tokens) ?? 0;
    state.usage.output += numberValue(usage?.output_tokens) ?? 0;
    state.usage.total +=
      (numberValue(usage?.input_tokens) ?? 0) +
      (numberValue(usage?.output_tokens) ?? 0);
    state.usageSeen = true;
    state.events.push({
      type: 'usage',
      status: null,
      summary: 'Codex turn completed.',
      data: { usage },
      createdAt,
    });
    return;
  }
  if (value.type === 'turn.failed') {
    const message =
      errorMessage(value.error) ?? 'Codex reported a failed turn.';
    state.error = message;
    state.events.push({
      type: 'error',
      status: 'failed',
      summary: message.slice(0, 500),
      data: null,
      createdAt,
    });
    return;
  }
  if (value.type === 'error') {
    const message = errorMessage(value) ?? 'Codex reported an error.';
    state.error = message;
    state.events.push({
      type: 'error',
      status: 'failed',
      summary: message.slice(0, 500),
      data: null,
      createdAt,
    });
  }
}

export function parseRunOutput(
  stdout: string,
  stderr: string,
  exitCode: number | null,
  options: {
    timedOut?: boolean;
    aborted?: boolean;
    truncated?: boolean;
    spawnError?: string | null;
    sessionId?: string | null;
  } = {},
): ParsedRun {
  const state = {
    sessionId: options.sessionId ?? null,
    lastText: '',
    lastTool: '',
    error: null as string | null,
    usage: { input: 0, output: 0, total: 0 },
    usageSeen: false,
    events: [] as EngineEvent[],
    artifacts: [] as EngineArtifact[],
  };
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim().startsWith('{')) continue;
    let value: Record<string, unknown>;
    try {
      value = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    parseEvent(value, state);
  }
  if (!state.error && stderr.trim() && exitCode !== 0)
    state.error = stderr.trim().slice(0, 2000);
  let status: EngineRunResult['status'] = 'completed';
  let info: ReturnType<typeof engineErrorInfo> | null = null;
  if (options.aborted) {
    status = 'cancelled';
    info = {
      code: 'cancelled',
      message: 'Codex task was cancelled.',
      retryable: false,
      retryAfterMs: null,
      httpStatus: null,
      providerCode: null,
    };
  } else if (options.timedOut) {
    status = 'failed';
    info = {
      code: 'timeout',
      message: 'Codex task timed out.',
      retryable: true,
      retryAfterMs: null,
      httpStatus: null,
      providerCode: null,
    };
  } else if (options.truncated) {
    status = 'failed';
    info = {
      code: 'unknown',
      message: 'Codex output exceeded the configured safety limit.',
      retryable: false,
      retryAfterMs: null,
      httpStatus: null,
      providerCode: null,
    };
  } else if (options.spawnError) {
    status = 'failed';
    info = {
      code: /ENOENT|not found/i.test(options.spawnError) ? 'auth' : 'unknown',
      message: options.spawnError,
      retryable: false,
      retryAfterMs: null,
      httpStatus: null,
      providerCode: null,
    };
  } else if (state.error) {
    status = 'failed';
    info = {
      code: errorCode(state.error),
      message: state.error,
      retryable:
        /rate limit|timeout|capacity|network|429|503/i.test(state.error) &&
        !/usage limit/i.test(state.error),
      retryAfterMs: null,
      httpStatus: null,
      providerCode: null,
    };
  } else if (exitCode !== 0) {
    status = 'failed';
    const message = `Codex exited with code ${exitCode ?? 'unknown'}.`;
    info = {
      code: 'unknown',
      message,
      retryable: false,
      retryAfterMs: null,
      httpStatus: null,
      providerCode: null,
    };
  }
  if (info)
    state.events.push({
      type: 'error',
      status,
      summary: info.message.slice(0, 500),
      data: null,
      createdAt: Date.now(),
    });
  return {
    sessionId: state.sessionId,
    summary:
      state.lastText.trim().slice(0, 4000) ||
      state.lastTool ||
      (status === 'completed'
        ? 'Codex completed the task.'
        : (info?.message ?? 'Codex failed.')),
    usage: state.usageSeen
      ? {
          inputTokens: state.usage.input || null,
          outputTokens: state.usage.output || null,
          totalTokens: state.usage.total || null,
          costUsd: null,
          currency: null,
          source: 'provider',
        }
      : null,
    events: state.events,
    artifacts: state.artifacts,
    error: info,
    status,
  };
}

export class CodexAdapter implements EngineAdapter {
  readonly engineId = 'codex' as const;
  private readonly active = new Map<string, AbortController>();
  private readonly sessions = new Map<string, SessionCache>();

  constructor(private readonly dependencies: EngineAdapterDependencies) {}

  private command(
    args: string[],
    options: EngineCommandOptions,
  ): Promise<EngineCommandResult> {
    const runner = this.dependencies.runCommand ?? runEngineCommand;
    return runner(this.dependencies.codexPath ?? 'codex', args, options);
  }

  private async version(context: EngineAdapterContext) {
    const startedAt = Date.now();
    const result = await this.command(['--version'], {
      signal: context.signal,
      timeoutMs: 15_000,
      maxOutputBytes: 64 * 1024,
    });
    return {
      result,
      version: result.stdout.trim().split(/\r?\n/)[0] ?? '',
      latencyMs: Date.now() - startedAt,
    };
  }

  private async loginStatus(context: EngineAdapterContext) {
    const credential = credentialFor(context, this.dependencies);
    if (context.connection.credentialRef && !credential)
      throw new EngineAdapterError(
        'auth',
        'The Codex connection credential is not available.',
      );
    if (credential) return;
    const result = await this.command(['login', 'status'], {
      env: commandEnvironment(this.dependencies, null),
      signal: context.signal,
      timeoutMs: 15_000,
      maxOutputBytes: 64 * 1024,
    });
    if (result.spawnError)
      throw new EngineAdapterError(
        'auth',
        `Codex executable could not start: ${result.spawnError}`,
      );
    if (result.aborted)
      throw new EngineAdapterError(
        'cancelled',
        'Codex login status was cancelled.',
      );
    if (result.timedOut)
      throw new EngineAdapterError('timeout', 'Codex login status timed out.', {
        retryable: true,
      });
    if (result.exitCode !== 0)
      throw new EngineAdapterError(
        'auth',
        (result.stderr || result.stdout || 'Codex is not logged in.')
          .trim()
          .slice(0, 2000),
      );
  }

  private async catalog(context: EngineAdapterContext) {
    const credential = credentialFor(context, this.dependencies);
    if (context.connection.credentialRef && !credential)
      throw new EngineAdapterError(
        'auth',
        'The Codex connection credential is not available.',
      );
    const result = await this.command(['debug', 'models'], {
      env: commandEnvironment(this.dependencies, credential),
      signal: context.signal,
      timeoutMs: 60_000,
      maxOutputBytes: 32 * 1024 * 1024,
    });
    if (result.spawnError)
      throw new EngineAdapterError(
        'auth',
        `Codex executable could not start: ${result.spawnError}`,
      );
    if (result.aborted)
      throw new EngineAdapterError(
        'cancelled',
        'Codex model discovery was cancelled.',
      );
    if (result.timedOut)
      throw new EngineAdapterError(
        'timeout',
        'Codex model discovery timed out.',
        { retryable: true },
      );
    if (result.truncated)
      throw new EngineAdapterError(
        'invalid_request',
        'Codex model discovery exceeded the output limit.',
      );
    if (result.exitCode !== 0)
      throw new EngineAdapterError(
        errorCode(result.stderr || result.stdout),
        (result.stderr || result.stdout || 'Codex model discovery failed.')
          .trim()
          .slice(0, 2000),
        { retryable: false },
      );
    try {
      return parseCodexModels(result.stdout);
    } catch {
      throw new EngineAdapterError(
        'invalid_request',
        'Codex model discovery returned an invalid catalog.',
      );
    }
  }

  async validateConnection(
    context: EngineAdapterContext,
  ): Promise<EngineConnectionCheck> {
    const checkedAt = Date.now();
    const health = await this.healthCheck(context);
    if (!health.ok)
      return {
        ok: false,
        status: health.status === 'unavailable' ? 'error' : 'degraded',
        message: health.message,
        latencyMs: health.latencyMs,
        checkedAt,
        models: [],
      };
    try {
      await this.loginStatus(context);
      const catalog = await this.catalog(context);
      const models = catalog.models;
      const status = models.length ? 'connected' : 'degraded';
      return {
        ok: status === 'connected',
        status,
        message: models.length
          ? `${health.message} Authentication and ${models.length} text model${models.length === 1 ? '' : 's'} were verified; no model run was performed.`
          : `${health.message} No text models were discovered.`,
        latencyMs: health.latencyMs,
        checkedAt,
        models,
      };
    } catch (error) {
      const info = engineErrorInfo(error);
      return {
        ok: false,
        status: info.code === 'cancelled' ? 'disabled' : 'error',
        message: info.message,
        latencyMs: health.latencyMs,
        checkedAt,
        models: [],
      };
    }
  }

  async discoverCapabilities(
    context: EngineAdapterContext,
  ): Promise<EngineCapabilityReport> {
    const catalog = await this.catalog(context);
    return {
      engineId: 'codex',
      connectionId: context.connection.id,
      capabilities: codexCapabilities,
      providers: catalog.providers,
      models: catalog.models,
      checkedAt: Date.now(),
    };
  }

  async createSession(
    context: EngineAdapterContext,
    request: EngineTaskRequest,
  ): Promise<EngineSession> {
    this.workingDirectory(request);
    credentialFor(context, this.dependencies);
    const now = Date.now();
    const externalSessionId = `pending:${randomUUID()}`;
    return {
      engineId: 'codex',
      externalSessionId,
      jobId:
        stringValue(request.metadata.jobId) ??
        stringValue(request.metadata.runId) ??
        externalSessionId,
      status: 'starting',
      createdAt: now,
      updatedAt: now,
      url: null,
    };
  }

  async executeTask(
    context: EngineAdapterContext,
    request: EngineTaskRequest,
    session: EngineSession,
  ): Promise<EngineRunResult> {
    return this.run(context, request, session, false);
  }

  async resumeTask(
    context: EngineAdapterContext,
    request: EngineTaskRequest,
    session: EngineSession,
  ): Promise<EngineRunResult> {
    if (session.externalSessionId.startsWith('pending:'))
      throw new EngineAdapterError(
        'invalid_request',
        'Codex has no external session to resume yet.',
      );
    return this.run(context, request, session, true);
  }

  private async run(
    context: EngineAdapterContext,
    request: EngineTaskRequest,
    session: EngineSession,
    resume: boolean,
  ): Promise<EngineRunResult> {
    if (request.providerId !== codexProvider.id)
      throw new EngineAdapterError(
        'invalid_request',
        'Codex supports only the official OpenAI provider.',
      );
    const cwd = this.workingDirectory(request);
    const credential = credentialFor(context, this.dependencies);
    if (context.connection.credentialRef && !credential)
      throw new EngineAdapterError(
        'auth',
        'The Codex connection credential is not available.',
      );
    const approval = approvalConfig(request);
    const args = ['exec'];
    if (resume) args.push('resume', session.externalSessionId);
    args.push(
      '--json',
      '--model',
      request.modelId,
      '--config',
      `sandbox_mode="${sandboxMode(context.connection)}"`,
      '--config',
      `approval_policy="${approval.approvalPolicy}"`,
    );
    if (approval.approvalsReviewer)
      args.push(
        '--config',
        `approvals_reviewer="${approval.approvalsReviewer}"`,
      );
    if (request.reasoning)
      args.push('--config', `model_reasoning_effort="${request.reasoning}"`);
    if (!resume) args.push('--cd', cwd);
    if (!existsSync(join(cwd, '.git'))) args.push('--skip-git-repo-check');
    args.push(this.prompt(request));
    const controller = new AbortController();
    const key = session.externalSessionId;
    this.active.set(key, controller);
    try {
      const result = await this.command(args, {
        cwd,
        env: commandEnvironment(this.dependencies, credential),
        signal: AbortSignal.any([context.signal, controller.signal]),
        timeoutMs:
          request.timeoutMs ??
          configPositiveInteger(context.connection, 'timeoutMs') ??
          defaultTimeoutMs,
        maxOutputBytes: defaultModelOutputLimit,
      });
      const parsed = parseRunOutput(
        result.stdout,
        result.stderr,
        result.exitCode,
        {
          timedOut: result.timedOut,
          aborted: result.aborted || controller.signal.aborted,
          truncated: result.truncated,
          spawnError: result.spawnError,
          sessionId: session.externalSessionId.startsWith('pending:')
            ? null
            : session.externalSessionId,
        },
      );
      const externalSessionId =
        parsed.sessionId ??
        (session.externalSessionId.startsWith('pending:')
          ? null
          : session.externalSessionId);
      if (externalSessionId)
        this.sessions.set(externalSessionId, {
          events: parsed.events,
          artifacts: parsed.artifacts,
          status: parsed.status,
          updatedAt: Date.now(),
        });
      return {
        status: parsed.status,
        summary: parsed.summary,
        externalSessionId,
        usage: parsed.usage,
        artifacts: parsed.artifacts,
        error: parsed.error,
      };
    } finally {
      this.active.delete(key);
    }
  }

  async getStatus(
    context: EngineAdapterContext,
    session: EngineSession,
  ): Promise<EngineSession> {
    let status: EngineSession['status'] = 'paused';
    let updatedAt = session.updatedAt;
    if (this.active.has(session.externalSessionId)) status = 'running';
    else {
      const cached = this.sessions.get(session.externalSessionId);
      if (cached) {
        status = cached.status;
        updatedAt = cached.updatedAt;
      }
    }
    return { ...session, status, updatedAt };
  }

  async *streamEvents(
    context: EngineAdapterContext,
    session: EngineSession,
  ): AsyncIterable<EngineEvent> {
    const cached = this.sessions.get(session.externalSessionId);
    if (!cached)
      throw new EngineAdapterError(
        'unsupported',
        'Codex does not expose a durable event stream for this session.',
      );
    for (const event of cached.events) yield event;
  }

  async cancelTask(
    context: EngineAdapterContext,
    session: EngineSession,
  ): Promise<void> {
    const controller = this.active.get(session.externalSessionId);
    if (!controller)
      throw new EngineAdapterError(
        'unsupported',
        'No active Codex process is available to cancel for this session.',
      );
    controller.abort(context.signal.reason);
  }

  async collectArtifacts(
    context: EngineAdapterContext,
    session: EngineSession,
  ): Promise<EngineArtifact[]> {
    const cached = this.sessions.get(session.externalSessionId);
    return [
      {
        kind: 'other',
        uri: `codex://thread/${session.externalSessionId}`,
        name: 'Codex thread',
        metadata: {
          status: cached?.status ?? 'unknown',
          files: cached?.artifacts.length ?? 0,
        },
      },
      ...(cached?.artifacts ?? []),
    ];
  }

  async healthCheck(context: EngineAdapterContext): Promise<EngineHealth> {
    try {
      const value = await this.version(context);
      if (value.result.spawnError)
        return {
          ok: false,
          status: 'unavailable',
          message: `Codex executable could not start: ${value.result.spawnError}`,
          latencyMs: value.latencyMs,
          checkedAt: Date.now(),
        };
      if (value.result.aborted)
        return {
          ok: false,
          status: 'unknown',
          message: 'Codex health check was cancelled.',
          latencyMs: value.latencyMs,
          checkedAt: Date.now(),
        };
      if (value.result.timedOut || value.result.exitCode !== 0)
        return {
          ok: false,
          status: 'unavailable',
          message:
            value.result.stderr.trim() ||
            'Codex did not report a healthy version.',
          latencyMs: value.latencyMs,
          checkedAt: Date.now(),
        };
      return {
        ok: true,
        status: 'healthy',
        message: `Codex ${value.version.replace(/^codex-cli\s+/, '') || 'is available'}.`,
        latencyMs: value.latencyMs,
        checkedAt: Date.now(),
      };
    } catch (error) {
      return {
        ok: false,
        status: 'unavailable',
        message: engineErrorInfo(error).message,
        latencyMs: null,
        checkedAt: Date.now(),
      };
    }
  }

  private workingDirectory(request: EngineTaskRequest) {
    if (!isAbsolute(request.workingDirectory))
      throw new EngineAdapterError(
        'invalid_request',
        'Codex workingDirectory must be an absolute path.',
      );
    const directory = resolve(request.workingDirectory);
    try {
      if (!statSync(directory).isDirectory())
        throw new EngineAdapterError(
          'invalid_request',
          'Codex workingDirectory must be a directory.',
        );
    } catch (error) {
      if (error instanceof EngineAdapterError) throw error;
      throw new EngineAdapterError(
        'invalid_request',
        'Codex workingDirectory does not exist.',
      );
    }
    return directory;
  }

  private prompt(request: EngineTaskRequest) {
    return [
      'Execute this authorized engineering task in the current repository.',
      'Work only inside the current working directory. Do not commit, push, create pull requests, or change Git configuration unless the task explicitly authorizes it. Do not read or print secrets.',
      `Objective: ${request.objective}`,
      request.repository?.baseBranch
        ? `Base branch: ${request.repository.baseBranch}`
        : '',
      request.branch ? `Working branch: ${request.branch}` : '',
      'Report the files changed, commands run, tests run, and any blockers. Never claim an action succeeded without evidence.',
    ]
      .filter(Boolean)
      .join('\n\n');
  }
}

export function codexAdapter(dependencies: EngineAdapterDependencies) {
  return new CodexAdapter(dependencies);
}
