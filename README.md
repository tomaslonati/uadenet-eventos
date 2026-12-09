# uadenet-eventos

> **English summary.** Academic Events module of the UADEnet university system (university project, *Desarrollo de Aplicaciones II*, UADE, 2026). Administrators manage events (venue, capacity); students, teachers and staff browse and enroll, check attendance and receive automatic reminders. TypeScript monorepo: Next.js + NestJS + Drizzle + Supabase (Postgres), Turborepo + pnpm, deployed on Vercel, with shared Zod contracts and documented architecture decisions.
>
> **Live:** [web app](https://uadenet-eventos-web.vercel.app) · [API docs (Swagger)](https://uadenet-eventos-api.vercel.app/api/docs)

<p align="center">
  <img src="docs/assets/login.png" alt="UADEnet Eventos — login" width="49%">
  <img src="docs/assets/api-docs.png" alt="REST API documented with Swagger" width="49%">
</p>

Módulo **Eventos Académicos** del sistema UADEnet (TPO Desarrollo de Aplicaciones II, UADE, 2Q 2026). Administrativos gestionan eventos (locación, cupo); estudiantes/docentes/administrativos consultan e inscriben; verificación de asistencia; recordatorio automático. Contexto completo, fechas de entrega y dependencias con otros grupos: [`docs/01-proyecto/overview.md`](docs/01-proyecto/overview.md).

## Estado

Las ocho historias de usuario del [backlog](docs/01-proyecto/backlog.md#estado-de-implementación) están implementadas y funcionan en producción, contra el CORE y el Backoffice reales. Se probaron el 08 y 09/12/2026 con las tres cuentas de prueba (administrativo, docente y estudiante):

| Historia | Qué se probó en producción |
| :---- | :---- |
| HU1 crear evento | Alta en distintas sedes y locaciones; rechazo de choque de locación y de un usuario sin permiso |
| HU2 consultar eventos | Cartelera con búsqueda, filtros, vistas (tarjetas, tabla, agenda) y cambio de sede |
| HU3 inscripción gratuita | Inscripción, rechazo por cupo completo y por choque de horario del usuario |
| HU4 inscripción paga | Débito en la billetera de CORE y reembolso al cancelar la inscripción o el evento |
| HU5 mis inscripciones | Credencial QR, cancelación de la inscripción e historial de las canceladas por el organizador |
| HU6 registrar asistencia | Registro y reversión de un ingreso desde *Asistencia en vivo* |
| HU7 recordatorio | Corrida del cron diario: al estudiante le llegó un único aviso, 7 días antes del evento |
| HU8 ver cupo | Cupo, presentismo y recaudación en la gestión del evento |

Además: edición y cancelación de eventos con reembolso y avisos ([ADR 0015](docs/decisions/0015-ciclo-de-vida-del-evento.md)), recargas de saldo de prueba y avisos de CORE en `/avisos`.

Sin probar en vivo: la lectura del QR con la cámara de un celular (en la prueba se usó la lista manual). Lo que depende de otros grupos (que CORE registre los eventos que publicamos, que el Portal del Estudiante vea los eventos a través del Gateway) está en [`estado-integraciones-y-faltantes.md`](docs/02-arquitectura/estado-integraciones-y-faltantes.md).

## Integraciones

| Con | Para qué | Cómo |
| :---- | :---- | :---- |
| CORE (grupo 10) | Login, identidad y permisos | JWT RS256 validado contra el JWKS de CORE. Solo se aceptan tokens de usuario emitidos por CORE para `uadenet`; los roles salen del token, nunca de headers ([ADR 0021](docs/decisions/0021-guard-solo-acepta-tokens-de-usuario-de-core.md)) |
| CORE | Billetera | Débito al inscribirse a un evento pago y reversa al cancelar, idempotentes |
| CORE | Avisos | Reprogramación y cancelación por REST; el recordatorio, como evento `events.reminder.requested.v1`. CORE redacta el texto en inglés y `/avisos` lo muestra en castellano |
| CORE (bus de eventos) | Analítica (grupo 7) y otros módulos | `events.event.created.v1`, `events.registration.completed.v1`, `events.attendance.recorded.v1` y `events.reminder.requested.v1`, con los nombres y campos del catálogo de CORE ([ADR 0020](docs/decisions/0020-eventos-al-bus-con-el-catalogo-de-core.md)) |
| Backoffice (grupo 8) | Sedes, locaciones y tarifas | Se sincronizan y se guardan en caché; si Backoffice no responde, la API devuelve 503 o la última lista conocida |
| Gateway de CORE | Portales de otros grupos | El front reenvía `/api/v1/*` a la API, así que el Gateway funciona apuntando a la web o a la API ([ADR 0022](docs/decisions/0022-el-front-reenvia-api-v1-a-la-api.md)) |

## Stack

Next.js (`apps/web`) + NestJS (`apps/api`) + Drizzle + Supabase (Postgres) + TypeScript, monorepo con Turborepo + pnpm, deploy en Vercel. Detalle en [`docs/02-arquitectura/stack-y-estructura.md`](docs/02-arquitectura/stack-y-estructura.md) y el porqué de cada elección en [`docs/decisions/`](docs/decisions/).

```
apps/api                 NestJS: API REST, Swagger, CORE y Backoffice simulados, cron
apps/web                 Next.js: portal (cartelera, inscripciones, gestión, asistencia)
packages/contracts       DTOs y schemas Zod compartidos entre api y web
packages/db              schema de Drizzle, migrations y seed
packages/env             validación de variables de entorno al boot
packages/eslint-config   config de ESLint compartida
packages/typescript-config  tsconfig base
```

## Levantar el proyecto en local

Requiere **Node >= 20.12**, pnpm 10.26.2 y **Docker** (para la base local). Para pnpm, `corepack enable pnpm`; si en Windows falla por permisos (escribe en `C:\Program Files\nodejs`), sirve `npm install -g pnpm@10.26.2`.

1. **Base de datos.** Un Postgres 16 en Docker, en el puerto `54330`:

   ```bash
   docker run -d --name uadenet-eventos-db -e POSTGRES_PASSWORD=postgres -p 54330:5432 postgres:16
   ```

   Las veces siguientes alcanza con `docker start uadenet-eventos-db`.

2. **Variables de entorno.** Un `.env` en la raíz del repo (no está versionado) que apunte a esa base:

   ```
   DATABASE_URL=postgres://postgres:postgres@localhost:54330/postgres
   NODE_ENV=development
   ```

   No hace falta nada más: sin `CORE_BASE_URL` ni `BACKOFFICE_BASE_URL` la API usa el CORE y el Backoffice simulados (ver [Variables de entorno](#variables-de-entorno)).

3. **Dependencias.**

   ```bash
   pnpm install
   ```

4. **Tablas.** Aplica las migrations de `packages/db` sobre la base del `.env`:

   ```bash
   pnpm --filter @repo/db db:migrate
   ```

5. **Levantar.**

   ```bash
   pnpm dev
   ```

   Compila los paquetes compartidos (`packages/*`) y levanta `apps/api` en http://localhost:3000 y `apps/web` en http://localhost:3001. Las sedes y locaciones las carga la API sola al arrancar, desde el Backoffice simulado. Para entrar, abrir http://localhost:3001 y usar alguna de las [cuentas de demo](#pantallas).

## Correr en dev

Con la base y el `.env` listos, `pnpm dev` levanta `apps/api` en http://localhost:3000 y `apps/web` en http://localhost:3001. `apps/web` pega contra `apps/api` en `NEXT_PUBLIC_API_URL` (default `http://localhost:3000`).

Documentación de la API (Swagger): `http://localhost:3000/api/docs`.
Estado de `apps/api` visto desde el portal: `http://localhost:3001/health`.

### Pantallas

`apps/web` arranca en `/` (login con mail institucional y contraseña). El rol sale de la cuenta con la que entrás. En local sin `CORE_BASE_URL` el login lo resuelve el CORE simulado de la API, con las cuentas definidas en `apps/api/src/common/core/core-mock.controller.ts`; en dev y en prod (con `CORE_BASE_URL`) lo resuelve el CORE real.

| Perfil | Mail | Contraseña |
| :---- | :---- | :---- |
| Administrativo | `m.ibarra@uadenet.edu` | `admin.2026` |
| Docente | `e.ruiz@uadenet.edu` | `docente.2026` |
| Estudiante | `t.vidal@uadenet.edu` | `alumno.2026` |

En **dev y prod** se entra con las cuentas de CORE `test.admin`, `test.docente` y `test.estudiante` (`@uade.edu.ar`), que la pantalla de login lista con sus contraseñas. El CORE simulado también las acepta.

Son credenciales de demo, no secretos: se van del código cuando el acceso se valide contra el directorio de la universidad. La pantalla de login las lista para no tener que abrir el código.

Desde ahí: `/cartelera`, `/eventos/[id]` (con el panel de gestión para quien creó el evento), `/eventos/nuevo`, `/eventos/[id]/editar`, `/mis-inscripciones`, `/cuenta`, `/gestion`, `/asistencia` y `/avisos`.

Todas consumen `apps/api`. Con `CORE_BASE_URL` sin definir, la API monta un CORE y un Backoffice simulados en el mismo proceso (login con las cuentas de la tabla de arriba, billetera, notificaciones, sedes y tarifas), así que se puede probar todo en local sin depender de otros grupos. Con `CORE_BASE_URL` definida habla con el CORE real y las cuentas son las de CORE. **Dev y prod usan el CORE y el Backoffice reales**; el simulado queda para local y tests (ver [ADR 0019](docs/decisions/0019-unificar-dev-y-prod-con-integraciones-reales.md), que revierte el [0018](docs/decisions/0018-core-simulado-en-dev-y-real-en-prod.md)). Como dev y prod comparten base, si levantás la API en local con los simulados usá un Postgres propio y no el Supabase compartido. El estado del CORE simulado (saldos, notificaciones) está en memoria y se reinicia con la API. El diseño y sus tokens están en [`docs/03-diseno/sistema-diseno.md`](docs/03-diseno/sistema-diseno.md); un recorrido para presentar el módulo, en [`docs/04-guias/guion-demo.md`](docs/04-guias/guion-demo.md).

## Variables de entorno

`packages/env` valida al boot con Zod y carga el `.env` de la raíz (no versionado) si existe. Solo `DATABASE_URL` hace falta para levantar la API en local (sin definir apunta a un Postgres en `localhost:5432`); todo lo demás tiene un valor por defecto o activa un modo simulado:

```
DATABASE_URL=postgres://...   # base local (ver arriba) o el Supabase compartido de dev (ADR 0011 en docs/decisions/)
NODE_ENV=development
PORT=                         # puerto de la API; default 3000

# Opcionales. Sin ellas la API monta un CORE y un Backoffice simulados en el mismo proceso.
CORE_BASE_URL=                # CORE real (grupo 10). Con esto definido, el login y la billetera son los de CORE
CORE_CLIENT_ID=               # default: events-service
CORE_CLIENT_SECRET=           # secreto de servicio de events-service
CORE_GATEWAY_SECRET=          # solo si el gateway de CORE firma los headers X-User-*; con CORE real y sin esto esos headers se rechazan. No definir si el cliente manda Bearer sin firma (la web): se exigiría la firma también ahí
BACKOFFICE_BASE_URL=          # Backoffice real (grupo 8)
FRONTEND_BASE_URL=            # base de los links de los avisos; default https://uadenet-eventos-web.vercel.app
CRON_SECRET=                  # secreto del cron de Vercel; sin esto, /api/v1/cron/diario rechaza todo
```

`apps/web` toma `NEXT_PUBLIC_API_URL` (default `http://localhost:3000`) en el **build**: en Vercel hay que definirla por entorno (dev apunta a la API de dev, prod a la de prod).

**Pendiente:** las credenciales de Supabase (proyecto compartido de dev) las comparte quien haya armado el proyecto — pedirlas al equipo, no están en el repo.

## Migrations

Con `packages/db`:

```bash
pnpm --filter @repo/db db:generate   # genera la migration a partir del schema de Drizzle
pnpm --filter @repo/db db:migrate    # la aplica
pnpm --filter @repo/db db:seed       # inserta el usuario demo (seed-admin-demo); idempotente
```

Las migrations generadas viven en `packages/db/src/migrations/`.

El schema (`packages/db/src/schema/`) tiene `usuarios`, `locaciones`, `eventos`, `inscripciones` y `asistencias`, según [`docs/02-arquitectura/modelo-dominio.md`](docs/02-arquitectura/modelo-dominio.md). Si no tenés acceso directo al pooler de sesión, [`docs/04-guias/aplicar-migraciones.md`](docs/04-guias/aplicar-migraciones.md) explica cómo aplicar el SQL a mano y registrarlo (y cuál está pendiente).

Dos cosas antes de correr `db:migrate`:

- **No usar la cadena del pooler de transacciones** (puerto `6543`). `drizzle-kit` necesita prepared statements y ese modo no los soporta — el comando se queda colgado sin dar error. Para migrations va la conexión directa o el pooler de sesión (`5432`). La app sí usa el pooler de transacciones, por eso `packages/db/src/client.ts` pasa `{ prepare: false }`.
- **Avisar al equipo antes**, porque corre contra el proyecto Supabase compartido de dev: el free tier no tiene branching (ver ADR 0011 en [`docs/decisions/`](docs/decisions/)).

## Verificar antes de un PR

```bash
turbo run lint typecheck test build
```

## Despliegue

| Rama | Front (`apps/web`) | Back (`apps/api`) |
| :---- | :---- | :---- |
| `dev` | https://uadenet-eventos-web-dev.vercel.app | https://uadenet-eventos-api-dev.vercel.app (Swagger en `/api/docs`) |
| `main` | https://uadenet-eventos-web.vercel.app | https://uadenet-eventos-api.vercel.app (Swagger en `/api/docs`) |

Dos proyectos de Vercel sobre este repo: `uadenet-eventos-api` (Root Directory `apps/api`) y `uadenet-eventos-web` (`apps/web`). La rama `dev` despliega los entornos de dev y `main` los de prod; el mapa de URLs y de variables está en [`docs/02-arquitectura/diagrama-arquitectura.md`](docs/02-arquitectura/diagrama-arquitectura.md). Dev y prod comparten la base de Supabase: una migration afecta a los dos.

Los procesos periódicos (recordatorios, polling de tarifas, sincronización de locaciones) arrancan con `setInterval` cuando la API corre como proceso largo (`pnpm dev`, `pnpm start`). En Vercel los reemplaza un cron diario (`apps/api/vercel.json`) que llama a `/api/v1/cron/diario` todos los días a las 11:00 UTC (08:00 de Argentina), solo en producción. `CRON_SECRET` está definido en el proyecto de la API (entorno Production). Es un solo cron por día porque es lo que admite el plan Hobby ([ADR 0016](docs/decisions/0016-cron-diario-de-vercel.md)).

Para correrlo a mano: en Vercel, proyecto `uadenet-eventos-api` → **Schedules → Cron Jobs** → ⋯ → **Run**. Cada corrida vuelve a enviar los recordatorios del día, así que no conviene repetirla.

`main` recibe los cambios con un PR `dev → main`. Dev y prod usan el mismo CORE y la misma base, así que un evento de prueba creado en dev también se ve en la cartelera de prod.

## Convenciones

Ver [`AGENTS.md`](AGENTS.md) — tickets, commits, PRs, documentación y reglas de código.

## Documentación

Toda la documentación del proyecto vive en [`docs/`](docs/), con un índice en [`docs/README.md`](docs/README.md): contexto y backlog en `01-proyecto/`, arquitectura y contratos en `02-arquitectura/`, sistema de diseño en `03-diseno/`, guías paso a paso en `04-guias/` y los ADRs en `decisions/`.
