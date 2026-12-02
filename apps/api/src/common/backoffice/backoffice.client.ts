import { Injectable, Logger, Optional } from '@nestjs/common';
import {
  backofficeLocationSchema,
  backofficePagedResponseSchema,
  backofficeRateSchema,
  backofficeSiteSchema,
  backofficeUserDetailSchema,
  type BackofficeLocation,
  type BackofficeRate,
  type BackofficeRateCategory,
  type BackofficeSite,
  type BackofficeUserDetail,
  type ConceptoTarifa,
  type EspacioBackoffice,
  type SedeBackoffice,
  type TarifaVigente,
  type UsuarioBackoffice,
} from '@repo/contracts';
import { env } from '@repo/env';
import { z } from 'zod';

import { CoreTokenService } from '../core/core-token.service';
import { mapearRolDominio } from '../guards/core-jwt.guard';
import {
  obtenerEspaciosMockPaginado,
  obtenerSedesMockPaginado,
  obtenerTarifasMockPaginado,
  obtenerUsuarioMockDetalle,
} from './backoffice-mock.controller';

const TIMEOUT_MS = 10_000;
const LIMITE_PAGINA = 100;
const MAX_PAGINAS = 25;

/** Sin `BACKOFFICE_BASE_URL` (o en entorno de test) se usa el Backoffice simulado de esta API. */
export const USA_BACKOFFICE_MOCK =
  env.BACKOFFICE_BASE_URL === undefined || env.NODE_ENV === 'test';

export class BackofficeHttpError extends Error {
  constructor(
    readonly status: number,
    readonly ruta: string,
    readonly code?: string,
    detail?: string,
  ) {
    const detalle = detail ? `: ${detail}` : '';
    const codigo = code ? ` (${code})` : '';
    super(`Backoffice respondió ${status}${codigo} en ${ruta}${detalle}`);
    this.name = 'BackofficeHttpError';
  }
}

function usarMockEnMemoria(): boolean {
  return USA_BACKOFFICE_MOCK && process.env.VERCEL === '1';
}

function obtenerBaseUrl(): string {
  if (env.NODE_ENV === 'test' || !env.BACKOFFICE_BASE_URL) {
    return `http://localhost:${process.env.PORT ?? 3000}/api/v1/backoffice`;
  }
  return env.BACKOFFICE_BASE_URL.replace(/\/internal\/v1\/?$/, '').replace(
    /\/+$/,
    '',
  );
}

function categoriaDeConcepto(concepto: ConceptoTarifa): BackofficeRateCategory {
  return concepto === 'EVENTO_INSCRIPCION_ESPECIAL' ? 'SPECIAL' : 'GENERAL';
}

function conceptoDeCategoria(
  categoria?: BackofficeRateCategory | null,
): ConceptoTarifa {
  return categoria === 'SPECIAL'
    ? 'EVENTO_INSCRIPCION_ESPECIAL'
    : 'EVENTO_INSCRIPCION_GENERAL';
}

function normalizarInstanteAt(fechaOAt?: string): string | undefined {
  if (!fechaOAt) return undefined;
  const limpio = fechaOAt.trim();
  if (!limpio) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(limpio)) {
    return `${limpio}T12:00:00.000Z`;
  }
  return limpio;
}

function mapearSede(site: BackofficeSite): SedeBackoffice {
  return {
    id: site.siteId,
    nombre: site.name,
  };
}

function mapearEspacio(loc: BackofficeLocation): EspacioBackoffice {
  return {
    id: loc.locationId,
    sedeId: loc.siteId,
    codigo: loc.code,
    nombre: loc.name,
    tipo: loc.type,
    capacidad: loc.capacity,
    aptoEventos: loc.eventCapable,
    estado: loc.status,
  };
}

function mapearTarifa(
  rate: BackofficeRate,
  conceptoFallback: ConceptoTarifa,
): TarifaVigente {
  const monto = Number.parseFloat(String(rate.amount));
  if (!Number.isFinite(monto)) {
    throw new Error(
      `Monto de tarifa inválido recibido de Backoffice: ${rate.amount}`,
    );
  }
  return {
    concepto: rate.category
      ? conceptoDeCategoria(rate.category)
      : conceptoFallback,
    sede: rate.siteId ?? null,
    ambitoResuelto: rate.siteId ? 'SEDE' : 'GLOBAL',
    monto,
    moneda: rate.currency,
    unidad: 'MONTO_FIJO',
    vigencia: {
      desde: rate.effectiveFrom,
      hasta: rate.effectiveTo ?? null,
    },
    tarifaId: rate.rateId,
  };
}

function mapearUsuario(user: BackofficeUserDetail): UsuarioBackoffice {
  const roles = [
    ...user.roles,
    ...(user.types ?? (user.type ? [user.type] : [])),
  ];
  const nombreCompleto = `${user.firstName} ${user.lastName}`.trim();
  return {
    id: user.userId,
    nombre: nombreCompleto || user.email,
    email: user.email,
    rol: mapearRolDominio(roles, user.permissions ?? []),
    ...(user.siteId ? { sede: user.siteId } : {}),
  };
}

/**
 * Cliente HTTP de las rutas internas BO1 de Backoffice Administrativo
 * (`/internal/v1/sites`, `/locations`, `/rates`, `/users/{userId}`).
 */
@Injectable()
export class BackofficeClient {
  private readonly logger = new Logger(BackofficeClient.name);

  constructor(
    @Optional() private readonly coreTokenService?: CoreTokenService,
  ) {}

