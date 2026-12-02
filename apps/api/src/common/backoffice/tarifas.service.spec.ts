import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import type { TarifaVigente } from '@repo/contracts';
import {
  BackofficeHttpError,
  type BackofficeClient,
} from './backoffice.client';
import { COOLDOWN_FALLO_MS, TarifasService } from './tarifas.service';

const tarifa = (
  concepto: TarifaVigente['concepto'],
  monto: number,
): TarifaVigente => ({
  concepto,
  sede: null,
  ambitoResuelto: 'GLOBAL',
  monto,
  moneda: 'ARS',
  unidad: 'MONTO_FIJO',
  vigencia: { desde: '2026-10-01', hasta: null },
  tarifaId: '8f1e2d3c-4b5a-4789-8abc-def123456789',
});

describe('TarifasService', () => {
  let tarifaVigente: jest.Mock;
  let service: TarifasService;

  beforeEach(() => {
    tarifaVigente = jest.fn((concepto: TarifaVigente['concepto']) =>
      Promise.resolve(
        concepto === 'EVENTO_INSCRIPCION_GENERAL'
          ? tarifa(concepto, 1_800)
          : tarifa(concepto, 4_500.4),
      ),
    );
    service = new TarifasService({
      tarifaVigente,
    } as unknown as BackofficeClient);
  });

  it('consulta el concepto de Backoffice que corresponde a cada categoría con timestamp ISO', async () => {
    await service.refrescar();

    expect(tarifaVigente).toHaveBeenCalledWith(
      'EVENTO_INSCRIPCION_GENERAL',
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    );
    expect(tarifaVigente).toHaveBeenCalledWith(
      'EVENTO_INSCRIPCION_ESPECIAL',
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    );
  });

  it('resuelve el precio desde el caché, redondeado a pesos enteros', async () => {
    await service.refrescar();
    tarifaVigente.mockClear();

    expect(service.precioDe('general')).toBe(1_800);
    expect(service.precioDe('especial')).toBe(4_500);
    expect(tarifaVigente).not.toHaveBeenCalled();
  });

  it('devuelve null para un evento gratuito o antes del primer refresh', () => {
    expect(service.precioDe(null)).toBeNull();
    expect(service.precioDe('general')).toBeNull();
  });

  it('exigirPrecio rechaza cuando no hay tarifa vigente', () => {
    expect(() => service.exigirPrecio('general')).toThrow(ConflictException);
  });

  it('saca del caché la categoría cuando Backoffice responde 404 (sin tarifa vigente)', async () => {
    await service.refrescar();
    tarifaVigente.mockResolvedValue(null);

    await service.refrescar();

    expect(service.precioDe('general')).toBeNull();
    expect(() => service.exigirPrecio('especial')).toThrow(ConflictException);
  });

  it('conserva la última tarifa conocida si Backoffice no responde', async () => {
    await service.refrescar();
    tarifaVigente.mockRejectedValue(new Error('timeout'));

    await service.refrescar();

    expect(service.precioDe('general')).toBe(1_800);
  });

  it('asegurarCargado hidrata el caché en frío una sola vez', async () => {
    await Promise.all([service.asegurarCargado(), service.asegurarCargado()]);

    expect(service.precioDe('general')).toBe(1_800);
    expect(service.precioDe('especial')).toBe(4_500);
    expect(tarifaVigente).toHaveBeenCalledTimes(2);
  });

  it('reintenta categorías que fallaron tras el cooldown y distingue falla de red (503) de tarifa inexistente (409)', async () => {
    jest.useFakeTimers();
    try {
      tarifaVigente.mockImplementation((concepto: TarifaVigente['concepto']) =>
        concepto === 'EVENTO_INSCRIPCION_GENERAL'
          ? Promise.resolve(tarifa(concepto, 1_800))
          : Promise.reject(new Error('timeout')),
      );

      await service.asegurarCargado();

      expect(service.precioDe('general')).toBe(1_800);
      expect(() => service.exigirPrecio('especial')).toThrow(
        ServiceUnavailableException,
      );

      tarifaVigente.mockImplementation((concepto: TarifaVigente['concepto']) =>
        Promise.resolve(tarifa(concepto, 4_500)),
      );

      // Durante el cooldown no vuelve a llamar a Backoffice.
      await service.asegurarCargado();
      expect(tarifaVigente).toHaveBeenCalledTimes(2);

      jest.advanceTimersByTime(COOLDOWN_FALLO_MS);
      await service.asegurarCargado();
      expect(service.exigirPrecio('especial')).toBe(4_500);
    } finally {
      jest.useRealTimers();
    }
  });

  it('usa tarifasVigentesEventos en 1 solo request y respeta el cooldown tras error de red y 429 Retry-After', async () => {
    jest.useFakeTimers();
    try {
      const tarifasVigentesEventos = jest
        .fn()
        .mockRejectedValueOnce(new Error('timeout'))
        .mockRejectedValueOnce(
          new BackofficeHttpError(
            429,
            '/internal/v1/rates',
            'HTTP_429',
            'Rate limit',
            45,
          ),
        )
        .mockResolvedValue({
          general: tarifa('EVENTO_INSCRIPCION_GENERAL', 5_500),
          especial: tarifa('EVENTO_INSCRIPCION_ESPECIAL', 12_500),
        });

      const optimizado = new TarifasService({
        tarifasVigentesEventos,
      } as unknown as BackofficeClient);

      await optimizado.asegurarCargado();
      await optimizado.asegurarCargado();
      expect(tarifasVigentesEventos).toHaveBeenCalledTimes(1);
      expect(() => optimizado.exigirPrecio('general')).toThrow(
        ServiceUnavailableException,
      );

      jest.advanceTimersByTime(COOLDOWN_FALLO_MS);
      await optimizado.asegurarCargado();
      expect(tarifasVigentesEventos).toHaveBeenCalledTimes(2);

      // Retry-After: 45s -> a los 30s sigue en cooldown, a los 45s reintenta.
      jest.advanceTimersByTime(30_000);
      await optimizado.asegurarCargado();
      expect(tarifasVigentesEventos).toHaveBeenCalledTimes(2);

      jest.advanceTimersByTime(15_000);
      await optimizado.asegurarCargado();
      expect(tarifasVigentesEventos).toHaveBeenCalledTimes(3);
      expect(optimizado.precioDe('general')).toBe(5_500);
      expect(optimizado.precioDe('especial')).toBe(12_500);
    } finally {
      jest.useRealTimers();
    }
  });
});
