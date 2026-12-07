import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WorkspaceStore } from '../src/server/workspace.js';
import { Store } from '../src/server/store.js';
import { DeveloperService } from '../src/server/developer/service.js';
import { developerTools } from '../src/server/developer/tools.js';
import { ConnectorRegistry } from '../src/server/connectors/registry.js';
const database = 'data/opendots.sqlite';
const db = new DatabaseSync(database, { readOnly: true });
const row = db
  .prepare(
    "SELECT p.ownerId,g.dotId,p.id,p.rootPath FROM developer_projects p JOIN dot_project_permissions g ON g.projectId=p.id WHERE p.name='dot-dev-test'",
  )
  .get() as { ownerId: string; dotId: string; id: string; rootPath: string };
if (!row) throw Error('Authorized dot-dev-test missing');
db.close();
const workspace = new WorkspaceStore(database, row.ownerId);
const store = new Store(database);
const service = new DeveloperService(workspace);
const registry = new ConnectorRegistry(workspace, store, {
  baseUrl: '',
  runtimeUrl: '',
  voiceName: 'marin',
  slackUsers: [],
  connectorEncryptionKey: process.env.CONNECTOR_ENCRYPTION_KEY,
});
registry.setDeveloper(service);
const originalExecute = registry.executeDeveloper.bind(registry);
registry.executeDeveloper = async (...args) => {
  try {
    return await originalExecute(...args);
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'execution error');
    throw error;
  }
};
const previous = workspace.projects.grant(row.dotId, row.id);
workspace.projects.authorize(row.dotId, {
  name: previous.name,
  rootPath: previous.rootPath,
  policies: previous.policies,
  executionMode: 'LOCAL_AUTHORIZED',
});
const tools = developerTools(registry, {
  dotId: row.dotId,
  requestId: 'real-local-writer-verification',
  threadId: 'real-local-writer-verification',
  signal: AbortSignal.timeout(180000),
  check: () => {
    if (!workspace.dot(row.dotId)) throw Error('Developer Dot missing');
  },
});
async function execute(name: string, args: unknown) {
  const tool = tools.find((item) => item.name === name)!;
  return (await tool.execute!(JSON.parse(JSON.stringify(args)))) as Record<
    string,
    unknown
  >;
}
try {
  for (const path of ['src/App.tsx', 'src/App.css', 'src/index.css']) {
    const file = await execute('project_read_file', {
      projectId: row.id,
      path,
    });
    const damaged = readFileSync(join(row.rootPath, path), 'utf8');
    if (damaged.includes('\n')) {
      console.log(JSON.stringify({ path, alreadyMultiline: true }));
      continue;
    }
    // These three known damaged documents are whole JSON-string bodies, as
    // evidenced by their original model calls. Decode that one layer only.
    let content = JSON.parse('"' + damaged + '"') as string;
    if (path.endsWith('App.tsx'))
      content = content.replace(
        "import { FormEvent, useEffect, useMemo, useState } from 'react'",
        "import { useEffect, useMemo, useState } from 'react'\nimport type { FormEvent } from 'react'",
      );
    const result = await execute('project_edit_file', {
      projectId: row.id,
      path,
      expectedHash: file.hash,
      content,
    });
    if (result.status !== 'completed') throw Error(JSON.stringify(result));
    console.log(
      JSON.stringify({
        path,
        status: result.status,
        realNewlines: content.split('\n').length - 1,
      }),
    );
  }
  for (const task of ['lint', 'build']) {
    const result = await execute('project_run_command', {
      projectId: row.id,
      argv: ['npm', 'run', task],
    });
    console.log(JSON.stringify({ task, ...result }));
    if (result.exitCode !== 0) process.exitCode = 1;
  }
} finally {
  workspace.close();
  store.close();
}
