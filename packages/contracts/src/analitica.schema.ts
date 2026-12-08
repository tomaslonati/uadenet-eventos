import { z } from "zod";
import { categoriaPrecioSchema } from "./evento.schema.js";

/**
 * Eventos que este módulo emite hacia Analítica Institucional (ver
 * docs/02-arquitectura/flujo-de-datos-integraciones.md). Las fechas viajan
 * como string ISO 8601: el payload se serializa tal cual hacia el canal.
 */
const fecha = z.iso.datetime({ offset: true });

const rolSchema = z.enum(["estudiante", "docente", "administrativo"]);

export const eventoCreadoSchema = z.object({
  tipo: z.literal("evento.creado"),
  eventoId: z.uuid(),
  titulo: z.string(),
  locacionId: z.uuid(),
  sede: z.string(),
  cupoMaximo: z.number().int(),
  fechaInicio: fecha,
  fechaFin: fecha,
  esPago: z.boolean(),
  categoriaPrecio: categoriaPrecioSchema.nullable(),
  /** Precio de inscripción en pesos enteros; `0` si el evento es gratuito. */
  precio: z.number().int().nonnegative(),
  /** Tipo del evento (workshop, seminario, congreso, charla) para que Analítica agrupe por categoría. */
  categoria: z.string().nullable(),
  emitidoEn: fecha,
});

/** Cambio de fecha u horario o de locación de un evento ya publicado. */
export const eventoModificadoSchema = z.object({
  tipo: z.literal("evento.modificado"),
  eventoId: z.uuid(),
  locacionId: z.uuid(),
  sede: z.string(),
  cupoMaximo: z.number().int(),
  fechaInicio: fecha,
  fechaFin: fecha,
  reprogramado: z.boolean(),
  inscriptosNotificados: z.number().int(),
  emitidoEn: fecha,
});

export const eventoCanceladoSchema = z.object({
  tipo: z.literal("evento.cancelado"),
  eventoId: z.uuid(),
  motivo: z.string(),
  inscriptosAfectados: z.number().int(),
  montoReembolsado: z.number().int(),
  emitidoEn: fecha,
});

export const inscripcionRegistradaSchema = z.object({
  tipo: z.literal("inscripcion.registrada"),
  inscripcionId: z.uuid(),
  eventoId: z.uuid(),
  usuarioId: z.string(),
  rol: rolSchema,
  pagoConfirmado: z.boolean(),
  /** Pesos cobrados en esta inscripción; `0` si fue gratuita. */
  monto: z.number().int().nonnegative(),
  emitidoEn: fecha,
});

export const asistenciaConfirmadaSchema = z.object({
  tipo: z.literal("asistencia.confirmada"),
  inscripcionId: z.uuid(),
  eventoId: z.uuid(),
  usuarioId: z.string(),
  confirmadaEn: fecha,
  emitidoEn: fecha,
});

/** El creador deshizo un ingreso ya registrado. */
export const asistenciaRevertidaSchema = z.object({
  tipo: z.literal("asistencia.revertida"),
  inscripcionId: z.uuid(),
  eventoId: z.uuid(),
  usuarioId: z.string(),
  revertidaEn: fecha,
  emitidoEn: fecha,
});

export const eventoAnaliticaSchema = z.discriminatedUnion("tipo", [
  eventoCreadoSchema,
  eventoModificadoSchema,
  eventoCanceladoSchema,
  inscripcionRegistradaSchema,
  asistenciaConfirmadaSchema,
  asistenciaRevertidaSchema,
]);

export type EventoCreado = z.infer<typeof eventoCreadoSchema>;
export type EventoModificado = z.infer<typeof eventoModificadoSchema>;
export type EventoCancelado = z.infer<typeof eventoCanceladoSchema>;
export type InscripcionRegistrada = z.infer<typeof inscripcionRegistradaSchema>;
export type AsistenciaConfirmada = z.infer<typeof asistenciaConfirmadaSchema>;
export type AsistenciaRevertida = z.infer<typeof asistenciaRevertidaSchema>;
export type EventoAnalitica = z.infer<typeof eventoAnaliticaSchema>;
