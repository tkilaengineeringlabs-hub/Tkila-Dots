import { workspaceRoutes } from '../src/server/workspace-routes';
import type { Platform } from '../src/server/platform';
import type { VoiceService } from '../src/server/voice';
import { execFileSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  symlinkSync,
  linkSync,
  rmSync,
  existsSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes, createHash } from 'node:crypto';
import { lastValueFrom, toArray } from 'rxjs';
import { WorkspaceStore } from '../src/server/workspace';
import { Store } from '../src/server/store';
import {
  DeveloperService,
  commandOperation,
} from '../src/server/developer/service';
import { ConnectorRegistry } from '../src/server/connectors/registry';
import { DotAgent } from '../src/server/dot-agent';
import { AgentRunner } from '../src/server/agent-runs/runner';
import { defaultProjectPolicies } from '../src/shared/developer';
import { completion } from './fixtures/model-stream';
const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const fn of cleanup.splice(0).reverse()) await fn();
});
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'tkila-developer-test-')),
    root = join(directory, 'project');
  mkdirSync(root);
  writeFileSync(join(root, 'index.js'), 'export const answer = 1;\n');
  const file = join(directory, 'workspace.sqlite'),
    workspace = new WorkspaceStore(file, 'owner'),
    store = new Store(file),
    dot = workspace.dots()[0];
  workspace.capabilities.save(dot.id, {
    skills: ['programming'],
    tools: [],
    approvalTools: [],
  });
  workspace.bindThread('developer-thread', dot.id, 'Programming');
  const project = workspace.projects.authorize(dot.id, {
    name: 'Fixture',
    rootPath: root,
  });
  const config = {
    intelligenceKey: 'fixture',
    apiKey: 'fixture',
    model: 'custom-model',
    baseUrl: 'https://model.fixture/v1',
    runtimeUrl: '',
    voiceName: 'marin',
    slackUsers: [],
    connectorEncryptionKey: randomBytes(32).toString('base64'),
  };
  const registry = new ConnectorRegistry(workspace, store, config),
    service = new DeveloperService(workspace);
  registry.setDeveloper(service);
  workspace.runs.configure(registry.google.vault);
  cleanup.push(() => {
    workspace.close();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  cleanup.push(() => service.cancelDot(dot.id));
  const context = {
    dotId: dot.id,
    requestId: 'request',
    threadId: 'developer-thread',
    signal: new AbortController().signal,
    check: () => {
      if (!workspace.dot(dot.id)) throw Error('deleted');
    },
  };
  return {
    directory,
    file,
    root,
    workspace,
    store,
    dot,
    project,
    config,
    registry,
    service,
    context,
  };
}
const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');
function toolCall(name: string, args: unknown, id = name) {
  return completion(
    {
      role: 'assistant',
      tool_calls: [
        {
          index: 0,
          id,
          type: 'function',
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    },
    'tool_calls',
  );
}
function input() {
  return {
    threadId: 'developer-thread',
    runId: 'sdk-run',
    state: {},
    context: [],
    tools: [],
    forwardedProps: {},
    messages: [
      {
        id: 'objective',
        role: 'user' as const,
        content: 'Work on Fixture. Fix answer, run tests and build.',
      },
    ],
  };
}
it('wizard skill changes are atomic and reject nonexistent skills', async () => {
  const f = fixture();
  const count = f.workspace.dots().length;
  const save = vi
    .spyOn(f.workspace.capabilities, 'save')
    .mockImplementation(() => {
      throw Error('persist failed');
    });
  expect(() =>
    f.workspace.createDot(
      f.dot.spaceId,
      'dev',
      'Developer role',
      false,
      true,
      [f.dot.spaceId],
      null,
      false,
      {},
      { programming: true },
    ),
  ).toThrow('persist failed');
  expect(f.workspace.dots()).toHaveLength(count);
  expect(() =>
    f.workspace.updateDot(f.dot.id, {
      ...f.dot,
      name: 'Changed',
      skillChanges: { programming: false },
    }),
  ).toThrow('persist failed');
  expect(f.workspace.dot(f.dot.id)?.name).toBe(f.dot.name);
  expect(f.workspace.capabilities.get(f.dot).skills).toEqual(['programming']);
  save.mockRestore();
  const app = workspaceRoutes(
    { workspace: f.workspace } as Platform,
    {} as VoiceService,
  );
  const response = await app.request('/dots', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      spaceId: f.dot.spaceId,
      name: 'dev',
      instructions: 'Developer role',
      researchAllowed: false,
      memoryAllowed: true,
      skillChanges: { programming: true, nonexistent: true },
    }),
  });
  expect(response.status).toBe(400);
  expect(f.workspace.dots()).toHaveLength(count);
});
it('wizard preset persists a real Developer skill through API/reopen and runtime tools inspect only an explicitly authorized project', async () => {
  const f = fixture();
  const app = workspaceRoutes(
    { workspace: f.workspace } as Platform,
    {} as VoiceService,
  );
  const purpose =
    'Develop, maintain and improve software projects. Analyze code, implement features, fix bugs and validate changes before finishing.';
  const body = {
    spaceId: f.dot.spaceId,
    name: 'dev',
    instructions: 'Inspect authorized projects; do not modify files.',
    researchAllowed: false,
    memoryAllowed: true,
    purpose,
    skillChanges: { programming: true },
  };
  const create = await app.request('/dots', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  expect(create.status).toBe(201);
  const dev = await create.json();
  expect(dev.purpose).toBe(purpose);
  expect(f.workspace.capabilities.get(dev).skills).toEqual(['programming']);
  const reopened = new WorkspaceStore(f.file, 'owner');
  try {
    expect(reopened.capabilities.get(reopened.dot(dev.id)!).skills).toEqual([
      'programming',
    ]);
  } finally {
    reopened.close();
  }
  expect(f.workspace.projects.list(dev.id)).toEqual([]);
  expect(() =>
    f.service.authorize(dev.id, 'project_read_file', {
      projectId: f.project.id,
      path: 'index.js',
    }),
  ).toThrow();
  const project = f.workspace.projects.authorize(dev.id, {
    name: 'dot-dev-test',
    rootPath: f.root,
  });
  writeFileSync(
    join(f.root, 'package.json'),
    JSON.stringify({ dependencies: { vite: '^8.0.0' } }),
  );
  f.workspace.bindThread('preset-thread', dev.id, 'Inspect project');
  const responses = [
    toolCall('project_list_files', { projectId: project.id }),
    toolCall('project_read_file', {
      projectId: project.id,
      path: 'package.json',
    }),
    completion(
      {
        role: 'assistant',
        content: 'Uses Vite, as declared in package.json. No files changed.',
      },
      'stop',
    ),
  ];
  let tools: string[] = [];
  let sawFramework = false;
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (_url, options) => {
      const payload = JSON.parse(String(options?.body));
      sawFramework ||= JSON.stringify(payload.messages).includes('vite');
      tools = payload.tools.map(
        (tool: { function: { name: string } }) => tool.function.name,
      );
      expect(JSON.stringify(payload.messages)).toContain(
        'inventory the project before editing',
      );
      return responses.shift()!;
    });
  const request = {
    ...input(),
    threadId: 'preset-thread',
    messages: [
      {
        id: 'objective',
        role: 'user' as const,
        content:
          'Inspecciona dot-dev-test y dime qué framework utiliza. No modifiques nada.',
      },
    ],
  };
  await lastValueFrom(
    new DotAgent(f.store, f.workspace, f.config, dev.id, false, f.registry)
      .run(request)
      .pipe(toArray()),
  );
  expect(tools).toContain('project_read_file');
  expect(responses).toHaveLength(0);
  expect(sawFramework).toBe(true);
  expect(
    f.workspace.runs
      .steps(f.workspace.runs.list('preset-thread')[0].id)
      .filter((step) => step.type === 'tool')
      .map((step) => step.tool),
  ).toEqual(['project_list_files', 'project_read_file']);
  expect(readFileSync(join(f.root, 'index.js'), 'utf8')).toBe(
    'export const answer = 1;\n',
  );
  fetch.mockRestore();
  f.workspace.capabilities.save(dev.id, {
    ...f.workspace.capabilities.get(dev),
    skills: ['programming', 'writing'],
  });
  const edit = (skillChanges?: { programming: boolean }) =>
    app.request(`/dots/${dev.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...body,
        skillChanges,
        purpose: 'Write release notes',
      }),
    });
  expect((await edit()).status).toBe(200);
  expect(f.workspace.capabilities.get(dev).skills).toEqual([
    'programming',
    'writing',
  ]);
  expect((await edit({ programming: false })).status).toBe(200);
  expect(f.workspace.capabilities.get(dev).skills).toEqual(['writing']);
  expect(f.workspace.projects.list(dev.id)).toHaveLength(1);
  expect(() =>
    f.service.authorize(dev.id, 'project_read_file', {
      projectId: project.id,
      path: 'index.js',
    }),
  ).toThrow();
  f.workspace.bindThread('without-skill', dev.id, 'No Developer');
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, options) => {
    const payload = JSON.parse(String(options?.body));
    expect(
      payload.tools.some((tool: { function: { name: string } }) =>
        tool.function.name.startsWith('project_'),
      ),
    ).toBe(false);
    return completion(
      { role: 'assistant', content: 'Developer is disabled.' },
      'stop',
    );
  });
  await lastValueFrom(
    new DotAgent(f.store, f.workspace, f.config, dev.id, false, f.registry)
      .run({ ...request, threadId: 'without-skill' })
      .pipe(toArray()),
  );
});
it('authorizes per Dot, persists grants, lists/reads/searches/creates/edits and detects stale hashes', async () => {
  const f = fixture(),
    signal = f.context.signal,
    check = f.context.check,
    projectId = f.project.id;
  expect(
    await f.service.action(
      f.dot.id,
      'project_list_files',
      { projectId },
      signal,
      check,
    ),
  ).toEqual({ files: ['index.js'] });
  const read = await f.service.action(
    f.dot.id,
    'project_read_file',
    { projectId, path: 'index.js' },
    signal,
    check,
  );
  expect(read).toMatchObject({
    content: 'export const answer = 1;\n',
    hash: digest('export const answer = 1;\n'),
  });
  expect(
    await f.service.action(
      f.dot.id,
      'project_search',
      { projectId, query: 'answer' },
      signal,
      check,
    ),
  ).toMatchObject({ hits: [{ path: 'index.js', line: 1 }] });
  await f.service.action(
    f.dot.id,
    'project_edit_file',
    {
      projectId,
      path: 'index.js',
      expectedHash: digest('export const answer = 1;\n'),
      content: 'export const answer = 2;\n',
    },
    signal,
    check,
  );
  expect(
    await f.service.action(
      f.dot.id,
      'project_edit_file',
      {
        projectId,
        path: 'index.js',
        expectedHash: digest('export const answer = 1;\n'),
        content: 'bad',
      },
      signal,
      check,
    ),
  ).toMatchObject({ status: 'conflict', executed: false });
  await f.service.action(
    f.dot.id,
    'project_create_file',
    { projectId, path: 'new.js', content: 'created' },
    signal,
    check,
  );
  expect(readFileSync(join(f.root, 'new.js'), 'utf8')).toBe('created');
  await expect(
    f.service.action(
      f.dot.id,
      'project_create_file',
      { projectId, path: 'new.js', content: 'overwrite' },
      signal,
      check,
    ),
  ).rejects.toThrow();
  const other = f.workspace.createDot(
    f.dot.spaceId,
    'Other',
    'Other agent',
    false,
    false,
  );
  expect(() => f.workspace.projects.grant(other.id, projectId)).toThrow(
    'access',
  );
  const reopened = new WorkspaceStore(f.file, 'owner');
  expect(reopened.projects.list(f.dot.id)[0].id).toBe(projectId);
  reopened.close();
  f.workspace.projects.revoke(f.dot.id, projectId);
  expect(() =>
    f.service.authorize(f.dot.id, 'project_read_file', {
      projectId,
      path: 'index.js',
    }),
  ).toThrow('access');
});
it('blocks traversal, absolute paths, symlink and hardlink escapes, metadata and protects secret contents', async () => {
  const f = fixture(),
    projectId = f.project.id;
  writeFileSync(join(f.directory, 'outside'), 'HOST_SECRET');
  symlinkSync(join(f.directory, 'outside'), join(f.root, 'link'));
  symlinkSync(f.directory, join(f.root, 'directory-link'));
  linkSync(join(f.directory, 'outside'), join(f.root, 'hardlink'));
  for (const path of [
    '../outside',
    join(f.directory, 'outside'),
    'link',
    'directory-link/outside',
    'hardlink',
    '.git/config',
  ])
    await expect(
      f.service.action(
        f.dot.id,
        'project_read_file',
        { projectId, path },
        f.context.signal,
        f.context.check,
      ),
    ).rejects.toThrow();
  writeFileSync(
    join(f.root, '.env'),
    'OPENAI_API_KEY=super-private-value\nDATABASE_URL=postgres://secret\n',
  );
  const secret = await f.service.action(
    f.dot.id,
    'project_read_file',
    { projectId, path: '.env' },
    f.context.signal,
    f.context.check,
  );
  expect(secret).toMatchObject({
    protected: true,
    variables: ['OPENAI_API_KEY = configured', 'DATABASE_URL = configured'],
  });
  expect(JSON.stringify(secret)).not.toContain('super-private-value');
  writeFileSync(
    join(f.root, 'private.asc'),
    '-----BEGIN PGP PRIVATE KEY BLOCK-----\nprivate-key-data\n-----END PGP PRIVATE KEY BLOCK-----',
  );
  const key = await f.service.action(
    f.dot.id,
    'project_read_file',
    { projectId, path: 'private.asc' },
    f.context.signal,
    f.context.check,
  );
  expect(key).toMatchObject({ protected: true });
  expect(JSON.stringify(key)).not.toContain('private-key-data');
  writeFileSync(
    join(f.root, 'index.js'),
    'const value = "super-private-value";',
  );
  expect(
    JSON.stringify(
      await f.service.action(
        f.dot.id,
        'project_read_file',
        { projectId, path: 'index.js' },
        f.context.signal,
        f.context.check,
      ),
    ),
  ).not.toContain('super-private-value');
  await expect(
    f.service.action(
      f.dot.id,
      'project_edit_file',
      { projectId, path: '.env', expectedHash: '0'.repeat(64), content: '' },
      f.context.signal,
      f.context.check,
    ),
  ).rejects.toThrow('Sensitive');
});
it('denies dangerous shell and external Git commands and enforces policies/routine writes', () => {
  for (const argv of [
    ['rm', '-rf', '.'],
    ['sudo', 'npm', 'test'],
    ['sh', '-c', 'npm test'],
    ['npm', 'test', ';', 'cat', '/etc/passwd'],
    ['curl', 'https://x', '|', 'sh'],
    ['git', 'push'],
    ['git', 'reset', '--hard'],
    ['chmod', '-R', '777', '.'],
    ['npm', 'run', 'test', '../outside'],
  ])
    expect(() => commandOperation(argv)).toThrow('denied');
  expect(commandOperation(['npm', 'test'])).toBe('test');
  const f = fixture();
  expect(
    f.service.authorize(
      f.dot.id,
      'project_edit_file',
      {
        projectId: f.project.id,
        path: 'index.js',
        expectedHash: '0'.repeat(64),
        content: '',
      },
      true,
    ).mode,
  ).toBe('APPROVAL_REQUIRED');
  f.workspace.projects.policy(f.dot.id, f.project.id, {
    ...defaultProjectPolicies,
    edit: 'DENY',
  });
  expect(() =>
    f.service.authorize(f.dot.id, 'project_edit_file', {
      projectId: f.project.id,
      path: 'index.js',
      expectedHash: '0'.repeat(64),
      content: '',
    }),
  ).toThrow('denied');
});
it('chat pauses, refresh preserves exact approval, approval resumes SAME AgentRun and does not repeat completed writes on retry', async () => {
  const f = fixture(),
    projectId = f.project.id;
  const responses = [
    toolCall('project_create_file', {
      projectId,
      path: 'created.js',
      content: 'safe',
    }),
    toolCall('project_delete_file', {
      projectId,
      path: 'index.js',
      expectedHash: digest('export const answer = 1;\n'),
    }),
  ];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    const response = responses.shift();
    if (!response) throw Error('model stopped');
    return response;
  });
  const agent = () =>
    new DotAgent(f.store, f.workspace, f.config, f.dot.id, false, f.registry);
  await lastValueFrom(agent().run(input()).pipe(toArray()));
  const run = f.workspace.runs.list()[0];
  expect(run.status).toBe('waiting_approval');
  expect(existsSync(join(f.root, 'index.js'))).toBe(true);
  expect(
    f.workspace.runs
      .steps(run.id)
      .filter(
        (step) =>
          step.tool === 'project_create_file' && step.status !== 'reused',
      ),
  ).toHaveLength(1);
  const reopened = new WorkspaceStore(f.file, 'owner');
  reopened.runs.configure(f.registry.google.vault);
  expect(reopened.runs.get(run.id)?.waitingApprovalId).toBe(
    run.waitingApprovalId,
  );
  reopened.close();
  f.registry.accept(run.waitingApprovalId!);
  await f.registry.runApproved(run.waitingApprovalId!);
  expect(existsSync(join(f.root, 'index.js'))).toBe(false);
  const maintenance = new AgentRunner(
    f.workspace,
    f.store,
    f.registry,
    async () => {},
  );
  await maintenance.tick();
  expect(f.workspace.runs.get(run.id)?.status).toBe('queued');
  responses.push(
    completion({
      role: 'assistant',
      content: 'Deleted file after approval; created file remains.',
    }),
  );
  await lastValueFrom(agent().run(input()).pipe(toArray()));
  expect(f.workspace.runs.list()).toHaveLength(1);
  expect(f.workspace.runs.get(run.id)?.status).toBe('completed');
  expect(readFileSync(join(f.root, 'created.js'), 'utf8')).toBe('safe');
});
it('policy revocation while approval waits blocks execution and cancel invalidates pending work', async () => {
  const f = fixture();
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    toolCall('project_delete_file', {
      projectId: f.project.id,
      path: 'index.js',
      expectedHash: digest('export const answer = 1;\n'),
    }),
  );
  await lastValueFrom(
    new DotAgent(f.store, f.workspace, f.config, f.dot.id, false, f.registry)
      .run(input())
      .pipe(toArray()),
  );
  const run = f.workspace.runs.list()[0];
  f.workspace.projects.revoke(f.dot.id, f.project.id);
  expect(() => f.registry.accept(run.waitingApprovalId!)).toThrow();
  new AgentRunner(f.workspace, f.store, f.registry, async () => {}).cancel(
    run.id,
  );
  expect(f.registry.request(run.waitingApprovalId!).status).toBe('rejected');
  expect(existsSync(join(f.root, 'index.js'))).toBe(true);
});
it.runIf(process.env.RUN_DEVELOPER_SANDBOX === '1')(
  'REAL sandbox test fails, agent corrects code, test passes and build passes in the same loop',
  async () => {
    const f = fixture(),
      projectId = f.project.id;
    writeFileSync(
      join(f.root, 'package.json'),
      JSON.stringify({
        type: 'module',
        scripts: { test: 'node --test', build: 'node --check index.js' },
      }),
    );
    writeFileSync(
      join(f.root, 'answer.test.js'),
      "import { test } from 'node:test'; import assert from 'node:assert/strict'; import { answer } from './index.js'; test('answer', () => assert.equal(answer, 42));",
    );
    writeFileSync(join(f.root, '.env'), 'HOST_SECRET=unexposed-host-secret\n');
    const responses = [
      toolCall('project_list_files', { projectId }),
      toolCall('project_search', { projectId, query: 'answer' }),
      toolCall('project_read_file', { projectId, path: 'index.js' }),
      toolCall(
        'project_run_command',
        { projectId, argv: ['npm', 'test'] },
        'test-fails',
      ),
      toolCall('project_edit_file', {
        projectId,
        path: 'index.js',
        expectedHash: digest('export const answer = 1;\n'),
        content: 'export const answer = 42;\n',
      }),
      toolCall(
        'project_run_command',
        { projectId, argv: ['npm', 'test'] },
        'test-passes',
      ),
      toolCall('project_run_command', {
        projectId,
        argv: ['npm', 'run', 'build'],
      }),
      completion({
        role: 'assistant',
        content: 'Changed index.js; tests and build succeeded.',
      }),
    ];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      const response = responses.shift();
      if (!response) throw Error('fixture exhausted');
      return response;
    });
    await lastValueFrom(
      new DotAgent(f.store, f.workspace, f.config, f.dot.id, false, f.registry)
        .run(input())
        .pipe(toArray()),
    );
    const run = f.workspace.runs.list()[0],
      results = [...f.workspace.runs.outputs(run.id).values()] as {
        exitCode?: number;
        stdout?: string;
      }[];
    expect(run.status).toBe('completed');
    expect(
      ['test-fails', 'test-passes', 'project_run_command'].map(
        (id) =>
          (f.workspace.runs.outputs(run.id).get(id) as { exitCode: number })
            .exitCode,
      ),
    ).toEqual([1, 0, 0]);
    expect(JSON.stringify(results)).not.toContain('unexposed-host-secret');
    expect(
      f.workspace.runs
        .steps(run.id)
        .some((step) => step.summary === 'validation_failed'),
    ).toBe(true);
  },
  120000,
);
it.runIf(process.env.RUN_DEVELOPER_SANDBOX === '1')(
  'REAL sandbox cannot read host files/secrets, mutations stay isolated and cancellation stops container',
  async () => {
    const f = fixture(),
      projectId = f.project.id;
    writeFileSync(join(f.root, '.env'), 'KEY=super-private-value\n');
    writeFileSync(
      join(f.root, 'package.json'),
      JSON.stringify({
        scripts: { test: 'node verify.cjs', build: 'node slow.cjs' },
      }),
    );
    writeFileSync(
      join(f.root, 'verify.cjs'),
      "const fs = require('fs'); if (fs.existsSync('.env') || fs.existsSync('/Users/eddedd/.ssh') || process.env.OPENAI_API_KEY) process.exit(1); fs.writeFileSync('original.js', 'only in sandbox'); const inline = 'sk-demo-only-secret-123456789'; console.log(Buffer.from(inline).toString('base64')); console.log('isolated');",
    );
    writeFileSync(join(f.root, 'slow.cjs'), 'setInterval(() => {}, 1000);');
    expect(
      await f.service.action(
        f.dot.id,
        'project_run_command',
        { projectId, argv: ['npm', 'test'] },
        f.context.signal,
        f.context.check,
      ),
    ).toMatchObject({ exitCode: 0 });
    expect(existsSync(join(f.root, 'original.js'))).toBe(false);
    const sanitizedOutput = await f.service.action(
      f.dot.id,
      'project_run_command',
      { projectId, argv: ['npm', 'test'] },
      f.context.signal,
      f.context.check,
    );
    expect(JSON.stringify(sanitizedOutput)).not.toContain(
      Buffer.from('sk-demo-only-secret-123456789').toString('base64'),
    );
    const controller = new AbortController();
    const promise = f.service.action(
      f.dot.id,
      'project_run_command',
      { projectId, argv: ['npm', 'run', 'build'] },
      controller.signal,
      f.context.check,
    );
    setTimeout(() => controller.abort(), 1000);
    await expect(promise).rejects.toThrow();
  },
  120000,
);
it('restart and retry reuse completed project writes without overwriting later user changes', async () => {
  const f = fixture(),
    projectId = f.project.id;
  const responses = [
    toolCall(
      'project_create_file',
      { projectId, path: 'created.js', content: 'initial' },
      'first-write',
    ),
  ];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    const next = responses.shift();
    if (!next) throw Error('transport interrupted');
    return next;
  });
  await expect(
    lastValueFrom(
      new DotAgent(f.store, f.workspace, f.config, f.dot.id, false, f.registry)
        .run(input())
        .pipe(toArray()),
    ),
  ).rejects.toThrow();
  const run = f.workspace.runs.list()[0];
  expect(run.status).toBe('failed');
  writeFileSync(join(f.root, 'created.js'), 'user changed it');
  const workspace = new WorkspaceStore(f.file, 'owner'),
    registry = new ConnectorRegistry(workspace, f.store, f.config);
  workspace.runs.configure(registry.google.vault);
  cleanup.push(() => workspace.close());
  new AgentRunner(workspace, f.store, registry, async () => {}).retry(run.id);
  responses.push(
    toolCall(
      'project_create_file',
      { projectId, path: 'created.js', content: 'initial' },
      'new-id-same-write',
    ),
    completion({
      role: 'assistant',
      content: 'Resumed with the previous write result.',
    }),
  );
  await lastValueFrom(
    new DotAgent(f.store, workspace, f.config, f.dot.id, false, registry)
      .run(input())
      .pipe(toArray()),
  );
  expect(workspace.runs.get(run.id)?.status).toBe('completed');
  expect(
    workspace.runs
      .steps(run.id)
      .filter(
        (step) =>
          step.tool === 'project_create_file' && step.status !== 'reused',
      ),
  ).toHaveLength(1);
  expect(
    workspace.runs
      .steps(run.id)
      .filter(
        (step) =>
          step.tool === 'project_create_file' && step.status === 'reused',
      ),
  ).toHaveLength(1);
  expect(readFileSync(join(f.root, 'created.js'), 'utf8')).toBe(
    'user changed it',
  );
});
it('Task development approval executes once and continues the same Task and Run', async () => {
  const f = fixture(),
    projectId = f.project.id;
  const task = f.store.createTask('delete index.js', null, {
    dotId: f.dot.id,
    threadId: 'developer-thread',
    context: '',
  });
  f.store.claim();
  const responses = [
    toolCall('project_delete_file', {
      projectId,
      path: 'index.js',
      expectedHash: digest('export const answer = 1;\n'),
    }),
  ];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    const response = responses.shift();
    if (!response) throw Error('model interrupted');
    return response;
  });
  const agent = () =>
    new DotAgent(f.store, f.workspace, f.config, f.dot.id, false, f.registry);
  await lastValueFrom(agent().run(input()).pipe(toArray()));
  const run = f.workspace.runs.byTask(task.id)!;
  expect(run.status).toBe('waiting_approval');
  expect(f.store.task(task.id)?.phase).toBe('waiting_approval');
  f.registry.accept(run.waitingApprovalId!);
  await f.registry.runApproved(run.waitingApprovalId!);
  await new AgentRunner(
    f.workspace,
    f.store,
    f.registry,
    async () => {},
  ).tick();
  expect(f.store.claim()?.id).toBe(task.id);
  responses.push(
    completion({ role: 'assistant', content: 'File deleted after approval.' }),
  );
  await lastValueFrom(agent().run(input()).pipe(toArray()));
  expect(f.workspace.runs.byTask(task.id)?.id).toBe(run.id);
  expect(f.workspace.runs.get(run.id)?.status).toBe('completed');
  expect(existsSync(join(f.root, 'index.js'))).toBe(false);
});
it.runIf(process.env.RUN_DEVELOPER_SANDBOX === '1')(
  'REAL Git shows branch/status/diff and excludes sensitive files without commits or push',
  async () => {
    const f = fixture(),
      projectId = f.project.id;
    execFileSync('git', ['init', '--initial-branch=main', f.root]);
    writeFileSync(
      join(f.root, '.env'),
      'PRIVATE_VALUE=never-expose-original-value\n',
    );
    execFileSync('git', ['-C', f.root, 'add', 'index.js', '.env']);
    writeFileSync(join(f.root, 'index.js'), 'export const answer = 42;\n');
    const status = (await f.service.action(
      f.dot.id,
      'project_git',
      { projectId, action: 'status' },
      f.context.signal,
      f.context.check,
    )) as { exitCode: number; stdout: string };
    expect(status.exitCode).toBe(0);
    expect(status.stdout).toContain('main');
    expect(status.stdout).toContain('index.js');
    const diff = (await f.service.action(
      f.dot.id,
      'project_git',
      { projectId, action: 'diff' },
      f.context.signal,
      f.context.check,
    )) as { exitCode: number; stdout: string };
    expect(diff.exitCode).toBe(0);
    expect(diff.stdout).toContain('+export const answer = 42;');
    expect(diff.stdout).not.toContain('never-expose-original-value');
  },
  60000,
);
it.runIf(process.env.RUN_DEVELOPER_SANDBOX === '1')(
  'REAL approved npm install ignores lifecycle scripts and same-run tests execute again after dependency-cache revision',
  async () => {
    const f = fixture(),
      projectId = f.project.id;
    writeFileSync(
      join(f.root, 'package.json'),
      JSON.stringify({
        scripts: {
          test: 'node verify.cjs',
          postinstall:
            "node -e \"require('fs').writeFileSync('lifecycle-ran','bad')\"",
        },
      }),
    );
    mkdirSync(join(f.root, 'dependency'));
    writeFileSync(
      join(f.root, 'dependency', 'package.json'),
      JSON.stringify({
        name: 'fixture-helper',
        version: '1.0.0',
        main: 'index.cjs',
      }),
    );
    writeFileSync(
      join(f.root, 'dependency', 'index.cjs'),
      'module.exports = 42;',
    );
    writeFileSync(
      join(f.root, 'verify.cjs'),
      "if (require('fs').existsSync('lifecycle-ran') || require('fixture-helper') !== 42) process.exit(1); console.log('passed');",
    );
    const responses = [
      toolCall(
        'project_run_command',
        { projectId, argv: ['npm', 'test'] },
        'before-install',
      ),
      toolCall(
        'project_run_command',
        {
          projectId,
          argv: ['npm', 'install', '--install-links', './dependency'],
        },
        'install',
      ),
    ];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      const next = responses.shift();
      if (!next) throw Error('fixture stopped');
      return next;
    });
    const agent = () =>
      new DotAgent(f.store, f.workspace, f.config, f.dot.id, false, f.registry);
    await lastValueFrom(agent().run(input()).pipe(toArray()));
    const run = f.workspace.runs.list()[0];
    expect(run.status).toBe('waiting_approval');
    f.registry.accept(run.waitingApprovalId!);
    await f.registry.runApproved(run.waitingApprovalId!);
    await new AgentRunner(
      f.workspace,
      f.store,
      f.registry,
      async () => {},
    ).tick();
    responses.push(
      toolCall(
        'project_run_command',
        { projectId, argv: ['npm', 'test'] },
        'after-install',
      ),
      completion({
        role: 'assistant',
        content: 'Installed in sandbox; lifecycle skipped; tests passed.',
      }),
    );
    await lastValueFrom(agent().run(input()).pipe(toArray()));
    expect(f.workspace.runs.get(run.id)?.status).toBe('completed');
    expect(
      f.workspace.runs
        .steps(run.id)
        .filter((step) => step.tool === 'project_run_command'),
    ).toHaveLength(3);
    expect(existsSync(join(f.root, 'lifecycle-ran'))).toBe(false);
    expect(existsSync(join(f.root, 'package-lock.json'))).toBe(false);
    const afterInstall = f.workspace.runs.outputs(run.id).get('after-install');
    expect(afterInstall, JSON.stringify(afterInstall)).toMatchObject({
      exitCode: 0,
    });
  },
  120000,
);
it.runIf(process.env.RUN_DEVELOPER_SANDBOX === '1')(
  'REAL restart recovery stops a persisted orphan sandbox and leaves original project untouched',
  async () => {
    const f = fixture(),
      id = 'tkila-project-' + randomBytes(12).toString('hex');
    const directory = mkdtempSync(join(tmpdir(), 'tkila-project-'));
    const { realpathSync } = await import('node:fs');
    f.workspace.projects.sandbox(
      id,
      f.dot.id,
      f.project.id,
      realpathSync(directory),
    );
    execFileSync('docker', [
      'run',
      '-d',
      '--rm',
      '--pull=never',
      '--name',
      id,
      '--network',
      'none',
      '--read-only',
      'node:24',
      'node',
      '-e',
      'setInterval(() => {}, 1000)',
    ]);
    const recovered = new WorkspaceStore(f.file, 'owner');
    try {
      const service = new DeveloperService(recovered);
      expect(() =>
        service.authorize(f.dot.id, 'project_read_file', {
          projectId: f.project.id,
          path: 'index.js',
        }),
      ).toThrow('recovery');
      await service.recover();
      expect(recovered.projects.sandboxes()).toHaveLength(0);
      expect(existsSync(directory)).toBe(false);
      expect(() =>
        execFileSync('docker', ['inspect', id], { stdio: 'pipe' }),
      ).toThrow();
      expect(readFileSync(join(f.root, 'index.js'), 'utf8')).toBe(
        'export const answer = 1;\n',
      );
    } finally {
      recovered.close();
    }
  },
  60000,
);

it.each([
  [
    'typescript',
    "import type { ReactNode } from 'react';\nexport type Task = {\n text: string;\n};\n",
  ],
  [
    'jsx',
    'export const View = () => (\n  <div title="hello">\n    Hola México 🥑\n  </div>\n);\n',
  ],
  [
    'escapes',
    String.raw`export const single = '\n';
export const double = "\\n";
export const quote = "it's fine";
export const regex = /\n/;
`,
  ],
  ['templates', 'export const text = `first\nsecond ${"世界"} \\n \\` end`;\n'],
  ['unicode', 'export const café = "México 世界 🥑";\r\n'],
])(
  'developer JSON tool boundary preserves %s bytes on create and edit',
  async (_, content) => {
    const f = fixture();
    const args = JSON.parse(
      JSON.stringify({
        projectId: f.project.id,
        path: 'multiline.tsx',
        content,
      }),
    );
    const { developerTools } = await import('../src/server/developer/tools');
    const tools = developerTools(f.registry, f.context);
    await tools.find((tool) => tool.name === 'project_create_file')!.execute!(
      args,
    );
    expect(readFileSync(join(f.root, args.path))).toEqual(Buffer.from(content));
    const edited = content + '\n// edited 🥑\n';
    await tools.find((tool) => tool.name === 'project_edit_file')!.execute!(
      JSON.parse(
        JSON.stringify({
          ...args,
          expectedHash: digest(content),
          content: edited,
        }),
      ),
    );
    expect(readFileSync(join(f.root, args.path))).toEqual(Buffer.from(edited));
  },
);

it('rejects double-escaped import content before creating or truncating files', async () => {
  const f = fixture();
  const content = String.raw`import React from 'react'\nimport './App.css'\n`;
  for (const name of ['project_create_file', 'project_edit_file'] as const) {
    await expect(
      f.service.action(
        f.dot.id,
        name,
        {
          projectId: f.project.id,
          path: name === 'project_create_file' ? 'new.tsx' : 'index.js',
          content,
          ...(name === 'project_edit_file'
            ? { expectedHash: digest('export const answer = 1;\n') }
            : {}),
        },
        f.context.signal,
        f.context.check,
      ),
    ).rejects.toThrow('double-escaped');
  }
  expect(existsSync(join(f.root, 'new.tsx'))).toBe(false);
  expect(readFileSync(join(f.root, 'index.js'), 'utf8')).toBe(
    'export const answer = 1;\n',
  );
});

it('LOCAL_AUTHORIZED executes real npm scripts with cwd, stdout, stderr and nonzero exit evidence', async () => {
  const f = fixture();
  const project = f.workspace.projects.authorize(f.dot.id, {
    name: 'Fixture',
    rootPath: f.root,
    executionMode: 'LOCAL_AUTHORIZED',
  });
  writeFileSync(
    join(f.root, 'package.json'),
    JSON.stringify({
      scripts: { lint: 'node check.cjs', build: 'node fail.cjs' },
    }),
  );
  writeFileSync(
    join(f.root, 'check.cjs'),
    'console.log(process.cwd()); console.error("real stderr");',
  );
  writeFileSync(
    join(f.root, 'fail.cjs'),
    'console.error("build failure"); process.exit(7);',
  );
  const lint = await f.service.action(
    f.dot.id,
    'project_run_command',
    { projectId: project.id, argv: ['npm', 'run', 'lint'] },
    f.context.signal,
    f.context.check,
  );
  expect(lint).toMatchObject({
    exitCode: 0,
    isolated: false,
    executionMode: 'LOCAL_AUTHORIZED',
  });
  expect(lint).toHaveProperty('stdout', expect.stringContaining(f.root));
  expect(lint).toHaveProperty('stderr', expect.stringContaining('real stderr'));
  expect(
    await f.service.action(
      f.dot.id,
      'project_run_command',
      { projectId: project.id, argv: ['npm', 'run', 'build'] },
      f.context.signal,
      f.context.check,
    ),
  ).toMatchObject({
    exitCode: 7,
    stderr: expect.stringContaining('build failure'),
  });
});

it('the streamed model arguments reach the writer without pre-escaping or double decoding', async () => {
  const f = fixture();
  const content =
    "import React from 'react';\nexport const text = `México\n世界`;\nexport const escaped = '\\n';\nexport const view = <div title=\"hello\">{text}</div>;\n";
  const responses = [
    toolCall('project_create_file', {
      projectId: f.project.id,
      path: 'streamed.tsx',
      content,
    }),
    completion({ role: 'assistant', content: 'Created.' }, 'stop'),
  ];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    responses.shift()!,
  );
  await lastValueFrom(
    new DotAgent(f.store, f.workspace, f.config, f.dot.id, false, f.registry)
      .run(input())
      .pipe(toArray()),
  );
  expect(readFileSync(join(f.root, 'streamed.tsx'))).toEqual(
    Buffer.from(content),
  );
});

