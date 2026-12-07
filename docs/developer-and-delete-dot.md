# Developer y eliminación de Dots

## Auditoría del estado actual

La aplicación ya tenía un único DotAgent (BuiltInAgent/TanStack), AgentRunStore con journal/checkpoints SQLite, AgentRunner para continuación backend, Runner de Tasks con leases y AbortController, Routines con ocurrencias persistentes y política skip, ConnectorRegistry, ApprovalRequests cifradas y Approval Center con notificaciones. Se reutilizan estos sistemas; no hay otro planner, scheduler, motor de Tasks ni sistema de approvals.

También se inspeccionaron ComputerService/computer-tools, page-tools/PageService, Parallel/Web/browser, Skills oficiales y learned skills, Knowledge/FTS, Memories, WorkspaceStore/Store, Pages/Spaces, APIs, runtime-scope, creator/configuración, habilidades/conexiones y actividad. ComputerService conecta un computador remoto aislado; no monta proyectos locales del propietario. No existía un servicio de filesystem/shell local autorizado ni herramientas Git locales. GitHub figura en ConnectorRegistry como proveedor futuro; no hay adaptador operativo. Google OAuth/Gmail/Calendar/Drive y sus permisos siguen en el registro existente.

## Habilidad Developer

Se extiende `programming` del catálogo oficial, mostrado como **Programación**. Activa herramientas reales y políticas, además de instrucciones: resolver proyecto autorizado, inspeccionar antes de editar, comprender arquitectura, plan breve, cambios mínimos, validar, inspeccionar errores, corregir y repetir. Cada archivo editado exige el hash de la lectura previa. Un conflicto devuelve `conflict` y no sobrescribe el archivo. El resumen debe distinguir validaciones ejecutadas, fallos, archivos afectados y limitaciones; el sistema no puede garantizar que un modelo siempre redacte correctamente su respuesta, pero entrega evidencia real y explícita.

Todos los accesos comprueban que el Dot existe, tiene la habilidad instalada y conserva el grant. Proyectos disponibles entran como metadatos en el contexto de DotAgent; sus contenidos son datos no confiables. Un único proyecto claramente aplicable puede seleccionarse directamente; una referencia ambigua requiere aclaración.

## Autorizar proyectos

En Habilidades → Programación → Proyectos → **Autorizar proyecto**, indicar nombre y ruta absoluta o `~/…` del equipo donde corre el backend. Este acto explícito del propietario crea/reutiliza `developer_projects` (id, ownerId, name, rootPath canónico, type, createdAt, updatedAt) y `dot_project_permissions` (Dot/proyecto/políticas). La ruta no la elige ni autoriza el modelo. Reautorizar el mismo directorio reutiliza su registro. El usuario puede concederlo a varios Dots y revocar un grant sin borrar archivos del disco.

Las APIs pasan por las protecciones existentes de owner token, host/origin y JSON. Despliegues accesibles fuera de localhost deben configurar el owner token existente; no se añade un sistema de autenticación paralelo.

- GET/POST `/api/dots/:dotId/projects`
- PUT/DELETE `/api/dots/:dotId/projects/:id`

## Tools y políticas

| Herramienta                                    | Efecto  | Política predeterminada |
| ---------------------------------------------- | ------- | ----------------------- |
| project_list_files                             | READ    | AUTO                    |
| project_read_file                              | READ    | AUTO                    |
| project_search                                 | READ    | AUTO                    |
| project_create_file                            | WRITE   | AUTO                    |
| project_edit_file                              | WRITE   | AUTO                    |
| project_delete_file                            | WRITE   | APPROVAL_REQUIRED       |
| project_run_command: test/lint/typecheck/build | EXECUTE | AUTO                    |
| project_run_command: install/ci                | EXECUTE | APPROVAL_REQUIRED       |
| project_git: status/diff/log                   | READ    | AUTO                    |

Cada grant permite AUTO / APPROVAL_REQUIRED / DENY por operación. DENY es un rechazo, ninguna aprobación lo anula. La política `command` reserva futuros comandos; actualmente los programas arbitrarios están denegados aunque se seleccione AUTO. Git push, force push, reset, commits, rebase y PRs no se implementan ni se ejecutan. GitHub futuro podrá usar el ConnectorRegistry existente; el coding local no depende de conectar GitHub.

