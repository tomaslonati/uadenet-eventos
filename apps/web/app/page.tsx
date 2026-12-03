"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

import { despertarApi } from "@/lib/api";
import {
  CUENTAS_DEMO,
  DOMINIO_MAIL,
  INICIO_POR_ROL,
  autenticarEnCore,
  useSesion,
} from "@/lib/sesion";

import estilos from "./login.module.css";

export default function Login() {
  const router = useRouter();
  const { ingresar } = useSesion();
  const [mail, setMail] = useState("test.admin");
  const [contrasena, setContrasena] = useState("");
  const [verContrasena, setVerContrasena] = useState(false);
  const [error, setError] = useState(false);
  const [cargando, setCargando] = useState(false);

  useEffect(() => {
    despertarApi();
  }, []);

  const entrar = async (evento: FormEvent) => {
    evento.preventDefault();
    setCargando(true);
    setError(false);

    const limpio = mail.trim();
    const emailCompleto = limpio.includes("@")
      ? limpio
      : `${limpio}${DOMINIO_MAIL}`;

    const resultado = await autenticarEnCore(emailCompleto, contrasena);
    setCargando(false);

    if (!resultado) {
      setError(true);
      return;
    }
    ingresar(resultado.rol, resultado);
    router.push(INICIO_POR_ROL[resultado.rol]);
  };

  return (
    <div className={estilos.pantalla}>
      <div className={estilos.panel}>
        <span className={estilos.wordmark}>UADEnet</span>
        <div className={estilos.panelTextos}>
          <h1 className={estilos.titulo}>
            Eventos
            <br />
            académicos
          </h1>
          <p className={estilos.bajada}>
            Un solo lugar para programar, difundir, cobrar y registrar la
            asistencia a jornadas, workshops y congresos de todas las sedes.
          </p>
        </div>
        <span className={estilos.pie}>
          Prototipo · Módulo de Eventos Académicos
        </span>
      </div>

      <div className={estilos.formulario}>
        <form className={estilos.form} onSubmit={entrar}>
          <div className={estilos.formEncabezado}>
            <h2 className={estilos.formTitulo}>Ingresar</h2>
            <p className={estilos.formBajada}>
              Usá tu cuenta institucional. El acceso se valida contra el
              directorio de la universidad.
            </p>
          </div>

          <div className={estilos.grupo}>
            <label className={estilos.label} htmlFor="mail">
              Mail institucional
            </label>
            <div className={`${estilos.mail} ${error ? estilos.enError : ""}`}>
              <input
                id="mail"
                className={estilos.mailInput}
                value={mail}
                onChange={(evento) => {
                  setMail(evento.target.value);
                  setError(false);
                }}
                autoComplete="username"
                aria-invalid={error}
                required
              />
              <span className={estilos.mailDominio}>{DOMINIO_MAIL}</span>
            </div>
          </div>

          <div className={estilos.grupo}>
            <label className={estilos.label} htmlFor="contrasena">
              Contraseña
            </label>
            <div className={`${estilos.mail} ${error ? estilos.enError : ""}`}>
              <input
                id="contrasena"
                type={verContrasena ? "text" : "password"}
                className={estilos.mailInput}
                value={contrasena}
                onChange={(evento) => {
                  setContrasena(evento.target.value);
                  setError(false);
                }}
                autoComplete="current-password"
                aria-invalid={error}
                required
              />
              <button
                type="button"
                className={estilos.ojo}
                aria-label={
                  verContrasena ? "Ocultar contraseña" : "Mostrar contraseña"
                }
                aria-pressed={verContrasena}
                onClick={() => setVerContrasena((visible) => !visible)}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden
                >
                  <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
                  <circle cx="12" cy="12" r="3" />
                  {verContrasena ? null : <path d="M4 4l16 16" />}
                </svg>
              </button>
            </div>
            {error ? (
              <p className={estilos.error} role="alert">
                No pudimos validar esos datos contra el directorio. Revisá el
                mail y la contraseña.
              </p>
            ) : (
              <p className={estilos.nota}>
                El perfil sale de la cuenta con la que entrás; en producción
                llega en la cookie de sesión.
              </p>
            )}
          </div>

          <button
            type="submit"
            className={estilos.continuar}
            disabled={cargando}
          >
            {cargando ? "Validando en CORE…" : "Continuar"}
          </button>

          <div className={estilos.cuentas}>
            <span className={estilos.cuentasTitulo}>Cuentas del prototipo</span>
            {CUENTAS_DEMO.map((cuenta) => (
              <span key={cuenta.mail} className={estilos.cuenta}>
                <span className={estilos.cuentaPerfil}>{cuenta.perfil}</span>
                <span className={estilos.cuentaDatos}>
                  {cuenta.mail.replace(DOMINIO_MAIL, "")} · {cuenta.clave}
                </span>
              </span>
            ))}
          </div>
        </form>
      </div>
    </div>
  );
}