it('preserves legitimate single-line escape strings and plain-text documents exactly', async () => {
  const f = fixture();
  for (const [path, content] of [
    [
      'single.ts',
      String.raw`export const text = '\n'; export const double = "\\n"; export const template = \`hello\nworld\`;`,
    ],
    [
      'notes.txt',
      String.raw`import React from 'react'\nThis is a documented example`,
    ],
  ]) {
    await f.service.action(
      f.dot.id,
      'project_create_file',
      { projectId: f.project.id, path, content },
      f.context.signal,
      f.context.check,
    );
    expect(readFileSync(join(f.root, path), 'utf8')).toBe(content);
  }
});

it('rejects double-escaped stylesheet content before write', async () => {
  const f = fixture();
  await expect(
    f.service.action(
      f.dot.id,
      'project_create_file',
      {
        projectId: f.project.id,
        path: 'bad.css',
        content: String.raw`.app {\n  color: red;\n}\n`,
      },
      f.context.signal,
      f.context.check,
    ),
  ).rejects.toThrow('double-escaped');
  expect(existsSync(join(f.root, 'bad.css'))).toBe(false);
});

it('local commands cancel their npm script process group and retain real output', async () => {
  const { LocalProjectRunner } =
    await import('../src/server/developer/local-project-runner');
  const f = fixture();
  writeFileSync(
    join(f.root, 'package.json'),
    JSON.stringify({ scripts: { test: 'node slow.cjs' } }),
  );
  writeFileSync(
    join(f.root, 'slow.cjs'),
    'console.log("started"); setInterval(() => {}, 1000);',
  );
  const result = await new LocalProjectRunner().run(
    f.root,
    ['npm', 'test'],
    AbortSignal.timeout(3000),
  );
  expect(result.exitCode).toBe(-1);
  expect(result.stdout).toContain('started');
});

