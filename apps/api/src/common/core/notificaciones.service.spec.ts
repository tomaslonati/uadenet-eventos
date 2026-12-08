import type { CoreTokenService } from './core-token.service';
import { NotificacionesService } from './notificaciones.service';

const EVENTO_ID = '9f2b7c14-3d5a-4e88-9a10-6c2d5e7f1b03';

describe('NotificacionesService', () => {
  let service: NotificacionesService;
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    const tokenService = {
      obtenerToken: jest.fn().mockResolvedValue('service-jwt'),
    } as unknown as CoreTokenService;
    service = new NotificacionesService(tokenService);
    fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ status: 'ACCEPTED' }), {
          status: 202,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  const urlEn = (indice: number) => {
    const llamadas = fetchMock.mock.calls as [string | URL, RequestInit?][];
    const destino = llamadas[indice]?.[0];
    return typeof destino === 'string' ? destino : (destino?.toString() ?? '');
  };

  it('valida el recordatorio y lo publica solo como evento en /internal/v1/events', async () => {
    const ok = await service.enviarRecordatorio({
      usuarioId: 'u-10432',
      eventoId: EVENTO_ID,
      titulo: 'Workshop de Testing',
      fechaInicio: '2026-10-22T18:00:00.000Z',
      locacion: 'Aula Magna — Monserrat',
    });

    expect(ok).toBe(true);
    expect(service.enviados).toHaveLength(1);
    expect(service.enviados[0]).toMatchObject({
      tipo: 'evento.recordatorio',
      usuarioId: 'u-10432',
      eventoId: EVENTO_ID,
      url: `https://uadenet-eventos-web.vercel.app/eventos/${EVENTO_ID}`,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(urlEn(0)).toMatch(/\/internal\/v1\/events$/);
  });

  describe('enviarRecordatorio contra el catálogo de CORE', () => {
    const recordatorio = {
      usuarioId: '00000000-0000-4000-8000-000000000102',
      eventoId: EVENTO_ID,
      titulo: 'Workshop de Testing',
      fechaInicio: '2026-10-22T18:00:00.000Z',
      locacion: 'Aula Magna — Monserrat',
    };

    it('publica events.reminder.requested.v1 con los campos que pide CORE y sin pasar por /notifications', async () => {
      await service.enviarRecordatorio(recordatorio);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const llamadas = fetchMock.mock.calls as [string, RequestInit][];
      const sobre = JSON.parse(llamadas[0]![1].body as string) as {
        eventType: string;
        source: string;
        data: Record<string, unknown>;
      };
      expect(sobre.eventType).toBe('events.reminder.requested.v1');
      expect(sobre.source).toBe('events');
      expect(sobre.data).toEqual({
        eventId: EVENTO_ID,
        userId: '00000000-0000-4000-8000-000000000102',
        title: 'Workshop de Testing',
        startAt: '2026-10-22T18:00:00.000Z',
        detailsUrl: `https://uadenet-eventos-web.vercel.app/eventos/${EVENTO_ID}`,
      });
    });

    it('devuelve false si CORE rechaza el evento, para que el cron no lo cuente como enviado', async () => {
      fetchMock.mockImplementation(() =>
        Promise.resolve(
          new Response(JSON.stringify({ code: 'EVENT_SCHEMA_INVALID' }), {
            status: 400,
          }),
        ),
      );

      await expect(service.enviarRecordatorio(recordatorio)).resolves.toBe(
        false,
      );
    });

    it('devuelve false y no llama a CORE si no hay token de servicio', async () => {
      const sinToken = new NotificacionesService({
        obtenerToken: jest.fn().mockResolvedValue(null),
      } as unknown as CoreTokenService);

      await expect(sinToken.enviarRecordatorio(recordatorio)).resolves.toBe(
        false,
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('enviarAviso', () => {
    const aviso = {
      tipo: 'evento.cancelado' as const,
      usuarioId: 'u-10432',
      eventoId: EVENTO_ID,
      titulo: 'Workshop de Testing',
      mensaje: 'Se canceló «Workshop de Testing». Motivo: lluvia.',
      referencia: `evento/${EVENTO_ID}/cancelado`,
    };

    const cuerpoEnviado = () => {
      const llamadas = fetchMock.mock.calls as [string, RequestInit][];
      return JSON.parse(llamadas[0]![1].body as string) as Record<
        string,
        string
      >;
    };

    it('publica una notificación de CORE con el tipo, la referencia y el link al evento', async () => {
      await expect(service.enviarAviso(aviso)).resolves.toBe(true);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(urlEn(0)).toMatch(/\/internal\/v1\/notifications$/);
      expect(cuerpoEnviado()).toMatchObject({
        userId: 'u-10432',
        type: 'EVENT_CANCELLED',
        sourceModule: 'events',
        sourceReference: aviso.referencia,
        actionUrl: `https://uadenet-eventos-web.vercel.app/eventos/${EVENTO_ID}`,
      });
    });

    it('usa EVENT_RESCHEDULED para una reprogramación', async () => {
      await service.enviarAviso({ ...aviso, tipo: 'evento.reprogramado' });

      expect(cuerpoEnviado()).toMatchObject({ type: 'EVENT_RESCHEDULED' });
    });

    it('toma como entregado un aviso que CORE ya tenía (409)', async () => {
      fetchMock.mockImplementation(() =>
        Promise.resolve(new Response('{}', { status: 409 })),
      );

      await expect(service.enviarAviso(aviso)).resolves.toBe(true);
    });

    it('devuelve false sin lanzar si CORE no responde', async () => {
      fetchMock.mockImplementation(() => Promise.reject(new Error('caído')));

      await expect(service.enviarAviso(aviso)).resolves.toBe(false);
      expect(service.avisos).toHaveLength(1);
    });
  });
});
