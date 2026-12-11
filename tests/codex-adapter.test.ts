import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  EngineCommandResult,
  EngineCommandRunner,
} from '../src/server/engines/contract';
import {
  CodexAdapter,
  parseCodexModels,
  parseRunOutput,
} from '../src/server/engines/codex';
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
  const directory = mkdtempSync(join(tmpdir(), 'tkila-codex-'));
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
    engineId: 'codex',
    label: 'Codex',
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
    providerId: 'openai',
    modelId: 'gpt-6.2-sol',
    reasoning: 'medium',
    autonomy: 'supervised',
    approvalMode: 'risk_based',
    timeoutMs: null,
    metadata: { jobId: 'job-1' },
    ...overrides,
  };
}

function session(
  externalSessionId = '0199a4d0-0000-7000-8000-000000000001',
): EngineSession {
  return {
    engineId: 'codex',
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

const catalogOutput = JSON.stringify({
  models: [
    {
      slug: 'gpt-6.2-sol',
      display_name: 'GPT-6.2-Sol',
      context_window: 500000,
      tool_mode: 'code_mode_only',
      visibility: 'list',
      supported_reasoning_levels: [
        { effort: 'low' },
        { effort: 'medium' },
        { effort: 'high' },
        { effort: 'xhigh' },
        { effort: 'max' },
        { effort: 'ultra' },
      ],
    },
    {
      slug: 'gpt-reserve',
      display_name: 'GPT-Reserve',
      context_window: 272000,
      tool_mode: 'code_mode_only',
      visibility: 'hide',
      supported_reasoning_levels: [{ effort: 'medium' }],
    },
  ],
});

const successOutput = [
  '{"type":"thread.started","thread_id":"0199a4d0-0000-7000-8000-000000000001"}',
  '{"type":"turn.started"}',
  '{"type":"item.started","item":{"id":"item_1","type":"command_execution","command":"npm test","status":"in_progress","exit_code":null}}',
  '{"type":"item.completed","item":{"id":"item_1","type":"command_execution","command":"npm test","status":"completed","exit_code":0,"aggregated_output":"ok"}}',
  '{"type":"item.completed","item":{"id":"item_2","type":"file_change","status":"completed","changes":[{"path":"src/fix.ts","kind":"update"}]}}',
  '{"type":"item.completed","item":{"id":"item_3","type":"agent_message","text":"Fixed the failing test."}}',
  '{"type":"turn.completed","usage":{"input_tokens":120,"cached_input_tokens":20,"output_tokens":30}}',
].join('\n');

describe('Codex discovery', () => {
  it('parses the official catalog and hides non-listable models', () => {
    const parsed = parseCodexModels(catalogOutput, 123);
    expect(parsed.models).toHaveLength(1);
    expect(parsed.models[0]).toMatchObject({
      engineId: 'codex',
      providerId: 'openai',
      modelId: 'gpt-6.2-sol',
      displayName: 'GPT-6.2-Sol',
      reasoningLevels: ['low', 'medium', 'high', 'xhigh'],
      toolCalling: true,
      contextWindow: 500000,
      outputLimit: null,
      discoveredAt: 123,
    });
    expect(parsed.providers).toEqual([
      {
        id: 'openai',
        name: 'OpenAI',
        kind: 'native',
        baseUrl: null,
        documentationUrl: 'https://developers.openai.com/codex/',
      },
    ]);
  });

  it('validates the CLI, login and model catalog', async () => {
    const calls: string[][] = [];
    const runCommand: EngineCommandRunner = async (_command, args) => {
      calls.push(args);
      if (args[0] === '--version')
        return commandResult({ stdout: 'codex-cli 0.174.0\n' });
      if (args[0] === 'login')
        return commandResult({ stdout: 'Logged in using ChatGPT\n' });
      return commandResult({ stdout: catalogOutput });
    };
    const adapter = new CodexAdapter({
      env: {},
      resolveCredential: () => null,
      runCommand,
    });
    const check = await adapter.validateConnection(context());
    expect(check.ok).toBe(true);
    expect(check.status).toBe('connected');
    expect(check.models).toHaveLength(1);
    expect(calls).toEqual([
      ['--version'],
      ['login', 'status'],
      ['debug', 'models'],
    ]);
  });

  it('reports unavailable when the executable cannot start', async () => {
    const adapter = new CodexAdapter({
      env: {},
      resolveCredential: () => null,
      runCommand: async () =>
        commandResult({ exitCode: null, spawnError: 'spawn codex ENOENT' }),
    });
    const health = await adapter.healthCheck(context());
    expect(health.ok).toBe(false);
    expect(health.status).toBe('unavailable');
  });
});

describe('Codex execution', () => {
  it('runs with isolated auth, config and captured session', async () => {
    let captured:
      | {
          command: string;
          args: string[];
          env?: Record<string, string | undefined>;
          cwd?: string;
        }
      | undefined;
    const runCommand: EngineCommandRunner = async (command, args, options) => {
      captured = { command, args, env: options?.env, cwd: options?.cwd };
      return commandResult({ stdout: successOutput });
    };
    const adapter = new CodexAdapter({
      env: {
        CODEX_API_KEY: 'codex-secret',
        CONNECTOR_ENCRYPTION_KEY: 'must-not-leak',
        PATH: '/usr/bin',
      },
      resolveCredential: () => null,
      runCommand,
    });
    const result = await adapter.executeTask(
      context({
        credentialRef: 'env:CODEX_API_KEY',
        config: { sandboxMode: 'workspace-write' },
      }),
      request({
        autonomy: 'autonomous',
        approvalMode: 'risk_based',
        reasoning: 'high',
      }),
      session('pending:placeholder'),
    );
    expect(result.status).toBe('completed');
    expect(result.summary).toBe('Fixed the failing test.');
    expect(result.externalSessionId).toBe(
      '0199a4d0-0000-7000-8000-000000000001',
    );
    expect(result.usage).toMatchObject({
      inputTokens: 120,
      outputTokens: 30,
      totalTokens: 150,
      costUsd: null,
      currency: null,
      source: 'provider',
    });
    expect(result.artifacts[0]).toMatchObject({
      kind: 'file',
      name: 'src/fix.ts',
      metadata: { change: 'update' },
    });
    expect(captured?.command).toBe('codex');
    expect(captured?.args.slice(0, 2)).toEqual(['exec', '--json']);
    expect(captured?.args).toContain('--model');
    expect(captured?.args).toContain('gpt-6.2-sol');
    expect(captured?.args).toContain('--cd');
    expect(captured?.args).toContain('sandbox_mode="workspace-write"');
    expect(captured?.args).toContain('approval_policy="on-request"');
    expect(captured?.args).toContain('approvals_reviewer="auto_review"');
    expect(captured?.args).toContain('model_reasoning_effort="high"');
    expect(captured?.args).toContain('--skip-git-repo-check');
    expect(captured?.args).not.toContain('--approve-for-me');
    expect(captured?.args).not.toContain(
      '--dangerously-bypass-approvals-and-sandbox',
    );
    expect(captured?.env?.CODEX_API_KEY).toBe('codex-secret');
    expect(captured?.env?.CONNECTOR_ENCRYPTION_KEY).toBeUndefined();
    expect(captured?.cwd).toBeTruthy();
  });

  it('resumes a real thread without changing its working root', async () => {
    let args: string[] = [];
    const adapter = new CodexAdapter({
      env: {},
      resolveCredential: () => null,
      runCommand: async (_command, received) => {
        args = received;
        return commandResult({ stdout: successOutput });
      },
    });
    await adapter.resumeTask(
      context({ config: { sandboxMode: 'read-only' } }),
      request({ approvalMode: 'never' }),
      session(),
    );
    expect(args.slice(0, 3)).toEqual([
      'exec',
      'resume',
      '0199a4d0-0000-7000-8000-000000000001',
    ]);
    expect(args).not.toContain('--cd');
    expect(args).toContain('sandbox_mode="read-only"');
    expect(args).toContain('approval_policy="never"');
  });

  it('refuses to run when the referenced credential is unavailable', async () => {
    let called = false;
    const adapter = new CodexAdapter({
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

  it('rejects non-OpenAI providers', async () => {
    const adapter = new CodexAdapter({
      env: {},
      resolveCredential: () => null,
      runCommand: async () => commandResult(),
    });
    await expect(
      adapter.executeTask(
        context(),
        request({ providerId: 'nvidia' }),
        session('pending:placeholder'),
      ),
    ).rejects.toThrow('official OpenAI provider');
  });

  it('exposes cached status, events and artifacts after a run', async () => {
    const adapter = new CodexAdapter({
      env: {},
      resolveCredential: () => null,
      runCommand: async () => commandResult({ stdout: successOutput }),
    });
    const value = session();
    const result = await adapter.executeTask(
      context(),
      request({ approvalMode: 'never' }),
      value,
    );
    expect(result.status).toBe('completed');
    const updated = await adapter.getStatus(context(), value);
    expect(updated.status).toBe('completed');
    const events = [];
    for await (const event of adapter.streamEvents(context(), value))
      events.push(event);
    expect(events.some((event) => event.type === 'command')).toBe(true);
    expect(events.some((event) => event.type === 'file')).toBe(true);
    const artifacts = await adapter.collectArtifacts(context(), value);
    expect(artifacts[0]).toMatchObject({
      kind: 'other',
      uri: `codex://thread/${value.externalSessionId}`,
      metadata: { status: 'completed', files: 1 },
    });
  });
});

describe('Codex run output', () => {
  it('maps usage-limit failures honestly', () => {
    const parsed = parseRunOutput(
      [
        '{"type":"thread.started","thread_id":"thread-1"}',
        '{"type":"turn.started"}',
        '{"type":"error","message":"You have hit your usage limit. Upgrade to Pro."}',
        '{"type":"turn.failed","error":{"message":"You have hit your usage limit. Upgrade to Pro."}}',
      ].join('\n'),
      '',
      1,
    );
    expect(parsed.status).toBe('failed');
    expect(parsed.error).toMatchObject({
      code: 'quota_exhausted',
      retryable: false,
    });
    expect(parsed.sessionId).toBe('thread-1');
  });

  it('maps rate limits to retryable errors', () => {
    const parsed = parseRunOutput(
      '{"type":"turn.failed","error":{"message":"429 Too Many Requests"}}',
      '',
      1,
    );
    expect(parsed.error).toMatchObject({
      code: 'rate_limited',
      retryable: true,
    });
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
});