async function contractTools(f: ReturnType<typeof fixture>) {
  const { developerTools } = await import('../src/server/developer/tools');
  const tools = developerTools(f.registry, f.context);
  return async (name: string, args: unknown) =>
    tools.find((tool) => tool.name === name)!.execute!(
      JSON.parse(JSON.stringify(args)),
    ) as Promise<Record<string, unknown>>;
}

it('READ -> VERSION -> EDIT -> stale version -> READ -> EDIT preserves optimistic concurrency', async () => {
  const f = fixture();
  const execute = await contractTools(f);
  const route = { projectId: f.project.id, path: 'index.js' };
  const read = await execute('project_read_file', route);
  expect(read.hash).toMatch(/^[a-f0-9]{64}$/);
  expect(read.expectedHash).toBe(read.hash);
  const next = 'export const answer = 2;\n';
  expect(
    await execute('project_edit_file', {
      ...route,
      expectedHash: read.hash,
      content: next,
    }),
  ).toMatchObject({ status: 'completed', hash: digest(next) });
  expect(
    await execute('project_edit_file', {
      ...route,
      expectedHash: read.hash,
      content: 'STALE',
    }),
  ).toMatchObject({
    code: 'FILE_VERSION_MISMATCH',
    recoverable: true,
    executed: false,
    suggestedAction: 'project_read_file',
  });
  expect(readFileSync(join(f.root, route.path), 'utf8')).toBe(next);
  const reread = await execute('project_read_file', route);
  expect(
    await execute('project_edit_file', {
      ...route,
      expectedHash: reread.hash,
      edits: [
        {
          oldLines: ['export const answer = 2;'],
          newLines: ['export const answer = 3;'],
        },
      ],
    }),
  ).toMatchObject({
    status: 'completed',
    hash: digest('export const answer = 3;\n'),
  });
});

