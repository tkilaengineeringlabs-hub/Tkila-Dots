import { Platform } from '../src/server/platform';
import { Runner } from '../src/server/runner';
import { dotTaskRoutes } from '../src/server/dot-task-routes';
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { lastValueFrom, toArray } from 'rxjs';
import { DatabaseSync } from 'node:sqlite';
import { DotAgent } from '../src/server/dot-agent';
import { WorkspaceStore } from '../src/server/workspace';
import { Store } from '../src/server/store';
import { ConnectorRegistry } from '../src/server/connectors/registry';
import { AgentRunner } from '../src/server/agent-runs/runner';
import { AgentRunStore } from '../src/server/agent-runs/store';
import { completion } from './fixtures/model-stream';
import { googleCapabilities } from '../src/shared/connectors';
import type { RunAgentInput } from '@ag-ui/core';
const clean: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  clean
    .splice(0)
    .reverse()
    .forEach((f) => f());
});
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'tkila-agent-run-')),
    file = join(dir, 'test.sqlite'),
    store = new Store(file),
    workspace = new WorkspaceStore(file, 'owner');
  clean.push(() => {
    workspace.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const config = {
    intelligenceKey: 'fixture-intelligence',
    apiKey: 'fixture-model',
    model: 'custom-model',
    baseUrl: 'https://model.fixture/v1',
    runtimeUrl: '',
    voiceName: 'marin',
    slackUsers: [],
    connectorEncryptionKey: randomBytes(32).toString('base64'),
    googleClientId: 'fixture-client',
    googleClientSecret: 'fixture-secret',
    googleRedirectUri: 'http://127.0.0.1:5173/api/connectors/google/callback',
  };
  const registry = new ConnectorRegistry(workspace, store, config),
    dot = workspace.dots()[0];
  workspace.runs.configure(registry.google.vault);
  workspace.bindThread('thread', dot.id, 'Run test');
  workspace.connectors.saveAccount({
    id: 'account',
    provider: 'google',
    externalAccountId: 'external',
    displayName: 't•••@example.test',
    credentials: registry.google.vault.seal(
      {
        accessToken: 'fixture-access-token',
        refreshToken: 'fixture-refresh-token',
        expiresAt: Date.now() + 3600000,
      },
      registry.google.context('account'),
    ),
    scopes: googleCapabilities.flatMap((c) => c.scopes),
  });
  for (const cap of [
    'gmail.search',
    'calendar.listEvents',
    'calendar.updateEvent',
    'calendar.createEvent',
    'gmail.createDraft',
  ])
    workspace.connectors.savePermission(
      dot.id,
      'account',
      cap,
      true,
      googleCapabilities.find((c) => c.id === cap)?.effect === 'read'
        ? 'never'
        : 'always',
    );
  const input: RunAgentInput = {
    threadId: 'thread',
    runId: 'sdk-run',
    state: {},
    context: [],
    tools: [],
    forwardedProps: {},
    messages: [
      {
        id: 'user-objective',
        role: 'user',
        content: 'Review mail and calendar, move Daniela and summarize.',
      },
    ],
  };
  const agent = () =>
    new DotAgent(store, workspace, config, dot.id, false, registry);
  return { dir, file, store, workspace, config, registry, dot, input, agent };
}
const event = {
  id: 'event',
  etag: '"v1"',
  summary: 'Daniela',
  status: 'confirmed',
  start: {
    dateTime: '2026-10-06T10:30:00-06:00',
    timeZone: 'America/Mexico_City',
  },
  end: {
    dateTime: '2026-10-06T11:00:00-06:00',
    timeZone: 'America/Mexico_City',
  },
};
function call(id: string, name: string, args: unknown) {
  return completion(
    {
      role: 'assistant',
      tool_calls: [
        {
          index: 0,
          id,
          type: 'function',
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    },
    'tool_calls',
  );
}
const search = () =>
  call('mail-call', 'gmail_search', { query: 'newer_than:1d' });
const list = () =>
  call('calendar-call', 'calendar_list_events', {
    timeMin: '2026-10-06T00:00:00-06:00',
    timeMax: '2026-10-07T00:00:00-06:00',
  });
const update = () =>
  call('update-call', 'calendar_update_event', {
    eventId: 'event',
    start: '2026-10-06T12:00:00-06:00',
  });
function transport(models: Response[]) {
  let current = structuredClone(event);
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const address = String(url);
    if (address.startsWith('https://model.fixture')) {
      const result = models.shift();
      if (!result) throw Error('No model fixture');
      return result;
    }
    if (init?.method === 'PATCH') {
      current = { ...current, ...JSON.parse(String(init.body)), etag: '"v2"' };
      return Response.json(current);
    }
    if (address.includes('/events/')) return Response.json(current);
    if (address.includes('/events')) return Response.json({ items: [current] });
    return Response.json({ messages: [{ id: 'mail-1' }, { id: 'mail-2' }] });
  });
}
const execute = (f: ReturnType<typeof fixture>) =>
  lastValueFrom(f.agent().run(f.input).pipe(toArray()));
function writes(network: ReturnType<typeof transport>) {
  return network.mock.calls.filter(([, init]) => init?.method === 'PATCH');
}

it('real TanStack loop performs Gmail then Calendar and stores only actual operational steps and final output', async () => {
  const f = fixture(),
    network = transport([
      search(),
      list(),
      completion({
        role: 'assistant',
        content: 'Found two emails and Daniela on the calendar.',
      }),
    ]);
  await execute(f);
  const run = f.workspace.runs.list()[0];
  expect(run).toMatchObject({
    sourceType: 'chat',
    status: 'completed',
    iterationCount: 3,
    toolCount: 2,
    result: 'Found two emails and Daniela on the calendar.',
  });
  expect(
    f.workspace.runs
      .steps(run.id)
      .filter((s) => s.type === 'tool')
      .map((s) => s.tool),
  ).toEqual(['gmail_search', 'calendar_list_events']);
  expect(
    f.workspace.runs.steps(run.id).find((s) => s.tool === 'gmail_search')
      ?.count,
  ).toBe(2);
  expect(
    network.mock.calls.filter(([url]) => String(url).includes('model.fixture')),
  ).toHaveLength(3);
  expect(JSON.stringify(f.workspace.runs.steps(run.id))).not.toMatch(
    /fixture-access-token|fixture-refresh-token|Review mail|thinking/,
  );
  const db = new DatabaseSync(f.file);
  expect(
    String(
      db.prepare('SELECT checkpoint FROM agent_runs WHERE id=?').get(run.id)
        ?.checkpoint,
    ),
  ).not.toContain('Found two emails');
  db.close();
});
it('approval suspends the loop and resumes the same Run with exact provider evidence, not a new objective', async () => {
  const f = fixture(),
    network = transport([
      search(),
      update(),
      list(),
      completion({
        role: 'assistant',
        content: 'Calendar updated, with two emails reviewed.',
      }),
    ]);
  await execute(f);
  const run = f.workspace.runs.list()[0];
  expect(run.status).toBe('waiting_approval');
  expect(writes(network)).toHaveLength(0);
  expect(
    f.workspace.runs.messages(run.id)?.filter((m) => m.role === 'user'),
  ).toHaveLength(1);
  await f.registry.decide(run.waitingApprovalId!, true);
  await execute(f);
  const resumed = f.workspace.runs.get(run.id)!;
  expect(resumed).toMatchObject({
    status: 'completed',
    id: run.id,
    result: 'Calendar updated, with two emails reviewed.',
  });
  expect(f.workspace.runs.list()).toHaveLength(1);
  expect(writes(network)).toHaveLength(1);
  expect(
    f.workspace.runs
      .steps(run.id)
      .filter((s) => s.type === 'tool')
      .map((s) => s.tool),
  ).toEqual(['gmail_search', 'calendar_update_event', 'calendar_list_events']);
  const request = network.mock.calls
    .filter(([u]) => String(u).startsWith('https://model.fixture'))
    .at(-1)!;
  expect(String(request[1]?.body)).toContain('verified');
  const messages = JSON.parse(String(request[1]?.body)).messages;
  expect(
    messages
      .filter((m: { role: string }) => m.role === 'tool')
      .every(
        (m: { content: string }) => !m.content.includes('waiting_approval'),
      ),
  ).toBe(true);
});
it('the server AgentRunner resumes Chat after approval without a browser or another user message', async () => {
  const f = fixture(),
    network = transport([update()]);
  await execute(f);
  const run = f.workspace.runs.list()[0];
  await f.registry.decide(run.waitingApprovalId!, true);
  network.mockImplementationOnce(async () =>
    completion({
      role: 'assistant',
      content: 'The approved calendar change is confirmed.',
    }),
  );
  const runner = new AgentRunner(
    f.workspace,
    f.store,
    f.registry,
    async (r) => {
      await lastValueFrom(
        new DotAgent(
          f.store,
          f.workspace,
          f.config,
          f.dot.id,
          false,
          f.registry,
          r.id,
        )
          .run(f.input)
          .pipe(toArray()),
      );
    },
  );
  await runner.tick();
  await runner.tick();
  expect(f.workspace.runs.get(run.id)?.status).toBe('completed');
  expect(f.workspace.runs.list()).toHaveLength(1);
  expect(writes(network)).toHaveLength(1);
});
it('waiting checkpoints survive reopening SQLite and do not execute before approval', async () => {
  const f = fixture(),
    network = transport([update()]);
  await execute(f);
  const run = f.workspace.runs.list()[0];
  const workspace = new WorkspaceStore(f.file, 'owner');
  clean.push(() => workspace.close());
  const registry = new ConnectorRegistry(workspace, f.store, f.config);
  workspace.runs.configure(registry.google.vault);
  expect(workspace.runs.get(run.id)?.status).toBe('waiting_approval');
  expect(workspace.runs.messages(run.id)?.some((m) => m.role === 'tool')).toBe(
    true,
  );
  await registry.decide(run.waitingApprovalId!, true);
  network.mockImplementationOnce(async () =>
    completion({ role: 'assistant', content: 'Recovered and completed.' }),
  );
  await lastValueFrom(
    new DotAgent(
      f.store,
      workspace,
      f.config,
      f.dot.id,
      false,
      registry,
      run.id,
    )
      .run(f.input)
      .pipe(toArray()),
  );
  expect(workspace.runs.get(run.id)?.status).toBe('completed');
  expect(writes(network)).toHaveLength(1);
});
it('double approval never repeats the action or creates another Run', async () => {
  const f = fixture(),
    network = transport([update()]);
  await execute(f);
  const run = f.workspace.runs.list()[0];
  const decisions = await Promise.allSettled([
    f.registry.decide(run.waitingApprovalId!, true),
    f.registry.decide(run.waitingApprovalId!, true),
  ]);
  expect(decisions.filter((d) => d.status === 'fulfilled')).toHaveLength(1);
  expect(writes(network)).toHaveLength(1);
  expect(f.workspace.runs.list()).toHaveLength(1);
});
it.each(['revoked', 'disconnected'])(
  'permission %s while waiting prevents the write and fails the Run safely',
  async (mode) => {
    const f = fixture(),
      network = transport([update()]);
    await execute(f);
    const run = f.workspace.runs.list()[0];
    if (mode === 'revoked')
      f.workspace.connectors.savePermission(
        f.dot.id,
        'account',
        'calendar.updateEvent',
        false,
        'always',
      );
    else await f.registry.disconnect('account');
    await expect(
      f.registry.decide(run.waitingApprovalId!, true),
    ).rejects.toThrow();
    const runner = new AgentRunner(
      f.workspace,
      f.store,
      f.registry,
      async () => {},
    );
    if (mode === 'revoked') {
      await runner.tick();
    } else await runner.tick();
    expect(['failed', 'cancelled']).toContain(
      f.workspace.runs.get(run.id)?.status,
    );
    expect(writes(network)).toHaveLength(0);
  },
);
it('cancelling an accepted but unexecuted approval blocks its effect', async () => {
  const f = fixture(),
    network = transport([update()]);
  await execute(f);
  const run = f.workspace.runs.list()[0];
  f.registry.accept(run.waitingApprovalId!);
  const runner = new AgentRunner(
    f.workspace,
    f.store,
    f.registry,
    async () => {},
  );
  runner.cancel(run.id);
  await expect(
    f.registry.runApproved(run.waitingApprovalId!),
  ).rejects.toThrow();
  expect(f.workspace.runs.get(run.id)?.status).toBe('cancelled');
  expect(writes(network)).toHaveLength(0);
});
it('cancel during model execution aborts the active observable and prevents further tools', async () => {
  const f = fixture();
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    (_url, init) =>
      new Promise((_, reject) =>
        init?.signal?.addEventListener('abort', () => reject(Error('aborted'))),
      ),
  );
  const pending = execute(f);
  await vi.waitFor(() => expect(f.workspace.runs.list()).toHaveLength(1));
  const run = f.workspace.runs.list()[0];
  f.workspace.runs.set(run.id, 'cancelled');
  await pending;
  expect(f.workspace.runs.get(run.id)?.status).toBe('cancelled');
  expect(
    f.workspace.runs.steps(run.id).filter((s) => s.type === 'tool'),
  ).toHaveLength(0);
});
it('a failed read tool records a real failure without invented completed output', async () => {
  const f = fixture(),
    network = transport([search()]);
  network.mockImplementation(async (url) =>
    String(url).startsWith('https://model.fixture')
      ? search()
      : Response.json({ error: 'fixture-access-token' }, { status: 503 }),
  );
  await execute(f);
  const run = f.workspace.runs.list()[0];
  expect(run.status).toBe('failed');
  expect(run.result).toBeNull();
  expect(
    f.workspace.runs.steps(run.id).some((s) => s.status === 'failed'),
  ).toBe(true);
  expect(JSON.stringify(f.workspace.runs.steps(run.id))).not.toContain(
    'fixture-access-token',
  );
});
it('cumulative iterations stop a real model/tool loop', async () => {
  const f = fixture();
  f.workspace.runs.limits.maxIterations = 1;
  transport([search()]);
  await execute(f);
  expect(f.workspace.runs.list()[0]).toMatchObject({
    status: 'failed',
    error: 'iteration_limit',
    iterationCount: 1,
  });
});
it('cumulative tool budget denies new execution before an HTTP call', async () => {
  const f = fixture();
  f.workspace.runs.limits.maxToolCalls = 0;
  const network = transport([search()]);
  await expect(execute(f)).rejects.toThrow('tool_limit');
  expect(f.workspace.runs.list()[0].status).toBe('failed');
  expect(
    network.mock.calls.filter(([u]) => String(u).includes('gmail.googleapis')),
  ).toHaveLength(0);
});
function localRun() {
  const db = new DatabaseSync(':memory:');
  clean.push(() => db.close());
  const runs = new AgentRunStore(db, 'owner');
  const run = runs.ensure({
    dotId: 'dot',
    sourceType: 'chat',
    sourceId: 'source',
    threadId: 'thread',
    taskId: null,
    routineId: null,
    objective: 'Work',
  });
  runs.start(run.id);
  runs.save(run.id, [{ role: 'user', content: 'Work' }]);
  return { runs, run, db };
}
it('completed side effects are reused even when a model invents a different call ID on retry', () => {
  const { runs, run } = localRun();
  expect(
    runs.call(run.id, 'call', 'create_event', { title: 'Same' }, 'write')
      .replay,
  ).toBe(false);
  runs.result(run.id, 'call', { eventId: 'actual-id' }, true);
  runs.set(run.id, 'failed', 'model_failed');
  runs.retry(run.id);
  runs.start(run.id);
  expect(
    runs.call(
      run.id,
      'different-call',
      'create_event',
      { title: 'Same' },
      'write',
    ),
  ).toEqual({ replay: true, result: { eventId: 'actual-id' } });
});
it('uncertain write reservations and failed writes prohibit retry', () => {
  const { runs, run } = localRun();
  runs.call(run.id, 'call', 'send_email', { to: 'a' }, 'external');
  runs.set(run.id, 'failed', 'model_failed');
  expect(() => runs.retry(run.id)).toThrow('retry_blocked');
  runs.result(run.id, 'call', null, false);
  expect(() => runs.retry(run.id)).toThrow('retry_blocked');
});
it('read failures permit a checkpoint-based safe retry', () => {
  const { runs, run } = localRun();
  runs.call(run.id, 'call', 'read', {}, 'read');
  runs.result(run.id, 'call', null, false);
  runs.retry(run.id);
  expect(runs.get(run.id)?.status).toBe('queued');
});
it('changed arguments for an existing call ID are denied', () => {
  const { runs, run } = localRun();
  runs.call(run.id, 'call', 'write', { title: 'one' }, 'write');
  runs.result(run.id, 'call', { id: 'created' }, true);
  expect(() =>
    runs.call(run.id, 'call', 'write', { title: 'two' }, 'write'),
  ).toThrow('call_changed');
});
it('checkpoint strips model thinking and credential fields; public metadata never contains checkpoint outputs', () => {
  const { runs, run } = localRun();
  runs.save(run.id, [
    {
      role: 'assistant',
      content: 'Visible',
      thinking: [{ content: 'Private chain of thought' }],
      metadata: { access_token: 'secret', refreshToken: 'secret' },
    },
  ]);
  expect(JSON.stringify(runs.messages(run.id))).not.toMatch(
    /Private chain|secret/,
  );
  expect(JSON.stringify(runs.get(run.id))).not.toContain('checkpoint');
});
it('Task execution keeps a Task-specific Run and real tool steps', async () => {
  const f = fixture();
  const task = f.store.createTask('Read mail', null, {
    dotId: f.dot.id,
    threadId: 'thread',
    context: '',
  });
  f.store.claim();
  transport([
    search(),
    completion({ role: 'assistant', content: 'Two messages.' }),
  ]);
  await execute(f);
  expect(f.workspace.runs.byTask(task.id)).toMatchObject({
    sourceType: 'task',
    sourceId: task.id,
    status: 'completed',
  });
});
it('a Routine-created Task uses the same Run identity and still skips overlap', async () => {
  const f = fixture();
  const routine = f.store.routines.save(
    f.dot.id,
    {
      name: 'Mail',
      objective: 'Read mail',
      context: '',
      timezone: 'America/Mexico_City',
      schedule: {
        kind: 'daily',
        time: '09:00',
        startDate: '2026-10-05',
        everyDays: 1,
        weekdays: [],
      },
    },
    undefined,
    Date.parse('2026-10-05T13:00:00Z'),
  );
  const occurrence = f.store.routines.claim(
    Date.now(),
    f.store.routines.reserveManual(routine.id),
  )!;
  const task = f.store.routines.dispatch(occurrence, 'thread')!;
  f.store.claim();
  transport([update()]);
  await execute(f);
  expect(f.workspace.runs.byTask(task.id)).toMatchObject({
    sourceType: 'routine',
    routineId: routine.id,
    status: 'waiting_approval',
  });
  f.store.routines.reserveDue(Date.parse('2026-10-05T15:00:01Z'));
  expect(
    f.store.routines
      .occurrences(routine.id)
      .some((o) => o.status === 'skipped'),
  ).toBe(true);
  expect(f.workspace.runs.list()).toHaveLength(1);
});
it('a different owner cannot retrieve or start a Run', () => {
  const { db, runs, run } = localRun();
  const other = new AgentRunStore(db, 'other');
  expect(other.get(run.id)).toBeUndefined();
  expect(other.start(run.id)).toBe(false);
  expect(runs.get(run.id)?.status).toBe('running');
});

