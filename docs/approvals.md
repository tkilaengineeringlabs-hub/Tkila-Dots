# Approval Requests persistentes

Esta fase extiende `connector_approvals` en SQLite y su ejecutor existente. No hay otro motor de approvals, otra tabla de solicitudes ni cambios en OAuth, Google actions, ConnectorVault, credenciales, `.env` o permisos existentes.

## Flujo encontrado y causa

`ConnectorRegistry.execute()` preparaba la operación y guardaba una propuesta AES-GCM en `WorkspaceStore.connectors`; `hub()` entregaba solo pendientes. `POST /api/connectors/approvals/:id/approve` consumía la propuesta, ejecutaba la acción real y guardaba el resultado cifrado. Tasks usaban `waiting_approval` y se reencolaban después del éxito. La confirmación de Chat dependía de `window`/CustomEvent en el navegador que aprobaba y de un turno posterior del modelo. El resultado local desaparecía al recargar y otro cliente no disparaba ese evento.

Ahora Chat recupera comprobantes estructurados vinculados a su conversación desde SQLite. La confirmación nace del resultado real de la tool, no de un nuevo turno del modelo. El render comprueba la presencia de evidencia antes de afirmar «resultado verificado».

## Modelo y estados

La migración aditiva mantiene ID, owner, Dot, cuenta, tool, capability, effect, input cifrado, resultado cifrado, executionId, Task y Routine. Añade connectorId, conversationId, cuenta enmascarada, approvedAt, rejectedAt, executionStartedAt, completedAt, failedAt, expiredAt, resultSummary y errorSummary. createdAt y expiresAt ya existían. `ApprovalRequest` es el DTO público de esa misma entidad, sin credenciales, guard privado ni sobre cifrado.

Estados: `pending`, `approved`, `executing`, `completed`, `failed`, `rejected`, `expired`.

Las propuestas nuevas usan el sobre v2: owner, connector, cuenta, Dot, tool, capability, argumentos normalizados, guard del proveedor, preview, conversación, Task, Routine y expiración quedan autenticados por AES-GCM y su AAD. Los sobres v1 compatibles siguen siendo válidos con sus comprobaciones existentes. No se permite cambiar argumentos desde el endpoint de decisión. Las propuestas anteriores sin binding seguro requieren otra solicitud.

## Ejecución única, fallos y reinicio

Dos UPDATE condicionales de SQLite serializan `pending → approved` y `approved → executing`. Solo un consumidor gana cada transición, incluso desde dos clientes; el mapa de ejecuciones evita duplicar trabajo dentro del proceso y el registro de invocaciones conserva la protección existente. Rechazar también utiliza una transición atómica desde pending, sin registrar una falsa aprobación.

Antes de ejecutar y de cada llamada HTTP se comprueban cuenta/conexión, scopes, permiso del Dot, tool/capability, estado, expiración y argumentos/identidades autenticados. Aprobar/rechazar no acepta argumentos sustitutos. Desconectar rechaza solicitudes aún no ejecutadas y elimina las credenciales como antes; conserva previews e historial.

La ejecución es propiedad del servidor y no usa el AbortSignal de la petición HTTP del cliente. La API nueva devuelve 202 al aceptar; cerrar el navegador no la cancela. El mantenimiento existente del Runner/RoutineScheduler procesa solicitudes approved que aún no se iniciaron y expiraciones. Una solicitud pending nunca se ejecuta automáticamente.

Al reiniciar, approved puede continuar si sigue válida; executing pasa a failed porque su efecto externo es incierto. **No existe garantía transaccional exactly-once entre SQLite y Google:** si Google aceptó la acción y el proceso/red falló antes de guardar la respuesta, no se repite. Hay que comprobar el proveedor antes de solicitar explícitamente una nueva acción. No hay retry automático de una escritura incierta. Un error del proveedor produce failed y ningún recibo verificado.

La recuperación reconcilia approvals completed/failed/rejected/expired con Tasks que aún esperen su decisión. También repara notificaciones terminales mediante claves únicas, sin volver a ejecutar acciones.

## Chat, Tasks y Routines

- Chat: `GET /api/conversations/:id/approval-events` comprueba que la conversación pertenece al workspace/owner y devuelve sus solicitudes/resultados. `ChatTranscript` muestra el comprobante antes/después o fallo/rechazo/expiración automáticamente. No añade mensajes inventados ni ejecuta la petición original otra vez. Los comprobantes sobreviven refresh y aprobación desde otro cliente.
- Task: conserva `waiting_approval`; tras ejecutar y cifrar evidencia real, se reencola la misma Task. El runtime existente recibe ese resultado para continuar, no una autorización general para otra escritura. Un rechazo cancela la Task según la política existente; un fallo o expiración la termina con error visible.
- Routine: genera la misma DotTask y usa el mismo flujo. El scheduler conserva la política skip mientras exista su Task activa, incluida waiting_approval; aprobar no cambia nextRunAt. El resultado final de la Task continúa dependiendo de la ejecución real de su runtime, no solo de aprobar una acción intermedia.

Las acciones Calendar create/update/delete y Gmail send/sendDraft siguen requiriendo aprobación siempre. Draft respeta la política existente por Dot. Lecturas permitidas siguen automáticas; ninguna capability nueva se habilita por defecto.

