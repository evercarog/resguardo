// Cliente de la API de Resguardo Server v1 (docs/api-servidor.md).
//
// - Sesión por cookie (`resguardo_sesion`, HttpOnly): el navegador la manda
//   solo; aquí nunca se ve ni se guarda.
// - Todo lo que cambia algo lleva `X-Resguardo: 1` (defensa CSRF).
// - Los errores llegan como { error, mensaje }; se convierten en ApiError con
//   un texto en español para la persona (el del servidor o uno propio).
// - Las sesiones interactivas usan espera larga (hasta 25 s por petición).
import type * as T from "./tipos";
import type * as TP from "./tiposPruebas";
import type { CodigoAbierto } from "./emparejar";
import type { DatosComunesCliente, EntradaOrden } from "./datosComunes";
import type { OpcionesAlta, OpcionesEntrar, PasskeyVista } from "./passkeys";
import type { MarcasNoLlega } from "./consolasCliente";
import type { Lote, LoteDetalle } from "./despliegue";
import type { InstaladorServido } from "./actualizaciones";
import { mensajePausa, pausaTras } from "./pausa429";
import { conexionOk, conexionPerdida, empezar } from "./actividad.svelte";

export class ApiError extends Error {
  constructor(
    readonly codigo: string,
    mensaje: string,
    readonly estado: number,
    readonly cuerpo?: Record<string, unknown>,
  ) {
    super(mensaje);
  }
}

/** Textos por defecto (si el servidor no manda uno). */
const MENSAJES: Record<string, string> = {
  sin_sesion: "Tu sesión terminó. Vuelve a entrar.",
  necesita_totp: "Falta el código de verificación de tu aplicación.",
  prohibido: "Tu papel en este cliente no permite hacer esto. Si lo necesitas, pide a una persona propietaria que cambie tu papel.",
  no_existe: "No lo encontramos. Puede que alguien lo haya quitado.",
  conflicto: "Alguien hizo un cambio a la vez. Vuelve a intentarlo.",
  datos: "Hay datos que no son válidos. Revísalos.",
  demasiados_intentos: "Demasiados intentos. Espera unos minutos y vuelve a probar.",
  interno: "El servidor tuvo un problema. Vuelve a intentarlo en un momento; si se repite, avisa a quien lo administra (su registro dirá qué pasó).",
  codigo: "El código no vale o ya caducó.",
  red: "No hay conexión con el servidor. Comprueba la red y vuelve a intentarlo.",
};

export const mensajeDe = (codigo: string) => MENSAJES[codigo] ?? "Algo salió mal. Vuelve a intentarlo.";

/** Se llama cuando el servidor dice que no hay sesión (para volver a «Entrar»). */
let alPerderSesion: ((codigo: string) => void) | null = null;
export const onSinSesion = (fn: (codigo: string) => void) => (alPerderSesion = fn);

type Metodo = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

async function pedir<R>(metodo: Metodo, ruta: string, cuerpo?: unknown, opciones: { signal?: AbortSignal; sinRedirigir?: boolean; invisible?: boolean } = {}): Promise<R> {
  const fin = empezar(opciones.invisible);
  try {
    return await pedirSinContar<R>(metodo, ruta, cuerpo, opciones);
  } finally {
    fin();
  }
}

/** Tras un 429 de los límites generales: hasta cuándo no se hacen GET (lib/pausa429.ts). */
let pausaHasta = 0;

