# AgentRun persistente

## Arquitectura anterior y reutilizada

DotAgent ya ejecutaba un loop multi-tool real mediante BuiltInAgent/TanStack y el adaptador OpenAI existente. Skills instaladas, Knowledge recuperado y Memories autorizadas entraban en ese contexto. ConnectorRegistry filtraba/revalidaba tools externas, cifraba propuestas y ejecutaba approvals una sola vez. Tasks tenían leases e historial; RoutineScheduler persistía ocurrencias y evitaba solapamientos. La continuación de una Task después de aprobación dependía de un nuevo turno con evidencia agregada al prompt, sin un checkpoint propio del loop.

Esta fase observa ese mismo loop con ChatMiddleware. No crea otro planner, OAuth, approval system, scheduler, vector store ni motor de herramientas. AgentRunner usa el mantenimiento backend del Runner existente y un callback de ejecución, fuera del ciclo HTTP.

## SQLite y estados

WorkspaceStore añade `agent_runs` y `agent_run_steps` en su misma SQLite. La migración es aditiva; no borra Dots, Tasks, runs anteriores, aprobaciones ni datos.

AgentRun guarda owner privado, Dot, sourceType (`chat`, `task`, `routine`), sourceId, threadId, taskId/routineId opcionales, objetivo, fechas, contadores acumulativos, resumeCount, waitingApprovalId, resultado, error y checkpoint privado. El origen es único por owner/sourceType/sourceId. Chat usa conversación + ID del mensaje original; Task/Routine usa la Task existente. Un nuevo mensaje del usuario representa otro trabajo, no reemplaza un Run pendiente.

Estados: queued, running, waiting_approval, waiting_tool, completed, failed, cancelled. waiting_tool conserva la interacción cliente que ya soporta CopilotKit; no finge ejecución autónoma de una herramienta que requiere UI.

Los pasos operacionales registran model/tool/approval/system, tool/capability, rutas relativas seguras, exitCode reales, estados, fechas y conteos reales cuando la respuesta contiene arrays. No almacenan ni muestran razonamiento interno. El resultado final es la respuesta del loop basada en sus outputs reales; una escritura solo tiene comprobante verificado cuando el ejecutor/proveedor ya lo confirmó.

## Checkpoint y continuación

Los hooks guardan mensajes visibles del protocolo y tool calls/results en límites del modelo y herramientas. Eliminan campos thinking, reasoning, chainOfThought, thoughtSignature y campos de credenciales, incluso dentro de outputs JSON serializados. Los valores secretos configurados se redactan en strings y resultados; argumentos que contienen esos secretos se rechazan antes de reservar o ejecutar. No guardan system prompts ni secretos de configuración. Mensajes/outputs privados usan ConnectorVault AES-GCM con AAD de owner/Run cuando la clave ya está configurada. Sin Vault configurado, los checkpoints locales quedan privados en SQLite, **sin cifrado adicional en reposo**; las APIs nunca los entregan. Los argumentos necesarios para continuar pueden contener información privada del usuario. Protege el archivo/volumen o configura la clave existente antes de usar datos sensibles.

Una tool sensible crea la ApprovalRequest existente y el Run queda waiting_approval. El checkpoint conserva callId y argumentos; no se ejecuta esa operación desde el modelo. La aprobación la ejecuta ConnectorRegistry con su mecanismo one-shot ya existente. Al tener evidencia completed, AgentRunner/Task runner reemplazan el resultado pendiente en el checkpoint y continúan **el mismo Run**. La actualización de checkpoint/paso/estado se hace dentro de un savepoint SQLite. No se vuelve a enviar el objetivo como un trabajo nuevo al loop.

Las aprobaciones internas de Task/Computer/Page se reanudan usando su ejecutor original, argumentos persistidos, validación de schema y autorización actual. Las herramientas internas que requieren aprobación en chat mantienen su limitación existente a Tasks; esta fase no inventa otro approval system para ellas.

## Idempotencia y seguridad

