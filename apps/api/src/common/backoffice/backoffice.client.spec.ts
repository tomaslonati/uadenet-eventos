import type { CoreTokenService } from '../core/core-token.service';
import { BackofficeClient, BackofficeHttpError } from './backoffice.client';

const SEDE_ID = 'a1b2c3d4-0001-4a00-8000-000000000001';
const SEDE_ID_2 = 'a1b2c3d4-0002-4a00-8000-000000000002';

const respuesta = (cuerpo: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(cuerpo), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );

describe('BackofficeClient', () => {
  const cliente = new BackofficeClient({
    obtenerToken: jest.fn().mockResolvedValue('m2m-token'),
  } as unknown as CoreTokenService);
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  const urlPedida = (indice = 0) => {
    const llamadas = fetchMock.mock.calls as [string | URL, RequestInit?][];
    const destino = llamadas[indice]?.[0];
    return typeof destino === 'string' ? destino : (destino?.toString() ?? '');
  };

  it('lista las sedes paginadas en GET /internal/v1/sites', async () => {
    fetchMock
      .mockReturnValueOnce(
        respuesta({
          items: [
            {
              siteId: SEDE_ID,
              code: 'CTR',
              name: 'Sede Centro',
              status: 'ACTIVE',
            },
          ],
          nextCursor: 'page-2',
        }),
      )
      .mockReturnValueOnce(
        respuesta({
          items: [
            {
              siteId: SEDE_ID_2,
              code: 'NRT',
              name: 'Sede Norte',
              status: 'ACTIVE',
            },
          ],
          nextCursor: null,
        }),
      );

    await expect(cliente.listarSedes()).resolves.toEqual([
      { id: SEDE_ID, nombre: 'Sede Centro' },
      { id: SEDE_ID_2, nombre: 'Sede Norte' },
    ]);
    expect(urlPedida(0)).toMatch(
      /\/internal\/v1\/sites\?status=ACTIVE&limit=100$/,
    );
    expect(urlPedida(1)).toMatch(
      /\/internal\/v1\/sites\?status=ACTIVE&limit=100&cursor=page-2$/,
    );
  });

  it('pide los espacios globales en GET /internal/v1/locations con eventCapable=true', async () => {
    fetchMock.mockReturnValue(
      respuesta({
        items: [
          {
            locationId: 'b0b0b0b0-0000-4000-8000-000000000001',
            siteId: SEDE_ID,
            code: 'C-001',
            name: 'Auditorio Magno',
            type: 'SALA_EVENTOS',
            capacity: 300,
            eventCapable: true,
            status: 'ACTIVE',
          },
        ],
        nextCursor: null,
      }),
    );

    const espacios = await cliente.listarEspacios({ aptoEventos: true });

    expect(espacios).toEqual([
      {
        id: 'b0b0b0b0-0000-4000-8000-000000000001',
        sedeId: SEDE_ID,
        codigo: 'C-001',
        nombre: 'Auditorio Magno',
        tipo: 'SALA_EVENTOS',
        capacidad: 300,
        aptoEventos: true,
        estado: 'ACTIVE',
      },
    ]);
    expect(urlPedida()).toMatch(
      /\/internal\/v1\/locations\?status=ACTIVE&eventCapable=true&limit=100$/,
    );
  });

  it('pide la tarifa vigente en GET /internal/v1/rates y parsea amount como decimal string', async () => {
    fetchMock.mockReturnValue(
      respuesta({
        items: [
          {
            rateId: '8f1e2d3c-4b5a-4789-8abc-def123456789',
            rateType: 'EVENT_REGISTRATION',
            component: null,
            category: 'GENERAL',
            siteId: null,
            amount: '1800.00',
            currency: 'ARS',
            effectiveFrom: '2026-10-01T00:00:00Z',
            effectiveTo: null,
            status: 'VIGENTE',
          },
        ],
        nextCursor: null,
      }),
    );

    const tarifa = await cliente.tarifaVigente(
      'EVENTO_INSCRIPCION_GENERAL',
      '2026-10-06T15:00:00Z',
    );

    expect(tarifa).toMatchObject({
      concepto: 'EVENTO_INSCRIPCION_GENERAL',
      monto: 1800,
      moneda: 'ARS',
      ambitoResuelto: 'GLOBAL',
    });
    expect(urlPedida()).toMatch(
      /\/internal\/v1\/rates\?rateType=EVENT_REGISTRATION&category=GENERAL&at=2026-10-06T15%3A00%3A00Z&limit=100$/,
    );
  });

  it('devuelve null cuando Backoffice responde items vacío (sin tarifa vigente)', async () => {
    fetchMock.mockReturnValue(respuesta({ items: [], nextCursor: null }, 200));

    await expect(
      cliente.tarifaVigente('EVENTO_INSCRIPCION_ESPECIAL', '2026-10-06'),
    ).resolves.toBeNull();
  });

  it('falla con BackofficeHttpError ante errores HTTP de Backoffice', async () => {
    fetchMock.mockReturnValue(
      respuesta({ code: 'INTERNAL_ERROR', detail: 'Falla interna' }, 500),
    );

    await expect(cliente.listarSedes()).rejects.toBeInstanceOf(
      BackofficeHttpError,
    );
  });

  it('obtiene y mapea los datos de un usuario desde GET /internal/v1/users/{userId}', async () => {
    fetchMock.mockReturnValue(
      respuesta({
        userId: 'u-1',
        email: 'm.ibarra@uadenet.edu',
        firstName: 'Mariana',
        lastName: 'Ibarra',
        roles: ['OPERATIONS_ADMIN'],
        type: 'ADMIN',
        types: ['ADMIN'],
        status: 'ACTIVE',
        siteId: SEDE_ID,
      }),
    );

    const usuario = await cliente.obtenerUsuario('u-1');
    expect(usuario).toEqual({
      id: 'u-1',
      nombre: 'Mariana Ibarra',
      email: 'm.ibarra@uadenet.edu',
      rol: 'administrativo',
      sede: SEDE_ID,
    });
    expect(urlPedida()).toMatch(/\/internal\/v1\/users\/u-1$/);
  });

  it('falla si la respuesta no respeta el contrato OpenAPI', async () => {
    fetchMock.mockReturnValue(
      respuesta({ items: [{ siteId: SEDE_ID }], nextCursor: null }),
    );

    await expect(cliente.listarSedes()).rejects.toThrow();
  });

  it('resuelve en memoria sin llamadas HTTP a localhost cuando corre en Vercel serverless sin BACKOFFICE_BASE_URL', async () => {
    const previo = process.env.VERCEL;
    process.env.VERCEL = '1';
    try {
      const sedes = await cliente.listarSedes();
      const tarifa = await cliente.tarifaVigente(
        'EVENTO_INSCRIPCION_GENERAL',
        '2026-10-20T12:00:00Z',
      );
      expect(sedes.length).toBeGreaterThan(0);
      expect(tarifa?.monto).toBe(5500);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      if (previo === undefined) {
        delete process.env.VERCEL;
      } else {
        process.env.VERCEL = previo;
      }
    }
  });
});
