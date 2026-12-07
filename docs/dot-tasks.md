# Dot Tasks

## Reused infrastructure

Dot Tasks use the existing `tasks`, `runs`, `events`, `task_threads`, SQLite Store and Runner. No second queue or agent system exists. Scheduled conversation turns retain their current endpoints, schedules, leases and controls.

A compatible column migration adds task kind, Dot/thread IDs, context, phase and approval metadata. Existing rows remain scheduled tasks. Objective/title remain the existing `prompt`; result, start and completion timestamps live in the existing `runs` records. All changes are additive.

## Execution

`POST /api/dots/:dotId/tasks` validates the objective/context and runtime readiness, creates a real Intelligence thread for that Dot, then enqueues a one-off task. `thread_bindings.taskOnly` keeps the execution thread out of Chats; runtime ownership checks still use the actual binding. The server Runner claims a lease and invokes the same headless Intelligence/Platform.turn path used by scheduled jobs and voice compute. It supplies the actual Dot instructions, permissions and tools. No sample executor is used for Dot Tasks.

Queued tasks are idle; claiming sets thinking. Real AG-UI TOOL_CALL_START events set working and record tool names without tool inputs. Finished results, sources, errors, phases and run timestamps persist in SQLite. UI polling restores the state after a refresh; a failed/empty compute turn is not replaced with invented output.

The task-only `request_task_approval` tool persists a question, revokes the current lease and places the task in waiting_approval. No later result from that run can overwrite this state. Generic pause/run controls cannot bypass it. `POST /api/tasks/:id/approve` records explicit approval and queues a new turn in the same thread with the exact authorized question. A different request requires a new approval. Starting a new run after completion/failure/cancellation clears the old grant. Cancellation remains available.

## UI

The existing Dot profile retains its chat and exposes Talk / Tasks and Give a task. The minimal composer accepts an objective and optional context; it shows existing research/memory/Space permissions without creating new capability toggles. There is no upload control because the task execution path has no generic attachment ingestion.

Activity lists both scheduled jobs and Dot Tasks with the actual Dot avatar, status and timestamp. A shared detail component shows objective, context, approval, result, sources, timing and execution events. Tasks have a grouped per-Dot dashboard and their own objective/progress/activity/result view; Activity is the existing global list. Progress contains only persisted states and timestamps, and TOOL_CALL_START is labeled an invocation, not proof of completion. Pending approval can be explicitly rejected, cancelling the task. Continue in chat is offered only for a completed run with a result. It creates a separate normal Intelligence conversation. An additive SQLite `task_discussions` table links it to the exact task/run result, supplied as untrusted server-side context on each actual chat turn. No synthetic chat messages represent execution steps; the execution thread stays internal. Repeated requests reuse that run's discussion, and older conversations already published by the previous implementation remain intact.

DotAvatar accepts idle/thinking/working/waiting/success/error. Small indicators and subtle motion use existing theme tokens, preserve all appearance layers and respect prefers-reduced-motion. ES/EN strings use the existing catalogs and never set model language.

## Real capabilities and limits

The existing DotAgent provides reasoning/writing, authorized Space discovery/read/create/edit tools, memory/preferences when enabled, Parallel search/read when configured and permitted, or the existing read-only browser fallback. Computer tools are available only when the supervisor is configured and the owner has enabled the required permissions/running machine. Learned skill loading remains conditional on the existing settings. Tasks cannot bypass those permissions. Page review's frontend-only tool is not advertised to headless tasks; task approval offers a real pause/resume path.

Tasks already continue when the browser closes, provided the Node server remains running. Graceful shutdown requeues leased work; abrupt crashes recover expired leases using the existing 180-second timeout. Resume restarts a turn; there is no guarantee of exactly-once external side effects or arbitrary workflow checkpointing. Each run retains the existing 90-second limit and agent iteration limit. Keeping work running while the machine/server is off requires a permanently running deployment/worker, which is outside this phase.

## Validation

Tests create a Dot with a Mimo appearance, create a task, execute actual Space tool code against temporary SQLite with provider stream fixtures, save/reopen results, open/reopen a separate result discussion, verify approval persistence and lease revocation, reject generic approval bypass, and retain non-research tasks when research is disabled. Existing scheduled, chat, appearance, runtime scope, learning, voice, Computer and UI tests remain required.

Live local-runtime smoke checks used read-only Space counting tasks. They verified thinking/working/completed, actual list_authorized_spaces events, continued execution after closing the browser tab, reload/persistence, Activity/history opening and Continue in chat. A second check persisted approval across reload, approved/resumed, executed the authorized tool and continued with a normal chat response. These two labeled verification tasks remain in Activity as inspectable evidence; no existing task or conversation was deleted.
