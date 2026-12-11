import type {
  EngineTarget,
  EngineErrorInfo,
  EngineRunResult,
  EngineTaskRequest,
  EngineSession,
  EngineJob,
} from '../../shared/engines.js';
import { engineErrorInfo, type EngineAdapterContext } from './contract.js';
import {
  engineCircuitBreaker,
  type CircuitBreakerState,
} from './circuit-breaker.js';
import type { EngineStore } from './store.js';
import type { EngineRegistry } from './contract.js';

export interface EngineRouterConfig {
  maxRetriesPerEngine: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
  backoffMultiplier: number;
  jitterFactor: number;
}

const defaultRouterConfig: EngineRouterConfig = {
  maxRetriesPerEngine: 2,
  baseBackoffMs: 2_000,
  maxBackoffMs: 60_000,
  backoffMultiplier: 2,
  jitterFactor: 0.2,
};

export interface FallbackDecision {
  shouldFallback: boolean;
  reason: string;
  nextTarget: EngineTarget | null;
  backoffMs: number;
}

export interface EngineRouterDependencies {
  engines: EngineRegistry;
  store: EngineStore;
  getContext: (
    connectionId: string,
    signal: AbortSignal,
  ) => Promise<EngineAdapterContext>;
  onJobUpdate: (
    jobId: string,
    patch: Parameters<EngineStore['updateJob']>[1],
  ) => Promise<void>;
  onAttemptUpdate: (
    attemptId: string,
    patch: Parameters<EngineStore['updateAttempt']>[1],
  ) => Promise<void>;
  onEvent: (
    jobId: string,
    event: Parameters<EngineStore['addEvent']>[1],
    attemptId?: string,
  ) => Promise<void>;
  onCheckpoint: (
    jobId: string,
    attemptId: string,
    payload: unknown,
    summary: string,
    safeToResume: boolean,
  ) => Promise<void>;
}

function isRetryableError(info: EngineErrorInfo): boolean {
  return (
    info.retryable &&
    ['rate_limited', 'timeout', 'capacity', 'network'].includes(info.code)
  );
}

function isQuotaExhausted(info: EngineErrorInfo): boolean {
  return info.code === 'quota_exhausted';
}

function isAuthError(info: EngineErrorInfo): boolean {
  return info.code === 'auth';
}

function isCircuitOpen(state: CircuitBreakerState): boolean {
  return (
    state.state === 'open' &&
    (state.nextAttemptAt === null || Date.now() < state.nextAttemptAt)
  );
}

function calculateBackoff(attempt: number, config: EngineRouterConfig): number {
  const base = Math.min(
    config.baseBackoffMs * Math.pow(config.backoffMultiplier, attempt),
    config.maxBackoffMs,
  );
  const jitter = base * config.jitterFactor * Math.random();
  return Math.floor(base + jitter);
}

function makeError(
  code: EngineErrorInfo['code'],
  message: string,
  retryable: boolean,
): EngineErrorInfo {
  return {
    code,
    message,
    retryable,
    retryAfterMs: null,
    httpStatus: null,
    providerCode: null,
  };
}

export class EngineRouter {
  private readonly config: EngineRouterConfig;
  private readonly deps: EngineRouterDependencies;

  constructor(
    deps: EngineRouterDependencies,
    config: Partial<EngineRouterConfig> = {},
  ) {
    this.deps = deps;
    this.config = { ...defaultRouterConfig, ...config };
  }

