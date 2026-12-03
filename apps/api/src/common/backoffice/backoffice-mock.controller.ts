import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Query,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type {
  BackofficeLocation,
  BackofficeRate,
  BackofficeRateCategory,
  BackofficeSite,
  BackofficeUserDetail,
} from '@repo/contracts';

const SEDES: BackofficeSite[] = [
  {
    siteId: 'a1b2c3d4-0001-4a00-8000-000000000001',
    code: 'CTR',
    name: 'Sede Centro',
    address: 'Lima 775',
    city: 'Ciudad Autónoma de Buenos Aires',
    province: 'CABA',
    country: 'Argentina',
    timezone: 'America/Argentina/Buenos_Aires',
    status: 'ACTIVE',
    locationCount: 5,
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    siteId: 'a1b2c3d4-0002-4a00-8000-000000000002',
    code: 'NRT',
    name: 'Sede Norte',
    address: 'Av. del Libertador 1000',
    city: 'Vicente López',
    province: 'Buenos Aires',
    country: 'Argentina',
    timezone: 'America/Argentina/Buenos_Aires',
    status: 'ACTIVE',
    locationCount: 3,
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    siteId: 'a1b2c3d4-0003-4a00-8000-000000000003',
    code: 'CST',
    name: 'Sede Costa',
    address: 'Av. Intermédanos 776',
    city: 'Pinamar',
    province: 'Buenos Aires',
    country: 'Argentina',
    timezone: 'America/Argentina/Buenos_Aires',
    status: 'ACTIVE',
    locationCount: 2,
    updatedAt: '2026-01-01T00:00:00Z',
  },
];

const [CENTRO, NORTE, COSTA] = SEDES.map((sede) => sede.siteId) as [
  string,
  string,
  string,
];

function espacio(
  n: number,
  siteId: string,
  datos: Omit<
    BackofficeLocation,
    'locationId' | 'siteId' | 'accessible' | 'equipment'
  >,
): BackofficeLocation {
  return {
    locationId: `b0b0b0b0-0000-4000-8000-${String(n).padStart(12, '0')}`,
    siteId,
    accessible: true,
    equipment: {},
    ...datos,
  };
}

const ESPACIOS: BackofficeLocation[] = [
  espacio(1, CENTRO, {
    code: 'C-001',
    name: 'Auditorio Magno',
    type: 'SALA_EVENTOS',
    capacity: 300,
    building: 'Edificio Central',
    floor: '0',
    eventCapable: true,
    status: 'ACTIVE',
  }),
  espacio(2, CENTRO, {
    code: 'C-002',
    name: 'Aula Magna B',
    type: 'SALA_EVENTOS',
    capacity: 80,
    building: 'Edificio Central',
    floor: '1',
    eventCapable: true,
    status: 'ACTIVE',
  }),
  espacio(3, CENTRO, {
    code: 'C-003',
    name: 'Laboratorio 4',
    type: 'LABORATORIO',
    capacity: 40,
    building: 'Edificio Central',
    floor: '2',
    eventCapable: true,
    status: 'ACTIVE',
  }),
  espacio(4, CENTRO, {
    code: 'C-004',
    name: 'Hall Central',
    type: 'OTRO',
    capacity: 400,
    building: 'Edificio Central',
    floor: '0',
    eventCapable: true,
    status: 'ACTIVE',
  }),
  espacio(5, CENTRO, {
    code: 'C-201',
    name: 'Aula 201',
    type: 'AULA',
    capacity: 35,
    building: 'Edificio Central',
    floor: '2',
    eventCapable: false,
    status: 'ACTIVE',
  }),
  espacio(6, NORTE, {
    code: 'N-001',
    name: 'Salón de Actos',
    type: 'SALA_EVENTOS',
    capacity: 150,
    building: 'Edificio Norte',
    floor: '0',
    eventCapable: true,
    status: 'ACTIVE',
  }),
  espacio(7, NORTE, {
    code: 'N-302',
    name: 'Aula 302',
    type: 'AULA',
    capacity: 40,
    building: 'Edificio Norte',
    floor: '3',
    eventCapable: true,
    status: 'ACTIVE',
  }),
  espacio(8, NORTE, {
    code: 'N-010',
    name: 'Sala en refacción',
    type: 'SALA_EVENTOS',
    capacity: 60,
    building: 'Edificio Norte',
    floor: '0',
    eventCapable: true,
    status: 'INACTIVE',
  }),
  espacio(9, COSTA, {
    code: 'K-001',
    name: 'Auditorio B',
    type: 'SALA_EVENTOS',
    capacity: 150,
    building: 'Edificio Costa',
    floor: '0',
    eventCapable: true,
    status: 'ACTIVE',
  }),
  espacio(10, COSTA, {
    code: 'K-108',
    name: 'Aula 108',
    type: 'AULA',
    capacity: 40,
    building: 'Edificio Costa',
    floor: '1',
    eventCapable: true,
    status: 'ACTIVE',
  }),
];

