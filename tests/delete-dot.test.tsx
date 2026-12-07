import { lastValueFrom, toArray } from 'rxjs';
import { DotAgent } from '../src/server/dot-agent';
import { completion } from './fixtures/model-stream';
import { afterEach, expect, it, vi } from 'vitest';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorkspaceStore } from '../src/server/workspace';
import { Store } from '../src/server/store';
import { Platform } from '../src/server/platform';
import { Runner } from '../src/server/runner';
import { createApp } from '../src/server/app';
import { DeleteDot } from '../src/client/dots/DeleteDot';
vi.mock('../src/client/api', () => ({ api: vi.fn() }));
const cleanup: (() => void)[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  cleanup
    .splice(0)
    .reverse()
    .forEach((fn) => fn());
});
function fixture(withRuntime = false) {
  const directory = mkdtempSync(join(tmpdir(), 'tkila-delete-test-')),
    file = join(directory, 'workspace.sqlite');
  const workspace = new WorkspaceStore(file, 'owner'),
    store = new Store(file),
    db = new DatabaseSync(file);
  const platform = new Platform(store, workspace, {
    ...(withRuntime
      ? { intelligenceKey: 'fixture', apiKey: 'fixture', model: 'fixture' }
      : {}),
    baseUrl: withRuntime ? 'https://model.fixture/v1' : '',
    runtimeUrl: '',
    voiceName: 'marin',
    slackUsers: [],
    connectorEncryptionKey: randomBytes(32).toString('base64'),
  });
  const runner = new Runner(store, { mode: 'sample', baseUrl: '' });
  const app = createApp({
    platform,
    store,
    runner,
    ownerToken: 'owner-access',
    config: { mode: 'sample', baseUrl: '' },
  });
  cleanup.push(() => {
    db.close();
    workspace.close();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { directory, file, workspace, store, db, platform, runner, app };
}
it('real DELETE authenticates owner, stops runs/tasks/routines/approvals, removes own relations and preserves shared/external data after restart', async () => {
  const f = fixture(),
    dot = f.workspace.dots()[0],
    space = f.workspace.spaces()[0];
  const other = f.workspace.createDot(
    space.id,
    'Other',
    'Preserve other Dot',
    true,
    true,
  );
  f.workspace.bindThread('owned-thread', dot.id, 'Owned');
  f.workspace.bindThread('other-thread', other.id, 'Other');
  const root = join(f.directory, 'project');
  mkdirSync(root);
  writeFileSync(join(root, 'original.js'), 'preserved');
  f.workspace.projects.authorize(dot.id, {
    name: 'Local project',
    rootPath: root,
  });
  f.workspace.projects.authorize(other.id, {
    name: 'Local project',
    rootPath: root,
  });
  f.workspace.capabilities.add(dot.id, 'owned.md', 'Private knowledge');
  f.workspace.capabilities.add(other.id, 'other.md', 'Other knowledge');
  f.store.saveMemory('Shared memory');
  const page = f.workspace.pages.create(
    space.id,
    { title: 'Shared page' },
    'owned-thread',
  );
  f.workspace.connectors.saveAccount({
    id: 'google-account',
    provider: 'google',
    externalAccountId: 'external',
    displayName: 'global',
    credentials: 'not-accessed',
    scopes: [],
  });
  f.workspace.connectors.savePermission(
    dot.id,
    'google-account',
    'gmail.search',
    true,
    'never',
  );
  f.workspace.connectors.savePermission(
    other.id,
    'google-account',
    'gmail.search',
    true,
    'never',
  );
  const task = f.store.createTask('owned task', null, {
    dotId: dot.id,
    threadId: 'owned-thread',
    context: '',
  });
  f.workspace.bindTask(task.id, 'owned-thread');
  const routine = f.store.routines.save(dot.id, {
    name: 'Owned schedule',
    objective: 'Run tests',
    context: '',
    timezone: 'UTC',
    schedule: {
      kind: 'daily',
      time: '23:59',
      startDate: '2026-10-07',
      everyDays: 1,
      weekdays: [],
    },
  });
  const run = f.workspace.runs.ensure({
    dotId: dot.id,
    sourceType: 'task',
    sourceId: task.id,
    threadId: 'owned-thread',
    taskId: task.id,
    routineId: routine.id,
    objective: 'owned',
  });
  f.workspace.runs.start(run.id);
  const pending = f.workspace.runs.ensure({
    dotId: dot.id,
    sourceType: 'chat',
    sourceId: 'approval-source',
    threadId: 'owned-thread',
    taskId: null,
    routineId: null,
    objective: 'Delete a file',
  });
  f.workspace.runs.start(pending.id);
  f.workspace.runs.call(
    pending.id,
    'pending-call',
    'project_delete_file',
    {},
    'write',
  );
  f.workspace.runs.result(
    pending.id,
    'pending-call',
    { status: 'waiting_approval', approvalId: 'approval' },
    true,
  );
  f.workspace.connectors.approval({
    id: 'approval',
    dotId: dot.id,
    accountId: 'google-account',
    tool: 'gmail_send',
    capability: 'gmail.send',
    effect: 'external',
    input: '',
    status: 'pending',
    createdAt: Date.now(),
    executionId: 'pending-execution',
  });
  // The existing editor endpoint changes identity, preserving every related row.
  const tables = (
    f.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as {
      name: string;
    }[]
  )
    .map(({ name }) => name)
    .filter((name) => name !== 'dots');
  const snapshot = () =>
    Object.fromEntries(
      tables.map((name) => [
        name,
        f.db
          .prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`)
          .all()
          .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      ]),
    );
  const beforeEdit = snapshot();
  const edit = await f.app.request(`/api/dots/${dot.id}`, {
    method: 'PUT',
    headers: {
      Authorization: 'Bearer owner-access',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: 'Edited Dot',
      instructions: dot.instructions,
      researchAllowed: dot.researchAllowed,
      memoryAllowed: dot.memoryAllowed,
      spaceId: dot.spaceId,
      spaceIds: dot.spaceIds,
      appearance: { ...dot.appearance, primaryColor: '#479BF8' },
    }),
  });
  expect(edit.status).toBe(200);
  expect(await edit.json()).toMatchObject({
    id: dot.id,
    name: 'Edited Dot',
    appearance: { primaryColor: '#479BF8' },
  });
  expect(snapshot()).toEqual(beforeEdit);
  expect(f.workspace.dots()).toHaveLength(2);
  const cancel = vi.spyOn(f.platform.agentRunner, 'cancel'),
    abort = vi.spyOn(f.runner, 'abort'),
    network = vi.spyOn(globalThis, 'fetch');
  const request = (token = 'owner-access') =>
    f.app.request(`/api/dots/${dot.id}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
  expect((await request('wrong')).status).toBe(401);
  expect(f.workspace.dot(dot.id)).toBeDefined();
  const response = await request();
  expect(response.status).toBe(200);
  expect(cancel.mock.calls.map(([id]) => id)).toEqual(
    expect.arrayContaining([run.id, pending.id]),
  );
  expect(abort).toHaveBeenCalledWith(task.id);
  expect(network).not.toHaveBeenCalled();
  expect(f.workspace.dot(dot.id)).toBeUndefined();
  expect(f.workspace.dot(other.id)).toBeDefined();
  expect(f.workspace.spaces()).toContainEqual(space);
  expect(f.workspace.canAccessSpace(dot.id, space.id)).toBe(false);
  expect(f.workspace.pages.get(space.id, page.id)).toMatchObject({
    title: 'Shared page',
    sourceThreadId: null,
  });
  expect(f.workspace.connectors.accounts()).toHaveLength(1);
  expect(f.workspace.connectors.permissions(other.id)).toHaveLength(1);
  expect(f.workspace.capabilities.documents(other.id)).toHaveLength(1);
  expect(f.store.memories()).toHaveLength(1);
  expect(f.workspace.projects.list(other.id)).toHaveLength(1);
  expect(readFileSync(join(root, 'original.js'), 'utf8')).toBe('preserved');
  expect(f.store.tasks()).toHaveLength(0);
  expect(f.store.routines.list()).toHaveLength(0);
  expect(f.workspace.runs.list()).toHaveLength(0);
  expect(f.workspace.connectors.listApprovals(dot.id)).toHaveLength(0);
  for (const table of [
    'dots',
    'dot_spaces',
    'dot_project_permissions',
    'thread_bindings',
    'knowledge_documents',
    'knowledge_chunks',
    'knowledge_fts',
    'knowledge_retrievals',
    'dot_connector_permissions',
    'connector_approvals',
    'connector_executions',
    'agent_runs',
  ]) {
    const field = table === 'dots' ? 'id' : 'dotId';
    expect(
      f.db
        .prepare(`SELECT count(*) count FROM ${table} WHERE ${field}=?`)
        .get(dot.id)?.count,
    ).toBe(0);
  }
  expect((await request()).status).toBe(200);
  expect(() =>
    f.store.createTask('resurrection', null, {
      dotId: dot.id,
      threadId: 'x',
      context: '',
    }),
  ).toThrow('deleted');
  const reopened = new WorkspaceStore(f.file, 'owner');
  expect(reopened.dot(dot.id)).toBeUndefined();
  expect(reopened.dot(other.id)).toBeDefined();
  reopened.close();
  await f.platform.agentRunner.tick();
});
it('persistent deletion marker recovers interrupted cleanup without recreating a Dot or deleting Space', () => {
  const f = fixture(),
    dot = f.workspace.dots()[0],
    space = f.workspace.spaces()[0];
  f.store.createTask('interrupted task', null, {
    dotId: dot.id,
    threadId: 'thread',
    context: '',
  });
  f.workspace.beginDeleteDot(dot.id);
  new Platform(f.store, f.workspace, {
    baseUrl: '',
    runtimeUrl: '',
    voiceName: 'marin',
    slackUsers: [],
  });
  expect(f.store.tasks()).toHaveLength(0);
  expect(f.workspace.dots()).toHaveLength(0);
  expect(f.workspace.spaces()).toEqual([space]);
  const reopened = new WorkspaceStore(f.file, 'owner');
  expect(reopened.dots()).toHaveLength(0);
  reopened.close();
});
it('standalone confirmation names the Dot and never deletes on render', () => {
  const f = fixture(),
    dot = f.workspace.dots()[0],
    onDeleted = vi.fn();
  const markup = renderToStaticMarkup(
    <DeleteDot dot={dot} onDeleted={onDeleted} onClose={vi.fn()} />,
  );
  expect(markup).not.toMatch(/Danger zone|Zona de peligro/);
  expect(markup).toContain('role="alertdialog"');
  expect(markup).toMatch(/Delete Dot|Eliminar Dot/);
  expect(onDeleted).not.toHaveBeenCalled();
});
it('keeps deletion pending when Computer cannot stop, retries safely and completed deletion stays idempotent', async () => {
  const f = fixture(),
    dot = f.workspace.dots()[0];
  const stop = vi
    .spyOn(f.platform.computers, 'stopForDeletion')
    .mockRejectedValueOnce(Error('supervisor offline'))
    .mockResolvedValue(undefined);
  const remove = () =>
    f.app.request(`/api/dots/${dot.id}`, {
      method: 'DELETE',
      headers: {
        Authorization: 'Bearer owner-access',
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
  expect((await remove()).status).toBe(409);
  expect(f.workspace.dot(dot.id)).toBeUndefined();
  expect(f.workspace.pendingDeletedDotIds()).toContain(dot.id);
  expect((await remove()).status).toBe(200);
  expect(f.workspace.pendingDeletedDotIds()).not.toContain(dot.id);
  expect((await remove()).status).toBe(200);
  expect(stop).toHaveBeenCalledTimes(2);
});
it('deletes legacy scheduled jobs owned through task_threads as well as Dot Tasks', async () => {
  const f = fixture(),
    dot = f.workspace.dots()[0];
  f.workspace.bindThread('legacy-thread', dot.id, 'Old conversation');
  const task = f.store.createTask('legacy scheduled work', 60);
  f.workspace.bindTask(task.id, 'legacy-thread');
  const response = await f.app.request(`/api/dots/${dot.id}`, {
    method: 'DELETE',
    headers: {
      Authorization: 'Bearer owner-access',
      'Content-Type': 'application/json',
    },
    body: '{}',
  });
  expect(response.status).toBe(200);
  expect(f.store.task(task.id)).toBeUndefined();
  expect(f.store.claim()).toBeNull();
});

it('deleting a user Dot cannot remove global conversation runtime, runners, projects, connections or infrastructure IDs; other and newly created Dots keep working', async () => {
  // Only the external Intelligence transport is a fixture; API, SQLite cleanup,
  // dynamic runtime registration and project READ execution are real.
  const modelResponses: Response[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    if (String(url).startsWith('https://model.fixture/v1'))
      return (
        modelResponses.shift() ??
        completion({
          role: 'assistant',
          content: 'Hello. Conversation runtime works.',
        })
      );
    throw Error('Fixture disallows external network');
  });
  const f = fixture(true),
    a = f.workspace.dots()[0];
  const b = f.workspace.createDot(a.spaceId, 'B', 'Keep working', false, true);
  const intelligence = f.platform.intelligence!;
  const create = vi.spyOn(intelligence, 'createThread').mockImplementation(
    async (params) =>
      ({
        id: params.threadId,
        agentId: params.agentId,
        userId: params.userId,
        name: params.name,
      }) as Awaited<ReturnType<typeof intelligence.createThread>>,
  );
  const post = async (dotId: string) => {
    const response = await f.app.request('/api/conversations', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer owner-access',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ dotId, title: 'Read-only inspection' }),
    });
    expect(response.status).toBe(201);
    return response.json();
  };
  const talk = async (dotId: string, threadId: string, text: string) =>
    lastValueFrom(
      new DotAgent(
        f.store,
        f.workspace,
        f.platform.config,
        dotId,
        false,
        f.platform.connectors,
      )
        .run({
          threadId,
          runId: randomBytes(16).toString('hex'),
          state: {},
          context: [],
          tools: [],
          forwardedProps: {},
          messages: [{ id: 'user-message', role: 'user', content: text }],
        })
        .pipe(toArray()),
    );
  const chatA = await post(a.id),
    chatB = await post(b.id);
  for (const [dotId, chat] of [
    [a.id, chatA],
    [b.id, chatB],
  ] as const) {
    const events = await talk(dotId, chat.id, 'Hello');
    expect(events.some((event) => event.type === 'RUN_ERROR')).toBe(false);
    expect(JSON.stringify(events)).toContain('Conversation runtime works');
  }
  const root = join(f.directory, 'shared-project');
  mkdirSync(root);
  writeFileSync(
    join(root, 'package.json'),
    '{"dependencies":{"react":"19"},"scripts":{"test":"vitest","build":"vite build"}}',
  );
  const project = f.workspace.projects.authorize(a.id, {
    name: 'Shared project',
    rootPath: root,
  });
  f.workspace.projects.authorize(b.id, {
    name: 'Shared project',
    rootPath: root,
  });
  f.workspace.connectors.saveAccount({
    id: 'global-google',
    provider: 'google',
    externalAccountId: 'external',
    displayName: 'Global',
    credentials: 'fixture',
    scopes: [],
  });
  for (const dot of [a, b])
    f.workspace.connectors.savePermission(
      dot.id,
      'global-google',
      'gmail.search',
      true,
      'never',
    );
  const run = f.workspace.runs.ensure({
    dotId: a.id,
    sourceType: 'chat',
    sourceId: 'run-a',
    threadId: chatA.id,
    taskId: null,
    routineId: null,
    objective: 'Read project',
  });
  f.workspace.runs.start(run.id);
  const runner = f.platform.agentRunner,
    connectorRegistry = f.platform.connectors;
  const remove = (id: string) =>
    f.app.request(`/api/dots/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: {
        Authorization: 'Bearer owner-access',
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
  // Infrastructure IDs are not Dot records; the endpoint never infers type from a name.
  for (const systemId of [
    f.workspace.ownerId,
    a.spaceId,
    project.id,
    'global-google',
  ])
    expect((await remove(systemId)).status).toBe(404);
  expect((await remove(a.id)).status).toBe(200);
  expect(f.platform.intelligence).toBe(intelligence);
  expect(f.platform.agentRunner).toBe(runner);
  expect(f.platform.connectors).toBe(connectorRegistry);
  expect(f.workspace.runs.get(run.id)).toBeUndefined();
  expect(
    f.workspace.conversations().find((thread) => thread.id === chatA.id),
  ).toBeUndefined();
  expect(
    f.workspace.conversations().find((thread) => thread.id === chatB.id)?.dotId,
  ).toBe(b.id);
  expect(f.workspace.projects.list(b.id)).toHaveLength(1);
  expect(
    f.db
      .prepare('SELECT COUNT(*) n FROM developer_projects WHERE id=?')
      .get(project.id)?.n,
  ).toBe(1);
  expect(
    f.db
      .prepare('SELECT COUNT(*) n FROM connector_accounts WHERE id=?')
      .get('global-google')?.n,
  ).toBe(1);
  expect(
    f.db
      .prepare('SELECT COUNT(*) n FROM dot_connector_permissions WHERE dotId=?')
      .get(b.id)?.n,
  ).toBe(1);
  const afterDelete = await post(b.id);
  expect(
    JSON.stringify(await talk(b.id, afterDelete.id, 'Hello again')),
  ).toContain('Conversation runtime works');
  const c = f.workspace.createDot(
    b.spaceId,
    'New developer',
    'Inspect projects read-only',
    false,
    true,
    [b.spaceId],
    null,
    false,
    {},
    { programming: true },
  );
  const chatC = await post(c.id);
  const grant = f.workspace.projects.authorize(c.id, {
    name: 'Shared project',
    rootPath: root,
  });
  modelResponses.push(
    completion(
      {
        role: 'assistant',
        tool_calls: [
          {
            index: 0,
            id: 'read-project',
            type: 'function',
            function: {
              name: 'project_read_file',
              arguments: JSON.stringify({
                projectId: grant.id,
                path: 'package.json',
              }),
            },
          },
        ],
      },
      'tool_calls',
    ),
    completion({
      role: 'assistant',
      content: 'The project uses React; scripts are test and build.',
    }),
  );
  const events = await talk(
    c.id,
    chatC.id,
    'Inspect this project without modifying files',
  );
  expect(events.some((event) => event.type === 'RUN_ERROR')).toBe(false);
  expect(JSON.stringify(events)).toContain('react');
  expect(modelResponses).toHaveLength(0);
  expect(f.workspace.runs.list(chatC.id)).toHaveLength(1);
  expect(
    f.workspace.runs
      .steps(f.workspace.runs.list(chatC.id)[0].id)
      .some(
        (step) =>
          step.tool === 'project_read_file' && step.status === 'completed',
      ),
  ).toBe(true);
  expect(readFileSync(join(root, 'package.json'), 'utf8')).toContain('vitest');
  const info = await f.app.request('/api/copilotkit/info', {
    headers: { Authorization: 'Bearer owner-access' },
  });
  expect(info.status).toBe(200);
  expect(Object.keys((await info.json()).agents)).toEqual(
    expect.arrayContaining([b.id, c.id]),
  );
  expect(create).toHaveBeenCalledTimes(4);
});
