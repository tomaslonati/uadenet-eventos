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
  type CategoriaPrecio,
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
    readonly retryAfterSeconds?: number,
  ) {
    const detalle = detail ? `: ${detail}` : '';
    const codigo = code ? ` (${code})` : '';
    super(`Backoffice respondió ${status}${codigo} en ${ruta}${detalle}`);
    this.name = 'BackofficeHttpError';
  }
}

function parsearRetryAfter(valor: string | null): number | undefined {
  if (!valor) return undefined;
  const limpio = valor.trim();
  if (!/^\d+(\.\d+)?$/.test(limpio)) return undefined;
  const segundos = Number.parseFloat(limpio);
  return Number.isFinite(segundos) && segundos >= 0 ? segundos : undefined;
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
  ) {
    if (!USA_BACKOFFICE_MOCK && env.BACKOFFICE_BASE_URL?.includes('/api/v1')) {
      this.logger.warn(
        `BACKOFFICE_BASE_URL (${env.BACKOFFICE_BASE_URL}) contiene "/api/v1". BackofficeClient consume las rutas directas BO1 (/internal/v1/*); verificá que apunte a la URL interna de Backoffice.`,
      );
    }
  }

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
   * Consulta la tarifa global vigente para una categoría de evento en Backoffice.
   * Devuelve `null` si Backoffice no tiene ninguna tarifa global `VIGENTE` para esa fecha/concepto.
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

    const elegida = rates.find(
      (r) =>
        r.status === 'VIGENTE' &&
        !r.siteId &&
        (!r.category || r.category === category),
    );
    return elegida ? mapearTarifa(elegida, concepto) : null;
  }

  /**
   * Consulta en un único request ambas tarifas globales vigentes de eventos (`GENERAL` y `SPECIAL`),
   * reduciendo el consumo de cuota BO1 (120 req/min).
   */
  async tarifasVigentesEventos(
    fecha?: string,
  ): Promise<Record<CategoriaPrecio, TarifaVigente | null>> {
    const at = normalizarInstanteAt(fecha);
    const query: Record<string, string> = {
      rateType: 'EVENT_REGISTRATION',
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
          at,
          cursor,
          limit: LIMITE_PAGINA,
        }),
      { nullEn404: true },
    );

    const globalesVigentes = rates.filter(
      (r) => r.status === 'VIGENTE' && !r.siteId,
    );
    const rateGeneral = globalesVigentes.find((r) => r.category === 'GENERAL');
    const rateEspecial = globalesVigentes.find((r) => r.category === 'SPECIAL');

    return {
      general: rateGeneral
        ? mapearTarifa(rateGeneral, 'EVENTO_INSCRIPCION_GENERAL')
        : null,
      especial: rateEspecial
        ? mapearTarifa(rateEspecial, 'EVENTO_INSCRIPCION_ESPECIAL')
        : null,
    };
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
    let truncada = false;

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
      if (pagina === MAX_PAGINAS - 1) {
        truncada = true;
        break;
      }
      cursoresVistos.add(data.nextCursor);
      cursor = data.nextCursor;
    }

    if (truncada) {
      this.logger.warn(
        `Paginación truncada en ${ruta} al alcanzar ${MAX_PAGINAS} páginas (${acumulados.length} ítems acumulados).`,
      );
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
      const retryAfterSeconds =
        respuesta.status === 429
          ? parsearRetryAfter(respuesta.headers.get('Retry-After'))
          : undefined;
      const err = new BackofficeHttpError(
        respuesta.status,
        ruta,
        problema?.code,
        problema?.detail ?? problema?.message,
        retryAfterSeconds,
      );
      this.logger.warn(err.message);
      throw err;
    }

    return schema.parse(await respuesta.json());
  }
}