const VIGENTE_DESDE = '2026-01-01T00:00:00Z';

const TARIFAS: BackofficeRate[] = [
  {
    rateId: '8f1e2d3c-4b5a-4789-8abc-def123456701',
    rateType: 'EVENT_REGISTRATION',
    component: null,
    category: 'GENERAL',
    siteId: null,
    amount: '5500.00',
    currency: 'ARS',
    effectiveFrom: VIGENTE_DESDE,
    effectiveTo: null,
    status: 'VIGENTE',
    reason: 'Tarifa general mock de eventos',
  },
  {
    rateId: '8f1e2d3c-4b5a-4789-8abc-def123456702',
    rateType: 'EVENT_REGISTRATION',
    component: null,
    category: 'SPECIAL',
    siteId: null,
    amount: '12500.00',
    currency: 'ARS',
    effectiveFrom: VIGENTE_DESDE,
    effectiveTo: null,
    status: 'VIGENTE',
    reason: 'Tarifa especial mock de eventos',
  },
];

function paginarLista<T>(
  lista: T[],
  cursor?: string,
  limit = 20,
): { items: T[]; nextCursor: string | null } {
  const offset = cursor ? Number.parseInt(cursor, 10) || 0 : 0;
  const tamano = Math.min(Math.max(limit, 1), 100);
  const items = lista.slice(offset, offset + tamano);
  const siguiente = offset + tamano;
  return {
    items,
    nextCursor: siguiente < lista.length ? String(siguiente) : null,
  };
}

export function obtenerSedesMockPaginado(filtro?: {
  status?: string;
  cursor?: string;
  limit?: number;
}): { items: BackofficeSite[]; nextCursor: string | null } {
  const filtradas = filtro?.status
    ? SEDES.filter((s) => s.status === filtro.status)
    : SEDES;
  return paginarLista(filtradas, filtro?.cursor, filtro?.limit);
}

export function obtenerEspaciosMockPaginado(filtro?: {
  siteId?: string;
  type?: string;
  eventCapable?: boolean;
  status?: string;
  cursor?: string;
  limit?: number;
}): { items: BackofficeLocation[]; nextCursor: string | null } {
  const filtrados = ESPACIOS.filter((e) => {
    if (filtro?.siteId && e.siteId !== filtro.siteId) return false;
    if (filtro?.type && e.type !== filtro.type) return false;
    if (
      filtro?.eventCapable !== undefined &&
      e.eventCapable !== filtro.eventCapable
    ) {
      return false;
    }
    if (filtro?.status && e.status !== filtro.status) return false;
    return true;
  });
  return paginarLista(filtrados, filtro?.cursor, filtro?.limit);
}

export function obtenerTarifasMockPaginado(filtro?: {
  rateType?: string;
  category?: string;
  siteId?: string;
  at?: string;
  cursor?: string;
  limit?: number;
}): { items: BackofficeRate[]; nextCursor: string | null } {
  if (filtro?.rateType !== 'EVENT_REGISTRATION') {
    return { items: [], nextCursor: null };
  }
  if (filtro?.at && filtro.at < VIGENTE_DESDE) {
    return { items: [], nextCursor: null };
  }
  const filtradas = TARIFAS.filter((t) => {
    if (filtro.category && t.category !== filtro.category) return false;
    if (
      filtro.siteId !== undefined &&
      t.siteId !== null &&
      t.siteId !== filtro.siteId
    ) {
      return false;
    }
    return true;
  });
  return paginarLista(filtradas, filtro?.cursor, filtro?.limit);
}