async function pedirSinContar<R>(metodo: Metodo, ruta: string, cuerpo: unknown, opciones: { signal?: AbortSignal; sinRedirigir?: boolean }): Promise<R> {
  if (metodo === "GET" && Date.now() < pausaHasta) {
    // Sin ir al servidor: volver a preguntar ahora solo alargaría el bloqueo.
    throw new ApiError("demasiados_intentos", mensajePausa(pausaHasta), 429, { error: "demasiados_intentos", retry_after: Math.ceil((pausaHasta - Date.now()) / 1000) });
  }
  const headers: Record<string, string> = { Accept: "application/json" };
  if (metodo !== "GET") headers["X-Resguardo"] = "1";
  if (cuerpo !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(ruta, {
      method: metodo,
      headers,
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
      credentials: "same-origin",
      cache: "no-store",
      signal: opciones.signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    conexionPerdida();
    throw new ApiError("red", mensajeDe("red"), 0);
  }
  conexionOk();
  if (res.status === 204) return undefined as R;
  const texto = await res.text();
  let datos: unknown = undefined;
  if (texto) {
    try {
      datos = JSON.parse(texto);
    } catch {
      datos = undefined;
    }
  }
  if (!res.ok) {
    const d = (datos ?? {}) as { error?: string; mensaje?: string };
    const codigo = d.error ?? (res.status === 401 ? "sin_sesion" : res.status === 403 ? "prohibido" : res.status === 404 ? "no_existe" : res.status === 429 ? "demasiados_intentos" : "interno");
    const err = new ApiError(codigo, d.mensaje || mensajeDe(codigo), res.status, datos as Record<string, unknown>);
    const pausa = pausaTras(res.status, metodo, datos as Record<string, unknown> | undefined);
    if (pausa) pausaHasta = Math.max(pausaHasta, pausa);
    if (res.status === 401 && !opciones.sinRedirigir) alPerderSesion?.(codigo);
    throw err;
  }
  return datos as R;
}

const enc = encodeURIComponent;
const cli = (c: string) => `/api/clientes/${enc(c)}`;

// ---------------------------------------------------------------------------
// Servidor y cuentas (§2)
// ---------------------------------------------------------------------------

export const servidor = () => pedir<T.Servidor>("GET", "/api/servidor");
/** v1.23: «Copia de la consola». Con un servidor anterior (404), null. */
export const respaldoConsola = () =>
  pedir<T.RespaldoConsola>("GET", "/api/servidor/respaldo", undefined, { invisible: true }).catch((x: unknown) => {
    if (x instanceof ApiError && x.estado === 404) return null;
    throw x;
  });
export const cambiarRespaldoConsola = (b: { activo?: boolean; publica?: string; sal?: string; conservar?: number; hora?: string }) =>
  pedir<T.RespaldoConsola>("PUT", "/api/servidor/respaldo", b);
export const respaldoConsolaAhora = () => pedir<T.RespaldoConsola>("POST", "/api/servidor/respaldo/ahora");

// Actualización automática de los agentes (docs/actualizaciones.md, v1.57). Con un servidor
// anterior (404), null.
const sin404 = <R>(p: Promise<R>) =>
  p.catch((x: unknown) => {
    if (x instanceof ApiError && x.estado === 404) return null;
    throw x;
  });
export const publicacionServidor = () => sin404(pedir<T.PublicacionServidor>("GET", "/api/servidor/publicacion", undefined, { invisible: true }));
/** El manifiesto y su firma, el texto exacto de los dos archivos. */
export const ponerPublicacion = (manifiesto: string, firma: string) => pedir<T.PublicacionServidor>("PUT", "/api/servidor/publicacion", { manifiesto, firma });
/** 14f: bajarlas solas de GitHub (activo y cada cuántas horas). */
export const ajustesGithub = (b: { activo: boolean; horas: number }) => pedir<T.PublicacionServidor>("PUT", "/api/servidor/publicacion/github", b);
/** 14f: «Buscar ahora» en GitHub (sigue en segundo plano: `github.buscando`). */
export const buscarGithubAhora = () => pedir<T.PublicacionServidor>("POST", "/api/servidor/publicacion/github/ahora");
/** 14dd: «Ponerlo ahora», el instalador del agente de la versión firmada que tiene el servidor. */
export const ponerInstaladorAgente = () => pedir<{ version: string; puesto: boolean }>("POST", "/api/servidor/instalador-agente");
/** Un archivo de la versión, tal cual (el servidor lo comprueba con el manifiesto firmado). */
export async function subirArchivoPublicacion(version: string, nombre: string, archivo: Blob): Promise<T.PublicacionServidor> {
  const fin = empezar();
  try {
    let res: Response;
    try {
      res = await fetch(`/api/servidor/publicacion/${encodeURIComponent(version)}/${encodeURIComponent(nombre)}`, {
        method: "PUT",
        headers: { Accept: "application/json", "X-Resguardo": "1", "Content-Type": "application/octet-stream" },
        body: archivo,
        credentials: "same-origin",
        cache: "no-store",
      });
    } catch {
      conexionPerdida();
      throw new ApiError("red", mensajeDe("red"), 0);
    }
    conexionOk();
    const cuerpo = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const codigo = typeof cuerpo.error === "string" ? cuerpo.error : "interno";
      throw new ApiError(codigo, typeof cuerpo.mensaje === "string" ? cuerpo.mensaje : mensajeDe(codigo), res.status, cuerpo);
    }
    return cuerpo as unknown as T.PublicacionServidor;
  } finally {
    fin();
  }
}

export const primerArranque = (b: { codigo_arranque: string; correo: string; nombre: string; contrasena: string }) =>
  pedir<{ totp: T.Totp }>("POST", "/api/inicio", b, { sinRedirigir: true });

/** 16k: `recordar` = «Recordar este dispositivo» (los servidores anteriores lo ignoran). */
export const entrar = (correo: string, contrasena: string, recordar = false) =>
  pedir<T.RespuestaSesion>("POST", "/api/sesion", { correo, contrasena, recordar }, { sinRedirigir: true });

/** v1.27: el código que dio el propietario tras restablecer la verificación en dos pasos. */
export const usarRestablecimiento = (codigo: string) => pedir<T.RespuestaSesion>("POST", "/api/sesion/restablecimiento", { codigo }, { sinRedirigir: true });
export const segundoPaso = (b: { codigo: string } | { recuperacion: string }) => pedir<T.RespuestaTotp>("POST", "/api/sesion/totp", b, { sinRedirigir: true });

// 0.8.1 (H3, 12c): llaves de acceso (passkeys) como segundo factor (lib/passkeys.ts).
export const opcionesPasskeyEntrar = () => pedir<OpcionesEntrar>("POST", "/api/sesion/passkey/opciones", undefined, { sinRedirigir: true });
export const entrarConPasskey = (b: { id: string; client_data: string; authenticator_data: string; firma: string }) =>
  pedir<T.RespuestaTotp>("POST", "/api/sesion/passkey", b, { sinRedirigir: true });
export const passkeys = () => pedir<{ passkeys: PasskeyVista[]; max: number }>("GET", "/api/cuenta/passkeys", undefined, { invisible: true });
export const opcionesPasskeyAlta = (contrasena: string, codigo: string) => pedir<OpcionesAlta>("POST", "/api/cuenta/passkeys/opciones", { contrasena, codigo });
export const altaPasskey = (b: { nombre: string; id: string; client_data: string; attestation: string }) =>
  pedir<{ passkeys: PasskeyVista[]; max: number }>("POST", "/api/cuenta/passkeys", b);
export const bajaPasskey = (ref: string, contrasena: string, codigo: string) =>
  pedir<{ passkeys: PasskeyVista[]; max: number }>("DELETE", `/api/cuenta/passkeys/${enc(ref)}`, { contrasena, codigo });
export const salir = () => pedir<void>("DELETE", "/api/sesion", undefined, { sinRedirigir: true });

export const cuenta = (opciones: { sinRedirigir?: boolean } = {}) => pedir<T.Cuenta>("GET", "/api/cuenta", undefined, opciones);

// 16h: «Este equipo no llega a esa consola» (equipo → identidad de la consola → marca).
export const noLlegaCliente = (c: string) => pedir<MarcasNoLlega>("GET", `${cli(c)}/no-llega`, undefined, { invisible: true });
export const ponerNoLlega = (c: string, b: { equipo: string; consola: string; motivo?: string | null; quitar?: boolean }) => pedir<MarcasNoLlega>("PUT", `${cli(c)}/no-llega`, b);

// 16k: las sesiones de la cuenta y sus plazos.
export const sesionesCuenta = () =>
  pedir<{ sesiones: T.SesionCuenta[]; puede_cerrar: boolean; puede_desde: string | null }>("GET", "/api/cuenta/sesiones", undefined, { invisible: true });
export const cerrarSesiones = (b: { ids?: string[]; otras?: boolean; contrasena: string; codigo: string }) =>
  pedir<{ cerradas: number }>("POST", "/api/cuenta/sesiones/cerrar", b);
export const plazosSesion = () => pedir<{ plazos: T.PlazosSesion; predeterminados: T.PlazosSesion }>("GET", "/api/servidor/sesiones", undefined, { invisible: true });
export const ponerPlazosSesion = (p: T.PlazosSesion) => pedir<{ plazos: T.PlazosSesion }>("PUT", "/api/servidor/sesiones", p);
export const cerrarSesionesDeOtra = (cuenta: string, contrasena: string, codigo: string) =>
  pedir<{ cerradas: number }>("POST", `/api/servidor/cuentas/${enc(cuenta)}/sesiones/cerrar`, { contrasena, codigo });

export const cambiarContrasena = (actual: string, nueva: string) =>
  pedir<void>("PUT", "/api/cuenta/contrasena", { actual, nueva });
export const renombrarCuenta = (nombre: string) => pedir<T.Cuenta>("PATCH", "/api/cuenta", { nombre });
/** Nuevo autenticador: 1) con la contraseña y un código del actual; 2) con un código del nuevo (cierra las demás sesiones). */
export const totpNuevo = (contrasena: string, codigo: string) => pedir<{ totp: T.Totp; caduca: string }>("POST", "/api/cuenta/totp", { contrasena, codigo });
export const totpConfirmar = (codigo: string) => pedir<{ cuenta: T.Cuenta }>("POST", "/api/cuenta/totp/confirmar", { codigo });
/** Códigos de recuperación nuevos: los anteriores dejan de valer. */
export const nuevosCodigos = (contrasena: string, codigo: string) => pedir<{ codigos_recuperacion: string[] }>("POST", "/api/cuenta/recuperacion", { contrasena, codigo });

// ---------------------------------------------------------------------------
// Clientes y usuarios (§3)
// ---------------------------------------------------------------------------

export const clientes = () => pedir<T.ClienteResumen[]>("GET", "/api/clientes");
export const crearCliente = (nombre: string, espera_min_horas: number) =>
  pedir<{ id: string; nombre: string; sal_cliente: string }>("POST", "/api/clientes", { nombre, espera_min_horas });
export const cliente = (c: string) => pedir<T.Cliente>("GET", cli(c));
// v1.32: marca del cliente. `logo`: PNG en base64 (ya convertido en el navegador, lib/marca.ts).
export const marca = (c: string) => pedir<T.MarcaCliente>("GET", `${cli(c)}/marca`);
// 14a: «Aprobar en el equipo» (las órdenes en espera se aprueban solo delante del equipo, nunca desde aquí).
export const ponerAprobarEnEquipo = (c: string, activa: boolean) => pedir<NonNullable<T.Cliente["aprobar_en_equipo"]>>("PUT", `${cli(c)}/aprobar-en-equipo`, { activa });
export const cambiarMarca =(c: string, b: { acento: T.MarcaCliente["acento"]; logo?: string; quitar_logo?: boolean }) => pedir<T.MarcaCliente>("PUT", `${cli(c)}/marca`, b);
export const renombrarCliente = (c: string, nombre: string) => pedir<T.Cliente>("PATCH", cli(c), { nombre });
export const miembros = (c: string) => pedir<T.Miembro[]>("GET", `${cli(c)}/miembros`);
export const cambiarRol = (c: string, cuentaId: string, rol: T.Rol) => pedir<void>("PUT", `${cli(c)}/miembros/${enc(cuentaId)}`, { rol });
/** v1.27: restablece la verificación en dos pasos de otro (con un código del autenticador de quien lo hace). */
export const restablecerTotp = (c: string, cuentaId: string, codigo: string) =>
  pedir<T.CodigoRestablecimiento>("POST", `${cli(c)}/miembros/${enc(cuentaId)}/restablecer-totp`, { codigo }, { sinRedirigir: true });
export const quitarMiembro = (c: string, cuentaId: string) => pedir<void>("DELETE", `${cli(c)}/miembros/${enc(cuentaId)}`);
export const invitar = (c: string, rol: T.Rol) => pedir<T.Invitacion>("POST", `${cli(c)}/invitaciones`, { rol });
export const aceptarInvitacion = (b: { token: string; correo?: string; nombre?: string; contrasena?: string }) =>
  pedir<T.RespuestaSesion | Record<string, never>>("POST", "/api/invitaciones/aceptar", b, { sinRedirigir: true });

// ---------------------------------------------------------------------------
// Clientes del servidor (v1.34, solo el propietario del servidor: cifras, sin entrar)
// ---------------------------------------------------------------------------

export const clientesDelServidor = (opciones: { invisible?: boolean } = {}) => pedir<T.ClientesDelServidor>("GET", "/api/servidor/clientes", undefined, opciones);
/** v1.38: «Todos los clientes»: lo de cada cliente del que la cuenta es miembro, en una petición (404 con un servidor anterior). */
export const panel = (opciones: { invisible?: boolean } = {}) => pedir<import("./global").Panel>("GET", "/api/panel", undefined, opciones);
/** v1.38: solo lo que está en marcha en todos esos clientes. */
// Plan 0.8.0, D4 (14xx): avisos, órdenes en espera y restauraciones de todos los clientes de la cuenta.
export const panelAvisos = () => pedir<import("./global").PanelDe<T.Aviso[]>>("GET", "/api/panel/avisos", undefined, { invisible: true });
export const panelOrdenes = () => pedir<import("./global").PanelDe<T.Orden[]>>("GET", "/api/panel/ordenes", undefined, { invisible: true });
export const panelRestauraciones = () => pedir<import("./global").PanelDe<T.Restauraciones>>("GET", "/api/panel/restauraciones", undefined, { invisible: true });
export const panelProgreso = () => pedir<import("./global").ProgresoPanel[]>("GET", "/api/panel/progreso", undefined, { invisible: true });
/** Un cliente para otra persona: sin ser miembro, con su invitación de propietario. */
export const crearClienteParaOtro = (b: { nombre: string; espera_min_horas?: number; cuotas?: T.Cuotas }) =>
  pedir<{ id: string; nombre: string; invitacion: T.Invitacion }>("POST", "/api/servidor/clientes", b);
/** Otra invitación de propietario, solo si el cliente aún no tiene ninguno. */
export const invitarPropietario = (c: string) => pedir<{ invitacion: T.Invitacion }>("POST", `/api/servidor/clientes/${enc(c)}/invitacion`);
export const ponerCuotas = (c: string, cuotas: T.Cuotas) => pedir<{ cuotas: T.Cuotas; efectivas: T.Cuotas }>("PUT", `/api/servidor/clientes/${enc(c)}/cuotas`, cuotas);
export const ponerCuotasPredeterminadas = (cuotas: T.Cuotas) => pedir<{ predeterminadas: T.Cuotas }>("PUT", "/api/servidor/cuotas", cuotas);
/** 15nn: borra un cliente sin equipos (con su nombre escrito para confirmar). */
export const borrarCliente = (c: string, nombre: string) => pedir<void>("DELETE", `/api/servidor/clientes/${enc(c)}`, { nombre });
/** 15nn: archiva un cliente (sale de las listas y no recibe nada) o lo recupera. */
export const archivarCliente = (c: string) => pedir<{ archivado: string }>("POST", `/api/servidor/clientes/${enc(c)}/archivar`);
export const recuperarCliente = (c: string) => pedir<{ archivado: null }>("POST", `/api/servidor/clientes/${enc(c)}/recuperar`);

// ---------------------------------------------------------------------------
// Cambiar de servidor, respaldo y exportar (§11)
// ---------------------------------------------------------------------------

/** En el servidor nuevo: crea el cliente con la sal del antiguo y da una ficha de un solo uso. */
export const recibirCliente = (b: { nombre: string; sal_cliente: string; espera_min_horas?: number; usos?: number; dias?: number }) =>
  pedir<T.ClienteRecibido>("POST", "/api/clientes/recibir", b);
export const nuevaFicha = (c: string, b: { usos?: number; dias?: number }) => pedir<T.Ficha>("POST", `${cli(c)}/fichas`, b);

/** El paquete cifrado (.resguardo-cliente): el servidor solo guarda bytes. */
export async function subirPaquete(c: string, datos: Uint8Array): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${cli(c)}/paquete`, { method: "PUT", headers: { "X-Resguardo": "1", "Content-Type": "application/octet-stream" }, body: new Blob([new Uint8Array(datos)]), credentials: "same-origin" });
  } catch {
    throw new ApiError("red", mensajeDe("red"), 0);
  }
  if (!res.ok) {
    let d: { error?: string; mensaje?: string } = {};
    try {
      d = await res.json();
    } catch {
      /* sin cuerpo */
    }
    throw new ApiError(d.error ?? "interno", d.mensaje || mensajeDe(d.error ?? "interno"), res.status);
  }
}
export async function bajarPaquete(c: string): Promise<Uint8Array | null> {
  const res = await fetch(`${cli(c)}/paquete`, { credentials: "same-origin", cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new ApiError("interno", mensajeDe("interno"), res.status);
  return new Uint8Array(await res.arrayBuffer());
}
export const borrarPaquete = (c: string) => pedir<void>("DELETE", `${cli(c)}/paquete`);
/** ¿Hay una copia guardada? Sin bajarla (HEAD). `null` si no se sabe (un fallo que no es 404). */
export async function hayPaquete(c: string): Promise<boolean | null> {
  try {
    const res = await fetch(`${cli(c)}/paquete`, { method: "HEAD", credentials: "same-origin", cache: "no-store" });
    return res.status === 404 ? false : res.ok ? true : null;
  } catch {
    return null;
  }
}
/** En el servidor nuevo: el historial que el navegador sacó del paquete. */
export const importarHistorial = (c: string, b: { origen: string; auditoria: T.EntradaAuditoria[]; informes: { equipo: string; recibido: string; datos: unknown }[]; avisos: { equipo: string | null; tipo: string; mensaje: string; creado: string }[]; notas?: T.NotasExportadas }) =>
  pedir<unknown>("POST", `${cli(c)}/importar`, b);
export const auditoriaImportada = (c: string, desde = 0, limite = 500) => pedir<T.EntradaAuditoria[]>("GET", `${cli(c)}/auditoria/importada?desde=${desde}&limite=${limite}`);

// ---------------------------------------------------------------------------
// Equipos y emparejamiento (§4)
// ---------------------------------------------------------------------------

export const equipos = (c: string) => pedir<T.Equipo[]>("GET", `${cli(c)}/equipos`);
export const equipo = (c: string, e: string) => pedir<T.EquipoDetalle>("GET", `${cli(c)}/equipos/${enc(e)}`);
export const renombrarEquipo = (c: string, e: string, nombre: string) => pedir<T.Equipo>("PATCH", `${cli(c)}/equipos/${enc(e)}`, { nombre });
/** v1.18: las etiquetas libres del equipo (técnico o más). Devuelve el equipo. */
export const ponerEtiquetas = (c: string, e: string, etiquetas: string[]) => pedir<T.EquipoDetalle>("PUT", `${cli(c)}/equipos/${enc(e)}/etiquetas`, { etiquetas });
export const pedirAtencion =(c: string, e: string) => pedir<void>("POST", `${cli(c)}/equipos/${enc(e)}/atencion`);

/**
 * Un código de 15 min. v1.48: con `codigoHash` (servidores con `codigo_navegador`), el código lo
 * generó este navegador y solo se manda su hash: la respuesta no lo trae (`codigo_navegador: true`).
 */
export const abrirEmparejamiento = (c: string, codigoHash?: string) =>
  pedir<{ id: string; codigo?: string | null; caduca: string; reutilizado?: boolean; codigo_navegador?: boolean }>(
    "POST",
    `${cli(c)}/emparejamientos`,
    codigoHash ? { codigo_hash: codigoHash } : undefined,
  );
export const emparejamiento = (c: string, p: string) => pedir<T.EstadoDeEmparejamiento>("GET", `${cli(c)}/emparejamientos/${enc(p)}`);
export const confirmarEmparejamiento = (c: string, p: string, etiqueta: string) => pedir<void>("POST", `${cli(c)}/emparejamientos/${enc(p)}/confirmar`, { etiqueta });
export const cancelarEmparejamiento = (c: string, p: string) => pedir<void>("DELETE", `${cli(c)}/emparejamientos/${enc(p)}`);
/** v1.42: los equipos que se unieron y se quedaron a medias (con un servidor anterior, 404: ninguno). */
export const aMedias = (c: string) =>
  pedir<T.AMedias[]>("GET", `${cli(c)}/a-medias`, undefined, { invisible: true }).catch((e) => {
    if (e instanceof ApiError && e.estado === 404) return [] as T.AMedias[];
    throw e;
  });
// Bloque 7: códigos de alta para varios equipos (el navegador genera el código y solo manda su hash).
export const crearCodigoVarios = (c: string, b: { codigo_hash: string; usos: number; dias: number; nombre?: string | null }) =>
  pedir<Lote>("POST", `${cli(c)}/codigos-varios`, b);
export const codigosVarios = (c: string) => pedir<Lote[]>("GET", `${cli(c)}/codigos-varios`, undefined, { invisible: true });
export const codigoVarios = (c: string, l: string) => pedir<LoteDetalle>("GET", `${cli(c)}/codigos-varios/${enc(l)}`, undefined, { invisible: true });
export const anularCodigoVarios = (c: string, l: string) => pedir<void>("DELETE", `${cli(c)}/codigos-varios/${enc(l)}`);
/** Bloque 7: el SHA-256 del instalador genérico que sirve este servidor (para la línea de PowerShell). */
export const huellaInstalador = (c: string) =>
  pedir<{ sha256: string; bytes: number } & Partial<Omit<InstaladorServido, "hay">>>("GET", `${cli(c)}/instalador-agente/huella`, undefined, { invisible: true });
/** v1.42: el código de 15 min de esta cuenta que aún sirve (o `null`); con un servidor anterior, 404. */
/** v1.48: con `navegador`, también uno generado en un navegador (sin el código, con `codigo_hash`). */
export const codigoAbierto = (c: string, navegador = false) =>
  pedir<CodigoAbierto | null>("GET", `${cli(c)}/codigo-abierto${navegador ? "?navegador=1" : ""}`, undefined, { invisible: true });

// v1.17: equipos preparados (instalador listo o línea de Linux, código de 24 h).
// v1.20: plantillas de copia (cifradas en el navegador; el servidor guarda bytes).
export const plantillas = (c: string) => pedir<{ id: string; cifrado: string; actualizada: string; por: string }[]>("GET", `${cli(c)}/plantillas`);
export const ponerPlantilla = (c: string, id: string, cifrado: string) => pedir<void>("PUT", `${cli(c)}/plantillas/${enc(id)}`, { cifrado });
export const borrarPlantilla = (c: string, id: string) => pedir<void>("DELETE", `${cli(c)}/plantillas/${enc(id)}`);
// Tarea 7a: el catálogo de destinos (en claro y sin secretos; un servidor anterior da 404).
export const destinosCatalogo = (c: string) => pedir<T.DestinoCatalogo[]>("GET", `${cli(c)}/destinos`, undefined, { invisible: true });
export const ponerDestino = (c: string, id: string, d: { nombre: string; tipo: T.DestinoCatalogo["tipo"]; donde?: string | null; carpeta?: string | null; atributos?: T.AtributosDestino | null }) =>
  pedir<void>("PUT", `${cli(c)}/destinos/${enc(id)}`, d);
export const borrarDestino = (c: string, id: string) => pedir<void>("DELETE", `${cli(c)}/destinos/${enc(id)}`);
// v1.52: ajustes de las etiquetas (color, plantilla por defecto y avisos). Sin nada, vuelve a lo de siempre.
export const ajustesEtiquetas = (c: string) => pedir<T.AjusteEtiqueta[]>("GET", `${cli(c)}/etiquetas`, undefined, { invisible: true });
export const ponerAjusteEtiqueta = (c: string, a: { nombre: string; color: number | null; plantilla: string | null; avisos: T.AvisosEtiqueta | null }) =>
  pedir<T.AjusteEtiqueta[]>("PUT", `${cli(c)}/etiquetas`, a);
// 0.7.26 (bloque 8): los datos comunes del cliente (colores, catálogo, plantillas), iguales en
// todas sus consolas (lib/datosComunes.ts). Solo administradores; un servidor anterior da 404.
// Plan 0.8.0, D1 y D2: sedes, categorías y orden (cualquier miembro). Se cambian con ponerDatosComunes.
export const organizacion = (c: string) => pedir<unknown>("GET", `${cli(c)}/organizacion`, undefined, { invisible: true });
// Plan 0.8.1, C4 (15d): la infraestructura del cliente (cualquier miembro la ve; la cambian administradores).
export const infraestructura = (c: string) => pedir<unknown>("GET", `${cli(c)}/infraestructura`, undefined, { invisible: true });
export const ponerInfraestructura = (c: string, b: unknown) => pedir<unknown>("PUT", `${cli(c)}/infraestructura`, b);
export const datosComunes = (c: string) => pedir<DatosComunesCliente>("GET", `${cli(c)}/datos-comunes`, undefined, { invisible: true });
export const ponerDatosComunes = (c: string, entradas: { clave: string; valor: unknown; semilla?: boolean }[]) =>
  pedir<{ entradas: EntradaOrden[] }>("POST", `${cli(c)}/datos-comunes`, { entradas }, { invisible: true });
export const datosComunesEnviados = (c: string, entradas: { clave: string; cambiado: string }[]) =>
  pedir<{ n: number }>("POST", `${cli(c)}/datos-comunes/enviadas`, { entradas }, { invisible: true });
export const traerPlantillaComun = (c: string, clave: string, cambiado: string, cifrado: string) => pedir<unknown>("POST", `${cli(c)}/datos-comunes/traer`, { clave, cambiado, cifrado });
// v1.40: observaciones y comentarios (en claro en el servidor; lib/notas.svelte.ts).
export const indiceNotas = (c: string) => pedir<{ objetos: T.IndiceNota[] }>("GET", `${cli(c)}/notas`, undefined, { invisible: true });
export const notasDe = (c: string, tipo: T.TipoNota, objeto: string) =>
  pedir<T.NotasObjeto>("GET", `${cli(c)}/notas/objeto?tipo=${enc(tipo)}&objeto=${enc(objeto)}`, undefined, { invisible: true });
export const ponerObservacion = (c: string, tipo: T.TipoNota, objeto: string, texto: string) =>
  pedir<T.ObservacionNota | null>("PUT", `${cli(c)}/notas/observacion`, { tipo, objeto, texto });
export const comentar = (c: string, tipo: T.TipoNota, objeto: string, texto: string) => pedir<T.ComentarioNota>("POST", `${cli(c)}/notas/comentarios`, { tipo, objeto, texto });
export const editarComentario = (c: string, id: string, texto: string) => pedir<T.ComentarioNota>("PATCH", `${cli(c)}/notas/comentarios/${enc(id)}`, { texto });
export const borrarComentario = (c: string, id: string) => pedir<void>("DELETE", `${cli(c)}/notas/comentarios/${enc(id)}`);
export const notasTodas = (c: string) => pedir<T.NotasExportadas>("GET", `${cli(c)}/notas/todas`);
/** v1.19: «Vincular este servidor» (el agente de la máquina del servidor se une solo). */
export const vincularLocal = (c: string) => pedir<T.Preparado>("POST", `${cli(c)}/equipo-local`);
export const preparados = (c: string) => pedir<T.Preparado[]>("GET", `${cli(c)}/emparejamientos`);
export const prepararLinux = (c: string, nombre: string, servidor: string) => pedir<T.PreparadoLinux>("POST", `${cli(c)}/instaladores`, { nombre, so: "linux", servidor });
/**
 * v1.48: un preparado con el código generado en este navegador (solo va su hash). La respuesta es
 * JSON también en Windows: la consola baja el instalador genérico y le añade la cola (lib/cola.ts).
 */
export const prepararConHash = (c: string, b: { nombre: string; so: "windows" | "linux"; servidor: string; codigo_hash: string }) =>
  pedir<T.PreparadoNavegador>("POST", `${cli(c)}/instaladores`, b);
/** v1.48: el instalador genérico del agente (sin cola). 404 `sin_instalador` si el servidor no lo tiene. */
export async function instaladorGenerico(c: string): Promise<Blob> {
  const fin = empezar();
  let res: Response;
  try {
    res = await fetch(`${cli(c)}/instalador-agente`, { credentials: "same-origin", cache: "no-store", headers: { Accept: "application/octet-stream, application/json" } });
  } catch {
    fin();
    conexionPerdida();
    throw new ApiError("red", mensajeDe("red"), 0);
  }
  try {
    conexionOk();
    if (!res.ok) {
      let d: { error?: string; mensaje?: string } & Record<string, unknown> = {};
      try {
        d = await res.json();
      } catch {
        /* sin cuerpo */
      }
      const codigo = d.error ?? (res.status === 429 ? "demasiados_intentos" : "interno");
      if (res.status === 401) alPerderSesion?.(codigo);
      throw new ApiError(codigo, d.mensaje || mensajeDe(codigo), res.status, d);
    }
    return await res.blob();
  } finally {
    fin();
  }
}
/** El instalador del agente con la cola para vincular: el archivo, su nombre y el emparejamiento (servidores anteriores a v1.48). */
export async function prepararInstalador(c: string, nombre: string, servidor: string): Promise<{ datos: Blob; archivo: string; id: string; caduca: string; reutilizado: boolean }> {
  const fin = empezar();
  let res: Response;
  try {
    res = await fetch(`${cli(c)}/instaladores`, {
      method: "POST",
      headers: { "X-Resguardo": "1", "Content-Type": "application/json", Accept: "application/octet-stream, application/json" },
      body: JSON.stringify({ nombre, so: "windows", servidor }),
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    fin();
    conexionPerdida();
    throw new ApiError("red", mensajeDe("red"), 0);
  }
  try {
    conexionOk();
    if (!res.ok) {
      let d: { error?: string; mensaje?: string } & Record<string, unknown> = {};
      try {
        d = await res.json();
      } catch {
        /* sin cuerpo */
      }
      const codigo = d.error ?? (res.status === 429 ? "demasiados_intentos" : "interno");
      if (res.status === 401) alPerderSesion?.(codigo);
      throw new ApiError(codigo, d.mensaje || mensajeDe(codigo), res.status, d);
    }
    const archivo = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "Resguardo-Agente.exe";
    return {
      datos: await res.blob(),
      archivo,
      id: res.headers.get("x-resguardo-emparejamiento") ?? "",
      caduca: res.headers.get("x-resguardo-caduca") ?? "",
      reutilizado: res.headers.get("x-resguardo-reutilizado") === "1",
    };
  } finally {
    fin();
  }
}

// ---------------------------------------------------------------------------
// Órdenes (§5)
// ---------------------------------------------------------------------------

export const enviarOrden = (c: string, e: string, o: T.NuevaOrden) => pedir<T.Orden>("POST", `${cli(c)}/equipos/${enc(e)}/ordenes`, o);
export const ordenesEquipo = (c: string, e: string, limite = 50) => pedir<T.Orden[]>("GET", `${cli(c)}/equipos/${enc(e)}/ordenes?limite=${limite}`);
export const ordenesPendientes = (c: string) => pedir<T.Orden[]>("GET", `${cli(c)}/ordenes?pendientes=1`);
/** Las últimas órdenes de todo el cliente, de la más reciente hacia atrás; `siguiente` es el cursor de la página siguiente. */
export const ordenesCliente = (c: string, f: { limite?: number; antes?: string | null; equipo?: string; estado?: string } = {}) => {
  const q = new URLSearchParams({ limite: String(f.limite ?? 50) });
  if (f.antes) q.set("antes", f.antes);
  if (f.equipo) q.set("equipo", f.equipo);
  if (f.estado) q.set("estado", f.estado);
  return pedir<{ ordenes: T.Orden[]; siguiente: string | null }>("GET", `${cli(c)}/ordenes?${q}`);
};
export const cancelarOrden = (c: string, o: string) => pedir<void>("POST", `${cli(c)}/ordenes/${enc(o)}/cancelar`);

// ---------------------------------------------------------------------------
// Configuración, informes, avisos y auditoría (§6)
// ---------------------------------------------------------------------------

export const configEquipo = (c: string, e: string) => pedir<T.ConfigCifrada>("GET", `${cli(c)}/equipos/${enc(e)}/config`);
/** 16ab: quitar de la consola un equipo sustituido (el nuevo ya recuperó su configuración). Un servidor anterior da 404. */
export const quitarSustituido = (c: string, e: string, sustituidoPor: string) => pedir<void>("POST", `${cli(c)}/equipos/${enc(e)}/sustituido`, { sustituido_por: sustituidoPor });
export const resumen = (c: string) => pedir<T.Resumen>("GET", `${cli(c)}/resumen`);
/** El último informe de cada equipo del cliente (v1.8; los equipos sin informe no salen). */
/** v1.25: lo que está en marcha ahora en los equipos del cliente (no cuenta como «cargar»). */
export const progreso = (c: string) => pedir<T.ProgresoEquipo[]>("GET", `${cli(c)}/progreso`, undefined, { invisible: true });
/** 16x (7): con `desde`, solo los que llegaron en ese segundo o después (un servidor anterior los da todos). */
export const ultimosInformes = (c: string, desde?: string) =>
  pedir<(T.Informe & { equipo: string })[]>("GET", `${cli(c)}/informes${desde ? `?desde=${encodeURIComponent(desde)}` : ""}`);
export const actualizaciones = (c: string) => sin404(pedir<T.ActualizacionesCliente>("GET", `${cli(c)}/actualizaciones`));
export const cambiarPoliticaActualizaciones = (c: string, b: { modo: T.PoliticaActualizaciones["modo"]; dias_general: number; ventana: T.VentanaMantenimiento | null }) =>
  pedir<{ politica: T.PoliticaActualizaciones }>("PUT", `${cli(c)}/actualizaciones`, b);
/** Aprueba la versión que da este servidor (todo el cliente o un equipo) y avisa a los conectados. */
/** 14f: los equipos conectados buscan ya una versión nueva (aunque este servidor no la tenga). */
export const buscarVersionesAhora = (c: string) => pedir<{ avisados: number }>("POST", `${cli(c)}/actualizaciones/buscar`);
/** 14bbb: el recordatorio de comprobar los kits. */
export const recordatorioKit = (c: string) => sin404(pedir<T.RecordatorioKit>("GET", `${cli(c)}/recordatorio-kit`, undefined, { invisible: true }));
export const cambiarRecordatorioKit = (c: string, b: T.RecordatorioKit) => pedir<T.RecordatorioKit>("PUT", `${cli(c)}/recordatorio-kit`, b);
export const actualizarAhora = (c: string, equipo?: string) => pedir<{ version: string; avisados: number }>("POST", `${cli(c)}/actualizaciones/ahora`, equipo ? { equipo } : {});
export const ponerAnillo = (c: string, e: string, anillo: "prueba" | "general") => pedir<{ anillo: string }>("PUT", `${cli(c)}/equipos/${enc(e)}/anillo`, { anillo });
export const informes = (c: string, e: string, limite = 20) => pedir<T.Informe[]>("GET", `${cli(c)}/equipos/${enc(e)}/informes?limite=${limite}`);
/** v1.26: entradas del historial por página (el servidor da como mucho 2000). */
export const HISTORIAL_POR_PAGINA = 500;
/**
 * v1.23: el historial que guarda el propio equipo (de lo más reciente a lo más
 * antiguo). Con un servidor anterior (404), vacío. v1.26: por páginas; `antes`,
 * el id de la última entrada de la página anterior. Una página con menos de
 * `limite` entradas es la última. (Un servidor anterior a v1.26 no entiende
 * `antes`: repite la primera página; quien pide más quita las repetidas.)
 */
export const historialEquipo = (c: string, e: string, o: { antes?: string; desde?: string; hasta?: string; tipo?: string[]; limite?: number } = {}) => {
  const q = new URLSearchParams({ limite: String(o.limite ?? HISTORIAL_POR_PAGINA) });
  if (o.antes) q.set("antes", o.antes);
  if (o.desde) q.set("desde", o.desde);
  if (o.hasta) q.set("hasta", o.hasta);
  if (o.tipo?.length) q.set("tipo", o.tipo.join(","));
  return pedir<T.EntradaHistorial[]>("GET", `${cli(c)}/equipos/${enc(e)}/historial?${q}`, undefined, { invisible: true }).catch((x: unknown) => {
    if (x instanceof ApiError && x.estado === 404) return [] as T.EntradaHistorial[];
    throw x;
  });
};
/**
 * Plan 0.8.0, E2: el registro de restauraciones del cliente (o de un equipo): las
 * entradas que anotan los equipos, el motivo que añadieron las personas de esta
 * consola y el ajuste del cliente. Con un servidor anterior (404), vacío.
 */
export const restauraciones = (c: string, equipo?: string) =>
  pedir<T.Restauraciones>("GET", `${cli(c)}/restauraciones${equipo ? `?equipo=${enc(equipo)}` : ""}`).catch((x: unknown) => {
    if (x instanceof ApiError && x.estado === 404) return { ajustes: { motivo_obligatorio: true }, entradas: [], notas: [] } as T.Restauraciones;
    throw x;
  });
/** El motivo (y las notas) de una restauración; `id` es `restauracion-<orden>` o el de su entrada. */
export const ponerMotivoRestauracion = (c: string, e: string, id: string, motivo: T.MotivoRestauracion, notas?: string | null) =>
  pedir<{ ok: boolean }>("PUT", `${cli(c)}/equipos/${enc(e)}/restauraciones/${enc(id)}`, { motivo, notas: notas ?? null });
/**
 * Los ajustes de las restauraciones del cliente: «Pedir siempre el motivo» y (0.8.1, H1)
 * «Recuperar en el equipo». Desde la 0.8.1 son datos comunes (el servidor los apunta «por
 * enviar»: después, `sincronizar` o `repartirConClave` los mandan a los equipos).
 */
export const ponerAjustesRestauraciones = (c: string, cambios: { motivo_obligatorio?: boolean; recuperar?: { activo: boolean; max_mb: number } }) =>
  pedir<T.Restauraciones["ajustes"]>("PUT", `${cli(c)}/restauraciones/ajustes`, cambios);
/**
 * Plan 0.8.0, E3 (14k): las pruebas funcionales del cliente, su política y su plazo. Con
 * un servidor anterior (404), `null` (la consola no ofrece registrarlas).
 */
export const pruebasFuncionales = (c: string) =>
  pedir<TP.PruebasFuncionales>("GET", `${cli(c)}/pruebas-funcionales`, undefined, { invisible: true }).catch((x: unknown) => {
    if (x instanceof ApiError && x.estado === 404) return null;
    throw x;
  });
export const registrarPruebaFuncional = (c: string, p: TP.EntradaPruebaFuncional) =>
  pedir<TP.PruebasFuncionales & { id: string }>("POST", `${cli(c)}/pruebas-funcionales`, p);
export const cambiarPruebaFuncional = (c: string, id: string, p: TP.EntradaPruebaFuncional) =>
  pedir<TP.PruebasFuncionales & { id: string }>("PUT", `${cli(c)}/pruebas-funcionales/${enc(id)}`, p);
export const borrarPruebaFuncional = (c: string, id: string) => pedir<TP.PruebasFuncionales>("DELETE", `${cli(c)}/pruebas-funcionales/${enc(id)}`);
export const ponerPoliticaPruebas = (c: string, p: TP.PoliticaPruebas) => pedir<TP.PruebasFuncionales>("PUT", `${cli(c)}/pruebas-funcionales/ajustes`, p);
/** Un adjunto (PDF, PNG o JPG, ≤ 2 MB), en base64. */
export const anadirAdjuntoPrueba = (c: string, id: string, nombre: string, datos: string) =>
  pedir<TP.PruebasFuncionales>("POST", `${cli(c)}/pruebas-funcionales/${enc(id)}/adjuntos`, { nombre, datos });
export const borrarAdjuntoPrueba = (c: string, id: string, n: number) => pedir<TP.PruebasFuncionales>("DELETE", `${cli(c)}/pruebas-funcionales/${enc(id)}/adjuntos/${n}`);
/** Se descarga (el servidor lo manda siempre como adjunto). */
export const urlAdjuntoPrueba = (c: string, id: string, n: number) => `${cli(c)}/pruebas-funcionales/${enc(id)}/adjuntos/${n}`;
export const avisos = (c: string, abiertos = true) => pedir<T.Aviso[]>("GET", `${cli(c)}/avisos${abiertos ? "?abiertos=1" : ""}`);
export const marcarVisto = (c: string, a: string) => pedir<void>("POST", `${cli(c)}/avisos/${enc(a)}/visto`);
export const auditoria = (c: string, desde?: number, limite = 100) =>
  pedir<T.EntradaAuditoria[]>("GET", `${cli(c)}/auditoria?${desde !== undefined ? `desde=${desde}&` : ""}limite=${limite}`);
/** La actividad de la más reciente hacia atrás (n < antes; sin antes, desde la última). */
export const auditoriaReciente = (c: string, antes?: number, limite = 100) =>
  pedir<T.EntradaAuditoria[]>("GET", `${cli(c)}/auditoria?orden=desc&${antes !== undefined ? `antes=${antes}&` : ""}limite=${limite}`);
export const verificarAuditoria = (c: string) => pedir<T.VerificacionAuditoria>("GET", `${cli(c)}/auditoria/verificar`);

// ---------------------------------------------------------------------------
// Notificaciones (§13, v1.29). Con un servidor anterior (404), null: la consola no las ofrece.
// ---------------------------------------------------------------------------

const o404 = <R>(p: Promise<R>) =>
  p.catch((x: unknown) => {
    if (x instanceof ApiError && x.estado === 404) return null;
    throw x;
  });

/** Dónde vive un canal: el servidor (su propietario) o un cliente (sus propietarios). */
export type AmbitoNotif = { servidor: true } | { cliente: string };
const baseNotif = (a: AmbitoNotif) => ("cliente" in a ? `${cli(a.cliente)}/notificaciones` : "/api/servidor/notificaciones");

export const notifServidor = () => o404(pedir<T.AjustesNotif>("GET", "/api/servidor/notificaciones", undefined, { invisible: true }));
export const cambiarNotifServidor = (b: { url_consola?: string; max_por_hora?: number; hora_resumen?: string; dia_semanal?: number }) =>
  pedir<T.AjustesNotif>("PUT", "/api/servidor/notificaciones", b);
export const notifCliente = (c: string) => o404(pedir<T.NotifCliente>("GET", `${cli(c)}/notificaciones`, undefined, { invisible: true }));
export const crearCanal = (a: AmbitoNotif, b: T.CambioCanal) => pedir<T.CanalNotif>("POST", `${baseNotif(a)}/canales`, b);
export const cambiarCanal = (a: AmbitoNotif, k: string, b: T.CambioCanal) => pedir<T.CanalNotif>("PATCH", `${baseNotif(a)}/canales/${enc(k)}`, b);
export const borrarCanal = (a: AmbitoNotif, k: string) => pedir<void>("DELETE", `${baseNotif(a)}/canales/${enc(k)}`);
/** «Enviar prueba»: al momento; el correo, a quien la pide. */
export const probarCanal = (a: AmbitoNotif, k: string) => pedir<{ ok: boolean; mensaje: string }>("POST", `${baseNotif(a)}/canales/${enc(k)}/prueba`);
/** Los últimos 100 envíos (del servidor entero, o de un cliente). */
export const registroNotif = (a: AmbitoNotif) => pedir<T.EnvioNotif[]>("GET", `${baseNotif(a)}/registro`, undefined, { invisible: true });
export const personasNotif = (c: string) => o404(pedir<T.PersonaNotif[]>("GET", `${cli(c)}/notificaciones/personas`, undefined, { invisible: true }));
/** `etiquetas` (v1.52): sin el campo, el servidor conserva las que hubiera. */
export const ponerPrefsNotif = (c: string, cuenta: string, b: { inmediatos: T.Severidad[]; resumen: boolean; etiquetas?: T.PrefEtiqueta[] }) =>
  pedir<T.PrefsNotif>("PUT", `${cli(c)}/notificaciones/personas/${enc(cuenta)}`, b);
export const misNotif = () => o404(pedir<T.MisNotif>("GET", "/api/cuenta/notificaciones", undefined, { invisible: true }));
export const cambiarMisNotif = (b: { silencio?: T.Silencio | null; resumen_diario?: boolean; resumen_semanal?: boolean }) =>
  pedir<T.MisNotif>("PUT", "/api/cuenta/notificaciones", b);

// ---------------------------------------------------------------------------
// Sesiones interactivas (§7)
// ---------------------------------------------------------------------------

export const enviarASesion = (c: string, s: string, cifrado: string) => pedir<{ n: number }>("POST", `${cli(c)}/sesiones/${enc(s)}/mensajes`, { cifrado });
export const cerrarSesion = (c: string, s: string) => pedir<void>("DELETE", `${cli(c)}/sesiones/${enc(s)}`);

/**
 * Escucha una sesión con espera larga: cada petición espera hasta 25 s a que
 * haya mensajes nuevos. Llama a `alRecibir` con los del equipo, en orden, y
 * sigue hasta que se aborta `signal`. Tras un error de red espera un poco
 * (1, 2, 4… hasta 15 s) y vuelve a intentarlo.
 */
export async function escucharSesion(
  c: string,
  s: string,
  alRecibir: (m: T.MensajeSesion) => void,
  signal: AbortSignal,
  alError?: (e: ApiError) => void,
): Promise<void> {
  let desde = 0;
  let espera = 1000;
  while (!signal.aborted) {
    try {
      const nuevos = await pedir<T.MensajeSesion[]>("GET", `${cli(c)}/sesiones/${enc(s)}/mensajes?desde=${desde}`, undefined, { signal, invisible: true });
      espera = 1000;
      // El servidor devuelve los de n > desde (n empieza en 1).
      for (const m of nuevos ?? []) {
        desde = Math.max(desde, m.n);
        if (m.de === "equipo") alRecibir(m);
      }
    } catch (e) {
      if (signal.aborted) return;
      if (e instanceof ApiError) {
        // La sesión ya no existe (caducó o se cerró): no tiene sentido insistir.
        if (e.estado === 404 || e.estado === 401 || e.estado === 403) {
          alError?.(e);
          return;
        }
        alError?.(e);
      }
      await new Promise((r) => setTimeout(r, espera));
      espera = Math.min(espera * 2, 15_000);
    }
  }
}

// ---------------------------------------------------------------------------
// Relé de descargas (§9)
// ---------------------------------------------------------------------------

export const relevo = (c: string, r: string) => pedir<T.Relevo>("GET", `${cli(c)}/relevos/${enc(r)}`);
export const borrarRelevo = (c: string, r: string) => pedir<void>("DELETE", `${cli(c)}/relevos/${enc(r)}`);

export async function trozoRelevo(c: string, r: string, n: number, signal?: AbortSignal): Promise<Uint8Array> {
  let res: Response;
  try {
    res = await fetch(`${cli(c)}/relevos/${enc(r)}/trozos/${n}`, { credentials: "same-origin", cache: "no-store", signal });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError("red", mensajeDe("red"), 0);
  }
  if (!res.ok) {
    let d: { error?: string; mensaje?: string } = {};
    try {
      d = await res.json();
    } catch {
      /* binario o vacío */
    }
    throw new ApiError(d.error ?? "interno", d.mensaje || mensajeDe(d.error ?? "interno"), res.status);
  }
  return new Uint8Array(await res.arrayBuffer());
}

// ---------------------------------------------------------------------------
// Informe ejecutivo (plan 0.8.0, G1): programa, regla, PDF y prestador
// ---------------------------------------------------------------------------

export const informeEjecutivo = (c: string) => pedir<T.InformeEjecutivo>("GET", `${cli(c)}/informe-ejecutivo`);
export const cambiarInformeEjecutivo = (c: string, b: Partial<Pick<T.ProgramaInforme, "activo" | "periodo" | "dia_semana" | "destinatarios" | "logo">>) =>
  pedir<T.ProgramaInforme>("PUT", `${cli(c)}/informe-ejecutivo`, b);
/** La regla 3-2-1-1-0 que acaba de calcular esta consola (solo ids y estados), para el informe programado. */
export const ponerReglaInforme = (c: string, copias: { equipo: string; copia: string; partes: T.EstadoParteInforme[] }[]) =>
  pedir<void>("PUT", `${cli(c)}/informe-ejecutivo/regla`, { copias }, { invisible: true });
export const enviarInformeEjecutivo = (c: string, b: { periodo: T.PeriodoInforme; cual: "anterior" | "actual" }) =>
  pedir<{ enviados: number }>("POST", `${cli(c)}/informe-ejecutivo/enviar`, b);
export const prestadorInformes = () => pedir<T.PrestadorInforme>("GET", "/api/servidor/informes");
export const cambiarPrestadorInformes = (b: { nombre?: string; logo?: string; quitar_logo?: boolean }) => pedir<T.PrestadorInforme>("PUT", "/api/servidor/informes", b);

/** «Descargar el informe»: el PDF y el nombre que propone el servidor. */
export async function pdfInforme(c: string, periodo: T.PeriodoInforme, cual: "anterior" | "actual"): Promise<{ datos: Blob; archivo: string }> {
  const fin = empezar();
  let res: Response;
  try {
    res = await fetch(`${cli(c)}/informe-ejecutivo/pdf?${new URLSearchParams({ periodo, cual })}`, {
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/pdf, application/json" },
    });
  } catch {
    fin();
    conexionPerdida();
    throw new ApiError("red", mensajeDe("red"), 0);
  }
  try {
    conexionOk();
    if (!res.ok) {
      let d: { error?: string; mensaje?: string } & Record<string, unknown> = {};
      try {
        d = await res.json();
      } catch {
        /* sin cuerpo */
      }
      const codigo = d.error ?? (res.status === 429 ? "demasiados_intentos" : "interno");
      if (res.status === 401) alPerderSesion?.(codigo);
      throw new ApiError(codigo, d.mensaje || mensajeDe(codigo), res.status, d);
    }
    const archivo = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "informe.pdf";
    return { datos: await res.blob(), archivo };
  } finally {
    fin();
  }
}
