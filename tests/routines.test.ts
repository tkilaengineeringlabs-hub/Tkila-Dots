import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { lastValueFrom, toArray } from 'rxjs';
import type { RunAgentInput } from '@ag-ui/core';
import { Store } from '../src/server/store';
import { WorkspaceStore } from '../src/server/workspace';
import { Runner } from '../src/server/runner';
import { routineRoutes } from '../src/server/routine-routes';
import { RoutineScheduler } from '../src/server/routine-scheduler';
import { nextRoutineRun, scheduledInstant } from '../src/server/routine-time';
import { routineInput, type RoutineInput } from '../src/shared/routines';
import { DotAgent } from '../src/server/dot-agent';
import type { Platform } from '../src/server/platform';
import { completion } from './fixtures/model-stream';
const cleanup: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  cleanup
    .reverse()
    .splice(0)
    .forEach((fn) => fn());
});
const now = Date.parse('2026-10-05T13:00:00Z');
const daily: RoutineInput = {
  name: 'Research',
  objective: 'Analyze zircon documents',
  context: '',
  timezone: 'America/Mexico_City',
  schedule: {
    kind: 'daily',
    time: '09:00',
    startDate: '2026-10-05',
    everyDays: 1,
    weekdays: [],
  },
};
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'tkila-routines-')),
    file = join(dir, 'test.sqlite'),
    store = new Store(file),
    workspace = new WorkspaceStore(file, 'owner');
  cleanup.push(() => {
    workspace.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const dot = workspace.dots()[0];
  const platform = {
    workspace,
    setup: () => ({ missing: [] }),
    createConversation: vi.fn(
      async (dotId: string, title: string, taskOnly: boolean) =>
        workspace.bindThread(randomUUID(), dotId, title, taskOnly),
    ),
  } as unknown as Platform;
  return { file, store, workspace, dot, platform };
}
it('calculates calendar schedules in IANA zones, DST gaps and folds without duplicate local times', () => {
  expect(nextRoutineRun(daily.schedule, daily.timezone, now)).toBe(
    Date.parse('2026-10-05T15:00:00Z'),
  );
  expect(scheduledInstant('2026-03-08', '02:30', 'America/New_York')).toBe(
    Date.parse('2026-03-08T07:00:00Z'),
  );
  expect(scheduledInstant('2026-11-01', '01:30', 'America/New_York')).toBe(
    Date.parse('2026-11-01T05:30:00Z'),
  );
  expect(
    nextRoutineRun(
      { ...daily.schedule, time: '01:30', startDate: '2026-10-01' },
      'America/New_York',
      Date.parse('2026-11-01T05:31:00Z'),
    ),
  ).toBe(Date.parse('2026-11-02T06:30:00Z'));
  expect(
    nextRoutineRun(
      { ...daily.schedule, kind: 'interval', everyDays: 2 },
      daily.timezone,
      Date.parse('2026-10-06T15:01:00Z'),
    ),
  ).toBe(Date.parse('2026-10-07T15:00:00Z'));
  expect(
    nextRoutineRun(
      { ...daily.schedule, kind: 'weekly', weekdays: [5] },
      daily.timezone,
      now,
    ),
  ).toBe(Date.parse('2026-10-09T15:00:00Z'));
  expect(
    routineInput.safeParse({ ...daily, timezone: 'Invalid/Zone' }).success,
  ).toBe(false);
});
it('persists overdue occurrences across restart, atomically creates one real Task and skips overlapping runs', async () => {
  const f = fixture(),
    routine = f.store.routines.save(f.dot.id, daily, undefined, now);
  const due = Date.parse('2026-10-05T15:00:01Z');
  f.store.routines.reserveDue(due);
  f.store.routines.reserveDue(due);
  const reopened = new Store(f.file);
  expect(reopened.routines.occurrences(routine.id)).toHaveLength(1);
  const occurrence = reopened.routines.claim(due)!;
  const thread = f.workspace.bindThread(
    'routine-thread',
    f.dot.id,
    'Research',
    true,
  );
  const task = reopened.routines.dispatch(occurrence, thread.id, due)!;
  expect(task.kind).toBe('dot');
  expect(task.routineId).toBe(routine.id);
  expect(task.automatic).toBe(1);
  expect(
    reopened.routines.dispatch(occurrence, thread.id, due),
  ).toBeUndefined();
  expect(reopened.tasks()).toHaveLength(1);
  reopened.routines.reserveDue(Date.parse('2026-10-06T15:00:01Z'));
  expect(reopened.routines.occurrences(routine.id)[0].status).toBe('skipped');
  expect(reopened.routines.get(routine.id)?.nextRunAt).toBe(
    Date.parse('2026-10-07T15:00:00Z'),
  );
  reopened.close();
});
it('manual execution leaves nextRunAt unchanged, prevents duplicates, pauses and resumes without browser timers', async () => {
  const f = fixture(),
    routine = f.store.routines.save(f.dot.id, daily, undefined, now);
  const next = routine.nextRunAt;
  const scheduler = new RoutineScheduler(f.store, f.platform);
  const task = await scheduler.runNow(routine.id);
  expect(task?.routineId).toBe(routine.id);
  expect(task?.automatic).toBe(0);
  expect(f.store.routines.get(routine.id)?.nextRunAt).toBe(next);
  await expect(scheduler.runNow(routine.id)).rejects.toThrow('still active');
  f.store.action(task!.id, 'cancel');
  f.store.routines.toggle(routine.id, false, now);
  f.store.routines.reserveDue(Date.parse('2026-10-06T15:01:00Z'));
  expect(f.store.routines.occurrences(routine.id)).toHaveLength(1);
  f.store.routines.toggle(routine.id, true, Date.parse('2026-10-06T15:01:00Z'));
  expect(f.store.routines.get(routine.id)?.nextRunAt).toBe(
    Date.parse('2026-10-07T15:00:00Z'),
  );
});
it('bounds transient retries, never retries sensitive writes and persists notifications', () => {
  const f = fixture(),
    routine = f.store.routines.save(f.dot.id, daily, undefined, now);
  f.store.routines.reserveDue(Date.parse('2026-10-05T15:00:01Z'));
  const occurrence = f.store.routines.claim()!;
  const thread = f.workspace.bindThread(
    'retry-thread',
    f.dot.id,
    'Retry',
    true,
  );
  const task = f.store.routines.dispatch(occurrence, thread.id)!;
  const claim = f.store.claim()!;
  f.store.fail(claim, 'HTTP 503 network error');
  expect(f.store.task(task.id)?.retryCount).toBe(1);
  expect(f.store.task(task.id)?.status).toBe('queued');
  expect(f.store.claim()).toBeNull();
  const retry = f.store.claim(Date.now() + 61000)!;
  f.store.fail(retry, 'HTTP 503 network error');
  expect(f.store.task(task.id)?.status).toBe('failed');
  expect(f.store.routines.notifications().map((n) => n.kind)).toEqual([
    'failed',
    'retry',
  ]);
  const notification = f.store.routines.notifications()[0];
  f.store.routines.readNotification(notification.id);
  expect(f.store.routines.notifications()[0].readAt).not.toBeNull();
  const manual = f.store.createTask('Protected write', null, {
    dotId: f.dot.id,
    threadId: thread.id,
    context: '',
  });
  const id = f.store.routines.reserveManual(routine.id),
    generation = f.store.routines.claim(Date.now(), id)!;
  const automatic = f.store.routines.dispatch(
    { ...generation, manual: 0 },
    thread.id,
  )!;
  f.store.action(manual.id, 'cancel');
  const protectedClaim = f.store.claim()!;
  f.store.event(automatic.id, protectedClaim.lease, 'Tool: create_space_page');
  f.store.fail(protectedClaim, 'HTTP 503 network error');
  expect(f.store.task(automatic.id)?.status).toBe('failed');
});
it('automatic Computer execution waits for explicit approval even when ordinary Tasks do not require it', async () => {
  const f = fixture();
  const routine = f.store.routines.save(f.dot.id, daily, undefined, now);
  const occurrenceId = f.store.routines.reserveManual(routine.id),
    occurrence = f.store.routines.claim(Date.now(), occurrenceId)!;
  const thread = f.workspace.bindThread(
    'approval-thread',
    f.dot.id,
    'Approval',
    true,
  );
  const task = f.store.routines.dispatch(occurrence, thread.id)!;
  f.store.claim();
  const config = {
    intelligenceKey: 'fixture',
    apiKey: 'fixture',
    model: 'fixture',
    baseUrl: 'https://unused.invalid/v1',
    runtimeUrl: '',
    voiceName: 'marin',
    slackUsers: [],
    computerSupervisorUrl: 'http://unused.invalid',
    computerSupervisorToken: 'fixture',
    computerToken: 'fixture',
  };
  const request: RunAgentInput = {
    threadId: thread.id,
    runId: 'run',
    state: {},
    context: [],
    messages: [{ id: 'user', role: 'user', content: 'Run a command' }],
    tools: [],
    forwardedProps: {},
  };
  vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(
      completion(
        {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: 'exec',
              type: 'function',
              function: {
                name: 'computer_exec',
                arguments: JSON.stringify({
                  command: 'echo approved',
                  timeoutMs: 1000,
                }),
              },
            },
          ],
        },
        'tool_calls',
      ),
    )
    .mockResolvedValue(completion({ role: 'assistant', content: 'Waiting.' }));
  await lastValueFrom(
    new DotAgent(f.store, f.workspace, config, f.dot.id)
      .run(request)
      .pipe(toArray()),
  ).catch(() => {});
  expect(f.store.task(task.id)?.phase).toBe('waiting_approval');
  expect(f.store.task(task.id)?.approvalAction).toMatchObject({
    tool: 'computer_exec',
    effect: 'execute',
    input: { command: 'echo approved' },
  });
  expect(f.store.routines.notifications()[0].kind).toBe('approval');
  f.store.rejectApproval(task.id);
  expect(f.store.task(task.id)?.status).toBe('cancelled');
  expect(f.store.claim()).toBeNull();
});
it('the existing Runner loop materializes and executes a Routine Task and recovers provisioning leases', async () => {
  const f = fixture();
  const schedule = {
    ...daily,
    schedule: {
      ...daily.schedule,
      kind: 'once' as const,
      startDate: '2026-10-05',
    },
  };
  const routine = f.store.routines.save(f.dot.id, schedule, undefined, now);
  f.store.routines.reserveDue(Date.parse('2026-10-05T15:01:00Z'));
  const first = f.store.routines.claim(100)!;
  expect(f.store.routines.claim(101)).toBeUndefined();
  const recovered = f.store.routines.claim(180101)!;
  expect(recovered.id).toBe(first.id);
  expect(recovered.lease).not.toBe(first.lease);
  expect(f.store.routines.dispatch(first, 'stale')).toBeUndefined();
  f.store.routines.releaseOccurrence(recovered);
  const scheduler = new RoutineScheduler(f.store, f.platform);
  const execute = vi.fn(async () => ({
    text: 'Real executor result',
    sources: [],
    sample: false,
  }));
  const runner = new Runner(
    f.store,
    { mode: 'live', baseUrl: '' },
    execute,
    scheduler,
  );
  await runner.tick();
  expect(execute).toHaveBeenCalledTimes(1);
  expect(f.store.routines.get(routine.id)?.enabled).toBe(false);
  expect(f.store.tasks()[0].status).toBe('completed');
  expect(f.store.routines.notifications()[0].kind).toBe('completed');
});
it('bounds abandoned provisioning leases and coalesces overdue recurrences after downtime', () => {
  const f = fixture();
  const routine = f.store.routines.save(f.dot.id, daily, undefined, now);
  const overdue = Date.parse('2026-10-10T16:00:00Z');
  f.store.routines.reserveDue(overdue);
  expect(f.store.routines.occurrences(routine.id)).toHaveLength(1);
  expect(f.store.routines.get(routine.id)?.nextRunAt).toBe(
    Date.parse('2026-10-11T15:00:00Z'),
  );
  f.store.routines.claim(100);
  f.store.routines.claim(180101);
  expect(f.store.routines.claim(360102)).toBeUndefined();
  expect(f.store.routines.occurrences(routine.id)[0].status).toBe('failed');
  expect(f.store.routines.notifications()[0].kind).toBe('routine_failed');
});
it('never replays an automatic task after an expired lease with a potentially effectful action', () => {
  const f = fixture();
  f.store.routines.save(f.dot.id, daily, undefined, now);
  f.store.routines.reserveDue(Date.parse('2026-10-05T15:01:00Z'));
  const occurrence = f.store.routines.claim()!;
  const task = f.store.routines.dispatch(occurrence, 'effect-thread')!;
  const claim = f.store.claim(100)!;
  f.store.event(task.id, claim.lease, 'Tool: create_space_page');
  expect(f.store.claim(180101)).toBeNull();
  expect(f.store.task(task.id)?.status).toBe('failed');
  expect(f.store.routines.notifications()[0].kind).toBe('failed');
});
it('invalidates provisioning on edit or pause, and preserves task history on deletion', async () => {
  const f = fixture();
  const routine = f.store.routines.save(f.dot.id, daily, undefined, now);
  f.store.routines.reserveDue(Date.parse('2026-10-05T15:01:00Z'));
  const old = f.store.routines.claim()!;
  f.store.routines.save(
    f.dot.id,
    { ...daily, name: 'Changed' },
    routine.id,
    now,
  );
  expect(f.store.routines.dispatch(old, 'stale')).toBeUndefined();
  const scheduler = new RoutineScheduler(f.store, f.platform);
  const task = await scheduler.runNow(routine.id);
  f.store.routines.remove(routine.id);
  expect(f.store.routines.list()).toHaveLength(0);
  expect(f.store.task(task!.id)?.routineId).toBe(routine.id);
});

