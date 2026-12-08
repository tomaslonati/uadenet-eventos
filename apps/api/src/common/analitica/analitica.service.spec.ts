import type { CoreTokenService } from '../core/core-token.service';
import { AnaliticaService } from './analitica.service';

const EVENTO_ID = '9f2b7c14-3d5a-4e88-9a10-6c2d5e7f1b03';
const INSCRIPCION_ID = '5e8d0b31-9c47-4a26-b18f-72e4c0d95a68';
const LOCACION_ID = 'c1a4e8d2-7b36-4f90-8e52-1d0a9c3b6f47';

interface SobreCore {
  eventType: string;
  source: string;
  subject: string;
  data: Record<string, unknown>;
}

describe('AnaliticaService', () => {
  let service: AnaliticaService;
  let fetchMock: jest.SpyInstance;
  let obtenerToken: jest.Mock;

  beforeEach(() => {
    obtenerToken = jest.fn().mockResolvedValue('service-jwt');
    service = new AnaliticaService({
      obtenerToken,
    } as unknown as CoreTokenService);
    fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(new Response('{}', { status: 202 })),
      );
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  const sobreEnviado = (indice = 0): SobreCore => {
    const llamadas = fetchMock.mock.calls as [string, RequestInit][];
    return JSON.parse(llamadas[indice]![1].body as string) as SobreCore;
  };

  const eventoCreado = {
    eventoId: EVENTO_ID,
    titulo: 'Workshop de Testing',
    locacionId: LOCACION_ID,
    sede: 'Sede Centro',
    cupoMaximo: 40,
    fechaInicio: '2026-10-22T18:00:00.000Z',
    fechaFin: '2026-10-22T21:00:00.000Z',
    esPago: true,
    categoriaPrecio: 'especial' as const,
    precio: 12500,
    categoria: 'workshop',
  };

  it('retiene evento.creado con el shape del contrato', async () => {
    await service.eventoCreado(eventoCreado);

    expect(service.publicados).toHaveLength(1);
    expect(service.publicados[0]).toMatchObject({
      tipo: 'evento.creado',
      eventoId: EVENTO_ID,
      categoriaPrecio: 'especial',
    });
    expect(typeof service.publicados[0]?.emitidoEn).toBe('string');
  });

  it('publica evento.creado con el nombre y los campos del catálogo de CORE', async () => {
    await service.eventoCreado(eventoCreado);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sobre = sobreEnviado();
    expect(sobre).toMatchObject({
      eventType: 'events.event.created.v1',
      source: 'events',
      subject: EVENTO_ID,
    });
    expect(sobre.data).toEqual({
      eventId: EVENTO_ID,
      title: 'Workshop de Testing',
      locationId: LOCACION_ID,
      startAt: '2026-10-22T18:00:00.000Z',
      endAt: '2026-10-22T21:00:00.000Z',
      capacity: 40,
      price: '12500.00',
      currency: 'ARS',
      category: 'workshop',
    });
    const [, init] = (fetchMock.mock.calls as [string, RequestInit][])[0]!;
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer service-jwt',
    );
  });

  it('un evento gratuito sale con price "0.00" y sin category si no se conoce el tipo', async () => {
    await service.eventoCreado({
      ...eventoCreado,
      esPago: false,
      categoriaPrecio: null,
      precio: 0,
      categoria: null,
    });

    const { data } = sobreEnviado();
    expect(data.price).toBe('0.00');
    expect(data).not.toHaveProperty('category');
  });

  it('publica inscripcion.registrada como events.registration.completed.v1 con el monto como texto', async () => {
    await service.inscripcionRegistrada({
      inscripcionId: INSCRIPCION_ID,
      eventoId: EVENTO_ID,
      usuarioId: '00000000-0000-4000-8000-000000000102',
      rol: 'estudiante',
      pagoConfirmado: true,
      monto: 5500,
    });

    expect(service.publicados[0]).toMatchObject({
      tipo: 'inscripcion.registrada',
      rol: 'estudiante',
      pagoConfirmado: true,
    });
    const sobre = sobreEnviado();
    expect(sobre.eventType).toBe('events.registration.completed.v1');
    expect(sobre.data).toEqual({
      eventId: EVENTO_ID,
      registrationId: INSCRIPCION_ID,
      userId: '00000000-0000-4000-8000-000000000102',
      amount: '5500.00',
      currency: 'ARS',
    });
  });

  it('publica asistencia.confirmada como events.attendance.recorded.v1 con present true', async () => {
    await service.asistenciaConfirmada({
      inscripcionId: INSCRIPCION_ID,
      eventoId: EVENTO_ID,
      usuarioId: 'u-10432',
      confirmadaEn: '2026-10-22T18:07:44.000Z',
    });

    expect(service.publicados[0]).toMatchObject({
      tipo: 'asistencia.confirmada',
      confirmadaEn: '2026-10-22T18:07:44.000Z',
    });
    const sobre = sobreEnviado();
    expect(sobre.eventType).toBe('events.attendance.recorded.v1');
    expect(sobre.data).toEqual({
      eventId: EVENTO_ID,
      userId: 'u-10432',
      present: true,
      checkedAt: '2026-10-22T18:07:44.000Z',
    });
  });

  it('al revertir una asistencia publica el mismo evento con present false', async () => {
    await service.asistenciaRevertida({
      inscripcionId: INSCRIPCION_ID,
      eventoId: EVENTO_ID,
      usuarioId: 'u-10432',
      revertidaEn: '2026-10-22T18:09:00.000Z',
    });

    const sobre = sobreEnviado();
    expect(sobre.eventType).toBe('events.attendance.recorded.v1');
    expect(sobre.data).toMatchObject({ present: false, userId: 'u-10432' });
  });

  it('evento.modificado y evento.cancelado se retienen pero no se envían: CORE no los tiene en su catálogo', async () => {
    await service.eventoModificado({
      eventoId: EVENTO_ID,
      locacionId: LOCACION_ID,
      sede: 'Sede Centro',
      cupoMaximo: 40,
      fechaInicio: '2026-10-23T18:00:00.000Z',
      fechaFin: '2026-10-23T21:00:00.000Z',
      reprogramado: true,
      inscriptosNotificados: 3,
    });
    await service.eventoCancelado({
      eventoId: EVENTO_ID,
      motivo: 'Lluvia',
      inscriptosAfectados: 3,
      montoReembolsado: 16500,
    });

    expect(service.publicados.map((e) => e.tipo)).toEqual([
      'evento.modificado',
      'evento.cancelado',
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('si no hay token de servicio no llama a CORE sin Authorization', async () => {
    obtenerToken.mockResolvedValue(null);

    await service.eventoCreado(eventoCreado);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('si CORE rechaza el evento no lanza', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ code: 'EVENT_SCHEMA_INVALID' }), {
          status: 400,
        }),
      ),
    );

    await expect(service.eventoCreado(eventoCreado)).resolves.toBeUndefined();
  });

  it('no publica ni lanza si el payload no respeta el contrato', async () => {
    await expect(
      service.asistenciaConfirmada({
        inscripcionId: 'no-es-un-uuid',
        eventoId: EVENTO_ID,
        usuarioId: 'u-10432',
        confirmadaEn: '2026-10-22T18:07:44.000Z',
      }),
    ).resolves.toBeUndefined();
    expect(service.publicados).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
