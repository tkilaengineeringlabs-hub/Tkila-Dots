/** Real configured model -> DotAgent -> Developer Tools; no manual project writes. */
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { lastValueFrom, toArray } from 'rxjs';
import { DotAgent } from '../src/server/dot-agent.js';
import { WorkspaceStore } from '../src/server/workspace.js';
import { Store } from '../src/server/store.js';
import { DeveloperService } from '../src/server/developer/service.js';
import { ConnectorRegistry } from '../src/server/connectors/registry.js';
import { contentMetrics } from '../src/server/developer/diagnostics.js';
import type { PlatformConfig } from '../src/server/platform-config.js';
const database = process.env.DATABASE_PATH ?? 'data/opendots.sqlite';
const db = new DatabaseSync(database, { readOnly: true });
const row = db
  .prepare(
    "SELECT p.ownerId,g.dotId,p.id FROM developer_projects p JOIN dot_project_permissions g ON g.projectId=p.id WHERE p.name='dot-dev-test'",
  )
  .get() as { ownerId: string; dotId: string; id: string } | undefined;
if (!row) throw Error('Existing dot-dev-test grant missing');
db.close();
const workspace = new WorkspaceStore(database, row.ownerId);
const store = new Store(database);
const config: PlatformConfig = {
  baseUrl: process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1',
  apiKey: process.env.OPENAI_API_KEY,
  model: process.env.OPENAI_MODEL,
  intelligenceKey: process.env.INTELLIGENCE_API_KEY,
  intelligenceApiUrl: process.env.INTELLIGENCE_API_URL,
  connectorEncryptionKey: process.env.CONNECTOR_ENCRYPTION_KEY,
  runtimeUrl: 'http://127.0.0.1:4310/api/copilotkit',
  voiceName: 'marin',
  slackUsers: [],
};
const registry = new ConnectorRegistry(workspace, store, config);
registry.setDeveloper(new DeveloperService(workspace));
workspace.runs.configure(registry.google.vault);
const project = workspace.projects.grant(row.dotId, row.id);
if (project.executionMode !== 'LOCAL_AUTHORIZED')
  throw Error(
    'Existing local authorization required; this script does not change permissions',
  );
const threadId = randomUUID();
workspace.bindThread(threadId, row.dotId, 'Developer contract: two real edits');
const results: unknown[] = [];
const messages: { id: string; role: 'user' | 'assistant'; content: string }[] =
  [];
try {
  for (const objective of [
    'Agrega filtros Todas / Pendientes / Completadas a dot-dev-test. Implementa la modificación y valida con npm run lint y npm run build. Usa las Developer Tools.',
    'Ahora agrega un contador visible de tareas pendientes junto al título Tasks, que se actualice al crear, completar y eliminar tareas. Conserva los filtros. Realiza esta segunda modificación independiente y vuelve a validar npm run lint y npm run build.',
  ]) {
    const userId = randomUUID();
    messages.push({ id: userId, role: 'user', content: objective });
    console.log(JSON.stringify({ phase: results.length + 1, started: true }));
    const events = await lastValueFrom(
      new DotAgent(store, workspace, config, row.dotId, false, registry)
        .run({
          threadId,
          runId: randomUUID(),
          state: {},
          context: [],
          tools: [],
          forwardedProps: {},
          messages,
        })
        .pipe(toArray()),
    );
    const run = workspace.runs
      .list()
      .find((item) => item.sourceId === `${threadId}:${userId}`)!;
    if (!run) throw Error('AgentRun missing');
    const checkpoint = workspace.runs.messages(run.id) ?? [];
    const outputs = workspace.runs.outputs(run.id);
    const calls = checkpoint
      .flatMap((message) => message.toolCalls ?? [])
      .filter((call) => call.function.name.startsWith('project_'))
      .map((call) => {
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(call.function.arguments);
        } catch {
          /* no source output */
        }
        const output = outputs.get(call.id) as
          Record<string, unknown> | undefined;
        return {
          callId: call.id,
          tool: call.function.name,
          ...contentMetrics(args),
          path:
            typeof args.path === 'string' &&
            ['src/App.tsx', 'src/App.css', 'src/index.css'].includes(args.path)
              ? args.path
              : undefined,
          readHash:
            call.function.name === 'project_read_file'
              ? output?.hash
              : undefined,
          expectedHash:
            call.function.name === 'project_edit_file'
              ? args.expectedHash
              : undefined,
          newHash:
            call.function.name === 'project_edit_file'
              ? output?.hash
              : undefined,
          status: output?.status,
          code: output?.code,
          recoverable: output?.recoverable,
          argv:
            call.function.name === 'project_run_command'
              ? args.argv
              : undefined,
          exitCode: output?.exitCode,
          stdout:
            call.function.name === 'project_run_command'
              ? output?.stdout
              : undefined,
          stderr:
            call.function.name === 'project_run_command'
              ? output?.stderr
              : undefined,
        };
      });
    const result = {
      phase: results.length + 1,
      objective,
      runId: run.id,
      status: run.status,
      error: run.error,
      toolCount: run.toolCount,
      iterationCount: run.iterationCount,
      errorEventCount: events.filter((event) => event.type === 'RUN_ERROR')
        .length,
      calls,
    };
    results.push(result);
    console.log(JSON.stringify(result));
    writeFileSync(
      'docs/developer-contract-live-results.json',
      JSON.stringify(results, null, 2) + '\n',
    );
    const successfulEdit = calls.some(
      (call) =>
        call.tool === 'project_edit_file' && call.status === 'completed',
    );
    const lint = calls.some(
      (call) =>
        call.tool === 'project_run_command' &&
        JSON.stringify(call.argv) === JSON.stringify(['npm', 'run', 'lint']) &&
        call.exitCode === 0,
    );
    const build = calls.some(
      (call) =>
        call.tool === 'project_run_command' &&
        JSON.stringify(call.argv) === JSON.stringify(['npm', 'run', 'build']) &&
        call.exitCode === 0,
    );
    if (run.status !== 'completed' || !successfulEdit || !lint || !build) {
      process.exitCode = 1;
      break;
    }
    messages.push({
      id: randomUUID(),
      role: 'assistant',
      content: run.result ?? 'Modification completed and validated.',
    });
  }
} finally {
  workspace.close();
  store.close();
}
