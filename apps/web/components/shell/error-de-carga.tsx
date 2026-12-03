"use client";

import { Boton } from "@/components/ui/boton";
import { EstadoVacio } from "@/components/ui/pantalla";
import { useSesion } from "@/lib/sesion";

/** Reemplaza al estado vacío cuando el pedido falló: sin esto una API lenta se lee como "no hay datos". */
export function ErrorDeCarga({ que }: { que: string }) {
  const { recargarDatos, cargandoDatos } = useSesion();
  return (
    <EstadoVacio
      texto={`No pudimos cargar ${que}. La API puede estar despertando: probá de nuevo en unos segundos.`}
      accion={
        <Boton
          variante="primario"
          tamano="sm"
          onClick={() => void recargarDatos()}
          disabled={cargandoDatos}
        >
          Reintentar
        </Boton>
      }
    />
  );
}
