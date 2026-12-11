# Repository map

## Top level

- `src/client/`: React/Vite application, chat, pages, Dot management and virtual office.
- `src/server/`: Hono backend, services, persistence and routes.
- `src/shared/`: contracts and Zod schemas shared by client and server.
- `tests/`: Vitest tests and fixtures.
- `docs/`: setup, feature and verification documentation.
- `scripts/`: asset generation and operational scripts.
- `data/`: local SQLite data; not source.
- `PROGRESS.md`: implementation history and verification notes.
- `ARCHITECTURE.md`: system design and engine subsystem boundaries.
- `AGENTS.md`: repository-specific agent instructions.

## Backend entry points

- `src/server/index.ts`: environment configuration, Store/Workspace/Platform construction, HTTP server and shutdown.
- `src/server/app.ts`: API middleware, route mounting, task/state/settings endpoints.
- `src/server/platform.ts`: service wiring, recovery, secret protection, CopilotKit runtime.
- `src/server/platform-config.ts`: `PlatformConfig` and setup status.
- `src/server/workspace.ts`: owner-scoped SQLite domain stores and Dot deletion.
- `src/server/store.ts`: original task/routine/memory/settings persistence.
- `src/server/runner.ts`: original task runner.

## Agent execution

- `src/server/dot-agent.ts`: TanStack AI orchestration loop and tool execution.
- `src/server/agent-runs/store.ts`: durable AgentRun checkpoints, steps and recovery state.
- `src/server/agent-runs/runner.ts`: AgentRun leases and background execution.
- `src/server/agent-runs/project-recovery.ts`: project write reconciliation.
- `src/server/headless.ts`: conversation turn bridge.
- `src/shared/agent-runs.ts`: AgentRun contracts and limits.
- `tests/agent-runs.test.ts`: AgentRun persistence and tool behavior.
- `tests/agent-run-recovery.test.ts`: real SIGKILL recovery tests; use `--testTimeout=30000` on busy machines.
- `docs/agent-runs.md`: AgentRun behavior.
- `docs/agent-run-recovery.md`: recovery guarantees.

## Developer subsystem

- `src/server/developer/store.ts`: authorized projects, sandboxes and Dot grants.
- `src/server/developer/service.ts`: project tools, local edits, Docker validation and commands.
- `src/server/developer/routes.ts`: project authorization and inspection routes.
- `src/server/developer/contract.ts`: write contracts and recovery classification.
- `src/shared/developer.ts`: developer tool schemas and policies.
- `tests/developer.test.ts`: developer authorization and command tests.
- `docs/developer-and-delete-dot.md`: project and deletion behavior.

## Connectors and approvals

- `src/server/connectors/store.ts`: accounts, permissions, executions and approvals.
- `src/server/connectors/registry.ts`: connector adapters and tool execution.
- `src/server/connectors/vault.ts`: AES-256-GCM credential sealing.
- `src/server/connectors/routes.ts`: OAuth and approval routes.
- `src/shared/connectors.ts`: connector contracts.
- `tests/connectors.test.ts`: connector and approval tests.

## Engine subsystem (Phase 01 + OpenCode + Codex + Phase 05 Router)

- `src/shared/engines.ts`: engine/provider/model/connection/job/attempt/event/checkpoint/artifact/approval contracts and schemas.
- `src/server/engines/contract.ts`: adapter interface, adapter errors and `EngineRegistry`.
- `src/server/engines/descriptors.ts`: OpenCode and Codex descriptors (Jules suspended).
- `src/server/engines/process.ts`: bounded command runner with timeout, abort and process-group termination.
- `src/server/engines/opencode.ts`: OpenCode 1.19.6 adapter, V1 config, model discovery, run/export parsing and session handling.
- `src/server/engines/codex.ts`: Codex 0.174.0 adapter, JSONL event parsing, session resume, model discovery and execution.
- `src/server/engines/store.ts`: SQLite engine persistence, sanitization, sealing and Dot cleanup.
- `src/server/engines/router.ts`: Engine Router with primary/fallback selection, quota detection, backoff, circuit breaker.
- `src/server/engines/circuit-breaker.ts`: Circuit breaker per engine/connection.
- `src/server/engines/recovery.ts`: Checkpoint-based job recovery analysis.
- `src/server/engine-routes.ts`: engine configuration, connection test/discover, job creation/cancellation/recovery.
- `tests/engines.test.ts`: descriptor honesty, credential redaction, config validation, persistence, sealing and cleanup.
- `tests/opencode-adapter.test.ts`: config isolation, discovery parsing, run/session handling and status/export behavior.
- `tests/opencode-routes.test.ts`: connection test/discover routes, secret rejection and credential failures.
- `tests/codex-adapter.test.ts`: config isolation, catalog parsing, run/resume handling, status/events/artifacts and error mapping.
- `ARCHITECTURE.md`: engine lifecycle, tables and security boundaries.
- `.env.example`: `OPENCODE_PATH`, `CODEX_PATH`, provider keys (NVIDIA, DeepSeek), reserved Jules names.

## Other domain stores

- `src/server/pages.ts`, `src/server/page-service.ts`, `src/server/page-routes.ts`: pages and page chat.
- `src/server/computer-store.ts`, `src/server/computer-service.ts`, `src/server/computer-routes.ts`: per-Dot computers.
- `src/server/dot-capabilities.ts`, `src/server/dot-capability-routes.ts`: skills, tools and knowledge.
- `src/server/dot-task-routes.ts`: Dot task lifecycle.
- `src/server/routine-routes.ts`, `src/server/routine-scheduler.ts`: recurring routines.
- `src/server/voice.ts`: realtime speech.
- `src/server/slack-channel.ts`: Slack Channels integration.

## Client areas

- `src/client/App.tsx`: application shell, navigation and settings surfaces.
- `src/client/dots/`: Dot management, appearance and variants.
- `src/client/tasks/`: task lists, detail views and composer.
- `src/client/agent-runs/`: AgentRun activity UI.
- `src/client/approvals/`: approval cards and decisions.
- `src/client/capabilities/`: Dot skills, tools and knowledge UI.
- `src/client/connectors/`: connected-account UI.
- `src/client/developer/`: project and developer approval UI.
- `src/client/routines/`: routine UI.
- `src/client/editor/`: page editor components.
- `src/client/virtual-office/`: virtual office scene and panels.
- `src/client/i18n/`: localized strings.

## Commands

- `npm run dev`
- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run build`
- `npm run check-format`
- `npx vitest run tests/engines.test.ts tests/opencode-adapter.test.ts tests/opencode-routes.test.ts tests/codex-adapter.test.ts`
- `npx vitest run tests/agent-run-recovery.test.ts --testTimeout=30000`
