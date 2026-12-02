import { Injectable, Optional } from '@nestjs/common';
import { db, locaciones } from '@repo/db';
import type { Locacion, SedeBackoffice } from '@repo/contracts';
import { BackofficeClient } from '../../common/backoffice/backoffice.client';
import { LocacionesSyncService } from './locaciones-sync.service';

@Injectable()
export class LocacionesService {
  constructor(
    private readonly backofficeClient: BackofficeClient,
    @Optional() private readonly syncService?: LocacionesSyncService,
  ) {}

  async listar(): Promise<Locacion[]> {
    const existentes = await db
      .select()
      .from(locaciones)
      .orderBy(locaciones.nombre);

    if (existentes.length === 0 && this.syncService) {
      await this.syncService.asegurarSincronizado();
      return db.select().from(locaciones).orderBy(locaciones.nombre);
    }

    return existentes;
  }

  async listarSedes(): Promise<SedeBackoffice[]> {
    return this.backofficeClient.listarSedes();
  }
}
