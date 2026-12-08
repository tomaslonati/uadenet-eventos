# Estado de integraciones y contratos implementados

> **Documento vivo.** Este documento detalla la implementación técnica de cada integración con los módulos externos del TP (CORE, Backoffice Administrativo, Analítica Institucional), los contratos Zod en `@repo/contracts` y los servicios HTTP en `apps/api`.

---

## 1. CORE

### Situación actual
La integración completa con CORE está implementada de punta a punta en `apps/api/src/common/core/` y `apps/api/src/common/guards/core-jwt.guard.ts`, respaldada por contratos Zod canónicos en `@repo/contracts/src/core.schema.ts`. Cuando `CORE_BASE_URL` no está definida, la API monta automáticamente `CoreMockController` (`/api/v1/core/**`) con criptografía RS256 real, idempotencia de billetera y bus de eventos para desarrollo local y tests e2e; al definir `CORE_BASE_URL`, todos los servicios apuntan sin cambios al servidor real de CORE. **Dev y prod usan el CORE real** (con `CORE_BASE_URL`); el mock queda para local y tests ([ADR 0019](../decisions/0019-unificar-dev-y-prod-con-integraciones-reales.md), que revierte el [0018](../decisions/0018-core-simulado-en-dev-y-real-en-prod.md)). Los servicios hacen sus pedidos con `fetchCore`, que en Vercel sirve el mock desde un puerto interno del mismo proceso. El estado del mock (saldos, notificaciones) está en memoria.

### Capacidades y endpoints implementados (Swagger: `https://core-api-production-e458.up.railway.app/docs`)

| Capacidad | Endpoint en CORE | Servicio / Guard en `apps/api` | Detalle técnico |
|---|---|---|---|
| **Login / Refresh / Logout / Me** | `POST /api/v1/auth/login`, `POST /api/v1/auth/refresh`, `POST /api/v1/auth/logout`, `GET /api/v1/auth/me` | `AuthService` + `AuthController` + `apps/web/lib/sesion.tsx` | Autentica con `{ email, password }`, recibe `{ accessToken, expiresIn, user: { id, email, careerIds, roles, permissions, status } }`, hidrata la sesión en `apps/web` y consulta el saldo institucional con el Bearer token. |
| **JWKS (Validación local RS256)** | `GET /.well-known/jwks.json` | `CoreJwksService` + `CoreJwtGuard` | Descarga y cachea las claves públicas RSA (`JWK`, ej. `kid: "dev-key-1"`), verifica firma `RS256` (`node:crypto`), `kid` y `exp` de cada `Authorization: Bearer <JWT>`. |
| **Gateway y Firma HMAC** | Headers `X-User-*`, `X-Core-Signature` | `CoreJwtGuard` | Verifica `X-Core-Signature` (`HMAC-SHA256` con `CORE_GATEWAY_SECRET`; con CORE real y sin el secreto los headers `X-User-*` se rechazan), extrae `sub`, `roles`, `permissions`, `careerIds`, hace upsert del usuario en la tabla local `usuarios` y autoriza `@RequierePermiso('campus-events:manage')`. |
| **Token de servicio (M2M)** | `POST /internal/v1/service-auth/token` | `CoreTokenService` | Envía `{ "clientId": "events-service", "clientSecret": "..." }` y cachea el JWT en memoria (`expiresIn: 900`, `tokenType: "Bearer"`). Se inyecta como `Bearer` en las llamadas hacia CORE y Backoffice. |
| **Consulta de saldo propio** | `GET /api/v1/wallets/me` / `GET /internal/v1/wallets/{userId}` | `SaldoService.consultarSaldo()` | Devuelve `{ walletId, userId, balance, currency: "ARS", updatedAt }`. Expuesto hacia el cliente en `GET /api/v1/usuarios/me/saldo`. |
| **Débito de inscripción** | `POST /internal/v1/wallets/{userId}/debits` | `SaldoService.descontar()` | Envía header `Idempotency-Key: <UUID>` y body `{ "amount": "1800.00", "currency": "ARS", "concept": "EVENT_REGISTRATION", "sourceModule": "events", "externalReference": "<inscripcionId>", "description": "..." }`. Mapea `422 WALLET_INSUFFICIENT_FUNDS` a `SALDO_INSUFICIENTE`. |
| **Conciliación por referencia** | `GET /internal/v1/wallet-transactions/by-reference` | `SaldoService.conciliarPorReferencia()` | Invocado automáticamente ante `409 DUPLICATE_REFERENCE` o corte de red durante el débito para recuperar la transacción confirmada (`transactionId`, `status`, `balanceAfter`, `originalTransactionId`) sin cobrar dos veces. |
| **Reversión (Compensación y reembolsos)** | `POST /internal/v1/wallet-transactions/{transactionId}/reversals` | `SaldoService.revertir()` | La usan tres flujos: la compensación si falla la persistencia local de la inscripción tras un débito exitoso (`InscripcionesService`), la cancelación de la propia inscripción y la cancelación del evento (`EventosGestionService`). Cada intento envía un `Idempotency-Key` UUID nuevo; la protección contra devolver dos veces es consultar antes `conciliarPorReferencia` y no revertir si ya está `REVERSED`. |
| **Publicación de eventos al bus** | `POST /internal/v1/events` | `AnaliticaService` + `NotificacionesService` | Envía el sobre estándar v1 (`specVersion: "1.0"`, `eventId`, `eventType`, `source: "events"`, `occurredAt`, `subject`, `correlationId`, `actor: { type: "service", id: "events-service" }`, `data`). |
| **Recordatorio al alumno (HU7)** | `POST /internal/v1/events` (`events.reminder.requested.v1`) | `NotificacionesService` + `RecordatoriosService` | El worker `RecordatoriosService` busca inscripciones activas a eventos publicados que inician en 7 días y publica el evento (uno por alumno, con `detailsUrl`); CORE lo convierte en notificación. `enviarRecordatorio` devuelve `true` solo si CORE aceptó el evento, así que el cron informa los recordatorios reales. No se manda la notificación directa: duplicaba el recordatorio (W-06). CORE redacta el aviso en inglés y con la fecha en ISO; la pantalla `/avisos` lo muestra en castellano, solo en nuestra web. |
| **Avisos de reprogramación y cancelación** | `POST /internal/v1/notifications` | `NotificacionesService.enviarAviso()` | Una notificación por inscripto con `type: "EVENT_RESCHEDULED"` o `"EVENT_CANCELLED"` y `sourceReference` único por cambio. Nunca lanza: si CORE no responde o rechaza el tipo, se registra un warning y el cambio sobre el evento queda hecho. El alumno los ve en `/avisos` (`GET /api/v1/usuarios/me/notificaciones`). |

