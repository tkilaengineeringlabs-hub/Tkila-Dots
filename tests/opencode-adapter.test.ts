import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  EngineCommandResult,
  EngineCommandRunner,
} from '../src/server/engines/contract';
import { EngineAdapterError } from '../src/server/engines/contract';
import {
  buildOpenCodeConfig,
  OpenCodeAdapter,
  parseModelCatalog,
  parseRunOutput,
} from '../src/server/engines/opencode';
import type {
  EngineConnection,
  EngineSession,
  EngineTaskRequest,
} from '../src/shared/engines';

const cleanup: (() => void)[] = [];

afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});

function temporaryDirectory() {
  const directory = mkdtempSync(join(tmpdir(), 'tkila-opencode-'));
  cleanup.push(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function connection(
  overrides: Partial<EngineConnection> = {},
): EngineConnection {
  const now = Date.now();
  return {
    id: 'connection-1',
    dotId: null,
    engineId: 'opencode',
    label: 'OpenCode',
    credentialRef: null,
    config: {},
    enabled: true,
    status: 'unverified',
    lastCheckedAt: null,
    lastError: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function request(
  overrides: Partial<EngineTaskRequest> = {},
): EngineTaskRequest {
  return {
    objective: 'Fix the failing test.',
    workingDirectory: temporaryDirectory(),
    repository: {
      id: 'repo-1',
      source: 'https://example.com/repo.git',
      baseBranch: 'main',
    },
    branch: 'agent/fix-test',
    providerId: 'nvidia',
    modelId: 'nvidia/nemotron-3-ultra-550b-a55b',
    reasoning: 'medium',
    autonomy: 'supervised',
    approvalMode: 'risk_based',
    timeoutMs: null,
    metadata: { jobId: 'job-1' },
    ...overrides,
  };
}

function session(externalSessionId = 'ses_real'): EngineSession {
  return {
    engineId: 'opencode',
    externalSessionId,
    jobId: 'job-1',
    status: 'starting',
    createdAt: 1,
    updatedAt: 1,
    url: null,
  };
}

function commandResult(
  overrides: Partial<EngineCommandResult> = {},
): EngineCommandResult {
  return {
    exitCode: 0,
    signal: null,
    stdout: '',
    stderr: '',
    timedOut: false,
    aborted: false,
    truncated: false,
    spawnError: null,
    ...overrides,
  };
}

function context(overrides: Partial<EngineConnection> = {}) {
  return {
    ownerId: 'owner',
    connection: connection(overrides),
    credential: null,
    signal: new AbortController().signal,
  };
}

const catalogOutput = [
  'nvidia/nvidia/nemotron-3-ultra-550b-a55b',
  '{',
  '  "id": "nvidia/nemotron-3-ultra-550b-a55b",',
  '  "providerID": "nvidia",',
  '  "name": "Nemotron 3 Ultra",',
  '  "capabilities": { "toolcall": true, "output": { "text": true } },',
  '  "limit": { "context": 1000000, "output": 65536 },',
  '  "variants": { "none": {}, "medium": {}, "high": {} },',
  '  "api": { "npm": "@ai-sdk/openai-compatible", "url": "https://integrate.api.nvidia.com/v1" }',
  '}',
  'nvidia/nvidia/image-only',
  '{',
  '  "id": "nvidia/image-only",',
  '  "providerID": "nvidia",',
  '  "capabilities": { "toolcall": false, "output": { "text": false } }',
  '}',
].join('\n');

describe('OpenCode configuration', () => {
  it('builds the V1 config without embedding raw credentials', () => {
    const config = buildOpenCodeConfig(
      connection({
        config: {
          baseUrl: 'https://integrate.api.nvidia.com/v1',
          providerId: 'nvidia',
        },
      }),
      request({ approvalMode: 'risk_based' }),
      'nvidia-secret',
    ) as Record<string, unknown>;
    expect(config.$schema).toBe('https://opencode.ai/config.json');
    expect(config.model).toBe('nvidia/nvidia/nemotron-3-ultra-550b-a55b');
    expect(config.small_model).toBe(config.model);
    expect(config.share).toBe('disabled');
    expect(config.autoupdate).toBe(false);
    expect(config.permission).toEqual({
      edit: 'ask',
      bash: 'ask',
      webfetch: 'ask',
    });
    expect(JSON.stringify(config)).not.toContain('nvidia-secret');
    const provider = config.provider as Record<string, Record<string, unknown>>;
    expect(provider.nvidia.options).toEqual({
      apiKey: '{env:OPENCODE_ENGINE_API_KEY}',
      baseURL: 'https://integrate.api.nvidia.com/v1',
    });
  });

  it('rejects invalid provider URLs', () => {
    expect(() =>
      buildOpenCodeConfig(
        connection({ config: { baseUrl: 'file:///tmp/provider' } }),
        request(),
        null,
      ),
    ).toThrow(EngineAdapterError);
  });
});

describe('OpenCode discovery', () => {
  it('parses verbose model catalogs and filters non-text output', () => {
    const parsed = parseModelCatalog(catalogOutput, 123);
    expect(parsed.models).toHaveLength(1);
    expect(parsed.models[0]).toMatchObject({
      engineId: 'opencode',
      providerId: 'nvidia',
      modelId: 'nvidia/nemotron-3-ultra-550b-a55b',
      displayName: 'Nemotron 3 Ultra',
      reasoningLevels: ['medium', 'high'],
      toolCalling: true,
      contextWindow: 1000000,
      outputLimit: 65536,
      discoveredAt: 123,
    });
    expect(parsed.providers).toEqual([
      {
        id: 'nvidia',
        name: 'NVIDIA',
        kind: 'openai-compatible',
        baseUrl: 'https://integrate.api.nvidia.com/v1',
        documentationUrl: null,
      },
    ]);
  });

  it('validates the CLI and discovers models', async () => {
    const calls: string[][] = [];
    const runCommand: EngineCommandRunner = async (_command, args) => {
      calls.push(args);
      return commandResult({
        stdout: args[0] === '--version' ? '1.19.6\n' : catalogOutput,
      });
    };
    const adapter = new OpenCodeAdapter({
      env: {},
      resolveCredential: () => null,
      runCommand,
    });
    const check = await adapter.validateConnection(context());
    expect(check.ok).toBe(true);
    expect(check.status).toBe('connected');
    expect(check.models).toHaveLength(1);
    expect(calls).toEqual([['--version'], ['models', '--verbose']]);
  });

  it('reports unavailable when the executable cannot start', async () => {
    const adapter = new OpenCodeAdapter({
      env: {},
      resolveCredential: () => null,
      runCommand: async () =>
        commandResult({ exitCode: null, spawnError: 'spawn opencode ENOENT' }),
    });
    const health = await adapter.healthCheck(context());
    expect(health.ok).toBe(false);
    expect(health.status).toBe('unavailable');
  });
});

describe('OpenCode execution', () => {
  it('runs with an isolated environment and captures the real session', async () => {
    let captured:
      | {
          command: string;
          args: string[];
          env?: Record<string, string | undefined>;
        }
      | undefined;
    const runCommand: EngineCommandRunner = async (command, args, options) => {
      captured = { command, args, env: options?.env };
      return commandResult({
        stdout: [
          '{"type":"step_start","sessionID":"ses_new","timestamp":1}',
          '{"type":"text","sessionID":"ses_new","timestamp":2,"part":{"text":"OK"}}',
          '{"type":"step_finish","sessionID":"ses_new","timestamp":3,"part":{"tokens":{"input":10,"output":5,"total":15},"cost":0.01}}',
        ].join('\n'),
      });
    };
    const adapter = new OpenCodeAdapter({
      env: {
        NVIDIA_API_KEY: 'nvidia-secret',
        CONNECTOR_ENCRYPTION_KEY: 'must-not-leak',
        PATH: '/usr/bin',
      },
      resolveCredential: () => null,
      runCommand,
    });
    const result = await adapter.executeTask(
      context({
        credentialRef: 'env:NVIDIA_API_KEY',
        config: {
          providerId: 'nvidia',
          baseUrl: 'https://integrate.api.nvidia.com/v1',
        },
      }),
      request({
        autonomy: 'autonomous',
        approvalMode: 'risk_based',
        reasoning: 'medium',
      }),
      session('pending:placeholder'),
    );
    expect(result.status).toBe('completed');
    expect(result.summary).toBe('OK');
    expect(result.externalSessionId).toBe('ses_new');
    expect(result.usage).toMatchObject({
      inputTokens: 10,
      outputTokens: 5,
      totalTokens: 15,
      costUsd: 0.01,
      currency: 'USD',
      source: 'provider',
    });
    expect(captured?.command).toBe('opencode');
    expect(captured?.args).toContain('--auto');
    expect(captured?.args).toContain('--variant');
    expect(captured?.args).toContain('medium');
    expect(captured?.args).toContain('--model');
    expect(captured?.args).toContain(
      'nvidia/nvidia/nemotron-3-ultra-550b-a55b',
    );
    expect(captured?.args).not.toContain('--session');
    expect(captured?.env?.NVIDIA_API_KEY).toBe('nvidia-secret');
    expect(captured?.env?.OPENCODE_ENGINE_API_KEY).toBe('nvidia-secret');
    expect(captured?.env?.CONNECTOR_ENCRYPTION_KEY).toBeUndefined();
    const config = JSON.parse(
      captured?.env?.OPENCODE_CONFIG_CONTENT ?? '{}',
    ) as {
      model?: string;
      provider?: { nvidia?: { options?: { apiKey?: string } } };
    };
    expect(config.model).toBe('nvidia/nvidia/nemotron-3-ultra-550b-a55b');
    expect(config.provider?.nvidia?.options?.apiKey).toBe(
      '{env:OPENCODE_ENGINE_API_KEY}',
    );
    expect(captured?.env?.OPENCODE_CONFIG_CONTENT).not.toContain(
      'nvidia-secret',
    );
  });

  it('resumes a real session without forcing automatic approval', async () => {
    let args: string[] = [];
    const adapter = new OpenCodeAdapter({
      env: {},
      resolveCredential: () => null,
      runCommand: async (_command, received) => {
        args = received;
        return commandResult({
          stdout:
            '{"type":"text","sessionID":"ses_real","part":{"text":"Done"}}',
        });
      },
    });
    await adapter.executeTask(
      context({ config: { providerId: 'nvidia' } }),
      request({ autonomy: 'supervised', approvalMode: 'always' }),
      session('ses_real'),
    );
    expect(args).toContain('--session');
    expect(args).toContain('ses_real');
    expect(args).not.toContain('--auto');
  });

  it('refuses to run when the referenced credential is unavailable', async () => {
    let called = false;
    const adapter = new OpenCodeAdapter({
      env: {},
      resolveCredential: () => null,
      runCommand: async () => {
        called = true;
        return commandResult();
      },
    });
    await expect(
      adapter.executeTask(
        context({ credentialRef: 'env:MISSING_KEY' }),
        request(),
        session('pending:placeholder'),
      ),
    ).rejects.toThrow('credential is not available');
    expect(called).toBe(false);
  });
});

describe('OpenCode run output', () => {
  it('maps provider errors to retryable engine errors', () => {
    const parsed = parseRunOutput(
      '{"type":"error","error":{"data":{"message":"429 Too Many Requests"}}}',
      '',
      0,
    );
    expect(parsed.status).toBe('failed');
    expect(parsed.error).toMatchObject({
      code: 'rate_limited',
      retryable: true,
    });
    expect(parsed.events.some((event) => event.type === 'error')).toBe(true);
  });

  it('reports cancellation and timeout honestly', () => {
    expect(parseRunOutput('', '', null, { aborted: true })).toMatchObject({
      status: 'cancelled',
      error: { code: 'cancelled', retryable: false },
    });
    expect(parseRunOutput('', '', null, { timedOut: true })).toMatchObject({
      status: 'failed',
      error: { code: 'timeout', retryable: true },
    });
  });

  it('inspects sanitized exports for status and events', async () => {
    const exported = JSON.stringify({
      info: {
        time: { created: 10, updated: 20 },
        summary: { files: 2, additions: 5, deletions: 1 },
        cost: 0.01,
        tokens: { input: 10, output: 5 },
      },
      messages: [
        {
          info: {
            role: 'assistant',
            time: { created: 11, completed: 19 },
            finish: 'stop',
          },
          parts: [{ type: 'text', text: 'Done' }],
        },
      ],
    });
    const adapter = new OpenCodeAdapter({
      env: {},
      resolveCredential: () => null,
      runCommand: async (_command, args) =>
        commandResult({ stdout: args[0] === 'export' ? exported : '' }),
    });
    const status = await adapter.getStatus(context(), session('ses_real'));
    expect(status.status).toBe('completed');
    expect(status.updatedAt).toBe(20);
    const events = [];
    for await (const event of adapter.streamEvents(
      context(),
      session('ses_real'),
    ))
      events.push(event);
    expect(events[0]).toMatchObject({
      type: 'message',
      data: { role: 'assistant' },
    });
    const artifacts = await adapter.collectArtifacts(
      context(),
      session('ses_real'),
    );
    expect(artifacts[0]).toMatchObject({
      kind: 'other',
      uri: 'opencode://session/ses_real',
      metadata: { files: 2, additions: 5, deletions: 1 },
    });
  });
});
