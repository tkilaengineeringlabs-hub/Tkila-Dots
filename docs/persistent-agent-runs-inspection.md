# Inspección de ejecución persistente

Se reutilizan `DotAgent` (BuiltInAgent + TanStack), `AgentRunStore` y middleware de journal/checkpoint en SQLite, `AgentRunner` hospedado por Runner/RoutineScheduler, Tasks con leases, Routines con reserva de ocurrencias y SKIP, ConnectorRegistry y Approval Center. Gmail/Calendar/Drive verifican permisos y usan vault + execution IDs; Computer/Page/Web mantienen sus ejecutores y comprobaciones. Skills, Knowledge y Memories siguen entrando por DotAgent. Los proyectos mantienen autorización, aislamiento, hashes optimistas y ambos runners Docker/LOCAL_AUTHORIZED.

La API y UI ya tienen lista/detalle de AgentRuns, timeline y polling; Chat sigue usando su runtime. Los estados públicos usan los nombres existentes en minúsculas. Los checkpoints son privados, sin DTO público ni razonamiento. El journal reserva antes de ejecutar y bloquea efectos inciertos; no promete exactly-once distribuido.

Brechas observadas: Tasks crean el AgentRun al empezar, no al encolarse; ejecutan DotAgent mediante HTTP al propio backend; leases recuperados pueden divergir del journal; los secretos incrustados en strings no se filtran como las propiedades de credenciales; faltan tiempos y navegación contextual en actividad. Se extenderán estos componentes sin duplicar el agente, approvals, scheduler o filesystem writer.
