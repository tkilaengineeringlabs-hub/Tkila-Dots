# Tkila Dots V2 — migración experimental

## Decisión

Mantener V1 y la rama `feature/opencode-integration` intactas. Probar una base nativa
independiente con Rust/GPUI y el daemon Go de Zoes para la orquestación de agentes.
No estamos migrando datos ni sustituyendo producción todavía.

La referencia seleccionada es [f17a6c9ffd50ee49ac8d196fd05c675e31a850bf](https://github.com/usezoes/zoes/commit/f17a6c9ffd50ee49ac8d196fd05c675e31a850bf),
la inmediatamente anterior al [cambio de licencia del 23 de diciembre de 2026](https://github.com/usezoes/zoes/commit/da3d75165b0004f0b0bc2175a876ac15fdcde2f5).
Su [LICENSE](https://github.com/usezoes/zoes/blob/f17a6c9ffd50ee49ac8d196fd05c675e31a850bf/LICENSE)
es MIT. La versión actual tiene una licencia Sustainable Use License, que limita la distribución comercial.
No se incorporan archivos de esa versión posterior.

MIT no concede derecho a usar la marca ni icono de Zoes. Para nuestro producto,
debemos diseñar una interfaz e iconografía propias y conservar los avisos
de autoría y licencias de terceros. Antes de distribuir, revisar dependencias,
assets, servicios externos, telemetría y actualizaciones automáticas. No asumir
que toda dependencia o servicio está cubierto por MIT.

## 1. Preparar la base local

Desde la raíz de la rama de migración de Tkila Dots:

```sh
bash migration/zoes-mit/bootstrap.sh "$HOME/Tkila-Dots-V2"
cd "$HOME/Tkila-Dots-V2"
git log -1 --oneline
git status --short --branch
```

El destino debe ser nuevo. El script descarga un solo commit, comprueba su identidad
y el objeto Git exacto de LICENSE, crea `tkila-dots-v2` localmente y no ejecuta código
descargado. No borra nada, no instala servicios y bloquea el push al remoto upstream.
Si falla la descarga, la carpeta parcial se conserva para inspección; elige otro
destino nuevo al volver a intentarlo.

## 2. Prueba de escritorio en macOS Intel

En la máquina de desarrollo, confirmar macOS 13 o posterior:

```sh
sw_vers
uname -m
xcode-select -p
git --version
go version
rustc --version
cargo --version
swift --version
zig version
```

La revisión fija Go 1.27.1 en `packages/pocketd/go.mod`. Revisar sus requisitos de
compilación, incluyendo Xcode/Swift, Rust y Zig (la CI de macOS configura Zig).
Tras revisar el código y sus scripts, el Makefile de esa revisión ofrece `make app`
para compilar la aplicación de desarrollo y preparar el daemon; este comando puede
registrar un servicio de usuario y abrir la app. Ejecutarlo únicamente en el Mac
de pruebas, no en producción. No se ha verificado la compilación en hardware Intel.
No usar las descargas actuales como fuente de V2.

Para una prueba funcional independiente sin compilar, se puede instalar la versión
oficial vigente de Zoes conforme a su licencia, exclusivamente para evaluar
su uso interno: https://zoes.dev/docs/install. Esa app es una referencia funcional,
no nuestro binario comercial.

## 3. Prueba de aceptación

- Añadir un repositorio de pruebas sin credenciales; iniciar Codex y OpenCode.
- Asignar dos tareas independientes a worktrees distintos; comprobar que no se
  modifica la rama principal y que se solicitan permisos cuando corresponde.
- Revisar diffs, detener sesiones, confirmar recuperación y medir RAM/CPU.
- Comprobar que una tarea con error no se marca como completada.
- Mantener secretos fuera de código, prompts y logs. No habilitar permisos completos por defecto.
- No enviar a revisión o fusionar cambios automáticamente.

## 4. Hitos de producto

1. Compilación verificable del snapshot MIT y evaluación de seguridad.
2. Marca Tkila Dots: interfaz de control propia (oficina virtual original, temas
   oscuros, agentes Lobo, Albert, Tesla y Byte) y nombres/identificadores de aplicación
   independientes. Eliminar vínculos de actualización/telemetría ajenos tras revisión.
3. Portar la integración OpenCode/Codex que ya existe en V1, conectándola al motor
   verificado. Revisar modelos disponibles en cada CLI, sin duplicar proveedores.
4. Migrar tareas y roles de forma explícita; conservar documentos, conversaciones
   y configuraciones de V1 hasta diseñar y validar un formato de migración.
5. Módulos de negocio: WooCommerce, automatizaciones, asistente personal y creación
   de contenido. No son funciones confirmadas de la nueva base.
6. Publicación sólo después de pruebas, inventario de licencias/avisos y revisión
   de marcas, dependencias y servicios.

No actualizar el snapshot desde main sin revisar la licencia de cada archivo
incorporado. No publicar binarios con marcas ni credenciales de terceros.
