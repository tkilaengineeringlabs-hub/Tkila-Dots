import { Hono } from 'hono';
import { z } from 'zod';
import { routineInput } from '../shared/routines.js';
import type { Store } from './store.js';
import type { Platform } from './platform.js';
import { RoutineScheduler } from './routine-scheduler.js';
export function routineRoutes(
  store: Store,
  platform: Platform,
  scheduler: RoutineScheduler,
) {
  const app = new Hono();
  app.get('/routines', (c) => c.json(store.routines.list()));
  app.get('/dots/:dotId/routines', (c) =>
    platform.workspace.dot(c.req.param('dotId'))
      ? c.json(store.routines.list(c.req.param('dotId')))
      : c.json({ error: 'Dot not found.' }, 404),
  );
  app.post('/dots/:dotId/routines', async (c) => {
    const dot = platform.workspace.dot(c.req.param('dotId'));
    if (!dot) return c.json({ error: 'Dot not found.' }, 404);
    const input = routineInput.safeParse(await c.req.json().catch(() => null));
    if (!input.success)
      return c.json({ error: 'Invalid routine schedule or timezone.' }, 400);
    try {
      return c.json(store.routines.save(dot.id, input.data), 201);
    } catch (error) {
      return c.json(
        {
          error:
            error instanceof Error
              ? error.message
              : 'Invalid routine schedule or timezone.',
        },
        400,
      );
    }
  });
  app.get('/routines/:id', (c) => {
    const routine = store.routines.get(c.req.param('id'));
    return routine
      ? c.json({ routine, occurrences: store.routines.occurrences(routine.id) })
      : c.json({ error: 'Routine not found.' }, 404);
  });
  app.put('/routines/:id', async (c) => {
    const routine = store.routines.get(c.req.param('id'));
    if (!routine) return c.json({ error: 'Routine not found.' }, 404);
    const input = routineInput.safeParse(await c.req.json().catch(() => null));
    if (!input.success)
      return c.json({ error: 'Invalid routine schedule or timezone.' }, 400);
    try {
      return c.json(store.routines.save(routine.dotId, input.data, routine.id));
    } catch (error) {
      return c.json(
        {
          error:
            error instanceof Error
              ? error.message
              : 'Invalid routine schedule or timezone.',
        },
        400,
      );
    }
  });
  app.post('/routines/:id/enabled', async (c) => {
    const input = z
      .object({ enabled: z.boolean() })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.json({ error: 'Invalid routine state.' }, 400);
    try {
      return c.json(
        store.routines.toggle(c.req.param('id'), input.data.enabled),
      );
    } catch (error) {
      return c.json(
        {
          error: error instanceof Error ? error.message : 'Routine not found.',
        },
        409,
      );
    }
  });
  app.post('/routines/:id/run', async (c) => {
    try {
      const task = await scheduler.runNow(c.req.param('id'));
      return task
        ? c.json(task, 201)
        : c.json(
            { error: 'Routine dispatch failed. Check its activity.' },
            503,
          );
    } catch (error) {
      return c.json(
        {
          error:
            error instanceof Error ? error.message : 'Routine dispatch failed.',
        },
        409,
      );
    }
  });
  app.delete('/routines/:id', (c) => {
    store.routines.remove(c.req.param('id'));
    return c.json({ ok: true });
  });
  app.post('/notifications/:id/read', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isSafeInteger(id) || id < 1)
      return c.json({ error: 'Invalid notification.' }, 400);
    store.routines.readNotification(id);
    return c.json({ ok: true });
  });
  return app;
}
