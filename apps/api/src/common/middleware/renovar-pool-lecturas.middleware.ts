import { Logger } from '@nestjs/common';
import { reiniciarConexion } from '@repo/db';
import type { NextFunction, Request, Response } from 'express';

/** Ninguna lectura del módulo debería tardar tanto: si pasa, la conexión a la base está colgada. */
export const PLAZO_LECTURA_MS = 20_000;

const logger = new Logger('RenovarPoolLecturas');

/**
 * Si una lectura (GET) sigue sin responder pasado el plazo, renueva el pool de la base. Cerrar el pool
 * viejo hace fallar las consultas colgadas (el pedido termina con error en vez de esperar los 300 s de
 * Vercel) y los pedidos siguientes ya usan conexiones nuevas. No responde ni toca las escrituras: cortar
 * una a mitad de camino puede dejar cobros o cancelaciones a medias.
 */
export function renovarPoolSiSeCuelga(
  pedido: Request,
  respuesta: Response,
  siguiente: NextFunction,
): void {
  if (pedido.method === 'GET') {
    const temporizador = setTimeout(() => {
      logger.error(
        `GET ${pedido.originalUrl} sin respuesta en ${PLAZO_LECTURA_MS} ms: se renueva el pool de la base`,
      );
      void reiniciarConexion().catch(() => undefined);
    }, PLAZO_LECTURA_MS);
    temporizador.unref();
    respuesta.once('close', () => clearTimeout(temporizador));
  }
  siguiente();
}