## Approval Center y API

Integrado en **Programación y actividad**, con pendientes/en ejecución e historial agrupado completed/rejected/failed/expired. Muestra Dot, servicio, cuenta redactada, acción, efecto, origen Chat/Task/Routine, fechas, preview exacto, resultado confirmado y transiciones. `/approvals/:id` abre una solicitud responsive; `/approvals` abre el centro. Se muestran todas las activas y las 100 solicitudes terminales más recientes; cualquier solicitud conservada puede recuperarse por ID.

Endpoints nuevos, dentro de la autenticación existente:

- `GET /api/approvals`
- `GET /api/approvals/:id`
- `POST /api/approvals/:id/approve` — JSON `{}`, responde 202 y el backend ejecuta.
- `POST /api/approvals/:id/reject` — JSON `{}`.
- `GET /api/conversations/:id/approval-events`

Se conservan `/api/connectors/approvals/:id/approve|reject` y `/api/tasks/:id/approve|reject`; delegan en el mismo Registry, no en otros ejecutores. Las rutas antiguas esperan el resultado como antes.

Polling autenticado cada 3 s para centro/chat y estado global; la vista de conexiones conserva su polling cada 5 s. Se refresca al volver a una pestaña visible. No se añadieron WebSockets ni una dependencia de un componente React vivo para ejecutar.

## Autorización remota, notificaciones y PWA

Se reutilizan owner bearer token, host/origin checks, JSON y rechazo cross-site. `createApp` resuelve el owner después de autenticación; la API verifica que coincida con ApprovalRequest.ownerId. Un ID en una URL no autoriza a decidir. Tokens OAuth y bearer no se ponen en URL. El modelo nunca puede aprobar mediante una tool.

**El producto sigue siendo single-owner self-hosted.** El modo local loopback sin OWNER_TOKEN es el límite de confianza existente para desarrollo; no equivale a cuentas cloud autenticadas. Para uso fuera del dispositivo se necesita deployment HTTPS, origen/host apropiados, almacenamiento persistente, autenticación real del owner en cada cliente y autorización de sesiones. Un OWNER_TOKEN configurado protege la API actual, pero no constituye un sistema multiusuario ni un flujo de login móvil completo. El backend ya exige un token suficientemente largo cuando se publica fuera de loopback. No se abrió localhost a Internet ni se cambió esa configuración.

`NotificationService` separa aprobación, connector y aviso. Su proveedor V1 persiste notificaciones in-app en `work_notifications`, con approvalId y deduplicación. Publica requested/completed/failed/rejected/expired. El badge existente de actividad indica pendientes/avisos y cada aviso abre la solicitud. `NotificationProvider` permite añadir canales sin tocar ConnectorRegistry.

No había PWA/service worker ni infraestructura Web Push completa. Quedan pendientes manifest/installability, service worker, consentimiento, subscriptions persistentes, VAPID, HTTPS y envío push. El contrato del proveedor incluye un deep link relativo sin secretos para esa futura integración; no se finge una notificación push.

## Archivos de esta fase

Creados:

- `src/server/approvals/notifications.ts`
- `src/client/approvals/ApprovalCard.tsx`
- `src/client/approvals/ApprovalCenter.tsx`
- `src/client/approvals/useApprovalRequests.ts`
- `docs/approvals.md`

Modificados:

- `src/server/connectors/{registry,store,routes}.ts`
- `src/server/{app,store,routines,routine-scheduler}.ts`
- `src/shared/{connectors,routines,types}.ts`
- `src/client/{App,Chat,ChatTranscript}.tsx`
- `src/client/connectors/{ConnectorPanel.tsx,connectors.css}`
- `src/client/routines/WorkActivity.tsx`
- `src/client/tasks/DotWorkPanel.tsx`
- `src/client/i18n/{index,en,es}.ts`
- `tests/connectors.test.ts`
- `docs/connectors.md`

Sin dependencias nuevas, cambios a `.env`, commit ni push.

## Validación y pasos manuales

Las pruebas usan SQLite temporal, los handlers reales, Registry, Runner y contratos HTTP aislados de Google. Comprueban ciclo y cifrado, recuperación pending/approved, interrupción sin replay, concurrencia, identidad/owner, cambios de argumentos, revocación, desconexión, expiry, provider success/error, Task/Routine waiting y continuación, scheduler skip, respuesta segura y render determinista de recibos. No equivalen a enviar correos o modificar Calendar real en tu cuenta.

La prueba de navegador usa la aplicación local y fixtures únicamente en las respuestas de su renderer; valida deep link, estados/polling, refresh, ES/EN, light/dark y móvil sin ejecutar una acción externa.

Para comprobar el caso real ya configurado: solicita un cambio Calendar, revisa su propuesta, aprueba y espera el comprobante automático (hasta 3 s); recarga y comprueba el historial en Actividad. Repite con una Task/Routine y confirma que continúa. Para probar dos dispositivos, ambos necesitan acceso autenticado al mismo backend desplegado; localhost por sí solo no es accesible desde Internet. No necesitas reconectar OAuth ni cambiar permisos para conservar los flujos que ya funcionaban.
