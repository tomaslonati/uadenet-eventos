# ADR 0019 — Dev y prod con integraciones reales (revierte ADR 0018)

**Contexto:** dev y prod comparten el mismo proyecto Supabase (ADR 0011). El sync de locaciones (`locaciones-sync.service.ts`) deshabilita (`apto_eventos = false`) toda locación que no vino del Backoffice que tiene configurado. Con el ADR 0018, dev hablaba con un Backoffice simulado y prod con el real, cada uno con ids de locación distintos: cada entorno deshabilitaba las locaciones del otro (en cada arranque y cada 10 minutos), y crear un evento en uno fallaba por locación no apta. Lo mismo pasaba si alguien levantaba la API en local, con mocks, contra el Supabase compartido. Además la entrega 3 pide el módulo integrado de punta a punta, así que el motivo del ADR 0018 (CORE intermitente) ya no alcanza.

**Opciones consideradas:**
1. Una base de datos aparte para dev. Es la más limpia, pero el equipo la descartó por ahora: es esfuerzo extra y las migraciones habría que correrlas en otro proyecto.
2. Dev mockeado y prod real, como en ADR 0018, con parches en el sync. Descartada: sigue habiendo datos de demo mezclados con datos reales en las mismas tablas.
3. **Unificar:** dev y prod con CORE y Backoffice reales. Elegida.

**Decisión:**
- Los dos proyectos de Vercel (dev y prod) definen las mismas variables de integración: `CORE_BASE_URL`, `BACKOFFICE_BASE_URL`, `CORE_CLIENT_ID` y `CORE_CLIENT_SECRET`. `CORE_GATEWAY_SECRET` no se define: el guard exige la firma del gateway también en los pedidos con Bearer y la web no firma; sin el secreto, con CORE real la API rechaza los headers `X-User-*`. `BACKOFFICE_BASE_URL` apunta al servidor de Backoffice que valida tokens del CORE real (el de integración), no a su simulador. `CORE_MOCK_PRIVATE_KEY` queda inerte con el CORE real.
- El mock de CORE y de Backoffice sigue en el código, pero queda para local y tests: no se usa en ningún entorno desplegado.
- El sync de locaciones no deshabilita nada cuando corre contra el Backoffice simulado (`USA_BACKOFFICE_MOCK`). Cierra el caso de alguien que levanta la API en local con el `.env` por defecto y `DATABASE_URL` apuntando al Supabase compartido.
- Se limpian de la base compartida las filas de origen simulado: locaciones `b0b0b0b0-…`, usuarios `seed-*` y los eventos e inscripciones de demo que las referencian. Se avisa en el grupo antes de correrlo (ver `AGENTS.md`).

**Consecuencias:**
- Dev vuelve a depender de que CORE y Backoffice respondan. Si alguno cae, dev cae con él.
- Las pruebas en dev mueven billeteras reales (sandbox) del CORE y escriben datos que prod también ve: no hay un entorno donde romper sin consecuencias.
- Un local con mocks contra el Supabase compartido ya no deshabilita locaciones, pero sí inserta las locaciones simuladas como aptas. Para trabajar en local con mocks, usar un Postgres propio (`DATABASE_URL` local) o las variables reales.
- Si más adelante se quiere aislar dev, la opción 1 sigue vigente y no choca con esta decisión.
- Reemplaza la parte de "dev mockeado" del [ADR 0018](0018-core-simulado-en-dev-y-real-en-prod.md); el resto del 0018 (cómo se elige el mock por la URL y cómo corre en local) sigue valiendo.