it.each([undefined, null, '', '123456789012345', 'x'.repeat(64)])(
  'invalid or missing version %s returns FILE_VERSION_REQUIRED without writing',
  async (expectedHash) => {
    const f = fixture();
    const execute = await contractTools(f);
    expect(
      await execute('project_edit_file', {
        projectId: f.project.id,
        path: 'index.js',
        expectedHash,
        content: 'should not write',
      }),
    ).toMatchObject({
      code: 'FILE_VERSION_REQUIRED',
      recoverable: true,
      executed: false,
      suggestedAction: 'project_read_file',
    });
    expect(readFileSync(join(f.root, 'index.js'), 'utf8')).toBe(
      'export const answer = 1;\n',
    );
  },
);

it('a shortened hash and omitted content reproduce the real malformed call as recoverable errors', async () => {
  const f = fixture();
  const execute = await contractTools(f);
  const route = { projectId: f.project.id, path: 'index.js' };
  expect(
    await execute('project_edit_file', {
      ...route,
      expectedHash: '123456789012345',
    }),
  ).toMatchObject({ code: 'FILE_VERSION_REQUIRED', recoverable: true });
  expect(
    await execute('project_edit_file', {
      ...route,
      expectedHash: digest('export const answer = 1;\n'),
    }),
  ).toMatchObject({ code: 'FILE_CONTENT_REQUIRED', recoverable: true });
});

