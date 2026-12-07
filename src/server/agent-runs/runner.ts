import type { AgentRun } from '../../shared/agent-runs.js';
import type { WorkspaceStore } from '../workspace.js';
import type { Store } from '../store.js';
import type { ConnectorRegistry } from '../connectors/registry.js';
/** Maintenance adapter hosted by the existing backend Runner, not a browser timer. */
export class AgentRunner {
  private active = new Map<string, AbortController>();
  private stopped = false;
  constructor(
    private workspace: WorkspaceStore,
    private store: Store,
    private connectors: ConnectorRegistry,
    private execute: (run: AgentRun, signal: AbortSignal) => Promise<void>,
    private reconcile?: (
      run: AgentRun,
      pending: { callId: string; tool: string; args?: Record<string, unknown> },
    ) => Promise<unknown>,
  ) {}
  stop() {
    this.stopped = true;
    for (const controller of this.active.values()) controller.abort();
  }
  async tick() {
    if (this.stopped) return;
    for (const run of this.workspace.runs.list()) {
      if (run.taskId) {
        const task = this.store.task(run.taskId);
        if (task?.status === 'cancelled') {
          if (
            [
              'queued',
              'running',
              'waiting_approval',
              'waiting_tool',
              'recovery_required',
            ].includes(run.status)
          )
            this.cancel(run.id);
          continue;
        }
      }
      if (run.status === 'recovery_required' && run.taskId) {
        const task = this.store.task(run.taskId);
        if (task) this.store.recoverAgentTask(task, run);
      }
      if (run.status !== 'waiting_approval' || !run.waitingApprovalId) continue;
      let approval;
      try {
        approval = this.connectors.request(run.waitingApprovalId);
      } catch {
        this.workspace.runs.set(run.id, 'failed', 'approval_scope');
        continue;
      }
      if (approval.dotId !== run.dotId) {
        this.workspace.runs.set(run.id, 'failed', 'approval_scope');
        continue;
      }
      if (['pending', 'approved'].includes(approval.status)) {
        try {
          this.connectors.validateRunApproval(approval.id);
        } catch {
          this.workspace.runs.set(run.id, 'failed', 'permission_changed');
          this.connectors.cancelRunApproval(approval.id);
          continue;
        }
      }
      if (approval.status === 'completed' && approval.confirmation) {
        this.workspace.runs.resolve(run.id, {
          status: 'completed',
          capability: approval.capability,
          evidence: approval.confirmation.evidence,
          untrusted: true,
        });
      } else if (
        approval.status === 'failed' &&
        approval.errorSummary?.includes('interrupted')
      ) {
        this.workspace.runs.set(
          run.id,
          'recovery_required',
          'uncertain_effect',
        );
        this.workspace.runs.event(run.id, 'system', 'interrupted');
      } else if (['failed', 'expired', 'rejected'].includes(approval.status))
        this.workspace.runs.set(
          run.id,
          approval.status === 'rejected' ? 'cancelled' : 'failed',
          'approval_failed',
        );
    }
    if (this.store.settings().paused || this.active.size) return;
    const run = this.workspace.runs
      .list()
      .find((r) => r.sourceType === 'chat' && r.status === 'queued');
    if (!run) return;
    const controller = new AbortController();
    this.active.set(run.id, controller);
    try {
      await this.execute(run, controller.signal);
    } catch {
      if (
        ['queued', 'running'].includes(
          this.workspace.runs.get(run.id)?.status ?? '',
        )
      )
        this.workspace.runs.set(run.id, 'failed', 'model_failed');
    } finally {
      this.active.delete(run.id);
    }
  }
  cancel(id: string) {
    const run = this.workspace.runs.get(id);
    if (!run) throw Error('run_access');
    if (run.status === 'cancelled') return;
    if (['completed', 'failed'].includes(run.status))
      throw Error('run_stopped');
    this.workspace.runs.set(id, 'cancelled');
    this.active.get(id)?.abort();
    if (run.waitingApprovalId)
      this.connectors.cancelRunApproval(run.waitingApprovalId);
    if (run.taskId) this.store.action(run.taskId, 'cancel');
    this.workspace.runs.event(id, 'system', 'cancelled');
  }
  async resume(id: string) {
    const run = this.workspace.runs.get(id);
    if (!run) throw Error('run_access');
    if (['queued', 'running'].includes(run.status)) return;
    if (run.status !== 'recovery_required') throw Error('recovery_blocked');
    if (this.store.settings().paused) throw Error('workspace_paused');
    if (run.waitingApprovalId) throw Error('reconciliation_required');
    for (const pending of this.workspace.runs.pendingEffects(id)) {
      if (!this.reconcile) throw Error('reconciliation_required');
      const result = await this.reconcile(run, pending);
      if (this.workspace.runs.get(id)?.status !== 'recovery_required')
        throw Error('run_stopped');
      this.workspace.runs.result(id, pending.callId, result, true);
      this.workspace.runs.event(id, 'system', 'reconciled');
    }
    const resumed = this.workspace.runs.recover(id, true);
    if (resumed && run.taskId) {
      const task = this.store.task(run.taskId);
      if (task) this.store.recoverAgentTask(task, this.workspace.runs.get(id)!);
    }
  }
  retry(id: string) {
    this.workspace.runs.retry(id);
    const run = this.workspace.runs.get(id)!;
    if (run.taskId) this.store.action(run.taskId, 'run');
  }
}
