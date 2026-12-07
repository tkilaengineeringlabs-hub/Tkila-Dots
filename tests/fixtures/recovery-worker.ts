/** Real abrupt process death at journal/checkpoint boundaries; no model network. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Store } from '../../src/server/store.js';
import { WorkspaceStore } from '../../src/server/workspace.js';
import { Platform } from '../../src/server/platform.js';
import { toolEffect } from '../../src/shared/tool-policy.js';
const [directory, mode] = process.argv.slice(2);
const root = join(directory, 'project');
mkdirSync(root);
writeFileSync(join(root, 'App.tsx'), 'export const count = 0;\n');
writeFileSync(
  join(root, 'package.json'),
  JSON.stringify({ scripts: { lint: 'node check.cjs' } }),
);
writeFileSync(
  join(root, 'check.cjs'),
  "require('node:fs').appendFileSync('command-count.txt', 'executed\\n'); console.log('actual validation');",
);
const file = join(directory, 'workspace.sqlite');
const store = new Store(file),
  workspace = new WorkspaceStore(file, 'owner'),
  dot = workspace.dots()[0];
workspace.capabilities.save(dot.id, {
  skills: ['programming'],
  tools: [],
  approvalTools: [],
});
workspace.bindThread('thread', dot.id, 'Recover real work', true);
const project = workspace.projects.authorize(dot.id, {
  name: 'Recovery fixture',
  rootPath: root,
  executionMode: 'LOCAL_AUTHORIZED',
  ...(mode.startsWith('approval')
    ? {
        policies: {
          read: 'AUTO',
          search: 'AUTO',
          create: 'AUTO',
          edit: 'APPROVAL_REQUIRED',
          delete: 'APPROVAL_REQUIRED',
          test: 'AUTO',
          lint: 'AUTO',
          typecheck: 'AUTO',
          build: 'AUTO',
          install: 'APPROVAL_REQUIRED',
          command: 'APPROVAL_REQUIRED',
          git: 'AUTO',
        },
      }
    : {}),
});
const platform = new Platform(store, workspace, {
  baseUrl: '',
  runtimeUrl: '',
  voiceName: 'marin',
  slackUsers: [],
  connectorEncryptionKey: process.env.RECOVERY_FIXTURE_KEY,
});
let task;
if (mode === 'routine') {
  const routine = store.routines.save(dot.id, {
    name: 'Recovery routine',
    objective: 'Preserve write',
    context: '',
    timezone: 'UTC',
    schedule: {
      kind: 'daily',
      time: '09:00',
      startDate: '2026-10-10',
      everyDays: 1,
      weekdays: [],
    },
  });
  const occurrence = store.routines.claim(
    Date.now(),
    store.routines.reserveManual(routine.id),
  )!;
  task = store.routines.dispatch(occurrence, 'thread')!;
} else
  task = store.createTask('Preserve write and finish', null, {
    dotId: dot.id,
    threadId: 'thread',
    context: '',
  });
const run = platform.ensureTaskRun(task)!;
const claim = store.claim()!;
workspace.runs.start(run.id);
workspace.runs.save(run.id, [{ role: 'user', content: task.prompt }]);
workspace.runs.iterate(run.id);
const signal = new AbortController().signal;
let approvalId: string | undefined;
async function tool(
  id: string,
  name: string,
  args: unknown,
  uncertain = false,
) {
  workspace.runs.reserve(
    run.id,
    workspace.runs.messages(run.id)!,
    {
      id,
      type: 'function',
      function: { name, arguments: JSON.stringify(args) },
    },
    args,
    toolEffect(name),
  );
  const result = await platform.developer.action(
    dot.id,
    name as 'project_read_file',
    args,
    signal,
    () => {},
  );
  if (!uncertain) workspace.runs.result(run.id, id, result, true);
  return result as { hash: string };
}
if (!['running', 'waiting_tool'].includes(mode)) {
  const read = await tool('read', 'project_read_file', {
    projectId: project.id,
    path: 'App.tsx',
  });
  if (!['read', 'command', 'uncertain_command'].includes(mode)) {
    const args = {
      projectId: project.id,
      path: 'App.tsx',
      expectedHash: read.hash,
      contentLines: ['export const count = 1;', ''],
    };
    if (mode.startsWith('approval')) {
      workspace.runs.reserve(
        run.id,
        workspace.runs.messages(run.id)!,
        {
          id: 'write',
          type: 'function',
          function: {
            name: 'project_edit_file',
            arguments: JSON.stringify(args),
          },
        },
        args,
        'write',
      );
      // Hold the second persistence boundary to simulate death after proposal
      // commit but before the original Task lease is paused.
      if (mode === 'approval_task_gap') store.waitForApproval = () => false;
      const result = (await platform.connectors.executeDeveloper(
        'project_edit_file',
        args,
        {
          dotId: dot.id,
          requestId: run.id,
          threadId: 'thread',
          claim,
          signal,
          check: () => {},
        },
      )) as { approvalId: string };
      approvalId = result.approvalId;
      if (!['approval_gap', 'approval_task_gap'].includes(mode))
        workspace.runs.result(run.id, 'write', result, true);
    } else
      await tool(
        'write',
        'project_edit_file',
        args,
        mode === 'uncertain_write',
      );
  }
  if (mode === 'command' || mode === 'uncertain_command')
    await tool(
      'command',
      'project_run_command',
      { projectId: project.id, argv: ['npm', 'run', 'lint'] },
      mode === 'uncertain_command',
    );
}
if (mode === 'waiting_tool') workspace.runs.set(run.id, 'waiting_tool');
writeFileSync(
  join(directory, 'marker.json'),
  JSON.stringify({
    runId: run.id,
    taskId: task.id,
    dotId: dot.id,
    projectId: project.id,
    approvalId,
    steps: workspace.runs.steps(run.id),
  }),
);
process.kill(process.pid, 'SIGKILL');
