import { afterEach, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/server/store';
import { WorkspaceStore } from '../src/server/workspace';
import { Platform } from '../src/server/platform';
import { completion } from './fixtures/model-stream';
import type { AgentRunStep } from '../src/shared/agent-runs';
const cleanup: (() => void)[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  cleanup
    .splice(0)
    .reverse()
    .forEach((fn) => fn());
});
function crash(mode: string) {
  const dir = mkdtempSync(join(tmpdir(), 'tkila-crash-recovery-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const key = randomBytes(32).toString('base64');
  const killed = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'tests/fixtures/recovery-worker.ts', dir, mode],
    { env: { ...process.env, RECOVERY_FIXTURE_KEY: key }, timeout: 20000 },
  );
  expect(killed.signal, killed.stderr.toString()).toBe('SIGKILL');
  const marker = JSON.parse(readFileSync(join(dir, 'marker.json'), 'utf8')) as {
    runId: string;
    taskId: string;
    dotId: string;
    projectId: string;
    approvalId?: string;
    steps: AgentRunStep[];
  };
  const file = join(dir, 'workspace.sqlite');
  const store = new Store(file),
    workspace = new WorkspaceStore(file, 'owner');
  cleanup.push(() => {
    workspace.close();
    store.close();
  });
  const config = {
    baseUrl: 'https://model.fixture/v1',
    runtimeUrl: '',
    voiceName: 'marin',
    slackUsers: [],
    connectorEncryptionKey: key,
    apiKey: 'fixture-model',
    intelligenceKey: 'fixture-intelligence',
    model: 'custom-model',
  };
  const platform = new Platform(store, workspace, config);
  return { dir, file, store, workspace, platform, marker, key, config };
}
it.each(['running', 'waiting_tool', 'read', 'write', 'command'])(
  'SIGKILL after %s restores the same Task/run, confirmed steps and durable tool results',
  async (mode) => {
    const f = crash(mode),
      run = f.workspace.runs.get(f.marker.runId)!;
    expect(run.status).toBe('queued');
    expect(f.workspace.runs.byTask(f.marker.taskId)?.id).toBe(f.marker.runId);
    expect(f.workspace.runs.list()).toHaveLength(1);
    for (const step of f.marker.steps.filter(
      (step) => step.status === 'completed',
    ))
      expect(
        f.workspace.runs
          .steps(run.id)
          .find((current) => current.id === step.id),
      ).toEqual(step);
    if (!['running', 'waiting_tool'].includes(mode))
      expect(
        f.workspace.runs
          .messages(run.id)
          ?.some((message) => message.role === 'tool'),
      ).toBe(true);
    const action = vi.spyOn(f.platform.developer, 'action');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      completion({
        role: 'assistant',
        content: 'Finished using the confirmed tool evidence.',
      }),
    );
    const claim = f.store.claim()!;
    expect(claim.id).toBe(f.marker.taskId);
    const text = await f.platform.turn(
      'thread',
      claim.prompt,
      new AbortController().signal,
      { opendotsSource: 'dot_task', taskId: claim.id },
    );
    f.store.finish(claim, { text, sources: [], sample: false });
    expect(f.workspace.runs.get(run.id)?.status).toBe('completed');
    expect(f.store.task(claim.id)?.status).toBe('completed');
    expect(action).not.toHaveBeenCalled();
    const events = f.workspace.runs.steps(run.id).map((step) => step.summary);
    expect(events).toEqual(
      expect.arrayContaining(['interrupted', 'recovering', 'resumed']),
    );
    if (mode === 'write')
      expect(readFileSync(join(f.dir, 'project/App.tsx'), 'utf8')).toBe(
        'export const count = 1;\n',
      );
    if (mode === 'command')
      expect(
        readFileSync(join(f.dir, 'project/command-count.txt'), 'utf8'),
      ).toBe('executed\n');
  },
);
it('confirmed WRITE is deduplicated with a fresh call ID and the replay itself survives another restart', () => {
  const f = crash('write'),
    args = {
      projectId: f.marker.projectId,
      path: 'App.tsx',
      expectedHash: (
        f.workspace.runs.outputs(f.marker.runId).get('read') as { hash: string }
      ).hash,
      contentLines: ['export const count = 1;', ''],
    };
  f.workspace.runs.start(f.marker.runId);
  const cached = f.workspace.runs.reserve(
    f.marker.runId,
    f.workspace.runs.messages(f.marker.runId)!,
    {
      id: 'alias',
      type: 'function',
      function: { name: 'project_edit_file', arguments: JSON.stringify(args) },
    },
    args,
    'write',
  );
  expect(cached.replay).toBe(true);
  const second = new WorkspaceStore(f.file, 'owner');
  cleanup.push(() => second.close());
  new Platform(f.store, second, f.config);
  expect(
    second.runs
      .messages(f.marker.runId)
      ?.find(
        (message) => message.role === 'tool' && message.toolCallId === 'alias',
      ),
  ).toBeDefined();
  expect(second.runs.get(f.marker.runId)?.toolCount).toBe(2);
  expect(second.runs.list()).toHaveLength(1);
});
it('uncertain project WRITE requires explicit reconciliation, verifies actual SHA and never writes again', async () => {
  const f = crash('uncertain_write');
  expect(f.workspace.runs.get(f.marker.runId)).toMatchObject({
    status: 'recovery_required',
    error: 'uncertain_effect',
  });
  expect(f.store.task(f.marker.taskId)).toMatchObject({
    status: 'paused',
    phase: 'recovery_required',
  });
  const path = join(f.dir, 'project/App.tsx'),
    before = statSync(path).mtimeMs;
  const action = vi.spyOn(f.platform.developer, 'action');
  await f.platform.agentRunner.resume(f.marker.runId);
  await f.platform.agentRunner.resume(f.marker.runId);
  expect(f.workspace.runs.get(f.marker.runId)?.status).toBe('queued');
  expect(statSync(path).mtimeMs).toBe(before);
  expect(action.mock.calls.map((call) => call[1])).toEqual([
    'project_read_file',
  ]);
  expect(f.workspace.runs.outputs(f.marker.runId).get('write')).toMatchObject({
    reconciled: true,
    status: 'completed',
  });
  expect(f.store.task(f.marker.taskId)?.status).toBe('queued');
});
it('uncertain COMMAND is not rerun on restart, retry, polling or explicit resume; cancel preserves history', async () => {
  const f = crash('uncertain_command');
  expect(f.workspace.runs.get(f.marker.runId)?.status).toBe(
    'recovery_required',
  );
  await f.platform.agentRunner.tick();
  await f.platform.agentRunner.tick();
  await expect(f.platform.agentRunner.resume(f.marker.runId)).rejects.toThrow(
    'reconciliation_required',
  );
  expect(() => f.platform.agentRunner.retry(f.marker.runId)).toThrow(
    'retry_blocked',
  );
  expect(readFileSync(join(f.dir, 'project/command-count.txt'), 'utf8')).toBe(
    'executed\n',
  );
  f.platform.agentRunner.cancel(f.marker.runId);
  expect(f.store.task(f.marker.taskId)?.status).toBe('cancelled');
  expect(f.workspace.runs.get(f.marker.runId)?.status).toBe('cancelled');
  expect(
    f.workspace.runs
      .steps(f.marker.runId)
      .filter((step) => step.status === 'completed').length,
  ).toBeGreaterThanOrEqual(2);
  await expect(f.platform.agentRunner.resume(f.marker.runId)).rejects.toThrow(
    'recovery_blocked',
  );
});
it.each(['approval', 'approval_gap', 'approval_task_gap'])(
  'pending approval survives SIGKILL at %s boundary; approval resumes SAME run once',
  async (mode) => {
    const f = crash(mode);
    expect(f.workspace.runs.get(f.marker.runId)?.status).toBe(
      'waiting_approval',
    );
    expect(f.platform.connectors.request(f.marker.approvalId!).status).toBe(
      'pending',
    );
    expect(f.store.task(f.marker.taskId)?.phase).toBe('waiting_approval');
    const before = f.workspace.runs
      .steps(f.marker.runId)
      .filter((step) => step.type === 'tool')
      .map((step) => step.id);
    const decisions = await Promise.allSettled([
      f.platform.connectors.decide(f.marker.approvalId!, true),
      f.platform.connectors.decide(f.marker.approvalId!, true),
    ]);
    expect(
      decisions.filter((decision) => decision.status === 'fulfilled'),
    ).toHaveLength(1);
    await f.platform.agentRunner.tick();
    expect(f.workspace.runs.get(f.marker.runId)?.status).toBe('queued');
    expect(
      f.workspace.runs
        .steps(f.marker.runId)
        .filter((step) => step.type === 'tool')
        .map((step) => step.id),
    ).toEqual(before);
    expect(readFileSync(join(f.dir, 'project/App.tsx'), 'utf8')).toBe(
      'export const count = 1;\n',
    );
    expect(f.workspace.runs.byTask(f.marker.taskId)?.id).toBe(f.marker.runId);
    expect(f.workspace.runs.list()).toHaveLength(1);
  },
);
it('retry after recovered read/model failure retains same run and confirmed steps; duplicate retry is refused', () => {
  const f = crash('read');
  f.workspace.runs.start(f.marker.runId);
  f.workspace.runs.set(f.marker.runId, 'failed', 'model_failed');
  f.platform.agentRunner.retry(f.marker.runId);
  expect(() => f.platform.agentRunner.retry(f.marker.runId)).toThrow(
    'retry_blocked',
  );
  expect(f.workspace.runs.byTask(f.marker.taskId)?.id).toBe(f.marker.runId);
  expect(
    f.workspace.runs
      .steps(f.marker.runId)
      .some(
        (step) =>
          step.tool === 'project_read_file' && step.status === 'completed',
      ),
  ).toBe(true);
});
it('Routine skips overlap after restart and repeated identity requests cannot create a second run', () => {
  const f = crash('routine'),
    task = f.store.task(f.marker.taskId)!;
  expect(task.routineId).toBeTruthy();
  expect(() => f.store.routines.reserveManual(task.routineId!)).toThrow(
    'still active',
  );
  for (let i = 0; i < 3; i++)
    expect(f.platform.ensureTaskRun(task)?.id).toBe(f.marker.runId);
  expect(f.workspace.runs.list()).toHaveLength(1);
});
it('corrupt checkpoint keeps explicit recovery state instead of pretending to finish or replaying confirmed writes', async () => {
  const f = crash('write'),
    db = new DatabaseSync(f.file);
  db.prepare(
    "UPDATE agent_runs SET checkpoint='invalid-json',status='running',workerPid=2147483647 WHERE id=?",
  ).run(f.marker.runId);
  db.close();
  const reopened = new WorkspaceStore(f.file, 'owner');
  cleanup.push(() => reopened.close());
  const platform = new Platform(f.store, reopened, f.config);
  expect(reopened.runs.get(f.marker.runId)).toMatchObject({
    status: 'recovery_required',
    error: 'checkpoint_invalid',
  });
  await expect(platform.agentRunner.resume(f.marker.runId)).rejects.toThrow();
  expect(readFileSync(join(f.dir, 'project/App.tsx'), 'utf8')).toBe(
    'export const count = 1;\n',
  );
  expect(reopened.runs.get(f.marker.runId)?.result).toBeNull();
});
