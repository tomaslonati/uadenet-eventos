# ADR 0021 — El guard solo acepta tokens de usuario emitidos por CORE

**Contexto:** las pruebas de integración de G8 (W-26 y W-46) mostraron que `CoreJwtGuard` verificaba solo la firma RS256 y el vencimiento del JWT: un token de servicio de cualquier módulo entraba como usuario, y si no traía roles los tomaba del header `X-User-Roles`, que escribe quien hace el pedido. Además aceptaba una firma del gateway con cualquier fecha, así que una captura servía para siempre.

**Opciones consideradas:**
1. Cargar `CORE_GATEWAY_SECRET` en Vercel para cerrar los headers sin firma. Descartada: con el secreto definido el guard exige `X-Core-Signature` también en los pedidos con Bearer, y la web no firma, así que se rompería el login (ver `pasar-dev-a-integraciones-reales.md`).
2. Endurecer el guard sin variables nuevas. **Elegida.**

**Decisión:**
- `CoreJwksService` rechaza un JWT cuyo `iss` no sea CORE (el origen de `CORE_BASE_URL`, o `uadenet-core` con el CORE simulado) o cuya `aud` no incluya `uadenet`. Si el token no trae `iss` o `aud`, no se rechaza: la firma ya prueba que lo emitió CORE.
- `CoreJwtGuard` rechaza los tokens cuyo `sub` empieza con `service:` (los de servicio) y toma roles, permisos y carreras solo del token, nunca de `X-User-*`.
- Con `CORE_GATEWAY_SECRET` definido, `X-Core-Timestamp` debe estar a menos de 5 minutos del reloj del servidor (segundos, milisegundos o ISO). Hoy el secreto no se define, así que esto no se ejerce en dev ni en prod.

**Consecuencias:**
- Si `CORE_BASE_URL` apuntara a un host distinto del `iss` que firma CORE, todos los tokens se rechazarían. Dev y prod comparten las variables (ADR 0019); se probó el login y una ruta autenticada en dev antes de llevarlo a `main`.
- Ningún módulo puede llamar a esta API con su token de servicio. Los consumidores conocidos (portales de Estudiante y Docente) usan el token del propio usuario.
- Los headers `X-User-*` siguen rechazados cuando no hay secreto del gateway.
