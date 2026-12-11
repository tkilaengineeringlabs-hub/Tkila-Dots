import { developerRoutes } from './developer/routes.js';
import { engineRoutes } from './engine-routes.js';
import { connectorRoutes, oauthCallback } from './connectors/routes.js';
import { routineRoutes } from './routine-routes.js';
import { RoutineScheduler } from './routine-scheduler.js';
import { dotCapabilityRoutes } from './dot-capability-routes.js';
import { dotTaskRoutes } from './dot-task-routes.js';
import { computerRoutes } from './computer-routes.js';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { Store } from './store.js';
import { Runner } from './runner.js';
import { configured, type Config } from './research.js';
import type { Task } from '../shared/types.js';
import type { Platform } from './platform.js';
import { VoiceService } from './voice.js';
import { workspaceRoutes } from './workspace-routes.js';
const interval = z.number().int().min(60).max(31_536_000).nullable();
export interface AppOptions {
  store: Store;
  runner: Runner;
  config: Config;
  ownerToken?: string;
  origin?: string;
  platform?: Platform;
  routineScheduler?: RoutineScheduler;
}
export function createApp({
  store,
  runner,
  config,
  ownerToken,
  origin,
  platform,
  routineScheduler,
}: AppOptions) {
  const app = new Hono<{ Variables: { approvalOwnerId: string } }>();
  // OAuth callback has a one-use state + browser-cookie boundary, not bearer auth.
  if (platform)
    app.get(
      '/api/connectors/google/callback',
      oauthCallback(platform.connectors),
    );
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: 1_000_000,
      onError: (c) => c.json({ error: 'Request is too large.' }, 413),
    }),
  );
  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    const requestUrl = new URL(c.req.url);
    const allowedHosts = new Set([
      'localhost',
      '127.0.0.1',
      '[::1]',
      ...(origin ? [new URL(origin).hostname] : []),
    ]);
    if (!ownerToken && !allowedHosts.has(requestUrl.hostname))
      return c.json({ error: 'Unrecognized host.' }, 403);
    const requestOrigin = c.req.header('origin');
    const expectedOrigin = origin ?? new URL(c.req.url).origin;
    if (requestOrigin && requestOrigin !== expectedOrigin)
      return c.json({ error: 'Cross-origin requests are not allowed.' }, 403);
    if (c.req.header('sec-fetch-site') === 'cross-site')
      return c.json({ error: 'Cross-site requests are not allowed.' }, 403);
    if (ownerToken) {
      const expected = Buffer.from(ownerToken);
      const supplied = Buffer.from(
        c.req.header('authorization')?.replace(/^Bearer /, '') ?? '',
      );
      if (
        expected.length !== supplied.length ||
        !timingSafeEqual(expected, supplied)
      )
        return c.json(
          { error: 'Enter your owner access token to unlock OpenDots.' },
          401,
        );
    }
    if (
      !['GET', 'HEAD'].includes(c.req.method) &&
      !c.req.header('content-type')?.includes('application/json')
    )
      return c.json({ error: 'Use application/json.' }, 415);
    if (platform) c.set('approvalOwnerId', platform.workspace.ownerId);
    await next();
  });
  if (platform) {
    app.route('/api', developerRoutes(platform));
    app.route('/api', engineRoutes(platform));
    app.delete('/api/dots/:id', async (c) => {
      const id = c.req.param('id');
      if (
        !platform.workspace.dot(id) &&
        !platform.workspace.deletedDotIds().includes(id)
      )
        return c.json({ error: 'Dot not found.' }, 404);
      if (
        platform.workspace.deletedDotIds().includes(id) &&
        !platform.workspace.pendingDeletedDotIds().includes(id)
      )
        return c.json({ ok: true, deletedDotId: id });
      store.identifyDotTasks(id, platform.workspace.dotTaskIds(id));
      platform.workspace.beginDeleteDot(id);
      store.stopDotWork(id);
      for (const task of store.tasks().filter((task) => task.dotId === id)) {
        if (!['completed', 'failed', 'cancelled'].includes(task.status))
          store.action(task.id, 'cancel');
        runner.abort(task.id);
      }
      for (const run of platform.workspace.runs
        .list()
        .filter(
          (run) =>
            run.dotId === id &&
            [
              'queued',
              'running',
              'waiting_tool',
              'waiting_approval',
              'recovery_required',
            ].includes(run.status),
        ))
        platform.agentRunner.cancel(run.id);
      try {
        await platform.developer.cancelDot(id);
        await platform.connectors.stopDot(id);
        await voice?.stopDot(id);
        await platform.computers.stopForDeletion(id);
      } catch {
        return c.json(
          {
            error:
              'Dot execution is disabled, but its workers could not be stopped. Restore Docker/supervisor connectivity and retry deletion.',
          },
          409,
        );
      }
      store.deleteDotWork(id);
      platform.workspace.deleteDotData(id);
      return c.json({ ok: true, deletedDotId: id });
    });
    app.get('/api/agent-runs', (c) => c.json(platform.workspace.runs.list()));
    app.get('/api/agent-runs/:id', (c) => {
      const run = platform.workspace.runs.get(c.req.param('id'));
      return run
        ? c.json({ run, steps: platform.workspace.runs.steps(run.id) })
        : c.json({ error: 'Agent run not found.' }, 404);
    });
    app.post('/api/agent-runs/:id/:action', async (c) => {
      const parsed = z
        .object({})
        .strict()
        .safeParse(await c.req.json().catch(() => null));
      if (!parsed.success)
        return c.json({ error: 'Invalid agent run action.' }, 400);
      try {
        const action = c.req.param('action'),
          id = c.req.param('id');
        if (action === 'cancel') platform.agentRunner.cancel(id);
        else if (action === 'retry') platform.agentRunner.retry(id);
        else if (action === 'resume') await platform.agentRunner.resume(id);
        else return c.json({ error: 'Invalid agent run action.' }, 400);
        return c.json(platform.workspace.runs.get(id));
      } catch {
        return c.json(
          { error: 'Agent run cannot perform this action safely.' },
          409,
        );
      }
    });
    app.route(
      '/api',
      connectorRoutes(platform.connectors, (c) => {
        const owner = c.get('approvalOwnerId');
        if (typeof owner !== 'string')
          throw Error('Approval owner access denied.');
        return owner;
      }),
    );
    app.route('/api', computerRoutes(platform.computers));
    app.route('/api', dotTaskRoutes(platform, store));
    app.route(
      '/api',
      routineRoutes(
        store,
        platform,
        routineScheduler ?? new RoutineScheduler(store, platform),
      ),
    );
    app.route('/api', dotCapabilityRoutes(platform, store));
  }
  const voice = platform ? new VoiceService(platform) : undefined;
  if (platform && voice) app.route('/api', workspaceRoutes(platform, voice));
  const describeTask = (task: Task): Task => {
    const threadId = task.threadId ?? platform?.workspace.taskThread(task.id);
    if (!threadId || !platform) return task;
    try {
      const thread = platform.workspace.requireThread(threadId);
      return { ...task, threadId, dotId: thread.dotId };
    } catch {
      return task;
    }
  };
  app.get('/api/state', (c) =>
    c.json({
      agentRuns: platform?.workspace.runs.list() ?? [],
      approvalPendingCount:
        platform?.connectors
          ?.listRequests()
          .filter((a) => a.status === 'pending').length ?? 0,
      connectorExecutions: platform?.workspace.connectors.executions() ?? [],
      routines: store.routines.list(),
      notifications: store.routines.notifications(),
      settings: store.settings(),
      tasks: store.tasks().map(describeTask),
      memories: store.memories(),
      mode: config.mode,
      configured: configured(config),
    }),
  );
  app.post('/api/tasks', async (c) => {
    const parsed = z
      .object({
        prompt: z.string().trim().min(3).max(4000),
        intervalSeconds: interval.optional(),
        threadId: z.string().optional(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json(
        {
          error:
            'Enter a request between 3 and 4,000 characters; repeat intervals must be at least 60 seconds.',
        },
        400,
      );
    if (!store.settings().researchAllowed)
      return c.json({ error: 'Research is disabled in Settings.' }, 403);
    if (platform) {
      if (platform.setup().missing.length)
        return c.json(
          { error: `Setup required: ${platform.setup().missing.join(', ')}.` },
          503,
        );
      if (!parsed.data.threadId)
        return c.json(
          { error: 'Select a conversation for this scheduled task.' },
          400,
        );
      try {
        platform.workspace.requireThread(parsed.data.threadId);
      } catch {
        return c.json(
          { error: 'Conversation is not owned by this workspace.' },
          403,
        );
      }
    }
    const task = store.createTask(
      parsed.data.prompt,
      parsed.data.intervalSeconds,
    );
    if (platform && parsed.data.threadId)
      platform.workspace.bindTask(task.id, parsed.data.threadId);
    return c.json(task, 201);
  });
  app.get('/api/tasks/:id', (c) => {
    const detail = store.detail(c.req.param('id'));
    return detail
      ? c.json({
          ...detail,
          task: describeTask(detail.task),
          agentRun: platform?.workspace.runs.byTask(detail.task.id),
          agentSteps: platform?.workspace.runs.byTask(detail.task.id)
            ? platform.workspace.runs.steps(
                platform.workspace.runs.byTask(detail.task.id)!.id,
              )
            : [],
        })
      : c.json({ error: 'Task not found.' }, 404);
  });
  app.post('/api/tasks/:id/actions', async (c) => {
    const parsed = z
      .object({ action: z.enum(['run', 'pause', 'cancel']) })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Unknown task action.' }, 400);
    if (
      parsed.data.action === 'run' &&
      !store.settings().researchAllowed &&
      store.task(c.req.param('id'))?.kind !== 'dot'
    )
      return c.json({ error: 'Research is disabled in Settings.' }, 403);
    const run = platform?.workspace.runs.byTask(c.req.param('id'));
    if (run?.status === 'recovery_required' && parsed.data.action === 'run') {
      try {
        await platform?.agentRunner.resume(run.id);
      } catch {
        return c.json(
          {
            error:
              'Recovery requires verified tool evidence or a readable checkpoint. No action was replayed.',
          },
          409,
        );
      }
    }
    if (run?.status === 'failed' && parsed.data.action === 'run') {
      try {
        platform?.agentRunner.retry(run.id);
      } catch {
        return c.json(
          { error: 'Agent run cannot perform this action safely.' },
          409,
        );
      }
    }
    const task = store.action(c.req.param('id'), parsed.data.action);
    if (parsed.data.action !== 'run') runner.abort(c.req.param('id'));
    if (run && parsed.data.action === 'cancel')
      platform?.agentRunner.cancel(run.id);
    return task ? c.json(task) : c.json({ error: 'Task not found.' }, 404);
  });
  app.put('/api/tasks/:id/schedule', async (c) => {
    const parsed = z
      .object({ intervalSeconds: interval })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json(
        { error: 'Repeat interval must be 60 seconds to one year, or null.' },
        400,
      );
    const task = store.schedule(c.req.param('id'), parsed.data.intervalSeconds);
    return task ? c.json(task) : c.json({ error: 'Task not found.' }, 404);
  });
  app.patch('/api/settings', async (c) => {
    const parsed = z
      .object({
        name: z.string().trim().min(1).max(40).optional(),
        paused: z.boolean().optional(),
        researchAllowed: z.boolean().optional(),
        memoryAllowed: z.boolean().optional(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Invalid settings.' }, 400);
    const previous = store.settings();
    const settings = store.updateSettings(parsed.data);
    if (
      settings.paused ||
      !settings.researchAllowed ||
      previous.memoryAllowed !== settings.memoryAllowed
    )
      runner.abortAll();
    if (settings.paused) voice?.abortAll();
    else void voice?.resumePending();
    return c.json(settings);
  });
  app.post('/api/memories', async (c) => {
    const parsed = z
      .object({ text: z.string().trim().min(1).max(2000) })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json(
        { error: 'Memory must be between 1 and 2,000 characters.' },
        400,
      );
    return c.json(store.saveMemory(parsed.data.text), 201);
  });
  app.put('/api/memories/:id', async (c) => {
    const parsed = z
      .object({ text: z.string().trim().min(1).max(2000) })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json(
        { error: 'Memory must be between 1 and 2,000 characters.' },
        400,
      );
    if (!store.memories().some((m) => m.id === c.req.param('id')))
      return c.json({ error: 'Memory not found.' }, 404);
    return c.json(store.saveMemory(parsed.data.text, c.req.param('id')));
  });
  app.delete('/api/memories/:id', (c) =>
    store.deleteMemory(c.req.param('id'))
      ? c.json({ ok: true })
      : c.json({ error: 'Memory not found.' }, 404),
  );
  app.onError((error, c) => {
    console.error('API request failed:', error.name);
    return c.json(
      {
        error:
          'The server could not complete this request. Check server logs and database access.',
      },
      500,
    );
  });
  return app;
}