  async listarSedes(): Promise<SedeBackoffice[]> {
    const sites = await this.paginar(
      '/internal/v1/sites',
      { status: 'ACTIVE' },
      backofficeSiteSchema,
      (cursor) =>
        obtenerSedesMockPaginado({
          status: 'ACTIVE',
          cursor,
          limit: LIMITE_PAGINA,
        }),
    );
    return sites.map(mapearSede);
  }

  async listarEspacios(
    filtro: { sedeId?: string; aptoEventos?: boolean } = {},
  ): Promise<EspacioBackoffice[]> {
    const query: Record<string, string> = { status: 'ACTIVE' };
    if (filtro.sedeId) {
      query.siteId = filtro.sedeId;
    }
    if (filtro.aptoEventos !== undefined) {
      query.eventCapable = String(filtro.aptoEventos);
    }

    const locations = await this.paginar(
      '/internal/v1/locations',
      query,
      backofficeLocationSchema,
      (cursor) =>
        obtenerEspaciosMockPaginado({
          siteId: filtro.sedeId,
          eventCapable: filtro.aptoEventos,
          status: 'ACTIVE',
          cursor,
          limit: LIMITE_PAGINA,
        }),
    );
    return locations.map(mapearEspacio);
  }

  /**
   * Consulta la tarifa vigente para una categoría de evento en Backoffice.
   * Devuelve `null` si Backoffice responde `items: []` (o `404`), indicando que
   * no hay ninguna versión vigente para esa fecha/concepto.
   */
  async tarifaVigente(
    concepto: ConceptoTarifa,
    fecha?: string,
  ): Promise<TarifaVigente | null> {
    const category = categoriaDeConcepto(concepto);
    const at = normalizarInstanteAt(fecha);
    const query: Record<string, string> = {
      rateType: 'EVENT_REGISTRATION',
      category,
    };
    if (at) {
      query.at = at;
    }

    const rates = await this.paginar(
      '/internal/v1/rates',
      query,
      backofficeRateSchema,
      (cursor) =>
        obtenerTarifasMockPaginado({
          rateType: 'EVENT_REGISTRATION',
          category,
          at,
          cursor,
          limit: LIMITE_PAGINA,
        }),
      { nullEn404: true },
    );

    if (!rates || rates.length === 0) {
      return null;
    }

    const elegida =
      rates.find((r) => r.status === 'VIGENTE' && !r.siteId) ??
      rates.find((r) => !r.siteId) ??
      rates.find((r) => r.status === 'VIGENTE') ??
      rates[0];

    return elegida ? mapearTarifa(elegida, concepto) : null;
  }

  async obtenerUsuario(id: string): Promise<UsuarioBackoffice> {
    const ruta = `/internal/v1/users/${encodeURIComponent(id)}`;
    const crudo = usarMockEnMemoria()
      ? backofficeUserDetailSchema.parse(obtenerUsuarioMockDetalle(id))
      : await this.pedir(ruta, backofficeUserDetailSchema);

    return mapearUsuario(crudo);
  }

  private async paginar<T>(
    ruta: string,
    queryBase: Record<string, string>,
    itemSchema: z.ZodType<T>,
    mockPagina: (cursor?: string) => unknown,
    opciones?: { nullEn404: true },
  ): Promise<T[]> {
    const pageSchema = backofficePagedResponseSchema(itemSchema);
    const acumulados: T[] = [];
    let cursor: string | undefined;
    const cursoresVistos = new Set<string>();

    for (let pagina = 0; pagina < MAX_PAGINAS; pagina += 1) {
      const params = new URLSearchParams({
        ...queryBase,
        limit: String(LIMITE_PAGINA),
      });
      if (cursor) {
        params.set('cursor', cursor);
      }

      let data: { items: T[]; nextCursor: string | null } | null;
      if (usarMockEnMemoria()) {
        data = pageSchema.parse(mockPagina(cursor));
      } else {
        const rutaConQuery = `${ruta}?${params.toString()}`;
        data = opciones?.nullEn404
          ? await this.pedir(rutaConQuery, pageSchema, { nullEn404: true })
          : await this.pedir(rutaConQuery, pageSchema);
      }

      if (!data) {
        return acumulados;
      }

      acumulados.push(...data.items);
      if (!data.nextCursor || cursoresVistos.has(data.nextCursor)) {
        break;
      }
      cursoresVistos.add(data.nextCursor);
      cursor = data.nextCursor;
    }

    return acumulados;
  }

  private async pedir<T>(
    ruta: string,
    schema: z.ZodType<T>,
    opciones: { nullEn404: true },
  ): Promise<T | null>;
  private async pedir<T>(ruta: string, schema: z.ZodType<T>): Promise<T>;
  private async pedir<T>(
    ruta: string,
    schema: z.ZodType<T>,
    opciones?: { nullEn404: true },
  ): Promise<T | null> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    const token = await this.coreTokenService?.obtenerToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    } else if (!USA_BACKOFFICE_MOCK) {
      throw new Error(
        `No se pudo obtener el token de servicio M2M de CORE para llamar a Backoffice (${ruta}).`,
      );
    }

    const respuesta = await fetch(`${obtenerBaseUrl()}${ruta}`, {
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (respuesta.status === 404 && opciones?.nullEn404) {
      return null;
    }
    if (!respuesta.ok) {
      const problema = (await respuesta.json().catch(() => null)) as {
        code?: string;
        detail?: string;
        message?: string;
      } | null;
      const err = new BackofficeHttpError(
        respuesta.status,
        ruta,
        problema?.code,
        problema?.detail ?? problema?.message,
      );
      this.logger.warn(err.message);
      throw err;
    }

    return schema.parse(await respuesta.json());
  }
}