it('small edits fail atomically on a missing or ambiguous target', async () => {
  const f = fixture();
  const execute = await contractTools(f);
  const route = { projectId: f.project.id, path: 'index.js' };
  const content = 'const a = 1;\nconst a = 1;\n';
  await execute('project_edit_file', {
    ...route,
    expectedHash: digest('export const answer = 1;\n'),
    content,
  });
  expect(
    await execute('project_edit_file', {
      ...route,
      expectedHash: digest(content),
      edits: [{ oldLines: ['const a = 1;'], newLines: ['const b = 2;'] }],
    }),
  ).toMatchObject({
    code: 'EDIT_TARGET_AMBIGUOUS',
    executed: false,
    recoverable: true,
  });
  expect(
    await execute('project_edit_file', {
      ...route,
      expectedHash: digest(content),
      edits: [
        {
          oldLines: ['const a = 1;', 'const a = 1;'],
          newLines: ['first edit'],
        },
        { oldLines: ['missing'], newLines: ['oops'] },
      ],
    }),
  ).toMatchObject({ code: 'EDIT_TARGET_NOT_FOUND', executed: false });
  expect(readFileSync(join(f.root, route.path), 'utf8')).toBe(content);
});

it('line arrays preserve multiline TSX, JSX, templates, quotes, backticks, Unicode and intentional escapes', async () => {
  const f = fixture();
  const execute = await contractTools(f);
  const content =
    'import React from \'react\';\nexport const View = () => (\n  <div title="México 世界 🥑">hello</div>\n);\nexport const template = `first\nsecond \\` end`;\nexport const escaped = \'\\n\';\nexport const double = "\\\\n";\n';
  const route = { projectId: f.project.id, path: 'array.tsx' };
  expect(
    await execute('project_create_file', {
      ...route,
      contentLines: content.split('\n'),
    }),
  ).toMatchObject({ status: 'completed' });
  const read = await execute('project_read_file', route);
  expect(readFileSync(join(f.root, route.path))).toEqual(Buffer.from(content));
  expect(
    await execute('project_edit_file', {
      ...route,
      expectedHash: read.hash,
      edits: [
        {
          oldLines: ['  <div title="México 世界 🥑">hello</div>'],
          newLines: [
            '  <section title="México 世界 🥑">',
            "    {'\\n'}",
            '  </section>',
          ],
        },
      ],
    }),
  ).toMatchObject({ status: 'completed' });
  const updated = readFileSync(join(f.root, route.path), 'utf8');
  expect(updated).toContain("export const escaped = '\\n';");
  expect(updated).toContain("    {'\\n'}\n");
  expect(updated).toContain('export const template = `first\nsecond \\` end`;');
});

