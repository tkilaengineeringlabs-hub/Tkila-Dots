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
