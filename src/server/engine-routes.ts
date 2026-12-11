import { Hono } from 'hono';
import { z } from 'zod';
import {
  credentialKind,
  dotEngineConfigInputSchema,
  engineConnectionInputSchema,
  engineConnectionPatchSchema,
  engineIdSchema,
  engineJobInputSchema,
  type EngineTarget,
} from '../shared/engines.js';
import { EngineAdapterError, engineErrorInfo } from './engines/contract.js';
import type { Platform } from './platform.js';
import type { EngineRouter } from './engines/router.js';

type EnginePlatform = Pick<
  Platform,
  'workspace' | 'engines' | 'engineCredential'
>;

type RouterPlatform = Pick<
  Platform,
  'workspace' | 'engines' | 'engineCredential'
> & {
  engineRouter?: EngineRouter;
};

function dotQuery(platform: EnginePlatform, value: string | undefined) {
  if (!value) return { dotId: undefined, error: null };
  if (!z.uuid().safeParse(value).success)
    return { dotId: undefined, error: 'Invalid Dot identifier.' };
  if (!platform.workspace.dot(value))
    return { dotId: undefined, error: 'Dot not found.' };
  return { dotId: value, error: null };
}

function validateTarget(
  platform: EnginePlatform,
  dotId: string,
  target: EngineTarget,
) {
  const descriptor = platform.engines.get(target.engineId);
  if (!descriptor) return 'Unknown engine.';
  if (!platform.engines.hasAdapter(target.engineId))
    return 'Engine adapter not installed.';
  if (target.connectionId) {
    const connection = platform.workspace.engines.connection(
      target.connectionId,
    );
    if (!connection) return 'Engine connection not found.';
    if (connection.engineId !== target.engineId)
      return 'Engine connection belongs to a different engine.';
    if (connection.dotId && connection.dotId !== dotId)
      return 'Engine connection is not available to this Dot.';
  }
  return null;
}

function adapterContext(
  platform: EnginePlatform,
  connection: NonNullable<
    ReturnType<EnginePlatform['workspace']['engines']['connection']>
  >,
  signal: AbortSignal,
) {
  if (!connection.enabled)
    throw new EngineAdapterError(
      'unsupported',
      'The engine connection is disabled.',
    );
  const credential = platform.engineCredential(connection.credentialRef);
  if (connection.credentialRef && !credential)
    throw new EngineAdapterError(
      'auth',
      'The engine connection credential is not available.',
    );
  return {
    ownerId: platform.workspace.ownerId,
    connection,
    credential,
    signal,
  };
}

function errorStatus(error: ReturnType<typeof engineErrorInfo>) {
  if (['auth', 'invalid_request', 'unsupported'].includes(error.code))
    return 400;
  return 502;
}

