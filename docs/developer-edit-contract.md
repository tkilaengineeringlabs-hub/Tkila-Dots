# Developer file edit contract audit — 2026-10-09

## Exact previous schema

Defined in `src/shared/developer.ts`, project_edit_file was a strict Zod object:

```ts
z.object({
  projectId: z.string(),
  path: z.string().min(1),
  expectedHash: z.string().length(64),
  content: z.string().max(180000),
}).strict();
```

All four fields were required. No `hash`, `contentHash`, `version`, `etag` or `sha256` input field existed. The read result used `hash`, which must be copied to the edit input's `expectedHash`.

## Observed checkpoint arguments

The latest actual persisted AgentRun checkpoint was decrypted in memory, and its tool argument JSON was parsed without printing source, keys/credentials, or full argument strings:

| Call                            | Argument keys                          | Hash length | Content                            |
| ------------------------------- | -------------------------------------- | ----------- | ---------------------------------- |
| `call_4SGIJEqNQJCgjgJz3bb1RKyL` | projectId, path, expectedHash, content | 64          | 0 real LF, 247 literal backslash-n |
| `call_U9Fz4ZhpXa2I4XrvZJ9rI658` | project                                | absent      | absent                             |
| `call_vtsFwCvkHRKIbk8j1O1B9BEH` | projectId, path, expectedHash          | 15          | absent                             |

The 15-character value is hexadecimal and matches the prefix of the hash from a preceding real read of the same file. In this last call the "expected string, received undefined" issue corresponds to **content**; expectedHash was present but too short. In the `project`-only call, both expectedHash and content were absent, along with routing fields.

These are incomplete generated arguments rather than a backend field rename. The old programming model output cap was 2200 tokens while full-file TSX edits repeatedly resent large documents. The checkpoint does not retain the original provider finish_reason, so retrospective token truncation cannot be certified from that record alone. The programming output cap is now 10000; iteration, tool-call and run-time budgets retain their existing limits.

The checkpoint proves the content was already pre-escaped at the decoded tool-call boundary. The existing TanStack bridge executes decoded values directly; the service writer writes UTF-8 without escaping or unescaping them. Streamed regression tests demonstrate preservation of correct multiline input as well as original pre-escaped input. Provider-wire diagnostics now make the earlier boundary observable too, rather than assuming the cause of an old wire response that was not retained.

## Current transport and authoritative contract

Transport schema (still a strict object):

- `projectId`: required string.
- `path`: required nonempty string.
- `expectedHash`: optional/nullable string at transport validation, **mandatory 64-character hexadecimal SHA-256 at authoritative write validation**.
- Exactly one non-null payload, enforced in the backend (unused alternatives may be absent or null):
  - `edits`: 1–100 `{ oldLines: string[], newLines: string[] }` exact replacements; each oldLines block must be nonempty and match once.
  - `contentLines`: array of logical source lines; backend joins with actual LF.
  - `content`: exact decoded string, max 180000 characters, retained for compatibility.

Line arrays accept up to 30000 elements, each max 180000 characters. The constructed file is bounded to 720000 UTF-8 bytes. Array strings are not globally decoded or unescaped. Small edits preserve the existing file's LF/CRLF line separator. An empty newLines array removes a block. A final empty contentLines element supplies a final LF.

Optional transport version/payload fields let incomplete generated calls reach domain validation and return a structured recovery result. This does **not** make concurrency optional: neither omitted, malformed nor stale hashes can reach filesystem writes. All authorization, sensitive-file, symlink/hardlink, inode and second hash checks remain active.

## READ → VERSION → EDIT

1. `project_read_file(projectId, path)` returns content, contentLines (source lines ready to copy as oldLines), hash, an expectedHash alias containing that same hash, and next-step instructions.
2. Dot copies the exact hash; it does not invent, compute or abbreviate it.
3. Dot sends `project_edit_file(projectId, path, expectedHash, edits)` using exact unique blocks from that read.
4. Backend checks current file hash, prepares **all** replacements in memory, checks their unique matches, validates content, opens the validated inode and checks the hash again before writing.
5. The existing writer writes exact UTF-8 and truncates to its byte length; result includes the new hash.
6. A second independent edit repeats the read, receiving the new version. No cached version is assumed to remain current.

No project-file patch engine existed in the repository; page/Google resource patches belong to unrelated APIs. The new small exact replacements use the existing project_edit_file and existing writer rather than introducing another editor or a shell patch tool.

## Structured recovery and AgentRun

Recoverable outcomes include `status`, `executed:false`, `code`, `recoverable:true`, `suggestedAction` and a concise instruction:

