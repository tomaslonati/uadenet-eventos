import { ServiceUnavailableException } from '@nestjs/common';
import type * as RepoDb from '@repo/db';

const seleccionar = jest.fn();

jest.mock('@repo/db', () => {
  const actual = jest.requireActual<typeof RepoDb>('@repo/db');
  return {
    ...actual,
    db: { select: seleccionar },
  };
});

import type { BackofficeClient } from '../../common/backoffice/backoffice.client';
import type { LocacionesSyncService } from './locaciones-sync.service';
import { LocacionesService } from './locaciones.service';

describe('LocacionesService', () => {
  let listarSedesMock: jest.Mock;
  let asegurarSincronizadoMock: jest.Mock;
  let service: LocacionesService;

  beforeEach(() => {
    listarSedesMock = jest.fn().mockResolvedValue([
      { id: 's1', nombre: 'Sede Centro' },
      { id: 's2', nombre: 'Sede Norte' },
    ]);
    asegurarSincronizadoMock = jest.fn().mockResolvedValue(undefined);
    service = new LocacionesService(
      {
        listarSedes: listarSedesMock,
      } as unknown as BackofficeClient,
      {
        asegurarSincronizado: asegurarSincronizadoMock,
      } as unknown as LocacionesSyncService,
    );
    seleccionar.mockReset();
  });

  it('lista las locaciones ordenadas por nombre', async () => {
    const filas = [
      {
        id: 'l1',
        nombre: 'Aula Magna',
        sede: 'Centro',
        capacidad: 100,
        aptoEventos: true,
      },
      {
        id: 'l2',
        nombre: 'Salón de Actos',
        sede: 'Norte',
        capacidad: 120,
        aptoEventos: false,
      },
    ];
    seleccionar.mockReturnValue({
      from: () => ({ orderBy: () => Promise.resolve(filas) }),
    });

    await expect(service.listar()).resolves.toEqual(filas);
    expect(asegurarSincronizadoMock).not.toHaveBeenCalled();
  });

  it('sincroniza desde Backoffice si el catálogo local está vacío', async () => {
    const sincronizadas = [
      { id: 'l1', nombre: 'Aula Magna', sede: 'Sede Centro', capacidad: 100 },
    ];
    seleccionar
      .mockReturnValueOnce({
        from: () => ({ orderBy: () => Promise.resolve([]) }),
      })
      .mockReturnValueOnce({
        from: () => ({ orderBy: () => Promise.resolve(sincronizadas) }),
      });

    await expect(service.listar()).resolves.toEqual(sincronizadas);
    expect(asegurarSincronizadoMock).toHaveBeenCalledTimes(1);
  });

  it('sincroniza si hay locaciones pero ninguna está apta para eventos', async () => {
    const deshabilitadas = [
      {
        id: 'l1',
        nombre: 'Aula Magna',
        sede: 'Sede Centro',
        capacidad: 100,
        aptoEventos: false,
      },
    ];
    const habilitadas = [{ ...deshabilitadas[0]!, aptoEventos: true }];
    seleccionar
      .mockReturnValueOnce({
        from: () => ({ orderBy: () => Promise.resolve(deshabilitadas) }),
      })
      .mockReturnValueOnce({
        from: () => ({ orderBy: () => Promise.resolve(habilitadas) }),
      });

    await expect(service.listar()).resolves.toEqual(habilitadas);
    expect(asegurarSincronizadoMock).toHaveBeenCalledTimes(1);
  });

  it('lista las sedes consumiendo BackofficeClient y cachea por TTL deduplicando llamadas concurrentes', async () => {
    jest.useFakeTimers();
    try {
      const [primera, segunda] = await Promise.all([
        service.listarSedes(),
        service.listarSedes(),
      ]);
      const tercera = await service.listarSedes();

      expect(primera).toHaveLength(2);
      expect(segunda).toHaveLength(2);
      expect(tercera).toHaveLength(2);
      expect(listarSedesMock).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(10 * 60_000);
      await service.listarSedes();
      expect(listarSedesMock).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  describe('si Backoffice falla al listar las sedes', () => {
    it('responde 503 con un mensaje claro cuando todavía no hay un catálogo guardado', async () => {
      listarSedesMock.mockRejectedValue(new Error('Backoffice respondió 401'));

      await expect(service.listarSedes()).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      await expect(service.listarSedes()).rejects.toThrow(/catálogo de sedes/);
    });

    it('sirve la última lista conocida y reintenta a los 30 segundos, sin esperar el TTL completo', async () => {
      jest.useFakeTimers();
      try {
        await service.listarSedes();
        jest.advanceTimersByTime(10 * 60_000);
        listarSedesMock.mockRejectedValue(new Error('Backoffice caído'));

        const durante = await service.listarSedes();
        expect(durante).toHaveLength(2);
        expect(listarSedesMock).toHaveBeenCalledTimes(2);

        await service.listarSedes();
        expect(listarSedesMock).toHaveBeenCalledTimes(2);

        jest.advanceTimersByTime(30_000);
        listarSedesMock.mockResolvedValue([{ id: 's3', nombre: 'Sede Sur' }]);
        await expect(service.listarSedes()).resolves.toEqual([
          { id: 's3', nombre: 'Sede Sur' },
        ]);
      } finally {
        jest.useRealTimers();
      }
    });
  });
});
