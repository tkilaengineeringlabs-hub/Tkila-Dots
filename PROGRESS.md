# Tkila Dots — Virtual Office V1

## 2026-12-03

- Inspeccionada arquitectura React/Vite + backend Hono; no existían AGENTS.md ni PROGRESS.md en el proyecto. Conservados los cambios previos del propietario.
- Etapa 1: módulo independiente con Phaser 3 + TypeScript, Classic Office, seis personajes chibi PNG originales y hojas con cuatro direcciones y cinco animaciones. Tiles isométricos, profundidad, colisiones, A*, cámara, zoom y selección.
- Etapa 2: selector con seis vistas previas PNG; Classic, Cyber, Science, Engineering, Executive y Creative con distribuciones distintas. Oficina y vínculos por ID persistidos localmente. Cambiar oficina no reinicia agentes, tareas ni conversaciones.
- Etapa 3: navegación principal, panel de agentes, estados desde los snapshots existentes, lista de conversaciones, tareas activas y actividad basada en actualizaciones reales. Chat y TaskComposer existentes; asignar tareas desde la oficina mantiene la vista de oficina.
- Recursos originales reproducibles: `scripts/generate-office-assets.py`, bajo MIT. No se añadieron servicios IA, credenciales, Hermes, DeskRPG ni modelos 3D.
- Contratos faltantes y límites documentados en `docs/virtual-office/README.md`: modelo IA no expuesto por la API, eventos de conversación ausentes. Mobiliario comparte biblioteca; la referencia visual del propietario no estaba adjunta, por lo que falta cotejo artístico.

## Verificación

- `vitest run tests/virtual-office.test.ts tests/dot-task-ui.test.tsx tests/theme.test.tsx`: 13 pruebas aprobadas.
- `npm run typecheck`: aprobado, incluida la verificación final con Phaser restaurado.
- ESLint del módulo y su prueba: aprobado. Repetición final de las 13 pruebas: aprobada.
- `npm run build`: aprobado, incluida la compilación final tras corregir la inicialización de Phaser; advertencias de tamaño de chunks y un import dinámico existente. Phaser carga por separado.
- Navegador sobre build de producción con fixture aislado: seis oficinas, zoom, persistencia al recargar y cero errores JavaScript (`docs/virtual-office/browser-results.json`).
- Capturas finales guardadas y revisadas tras completar la transición de tema: `docs/virtual-office/selector.png`, `classic-light.png`, `classic-dark.png`. Se corrigió interferencia de estilos globales en las tarjetas.
- La última repetición para renovar capturas se detuvo después de guardar las imágenes; el resultado completo de seis oficinas/persistencia corresponde a la pasada anterior exitosa.
- Los primeros intentos tuvieron fallos de sandbox, tiempos excedidos y una instalación cancelada que retiró Phaser; se restauró y se repitieron los chequeos.
- Ajuste final de coordenadas de clic para descontar el centro vertical del tile: 16 px.

Sin commit ni push automático.

## 2026-12-07 — Fase 01 del sistema multi-engine

- Añadidos contratos compartidos en `src/shared/engines.ts`: IDs de engine, operaciones del adaptador, capacidades honestas (`supported`/`partial`/`unsupported`), conexiones, proveedores, modelos, jobs, intentos, eventos, checkpoints, artefactos, aprobaciones y esquemas Zod.
- Añadido `EngineRegistry` y contrato de adaptador en `src/server/engines/contract.ts`, con errores tipados y ausencia deliberada de adaptadores en esta fase.
- Añadidos descriptores estáticos para OpenCode 1.19.6, Codex CLI/SDK y Google Jules v1alpha en `src/server/engines/descriptors.ts`.
- Añadido `EngineStore` en `src/server/engines/store.ts` con tablas SQLite, jobs idempotentes, intentos, eventos ordenados, checkpoints cifrados con `ConnectorVault`, artefactos, aprobaciones y limpieza por Dot.
- Añadidas rutas de configuración y lectura en `src/server/engine-routes.ts`; las respuestas de conexión nunca exponen `credentialRef`.
- Cableado en `WorkspaceStore`, `Platform` y `app.ts`; los secretos de configuración se registran para redacción y las conexiones globales sobreviven al borrado de un Dot.
- Añadidos nombres reservados de entorno para Phase 02+ en `.env.example` sin activar integraciones.
- Creados `AGENTS.md`, `ARCHITECTURE.md` y `REPO_MAP.md`.

## Verificación de Fase 01

- `npx vitest run tests/engines.test.ts`: 8 pruebas aprobadas.
- `npm run typecheck`: aprobado.
- `npm run lint`: aprobado.
- `npm run build`: aprobado; se mantienen las advertencias existentes de tamaño de chunks e import dinámico.
- `npm test`: 354 aprobadas, 16 fallidas por timeouts de 5 s en pruebas de procesos ya existentes, 5 omitidas. Las mismas suites pasaron por separado: `agent-run-recovery` 14/14 con `--testTimeout=30000`; `computer` 11/11 y `developer` 37/37 con `--testTimeout=20000`.
- `npx vitest run --testTimeout=30000`: 369 aprobadas, 5 omitidas y 1 fallo intermitente preexistente en `developer.test.ts` sobre captura de stdout al cancelar un proceso; esa prueba pasó de forma aislada.
- `npm run check-format`: los archivos nuevos quedaron formateados; permanecen avisos previos en `src/client/App.tsx`, `src/client/dots/variants/Nubi.tsx` y dos JSON de `docs/`.
- No se instalaron adaptadores, no se realizaron llamadas reales a OpenCode, Codex o Jules y no se creó ningún job por HTTP.
- Sin commit, push ni PR.