it.each(['task', 'routine'] as const)(
  '%s resumes its same Run after approval and continues the model loop',
  async (source) => {
    const f = fixture();
    let task;
    if (source === 'routine') {
      const routine = f.store.routines.save(
        f.dot.id,
        {
          name: 'Organize',
          objective: 'Move Daniela',
          context: '',
          timezone: 'America/Mexico_City',
          schedule: {
            kind: 'daily',
            time: '09:00',
            startDate: '2026-10-05',
            everyDays: 1,
            weekdays: [],
          },
        },
        undefined,
        Date.parse('2026-10-05T13:00:00Z'),
      );
      const occurrence = f.store.routines.claim(
        Date.now(),
        f.store.routines.reserveManual(routine.id),
      )!;
      task = f.store.routines.dispatch(occurrence, 'thread')!;
    } else
      task = f.store.createTask('Move Daniela', null, {
        dotId: f.dot.id,
        threadId: 'thread',
        context: '',
      });
    f.store.claim();
    const network = transport([update()]);
    await execute(f);
    const run = f.workspace.runs.byTask(task.id)!;
    expect(run.status).toBe('waiting_approval');
    expect(f.store.task(task.id)?.phase).toBe('waiting_approval');
    await f.registry.decide(run.waitingApprovalId!, true);
    f.store.claim();
    network.mockImplementationOnce(async () =>
      completion({
        role: 'assistant',
        content: 'Verified event changed. Finished.',
      }),
    );
    await execute(f);
    expect(f.workspace.runs.byTask(task.id)).toMatchObject({
      id: run.id,
      status: 'completed',
      sourceType: source,
    });
    expect(writes(network)).toHaveLength(1);
  },
);
it('restart recovers a safe model boundary and refuses an uncertain external write', () => {
  const { db, runs, run } = localRun();
  runs.call(run.id, 'read', 'read', {}, 'read');
  runs.result(run.id, 'read', { items: [] }, true);
  const reopened = new AgentRunStore(db, 'owner');
  reopened.recoverPending();
  expect(reopened.get(run.id)?.status).toBe('queued');
  reopened.start(run.id);
  reopened.call(run.id, 'write', 'send', {}, 'external');
  const afterWrite = new AgentRunStore(db, 'owner');
  expect(afterWrite.get(run.id)).toMatchObject({
    status: 'recovery_required',
    error: 'interrupted',
  });
  expect(() => afterWrite.retry(run.id)).toThrow('retry_blocked');
});