it('DotAgent corrects recoverable calls in one bounded loop instead of abandoning or replaying errors', async () => {
  const f = fixture();
  const route = { projectId: f.project.id, path: 'index.js' };
  const before = 'export const answer = 1;\n';
  const fixed = "import React from 'react';\nexport const text = '\\n';\n";
  const responses = [
    toolCall(
      'project_edit_file',
      { ...route, content: fixed },
      'missing-version',
    ),
    toolCall('project_read_file', route, 'read-version'),
    toolCall(
      'project_edit_file',
      {
        ...route,
        expectedHash: digest(before),
        content: String.raw`import React from 'react';\nexport const text = '\\n';\n`,
      },
      'escaped-content',
    ),
    toolCall(
      'project_edit_file',
      {
        ...route,
        expectedHash: digest(before),
        contentLines: fixed.split('\n'),
      },
      'retry-array',
    ),
    toolCall(
      'project_edit_file',
      { ...route, expectedHash: digest(before), content: 'stale' },
      'stale-version',
    ),
    toolCall('project_read_file', route, 'reread-version'),
    toolCall(
      'project_edit_file',
      {
        ...route,
        expectedHash: digest(fixed),
        edits: [
          {
            oldLines: ["export const text = '\\n';"],
            newLines: [
              "export const text = '\\n';",
              "export const unicode = '世界';",
            ],
          },
        ],
      },
      'retry-edit',
    ),
    completion(
      { role: 'assistant', content: 'Completed with current version.' },
      'stop',
    ),
  ];
  const seen: unknown[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    seen.push(
      ...body.messages
        .filter((m: { role: string }) => m.role === 'tool')
        .map((m: { content: string }) => JSON.parse(m.content)),
    );
    const response = responses.shift();
    if (!response) throw Error('Unexpected model continuation');
    return response;
  });
  await lastValueFrom(
    new DotAgent(f.store, f.workspace, f.config, f.dot.id, false, f.registry)
      .run(input())
      .pipe(toArray()),
  );
  for (const code of [
    'FILE_VERSION_REQUIRED',
    'DOUBLE_ESCAPED_CONTENT',
    'FILE_VERSION_MISMATCH',
  ])
    expect(seen).toContainEqual(
      expect.objectContaining({ code, recoverable: true, executed: false }),
    );
  const run = f.workspace.runs.list()[0];
  expect(run.status).toBe('completed');
  expect(run.toolCount).toBe(7);
  expect(run.iterationCount).toBeLessThanOrEqual(
    f.workspace.runs.limits.maxIterations,
  );
  expect(
    f.workspace.runs
      .steps(run.id)
      .filter((step) => step.status === 'recoverable_error'),
  ).toHaveLength(3);
  expect(readFileSync(join(f.root, route.path), 'utf8')).toBe(
    fixed + "export const unicode = '世界';\n",
  );
});

