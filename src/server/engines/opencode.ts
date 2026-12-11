import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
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
const openCodeCapabilities: EngineCapabilities = defaultEngineDescriptors.find(
  (engine) => engine.id === 'opencode',
)!.capabilities;

const providerNames: Record<string, string> = {
  anthropic: 'Anthropic',
  deepseek: 'DeepSeek',
  google: 'Google',
  groq: 'Groq',
  nvidia: 'NVIDIA',
  openai: 'OpenAI',
  opencode: 'OpenCode Zen',
  openrouter: 'OpenRouter',
};

const reasoningSet = new Set<string>(reasoningLevels);

interface ParsedRun {
  sessionId: string | null;
  summary: string;
  usage: EngineUsage | null;
  events: EngineEvent[];
  error: ReturnType<typeof engineErrorInfo> | null;
  status: EngineRunResult['status'];
}

interface ParsedExport {
  info: Record<string, unknown>;
  messages: Array<{
    info: Record<string, unknown>;
    parts: Array<Record<string, unknown>>;
  }>;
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
      `OpenCode connection setting ${key} must be a non-empty string.`,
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
      `OpenCode connection setting ${key} must be a positive integer.`,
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
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'XDG_STATE_HOME',
]);
const providerEnvironment = new Set([
  'ANTHROPIC_API_KEY',
  'DEEPSEEK_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_GENERATIVE_AI_API_KEY',
  'GROQ_API_KEY',
  'MISTRAL_API_KEY',
  'NVIDIA_API_KEY',
  'OPENAI_API_KEY',
  'OPENAI_BASE_URL',
  'OPENCODE_API_KEY',
  'OPENROUTER_API_KEY',
  'TOGETHER_API_KEY',
  'XAI_API_KEY',
]);

function commandEnvironment(
  dependencies: EngineAdapterDependencies,
  credential: string | null,
  config: Record<string, unknown> | null,
) {
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(dependencies.env))
    if (
      typeof value === 'string' &&
      (safeEnvironment.has(key) || providerEnvironment.has(key))
    )
      env[key] = value;
  if (credential) env.OPENCODE_ENGINE_API_KEY = credential;
  delete env.OPENCODE_CONFIG;
  if (config) env.OPENCODE_CONFIG_CONTENT = JSON.stringify(config);
  else delete env.OPENCODE_CONFIG_CONTENT;
  return env;
}

function fullModelId(providerId: string, modelId: string) {
  return `${providerId}/${modelId}`;
}

function permissionFor(approvalMode: EngineTaskRequest['approvalMode']) {
  const action = approvalMode === 'never' ? 'allow' : 'ask';
  return {
    edit: action,
    bash: action,
    webfetch: action,
  };
}

export function buildOpenCodeConfig(
  connection: EngineAdapterContext['connection'],
  request: Pick<
    EngineTaskRequest,
    'providerId' | 'modelId' | 'reasoning' | 'autonomy' | 'approvalMode'
  >,
  credential: string | null,
) {
  const providerId = request.providerId.trim();
  const modelId = request.modelId.trim();
  const baseUrl = configString(connection, 'baseUrl');
  const providerName = configString(connection, 'providerName');
  const npm = configString(connection, 'npm');
  if (baseUrl) {
    let parsed: URL;
    try {
      parsed = new URL(baseUrl);
    } catch {
      throw new EngineAdapterError(
        'invalid_request',
        'OpenCode connection baseUrl must be a valid URL.',
      );
    }
    if (!['http:', 'https:'].includes(parsed.protocol))
      throw new EngineAdapterError(
        'invalid_request',
        'OpenCode connection baseUrl must use http or https.',
      );
  }
  const provider: Record<string, unknown> = {};
  const options: Record<string, unknown> = {};
  if (credential) options.apiKey = '{env:OPENCODE_ENGINE_API_KEY}';
  if (baseUrl) options.baseURL = baseUrl;
  if (Object.keys(options).length) provider.options = options;
  if (providerName) provider.name = providerName;
  if (npm) provider.npm = npm;
  if (baseUrl || npm) provider.models = { [modelId]: { name: modelId } };
  return {
    $schema: 'https://opencode.ai/config.json',
    autoupdate: false,
    share: 'disabled',
    model: fullModelId(providerId, modelId),
    small_model: fullModelId(providerId, modelId),
    permission: permissionFor(request.approvalMode),
    ...(Object.keys(provider).length
      ? { provider: { [providerId]: provider } }
      : {}),
  };
}