export function engineRoutes(platform: RouterPlatform) {
  const app = new Hono();

  app.get('/engines', (c) =>
    c.json({
      engines: platform.engines.list().map((engine) => ({
        ...engine,
        adapterInstalled: platform.engines.hasAdapter(engine.id),
      })),
      connections: platform.workspace.engines.listConnections(),
      models: platform.workspace.engines.models(),
    }),
  );

  app.get('/engines/:engineId', (c) => {
    const id = engineIdSchema.safeParse(c.req.param('engineId'));
    if (!id.success) return c.json({ error: 'Unknown engine.' }, 404);
    const engine = platform.engines.get(id.data);
    if (!engine) return c.json({ error: 'Unknown engine.' }, 404);
    return c.json({
      engine: {
        ...engine,
        adapterInstalled: platform.engines.hasAdapter(engine.id),
      },
      connections: platform.workspace.engines
        .listConnections()
        .filter((connection) => connection.engineId === engine.id),
      models: platform.workspace.engines.models(engine.id),
    });
  });

  app.get('/engine-connections', (c) => {
    const query = dotQuery(platform, c.req.query('dotId'));
    if (query.error) return c.json({ error: query.error }, 400);
    return c.json({
      connections: platform.workspace.engines.listConnections(query.dotId),
    });
  });

  app.post('/engine-connections', async (c) => {
    const parsed = engineConnectionInputSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success)
      return c.json({ error: 'Invalid engine connection.' }, 400);
    const input = parsed.data;
    if (input.dotId && !platform.workspace.dot(input.dotId))
      return c.json({ error: 'Dot not found.' }, 404);
    const descriptor = platform.engines.get(input.engineId);
    if (!descriptor) return c.json({ error: 'Unknown engine.' }, 400);
    const kind = credentialKind(input.credentialRef);
    if (kind && !descriptor.credentialRefKinds.includes(kind))
      return c.json(
        { error: 'Credential reference type is not supported by this engine.' },
        400,
      );
    const connection = platform.workspace.engines.saveConnection(input);
    return c.json(platform.workspace.engines.summary(connection), 201);
  });

  app.patch('/engine-connections/:id', async (c) => {
    const parsed = engineConnectionPatchSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success)
      return c.json({ error: 'Invalid engine connection update.' }, 400);
    const current = platform.workspace.engines.connection(c.req.param('id'));
    if (!current) return c.json({ error: 'Engine connection not found.' }, 404);
    if (parsed.data.credentialRef !== undefined) {
      const kind = credentialKind(parsed.data.credentialRef);
      const descriptor = platform.engines.get(current.engineId);
      if (kind && !descriptor?.credentialRefKinds.includes(kind))
        return c.json(
          {
            error: 'Credential reference type is not supported by this engine.',
          },
          400,
        );
    }
    try {
      const connection = platform.workspace.engines.updateConnection(
        current.id,
        parsed.data,
      );
      return c.json(platform.workspace.engines.summary(connection));
    } catch {
      return c.json({ error: 'Engine connection cannot be updated.' }, 409);
    }
  });

  app.delete('/engine-connections/:id', (c) => {
    try {
      if (!platform.workspace.engines.deleteConnection(c.req.param('id')))
        return c.json({ error: 'Engine connection not found.' }, 404);
      return c.json({ ok: true });
    } catch {
      return c.json(
        {
          error:
            'Engine connection is assigned to a Dot and cannot be deleted.',
        },
        409,
      );
    }
  });

  app.post('/engine-connections/:id/test', async (c) => {
    const connection = platform.workspace.engines.connection(c.req.param('id'));
    if (!connection)
      return c.json({ error: 'Engine connection not found.' }, 404);
    const signal = AbortSignal.any([
      c.req.raw.signal,
      AbortSignal.timeout(120_000),
    ]);
    try {
      const adapter = platform.engines.adapter(connection.engineId);
      const check = await adapter.validateConnection(
        adapterContext(platform, connection, signal),
      );
      platform.workspace.engines.setConnectionStatus(
        connection.id,
        check.status,
        check.ok ? null : check.message,
      );
      if (check.models.length)
        platform.workspace.engines.replaceModels(
          connection.engineId,
          check.models,
        );
      return c.json({
        connection: platform.workspace.engines.summary(
          platform.workspace.engines.connection(connection.id)!,
        ),
        check,
      });
    } catch (error) {
      const info = engineErrorInfo(error);
      const message = platform.workspace.engines.safeText(info.message);
      platform.workspace.engines.setConnectionStatus(
        connection.id,
        'error',
        message,
      );
      return c.json(
        {
          error: message,
          code: info.code,
          connection: platform.workspace.engines.summary(
            platform.workspace.engines.connection(connection.id)!,
          ),
        },
        errorStatus(info),
      );
    }
  });

  app.post('/engine-connections/:id/discover', async (c) => {
    const connection = platform.workspace.engines.connection(c.req.param('id'));
    if (!connection)
      return c.json({ error: 'Engine connection not found.' }, 404);
    const signal = AbortSignal.any([
      c.req.raw.signal,
      AbortSignal.timeout(120_000),
    ]);
    try {
      const adapter = platform.engines.adapter(connection.engineId);
      const report = await adapter.discoverCapabilities(
        adapterContext(platform, connection, signal),
      );
      if (report.models.length)
        platform.workspace.engines.replaceModels(
          connection.engineId,
          report.models,
        );
      const status = report.models.length ? 'connected' : 'degraded';
      platform.workspace.engines.setConnectionStatus(
        connection.id,
        status,
        report.models.length ? null : 'No models were discovered.',
      );
      return c.json({
        report,
        connection: platform.workspace.engines.summary(
          platform.workspace.engines.connection(connection.id)!,
        ),
      });
    } catch (error) {
      const info = engineErrorInfo(error);
      const message = platform.workspace.engines.safeText(info.message);
      platform.workspace.engines.setConnectionStatus(
        connection.id,
        'error',
        message,
      );
      return c.json(
        {
          error: message,
          code: info.code,
          connection: platform.workspace.engines.summary(
            platform.workspace.engines.connection(connection.id)!,
          ),
        },
        errorStatus(info),
      );
    }
  });

  app.get('/dots/:dotId/engine', (c) => {
    const dotId = c.req.param('dotId');
    if (!platform.workspace.dot(dotId))
      return c.json({ error: 'Dot not found.' }, 404);
    return c.json({ config: platform.workspace.engines.dotConfig(dotId) });
  });

  app.put('/dots/:dotId/engine', async (c) => {
    const dotId = c.req.param('dotId');
    if (!platform.workspace.dot(dotId))
      return c.json({ error: 'Dot not found.' }, 404);
    const parsed = dotEngineConfigInputSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success)
      return c.json({ error: 'Invalid Dot engine configuration.' }, 400);
    const input = parsed.data;
    const primaryError = validateTarget(platform, dotId, input);
    if (primaryError) return c.json({ error: primaryError }, 400);
    for (const fallback of input.fallbacks) {
      const error = validateTarget(platform, dotId, fallback);
      if (error) return c.json({ error }, 400);
    }
    if (
      input.repositoryId &&
      !platform.workspace.projects
        .list(dotId)
        .some((project) => project.id === input.repositoryId)
    )
      return c.json(
        { error: 'Repository is not authorized for this Dot.' },
        403,
      );
    return c.json(platform.workspace.engines.saveDotConfig(dotId, input));
  });

  app.delete('/dots/:dotId/engine', (c) => {
    const dotId = c.req.param('dotId');
    if (!platform.workspace.dot(dotId))
      return c.json({ error: 'Dot not found.' }, 404);
    return c.json({
      ok: platform.workspace.engines.deleteDotConfig(dotId),
    });
  });

  app.get('/engine-jobs', (c) => {
    const query = dotQuery(platform, c.req.query('dotId'));
    if (query.error) return c.json({ error: query.error }, 400);
    return c.json({
      jobs: platform.workspace.engines.listJobs(query.dotId),
    });
  });

  app.get('/engine-jobs/:id', (c) => {
    const detail = platform.workspace.engines.detail(c.req.param('id'));
    return detail
      ? c.json(detail)
      : c.json({ error: 'Engine job not found.' }, 404);
  });

  app.post('/engine-jobs', async (c) => {
    const parsed = engineJobInputSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: 'Invalid engine job.' }, 400);
    const input = parsed.data;
    if (!platform.workspace.dot(input.dotId))
      return c.json({ error: 'Dot not found.' }, 404);

    const dotConfig = platform.workspace.engines.dotConfig(input.dotId);
    if (!dotConfig)
      return c.json({ error: 'Dot has no engine configuration.' }, 400);

    const job = platform.workspace.engines.createJob(input);

    if (platform.engineRouter) {
      const signal = AbortSignal.any([
        c.req.raw.signal,
        AbortSignal.timeout(3600_000),
      ]);
      platform.engineRouter.executeJob(job.id, signal).catch((error) => {
        platform.workspace.engines.updateJob(job.id, {
          status: 'failed',
          error: engineErrorInfo(error),
        });
      });
    } else {
      platform.workspace.engines.updateJob(job.id, {
        status: 'failed',
        error: {
          code: 'unsupported',
          message: 'Engine router not available.',
          retryable: false,
          retryAfterMs: null,
          httpStatus: null,
          providerCode: null,
        },
      });
    }

    return c.json({ job }, 201);
  });

  app.post('/engine-jobs/:id/cancel', async (c) => {
    const jobId = c.req.param('id');
    const job = platform.workspace.engines.job(jobId);
    if (!job) return c.json({ error: 'Engine job not found.' }, 404);
    if (
      job.status === 'completed' ||
      job.status === 'failed' ||
      job.status === 'cancelled'
    )
      return c.json({ error: 'Job already finished.' }, 409);

    if (job.currentAttemptId) {
      const attempt = platform.workspace.engines.attempt(job.currentAttemptId);
      if (attempt) {
        const adapter = platform.engines.get(attempt.engineId);
        if (adapter && platform.engines.hasAdapter(attempt.engineId)) {
          const connection = platform.workspace.engines.connection(
            attempt.connectionId ?? '',
          );
          if (connection) {
            const signal = AbortSignal.any([
              c.req.raw.signal,
              AbortSignal.timeout(30_000),
            ]);
            try {
              const adapterInstance = platform.engines.adapter(
                attempt.engineId,
              );
              await adapterInstance.cancelTask(
                adapterContext(platform, connection, signal),
                {
                  engineId: attempt.engineId,
                  externalSessionId: attempt.externalSessionId ?? '',
                  jobId: attempt.jobId,
                  status: 'running',
                  createdAt: attempt.createdAt,
                  updatedAt: attempt.updatedAt,
                  url: null,
                },
              );
            } catch {
              /* cancellation is best-effort */
            }
          }
        }
      }
    }

    platform.workspace.engines.updateJob(jobId, { status: 'cancelled' });
    return c.json({ ok: true });
  });

  app.post('/engine-jobs/:id/recover', async (c) => {
    const jobId = c.req.param('id');
    const job = platform.workspace.engines.job(jobId);
    if (!job) return c.json({ error: 'Engine job not found.' }, 404);
    if (job.status !== 'failed' && job.status !== 'cancelled')
      return c.json({ error: 'Job is not in a recoverable state.' }, 409);

    if (!job.lastCheckpointId)
      return c.json({ error: 'No checkpoint available for recovery.' }, 409);

    const checkpoint = platform.workspace.engines.checkpoint(
      job.lastCheckpointId,
    );
    if (!checkpoint) return c.json({ error: 'Checkpoint not found.' }, 404);
    if (!checkpoint.safeToResume)
      return c.json({ error: 'Checkpoint is not safe to resume.' }, 409);

    const attempt = platform.workspace.engines.attempt(checkpoint.attemptId);
    if (!attempt) return c.json({ error: 'Attempt not found.' }, 404);

    const adapter = platform.engines.get(attempt.engineId);
    if (!adapter || !platform.engines.hasAdapter(attempt.engineId))
      return c.json({ error: 'Engine adapter not available.' }, 409);

    const signal = AbortSignal.any([
      c.req.raw.signal,
      AbortSignal.timeout(3600_000),
    ]);

    platform.workspace.engines.updateJob(jobId, {
      status: 'queued',
      error: null,
      progress: 0,
    });

    if (platform.engineRouter) {
      platform.engineRouter.executeJob(jobId, signal).catch((error) => {
        platform.workspace.engines.updateJob(jobId, {
          status: 'failed',
          error: engineErrorInfo(error),
        });
      });
    }

    return c.json({ ok: true, jobId });
  });

  return app;
}
