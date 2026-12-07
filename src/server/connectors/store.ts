import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ConnectedAccount,
  DotToolPermission,
  ToolExecution,
  ApprovalMode,
  ConnectorApproval,
} from '../../shared/connectors.js';
export interface Credentials {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
}
export class ConnectorStore {
  constructor(
    private db: DatabaseSync,
    readonly ownerId: string,
  ) {
    db.exec(`
 CREATE TABLE IF NOT EXISTS connector_accounts(id TEXT PRIMARY KEY,ownerId TEXT NOT NULL,provider TEXT NOT NULL,externalAccountId TEXT NOT NULL,displayName TEXT NOT NULL,credentials TEXT NOT NULL,scopes TEXT NOT NULL,status TEXT NOT NULL,createdAt INTEGER NOT NULL,updatedAt INTEGER NOT NULL,UNIQUE(ownerId,provider,externalAccountId));
 CREATE TABLE IF NOT EXISTS dot_connector_permissions(dotId TEXT NOT NULL,connectorId TEXT NOT NULL,accountId TEXT NOT NULL,capability TEXT NOT NULL,enabled INTEGER NOT NULL,approvalMode TEXT NOT NULL,PRIMARY KEY(dotId,capability));
 CREATE TABLE IF NOT EXISTS connector_oauth_states(id TEXT PRIMARY KEY,ownerId TEXT NOT NULL,cookieHash TEXT NOT NULL,verifier TEXT NOT NULL,expiresAt INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS connector_executions(id TEXT PRIMARY KEY,ownerId TEXT NOT NULL,dotId TEXT NOT NULL,taskId TEXT,routineId TEXT,connectorId TEXT NOT NULL,capability TEXT NOT NULL,startedAt INTEGER NOT NULL,completedAt INTEGER,status TEXT NOT NULL,approvalId TEXT,safeSummary TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS connector_approvals(id TEXT PRIMARY KEY,ownerId TEXT NOT NULL,dotId TEXT NOT NULL,accountId TEXT NOT NULL,tool TEXT NOT NULL,capability TEXT NOT NULL,effect TEXT NOT NULL,input TEXT NOT NULL,status TEXT NOT NULL,createdAt INTEGER NOT NULL,result TEXT,executionId TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS connector_invocations(id TEXT PRIMARY KEY,ownerId TEXT NOT NULL,status TEXT NOT NULL,result TEXT,createdAt INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS connector_exec_dot ON connector_executions(dotId,startedAt);
 `);
    // Additive migration; credentials and OAuth tables are untouched.
    for (const [table, columns] of Object.entries({
      connector_approvals: [
        ['expiresAt', 'INTEGER NOT NULL DEFAULT 0'],
        ['taskId', 'TEXT'],
        ['routineId', 'TEXT'],
        ['conversationId', 'TEXT'],
        ['connectorId', "TEXT NOT NULL DEFAULT 'google'"],
        ['accountName', 'TEXT'],
        ['approvedAt', 'INTEGER'],
        ['rejectedAt', 'INTEGER'],
        ['executionStartedAt', 'INTEGER'],
        ['completedAt', 'INTEGER'],
        ['failedAt', 'INTEGER'],
        ['expiredAt', 'INTEGER'],
        ['resultSummary', 'TEXT'],
        ['errorSummary', 'TEXT'],
      ],
      connector_executions: [['accountId', 'TEXT']],
    })) {
      const existing = db
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .map((r) => r.name);
      for (const [name, type] of columns)
        if (!existing.includes(name))
          db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
    }
    db.prepare(
      "UPDATE connector_invocations SET status='interrupted' WHERE ownerId=? AND status='running'",
    ).run(ownerId);
    // Never replay an uncertain external side effect after a process crash.
    db.prepare(
      "UPDATE connector_executions SET status='interrupted',completedAt=?,safeSummary='Connector execution interrupted; not automatically replayed.' WHERE ownerId=? AND status='running'",
    ).run(Date.now(), ownerId);
    db.prepare(
      "UPDATE connector_approvals SET status='failed',failedAt=COALESCE(failedAt,?),errorSummary='Connector execution interrupted; check the provider before retrying.' WHERE ownerId=? AND status='executing'",
    ).run(Date.now(), ownerId);
  }
  invocation(id: string) {
    return this.db
      .prepare('SELECT * FROM connector_invocations WHERE id=? AND ownerId=?')
      .get(id, this.ownerId);
  }
  reserveInvocation(id: string) {
    return (
      this.db
        .prepare(
          "INSERT OR IGNORE INTO connector_invocations VALUES(?,?,'running',NULL,?)",
        )
        .run(id, this.ownerId, Date.now()).changes === 1
    );
  }
  interruptInvocation(id: string) {
    this.db
      .prepare(
        "UPDATE connector_invocations SET status='interrupted' WHERE id=? AND ownerId=? AND status='running'",
      )
      .run(id, this.ownerId);
  }
  completeInvocation(id: string, result: string) {
    this.db
      .prepare(
        "UPDATE connector_invocations SET status='completed',result=? WHERE id=? AND ownerId=?",
      )
      .run(result, id, this.ownerId);
  }
  accounts(): ConnectedAccount[] {
    return this.db
      .prepare(
        'SELECT id,provider,displayName,scopes,status,createdAt,updatedAt FROM connector_accounts WHERE ownerId=?',
      )
      .all(this.ownerId)
      .map(
        (r) =>
          ({
            ...r,
            scopes: JSON.parse(String(r.scopes)),
          }) as unknown as ConnectedAccount,
      );
  }
  account(id: string) {
    return this.db
      .prepare('SELECT * FROM connector_accounts WHERE id=? AND ownerId=?')
      .get(id, this.ownerId);
  }
  byExternal(provider: string, externalId: string) {
    return this.db
      .prepare(
        'SELECT * FROM connector_accounts WHERE provider=? AND externalAccountId=? AND ownerId=?',
      )
      .get(provider, externalId, this.ownerId);
  }
  saveAccount(row: {
    id: string;
    provider: string;
    externalAccountId: string;
    displayName: string;
    credentials: string;
    scopes: string[];
  }) {
    const now = Date.now();
    this.db
      .prepare(
        "INSERT INTO connector_accounts VALUES(?,?,?,?,?,?,?,'CONNECTED',?,?) ON CONFLICT(id) DO UPDATE SET displayName=excluded.displayName,credentials=excluded.credentials,scopes=excluded.scopes,status='CONNECTED',updatedAt=excluded.updatedAt",
      )
      .run(
        row.id,
        this.ownerId,
        row.provider,
        row.externalAccountId,
        row.displayName,
        row.credentials,
        JSON.stringify(row.scopes),
        now,
        now,
      );
  }
  updateTokens(id: string, credentials: string) {
    this.db
      .prepare(
        "UPDATE connector_accounts SET credentials=?,updatedAt=? WHERE id=? AND ownerId=? AND status='CONNECTED'",
      )
      .run(credentials, Date.now(), id, this.ownerId);
  }
  updateScopes(id: string, scopes: string[]) {
    this.db
      .prepare(
        'UPDATE connector_accounts SET scopes=? WHERE id=? AND ownerId=?',
      )
      .run(JSON.stringify(scopes), id, this.ownerId);
  }
  reauth(id: string) {
    this.db
      .prepare(
        "UPDATE connector_accounts SET status='REAUTH_REQUIRED',updatedAt=? WHERE id=? AND ownerId=?",
      )
      .run(Date.now(), id, this.ownerId);
  }
  disconnect(id: string) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare('DELETE FROM connector_accounts WHERE id=? AND ownerId=?')
        .run(id, this.ownerId);
      this.db
        .prepare(
          'UPDATE dot_connector_permissions SET enabled=0 WHERE accountId=?',
        )
        .run(id);
      this.db
        .prepare(
          "UPDATE connector_approvals SET status='rejected',rejectedAt=?,errorSummary='Connected account was disconnected.' WHERE accountId=? AND ownerId=? AND status IN ('pending','approved')",
        )
        .run(Date.now(), id, this.ownerId);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  permissions(dotId: string): DotToolPermission[] {
    return this.db
      .prepare('SELECT * FROM dot_connector_permissions WHERE dotId=?')
      .all(dotId)
      .map(
        (r) => ({ ...r, enabled: !!r.enabled }) as unknown as DotToolPermission,
      );
  }
  permission(dotId: string, capability: string) {
    return this.permissions(dotId).find((p) => p.capability === capability);
  }
  savePermission(
    dotId: string,
    accountId: string,
    capability: string,
    enabled: boolean,
    approvalMode: ApprovalMode,
  ) {
    const account = this.account(accountId);
    if (!account) throw Error('Connected account not found.');
    this.db
      .prepare(
        'INSERT INTO dot_connector_permissions VALUES(?,?,?,?,?,?) ON CONFLICT(dotId,capability) DO UPDATE SET accountId=excluded.accountId,enabled=excluded.enabled,approvalMode=excluded.approvalMode',
      )
      .run(
        dotId,
        String(account.provider),
        accountId,
        capability,
        +enabled,
        approvalMode,
      );
  }
  saveState(id: string, cookieHash: string, verifier: string) {
    this.db
      .prepare('DELETE FROM connector_oauth_states WHERE expiresAt<?')
      .run(Date.now());
    this.db
      .prepare('INSERT INTO connector_oauth_states VALUES(?,?,?,?,?)')
      .run(id, this.ownerId, cookieHash, verifier, Date.now() + 600000);
  }
  takeState(id: string, cookieHash: string) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db
        .prepare(
          'SELECT * FROM connector_oauth_states WHERE id=? AND ownerId=? AND cookieHash=? AND expiresAt>?',
        )
        .get(id, this.ownerId, cookieHash, Date.now());
      if (row)
        this.db
          .prepare('DELETE FROM connector_oauth_states WHERE id=?')
          .run(id);
      this.db.exec('COMMIT');
      return row;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  begin(
    dotId: string,
    capability: string,
    taskId: string | null,
    routineId: string | null,
    approvalId: string | null = null,
    connectorId = 'google',
    accountId: string | null = null,
  ) {
    const id = randomUUID();
    this.db
      .prepare(
        "INSERT INTO connector_executions(id,ownerId,dotId,taskId,routineId,connectorId,capability,startedAt,completedAt,status,approvalId,safeSummary,accountId) VALUES(?,?,?,?,?,?,?,?,NULL,'running',?,'',?)",
      )
      .run(
        id,
        this.ownerId,
        dotId,
        taskId,
        routineId,
        connectorId,
        capability,
        Date.now(),
        approvalId,
        accountId,
      );
    return id;
  }
  linkApproval(executionId: string, approvalId: string) {
    this.db
      .prepare(
        'UPDATE connector_executions SET approvalId=? WHERE id=? AND ownerId=?',
      )
      .run(approvalId, executionId, this.ownerId);
  }
  finish(id: string, status: ToolExecution['status'], summary: string) {
    this.db
      .prepare(
        'UPDATE connector_executions SET status=?,completedAt=?,safeSummary=? WHERE id=? AND ownerId=?',
      )
      .run(status, Date.now(), summary.slice(0, 350), id, this.ownerId);
  }
  executions(dotId?: string): ToolExecution[] {
    return this.db
      .prepare(
        'SELECT id,dotId,taskId,routineId,connectorId,capability,startedAt,completedAt,status,approvalId,safeSummary,accountId FROM connector_executions WHERE ownerId=? AND (? IS NULL OR dotId=?) ORDER BY startedAt DESC,rowid DESC LIMIT 100',
      )
      .all(
        this.ownerId,
        dotId ?? null,
        dotId ?? null,
      ) as unknown as ToolExecution[];
  }
  approval(
    row: Omit<ConnectorApproval, 'result'> & {
      accountId: string;
      input: string;
      executionId: string;
      routineId?: string | null;
    },
  ) {
    this.db
      .prepare(
        'INSERT INTO connector_approvals(id,ownerId,dotId,accountId,tool,capability,effect,input,status,createdAt,result,executionId,expiresAt,taskId,routineId,conversationId,connectorId,accountName) VALUES(?,?,?,?,?,?,?,?,?,?,NULL,?,?,?,?,?,?,?)',
      )
      .run(
        row.id,
        this.ownerId,
        row.dotId,
        row.accountId,
        row.tool,
        row.capability,
        row.effect,
        row.input,
        row.status,
        row.createdAt,
        row.executionId,
        row.expiresAt ?? Date.now() + 86400000,
        row.taskId ?? null,
        row.routineId ?? null,
        row.threadId ?? null,
        row.connectorId ?? 'google',
        row.accountName ?? null,
      );
  }
  approvals(dotId: string) {
    return this.db
      .prepare(
        "SELECT * FROM connector_approvals WHERE ownerId=? AND dotId=? AND status='pending' ORDER BY createdAt DESC",
      )
      .all(this.ownerId, dotId);
  }
  getApproval(id: string) {
    return this.db
      .prepare('SELECT * FROM connector_approvals WHERE id=? AND ownerId=?')
      .get(id, this.ownerId);
  }
  settledTaskApprovals() {
    return this.db
      .prepare(
        "SELECT * FROM connector_approvals WHERE ownerId=? AND taskId IS NOT NULL AND status IN ('completed','failed','rejected','expired')",
      )
      .all(this.ownerId);
  }
  completedForTask(taskId: string) {
    return this.db
      .prepare(
        "SELECT * FROM connector_approvals WHERE ownerId=? AND taskId=? AND status='completed' ORDER BY createdAt DESC LIMIT 10",
      )
      .all(this.ownerId, taskId);
  }
  claimApproval(id: string) {
    return (
      this.db
        .prepare(
          "UPDATE connector_approvals SET status='approved',approvedAt=? WHERE id=? AND ownerId=? AND status='pending' AND expiresAt>?",
        )
        .run(Date.now(), id, this.ownerId, Date.now()).changes === 1
    );
  }
  invalidateApproval(id: string) {
    return (
      this.db
        .prepare(
          "UPDATE connector_approvals SET status='rejected',rejectedAt=?,errorSummary='Agent run cancelled.' WHERE id=? AND ownerId=? AND status IN ('pending','approved')",
        )
        .run(Date.now(), id, this.ownerId).changes === 1
    );
  }
  rejectPending(id: string) {
    return (
      this.db
        .prepare(
          "UPDATE connector_approvals SET status='rejected',rejectedAt=? WHERE id=? AND ownerId=? AND status='pending' AND expiresAt>?",
        )
        .run(Date.now(), id, this.ownerId, Date.now()).changes === 1
    );
  }
  startApproval(id: string) {
    return (
      this.db
        .prepare(
          "UPDATE connector_approvals SET status='executing',executionStartedAt=? WHERE id=? AND ownerId=? AND status='approved' AND expiresAt>?",
        )
        .run(Date.now(), id, this.ownerId, Date.now()).changes === 1
    );
  }
  listApprovals(dotId?: string, conversationId?: string, limit = 100) {
    return this.db
      .prepare(
        `WITH filtered AS (SELECT * FROM connector_approvals WHERE ownerId=? AND (? IS NULL OR dotId=?) AND (? IS NULL OR conversationId=?)) SELECT * FROM filtered WHERE status IN ('pending','approved','executing') OR id IN (SELECT id FROM filtered WHERE status NOT IN ('pending','approved','executing') ORDER BY createdAt DESC,id DESC LIMIT ?) ORDER BY createdAt DESC,id DESC`,
      )
      .all(
        this.ownerId,
        dotId ?? null,
        dotId ?? null,
        conversationId ?? null,
        conversationId ?? null,
        limit,
      );
  }
  approvedRequests() {
    return this.db
      .prepare(
        "SELECT * FROM connector_approvals WHERE ownerId=? AND status='approved' ORDER BY approvedAt LIMIT 10",
      )
      .all(this.ownerId);
  }
  migrateApprovalMetadata(
    id: string,
    conversationId: string | null,
    accountName: string,
  ) {
    this.db
      .prepare(
        'UPDATE connector_approvals SET conversationId=COALESCE(conversationId,?),accountName=COALESCE(accountName,?) WHERE id=? AND ownerId=?',
      )
      .run(conversationId, accountName, id, this.ownerId);
  }
  expireApprovals(now = Date.now()) {
    const rows = this.db
      .prepare(
        "SELECT * FROM connector_approvals WHERE ownerId=? AND status IN ('pending','approved') AND expiresAt<=?",
      )
      .all(this.ownerId, now);
    return rows.filter(
      (row) =>
        this.db
          .prepare(
            "UPDATE connector_approvals SET status='expired',expiredAt=?,errorSummary='Connector approval expired; request a new proposal.' WHERE id=? AND ownerId=? AND status IN ('pending','approved') AND expiresAt<=?",
          )
          .run(now, row.id!, this.ownerId, now).changes === 1,
    );
  }
  finishApproval(
    id: string,
    status: string,
    result?: string,
    summary?: string,
  ) {
    const timestamp = {
      completed: 'completedAt',
      failed: 'failedAt',
      rejected: 'rejectedAt',
      expired: 'expiredAt',
    }[status as 'completed'];
    if (!timestamp) throw Error('Invalid approval terminal status.');
    this.db
      .prepare(
        `UPDATE connector_approvals SET status=?,result=?,${timestamp}=?,resultSummary=?,errorSummary=? WHERE id=? AND ownerId=?`,
      )
      .run(
        status,
        result ?? null,
        Date.now(),
        status === 'completed'
          ? (summary ?? 'Provider confirmed the action.')
          : null,
        status !== 'completed' ? (summary ?? null) : null,
        id,
        this.ownerId,
      );
  }
}