Las Routines usan las mismas herramientas/políticas y fuerzan aprobación de crear/editar/eliminar/instalar aun cuando el grant diga AUTO. Tests/lint/typecheck/build pueden ser automáticos. Las herramientas de Computer conservan sus permisos independientes y sus restricciones existentes; la habilidad no habilita Computer ni concede acceso al host.

## Filesystem y secretos

Se canonicaliza el directorio autorizado y se rechazan home, raíz, directorios generales del sistema y raíces de credenciales/metadata. Paths de tools son relativos. Se rechazan absolutos, `..`, backslash, NUL, symlinks (incluso dangling), hardlinks, escapes y metadata `.git`/`.codex`/`.agents` para lecturas/escrituras normales. Se verifica cada componente existente y se usa O_NOFOLLOW en archivos. En Linux se verifica además `/proc/self/fd` antes de leer/escribir el inode abierto. Lectura/comprobación/hash/escritura son síncronas, sin await entre ellas; los padres faltantes de archivos nuevos se crean dentro del proyecto. Hash esperado evita sobrescribir versiones nuevas. Create usa O_EXCL y no reemplaza archivos existentes. Delete solo elimina un archivo validado, nunca el directorio/proyecto.

Límites: archivos de texto de 180 KB, hasta 100 hits de búsqueda, salida de inventario limitada a 2,000 archivos, inventario ordinario de 20,000 entradas y sandbox de 100,000 entradas/512 MB. No se siguen symlinks durante inventario/copias. Los límites producen errores explícitos.

`.env`, variantes, credenciales, tokens, claves privadas, certificados, `.ssh`, `.aws`, `.npmrc`, `.netrc` y archivos similares son sensibles. Lecturas devuelven nombres de variables `configured`, sin valores ni hash; edición/eliminación por el agente está bloqueada. Búsqueda no recorre archivos sensibles. Los valores detectados se mantienen temporalmente en memoria para redactar coincidencias en outputs/diffs, junto con patrones de tokens/PEM/URLs con credenciales. Si una lectura fue redactada, el agente no puede reemplazar ese archivo y destruir inadvertidamente su contenido sensible. Los archivos sensibles se excluyen del sandbox, al igual que valores sensibles conocidos y patrones de credenciales que aparezcan en archivos de texto. Si un proyecto contiene credenciales incrustadas en código/fixtures, la sanitización puede cambiar esos literales en la copia de validación; hay que revisar ese límite antes de interpretar su resultado como equivalente al proyecto original.

No se pasan variables de entorno, credenciales del host, Google OAuth, socket Docker, HOME real, llavero ni directorios externos al contenedor. No se incluyen argumentos/contenidos ni chain-of-thought en AgentRunStep público. Los checkpoints/propuestas privados reutilizan ConnectorVault y su clave existente. Approval de proyectos requiere CONNECTOR_ENCRYPTION_KEY; operaciones AUTO no requieren conectar Google.

La detección de secretos es preventiva, no una clasificación infalible de cadenas arbitrarias en cualquier formato. El hash no elimina el riesgo de un proceso local hostil que sustituya directorios/inodes concurrentemente: O_NOFOLLOW y la comprobación de inode en Linux endurecen este caso, pero Node en macOS no proporciona openat/fstatat para una garantía equivalente completa. Los directorios autorizados deben permanecer bajo control del propietario. No autorizar directorios escritos por procesos hostiles.

## Shell aislado y Git

`project_run_command` acepta argv, no una línea shell. Solo npm test, npm run test/lint/typecheck/build y npm install/ci con argumentos acotados. Metacaracteres, rutas externas, sudo, rm, chmod/chown, shell interpreters, pipe-download, comandos de disco y Git externo se rechazan. Los scripts reales del proyecto pueden ejecutar programas **dentro del contenedor**, sin acceso al host. Los contenedores usan el UID/GID del backend para que dependencias y copias temporales se puedan limpiar sin permisos elevados.

Se ejecuta Docker local con imagen preinstalada `node:24`, `--pull=never`, filesystem de imagen readonly, tmpfs para /tmp, cap-drop ALL, no-new-privileges, límites de CPU/memoria/PIDs, timeout de 60 s y un único bind de la **copia temporal sanitizada**, no del proyecto original. Las validaciones no tienen red. Instalaciones aprobadas tienen red para npm y siempre ignore-scripts/no-audit/no-fund; no reciben autenticación del registro ni credenciales del host. Docker necesita estar disponible en el backend y poder montar su directorio temporal; un daemon remoto no es soportado por este diseño.