it('existing internal Task approval resumes its original executor, not a new request', async () => {
  const f = fixture();
  const task = f.store.createTask('Ask before proceeding', null, {
    dotId: f.dot.id,
    threadId: 'thread',
    context: '',
  });
  f.store.claim();
  const network = transport([
    completion(
      {
        role: 'assistant',
        tool_calls: [
          {
            index: 0,
            id: 'internal-approval',
            type: 'function',
            function: {
              name: 'request_task_approval',
              arguments: JSON.stringify({
                question: 'May I proceed with the task?',
              }),
            },
          },
        ],
      },
      'tool_calls',
    ),
  ]);
  await execute(f);
  const run = f.workspace.runs.byTask(task.id)!;
  expect(run).toMatchObject({
    status: 'waiting_approval',
    waitingApprovalId: null,
  });
  f.store.approve(task.id);
  f.store.claim();
  network.mockImplementationOnce(async () =>
    completion({
      role: 'assistant',
      content: 'Owner approved; task finished.',
    }),
  );
  await execute(f);
  expect(f.workspace.runs.byTask(task.id)).toMatchObject({
    id: run.id,
    status: 'completed',
  });
  expect(
    f.workspace.runs
      .steps(run.id)
      .filter((s) => s.tool === 'request_task_approval'),
  ).toHaveLength(1);
});

