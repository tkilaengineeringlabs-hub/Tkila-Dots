# Architecture

## System shape

Tkila Dots keeps the OpenDots runtime and adds a multi-engine autonomous coding subsystem. The existing agent remains responsible for conversation, tool selection and approvals. Engines are bounded execution backends that receive a concrete coding objective; they do not replace the Dot orchestrator.

```mermaid
flowchart TB
  Client["React/Vite client"] --> API["Hono API"]
  API --> Platform["Platform"]
  Platform --> DotAgent["DotAgent / TanStack AI"]
  Platform --> AgentRunner["AgentRunner / AgentRuns"]
  Platform --> Developer["DeveloperService"]
  Platform --> Connectors["ConnectorRegistry"]
  Platform --> Engines["EngineRegistry"]
  Engines --> OpenCode["OpenCode adapter (installed)"]
  Engines --> Codex["Codex adapter (installed)"]
  Engines -.-> Jules["Jules adapter (suspended)"]
  Platform --> Workspace["WorkspaceStore"]
  Workspace --> Runs["AgentRunStore"]
  Workspace --> EngineStore["EngineStore"]
  Workspace --> Projects["DeveloperProjects"]
  Workspace --> ConnectorStore["ConnectorStore"]
  Workspace --> SQLite[("SQLite")]
```

## Layers

- `src/client`: React/Vite interface, including the virtual office.
- `src/server`: Hono routes, services and persistence.
- `src/shared`: cross-layer contracts and Zod schemas.
- `Store`: the original task, routine, memory and settings store.
- `WorkspaceStore`: owner-scoped domain stores sharing one SQLite file.
- `Platform`: constructs services, recovers work, protects secrets and mounts routes.
- `DotAgent`: the conversational TanStack AI loop with tools and approvals.
- `AgentRunner`: leases, starts, retries and recovers background AgentRuns.
- `DeveloperService`: authorized project inspection, edits, commands and validation.
- `ConnectorRegistry`: connector OAuth, permissions, approvals and developer execution.
- `EngineRegistry`: static engine descriptors plus optional adapter factories.

## Engine concepts

- **Engine**: execution backend ID such as `opencode`, `codex` or `jules`.
- **Provider**: the model vendor or gateway, such as `nvidia`, `deepseek` or `openai`.
- **Model**: the provider model ID selected for an engine.
- **Connection**: engine-specific credentials and configuration. Credentials are references only.
- **Job**: a durable coding objective. Jobs survive restarts and are idempotent.
- **Attempt**: one engine/provider/model execution of a job. Recovery may add another attempt.
- **Checkpoint**: safe continuation evidence. Payloads are sealed when present.
- **Artifact**: patch, commit, pull request, log, report or other output.

Engine IDs, provider IDs and model IDs must remain separate. A Dot can select a primary target and ordered fallbacks.

## Adapter contract

`src/server/engines/contract.ts` defines:

- `validateConnection`
- `discoverCapabilities`
- `createSession`
- `executeTask`
- `getStatus`
- `streamEvents`
- `cancelTask`
- `resumeTask`
- `collectArtifacts`
- `healthCheck`

`EngineAdapterDependencies` injects environment values, a credential-reference resolver, an optional command runner and an optional OpenCode executable path. `runEngineCommand` in `src/server/engines/process.ts` handles timeouts, cancellation, process-group termination and bounded output.

Capabilities are `supported`, `partial` or `unsupported`. A missing adapter or unsupported operation must fail explicitly. OpenCode and Codex adapters are installed and validated. Google Jules integration is suspended due to announced service closure.

## Phase 02 OpenCode adapter

The OpenCode adapter targets `1.19.6` and isolates its V1 configuration shape from the rest of the application.