it('development diagnostics expose only counts and prove single JSON decoding', async () => {
  const { contentMetrics, traceDeveloperArguments } =
    await import('../src/server/developer/diagnostics');
  const value = {
    content:
      "export const secret = 'private-value';\nexport const escaped = '\\n';\n",
    expectedHash: 'a'.repeat(64),
  };
  expect(contentMetrics(value)).toMatchObject({
    realNewlineCount: 2,
    literalBackslashNCount: 1,
    expectedHashLength: 64,
  });
  vi.stubEnv('DEV_TOOL_DIAGNOSTICS', '1');
  const log = vi.spyOn(console, 'info').mockImplementation(() => {});
  traceDeveloperArguments(
    'model_decoded',
    JSON.parse(JSON.stringify(value)),
    JSON.stringify(value),
  );
  const output = String(log.mock.calls[0][1]);
  expect(JSON.parse(output)).toMatchObject({
    decodedContentUnchanged: true,
    jsonParseComplete: true,
    realNewlineCount: 2,
    literalBackslashNCount: 1,
  });
  expect(output).not.toContain('private-value');
  expect(output).not.toContain('a'.repeat(64));
  vi.unstubAllEnvs();
});

it('provider diagnostics preserve response bytes and distinguish model pre-escaping before runtime parsing', async () => {
  const { developerDiagnosticFetch } =
    await import('../src/server/developer/diagnostics');
  vi.stubEnv('DEV_TOOL_DIAGNOSTICS', '1');
  const log = vi.spyOn(console, 'info').mockImplementation(() => {});
  const content = "import React from 'react';\nexport const escaped = '\\n';\n";
  const response = toolCall('project_edit_file', {
    projectId: 'safe-id',
    path: 'App.tsx',
    expectedHash: 'a'.repeat(64),
    content,
  });
  const original = await response.clone().text();
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(response);
  const observed = await developerDiagnosticFetch()!('https://fixture.invalid');
  expect(await observed.text()).toBe(original);
  const entries = log.mock.calls.map((call) => JSON.parse(String(call[1])));
  expect(entries).toContainEqual(
    expect.objectContaining({
      stage: 'provider_arguments',
      jsonParseComplete: true,
      realNewlineCount: 2,
      literalBackslashNCount: 1,
    }),
  );
  expect(entries).toContainEqual(
    expect.objectContaining({ stage: 'provider_finish', reason: 'tool_calls' }),
  );
  expect(JSON.stringify(entries)).not.toContain(content);
  vi.unstubAllEnvs();
});

