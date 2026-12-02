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
});
