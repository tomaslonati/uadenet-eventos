"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  API_BASE_URL,
  TODAS_LAS_SEDES,
  cancelarInscripcionApi,
  crearInscripcionApi,
  fetchEventosApi,
  fetchInscripcionesApi,
  fetchLocacionesApi,
  fetchSaldoApi,
  fetchSedesApi,
  fetchTarifasApi,
  type Evento,
  type InscripcionApi,
  type LocacionApi,
  type TarifasVigentes,
} from "./api";
import { iniciales } from "./formato";

export type Rol = "admin" | "docente" | "alumno";

export type Usuario = {
  id: string;
  nombre: string;
  mail: string;
  perfil: string;
  iniciales: string;
};

export type CoreAuthUserWeb = {
  id: string;
  email: string;
  careerIds: string[];
  roles: string[];
  permissions: string[];
  status: string;
};

export type ResultadoLoginCore = {
  rol: Rol;
  accessToken: string;
  email: string;
  id?: string;
  nombre?: string;
  saldo?: number;
  /** Cuándo vence el accessToken (epoch ms); con eso se renueva antes de que empiece a dar 401. */
  expiraEn?: number;
};

const STORAGE_KEY_SESION = "uadenet.core.sesion";

export const DOMINIO_MAIL = "@uade.edu.ar";

// La carga sin sesión (al abrir la página) puede responder después de la carga con sesión:
// solo la última carga iniciada puede actualizar el estado.
let cargaVigente = 0;

function nuevaCarga(): number {
  cargaVigente += 1;
  return cargaVigente;
}

function esCargaVigente(id: number): boolean {
  return id === cargaVigente;
}

export const CUENTAS_DEMO = [
  {
    perfil: "Administrativo",
    mail: "test.admin@uade.edu.ar",
    clave: "yYO7X9zqZx4eqXdy",
  },
  {
    perfil: "Docente",
    mail: "test.docente@uade.edu.ar",
    clave: "7yqb2Ftt0S68zSv4",
  },
  {
    perfil: "Estudiante",
    mail: "test.estudiante@uade.edu.ar",
    clave: "HsfDp9SXey3160RY",
  },
];

export function mapearRolCore(roles: string[], permissions: string[]): Rol {
  if (
    roles.includes("OPERATIONS_ADMIN") ||
    roles.includes("ADMIN") ||
    permissions.includes("campus-events:manage")
  ) {
    return "admin";
  }
  if (roles.includes("TEACHER")) {
    return "docente";
  }
  return "alumno";
}

function perfilDeRol(rol: Rol): string {
  if (rol === "admin") return "Administrativo";
  if (rol === "docente") return "Docente";
  return "Estudiante";
}

/**
 * Autentica contra `POST /api/v1/auth/login` (integrado con CORE IAM) y
 * obtiene el perfil y saldo institucional real desde la API.
 */
export async function autenticarEnCore(
  mail: string,
  clave: string,
): Promise<ResultadoLoginCore | null> {
  const email = mail.trim().toLowerCase();

  try {
    const res = await fetch(`${API_BASE_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      credentials: "include",
      body: JSON.stringify({ email, password: clave }),
    });

    if (!res.ok) {
      return null;
    }

    const data = (await res.json()) as {
      accessToken: string;
      expiresIn: number;
      user: CoreAuthUserWeb;
    };
    const rol = mapearRolCore(
      data.user.roles ?? [],
      data.user.permissions ?? [],
    );

    // Perfil y saldo se piden en paralelo y con tope: un CORE o Backoffice lentos
    // no deben demorar el ingreso (ambos se vuelven a cargar apenas hay sesión).
    const conTope = <T,>(p: Promise<T>): Promise<T | null> =>
      Promise.race([
        p.catch(() => null),
        new Promise<null>((resolver) => setTimeout(() => resolver(null), 4_000)),
      ]);

    const [perfilBo, saldoRemoto] = await Promise.all([
      conTope(
        fetch(`${API_BASE_URL}/api/v1/usuarios/me`, {
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${data.accessToken}`,
          },
        }).then((r) =>
          r.ok ? (r.json() as Promise<{ nombre?: string }>) : null,
        ),
      ),
      conTope(fetchSaldoApi(data.accessToken)),
    ]);
    const nombreRemoto = perfilBo?.nombre;

    return {
      rol,
      accessToken: data.accessToken,
      email: data.user.email,
      id: data.user.id,
      nombre: nombreRemoto,
      saldo: saldoRemoto ?? 0,
      expiraEn: Date.now() + data.expiresIn * 1000,
    };
  } catch {
    return null;
  }
}

