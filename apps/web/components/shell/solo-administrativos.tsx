"use client";

import type { ReactNode } from "react";

import { BotonLink } from "@/components/ui/boton";
import { Encabezado, EstadoVacio } from "@/components/ui/pantalla";
import { useSesion } from "@/lib/sesion";

/** La API ya rechaza estas operaciones con 403; esto evita mostrarle la pantalla a quien no puede usarla. */
export function SoloAdministrativos({ children }: { children: ReactNode }) {
  const { rol } = useSesion();
  if (rol === "admin") return <>{children}</>;
  return (
    <>
      <Encabezado
        titulo="Acceso restringido"
        bajada="Esta sección es solo para el personal administrativo que gestiona eventos."
        accion={
          <BotonLink href="/cartelera" variante="secundario">
            Ir a cartelera
          </BotonLink>
        }
      />
      <EstadoVacio texto="Tu cuenta no tiene permisos para gestionar eventos." />
    </>
  );
}