Los comandos devuelven stdout/stderr redactados y exitCode reales. Un test con exitCode!=0 es una validación fallida; el loop puede inspeccionarla, editar y volver a validar. Tests/build no vuelcan archivos generados al repo original. Una instalación exitosa conserva una caché temporal privada de dependencias reutilizable para las siguientes validaciones; no cambia package.json/lockfile originales. Para añadir dependencias al proyecto, el agente debe editar explícitamente esos archivos bajo la política WRITE. Las reservas privadas de contenedor/directorio se guardan en `developer_sandboxes` dentro de SQLite. Antes de abrir el servidor se recuperan: se detienen contenedores huérfanos de esta instancia y se eliminan solo sus copias temporales. Una recuperación no confirmada mantiene bloqueadas las tools de proyectos hasta restaurar Docker y reiniciar/reintentar; no repite el comando. La caché se pierde al reiniciar y se borra al revocar/eliminar el Dot. No se promete persistencia de dependencias de sandbox.

Git status/diff/log también se ejecutan en una copia aislada, sin hooks/config externos y con safe.directory limitado a /workspace; muestra branch y archivos modificados, diff de archivos accesibles y cinco commits. npm no recibe `.git`. Git diff excluye archivos sensibles. Worktrees con `.git` apuntando fuera del root no son soportados: se rechazan sin leer sus metadata externos. No hay commits/push automáticos.

## AgentRun, approvals, cancel/retry y actividad

Las tools entran en el mismo DotAgent y loop TanStack. Chat, Tasks y Routines conservan AgentRun/checkpoint/journal existentes. Una tool que necesita aprobación propone sus argumentos exactos, identidad owner/Dot/proyecto/tool, políticas y contexto task/routine/thread en ApprovalRequest existente, cifrada por ConnectorVault. Approval Center muestra proyecto y preview. El Run pasa a waiting_approval antes de hacer el efecto.

ConnectorRegistry valida permisos/políticas actuales, expiration, identidad y argumentos y realiza CAS pending→approved→executing. Ejecuta la tool de proyecto una vez; persiste evidencia; AgentRunner o Task runner sustituye el resultado pendiente y continúa el mismo Run. Refresh no dispara la acción. Si cambia el grant, skill o política antes de ejecutar, se bloquea. Un hash de archivo obsoleto genera conflicto y obliga a releer.

Cancel marca el Run cancelled e invalida su approval; los AbortController/watchers existentes detienen nuevas calls y comandos. Docker CLI se aborta y el contenedor se elimina explícitamente y se comprueba el resultado; eliminar un Dot espera el cierre del sandbox. Efectos ya completados no se revierten. Un HTTP externo ya aceptado por Google podría completarse pese a cancelación; borrar el Dot no ejecuta acciones compensatorias ni borra datos externos.

Retry conserva el Run y reutiliza escrituras completadas. Un efecto incierto/fallido no se repite automáticamente, según la regla previa de AgentRunStore. Comandos incluyen una revisión del código y caché de dependencias en su contexto de reserva: después de editar/instalar, vuelven a correr; la misma callId ya ejecutada sigue usando su comprobante. Recovery previo de AgentRun se preserva. Una caída durante un efecto no confirmado bloquea retry; no hay garantía distribuida exactly-once.

Activity traduce project tools a acciones operacionales y muestra estados reales; las validaciones guardan validation_passed/validation_failed según exitCode. No hay porcentajes, terminal ficticia ni razonamiento interno. El modelo recibe diff/hashes/evidencia para su resultado final; la UI usa el timeline existente.

## Delete Dot

Configuración del Dot incluye **Zona de peligro** y botón Eliminar Dot. Requiere un segundo diálogo accesible (alertdialog, focus de Cancelar, Escape, focus trap), con nombre del Dot y advertencia irreversible. Enumera que cuenta, Google global, otros Dots, Spaces, repositorios, proyectos y originales se conservan. DELETE `/api/dots/:id` pasa por autenticación/ownership existentes, rechaza IDs desconocidos y es idempotente para IDs ya eliminados de este workspace.