export function parseModelCatalog(
  output: string,
  discoveredAt = Date.now(),
): {
  models: EngineModelDescriptor[];
  providers: EngineProviderDescriptor[];
} {
  const records: Array<{ lineId: string; data: Record<string, unknown> }> = [];
  let currentId: string | null = null;
  let buffer: string[] = [];
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!currentId) {
      if (trimmed && !trimmed.startsWith('{') && trimmed !== '}')
        currentId = trimmed;
      continue;
    }
    if (!buffer.length) {
      if (!trimmed.startsWith('{')) continue;
      buffer.push(line);
    } else buffer.push(line);
    try {
      const data = recordValue(JSON.parse(buffer.join('\n')));
      if (data) records.push({ lineId: currentId, data });
      currentId = null;
      buffer = [];
    } catch {
      /* JSON object continues on the next line. */
    }
  }

  const models: EngineModelDescriptor[] = [];
  const providers = new Map<string, EngineProviderDescriptor>();
  for (const { lineId, data } of records) {
    const providerId = stringValue(data.providerID);
    const rawId = stringValue(data.id);
    if (!providerId || !rawId) continue;
    const modelId = rawId;
    const capabilities = recordValue(data.capabilities);
    const outputCapabilities = recordValue(capabilities?.output);
    if (outputCapabilities?.text === false) continue;
    const limits = recordValue(data.limit);
    const variants = recordValue(data.variants);
    const modelReasoning = variants
      ? Object.keys(variants).filter((level): level is ReasoningLevel =>
          reasoningSet.has(level),
        )
      : [];
    const api = recordValue(data.api);
    const provider = providers.get(providerId);
    if (!provider)
      providers.set(providerId, {
        id: providerId,
        name: providerNames[providerId] ?? providerId,
        kind:
          api?.npm === '@ai-sdk/openai-compatible'
            ? 'openai-compatible'
            : 'native',
        baseUrl: stringValue(api?.url),
        documentationUrl: null,
      });
    models.push({
      engineId: 'opencode',
      providerId,
      modelId,
      displayName: stringValue(data.name) ?? modelId ?? lineId,
      reasoningLevels: modelReasoning,
      toolCalling:
        typeof capabilities?.toolcall === 'boolean'
          ? capabilities.toolcall
          : null,
      contextWindow: positiveInteger(limits?.context),
      outputLimit: positiveInteger(limits?.output),
      discoveredAt,
    });
  }
  return {
    models: models.sort(
      (left, right) =>
        left.providerId.localeCompare(right.providerId) ||
        left.modelId.localeCompare(right.modelId),
    ),
    providers: [...providers.values()].sort((left, right) =>
      left.id.localeCompare(right.id),
    ),
  };
}

function errorMessage(value: unknown) {
  const record = recordValue(value);
  const data = recordValue(record?.data);
  return (
    stringValue(data?.message) ??
    stringValue(record?.message) ??
    stringValue(record?.name) ??
    (typeof value === 'string' ? value : null)
  );
}

function errorCode(
  message: string,
): ReturnType<typeof engineErrorInfo>['code'] {
  if (/rate limit|429|too many requests/i.test(message)) return 'rate_limited';
  if (/quota|billing|insufficient/i.test(message)) return 'quota_exhausted';
  if (/api key|unauthori[sz]ed|forbidden|authentication|401|403/i.test(message))
    return 'auth';
  if (/timeout|timed out/i.test(message)) return 'timeout';
  if (/capacity|overloaded|unavailable|503/i.test(message)) return 'capacity';
  if (/network|fetch failed|econn|enotfound/i.test(message)) return 'network';
  return 'unknown';
}