it('invalid edit versions are recoverable before approval creation and cannot bypass a denied project', async () => {
  const f = fixture();
  const execute = await contractTools(f);
  f.workspace.projects.policy(f.dot.id, f.project.id, {
    ...defaultProjectPolicies,
    edit: 'APPROVAL_REQUIRED',
  });
  const args = {
    projectId: f.project.id,
    path: 'index.js',
    contentLines: ['replacement'],
  };
  expect(await execute('project_edit_file', args)).toMatchObject({
    code: 'FILE_VERSION_REQUIRED',
    recoverable: true,
  });
  expect(f.registry.listRequests(f.dot.id)).toHaveLength(0);
  f.workspace.projects.policy(f.dot.id, f.project.id, {
    ...defaultProjectPolicies,
    edit: 'DENY',
  });
  const denied = await execute('project_edit_file', args);
  expect(denied).toMatchObject({ status: 'blocked', executed: false });
  expect(denied.recoverable).toBeUndefined();
});

it('read line arrays support CRLF block editing and exact whole-line targets', async () => {
  const f = fixture();
  const execute = await contractTools(f);
  const route = { projectId: f.project.id, path: 'crlf.ts' };
  const content =
    'export const a = "世界";\r\nexport const escaped = "\\n";\r\n';
  await execute('project_create_file', { ...route, content });
  const read = await execute('project_read_file', route);
  expect(read.contentLines).toEqual([
    'export const a = "世界";',
    'export const escaped = "\\n";',
    '',
  ]);
  expect(read.lineEnding).toBe('CRLF');
  expect(
    await execute('project_edit_file', {
      ...route,
      expectedHash: read.hash,
      edits: [
        { oldLines: ['export const a'], newLines: ['bad partial match'] },
      ],
    }),
  ).toMatchObject({ code: 'EDIT_TARGET_NOT_FOUND', executed: false });
  expect(
    await execute('project_edit_file', {
      ...route,
      expectedHash: read.hash,
      edits: [
        {
          oldLines: (read.contentLines as string[]).slice(0, 1),
          newLines: ['export const a = "México";'],
        },
      ],
    }),
  ).toMatchObject({ status: 'completed' });
  expect(readFileSync(join(f.root, route.path), 'utf8')).toBe(
    content.replace('世界', 'México'),
  );
});

it.each(['tools', 'iterations'] as const)(
  'recoverable retries respect the %s budget even when identical arguments repeat',
  async (budget) => {
    const f = fixture();
    if (budget === 'tools') f.workspace.runs.limits.maxToolCalls = 2;
    else f.workspace.runs.limits.maxIterations = 2;
    let count = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      toolCall(
        'project_edit_file',
        {
          projectId: f.project.id,
          path: 'index.js',
          contentLines: ['never write without version'],
        },
        `retry-${++count}`,
      ),
    );
    await lastValueFrom(
      new DotAgent(f.store, f.workspace, f.config, f.dot.id, false, f.registry)
        .run(input())
        .pipe(toArray()),
    ).catch(() => {});
    const run = f.workspace.runs.list()[0];
    expect(run.status).toBe('failed');
    expect(run.toolCount).toBe(2);
    if (budget === 'iterations') expect(run.iterationCount).toBe(2);
    expect(readFileSync(join(f.root, 'index.js'), 'utf8')).toBe(
      'export const answer = 1;\n',
    );
  },
);

it('null placeholders for unused payload alternatives do not block a valid structured edit', async () => {
  const f = fixture();
  const execute = await contractTools(f);
  const route = { projectId: f.project.id, path: 'index.js' };
  const read = await execute('project_read_file', route);
  const result = await execute('project_edit_file', {
    ...route,
    expectedHash: read.hash,
    content: null,
    contentLines: null,
    edits: [
      {
        oldLines: ['export const answer = 1;'],
        newLines: ['export const answer = 2;'],
      },
    ],
  });
  expect(result).toMatchObject({ status: 'completed' });
  expect(readFileSync(join(f.root, route.path), 'utf8')).toBe(
    'export const answer = 2;\n',
  );
});