- Execution uses `opencode run --format json --dir <project> --model <provider>/<model>`. Reasoning maps to `--variant`, an optional configured agent maps to `--agent`, and autonomous or `never` approval modes add `--auto`.
- Configuration is injected through `OPENCODE_CONFIG_CONTENT`; no config file is written. Provider credentials use the placeholder `{env:OPENCODE_ENGINE_API_KEY}`, while the actual value is passed only in the child environment.
- The child environment is allowlisted to runtime variables and known provider variables. Server secrets such as `CONNECTOR_ENCRYPTION_KEY` are not inherited by the engine process.
- `opencode models --verbose` supplies provider/model discovery. Models without text output are excluded; tool-calling, context/output limits and reasoning variants are mapped when reported. NVIDIA NIM provider is available but disabled by default; enable via connection config.
- `opencode` has no session-create command. `createSession` returns a `pending:<uuid>` placeholder and the real session ID is captured from the first run. Resume requires that real ID.
- Status and historical events use `opencode export <session> --sanitize`; this is a replay, not a live event stream.
- Cancellation only applies to an active adapter-owned process. Artifacts are summarized from the sanitized export; no native artifact API is assumed.
- Connection tests verify the CLI and model catalog but do not prove provider credentials, billing or quota state.

## Phase 03 Codex adapter

The Codex adapter targets CLI `0.174.0` and uses the official JSONL event stream.

- Execution uses `codex exec --json --model <model> --cd <project>`. Sandbox mode (`read-only` or `workspace-write`) and approval policy (`never`, `on-request`) are set via `-c` config flags. Autonomous risk-based approvals use `approvals_reviewer="auto_review"`.
- Session resume uses `codex exec resume <thread-id> --json ...` with the same config flags. The real thread ID is captured from `thread.started`.
- Model discovery reads the official `codex debug models` catalog. Internal/hidden models (`visibility: "hide"`) are excluded. Reasoning levels are mapped to the shared `ReasoningLevel` set (`max`/`ultra` are not in the shared set and are dropped).
- Events are parsed from JSONL stdout: `thread.started`, `turn.started`, `item.*` (agent_message, reasoning, command_execution, file_change, mcp_tool_call, web_search, todo_list), `turn.completed` (usage), `turn.failed`, `error`. File-change events produce `file` artifacts.
- Usage is read from `turn.completed.usage` (`input_tokens`, `output_tokens`, `cached_input_tokens`). Cost is not reported by Codex and remains null.
- Child environment is allowlisted to safe runtime variables plus `CODEX_HOME`, `CODEX_CA_CERTIFICATE`, proxy variables. Credentials pass as `CODEX_API_KEY` when an `env:` reference is provided; ChatGPT CLI session is the default auth path.
- Connection test runs `codex --version`, `codex login status` (skipped when `CODEX_API_KEY` credential is present), and `codex debug models`. Real task execution is validated against the live service.
- Status, events and artifacts are cached in-memory per session; `getStatus`/`streamEvents`/`collectArtifacts` replay cached data. No live event stream is exposed.

## Phase 05 Engine Router

The Engine Router provides automatic engine selection, fallback, quota management, and recovery.

- **Per-Dot engine selection**: Each Dot config specifies a primary engine target and ordered fallbacks. The router iterates through targets until one succeeds.
- **Quota and rate-limit detection**: Engine errors with codes `quota_exhausted`, `rate_limited`, `timeout`, `capacity`, `network` are classified. Quota exhaustion and authentication failures trigger immediate fallback; retryable errors retry with exponential backoff before falling back.
- **Exponential backoff with jitter**: Configurable base delay (default 2s), multiplier (2x), max delay (60s), and jitter factor (0.2). Applied between retries on the same engine.
- **Circuit breaker**: Tracks failures per engine/connection. After 5 failures, the circuit opens for 60s, then enters half-open state requiring 2 successes to close. Prevents hammering unavailable engines.
- **Automatic engine switching**: On quota exhaustion, auth failure, or max retries exceeded, the router seamlessly switches to the next fallback target, preserving job context and progress.
- **Checkpoint-based recovery**: Jobs persist checkpoints with sealed payloads. Failed/cancelled jobs can be recovered from the latest safe checkpoint, resuming on the same or a different engine.
- **HTTP job execution**: `POST /engine-jobs` creates and starts a job; `POST /engine-jobs/:id/cancel` cancels the active attempt; `POST /engine-jobs/:id/recover` resumes from the latest checkpoint.