function addUsage(
  current: { input: number; output: number; total: number; cost: number },
  part: Record<string, unknown>,
) {
  const tokens = recordValue(part.tokens);
  current.input += numberValue(tokens?.input) ?? 0;
  current.output += numberValue(tokens?.output) ?? 0;
  current.total +=
    numberValue(tokens?.total) ??
    (numberValue(tokens?.input) ?? 0) + (numberValue(tokens?.output) ?? 0);
  current.cost += numberValue(part.cost) ?? 0;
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
  let sessionId = options.sessionId ?? null;
  let text = '';
  let lastTool = '';
  let error: string | null = null;
  const events: EngineEvent[] = [];
  const usage = { input: 0, output: 0, total: 0, cost: 0 };
  let usageSeen = false;
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim().startsWith('{')) continue;
    let value: Record<string, unknown>;
    try {
      value = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    sessionId = stringValue(value.sessionID) ?? sessionId;
    const part = recordValue(value.part);
    const createdAt = numberValue(value.timestamp) ?? Date.now();
    if (value.type === 'text' && part) {
      const next = stringValue(part.text);
      if (next) text = next;
      events.push({
        type: 'message',
        status: null,
        summary: (next ?? 'OpenCode message').slice(0, 500),
        data: null,
        createdAt,
      });
    } else if (value.type === 'tool_use' && part) {
      const tool = stringValue(part.tool) ?? 'tool';
      const state = recordValue(part.state);
      const status = stringValue(state?.status) ?? 'completed';
      lastTool = `${tool} (${status})`;
      events.push({
        type: 'tool',
        status: null,
        summary: lastTool,
        data: {
          tool,
          status,
          title: stringValue(state?.title),
        },
        createdAt,
      });
    } else if (value.type === 'step_finish' && part) {
      addUsage(usage, part);
      usageSeen = true;
      events.push({
        type: 'usage',
        status: null,
        summary: 'OpenCode step completed.',
        data: {
          tokens: recordValue(part.tokens),
          cost: numberValue(part.cost),
        },
        createdAt,
      });
    } else if (value.type === 'error') {
      const message =
        errorMessage(value.error) ?? 'OpenCode reported an error.';
      error = message;
      events.push({
        type: 'error',
        status: 'failed',
        summary: message.slice(0, 500),
        data: null,
        createdAt,
      });
    }
  }
  if (!error && stderr.trim() && exitCode !== 0)
    error = stderr.trim().slice(0, 2000);
  let status: EngineRunResult['status'] = 'completed';
  let info: ReturnType<typeof engineErrorInfo> | null = null;
  if (options.aborted) {
    status = 'cancelled';
    info = {
      code: 'cancelled',
      message: 'OpenCode task was cancelled.',
      retryable: false,
      retryAfterMs: null,
      httpStatus: null,
      providerCode: null,
    };
  } else if (options.timedOut) {
    status = 'failed';
    info = {
      code: 'timeout',
      message: 'OpenCode task timed out.',
      retryable: true,
      retryAfterMs: null,
      httpStatus: null,
      providerCode: null,
    };
  } else if (options.truncated) {
    status = 'failed';
    info = {
      code: 'unknown',
      message: 'OpenCode output exceeded the configured safety limit.',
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
  } else if (error) {
    status = 'failed';
    info = {
      code: errorCode(error),
      message: error,
      retryable: /rate limit|timeout|capacity|network|429|503/i.test(error),
      retryAfterMs: null,
      httpStatus: null,
      providerCode: null,
    };
  } else if (exitCode !== 0) {
    status = 'failed';
    const message = `OpenCode exited with code ${exitCode ?? 'unknown'}.`;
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
    events.push({
      type: 'error',
      status,
      summary: info.message.slice(0, 500),
      data: null,
      createdAt: Date.now(),
    });
  return {
    sessionId,
    summary:
      text.trim().slice(0, 4000) ||
      lastTool ||
      (status === 'completed'
        ? 'OpenCode completed the task.'
        : (info?.message ?? 'OpenCode failed.')),
    usage: usageSeen
      ? {
          inputTokens: usage.input || null,
          outputTokens: usage.output || null,
          totalTokens: usage.total || null,
          costUsd: usage.cost || null,
          currency: usage.cost ? 'USD' : null,
          source: 'provider',
        }
      : null,
    events,
    error: info,
    status,
  };
}

function parseExport(output: string): ParsedExport {
  const value = recordValue(JSON.parse(output));
  if (!value) throw new Error('OpenCode session export is invalid.');
  const info = recordValue(value.info);
  if (!info) throw new Error('OpenCode session export has no metadata.');
  const messages = Array.isArray(value.messages)
    ? value.messages.flatMap((message) => {
        const record = recordValue(message);
        const messageInfo = recordValue(record?.info);
        if (!record || !messageInfo) return [];
        return [
          {
            info: messageInfo,
            parts: Array.isArray(record.parts)
              ? record.parts.flatMap((part) => {
                  const partRecord = recordValue(part);
                  return partRecord ? [partRecord] : [];
                })
              : [],
          },
        ];
      })
    : [];
  return { info, messages };
}

function exportEvents(value: ParsedExport): EngineEvent[] {
  const events: EngineEvent[] = [];
  for (const message of value.messages) {
    const role = stringValue(message.info.role) ?? 'unknown';
    const createdAt =
      numberValue(recordValue(message.info.time)?.created) ?? Date.now();
    for (const part of message.parts) {
      if (part.type === 'text' && typeof part.text === 'string') {
        events.push({
          type: 'message',
          status: null,
          summary:
            role === 'user'
              ? 'User message.'
              : part.text.trim().slice(0, 500) || 'Assistant message.',
          data: { role },
          createdAt,
        });
      } else if (part.type === 'tool') {
        const state = recordValue(part.state);
        events.push({
          type: 'tool',
          status: null,
          summary: `${stringValue(part.tool) ?? 'tool'} (${stringValue(state?.status) ?? 'unknown'})`,
          data: {
            tool: stringValue(part.tool),
            status: stringValue(state?.status),
            title: stringValue(state?.title),
          },
          createdAt,
        });
      } else if (part.type === 'step-finish') {
        events.push({
          type: 'usage',
          status: null,
          summary: 'OpenCode step completed.',
          data: {
            tokens: recordValue(part.tokens),
            cost: numberValue(part.cost),
          },
          createdAt,
        });
      } else if (part.type === 'reasoning') {
        events.push({
          type: 'status',
          status: null,
          summary: 'OpenCode reasoning step completed.',
          data: null,
          createdAt,
        });
      }
    }
  }
  return events;
}

export class OpenCodeAdapter implements EngineAdapter {
  readonly engineId = 'opencode' as const;
  private readonly active = new Map<string, AbortController>();

  constructor(private readonly dependencies: EngineAdapterDependencies) {}

  private command(
    args: string[],
    options: EngineCommandOptions,
  ): Promise<EngineCommandResult> {
    const runner = this.dependencies.runCommand ?? runEngineCommand;
    return runner(this.dependencies.opencodePath ?? 'opencode', args, options);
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

  private async catalog(context: EngineAdapterContext) {
    const credential = credentialFor(context, this.dependencies);
    if (context.connection.credentialRef && !credential)
      throw new EngineAdapterError(
        'auth',
        'The OpenCode connection credential is not available.',
      );
    const providerId = configString(context.connection, 'providerId');
    const config = providerId
      ? buildOpenCodeConfig(
          context.connection,
          {
            providerId,
            modelId: 'discovery',
            reasoning: null,
            autonomy: 'supervised',
            approvalMode: 'risk_based',
          },
          credential,
        )
      : null;
    const result = await this.command(['models', '--verbose'], {
      env: commandEnvironment(this.dependencies, credential, config),
      signal: context.signal,
      timeoutMs: 60_000,
      maxOutputBytes: 32 * 1024 * 1024,
    });
    if (result.spawnError)
      throw new EngineAdapterError(
        'auth',
        `OpenCode executable could not start: ${result.spawnError}`,
      );
    if (result.aborted)
      throw new EngineAdapterError(
        'cancelled',
        'OpenCode discovery was cancelled.',
      );
    if (result.timedOut)
      throw new EngineAdapterError(
        'timeout',
        'OpenCode model discovery timed out.',
        { retryable: true },
      );
    if (result.truncated)
      throw new EngineAdapterError(
        'invalid_request',
        'OpenCode model discovery exceeded the output limit.',
      );
    if (result.exitCode !== 0)
      throw new EngineAdapterError(
        errorCode(result.stderr || result.stdout),
        (result.stderr || result.stdout || 'OpenCode model discovery failed.')
          .trim()
          .slice(0, 2000),
        { retryable: false },
      );
    const parsed = parseModelCatalog(result.stdout);
    return providerId
      ? {
          ...parsed,
          models: parsed.models.filter(
            (model) => model.providerId === providerId,
          ),
          providers: parsed.providers.filter(
            (provider) => provider.id === providerId,
          ),
        }
      : parsed;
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
      const catalog = await this.catalog(context);
      const models = catalog.models;
      const status = models.length ? 'connected' : 'degraded';
      return {
        ok: status === 'connected',
        status,
        message: models.length
          ? `${health.message} Discovered ${models.length} text model${models.length === 1 ? '' : 's'}; credentials were not exercised.`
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
      engineId: 'opencode',
      connectionId: context.connection.id,
      capabilities: openCodeCapabilities,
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
      engineId: 'opencode',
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
    const cwd = this.workingDirectory(request);
    const credential = credentialFor(context, this.dependencies);
    if (context.connection.credentialRef && !credential)
      throw new EngineAdapterError(
        'auth',
        'The OpenCode connection credential is not available.',
      );
    const config = buildOpenCodeConfig(context.connection, request, credential);
    const env = commandEnvironment(this.dependencies, credential, config);
    const args = ['run', '--format', 'json', '--dir', cwd];
    args.push('--model', fullModelId(request.providerId, request.modelId));
    if (request.reasoning) args.push('--variant', request.reasoning);
    const agent = configString(context.connection, 'agent');
    if (agent) args.push('--agent', agent);
    if (
      request.approvalMode === 'never' ||
      (request.autonomy === 'autonomous' && request.approvalMode !== 'always')
    )
      args.push('--auto');
    if (!session.externalSessionId.startsWith('pending:'))
      args.push('--session', session.externalSessionId);
    args.push(this.prompt(request));
    const controller = new AbortController();
    const key = session.externalSessionId;
    this.active.set(key, controller);
    try {
      const result = await this.command(args, {
        cwd,
        env,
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
      return {
        status: parsed.status,
        summary: parsed.summary,
        externalSessionId: parsed.sessionId,
        usage: parsed.usage,
        artifacts: [],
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
    const value = await this.exportSession(context, session);
    const assistant = [...value.messages]
      .reverse()
      .find((message) => message.info.role === 'assistant');
    let status: EngineSession['status'] = 'paused';
    if (this.active.has(session.externalSessionId)) status = 'running';
    else if (assistant) {
      const completed = numberValue(
        recordValue(assistant.info.time)?.completed,
      );
      const finish = stringValue(assistant.info.finish);
      if (completed)
        status =
          finish === 'error' || finish === 'aborted' ? 'failed' : 'completed';
    }
    const created = numberValue(recordValue(value.info.time)?.created);
    const updated = numberValue(recordValue(value.info.time)?.updated);
    return {
      ...session,
      status,
      createdAt: created ?? session.createdAt,
      updatedAt: updated ?? session.updatedAt,
    };
  }

  async *streamEvents(
    context: EngineAdapterContext,
    session: EngineSession,
  ): AsyncIterable<EngineEvent> {
    const value = await this.exportSession(context, session);
    for (const event of exportEvents(value)) yield event;
  }

  async cancelTask(
    context: EngineAdapterContext,
    session: EngineSession,
  ): Promise<void> {
    const controller = this.active.get(session.externalSessionId);
    if (!controller)
      throw new EngineAdapterError(
        'unsupported',
        'No active OpenCode process is available to cancel for this session.',
      );
    controller.abort(context.signal.reason);
  }

  async resumeTask(
    context: EngineAdapterContext,
    request: EngineTaskRequest,
    session: EngineSession,
  ): Promise<EngineRunResult> {
    if (session.externalSessionId.startsWith('pending:'))
      throw new EngineAdapterError(
        'invalid_request',
        'OpenCode has no external session to resume yet.',
      );
    return this.executeTask(context, request, session);
  }

  async collectArtifacts(
    context: EngineAdapterContext,
    session: EngineSession,
  ): Promise<EngineArtifact[]> {
    const value = await this.exportSession(context, session);
    const summary = recordValue(value.info.summary);
    return [
      {
        kind: 'other',
        uri: `opencode://session/${session.externalSessionId}`,
        name: 'OpenCode session',
        metadata: {
          files: numberValue(summary?.files),
          additions: numberValue(summary?.additions),
          deletions: numberValue(summary?.deletions),
          cost: numberValue(value.info.cost),
          tokens: recordValue(value.info.tokens),
        },
      },
    ];
  }

  async healthCheck(context: EngineAdapterContext): Promise<EngineHealth> {
    try {
      const value = await this.version(context);
      if (value.result.spawnError)
        return {
          ok: false,
          status: 'unavailable',
          message: `OpenCode executable could not start: ${value.result.spawnError}`,
          latencyMs: value.latencyMs,
          checkedAt: Date.now(),
        };
      if (value.result.aborted)
        return {
          ok: false,
          status: 'unknown',
          message: 'OpenCode health check was cancelled.',
          latencyMs: value.latencyMs,
          checkedAt: Date.now(),
        };
      if (value.result.timedOut || value.result.exitCode !== 0)
        return {
          ok: false,
          status: 'unavailable',
          message:
            value.result.stderr.trim() ||
            'OpenCode did not report a healthy version.',
          latencyMs: value.latencyMs,
          checkedAt: Date.now(),
        };
      return {
        ok: true,
        status: 'healthy',
        message: `OpenCode ${value.version || 'is available'}.`,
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
        'OpenCode workingDirectory must be an absolute path.',
      );
    const directory = resolve(request.workingDirectory);
    try {
      if (!statSync(directory).isDirectory())
        throw new EngineAdapterError(
          'invalid_request',
          'OpenCode workingDirectory must be a directory.',
        );
    } catch (error) {
      if (error instanceof EngineAdapterError) throw error;
      throw new EngineAdapterError(
        'invalid_request',
        'OpenCode workingDirectory does not exist.',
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

  private async exportSession(
    context: EngineAdapterContext,
    session: EngineSession,
  ): Promise<ParsedExport> {
    if (session.externalSessionId.startsWith('pending:'))
      throw new EngineAdapterError(
        'invalid_request',
        'OpenCode has no external session to inspect yet.',
      );
    const credential = credentialFor(context, this.dependencies);
    const result = await this.command(
      ['export', session.externalSessionId, '--sanitize'],
      {
        env: commandEnvironment(this.dependencies, credential, null),
        signal: context.signal,
        timeoutMs: 60_000,
        maxOutputBytes: 32 * 1024 * 1024,
      },
    );
    if (result.spawnError)
      throw new EngineAdapterError(
        'auth',
        `OpenCode executable could not start: ${result.spawnError}`,
      );
    if (result.aborted)
      throw new EngineAdapterError(
        'cancelled',
        'OpenCode session inspection was cancelled.',
      );
    if (result.timedOut)
      throw new EngineAdapterError(
        'timeout',
        'OpenCode session inspection timed out.',
        { retryable: true },
      );
    if (result.truncated)
      throw new EngineAdapterError(
        'invalid_request',
        'OpenCode session export exceeded the output limit.',
      );
    if (result.exitCode !== 0)
      throw new EngineAdapterError(
        /not found|no session/i.test(result.stderr)
          ? 'invalid_request'
          : errorCode(result.stderr),
        (result.stderr || 'OpenCode session export failed.')
          .trim()
          .slice(0, 2000),
      );
    try {
      return parseExport(result.stdout);
    } catch (error) {
      throw new EngineAdapterError(
        'invalid_request',
        error instanceof Error
          ? error.message
          : 'OpenCode session export is invalid.',
      );
    }
  }
}

export function openCodeAdapter(dependencies: EngineAdapterDependencies) {
  return new OpenCodeAdapter(dependencies);
}
