import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { resolve, parse } from 'node:path';
import { homedir } from 'node:os';
import {
  projectInput,
  projectPolicies,
  type DeveloperProject,
  type ProjectGrant,
} from '../../shared/developer.js';
export class DeveloperProjects {
  constructor(
    private db: DatabaseSync,
    readonly ownerId: string,
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS developer_projects(id TEXT PRIMARY KEY,ownerId TEXT NOT NULL,name TEXT NOT NULL,rootPath TEXT NOT NULL,type TEXT NOT NULL,createdAt INTEGER NOT NULL,updatedAt INTEGER NOT NULL,UNIQUE(ownerId,rootPath));
      CREATE TABLE IF NOT EXISTS developer_sandboxes(id TEXT PRIMARY KEY,ownerId TEXT NOT NULL,dotId TEXT NOT NULL,projectId TEXT NOT NULL,rootPath TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS dot_project_permissions(dotId TEXT NOT NULL,projectId TEXT NOT NULL,policies TEXT NOT NULL,PRIMARY KEY(dotId,projectId));`);
    if (
      !db
        .prepare('PRAGMA table_info(developer_projects)')
        .all()
        .some((row) => row.name === 'executionMode')
    )
      db.exec(
        "ALTER TABLE developer_projects ADD COLUMN executionMode TEXT NOT NULL DEFAULT 'DOCKER_SANDBOX'",
      );
  }
  sandboxes(dotId?: string) {
    return this.db
      .prepare(
        'SELECT id,dotId,rootPath FROM developer_sandboxes WHERE ownerId=? AND (? IS NULL OR dotId=?)',
      )
      .all(this.ownerId, dotId ?? null, dotId ?? null) as unknown as {
      id: string;
      dotId: string;
      rootPath: string;
    }[];
  }
  sandbox(id: string, dotId: string, projectId: string, rootPath: string) {
    this.db
      .prepare('INSERT INTO developer_sandboxes VALUES(?,?,?,?,?)')
      .run(id, this.ownerId, dotId, projectId, rootPath);
  }
  forgetSandbox(id: string) {
    this.db
      .prepare('DELETE FROM developer_sandboxes WHERE id=? AND ownerId=?')
      .run(id, this.ownerId);
  }
  forgetSandboxPath(rootPath: string) {
    this.db
      .prepare('DELETE FROM developer_sandboxes WHERE rootPath=? AND ownerId=?')
      .run(rootPath, this.ownerId);
  }
  list(dotId: string): ProjectGrant[] {
    return this.db
      .prepare(
        'SELECT p.*,g.policies FROM developer_projects p JOIN dot_project_permissions g ON g.projectId=p.id WHERE p.ownerId=? AND g.dotId=?',
      )
      .all(this.ownerId, dotId)
      .map((row) => ({
        ...row,
        policies: projectPolicies.parse(JSON.parse(String(row.policies))),
      })) as unknown as ProjectGrant[];
  }
  authorize(dotId: string, value: unknown) {
    const input = projectInput.parse(value);
    const rootPath = realpathSync(
      resolve(
        input.rootPath.startsWith('~/')
          ? homedir() + input.rootPath.slice(1)
          : input.rootPath,
      ),
    );
    if (
      !statSync(rootPath).isDirectory() ||
      rootPath === parse(rootPath).root ||
      rootPath === homedir() ||
      [
        '/',
        '/Users',
        '/home',
        '/etc',
        '/private/etc',
        '/var',
        '/private/var',
        '/usr',
        '/System',
        '/Library',
      ].includes(rootPath) ||
      rootPath
        .split('/')
        .some((part) =>
          [
            '.ssh',
            '.aws',
            '.gnupg',
            '.kube',
            '.docker',
            '.azure',
            '.codex',
            '.git',
          ].includes(part),
        )
    )
      throw Error(
        'Project must be a specific directory, not a home or filesystem root.',
      );
    const old = this.db
      .prepare(
        'SELECT * FROM developer_projects WHERE ownerId=? AND rootPath=?',
      )
      .get(this.ownerId, rootPath) as unknown as DeveloperProject | undefined;
    const id = old?.id ?? randomUUID(),
      now = Date.now();
    this.db
      .prepare(
        "INSERT INTO developer_projects(id,ownerId,name,rootPath,type,createdAt,updatedAt) VALUES(?,?,?,?,'local',?,?) ON CONFLICT(ownerId,rootPath) DO UPDATE SET name=excluded.name,updatedAt=excluded.updatedAt",
      )
      .run(id, this.ownerId, input.name, rootPath, now, now);
    this.db
      .prepare(
        'INSERT INTO dot_project_permissions VALUES(?,?,?) ON CONFLICT(dotId,projectId) DO UPDATE SET policies=excluded.policies',
      )
      .run(dotId, id, JSON.stringify(input.policies));
    this.db
      .prepare(
        'UPDATE developer_projects SET executionMode=? WHERE id=? AND ownerId=?',
      )
      .run(input.executionMode, id, this.ownerId);
    return this.list(dotId).find((project) => project.id === id)!;
  }
  grant(dotId: string, projectId: string) {
    const project = this.list(dotId).find(
      (project) => project.id === projectId,
    );
    if (!project) throw Error('Project access denied.');
    return project;
  }
  policy(dotId: string, projectId: string, value: unknown) {
    this.grant(dotId, projectId);
    this.db
      .prepare(
        'UPDATE dot_project_permissions SET policies=? WHERE dotId=? AND projectId=?',
      )
      .run(JSON.stringify(projectPolicies.parse(value)), dotId, projectId);
  }
  revoke(dotId: string, projectId: string) {
    this.db
      .prepare(
        'DELETE FROM dot_project_permissions WHERE dotId=? AND projectId=?',
      )
      .run(dotId, projectId);
  }
}
