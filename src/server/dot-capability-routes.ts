import { Hono } from 'hono';
import { z } from 'zod';
import { capabilitySchema } from '../shared/dot-capabilities.js';
import type { Platform } from './platform.js';
import type { Store } from './store.js';
export function dotCapabilityRoutes(platform: Platform, store: Store) {
  const app = new Hono();
  app.use('/dots/:dotId/*', async (c, next) => {
    if (!platform.workspace.dot(c.req.param('dotId')!))
      return c.json({ error: 'Dot not found.' }, 404);
    await next();
  });
  app.get('/dots/:dotId/capabilities', (c) => {
    const dot = platform.workspace.dot(c.req.param('dotId'))!;
    const config = platform.config;
    return c.json({
      configuration: platform.workspace.capabilities.get(dot),
      documents: platform.workspace.capabilities.documents(dot.id),
      availability: {
        web:
          (config.webSearchProvider ?? 'parallel') === 'parallel' &&
          dot.researchAllowed &&
          store.settings().researchAllowed,
        browser:
          dot.researchAllowed &&
          store.settings().researchAllowed &&
          ((config.webSearchProvider ?? 'parallel') === 'parallel' ||
            !!(
              config.browserUrl &&
              config.browserSecret &&
              config.webSearchProvider === 'browser' &&
              !platform.computers.configured
            )),
        spaces_read: true,
        spaces_write: true,
        computer_read: platform.computers.configured,
        computer_write: platform.computers.configured,
        computer_execute: platform.computers.configured,
      },
    });
  });
  app.put('/dots/:dotId/capabilities', async (c) => {
    const value = capabilitySchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!value.success)
      return c.json({ error: 'Invalid Dot capabilities.' }, 400);
    platform.workspace.capabilities.save(c.req.param('dotId'), value.data);
    return c.json(value.data);
  });
  app.post('/dots/:dotId/knowledge', async (c) => {
    const value = z
      .object({
        name: z
          .string()
          .trim()
          .min(1)
          .max(160)
          .regex(/\.(txt|md)$/i),
        text: z.string().min(1).max(180000),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!value.success)
      return c.json(
        {
          error:
            'Only UTF-8 TXT and Markdown knowledge files up to 180 KB are supported.',
        },
        400,
      );
    if (
      value.data.text.includes('\0') ||
      Buffer.byteLength(value.data.text) > 180000
    )
      return c.json(
        {
          error:
            'Only UTF-8 TXT and Markdown knowledge files up to 180 KB are supported.',
        },
        400,
      );
    return c.json(
      platform.workspace.capabilities.add(
        c.req.param('dotId'),
        value.data.name,
        value.data.text,
      ),
      201,
    );
  });
  app.delete('/dots/:dotId/knowledge/:id', (c) => {
    platform.workspace.capabilities.remove(
      c.req.param('dotId'),
      c.req.param('id'),
    );
    return c.json({ ok: true });
  });
  return app;
}
