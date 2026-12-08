import { randomUUID } from 'node:crypto';
import { Injectable, Logger, Optional } from '@nestjs/common';
import {
  coreEventEnvelopeSchema,
  eventoAnaliticaSchema,
  type AsistenciaConfirmada,
  type AsistenciaRevertida,
  type EventoAnalitica,
  type EventoCancelado,
  type EventoCreado,
  type EventoModificado,
  type InscripcionRegistrada,
} from '@repo/contracts';
import { env } from '@repo/env';
import { fetchCore, obtenerCoreBaseUrl } from '../core/core-crypto';
import { CoreTokenService } from '../core/core-token.service';

type SinMetadatos<T extends EventoAnalitica> = Omit<T, 'tipo' | 'emitidoEn'>;

const MAXIMO_RETENIDOS = 100;

/** Se espera el envío (en Vercel la función se congela al responder), pero sin colgar el pedido si CORE tarda. */
const TIMEOUT_ENVIO_MS = 3_000;

const monto = (pesos: number): string => pesos.toFixed(2);

/**
 * Traduce un evento del módulo al catálogo del bus de CORE (nombres y campos en inglés; `price` y
 * `amount` como texto con dos decimales). CORE responde 400 a lo que no está en su catálogo, así que
 * `evento.modificado` y `evento.cancelado`, que no tienen equivalente, no se envían.
 */
function aCatalogoCore(
  evento: EventoAnalitica,
): { eventType: string; data: Record<string, unknown> } | null {
  switch (evento.tipo) {
    case 'evento.creado':
      return {
        eventType: 'events.event.created.v1',
        data: {
          eventId: evento.eventoId,
          title: evento.titulo,
          locationId: evento.locacionId,
          startAt: evento.fechaInicio,
          endAt: evento.fechaFin,
          capacity: evento.cupoMaximo,
          price: monto(evento.precio),
          currency: 'ARS',
          ...(evento.categoria ? { category: evento.categoria } : {}),
        },
      };
    case 'inscripcion.registrada':
      return {
        eventType: 'events.registration.completed.v1',
        data: {
          eventId: evento.eventoId,
          registrationId: evento.inscripcionId,
          userId: evento.usuarioId,
          amount: monto(evento.monto),
          currency: 'ARS',
        },
      };
    case 'asistencia.confirmada':
      return {
        eventType: 'events.attendance.recorded.v1',
        data: {
          eventId: evento.eventoId,
          userId: evento.usuarioId,
          present: true,
          checkedAt: evento.confirmadaEn,
        },
      };
    case 'asistencia.revertida':
      return {
        eventType: 'events.attendance.recorded.v1',
        data: {
          eventId: evento.eventoId,
          userId: evento.usuarioId,
          present: false,
          checkedAt: evento.revertidaEn,
        },
      };
    default:
      return null;
  }
}

/**
 * Publica hacia Analítica Institucional (vía bus de eventos de CORE) los eventos
 * de frecuencia (`evento.creado`), concurrencia (`inscripcion.registrada`) y presentismo
 * (`asistencia.confirmada` y `asistencia.revertida`). Los cambios y cancelaciones del evento
 * se registran en memoria pero no salen al bus (ver `aCatalogoCore`).
 *
 * Envía `POST /internal/v1/events` a CORE con el sobre estándar v1 (`specVersion: '1.0'`).
 * Nunca lanza: un evento que no sale no puede deshacer la operación que lo originó.
 */
@Injectable()
export class AnaliticaService {
  private readonly logger = new Logger(AnaliticaService.name);
  readonly publicados: EventoAnalitica[] = [];

  constructor(@Optional() private readonly tokenService?: CoreTokenService) {}

  async eventoCreado(datos: SinMetadatos<EventoCreado>): Promise<void> {
    return this.publicar({
      tipo: 'evento.creado',
      ...datos,
      emitidoEn: ahora(),
    });
  }

  async eventoModificado(datos: SinMetadatos<EventoModificado>): Promise<void> {
    return this.publicar({
      tipo: 'evento.modificado',
      ...datos,
      emitidoEn: ahora(),
    });
  }

  async eventoCancelado(datos: SinMetadatos<EventoCancelado>): Promise<void> {
    return this.publicar({
      tipo: 'evento.cancelado',
      ...datos,
      emitidoEn: ahora(),
    });
  }

  async inscripcionRegistrada(
    datos: SinMetadatos<InscripcionRegistrada>,
  ): Promise<void> {
    return this.publicar({
      tipo: 'inscripcion.registrada',
      ...datos,
      emitidoEn: ahora(),
    });
  }

  async asistenciaConfirmada(
    datos: SinMetadatos<AsistenciaConfirmada>,
  ): Promise<void> {
    return this.publicar({
      tipo: 'asistencia.confirmada',
      ...datos,
      emitidoEn: ahora(),
    });
  }

  async asistenciaRevertida(
    datos: SinMetadatos<AsistenciaRevertida>,
  ): Promise<void> {
    return this.publicar({
      tipo: 'asistencia.revertida',
      ...datos,
      emitidoEn: ahora(),
    });
  }

  private async publicar(evento: EventoAnalitica): Promise<void> {
    try {
      const valido = eventoAnaliticaSchema.parse(evento);
      this.publicados.push(valido);
      if (this.publicados.length > MAXIMO_RETENIDOS) {
        this.publicados.shift();
      }

      await this.enviarACore(valido);
    } catch (error) {
      this.logger.error(
        `No se pudo publicar ${evento.tipo} hacia Analítica: ${String(error)}`,
      );
    }
  }

  private async enviarACore(evento: EventoAnalitica): Promise<void> {
    const catalogo = aCatalogoCore(evento);
    if (!catalogo) {
      return;
    }

    try {
      const token = await this.tokenService?.obtenerToken();
      if (this.tokenService && !token) {
        this.logger.error(
          `No hay token de servicio de CORE: ${catalogo.eventType} no se publicó.`,
        );
        return;
      }
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const envelope = coreEventEnvelopeSchema.parse({
        specVersion: '1.0',
        eventId: randomUUID(),
        eventType: catalogo.eventType,
        source: 'events',
        occurredAt: evento.emitidoEn,
        subject: evento.eventoId,
        correlationId: randomUUID(),
        causationId: null,
        actor: {
          type: 'service',
          id: env.CORE_CLIENT_ID,
        },
        data: catalogo.data,
      });

      const res = await fetchCore(
        `${obtenerCoreBaseUrl()}/internal/v1/events`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(envelope),
          signal: AbortSignal.timeout(TIMEOUT_ENVIO_MS),
        },
      );

      if (!res.ok && !env.CORE_BASE_URL) {
        return;
      }
      if (!res.ok) {
        const detalle = await res.text().catch(() => '');
        this.logger.warn(
          `CORE respondió ${res.status} al publicar ${catalogo.eventType}: ${detalle.slice(0, 300)}`,
        );
      }
    } catch (error) {
      this.logger.warn(
        `No se pudo publicar ${catalogo.eventType} en CORE: ${String(error)}`,
      );
    }
  }
}

function ahora(): string {
  return new Date().toISOString();
}
