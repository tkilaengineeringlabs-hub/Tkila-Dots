import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { lastValueFrom, toArray } from 'rxjs';
import { EventType, type RunAgentInput } from '@ag-ui/core';
import { Store } from '../src/server/store';
import { WorkspaceStore } from '../src/server/workspace';
import { Runner } from '../src/server/runner';
import { dotTaskRoutes } from '../src/server/dot-task-routes';
import { DotAgent } from '../src/server/dot-agent';
import type { Platform } from '../src/server/platform';
import { completion } from './fixtures/model-stream';
import { variantAppearance } from '../src/client/dots/variants/catalog';
const resources: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  resources
    .splice(0)
    .reverse()
    .forEach((close) => close());
});
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'tkila-dot-tasks-'));
  const file = join(dir, 'test.sqlite');
  const store = new Store(file),
    workspace = new WorkspaceStore(file, 'owner');
  resources.push(() => {
    workspace.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const dot = workspace.createDot(
    workspace.spaces()[0].id,
    'Mimo',
    'Analyze carefully.',
    true,
    true,
    undefined,
    undefined,
    undefined,
    { appearance: variantAppearance('sprout', 'moss') },
  );
  return { file, store, workspace, dot };
}
const config = {
  intelligenceKey: 'fixture',
  apiKey: 'fixture',
  model: 'fixture-model',
  baseUrl: 'https://unused.invalid/v1',
  runtimeUrl: '',
  voiceName: 'marin',
  slackUsers: [],
};
function input(threadId: string): RunAgentInput {
  return {
    threadId,
    runId: randomUUID(),
    state: {},
    context: [],
    messages: [
      {
        id: 'user',
        role: 'user',
        content: 'Complete the task with the real tools.',
      },
    ],
    tools: [],
    forwardedProps: {},
  };
}
function tool(name: string, args: unknown) {
  return completion(
    {
      role: 'assistant',
      tool_calls: [
        {
          index: 0,
          id: randomUUID(),
          type: 'function',
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    },
    'tool_calls',
  );
}
it('creates a separate Dot task, executes a real Space tool, stores its result, and opens a separate result discussion only on request', async () => {
  const f = fixture();
  const app = dotTaskRoutes(
    {
      workspace: f.workspace,
      ensureTaskRun: (task: import('../src/shared/types').Task) =>
        f.workspace.runs.ensure({
          dotId: task.dotId!,
          threadId: task.threadId!,
          taskId: task.id,
          routineId: null,
          sourceType: 'task',
          sourceId: task.id,
          objective: task.prompt,
        }),
      setup: () => ({ missing: [] }),
      createConversation: async (
        dotId: string,
        title: string,
        taskOnly: boolean,
      ) => f.workspace.bindThread(randomUUID(), dotId, title, taskOnly),
    } as unknown as Platform,
    f.store,
  );
  const response = await app.request(`/dots/${f.dot.id}/tasks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      objective: 'Create a research note',
      context: 'Keep the original appearance.',
    }),
  });
  expect(response.status).toBe(201);
  const task = await response.json();
  expect(f.workspace.conversations().filter((t) => !t.taskOnly)).toHaveLength(
    0,
  );
  vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(
      tool('create_space_page', {
        title: 'Task output',
        content: '# Actual persisted tool output',
      }),
    )
    .mockResolvedValueOnce(
      completion({ role: 'assistant', content: 'Created the task output.' }),
    );
  const phases: string[] = [];
  const runner = new Runner(
    f.store,
    { mode: 'live', baseUrl: '' },
    async (claim) => {
      expect(claim.phase).toBe('thinking');
      const agent = new DotAgent(f.store, f.workspace, config, f.dot.id);
      const events = await lastValueFrom(
        agent.run(input(claim.threadId!)).pipe(toArray()),
      );
      phases.push(f.store.task(claim.id)!.phase!);
      expect(events.some((e) => e.type === EventType.TOOL_CALL_START)).toBe(
        true,
      );
      return { text: 'Created the task output.', sources: [], sample: false };
    },
  );
  await runner.tick();
  expect(phases).toContain('working');
  expect(
    f.workspace.pages
      .list(f.dot.spaceId)
      .some((p) => p.title === 'Task output'),
  ).toBe(true);
  expect(f.store.task(task.id)?.status).toBe('completed');
  const reopened = new Store(f.file);
  expect(reopened.detail(task.id)?.runs[0].result?.text).toBe(
    'Created the task output.',
  );
  expect(reopened.task(task.id)?.context).toBe('Keep the original appearance.');
  reopened.close();
  expect(f.workspace.dot(f.dot.id)?.appearance).toEqual(
    variantAppearance('sprout', 'moss'),
  );
  const chat = await app.request(`/tasks/${task.id}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  expect(chat.status).toBe(200);
  expect(f.workspace.conversations().filter((t) => !t.taskOnly)).toHaveLength(
    1,
  );
  const conversation = await chat.json();
  expect(conversation.id).not.toBe(task.threadId);
  expect(f.workspace.requireThread(task.threadId).taskOnly).toBeTruthy();
  const run = f.store.detail(task.id)!.runs[0];
  expect(f.workspace.discussionSource(conversation.id)).toEqual({
    taskId: task.id,
    runId: run.id,
  });
  const repeated = await app.request(`/tasks/${task.id}/chat`, {
    method: 'POST',
  });
  expect((await repeated.json()).id).toBe(conversation.id);
  const reopenedWorkspace = new WorkspaceStore(f.file, 'owner');
  expect(reopenedWorkspace.taskDiscussion(task.id, run.id)?.id).toBe(
    conversation.id,
  );
  reopenedWorkspace.close();
  vi.mocked(fetch).mockResolvedValueOnce(
    completion({ role: 'assistant', content: 'The task created a note.' }),
  );
  await lastValueFrom(
    new DotAgent(f.store, f.workspace, config, f.dot.id)
      .run(input(conversation.id))
      .pipe(toArray()),
  );
  const requestBody = JSON.parse(
    String(vi.mocked(fetch).mock.calls.at(-1)?.[1]?.body),
  );
  expect(JSON.stringify(requestBody)).toContain('Created the task output.');
  expect(JSON.stringify(requestBody)).toContain(
    'Task result supplied as context for this separate conversation',
  );
  expect(f.store.detail(task.id)!.runs).toHaveLength(1);
});
it('persists pending approval, revokes execution, rejects generic resume, and resumes only after explicit approval', async () => {
  const f = fixture();
  const thread = f.workspace.bindThread(
    'approval-thread',
    f.dot.id,
    'Approval',
    true,
  );
  const task = f.store.createTask('Work after approval', null, {
    dotId: f.dot.id,
    threadId: thread.id,
    context: '',
  });
  const claim = f.store.claim()!;
  vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(
      tool('request_task_approval', {
        question: 'May I save a page in the selected Space?',
      }),
    )
    .mockResolvedValue(completion({ role: 'assistant', content: 'Waiting.' }));
  const agent = new DotAgent(f.store, f.workspace, config, f.dot.id);
  await lastValueFrom(agent.run(input(thread.id)).pipe(toArray())).catch(
    () => {},
  );
  expect(f.store.task(task.id)?.phase).toBe('waiting_approval');
  expect(f.store.owns(claim)).toBe(false);
  expect(
    f.store.finish(claim, { text: 'Late result', sources: [], sample: false }),
  ).toBe(false);
  f.store.action(task.id, 'pause');
  f.store.action(task.id, 'run');
  expect(f.store.claim()).toBeNull();
  const reopened = new Store(f.file);
  expect(reopened.task(task.id)?.approval).toContain('May I save');
  expect(reopened.approve(task.id)?.status).toBe('queued');
  const resumed = reopened.claim()!;
  expect(resumed.approvalGrantedAt).toBeTruthy();
  expect(
    reopened.waitForApproval(
      resumed,
      'May I save a page in the selected Space?',
    ),
  ).toBe(true);
  reopened.finish(resumed, {
    text: 'Approved result',
    sources: [],
    sample: false,
  });
  reopened.action(task.id, 'run');
  expect(reopened.task(task.id)?.approvalGrantedAt).toBeNull();
  reopened.close();
});
it('can execute a non-research Dot task with research disabled while scheduled research remains blocked', () => {
  const f = fixture();
  const scheduled = f.store.createTask('Scheduled research');
  f.store.createTask('Summarize provided notes', null, {
    dotId: f.dot.id,
    threadId: 'task-thread',
    context: 'Notes',
  });
  f.store.updateSettings({ researchAllowed: false });
  expect(f.store.claim()?.kind).toBe('dot');
  expect(f.store.task(scheduled.id)?.status).toBe('queued');
});
it('rejects pending approval without executing further work and prevents discussion of an incomplete task', async () => {
  const f = fixture();
  const thread = f.workspace.bindThread(
    'reject-thread',
    f.dot.id,
    'Task',
    true,
  );
  const task = f.store.createTask('Work only with approval', null, {
    dotId: f.dot.id,
    threadId: thread.id,
    context: '',
  });
  const claim = f.store.claim()!;
  f.store.waitForApproval(claim, 'Allow this action?');
  const app = dotTaskRoutes(
    { workspace: f.workspace } as unknown as Platform,
    f.store,
  );
  expect(
    (await app.request(`/tasks/${task.id}/chat`, { method: 'POST' })).status,
  ).toBe(409);
  const rejected = await app.request(`/tasks/${task.id}/reject`, {
    method: 'POST',
  });
  expect(rejected.status).toBe(200);
  expect(f.store.task(task.id)?.status).toBe('cancelled');
  expect(f.store.claim()).toBeNull();
  expect(f.store.approve(task.id)).toBeUndefined();
  expect(
    f.store
      .detail(task.id)
      ?.events.some((event) => event.text === 'Task approval rejected.'),
  ).toBe(true);
});
