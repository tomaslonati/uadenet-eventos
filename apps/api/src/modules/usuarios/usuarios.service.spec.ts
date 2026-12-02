import { NotFoundException } from '@nestjs/common';
import {
  BackofficeHttpError,
  type BackofficeClient,
} from '../../common/backoffice/backoffice.client';
import { USUARIO_DEMO_ID } from '../../common/usuario-demo';
import { UsuariosService } from './usuarios.service';

describe('UsuariosService', () => {
  let obtenerUsuarioMock: jest.Mock;
  let listarSedesMock: jest.Mock;
  let service: UsuariosService;

  beforeEach(() => {
    obtenerUsuarioMock = jest.fn((id: string) =>
      Promise.resolve({
        id,
        nombre: 'Mariana Ibarra',
        email: 'm.ibarra@uadenet.edu',
        rol: 'administrativo',
        sede: 'a1b2c3d4-0001-4a00-8000-000000000001',
      }),
    );
    listarSedesMock = jest
      .fn()
      .mockResolvedValue([
        { id: 'a1b2c3d4-0001-4a00-8000-000000000001', nombre: 'Sede Centro' },
      ]);
    service = new UsuariosService({
      obtenerUsuario: obtenerUsuarioMock,
      listarSedes: listarSedesMock,
    } as unknown as BackofficeClient);
  });

  it('obtiene el usuario logueado usando el ID demo y resuelve el nombre de la sede', async () => {
    const usuario = await service.obtenerActual();
    expect(usuario.id).toBe(USUARIO_DEMO_ID);
    expect(usuario.sede).toBe('Sede Centro');
    expect(obtenerUsuarioMock).toHaveBeenCalledWith(USUARIO_DEMO_ID);
  });

  it('usa los claims del JWT como respaldo si Backoffice falla en obtenerActual', async () => {
    obtenerUsuarioMock.mockRejectedValue(
      new BackofficeHttpError(404, '/internal/v1/users/u-jwt', 'NOT_FOUND'),
    );

    const usuario = await service.obtenerActual({
      id: 'u-jwt',
      nombre: 'Ana Pérez',
      email: 'a.perez@uade.edu.ar',
      rol: 'estudiante',
      roles: ['STUDENT'],
      permissions: [],
      careerIds: [],
      correlationId: 'corr-1',
    });

    expect(usuario).toEqual({
      id: 'u-jwt',
      nombre: 'Ana Pérez',
      email: 'a.perez@uade.edu.ar',
      rol: 'estudiante',
    });
  });

  it('obtiene un usuario específico por su ID', async () => {
    const usuario = await service.obtener('u-custom');
    expect(usuario.id).toBe('u-custom');
    expect(obtenerUsuarioMock).toHaveBeenCalledWith('u-custom');
  });

  it('convierte 404/400 de Backoffice en NotFoundException al consultar por ID', async () => {
    obtenerUsuarioMock.mockRejectedValue(
      new BackofficeHttpError(404, '/internal/v1/users/inexistente'),
    );

    await expect(service.obtener('inexistente')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('respeta el TTL del caché ante sedes inactivas/desconocidas y no filtra el UUID crudo', async () => {
    const sedeInactivaUuid = 'a1b2c3d4-9999-4a00-8000-000000000999';
    obtenerUsuarioMock.mockResolvedValue({
      id: 'u-inactiva',
      nombre: 'Luis Soto',
      email: 'l.soto@uadenet.edu',
      rol: 'docente',
      sede: sedeInactivaUuid,
    });

    const primero = await service.obtener('u-inactiva');
    const segundo = await service.obtenerActual('u-inactiva');

    expect(primero.sede).toBeUndefined();
    expect(segundo.sede).toBeUndefined();
    expect(listarSedesMock).toHaveBeenCalledTimes(1);
  });
});
