import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  count,
  db,
  eq,
  eventos,
  gt,
  gte,
  inArray,
  inscripciones,
  locaciones,
  lt,
  lte,
} from '@repo/db';
import type {
  CrearEvento,
  Cupo,
  Evento,
  EventoDeCartelera,
  FiltroEventos,
} from '@repo/contracts';
import { AnaliticaService } from '../../common/analitica/analitica.service';
import { TarifasService } from '../../common/backoffice/tarifas.service';
import { USUARIO_DEMO_ID } from '../../common/usuario-demo';

interface FilaConLocacion {
  evento: Evento;
  locacion: { nombre: string; sede: string };
}

const columnas = {
  evento: eventos,
  locacion: { nombre: locaciones.nombre, sede: locaciones.sede },
};

/** El front guarda el tipo del evento al inicio de la descripción, como `[Workshop | Disertante]`. */
function categoriaDeDescripcion(descripcion: string): string | null {
  const tipo = /^\[([^|\]]+)\|/.exec(descripcion)?.[1]?.trim();
  return tipo ? tipo.toLowerCase() : null;
}

@Injectable()
export class EventosService {
  constructor(
    private readonly tarifasService: TarifasService,
    private readonly analiticaService: AnaliticaService,
  ) {}

  async crear(
    datos: CrearEvento,
    usuarioId: string = USUARIO_DEMO_ID,
  ): Promise<Evento> {
    const locacion = await db
      .select({
        id: locaciones.id,
        sede: locaciones.sede,
        capacidad: locaciones.capacidad,
        aptoEventos: locaciones.aptoEventos,
      })
      .from(locaciones)
      .where(eq(locaciones.id, datos.locacionId))
      .limit(1);

    if (locacion.length === 0) {
      throw new NotFoundException('La locación no existe.');
    }
    if (!locacion[0]!.aptoEventos) {
      throw new ConflictException(
        'La locación no está habilitada para eventos.',
      );
    }
    // El tope lo pone la capacidad que sincroniza Backoffice (ADR 0013), no el que haya escrito el creador.
    if (datos.cupoMaximo > locacion[0]!.capacidad) {
      throw new ConflictException(
        `La locación admite hasta ${locacion[0]!.capacidad} personas.`,
      );
    }

    let precio = 0;
    if (datos.esPago && datos.categoriaPrecio) {
      await this.tarifasService.asegurarCargado?.();
      precio = this.tarifasService.exigirPrecio(datos.categoriaPrecio);
    }

    const conflicto = await db
      .select({ id: eventos.id })
      .from(eventos)
      .where(
        and(
          eq(eventos.locacionId, datos.locacionId),
          eq(eventos.estado, 'publicado'),
          lt(eventos.fechaInicio, datos.fechaFin),
          gt(eventos.fechaFin, datos.fechaInicio),
        ),
      )
      .limit(1);

    if (conflicto.length > 0) {
      throw new ConflictException(
        'La locación ya tiene un evento en ese rango horario.',
      );
    }

    const creados = await db
      .insert(eventos)
      .values({ ...datos, creadoPor: usuarioId })
      .returning();
    const creado = creados[0]!;

    await this.analiticaService.eventoCreado({
      eventoId: creado.id,
      titulo: creado.titulo,
      locacionId: creado.locacionId,
      sede: locacion[0]!.sede,
      cupoMaximo: creado.cupoMaximo,
      fechaInicio: creado.fechaInicio.toISOString(),
      fechaFin: creado.fechaFin.toISOString(),
      esPago: creado.esPago,
      categoriaPrecio: creado.categoriaPrecio,
      precio,
      categoria: categoriaDeDescripcion(creado.descripcion),
    });

    return creado;
  }

  async listar(
    filtro: FiltroEventos,
    usuarioId: string = USUARIO_DEMO_ID,
  ): Promise<EventoDeCartelera[]> {
    const filas = await db
      .select(columnas)
      .from(eventos)
      .innerJoin(locaciones, eq(eventos.locacionId, locaciones.id))
      .where(
        and(
          filtro.desde ? gte(eventos.fechaFin, filtro.desde) : undefined,
          filtro.hasta ? lte(eventos.fechaInicio, filtro.hasta) : undefined,
        ),
      )
      .orderBy(eventos.fechaInicio);

    return this.enriquecer(filas, usuarioId);
  }

  async obtener(
    id: string,
    usuarioId: string = USUARIO_DEMO_ID,
  ): Promise<EventoDeCartelera> {
    const filas = await db
      .select(columnas)
      .from(eventos)
      .innerJoin(locaciones, eq(eventos.locacionId, locaciones.id))
      .where(eq(eventos.id, id))
      .limit(1);

    if (filas.length === 0) {
      throw new NotFoundException('El evento no existe.');
    }

    const enriquecidos = await this.enriquecer(filas, usuarioId);
    return enriquecidos[0]!;
  }

  async cupo(id: string): Promise<Cupo> {
    const evento = await this.obtener(id);

    return {
      eventoId: evento.id,
      cupoMaximo: evento.cupoMaximo,
      inscriptos: evento.inscriptos,
      disponibles: evento.disponibles,
    };
  }

  /**
   * Resuelve cupo e inscripción propia con dos consultas fijas, sin importar
   * cuántos eventos haya — los portales piden un mes entero de una sola vez.
   */
  private async enriquecer(
    filas: FilaConLocacion[],
    usuarioId: string,
  ): Promise<EventoDeCartelera[]> {
    if (filas.length === 0) {
      return [];
    }

    const ids = filas.map((fila) => fila.evento.id);

    const conteos = await db
      .select({ eventoId: inscripciones.eventoId, total: count() })
      .from(inscripciones)
      .where(
        and(
          inArray(inscripciones.eventoId, ids),
          eq(inscripciones.estado, 'inscripto'),
        ),
      )
      .groupBy(inscripciones.eventoId);

    const propias = await db
      .select({ eventoId: inscripciones.eventoId })
      .from(inscripciones)
      .where(
        and(
          eq(inscripciones.usuarioId, usuarioId),
          eq(inscripciones.estado, 'inscripto'),
          inArray(inscripciones.eventoId, ids),
        ),
      );

    const totalPorEvento = new Map(
      conteos.map((fila) => [fila.eventoId, fila.total]),
    );
    const inscriptoEn = new Set(propias.map((fila) => fila.eventoId));

    await this.tarifasService.asegurarCargado?.();

    return filas.map(({ evento, locacion }) => {
      const inscriptos = totalPorEvento.get(evento.id) ?? 0;

      return {
        ...evento,
        locacion,
        inscriptos,
        disponibles: evento.cupoMaximo - inscriptos,
        yaInscripto: inscriptoEn.has(evento.id),
        // `null` si es gratuito o si Backoffice no tiene tarifa vigente para su categoría.
        precio: this.tarifasService.precioDe(evento.categoriaPrecio),
      };
    });
  }
}
