import { z } from 'zod';
export const projectOperations = [
  'read',
  'search',
  'create',
  'edit',
  'delete',
  'test',
  'lint',
  'typecheck',
  'build',
  'install',
  'command',
  'git',
] as const;
export type ProjectOperation = (typeof projectOperations)[number];
export const policyMode = z.enum(['AUTO', 'APPROVAL_REQUIRED', 'DENY']);
export type ProjectPolicy = z.infer<typeof policyMode>;
export const projectPolicies = z.record(z.enum(projectOperations), policyMode);
export const defaultProjectPolicies: Record<ProjectOperation, ProjectPolicy> = {
  read: 'AUTO',
  search: 'AUTO',
  create: 'AUTO',
  edit: 'AUTO',
  delete: 'APPROVAL_REQUIRED',
  test: 'AUTO',
  lint: 'AUTO',
  typecheck: 'AUTO',
  build: 'AUTO',
  install: 'APPROVAL_REQUIRED',
  command: 'APPROVAL_REQUIRED',
  git: 'AUTO',
};
export interface DeveloperProject {
  id: string;
  ownerId: string;
  name: string;
  rootPath: string;
  type: 'local';
  executionMode: 'DOCKER_SANDBOX' | 'LOCAL_AUTHORIZED';
  createdAt: number;
  updatedAt: number;
}
export interface ProjectGrant extends DeveloperProject {
  policies: Record<ProjectOperation, ProjectPolicy>;
}
export const projectInput = z
  .object({
    name: z.string().trim().min(1).max(80),
    rootPath: z.string().trim().min(1).max(2048),
    policies: projectPolicies.default(defaultProjectPolicies),
    executionMode: z
      .enum(['DOCKER_SANDBOX', 'LOCAL_AUTHORIZED'])
      .default('DOCKER_SANDBOX'),
  })
  .strict();
const fileContent = z
  .string()
  .max(180000)
  .describe(
    'Exact decoded file text. Never pre-escape or JSON.stringify this field. Preserve intentional backslashes in source strings.',
  );
const fileLines = z
  .array(z.string().max(180000))
  .max(30000)
  .describe(
    'One logical source line per array element. Backend inserts real line separators; preserve intentional backslashes and quotes within each line. Include a final empty element for a trailing newline.',
  );
const fileEdits = z
  .array(
    z
      .object({
        oldLines: fileLines
          .min(1)
          .describe(
            'Exact unique block copied from project_read_file.contentLines, one line per element, including indentation.',
          ),
        newLines: fileLines.describe(
          'Replacement block, one source line per element. Use [] to remove the block. Do not pre-escape line breaks.',
        ),
      })
      .strict(),
  )
  .min(1)
  .max(100)
  .describe(
    'Preferred small atomic edits. Each oldLines block must match exactly once; edits apply sequentially and share one version check.',
  );
export const developerInputs = {
  project_list_files: z
    .object({ projectId: z.string(), path: z.string().default('') })
    .strict(),
  project_read_file: z
    .object({ projectId: z.string(), path: z.string().min(1) })
    .strict(),
  project_search: z
    .object({ projectId: z.string(), query: z.string().min(1).max(200) })
    .strict(),
  project_create_file: z
    .object({
      projectId: z.string(),
      path: z.string().min(1),
      content: fileContent.nullish(),
      contentLines: fileLines.nullish(),
    })
    .strict(),
  project_edit_file: z
    .object({
      projectId: z.string(),
      path: z.string().min(1),
      expectedHash: z
        .string()
        .nullish()
        .describe(
          'REQUIRED to write. Copy the exact 64-character SHA-256 hash returned by the latest project_read_file for this projectId/path. Never calculate, invent, abbreviate or reuse a stale hash. Missing/invalid values return FILE_VERSION_REQUIRED; no write occurs.',
        ),
      edits: fileEdits.nullish(),
      contentLines: fileLines.nullish(),
      content: fileContent.nullish(),
    })
    .strict(),
  project_delete_file: z
    .object({
      projectId: z.string(),
      path: z.string().min(1),
      expectedHash: z.string().length(64),
    })
    .strict(),
  project_run_command: z
    .object({
      projectId: z.string(),
      argv: z.array(z.string().min(1).max(500)).min(1).max(30),
    })
    .strict(),
  project_git: z
    .object({
      projectId: z.string(),
      action: z.enum(['status', 'diff', 'log']),
    })
    .strict(),
};
export type DeveloperTool = keyof typeof developerInputs;