Primero identifica Tasks legacy por task_threads y marca un tombstone persistente `deleted_dots`. Los Dots marcados dejan de ser visibles para agents/routes y no pueden iniciar trabajo. `deleted_dot_work` bloquea nuevas Tasks; se deshabilitan Routines/ocurrencias, cancelan Runs/Tasks y approvals, abortan workers, commands y conexiones activas del Dot y cierran trabajos de voz. Se espera el cierre de sandbox y approvals en ejecución, se limpian relaciones en transacciones SQLite y se borra dots. Las dos stores siguen usando sus conexiones existentes; tombstone permite recuperar un cierre entre transacciones o reinicio. Platform termina limpieza pendiente antes de iniciar ejecución.

Se borran datos propios: dots, capabilities/skills instaladas, Knowledge/documentos/chunks/FTS/retrievals, tool/computer/project/connector permissions, membership dot_spaces, bindings de conversaciones, capturas, llamadas, page_threads/page_reviews, task_threads/task_discussions, Tasks propias (incluyendo legacy por binding), runs/events de Tasks, AgentRuns/Steps, Routines/ocurrencias/notificaciones y approvals/executions del Dot. Los handlers revalidan existencia, grant y leases; no pueden resucitar trabajo eliminado. El tombstone conserva ID/fecha/estado de limpieza para idempotencia y recovery.

Se conservan recursos compartidos: Spaces y Pages (sourceThreadId queda null si su conversación desaparece), Memories globales, cuentas/conexiones OAuth del owner, grants/proyectos de otros Dots, registro de proyectos autorizados (se elimina solo el permiso del Dot), metadata global de OAuth y ledger histórico de connector_invocations sin identidad Dot recuperable. No se revoca Google global. No se envían DELETEs a Gmail/Calendar/Drive/GitHub, repositorios o filesystem original. Los Computer remotos se detienen mediante el supervisor existente, conservando sus volúmenes; los Learning containers son externos y no se destruyen. Las solicitudes Computer en ejecución se abortan y se espera su cierre incluso cuando vienen de otra instancia de ComputerService. Si el supervisor no puede confirmar el cierre, DELETE responde 409, deja un tombstone pendiente y no afirma haber completado el borrado; se puede reintentar con el mismo ID al restaurar la conexión. Platform.start completa esos cierres pendientes tras reinicio antes de purgar las relaciones restantes.

El SDK Intelligence actual no expone deleteThread en esta integración: los mensajes/hilos remotos de Intelligence no se purgan; se borran sus referencias locales y runtime-scope bloquea su acceso desde el Dot eliminado. No se inventa un endpoint remoto de borrado. No hay Tasks multi-Dot delegadas en el modelo actual; no se implementa Spaces 2.0.

## Prueba manual

1. Backend accesible localmente, Docker disponible y `node:24` preinstalada (`docker pull node:24`). Si Docker pide llavero para una imagen pública, usar un directorio `--config` vacío para la descarga. Configurar Intelligence/modelo y la clave existente CONNECTOR_ENCRYPTION_KEY para approvals. No pegar claves en chat.
2. Crear un Dot y abrir Habilidades. Activar Programación. Autorizar un proyecto de prueba, por ejemplo `~/Desktop/Tkila-Box` con su nombre. Revisar políticas. El directorio se interpreta en el backend; en Docker debe estar accesible en ese equipo/volumen.
3. Pedir “Trabaja sobre Tkila Box, inspecciona el código y corrige [error concreto]. Ejecuta tests y build”. Revisar acciones reales en Activity; archivos/diffs deben existir en disco y exitCode en las tools. Si faltan dependencias Linux, aprobar npm ci en el sandbox. No exigir acceso arbitrario al host.
4. Pedir eliminar un archivo de prueba. Debe aparecer aprobación y Run waiting_approval; el archivo debe seguir existiendo. Recargar. Aprobar en Approval Center; comprobar eliminación y continuación con el mismo ID de Run.
5. Editar un archivo externamente después de leerlo; su edición con hash viejo debe devolver conflict. Probar ../, ruta absoluta y symlink externo: deben bloquearse. Leer .env solo debe mostrar nombres configurados.
6. Quitar acceso al proyecto y comprobar que ya no hay tools capaces de usar ese grant. Cambiar una política pendiente a DENY: aprobar debe fallar sin efecto.
7. Crear una Task con un objetivo de programación y comprobar el mismo timeline. Crear Routine de tests: respeta AUTO; Routine de edición: requiere aprobación.
8. Cancelar un Run con un test largo. Debe detener el contenedor; nunca borra archivos originales. Tras un fallo del modelo, Retry del mismo Run debe reutilizar escrituras confirmadas. Una caída durante efecto incierto no permite retry automático.
9. Crear un segundo Dot en el mismo Space y concederle el mismo proyecto/Google global. En configuración del primero abrir Zona de peligro, pulsar Eliminar Dot y cancelar: debe permanecer.
10. Reabrir y Eliminar definitivamente. Debe desaparecer de UI y workspace/API después de refresh/restart. Sus jobs/routines/runs/approvals dejan de ejecutarse. Space/Pages, segundo Dot, Google y archivos/proyecto originales permanecen.

