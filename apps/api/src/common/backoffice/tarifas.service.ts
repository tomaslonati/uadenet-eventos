import {
  ConflictException,
  Injectable,
  Logger,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  CONCEPTO_POR_CATEGORIA,
  type CategoriaPrecio,
  type TarifaVigente,
} from '@repo/contracts';
import { BackofficeClient, BackofficeHttpError } from './backoffice.client';

/** Frecuencia del polling en proceso largo: 60 s (ver ADR 0014). */
export const INTERVALO_POLLING_MS = 60_000;

/** En Vercel serverless no corre `setInterval`; la instancia warm refresca cada 5 min. */
export const TTL_CACHE_MS = 5 * 60_000;

/** Ventana mínima de enfriamiento tras falla de Backoffice para evitar cascada de timeouts. */
export const COOLDOWN_FALLO_MS = 30_000;

const CATEGORIAS = Object.keys(CONCEPTO_POR_CATEGORIA) as CategoriaPrecio[];

function hoy(): string {
  return new Date().toLocaleDateString('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
  });
}

function cooldownMsDeError(error: unknown): number {
  if (
    error instanceof BackofficeHttpError &&
    error.status === 429 &&
    error.retryAfterSeconds !== undefined &&
    error.retryAfterSeconds > 0
  ) {
    return error.retryAfterSeconds * 1000;
  }
  return COOLDOWN_FALLO_MS;
}

/**
 * Caché local de la tarifa vigente de Backoffice, refrescado por polling
 * (ADR 0014) y por TTL en arranques serverless. "Al momento del cobro" lee
 * este caché, sin disparar una llamada nueva por cada inscripción.
 */
@Injectable()
export class TarifasService implements OnModuleDestroy {
  private readonly logger = new Logger(TarifasService.name);
  private readonly cache = new Map<CategoriaPrecio, TarifaVigente>();
  private readonly cargadas = new Set<CategoriaPrecio>();
  private readonly falloUltimaCarga = new Set<CategoriaPrecio>();
  private readonly ultimaCarga = new Map<CategoriaPrecio, number>();
  private readonly cooldownHasta = new Map<CategoriaPrecio, number>();
  private diaCache?: string;
  private temporizador?: ReturnType<typeof setInterval>;
  private cargaEnCurso?: Promise<void>;

  constructor(private readonly backoffice: BackofficeClient) {}

  /** Se llama una vez levantado el servidor: el primer refresh puede apuntar a esta misma API. */
  iniciarPolling(intervaloMs = INTERVALO_POLLING_MS): void {
    void this.refrescar();
    this.temporizador = setInterval(() => void this.refrescar(), intervaloMs);
    if (typeof this.temporizador === 'object') {
      this.temporizador.unref?.();
    }
  }

  onModuleDestroy(): void {
    if (this.temporizador !== undefined) {
      clearInterval(this.temporizador);
    }
  }

  /** Garantiza carga inicial en cold start y refresco cuando vence el TTL o cambia el día. */
  async asegurarCargado(): Promise<void> {
    const ahora = Date.now();
    const diaActual = hoy();
    const requiereRefresco = CATEGORIAS.some((categoria) => {
      if (ahora < (this.cooldownHasta.get(categoria) ?? 0)) {
        return false;
      }
      if (!this.cargadas.has(categoria)) {
        return true;
      }
      if (this.diaCache !== diaActual) {
        return true;
      }
      const ts = this.ultimaCarga.get(categoria) ?? 0;
      return ahora - ts >= TTL_CACHE_MS;
    });

    if (!requiereRefresco) {
      return;
    }

    this.cargaEnCurso ??= this.refrescar().finally(() => {
      this.cargaEnCurso = undefined;
    });
    await this.cargaEnCurso;
  }

  async refrescar(): Promise<void> {
    const ahoraIso = new Date().toISOString();
    const diaActual = hoy();

    if (typeof this.backoffice.tarifasVigentesEventos === 'function') {
      try {
        const tarifas = await this.backoffice.tarifasVigentesEventos(ahoraIso);
        const ahora = Date.now();
        for (const categoria of CATEGORIAS) {
          this.registrarExito(categoria, tarifas[categoria], diaActual, ahora);
        }
      } catch (error) {
        const hasta = Date.now() + cooldownMsDeError(error);
        for (const categoria of CATEGORIAS) {
          this.falloUltimaCarga.add(categoria);
          this.cooldownHasta.set(categoria, hasta);
        }
        this.logger.warn(
          `No se pudieron refrescar las tarifas de eventos: ${String(error)}`,
        );
      }
      return;
    }

    await Promise.all(
      CATEGORIAS.map(async (categoria) => {
        try {
          const tarifa = await this.backoffice.tarifaVigente(
            CONCEPTO_POR_CATEGORIA[categoria],
            ahoraIso,
          );
          this.registrarExito(categoria, tarifa, diaActual, Date.now());
        } catch (error) {
          // Ante una falla de red se conserva la última tarifa conocida.
          this.falloUltimaCarga.add(categoria);
          this.cooldownHasta.set(
            categoria,
            Date.now() + cooldownMsDeError(error),
          );
          this.logger.warn(
            `No se pudo refrescar la tarifa de ${categoria}: ${String(error)}`,
          );
        }
      }),
    );
  }

  private registrarExito(
    categoria: CategoriaPrecio,
    tarifa: TarifaVigente | null,
    diaActual: string,
    ahora: number,
  ): void {
    if (tarifa) {
      this.cache.set(categoria, tarifa);
    } else {
      this.cache.delete(categoria);
    }
    this.cargadas.add(categoria);
    this.falloUltimaCarga.delete(categoria);
    this.cooldownHasta.delete(categoria);
    this.ultimaCarga.set(categoria, ahora);
    this.diaCache = diaActual;
  }

  /**
   * Monto entero en pesos de la tarifa vigente, o `null` si no hay ninguna.
   * Se redondea porque el descuento de CORE y `montoCobrado` son enteros.
   */
  precioDe(categoria: CategoriaPrecio | null): number | null {
    const tarifa = categoria ? this.cache.get(categoria) : undefined;
    return tarifa ? Math.round(tarifa.monto) : null;
  }

  /** Como `precioDe`, pero rechaza si no hay tarifa vigente (409) o si Backoffice no respondió (503). */
  exigirPrecio(categoria: CategoriaPrecio): number {
    const precio = this.precioDe(categoria);
    if (precio !== null) {
      return precio;
    }
    if (this.falloUltimaCarga.has(categoria) && !this.cargadas.has(categoria)) {
      throw new ServiceUnavailableException(
        'No se pudo consultar la tarifa vigente en Backoffice.',
      );
    }
    throw new ConflictException(
      `No hay una tarifa vigente en Backoffice para la categoría "${categoria}".`,
    );
  }
}