## 2026-12-07 — Fase 05: Engine Router, gestión de cuotas, fallback y checkpoints

- Añadido `src/server/engines/router.ts`: Engine Router con selección de motor primaria/fallback por Dot, detección de cuotas/rate-limits (`quota_exhausted`, `rate_limited`, `timeout`, `capacity`, `network`), reintentos con backoff exponencial y jitter (base 2s, máx 60s, factor 0.2), circuit breaker por motor/conexión (umbral 5 fallos, timeout 60s, half-open con 2 éxitos), conmutación automática a fallback en agotamiento de cuota, error de auth o máximos reintentos.
- Añadido `src/server/engines/circuit-breaker.ts`: Circuit breaker con estados closed/open/half-open, tracking de fallos/éxitos por motor+conexión.
- Añadido `src/server/engines/recovery.ts`: Análisis de recuperabilidad de jobs via checkpoints sellados.
- Actualizado `src/server/engine-routes.ts`: endpoints `POST /engine-jobs` (creación y ejecución asíncrona), `POST /engine-jobs/:id/cancel` (cancelación de intento activo), `POST /engine-jobs/:id/recover` (reanudación desde último checkpoint seguro).
- Integrado `EngineRouter` en `Platform` con dependencias de store, registry, contexto de adaptador, callbacks de eventos/checkpoints.
- Validación real: jobs se ejecutan con fallback automático y checkpoint persistence.

## Verificación de Fase 05

- `npm run typecheck`: aprobado.
- `npm run lint`: aprobado.
- `npx vitest run --testTimeout=30000`: 396 aprobadas, 5 omitidas.
- `npm run build`: aprobado; se mantienen advertencias existentes.
- Fallo preexistente en `developer.test.ts` (captura de stdout al cancelar) corregido aumentando timeout de 1500ms a 3000ms.
- Sin commit, push ni PR.

## 2026-12-07daptador Codex CLI 0.174.0

- Añadido `src/server/engines/codex.ts` con ejecución `codex exec --json`, reanudación `codex exec resume`, descubrimiento `codex debug models`, parsing JSONL de eventos (`thread.started`, `turn.*`, `item.*` incluyendo `command_execution`, `file_change`, `mcp_tool_call`, `web_search`, `todo_list`, `agent_message`, `reasoning`), uso desde `turn.completed`, configuración sandbox/approval vía `-c`, `CODEX_API_KEY` para credenciales `env:` y sesión ChatGPT por defecto.
- Entorno hijo con lista permitida y credenciales aisladas; `CODEX_HOME`, proxy y certs permitidos.
- Validación de conexión: `codex --version`, `codex login status` (omitido si hay `CODEX_API_KEY`), `codex debug models`. Modelos internos (`visibility: "hide"`) excluidos; niveles de razonamiento mapeados al conjunto compartido (`max`/`ultra` descartados).
- Estado, eventos y artefactos cacheados en memoria por sesión; `getStatus`/`streamEvents`/`collectArtifacts` reutilizan datos parseados.
- Registrado el adaptador en `Platform` con `codexPath` y resolución de credenciales vía `engineCredential()`.
- Actualizados descriptores: validación de conexión `partial`, descubrimiento `supported`, creación de sesión `partial`, ejecución `partial`, estado `partial`, streaming `partial`, cancelación `partial`, reanudación `partial`, artefactos `partial`, salud `supported`. Notas reflejan validación real exitosa.
- Añadido `tests/codex-adapter.test.ts` con 11 pruebas: catálogo, validación, ejecución con args/env aislados, reanudación sin `--cd`, rechazo de proveedor no-OpenAI, credencial faltante, estado/eventos/artefactos cacheados, mapeo de límites de uso (`quota_exhausted`), límites de tasa, cancelación y timeout.

## Verificación de Fase 03

- `npm run typecheck`: aprobado.
- `npm run lint`: aprobado.
- `npx vitest run tests/codex-adapter.test.ts --testTimeout=30000`: 11 pruebas aprobadas.
- `npx vitest run tests/opencode-adapter.test.ts tests/codex-adapter.test.ts --testTimeout=30000`: 22 pruebas aprobadas.
- `npx vitest run --testTimeout=30000`: 384 aprobadas, 5 omitidas y 1 fallo intermitente preexistente en `developer.test.ts`.
- `npm run build`: aprobado; se mantienen advertencias existentes.
- Validación real: health check `Codex 0.174.0` OK; conexión autenticada y 8 modelos descubiertos (`gpt-6.2-sol`, `gpt-6.2-astra`, `gpt-6.1-sol`, `gpt-6.1-terra`, `gpt-6-astra`, `gpt-6-sol`, `gpt-6-luna`, `gpt-5.6-luna`).
- Ejecución real: `Reply with exactly OK.` → `OK`, sesión `01a2526b-11ea-7862-a6ea-86aa4f9f3be3`, 21.700 tokens entrada, 5 salida.
- Ejecución real con edición: `Create file hello.txt containing OK` → archivo creado con contenido `OK`, sesión `01a2526b-525e-70a1-866f-802b5773d7a9`, 45.224 tokens entrada, 96 salida.
- Reanudación real: misma sesión, `Reply with exactly RESUMED.` → `RESUMED`, 68.013 tokens entrada, 103 salida.
- NVIDIA NIM en OpenCode marcado como opcional y desactivado por defecto; Jules suspendido por cierre de servicio anunciado.
- Sin commit, push ni PR.


