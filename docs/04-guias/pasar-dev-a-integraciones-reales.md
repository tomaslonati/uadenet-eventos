# Pasar dev a CORE y Backoffice reales

> Runbook del [ADR 0019](../decisions/0019-unificar-dev-y-prod-con-integraciones-reales.md). Dev y prod comparten el Supabase (ADR 0011): **avisar al grupo antes del paso 2**, porque borra datos de la base que usan los dos entornos.

## Qué se necesita antes

Los valores los tiene quien coordinó la integración con CORE (grupo 10) y Backoffice (grupo 8); no están en el repo:

- `CORE_BASE_URL`, `CORE_CLIENT_ID` y `CORE_CLIENT_SECRET`.
- `BACKOFFICE_BASE_URL`: el servidor **"CORE real"** del Swagger de Backoffice (`openapi-internas.yaml`), `https://backend-integracion-41b2dbda.up.railway.app/internal/v1`. El otro servidor que publican (`backend-production-e464…`) es su simulador de CORE y solo acepta tokens del simulador: con el CORE real devuelve 401. El cliente le saca el sufijo `/internal/v1` si lo trae, así que sirve con o sin él. Backoffice le da `backoffice:read` y `backoffice:people:read` a `events-service`.

## 1. Variables en Vercel

En el proyecto de la API (`uadenet-eventos-api`), dev es el entorno **Preview** y prod es **Production**; los dos con los mismos valores:

| Variable | Dev | Prod |
|---|---|---|
| `CORE_BASE_URL`, `CORE_CLIENT_ID`, `CORE_CLIENT_SECRET` | los reales | los reales |
| `CORE_GATEWAY_SECRET` | **no definirla** | **no definirla** |
| `BACKOFFICE_BASE_URL` | la real | la real |
| `CORE_MOCK_PRIVATE_KEY` | se puede dejar: solo la lee el CORE simulado | no aplica |
| `DATABASE_URL`, `CRON_SECRET` | sin cambios (según el equipo comparten la misma base; los secretos de Vercel no se pueden leer desde el CLI para comprobarlo) | sin cambios |
| `FRONTEND_BASE_URL` | hoy los avisos de dev linkean al front de **prod** (visto el 2/12; la variable está cargada pero su valor no se puede leer). Para que abran el front de dev: `https://uadenet-eventos-web-dev.vercel.app` y redesplegar | `https://uadenet-eventos-web.vercel.app`: seteada explícita, porque es la base de los links de los avisos que llegan a los portales |

`CORE_GATEWAY_SECRET` queda sin definir a propósito: el guard también exigiría la firma del gateway en los pedidos con Bearer, y la web no firma, así que rompería el login. Sin el secreto, con CORE real la API rechaza los headers `X-User-*` y solo acepta Bearer.

En el proyecto de la web, `NEXT_PUBLIC_API_URL` de cada entorno apunta a su API. Es una variable de **build**: después de cambiarla hay que redesplegar.

## 2. Limpiar lo que vino de los simulados

Va **antes** de redesplegar dev con las variables reales. Si no, el primer sync convive con las locaciones simuladas, y los eventos que apuntan a ellas quedan referenciando una locación no apta.

Primero mirar qué se va a borrar (editor SQL de Supabase):

```sql
SELECT count(*) AS locaciones_simuladas FROM locaciones WHERE id::text LIKE 'b0b0b0b0-%';
SELECT id, titulo, estado FROM eventos WHERE locacion_id::text LIKE 'b0b0b0b0-%' OR creado_por LIKE 'seed-%';
SELECT id, email FROM usuarios WHERE id LIKE 'seed-%';
```

Si el listado de eventos incluye alguno que sea real, **parar y revisarlo con el equipo**. Si todo es de demo, en una sola transacción y respetando el orden de las foreign keys:

```sql
BEGIN;

DELETE FROM asistencias WHERE inscripcion_id IN (
  SELECT i.id FROM inscripciones i
  WHERE i.usuario_id LIKE 'seed-%'
     OR i.evento_id IN (SELECT id FROM eventos WHERE locacion_id::text LIKE 'b0b0b0b0-%' OR creado_por LIKE 'seed-%')
);
DELETE FROM inscripciones
  WHERE usuario_id LIKE 'seed-%'
     OR evento_id IN (SELECT id FROM eventos WHERE locacion_id::text LIKE 'b0b0b0b0-%' OR creado_por LIKE 'seed-%');
DELETE FROM eventos WHERE locacion_id::text LIKE 'b0b0b0b0-%' OR creado_por LIKE 'seed-%';
DELETE FROM usuarios WHERE id LIKE 'seed-%';
DELETE FROM locaciones WHERE id::text LIKE 'b0b0b0b0-%';

COMMIT;
```

Los usuarios `test.*@uade.edu.ar` y `student@uade.edu.ar` **no se borran**: sus ids son los mismos que tienen en el CORE real.

## 3. Desplegar y verificar

1. Mergear a `dev` y esperar el deploy de la API y de la web.
2. `GET {API_DEV}/health` responde 200.
3. `GET {API_DEV}/api/v1/locaciones` devuelve las locaciones reales del Backoffice (a los pocos segundos del primer pedido, el sync las trae si la tabla está vacía).
4. Login con una cuenta real de CORE desde la web de dev.
5. Crear un evento con una locación real y, si es pago, ver que la tarifa viene de Backoffice.
6. Inscribirse con una cuenta de prueba y confirmar el descuento en la billetera de CORE.

Si el paso 3 devuelve vacío, mirar los logs de la API: el sync avisa `No se pudo sincronizar el catálogo de locaciones` con el motivo (token M2M, URL o permisos `backoffice:read`).

## Trabajar en local

Con `CORE_BASE_URL` y `BACKOFFICE_BASE_URL` sin definir la API usa los simulados. En ese caso `DATABASE_URL` tiene que apuntar a un Postgres propio, no al Supabase compartido: el sync del simulado inserta locaciones que los entornos reales no tienen.
