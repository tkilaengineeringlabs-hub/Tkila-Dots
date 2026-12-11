import type { EngineStore } from './store.js';
import type { EngineAdapter } from './contract.js';
import type { EngineCheckpoint, EngineAttempt } from '../../shared/engines.js';

export interface RecoveryPlan {
  canRecover: boolean;
  reason: string;
  checkpoint: EngineCheckpoint | null;
  attempt: EngineAttempt | null;
  payload: unknown | null;
}

export class EngineRecovery {
  constructor(
    private store: EngineStore,
    private getAdapter: (engineId: string) => EngineAdapter | undefined,
  ) {}

  async analyze(jobId: string): Promise<RecoveryPlan> {
    const job = this.store.job(jobId);
    if (!job)
      return {
        canRecover: false,
        reason: 'Job not found',
        checkpoint: null,
        attempt: null,
        payload: null,
      };
    if (job.status === 'completed')
      return {
        canRecover: false,
        reason: 'Job already completed',
        checkpoint: null,
        attempt: null,
        payload: null,
      };
    if (!job.lastCheckpointId)
      return {
        canRecover: false,
        reason: 'No checkpoint available',
        checkpoint: null,
        attempt: null,
        payload: null,
      };

    const checkpoint = this.store.checkpoint(job.lastCheckpointId);
    if (!checkpoint)
      return {
        canRecover: false,
        reason: 'Checkpoint not found',
        checkpoint: null,
        attempt: null,
        payload: null,
      };
    if (!checkpoint.safeToResume)
      return {
        canRecover: false,
        reason: 'Checkpoint not safe to resume',
        checkpoint: null,
        attempt: null,
        payload: null,
      };

    const attempt = this.store.attempt(checkpoint.attemptId);
    if (!attempt)
      return {
        canRecover: false,
        reason: 'Attempt not found',
        checkpoint: null,
        attempt: null,
        payload: null,
      };

    const adapter = this.getAdapter(attempt.engineId);
    if (!adapter)
      return {
        canRecover: false,
        reason: 'Engine adapter not available',
        checkpoint: null,
        attempt: null,
        payload: null,
      };

    const payload = this.store.checkpointPayload(checkpoint.id);
    if (payload instanceof Error) {
      return {
        canRecover: false,
        reason: payload.message,
        checkpoint: null,
        attempt: null,
        payload: null,
      };
    }

    return {
      canRecover: true,
      reason: 'Recovery possible',
      checkpoint,
      attempt,
      payload,
    };
  }

  async resume(jobId: string, _signal: AbortSignal): Promise<void> {
    const plan = await this.analyze(jobId);
    if (!plan.canRecover) throw new Error(plan.reason);

    const { attempt } = plan;
    this.getAdapter(attempt!.engineId)!;

    // The actual resume would be handled by the router using the checkpoint payload
    // and the attempt's external session ID. This method provides the analysis.
    // The router's executeJob would use this information to resume properly.
  }
}
