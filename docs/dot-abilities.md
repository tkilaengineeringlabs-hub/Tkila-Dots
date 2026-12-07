# Dot skills, knowledge and tool permissions

The existing creator, Dot personality/instructions, Intelligence runtime, Task Runner and agent are retained. The profile's Abilities tab manages a separate SQLite-backed configuration; it does not replace automatic learned skills from CopilotKit Intelligence.

## Skills

`src/shared/dot-capabilities.ts` defines stable IDs, bounded procedure instructions, required and optional tool groups. Names/descriptions live in ES/EN catalogs. Only installed procedures are added to each run's context. Existing enabled memory storage is retained; at most five keyword-relevant memory excerpts are selected rather than injecting every memory. Research requires Web; unavailable dependencies are shown and reported to the agent. Writing/programming/data skills supply procedures, not proof of execution or external integrations.

## Private knowledge

Only UTF-8 TXT and Markdown, up to 180 KB, are supported. No PDF/DOCX extractor existed and no new dependency was installed. Unsupported files are rejected server-side; no format is advertised as supported without extraction. Extracted text is persisted as chunks, not as a giant prompt or an original-file archive. Import records Processing before indexing, Ready after the transaction, or Failed on extraction/indexing error; interrupted imports become Failed on restart. Processing is synchronous for these bounded text files and has no invented percentage.

Text is normalized and divided into approximately 1,000-character fragments with 150-character overlap, preferring word boundaries. SQLite FTS5 unicode tokenization and BM25 provide lexical retrieval; the top four matching fragments (roughly 4 KB) enter the current run context. The agent can also call `search_dot_knowledge` to refine a query. Searches and joins are scoped to Dot ID. `knowledge_retrievals` records the precise chunk IDs, thread/run IDs and timestamp; Task events identify retrieved documents/fragments. Names/fragment IDs are supplied for citations. There are no embeddings, vector store, OCR or multilingual semantic search. No-match queries return no invented evidence.

`knowledge_documents.spaceId` is reserved for future sharing. All current records remain private to a Dot. Spaces are not automatically indexed or shared. Deleting knowledge atomically removes the document, fragments and FTS rows. Historical retrieval records contain IDs only; previously generated model responses are not retroactively erased.

## Tools and authorization

Existing real integrations: Parallel search/public-page extraction or the read-only browser service; authorized Space discovery/read/create/edit; Computer browser interaction, file access and shell execution when the supervisor and owner permissions allow it. There is no GitHub, Gmail, Calendar or Drive connector added or claimed.

Explicit per-Dot allowlists distinguish Web search, public-page reading, Spaces read/write and Computer read/interact-write/execute. Legacy Dots receive persisted defaults matching their previous access, while the existing global/per-Dot research and owner Computer permissions remain additional restrictions. Disabling access removes the corresponding tool definitions; executors recheck the current allowlist and active runs abort on configuration changes. Current page context is withheld when Spaces read is disabled. ComputerService additionally checks agent permissions at its own boundary; owner manual actions remain owner actions.

Optional approval groups persist separately. A Task's guarded executor records the exact tool/arguments approval question using the existing wait/resume infrastructure before performing that operation. Protected payloads above 1,700 characters are rejected rather than approving truncated arguments. Chat cannot execute a group configured to require Task approval. Approval does not override the allowlist or owner Computer permissions. Shell execution is inherently capable of reading/writing files and network access; this application-level model is not an OS sandbox that can make shell execute-only. Computer's existing supervisor, takeover and isolated workspace restrictions remain in place.

## Tasks and persistence

Chat, voice, scheduled turns and Dot Tasks share DotAgent, so installed skills, retrieved fragments and tool checks apply consistently. Tasks retrieve against the original objective/context, not internal scheduling directives. SQLite additive tables: `dot_capabilities`, `knowledge_documents`, `knowledge_chunks`, `knowledge_fts`, `knowledge_retrievals`. Personality, task state/result storage, avatars and existing conversations remain unchanged. No localStorage holds critical abilities configuration.

Further work: bounded PDF extraction/OCR/DOCX, semantic retrieval/embeddings if needed, incremental large-file background ingestion, replacement/versioning, shared Space knowledge and structured source links. Existing task server-lifetime and run limits still apply.

## Validation

Provider-fixture tests exercise real SQLite and tool executors: cross-Dot isolation, index deletion, restart persistence, skill/context removal, denied model tool calls, protected write approval/resume and bounded relevant memory. Existing chat, Tasks, Computer, runtime scope, learning, voice, appearance and UI regression tests passed. The three HTTP transport tests were rerun successfully with permission to open local test ports.

Live Intelligence/OpenAI validation created `Mimo Skills`, installed Research, uploaded `zircon-roadmap.md`, answered its launch-date question in chat and completed a Task with actual `search_dot_knowledge` and `list_authorized_spaces` calls. Knowledge retrieval events persisted. Research uninstall and Spaces write revocation survived reload; a subsequent Task could not create the requested page, leaving the page count unchanged. That permission-check Task was then cancelled to remove its pending approval, retaining its evidence. The completed task, Dot and test document remain available for review. ES/dark, EN/light and mobile layouts were checked. Typecheck, lint and build passed; the existing bundle-size warning remains.
