import { Hono } from 'hono';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { engineRoutes } from '../src/server/engine-routes';
import type {
  EngineCommandResult,
  EngineCommandRunner,
} from '../src/server/engines/contract';
import { defaultEngineRegistry } from '../src/server/engines/descriptors';
import { openCodeAdapter } from '../src/server/engines/opencode';
import { ConnectorVault } from '../src/server/connectors/vault';
import { WorkspaceStore } from '../src/server/workspace';

const cleanup: (() => void)[] = [];

afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});

const catalogOutput = [
  'nvidia/nvidia/nemotron-3-ultra-550b-a55b',
  '{',
  '  "id": "nvidia/nemotron-3-ultra-550b-a55b",',
  '  "providerID": "nvidia",',
  '  "name": "Nemotron 3 Ultra",',
  '  "capabilities": { "toolcall": true, "output": { "text": true } },',
  '  "limit": { "context": 1000000, "output": 65536 },',
  '  "variants": { "medium": {}, "high": {} },',
  '  "api": { "npm": "@ai-sdk/openai-compatible", "url": "https://integrate.api.nvidia.com/v1" }',
  '}',
].join('\n');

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

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'tkila-opencode-routes-')),
    file = join(directory, 'workspace.sqlite'),
    workspace = new WorkspaceStore(file, 'owner'),
    vault = new ConnectorVault(randomBytes(32).toString('base64')),
    calls: string[][] = [];
  const runCommand: EngineCommandRunner = async (_command, args) => {
    calls.push(args);
    return commandResult({
      stdout: args[0] === '--version' ? '1.19.6\n' : catalogOutput,
    });
  };
  const engines = defaultEngineRegistry(
    { opencode: openCodeAdapter },
    {
      env: {},
      resolveCredential: () => null,
      runCommand,
      opencodePath: '/test/opencode',
    },
  );
  const app = new Hono().route(
    '/api',
    engineRoutes({
      workspace,
      engines,
      engineCredential: (reference) =>
        reference === 'env:NVIDIA_API_KEY' ? 'test-key' : null,
    }),
  );
  workspace.engines.configure(vault);
  workspace.engines.protectSecrets(['super-secret-token-value']);
  cleanup.push(() => {
    workspace.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { workspace, engines, app, calls, directory };
}

const json = (body: unknown, method = 'POST') => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

async function createConnection(app: Hono) {
  const response = await app.request(
    '/api/engine-connections',
    json({
      engineId: 'opencode',
      label: 'NVIDIA NIM',
      credentialRef: 'env:NVIDIA_API_KEY',
      config: {
        providerId: 'nvidia',
        baseUrl: 'https://integrate.api.nvidia.com/v1',
      },
    }),
  );
  expect(response.status).toBe(201);
  return (await response.json()) as {
    id: string;
    status: string;
    credentialConfigured: boolean;
    credentialKind: string;
  };
}

describe('OpenCode connection routes', () => {
  it('tests and discovers models without exposing credentials', async () => {
    const { app, calls } = fixture();
    const created = await createConnection(app);
    expect(created.credentialConfigured).toBe(true);
    expect(created.credentialKind).toBe('env');

    const tested = await app.request(
      `/api/engine-connections/${created.id}/test`,
      json({}),
    );
    expect(tested.status).toBe(200);
    const testBody = (await tested.json()) as {
      check: { ok: boolean; status: string; models: unknown[] };
      connection: { status: string; credentialRef?: string };
    };
    expect(testBody.check.ok).toBe(true);
    expect(testBody.check.status).toBe('connected');
    expect(testBody.check.models).toHaveLength(1);
    expect(testBody.connection.status).toBe('connected');
    expect(testBody.connection.credentialRef).toBeUndefined();
    expect(JSON.stringify(testBody)).not.toContain('test-key');
    expect(calls).toEqual([['--version'], ['models', '--verbose']]);

    const discovered = await app.request(
      `/api/engine-connections/${created.id}/discover`,
      json({}),
    );
    expect(discovered.status).toBe(200);
    const discoverBody = (await discovered.json()) as {
      report: { models: Array<{ modelId: string }> };
      connection: { status: string };
    };
    expect(discoverBody.report.models[0].modelId).toBe(
      'nvidia/nemotron-3-ultra-550b-a55b',
    );
    expect(discoverBody.connection.status).toBe('connected');
    const stored = (await (
      await app.request('/api/engines/opencode')
    ).json()) as { models: Array<{ modelId: string }> };
    expect(stored.models[0].modelId).toBe('nvidia/nemotron-3-ultra-550b-a55b');
  });

  it('rejects raw secrets in connection config', async () => {
    const { app } = fixture();
    const response = await app.request(
      '/api/engine-connections',
      json({
        engineId: 'opencode',
        label: 'Leaky',
        credentialRef: 'env:NVIDIA_API_KEY',
        config: { apiKey: 'raw-secret' },
      }),
    );
    expect(response.status).toBe(400);
  });

  it('reports a missing credential reference honestly', async () => {
    const { app } = fixture();
    const created = await app.request(
      '/api/engine-connections',
      json({
        engineId: 'opencode',
        label: 'Missing key',
        credentialRef: 'env:MISSING_KEY',
        config: { providerId: 'nvidia' },
      }),
    );
    const connection = (await created.json()) as { id: string };
    const tested = await app.request(
      `/api/engine-connections/${connection.id}/test`,
      json({}),
    );
    expect(tested.status).toBe(400);
    const body = (await tested.json()) as {
      code: string;
      connection: { status: string };
    };
    expect(body.code).toBe('auth');
    expect(body.connection.status).toBe('error');
  });
});
