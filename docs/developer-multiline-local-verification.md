# Developer Tools multiline / local verification — 2026-10-09

The original encrypted AgentRun checkpoint was decoded and its tool arguments parsed with JSON.parse. `project_edit_file` for src/App.tsx already contained 207 literal backslash-n sequences and zero real LF characters. App.css and index.css were similarly pre-escaped by the model. Neither the TanStack tool bridge nor the service filesystem writer added escapes; the original tool contract gave no explicit content encoding instructions and accepted this malformed source.

The shared schemas and developer tool descriptions now require exact decoded file text, serialized once. The writer uses explicit UTF-8 and preserves intentional escapes. A conservative pre-write guard rejects the recognizable escaped import and stylesheet patterns from this incident, without automatically decoding arbitrary content. This guard is not a general source parser. It returns a retry instruction before creating or truncating a file. JSON checkpoint storage, approval replay and the TanStack bridge retain normal single JSON decoding.

LOCAL_AUTHORIZED is an owner-selected, persisted project execution mode (existing projects retain DOCKER_SANDBOX). LocalProjectRunner executes argv without a shell in the actual authorized directory and supplies real exitCode/stdout/stderr. Host scripts use the owner's OS privileges. The runner strips application credentials from the inherited environment, bounds output, supports timeout/cancellation of the process group, and respects project revocation. Approval bindings include executionMode to prevent switching execution environments under a pending approval. Pending Docker recovery does not block LOCAL_AUTHORIZED file operations or commands.

Real verification used the existing dot-dev-test authorization and Developer Tools executors via scripts/verify-developer-local.ts, not direct filesystem writes. Only the three confirmed whole-document JSON-string bodies were decoded once for repair; no global backslash-n replacement was used. App.tsx also needed a type-only FormEvent import for verbatimModuleSyntax.

- App.tsx: 208 real LF characters after repair.
- App.css: 207 real LF characters.
- index.css: 80 real LF characters.
- npm run lint: exitCode 0; oxlint reported 0 warnings, 0 errors on 3 files; stderr empty.
- npm run build: exitCode 0; tsc -b and Vite completed, 17 modules transformed; stderr empty.
- These commands were repeated using the final local runner, with the same successful exit codes and empty stderr.
- Writer regression coverage includes TS, multiline JSX, intentional escapes, regexes, simple/double quotes, backticks/template literals, Unicode, CRLF, create/edit, and the streamed model JSON boundary. Exact UTF-8 bytes are asserted.

No commit or push was made. The dot-dev-test grant now uses LOCAL_AUTHORIZED, as requested. Five Docker integration tests remain opt-in and are separate from local validation.
