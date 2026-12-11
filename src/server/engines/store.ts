import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { z } from 'zod';
import {
  credentialKind,
  dotEngineConfigInputSchema,
  engineApprovalInputSchema,
  engineApprovalStatusSchema,
  engineArtifactInputSchema,
  engineAttemptInputSchema,
  engineAttemptPatchSchema,
  engineCheckpointInputSchema,
  engineConnectionInputSchema,
  engineConnectionPatchSchema,
  engineConnectionStatuses,
  engineErrorInfoSchema,
  engineEventInputSchema,
  engineIdSchema,
  engineJobInputSchema,
  engineJobPatchSchema,
  engineJobStatusSchema,
  engineModelInputSchema,
  engineTargetSchema,
  engineTestSummarySchema,
  engineUsageSchema,
  reasoningLevelSchema,
  type DotEngineConfig,
  type EngineApproval,
  type EngineApprovalStatus,
  type EngineArtifactRecord,
  type EngineAttempt,
  type EngineCheckpoint,
  type EngineConnection,
  type EngineConnectionStatus,
  type EngineConnectionSummary,
  type EngineEventRecord,
  type EngineId,
  type EngineJob,
  type EngineJobDetail,
  type EngineJobStatus,
  type EngineModelDescriptor,
} from '../../shared/engines.js';
import type { ConnectorVault } from '../connectors/vault.js';

type ConnectionInput = z.input<typeof engineConnectionInputSchema>;
type ConnectionPatch = z.input<typeof engineConnectionPatchSchema>;
type DotConfigInput = z.input<typeof dotEngineConfigInputSchema>;
type JobInput = z.input<typeof engineJobInputSchema>;
type JobPatch = z.input<typeof engineJobPatchSchema>;
type AttemptInput = z.input<typeof engineAttemptInputSchema>;
type AttemptPatch = z.input<typeof engineAttemptPatchSchema>;

type SqlValue = string | number | null;

const terminalJobStatuses: readonly EngineJobStatus[] = [
  'completed',
  'failed',
  'cancelled',
];

