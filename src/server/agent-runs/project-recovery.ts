import { createHash } from 'node:crypto';
import type { AgentRun } from '../../shared/agent-runs.js';
import type { DeveloperTool } from '../../shared/developer.js';
import { editContent } from '../developer/contract.js';
import type { DeveloperService } from '../developer/service.js';
import type { WorkspaceStore } from '../workspace.js';
const hash = (content: string) =>
  createHash('sha256').update(content).digest('hex');
/** Read-only reconciliation. Never invokes a write or command executor. */
export async function reconcileProjectWrite(
  workspace: WorkspaceStore,
  service: DeveloperService,
  run: AgentRun,
  pending: { tool: string; args?: Record<string, unknown> },
) {
  if (
    !['project_edit_file', 'project_create_file'].includes(pending.tool) ||
    !pending.args
  )
    throw Error('reconciliation_required');
  const input = pending.args;
  const check = () => {
    if (workspace.runs.get(run.id)?.status !== 'recovery_required')
      throw Error('run_stopped');
    service.authorize(
      run.dotId,
      pending.tool as DeveloperTool,
      input,
      !!run.routineId,
      false,
    );
  };
  check();
  let previous = '';
  if (pending.tool === 'project_edit_file') {
    const evidence = [...workspace.runs.outputs(run.id).values()].find(
      (value) => {
        const read = value as {
          projectId?: string;
          path?: string;
          hash?: string;
          content?: string;
        };
        return (
          read?.projectId === input.projectId &&
          read.path === input.path &&
          read.hash === input.expectedHash &&
          typeof read.content === 'string'
        );
      },
    ) as { content: string } | undefined;
    if (!evidence || hash(evidence.content) !== input.expectedHash)
      throw Error('reconciliation_required');
    previous = evidence.content;
  }
  const desired = editContent(previous, input);
  const current = (await service.action(
    run.dotId,
    'project_read_file',
    { projectId: input.projectId, path: input.path },
    new AbortController().signal,
    check,
  )) as { hash?: string };
  check();
  if (current.hash !== hash(desired)) throw Error('reconciliation_required');
  return {
    status: 'completed',
    path: input.path,
    hash: current.hash,
    reconciled: true,
    evidence:
      'Current authorized file matches the intended post-write SHA-256; no write was repeated.',
  };
}
