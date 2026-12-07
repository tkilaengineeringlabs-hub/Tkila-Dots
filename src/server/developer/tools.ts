import { defineTool } from '@copilotkit/runtime/v2';
import { developerInputs, type DeveloperTool } from '../../shared/developer.js';
import type { ConnectorRegistry } from '../connectors/registry.js';
import { DeveloperContractError } from './contract.js';
import { traceDeveloperArguments } from './diagnostics.js';
import type { Claim } from '../store.js';
const commonDescription =
  'Only listed authorized project IDs are valid. Paths are relative; symlinks and sensitive-file writes are denied. Stop on waiting_approval.';
const descriptions: Record<DeveloperTool, string> = {
  project_read_file:
    'Read the current file version before every edit. Returns projectId, path, content, contentLines (one logical source line per element), hash and an expectedHash alias. Copy this exact 64-character SHA-256 hash into project_edit_file.expectedHash for this SAME projectId/path. Never invent, calculate, shorten or reuse a stale hash. Protected files return configuration names only.',
  project_edit_file:
    'Mandatory flow: project_read_file -> copy exact returned hash to expectedHash -> edit -> new hash. Prefer edits:[{oldLines:[exact unique block copied from read.contentLines],newLines:[replacement lines]}]. Each element is one source line; backend inserts real separators. All replacements must match exactly once and apply atomically under the version check. Exactly one payload: edits OR contentLines OR content. Avoid resending large TSX files. Never pre-escape source or JSON.stringify content. Preserve legitimate backslashes, quotes and backticks. Recoverable errors mean fix and RETRY in this same loop: FILE_VERSION_REQUIRED -> read then retry; FILE_VERSION_MISMATCH -> re-read, recompute edits, retry with new hash; DOUBLE_ESCAPED_CONTENT -> use line arrays without globally unescaping strings; EDIT_TARGET_NOT_FOUND/AMBIGUOUS -> read and select a unique exact block. Do not abandon or claim completion after recoverable:true. After successful edits run real lint/build and inspect their exitCodes.',
  project_create_file:
    'Create a new file without overwriting an existing file. Supply exactly one of contentLines (preferred, one logical source line per element) or exact decoded content. Backend inserts real LF separators for contentLines; a final empty element gives a trailing LF. Never pre-escape or JSON.stringify content; preserve intentional source escapes. DOUBLE_ESCAPED_CONTENT is recoverable: retry with line arrays.',
  project_delete_file:
    'Read this file first and copy its exact returned hash into expectedHash. Deletes only if the version still matches. Follow the owner approval policy.',
  project_list_files: 'List files in an authorized project directory.',
  project_search:
    'Search source text in an authorized project; results include paths and line numbers.',
  project_run_command:
    'Accepts argv, never shell text: npm test, npm run test/lint/typecheck/build, npm install/ci. Returns real exitCode, stdout and stderr. LOCAL_AUTHORIZED runs in the actual authorized local directory without Docker; DOCKER_SANDBOX runs in an isolated sanitized copy. Inspect nonzero exits and fix the code before retrying; they are not success.',
  project_git:
    'Read-only Git: status, diff, log. No commit, push or external writes.',
};
export function developerTools(
  registry: ConnectorRegistry,
  context: {
    dotId: string;
    requestId: string;
    threadId: string;
    claim?: Claim;
    signal: AbortSignal;
    check: () => void;
  },
) {
  return Object.entries(developerInputs).map(([name, parameters]) =>
    defineTool({
      name,
      description: `${descriptions[name as DeveloperTool]} ${commonDescription}`,
      parameters,
      execute: async (input: unknown) => {
        try {
          if (name === 'project_edit_file' || name === 'project_create_file')
            traceDeveloperArguments('executor_input', input);
          return await registry.executeDeveloper(
            name as DeveloperTool,
            input,
            context,
          );
        } catch (error) {
          context.signal.throwIfAborted();
          context.check();
          if (error instanceof DeveloperContractError) return error.result();
          return {
            status: 'blocked',
            executed: false,
            error:
              error instanceof Error &&
              /^(Project|Developer|Sensitive|Protected|Binary|Connectors)/.test(
                error.message,
              )
                ? error.message
                : 'Project operation failed safely. Inspect the file or project configuration.',
          };
        }
      },
    }),
  );
}
