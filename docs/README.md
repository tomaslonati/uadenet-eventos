# docs/ — memoria del proyecto

Esta carpeta es la memoria de `uadenet-eventos` entre sesiones y entre personas: cualquiera (o cualquier agente) tiene que poder retomar el trabajo leyendo esto, sin depender de que alguien se acuerde de una conversación pasada. Las convenciones de trabajo (tickets, commits, PRs, reglas de código) no viven acá — viven en [`../AGENTS.md`](../AGENTS.md).

## Por dónde empezar

1. [`01-proyecto/overview.md`](01-proyecto/overview.md) — qué es el módulo, fechas de entrega, con qué grupos integra. **Siempre primero.**
2. La carpeta más cercana al tema que vas a tocar (ver abajo).

## Estructura

| Carpeta | Qué guarda |
|---|---|
| [`01-proyecto/`](01-proyecto/) | Contexto y gestión: qué se construye, para cuándo, en qué orden. |
| [`02-arquitectura/`](02-arquitectura/) | Cómo está construido: stack, estructura del monorepo, dominio, contratos con otros módulos. |
| [`03-diseno/`](03-diseno/) | Fuente de verdad de la UI: tokens, componentes, copy. |
| [`04-guias/`](04-guias/) | Procedimientos ejecutables paso a paso (runbooks). |
| [`05-entregas/`](05-entregas/) | Los archivos que se entregan en cada fecha del TP, tal cual se entregan. |
| [`decisions/`](decisions/) | ADRs: una decisión de arquitectura por archivo, numerados y append-only. |
| [`archivo/`](archivo/) | Documentos superados que se conservan por trazabilidad. **No son fuente de verdad.** |

### Contenido actual

**`01-proyecto/`**
- [`overview.md`](01-proyecto/overview.md) — qué es el proyecto, fechas de entrega, dependencias externas, board.
- [`backlog.md`](01-proyecto/backlog.md) — historias de usuario, tareas técnicas, DoR/DoD, estimación.
- [`plan-de-definicion.md`](01-proyecto/plan-de-definicion.md) — orden de decisiones por fase, alineado a las tres entregas del TP.

**`02-arquitectura/`**
- [`stack-y-estructura.md`](02-arquitectura/stack-y-estructura.md) — stack, estructura del monorepo, capas, flujo de datos (técnico, por capas).
- [`flujo-de-datos-negocio.md`](02-arquitectura/flujo-de-datos-negocio.md) — diagrama de secuencia del recorrido de negocio: crear evento → inscribirse → pagar → recordatorio → asistencia.
- [`flujo-de-datos-integraciones.md`](02-arquitectura/flujo-de-datos-integraciones.md) — contrato punto por punto: qué estructura viaja en cada entrada/salida del módulo. Versión navegable del entregable en planilla.
- [`diagrama-arquitectura.md`](02-arquitectura/diagrama-arquitectura.md) — diagrama general: el módulo y los demás, la API por dentro y el despliegue.
- [`roles-y-permisos.md`](02-arquitectura/roles-y-permisos.md) — de dónde sale cada rol y qué puede hacer cada perfil en cada endpoint.
- [`modelo-dominio.md`](02-arquitectura/modelo-dominio.md) — entidades y reglas de negocio (tiene TBDs a propósito).
- [`integraciones.md`](02-arquitectura/integraciones.md) — estado de cada contrato con CORE, Analítica y los portales.
- [`estado-integraciones-y-faltantes.md`](02-arquitectura/estado-integraciones-y-faltantes.md) — detalle exhaustivo de integraciones implementadas, disclaimers y puntos pendientes con CORE, Backoffice y Analítica.

**`03-diseno/`**
- [`sistema-diseno.md`](03-diseno/sistema-diseno.md) — tokens, componentes y copy. Los valores viven como variables CSS en `apps/web/app/globals.css`.
- [`justificacion-diseno-ux.md`](03-diseno/justificacion-diseno-ux.md) — por qué cada pantalla es como es: conecta la consigna del TPO, las reglas de negocio y lo implementado en `apps/web`.