function isTerminal(status: EngineJobStatus) {
  return terminalJobStatuses.includes(status);
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : value === null || value === undefined
      ? null
      : Number.isFinite(Number(value))
        ? Number(value)
        : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

export class EngineStore {
  private vault?: ConnectorVault;
  private secrets: string[] = [];

  constructor(
    private db: DatabaseSync,
    readonly ownerId: string,
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS engine_connections(
        id TEXT PRIMARY KEY,ownerId TEXT NOT NULL,dotId TEXT,engineId TEXT NOT NULL,label TEXT NOT NULL,
        credentialRef TEXT,config TEXT NOT NULL,enabled INTEGER NOT NULL,status TEXT NOT NULL,
        lastCheckedAt INTEGER,lastError TEXT,createdAt INTEGER NOT NULL,updatedAt INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS engine_connections_owner ON engine_connections(ownerId,engineId,dotId);
      CREATE TABLE IF NOT EXISTS engine_models(
        ownerId TEXT NOT NULL,engineId TEXT NOT NULL,providerId TEXT NOT NULL,modelId TEXT NOT NULL,
        displayName TEXT NOT NULL,reasoningLevels TEXT NOT NULL,toolCalling INTEGER,contextWindow INTEGER,
        outputLimit INTEGER,discoveredAt INTEGER NOT NULL,PRIMARY KEY(ownerId,engineId,providerId,modelId));
      CREATE TABLE IF NOT EXISTS dot_engine_configs(
        ownerId TEXT NOT NULL,dotId TEXT NOT NULL,engineId TEXT NOT NULL,providerId TEXT NOT NULL,
        modelId TEXT NOT NULL,reasoning TEXT,connectionId TEXT,fallbacks TEXT NOT NULL,autonomy TEXT NOT NULL,
        repositoryId TEXT,version INTEGER NOT NULL,updatedAt INTEGER NOT NULL,PRIMARY KEY(ownerId,dotId));
      CREATE TABLE IF NOT EXISTS engine_jobs(
        id TEXT PRIMARY KEY,ownerId TEXT NOT NULL,dotId TEXT NOT NULL,agentRunId TEXT,taskId TEXT,
        objective TEXT NOT NULL,status TEXT NOT NULL,autonomy TEXT NOT NULL,repositoryId TEXT,branch TEXT,
        worktreePath TEXT,currentAttemptId TEXT,lastCheckpointId TEXT,progress INTEGER NOT NULL,
        modifiedFiles TEXT NOT NULL,testSummary TEXT,resultSummary TEXT,error TEXT,idempotencyKey TEXT,
        createdAt INTEGER NOT NULL,updatedAt INTEGER NOT NULL,startedAt INTEGER,finishedAt INTEGER);
      CREATE UNIQUE INDEX IF NOT EXISTS engine_job_idempotency
        ON engine_jobs(ownerId,dotId,idempotencyKey) WHERE idempotencyKey IS NOT NULL;
      CREATE INDEX IF NOT EXISTS engine_jobs_owner_dot ON engine_jobs(ownerId,dotId,createdAt);
      CREATE TABLE IF NOT EXISTS engine_attempts(
        id TEXT PRIMARY KEY,ownerId TEXT NOT NULL,jobId TEXT NOT NULL,attemptNumber INTEGER NOT NULL,
        engineId TEXT NOT NULL,providerId TEXT NOT NULL,modelId TEXT NOT NULL,reasoning TEXT,
        connectionId TEXT,externalSessionId TEXT,status TEXT NOT NULL,checkpointId TEXT,usage TEXT,error TEXT,
        createdAt INTEGER NOT NULL,updatedAt INTEGER NOT NULL,startedAt INTEGER,finishedAt INTEGER,
        UNIQUE(jobId,attemptNumber));
      CREATE INDEX IF NOT EXISTS engine_attempts_owner_job ON engine_attempts(ownerId,jobId);
      CREATE TABLE IF NOT EXISTS engine_events(
        id INTEGER PRIMARY KEY AUTOINCREMENT,ownerId TEXT NOT NULL,jobId TEXT NOT NULL,attemptId TEXT,
        sequence INTEGER NOT NULL,type TEXT NOT NULL,status TEXT,summary TEXT NOT NULL,data TEXT,
        createdAt INTEGER NOT NULL,UNIQUE(jobId,sequence));
      CREATE INDEX IF NOT EXISTS engine_events_owner_job ON engine_events(ownerId,jobId,sequence);
      CREATE TABLE IF NOT EXISTS engine_checkpoints(
        id TEXT PRIMARY KEY,ownerId TEXT NOT NULL,jobId TEXT NOT NULL,attemptId TEXT NOT NULL,
        sequence INTEGER NOT NULL,summary TEXT NOT NULL,safeToResume INTEGER NOT NULL,payload TEXT,
        createdAt INTEGER NOT NULL,UNIQUE(jobId,sequence));
      CREATE INDEX IF NOT EXISTS engine_checkpoints_owner_job ON engine_checkpoints(ownerId,jobId,sequence);
      CREATE TABLE IF NOT EXISTS engine_artifacts(
        id TEXT PRIMARY KEY,ownerId TEXT NOT NULL,jobId TEXT NOT NULL,attemptId TEXT NOT NULL,
        kind TEXT NOT NULL,uri TEXT NOT NULL,name TEXT,metadata TEXT,createdAt INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS engine_artifacts_owner_job ON engine_artifacts(ownerId,jobId,createdAt);
      CREATE TABLE IF NOT EXISTS engine_approvals(
        id TEXT PRIMARY KEY,ownerId TEXT NOT NULL,jobId TEXT NOT NULL,attemptId TEXT NOT NULL,
        kind TEXT NOT NULL,status TEXT NOT NULL,summary TEXT NOT NULL,details TEXT,
        createdAt INTEGER NOT NULL,resolvedAt INTEGER);
      CREATE INDEX IF NOT EXISTS engine_approvals_owner_job ON engine_approvals(ownerId,jobId,createdAt);
    `);
  }

  configure(vault: ConnectorVault) {
    if (vault.configured) this.vault = vault;
  }

  protectSecrets(values: string[]) {
    this.secrets = values.filter((value) => value.length >= 8);
  }

  safeText(value: string) {
    let safe = value;
    for (const secret of this.secrets)
      safe = safe.split(secret).join('[REDACTED]');
    return safe.replace(
      /(?:Bearer\s+|sk-(?:proj-)?)[A-Za-z0-9._-]{16,}/g,
      '[REDACTED]',
    );
  }

  private clean(value: unknown): unknown {
    if (typeof value === 'string') return this.safeText(value);
    if (Array.isArray(value)) return value.map((item) => this.clean(item));
    if (value && typeof value === 'object')
      return Object.fromEntries(
        Object.entries(value)
          .filter(
            ([key]) =>
              !/^(thinking|reasoning|chainOfThought|thoughtSignature|access_?token|refresh_?token|api_?key|authorization|credentials|OPENAI_API_KEY|INTELLIGENCE_API_KEY|GOOGLE_CLIENT_SECRET|CONNECTOR_ENCRYPTION_KEY|NVIDIA_API_KEY|DEEPSEEK_API_KEY|JULES_API_KEY)$/i.test(
                key,
              ),
          )
          .map(([key, item]) => [key, this.clean(item)]),
      );
    return value;
  }

  private serialize(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    return JSON.stringify(this.clean(value));
  }

  private parseJson<T>(value: unknown): T | null {
    if (typeof value !== 'string') return null;
    try {
      return JSON.parse(value) as T;
    } catch {
      return null;
    }
  }

  private atomic<T>(name: string, fn: () => T): T {
    this.db.exec(`SAVEPOINT ${name}`);
    try {
      const result = fn();
      this.db.exec(`RELEASE ${name}`);
      return result;
    } catch (error) {
      this.db.exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
      throw error;
    }
  }

  private connectionFromRow(row: Record<string, unknown>): EngineConnection {
    const status = String(row.status);
    return {
      id: String(row.id),
      dotId: asString(row.dotId),
      engineId: engineIdSchema.parse(String(row.engineId)),
      label: String(row.label),
      credentialRef: asString(row.credentialRef),
      config:
        this.parseJson<Record<string, string | number | boolean | null>>(
          row.config,
        ) ?? {},
      enabled: !!row.enabled,
      status: engineConnectionStatuses.includes(
        status as EngineConnectionStatus,
      )
        ? (status as EngineConnectionStatus)
        : 'unverified',
      lastCheckedAt: asNumber(row.lastCheckedAt),
      lastError: asString(row.lastError),
      createdAt: Number(row.createdAt),
      updatedAt: Number(row.updatedAt),
    };
  }

  summary(connection: EngineConnection): EngineConnectionSummary {
    const { credentialRef, ...rest } = connection;
    return {
      ...rest,
      credentialConfigured: !!credentialRef,
      credentialKind: credentialKind(credentialRef),
    };
  }

  listConnections(dotId?: string): EngineConnectionSummary[] {
    return this.db
      .prepare(
        'SELECT * FROM engine_connections WHERE ownerId=? AND (? IS NULL OR dotId IS NULL OR dotId=?) ORDER BY createdAt DESC',
      )
      .all(this.ownerId, dotId ?? null, dotId ?? null)
      .map((row) =>
        this.summary(this.connectionFromRow(row as Record<string, unknown>)),
      );
  }

  connection(id: string): EngineConnection | undefined {
    const row = this.db
      .prepare('SELECT * FROM engine_connections WHERE id=? AND ownerId=?')
      .get(id, this.ownerId);
    return row
      ? this.connectionFromRow(row as Record<string, unknown>)
      : undefined;
  }

  saveConnection(value: ConnectionInput): EngineConnection {
    const input = engineConnectionInputSchema.parse(value);
    const id = randomUUID(),
      now = Date.now();
    this.db
      .prepare(
        `INSERT INTO engine_connections(id,ownerId,dotId,engineId,label,credentialRef,config,enabled,status,createdAt,updatedAt)
         VALUES(?,?,?,?,?,?,?,?,'unverified',?,?)`,
      )
      .run(
        id,
        this.ownerId,
        input.dotId,
        input.engineId,
        this.safeText(input.label),
        input.credentialRef,
        this.serialize(input.config) ?? '{}',
        +input.enabled,
        now,
        now,
      );
    return this.connection(id)!;
  }

  updateConnection(id: string, value: ConnectionPatch): EngineConnection {
    const patch = engineConnectionPatchSchema.parse(value);
    const current = this.connection(id);
    if (!current) throw Error('engine_connection_not_found');
    const credentialChanged =
      patch.credentialRef !== undefined &&
      patch.credentialRef !== current.credentialRef;
    this.db
      .prepare(
        `UPDATE engine_connections SET label=?,credentialRef=?,config=?,enabled=?,status=?,lastCheckedAt=?,lastError=?,updatedAt=?
         WHERE id=? AND ownerId=?`,
      )
      .run(
        patch.label === undefined ? current.label : this.safeText(patch.label),
        patch.credentialRef === undefined
          ? current.credentialRef
          : patch.credentialRef,
        patch.config === undefined
          ? (this.serialize(current.config) ?? '{}')
          : (this.serialize(patch.config) ?? '{}'),
        +(patch.enabled ?? current.enabled),
        credentialChanged ? 'unverified' : current.status,
        credentialChanged ? null : current.lastCheckedAt,
        credentialChanged ? null : current.lastError,
        Date.now(),
        id,
        this.ownerId,
      );
    return this.connection(id)!;
  }

  setConnectionStatus(
    id: string,
    status: EngineConnectionStatus,
    error: string | null = null,
  ) {
    const safeError = error ? this.safeText(error) : null;
    const changed = this.db
      .prepare(
        'UPDATE engine_connections SET status=?,lastCheckedAt=?,lastError=?,updatedAt=? WHERE id=? AND ownerId=?',
      )
      .run(status, Date.now(), safeError, Date.now(), id, this.ownerId).changes;
    return changed === 1;
  }

  connectionInUse(id: string) {
    if (
      this.db
        .prepare(
          'SELECT 1 FROM engine_attempts WHERE ownerId=? AND connectionId=? LIMIT 1',
        )
        .get(this.ownerId, id)
    )
      return true;
    const rows = this.db
      .prepare(
        'SELECT connectionId,fallbacks FROM dot_engine_configs WHERE ownerId=?',
      )
      .all(this.ownerId);
    return rows.some((row) => {
      if (row.connectionId === id) return true;
      const fallbacks =
        this.parseJson<unknown>(row.fallbacks) ?? ([] as unknown[]);
      return (
        Array.isArray(fallbacks) &&
        fallbacks.some(
          (target) =>
            !!target &&
            typeof target === 'object' &&
            (target as { connectionId?: unknown }).connectionId === id,
        )
      );
    });
  }

  deleteConnection(id: string) {
    if (!this.connection(id)) return false;
    if (this.connectionInUse(id)) throw Error('engine_connection_in_use');
    this.db
      .prepare('DELETE FROM engine_connections WHERE id=? AND ownerId=?')
      .run(id, this.ownerId);
    return true;
  }

  models(engineId?: EngineId): EngineModelDescriptor[] {
    return this.db
      .prepare(
        'SELECT * FROM engine_models WHERE ownerId=? AND (? IS NULL OR engineId=?) ORDER BY providerId,modelId',
      )
      .all(this.ownerId, engineId ?? null, engineId ?? null)
      .map((row) => {
        const value = row as Record<string, unknown>;
        return {
          engineId: engineIdSchema.parse(String(value.engineId)),
          providerId: String(value.providerId),
          modelId: String(value.modelId),
          displayName: String(value.displayName),
          reasoningLevels:
            this.parseJson<EngineModelDescriptor['reasoningLevels']>(
              value.reasoningLevels,
            ) ?? [],
          toolCalling:
            value.toolCalling === null || value.toolCalling === undefined
              ? null
              : !!value.toolCalling,
          contextWindow: asNumber(value.contextWindow),
          outputLimit: asNumber(value.outputLimit),
          discoveredAt: Number(value.discoveredAt),
        };
      });
  }

  replaceModels(
    engineId: EngineId,
    values: readonly EngineModelDescriptor[],
  ): EngineModelDescriptor[] {
    const models = values.map((value) => {
      const { discoveredAt, ...input } = value;
      return {
        ...engineModelInputSchema.parse({ ...input, engineId }),
        engineId,
        discoveredAt: discoveredAt || Date.now(),
      };
    });
    this.atomic('engine_models_replace', () => {
      this.db
        .prepare('DELETE FROM engine_models WHERE ownerId=? AND engineId=?')
        .run(this.ownerId, engineId);
      for (const model of models)
        this.db
          .prepare(
            `INSERT INTO engine_models(ownerId,engineId,providerId,modelId,displayName,reasoningLevels,toolCalling,contextWindow,outputLimit,discoveredAt)
             VALUES(?,?,?,?,?,?,?,?,?,?)`,
          )
          .run(
            this.ownerId,
            engineId,
            model.providerId,
            model.modelId,
            this.safeText(model.displayName),
            JSON.stringify(model.reasoningLevels),
            model.toolCalling === null ? null : +model.toolCalling,
            model.contextWindow,
            model.outputLimit,
            model.discoveredAt,
          );
    });
    return this.models(engineId);
  }

  dotConfig(dotId: string): DotEngineConfig | null {
    const row = this.db
      .prepare('SELECT * FROM dot_engine_configs WHERE ownerId=? AND dotId=?')
      .get(this.ownerId, dotId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const rawFallbacks = this.parseJson<unknown>(row.fallbacks);
    const fallbacks = Array.isArray(rawFallbacks)
      ? rawFallbacks.map((target) => engineTargetSchema.parse(target))
      : [];
    return {
      dotId: String(row.dotId),
      engineId: engineIdSchema.parse(String(row.engineId)),
      providerId: String(row.providerId),
      modelId: String(row.modelId),
      reasoning: row.reasoning
        ? reasoningLevelSchema.parse(String(row.reasoning))
        : null,
      connectionId: asString(row.connectionId),
      fallbacks,
      autonomy: row.autonomy === 'autonomous' ? 'autonomous' : 'supervised',
      repositoryId: asString(row.repositoryId),
      version: Number(row.version),
      updatedAt: Number(row.updatedAt),
    };
  }

  saveDotConfig(dotId: string, value: DotConfigInput): DotEngineConfig {
    const input = dotEngineConfigInputSchema.parse(value);
    const current = this.dotConfig(dotId);
    const version = (current?.version ?? 0) + 1;
    this.db
      .prepare(
        `INSERT INTO dot_engine_configs(ownerId,dotId,engineId,providerId,modelId,reasoning,connectionId,fallbacks,autonomy,repositoryId,version,updatedAt)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(ownerId,dotId) DO UPDATE SET engineId=excluded.engineId,providerId=excluded.providerId,modelId=excluded.modelId,
           reasoning=excluded.reasoning,connectionId=excluded.connectionId,fallbacks=excluded.fallbacks,autonomy=excluded.autonomy,
           repositoryId=excluded.repositoryId,version=excluded.version,updatedAt=excluded.updatedAt`,
      )
      .run(
        this.ownerId,
        dotId,
        input.engineId,
        input.providerId,
        input.modelId,
        input.reasoning,
        input.connectionId,
        JSON.stringify(input.fallbacks),
        input.autonomy,
        input.repositoryId,
        version,
        Date.now(),
      );
    return this.dotConfig(dotId)!;
  }

  deleteDotConfig(dotId: string) {
    return (
      this.db
        .prepare('DELETE FROM dot_engine_configs WHERE ownerId=? AND dotId=?')
        .run(this.ownerId, dotId).changes === 1
    );
  }

  private jobFromRow(row: Record<string, unknown>): EngineJob {
    const testSummary = this.parseJson<unknown>(row.testSummary);
    const error = this.parseJson<unknown>(row.error);
    return {
      id: String(row.id),
      dotId: String(row.dotId),
      agentRunId: asString(row.agentRunId),
      taskId: asString(row.taskId),
      objective: String(row.objective),
      status: engineJobStatusSchema.parse(String(row.status)),
      autonomy: row.autonomy === 'autonomous' ? 'autonomous' : 'supervised',
      repositoryId: asString(row.repositoryId),
      branch: asString(row.branch),
      worktreePath: asString(row.worktreePath),
      currentAttemptId: asString(row.currentAttemptId),
      lastCheckpointId: asString(row.lastCheckpointId),
      progress: Number(row.progress),
      modifiedFiles: this.parseJson<string[]>(row.modifiedFiles) ?? [],
      testSummary: testSummary
        ? engineTestSummarySchema.parse(testSummary)
        : null,
      resultSummary: asString(row.resultSummary),
      error: error ? engineErrorInfoSchema.parse(error) : null,
      idempotencyKey: asString(row.idempotencyKey),
      createdAt: Number(row.createdAt),
      updatedAt: Number(row.updatedAt),
      startedAt: asNumber(row.startedAt),
      finishedAt: asNumber(row.finishedAt),
    };
  }

  createJob(value: JobInput): EngineJob {
    const input = engineJobInputSchema.parse(value);
    if (input.idempotencyKey) {
      const existing = this.db
        .prepare(
          'SELECT id FROM engine_jobs WHERE ownerId=? AND dotId=? AND idempotencyKey=?',
        )
        .get(this.ownerId, input.dotId, input.idempotencyKey);
      if (existing) return this.job(String(existing.id))!;
    }
    const id = randomUUID(),
      now = Date.now();
    const inserted = this.db
      .prepare(
        `INSERT OR IGNORE INTO engine_jobs(id,ownerId,dotId,agentRunId,taskId,objective,status,autonomy,repositoryId,branch,progress,modifiedFiles,idempotencyKey,createdAt,updatedAt)
         VALUES(?,?,?,?,?,?,'queued',?,?,?,0,'[]',?,?,?)`,
      )
      .run(
        id,
        this.ownerId,
        input.dotId,
        input.agentRunId,
        input.taskId,
        this.safeText(input.objective),
        input.autonomy,
        input.repositoryId,
        input.branch,
        input.idempotencyKey ?? null,
        now,
        now,
      ).changes;
    if (inserted === 1) return this.job(id)!;
    if (input.idempotencyKey) {
      const existing = this.db
        .prepare(
          'SELECT id FROM engine_jobs WHERE ownerId=? AND dotId=? AND idempotencyKey=?',
        )
        .get(this.ownerId, input.dotId, input.idempotencyKey);
      if (existing) return this.job(String(existing.id))!;
    }
    throw Error('engine_job_conflict');
  }

  job(id: string): EngineJob | undefined {
    const row = this.db
      .prepare('SELECT * FROM engine_jobs WHERE id=? AND ownerId=?')
      .get(id, this.ownerId);
    return row ? this.jobFromRow(row as Record<string, unknown>) : undefined;
  }

  listJobs(dotId?: string): EngineJob[] {
    return this.db
      .prepare(
        'SELECT * FROM engine_jobs WHERE ownerId=? AND (? IS NULL OR dotId=?) ORDER BY createdAt DESC,rowid DESC LIMIT 100',
      )
      .all(this.ownerId, dotId ?? null, dotId ?? null)
      .map((row) => this.jobFromRow(row as Record<string, unknown>));
  }

  updateJob(id: string, value: JobPatch): EngineJob {
    const patch = engineJobPatchSchema.parse(value);
    if (!this.job(id)) throw Error('engine_job_not_found');
    const sets: string[] = [];
    const values: SqlValue[] = [];
    const now = Date.now();
    if (patch.status) {
      sets.push('status=?');
      values.push(patch.status);
      if (isTerminal(patch.status)) {
        sets.push('finishedAt=?');
        values.push(now);
      } else if (['starting', 'running'].includes(patch.status)) {
        sets.push('startedAt=COALESCE(startedAt,?)', 'finishedAt=NULL');
        values.push(now);
      } else if (patch.status === 'queued') {
        sets.push('finishedAt=NULL');
      }
    }
    if (patch.repositoryId !== undefined) {
      sets.push('repositoryId=?');
      values.push(patch.repositoryId);
    }
    if (patch.branch !== undefined) {
      sets.push('branch=?');
      values.push(patch.branch);
    }
    if (patch.worktreePath !== undefined) {
      sets.push('worktreePath=?');
      values.push(
        patch.worktreePath === null ? null : this.safeText(patch.worktreePath),
      );
    }
    if (patch.currentAttemptId !== undefined) {
      sets.push('currentAttemptId=?');
      values.push(patch.currentAttemptId);
    }
    if (patch.lastCheckpointId !== undefined) {
      sets.push('lastCheckpointId=?');
      values.push(patch.lastCheckpointId);
    }
    if (patch.progress !== undefined) {
      sets.push('progress=?');
      values.push(patch.progress);
    }
    if (patch.modifiedFiles !== undefined) {
      sets.push('modifiedFiles=?');
      values.push(JSON.stringify(patch.modifiedFiles));
    }
    if (patch.testSummary !== undefined) {
      sets.push('testSummary=?');
      values.push(
        patch.testSummary === null
          ? null
          : JSON.stringify(engineTestSummarySchema.parse(patch.testSummary)),
      );
    }
    if (patch.resultSummary !== undefined) {
      sets.push('resultSummary=?');
      values.push(
        patch.resultSummary === null
          ? null
          : this.safeText(patch.resultSummary),
      );
    }
    if (patch.error !== undefined) {
      sets.push('error=?');
      values.push(
        patch.error === null
          ? null
          : JSON.stringify(engineErrorInfoSchema.parse(patch.error)),
      );
    }
    sets.push('updatedAt=?');
    values.push(now, id, this.ownerId);
    this.db
      .prepare(
        `UPDATE engine_jobs SET ${sets.join(',')} WHERE id=? AND ownerId=?`,
      )
      .run(...values);
    return this.job(id)!;
  }

  private attemptFromRow(row: Record<string, unknown>): EngineAttempt {
    const usage = this.parseJson<unknown>(row.usage);
    const error = this.parseJson<unknown>(row.error);
    return {
      id: String(row.id),
      jobId: String(row.jobId),
      attemptNumber: Number(row.attemptNumber),
      engineId: engineIdSchema.parse(String(row.engineId)),
      providerId: String(row.providerId),
      modelId: String(row.modelId),
      reasoning: row.reasoning
        ? reasoningLevelSchema.parse(String(row.reasoning))
        : null,
      connectionId: asString(row.connectionId),
      externalSessionId: asString(row.externalSessionId),
      status: engineJobStatusSchema.parse(String(row.status)),
      checkpointId: asString(row.checkpointId),
      usage: usage ? engineUsageSchema.parse(usage) : null,
      error: error ? engineErrorInfoSchema.parse(error) : null,
      createdAt: Number(row.createdAt),
      updatedAt: Number(row.updatedAt),
      startedAt: asNumber(row.startedAt),
      finishedAt: asNumber(row.finishedAt),
    };
  }

  startAttempt(jobId: string, value: AttemptInput): EngineAttempt {
    const input = engineAttemptInputSchema.parse(value);
    return this.atomic('engine_attempt_start', () => {
      const job = this.job(jobId);
      if (!job) throw Error('engine_job_not_found');
      if (isTerminal(job.status)) throw Error('engine_job_terminal');
      const row = this.db
        .prepare(
          'SELECT COALESCE(MAX(attemptNumber),0)+1 AS next FROM engine_attempts WHERE ownerId=? AND jobId=?',
        )
        .get(this.ownerId, jobId);
      const attemptNumber = Number(row?.next ?? 1);
      const id = randomUUID(),
        now = Date.now();
      this.db
        .prepare(
          `INSERT INTO engine_attempts(id,ownerId,jobId,attemptNumber,engineId,providerId,modelId,reasoning,connectionId,status,createdAt,updatedAt,startedAt)
           VALUES(?,?,?,?,?,?,?,?,?,'starting',?,?,?)`,
        )
        .run(
          id,
          this.ownerId,
          jobId,
          attemptNumber,
          input.engineId,
          input.providerId,
          input.modelId,
          input.reasoning,
          input.connectionId,
          now,
          now,
          now,
        );
      this.db
        .prepare(
          "UPDATE engine_jobs SET currentAttemptId=?,status='starting',startedAt=COALESCE(startedAt,?),finishedAt=NULL,updatedAt=? WHERE id=? AND ownerId=?",
        )
        .run(id, now, now, jobId, this.ownerId);
      return this.attempt(id)!;
    });
  }

  attempt(id: string): EngineAttempt | undefined {
    const row = this.db
      .prepare('SELECT * FROM engine_attempts WHERE id=? AND ownerId=?')
      .get(id, this.ownerId);
    return row
      ? this.attemptFromRow(row as Record<string, unknown>)
      : undefined;
  }

  attempts(jobId: string): EngineAttempt[] {
    return this.db
      .prepare(
        'SELECT * FROM engine_attempts WHERE ownerId=? AND jobId=? ORDER BY attemptNumber',
      )
      .all(this.ownerId, jobId)
      .map((row) => this.attemptFromRow(row as Record<string, unknown>));
  }

  updateAttempt(id: string, value: AttemptPatch): EngineAttempt {
    const patch = engineAttemptPatchSchema.parse(value);
    const current = this.attempt(id);
    if (!current) throw Error('engine_attempt_not_found');
    const sets: string[] = [];
    const values: SqlValue[] = [];
    const now = Date.now();
    if (patch.status) {
      sets.push('status=?');
      values.push(patch.status);
      if (isTerminal(patch.status)) {
        sets.push('finishedAt=?');
        values.push(now);
      } else if (['starting', 'running'].includes(patch.status)) {
        sets.push('startedAt=COALESCE(startedAt,?)', 'finishedAt=NULL');
        values.push(now);
      } else if (patch.status === 'queued') {
        sets.push('finishedAt=NULL');
      }
    }
    if (patch.externalSessionId !== undefined) {
      sets.push('externalSessionId=?');
      values.push(
        patch.externalSessionId === null
          ? null
          : this.safeText(patch.externalSessionId),
      );
    }
    if (patch.checkpointId !== undefined) {
      sets.push('checkpointId=?');
      values.push(patch.checkpointId);
    }
    if (patch.usage !== undefined) {
      sets.push('usage=?');
      values.push(
        patch.usage === null
          ? null
          : JSON.stringify(engineUsageSchema.parse(patch.usage)),
      );
    }
    if (patch.error !== undefined) {
      sets.push('error=?');
      values.push(
        patch.error === null
          ? null
          : JSON.stringify(engineErrorInfoSchema.parse(patch.error)),
      );
    }
    sets.push('updatedAt=?');
    values.push(now, id, this.ownerId);
    this.db
      .prepare(
        `UPDATE engine_attempts SET ${sets.join(',')} WHERE id=? AND ownerId=?`,
      )
      .run(...values);
    if (patch.checkpointId !== undefined)
      this.db
        .prepare(
          'UPDATE engine_jobs SET lastCheckpointId=?,updatedAt=? WHERE id=? AND ownerId=?',
        )
        .run(patch.checkpointId, now, current.jobId, this.ownerId);
    return this.attempt(id)!;
  }

  addEvent(
    jobId: string,
    value: z.infer<typeof engineEventInputSchema>,
    attemptId: string | null = null,
  ): EngineEventRecord {
    const input = engineEventInputSchema.parse(value);
    if (!this.job(jobId)) throw Error('engine_job_not_found');
    return this.atomic('engine_event_add', () => {
      const row = this.db
        .prepare(
          'SELECT COALESCE(MAX(sequence),0)+1 AS next FROM engine_events WHERE jobId=?',
        )
        .get(jobId);
      const sequence = Number(row?.next ?? 1);
      const createdAt = Date.now();
      const inserted = this.db
        .prepare(
          'INSERT INTO engine_events(ownerId,jobId,attemptId,sequence,type,status,summary,data,createdAt) VALUES(?,?,?,?,?,?,?,?,?)',
        )
        .run(
          this.ownerId,
          jobId,
          attemptId,
          sequence,
          input.type,
          input.status,
          this.safeText(input.summary),
          this.serialize(input.data),
          createdAt,
        );
      return {
        id: Number(inserted.lastInsertRowid),
        jobId,
        attemptId,
        sequence,
        type: input.type,
        status: input.status,
        summary: this.safeText(input.summary),
        data: input.data
          ? (this.clean(input.data) as Record<string, unknown>)
          : null,
        createdAt,
      };
    });
  }

  events(jobId: string, limit = 200): EngineEventRecord[] {
    return this.db
      .prepare(
        'SELECT * FROM engine_events WHERE ownerId=? AND jobId=? ORDER BY sequence LIMIT ?',
      )
      .all(this.ownerId, jobId, limit)
      .map((row) => {
        const value = row as Record<string, unknown>;
        const data = this.parseJson<unknown>(value.data);
        return {
          id: Number(value.id),
          jobId: String(value.jobId),
          attemptId: asString(value.attemptId),
          sequence: Number(value.sequence),
          type: String(value.type) as EngineEventRecord['type'],
          status: value.status
            ? engineJobStatusSchema.parse(String(value.status))
            : null,
          summary: String(value.summary),
          data:
            data && typeof data === 'object' && !Array.isArray(data)
              ? (data as Record<string, unknown>)
              : null,
          createdAt: Number(value.createdAt),
        };
      });
  }

  private checkpointFromRow(row: Record<string, unknown>): EngineCheckpoint {
    return {
      id: String(row.id),
      jobId: String(row.jobId),
      attemptId: String(row.attemptId),
      sequence: Number(row.sequence),
      summary: String(row.summary),
      safeToResume: !!row.safeToResume,
      createdAt: Number(row.createdAt),
    };
  }

  addCheckpoint(
    jobId: string,
    attemptId: string,
    value: z.infer<typeof engineCheckpointInputSchema>,
  ): EngineCheckpoint {
    const input = engineCheckpointInputSchema.parse(value);
    return this.atomic('engine_checkpoint_add', () => {
      if (!this.job(jobId)) throw Error('engine_job_not_found');
      const attempt = this.attempt(attemptId);
      if (!attempt || attempt.jobId !== jobId)
        throw Error('engine_attempt_not_found');
      const id = randomUUID(),
        createdAt = Date.now();
      let payload: string | null = null;
      if (input.payload !== undefined && input.payload !== null) {
        if (!this.vault) throw Error('engine_checkpoint_locked');
        payload = this.vault.seal(
          this.clean(input.payload),
          `engine-checkpoint:${this.ownerId}:${jobId}:${id}`,
        );
      }
      const row = this.db
        .prepare(
          'SELECT COALESCE(MAX(sequence),0)+1 AS next FROM engine_checkpoints WHERE jobId=?',
        )
        .get(jobId);
      const sequence = Number(row?.next ?? 1);
      this.db
        .prepare(
          'INSERT INTO engine_checkpoints(id,ownerId,jobId,attemptId,sequence,summary,safeToResume,payload,createdAt) VALUES(?,?,?,?,?,?,?,?,?)',
        )
        .run(
          id,
          this.ownerId,
          jobId,
          attemptId,
          sequence,
          this.safeText(input.summary),
          +input.safeToResume,
          payload,
          createdAt,
        );
      this.db
        .prepare(
          'UPDATE engine_attempts SET checkpointId=?,updatedAt=? WHERE id=? AND ownerId=?',
        )
        .run(id, createdAt, attemptId, this.ownerId);
      this.db
        .prepare(
          'UPDATE engine_jobs SET lastCheckpointId=?,updatedAt=? WHERE id=? AND ownerId=?',
        )
        .run(id, createdAt, jobId, this.ownerId);
      return {
        id,
        jobId,
        attemptId,
        sequence,
        summary: this.safeText(input.summary),
        safeToResume: input.safeToResume,
        createdAt,
      };
    });
  }

  checkpoint(id: string): EngineCheckpoint | undefined {
    const row = this.db
      .prepare('SELECT * FROM engine_checkpoints WHERE id=? AND ownerId=?')
      .get(id, this.ownerId);
    return row
      ? this.checkpointFromRow(row as Record<string, unknown>)
      : undefined;
  }

  latestCheckpoint(jobId: string): EngineCheckpoint | null {
    const row = this.db
      .prepare(
        'SELECT * FROM engine_checkpoints WHERE ownerId=? AND jobId=? ORDER BY sequence DESC LIMIT 1',
      )
      .get(this.ownerId, jobId);
    return row ? this.checkpointFromRow(row as Record<string, unknown>) : null;
  }

  checkpointPayload(id: string): unknown {
    const row = this.db
      .prepare(
        'SELECT jobId,payload FROM engine_checkpoints WHERE id=? AND ownerId=?',
      )
      .get(id, this.ownerId);
    if (typeof row?.payload !== 'string') return null;
    if (row.payload.startsWith('v1.')) {
      if (!this.vault) throw Error('engine_checkpoint_locked');
      return this.vault.open(
        row.payload,
        `engine-checkpoint:${this.ownerId}:${String(row.jobId)}:${id}`,
      );
    }
    return this.parseJson<unknown>(row.payload);
  }

  addArtifact(
    jobId: string,
    attemptId: string,
    value: z.infer<typeof engineArtifactInputSchema>,
  ): EngineArtifactRecord {
    const input = engineArtifactInputSchema.parse(value);
    if (!this.job(jobId)) throw Error('engine_job_not_found');
    const attempt = this.attempt(attemptId);
    if (!attempt || attempt.jobId !== jobId)
      throw Error('engine_attempt_not_found');
    const id = randomUUID(),
      createdAt = Date.now();
    this.db
      .prepare(
        'INSERT INTO engine_artifacts(id,ownerId,jobId,attemptId,kind,uri,name,metadata,createdAt) VALUES(?,?,?,?,?,?,?,?,?)',
      )
      .run(
        id,
        this.ownerId,
        jobId,
        attemptId,
        input.kind,
        this.safeText(input.uri),
        input.name === null ? null : this.safeText(input.name),
        this.serialize(input.metadata),
        createdAt,
      );
    return {
      id,
      jobId,
      attemptId,
      kind: input.kind,
      uri: this.safeText(input.uri),
      name: input.name === null ? null : this.safeText(input.name),
      metadata: input.metadata
        ? (this.clean(input.metadata) as Record<string, unknown>)
        : null,
      createdAt,
    };
  }

  artifacts(jobId: string): EngineArtifactRecord[] {
    return this.db
      .prepare(
        'SELECT * FROM engine_artifacts WHERE ownerId=? AND jobId=? ORDER BY createdAt,id',
      )
      .all(this.ownerId, jobId)
      .map((row) => {
        const value = row as Record<string, unknown>;
        const metadata = this.parseJson<unknown>(value.metadata);
        return {
          id: String(value.id),
          jobId: String(value.jobId),
          attemptId: String(value.attemptId),
          kind: String(value.kind) as EngineArtifactRecord['kind'],
          uri: String(value.uri),
          name: asString(value.name),
          metadata:
            metadata && typeof metadata === 'object' && !Array.isArray(metadata)
              ? (metadata as Record<string, unknown>)
              : null,
          createdAt: Number(value.createdAt),
        };
      });
  }

  private approvalFromRow(row: Record<string, unknown>): EngineApproval {
    const details = this.parseJson<unknown>(row.details);
    return {
      id: String(row.id),
      jobId: String(row.jobId),
      attemptId: String(row.attemptId),
      kind: String(row.kind) as EngineApproval['kind'],
      status: engineApprovalStatusSchema.parse(String(row.status)),
      summary: String(row.summary),
      details:
        details && typeof details === 'object' && !Array.isArray(details)
          ? (details as Record<string, unknown>)
          : null,
      createdAt: Number(row.createdAt),
      resolvedAt: asNumber(row.resolvedAt),
    };
  }

  addApproval(
    jobId: string,
    attemptId: string,
    value: z.infer<typeof engineApprovalInputSchema>,
  ): EngineApproval {
    const input = engineApprovalInputSchema.parse(value);
    if (!this.job(jobId)) throw Error('engine_job_not_found');
    const attempt = this.attempt(attemptId);
    if (!attempt || attempt.jobId !== jobId)
      throw Error('engine_attempt_not_found');
    const id = randomUUID(),
      createdAt = Date.now();
    this.db
      .prepare(
        "INSERT INTO engine_approvals(id,ownerId,jobId,attemptId,kind,status,summary,details,createdAt) VALUES(?,?,?,?,?,'pending',?,?,?)",
      )
      .run(
        id,
        this.ownerId,
        jobId,
        attemptId,
        input.kind,
        this.safeText(input.summary),
        this.serialize(input.details),
        createdAt,
      );
    return this.approval(id)!;
  }

  approval(id: string): EngineApproval | undefined {
    const row = this.db
      .prepare('SELECT * FROM engine_approvals WHERE id=? AND ownerId=?')
      .get(id, this.ownerId);
    return row
      ? this.approvalFromRow(row as Record<string, unknown>)
      : undefined;
  }

  approvals(jobId: string): EngineApproval[] {
    return this.db
      .prepare(
        'SELECT * FROM engine_approvals WHERE ownerId=? AND jobId=? ORDER BY createdAt,id',
      )
      .all(this.ownerId, jobId)
      .map((row) => this.approvalFromRow(row as Record<string, unknown>));
  }

  resolveApproval(
    id: string,
    status: Exclude<EngineApprovalStatus, 'pending'>,
  ): EngineApproval {
    engineApprovalStatusSchema.parse(status);
    const current = this.approval(id);
    if (!current) throw Error('engine_approval_not_found');
    if (current.status !== 'pending') return current;
    this.db
      .prepare(
        "UPDATE engine_approvals SET status=?,resolvedAt=? WHERE id=? AND ownerId=? AND status='pending'",
      )
      .run(status, Date.now(), id, this.ownerId);
    return this.approval(id)!;
  }

  detail(jobId: string): EngineJobDetail | undefined {
    const job = this.job(jobId);
    if (!job) return undefined;
    return {
      job,
      attempts: this.attempts(jobId),
      events: this.events(jobId),
      artifacts: this.artifacts(jobId),
      approvals: this.approvals(jobId),
      latestCheckpoint: this.latestCheckpoint(jobId),
    };
  }

  deleteDotData(dotId: string) {
    this.atomic('engine_delete_dot', () => {
      const jobIds = this.db
        .prepare('SELECT id FROM engine_jobs WHERE ownerId=? AND dotId=?')
        .all(this.ownerId, dotId)
        .map((row) => String(row.id));
      if (jobIds.length) {
        const placeholders = jobIds.map(() => '?').join(',');
        for (const table of [
          'engine_events',
          'engine_checkpoints',
          'engine_artifacts',
          'engine_approvals',
          'engine_attempts',
        ])
          this.db
            .prepare(
              `DELETE FROM ${table} WHERE ownerId=? AND jobId IN (${placeholders})`,
            )
            .run(this.ownerId, ...jobIds);
        this.db
          .prepare('DELETE FROM engine_jobs WHERE ownerId=? AND dotId=?')
          .run(this.ownerId, dotId);
      }
      this.db
        .prepare('DELETE FROM dot_engine_configs WHERE ownerId=? AND dotId=?')
        .run(this.ownerId, dotId);
      this.db
        .prepare('DELETE FROM engine_connections WHERE ownerId=? AND dotId=?')
        .run(this.ownerId, dotId);
    });
  }
}