Cada callId tiene una reserva SQLite anterior a la ejecución y hash canónico de argumentos. Cambiar argumentos de ese callId se rechaza. Outputs exitosos se reutilizan. En el mismo Run, otra llamada de escritura con igual herramienta/argumentos también reutiliza el resultado aunque el modelo invente otro callId. No se considera autorización permanente: cada llamada vuelve a validar permisos y herramientas disponibles.

ConnectorRegistry conserva identidad exacta owner/Dot/cuenta/tool/capability/argumentos autenticados, expiración y CAS pending→approved→executing. Las propuestas nuevas también vinculan approvalMode; cambios de política/permisos/conexión mientras esperan bloquean la continuación. El checkpoint no entrega tokens al modelo o al frontend. La actividad pública muestra únicamente códigos operacionales seguros, nombres de tools, estados y conteos, nunca argumentos ni outputs privados.

**No hay transacción distribuida exactly-once entre SQLite y Google/Computer.** Si un efecto externo estaba reservado/en ejecución al perder el proceso o la respuesta, el Run falla como uncertain_effect y se bloquea Retry. Se debe inspeccionar el proveedor antes de pedir explícitamente otro trabajo. Nunca se repite automáticamente una escritura incierta. Una escritura fallida/inconclusa también bloquea el retry general; una escritura completada permanece en el journal y no se repite al continuar después de un fallo del modelo.

## Chat, Tasks, Routines y Actividad

Chat puede hacer varias tools en el loop que ya tenía. Después de aprobación, el backend continúa sin otro mensaje del usuario; guarda el resultado final y la UI lo recupera mediante el polling de state existente. Chat muestra esa continuación persistida además del comprobante determinista de approval. Los siguientes turnos reciben hasta tres resultados recientes de continuaciones como contexto no confiable, no como órdenes para repetir acciones. No se falsifica un mensaje remoto de Intelligence: la continuación final vive en la SQLite local y su representación web; replicarla como mensaje nativo a otros canales/Intelligence queda pendiente.

Task persiste su AgentRun al crearla y usa su identidad y lease existentes; `Platform.turn` ejecuta el mismo DotAgent directamente para dot_task, sin HTTP al propio servidor; WAITING_FOR_APPROVAL conserva la Task. Al aprobar se reencola la misma Task y DotAgent sustituye el nuevo input técnico por el checkpoint. Routine sigue creando DotTasks con routineId y la misma política skip: una Task esperando aprobación sigue activa y bloquea otro solapamiento. nextRunAt no cambia por aprobar/reintentar un Run.

Programación y actividad añade listado de Runs con objetivo, Dot, origen, estado, inicio, última actividad y timeline real; incluye navegación a Task/conversación/aprobación y acciones cancelar/reintentar. El detalle de Task usa AgentRunSteps cuando existen, y conserva eventos legacy como fallback. No hay progreso porcentual ficticio. El listado devuelve todos los Runs activos y los 100 más recientes; los anteriores permanecen en SQLite y se pueden consultar por ID. Polling existente de state y consultas de detalle (3 s para Run, 2 s para Task) son presentación; toda ejecución/programación vive en Node.

API bajo las protecciones existentes de owner token/origin/host:

- GET /api/agent-runs
- GET /api/agent-runs/:id → metadatos y pasos seguros
- POST /api/agent-runs/:id/cancel — JSON {}
- POST /api/agent-runs/:id/retry — JSON {}

## Cancelación, límites y reinicio

Cancelar marca cancelled, impide nuevas calls, aborta operaciones activas cuando el transporte lo permite, invalida la aprobación pendiente y cancela la Task asociada. No revierte efectos ya realizados ni promete cancelar un HTTP que el proveedor ya aceptó. Los resultados de operaciones que finalicen durante la cancelación se registran cuando llegan.