## Validaciones de esta entrega

Se registran en la respuesta final los comandos y resultados reales. `tests/developer.test.ts` cubre filesystem, políticas, secretos, loop real TanStack con proveedor fixture, approvals chat/Task, refresh/restart/retry. Las pruebas de comandos Docker reales se habilitan con `RUN_DEVELOPER_SANDBOX=1 npm test -- --maxWorkers=1 tests/developer.test.ts` (no terminal ni ejecución simulados). `tests/delete-dot.test.tsx` usa SQLite real y API autenticada, verifica limpieza/preservación/recovery y la zona de peligro. Los tests existentes de AgentRun, Google, Tasks/Routines, Knowledge/Skills, Computer, Pages y demás se mantienen.

## Archivos de esta fase

Nuevos:

- `src/shared/developer.ts`
- `src/server/developer/store.ts`
- `src/server/developer/service.ts`
- `src/server/developer/tools.ts`
- `src/server/developer/routes.ts`
- `src/client/developer/Projects.tsx`
- `src/client/dots/DeleteDot.tsx`
- `tests/developer.test.ts`
- `tests/delete-dot.test.tsx`
- `docs/developer-and-delete-dot.md`

Extendidos sobre el estado encontrado (algunos ya tenían cambios previos sin commit):

- `src/server/workspace.ts`, `store.ts`, `platform.ts`, `app.ts`, `dot-agent.ts`, `voice.ts`, `computer-service.ts`, `index.ts`
- `src/server/connectors/registry.ts`
- `src/server/agent-runs/store.ts`, `middleware.ts`
- `src/shared/dot-capabilities.ts`, `tool-policy.ts`
- `src/client/App.tsx`
- `src/client/dots/DotCreator.tsx`, `dots.css`
- `src/client/capabilities/DotAbilities.tsx`
- `src/client/agent-runs/RunTimeline.tsx`
- `src/client/i18n/en.ts`, `es.ts`
- `tests/computer.test.ts`

No se hicieron commit ni push. No se tocaron las bases de datos/Dots/proyectos originales del propietario: pruebas funcionales y de navegador usan fixtures y directorios temporales.

## Resultado final de validación

- `RUN_DEVELOPER_SANDBOX=1 npm test -- --maxWorkers=1 --testTimeout=60000`: 47 archivos, **309/309 tests**, sin skips. Incluye ejecución Docker real, fallo/corrección/tests/build, npm install de dependencia local reutilizada en caché, lifecycle scripts omitidos, Git sin commit/push, cancelación y recuperación de contenedor huérfano.
- Reejecución de seguridad después de ampliar protección a GPG/datastores: caso traversal/secrets pasó.
- `npm run typecheck`, `npm run lint`, `npm run build`: pasan. Build advierte bundles >500 kB e importación dinámica inefectiva de api.ts; no impiden compilar.
- `git diff --check`: pasa.
- Chrome real con SQLite/proyectos temporales: modal correcto con nombre, Cancelar conserva el Dot, borrado desaparece después de refresh, otro Dot se conserva; Programación instala, autoriza proyecto, conserva grant tras refresh y revoca acceso. Capturas de revisión en `/tmp/tkila-delete-confirmation.png` y `/tmp/tkila-developer-projects.png`.

La ejecución base antes de modificar mostró 3 tests bloqueados por EPERM al abrir puertos locales y 3 timeouts bajo concurrencia; posteriormente una ejecución conjunta tuvo 2 timeouts por carga. La ejecución final con puertos permitidos, un worker y margen de arranque de pruebas pasó completa. No se redujeron las comprobaciones ni se simularon comandos. Los modelos se prueban con proveedor fixture del loop real TanStack; no se afirma haber probado una conversación live con OpenAI/Intelligence.
