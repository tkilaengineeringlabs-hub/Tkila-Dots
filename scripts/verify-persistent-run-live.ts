/** Uses the existing backend exclusively; never opens another WorkspaceStore. */
import { DatabaseSync } from 'node:sqlite';
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { ConnectorVault } from '../src/server/connectors/vault.js';
const db = new DatabaseSync(
  process.env.DATABASE_PATH ?? 'data/opendots.sqlite',
  { readOnly: true },
);
const grant = db
  .prepare(
    "SELECT p.ownerId,g.dotId,p.id FROM developer_projects p JOIN dot_project_permissions g ON g.projectId=p.id WHERE p.name='dot-dev-test' AND p.executionMode='LOCAL_AUTHORIZED'",
  )
  .get() as { ownerId: string; dotId: string; id: string };
if (!grant) throw Error('Existing local project authorization required');
const url = `http://127.0.0.1:${process.env.PORT ?? 4310}`;
const headers = process.env.OWNER_TOKEN
  ? { Authorization: `Bearer ${process.env.OWNER_TOKEN}` }
  : {};
const read = async (path: string) => {
  const response = await fetch(`${url}/api${path}`, { headers });
  if (!response.ok)
    throw Error('Local backend request failed: ' + response.status);
  return response.json();
};
await read('/state');
const browser = await chromium.launch({
  executablePath:
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
});
try {
  const context = await browser.newContext({ extraHTTPHeaders: headers });
  const page = await context.newPage();
  // Actual Tkila UI served by Vite; API proxy goes to the existing backend.
  await page.goto(
    process.env.PERSISTENCE_TEST_UI_URL ?? 'http://127.0.0.1:5173',
  );
  const response = await page.evaluate(async (dotId) => {
    const response = await fetch(`/api/dots/${dotId}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        objective:
          'En dot-dev-test mejora la accesibilidad del control de modo oscuro/claro: añade aria-pressed coherente con su estado y una etiqueta accesible descriptiva. Conserva filtros y contador de pendientes. Lee los archivos y edita con el hash actual mediante Developer Tools. Ejecuta npm run lint y npm run build, corrige errores y termina solamente con ambos exitCode 0.',
      }),
    });
    return { status: response.status, body: await response.json() };
  }, grant.dotId);
  if (response.status !== 201)
    throw Error('Task creation failed: ' + response.status);
  const taskId = response.body.id as string;
  const runs = await read('/agent-runs');
  const runId = runs.find((r: { taskId?: string }) => r.taskId === taskId)?.id;
  if (!runId) throw Error('Run was not persisted at creation');
  const started = Date.now();
  let detail = await read(`/agent-runs/${runId}`);
  while (detail.run.status === 'queued' && Date.now() - started < 30000) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    detail = await read(`/agent-runs/${runId}`);
  }
  const statusAtClose = detail.run.status;
  if (statusAtClose !== 'running')
    throw Error('Run was not RUNNING at tab close');
  await page.close();
  console.log(
    JSON.stringify({ runId, taskId, statusAtClose, tabClosed: true }),
  );
  while (
    ['queued', 'running'].includes(detail.run.status) &&
    Date.now() - started < 130000
  ) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    detail = await read(`/agent-runs/${runId}`);
  }
  const reopened = await context.newPage();
  await reopened.goto(
    process.env.PERSISTENCE_TEST_UI_URL ?? 'http://127.0.0.1:5173',
  );
  await reopened.reload();
  const persisted = await reopened.evaluate(
    async (id) => (await fetch(`/api/agent-runs/${id}`)).json(),
    runId,
  );
  const vault = new ConnectorVault(process.env.CONNECTOR_ENCRYPTION_KEY);
  const open = (value: string) =>
    value.startsWith('v1.')
      ? vault.open(value, `agent-run:${grant.ownerId}:${runId}`)
      : JSON.parse(value);
  const row = db
    .prepare('SELECT checkpoint FROM agent_runs WHERE id=?')
    .get(runId)!;
  const messages = open(String(row.checkpoint)) as {
    toolCalls?: { id: string; function: { name: string; arguments: string } }[];
  }[];
  const outputs = new Map(
    db
      .prepare(
        'SELECT callId,output FROM agent_run_steps WHERE runId=? AND output IS NOT NULL',
      )
      .all(runId)
      .map((r) => [String(r.callId), open(String(r.output))]),
  );
  const commands = messages
    .flatMap((m) => m.toolCalls ?? [])
    .filter((c) => c.function.name === 'project_run_command')
    .map((c) => ({
      argv: JSON.parse(c.function.arguments).argv,
      output: outputs.get(c.id),
    }));
  const task = await read(`/tasks/${taskId}`);
  await reopened
    .getByRole('button', { name: /Abrir actividad|Open activity/ })
    .click();
  const rowElement = reopened
    .locator('.agent-run-row')
    .filter({ hasText: task.task.prompt })
    .first();
  await rowElement.locator('.agent-run-toggle').click();
  await rowElement.locator('.agent-run-timeline').waitFor();
  await reopened.waitForFunction(
    (objective) =>
      [...document.querySelectorAll('.agent-run-row')].some(
        (row) =>
          row.textContent?.includes(objective) &&
          row.textContent.includes('exitCode 0'),
      ),
    task.task.prompt,
  );
  const timelineText = await rowElement
    .locator('.agent-run-timeline')
    .textContent();
  if (!timelineText?.includes('exitCode 0'))
    throw Error('Rendered operational timeline missing');
  const frontendTaskLinkVisible = await rowElement
    .getByRole('button', { name: /Abrir tarea|Open task/ })
    .isVisible();
  const report = {
    taskId,
    runId,
    statusAtClose,
    tabClosed: true,
    frontendReloaded: true,
    frontendTimelineVisible: true,
    frontendTaskLinkVisible,
    reopenedStatus: persisted.run.status,
    taskStatus: task.task.status,
    steps: persisted.steps,
    commands,
  };
  writeFileSync(
    'docs/persistent-agent-runs-live-results.json',
    JSON.stringify(report, null, 2) + '\n',
  );
  console.log(
    JSON.stringify({
      runId,
      status: persisted.run.status,
      taskStatus: report.taskStatus,
      commands: commands.map((c) => ({
        argv: c.argv,
        exitCode: (c.output as { exitCode?: number })?.exitCode,
      })),
    }),
  );
  if (persisted.run.status !== 'completed' || report.taskStatus !== 'completed')
    throw Error('Background Task did not complete');
  for (const name of ['lint', 'build'])
    if (
      !commands.some(
        (c) =>
          c.argv.join(' ') === `npm run ${name}` &&
          (c.output as { exitCode?: number })?.exitCode === 0,
      )
    )
      throw Error('Missing real successful ' + name);
} finally {
  await browser.close();
  db.close();
}
