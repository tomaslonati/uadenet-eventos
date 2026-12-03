import { Logger } from '@nestjs/common';
import { EventEmitter } from 'events';
import type { NextFunction, Request, Response } from 'express';
import { reiniciarConexion } from '@repo/db';
import {
  PLAZO_LECTURA_MS,
  renovarPoolSiSeCuelga,
} from './renovar-pool-lecturas.middleware';

jest.mock('@repo/db', () => ({
  reiniciarConexion: jest.fn().mockResolvedValue(undefined),
}));

function ejecutar(metodo: string) {
  const respuesta = new EventEmitter();
  const siguiente = jest.fn();
  renovarPoolSiSeCuelga(
    { method: metodo, originalUrl: '/api/v1/eventos' } as Request,
    respuesta as unknown as Response,
    siguiente as NextFunction,
  );
  return { respuesta, siguiente };
}

describe('renovarPoolSiSeCuelga', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.mocked(reiniciarConexion).mockClear();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('renueva el pool si un GET sigue sin responder pasado el plazo', () => {
    const { siguiente } = ejecutar('GET');
    expect(siguiente).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(PLAZO_LECTURA_MS + 1);

    expect(reiniciarConexion).toHaveBeenCalledTimes(1);
  });

  it('no hace nada si la respuesta termina a tiempo', () => {
    const { respuesta } = ejecutar('GET');

    respuesta.emit('close');
    jest.advanceTimersByTime(PLAZO_LECTURA_MS * 2);

    expect(reiniciarConexion).not.toHaveBeenCalled();
  });

  it.each(['POST', 'DELETE', 'PATCH'])(
    'no toca los %s: cortarlos puede dejar una operación a medias',
    (metodo) => {
      const { siguiente } = ejecutar(metodo);
      expect(siguiente).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(PLAZO_LECTURA_MS * 2);

      expect(reiniciarConexion).not.toHaveBeenCalled();
    },
  );
});
