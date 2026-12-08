# ADR 0022 — El front reenvía `/api/v1/*` a la API

**Contexto:** el Gateway de CORE tiene configurada, para el módulo `events`, una URL upstream que apunta al dominio del front (`uadenet-eventos-web.vercel.app`) en lugar del de la API. Los pedidos del Portal del Estudiante (`/api/v1/events/*`) llegan a Next.js y responden 404 con una página HTML, así que el portal no obtiene eventos (ticket G1→G6/G10). Corregirlo en el Gateway depende de otro grupo.

**Opciones consideradas:**
1. Pedir a G10 que cambie la URL upstream. Descartada como única vía: no depende de nosotros ni del plazo.
2. Que el front reenvíe `/api/v1/*` a la API con un `rewrite` de Next.js. **Elegida.**

**Decisión:**
- `apps/web/next.config.ts` reescribe `/api/v1/:path*` a `${NEXT_PUBLIC_API_URL}/api/v1/:path*`. Los headers (`Authorization` incluido) y la query pasan sin cambios.
- Si G10 corrige la URL upstream, el rewrite queda sin uso y no molesta.

**Consecuencias:**
- El pedido da un salto más (Gateway, front, API), resuelto por la capa de rutas de Vercel.
- La web propia sigue llamando directo a la API con `NEXT_PUBLIC_API_URL`; solo cambia lo que llega a su dominio bajo `/api/v1/`.
- `NEXT_PUBLIC_API_URL` se lee en el **build**: el rewrite apunta a la API con la que se construyó cada entorno.
- Ninguna página del front vive bajo `/api/v1/`, así que no se pisa nada.
