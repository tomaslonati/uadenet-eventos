import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type {
  CoreNotificationsPage,
  UsuarioBackoffice,
  WalletBalance,
  WalletTransaction,
  WalletTransactionsPage,
} from '@repo/contracts';
import {
  BackofficeClient,
  BackofficeHttpError,
} from '../../common/backoffice/backoffice.client';
import { NotificacionesService } from '../../common/core/notificaciones.service';
import { SaldoService } from '../../common/core/saldo.service';
import {
  USUARIO_DEMO,
  USUARIO_DEMO_ID,
  type UsuarioAutenticado,
} from '../../common/usuario-demo';

const TTL_SEDES_MS = 10 * 60_000;

/** Máximo por recarga, en pesos. Es un tope de este módulo (CORE no lo informa) y alcanza para los montos que ofrece la UI. */
export const TOPE_RECARGA = 50_000;

@Injectable()
export class UsuariosService {
  private readonly logger = new Logger(UsuariosService.name);
  private nombresSedeCache = new Map<string, string>();
  private sedesExpiraEn = 0;
  private sedesCargaEnCurso?: Promise<void>;

  constructor(
    private readonly backofficeClient: BackofficeClient,
    @Optional() private readonly saldoService?: SaldoService,
    @Optional() private readonly notificacionesService?: NotificacionesService,
  ) {}

  /**
   * Obtiene los datos del usuario actualmente autenticado desde Backoffice Administrativo.
   * Si Backoffice no tiene el perfil o no responde, usa la identidad verificada del JWT
   * como respaldo para no bloquear la sesión en el portal.
   */
  async obtenerActual(
    usuario: string | UsuarioAutenticado = USUARIO_DEMO_ID,
  ): Promise<UsuarioBackoffice> {
    const usuarioId = typeof usuario === 'string' ? usuario : usuario.id;
    try {
      const perfil = await this.backofficeClient.obtenerUsuario(usuarioId);
      return await this.enriquecerSede(perfil);
    } catch (error) {
      const respaldo =
        typeof usuario !== 'string'
          ? usuario
          : usuarioId === USUARIO_DEMO_ID
            ? USUARIO_DEMO
            : null;
      if (!respaldo) {
        throw error;
      }
      this.logger.warn(
        `No se pudo obtener el perfil de ${usuarioId} en Backoffice; usando claims del JWT: ${String(error)}`,
      );
      return {
        id: respaldo.id,
        nombre: respaldo.nombre,
        email: respaldo.email,
        rol: respaldo.rol,
      };
    }
  }

  /** Consulta el saldo institucional del usuario autenticado en CORE (`GET /api/v1/wallets/me`). */
  async obtenerSaldoActual(
    usuarioId: string = USUARIO_DEMO_ID,
    tokenUsuario?: string,
  ): Promise<WalletBalance> {
    if (!this.saldoService) {
      return {
        walletId: '00000000-0000-4000-8000-000000000000',
        userId: usuarioId,
        balance: '10000.00',
        currency: 'ARS',
        updatedAt: new Date().toISOString(),
      };
    }
    return this.saldoService.consultarSaldo(usuarioId, tokenUsuario);
  }

  /** Lista los últimos movimientos de billetera del usuario en CORE (`GET /api/v1/wallets/me/transactions`). */
  async listarMovimientosActual(
    usuarioId: string = USUARIO_DEMO_ID,
    tokenUsuario?: string,
  ): Promise<WalletTransactionsPage> {
    if (!this.saldoService) {
      return { items: [], nextCursor: null };
    }
    return this.saldoService.listarMovimientos(usuarioId, tokenUsuario);
  }

  /** Recarga saldo en la billetera institucional de CORE (`POST /api/v1/wallets/me/top-ups`). */
  async recargarSaldoActual(
    monto: number,
    usuarioId: string = USUARIO_DEMO_ID,
    tokenUsuario?: string,
  ): Promise<WalletTransaction> {
    if (!Number.isInteger(monto) || monto <= 0) {
      throw new BadRequestException(
        'El monto de recarga debe ser un número entero de pesos mayor a 0.',
      );
    }
    if (monto > TOPE_RECARGA) {
      throw new BadRequestException(
        `El monto de recarga no puede superar $${TOPE_RECARGA}.`,
      );
    }
    if (!this.saldoService) {
      throw new BadRequestException('Servicio de billetera no disponible.');
    }
    try {
      return await this.saldoService.recargarSaldo(
        usuarioId,
        monto,
        tokenUsuario,
      );
    } catch (error) {
      this.logger.warn(
        `No se pudo acreditar la recarga en CORE: ${String(error)}`,
      );
      throw new BadGatewayException(
        'CORE no pudo acreditar la recarga. Probá de nuevo en unos segundos.',
      );
    }
  }

  /** Lista las notificaciones del usuario autenticado en CORE (`GET /api/v1/notifications`). */
  async listarNotificacionesActual(
    tokenUsuario?: string,
  ): Promise<CoreNotificationsPage> {
    if (!this.notificacionesService) {
      return { items: [], nextCursor: null };
    }
    return this.notificacionesService.listarDelUsuario(tokenUsuario);
  }

  /** Obtiene los datos de cualquier usuario por su id desde Backoffice Administrativo. */
  async obtener(id: string): Promise<UsuarioBackoffice> {
    try {
      const perfil = await this.backofficeClient.obtenerUsuario(id);
      return await this.enriquecerSede(perfil);
    } catch (error) {
      if (
        error instanceof BackofficeHttpError &&
        (error.status === 404 || error.status === 400)
      ) {
        throw new NotFoundException('El usuario no existe en Backoffice.');
      }
      throw error;
    }
  }

  private async enriquecerSede(
    perfil: UsuarioBackoffice,
  ): Promise<UsuarioBackoffice> {
    if (!perfil.sede) {
      return perfil;
    }
    const nombre = await this.nombreDeSede(perfil.sede);
    if (nombre) {
      return { ...perfil, sede: nombre };
    }
    return {
      id: perfil.id,
      nombre: perfil.nombre,
      email: perfil.email,
      rol: perfil.rol,
    };
  }

  private async nombreDeSede(sedeId: string): Promise<string | undefined> {
    if (Date.now() < this.sedesExpiraEn) {
      return this.nombresSedeCache.get(sedeId);
    }
    if (typeof this.backofficeClient.listarSedes !== 'function') {
      return undefined;
    }
    this.sedesCargaEnCurso ??= this.refrescarSedes().finally(() => {
      this.sedesCargaEnCurso = undefined;
    });
    await this.sedesCargaEnCurso;
    return this.nombresSedeCache.get(sedeId);
  }

  private async refrescarSedes(): Promise<void> {
    try {
      const sedes = await this.backofficeClient.listarSedes();
      this.nombresSedeCache = new Map(sedes.map((s) => [s.id, s.nombre]));
      this.sedesExpiraEn = Date.now() + TTL_SEDES_MS;
    } catch (error) {
      this.logger.warn(
        `No se pudieron refrescar las sedes desde Backoffice: ${String(error)}`,
      );
    }
  }
}
