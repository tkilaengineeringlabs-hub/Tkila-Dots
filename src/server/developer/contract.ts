import type { DeveloperTool } from '../../shared/developer.js';
export type DeveloperErrorCode =
  | 'FILE_VERSION_REQUIRED'
  | 'FILE_VERSION_MISMATCH'
  | 'FILE_CONTENT_REQUIRED'
  | 'DOUBLE_ESCAPED_CONTENT'
  | 'EDIT_TARGET_NOT_FOUND'
  | 'EDIT_TARGET_AMBIGUOUS';
export class DeveloperContractError extends Error {
  constructor(
    readonly code: DeveloperErrorCode,
    message: string,
    readonly suggestedAction: string = 'project_read_file',
  ) {
    super(message);
  }
  result() {
    return {
      status: 'conflict',
      executed: false,
      code: this.code,
      recoverable: true,
      suggestedAction: this.suggestedAction,
      instruction: this.message,
    };
  }
}
export function isDeveloperRecoverable(value: unknown): boolean {
  return (
    !!value &&
    typeof value === 'object' &&
    (value as { recoverable?: unknown }).recoverable === true &&
    (value as { executed?: unknown }).executed === false &&
    typeof (value as { code?: unknown }).code === 'string'
  );
}
/** Transport allows absent/incomplete fields so semantic errors reach the model.
 * This is the authoritative contract; no invalid version can reach a write.
 */
export function validateWriteContract(name: DeveloperTool, input: unknown) {
  if (!['project_edit_file', 'project_create_file'].includes(name)) return;
  const value = input as Record<string, unknown>;
  if (
    name === 'project_edit_file' &&
    (typeof value.expectedHash !== 'string' ||
      !/^[a-f0-9]{64}$/i.test(value.expectedHash))
  )
    throw new DeveloperContractError(
      'FILE_VERSION_REQUIRED',
      'Call project_read_file for this projectId and path. Copy its exact hash into expectedHash (64 hexadecimal characters); never invent or shorten it. Then retry project_edit_file with exactly one of edits, contentLines or content.',
    );
  const payloads = [
    'content',
    'contentLines',
    ...(name === 'project_edit_file' ? ['edits'] : []),
  ].filter((key) => value[key] != null);
  if (payloads.length !== 1)
    throw new DeveloperContractError(
      'FILE_CONTENT_REQUIRED',
      'Provide exactly one edit payload: preferably edits with oldLines/newLines from a fresh read, or contentLines, or exact content. Do not omit the payload or send multiple alternatives.',
    );
}
/** Small exact replacements share the existing hash-protected filesystem writer.
 * All replacements must match once; the entire operation fails before any write.
 */
export function editContent(
  previous: string,
  input: {
    content?: string;
    contentLines?: string[];
    edits?: { oldLines: string[]; newLines: string[] }[];
  },
): string {
  if (typeof input.content === 'string') return input.content;
  if (Array.isArray(input.contentLines)) return input.contentLines.join('\n');
  let next = previous;
  const eol = previous.includes('\r\n') ? '\r\n' : '\n';
  for (const edit of input.edits ?? []) {
    const old = edit.oldLines.join(eol);
    const matches: number[] = [];
    if (old) {
      let cursor = 0;
      let position: number;
      while ((position = next.indexOf(old, cursor)) >= 0) {
        const end = position + old.length;
        if (
          (position === 0 || next[position - 1] === '\n') &&
          (end === next.length ||
            old.endsWith(eol) ||
            next.startsWith(eol, end))
        ) {
          matches.push(position);
          if (matches.length > 1) break;
        }
        cursor = position + 1;
      }
    }
    const at = matches[0];
    if (at === undefined)
      throw new DeveloperContractError(
        'EDIT_TARGET_NOT_FOUND',
        'No exact match for oldLines. Read the current file, copy an exact unique block including indentation, and retry with its current hash.',
      );
    if (matches.length > 1)
      throw new DeveloperContractError(
        'EDIT_TARGET_AMBIGUOUS',
        'oldLines matches more than once. Read the file and include more surrounding lines to select one unique block, then retry.',
      );
    next =
      next.slice(0, at) + edit.newLines.join(eol) + next.slice(at + old.length);
  }
  if (Buffer.byteLength(next) > 720000)
    throw new DeveloperContractError(
      'FILE_CONTENT_REQUIRED',
      'The resulting file is too large. Use smaller edits.',
    );
  return next;
}