- FILE_VERSION_REQUIRED: read current content/hash, then retry with exact hash and payload.
- FILE_VERSION_MISMATCH: re-read, recompute the intended edit against the current file and retry.
- FILE_CONTENT_REQUIRED: supply exactly one edit payload.
- DOUBLE_ESCAPED_CONTENT: retry with line arrays, preserving legitimate source escapes.
- EDIT_TARGET_NOT_FOUND / EDIT_TARGET_AMBIGUOUS: read and select a unique exact block.

Executors return these errors to the existing TanStack loop. DotAgent's developer instructions explain the recovery flow. AgentRun records these as `recoverable_error`, retains the full structured feedback in its encrypted checkpoint, and allows subsequent attempts. They are excluded from completed-write deduplication because no write happened. The same call ID replays its recorded result; fresh retries are counted against the existing tool budget. Nonrecoverable errors and permission denials retain their existing behavior. No second planner or runner was added.

Permission checks precede semantic recovery, so version errors cannot reveal a denied project. Invalid edit versions are returned before creating an approval request; valid edits still follow existing project/routine approvals and bind the original version and payload.

## Safe development instrumentation

Set `DEV_TOOL_DIAGNOSTICS=1` to enable counts-only diagnostics at:

- Original provider SSE tool arguments, before TanStack normalization.
- Decoded model arguments, including an exact payload comparison with parsed JSON.
- Developer executor input.
- Final writer input after constructing line arrays/replacements.

Records include real LF count, literal backslash-n count, payload bytes, line/edit counts, version presence/length, JSON completion and safe provider finish_reason values. Source, paths, version values and credentials are not logged. The diagnostic response stream passes through byte-for-byte.

## Verification

Regression tests cover read/hash length, successful edit/new hash, missing/malformed version, stale version and re-read, exact small replacements, ambiguous/missing target atomicity, multiline TypeScript/JSX, legitimate escapes, templates/backticks, simple/double quotes, Unicode, CRLF, streamed model argument parsing, recoverable retry in one AgentRun, safe provider diagnostics, and authorization/approval ordering.

The Local Authorized Runner was not rewritten. The live verification harness `scripts/verify-developer-contract-live.ts` uses the existing authorized Dot, real model configuration and DotAgent for two consecutive requested changes, requiring successful edits and real lint/build evidence for each. It does not manually write project source or change project permissions.

After the owner explicitly authorized source transmission to api.openai.com (gpt-5.4-mini), the live harness ran both tasks successfully using the existing Dot and the production DotAgent/tool flow:

| Task                                         | AgentRun                             | Tool calls / iterations | Lint                             | Build                         |
| -------------------------------------------- | ------------------------------------ | ----------------------- | -------------------------------- | ----------------------------- |
| Add Todas / Pendientes / Completadas filters | 6ac0e5c5-bb9f-4e64-a24c-efb7df896ae0 | 7 / 6                   | exitCode 0; 0 warnings, 0 errors | exitCode 0; 17 modules, 602ms |
| Add visible pending counter beside Tasks     | 13c7556c-fa26-45db-8b30-015159af19e3 | 9 / 9                   | exitCode 0; 0 warnings, 0 errors | exitCode 0; 17 modules, 635ms |

Both runs completed with zero RUN_ERROR events. All four command stderr results were empty. The second run read the first run's new App.tsx/App.css hashes and passed those exact new versions to its edits. It also re-read CSS after another successful write before editing that file again.

Provider SSE metadata and model/executor metadata agreed byte-for-byte on edit payloads (`decodedContentUnchanged:true`, complete JSON, expectedHash length 64). All edits used oldLines/newLines arrays with zero structural literal backslash-n sequences. The writer constructed real line breaks: App.tsx ended with 245 real LF characters. The source shows visibleTasks filtering and a stats.pending counter updated by task state changes. Project files were modified only through DotAgent's Developer Tools; the harness did not write source manually. Local Authorized Runner remained unchanged.

Full safe command evidence and read/edit hash chains are in `docs/developer-contract-live-results.json`.

No commit or push.

### Local checks completed

- `tests/developer.test.ts`: **37 passed**, 5 Docker opt-in tests skipped; includes budget tests proving repeated recoverable errors cannot bypass maxToolCalls/maxIterations.
- Combined Developer / AgentRun / Connectors / Dot capabilities suite: **119 passed**, 5 Docker opt-in tests skipped; all four files passed.
- Tkila Dots `npm run typecheck`: exitCode 0.
- Tkila Dots `npm run lint`: exitCode 0.
- Tkila Dots `npm run build`: exitCode 0 (Vite + server TypeScript). Existing large-chunk and ineffective dynamic-import warnings remain.
- `git diff --check`: exitCode 0.
- No manual source edits to dot-dev-test; both live-model changes completed via Developer Tools.
