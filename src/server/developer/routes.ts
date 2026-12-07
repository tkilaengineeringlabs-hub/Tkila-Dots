import { Hono } from 'hono';
import type { Platform } from '../platform.js';
import { projectInput, projectPolicies } from '../../shared/developer.js';
export function developerRoutes(platform: Platform) {
  const app = new Hono();
  app.use('/dots/:dotId/projects/*', async (c, next) => {
    if (!platform.workspace.dot(c.req.param('dotId')!))
      return c.json({ error: 'Dot not found.' }, 404);
    await next();
  });
  app.get('/dots/:dotId/projects', (c) => {
    if (!platform.workspace.dot(c.req.param('dotId')))
      return c.json({ error: 'Dot not found.' }, 404);
    return c.json(platform.workspace.projects.list(c.req.param('dotId')));
  });
  app.post('/dots/:dotId/projects', async (c) => {
    const dotId = c.req.param('dotId');
    if (!platform.workspace.dot(dotId))
      return c.json({ error: 'Dot not found.' }, 404);
    const input = projectInput.safeParse(await c.req.json().catch(() => null));
    if (!input.success)
      return c.json({ error: 'Invalid project authorization.' }, 400);
    try {
      return c.json(
        platform.workspace.projects.authorize(dotId, input.data),
        201,
      );
    } catch {
      return c.json(
        {
          error:
            'Choose an existing specific project directory accessible to the backend.',
        },
        400,
      );
    }
  });
  app.put('/dots/:dotId/projects/:id', async (c) => {
    const input = projectPolicies.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!input.success)
      return c.json({ error: 'Invalid project policies.' }, 400);
    try {
      platform.workspace.projects.policy(
        c.req.param('dotId'),
        c.req.param('id'),
        input.data,
      );
      return c.json({ ok: true });
    } catch {
      return c.json({ error: 'Project not found.' }, 404);
    }
  });
  app.delete('/dots/:dotId/projects/:id', async (c) => {
    platform.workspace.projects.revoke(c.req.param('dotId'), c.req.param('id'));
    await platform.developer.cancelDot(c.req.param('dotId'));
    return c.json({ ok: true });
  });
  return app;
}
