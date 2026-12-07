# Diagnóstico de conversaciones: Intelligence 503

## Resultado observado en el backend activo

No se reiniciaron servicios ni se modificaron `.env`, claves, dependencias o datos del usuario. Los cambios de esta revisión son pruebas, este informe y un diagnóstico read-only independiente.

- `GET /api/workspace`: 200, configuración completa, cuatro Dots disponibles.
- `GET /api/copilotkit/info`: 200; registra los IDs actuales de Dot, hh, Mimo Skills y dev.
- `GET /api/copilotkit/threads?agentId=<dev>` y la consulta del Dot inicial: 500, `Failed to list threads` (el handler del SDK oculta la excepción upstream).
- Consulta directa del SDK a Intelligence: `PlatformRequestError`, status 503; HTML `Service Temporarily Unavailable`.
- Upstream efectivo: `https://api.intelligence.copilotkit.ai`, valores predeterminados del SDK, sin overrides API/WS.
- `GET /api/threads` devuelve 503 tanto con la clave configurada como sin autenticación. Header `server: awselb/2.0`, `content-type: text/html`.
- `POST /api/threads` sin autenticación y con `{}` también devuelve 503, antes de la validación de una solicitud válida. Esta comprobación no puede crear un thread.
- Creación real `POST /api/conversations` con el dev existente: 503, mensaje reproducido, sin thread local creado.

**Causa demostrada del fallo actual:** el endpoint externo de almacenamiento/sincronización de threads no está disponible desde el backend. El 503 procede del balanceador upstream. No permite determinar desde esta aplicación cuál es el fallo interno del proveedor ni confirmar la validez remota de una clave: la solicitud no obtiene una respuesta de autenticación.

La página pública https://status.copilotkit.ai/ mostraba servicios operativos al consultarla. Eso no cambia los 503 observados en este endpoint concreto; no se afirma una caída global de todos los servicios del proveedor.

## Traza exacta

1. `App.newConversation` envía `POST /api/conversations` con el ID del Dot seleccionado.
2. `workspaceRoutes` valida entrada y setup, y llama `Platform.createConversation`.
3. `Platform.createConversation` comprueba el Dot, genera un UUID de thread y llama `intelligence.createThread` con `userId=workspace.ownerId`, `agentId=dotId` y título.
4. El SDK envía `POST <intelligenceApiUrl>/api/threads`. Ante el 503 lanza `PlatformRequestError`.
5. El catch de Platform descarta status/causa y genera `Intelligence could not create this conversation. Check the runtime key and connection.`
6. El `onError` de workspaceRoutes devuelve 503. No se alcanza `workspace.bindThread`, ni DotAgent, ni herramientas, ni un AgentRun.
7. La sincronización utiliza `ThreadList.useThreads({agentId:dotId})` → runtime `/threads` → `intelligence.listThreads` → `GET /api/threads`. El SDK devuelve el error genérico `Failed to list threads`; `ThreadList` muestra la traducción `chat.syncError`.
8. En un flujo saludable, `Chat.useAgent` usa `runtimeAgentId=dot.id`, `agentId=chat-<threadId>`, y el thread persistido. CopilotRuntime resuelve los agentes dinámicamente a partir de `workspace.dots()`. Developer añade tools/instrucciones a ese DotAgent; no cambia el registro ni los IDs.

## Delete Dot y recursos compartidos

La base contiene un tombstone de eliminación completada, ID `65cd7949-dbcd-443b-a8c1-617a9b49d78e`. No almacena el nombre eliminado: no es posible confirmar retrospectivamente que se llamaba “runtime” usando ese registro. No se inventó ni restauró un Dot por nombre.

No hay tablas de runtime/registro Intelligence ni foreign keys/cascades en esta base. No hay un tipo oculto de system Dot en el modelo actual. El Dot inicial es un Dot de usuario creado por el seed; CopilotRuntime, Intelligence, ConnectorRegistry y AgentRunner son objetos globales distintos de los Dots, construidos en Platform.

| Clase     | Recursos                                                                                                                                             | Comportamiento del borrado                                                              |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| DOT_OWNED | Configuración, capabilities, conocimiento, threads/bindings propios, Tasks, Routines, Runs/steps, approvals/executions, actividad y permisos del Dot | Cancelar/detener y eliminar registros filtrados por dotId/threadId/taskId/runId propios |
| SHARED    | Spaces, páginas, memorias globales, cuentas Google, proyectos autorizados registrados                                                                | Quitar memberships/permisos y referencias del Dot; conservar recursos compartidos       |
| SYSTEM    | CopilotRuntime, Intelligence, registry global, AgentRunner, Runner, configuración del proceso                                                        | No son filas Dot y no se eliminan desde `/api/dots/:id`                                 |
| EXTERNAL  | Gmail/Calendar/Drive, repositorios y archivos originales, threads remotos de Intelligence                                                            | No se borran; el SDK no ofrece aquí un purge remoto de threads por Dot                  |

