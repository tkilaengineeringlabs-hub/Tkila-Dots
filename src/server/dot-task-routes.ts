import type { Conversation } from '../shared/types.js';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Platform } from './platform.js';
import type { Store } from './store.js';
export function dotTaskRoutes(platform: Platform, store: Store) {
  const app = new Hono();
  const discussions = new Map<string, Promise<Conversation>>();
  app.post('/dots/:dotId/tasks', async (c) => {
    const dot = platform.workspace.dot(c.req.param('dotId'));
    if (!dot) return c.json({ error: 'Dot not found.' }, 404);
    const parsed = z
      .object({
        objective: z.string().trim().min(3).max(4000),
        context: z.string().trim().max(6000).default(''),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: 'Invalid task objective or context.' }, 400);
    if (platform.setup().missing.length)
      return c.json(
        { error: 'Task execution requires configured Intelligence and model.' },
        503,
      );
    if (store.settings().paused)
      return c.json(
        { error: 'Resume the workspace before starting a task.' },
        409,
      );
    const thread = await platform.createConversation(
      dot.id,
      parsed.data.objective.slice(0, 120),
      true,
    );
    const task = store.createTask(parsed.data.objective, null, {
      dotId: dot.id,
      threadId: thread.id,
      context: parsed.data.context,
    });
    platform.workspace.bindTask(task.id, thread.id);
    platform.ensureTaskRun(task);
    return c.json(task, 201);
  });
  app.post('/tasks/:id/approve', async (c) => {
    const pending = store.task(c.req.param('id'));
    if (
      pending?.approvalAction?.connectorApprovalId &&
      pending.phase === 'waiting_approval'
    ) {
      const raw = await c.req.text();
      const decisionBody = z
        .object({})
        .strict()
        .safeParse(
          raw
            ? (() => {
                try {
                  return JSON.parse(raw);
                } catch {
                  return null;
                }
              })()
            : {},
        );
      if (!decisionBody.success)
        return c.json({ error: 'Invalid connector approval arguments.' }, 400);
      try {
        await platform.connectors.decide(
          pending.approvalAction.connectorApprovalId,
          true,
        );
        return c.json(store.task(pending.id));
      } catch {
        return c.json(
          {
            error:
              'Connector approval execution failed; review the current permissions and proposal.',
          },
          409,
        );
      }
    }
    const task = store.approve(c.req.param('id'));
    return task
      ? c.json(task)
      : c.json({ error: 'This task is not waiting for approval.' }, 409);
  });
  app.post('/tasks/:id/reject', async (c) => {
    const pending = store.task(c.req.param('id'));
    if (
      pending?.approvalAction?.connectorApprovalId &&
      pending.phase === 'waiting_approval'
    ) {
      try {
        await platform.connectors.decide(
          pending.approvalAction.connectorApprovalId,
          false,
        );
        return c.json(store.task(pending.id));
      } catch {
        return c.json(
          { error: 'Connector approval is no longer pending.' },
          409,
        );
      }
    }
    const task = store.rejectApproval(c.req.param('id'));
    return task
      ? c.json(task)
      : c.json({ error: 'This task is not waiting for approval.' }, 409);
  });
  app.post('/tasks/:id/chat', async (c) => {
    const detail = store.detail(c.req.param('id'));
    if (!detail) return c.json({ error: 'Task not found.' }, 404);
    const { task } = detail;
    const run = detail.runs[0];
    if (
      task.status !== 'completed' ||
      !run?.result ||
      run.status !== 'completed'
    )
      return c.json(
        { error: 'Complete the task before discussing its result.' },
        409,
      );
    const executionThread =
      task.threadId ?? platform.workspace.taskThread(task.id);
    if (!executionThread)
      return c.json({ error: 'This task has no conversation.' }, 409);
    const execution = platform.workspace.requireThread(
      executionThread,
      task.dotId ?? undefined,
    );
    const existing = platform.workspace.taskDiscussion(task.id, run.id);
    if (existing) return c.json(existing);
    const key = `${task.id}:${run.id}`;
    let pending = discussions.get(key);
    if (!pending) {
      pending = (async () => {
        const chat = await platform.createConversation(
          execution.dotId,
          task.prompt.slice(0, 120),
        );
        platform.workspace.bindTaskDiscussion(chat.id, task.id, run.id);
        return chat;
      })();
      discussions.set(key, pending);
    }
    try {
      return c.json(await pending);
    } finally {
      if (discussions.get(key) === pending) discussions.delete(key);
    }
  });
  return app;
}
