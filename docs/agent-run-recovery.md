# Persistent AgentRun recovery

The existing backend Runner, DotAgent, Tasks, Routines and ApprovalRequest execution machinery remain the execution path. AgentRunStore uses the WorkspaceStore SQLite database (`agent_runs`, `agent_run_steps`). Activity DTOs contain only observable metadata; private checkpoints, validated tool arguments and outputs use the existing vault and sanitization. No model reasoning is recorded.

## Durable boundaries

Before executing a tool, a SQLite savepoint records its protocol checkpoint, validated arguments, argument hash, effect classification and unique call ID together. The reservation must succeed before execution. Confirmed output and step completion are persisted together. Run completion, final checkpoint, result and completion event are also atomic.

Each source execution has a unique `(ownerId, sourceType, sourceId)` identity. An additional partial unique index on `(ownerId, taskId)` prevents a second run for the same Task. Recovery never creates a new run or removes completed steps. Completed journal outputs are immutable; late duplicate callbacks cannot overwrite them.

A replay with the original call ID returns its saved output. A new call ID for the same confirmed action/arguments/context receives the saved result and a separate `reused` observation, linked privately to the original call. This closes the crash gap after returning a reused result. Commands retain the existing project-revision context guard, so validation following a real code change can execute again.

## Startup

1. Detect `RUNNING` / `WAITING_FOR_TOOL` runs whose local worker is no longer alive. Do not take over a different live backend process.
2. Record interruption and retain all completed steps. Configure the existing vault and budgets before decoding recovery data.
3. Reconcile durable approval proposals/results, including a crash between proposal persistence and tool-result persistence. Match the original bound arguments and Task/conversation before attaching evidence.
4. Rebuild model protocol from the last checkpoint plus the durable tool journal. Validated arguments are authoritative, including schema defaults. Inject confirmed outputs, never re-execute confirmed tools. Interrupted reads can be requested again; a checkpoint call without any reservation is represented as not started.
5. If protocol/evidence is sufficient and no effect is uncertain, queue the same run and reconcile its original Task lease. Record recovery and resumption events. Iteration/tool budgets remain cumulative.
6. Otherwise leave `RECOVERY_REQUIRED` with an explicit reason: uncertain effect, unavailable key, invalid/missing checkpoint, missing result or exhausted budget. Never mark an incomplete run completed.

`WAITING_FOR_APPROVAL` survives restart. Existing pending/approved proposals and execution IDs remain authoritative. The approval executor rechecks current permissions and uses its existing compare-and-set guard. Completion injects real evidence into the same run and resumes its loop; repeated approval does not repeat execution. An interrupted approval execution with unknown outcome remains recovery-required.

## Explicit resume, retry and cancel

The UI exposes safe resume and interruption/recovery/resumption activity. `POST /agent-runs/:id/resume` does not bypass uncertainty. For an interrupted project create/edit, it rechecks authorization, reconstructs intended content from recorded arguments and (for edits) the prior real read/version, reads the current file and compares SHA-256. Only matching observed content can be confirmed without invoking a writer. A mismatching file, unknown command outcome, deletion or unknown external effect remains blocked for reconciliation. Generic external exactly-once execution cannot be promised without provider evidence/idempotency.

Retry retains the same run and journal and refuses unresolved effects or exhausted limits. Cancel stops future work, invalidates associated pending approvals and preserves already executed effects/history. It does not roll back files or remote actions. Routine scheduling retains its existing active-run SKIP policy. Task activity keeps its original run reference and historical events.

Private legacy checkpoints lacking sufficient action metadata fail closed. Losing the vault key prevents automatic resume. This remains local execution: the backend must be running. The PID guard protects local worker takeover; this is not a distributed worker lease system.

## Verification

`tests/agent-run-recovery.test.ts` launches `tests/fixtures/recovery-worker.ts` as a separate process against temporary SQLite/project files and terminates it with SIGKILL. Reopening through the actual Platform tests running/tool waits, reads, confirmed writes/commands, uncertain writes/commands, approval persistence and the proposal/result gap, double approval, retry, cancel, Routine SKIP, same IDs, preserved history, replay across a second restart and corrupt checkpoints. Model completion is fixture-controlled; file writes, hashes, command execution, SQLite and abrupt process death are real. Existing AgentRun/Developer/approval suites remain regression coverage.

## Audit delta and file inventory

Previously the journal and checkpoints already persisted, and calls/approval executions already had duplicate guards. Startup relied on the presence of a checkpoint and failed uncertain operations. It did not reconstruct a confirmed result absent from the latest checkpoint, did not persist fresh-call-ID replay observations, and did not have a dedicated recovery-required state. The changes above close those gaps while preserving the existing execution architecture.

Files touched in this hardening phase (the repository also contains preexisting changes):

- Persistence/execution: `src/server/agent-runs/store.ts`, `middleware.ts`, `runner.ts`, `project-recovery.ts`.
- Integration: `src/server/platform.ts`, `src/server/store.ts`, `src/server/app.ts`, `src/server/connectors/registry.ts`.
- Shared state: `src/shared/agent-runs.ts`, `src/shared/types.ts`.
- UI: `src/client/agent-runs/RunActivity.tsx`, `src/client/TaskPresentation.tsx`, `src/client/i18n/en.ts`, `src/client/i18n/es.ts`.
- Tests: `tests/agent-run-recovery.test.ts`, `tests/fixtures/recovery-worker.ts`, `tests/agent-runs.test.ts`, `tests/developer.test.ts`.
- Documentation: this file.

Approval recovery also repairs the original running Task lease if the process died after the proposal commit but before the Task pause commit. This uses the existing Task approval method and the bound proposal; it neither creates another proposal nor executes the action.

## Final validation results

- `npm run typecheck`: exitCode 0.
- `npm run lint`: exitCode 0.
- `npm run build`: exitCode 0 (existing bundle-size/dynamic-import warnings).
- `npm test -- --maxWorkers=1 --testTimeout=30000`: exitCode 0; 48 files, 359 passed, 5 opt-in Docker tests skipped.
- Final regression after the proposal/Task-pause boundary repair: `npx vitest run tests/agent-run-recovery.test.ts tests/agent-runs.test.ts tests/connectors.test.ts --maxWorkers=1 --testTimeout=30000`: exitCode 0; 100 passed, including all 14 crash/recovery cases and the immutable-confirmed-result test.
- `git diff --check`: exitCode 0.

No commit or push was made.
