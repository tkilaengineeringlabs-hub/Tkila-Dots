import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Task } from '../shared/types.js';
import type {
  DotRoutine,
  RoutineInput,
  RoutineOccurrence,
  WorkNotification,
} from '../shared/routines.js';
import { nextRoutineRun } from './routine-time.js';
export class Routines {
  constructor(
    private db: DatabaseSync,
    private createTask: (
      objective: string,
      dot: { dotId: string; threadId: string; context: string },
    ) => Task,
  ) {
    db.exec(`
 CREATE TABLE IF NOT EXISTS dot_routines(id TEXT PRIMARY KEY,dotId TEXT NOT NULL,value TEXT NOT NULL,enabled INTEGER NOT NULL,createdAt INTEGER NOT NULL,lastRunAt INTEGER,nextRunAt INTEGER,lastTaskId TEXT,lastError TEXT,deletedAt INTEGER);
 CREATE INDEX IF NOT EXISTS routines_due ON dot_routines(enabled,nextRunAt);
 CREATE TABLE IF NOT EXISTS routine_occurrences(id TEXT PRIMARY KEY,routineId TEXT NOT NULL,slot TEXT NOT NULL,scheduledFor INTEGER NOT NULL,manual INTEGER NOT NULL,status TEXT NOT NULL,taskId TEXT,error TEXT,createdAt INTEGER NOT NULL,lease TEXT,leaseUntil INTEGER,attempts INTEGER NOT NULL DEFAULT 0,UNIQUE(routineId,slot));
 CREATE TABLE IF NOT EXISTS work_notifications(id INTEGER PRIMARY KEY AUTOINCREMENT,source TEXT UNIQUE NOT NULL,dotId TEXT NOT NULL,taskId TEXT,routineId TEXT,kind TEXT NOT NULL,createdAt INTEGER NOT NULL,readAt INTEGER);`);
    if (
      !db
        .prepare('PRAGMA table_info(work_notifications)')
        .all()
        .some((row) => row.name === 'approvalId')
    )
      db.exec('ALTER TABLE work_notifications ADD COLUMN approvalId TEXT');
    if (
      !db
        .prepare('PRAGMA table_info(routine_occurrences)')
        .all()
        .some((row) => row.name === 'attempts')
    )
      db.exec(
        'ALTER TABLE routine_occurrences ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0',
      );
  }
  private transaction<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  private decode(row: Record<string, unknown>): DotRoutine {
    return {
      ...JSON.parse(String(row.value)),
      id: row.id,
      dotId: row.dotId,
      enabled: !!row.enabled,
      createdAt: row.createdAt,
      lastRunAt: row.lastRunAt,
      nextRunAt: row.nextRunAt,
      lastTaskId: row.lastTaskId,
      lastError: row.lastError,
      deletedAt: row.deletedAt,
      concurrencyPolicy: 'skip',
    } as DotRoutine;
  }
  get(id: string) {
    const row = this.db
      .prepare('SELECT * FROM dot_routines WHERE id=? AND deletedAt IS NULL')
      .get(id);
    return row ? this.decode(row) : undefined;
  }
  list(dotId?: string) {
    return this.db
      .prepare(
        'SELECT * FROM dot_routines WHERE deletedAt IS NULL AND (? IS NULL OR dotId=?) ORDER BY createdAt DESC',
      )
      .all(dotId ?? null, dotId ?? null)
      .map((row) => this.decode(row));
  }
  save(dotId: string, input: RoutineInput, id?: string, now = Date.now()) {
    const existing = id ? this.get(id) : undefined;
    if (id && (!existing || existing.dotId !== dotId))
      throw new Error('Routine not found.');
    const next = nextRoutineRun(input.schedule, input.timezone, now);
    if (next === null) throw new Error('Choose a future routine time.');
    const key = id ?? randomUUID();
    if (id)
      this.db
        .prepare(
          'UPDATE dot_routines SET value=?,nextRunAt=?,lastError=NULL WHERE id=?',
        )
        .run(JSON.stringify(input), next, key);
    else
      this.db
        .prepare(
          'INSERT INTO dot_routines VALUES (?,?,?,1,?,NULL,?,NULL,NULL,NULL)',
        )
        .run(key, dotId, JSON.stringify(input), now, next);
    if (id)
      this.db
        .prepare(
          "UPDATE routine_occurrences SET status='skipped',error='Routine changed before dispatch.',lease=NULL,leaseUntil=NULL WHERE routineId=? AND status IN ('pending','creating')",
        )
        .run(id);
    return this.get(key)!;
  }
  toggle(id: string, enabled: boolean, now = Date.now()) {
    const routine = this.get(id);
    if (!routine) throw new Error('Routine not found.');
    const next = enabled
      ? routine.schedule.kind === 'once' && routine.nextRunAt !== null
        ? routine.nextRunAt
        : nextRoutineRun(routine.schedule, routine.timezone, now)
      : routine.nextRunAt;
    if (enabled && next === null)
      throw new Error('Choose a future routine time.');
    this.db
      .prepare('UPDATE dot_routines SET enabled=?,nextRunAt=? WHERE id=?')
      .run(+enabled, next, id);
    if (!enabled)
      this.db
        .prepare(
          "UPDATE routine_occurrences SET status='skipped',error='Routine disabled before dispatch.',lease=NULL,leaseUntil=NULL WHERE routineId=? AND status IN ('pending','creating')",
        )
        .run(id);
    return this.get(id)!;
  }
  remove(id: string) {
    this.db
      .prepare('UPDATE dot_routines SET enabled=0,deletedAt=? WHERE id=?')
      .run(Date.now(), id);
  }
  private active(id: string) {
    return (
      !!this.db
        .prepare(
          "SELECT id FROM tasks WHERE routineId=? AND status IN ('queued','running','paused') LIMIT 1",
        )
        .get(id) ||
      !!this.db
        .prepare(
          "SELECT id FROM routine_occurrences WHERE routineId=? AND status IN ('pending','creating') LIMIT 1",
        )
        .get(id)
    );
  }
  private occurrence(
    routine: DotRoutine,
    scheduledFor: number,
    manual: boolean,
    now: number,
    status: string,
  ) {
    const id = randomUUID();
    this.db
      .prepare(
        'INSERT INTO routine_occurrences(id,routineId,slot,scheduledFor,manual,status,taskId,error,createdAt,lease,leaseUntil) VALUES (?,?,?,?,?,?,NULL,?, ?,NULL,NULL)',
      )
      .run(
        id,
        routine.id,
        manual ? randomUUID() : String(scheduledFor),
        scheduledFor,
        +manual,
        status,
        status === 'skipped'
          ? 'Skipped because previous run is still active.'
          : null,
        now,
      );
    return id;
  }
  reserveDue(now = Date.now()) {
    return this.transaction(() => {
      const due = this.list().filter(
        (r) => r.enabled && r.nextRunAt !== null && r.nextRunAt <= now,
      );
      for (const routine of due) {
        const active = this.active(routine.id);
        this.occurrence(
          routine,
          routine.nextRunAt!,
          false,
          now,
          active ? 'skipped' : 'pending',
        );
        const next = nextRoutineRun(routine.schedule, routine.timezone, now);
        this.db
          .prepare('UPDATE dot_routines SET nextRunAt=?,enabled=? WHERE id=?')
          .run(next, active && next === null ? 0 : 1, routine.id);
      }
    });
  }
  reserveManual(id: string, now = Date.now()) {
    return this.transaction(() => {
      const routine = this.get(id);
      if (!routine) throw new Error('Routine not found.');
      if (this.active(id))
        throw new Error('Previous routine task is still active.');
      return this.occurrence(routine, now, true, now, 'pending');
    });
  }
  claim(now = Date.now(), id?: string) {
    return this.transaction(() => {
      const exhausted = this.db
        .prepare(
          "SELECT * FROM routine_occurrences WHERE status='creating' AND leaseUntil<=? AND attempts>=2",
        )
        .all(now) as unknown as RoutineOccurrence[];
      for (const occurrence of exhausted) {
        this.db
          .prepare(
            "UPDATE routine_occurrences SET status='failed',error='Routine provisioning lease expired twice.',lease=NULL,leaseUntil=NULL WHERE id=?",
          )
          .run(occurrence.id);
        const routine = this.get(occurrence.routineId);
        if (routine) {
          this.db
            .prepare(
              "UPDATE dot_routines SET lastError='Routine provisioning lease expired twice.',enabled=CASE WHEN nextRunAt IS NULL THEN 0 ELSE enabled END WHERE id=?",
            )
            .run(routine.id);
          this.notify(
            'occurrence:' + occurrence.id,
            routine.dotId,
            null,
            routine.id,
            'routine_failed',
          );
        }
      }
      this.db
        .prepare(
          "UPDATE routine_occurrences SET status='pending',lease=NULL,leaseUntil=NULL WHERE status='creating' AND leaseUntil<=?",
        )
        .run(now);
      const row = this.db
        .prepare(
          "SELECT o.* FROM routine_occurrences o JOIN dot_routines r ON r.id=o.routineId WHERE o.status='pending' AND (? IS NULL OR o.id=?) AND r.deletedAt IS NULL AND (r.enabled=1 OR o.manual=1) ORDER BY o.createdAt LIMIT 1",
        )
        .get(id ?? null, id ?? null) as unknown as
        RoutineOccurrence | undefined;
      if (!row) return;
      const lease = randomUUID();
      this.db
        .prepare(
          "UPDATE routine_occurrences SET status='creating',lease=?,leaseUntil=?,attempts=attempts+1 WHERE id=?",
        )
        .run(lease, now + 180000, row.id);
      return {
        ...row,
        status: 'creating' as const,
        lease,
        leaseUntil: now + 180000,
      };
    });
  }
  dispatch(occurrence: RoutineOccurrence, threadId: string, now = Date.now()) {
    return this.transaction(() => {
      const row = this.db
        .prepare(
          "SELECT * FROM routine_occurrences WHERE id=? AND status='creating' AND lease=?",
        )
        .get(occurrence.id, occurrence.lease!);
      if (!row) return;
      const routine = this.get(occurrence.routineId);
      if (!routine || (!routine.enabled && !occurrence.manual)) {
        this.db
          .prepare(
            "UPDATE routine_occurrences SET status='skipped',error='Routine disabled before dispatch.',lease=NULL,leaseUntil=NULL WHERE id=?",
          )
          .run(occurrence.id);
        return;
      }
      const task = this.createTask(routine.objective, {
        dotId: routine.dotId,
        threadId,
        context: routine.context,
      });
      this.db
        .prepare('UPDATE tasks SET routineId=?,automatic=? WHERE id=?')
        .run(routine.id, +!occurrence.manual, task.id);
      this.db
        .prepare(
          "UPDATE routine_occurrences SET status='dispatched',taskId=?,lease=NULL,leaseUntil=NULL WHERE id=?",
        )
        .run(task.id, occurrence.id);
      this.db
        .prepare(
          'UPDATE dot_routines SET lastRunAt=?,lastTaskId=?,lastError=NULL,enabled=CASE WHEN nextRunAt IS NULL AND ?=0 THEN 0 ELSE enabled END WHERE id=?',
        )
        .run(now, task.id, +occurrence.manual, routine.id);
      return { ...task, routineId: routine.id, automatic: +!occurrence.manual };
    });
  }
  fail(occurrence: RoutineOccurrence, error: string) {
    this.transaction(() => {
      const row = this.db
        .prepare(
          "UPDATE routine_occurrences SET status='failed',error=?,lease=NULL,leaseUntil=NULL WHERE id=? AND lease=? AND status='creating'",
        )
        .run(error, occurrence.id, occurrence.lease!);
      if (!row.changes) return;
      const routine = this.get(occurrence.routineId);
      if (routine) {
        this.db
          .prepare(
            'UPDATE dot_routines SET lastError=?,enabled=CASE WHEN nextRunAt IS NULL THEN 0 ELSE enabled END WHERE id=?',
          )
          .run(error, routine.id);
        this.notify(
          'occurrence:' + occurrence.id,
          routine.dotId,
          null,
          routine.id,
          'routine_failed',
        );
      }
    });
  }
  releaseOccurrence(occurrence: RoutineOccurrence) {
    this.db
      .prepare(
        "UPDATE routine_occurrences SET status='pending',lease=NULL,leaseUntil=NULL WHERE id=? AND lease=? AND status='creating'",
      )
      .run(occurrence.id, occurrence.lease!);
  }
  occurrences(id: string) {
    return this.db
      .prepare(
        'SELECT * FROM routine_occurrences WHERE routineId=? ORDER BY createdAt DESC,rowid DESC LIMIT 20',
      )
      .all(id) as unknown as RoutineOccurrence[];
  }
  notify(
    source: string,
    dotId: string,
    taskId: string | null,
    routineId: string | null,
    kind: WorkNotification['kind'],
    approvalId: string | null = null,
  ) {
    this.db
      .prepare(
        'INSERT OR IGNORE INTO work_notifications(source,dotId,taskId,routineId,kind,createdAt,approvalId) VALUES (?,?,?,?,?,?,?)',
      )
      .run(source, dotId, taskId, routineId, kind, Date.now(), approvalId);
  }
  notifications() {
    return this.db
      .prepare(
        'SELECT * FROM work_notifications ORDER BY createdAt DESC,id DESC LIMIT 100',
      )
      .all() as unknown as WorkNotification[];
  }
  readNotification(id: number) {
    this.db
      .prepare('UPDATE work_notifications SET readAt=? WHERE id=?')
      .run(Date.now(), id);
  }
}
