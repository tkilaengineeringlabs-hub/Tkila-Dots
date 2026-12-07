# Local conversation fallback — tested patch awaiting application

The implementation is in `docs/local-conversation-fallback.patch`. It has not
been applied to the running application. The existing backend uses `node --watch`;
applying imported server changes would automatically restart it. The user's prior
no-restart instruction remains in force pending explicit authorization.

## Dependency audit

Previously `Platform.createConversation` called the installed
`CopilotKitIntelligence.createThread` before binding a thread to WorkspaceStore.
`Platform.history` fetched hosted messages. The application CopilotKitProvider
always pointed at the Intelligence-mode runtime. Browser chat consequently used
hosted WebSocket transport; `runThreadTurn` also explicitly required Intelligence
mode and instantiated IntelligenceAgent. Failure during hosted thread creation
occurred before DotAgent, model calls or tools.

The installed `@copilotkit/runtime/v2` supports SSE CopilotRuntime options with
`runner` and without `intelligence`. Its public AgentRunner transport contract and
LocalThreadEndpointRunner contract allow persistent local message, state and
thread endpoints. The installed `ProxiedCopilotRuntimeAgent` supports local REST
run/connect/stop. No undocumented replacement agent or model implementation is
necessary.

Still used: CopilotKitProvider, useAgent/useThreads, CopilotRuntime,
createCopilotHonoHandler, AG-UI streaming and SDK event application. DotAgent,
TanStack AI, the existing OpenAI adapter, ConnectorRegistry, official Skills,
DeveloperService, permissions and application AgentRunner remain the executors.

Hosted-only features remain hosted: channel integrations, cloud thread naming,
cloud synchronization and learned-skill delivery from hosted learning containers.
A local conversation freezes learningContainerId to null, without changing the
Dot's learning settings. Local official Skills, Knowledge and Memories remain
available. Existing cloud conversations are not silently converted to empty local
conversations; during an outage the user creates a new conversation.

## Implementation

- Creation tries the existing Intelligence SDK. Only HTTP 502/503/504, a bounded
  eight-second timeout, and specifically classified network failures permit local
  creation. 401/403 and other non-transient failures remain errors.
- Owner/configuration/Dot checks precede fallback. Transport endpoints use the
  existing runtime-scope validator and application's existing authentication.
  A thread is pinned to cloud or local; cross-transport access is rejected.
- Two consecutive temporary creation failures open a process-local circuit for
  thirty seconds. One probe is permitted after cooldown. Concurrent creators wait
  for the probe rather than bypassing an authentication failure. Cloud thread-list
  requests during the open interval use available local metadata.
- Local conversations reuse thread_bindings in the existing SQLite database with
  additive storage and updatedAt columns. Existing rows default to cloud. The
  local_conversations table in that SAME database stores messages/state snapshots.
  Snapshot plus timestamp updates are transactional and owner scoped.
- LocalConversationTransport implements the SDK's transport/persistence contract,
  with no second DotAgent or application AgentRun/Task/approval system. It invokes
  the registered DotAgent's SDK runAgent API. Browser and headless paths stream
  from `/api/copilotkit-local`; the hosted path remains `/api/copilotkit`.
- The browser selects the runtime using persisted conversation storage metadata.
  Page chats select the same correct transport. ES/EN show a non-blocking local
  status message. SSE starts with RUN_STARTED, then a message snapshot. Connect
  loads durable snapshots and subscribes only to new active events, preventing
  partial-text replay duplication.
- The server is authoritative for history. Existing message IDs cannot overwrite
  stored content. New assistant/system/tool messages cannot be injected; the only
  client-tool exception is an existing pending interactive page review result.
  Reasoning messages/events are excluded from local persisted/public history.
  Existing Developer secret filtering and path/shell restrictions are unchanged.
- AgentRun checkpoints and completed tool reservations remain in the original
  application stores. Approval resumes through the same transport and same Run ID,
  with no duplicate source message. Refresh connects rather than rerunning work.
- Explicit stop invokes existing AgentRunner cancellation, aborts/detaches the same
  DotAgent and waits for stream settlement. Cancellation is bounded; failure to
  settle rejects instead of claiming success. Delete Dot uses this stop hook before
  existing cleanup, removes only local snapshots for its own threads, and preserves
  all existing shared/system/external semantics. A deleted Dot cannot recreate a
  snapshot. Shutdown stops active local transports.

## Recovery and limitations

New conversations can return to hosted creation after a successful probe. Existing
local conversations remain local indefinitely. There is no automatic upload,
merge, migration or replay of their messages/tool effects.

The installed createThread API exposes no per-call cancellation signal. A timed-out
request might later create an EMPTY hosted thread with the same UUID. The local
binding remains authoritative; the implementation never uploads or replays local
messages into that thread. This prevents duplicated conversation effects but does
not claim cleanup/reconciliation of such empty hosted threads.

SQLite snapshots survive refresh and backend restart. Active model streaming itself
cannot survive process termination; existing AgentRun recovery/checkpoint policies
apply. There is no new automatic retry of interrupted writes. Availability still
requires a reachable configured model/provider and all prerequisites of requested
tools. Fallback does not invent a local language model or bypass approvals.

The twelve new regression tests cover healthy creation, forbidden auth/config
fallback, 502/503/504, timeout/network classification, circuit recovery, concurrent
auth failure, local SDK SSE, persistence/reopening, Dot isolation/deletion, real
filesystem tool execution with a fixture model, headless turns, same-Run approval
resume without duplicate writes/messages, SDK connect hydration and cancellation.

## Validation and real dev test

The isolated copy is `/private/tmp/tkila-local-fallback`. Typecheck, lint and build
are executed there. Build retains existing bundle-size/dynamic-import warnings.
The full suite needs permission to bind its HTTP fixture servers; sandbox-only
execution fails the three preexisting transport tests with listen EPERM.

A read-only backup of the current database confirms the existing dev ID, installed
Developer Skill and its dot-dev-test grant. The real provider test was NOT completed:
automatic approval review rejected sending project contents to configured external
model services without explicit authorization for that transmission. No workaround
was used. The original database/project and backend were not changed.

## Apply and manual verification after authorization

1. Review this patch. `git apply --check docs/local-conversation-fallback.patch`
   verifies compatibility without modifying source files.
2. Once the automatic watcher restart is explicitly authorized, apply the patch.
   No key, .env, dependency or service configuration change is required.
3. Open dev and create a new chat while hosted Intelligence returns 503. It should
   become local and display the ES/EN non-blocking cloud-sync notice.
4. After explicitly authorizing transmission to the configured model, ask:
   "Inspecciona dot-dev-test. No modifiques nada. Dime qué framework utiliza, su
   punto de entrada y los scripts disponibles."
5. Verify actual project tool steps and answer evidence, then refresh. The local
   thread ID and messages should remain unchanged. A separately authorized backend
   restart should preserve the same stored messages and project grant.
6. After hosted recovery, continue the same local chat (it stays local), and create
   a new chat (cloud creation resumes after the circuit's successful probe).

Final isolated validation: **48 test files passed; 320 tests passed, 5 skipped**.
All twelve new fallback regressions passed. `npm run typecheck`, `npm run lint`
and `npm run build` passed after the final changes. `git apply --check` passed.
No commit, push, key change, dependency reinstall or live-service restart occurred.