---

## 2. Backoffice Administrativo

### Situación actual
La integración con Backoffice Administrativo está alineada al contrato oficial BO1 de lecturas internas (`/internal/v1/*`, `openapi-internas.yaml` en `https://backend-integracion-41b2dbda.up.railway.app/docs/specs/openapi-internas.yaml`) en `BackofficeClient` (`apps/api/src/common/backoffice/backoffice.client.ts`), autenticada con el token de servicio M2M de `CoreTokenService` (permisos `backoffice:read` y `backoffice:people:read`) y validada con `@repo/contracts/src/backoffice.schema.ts`. Cuando `BACKOFFICE_BASE_URL` no está configurada (o `NODE_ENV=test`), `BackofficeMockController` sirve el mismo contrato BO1 paginado localmente (`/api/v1/backoffice/internal/v1/*`). La prueba en vivo contra el servidor de integración de Backoffice (`backend-integracion-…`, el que valida tokens del CORE real; el otro que publican es su simulador) se hizo en dev el 2/12/2026: sedes, locaciones, tarifas (general 2.000, especial 8.000) y perfiles. Prod sigue con el simulado hasta cargar `BACKOFFICE_BASE_URL` en Production.

### Endpoints implementados y consumidos (BO1)
1. **Listado de Sedes**:
   - `GET /internal/v1/sites?status=ACTIVE&limit=100` (paginado por cursor `{ items, nextCursor }`)
   - Mapea `siteId` / `name` y se expone en nuestro backend en `GET /api/v1/sedes` a través de `SedesController`.
2. **Espacios aptos para Eventos**:
   - `GET /internal/v1/locations?status=ACTIVE&eventCapable=true&limit=100` (listado global paginado por cursor)
   - `LocacionesSyncService` cruza `siteId` contra las sedes activas, sincroniza los espacios activos (`status === 'ACTIVE'` y `eventCapable === true`) en la tabla `locaciones`, y se dispara también en frío si la tabla local está vacía (`LocacionesService.listar`).
3. **Tarifas Vigentes**:
   - `GET /internal/v1/rates?rateType=EVENT_REGISTRATION&category={GENERAL|SPECIAL}&at={ISO}&limit=100`
   - `general` $\to$ `GENERAL`, `especial` $\to$ `SPECIAL`; `amount` viaja como string decimal y una ausencia de tarifa vigente devuelve `items: []` (200 OK).
   - `TarifasService` mantiene caché en memoria con polling periódico en proceso largo y TTL de 5 minutos en serverless (ADR 0014), distinguiendo falta de tarifa (`409`) de error de red (`503`).
4. **Datos del Usuario Logueado / Consulta de Usuarios**:
   - `GET /internal/v1/users/{userId}` (requiere permiso `backoffice:people:read` en el token M2M).
   - Consumido por `UsuariosService` y expuesto en `GET /api/v1/usuarios/me` (con respaldo a los claims del JWT ante falla/404) y `GET /api/v1/usuarios/:id`.

---

## 3. Analítica Institucional