it('validates route schedules, scopes routines per Dot, and preserves edits and read notifications across reopening SQLite', async () => {
  const f = fixture();
  const scheduler = new RoutineScheduler(f.store, f.platform);
  const app = routineRoutes(f.store, f.platform, scheduler);
  const request = (path: string, method = 'GET', data?: unknown) =>
    app.request(path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
  const future = {
    ...daily,
    schedule: { ...daily.schedule, startDate: '2099-01-01' },
  };
  expect(
    (
      await request(`/dots/${f.dot.id}/routines`, 'POST', {
        ...future,
        timezone: '+03:00',
      })
    ).status,
  ).toBe(400);
  const created = await request(`/dots/${f.dot.id}/routines`, 'POST', future);
  expect(created.status).toBe(201);
  const routine = await created.json();
  expect(
    await (await request(`/dots/${f.dot.id}/routines`)).json(),
  ).toHaveLength(1);
  const other = f.workspace.createDot(
    f.workspace.spaces()[0].id,
    'Other',
    'Instructions',
    true,
    true,
  );
  expect(
    await (await request(`/dots/${other.id}/routines`)).json(),
  ).toHaveLength(0);
  await request(`/routines/${routine.id}/enabled`, 'POST', { enabled: false });
  await request(`/routines/${routine.id}`, 'PUT', {
    ...future,
    name: 'Edited while paused',
  });
  expect(f.store.routines.get(routine.id)?.enabled).toBe(false);
  const next = f.store.routines.get(routine.id)?.nextRunAt;
  const executed = await request(`/routines/${routine.id}/run`, 'POST', {});
  expect(executed.status).toBe(201);
  const task = await executed.json();
  expect(f.store.routines.get(routine.id)?.nextRunAt).toBe(next);
  expect(
    (await request(`/routines/${routine.id}/run`, 'POST', {})).status,
  ).toBe(409);
  const claim = f.store.claim()!;
  f.store.finish(claim, { text: 'Actual result', sources: [], sample: false });
  const notification = f.store.routines.notifications()[0];
  await request(`/notifications/${notification.id}/read`, 'POST', {});
  const reopened = new Store(f.file);
  expect(reopened.routines.notifications()[0].readAt).not.toBeNull();
  expect(reopened.routines.get(routine.id)?.name).toBe('Edited while paused');
  expect(reopened.detail(task.id)?.runs[0].result?.text).toBe('Actual result');
  reopened.close();
  await request(`/routines/${routine.id}`, 'DELETE');
  expect((await request(`/routines/${routine.id}`)).status).toBe(404);
  expect(f.store.task(task.id)).toBeDefined();
});

it('does not replay automatic writes on graceful shutdown either', () => {
  const f = fixture();
  f.store.routines.save(f.dot.id, daily, undefined, now);
  f.store.routines.reserveDue(Date.parse('2026-10-05T15:01:00Z'));
  const occurrence = f.store.routines.claim()!;
  const task = f.store.routines.dispatch(occurrence, 'shutdown-thread')!;
  const claim = f.store.claim()!;
  f.store.event(task.id, claim.lease, 'Tool: computer_exec');
  f.store.release(claim, 'Server stopping; queued for restart.');
  expect(f.store.task(task.id)?.status).toBe('failed');
  expect(f.store.claim()).toBeNull();
});
