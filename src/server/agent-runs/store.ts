import { isDeveloperRecoverable } from '../developer/contract.js';
import type { DatabaseSync } from 'node:sqlite';
import { randomUUID, createHash } from 'node:crypto';
import type { ModelMessage } from '@tanstack/ai';
import type {
  AgentRun,
  AgentRunStatus,
  AgentRunStep,
} from '../../shared/agent-runs.js';
import { agentRunLimits } from '../../shared/agent-runs.js';
import type { ConnectorVault } from '../connectors/vault.js';

/** Private checkpoints are never part of an API DTO. No prompts, arguments,
 * document contents or model reasoning are included in operational steps. */
function argumentsHash(args: unknown) {
  return createHash('sha256')
    .update(
      JSON.stringify(args, (_key, value) =>
        value && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(
              Object.entries(value).sort(([a], [b]) => a.localeCompare(b)),
            )
          : value,
      ),
    )
    .digest('hex');
}
export class AgentRunStore {
  private atomic<T>(fn: () => T): T {
    this.db.exec('SAVEPOINT agent_run_update');
    try {
      const result = fn();
      this.db.exec('RELEASE agent_run_update');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK TO agent_run_update; RELEASE agent_run_update');
      throw error;
    }
  }
  private vault?: ConnectorVault;
  private secrets: string[] = [];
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
  assertSafeArguments(value: unknown) {
    const json = JSON.stringify(value);
    if (json !== this.safeText(json)) throw Error('secret_in_tool_arguments');
  }
  readonly limits = { ...agentRunLimits };
  constructor(
    private db: DatabaseSync,
    readonly ownerId: string,
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS agent_runs(
      id TEXT PRIMARY KEY,ownerId TEXT NOT NULL,dotId TEXT NOT NULL,sourceType TEXT NOT NULL,sourceId TEXT NOT NULL,
      threadId TEXT NOT NULL,taskId TEXT,routineId TEXT,objective TEXT NOT NULL,status TEXT NOT NULL,
      createdAt INTEGER NOT NULL,startedAt INTEGER,updatedAt INTEGER NOT NULL,completedAt INTEGER,
      iterationCount INTEGER NOT NULL DEFAULT 0,toolCount INTEGER NOT NULL DEFAULT 0,waitingApprovalId TEXT,
      result TEXT,error TEXT,checkpoint TEXT, UNIQUE(ownerId,sourceType,sourceId));
      CREATE TABLE IF NOT EXISTS agent_run_steps(id INTEGER PRIMARY KEY,runId TEXT NOT NULL,ownerId TEXT NOT NULL,
      type TEXT NOT NULL,tool TEXT,capability TEXT,status TEXT NOT NULL,startedAt INTEGER NOT NULL,completedAt INTEGER,
      summary TEXT NOT NULL,count INTEGER,callId TEXT,argsHash TEXT,effect TEXT,output TEXT,UNIQUE(runId,callId));
      CREATE INDEX IF NOT EXISTS agent_run_owner_state ON agent_runs(ownerId,status);
    `);
    if (
      !db
        .prepare('PRAGMA table_info(agent_runs)')
        .all()
        .some((r) => r.name === 'resumeCount')
    )
      db.exec(
        'ALTER TABLE agent_runs ADD COLUMN resumeCount INTEGER NOT NULL DEFAULT 0',
      );
    if (
      !db
        .prepare('PRAGMA table_info(agent_run_steps)')
        .all()
        .some((row) => row.name === 'contextHash')
    )
      db.exec('ALTER TABLE agent_run_steps ADD COLUMN contextHash TEXT');
    for (const [column, definition] of [
      ['target', 'TEXT'],
      ['exitCode', 'INTEGER'],
      ['args', 'TEXT'],
      ['replayOf', 'TEXT'],
    ]) {
      if (
        !db
          .prepare('PRAGMA table_info(agent_run_steps)')
          .all()
          .some((row) => row.name === column)
      )
        db.exec(
          `ALTER TABLE agent_run_steps ADD COLUMN ${column} ${definition}`,
        );
    }
    if (
      !db
        .prepare('PRAGMA table_info(agent_runs)')
        .all()
        .some((row) => row.name === 'workerPid')
    )
      db.exec('ALTER TABLE agent_runs ADD COLUMN workerPid INTEGER');
    db.exec(
      'CREATE UNIQUE INDEX IF NOT EXISTS agent_run_task_identity ON agent_runs(ownerId,taskId) WHERE taskId IS NOT NULL',
    );
    // Never recover a live run owned by another local backend process.
    for (const run of db
      .prepare(
        "SELECT id,workerPid FROM agent_runs WHERE ownerId=? AND status IN ('running','waiting_tool')",
      )
      .all(ownerId)) {
      const pid = Number(run.workerPid);
      if (pid && pid !== process.pid) {
        try {
          process.kill(pid, 0);
          continue;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') continue;
        }
      }
      this.atomic(() => {
        this.finishModel(String(run.id), true);
        this.set(String(run.id), 'recovery_required', 'interrupted');
        this.event(String(run.id), 'system', 'interrupted');
      });
    }
  }
  configure(vault: ConnectorVault) {
    if (vault.configured) this.vault = vault;
  }
  /** Called after the vault is configured, before Task lease reconciliation. */
  matchesCall(id: string, callId: string, tool: string, args: unknown) {
    const row = this.db
      .prepare(
        'SELECT tool,argsHash FROM agent_run_steps WHERE runId=? AND ownerId=? AND callId=?',
      )
      .get(id, this.ownerId, callId);
    return row?.tool === tool && row.argsHash === argumentsHash(args);
  }
  complete(id: string, messages: ReadonlyArray<ModelMessage>, result: string) {
    return this.atomic(() => {
      if (this.get(id)?.status !== 'running') return;
      this.finishModel(id);
      this.save(id, messages);
      this.set(id, 'completed', undefined, result);
      this.event(id, 'system', 'completed');
    });
  }
  recoverPending() {
    for (const run of this.list().filter(
      (run) => run.status === 'recovery_required',
    )) {
      try {
        this.recover(run.id);
      } catch (error) {
        this.set(
          run.id,
          'recovery_required',
          error instanceof Error &&
            [
              'checkpoint_locked',
              'missing_checkpoint',
              'checkpoint_gap',
              'tool_result_missing',
              'uncertain_effect',
              'recovery_limit',
            ].includes(error.message)
            ? error.message
            : 'checkpoint_invalid',
        );
      }
    }
  }
  recover(id: string, explicit = false) {
    return this.atomic(() => {
      const run = this.get(id);
      if (!run) throw Error('run_access');
      if (run.status !== 'recovery_required') return false;
      if (
        run.iterationCount >= this.limits.maxIterations ||
        run.toolCount >= this.limits.maxToolCalls
      )
        throw Error('recovery_limit');
      if (this.pendingEffects(id).length) throw Error('uncertain_effect');
      const messages = this.restore(id);
      if (!messages) {
        if (!explicit || this.steps(id).some((step) => step.type === 'tool'))
          throw Error('missing_checkpoint');
      } else this.save(id, messages);
      this.event(id, 'system', 'recovering');
      this.db
        .prepare(
          "UPDATE agent_runs SET status='queued',error=NULL,completedAt=NULL,workerPid=NULL,resumeCount=resumeCount+1,updatedAt=? WHERE id=? AND ownerId=? AND status='recovery_required'",
        )
        .run(Date.now(), id, this.ownerId);
      return true;
    });
  }
  pendingEffects(id: string, includeReads = false) {
    return this.db
      .prepare(
        "SELECT callId,tool,args FROM agent_run_steps WHERE runId=? AND ownerId=? AND status IN ('running','failed') AND (effect!='read' OR ?)",
      )
      .all(id, this.ownerId, +includeReads)
      .map((row) => ({
        callId: String(row.callId),
        tool: String(row.tool),
        args: row.args
          ? this.open<Record<string, unknown>>(id, String(row.args))
          : undefined,
      }));
  }
  /** Repair protocol from durable observations, never by executing a tool. */
  restore(id: string): ModelMessage[] | undefined {
    const messages = this.messages(id);
    if (!messages) return undefined;
    if (
      !Array.isArray(messages) ||
      !messages.every((message) => message && typeof message.role === 'string')
    )
      throw Error('checkpoint_invalid');
    const rows = this.db
      .prepare(
        "SELECT * FROM agent_run_steps WHERE runId=? AND ownerId=? AND type='tool' ORDER BY id",
      )
      .all(id, this.ownerId);
    for (const row of rows) {
      let call = messages
        .flatMap((message) => message.toolCalls ?? [])
        .find((call) => call.id === row.callId);
      if (!call) {
        if (!row.args) {
          if (row.effect !== 'read') throw Error('checkpoint_gap');
          continue;
        }
        const args = this.open<unknown>(id, String(row.args));
        if (argumentsHash(args) !== row.argsHash) throw Error('checkpoint_gap');
        call = {
          id: String(row.callId),
          type: 'function',
          function: { name: String(row.tool), arguments: JSON.stringify(args) },
        };
        messages.push({ role: 'assistant', content: '', toolCalls: [call] });
      }
      if (call.function.name !== row.tool) throw Error('checkpoint_gap');
      if (row.args) {
        const executedArgs = this.open<unknown>(id, String(row.args));
        if (argumentsHash(executedArgs) !== row.argsHash)
          throw Error('checkpoint_gap');
        // Zod may add defaults: persist the validated arguments actually executed.
        call.function.arguments = JSON.stringify(executedArgs);
      } else if (
        argumentsHash(JSON.parse(call.function.arguments)) !== row.argsHash
      )
        throw Error('checkpoint_gap');
      if (
        ['running', 'failed'].includes(String(row.status)) &&
        row.effect !== 'read'
      )
        throw Error('uncertain_effect');
      let output: unknown;
      if (
        [
          'completed',
          'reused',
          'recoverable_error',
          'waiting_approval',
        ].includes(String(row.status))
      ) {
        if (!row.output) throw Error('tool_result_missing');
        output = this.open(id, String(row.output));
      } else
        output = {
          status: 'interrupted',
          executed: false,
          recoverable: true,
          code: 'READ_INTERRUPTED',
          suggestedAction: row.tool,
        };
      const old = messages.find(
        (message) =>
          message.role === 'tool' && message.toolCallId === row.callId,
      );
      if (old) old.content = JSON.stringify(output);
      else {
        const index = messages.findIndex((message) =>
          message.toolCalls?.some((call) => call.id === row.callId),
        );
        messages.splice(index + 1, 0, {
          role: 'tool',
          toolCallId: String(row.callId),
          content: JSON.stringify(output),
        });
      }
    }
    for (const message of [...messages])
      for (const call of message.toolCalls ?? []) {
        if (
          !messages.some(
            (result) => result.role === 'tool' && result.toolCallId === call.id,
          )
        ) {
          const index = messages.indexOf(message);
          messages.splice(index + 1, 0, {
            role: 'tool',
            toolCallId: call.id,
            content: JSON.stringify({
              status: 'interrupted',
              executed: false,
              recoverable: true,
              code: 'TOOL_NOT_STARTED',
              suggestedAction: call.function.name,
            }),
          });
        }
      }
    this.db
      .prepare(
        "UPDATE agent_run_steps SET status='interrupted',completedAt=?,summary='interrupted' WHERE runId=? AND ownerId=? AND status='running' AND effect='read'",
      )
      .run(Date.now(), id, this.ownerId);
    return messages;
  }
  reserve(
    id: string,
    messages: ReadonlyArray<ModelMessage>,
    call: {
      id: string;
      type: 'function';
      function: { name: string; arguments: string };
    },
    args: unknown,
    effect: string,
    capability?: string,
    contextHash?: string,
  ) {
    return this.atomic(() => {
      const copy = [...messages];
      if (
        !copy.some((message) =>
          message.toolCalls?.some((item) => item.id === call.id),
        )
      )
        copy.push({ role: 'assistant', content: '', toolCalls: [call] });
      this.save(id, copy);
      return this.call(
        id,
        call.id,
        call.function.name,
        args,
        effect,
        capability,
        contextHash,
      );
    });
  }
  private clean(value: unknown): unknown {
    if (typeof value === 'string') {
      const safe = this.safeText(value);
      if (/^\s*(?:\[|\{)/.test(safe)) {
        try {
          return JSON.stringify(this.clean(JSON.parse(safe)));
        } catch {
          /* ordinary source text */
        }
      }
      return safe;
    }
    if (Array.isArray(value)) return value.map((item) => this.clean(item));
    if (value && typeof value === 'object')
      return Object.fromEntries(
        Object.entries(value)
          .filter(
            ([key]) =>
              !/^(thinking|reasoning|chainOfThought|thoughtSignature|access_?token|refresh_?token|api_?key|authorization|credentials|OPENAI_API_KEY|INTELLIGENCE_API_KEY|GOOGLE_CLIENT_SECRET|CONNECTOR_ENCRYPTION_KEY)$/i.test(
                key,
              ),
          )
          .map(([key, item]) => [key, this.clean(item)]),
      );
    return value;
  }
  private seal(runId: string, value: unknown) {
    const clean = this.clean(value ?? null);
    const json = JSON.stringify(clean);
    if (json.length > 2_000_000) throw Error('checkpoint_limit');
    return this.vault
      ? this.vault.seal(clean, `agent-run:${this.ownerId}:${runId}`)
      : json;
  }
  private open<T>(runId: string, value: string): T {
    if (value.startsWith('v1.')) {
      if (!this.vault) throw Error('checkpoint_locked');
      return this.vault.open(value, `agent-run:${this.ownerId}:${runId}`);
    }
    return JSON.parse(value) as T;
  }
  get(id: string): AgentRun | undefined {
    return this.db
      .prepare(
        `SELECT id,dotId,sourceType,sourceId,threadId,taskId,routineId,objective,status,createdAt,startedAt,updatedAt,completedAt,iterationCount,toolCount,resumeCount,waitingApprovalId,result,error FROM agent_runs WHERE id=? AND ownerId=?`,
      )
      .get(id, this.ownerId) as unknown as AgentRun | undefined;
  }
  list(threadId?: string) {
    return this.db
      .prepare(
        `SELECT id FROM agent_runs WHERE ownerId=? AND (? IS NULL OR threadId=?) AND (status IN ('queued','running','waiting_approval','waiting_tool','recovery_required') OR id IN (SELECT id FROM agent_runs WHERE ownerId=? ORDER BY createdAt DESC LIMIT 100)) ORDER BY createdAt DESC`,
      )
      .all(this.ownerId, threadId ?? null, threadId ?? null, this.ownerId)
      .map((r) => this.get(String(r.id))!);
  }
  ensure(
    input: Pick<
      AgentRun,
      | 'dotId'
      | 'sourceType'
      | 'sourceId'
      | 'threadId'
      | 'taskId'
      | 'routineId'
      | 'objective'
    >,
  ): AgentRun {
    const old = this.db
      .prepare(
        'SELECT id FROM agent_runs WHERE ownerId=? AND ((sourceType=? AND sourceId=?) OR (taskId IS NOT NULL AND taskId=?))',
      )
      .get(this.ownerId, input.sourceType, input.sourceId, input.taskId);
    if (old) return this.get(String(old.id))!;
    const id = randomUUID(),
      now = Date.now();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO agent_runs(id,ownerId,dotId,sourceType,sourceId,threadId,taskId,routineId,objective,status,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?,?,'queued',?,?)`,
      )
      .run(
        id,
        this.ownerId,
        input.dotId,
        input.sourceType,
        input.sourceId,
        input.threadId,
        input.taskId,
        input.routineId,
        this.safeText(input.objective),
        now,
        now,
      );
    if (!this.get(id)) return this.ensure(input);
    this.event(id, 'system', 'queued');
    return this.get(id)!;
  }
  start(id: string) {
    return this.atomic(() => {
      const started =
        this.db
          .prepare(
            `UPDATE agent_runs SET status='running',workerPid=?,startedAt=COALESCE(startedAt,?),updatedAt=? WHERE id=? AND ownerId=? AND status='queued'`,
          )
          .run(process.pid, Date.now(), Date.now(), id, this.ownerId)
          .changes === 1;
      if (started && this.get(id)!.resumeCount > 0)
        this.event(id, 'system', 'resumed');
      return started;
    });
  }
  set(id: string, status: AgentRunStatus, error?: string, result?: string) {
    this.db
      .prepare(
        `UPDATE agent_runs SET status=?,error=?,result=COALESCE(?,result),updatedAt=?,completedAt=CASE WHEN ? IN ('completed','failed','cancelled') THEN ? ELSE NULL END WHERE id=? AND ownerId=? AND status NOT IN ('completed','cancelled')`,
      )
      .run(
        status,
        error ?? null,
        result === undefined ? null : this.safeText(result),
        Date.now(),
        status,
        Date.now(),
        id,
        this.ownerId,
      );
  }
  event(
    id: string,
    type: AgentRunStep['type'],
    summary: string,
    tool?: string,
    capability?: string,
  ) {
    if (!this.get(id)) throw Error('run_access');
    this.db
      .prepare(
        `INSERT INTO agent_run_steps(runId,ownerId,type,tool,capability,status,startedAt,completedAt,summary) VALUES(?,?,?,?,?,'completed',?,?,?)`,
      )
      .run(
        id,
        this.ownerId,
        type,
        tool ?? null,
        capability ?? null,
        Date.now(),
        Date.now(),
        this.safeText(summary),
      );
  }
  steps(id: string) {
    return this.db
      .prepare(
        `SELECT id,runId,type,tool,capability,status,startedAt,completedAt,summary,count,target,exitCode FROM agent_run_steps WHERE runId=? AND ownerId=? ORDER BY id`,
      )
      .all(id, this.ownerId) as unknown as AgentRunStep[];
  }
  save(id: string, messages: ReadonlyArray<ModelMessage>) {
    this.db
      .prepare(
        'UPDATE agent_runs SET checkpoint=?,updatedAt=? WHERE id=? AND ownerId=?',
      )
      .run(this.seal(id, messages), Date.now(), id, this.ownerId);
  }
  messages(id: string): ModelMessage[] | undefined {
    const row = this.db
      .prepare('SELECT checkpoint FROM agent_runs WHERE id=? AND ownerId=?')
      .get(id, this.ownerId);
    return row?.checkpoint
      ? this.open<ModelMessage[]>(id, String(row.checkpoint))
      : undefined;
  }
  iterate(id: string) {
    const row = this.get(id)!;
    if (row.iterationCount >= this.limits.maxIterations) {
      this.set(id, 'failed', 'iteration_limit');
      throw Error('iteration_limit');
    }
    this.db
      .prepare(
        'UPDATE agent_runs SET iterationCount=iterationCount+1,updatedAt=? WHERE id=? AND ownerId=?',
      )
      .run(Date.now(), id, this.ownerId);
    this.event(id, 'model', 'model');
    this.db
      .prepare(
        "UPDATE agent_run_steps SET status='running',completedAt=NULL WHERE id=(SELECT MAX(id) FROM agent_run_steps WHERE runId=? AND ownerId=? AND type='model')",
      )
      .run(id, this.ownerId);
  }
  finishModel(id: string, failed = false) {
    this.db
      .prepare(
        "UPDATE agent_run_steps SET status=?,completedAt=? WHERE runId=? AND ownerId=? AND type='model' AND status='running'",
      )
      .run(failed ? 'failed' : 'completed', Date.now(), id, this.ownerId);
  }
  call(
    id: string,
    callId: string,
    tool: string,
    args: unknown,
    effect: string,
    capability?: string,
    contextHash?: string,
  ) {
    return this.atomic(() =>
      this.reserveJournal(
        id,
        callId,
        tool,
        args,
        effect,
        capability,
        contextHash,
      ),
    );
  }
  private reserveJournal(
    id: string,
    callId: string,
    tool: string,
    args: unknown,
    effect: string,
    capability?: string,
    contextHash?: string,
  ) {
    this.assertSafeArguments(args);
    this.db
      .prepare(
        'UPDATE agent_runs SET updatedAt=updatedAt WHERE id=? AND ownerId=?',
      )
      .run(id, this.ownerId);
    const hash = argumentsHash(args);
    const sameEffect =
      effect === 'read'
        ? undefined
        : this.db
            .prepare(
              "SELECT * FROM agent_run_steps WHERE runId=? AND ownerId=? AND tool=? AND argsHash=? AND COALESCE(contextHash,'')=? AND status IN ('completed','running','failed') ORDER BY id DESC LIMIT 1",
            )
            .get(id, this.ownerId, tool, hash, contextHash ?? '');
    const old =
      this.db
        .prepare(
          'SELECT * FROM agent_run_steps WHERE runId=? AND callId=? AND ownerId=?',
        )
        .get(id, callId, this.ownerId) ?? sameEffect;
    if (old) {
      if (old.argsHash !== hash || old.tool !== tool)
        throw Error('call_changed');
      if (
        ['completed', 'reused', 'recoverable_error'].includes(
          String(old.status),
        ) &&
        old.output
      ) {
        if (old.callId !== callId) {
          this.db
            .prepare(
              `INSERT INTO agent_run_steps(runId,ownerId,type,tool,capability,status,startedAt,completedAt,summary,callId,argsHash,effect,contextHash,output,args,replayOf,target,exitCode)
            VALUES(?,?,'tool',?,?,'reused',?,?,'reused_tool_result',?,?,?,?,?,?,?,?,?)`,
            )
            .run(
              id,
              this.ownerId,
              tool,
              capability ?? null,
              Date.now(),
              Date.now(),
              callId,
              hash,
              effect,
              contextHash ?? null,
              old.output!,
              this.seal(id, args),
              old.callId!,
              old.target ?? null,
              old.exitCode ?? null,
            );
        }
        return {
          replay: true,
          result: this.open<unknown>(id, String(old.output)),
        };
      }
      if (
        ['running', 'failed'].includes(String(old.status)) &&
        effect !== 'read'
      )
        throw Error('uncertain_effect');
      this.db
        .prepare("UPDATE agent_run_steps SET status='running' WHERE id=?")
        .run(old.id!);
      return { replay: false };
    }
    const run = this.get(id)!;
    if (run.toolCount >= this.limits.maxToolCalls) {
      this.set(id, 'failed', 'tool_limit');
      throw Error('tool_limit');
    }
    this.db
      .prepare(
        `INSERT INTO agent_run_steps(runId,ownerId,type,tool,capability,status,startedAt,summary,callId,argsHash,effect,contextHash) VALUES(?,?,'tool',?,?,'running',?,'tool',?,?,?,?)`,
      )
      .run(
        id,
        this.ownerId,
        tool,
        capability ?? null,
        Date.now(),
        callId,
        hash,
        effect,
        contextHash ?? null,
      );
    this.db
      .prepare(
        'UPDATE agent_run_steps SET args=? WHERE runId=? AND callId=? AND ownerId=?',
      )
      .run(this.seal(id, args), id, callId, this.ownerId);
    const target =
      tool.startsWith('project_') && args && typeof args === 'object'
        ? (args as { path?: unknown }).path
        : undefined;
    if (
      typeof target === 'string' &&
      target.length <= 500 &&
      !/[\r\n]/.test(target)
    )
      this.db
        .prepare(
          'UPDATE agent_run_steps SET target=? WHERE runId=? AND callId=? AND ownerId=?',
        )
        .run(this.safeText(target), id, callId, this.ownerId);
    this.db
      .prepare(
        'UPDATE agent_runs SET toolCount=toolCount+1,updatedAt=? WHERE id=? AND ownerId=?',
      )
      .run(Date.now(), id, this.ownerId);
    return { replay: false };
  }
  result(id: string, callId: string, result: unknown, ok: boolean) {
    return this.atomic(() => this.recordResult(id, callId, result, ok));
  }
  private recordResult(
    id: string,
    callId: string,
    result: unknown,
    ok: boolean,
  ) {
    const existing = this.db
      .prepare(
        'SELECT status,output FROM agent_run_steps WHERE runId=? AND callId=? AND ownerId=?',
      )
      .get(id, callId, this.ownerId);
    if (
      existing?.output &&
      ['completed', 'reused'].includes(String(existing.status))
    )
      return;
    const value = result as {
      status?: string;
      approvalId?: string;
      evidence?: Record<string, unknown>;
      exitCode?: number;
    };
    const waiting = value?.status === 'waiting_approval';
    const recoverable = isDeveloperRecoverable(value);
    const data = value?.evidence ?? value;
    const count =
      data && typeof data === 'object'
        ? Object.values(data).find((v) => Array.isArray(v))
        : undefined;
    this.db
      .prepare(
        'UPDATE agent_run_steps SET exitCode=? WHERE runId=? AND callId=? AND ownerId=?',
      )
      .run(
        typeof value?.exitCode === 'number' ? value.exitCode : null,
        id,
        callId,
        this.ownerId,
      );
    this.db
      .prepare(
        `UPDATE agent_run_steps SET status=?,completedAt=?,summary=?,count=?,output=? WHERE runId=? AND callId=? AND ownerId=?`,
      )
      .run(
        waiting
          ? 'waiting_approval'
          : recoverable
            ? 'recoverable_error'
            : ok
              ? 'completed'
              : 'failed',
        Date.now(),
        waiting
          ? 'waiting_approval'
          : recoverable
            ? String((value as { code?: string }).code)
            : ok
              ? typeof value?.exitCode === 'number'
                ? value.exitCode === 0
                  ? 'validation_passed'
                  : 'validation_failed'
                : 'tool'
              : 'tool_failed',
        Array.isArray(count) ? count.length : null,
        this.seal(id, ok ? result : { error: 'tool_failed' }),
        id,
        callId,
        this.ownerId,
      );
    this.db
      .prepare('UPDATE agent_runs SET updatedAt=? WHERE id=? AND ownerId=?')
      .run(Date.now(), id, this.ownerId);
    if (waiting && this.get(id)?.status !== 'cancelled') {
      this.db
        .prepare(
          "UPDATE agent_runs SET status='waiting_approval',waitingApprovalId=?,error=NULL,updatedAt=? WHERE id=? AND ownerId=?",
        )
        .run(value.approvalId ?? null, Date.now(), id, this.ownerId);
      this.event(id, 'approval', 'waiting_approval');
    }
    if (!ok) this.set(id, 'failed', 'tool_failed');
  }
  resumeReservation(id: string, callId: string) {
    if (!this.get(id)) throw Error('run_access');
    this.db
      .prepare(
        "UPDATE agent_run_steps SET status='running' WHERE runId=? AND callId=? AND ownerId=? AND status='waiting_approval'",
      )
      .run(id, callId, this.ownerId);
  }
  forApproval(id: string) {
    const row = this.db
      .prepare(
        'SELECT id FROM agent_runs WHERE ownerId=? AND waitingApprovalId=?',
      )
      .get(this.ownerId, id);
    return row ? this.get(String(row.id)) : undefined;
  }
  byTask(taskId: string) {
    const row = this.db
      .prepare('SELECT id FROM agent_runs WHERE ownerId=? AND taskId=?')
      .get(this.ownerId, taskId);
    return row ? this.get(String(row.id)) : undefined;
  }
  outputs(id: string) {
    return new Map(
      this.db
        .prepare(
          'SELECT callId,output FROM agent_run_steps WHERE runId=? AND ownerId=? AND output IS NOT NULL ORDER BY id',
        )
        .all(id, this.ownerId)
        .map((r) => [
          String(r.callId),
          this.open<unknown>(id, String(r.output)),
        ]),
    );
  }
  canResume(id: string) {
    const run = this.get(id);
    return (
      !!run &&
      ['running', 'queued'].includes(run.status) &&
      !!this.messages(id) &&
      !this.db
        .prepare(
          "SELECT 1 FROM agent_run_steps WHERE runId=? AND ownerId=? AND status IN ('running','failed') AND effect!='read'",
        )
        .get(id, this.ownerId)
    );
  }
  interrupt(id: string) {
    const uncertain = this.db
      .prepare(
        "SELECT id FROM agent_run_steps WHERE runId=? AND ownerId=? AND status='running' AND effect!='read'",
      )
      .get(id, this.ownerId);
    this.set(
      id,
      uncertain ? 'recovery_required' : 'queued',
      uncertain ? 'uncertain_effect' : undefined,
    );
    this.event(id, 'system', 'interrupted');
    if (!uncertain) this.event(id, 'system', 'recovering');
    if (!uncertain)
      this.db
        .prepare(
          'UPDATE agent_runs SET resumeCount=resumeCount+1 WHERE id=? AND ownerId=?',
        )
        .run(id, this.ownerId);
  }
  waitingCall(id: string) {
    return this.db
      .prepare(
        "SELECT callId,tool FROM agent_run_steps WHERE runId=? AND ownerId=? AND status='waiting_approval' ORDER BY id LIMIT 1",
      )
      .get(id, this.ownerId);
  }
  resolve(id: string, result: unknown, callId?: string) {
    const call = callId
      ? this.db
          .prepare(
            "SELECT callId,tool FROM agent_run_steps WHERE runId=? AND ownerId=? AND callId=? AND status IN ('running','waiting_approval')",
          )
          .get(id, this.ownerId, callId)
      : this.waitingCall(id);
    if (!call) {
      if (this.get(id)?.status !== 'waiting_approval') return;
      throw Error('missing_checkpoint');
    }
    if ((result as { status?: string })?.status === 'waiting_approval')
      throw Error('still_waiting');
    this.db.exec('SAVEPOINT resolve_agent_run');
    try {
      this.result(id, String(call.callId), result, true);
      const messages = this.messages(id);
      if (!messages) throw Error('missing_checkpoint');
      const message = messages.find(
        (m) => m.role === 'tool' && m.toolCallId === call.callId,
      );
      if (message) message.content = JSON.stringify(result);
      else
        messages.push({
          role: 'tool',
          toolCallId: String(call.callId),
          content: JSON.stringify(result),
        });
      this.save(id, messages);
      this.db
        .prepare(
          "UPDATE agent_runs SET status='queued',waitingApprovalId=NULL,resumeCount=resumeCount+1,updatedAt=? WHERE id=? AND ownerId=? AND status='waiting_approval'",
        )
        .run(Date.now(), id, this.ownerId);
      this.event(id, 'approval', 'approved');
      this.db.exec('RELEASE resolve_agent_run');
    } catch (error) {
      this.db.exec('ROLLBACK TO resolve_agent_run; RELEASE resolve_agent_run');
      throw error;
    }
  }
  retry(id: string) {
    const r = this.get(id);
    if (
      !r ||
      r.status !== 'failed' ||
      r.error === 'uncertain_effect' ||
      r.waitingApprovalId !== null ||
      r.iterationCount >= this.limits.maxIterations ||
      r.toolCount >= this.limits.maxToolCalls ||
      !this.messages(id)
    )
      throw Error('retry_blocked');
    if (
      this.db
        .prepare(
          "SELECT id FROM agent_run_steps WHERE runId=? AND status IN ('running','failed') AND effect!='read'",
        )
        .get(id)
    )
      throw Error('retry_blocked');
    this.set(id, 'queued');
    this.db
      .prepare(
        'UPDATE agent_runs SET resumeCount=resumeCount+1 WHERE id=? AND ownerId=?',
      )
      .run(id, this.ownerId);
    this.event(id, 'system', 'retry');
  }
}
