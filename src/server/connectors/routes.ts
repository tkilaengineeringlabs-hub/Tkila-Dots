import { Hono } from 'hono';
import { setCookie, getCookie, deleteCookie } from 'hono/cookie';
import { permissionInput } from '../../shared/connectors.js';
import type { ConnectorRegistry } from './registry.js';
const cookie = 'tkila-oauth-google';
export function oauthCallback(registry: ConnectorRegistry) {
  return async (c: import('hono').Context) => {
    c.header('Cache-Control', 'no-store');
    c.header('Referrer-Policy', 'no-referrer');
    const value = getCookie(c, cookie) ?? '';
    deleteCookie(c, cookie, { path: '/api/connectors/google/callback' });
    let success = false;
    try {
      const state = c.req.query('state') ?? '',
        code = c.req.query('code') ?? '';
      if (!value || !state || !code || state.length > 100 || code.length > 4096)
        throw Error();
      await registry.google.callback(state, value, code);
      success = true;
    } catch {
      /* Never expose provider/token responses or callback code. */
    }
    const origin = registry.google.configured
      ? new URL(registry.google.config.googleRedirectUri!).origin
      : new URL(c.req.url).origin;
    return c.redirect(
      `${origin}/?connector=google&connection=${success ? 'connected' : 'failed'}`,
      303,
    );
  };
}
export function connectorRoutes(
  registry: ConnectorRegistry,
  authenticatedOwner: (c: import('hono').Context) => string = () =>
    registry.workspace.ownerId,
) {
  const app = new Hono();
  app.get('/dots/:dotId/connectors', (c) =>
    registry.workspace.dot(c.req.param('dotId'))
      ? c.json(registry.hub(c.req.param('dotId')))
      : c.json({ error: 'Dot not found.' }, 404),
  );
  app.post('/connectors/google/start', (c) => {
    try {
      const start = registry.google.start();
      setCookie(c, cookie, start.cookie, {
        httpOnly: true,
        sameSite: 'Lax',
        secure:
          new URL(registry.google.config.googleRedirectUri!).protocol ===
          'https:',
        path: '/api/connectors/google/callback',
        maxAge: 600,
      });
      return c.json({ url: start.url });
    } catch {
      return c.json({ error: 'Connectors are not configured.' }, 503);
    }
  });
  app.delete('/connectors/accounts/:id', async (c) => {
    return c.json(await registry.disconnect(c.req.param('id')));
  });
  app.put('/dots/:dotId/connectors/permissions', async (c) => {
    const dot = registry.workspace.dot(c.req.param('dotId'));
    if (!dot) return c.json({ error: 'Dot not found.' }, 404);
    const parsed = permissionInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success)
      return c.json({ error: 'Invalid connector permission.' }, 400);
    try {
      const p = parsed.data;
      registry.validatePermission(p.accountId, p.capability);
      registry.workspace.connectors.savePermission(
        dot.id,
        p.accountId,
        p.capability,
        p.enabled,
        registry
          .hub(dot.id)
          .providers.flatMap((provider) => provider.capabilities)
          .find((cap) => cap.id === p.capability)?.requiresApproval
          ? 'always'
          : p.approvalMode,
      );
      return c.json(registry.hub(dot.id));
    } catch {
      return c.json({ error: 'Connected account not found.' }, 404);
    }
  });
  app.post('/connectors/approvals/:id/:decision', async (c) => {
    const decision = c.req.param('decision');
    if (!['approve', 'reject'].includes(decision))
      return c.json({ error: 'Invalid connector approval.' }, 400);
    const body = await c.req.json().catch(() => null);
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      Object.keys(body).length
    )
      return c.json({ error: 'Invalid connector approval arguments.' }, 400);
    try {
      return c.json(
        await registry.decide(
          c.req.param('id'),
          decision === 'approve',
          authenticatedOwner(c),
        ),
      );
    } catch (error) {
      return c.json(
        {
          error:
            error instanceof Error
              ? error.message
              : 'Connector execution failed.',
        },
        409,
      );
    }
  });
  app.get('/approvals', (c) => {
    try {
      return c.json(
        registry.listRequests(undefined, undefined, authenticatedOwner(c)),
      );
    } catch {
      return c.json({ error: 'Approval owner access denied.' }, 403);
    }
  });
  app.get('/approvals/:id', (c) => {
    try {
      return c.json(registry.request(c.req.param('id'), authenticatedOwner(c)));
    } catch {
      return c.json({ error: 'Approval request not found.' }, 404);
    }
  });
  app.get('/conversations/:id/approval-events', (c) => {
    try {
      const owner = authenticatedOwner(c);
      registry.requireOwner(owner);
      const conversation = registry.workspace.requireThread(c.req.param('id'));
      return c.json(
        registry.listRequests(conversation.dotId, conversation.id, owner),
      );
    } catch {
      return c.json({ error: 'Conversation not found.' }, 404);
    }
  });
  app.post('/approvals/:id/:decision', async (c) => {
    const decision = c.req.param('decision');
    if (!['approve', 'reject'].includes(decision))
      return c.json({ error: 'Invalid connector approval.' }, 400);
    const body = await c.req.json().catch(() => null);
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      Object.keys(body).length
    )
      return c.json({ error: 'Invalid connector approval arguments.' }, 400);
    try {
      const owner = authenticatedOwner(c);
      if (decision === 'reject')
        return c.json(registry.reject(c.req.param('id'), owner));
      const request = registry.accept(c.req.param('id'), owner);
      // Execution is server-owned and has no dependency on this HTTP connection/browser.
      void registry.runApproved(request.id).catch(() => {});
      return c.json(request, 202);
    } catch (error) {
      return c.json(
        {
          error:
            error instanceof Error
              ? error.message
              : 'Connector execution failed.',
        },
        409,
      );
    }
  });
  return app;
}