Retry solo acepta failed con checkpoint y sin efectos inciertos/fallidos pendientes. Reutiliza el mismo Run y journal. No reinicia contadores. Los límites por defecto son 20 iteraciones, 40 calls y 90 s por segmento activo; tiempo esperando aprobación no consume ese segmento. `PlatformConfig.agentRunLimits` y AGENT_RUN_MAX_ITERATIONS / AGENT_RUN_MAX_TOOL_CALLS / AGENT_RUN_TIMEOUT_MS permiten límites positivos configurables. El Runner de DotTasks comparte timeoutMs; research conserva su límite existente. El checkpoint tiene un máximo de 2 MB. Alcanzar límites falla visiblemente; no se recomienda retry sin revisar el objetivo/configuración.

Un workerPid privado evita recuperar un run perteneciente a otro proceso local todavía vivo (ESRCH indica proceso terminado; permisos inciertos bloquean la toma). No es coordinación distribuida ni heartbeat. Al arrancar WorkspaceStore: waiting_approval queda persistido; queued continúa; running con checkpoint seguro vuelve a queued; running sin checkpoint o con escritura incierta falla; waiting_tool sigue esperando el resultado interactivo. El journal impide repetir efectos exitosos al recuperar un límite anterior. Platform reconcilia inmediatamente leases abandonados con el journal: resultado completado se restaura; run seguro queued reencola la misma Task; fallo/efecto incierto bloquea replay. Tasks vuelven a tomar su lease mediante Runner; Chat queued lo recoge AgentRunner. Si Node está apagado no hay ejecución. El scheduler recupera las ocurrencias persistidas como antes.

## Producción/cloud y validación

AgentRunner ya recibe una función ejecutora y puede alojarse posteriormente en un worker. V1 es una sola instancia; no es un scheduler distribuido. Para cloud faltan leases/heartbeat del worker y coordinación entre procesos, supervisión siempre activa, almacenamiento durable/backups, autenticación de usuarios/dispositivos sobre TLS y publicación de resultados en otros canales. Un estado incierto del proveedor requiere reconciliación específica, no replay indiscriminado. Las tools Computer dependen de sus servicios reales y las tools cliente de UI no se vuelven server-side automáticamente.

Las pruebas usan SQLite temporal, DotAgent/TanStack reales, Registry, aprobaciones y contratos HTTP aislados mediante fixtures. No envían correos ni modifican una cuenta Google real. Comprueban multi-tool, pausa/continuación, identidad, restart, cancelación, límites, permisos, desconexión, one-shot, efectos inciertos, ausencia de secretos en DTO y Tasks/Routines. Para validación real usa el OAuth/permisos ya configurados, solicita una tarea de varios pasos y aprueba la operación exacta; no requiere reconectar Google ni modificar secretos.

## Archivos de esta fase

Creados: src/shared/agent-runs.ts; src/server/agent-runs/{store,middleware,runner}.ts; src/client/agent-runs/{RunTimeline,RunActivity}.tsx y runs.css; tests/agent-runs.test.ts; este documento.

Modificados: src/server/{workspace,dot-agent,platform,platform-config,app,routine-scheduler}.ts; src/server/connectors/{registry,store}.ts; src/shared/types.ts; src/client/{App,Chat}.tsx; src/client/routines/WorkActivity.tsx; src/client/tasks/TaskDetail.tsx; src/client/i18n/{en,es}.ts. También se ajustó el fixture de tests/dot-capabilities.test.ts para que cada nuevo turno tenga su propio ID de mensaje, como en el chat real. Sin dependencias nuevas, cambios a OAuth/Vault/.env, commit ni push.

## Verificación de esta ampliación

Se documentó la inspección en `persistent-agent-runs-inspection.md`. El reporte actual, archivos modificados y pruebas están en `persistent-agent-runs-report.md`. `persistent-agent-runs-live-results.json` contiene la prueba real mediante Chrome y el backend existente: Task creada por HTTP, pestaña cerrada durante RUNNING, mismo run completado, reapertura + reload, lint/build exitCode 0. No se editaron archivos del proyecto manualmente; ejecutó DotAgent con gpt-5.4-mini y Developer Tools LOCAL_AUTHORIZED. Se conservan Docker y permisos existentes.
