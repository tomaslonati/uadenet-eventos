import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { db, locaciones, notInArray, sql } from '@repo/db';
import {
  BackofficeClient,
  USA_BACKOFFICE_MOCK,
} from '../../common/backoffice/backoffice.client';

/** El catálogo de espacios cambia poco: alcanza con una sincronización espaciada. */
export const INTERVALO_SYNC_MS = 10 * 60_000;

/**
 * Mantiene la copia local de `locaciones` a partir del catálogo BO1 de Backoffice
 * (ADR 0013): consulta `/internal/v1/sites` y `/internal/v1/locations?eventCapable=true&status=ACTIVE`.
 */
@Injectable()
export class LocacionesSyncService implements OnModuleDestroy {
  private readonly logger = new Logger(LocacionesSyncService.name);
  private temporizador?: ReturnType<typeof setInterval>;
  private syncEnCurso?: Promise<void>;

  constructor(private readonly backoffice: BackofficeClient) {}

  /** Se llama una vez levantado el servidor: el primer sync puede apuntar a esta misma API. */
  iniciarSincronizacion(intervaloMs = INTERVALO_SYNC_MS): void {
    void this.sincronizar();
    this.temporizador = setInterval(() => void this.sincronizar(), intervaloMs);
    if (typeof this.temporizador === 'object') {
      this.temporizador.unref?.();
    }
  }

  onModuleDestroy(): void {
    if (this.temporizador !== undefined) {
      clearInterval(this.temporizador);
    }
  }

  /** Evita disparos simultáneos cuando la tabla local está vacía en serverless. */
  asegurarSincronizado(): Promise<void> {
    return this.sincronizar();
  }

  async sincronizar(): Promise<void> {
    if (this.syncEnCurso) {
      return this.syncEnCurso;
    }

    this.syncEnCurso = this.ejecutarSincronizacion().finally(() => {
      this.syncEnCurso = undefined;
    });
    return this.syncEnCurso;
  }

  private async ejecutarSincronizacion(): Promise<void> {
    try {
      const [sedes, espacios] = await Promise.all([
        this.backoffice.listarSedes(),
        this.backoffice.listarEspacios({ aptoEventos: true }),
      ]);
      const nombreDeSede = new Map(sedes.map((sede) => [sede.id, sede.nombre]));

      const filas = espacios
        .filter(
          (espacio) =>
            espacio.aptoEventos &&
            espacio.estado === 'ACTIVE' &&
            nombreDeSede.has(espacio.sedeId),
        )
        .map((espacio) => ({
          id: espacio.id,
          nombre: espacio.nombre,
          sede: nombreDeSede.get(espacio.sedeId)!,
          capacidad: espacio.capacidad,
          aptoEventos: true,
        }));

      // Se arma todo antes de escribir: si algo falló arriba, no se toca la copia local.
      if (filas.length === 0) {
        this.logger.warn(
          'Backoffice no devolvió espacios aptos para eventos; se conserva el catálogo local.',
        );
        return;
      }

      await db
        .insert(locaciones)
        .values(filas)
        .onConflictDoUpdate({
          target: locaciones.id,
          set: {
            nombre: sql`excluded.nombre`,
            sede: sql`excluded.sede`,
            capacidad: sql`excluded.capacidad`,
            aptoEventos: sql`excluded.apto_eventos`,
          },
        });

      // El catálogo simulado no es el de la base compartida: deshabilitar "lo que no vino" rompería las locaciones reales.
      if (USA_BACKOFFICE_MOCK) {
        return;
      }

      // Lo que Backoffice ya no marca apto no se borra (hay eventos que lo referencian): se deshabilita.
      await db
        .update(locaciones)
        .set({ aptoEventos: false })
        .where(
          notInArray(
            locaciones.id,
            filas.map((fila) => fila.id),
          ),
        );
    } catch (error) {
      this.logger.warn(
        `No se pudo sincronizar el catálogo de locaciones: ${String(error)}`,
      );
    }
  }
}
