import { Injectable, Optional } from '@nestjs/common';
import { db, locaciones } from '@repo/db';
import type { Locacion, SedeBackoffice } from '@repo/contracts';
import { BackofficeClient } from '../../common/backoffice/backoffice.client';
import { LocacionesSyncService } from './locaciones-sync.service';

const TTL_SEDES_MS = 10 * 60_000;

@Injectable()
export class LocacionesService {
  private sedesCache: SedeBackoffice[] = [];
  private sedesExpiraEn = 0;
  private sedesCargaEnCurso?: Promise<SedeBackoffice[]>;

  constructor(
    private readonly backofficeClient: BackofficeClient,
    @Optional() private readonly syncService?: LocacionesSyncService,
  ) {}

  async listar(): Promise<Locacion[]> {
    const existentes = await db
      .select()
      .from(locaciones)
      .orderBy(locaciones.nombre);

    // En Vercel el sync por temporizador no corre y el cron diario solo corre en prod: sin ninguna locación apta (tabla vacía o toda deshabilitada) se sincroniza acá.
    if (!existentes.some((fila) => fila.aptoEventos) && this.syncService) {
      await this.syncService.asegurarSincronizado();
      return db.select().from(locaciones).orderBy(locaciones.nombre);
    }

    return existentes;
  }

  async listarSedes(): Promise<SedeBackoffice[]> {
    if (Date.now() < this.sedesExpiraEn) {
      return this.sedesCache;
    }

    this.sedesCargaEnCurso ??= this.backofficeClient
      .listarSedes()
      .then((sedes) => {
        this.sedesCache = sedes;
        this.sedesExpiraEn = Date.now() + TTL_SEDES_MS;
        return sedes;
      })
      .finally(() => {
        this.sedesCargaEnCurso = undefined;
      });

    return this.sedesCargaEnCurso;
  }
}
