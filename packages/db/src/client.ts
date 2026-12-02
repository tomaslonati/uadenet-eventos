import { env } from "@repo/env";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";

const esServerless = process.env.VERCEL === "1";

function crearCliente() {
  return postgres(env.DATABASE_URL, {
    prepare: false,
    ...(esServerless ? { max: 2, idle_timeout: 20, connect_timeout: 10 } : {}),
  });
}

let cliente = crearCliente();
let actual = drizzle({ client: cliente });

/** Proxy para poder reemplazar el pool sin que los módulos que ya importaron `db` queden con uno roto. */
export const db: typeof actual = new Proxy({} as typeof actual, {
  get: (_destino, propiedad) => Reflect.get(actual, propiedad),
});

/**
 * En Vercel una instancia congelada puede volver con conexiones que el pooler ya cortó: las consultas
 * quedan colgadas hasta los 300 s de la función. Se arma un pool nuevo para los pedidos que siguen y el
 * viejo se cierra dándole unos segundos a lo que esté en curso.
 */
export async function reiniciarConexion(): Promise<void> {
  const viejo = cliente;
  cliente = crearCliente();
  actual = drizzle({ client: cliente });
  await viejo.end({ timeout: 5 }).catch(() => undefined);
}