## Phase 01 persistence

`EngineStore` adds these tables to the shared SQLite database:

- `engine_connections`
- `engine_models`
- `dot_engine_configs`
- `engine_jobs`
- `engine_attempts`
- `engine_events`
- `engine_checkpoints`
- `engine_artifacts`
- `engine_approvals`

Properties:

- Jobs are scoped by owner and Dot. `idempotencyKey` prevents duplicate jobs for the same Dot.
- Attempts record the engine, provider, model, reasoning level, connection, external session and usage.
- Events are ordered per job and sanitized before persistence.
- Checkpoint payloads are sealed with `ConnectorVault` and an owner/job/checkpoint context. API responses expose checkpoint metadata only.
- Artifacts and approvals are persisted for inspection and recovery.
- `WorkspaceStore.deleteDotData()` removes all Dot-scoped engine data while retaining global connections.

## HTTP surface

Engine routes are mounted under `/api`:

- `GET /engines`
- `GET /engines/:engineId`
- `GET /engine-connections?dotId=`
- `POST /engine-connections`
- `PATCH /engine-connections/:id`
- `DELETE /engine-connections/:id`
- `POST /engine-connections/:id/test`
- `POST /engine-connections/:id/discover`
- `GET /dots/:dotId/engine`
- `PUT /dots/:dotId/engine`
- `DELETE /dots/:dotId/engine`
- `GET /engine-jobs?dotId=`
- `GET /engine-jobs/:id`

Connection responses use `EngineConnectionSummary`, which reports `credentialConfigured` and `credentialKind` but never `credentialRef`. Job detail does not return checkpoint payloads. Connection config rejects keys that look like raw secrets; use `credentialRef` instead.

## Security boundaries

- Raw credentials never enter API payloads, logs, prompts or the repository.
- `env:NAME` references resolve on the server. `vault:path` references remain unresolved until a generic vault secret backend exists; the adapter reports an auth error instead of guessing.
- OpenCode receives only an allowlisted environment plus the resolved engine credential. Provider configuration contains an environment placeholder, never the raw key.
- Platform secrets are registered with `EngineStore.protectSecrets()` for event/artifact redaction.
- Checkpoints with payloads require a configured `CONNECTOR_ENCRYPTION_KEY`; without it, checkpoint creation with a payload fails rather than storing plaintext.
- Project repository selections must be authorized for the Dot through `DeveloperProjects`.
- Execution must respect project policies, approvals and existing developer authorization.

## Phase roadmap

1. **Phase 01**: contracts, descriptors, registry, persistence, configuration routes and wiring. Implemented.
2. **Phase 02**: OpenCode 1.19.6 adapter, V1 config generation, provider/model discovery, connection tests and real CLI validation. Implemented.
3. **Phase 03**: Codex CLI 0.174.0 adapter, JSONL event parsing, session resume, model discovery, ChatGPT/API-key auth, real execution validation. Implemented.
4. **Phase 04**: Google Jules v1alpha adapter. **Suspended** due to announced service closure.
5. **Phase 05**: Engine Router, fallbacks, rate limits, backoff, circuit breaker and recovery. Implemented.
6. **Phase 06**: Engine Manager UI and per-Dot configuration.
7. **Phase 07**: virtual-office and autonomous task integration.
8. **Phase 08**: full tests, security review and operational documentation.

## Known limits

- OpenCode and Codex adapters are installed and validated. Google Jules integration is suspended.
- Engine job creation/execution is exposed via HTTP API (`POST /engine-jobs`, `POST /engine-jobs/:id/cancel`, `POST /engine-jobs/:id/recover`).
- Connection tests do not prove provider credentials or quota state. Run a real task to exercise credentials.
- Model discovery is stored after test/discover and is not populated at startup.
- Fallback routing, usage-limit detection and automatic engine switching are implemented.
- The UI does not yet expose engine selection.
- NVIDIA NIM provider in OpenCode is disabled by default; enable via connection config.
- Circuit breaker state is in-memory and not persisted across restarts.
- Checkpoint recovery across different engine types is not yet supported (resumes on same engine).