it('concurrent invocations of the same Chat objective admit only one loop', async () => {
  const f = fixture();
  const network = transport([
    search(),
    completion({ role: 'assistant', content: 'Two emails reviewed.' }),
  ]);
  await Promise.all([execute(f), execute(f)]);
  expect(f.workspace.runs.list()).toHaveLength(1);
  expect(f.workspace.runs.list()[0]?.status).toBe('completed');
  expect(
    network.mock.calls.filter(([u]) => String(u).includes('model.fixture')),
  ).toHaveLength(2);
});
it('a rejected connector approval cannot be replayed through Run retry', async () => {
  const f = fixture();
  transport([update()]);
  await execute(f);
  const run = f.workspace.runs.list()[0];
  await f.registry.reject(run.waitingApprovalId!);
  const runner = new AgentRunner(
    f.workspace,
    f.store,
    f.registry,
    async () => {},
  );
  await runner.tick();
  expect(f.workspace.runs.get(run.id)?.status).toBe('cancelled');
  expect(() => runner.retry(run.id)).toThrow('retry_blocked');
});

it('Tasks queue a durable identity before any model request and execute directly without runtime HTTP', async () => {
  const f = fixture();
  const platform = new Platform(f.store, f.workspace, f.config);
  vi.spyOn(platform, 'createConversation').mockImplementation(
    async (dotId, title) =>
      f.workspace.bindThread('background-task', dotId, title, true),
  );
  const response = await dotTaskRoutes(platform, f.store).request(
    `/dots/${f.dot.id}/tasks`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ objective: 'Read mail in background' }),
    },
  );
  expect(response.status).toBe(201);
  const task = await response.json();
  const run = f.workspace.runs.byTask(task.id)!;
  expect(run).toMatchObject({ status: 'queued', sourceId: task.id });
  const network = transport([
    search(),
    completion({ role: 'assistant', content: 'Two actual messages.' }),
  ]);
  const runner = new Runner(
    f.store,
    { mode: 'live', baseUrl: '' },
    async (claim, _, signal) => ({
      text: await platform.turn(claim.threadId!, claim.prompt, signal, {
        opendotsSource: 'dot_task',
        taskId: claim.id,
      }),
      sources: [],
      sample: false,
    }),
  );
  await runner.tick();
  expect(f.workspace.runs.byTask(task.id)).toMatchObject({
    id: run.id,
    status: 'completed',
    toolCount: 1,
  });
  expect(f.store.task(task.id)?.status).toBe('completed');
  expect(
    network.mock.calls.every(([url]) => !String(url).includes('copilotkit')),
  ).toBe(true);
});
it('startup recovers the same safe Task run without waiting for its expired lease', () => {
  const f = fixture();
  const task = f.store.createTask('Recover task', null, {
    dotId: f.dot.id,
    threadId: 'thread',
    context: '',
  });
  const platform = new Platform(f.store, f.workspace, f.config);
  const run = platform.ensureTaskRun(task)!;
  f.store.claim();
  f.workspace.runs.start(run.id);
  f.workspace.runs.save(run.id, [{ role: 'user', content: task.prompt }]);
  // Startup SQL is tested on a reopened connection, followed by lease reconciliation.
  const recovered = new WorkspaceStore(f.file, 'owner');
  clean.push(() => recovered.close());
  new Platform(f.store, recovered, f.config);
  expect(f.store.task(task.id)?.status).toBe('queued');
  expect(recovered.runs.byTask(task.id)).toMatchObject({
    id: run.id,
    status: 'queued',
  });
  expect(f.store.claim()?.id).toBe(task.id);
});
it('startup restores a completed Task result and never repeats an uncertain effect', () => {
  const f = fixture();
  const task = f.store.createTask('Completed before crash', null, {
    dotId: f.dot.id,
    threadId: 'thread',
    context: '',
  });
  const platform = new Platform(f.store, f.workspace, f.config);
  const run = platform.ensureTaskRun(task)!;
  f.store.claim();
  f.workspace.runs.start(run.id);
  f.workspace.runs.set(run.id, 'completed', undefined, 'Actual journal result');
  f.store.recoverAgentTask(
    f.store.task(task.id)!,
    f.workspace.runs.get(run.id)!,
  );
  expect(f.store.detail(task.id)?.runs[0].result?.text).toBe(
    'Actual journal result',
  );
  expect(f.store.claim()).toBeNull();
});
it('configured secrets inside strings and JSON arguments never enter checkpoints or public results', () => {
  const { runs, run } = localRun();
  const token = 'private-config-secret-value';
  runs.protectSecrets([token]);
  runs.save(run.id, [
    {
      role: 'user',
      content: `Avoid ${token}`,
      metadata: { OPENAI_API_KEY: token },
    },
  ]);
  runs.set(run.id, 'completed', undefined, `Result ${token}`);
  expect(JSON.stringify(runs.messages(run.id))).not.toContain(token);
  expect(JSON.stringify(runs.get(run.id))).not.toContain(token);
  expect(() =>
    runs.call(run.id, 'sensitive', 'write', { body: token }, 'write'),
  ).toThrow('secret_in_tool_arguments');
  expect(runs.steps(run.id).some((step) => step.tool === 'write')).toBe(false);
});

