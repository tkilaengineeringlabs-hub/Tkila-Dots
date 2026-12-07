import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lastValueFrom, toArray } from 'rxjs';
import type { RunAgentInput } from '@ag-ui/core';
import { WorkspaceStore } from '../src/server/workspace';
import { Store } from '../src/server/store';
import { DotAgent } from '../src/server/dot-agent';
import { dotCapabilityRoutes } from '../src/server/dot-capability-routes';
import type { Platform } from '../src/server/platform';
import { completion } from './fixtures/model-stream';
import { chunkText } from '../src/server/dot-capabilities';
const cleanup: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  cleanup
    .reverse()
    .splice(0)
    .forEach((fn) => fn());
});
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'tkila-abilities-')),
    file = join(dir, 'test.sqlite');
  const workspace = new WorkspaceStore(file, 'owner'),
    store = new Store(file);
  cleanup.push(() => {
    workspace.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { workspace, store, file, dot: workspace.dots()[0] };
}
const config = {
  intelligenceKey: 'fixture',
  apiKey: 'fixture',
  model: 'fixture',
  baseUrl: 'https://unused.invalid/v1',
  runtimeUrl: '',
  voiceName: 'marin',
  slackUsers: [],
};
let inputSequence = 0;
function input(
  threadId: string,
  objective = 'What is the zircon roadmap deadline?',
): RunAgentInput {
  return {
    threadId,
    runId: 'test-run',
    state: {},
    context: [],
    messages: [
      { id: `user-${++inputSequence}`, role: 'user', content: objective },
    ],
    tools: [],
    forwardedProps: {},
  };
}
it('chunks, retrieves only this Dot knowledge, deletes its index and persists configuration across restart', () => {
  const f = fixture(),
    other = f.workspace.createDot(
      f.dot.spaceId,
      'Other',
      'Other instructions',
      true,
      true,
    );
  expect(chunkText('a'.repeat(2500)).length).toBe(3);
  f.workspace.capabilities.save(f.dot.id, {
    skills: ['research'],
    tools: ['spaces_read'],
    approvalTools: [],
  });
  const doc = f.workspace.capabilities.add(
    f.dot.id,
    'roadmap.md',
    'Zircon roadmap deadline is March 18.',
  );
  f.workspace.capabilities.add(
    other.id,
    'private.md',
    'Zircon confidential code is SECRET_OTHER_DOT.',
  );
  expect(doc.status).toBe('ready');
  const results = f.workspace.capabilities.retrieve(
    f.dot.id,
    'zircon',
    'thread',
    'run',
  );
  expect(results).toHaveLength(1);
  expect(results[0].text).not.toContain('SECRET_OTHER_DOT');
  const reopened = new WorkspaceStore(f.file, 'owner');
  expect(reopened.capabilities.get(f.dot).skills).toEqual(['research']);
  expect(reopened.capabilities.documents(f.dot.id)).toHaveLength(1);
  reopened.close();
  f.workspace.capabilities.remove(f.dot.id, doc.id);
  expect(
    f.workspace.capabilities.retrieve(f.dot.id, 'zircon', 'thread', 'run'),
  ).toEqual([]);
});
it('injects only installed skills and relevant chunks into chat and Tasks, then removes skill instructions', async () => {
  const f = fixture();
  f.workspace.bindThread('chat', f.dot.id, 'Chat');
  f.workspace.capabilities.save(f.dot.id, {
    skills: ['documents'],
    tools: ['spaces_read'],
    approvalTools: [],
  });
  f.workspace.capabilities.add(
    f.dot.id,
    'roadmap.md',
    'Zircon roadmap deadline is March 18.',
  );
  f.workspace.capabilities.add(
    f.dot.id,
    'unrelated.md',
    'Pineapple pizza ingredients and recipes.',
  );
  const network = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () =>
      completion({ role: 'assistant', content: 'March 18, from roadmap.md.' }),
    );
  await lastValueFrom(
    new DotAgent(f.store, f.workspace, config, f.dot.id)
      .run(input('chat'))
      .pipe(toArray()),
  );
  let body = JSON.stringify(
    JSON.parse(String(network.mock.calls.at(-1)?.[1]?.body)),
  );
  expect(body).toContain('Installed skill documents');
  expect(body).toContain('March 18');
  expect(body).not.toContain('Pineapple');
  expect(body).not.toContain('Installed skill research');
  const thread = f.workspace.bindThread('task', f.dot.id, 'Task', true);
  const task = f.store.createTask('Find zircon roadmap deadline', null, {
    dotId: f.dot.id,
    threadId: thread.id,
    context: '',
  });
  const claim = f.store.claim()!;
  await lastValueFrom(
    new DotAgent(f.store, f.workspace, config, f.dot.id)
      .run(input('task'))
      .pipe(toArray()),
  );
  expect(
    f.store
      .detail(task.id)
      ?.events.some((event) => event.text.startsWith('Knowledge: roadmap.md')),
  ).toBe(true);
  f.store.finish(claim, { text: 'March 18', sources: [], sample: false });
  f.workspace.capabilities.save(f.dot.id, {
    skills: [],
    tools: ['spaces_read'],
    approvalTools: [],
  });
  await lastValueFrom(
    new DotAgent(f.store, f.workspace, config, f.dot.id)
      .run(input('chat'))
      .pipe(toArray()),
  );
  body = String(network.mock.calls.at(-1)?.[1]?.body);
  expect(body).not.toContain('Installed skill documents');
});
it('does not expose or execute forbidden tools even if the model requests one', async () => {
  const f = fixture();
  f.workspace.bindThread('chat', f.dot.id, 'Chat');
  f.workspace.capabilities.save(f.dot.id, {
    skills: [],
    tools: [],
    approvalTools: [],
  });
  const network = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(
      completion(
        {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: 'forbidden',
              type: 'function',
              function: {
                name: 'create_space_page',
                arguments: JSON.stringify({
                  title: 'Forbidden',
                  content: 'Forbidden',
                }),
              },
            },
          ],
        },
        'tool_calls',
      ),
    )
    .mockResolvedValue(
      completion({ role: 'assistant', content: 'Unavailable.' }),
    );
  await lastValueFrom(
    new DotAgent(f.store, f.workspace, config, f.dot.id)
      .run(input('chat'))
      .pipe(toArray()),
  ).catch(() => {});
  expect(
    f.workspace.pages
      .list(f.dot.spaceId)
      .some((page) => page.title === 'Forbidden'),
  ).toBe(false);
  const body = JSON.parse(String(network.mock.calls[0][1]?.body));
  expect(body.tools ?? []).toEqual([]);
});
it('rejects unsupported formats and prevents cross-Dot knowledge management', async () => {
  const f = fixture(),
    other = f.workspace.createDot(
      f.dot.spaceId,
      'Other',
      'Other instructions',
      true,
      true,
    );
  const app = dotCapabilityRoutes(
    {
      workspace: f.workspace,
      config,
      computers: { configured: false },
    } as unknown as Platform,
    f.store,
  );
  const post = (body: unknown) =>
    app.request(`/dots/${f.dot.id}/knowledge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  expect(
    (await post({ name: 'document.pdf', text: 'Not really PDF' })).status,
  ).toBe(400);
  const uploaded = await post({
    name: 'notes.txt',
    text: 'Zircon deadline March 18',
  });
  expect(uploaded.status).toBe(201);
  const doc = await uploaded.json();
  await app.request(`/dots/${other.id}/knowledge/${doc.id}`, {
    method: 'DELETE',
  });
  expect(f.workspace.capabilities.documents(f.dot.id)).toHaveLength(1);
  expect((await app.request('/dots/missing/capabilities')).status).toBe(404);
});
it('requires explicit Task approval before a protected write and blocks the same tool in chat', async () => {
  const f = fixture();
  f.workspace.bindThread('task', f.dot.id, 'Protected', true);
  f.workspace.bindThread('chat', f.dot.id, 'Chat');
  f.workspace.capabilities.save(f.dot.id, {
    skills: [],
    tools: ['spaces_write'],
    approvalTools: ['spaces_write'],
  });
  const task = f.store.createTask('Create protected document', null, {
    dotId: f.dot.id,
    threadId: 'task',
    context: '',
  });
  f.store.claim();
  const call = () =>
    completion(
      {
        role: 'assistant',
        tool_calls: [
          {
            index: 0,
            id: 'protected',
            type: 'function',
            function: {
              name: 'create_space_page',
              arguments: JSON.stringify({
                title: 'Protected',
                content: 'Approved content',
              }),
            },
          },
        ],
      },
      'tool_calls',
    );
  vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(call())
    .mockResolvedValue(completion({ role: 'assistant', content: 'Waiting.' }));
  await lastValueFrom(
    new DotAgent(f.store, f.workspace, config, f.dot.id)
      .run(input('task'))
      .pipe(toArray()),
  ).catch(() => {});
  expect(f.store.task(task.id)?.phase).toBe('waiting_approval');
  expect(f.workspace.pages.list(f.dot.spaceId)).toHaveLength(0);
  f.store.approve(task.id);
  const claim = f.store.claim()!;
  vi.mocked(fetch)
    .mockResolvedValueOnce(call())
    .mockResolvedValue(completion({ role: 'assistant', content: 'Saved.' }));
  await lastValueFrom(
    new DotAgent(f.store, f.workspace, config, f.dot.id)
      .run(input('task'))
      .pipe(toArray()),
  );
  expect(f.workspace.pages.list(f.dot.spaceId)).toHaveLength(1);
  f.store.finish(claim, { text: 'Saved.', sources: [], sample: false });
  vi.mocked(fetch)
    .mockResolvedValueOnce(call())
    .mockResolvedValue(
      completion({ role: 'assistant', content: 'Needs a task.' }),
    );
  await lastValueFrom(
    new DotAgent(f.store, f.workspace, config, f.dot.id)
      .run(input('chat'))
      .pipe(toArray()),
  ).catch(() => {});
  expect(f.workspace.pages.list(f.dot.spaceId)).toHaveLength(1);
});
it('selects bounded relevant memory and ignores generic query words', async () => {
  const { relevantMemories, queryTerms } =
    await import('../src/server/dot-capabilities');
  expect(queryTerms('What is the Zircon deadline?')).toEqual([
    'zircon',
    'deadline',
  ]);
  expect(
    relevantMemories(
      ['Zircon decisions require dates.', 'Unrelated breakfast preferences.'],
      'zircon deadline',
    ),
  ).toEqual(['Zircon decisions require dates.']);
  expect(
    relevantMemories(
      Array.from({ length: 9 }, (_, i) => `Zircon ${i}`),
      'zircon',
    ),
  ).toHaveLength(5);
  expect(relevantMemories(['Private note'], 'the and')).toEqual([]);
});
