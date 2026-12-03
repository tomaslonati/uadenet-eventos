import { PERMISO_REQUERIDO_KEY } from '../../common/decorators/requiere-permiso.decorator';
import { UsuariosController } from './usuarios.controller';

describe('UsuariosController', () => {
  it('GET /usuarios/:id exige campus-events:manage: expone datos personales de Backoffice', () => {
    const obtener = Object.getOwnPropertyDescriptor(
      UsuariosController.prototype,
      'obtener',
    )?.value as object;

    expect(Reflect.getMetadata(PERMISO_REQUERIDO_KEY, obtener)).toBe(
      'campus-events:manage',
    );
  });
});