it('opening SQLite from a second live backend cannot recover or claim the first worker run', () => {
  const { db, runs, run } = localRun();
  db.prepare('UPDATE agent_runs SET workerPid=? WHERE id=?').run(
    process.ppid,
    run.id,
  );
  const second = new AgentRunStore(db, 'owner');
  expect(second.get(run.id)?.status).toBe('running');
  expect(second.start(run.id)).toBe(false);
  // ESRCH simulates the local worker process having actually exited.
  db.prepare('UPDATE agent_runs SET workerPid=? WHERE id=?').run(
    2147483647,
    run.id,
  );
  const recovered = new AgentRunStore(db, 'owner');
  recovered.recoverPending();
  expect(recovered.get(run.id)).toMatchObject({
    status: 'queued',
    resumeCount: 1,
  });
  expect(runs.messages(run.id)).toBeDefined();
});
it('private JSON tool outputs also remove nested credentials and reasoning', () => {
  const { runs, run } = localRun();
  runs.save(run.id, [
    {
      role: 'tool',
      toolCallId: 'read',
      content: JSON.stringify({
        result: 'Visible',
        access_token: 'opaque-private-token',
        reasoning: 'internal-thought',
      }),
    },
  ]);
  expect(JSON.stringify(runs.messages(run.id))).not.toMatch(
    /opaque-private|internal-thought/,
  );
  expect(JSON.stringify(runs.messages(run.id))).toContain('Visible');
});
it('direct background Task pauses and continues its same run after exact approval', async () => {
  const f = fixture();
  const platform = new Platform(f.store, f.workspace, f.config);
  const task = f.store.createTask('Move Daniela', null, {
    dotId: f.dot.id,
    threadId: 'thread',
    context: '',
  });
  const run = platform.ensureTaskRun(task)!;
  f.store.claim();
  const network = transport([
    update(),
    completion({
      role: 'assistant',
      content: 'Approved event was changed once.',
    }),
  ]);
  const metadata = { opendotsSource: 'dot_task', taskId: task.id };
  await platform.turn(
    'thread',
    task.prompt,
    new AbortController().signal,
    metadata,
  );
  expect(f.workspace.runs.get(run.id)?.status).toBe('waiting_approval');
  await platform.connectors.decide(
    f.workspace.runs.get(run.id)!.waitingApprovalId!,
    true,
  );
  await platform.agentRunner.tick();
  f.store.claim();
  const result = await platform.turn(
    'thread',
    task.prompt,
    new AbortController().signal,
    metadata,
  );
  expect(result).toBe('Approved event was changed once.');
  expect(f.workspace.runs.byTask(task.id)).toMatchObject({
    id: run.id,
    status: 'completed',
  });
  expect(writes(network)).toHaveLength(1);
});
it('configured timeout aborts the model and persists a bounded failure', async () => {
  const f = fixture();
  f.workspace.runs.limits.timeoutMs = 100;
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    (_url, init) =>
      new Promise((_, reject) =>
        init?.signal?.addEventListener('abort', () => reject(Error('aborted'))),
      ),
  );
  await execute(f);
  expect(f.workspace.runs.list()[0]).toMatchObject({
    status: 'failed',
    error: 'timeout',
    toolCount: 0,
  });
});

