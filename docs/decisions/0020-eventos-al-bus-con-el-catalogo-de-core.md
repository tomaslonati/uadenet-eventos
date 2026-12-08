# ADR 0020 — Eventos al bus con los nombres y campos del catálogo de CORE

**Contexto:** CORE valida cada evento de `POST /internal/v1/events` contra su catálogo y responde 400 `EVENT_SCHEMA_INVALID` si el nombre o los campos obligatorios no coinciden. Los seis eventos que publicábamos (`evento.creado.v1`, `inscripcion.registrada.v1`, etc., con campos en castellano) estaban todos fuera del catálogo: ninguno llegaba a Analítica, y desde el commit `0c813f7` tampoco el recordatorio, así que el alumno quedaba sin aviso (pruebas de integración I-04 e I-38).

**Opciones consideradas:**
1. Pedir a CORE que catalogue nuestros nombres. Descartada: no es viable en el plazo y el catálogo ya tiene equivalentes.
2. Traducir al catálogo de CORE dentro de nuestro módulo. **Elegida.**

**Decisión:**
- `AnaliticaService` mantiene sus eventos de dominio internos y los traduce en un solo lugar (`aCatalogoCore`): `evento.creado` a `events.event.created.v1`, `inscripcion.registrada` a `events.registration.completed.v1` y `asistencia.confirmada` a `events.attendance.recorded.v1`. El recordatorio sale como `events.reminder.requested.v1`, uno por alumno, sin la notificación REST.
- `price` y `amount` viajan como texto con dos decimales. Al evento creado se le suma `category` (el tipo del evento) como campo extra, que CORE distribuye sin cambios.
- Al revertir una asistencia se emite el mismo evento con `present: false`. No se calculan ausentes: Analítica los obtiene como inscriptos menos presentes.
- `evento.modificado` y `evento.cancelado` no se envían (no están en el catálogo y nadie los consume); se siguen registrando en memoria.
- El envío se espera, con tope de 3 s, porque en Vercel la función se congela al responder. No llama a CORE sin token de servicio y registra el cuerpo del 4xx. Nunca lanza.

**Consecuencias:**
- Cada alta, inscripción y asistencia suma a la respuesta lo que tarde CORE en aceptar el evento, hasta 3 s.
- Analítica deja de recibir cancelaciones y cambios del evento hasta que CORE los catalogue y alguien los consuma.
- Los nombres del catálogo quedan en `aCatalogoCore` y en `NotificacionesService`: un cambio del catálogo de CORE se corrige ahí.
