import { DeveloperContractError } from './contract.js';
/** Reject a recognizable double-encoded source document; never unescape file text.
 * Quoted strings, regexes and template literals containing \\n remain byte-exact.
 */
export function validateFileContent(path: string, content: string) {
  if (content.includes('\n')) return;
  const escapedImport =
    /\.(?:[cm]?[jt]sx?)$/i.test(path) &&
    /^(?:import\s+[^;]*?\s+from\s+|import\s*)['"][^'"\r\n]+['"];?\\n/.test(
      content,
    );
  const escapedStylesheet =
    /\.(?:css|scss)$/i.test(path) && /^[^'"`{}]+\{\\n/.test(content);
  if (escapedImport || escapedStylesheet)
    throw new DeveloperContractError(
      'DOUBLE_ESCAPED_CONTENT',
      'Developer file content is double-escaped. Retry using edits with oldLines/newLines arrays or contentLines, one logical source line per element. Alternatively send content with real line breaks and serialize JSON arguments only once. Preserve legitimate backslashes inside source strings. No file was written.',
    );
}