/** Margen para renovar antes del vencimiento: evita que un pedido en vuelo salga con el token recién vencido. */
const MARGEN_RENOVACION_MS = 60_000;
const REINTENTO_RENOVACION_MS = 30_000;

type ResultadoRenovacion =
  | { estado: "ok"; accessToken: string; expiraEn: number }
  /** CORE rechazó la cookie de refresh (vencida o revocada): no tiene sentido reintentar. */
  | { estado: "invalida" }
  /** Falla de red o de la API: puede salir bien más tarde. */
  | { estado: "error" };

let renovacionEnCurso: Promise<ResultadoRenovacion> | null = null;

/**
 * El refresh token viaja en una cookie httpOnly: alcanza con `credentials: "include"`. CORE lo rota en
 * cada uso, así que dos renovaciones simultáneas con la misma cookie harían fallar a la segunda: los
 * pedidos que llegan mientras hay uno en curso comparten su resultado.
 */
function renovarTokenCore(): Promise<ResultadoRenovacion> {
  renovacionEnCurso ??= pedirRenovacion().finally(() => {
    renovacionEnCurso = null;
  });
  return renovacionEnCurso;
}

async function pedirRenovacion(): Promise<ResultadoRenovacion> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/v1/auth/refresh`, {
      method: "POST",
      headers: { Accept: "application/json" },
      credentials: "include",
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 401 || res.status === 403) return { estado: "invalida" };
    if (!res.ok) return { estado: "error" };
    const data = (await res.json()) as { accessToken: string; expiresIn: number };
    return {
      estado: "ok",
      accessToken: data.accessToken,
      expiraEn: Date.now() + data.expiresIn * 1000,
    };
  } catch {
    return { estado: "error" };
  }
}

function guardarTokenRenovado(accessToken: string, expiraEn: number): void {
  try {
    const guardado = sessionStorage.getItem(STORAGE_KEY_SESION);
    if (!guardado) return;
    const datos = JSON.parse(guardado) as ResultadoLoginCore;
    sessionStorage.setItem(
      STORAGE_KEY_SESION,
      JSON.stringify({ ...datos, accessToken, expiraEn }),
    );
  } catch {
    // Ignorar errores de sessionStorage
  }
}

export const INICIO_POR_ROL: Record<Rol, string> = {
  admin: "/gestion",
  docente: "/cartelera",
  alumno: "/cartelera",
};

export type ItemNav = { href: string; label: string; badge?: string };

export function navDe(rol: Rol, inscripciones: number): ItemNav[] {
  const cuenta = { href: "/cuenta", label: "Cuenta institucional" };
  const avisos = { href: "/avisos", label: "Avisos" };

  if (rol === "admin") {
    return [
      { href: "/gestion", label: "Eventos" },
      { href: "/eventos/nuevo", label: "Nuevo evento" },
      { href: "/asistencia", label: "Asistencia en vivo", badge: "live" },
      { href: "/cartelera", label: "Cartelera pública" },
      {
        href: "/mis-inscripciones",
        label: "Mis inscripciones",
        badge: String(inscripciones),
      },
      avisos,
      cuenta,
    ];
  }
  if (rol === "docente") {
    return [
      { href: "/cartelera", label: "Cartelera" },
      {
        href: "/mis-inscripciones",
        label: "Mis inscripciones",
        badge: String(inscripciones),
      },
      avisos,
      cuenta,
    ];
  }
  return [
    { href: "/cartelera", label: "Cartelera" },
    {
      href: "/mis-inscripciones",
      label: "Mis inscripciones",
      badge: String(inscripciones),
    },
    avisos,
    cuenta,
  ];
}

type Sesion = {
  rol: Rol;
  usuario: Usuario;
  accessToken: string | null;
  /** `true` cuando ya se intentó recuperar la sesión guardada (haya o no una). */
  sesionLista: boolean;
  ingresar: (rol: Rol, datosCore: ResultadoLoginCore) => void;
  cerrarSesion: () => Promise<void>;

  sede: string;
  cambiarSede: (sede: string) => void;
  sedes: string[];
  locaciones: LocacionApi[];
  tarifas: TarifasVigentes;

  eventos: Evento[];
  cargandoDatos: boolean;
  /** `true` si falló el último pedido de eventos o de inscripciones (timeout, API caída). */
  errorCarga: boolean;
  recargarDatos: () => Promise<void>;

  saldo: number;
  refrescarSaldo: () => Promise<void>;

  inscripciones: string[];
  inscripcionesDetalle: InscripcionApi[];
  estaInscripto: (eventoId: string) => boolean;
  inscribir: (evento: Evento) => Promise<void>;
  /** Devuelve el monto reembolsado, o `null` si la inscripción era gratuita. */
  cancelarInscripcion: (inscripcionId: string) => Promise<number | null>;

  toast: string | null;
  mostrarToast: (mensaje: string) => void;
};

const SesionContext = createContext<Sesion | null>(null);

const DURACION_TOAST = 2600;

export function SesionProvider({ children }: { children: ReactNode }) {
  const [rol, setRol] = useState<Rol>("alumno");
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [sesionLista, setSesionLista] = useState(false);
  const [emailSesion, setEmailSesion] = useState<string>("usuario@uadenet.edu");
  const [nombreSesion, setNombreSesion] = useState<string>("Usuario UADE");
  const [usuarioIdSesion, setUsuarioIdSesion] = useState<string>("");
  const [sede, setSede] = useState<string>(TODAS_LAS_SEDES);
  const [sedes, setSedes] = useState<string[]>([]);
  const [locaciones, setLocaciones] = useState<LocacionApi[]>([]);
  const [tarifas, setTarifas] = useState<TarifasVigentes>({
    general: null,
    especial: null,
  });
  const [eventos, setEventos] = useState<Evento[]>([]);
  const [cargandoDatos, setCargandoDatos] = useState<boolean>(false);
  const [errorCarga, setErrorCarga] = useState<boolean>(false);
  const [expiraEn, setExpiraEn] = useState<number | null>(null);
  const [saldo, setSaldo] = useState<number>(0);
  const [inscripcionesDetalle, setInscripcionesDetalle] = useState<
    InscripcionApi[]
  >([]);
  const [toast, setToast] = useState<string | null>(null);
  const temporizador = useRef<ReturnType<typeof setTimeout> | null>(null);

  const mostrarToast = useCallback((mensaje: string) => {
    setToast(mensaje);
    if (temporizador.current) clearTimeout(temporizador.current);
    temporizador.current = setTimeout(() => setToast(null), DURACION_TOAST);
  }, []);

  const cargarTodoDesdeApi = useCallback(async (token: string | null) => {
    const miCarga = nuevaCarga();
    const vigente = () => esCargaVigente(miCarga);
    setCargandoDatos(true);
    setErrorCarga(false);
    const marcarError = () => {
      if (vigente()) setErrorCarga(true);
    };
    // Cada recurso se aplica apenas llega: un saldo o un catálogo lentos no
    // deben dejar la cartelera esperando.
    const tareas = [
      fetchEventosApi(token)
        .then((r) => {
          if (vigente()) setEventos(r);
        })
        .catch(marcarError),
      fetchInscripcionesApi(token)
        .then((r) => {
          if (vigente()) setInscripcionesDetalle(r);
        })
        .catch(marcarError),
      fetchSedesApi(token).then((sedesRemotas) => {
        if (vigente() && sedesRemotas.length > 0) {
          setSedes(sedesRemotas.map((s) => s.nombre));
        }
      }),
      fetchLocacionesApi(token).then((locacionesRemotas) => {
        if (!vigente()) return;
        setLocaciones(locacionesRemotas);
        setSedes((actuales) =>
          actuales.length > 0
            ? actuales
            : Array.from(new Set(locacionesRemotas.map((l) => l.sede))),
        );
      }),
      fetchTarifasApi(token).then((r) => {
        if (vigente()) setTarifas(r);
      }),
      fetchSaldoApi(token).then((saldoRemoto) => {
        if (vigente() && saldoRemoto !== null) setSaldo(saldoRemoto);
      }),
    ];
    try {
      await Promise.allSettled(tareas);
    } finally {
      if (vigente()) setCargandoDatos(false);
    }
  }, []);

  const recargarDatos = useCallback(async () => {
    await cargarTodoDesdeApi(accessToken);
  }, [accessToken, cargarTodoDesdeApi]);

  const refrescarSaldo = useCallback(async () => {
    const nuevo = await fetchSaldoApi(accessToken).catch(() => null);
    if (nuevo !== null) {
      setSaldo(nuevo);
    }
  }, [accessToken]);

  useEffect(() => {
    let cancelado = false;

    const rehidratar = async () => {
      try {
        const guardado = sessionStorage.getItem(STORAGE_KEY_SESION);
        if (!guardado) {
          await cargarTodoDesdeApi(null);
          return;
        }
        const parsed = JSON.parse(guardado) as ResultadoLoginCore;
        if (!parsed?.rol || !parsed?.accessToken) {
          await cargarTodoDesdeApi(null);
          return;
        }

        let rolVerificado = parsed.rol;
        let emailVerificado = parsed.email;

        const pedirMe = (token: string) =>
          fetch(`${API_BASE_URL}/api/v1/auth/me`, {
            headers: {
              Accept: "application/json",
              Authorization: `Bearer ${token}`,
            },
          });

        try {
          let meRes = await pedirMe(parsed.accessToken);
          if (meRes.status === 401) {
            // El token de CORE vence a los 15 min: antes de mandar al login se prueba con el refresh token.
            const renovado = await renovarTokenCore();
            if (renovado.estado === "ok") {
              parsed.accessToken = renovado.accessToken;
              parsed.expiraEn = renovado.expiraEn;
              guardarTokenRenovado(renovado.accessToken, renovado.expiraEn);
              meRes = await pedirMe(renovado.accessToken);
            }
          }
          if (meRes.status === 401) {
            try {
              sessionStorage.removeItem(STORAGE_KEY_SESION);
            } catch {
              // Ignorar errores de sessionStorage
            }
            await cargarTodoDesdeApi(null);
            return;
          }
          if (meRes.ok) {
            const user = (await meRes.json()) as CoreAuthUserWeb;
            rolVerificado = mapearRolCore(
              user.roles ?? [],
              user.permissions ?? [],
            );
            emailVerificado = user.email;
            if (user.id) {
              setUsuarioIdSesion(user.id);
            }
          }
        } catch {
          // Si no se puede refrescar /auth/me, conservar token actual
        }

        if (cancelado) return;
        setRol(rolVerificado);
        setAccessToken(parsed.accessToken);
        setExpiraEn(parsed.expiraEn ?? null);
        setEmailSesion(emailVerificado);
        if (parsed.id) {
          setUsuarioIdSesion(parsed.id);
        }
        setNombreSesion(
          parsed.nombre ?? emailVerificado.split("@")[0] ?? "Usuario UADE",
        );
        if (parsed.saldo !== undefined) {
          setSaldo(parsed.saldo);
        }

        await cargarTodoDesdeApi(parsed.accessToken);
      } catch {
        // Ignorar errores de sessionStorage
      }
    };

    void rehidratar().finally(() => {
      if (!cancelado) setSesionLista(true);
    });

    return () => {
      cancelado = true;
      if (temporizador.current) clearTimeout(temporizador.current);
    };
  }, [cargarTodoDesdeApi]);

  const ingresar = useCallback(
    (nuevoRol: Rol, datosCore: ResultadoLoginCore) => {
      setRol(nuevoRol);
      setAccessToken(datosCore.accessToken);
      setExpiraEn(datosCore.expiraEn ?? null);
      setEmailSesion(datosCore.email);
      setUsuarioIdSesion(datosCore.id ?? "seed-admin-demo");
      setNombreSesion(
        datosCore.nombre ?? datosCore.email.split("@")[0] ?? "Usuario UADE",
      );
      if (datosCore.saldo !== undefined) {
        setSaldo(datosCore.saldo);
      }

      try {
        sessionStorage.setItem(STORAGE_KEY_SESION, JSON.stringify(datosCore));
      } catch {
        // Ignorar errores de sessionStorage
      }

      void cargarTodoDesdeApi(datosCore.accessToken);
    },
    [cargarTodoDesdeApi],
  );

  const cerrarSesion = useCallback(async () => {
    const tokenActual = accessToken;
    setAccessToken(null);
    setExpiraEn(null);
    setUsuarioIdSesion("");
    setEventos([]);
    setInscripcionesDetalle([]);
    setErrorCarga(false);
    setSaldo(0);
    try {
      sessionStorage.removeItem(STORAGE_KEY_SESION);
    } catch {
      // Ignorar errores de sessionStorage
    }

    if (tokenActual) {
      try {
        await fetch(`${API_BASE_URL}/api/v1/auth/logout`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${tokenActual}`,
          },
          credentials: "include",
        });
      } catch {
        // Ignorar errores de red al cerrar sesión
      }
    }
  }, [accessToken]);

  // Renueva el token un minuto antes de que venza; si CORE ya no acepta el refresh, vuelve al login.
  useEffect(() => {
    if (!accessToken || expiraEn === null) return;
    let cancelado = false;
    let temporizadorRenovacion: ReturnType<typeof setTimeout> | undefined;

    const renovar = async () => {
      const resultado = await renovarTokenCore();
      if (cancelado) return;
      if (resultado.estado === "ok") {
        guardarTokenRenovado(resultado.accessToken, resultado.expiraEn);
        setAccessToken(resultado.accessToken);
        setExpiraEn(resultado.expiraEn);
        return;
      }
      if (resultado.estado === "invalida" || Date.now() >= expiraEn) {
        await cerrarSesion();
        return;
      }
      temporizadorRenovacion = setTimeout(
        () => void renovar(),
        REINTENTO_RENOVACION_MS,
      );
    };

    temporizadorRenovacion = setTimeout(
      () => void renovar(),
      Math.max(expiraEn - MARGEN_RENOVACION_MS - Date.now(), 0),
    );
    return () => {
      cancelado = true;
      clearTimeout(temporizadorRenovacion);
    };
  }, [accessToken, expiraEn, cerrarSesion]);

  const inscribir = useCallback(
    async (evento: Evento) => {
      await crearInscripcionApi(evento.id, accessToken);
      await cargarTodoDesdeApi(accessToken);
    },
    [accessToken, cargarTodoDesdeApi],
  );

  const cancelarInscripcion = useCallback(
    async (inscripcionId: string) => {
      const { montoReembolsado } = await cancelarInscripcionApi(
        inscripcionId,
        accessToken,
      );
      await cargarTodoDesdeApi(accessToken);
      return montoReembolsado;
    },
    [accessToken, cargarTodoDesdeApi],
  );

  const inscripciones = useMemo(() => {
    const idsPorDetalle = inscripcionesDetalle
      .filter((i) => i.estado === "inscripto")
      .map((i) => i.eventoId);
    const idsPorEvento = eventos
      .filter((e) => e.yaInscripto)
      .map((e) => e.id);
    return Array.from(new Set([...idsPorDetalle, ...idsPorEvento]));
  }, [inscripcionesDetalle, eventos]);

  const valor = useMemo<Sesion>(() => {
    const perfil = perfilDeRol(rol);

    return {
      rol,
      usuario: {
        id: usuarioIdSesion,
        nombre: nombreSesion,
        mail: emailSesion,
        perfil,
        iniciales: iniciales(nombreSesion),
      },
      accessToken,
      sesionLista,
      ingresar,
      cerrarSesion,

      sede,
      cambiarSede: setSede,
      sedes,
      locaciones,
      tarifas,

      eventos,
      cargandoDatos,
      errorCarga,
      recargarDatos,

      saldo,
      refrescarSaldo,

      inscripciones,
      inscripcionesDetalle,
      estaInscripto: (eventoId) => inscripciones.includes(eventoId),
      inscribir,
      cancelarInscripcion,

      toast,
      mostrarToast,
    };
  }, [
    rol,
    usuarioIdSesion,
    nombreSesion,
    emailSesion,
    accessToken,
    sesionLista,
    ingresar,
    cerrarSesion,
    sede,
    sedes,
    locaciones,
    tarifas,
    eventos,
    cargandoDatos,
    errorCarga,
    recargarDatos,
    saldo,
    refrescarSaldo,
    inscripciones,
    inscripcionesDetalle,
    inscribir,
    cancelarInscripcion,
    toast,
    mostrarToast,
  ]);

  return (
    <SesionContext.Provider value={valor}>{children}</SesionContext.Provider>
  );
}

export function useSesion(): Sesion {
  const sesion = useContext(SesionContext);
  if (!sesion) {
    throw new Error("useSesion tiene que usarse dentro de <SesionProvider>");
  }
  return sesion;
}