**`04-guias/`**
- [`bootstrap.md`](04-guias/bootstrap.md) — inicialización del monorepo desde cero (ya ejecutada; se conserva como referencia del orden y del porqué).
- [`aplicar-migraciones.md`](04-guias/aplicar-migraciones.md) — cómo aplicar una migration al Supabase compartido (y registrarla), con la que está pendiente hoy.
- [`pasar-dev-a-integraciones-reales.md`](04-guias/pasar-dev-a-integraciones-reales.md) — variables de Vercel, limpieza de la base y verificación para dejar dev con CORE y Backoffice reales (ADR 0019).
- [`guion-demo.md`](04-guias/guion-demo.md) — recorrido para presentar el módulo y datos de prueba; incluye los chequeos previos.

**`05-entregas/`**
- `Flujo de Datos - Modulo 6 - UADEnet.xlsx` — planilla entregada en la 1° Entrega (16/09/2026), en el formato común a los 10 grupos. Es un binario y no se puede revisar en un PR: la fuente navegable y diffeable es [`02-arquitectura/flujo-de-datos-integraciones.md`](02-arquitectura/flujo-de-datos-integraciones.md). Si se cambia una, se cambia la otra.
- `vistas-y-arquitectura.pdf` — una captura por cada vista del módulo y la explicación de la arquitectura, sus integraciones (CORE, Backoffice, Analítica, Supabase, Vercel) y las decisiones de los ADRs. Las capturas se tomaron en local con CORE y Backoffice simulados. Es un binario: si cambia una pantalla o una decisión, se regenera.

**`decisions/`** — 0001 stack general · 0002 monorepo tooling · 0003 backend framework · 0004 ORM · 0005 contratos compartidos · 0006 entorno de dev DB · 0007 branching strategy · 0008 migración a Neon · 0009 branching dev/main · 0010 estilos de frontend · 0011 vuelta a Supabase · 0012 catálogo de locaciones propio (superado por 0013) · 0013 Backoffice resuelve tarifas y locaciones · 0014 caché de tarifas por polling · 0015 ciclo de vida del evento (editar y cancelar) · 0016 cron diario de Vercel · 0017 lectura del QR en el navegador · 0018 CORE simulado en dev y real en prod (superado en parte por 0019) · 0019 dev y prod con integraciones reales.

**`archivo/`**
- [`plan-de-setup-inicial.md`](archivo/plan-de-setup-inicial.md) — primer plan de setup, superado por `04-guias/bootstrap.md`.

## Cómo agregar documentación

- **¿Es una decisión de arquitectura?** → ADR nuevo en `decisions/`, numerado (`00XX-titulo.md`). No se edita un ADR viejo para cambiar la decisión: se agrega uno nuevo que referencie al anterior.
- **¿Es un procedimiento que alguien va a ejecutar paso a paso?** → `04-guias/`.
- **¿Describe cómo funciona el sistema?** → `02-arquitectura/`.
- **¿Es contexto de producto, alcance o gestión?** → `01-proyecto/`.
- **¿Es sobre la UI?** → `03-diseno/`.
- **¿Quedó superado pero conviene no perderlo?** → `archivo/`, con una nota arriba que diga qué lo reemplazó.

Reglas: nombres de archivo en kebab-case y sin numerar (el orden lo da la carpeta); solo `decisions/` numera archivos, porque el número es el identificador del ADR. Si un documento nuevo no entra en ninguna carpeta, se crea una carpeta nueva numerada y se la agrega a esta tabla — no se dejan `.md` sueltos en la raíz de `docs/` ni del repo.

En la raíz del repo solo viven `README.md` (instalar y correr), `AGENTS.md` (convenciones) y `CLAUDE.md` (puntero a `AGENTS.md`).
