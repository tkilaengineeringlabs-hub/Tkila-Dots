/** Read-only diagnostics. Load existing env with --env-file-if-exists=.env. */
import { DatabaseSync } from 'node:sqlite';
import { CopilotKitIntelligence } from '@copilotkit/runtime/v2';

const variableNames = [
  'CPK_INTELLIGENCE_API_KEY',
  'INTELLIGENCE_API_KEY',
  'OPENAI_API_KEY',
  'OPENAI_MODEL',
] as const;
const variables = Object.fromEntries(
  variableNames.map((name) => {
    const value = process.env[name];
    return [
      name,
      !value
        ? 'missing'
        : value.trim() !== value || /[\r\n]/.test(value)
          ? 'malformed'
          : 'configured',
    ];
  }),
);
const statusCode = (status: number) =>
  status === 401 || status === 403
    ? 'INTELLIGENCE_AUTH_FAILED'
    : status >= 500 || status === 429
      ? 'RUNTIME_UNAVAILABLE'
      : status === 404
        ? 'UPSTREAM_ROUTE_NOT_FOUND'
        : status >= 400
          ? 'INVALID_CONFIGURATION'
          : 'OK';
const report: Record<string, unknown> = { variables };
let db: DatabaseSync | undefined;
let phase: 'store' | 'configuration' = 'store';
try {
  db = new DatabaseSync(process.env.DATABASE_PATH ?? 'data/opendots.sqlite', {
    readOnly: true,
  });
  const dots = db
    .prepare(
      'SELECT id,name,purpose FROM dots WHERE id NOT IN (SELECT id FROM deleted_dots)',
    )
    .all();
  report.dots = dots.map((dot) => {
    const capabilities = db!
      .prepare('SELECT value FROM dot_capabilities WHERE dotId=?')
      .get(dot.id);
    return {
      id: dot.id,
      name: dot.name,
      purposeConfigured: !!dot.purpose,
      developer: capabilities
        ? JSON.parse(String(capabilities.value)).skills.includes('programming')
        : false,
      projects: db!
        .prepare(
          'SELECT p.name FROM developer_projects p JOIN dot_project_permissions g ON p.id=g.projectId WHERE g.dotId=?',
        )
        .all(dot.id)
        .map((project) => project.name),
    };
  });
  report.foreignKeyViolations = db
    .prepare('PRAGMA foreign_key_check')
    .all().length;
  report.completedDeletions = db
    .prepare('SELECT COUNT(*) n FROM deleted_dots WHERE finished=1')
    .get()?.n;
  const headers: Record<string, string> = process.env.OWNER_TOKEN
    ? { Authorization: `Bearer ${process.env.OWNER_TOKEN}` }
    : {};
  const local = `http://127.0.0.1:${process.env.PORT ?? '4310'}`;
  for (const endpoint of ['/api/workspace', '/api/copilotkit/info']) {
    try {
      const response = await fetch(local + endpoint, {
        headers,
        signal: AbortSignal.timeout(15000),
      });
      const body = await response.json();
      report[endpoint] = {
        status: response.status,
        setup: body.setup,
        agents: body.agents ? Object.keys(body.agents) : undefined,
      };
    } catch {
      report[endpoint] = { code: 'RUNTIME_UNAVAILABLE' };
    }
  }
  phase = 'configuration';
  if (variables.INTELLIGENCE_API_KEY === 'configured' && dots.length) {
    const intelligence = new CopilotKitIntelligence({
      apiKey: process.env.INTELLIGENCE_API_KEY!,
      apiUrl: process.env.INTELLIGENCE_API_URL || undefined,
    });
    const origin = new URL(intelligence.ɵgetApiUrl()).origin;
    const query = new URLSearchParams({
      userId: process.env.OWNER_ID ?? 'opendots-owner',
      agentId: String(dots.find((dot) => dot.name === 'dev')?.id ?? dots[0].id),
      limit: '1',
    });
    try {
      const response = await fetch(
        `${intelligence.ɵgetApiUrl()}/api/threads?${query}`,
        {
          headers: {
            Authorization: `Bearer ${process.env.INTELLIGENCE_API_KEY}`,
          },
          signal: AbortSignal.timeout(15000),
        },
      );
      // Never log response bodies, headers containing credentials, or SDK exceptions.
      report.intelligence = {
        origin,
        status: response.status,
        code: statusCode(response.status),
        contentType: response.headers.get('content-type'),
        server: response.headers.get('server'),
      };
      await response.body?.cancel();
    } catch {
      report.intelligence = { origin, code: 'RUNTIME_UNAVAILABLE' };
    }
  } else report.intelligence = { code: 'INVALID_CONFIGURATION' };
} catch {
  if (phase === 'configuration')
    report.intelligence = { code: 'INVALID_CONFIGURATION' };
  else report.store = { code: 'CONVERSATION_STORE_ERROR' };
} finally {
  db?.close();
}
console.log(JSON.stringify(report, null, 2));
