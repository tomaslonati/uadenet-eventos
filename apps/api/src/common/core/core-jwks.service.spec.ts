import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import { CoreJwksService } from './core-jwks.service';

const KID = 'dev-key-1';

function crearPar() {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const jwk = {
    ...publicKey.export({ format: 'jwk' }),
    kid: KID,
    alg: 'RS256',
  };
  return { jwk, privateKey };
}

function firmar(privateKey: KeyObject): string {
  const codificar = (valor: object) =>
    Buffer.from(JSON.stringify(valor)).toString('base64url');
  const cuerpo = `${codificar({ alg: 'RS256', kid: KID })}.${codificar({
    sub: 'u-1',
    exp: Math.floor(Date.now() / 1000) + 600,
  })}`;
  return `${cuerpo}.${sign('RSA-SHA256', Buffer.from(cuerpo), privateKey).toString('base64url')}`;
}

describe('CoreJwksService', () => {
  let fetchMock: jest.SpyInstance;
  let service: CoreJwksService;

  const publicar = (...jwks: object[]) =>
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ keys: jwks }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch');
    service = new CoreJwksService();
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  it('acepta un token firmado con la clave publicada', async () => {
    const a = crearPar();
    publicar(a.jwk);

    await expect(
      service.verificarToken(firmar(a.privateKey)),
    ).resolves.toMatchObject({
      sub: 'u-1',
    });
  });

  it('si CORE rota la clave conservando el kid, relee el JWKS y acepta el token nuevo', async () => {
    const vieja = crearPar();
    const nueva = crearPar();
    publicar(vieja.jwk);
    await service.verificarToken(firmar(vieja.privateKey));

    publicar(nueva.jwk);

    await expect(
      service.verificarToken(firmar(nueva.privateKey)),
    ).resolves.toMatchObject({ sub: 'u-1' });
  });

  it('rechaza una firma ajena y no vuelve a leer el JWKS en cada intento', async () => {
    const a = crearPar();
    const ajena = crearPar();
    publicar(a.jwk);
    await service.verificarToken(firmar(a.privateKey));
    fetchMock.mockClear();

    for (let i = 0; i < 3; i++) {
      await expect(
        service.verificarToken(firmar(ajena.privateKey)),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    }

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