El endpoint autentica el owner con la frontera existente, exige un ID de Dot existente (o su tombstone para retry idempotente), marca eliminación, bloquea el Dot y detiene su trabajo. Cleanup local se realiza en transacciones de Store y WorkspaceStore. Son conexiones distintas: no hay una transacción única entre ambos stores. Si detener workers falla, conserva tombstone pendiente y requiere retry; el recovery existente permite terminar. No se promete rollback global de efectos remotos o cancelaciones.

Ningún cleanup llama a borrar/reconfigurar Intelligence o el runtime, ni borra `connector_accounts`, `developer_projects`, `settings`, Spaces o memorias globales. Computer/supervisor no están configurados en el proceso actual; la eliminación no puede detenerlos aquí. El único stop de Computer está acotado a `/computers/<dotId>/stop` y exige la identidad de ese Dot. Delete Dot no puede producir el mismo 503 de un endpoint público sin autenticación.

## Estado conservado

- dev: ID `f8747012-c010-4150-b699-f9564cdb43f0`; propósito presente; Skill `programming` instalada.
- Grant `dot-dev-test`: `/Users/eddedd/Desktop/dot-dev-test`, conservado.
- Registro global: una cuenta Google, un proyecto, un Space; otros tres Dots y sus conversaciones permanecen.
- Sin violaciones de foreign keys; ninguna reparación local de registros está justificada por la evidencia.
- CPK_INTELLIGENCE_API_KEY, INTELLIGENCE_API_KEY, OPENAI_API_KEY y OPENAI_MODEL: configured. Los aliases Intelligence coinciden. El runtime usa INTELLIGENCE_API_KEY; no se cambió esa lectura.

## Diagnóstico seguro y reproducción

```sh
node --env-file-if-exists=.env --import tsx scripts/diagnose-conversations.ts
```

Es read-only: abre SQLite con `readOnly: true`, consulta APIs GET, no envía prompts ni crea/borrar recursos. Informa statuses y categorías `RUNTIME_UNAVAILABLE`, `INTELLIGENCE_AUTH_FAILED`, `INVALID_CONFIGURATION`, `CONVERSATION_STORE_ERROR`. No imprime claves, tokens, cuerpos upstream o excepciones del SDK.

El servidor activo usa `--watch`. Modificar sus módulos reiniciaría automáticamente el proceso; por la instrucción de no reiniciar, no se aplicaron cambios a esos módulos ni al manejo de errores del backend. El mensaje actual sigue siendo impreciso. Un cambio posterior debería conservar status upstream y registrar únicamente categoría/status/operación, sin el body ni secretos. Eso no solucionaría por sí solo la indisponibilidad externa.

Cuando el endpoint externo vuelva a responder, iniciar una conversación con dev y solicitar: “Inspecciona dot-dev-test y dime qué framework utiliza y qué scripts tiene. No modifiques archivos.” No necesita reinstalar la Skill, regenerar claves, resetear datos o reautorizar el proyecto.

**Prueba live Developer READ:** bloqueada antes de DotAgent por el 503 de creación. No se presentó una ejecución aislada de tools como si fuera una conversación real exitosa.

## Regresiones

`tests/delete-dot.test.tsx` añade prueba de API/SQLite/runtime dinámico con transporte Intelligence simulado: A y B crean conversaciones y ejecutan turnos reales de DotAgent con proveedor de modelo de prueba, se elimina A, B vuelve a crear y ejecutar un turno; permanece su historial, el runner/registry/Intelligence global, Google y proyecto compartido; IDs de owner/Space/proyecto/cuenta no se aceptan como Dots eliminables; se crea un Dot nuevo y su DotAgent/AgentRun ejecuta project_read_file real sobre un fixture autorizado.

Las pruebas existentes cubren abort de runs/rutinas/approvals, refresh/reapertura de persistence, idempotencia y pending retry, además de Developer runtime real con proveedor de modelo de prueba. Estas regresiones no demuestran que el servicio cloud esté disponible ahora.

## Validación ejecutada

- `npm test -- --maxWorkers=1 --testTimeout=60000`: 47 archivos; 308 passed, 5 skipped (Docker opt-in), 313 total.
- Regresión ampliada posterior con turnos A/B/C: `npm test -- tests/delete-dot.test.tsx --maxWorkers=1 --testTimeout=60000`: 6/6 passed.
- `npm run typecheck`, `npm run lint`, `npm run build`: pasan. Avisos existentes de Vite sobre bundles >500 kB y dynamic import de api.ts.
- Diagnóstico independiente: typecheck explícito con TypeScript y ESLint del archivo pasan; ejecución read-only confirmó RUNTIME_UNAVAILABLE / 503.
- `git diff --check`: pasa.
- Proceso backend observado al principio y al final: PID 11576, sin reiniciar. No commit/push.
