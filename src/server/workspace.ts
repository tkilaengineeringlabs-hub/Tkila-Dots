import {
  wizardSkillChangesSchema,
  type WizardSkillChanges,
} from '../shared/dot-capabilities.js';
import { DeveloperProjects } from './developer/store.js';
import { AgentRunStore } from './agent-runs/store.js';
import { ConnectorStore } from './connectors/store.js';
import { EngineStore } from './engines/store.js';
import { DotCapabilitiesStore } from './dot-capabilities.js';
import {
  normalizeAppearance,
  dotPersonalitySchema,
} from '../shared/dot-appearance.js';
import { ComputerStore } from './computer-store.js';
import { Pages } from './pages.js';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { validateLearningSettings } from '../shared/learning.js';
import type { CallReceipt, Conversation, Dot, Space } from '../shared/types.js';
export class WorkspaceStore {
  private db: DatabaseSync;
  readonly projects: DeveloperProjects;
  readonly runs: AgentRunStore;
  readonly connectors: ConnectorStore;
  readonly engines: EngineStore;
  readonly pages: Pages;
  readonly capabilities: DotCapabilitiesStore;
  readonly computers: ComputerStore;
  constructor(
    path: string,
    readonly ownerId: string,
  ) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS deleted_dots(id TEXT PRIMARY KEY,deletedAt INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS spaces(id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, createdAt INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS dots(id TEXT PRIMARY KEY, spaceId TEXT NOT NULL, name TEXT NOT NULL, instructions TEXT NOT NULL, researchAllowed INTEGER NOT NULL, memoryAllowed INTEGER NOT NULL, createdAt INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS thread_bindings(id TEXT PRIMARY KEY, dotId TEXT NOT NULL, ownerId TEXT NOT NULL, title TEXT NOT NULL, createdAt INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS task_threads(taskId TEXT PRIMARY KEY, threadId TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS task_discussions(threadId TEXT PRIMARY KEY, taskId TEXT NOT NULL, runId TEXT NOT NULL, UNIQUE(taskId,runId));
      CREATE TABLE IF NOT EXISTS calls(id TEXT PRIMARY KEY, threadId TEXT NOT NULL, startedAt INTEGER NOT NULL, endedAt INTEGER, status TEXT NOT NULL, transcript TEXT NOT NULL, error TEXT);
      CREATE TABLE IF NOT EXISTS captures(threadId TEXT PRIMARY KEY, value TEXT NOT NULL);`);
    for (const [table, column, definition] of [
      ['dots', 'learningContainerId', 'TEXT'],
      ['dots', 'appearance', 'TEXT'],
      ['dots', 'personality', 'TEXT'],
      ['dots', 'purpose', 'TEXT'],
      ['dots', 'skillDeliveryEnabled', 'INTEGER NOT NULL DEFAULT 0'],
      ['thread_bindings', 'learningContainerId', 'TEXT'],
      ['thread_bindings', 'taskOnly', 'INTEGER NOT NULL DEFAULT 0'],
    ]) {
      if (
        !this.db
          .prepare(`PRAGMA table_info(${table})`)
          .all()
          .some((field) => field.name === column)
      )
        this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
    if (
      !this.db
        .prepare('PRAGMA table_info(deleted_dots)')
        .all()
        .some((row) => row.name === 'finished')
    )
      this.db.exec(
        'ALTER TABLE deleted_dots ADD COLUMN finished INTEGER NOT NULL DEFAULT 0',
      );
    // Migrate only once: restarting must never restore a revoked grant.
    if (
      !this.db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='dot_spaces'",
        )
        .get()
    ) {
      this.db.exec(`BEGIN;
        CREATE TABLE dot_spaces(dotId TEXT NOT NULL, spaceId TEXT NOT NULL, PRIMARY KEY(dotId, spaceId));
        INSERT INTO dot_spaces SELECT id, spaceId FROM dots;
        COMMIT;`);
    }
    this.projects = new DeveloperProjects(this.db, ownerId);
    this.runs = new AgentRunStore(this.db, ownerId);
    this.connectors = new ConnectorStore(this.db, ownerId);
    this.engines = new EngineStore(this.db, ownerId);
    this.capabilities = new DotCapabilitiesStore(this.db);
    this.computers = new ComputerStore(this.db);
    this.pages = new Pages(this.db, (id) =>
      this.spaces().some((space) => space.id === id),
    );
    if (
      !this.db
        .prepare('PRAGMA table_info(calls)')
        .all()
        .some((column) => column.name === 'anchorMessageId')
    )
      this.db.exec('ALTER TABLE calls ADD COLUMN anchorMessageId TEXT');
    if (!this.spaces().length) {
      const space = this.createSpace(
        'Everyday',
        'A little space for your day.',
      );
      this.createDot(
        space.id,
        'Dot',
        'Be thoughtful, practical, and concise. Help the user think clearly and follow through.',
        true,
        true,
      );
    }
  }
  close() {
    this.db.close();
  }
  spaces(): Space[] {
    return this.db
      .prepare('SELECT * FROM spaces ORDER BY createdAt')
      .all() as unknown as Space[];
  }
  createSpace(name: string, description: string): Space {
    const space = {
      id: randomUUID(),
      name,
      description,
      createdAt: Date.now(),
    };
    this.db
      .prepare('INSERT INTO spaces VALUES (?, ?, ?, ?)')
      .run(space.id, name, description, space.createdAt);
    return space;
  }
  dots(): Dot[] {
    return this.db
      .prepare(
        'SELECT * FROM dots WHERE id NOT IN (SELECT id FROM deleted_dots) ORDER BY createdAt',
      )
      .all()
      .map((row) => ({
        ...row,
        appearance: normalizeAppearance(parseStoredJson(row.appearance)),
        personality: dotPersonalitySchema.safeParse(
          parseStoredJson(row.personality),
        ).data,
        purpose: typeof row.purpose === 'string' ? row.purpose : undefined,
        spaceIds: this.db
          .prepare(
            'SELECT spaceId FROM dot_spaces WHERE dotId=? ORDER BY spaceId',
          )
          .all(String(row.id))
          .map((grant) => String(grant.spaceId)),
        researchAllowed: !!row.researchAllowed,
        memoryAllowed: !!row.memoryAllowed,
        skillDeliveryEnabled: !!row.skillDeliveryEnabled,
      })) as unknown as Dot[];
  }
  dot(id: string) {
    return this.dots().find((dot) => dot.id === id);
  }
  dotTaskIds(dotId: string) {
    return this.db
      .prepare(
        'SELECT taskId FROM task_threads WHERE threadId IN (SELECT id FROM thread_bindings WHERE dotId=?)',
      )
      .all(dotId)
      .map((row) => String(row.taskId));
  }
  pendingDeletedDotIds() {
    return this.db
      .prepare('SELECT id FROM deleted_dots WHERE finished=0')
      .all()
      .map((row) => String(row.id));
  }
  deletedDotIds() {
    return this.db
      .prepare('SELECT id FROM deleted_dots')
      .all()
      .map((row) => String(row.id));
  }
  beginDeleteDot(id: string) {
    this.db
      .prepare('INSERT OR IGNORE INTO deleted_dots(id,deletedAt) VALUES(?,?)')
      .run(id, Date.now());
  }
  deleteDotData(id: string) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const table of [
        'calls',
        'captures',
        'page_reviews',
        'task_discussions',
        'task_threads',
      ])
        this.db
          .prepare(
            `DELETE FROM ${table} WHERE threadId IN (SELECT id FROM thread_bindings WHERE dotId=?)`,
          )
          .run(id);
      this.db
        .prepare(
          'UPDATE pages SET sourceThreadId=NULL WHERE sourceThreadId IN (SELECT id FROM thread_bindings WHERE dotId=?)',
        )
        .run(id);
      this.db
        .prepare(
          'DELETE FROM agent_run_steps WHERE runId IN (SELECT id FROM agent_runs WHERE dotId=?)',
        )
        .run(id);
      for (const table of [
        'agent_runs',
        'connector_approvals',
        'connector_executions',
        'dot_connector_permissions',
        'computer_permissions',
        'computer_audit',
        'dot_capabilities',
        'knowledge_fts',
        'knowledge_chunks',
        'knowledge_documents',
        'knowledge_retrievals',
        'dot_project_permissions',
        'developer_sandboxes',
        'dot_spaces',
        'page_threads',
        'thread_bindings',
      ])
        this.db.prepare(`DELETE FROM ${table} WHERE dotId=?`).run(id);
      this.engines.deleteDotData(id);
      this.db.prepare('DELETE FROM dots WHERE id=?').run(id);
      this.db.prepare('UPDATE deleted_dots SET finished=1 WHERE id=?').run(id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  createDot(
    spaceId: string,
    name: string,
    instructions: string,
    researchAllowed: boolean,
    memoryAllowed: boolean,
    spaceIds: string[] = [spaceId],
    learningContainerId: string | null = null,
    skillDeliveryEnabled = false,
    visual: Pick<Dot, 'appearance' | 'personality' | 'purpose'> = {},
    skillChanges?: WizardSkillChanges,
  ): Dot {
    this.validateSpaceAccess(spaceId, spaceIds);
    validateLearningSettings(learningContainerId, skillDeliveryEnabled);
    const dot: Dot = {
      id: randomUUID(),
      ...visual,
      appearance: normalizeAppearance(visual.appearance),
      spaceId,
      spaceIds: [...new Set(spaceIds)].sort(),
      name,
      instructions,
      researchAllowed,
      memoryAllowed,
      learningContainerId,
      skillDeliveryEnabled,
      createdAt: Date.now(),
    };
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          'INSERT INTO dots (id, spaceId, name, instructions, researchAllowed, memoryAllowed, createdAt, learningContainerId, skillDeliveryEnabled) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          dot.id,
          spaceId,
          name,
          instructions,
          +researchAllowed,
          +memoryAllowed,
          dot.createdAt,
          learningContainerId,
          +skillDeliveryEnabled,
        );
      for (const id of dot.spaceIds)
        this.db.prepare('INSERT INTO dot_spaces VALUES (?, ?)').run(dot.id, id);
      this.saveDotIdentity(dot.id, dot);
      this.applyWizardSkills(dot, skillChanges);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return dot;
  }
  canAccessSpace(dotId: string, spaceId: string) {
    return !!this.db
      .prepare('SELECT 1 FROM dot_spaces WHERE dotId=? AND spaceId=?')
      .get(dotId, spaceId);
  }
  private validateSpaceAccess(defaultSpace: string, spaceIds: string[]) {
    if (
      !spaceIds.includes(defaultSpace) ||
      spaceIds.some((id) => !this.spaces().some((space) => space.id === id))
    )
      throw new Error('Space access must include a valid default destination.');
  }
  updateDot(
    id: string,
    patch: Pick<
      Dot,
      'name' | 'instructions' | 'researchAllowed' | 'memoryAllowed'
    > & {
      spaceId?: string;
      spaceIds?: string[];
      learningContainerId?: string | null;
      skillDeliveryEnabled?: boolean;
      appearance?: Dot['appearance'];
      personality?: Dot['personality'];
      purpose?: string;
      skillChanges?: WizardSkillChanges;
    },
  ): Dot {
    const current = this.dot(id);
    if (!current) throw new Error('Dot not found.');
    const defaultSpace = patch.spaceId ?? current.spaceId;
    const spaceIds = patch.spaceIds ?? current.spaceIds;
    this.validateSpaceAccess(defaultSpace, spaceIds);
    const learningContainerId =
      patch.learningContainerId === undefined
        ? (current.learningContainerId ?? null)
        : patch.learningContainerId;
    const skillDeliveryEnabled =
      patch.skillDeliveryEnabled ?? current.skillDeliveryEnabled ?? false;
    validateLearningSettings(learningContainerId, skillDeliveryEnabled);
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          'UPDATE dots SET name=?, instructions=?, researchAllowed=?, memoryAllowed=?, learningContainerId=?, skillDeliveryEnabled=? WHERE id=?',
        )
        .run(
          patch.name,
          patch.instructions,
          +patch.researchAllowed,
          +patch.memoryAllowed,
          learningContainerId,
          +skillDeliveryEnabled,
          id,
        );
      this.db
        .prepare('UPDATE dots SET spaceId=? WHERE id=?')
        .run(defaultSpace, id);
      this.db.prepare('DELETE FROM dot_spaces WHERE dotId=?').run(id);
      for (const space of new Set(spaceIds))
        this.db.prepare('INSERT INTO dot_spaces VALUES (?, ?)').run(id, space);
      this.saveDotIdentity(id, { ...current, ...patch });
      this.applyWizardSkills({ ...current, ...patch }, patch.skillChanges);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return this.dot(id)!;
  }
  private applyWizardSkills(dot: Dot, changes?: WizardSkillChanges) {
    if (!changes) return;
    const validated = wizardSkillChangesSchema.parse(changes);
    const current = this.capabilities.get(dot);
    this.capabilities.save(dot.id, {
      ...current,
      skills: validated.programming
        ? [...new Set([...current.skills, 'programming' as const])]
        : current.skills.filter((id) => id !== 'programming'),
    });
  }
  private saveDotIdentity(
    id: string,
    dot: Pick<Dot, 'appearance' | 'personality' | 'purpose'>,
  ) {
    this.db
      .prepare(
        'UPDATE dots SET appearance=?, personality=?, purpose=? WHERE id=?',
      )
      .run(
        JSON.stringify(normalizeAppearance(dot.appearance)),
        dot.personality
          ? JSON.stringify(dotPersonalitySchema.parse(dot.personality))
          : null,
        dot.purpose ?? null,
        id,
      );
  }
  conversations(): Conversation[] {
    return this.db
      .prepare(
        'SELECT * FROM thread_bindings WHERE ownerId=? ORDER BY createdAt DESC',
      )
      .all(this.ownerId) as unknown as Conversation[];
  }
  bindThread(
    id: string,
    dotId: string,
    title: string,
    taskOnly = false,
  ): Conversation {
    const dot = this.dot(dotId);
    if (!dot) throw new Error('Dot not found.');
    const value: Conversation = {
      id,
      dotId,
      ownerId: this.ownerId,
      title,
      createdAt: Date.now(),
      learningContainerId: dot.learningContainerId ?? null,
      taskOnly: +taskOnly,
    };
    this.db
      .prepare(
        'INSERT INTO thread_bindings (id, dotId, ownerId, title, createdAt, learningContainerId, taskOnly) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        id,
        dotId,
        this.ownerId,
        title,
        value.createdAt,
        value.learningContainerId ?? null,
        +taskOnly,
      );
    return value;
  }
  requireThread(id: string, dotId?: string): Conversation {
    const thread = this.conversations().find((thread) => thread.id === id);
    if (!thread || (dotId && thread.dotId !== dotId))
      throw new Error('Conversation does not belong to this Dot and owner.');
    return thread;
  }
  bindTaskDiscussion(threadId: string, taskId: string, runId: string) {
    this.requireThread(threadId);
    this.db
      .prepare('INSERT INTO task_discussions VALUES (?, ?, ?)')
      .run(threadId, taskId, runId);
  }
  taskDiscussion(taskId: string, runId: string): Conversation | undefined {
    const row = this.db
      .prepare(
        'SELECT threadId FROM task_discussions WHERE taskId=? AND runId=?',
      )
      .get(taskId, runId);
    return typeof row?.threadId === 'string'
      ? this.requireThread(row.threadId)
      : undefined;
  }
  discussionSource(
    threadId: string,
  ): { taskId: string; runId: string } | undefined {
    this.requireThread(threadId);
    return this.db
      .prepare('SELECT taskId,runId FROM task_discussions WHERE threadId=?')
      .get(threadId) as { taskId: string; runId: string } | undefined;
  }
  promoteTaskThread(id: string): Conversation {
    this.requireThread(id);
    this.db
      .prepare('UPDATE thread_bindings SET taskOnly=0 WHERE id=? AND ownerId=?')
      .run(id, this.ownerId);
    return this.requireThread(id);
  }
  bindTask(taskId: string, threadId: string) {
    this.requireThread(threadId);
    this.db
      .prepare('INSERT INTO task_threads VALUES (?, ?)')
      .run(taskId, threadId);
  }
  taskThread(taskId: string): string | undefined {
    const row = this.db
      .prepare('SELECT threadId FROM task_threads WHERE taskId=?')
      .get(taskId);
    return typeof row?.threadId === 'string' ? row.threadId : undefined;
  }
  calls(threadId?: string): CallReceipt[] {
    if (threadId) this.requireThread(threadId);
    return this.db
      .prepare(
        `SELECT * FROM calls ${threadId ? 'WHERE threadId=?' : ''} ORDER BY startedAt DESC`,
      )
      .all(...(threadId ? [threadId] : [])) as unknown as CallReceipt[];
  }
  createCall(threadId: string): CallReceipt {
    this.requireThread(threadId);
    const call: CallReceipt = {
      id: randomUUID(),
      threadId,
      startedAt: Date.now(),
      endedAt: null,
      status: 'connecting',
      transcript: '',
      error: null,
    };
    this.db
      .prepare(
        'INSERT INTO calls(id, threadId, startedAt, endedAt, status, transcript, error) VALUES (?, ?, ?, NULL, ?, ?, NULL)',
      )
      .run(call.id, threadId, call.startedAt, call.status, '');
    return call;
  }
  call(id: string): CallReceipt {
    const call = this.calls().find((call) => call.id === id);
    if (!call) throw new Error('Call not found.');
    this.requireThread(call.threadId);
    return call;
  }
  setCall(
    id: string,
    status: CallReceipt['status'],
    transcript: string,
    error: string | null = null,
  ) {
    const call = this.call(id);
    if (call.endedAt) return call;
    this.db
      .prepare(
        'UPDATE calls SET status=?, transcript=?, error=?, endedAt=? WHERE id=?',
      )
      .run(
        status,
        transcript,
        error,
        status === 'ended' || status === 'failed' ? Date.now() : null,
        id,
      );
    return this.call(id);
  }
  saveLateTranscript(id: string, transcript: string) {
    this.call(id);
    return (
      this.db
        .prepare(
          "UPDATE calls SET transcript=? WHERE id=? AND transcript='' AND endedAt IS NOT NULL",
        )
        .run(transcript, id).changes > 0
    );
  }
  anchorCall(id: string, anchor: string | undefined) {
    this.call(id);
    this.db
      .prepare('UPDATE calls SET anchorMessageId=? WHERE id=?')
      .run(anchor ?? null, id);
  }
  setCallError(id: string, error: string | null) {
    this.call(id);
    this.db.prepare('UPDATE calls SET error=? WHERE id=?').run(error, id);
  }
  saveCapture(threadId: string, value: unknown) {
    this.requireThread(threadId);
    this.db
      .prepare(
        'INSERT INTO captures VALUES (?, ?) ON CONFLICT(threadId) DO UPDATE SET value=excluded.value',
      )
      .run(threadId, JSON.stringify(value));
  }
  capture(threadId: string): unknown {
    this.requireThread(threadId);
    const row = this.db
      .prepare('SELECT value FROM captures WHERE threadId=?')
      .get(threadId);
    return typeof row?.value === 'string' ? JSON.parse(row.value) : null;
  }
}

function parseStoredJson(value: unknown): unknown {
  try {
    return typeof value === 'string' ? JSON.parse(value) : undefined;
  } catch {
    return undefined;
  }
}