### Situación actual
`AnaliticaService` (`apps/api/src/common/analitica/analitica.service.ts`) valida los eventos de dominio con `@repo/contracts/src/analitica.schema.ts`, los traduce al **catálogo del bus de CORE** (nombres y campos en inglés, `price` y `amount` como texto con dos decimales, `source: "events"`, `userId` = UUID de CORE) y los publica en `POST /internal/v1/events` con el sobre estándar v1. Espera el envío (en Vercel la función se congela al responder), no llama a CORE sin token de servicio y registra el cuerpo del 4xx cuando CORE rechaza un evento. Nunca lanza: un evento que no sale no deshace la operación. Ver [ADR 0020](../decisions/0020-eventos-al-bus-con-el-catalogo-de-core.md).

| Origen en el módulo | Evento en el bus | Campos de `data` |
|---|---|---|
| `EventosService.crear()` | `events.event.created.v1` | `eventId, title, locationId, startAt, endAt, capacity, price, currency, category` |
| `InscripcionesService.crear()` | `events.registration.completed.v1` | `eventId, registrationId, userId, amount, currency` |
| `AsistenciaService.registrar()` | `events.attendance.recorded.v1` | `eventId, userId, present: true, checkedAt` |
| `AsistenciaService.revertir()` | `events.attendance.recorded.v1` | `eventId, userId, present: false, checkedAt` |
| `RecordatoriosService` (cron) | `events.reminder.requested.v1` | `eventId, userId, title, startAt, detailsUrl` |

`evento.modificado` y `evento.cancelado` se siguen registrando en memoria, pero **no se envían**: no están en el catálogo de CORE (respondería 400) y ningún módulo los consume. Si alguno los necesita, CORE los cataloga como `events.event.updated.v1` y `events.event.cancelled.v1`, y se agrega la traducción en `aCatalogoCore`.

---

## 4. Pendientes y puntos a confirmar

Estado al 10/11/2026. Nada de esto bloquea la demo contra el CORE simulado; sí condiciona la integración final.

| Con quién | Pendiente | Impacto si no se resuelve |
|---|---|---|
| CORE | Confirmar por escrito los tipos de notificación `EVENT_RESCHEDULED` y `EVENT_CANCELLED` (los propusimos nosotros; el CORE real ya los acepta, verificado en dev el 2/12/2026) | Si CORE los dejara de aceptar, los avisos de reprogramación y cancelación no llegan al alumno; el resto del flujo funciona |
| Grupo 1 (M1) | Aceptar `/eventos/{id}` además de `/events/{id}`, navegar también los tipos `EVENT_RESCHEDULED` y `EVENT_CANCELLED`, y fijar `VITE_EVENTOS_URL` en `https://uadenet-eventos-web.vercel.app` (URL confirmada por nosotros el 3/12/2026) | Los avisos de Eventos se ven en la campanita pero no llevan al detalle del evento |
| CORE | Un usuario de prueba con rol `OPERATIONS_ADMIN` real (hoy se entra como administrativo por el mapeo de roles) | No se valida el camino real del permiso `campus-events:manage` |
| CORE | Saldo en las billeteras de prueba (o habilitar la acreditación de prueba) | El flujo pago y los reembolsos no se pueden probar contra el CORE real, solo contra el simulado |
| CORE | Semántica de reintento de una reversa y derivación de la `Idempotency-Key` | Hoy cada intento usa una clave nueva y la seguridad contra el doble reembolso depende de `conciliarPorReferencia`; con una clave derivada del `transactionId` sería más simple |
| Analítica | Si necesitan `evento.modificado` y `evento.cancelado`, pedir que CORE los catalogue (hoy no se envían) | Sus métricas de frecuencia/presentismo no descuentan eventos cancelados; los ausentes se calculan como inscriptos menos presentes |
| Backoffice | Cargar `BACKOFFICE_BASE_URL` (servidor de integración) en Production antes de pasar `dev → main` | En dev ya corre contra el Backoffice real. Prod sigue con `BackofficeMockController` hasta cargar la variable; la tabla `locaciones` es compartida, ver [ADR 0019](../decisions/0019-unificar-dev-y-prod-con-integraciones-reales.md) |
| Interno | Definir `CRON_SECRET` en Vercel (proyecto de la API, entorno Production) y mergear a `main` | El recordatorio (HU7) y la sincronización de locaciones los dispara un cron diario de Vercel ([ADR 0016](../decisions/0016-cron-diario-de-vercel.md)), implementado. Vercel solo ejecuta crons en producción y el endpoint rechaza todo mientras no exista el secreto |
| Interno | Propagación de cambios de tarifa en Vercel | `TarifasService` ya refresca cada 5 minutos en instancias warm (`TTL_CACHE_MS`) y aplica cooldown ante fallas de red/`429`; solo puede haber una demora de hasta 5 minutos por instancia warm si cambia una tarifa en Backoffice |
| Interno | Aplicar la migration `0003` en Supabase ([`../04-guias/aplicar-migraciones.md`](../04-guias/aplicar-migraciones.md)) | La API con la gestión de eventos falla en cada consulta de eventos hasta que se aplique |