it('graceful Routine shutdown requeues completed journal effects but blocks uncertain writes', () => {
  const f = fixture();
  const task = f.store.createTask('Routine work', null, {
    dotId: f.dot.id,
    threadId: 'thread',
    context: '',
  });
  const direct = new DatabaseSync(f.file);
  direct.prepare('UPDATE tasks SET automatic=1 WHERE id=?').run(task.id);
  direct.close();
  const platform = new Platform(f.store, f.workspace, f.config);
  const run = platform.ensureTaskRun(task)!;
  const claim = f.store.claim()!;
  f.workspace.runs.start(run.id);
  f.workspace.runs.save(run.id, [{ role: 'user', content: 'Routine work' }]);
  f.workspace.runs.call(
    run.id,
    'write',
    'create_event',
    { title: 'Once' },
    'write',
  );
  f.workspace.runs.result(run.id, 'write', { eventId: 'actual' }, true);
  f.store.event(task.id, claim.lease, 'Tool: create_space_page');
  expect(f.workspace.runs.canResume(run.id)).toBe(true);
  f.store.release(claim, 'Server stopping', f.workspace.runs.canResume(run.id));
  expect(f.store.task(task.id)?.status).toBe('queued');
  f.workspace.runs.call(
    run.id,
    'uncertain',
    'create_event',
    { title: 'Unknown' },
    'write',
  );
  expect(f.workspace.runs.canResume(run.id)).toBe(false);
});

it('late duplicate tool results cannot overwrite confirmed execution evidence', () => {
  const f = fixture();
  const run = f.workspace.runs.ensure({
    dotId: f.dot.id,
    sourceType: 'chat',
    sourceId: 'immutable-result',
    taskId: null,
    routineId: null,
    threadId: 'thread',
    objective: 'Preserve confirmed evidence',
  });
  f.workspace.runs.start(run.id);
  f.workspace.runs.call(
    run.id,
    'write',
    'create_event',
    { title: 'Once' },
    'write',
  );
  f.workspace.runs.result(run.id, 'write', { eventId: 'confirmed' }, true);
  const step = f.workspace.runs
    .steps(run.id)
    .find((s) => s.tool === 'create_event');
  f.workspace.runs.result(run.id, 'write', { eventId: 'duplicate' }, true);
  f.workspace.runs.result(run.id, 'write', { error: 'late failure' }, false);
  expect(f.workspace.runs.outputs(run.id).get('write')).toEqual({
    eventId: 'confirmed',
  });
  expect(
    f.workspace.runs.steps(run.id).find((s) => s.tool === 'create_event'),
  ).toEqual(step);
  expect(f.workspace.runs.get(run.id)?.status).toBe('running');
});