  async executeJob(jobId: string, signal: AbortSignal): Promise<void> {
    const job = this.deps.store.job(jobId);
    if (!job) throw new Error('Job not found');
    if (job.status !== 'queued' && job.status !== 'starting') return;

    const dotConfig = this.deps.store.dotConfig(job.dotId);
    if (!dotConfig) throw new Error('Dot engine config not found');

    const targets = [dotConfig, ...dotConfig.fallbacks].filter((t) => {
      const descriptor = this.deps.engines.get(t.engineId);
      return descriptor && this.deps.engines.hasAdapter(t.engineId);
    });

    if (targets.length === 0) {
      await this.deps.onJobUpdate(jobId, {
        status: 'failed',
        error: makeError(
          'unsupported',
          'No available engine adapter for this Dot configuration.',
          false,
        ),
      });
      return;
    }

    for (let targetIndex = 0; targetIndex < targets.length; targetIndex++) {
      const target = targets[targetIndex];
      if (signal.aborted) return;

      const circuitState = engineCircuitBreaker.getState(
        target.engineId,
        target.connectionId ?? '',
      );
      if (isCircuitOpen(circuitState)) {
        await this.deps.onEvent(jobId, {
          type: 'lifecycle',
          status: 'waiting_approval',
          summary: `Engine ${target.engineId} circuit open, trying fallback`,
          data: { engineId: target.engineId, fallbackIndex: targetIndex + 1 },
        });
        continue;
      }

      const connection = this.deps.store.connection(target.connectionId ?? '');
      if (!connection) {
        await this.deps.onEvent(jobId, {
          type: 'lifecycle',
          status: 'waiting_approval',
          summary: `Connection not found for engine ${target.engineId}, trying fallback`,
          data: {
            engineId: target.engineId,
            connectionId: target.connectionId,
          },
        });
        continue;
      }

      for (let retry = 0; retry <= this.config.maxRetriesPerEngine; retry++) {
        if (signal.aborted) return;

        const context = await this.deps.getContext(connection.id, signal);
        const adapter = this.deps.engines.adapter(target.engineId);

        let attempt;
        try {
          attempt = this.deps.store.startAttempt(jobId, {
            engineId: target.engineId,
            providerId: target.providerId,
            modelId: target.modelId,
            reasoning: target.reasoning,
            connectionId: connection.id,
          });
        } catch (error) {
          const info = engineErrorInfo(error);
          if (error instanceof Error && error.message === 'engine_job_terminal')
            return;
          await this.handleError(
            jobId,
            target,
            connection,
            info,
            retry,
            targetIndex,
            targets,
            signal,
          );
          continue;
        }

        await this.deps.onJobUpdate(jobId, {
          currentAttemptId: attempt.id,
          status: 'starting',
        });
        await this.deps.onAttemptUpdate(attempt.id, { status: 'running' });

        let session: EngineSession;
        try {
          session = await adapter.createSession(
            context,
            this.buildTaskRequest(job, target, attempt.id),
          );
        } catch (error) {
          const info = engineErrorInfo(error);
          await this.handleAttemptFailure(
            jobId,
            attempt.id,
            target,
            connection,
            info,
            retry,
            targetIndex,
            targets,
          );
          continue;
        }

        await this.deps.onAttemptUpdate(attempt.id, {
          externalSessionId: session.externalSessionId,
          status: 'running',
        });

        let result: EngineRunResult;
        try {
          result = await adapter.executeTask(
            context,
            this.buildTaskRequest(job, target, attempt.id),
            session,
          );
        } catch (error) {
          const info = engineErrorInfo(error);
          await this.handleAttemptFailure(
            jobId,
            attempt.id,
            target,
            connection,
            info,
            retry,
            targetIndex,
            targets,
          );
          continue;
        }

        await this.deps.onAttemptUpdate(attempt.id, {
          status: result.status,
          externalSessionId: result.externalSessionId,
          usage: result.usage,
          error: result.error,
        });

        if (result.status === 'completed') {
          engineCircuitBreaker.recordSuccess(target.engineId, connection.id);
          await this.handleSuccess(jobId, attempt.id, result);
          return;
        }

        engineCircuitBreaker.recordFailure(
          target.engineId,
          connection.id,
          result.error?.code,
        );
        const fallbackDecision = this.shouldFallback(
          result.error!,
          retry,
          targetIndex,
          targets.length,
          targets,
        );

        if (fallbackDecision.shouldFallback) {
          // targetIndex and targets available in closure
          await this.deps.onEvent(jobId, {
            type: 'lifecycle',
            status: 'failed',
            summary: fallbackDecision.reason,
            data: {
              engineId: target.engineId,
              nextEngine: fallbackDecision.nextTarget?.engineId,
            },
          });
          if (fallbackDecision.backoffMs > 0) {
            await this.sleep(fallbackDecision.backoffMs, signal);
            if (signal.aborted) return;
          }
          break;
        }

        if (retry < this.config.maxRetriesPerEngine) {
          const backoff = calculateBackoff(retry, this.config);
          await this.deps.onEvent(jobId, {
            type: 'lifecycle',
            status: 'running',
            summary: `Retrying on ${target.engineId} after ${backoff}ms`,
            data: {
              retry: retry + 1,
              maxRetries: this.config.maxRetriesPerEngine,
            },
          });
          await this.sleep(backoff, signal);
          if (signal.aborted) return;
        } else {
          await this.deps.onEvent(jobId, {
            type: 'lifecycle',
            status: 'failed',
            summary: `Max retries exceeded for ${target.engineId}`,
            data: { engineId: target.engineId },
          });
        }
      }
    }

    await this.deps.onJobUpdate(jobId, {
      status: 'failed',
      error: makeError('unsupported', 'All engine targets exhausted.', false),
    });
  }

  private buildTaskRequest(
    job: EngineJob,
    target: EngineTarget,
    attemptId: string,
  ): EngineTaskRequest {
    return {
      objective: job.objective,
      workingDirectory: job.worktreePath ?? '',
      repository: job.repositoryId
        ? { id: job.repositoryId, source: null, baseBranch: null }
        : null,
      branch: job.branch,
      providerId: target.providerId,
      modelId: target.modelId,
      reasoning: target.reasoning,
      autonomy: job.autonomy,
      approvalMode: job.autonomy === 'autonomous' ? 'risk_based' : 'always',
      timeoutMs: null,
      metadata: { jobId: job.id, runId: attemptId },
    };
  }