const USUARIOS_DEMO: Record<string, BackofficeUserDetail> = {
  'seed-admin-demo': {
    userId: 'seed-admin-demo',
    email: 'm.ibarra@uadenet.edu',
    firstName: 'Mariana',
    lastName: 'Ibarra',
    fileNumber: '000101',
    type: 'ADMIN',
    types: ['ADMIN'],
    roles: ['OPERATIONS_ADMIN'],
    permissions: [
      'campus-events:manage',
      'wallet:read:self',
      'wallet:credit:self',
    ],
    status: 'ACTIVE',
    siteId: CENTRO,
  },
  'seed-docente-demo': {
    userId: 'seed-docente-demo',
    email: 'e.ruiz@uadenet.edu',
    firstName: 'Dr. Esteban',
    lastName: 'Ruiz',
    fileNumber: '000102',
    type: 'TEACHER',
    types: ['TEACHER'],
    roles: ['TEACHER'],
    permissions: ['wallet:read:self', 'wallet:credit:self'],
    status: 'ACTIVE',
    siteId: CENTRO,
  },
  'seed-alumno-demo': {
    userId: 'seed-alumno-demo',
    email: 't.vidal@uadenet.edu',
    firstName: 'Tomás',
    lastName: 'Vidal',
    fileNumber: '000103',
    type: 'STUDENT',
    types: ['STUDENT'],
    roles: ['STUDENT'],
    permissions: ['wallet:read:self', 'wallet:credit:self'],
    status: 'ACTIVE',
    siteId: CENTRO,
  },
  '00000000-0000-4000-8000-000000000101': {
    userId: '00000000-0000-4000-8000-000000000101',
    email: 'test.admin@uade.edu.ar',
    firstName: 'Test',
    lastName: 'Admin',
    fileNumber: '000201',
    type: 'ADMIN',
    types: ['ADMIN'],
    roles: ['OPERATIONS_ADMIN'],
    permissions: [
      'campus-events:manage',
      'wallet:read:self',
      'wallet:credit:self',
    ],
    status: 'ACTIVE',
    siteId: CENTRO,
  },
  '00000000-0000-4000-8000-000000000102': {
    userId: '00000000-0000-4000-8000-000000000102',
    email: 'test.estudiante@uade.edu.ar',
    firstName: 'Test',
    lastName: 'Estudiante',
    fileNumber: '000202',
    type: 'STUDENT',
    types: ['STUDENT'],
    roles: ['STUDENT'],
    permissions: ['wallet:read:self', 'wallet:credit:self'],
    status: 'ACTIVE',
    siteId: CENTRO,
  },
  '00000000-0000-4000-8000-000000000103': {
    userId: '00000000-0000-4000-8000-000000000103',
    email: 'test.docente@uade.edu.ar',
    firstName: 'Test',
    lastName: 'Docente',
    fileNumber: '000203',
    type: 'TEACHER',
    types: ['TEACHER'],
    roles: ['TEACHER'],
    permissions: ['wallet:read:self', 'wallet:credit:self'],
    status: 'ACTIVE',
    siteId: CENTRO,
  },
};

export function obtenerUsuarioMockDetalle(id: string): BackofficeUserDetail {
  return (
    USUARIOS_DEMO[id] ?? {
      userId: id,
      email: `${id}@uadenet.edu`,
      firstName: 'Usuario',
      lastName: 'Demo',
      type: 'STUDENT',
      types: ['STUDENT'],
      roles: ['STUDENT'],
      permissions: ['wallet:read:self', 'wallet:credit:self'],
      status: 'ACTIVE',
      siteId: CENTRO,
    }
  );
}

/**
 * Backoffice Administrativo simulado sobre el contrato BO1 oficial
 * (`/internal/v1/*` en `openapi-internas.yaml`). Solo se monta cuando no hay
 * `BACKOFFICE_BASE_URL` (o en entorno de test); con `BACKOFFICE_BASE_URL`
 * definida, `BackofficeClient` le pega al servicio real.
 */
@ApiExcludeController()
@Controller({ path: 'backoffice/internal/v1', version: '1' })
export class BackofficeMockController {
  @Get('sites')
  sites(
    @Query('status') status?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ): { items: BackofficeSite[]; nextCursor: string | null } {
    return obtenerSedesMockPaginado({
      status,
      cursor,
      limit: limit ? Number.parseInt(limit, 10) : undefined,
    });
  }

  @Get('locations')
  locations(
    @Query('siteId') siteId?: string,
    @Query('type') type?: string,
    @Query('eventCapable') eventCapable?: string,
    @Query('status') status?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ): { items: BackofficeLocation[]; nextCursor: string | null } {
    return obtenerEspaciosMockPaginado({
      siteId,
      type,
      eventCapable:
        eventCapable === undefined ? undefined : eventCapable === 'true',
      status,
      cursor,
      limit: limit ? Number.parseInt(limit, 10) : undefined,
    });
  }

  @Get('rates')
  rates(
    @Query('rateType') rateType?: string,
    @Query('category') category?: string,
    @Query('siteId') siteId?: string,
    @Query('at') at?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ): { items: BackofficeRate[]; nextCursor: string | null } {
    if (!rateType) {
      throw new BadRequestException({
        type: 'https://uadenet.local/errors/validation',
        title: 'Bad Request',
        status: 400,
        code: 'VALIDATION_ERROR',
        detail: 'rateType es obligatorio.',
      });
    }
    if (
      category &&
      category !== ('GENERAL' satisfies BackofficeRateCategory) &&
      category !== ('SPECIAL' satisfies BackofficeRateCategory)
    ) {
      throw new BadRequestException({
        type: 'https://uadenet.local/errors/validation',
        title: 'Bad Request',
        status: 400,
        code: 'VALIDATION_ERROR',
        detail: 'category debe ser GENERAL o SPECIAL.',
      });
    }
    return obtenerTarifasMockPaginado({
      rateType,
      category,
      siteId,
      at,
      cursor,
      limit: limit ? Number.parseInt(limit, 10) : undefined,
    });
  }

  @Get('users/:userId')
  usuario(@Param('userId') userId: string): BackofficeUserDetail {
    return obtenerUsuarioMockDetalle(userId);
  }
}
