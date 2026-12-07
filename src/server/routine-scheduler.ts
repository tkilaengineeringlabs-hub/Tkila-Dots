import type { Platform } from './platform.js';
import type { Store } from './store.js';
import type { RoutineOccurrence } from '../shared/routines.js';
export class RoutineScheduler {
  private busy = false;
  private stopped = false;
  private active = new Map<string, RoutineOccurrence>();
  constructor(
    private store: Store,
    private platform: Platform,
  ) {}
  stop() {
    this.stopped = true;
    this.platform.agentRunner?.stop();
    for (const occurrence of this.active.values())
      this.store.routines.releaseOccurrence(occurrence);
  }
  async materialize(occurrence: RoutineOccurrence) {
    this.active.set(occurrence.id, occurrence);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const routine = this.store.routines.get(occurrence.routineId);
      if (!routine) throw new Error('Routine not found.');
      if (this.platform.setup().missing.length)
        throw new Error(
          'Task execution requires configured Intelligence and model.',
        );
      const thread = await Promise.race([
        this.platform.createConversation(routine.dotId, routine.name, true),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Routine thread creation timed out.')),
            30000,
          );
        }),
      ]);
      if (this.stopped) return;
      const task = this.store.routines.dispatch(occurrence, thread.id);
      if (task) this.platform.ensureTaskRun?.(task);
      return task;
    } catch (error) {
      if (!this.stopped)
        this.store.routines.fail(
          occurrence,
          error instanceof Error ? error.message : 'Routine dispatch failed.',
        );
      return undefined;
    } finally {
      clearTimeout(timer);
      this.active.delete(occurrence.id);
    }
  }
  async tick() {
    if (this.stopped) return;
    this.platform.connectors?.maintainApprovals();
    await this.platform.agentRunner?.tick();
    if (this.busy || this.store.settings().paused) return;
    this.busy = true;
    try {
      this.store.routines.reserveDue();
      const occurrence = this.store.routines.claim();
      if (occurrence) await this.materialize(occurrence);
    } finally {
      this.busy = false;
    }
  }
  async runNow(id: string) {
    if (this.stopped || this.store.settings().paused)
      throw new Error('Resume the workspace before starting a task.');
    const occurrenceId = this.store.routines.reserveManual(id);
    const occurrence = this.store.routines.claim(Date.now(), occurrenceId);
    if (!occurrence) throw new Error('Routine dispatch failed.');
    return this.materialize(occurrence);
  }
}
