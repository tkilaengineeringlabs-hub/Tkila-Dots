# Dot Routines and background execution

Routines reuse the existing SQLite Store, lease-based Runner, DotAgent and CopilotKit Intelligence execution path. The browser only reads state and sends management/approval requests. No browser timer schedules or executes work.

## Persistence and execution

- `dot_routines`: Dot ID, name, objective/context, schedule and IANA timezone, enabled flag, next/last run, last Task and error. Deletion is soft; existing Tasks remain.
- `routine_occurrences`: unique `(routineId, slot)` for scheduled times, independent manual slots, dispatch status, generation lease and bounded attempts. A SQLite transaction reserves overdue work and advances the schedule. Another transaction inserts the normal Dot Task and associates it with the occurrence. Stale leases cannot dispatch a second Task.
- Existing Tasks carry `routineId`, `automatic`, retry count and structured approval metadata. Existing runs/events store execution timestamps, actual tool events, errors and results.
- `work_notifications`: durable completion, failure, approval and retry notices with deduplicated source and read timestamp. UI shows the most recent 100 notifications and 20 occurrences per routine.

The Runner's existing backend tick maintains routines, then claims normal Tasks. Intelligence task-only conversations are execution plumbing, not user chat; the same installed Skills, private Knowledge retrieval, relevant memories and current tool allowlist apply. Tasks run serially under the existing 90-second execution deadline.

## Scheduling policy

Once, daily, weekly weekday selection, every N calendar days and custom interval/weekday intersection are supported. Custom is not a cron expression language. Timezone defaults to the browser's resolved IANA zone, is editable, and is validated server-side; numeric offsets are rejected. Schedule labels show the configured timezone; upcoming timestamps are additionally displayed in the viewer's local timezone.

DST gaps use the first valid minute on the same civil day; repeated DST hours execute only the first occurrence. After downtime, one overdue occurrence is recovered, not a burst for every missed date. The next recurring occurrence is strictly in the future. Pausing stops future dispatch without cancelling already dispatched Tasks. Resuming recurring schedules skips missed dates; a paused one-off retains its due date and can recover when resumed. Editing invalidates undispatched reservations.

V1 concurrency policy is `skip`: queued/running/paused/waiting-approval work blocks another run of the same routine. Scheduled overlap records a skipped occurrence. Run now rejects overlap and does not modify the next scheduled date; it can run an otherwise paused routine deliberately.

## Approvals and retries

`src/shared/tool-policy.ts` classifies actual tools by read, write, external interaction or execution. Unknown tools fail closed. Allowed reads run automatically. Space writes follow the Dot's existing approval configuration. Routine Computer interaction, shell execution and file writes always require explicit approval. Approval records the exact tool, input and effect, and applies only to that request in that Task. It never grants a disabled capability or permission to future routine runs. Oversized approval payloads are rejected, not truncated.

Waiting approval is persisted and generates an internal notification. Approval requeues the same Task through the normal runtime. Rejection cancels it with a recorded rejection, without pretending the action succeeded. V1 does not resume the agent to find an alternative after rejection.

Scheduled automatic Tasks receive at most one delayed retry (60 seconds) for recognized transient failures, and only if no potentially effectful tool was invoked. Permission/configuration failures do not retry. Expired automatic execution leases have a bounded recovery budget and are not replayed after potential effects. Abandoned provisioning leases have at most two attempts; provisioning failures are recorded without tight retry loops. Manual Tasks retain their existing behavior.

## Restart and production limits

On graceful shutdown, pending provisioning is released and read-safe active Tasks are requeued by the existing Runner. Automatic Tasks with potentially effectful calls are recorded as failed instead of replayed. On unclean shutdown, SQLite leases recover abandoned work after expiry. Schedules and approval state remain in SQLite. Background execution continues with the client/browser closed **only while the Tkila server remains running**, with configured model/Intelligence and reachable tool services.

This is for one Node instance and one persistent SQLite database, not distributed workers. Cloud deployment needs an always-on service, persistent volume, supervision, backups and operational monitoring. A crash around remote Intelligence conversation creation may leave an unused hidden execution conversation; the SQLite Task still cannot be duplicated by stale dispatch. External systems do not provide exactly-once effects across crashes; logs and conservative retry rules reduce replay risk rather than claiming that guarantee. No email/mobile push delivery is implemented.
