# AGENTS.md

## Purpose

Tkila Dots is a self-hosted OpenDots fork adding a multi-engine autonomous coding system. Engines are execution backends (OpenCode, Codex); providers and models are separate selections. Do not collapse those concepts. Google Jules integration is suspended due to announced service closure.

## Commands

- `npm run dev` starts the Hono backend and Vite client.
- `npm run typecheck` checks all TypeScript.
- `npm run lint` runs ESLint.
- `npm test` runs Vitest.
- `npm run build` builds the client and server.
- `npm run check-format` checks Prettier formatting.
- Focused test example: `npx vitest run tests/engines.test.ts`.

Use Node.js 24. Some process-recovery tests need a larger timeout when the machine is busy: `npx vitest run tests/agent-run-recovery.test.ts --testTimeout=30000`.

## Architecture

- React/Vite client in `src/client`.
- Hono API and backend services in `src/server`.
- Shared contracts and Zod schemas in `src/shared`.
- SQLite uses native `node:sqlite`; the database file is shared by `Store` and `WorkspaceStore`.
- `WorkspaceStore` owns domain stores: developer projects, AgentRuns, connectors, engines, pages, computers and Dot capabilities.
- `Platform` wires services, secrets, runtime, recovery and routes.
- `DotAgent` is the TanStack AI orchestration loop. `AgentRunner` leases and recovers background runs.
- `DeveloperService` performs authorized project work. Docker sandbox validation does not write back to the real project; local edits do.

## Engine subsystem

- Shared types: `src/shared/engines.ts`.
- Adapter contract and registry: `src/server/engines/contract.ts`.
- Static descriptors: `src/server/engines/descriptors.ts`.
- Process runner: `src/server/engines/process.ts`.
- OpenCode adapter: `src/server/engines/opencode.ts`.
- Persistence: `src/server/engines/store.ts`.
- HTTP configuration and connection-test routes: `src/server/engine-routes.ts`.
- OpenCode and Codex adapters are implemented and validated. Google Jules is suspended due to announced service closure.
- Capabilities must stay honest: `supported`, `partial` or `unsupported`. Never simulate an unsupported provider operation.
- Keep engine IDs separate from provider IDs and model IDs.
- Credentials are references (`env:NAME` or `vault:path`), never raw secrets in API payloads, logs, prompts or the repository.
- Checkpoint payloads are sealed with `ConnectorVault` when a payload is present.
- API responses must not expose `credentialRef`.

## Rules for changes

- Do not reread the whole repository when a targeted search is enough.
- Consult official documentation for each external engine before implementing its adapter.
- Reuse existing stores, components, validation and security patterns.
- Preserve current behavior and tests unless the requested change explicitly replaces it.
- Do not invent quotas, limits, cancellation behavior or provider capabilities.
- Run typecheck, lint and focused tests after code changes. Run the full suite before declaring a phase complete.
- Update `ARCHITECTURE.md`, `REPO_MAP.md`, `PROGRESS.md` and `.env.example` when behavior or setup changes.
- Do not commit, push or create a PR unless explicitly requested.
- Ask only for real blockers, required credentials or approval-gated operations.

## Current phase

Phase 01 is implemented: contracts, descriptors, registry, SQLite persistence, configuration routes, workspace/platform wiring and tests. Phase 02 is implemented for OpenCode 1.19.6: adapter, V1 config generation, process runner, provider/model discovery, connection test/discover routes, and real CLI validation. Phase 03 is implemented for Codex CLI 0.174.0: adapter, JSONL event parsing, session resume, model discovery via `codex debug models`, ChatGPT/API-key auth, real execution validation. Phase 05 is implemented: Engine Router with per-Dot primary/fallback selection, quota/rate-limit detection, exponential backoff with jitter, circuit breaker, automatic engine switching on failure, and checkpoint-based recovery. NVIDIA NIM provider is available in OpenCode but disabled by default. Google Jules integration is suspended due to announced service closure. The adapter system in `src/server/engines/contract.ts` supports adding new engines.
