import { Hono } from 'hono';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { engineRoutes } from '../src/server/engine-routes';
import { defaultEngineRegistry } from '../src/server/engines/descriptors';
import { openCodeAdapter } from '../src/server/engines/opencode';
import { codexAdapter } from '../src/server/engines/codex';
import { ConnectorVault } from '../src/server/connectors/vault';
import { WorkspaceStore } from '../src/server/workspace';
import { engineOperations } from '../src/shared/engines';

const cleanup: (() => void)[] = [];

afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'tkila-engines-')),
    file = join(directory, 'workspace.sqlite'),
    workspace = new WorkspaceStore(file, 'owner'),
    dot = workspace.dots()[0],
    vault = new ConnectorVault(randomBytes(32).toString('base64')),
    engines = defaultEngineRegistry(),
    app = new Hono().route(
      '/api',
      engineRoutes({ workspace, engines, engineCredential: () => null }),
    );
  workspace.engines.configure(vault);
  workspace.engines.protectSecrets(['super-secret-token-value']);
  cleanup.push(() => {
    workspace.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { directory, file, workspace, dot, vault, engines, app };
}

function fixtureWithAdapters() {
  const directory = mkdtempSync(join(tmpdir(), 'tkila-engines-')),
    file = join(directory, 'workspace.sqlite'),
    workspace = new WorkspaceStore(file, 'owner'),
    dot = workspace.dots()[0],
    vault = new ConnectorVault(randomBytes(32).toString('base64')),
    engines = defaultEngineRegistry(
      { codex: codexAdapter, opencode: openCodeAdapter },
      {
        env: process.env,
        resolveCredential: () => null,
      },
    ),
    app = new Hono().route(
      '/api',
      engineRoutes({ workspace, engines, engineCredential: () => null }),
    );
  workspace.engines.configure(vault);
  workspace.engines.protectSecrets(['super-secret-token-value']);
  cleanup.push(() => {
    workspace.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { directory, file, workspace, dot, vault, engines, app };
}

const json = (body: unknown, method = 'POST') => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

describe('engine descriptors', () => {
  it('reports honest capabilities and keeps adapters opt-in', async () => {
    const { engines, app } = fixture();
    expect(engines.list().map((engine) => engine.id)).toEqual([
      'codex',
      'opencode',
    ]);
    for (const engine of engines.list())
      for (const operation of engineOperations)
        expect(['supported', 'partial', 'unsupported']).toContain(
          engine.capabilities[operation],
        );
    expect(engines.hasAdapter('opencode')).toBe(false);
    expect(() => engines.adapter('opencode')).toThrow(
      'adapter is not installed',
    );
    const response = await app.request('/api/engines');
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      engines: Array<{ adapterInstalled: boolean }>;
    };
    expect(body.engines.every((engine) => !engine.adapterInstalled)).toBe(true);
  });
});

describe('engine connections', () => {
  it('persists credential references but never returns them from the API', async () => {
    const { workspace, app } = fixture();
    const created = await app.request(
      '/api/engine-connections',
      json({
        engineId: 'opencode',
        label: 'NVIDIA NIM',
        credentialRef: 'env:NVIDIA_API_KEY',
        config: { baseUrl: 'https://integrate.api.nvidia.com/v1' },
      }),
    );
    expect(created.status).toBe(201);
    const connection = (await created.json()) as Record<string, unknown>;
    expect(connection.credentialConfigured).toBe(true);
    expect(connection.credentialKind).toBe('env');
    expect(connection).not.toHaveProperty('credentialRef');
    expect(
      workspace.engines.connection(String(connection.id))?.credentialRef,
    ).toBe('env:NVIDIA_API_KEY');

    const list = await app.request('/api/engine-connections');
    expect(list.status).toBe(200);
    const body = (await list.json()) as {
      connections: Array<Record<string, unknown>>;
    };
    expect(body.connections).toHaveLength(1);
    expect(body.connections[0]).not.toHaveProperty('credentialRef');
  });

  it('validates engine and credential reference combinations', async () => {
    const { app } = fixture();
    expect(
      (
        await app.request(
          '/api/engine-connections',
          json({
            engineId: 'opencode',
            label: 'Bad reference',
            credentialRef: 'plain-secret',
          }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await app.request(
          '/api/engine-connections',
          json({
            engineId: 'unknown',
            label: 'Unknown engine',
          }),
        )
      ).status,
    ).toBe(400);
  });

  it('prevents deleting a connection assigned to a Dot', async () => {
    const { workspace, dot, app } = fixture();
    const connection = workspace.engines.saveConnection({
      dotId: null,
      engineId: 'opencode',
      label: 'Shared',
      credentialRef: null,
      config: {},
      enabled: true,
    });
    workspace.engines.saveDotConfig(dot.id, {
      engineId: 'opencode',
      providerId: 'nvidia',
      modelId: 'nvidia/nemotron-3-ultra-550b-a55b',
      reasoning: null,
      connectionId: connection.id,
      fallbacks: [],
      autonomy: 'supervised',
      repositoryId: null,
    });
    expect(
      (
        await app.request(`/api/engine-connections/${connection.id}`, {
          method: 'DELETE',
        })
      ).status,
    ).toBe(409);
  });
});

describe('Dot engine configuration', () => {
  it('validates targets and increments the persisted version', async () => {
    const { workspace, dot, app } = fixtureWithAdapters();
    const connection = workspace.engines.saveConnection({
      dotId: dot.id,
      engineId: 'opencode',
      label: 'Dot NVIDIA',
      credentialRef: 'vault:nvidia/default',
      config: {},
      enabled: true,
    });
    const input = {
      engineId: 'opencode',
      providerId: 'nvidia',
      modelId: 'nvidia/nemotron-3-ultra-550b-a55b',
      reasoning: 'high',
      connectionId: connection.id,
      fallbacks: [
        {
          engineId: 'codex',
          providerId: 'openai',
          modelId: 'gpt-5-codex',
          reasoning: null,
          connectionId: null,
        },
      ],
      autonomy: 'supervised',
      repositoryId: null,
    };
    const first = await app.request(
      `/api/dots/${dot.id}/engine`,
      json(input, 'PUT'),
    );
    expect(first.status).toBe(200);
    const firstBody = await first.clone().json();
    expect(firstBody).toMatchObject({ version: 1 });

    const second = await app.request(
      `/api/dots/${dot.id}/engine`,
      json({ ...input, autonomy: 'autonomous' }, 'PUT'),
    );
    expect(second.status).toBe(200);
    const secondBody = await second.clone().json();
    expect(secondBody).toMatchObject({
      version: 2,
      autonomy: 'autonomous',
      fallbacks: expect.any(Array),
    });
    expect(secondBody.fallbacks).toHaveLength(1);
    expect(workspace.engines.dotConfig(dot.id)?.version).toBe(2);

    const invalid = await app.request(
      `/api/dots/${dot.id}/engine`,
      json(
        {
          ...input,
          fallbacks: [
            {
              engineId: 'jules',
              providerId: 'google',
              modelId: 'jules',
              reasoning: null,
              connectionId: connection.id,
            },
          ],
        },
        'PUT',
      ),
    );
    expect(invalid.status).toBe(400);
  });
});

describe('engine jobs', () => {
  it('persists idempotent jobs, attempts, sanitized events, sealed checkpoints, artifacts and approvals', async () => {
    const { workspace, dot, file, app } = fixture();
    const job = workspace.engines.createJob({
      dotId: dot.id,
      objective: 'Implement the engine contract',
      idempotencyKey: 'phase-01',
    });
    const replay = workspace.engines.createJob({
      dotId: dot.id,
      objective: 'Different text is ignored for the same key',
      idempotencyKey: 'phase-01',
    });
    expect(replay.id).toBe(job.id);
    expect(workspace.engines.listJobs(dot.id)).toHaveLength(1);

    const running = workspace.engines.updateJob(job.id, {
      status: 'running',
      progress: 10,
    });
    expect(running.startedAt).not.toBeNull();

    const attempt = workspace.engines.startAttempt(job.id, {
      engineId: 'opencode',
      providerId: 'nvidia',
      modelId: 'nvidia/nemotron-3-ultra-550b-a55b',
      reasoning: 'high',
      connectionId: null,
    });
    expect(attempt.attemptNumber).toBe(1);
    workspace.engines.updateAttempt(attempt.id, {
      status: 'running',
      externalSessionId: 'session-1',
      usage: {
        inputTokens: 10,
        outputTokens: 20,
        totalTokens: 30,
        costUsd: null,
        currency: null,
        source: 'provider',
      },
    });

    workspace.engines.addEvent(
      job.id,
      {
        type: 'message',
        status: 'running',
        summary: 'Using super-secret-token-value for the request',
        data: { apiKey: 'super-secret-token-value', step: 1 },
      },
      attempt.id,
    );
    const checkpoint = workspace.engines.addCheckpoint(job.id, attempt.id, {
      summary: 'After the first edit',
      safeToResume: true,
      payload: { step: 1, apiKey: 'super-secret-token-value' },
    });
    const artifact = workspace.engines.addArtifact(job.id, attempt.id, {
      kind: 'patch',
      uri: 'git://patch/1',
      name: 'phase-01.patch',
      metadata: { token: 'super-secret-token-value' },
    });
    const approval = workspace.engines.addApproval(job.id, attempt.id, {
      kind: 'push',
      summary: 'Push the branch',
      details: { branch: 'feature/engines' },
    });
    workspace.engines.updateJob(job.id, {
      status: 'waiting_approval',
      progress: 50,
      modifiedFiles: ['src/server/engines/contract.ts'],
      testSummary: {
        passed: 3,
        failed: 0,
        skipped: 1,
        summary: 'Focused tests passed.',
      },
    });

    const detail = workspace.engines.detail(job.id)!;
    expect(detail.attempts).toHaveLength(1);
    expect(detail.events[0].summary).toContain('[REDACTED]');
    expect(detail.events[0].data).toMatchObject({ step: 1 });
    expect(detail.events[0].data).not.toHaveProperty('apiKey');
    expect(detail.artifacts[0].metadata).toMatchObject({
      token: '[REDACTED]',
    });
    expect(detail.latestCheckpoint?.id).toBe(checkpoint.id);
    expect(workspace.engines.checkpointPayload(checkpoint.id)).toEqual({
      step: 1,
    });
    expect(artifact.uri).toBe('git://patch/1');
    expect(
      workspace.engines.resolveApproval(approval.id, 'approved').status,
    ).toBe('approved');

    const database = new DatabaseSync(file);
    const raw = database
      .prepare('SELECT payload FROM engine_checkpoints WHERE id=?')
      .get(checkpoint.id);
    database.close();
    expect(String(raw?.payload)).toMatch(/^v1\./);

    const response = await app.request(`/api/engine-jobs/${job.id}`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      job: { id: string; status: string };
      events: Array<{ summary: string }>;
      latestCheckpoint: { id: string };
    };
    expect(body.job).toMatchObject({
      id: job.id,
      status: 'waiting_approval',
    });
    expect(body.events[0].summary).not.toContain('super-secret-token-value');
    expect(body.latestCheckpoint.id).toBe(checkpoint.id);
  });

  it('refuses to persist checkpoint payloads without a configured vault', () => {
    const workspace = new WorkspaceStore(':memory:', 'owner');
    cleanup.push(() => workspace.close());
    const dot = workspace.dots()[0];
    const job = workspace.engines.createJob({
      dotId: dot.id,
      objective: 'Checkpoint without vault',
    });
    const attempt = workspace.engines.startAttempt(job.id, {
      engineId: 'opencode',
      providerId: 'nvidia',
      modelId: 'nvidia/nemotron-3-ultra-550b-a55b',
    });
    expect(() =>
      workspace.engines.addCheckpoint(job.id, attempt.id, {
        summary: 'Secret checkpoint',
        safeToResume: true,
        payload: { secret: 'value' },
      }),
    ).toThrow('engine_checkpoint_locked');
    const metadataOnly = workspace.engines.addCheckpoint(job.id, attempt.id, {
      summary: 'Metadata only',
      safeToResume: true,
    });
    expect(metadataOnly.summary).toBe('Metadata only');
    expect(workspace.engines.checkpointPayload(metadataOnly.id)).toBeNull();
  });

  it('removes dot-scoped engine data without deleting shared connections', () => {
    const { workspace, dot } = fixture();
    const shared = workspace.engines.saveConnection({
      dotId: null,
      engineId: 'opencode',
      label: 'Shared',
      credentialRef: null,
      config: {},
      enabled: true,
    });
    const scoped = workspace.engines.saveConnection({
      dotId: dot.id,
      engineId: 'codex',
      label: 'Scoped',
      credentialRef: null,
      config: {},
      enabled: true,
    });
    workspace.engines.saveDotConfig(dot.id, {
      engineId: 'opencode',
      providerId: 'nvidia',
      modelId: 'nvidia/nemotron-3-ultra-550b-a55b',
      reasoning: null,
      connectionId: shared.id,
      fallbacks: [],
      autonomy: 'supervised',
      repositoryId: null,
    });
    const job = workspace.engines.createJob({
      dotId: dot.id,
      objective: 'Delete me',
    });
    const attempt = workspace.engines.startAttempt(job.id, {
      engineId: 'codex',
      providerId: 'openai',
      modelId: 'gpt-5-codex',
      reasoning: null,
      connectionId: scoped.id,
    });
    workspace.engines.addEvent(job.id, {
      type: 'lifecycle',
      status: null,
      summary: 'started',
      data: null,
    });
    workspace.engines.addCheckpoint(job.id, attempt.id, {
      summary: 'checkpoint',
      safeToResume: true,
    });
    workspace.engines.addArtifact(job.id, attempt.id, {
      kind: 'log',
      uri: 'file:///tmp/log',
      name: null,
      metadata: null,
    });
    workspace.engines.addApproval(job.id, attempt.id, {
      kind: 'plan',
      summary: 'Approve plan',
      details: null,
    });

    workspace.deleteDotData(dot.id);

    expect(workspace.dot(dot.id)).toBeUndefined();
    expect(workspace.engines.connection(scoped.id)).toBeUndefined();
    expect(workspace.engines.connection(shared.id)).toBeDefined();
    expect(workspace.engines.job(job.id)).toBeUndefined();
    expect(workspace.engines.attempt(attempt.id)).toBeUndefined();
    expect(workspace.engines.events(job.id)).toEqual([]);
    expect(workspace.engines.artifacts(job.id)).toEqual([]);
    expect(workspace.engines.approvals(job.id)).toEqual([]);
    expect(workspace.engines.dotConfig(dot.id)).toBeNull();
  });
});
