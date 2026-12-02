import { Logger } from '@nestjs/common';
import type { CoreTokenService } from '../core/core-token.service';
import { BackofficeClient, BackofficeHttpError } from './backoffice.client';

const SEDE_ID = 'a1b2c3d4-0001-4a00-8000-000000000001';
const SEDE_ID_2 = 'a1b2c3d4-0002-4a00-8000-000000000002';

const respuesta = (
  cuerpo: unknown,
  status = 200,
  headersExtra: Record<string, string> = {},
) =>
  Promise.resolve(
    new Response(JSON.stringify(cuerpo), {
      status,
      headers: { 'Content-Type': 'application/json', ...headersExtra },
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

  it('tolera null en campos opcionales de sitios, locaciones, tarifas y usuarios (incluyendo roles: null)', async () => {
    fetchMock
      .mockReturnValueOnce(
        respuesta({
          items: [
            {
              siteId: SEDE_ID,
              code: 'CTR',
              name: 'Sede Centro',
              address: null,
              city: null,
              province: null,
              country: null,
              timezone: null,
              status: 'ACTIVE',
              locationCount: null,
              updatedAt: null,
            },
          ],
          nextCursor: null,
        }),
      )
      .mockReturnValueOnce(
        respuesta({
          items: [
            {
              locationId: 'b0b0b0b0-0000-4000-8000-000000000001',
              siteId: SEDE_ID,
              code: 'C-001',
              name: 'Auditorio',
              type: 'SALA_EVENTOS',
              capacity: 200,
              building: null,
              floor: null,
              accessible: null,
              eventCapable: true,
              equipment: null,
              status: 'ACTIVE',
            },
          ],
          nextCursor: null,
        }),
      )
      .mockReturnValueOnce(
        respuesta({
          items: [
            {
              rateId: '8f1e2d3c-4b5a-4789-8abc-def123456789',
              rateType: 'EVENT_REGISTRATION',
              component: null,
              category: 'GENERAL',
              siteId: null,
              amount: '5500.00',
              currency: 'ARS',
              effectiveFrom: '2026-10-01T00:00:00Z',
              effectiveTo: null,
              status: 'VIGENTE',
              createdBy: null,
              reason: null,
            },
          ],
          nextCursor: null,
        }),
      )
      .mockReturnValueOnce(
        respuesta({
          userId: 'u-null',
          email: 'u.null@uadenet.edu',
          firstName: 'Sin',
          lastName: 'Roles',
          documentId: null,
          fileNumber: null,
          type: null,
          types: null,
          roles: null,
          permissions: null,
          status: null,
          siteId: null,
        }),
      );

    await expect(cliente.listarSedes()).resolves.toEqual([
      { id: SEDE_ID, nombre: 'Sede Centro' },
    ]);
    await expect(
      cliente.listarEspacios({ aptoEventos: true }),
    ).resolves.toHaveLength(1);
    await expect(
      cliente.tarifaVigente('EVENTO_INSCRIPCION_GENERAL'),
    ).resolves.toMatchObject({ monto: 5500 });
    await expect(cliente.obtenerUsuario('u-null')).resolves.toEqual({
      id: 'u-null',
      nombre: 'Sin Roles',
      email: 'u.null@uadenet.edu',
      rol: 'estudiante',
    });
  });

  it('no toma una tarifa de sede específica como si fuera global vigente', async () => {
    fetchMock.mockReturnValue(
      respuesta({
        items: [
          {
            rateId: '8f1e2d3c-4b5a-4789-8abc-def123456799',
            rateType: 'EVENT_REGISTRATION',
            category: 'GENERAL',
            siteId: SEDE_ID,
            amount: '9999.00',
            currency: 'ARS',
            effectiveFrom: '2026-10-01T00:00:00Z',
            effectiveTo: null,
            status: 'VIGENTE',
          },
        ],
        nextCursor: null,
      }),
    );

    await expect(
      cliente.tarifaVigente('EVENTO_INSCRIPCION_GENERAL'),
    ).resolves.toBeNull();
  });

  it('obtiene ambas categorías en un solo request con tarifasVigentesEventos', async () => {
    fetchMock.mockReturnValue(
      respuesta({
        items: [
          {
            rateId: '8f1e2d3c-4b5a-4789-8abc-def123456700',
            rateType: 'EVENT_REGISTRATION',
            category: 'GENERAL',
            siteId: SEDE_ID,
            amount: '9999.00',
            currency: 'ARS',
            effectiveFrom: '2026-10-01T00:00:00Z',
            status: 'VIGENTE',
          },
          {
            rateId: '8f1e2d3c-4b5a-4789-8abc-def123456701',
            rateType: 'EVENT_REGISTRATION',
            category: 'GENERAL',
            siteId: null,
            amount: '5500.00',
            currency: 'ARS',
            effectiveFrom: '2026-10-01T00:00:00Z',
            status: 'VIGENTE',
          },
          {
            rateId: '8f1e2d3c-4b5a-4789-8abc-def123456702',
            rateType: 'EVENT_REGISTRATION',
            category: 'SPECIAL',
            siteId: null,
            amount: '12500.00',
            currency: 'ARS',
            effectiveFrom: '2026-10-01T00:00:00Z',
            status: 'VIGENTE',
          },
        ],
        nextCursor: null,
      }),
    );

    const tarifas = await cliente.tarifasVigentesEventos(
      '2026-10-20T12:00:00Z',
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(tarifas.general?.monto).toBe(5500);
    expect(tarifas.especial?.monto).toBe(12500);
    expect(urlPedida()).toMatch(
      /\/internal\/v1\/rates\?rateType=EVENT_REGISTRATION&at=2026-10-20T12%3A00%3A00Z&limit=100$/,
    );
  });

  it('parsea el header Retry-After cuando Backoffice responde 429', async () => {
    fetchMock.mockReturnValue(
      respuesta({ code: 'HTTP_429', detail: 'Rate limit exceeded' }, 429, {
        'Retry-After': '45',
      }),
    );

    let capturado: unknown;
    try {
      await cliente.listarSedes();
    } catch (error) {
      capturado = error;
    }

    expect(capturado).toBeInstanceOf(BackofficeHttpError);
    expect((capturado as BackofficeHttpError).status).toBe(429);
    expect((capturado as BackofficeHttpError).retryAfterSeconds).toBe(45);
  });

  it('emite warning cuando la paginación supera MAX_PAGINAS con nextCursor pendiente', async () => {
    const warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    try {
      for (let i = 1; i <= 25; i += 1) {
        fetchMock.mockReturnValueOnce(
          respuesta({
            items: [
              {
                siteId: SEDE_ID,
                code: `S-${i}`,
                name: `Sede ${i}`,
                status: 'ACTIVE',
              },
            ],
            nextCursor: `cursor-${i}`,
          }),
        );
      }

      const sedes = await cliente.listarSedes();
      expect(sedes).toHaveLength(25);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Paginación truncada en /internal/v1/sites'),
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('exige token M2M cuando está configurado con BACKOFFICE_BASE_URL real', async () => {
    await jest.isolateModulesAsync(async () => {
      jest.doMock('@repo/env', () => ({
        env: {
          NODE_ENV: 'production',
          BACKOFFICE_BASE_URL: 'https://backoffice.example.com/internal/v1',
        },
      }));
      const { BackofficeClient: ClienteReal } =
        await import('./backoffice.client.js');
      const instancia = new ClienteReal({
        obtenerToken: jest.fn().mockResolvedValue(null),
      } as unknown as CoreTokenService);

      await expect(instancia.listarSedes()).rejects.toThrow(
        /token de servicio M2M/,
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });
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