  private async handleAttemptFailure(
    jobId: string,
    attemptId: string,
    target: EngineTarget,
    connection: NonNullable<ReturnType<EngineStore['connection']>>,
    info: EngineErrorInfo,
    retry: number,
    _targetIndex: number,
    _targets: EngineTarget[],
  ): Promise<void> {
    await this.deps.onAttemptUpdate(attemptId, {
      status: 'failed',
      error: info,
    });

    if (isAuthError(info)) {
      await this.deps.onEvent(jobId, {
        type: 'error',
        status: 'failed',
        summary: `Authentication failed for ${target.engineId}`,
        data: { engineId: target.engineId, code: info.code },
      });
      engineCircuitBreaker.recordFailure(
        target.engineId,
        connection.id,
        info.code,
      );
      return;
    }

    if (isQuotaExhausted(info)) {
      await this.deps.onEvent(jobId, {
        type: 'error',
        status: 'failed',
        summary: `Quota exhausted for ${target.engineId}`,
        data: { engineId: target.engineId, code: info.code },
      });
      engineCircuitBreaker.recordFailure(
        target.engineId,
        connection.id,
        info.code,
      );
      return;
    }

    if (isRetryableError(info) && retry < this.config.maxRetriesPerEngine) {
      const backoff = calculateBackoff(retry, this.config);
      await this.deps.onEvent(jobId, {
        type: 'lifecycle',
        status: 'running',
        summary: `Retrying on ${target.engineId} after ${backoff}ms (${info.code})`,
        data: { retry: retry + 1, code: info.code },
      });
    }
  }

  private shouldFallback(
    error: EngineErrorInfo,
    retry: number,
    targetIndex: number,
    totalTargets: number,
    targets: EngineTarget[],
  ): FallbackDecision {
    if (isQuotaExhausted(error) || isAuthError(error)) {
      return {
        shouldFallback: targetIndex + 1 < totalTargets,
        reason: `${error.code === 'quota_exhausted' ? 'Quota exhausted' : 'Authentication failed'}, trying fallback`,
        nextTarget:
          targetIndex + 1 < totalTargets ? targets[targetIndex + 1] : null,
        backoffMs: 0,
      };
    }

    if (isRetryableError(error) && retry >= this.config.maxRetriesPerEngine) {
      return {
        shouldFallback: targetIndex + 1 < totalTargets,
        reason: `Max retries exceeded for ${error.code}, trying fallback`,
        nextTarget:
          targetIndex + 1 < totalTargets ? targets[targetIndex + 1] : null,
        backoffMs: 0,
      };
    }

    return {
      shouldFallback: false,
      reason: '',
      nextTarget: null,
      backoffMs: 0,
    };
  }

  private async handleError(
    jobId: string,
    target: EngineTarget,
    connection: NonNullable<ReturnType<EngineStore['connection']>>,
    info: EngineErrorInfo,
    retry: number,
    targetIndex: number,
    targets: EngineTarget[],
    signal: AbortSignal,
  ): Promise<void> {
    if (isAuthError(info) || isQuotaExhausted(info)) {
      engineCircuitBreaker.recordFailure(
        target.engineId,
        connection.id,
        info.code,
      );
      const decision = this.shouldFallback(
        info,
        retry,
        targetIndex,
        targets.length,
        targets,
      );
      if (decision.shouldFallback) {
        await this.deps.onEvent(jobId, {
          type: 'lifecycle',
          status: 'failed',
          summary: decision.reason,
          data: {
            engineId: target.engineId,
            nextEngine: decision.nextTarget?.engineId,
          },
        });
      }
      return;
    }

    if (isRetryableError(info)) {
      const backoff = calculateBackoff(retry, this.config);
      await this.sleep(backoff, signal);
      if (signal.aborted) return;
    }
  }

  private async handleSuccess(
    jobId: string,
    attemptId: string,
    result: EngineRunResult,
  ): Promise<void> {
    await this.deps.onJobUpdate(jobId, {
      status: 'completed',
      resultSummary: result.summary,
      progress: 100,
    });
    await this.deps.onAttemptUpdate(attemptId, { status: 'completed' });
    if (result.artifacts.length) {
      const attempt = this.deps.store.attempt(attemptId);
      if (attempt) {
        for (const artifact of result.artifacts) {
          await this.deps.store.addArtifact(jobId, attemptId, artifact);
        }
      }
    }
  }

  private sleep(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(resolve, ms);
      const abort = () => {
        clearTimeout(timeout);
        reject(signal.reason);
      };
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
    });
  }
}
