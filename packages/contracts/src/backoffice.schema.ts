import { z } from "zod";
import type { CategoriaPrecio } from "./evento.schema.js";

/**
 * Contratos oficiales de Backoffice Administrativo (BO1 `/internal/v1/*`,
 * `openapi-internas.yaml` + `openapi.yaml`) y los DTOs normalizados que
 * consumen los servicios internos del módulo Eventos.
 */

export function backofficePagedResponseSchema<T extends z.ZodTypeAny>(
  itemSchema: T,
) {
  return z.object({
    items: z.array(itemSchema),
    nextCursor: z.string().nullable(),
  });
}

export const backofficeSiteStatusSchema = z.enum(["ACTIVE", "INACTIVE"]);
export type BackofficeSiteStatus = z.infer<typeof backofficeSiteStatusSchema>;

/** `GET /internal/v1/sites` */
export const backofficeSiteSchema = z.object({
  siteId: z.guid(),
  code: z.string(),
  name: z.string(),
  address: z.string().optional(),
  city: z.string().optional(),
  province: z.string().nullable().optional(),
  country: z.string().optional(),
  timezone: z.string().optional(),
  status: backofficeSiteStatusSchema,
  locationCount: z.number().int().nonnegative().optional(),
  updatedAt: z.string().optional(),
});

export type BackofficeSite = z.infer<typeof backofficeSiteSchema>;

export const backofficeLocationStatusSchema = z.enum([
  "ACTIVE",
  "INACTIVE",
  "MAINTENANCE",
]);
export type BackofficeLocationStatus = z.infer<
  typeof backofficeLocationStatusSchema
>;

/** `GET /internal/v1/locations` */
export const backofficeLocationSchema = z.object({
  locationId: z.guid(),
  siteId: z.guid(),
  code: z.string(),
  name: z.string(),
  type: z.string(),
  capacity: z.number().int(),
  building: z.string().nullable().optional(),
  floor: z.string().nullable().optional(),
  accessible: z.boolean().optional(),
  eventCapable: z.boolean(),
  equipment: z.record(z.string(), z.unknown()).optional(),
  status: backofficeLocationStatusSchema,
});

export type BackofficeLocation = z.infer<typeof backofficeLocationSchema>;

export const backofficeRateTypeSchema = z.enum([
  "LIBRARY_LATE_FEE",
  "DINING_RESERVATION",
  "EVENT_REGISTRATION",
]);
export type BackofficeRateType = z.infer<typeof backofficeRateTypeSchema>;

export const backofficeRateCategorySchema = z.enum(["GENERAL", "SPECIAL"]);
export type BackofficeRateCategory = z.infer<
  typeof backofficeRateCategorySchema
>;

export const RATE_CATEGORY_POR_CATEGORIA: Record<
  CategoriaPrecio,
  BackofficeRateCategory
> = {
  general: "GENERAL",
  especial: "SPECIAL",
};

export const backofficeRateStatusSchema = z.enum([
  "PROGRAMADA",
  "VIGENTE",
  "DEROGADA",
]);
export type BackofficeRateStatus = z.infer<typeof backofficeRateStatusSchema>;

/** `GET /internal/v1/rates?rateType=EVENT_REGISTRATION` (`amount` viaja como string decimal). */
export const backofficeRateSchema = z.object({
  rateId: z.guid(),
  rateType: backofficeRateTypeSchema,
  component: z.string().nullable().optional(),
  category: backofficeRateCategorySchema.nullable().optional(),
  siteId: z.guid().nullable().optional(),
  amount: z.union([z.string().regex(/^\d+(\.\d+)?$/), z.number()]),
  currency: z.string(),
  effectiveFrom: z.string(),
  effectiveTo: z.string().nullable().optional(),
  status: backofficeRateStatusSchema,
  createdBy: z.string().optional(),
  reason: z.string().optional(),
});

export type BackofficeRate = z.infer<typeof backofficeRateSchema>;

export const backofficeUserStatusSchema = z.enum([
  "INVITED",
  "ACTIVE",
  "SUSPENDED",
  "DISABLED",
]);
export type BackofficeUserStatus = z.infer<typeof backofficeUserStatusSchema>;

export const backofficePersonTypeSchema = z.enum([
  "STUDENT",
  "TEACHER",
  "ADMIN",
]);
export type BackofficePersonType = z.infer<typeof backofficePersonTypeSchema>;

/** `GET /internal/v1/users/{userId}` */
export const backofficeUserDetailSchema = z.object({
  userId: z.string().min(1),
  email: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  documentId: z.string().optional(),
  fileNumber: z.string().optional(),
  type: backofficePersonTypeSchema.optional(),
  types: z.array(backofficePersonTypeSchema).optional(),
  roles: z.array(z.string()).default([]),
  permissions: z.array(z.string()).optional(),
  status: backofficeUserStatusSchema.optional(),
  siteId: z.guid().optional(),
});

export type BackofficeUserDetail = z.infer<typeof backofficeUserDetailSchema>;

/** DTOs normalizados que exponen y consumen los servicios de Eventos. */

export const sedeBackofficeSchema = z.object({
  id: z.guid(),
  nombre: z.string(),
});

export type SedeBackoffice = z.infer<typeof sedeBackofficeSchema>;

export const espacioBackofficeSchema = z.object({
  id: z.guid(),
  sedeId: z.guid(),
  codigo: z.string(),
  nombre: z.string(),
  tipo: z.string(),
  capacidad: z.number().int(),
  aptoEventos: z.boolean(),
  estado: backofficeLocationStatusSchema,
});

export type EspacioBackoffice = z.infer<typeof espacioBackofficeSchema>;

export const conceptoTarifaSchema = z.enum([
  "EVENTO_INSCRIPCION_GENERAL",
  "EVENTO_INSCRIPCION_ESPECIAL",
]);

export type ConceptoTarifa = z.infer<typeof conceptoTarifaSchema>;

/** Cada `categoriaPrecio` del evento se resuelve contra un concepto de tarifa distinto. */
export const CONCEPTO_POR_CATEGORIA: Record<CategoriaPrecio, ConceptoTarifa> = {
  general: "EVENTO_INSCRIPCION_GENERAL",
  especial: "EVENTO_INSCRIPCION_ESPECIAL",
};

export const tarifaVigenteSchema = z.object({
  concepto: conceptoTarifaSchema,
  sede: z.string().nullable(),
  ambitoResuelto: z.string(),
  monto: z.number(),
  moneda: z.string(),
  unidad: z.string(),
  vigencia: z.object({
    desde: z.string(),
    hasta: z.string().nullable(),
  }),
  tarifaId: z.guid(),
});

export type TarifaVigente = z.infer<typeof tarifaVigenteSchema>;

export const usuarioBackofficeSchema = z.object({
  id: z.string(),
  nombre: z.string(),
  email: z.string(),
  rol: z.enum(["estudiante", "docente", "administrativo"]),
  sede: z.string().optional(),
});

export type UsuarioBackoffice = z.infer<typeof usuarioBackofficeSchema>;

