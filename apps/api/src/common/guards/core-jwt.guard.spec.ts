import { createHmac } from 'node:crypto';
import {
  ForbiddenException,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type * as RepoEnv from '@repo/env';
import { env } from '@repo/env';
import { firmarJwtCore } from '../core/core-crypto';
import { CoreJwksService } from '../core/core-jwks.service';
import type { UsuarioAutenticado } from '../usuario-demo';
import { CoreJwtGuard } from './core-jwt.guard';

jest.mock('@repo/env', () => {
  const actual = jest.requireActual<typeof RepoEnv>('@repo/env');
  return { ...actual, env: { ...actual.env } };
});
const mockEnv = env as unknown as Record<string, unknown>;

function crearContexto(
  headers: Record<string, string>,
  permisoRequerido?: string,
): {
  ctx: ExecutionContext;
  req: { headers: Record<string, string>; usuario?: UsuarioAutenticado };
  reflector: Reflector;
} {
  const req: { headers: Record<string, string>; usuario?: UsuarioAutenticado } =
    {
      headers: Object.fromEntries(
        Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
      ),
    };
  const reflector = {
    getAllAndOverride: jest.fn().mockReturnValue(permisoRequerido),
  } as unknown as Reflector;
  const ctx = {
    switchToHttp: () => ({
      getRequest: () => req,
    }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as unknown as ExecutionContext;

  return { ctx, req, reflector };
}

describe('CoreJwtGuard', () => {
  let jwksService: CoreJwksService;

  beforeEach(() => {
    jwksService = new CoreJwksService();
  });

  it('valida un JWT RS256 emitido por CORE y extrae sub, roles, permissions y careerIds', async () => {
    const token = firmarJwtCore({
      sub: '550e8400-e29b-41d4-a716-446655440000',
      email: 't.vidal@uade.edu.ar',
      nombre: 'Tomás Vidal',
      roles: ['STUDENT'],
      permissions: ['wallet:read:self', 'wallet:credit:self'],
      careerIds: ['ing-sistemas'],
    });

    const { ctx, req, reflector } = crearContexto({
      Authorization: `Bearer ${token}`,
    });
    const guard = new CoreJwtGuard(jwksService, reflector);

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(req.usuario).toMatchObject({
      id: '550e8400-e29b-41d4-a716-446655440000',
      email: 't.vidal@uade.edu.ar',
      nombre: 'Tomás Vidal',
      rol: 'estudiante',
      roles: ['STUDENT'],
      permissions: ['wallet:read:self', 'wallet:credit:self'],
      careerIds: ['ing-sistemas'],
    });
  });

  it('mapea OPERATIONS_ADMIN + campus-events:manage al rol administrativo y autoriza el permiso', async () => {
    const token = firmarJwtCore({
      sub: 'u-admin-1',
      email: 'm.ibarra@uade.edu.ar',
      roles: ['OPERATIONS_ADMIN'],
      permissions: ['campus-events:manage', 'wallet:read:self'],
    });

    const { ctx, req, reflector } = crearContexto(
      { Authorization: `Bearer ${token}` },
      'campus-events:manage',
    );
    const guard = new CoreJwtGuard(jwksService, reflector);

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(req.usuario?.rol).toBe('administrativo');
  });

  it('rechaza con 403 ForbiddenException si el usuario no posee el permiso requerido', async () => {
    const token = firmarJwtCore({
      sub: 'u-alumno-1',
      email: 'alumno@uade.edu.ar',
      roles: ['STUDENT'],
      permissions: ['wallet:read:self'],
    });

    const { ctx, reflector } = crearContexto(
      { Authorization: `Bearer ${token}` },
      'campus-events:manage',
    );
    const guard = new CoreJwtGuard(jwksService, reflector);

    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('rechaza con 401 UnauthorizedException si el JWT está expirado o adulterado', async () => {
    const tokenExpirado = firmarJwtCore(
      {
        sub: 'u-alumno-1',
        exp: Math.floor(Date.now() / 1000) - 60,
      },
      -60,
    );

    const { ctx, reflector } = crearContexto({
      Authorization: `Bearer ${tokenExpirado}`,
    });
    const guard = new CoreJwtGuard(jwksService, reflector);

    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  describe('headers X-User-* sin Bearer', () => {
    const original = { ...mockEnv };
    afterEach(() => Object.assign(mockEnv, original));

    const conHeaders = {
      'X-User-Id': 'u-falso',
      'X-User-Roles': 'ADMIN',
    };

    it('los rechaza con CORE real y sin CORE_GATEWAY_SECRET', async () => {
      mockEnv.CORE_BASE_URL = 'https://core.example.test';
      mockEnv.CORE_GATEWAY_SECRET = undefined;
      const { ctx, req, reflector } = crearContexto(conHeaders);
      const guard = new CoreJwtGuard(jwksService, reflector);

      await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(req.usuario).toBeUndefined();
    });

    it('con el secreto definido exigen la firma del gateway', async () => {
      mockEnv.CORE_BASE_URL = 'https://core.example.test';
      mockEnv.CORE_GATEWAY_SECRET = 'secreto-de-prueba';
      const { ctx, reflector } = crearContexto(conHeaders);
      const guard = new CoreJwtGuard(jwksService, reflector);

      await expect(guard.canActivate(ctx)).rejects.toThrow(/firma del Gateway/);
    });

    it('sin CORE real (local y tests) se aceptan sin firma', async () => {
      mockEnv.CORE_BASE_URL = undefined;
      mockEnv.CORE_GATEWAY_SECRET = undefined;
      const { ctx, req, reflector } = crearContexto(conHeaders);
      const guard = new CoreJwtGuard(jwksService, reflector);

      await expect(guard.canActivate(ctx)).resolves.toBe(true);
      expect(req.usuario?.id).toBe('u-falso');
    });
  });

  describe('identidad del token', () => {
    const original = { ...mockEnv };
    afterEach(() => {
      Object.assign(mockEnv, original);
      jest.restoreAllMocks();
    });

    const guardCon = (headers: Record<string, string>, permiso?: string) => {
      const { ctx, req, reflector } = crearContexto(headers, permiso);
      return { guard: new CoreJwtGuard(jwksService, reflector), ctx, req };
    };

    it('rechaza el token de un servicio en las rutas de usuario', async () => {
      const token = firmarJwtCore({ sub: 'service:events-service' });
      const { guard, ctx, req } = guardCon({
        Authorization: `Bearer ${token}`,
      });

      await expect(guard.canActivate(ctx)).rejects.toThrow(/token de servicio/);
      expect(req.usuario).toBeUndefined();
    });

    it('un token sin roles no los toma de X-User-Roles', async () => {
      const token = firmarJwtCore({ sub: 'u-sin-roles' });
      const { guard, ctx } = guardCon(
        {
          Authorization: `Bearer ${token}`,
          'X-User-Roles': 'OPERATIONS_ADMIN',
          'X-User-Permissions': 'campus-events:manage',
        },
        'campus-events:manage',
      );

      await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('rechaza un JWT con un emisor ajeno aunque esté firmado con la clave de CORE', async () => {
      const token = firmarJwtCore({
        sub: 'u-1',
        roles: ['STUDENT'],
        iss: 'https://otro-emisor.example.test',
      });
      const { guard, ctx } = guardCon({ Authorization: `Bearer ${token}` });

      await expect(guard.canActivate(ctx)).rejects.toThrow(/emisor/);
    });

    it('rechaza un JWT con una audiencia ajena', async () => {
      const token = firmarJwtCore({
        sub: 'u-1',
        roles: ['STUDENT'],
        aud: 'otro-sistema',
      });
      const { guard, ctx } = guardCon({ Authorization: `Bearer ${token}` });

      await expect(guard.canActivate(ctx)).rejects.toThrow(/UADEnet/);
    });

    it('acepta una audiencia en lista que incluye uadenet', async () => {
      const token = firmarJwtCore({
        sub: 'u-1',
        roles: ['STUDENT'],
        aud: ['otro', 'uadenet'],
      });
      const { guard, ctx } = guardCon({ Authorization: `Bearer ${token}` });

      await expect(guard.canActivate(ctx)).resolves.toBe(true);
    });

    describe('con CORE real', () => {
      beforeEach(() => {
        mockEnv.NODE_ENV = 'production';
        mockEnv.CORE_BASE_URL = 'https://core.example.test';
        jest
          .spyOn(globalThis, 'fetch')
          .mockRejectedValue(new Error('sin red en el test'));
      });

      it('acepta el emisor que coincide con el origen de CORE_BASE_URL, con o sin barra final', async () => {
        for (const iss of [
          'https://core.example.test',
          'https://core.example.test/',
        ]) {
          const token = firmarJwtCore({
            sub: 'u-1',
            roles: ['STUDENT'],
            iss,
          });
          const { guard, ctx } = guardCon({
            Authorization: `Bearer ${token}`,
          });

          await expect(guard.canActivate(ctx)).resolves.toBe(true);
        }
      });

      it('rechaza un emisor distinto del origen de CORE_BASE_URL', async () => {
        const token = firmarJwtCore({
          sub: 'u-1',
          roles: ['STUDENT'],
          iss: 'https://uadenet-core',
        });
        const { guard, ctx } = guardCon({ Authorization: `Bearer ${token}` });

        await expect(guard.canActivate(ctx)).rejects.toThrow(/emisor/);
      });
    });
  });

  describe('ventana de X-Core-Timestamp', () => {
    const original = { ...mockEnv };
    const SECRETO = 'secreto-de-prueba';
    afterEach(() => Object.assign(mockEnv, original));

    const firmado = (timestamp: string) => {
      const mensaje = `GET
/
u-gw
corr-1
${timestamp}`;
      return {
        'X-User-Id': 'u-gw',
        'X-User-Roles': 'STUDENT',
        'X-Correlation-Id': 'corr-1',
        'X-Core-Timestamp': timestamp,
        'X-Core-Signature': createHmac('sha256', SECRETO)
          .update(mensaje)
          .digest('hex'),
      };
    };

    beforeEach(() => {
      mockEnv.CORE_BASE_URL = 'https://core.example.test';
      mockEnv.CORE_GATEWAY_SECRET = SECRETO;
    });

    it('acepta una firma vigente, con el timestamp en segundos, milisegundos o ISO', async () => {
      const ahora = Date.now();
      for (const timestamp of [
        String(Math.floor(ahora / 1000)),
        String(ahora),
        new Date(ahora).toISOString(),
      ]) {
        const { ctx, reflector } = crearContexto(firmado(timestamp));
        const guard = new CoreJwtGuard(jwksService, reflector);

        await expect(guard.canActivate(ctx)).resolves.toBe(true);
      }
    });

    it('rechaza una firma correcta pero vieja: una captura no sirve para siempre', async () => {
      const hace10Minutos = String(
        Math.floor((Date.now() - 10 * 60_000) / 1000),
      );
      const { ctx, reflector } = crearContexto(firmado(hace10Minutos));
      const guard = new CoreJwtGuard(jwksService, reflector);

      await expect(guard.canActivate(ctx)).rejects.toThrow(/ventana/);
    });

    it('rechaza un timestamp de 2020 y uno que no se puede leer', async () => {
      for (const timestamp of ['1577836800', 'ayer']) {
        const { ctx, reflector } = crearContexto(firmado(timestamp));
        const guard = new CoreJwtGuard(jwksService, reflector);

        await expect(guard.canActivate(ctx)).rejects.toThrow(/ventana/);
      }
    });
  });
});
