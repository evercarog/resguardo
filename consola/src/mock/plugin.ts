// Servidor simulado dentro de Vite (`npm run dev:mock`). Sigue el contrato de
// docs/api-servidor.md: cookies HttpOnly, X-Resguardo en lo que cambia algo,
// errores { error, mensaje }, espera larga en las sesiones y relé binario.
//
// Atajos del simulador (no existen en el servidor real):
//   POST /api/__mock/reiniciar           vuelve a sembrar los datos
//   POST /api/__mock/reiniciar?vacio=1   servidor sin cuentas (primer arranque)
//   El TOTP acepta cualquier código de 6 cifras.
import type { Plugin } from "vite";
import type { IncomingMessage, ServerResponse } from "node:http";
import { randomUUID, randomBytes } from "node:crypto";
import { ed25519, x25519 } from "@noble/curves/ed25519.js";
import { createHash } from "node:crypto";
import { aB64 } from "../lib/cripto/bytes";
import { cabeceraPaquete } from "../lib/cripto/paquete";
import { sasV2, sasV3 } from "../lib/cripto/claves";
import { ABRE_SESION, esDestructiva, NIVEL, SOLO_ADMIN_ROL } from "../lib/cripto/ordenes";
import type * as T from "../lib/tipos";
import type { DatosComunesCliente, FilaComun } from "../lib/datosComunes";
import { auditar, DEMO, estado, ID, sembrar, sembrarRestauraciones, verificarCadena, type EmparejamientoMock, type EquipoMock, type OrdenMock } from "./estado";
import { historialMock } from "./historial";
import { retencionesMock } from "./retencion";
import { progresoDe } from "./progreso";
import { rutasNotificaciones } from "./notificaciones";
import { rutasInforme } from "./informe";
import { importarNotas, rutasNotas, sembrarNotas } from "./notas";
import { reiniciarPruebas, rutasPruebas } from "./pruebas";
import { errorDondeCatalogo, errorSubcarpeta } from "../lib/destinos";
import { bytesInfra, datosInfra, INFRA_VACIA, infraValida, leerInfra, MAX_BYTES_INFRA, type Infraestructura } from "../lib/infra";
import { cerrarSesion, configInicial, esperando, guardarConfig, mensajeDeConsola, procesarOrden, revisarEsperas } from "./agente";

class HttpError extends Error {
  constructor(
    readonly estado: number,
    readonly codigo: string,
    mensaje: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(mensaje);
  }
}
const err = (estadoH: number, codigo: string, mensaje: string, extra = {}) => new HttpError(estadoH, codigo, mensaje, extra);

type Ctx = {
  req: IncomingMessage;
  res: ServerResponse;
  metodo: string;
  url: URL;
  cuerpo: Record<string, unknown>;
  crudo: Buffer;
  token: string | null;
  setCookie: (v: string) => void;
};

const RANGO: Record<T.Rol, number> = { lectura: 0, tecnico: 1, administrador: 2, propietario: 3 };

function sesionDe(ctx: Ctx, completa = true) {
  const s = ctx.token ? estado.sesiones.get(ctx.token) : undefined;
  if (!s) throw err(401, "sin_sesion", "Tu sesión terminó. Vuelve a entrar.");
  if (completa && !s.completa) throw err(401, "necesita_totp", "Falta el código de verificación.");
  return estado.cuentas.find((c) => c.id === s.cuenta)!;
}

function rolEn(cuentaId: string, cliente: string): T.Rol | null {
  // 15nn: un cliente archivado no lo abre nadie (como si no existiera).
  if (estado.clientes.find((x) => x.id === cliente)?.archivado) return null;
  return estado.miembros.get(cliente)?.find((m) => m.cuenta === cuentaId)?.rol ?? null;
}

/** «Clientes del servidor» (v1.34; 15nn con `archivado`): solo cifras. */
function clienteDelServidor(c: (typeof estado.clientes)[number], cuenta: string): T.ClienteDelServidor {
  const miembros = estado.miembros.get(c.id) ?? [];
  const eqs = estado.equipos.filter((e) => e.cliente === c.id);
  const sinLimite: T.Cuotas = { equipos: null, historial: null, relevo_mb_mes: null, ordenes_min: null };
  return {
    id: c.id,
    nombre: c.nombre,
    creado: c.creado ?? new Date(Date.now() - 200 * 86_400_000).toISOString(),
    personas: miembros.length,
    propietarios: miembros.filter((m) => m.rol === "propietario").length,
    soy_miembro: miembros.some((m) => m.cuenta === cuenta),
    equipos: eqs.length,
    equipos_confirmados: eqs.filter((e) => e.confirmado).length,
    equipos_conectados: eqs.filter((e) => e.conectado).length,
    historial: eqs.length * 120,
    ordenes_30d: estado.ordenes.filter((o) => eqs.some((e) => e.id === o.equipo)).length,
    ultima_actividad: eqs.map((e) => e.ultimo_contacto).filter((x): x is string => !!x).sort().at(-1) ?? null,
    bytes: 180_000 + eqs.length * 2_400_000,
    relevo_mes_bytes: 0,
    cuotas: sinLimite,
    efectivas: sinLimite,
    archivado: c.archivado ?? null,
  };
}

function miembro(ctx: Ctx, cliente: string, minimo: T.Rol = "lectura") {
  const cuenta = sesionDe(ctx);
  const c = estado.clientes.find((x) => x.id === cliente);
  if (!c) throw err(404, "no_existe", "Ese cliente no existe.");
  const rol = rolEn(cuenta.id, cliente);
  if (!rol) throw err(404, "no_existe", "Ese cliente no existe.");
  if (RANGO[rol] < RANGO[minimo]) throw err(403, "prohibido", "Tu papel en este cliente no permite hacer esto.");
  return { cuenta, cliente: c, rol };
}

function equipoDe(cliente: string, id: string): EquipoMock {
  const e = estado.equipos.find((x) => x.id === id && x.cliente === cliente);
  if (!e) throw err(404, "no_existe", "Ese equipo no existe.");
  return e;
}

/** Lo que ve la consola de un equipo (sin las llaves privadas del simulador). */
function publico(e: EquipoMock): T.Equipo {
  return {
    id: e.id,
    nombre: e.nombre,
    so: e.so,
    version_agente: e.version_agente,
    box_pub: e.box_pub,
    sign_pub: e.sign_pub,
    sal_equipo: e.sal_equipo,
    etiqueta: e.etiqueta,
    rol: e.rol,
    modo: e.modo,
    confirmado: e.confirmado,
    conectado: e.conectado,
    ultimo_contacto: e.ultimo_contacto,
    estado_servicio: e.estado_servicio,
    siguiente_seq: e.siguiente_seq,
    resumen: e.resumen,
    etiquetas: e.etiquetas ?? [],
  };
}

const ordenPublica = (o: OrdenMock): T.Orden => ({
  id: o.id,
  tipo: o.tipo,
  seq: o.seq,
  emitida: o.emitida,
  emitida_por: o.emitida_por,
  not_before: o.not_before,
  caduca: o.caduca,
  estado: o.estado,
  mensaje: o.mensaje,
  detalle: o.detalle,
  firma_agente: o.firma_agente,
  actualizada: o.actualizada,
  equipo: o.equipo,
});

function cuentaPublica(c: (typeof estado.cuentas)[number]): T.Cuenta {
  return {
    id: c.id,
    correo: c.correo,
    nombre: c.nombre,
    superusuario: c.superusuario,
    clientes: estado.clientes.filter((x) => rolEn(c.id, x.id)).map((x) => ({ id: x.id, nombre: x.nombre, rol: rolEn(c.id, x.id)! })),
  };
}

function nuevaSesion(ctx: Ctx, cuenta: string, completa: boolean) {
  const token = randomBytes(24).toString("base64url");
  estado.sesiones.set(token, { cuenta, completa });
  ctx.setCookie(`resguardo_sesion=${token}; HttpOnly; SameSite=Strict; Path=/`);
  return token;
}

const totpDe = (correo: string) => {
  const secreto = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
  return { secreto, uri: `otpauth://totp/Resguardo:${encodeURIComponent(correo)}?secret=${secreto}&issuer=Resguardo` };
};

const codigosRecuperacion = () => Array.from({ length: 10 }, () => `${randomBytes(2).toString("hex")}-${randomBytes(2).toString("hex")}`);

// ---------------------------------------------------------------------------
// Rutas
// ---------------------------------------------------------------------------

type Ruta = [string, RegExp, (ctx: Ctx, m: string[]) => unknown | Promise<unknown>];
const C = "/api/clientes/([^/]+)";
/** v1.23: «Copia de la consola» simulada (solo el propietario del servidor). */
const respaldoMock: T.RespaldoConsola = {
  activo: false,
  clave_puesta: null,
  sal: null,
  conservar: 7,
  hora: "03:30",
  carpeta: "/var/lib/resguardo-server/respaldos",
  ultima: null,
  proxima: null,
  copias: [],
  identidad: "",
};
function respaldoDe(ctx: Ctx): T.RespaldoConsola {
  if (!sesionDe(ctx).superusuario) throw err(403, "prohibido", "Solo quien administra el servidor.");
  const manana = new Date(Date.now() + 86_400_000);
  const [h, m] = respaldoMock.hora.split(":").map(Number);
  manana.setHours(h, m, 0, 0);
  return { ...respaldoMock, identidad: estado.servidor.identidad, proxima: respaldoMock.activo ? manana.toISOString() : null };
}

/** Actualización automática de los agentes (docs/actualizaciones.md), simulada. */
const publicacionMock: T.PublicacionAgente = {
  version: "0.7.25",
  fecha: new Date(Date.now() - 86_400_000).toISOString(),
  notas: "Arreglos de las copias externas.",
  completa: true,
  archivos: [
    { plataforma: "windows-x86_64", nombre: "Resguardo-Agente_0.7.25_x64-setup.exe", tamano: 24_500_000, sha256: "a".repeat(64), presente: true },
    { plataforma: "linux-x86_64", nombre: "resguardo-agente-x86_64-linux-musl.tar.gz", tamano: 31_200_000, sha256: "b".repeat(64), presente: true },
  ],
};
// 14f y 14dd: bajarlas de GitHub y el instalador del agente, simulados.
// MOCK_SIN_INSTALADOR=1: el servidor arranca sin el instalador del agente («Ponerlo ahora»).
let instaladorMock = process.env.MOCK_SIN_INSTALADOR !== "1";
let instaladorVersionMock: string | null = null;
const githubMock: NonNullable<T.PublicacionServidor["github"]> = {
  ajustes: { activo: true, horas: 6 },
  ultima: { cuando: Math.floor(Date.now() / 1000) - 2 * 3600, resultado: "al_dia", version: "0.7.25", mensaje: "Al día: la última versión firmada es la 0.7.25.", instalador: null },
  buscando: false,
  automatica: true,
};
let buscandoHasta = 0;
const estadoPublicacion = (): T.PublicacionServidor => {
  if (githubMock.buscando && Date.now() > buscandoHasta) {
    githubMock.buscando = false;
    githubMock.ultima = { cuando: Math.floor(Date.now() / 1000), resultado: "al_dia", version: publicacionMock.version, mensaje: `Al día: la última versión firmada es la ${publicacionMock.version}.`, instalador: null };
  }
  return {
    sin_llave: false,
    llaves: ["C57E2BA1129956D5"],
    vigente: publicacionMock,
    guardadas: [publicacionMock],
    version_servidor: "0.1.0 (simulado)",
    github: { ...githubMock },
    instalador: { hay: instaladorMock, de_datos: true, version: instaladorVersionMock, origen: instaladorVersionMock ? "publicacion" : "desconocida", ultima: publicacionMock.version },
  };
};
const recordatoriosMock = new Map<string, T.RecordatorioKit>();
const politicasMock = new Map<string, T.PoliticaActualizaciones>();
const anillosMock = new Map<string, "prueba" | "general">();
const politicaDe = (c: string): T.PoliticaActualizaciones => politicasMock.get(c) ?? { modo: "auto", dias_general: 2, ventana: null, aprobada: null, retenidas: [] };

const rutas: Ruta[] = [
  // Plan 0.8.0, E2: el registro de restauraciones (como el servidor: entradas de los equipos, motivos y ajuste).
  [
    "GET",
    new RegExp(`^${C}/restauraciones$`),
    (ctx, [c]) => {
      miembro(ctx, c);
      sembrarRestauraciones(c);
      const eq = ctx.url.searchParams.get("equipo");
      const ids = estado.equipos.filter((e) => e.cliente === c && (!eq || e.id === eq)).map((e) => e.id);
      return {
        ajustes: ajustesRestauraciones(c),
        entradas: estado.restauraciones.filter((r) => r.cliente === c && ids.includes(r.equipo)).map(({ cliente: _c, ...r }) => r),
        notas: estado.notasRest.filter((n) => n.cliente === c && ids.includes(n.equipo)).map(({ cliente: _c, ...n }) => n),
      } satisfies T.Restauraciones;
    },
  ],
  [
    "PUT",
    new RegExp(`^${C}/restauraciones/ajustes$`),
    (ctx, [c]) => {
      miembro(ctx, c, "administrador");
      // 0.8.1: los dos son opcionales; sin poner nada, el motivo es obligatorio y «Recuperar en el equipo», no.
      const b = ctx.cuerpo as { motivo_obligatorio?: boolean; recuperar?: { activo?: boolean; max_mb?: number } };
      if (typeof b.motivo_obligatorio === "boolean") estado.ajustesRest.set(c, b.motivo_obligatorio);
      if (b.recuperar) {
        estado.recuperarRest.set(c, { activo: !!b.recuperar.activo, max_mb: b.recuperar.max_mb ?? 1024 });
        // Como si el dato común llegara a los equipos que lo admiten.
        for (const e of estado.equipos.filter((x) => x.cliente === c && x.resumen?.admite?.includes("recuperar_en_equipo")))
          e.resumen!.recuperar = { ...(e.resumen!.recuperar ?? { copias: {} }), cliente: !!b.recuperar.activo, max_mb: b.recuperar.max_mb ?? 1024 };
      }
      return { ...ajustesRestauraciones(c), actualizada: new Date().toISOString(), por: sesionDe(ctx).nombre };
    },
  ],
  [
    "PUT",
    new RegExp(`^${C}/equipos/([^/]+)/restauraciones/([^/]+)$`),
    (ctx, [c, e, id]) => {
      miembro(ctx, c, "tecnico");
      equipoDe(c, e);
      const b = ctx.cuerpo as { motivo?: string; notas?: string | null };
      if (!/^restauracion-[A-Za-z0-9-]{1,50}$/.test(id)) throw err(422, "datos", "Restauración no válida.");
      if (!["borrado", "dano", "prueba", "otro"].includes(b.motivo ?? "")) throw err(422, "datos", "Motivo no válido.");
      estado.notasRest = estado.notasRest.filter((n) => !(n.cliente === c && n.equipo === e && n.id === id));
      estado.notasRest.push({ cliente: c, equipo: e, id, motivo: b.motivo as T.MotivoRestauracion, notas: b.notas?.trim() || null, por: sesionDe(ctx).nombre, actualizada: new Date().toISOString() });
      return { ok: true };
    },
  ],
  [
    "GET",
    /^\/api\/servidor\/publicacion$/,
    (ctx) => {
      if (!sesionDe(ctx).superusuario) throw err(403, "prohibido", "Solo quien administra el servidor.");
      return estadoPublicacion();
    },
  ],
  [
    "PUT",
    /^\/api\/servidor\/publicacion\/github$/,
    (ctx) => {
      if (!sesionDe(ctx).superusuario) throw err(403, "prohibido", "Solo quien administra el servidor.");
      const b = ctx.cuerpo as { activo?: boolean; horas?: number };
      const horas = b.horas ?? 6;
      if (!(horas >= 1 && horas <= 168)) throw err(422, "datos", "Cada 1 a 168 horas.");
      githubMock.ajustes = { activo: b.activo !== false, horas };
      return estadoPublicacion();
    },
  ],
  [
    "POST",
    /^\/api\/servidor\/publicacion\/github\/ahora$/,
    (ctx) => {
      if (!sesionDe(ctx).superusuario) throw err(403, "prohibido", "Solo quien administra el servidor.");
      if (githubMock.buscando) throw err(409, "conflicto", "Ya está buscando en GitHub.");
      githubMock.buscando = true;
      buscandoHasta = Date.now() + 3000;
      return estadoPublicacion();
    },
  ],
  [
    "POST",
    /^\/api\/servidor\/instalador-agente$/,
    (ctx) => {
      if (!sesionDe(ctx).superusuario) throw err(403, "prohibido", "Solo quien administra el servidor.");
      instaladorMock = true;
      instaladorVersionMock = publicacionMock.version;
      return { version: publicacionMock.version, puesto: true };
    },
  ],
  [
    "POST",
    new RegExp(`^${C}/actualizaciones/buscar$`),
    (ctx, [c]) => {
      miembro(ctx, c, "tecnico");
      return { avisados: estado.equipos.filter((e) => e.cliente === c && e.conectado).length };
    },
  ],
  [
    "GET",
    new RegExp(`^${C}/recordatorio-kit$`),
    (ctx, [c]) => {
      miembro(ctx, c);
      return recordatoriosMock.get(c) ?? { activo: true, meses: 6 };
    },
  ],
  [
    "PUT",
    new RegExp(`^${C}/recordatorio-kit$`),
    (ctx, [c]) => {
      miembro(ctx, c, "administrador");
      const b = ctx.cuerpo as Partial<T.RecordatorioKit>;
      const r = { activo: b.activo !== false, meses: Number(b.meses ?? 6) };
      if (!(r.meses >= 1 && r.meses <= 36)) throw err(422, "datos", "Cada 1 a 36 meses.");
      recordatoriosMock.set(c, r);
      return r;
    },
  ],
  [
    "GET",
    new RegExp(`^${C}/actualizaciones$`),
    (ctx, [c]) => {
      miembro(ctx, c);
      const equipos = Object.fromEntries(estado.equipos.filter((e) => e.cliente === c).map((e) => [e.id, { anillo: anillosMock.get(e.id) ?? "general", aprobada: null }]));
      return { sin_llave: false, disponible: publicacionMock, politica: politicaDe(c), equipos } satisfies T.ActualizacionesCliente;
    },
  ],
  [
    "PUT",
    new RegExp(`^${C}/actualizaciones$`),
    (ctx, [c]) => {
      miembro(ctx, c, "administrador");
      const b = ctx.cuerpo as { modo?: T.PoliticaActualizaciones["modo"]; dias_general?: number; ventana?: T.VentanaMantenimiento | null };
      if (!b.modo || !["auto", "manual", "pausada"].includes(b.modo)) throw err(422, "datos", "Modo no válido (auto, manual o pausada).");
      const politica = { ...politicaDe(c), modo: b.modo, dias_general: b.dias_general ?? 2, ventana: b.ventana ?? null };
      politicasMock.set(c, politica);
      return { politica };
    },
  ],
  [
    "POST",
    new RegExp(`^${C}/actualizaciones/ahora$`),
    (ctx, [c]) => {
      miembro(ctx, c, "administrador");
      const p = politicaDe(c);
      politicasMock.set(c, { ...p, aprobada: publicacionMock.version, retenidas: p.retenidas.filter((v) => v !== publicacionMock.version) });
      return { version: publicacionMock.version, avisados: estado.equipos.filter((e) => e.cliente === c && e.conectado).length };
    },
  ],
  [
    "PUT",
    new RegExp(`^${C}/equipos/([^/]+)/anillo$`),
    (ctx, [c, e]) => {
      miembro(ctx, c, "administrador");
      equipoDe(c, e);
      const a = (ctx.cuerpo as { anillo?: string }).anillo;
      if (a !== "prueba" && a !== "general") throw err(422, "datos", "Anillo no válido (prueba o general).");
      anillosMock.set(e, a);
      return { anillo: a };
    },
  ],
  ["GET", /^\/api\/servidor$/, () => ({ version: "0.1.0 (simulado)", nombre: "Resguardo Server", identidad: estado.servidor.identidad, huella_ca: HUELLA_CA, inicializado: estado.servidor.inicializado, instalador_agente: instaladorMock, agente_local: true, codigo_navegador: true, max_descarga: 2 * 1024 * 1024 * 1024, sesion: { recordar_dias: plazosMock.recordar_dias, inactividad_horas: plazosMock.inactividad_horas } })],

  ["GET", /^\/api\/servidor\/respaldo$/, (ctx) => respaldoDe(ctx)],
  [
    "PUT",
    /^\/api\/servidor\/respaldo$/,
    (ctx) => {
      respaldoDe(ctx);
      const b = ctx.cuerpo as { activo?: boolean; publica?: string; sal?: string; conservar?: number; hora?: string };
      if (!!b.publica !== !!b.sal) throw err(422, "datos", "La clave pública y su sal van juntas.");
      if (b.publica) Object.assign(respaldoMock, { clave_puesta: new Date().toISOString(), sal: b.sal });
      if (b.conservar !== undefined) respaldoMock.conservar = b.conservar;
      if (b.hora) respaldoMock.hora = b.hora;
      if (b.activo !== undefined) respaldoMock.activo = b.activo;
      if (respaldoMock.activo && !respaldoMock.clave_puesta) throw err(422, "datos", "Primero pon la clave de respaldo de la consola.");
      return respaldoDe(ctx);
    },
  ],
  [
    "POST",
    /^\/api\/servidor\/respaldo\/ahora$/,
    (ctx) => {
      respaldoDe(ctx);
      if (!respaldoMock.clave_puesta) throw err(422, "datos", "Falta poner la clave de respaldo de la consola.");
      const ahora = new Date();
      const archivo = `consola-${ahora.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15)}-000.resguardo-consola`;
      const bytes = 3_400_000 + Math.round(Math.random() * 200_000);
      respaldoMock.copias = [{ archivo, bytes }, ...respaldoMock.copias].slice(0, respaldoMock.conservar);
      respaldoMock.ultima = { cuando: ahora.toISOString(), ok: true, mensaje: "Copia de la consola hecha (3.3 MB).", archivo, bytes, motivo: "manual" };
      return respaldoDe(ctx);
    },
  ],
  [
    "POST",
    /^\/api\/inicio$/,
    (ctx) => {
      if (estado.servidor.inicializado) throw err(409, "conflicto", "Este servidor ya tiene cuentas.");
      const b = ctx.cuerpo as { codigo_arranque?: string; correo?: string; nombre?: string; contrasena?: string };
      if (b.codigo_arranque?.trim() !== DEMO.codigoArranque) throw err(422, "datos", "El código de primer arranque no coincide con el del registro del servidor.");
      if (!b.correo?.includes("@") || !b.nombre?.trim() || (b.contrasena?.length ?? 0) < 12) throw err(422, "datos", "Revisa el correo, el nombre y que la contraseña tenga al menos 12 caracteres.");
      const cuenta = { id: randomUUID(), correo: b.correo, nombre: b.nombre.trim(), contrasena: b.contrasena!, superusuario: true, totp: false, recuperacion: [] };
      estado.cuentas.push(cuenta);
      estado.servidor.inicializado = true;
      nuevaSesion(ctx, cuenta.id, false);
      return { totp: totpDe(cuenta.correo) };
    },
  ],

  [
    "POST",
    /^\/api\/sesion$/,
    (ctx) => {
      const b = ctx.cuerpo as { correo?: string; contrasena?: string };
      const cuenta = estado.cuentas.find((c) => c.correo.toLowerCase() === String(b.correo ?? "").toLowerCase());
      if (!cuenta || cuenta.contrasena !== b.contrasena) throw err(401, "sin_sesion", "El correo o la contraseña no son correctos.");
      nuevaSesion(ctx, cuenta.id, false);
      // v1.27: con la verificación restablecida, hace falta el código que dio el propietario.
      const r = cuenta.restablecida;
      if (r) return { necesita: "restablecimiento", restablecida: { cuando: r.cuando, por: r.por }, caducado: r.caduca <= Date.now() };
      return cuenta.totp ? { necesita: "totp", passkeys: passkeysDe(cuenta.id).length } : { necesita: "alta_totp", totp: totpDe(cuenta.correo) };
    },
  ],
  // 16h: «Este equipo no llega a esa consola» (de esta consola, por cliente).
  ["GET", /^\/api\/clientes\/([^/]+)\/no-llega$/, (_ctx, [c]) => noLlegaMock.get(c) ?? {}],
  [
    "PUT",
    /^\/api\/clientes\/([^/]+)\/no-llega$/,
    (ctx, [c]) => {
      sesionDe(ctx);
      const b = ctx.cuerpo as { equipo?: string; consola?: string; motivo?: string | null; quitar?: boolean };
      if (!b.equipo || !b.consola || !estado.equipos.some((e) => e.id === b.equipo && e.cliente === c)) throw err(422, "datos", "Equipo o consola no válidos.");
      if ((b.motivo ?? "").length > 200) throw err(422, "datos", "El motivo es demasiado largo (hasta 200).");
      const m = noLlegaMock.get(c) ?? {};
      const de = { ...(m[b.equipo] ?? {}) };
      if (b.quitar) delete de[b.consola];
      else de[b.consola] = { motivo: b.motivo?.trim() || null, por: sesionDe(ctx).nombre, cuando: new Date().toISOString() };
      if (Object.keys(de).length) m[b.equipo] = de;
      else delete m[b.equipo];
      noLlegaMock.set(c, m);
      return m;
    },
  ],
  // 16k: las sesiones de la cuenta (la actual y dos de ejemplo) y sus plazos.
  ["GET", /^\/api\/cuenta\/sesiones$/, (ctx) => ({ sesiones: sesionesMockDe(sesionDe(ctx).id, ctx.token ?? ""), puede_cerrar: true, puede_desde: null })],
  [
    "POST",
    /^\/api\/cuenta\/sesiones\/cerrar$/,
    (ctx) => {
      const cuenta = sesionDe(ctx);
      const b = ctx.cuerpo as { ids?: string[]; otras?: boolean; contrasena?: string; codigo?: string };
      if (b.contrasena !== cuenta.contrasena || !/^\d{6}$/.test(String(b.codigo ?? ""))) throw err(401, "credenciales", "La contraseña o el código no son correctos.");
      const otras = sesionesMockDe(cuenta.id, ctx.token ?? "").filter((s) => !s.actual && (b.otras || (b.ids ?? []).includes(s.id)));
      for (const s of otras) sesionesCerradasMock.add(s.id);
      return { cerradas: otras.length };
    },
  ],
  [
    "POST",
    /^\/api\/servidor\/cuentas\/([^/]+)\/sesiones\/cerrar$/,
    (ctx, [otra]) => {
      const yo = sesionDe(ctx);
      const b = ctx.cuerpo as { contrasena?: string; codigo?: string };
      if (!yo.superusuario) throw err(403, "prohibido", "Solo el propietario del servidor.");
      if (b.contrasena !== yo.contrasena || !/^\d{6}$/.test(String(b.codigo ?? ""))) throw err(401, "credenciales", "La contraseña o el código no son correctos.");
      let n = 0;
      for (const [t, s] of estado.sesiones) {
        if (s.cuenta === otra) {
          estado.sesiones.delete(t);
          n++;
        }
      }
      return { cerradas: n };
    },
  ],
  ["GET", /^\/api\/servidor\/sesiones$/, () => ({ plazos: plazosMock, predeterminados: { inactividad_horas: 8, maximo_horas: 24, recordar_dias: 14 } })],
  [
    "PUT",
    /^\/api\/servidor\/sesiones$/,
    (ctx) => {
      const b = ctx.cuerpo as typeof plazosMock;
      const inactividad_horas = Math.min(24, Math.max(1, Math.round(Number(b.inactividad_horas) || 8)));
      plazosMock = { inactividad_horas, maximo_horas: Math.min(168, Math.max(inactividad_horas, Math.round(Number(b.maximo_horas) || 24))), recordar_dias: Math.min(30, Math.max(0, Math.round(Number(b.recordar_dias) || 0))) };
      return { plazos: plazosMock };
    },
  ],
  // 0.8.1 (H3): llaves de acceso. El simulador no comprueba firmas (eso lo prueba el servidor
  // con un autenticador simulado): guarda lo que llega y deja entrar con cualquier respuesta.
  ["GET", /^\/api\/cuenta\/passkeys$/, (ctx) => ({ passkeys: passkeysDe(sesionDe(ctx).id), max: 10 })],
  [
    "POST",
    /^\/api\/cuenta\/passkeys\/opciones$/,
    (ctx) => {
      const cuenta = sesionDe(ctx);
      const b = ctx.cuerpo as { contrasena?: string; codigo?: string };
      if (b.contrasena !== cuenta.contrasena) throw err(401, "credenciales", "La contraseña o el código no son correctos.");
      if (!/^\d{6}$/.test(String(b.codigo ?? ""))) throw err(401, "credenciales", "La contraseña o el código no son correctos.");
      const host = String(ctx.req.headers.host ?? "localhost").split(":")[0];
      if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) throw err(422, "datos", "Las llaves de acceso no funcionan si entras por una IP: entra por el nombre de la consola.");
      const b64u = (x: Buffer) => x.toString("base64url");
      return {
        challenge: b64u(randomBytes(32)),
        rp: { id: host, name: "Resguardo Server" },
        user: { id: b64u(Buffer.from(cuenta.id)), name: cuenta.correo, displayName: cuenta.nombre },
        pubKeyCredParams: [-7, -8, -257].map((alg) => ({ type: "public-key", alg })),
        excludeCredentials: [],
        authenticatorSelection: { residentKey: "discouraged", userVerification: "preferred" },
        attestation: "none",
        timeout: 300_000,
      };
    },
  ],
  [
    "POST",
    /^\/api\/cuenta\/passkeys$/,
    (ctx) => {
      const cuenta = sesionDe(ctx);
      const b = ctx.cuerpo as { nombre?: string };
      const lista = passkeysDe(cuenta.id);
      lista.push({ ref: randomUUID().slice(0, 16), nombre: String(b.nombre ?? "Llave"), creada: new Date().toISOString(), usada: null, dominio: String(ctx.req.headers.host ?? "localhost").split(":")[0] });
      return { passkeys: lista, max: 10 };
    },
  ],
  [
    "DELETE",
    /^\/api\/cuenta\/passkeys\/([^/]+)$/,
    (ctx, [ref]) => {
      const cuenta = sesionDe(ctx);
      const b = ctx.cuerpo as { contrasena?: string; codigo?: string };
      if (b.contrasena !== cuenta.contrasena || !/^\d{6}$/.test(String(b.codigo ?? ""))) throw err(401, "credenciales", "La contraseña o el código no son correctos.");
      passkeysMock.set(cuenta.id, passkeysDe(cuenta.id).filter((p) => p.ref !== ref));
      return { passkeys: passkeysDe(cuenta.id), max: 10 };
    },
  ],


  [
    "POST",
    /^\/api\/sesion\/restablecimiento$/,
    (ctx) => {
      const s = ctx.token ? estado.sesiones.get(ctx.token) : undefined;
      if (!s) throw err(401, "sin_sesion", "Vuelve a escribir tu correo y tu contraseña.");
      const cuenta = estado.cuentas.find((c) => c.id === s.cuenta)!;
      const r = cuenta.restablecida;
      if (!r) throw err(422, "datos", "Esta cuenta no tiene ningún restablecimiento pendiente: vuelve a entrar.");
      if (r.caduca <= Date.now()) throw err(410, "caducado", "El código caducó (dura 24 horas): pide al propietario que la restablezca otra vez.");
      const limpio = (x: string) => x.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      if (limpio(String((ctx.cuerpo as { codigo?: string }).codigo ?? "")) !== limpio(r.codigo)) throw err(401, "codigo", "El código no es correcto.");
      r.sesion = ctx.token ?? undefined;
      return { necesita: "alta_totp", totp: totpDe(cuenta.correo), restablecida: { cuando: r.cuando, por: r.por } };
    },
  ],

  [
    "POST",
    /^\/api\/sesion\/totp$/,
    (ctx) => {
      const s = ctx.token ? estado.sesiones.get(ctx.token) : undefined;
      if (!s) throw err(401, "sin_sesion", "Vuelve a escribir tu correo y tu contraseña.");
      const cuenta = estado.cuentas.find((c) => c.id === s.cuenta)!;
      const restablecida = cuenta.restablecida;
      if (restablecida && restablecida.sesion !== ctx.token) throw err(403, "restablecimiento", "Falta el código que te dio el propietario: vuelve a entrar.");
      const b = ctx.cuerpo as { codigo?: string; recuperacion?: string };
      if (b.recuperacion !== undefined) {
        const i = cuenta.recuperacion.indexOf(b.recuperacion.trim().toLowerCase());
        if (i < 0) throw err(401, "necesita_totp", "Ese código de recuperación no vale o ya se usó.");
        cuenta.recuperacion.splice(i, 1);
      } else if (!/^\d{6}$/.test(String(b.codigo ?? "").replace(/\s/g, ""))) {
        throw err(401, "necesita_totp", "El código no es correcto. Mira el que muestra ahora tu aplicación.");
      }
      s.completa = true;
      if (!cuenta.totp) {
        cuenta.totp = true;
        cuenta.recuperacion = codigosRecuperacion();
        cuenta.restablecida = undefined;
        return { cuenta: cuentaPublica(cuenta), codigos_recuperacion: cuenta.recuperacion, ...(restablecida ? { restablecida: { cuando: restablecida.cuando, por: restablecida.por } } : {}) };
      }
      return { cuenta: cuentaPublica(cuenta) };
    },
  ],

  [
    "DELETE",
    /^\/api\/sesion$/,
    (ctx) => {
      if (ctx.token) estado.sesiones.delete(ctx.token);
      ctx.setCookie("resguardo_sesion=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
      return undefined;
    },
  ],

  ["GET", /^\/api\/cuenta$/, (ctx) => cuentaPublica(sesionDe(ctx))],
  [
    "PATCH",
    /^\/api\/cuenta$/,
    (ctx) => {
      const cuenta = sesionDe(ctx);
      const nombre = String((ctx.cuerpo as { nombre?: string }).nombre ?? "").trim();
      if (!nombre || nombre.length > 80) throw err(422, "datos", "Escribe un nombre (hasta 80 caracteres).");
      cuenta.nombre = nombre;
      return cuentaPublica(cuenta);
    },
  ],
  [
    "POST",
    /^\/api\/cuenta\/totp$/,
    (ctx) => {
      const cuenta = sesionDe(ctx);
      const b = ctx.cuerpo as { contrasena?: string; codigo?: string };
      if (b.contrasena !== cuenta.contrasena) throw err(401, "sin_sesion", "La contraseña no es correcta.");
      if (!/^\d{6}$/.test(String(b.codigo ?? ""))) throw err(401, "necesita_totp", "El código no es correcto.");
      return { totp: totpDe(cuenta.correo), caduca: new Date(Date.now() + 15 * 60_000).toISOString() };
    },
  ],
  [
    "POST",
    /^\/api\/cuenta\/totp\/confirmar$/,
    (ctx) => {
      const cuenta = sesionDe(ctx);
      if (!/^\d{6}$/.test(String((ctx.cuerpo as { codigo?: string }).codigo ?? ""))) throw err(401, "necesita_totp", "El código no es correcto.");
      for (const [t, x] of estado.sesiones) if (x.cuenta === cuenta.id && t !== ctx.token) estado.sesiones.delete(t);
      return { cuenta: cuentaPublica(cuenta) };
    },
  ],
  [
    "POST",
    /^\/api\/cuenta\/recuperacion$/,
    (ctx) => {
      const cuenta = sesionDe(ctx);
      const b = ctx.cuerpo as { contrasena?: string; codigo?: string };
      if (b.contrasena !== cuenta.contrasena) throw err(401, "sin_sesion", "La contraseña no es correcta.");
      if (!/^\d{6}$/.test(String(b.codigo ?? ""))) throw err(401, "necesita_totp", "El código no es correcto.");
      cuenta.recuperacion = codigosRecuperacion();
      return { codigos_recuperacion: cuenta.recuperacion };
    },
  ],

  [
    "PUT",
    /^\/api\/cuenta\/contrasena$/,
    (ctx) => {
      const cuenta = sesionDe(ctx);
      const b = ctx.cuerpo as { actual?: string; nueva?: string };
      if (b.actual !== cuenta.contrasena) throw err(422, "datos", "La contraseña actual no es correcta.");
      if ((b.nueva?.length ?? 0) < 12) throw err(422, "datos", "La contraseña nueva necesita al menos 12 caracteres.");
      cuenta.contrasena = b.nueva!;
      for (const [t, s] of estado.sesiones) if (s.cuenta === cuenta.id && t !== ctx.token) estado.sesiones.delete(t);
      return undefined;
    },
  ],

  // --- Todos los clientes (v1.38): solo los clientes de los que la cuenta es miembro ---
  [
    "GET",
    /^\/api\/panel$/,
    (ctx) => {
      const cuenta = sesionDe(ctx);
      const suyos = estado.clientes.filter((c) => rolEn(cuenta.id, c.id)).sort((a, b) => a.nombre.localeCompare(b.nombre));
      return {
        generado: new Date().toISOString(),
        omitidos: 0,
        clientes: suyos.map((c) => ({
          id: c.id,
          nombre: c.nombre,
          rol: rolEn(cuenta.id, c.id),
          marca: marcaJson(c.id),
          equipos: estado.equipos.filter((e) => e.cliente === c.id).map(publico),
          avisos_abiertos: estado.avisos.filter((a) => a.cliente === c.id && a.abierto).length,
          pendientes: estado.ordenes.filter((o) => o.cliente === c.id && o.estado === "pendiente" && o.not_before && Date.parse(o.not_before) > Date.now()).length,
          // 16q: resumidos y con tope, como el servidor (api/panel.rs, `resumir_informe`).
          ...informesDelPanel(c.id),
          organizacion: organizacionDe(c.id),
          // 0.8.2 (A4): la infraestructura anotada (para el mapa de todos los clientes).
          infra: infraDe(c.id).servidores.length ? infraDe(c.id) : null,
        })),
        progreso: suyos.flatMap((c) => progresoDe(c.id).map((p) => ({ ...p, cliente: c.id }))),
      };
    },
  ],
  // Plan 0.8.0, D4 (14xx): avisos, órdenes con espera y restauraciones de todos los clientes de la cuenta.
  [
    "GET",
    /^\/api\/panel\/(avisos|ordenes|restauraciones)$/,
    (ctx, [que]) => {
      const cuenta = sesionDe(ctx);
      const suyos = estado.clientes.filter((c) => rolEn(cuenta.id, c.id)).sort((a, b) => a.nombre.localeCompare(b.nombre));
      const datos = (c: string) => {
        if (que === "avisos")
          return estado.avisos
            .filter((a) => a.cliente === c && a.abierto)
            .sort((a, b) => Date.parse(b.creado) - Date.parse(a.creado))
            .map(({ cliente: _c, abierto: _a, ...a }) => a);
        if (que === "ordenes")
          return estado.ordenes.filter((o) => o.cliente === c && o.estado === "pendiente" && o.not_before && Date.parse(o.not_before) > Date.now()).map(ordenPublica);
        sembrarRestauraciones(c);
        return {
          ajustes: ajustesRestauraciones(c),
          entradas: estado.restauraciones.filter((r) => r.cliente === c).map(({ cliente: _c, ...r }) => r),
          notas: estado.notasRest.filter((n) => n.cliente === c).map(({ cliente: _c, ...n }) => n),
        };
      };
      return { generado: new Date().toISOString(), omitidos: 0, clientes: suyos.map((c) => ({ id: c.id, nombre: c.nombre, rol: rolEn(cuenta.id, c.id), datos: datos(c.id) })) };
    },
  ],
  [
    "GET",
    /^\/api\/panel\/progreso$/,
    (ctx) => {
      const cuenta = sesionDe(ctx);
      return estado.clientes.filter((c) => rolEn(cuenta.id, c.id)).flatMap((c) => progresoDe(c.id).map((p) => ({ ...p, cliente: c.id })));
    },
  ],

  // --- Clientes -------------------------------------------------------------
  [
    "GET",
    /^\/api\/clientes$/,
    (ctx) => {
      const cuenta = sesionDe(ctx);
      return estado.clientes
        .filter((c) => rolEn(cuenta.id, c.id))
        .map((c) => ({ id: c.id, nombre: c.nombre, rol: rolEn(cuenta.id, c.id), equipos: estado.equipos.filter((e) => e.cliente === c.id).length, avisos: estado.avisos.filter((a) => a.cliente === c.id && a.abierto).length, marca: marcaJson(c.id) }));
    },
  ],
  [
    "POST",
    /^\/api\/clientes$/,
    (ctx) => {
      const cuenta = sesionDe(ctx);
      if (!cuenta.superusuario) throw err(403, "prohibido", "Solo quien administra el servidor puede crear clientes.");
      const b = ctx.cuerpo as { nombre?: string; espera_min_horas?: number };
      const horas = Number(b.espera_min_horas);
      if (!b.nombre?.trim() || !(horas >= 1 && horas <= 168)) throw err(422, "datos", "Pon un nombre y una espera entre 1 y 168 horas.");
      const c = { id: randomUUID(), nombre: b.nombre.trim(), sal_cliente: aB64(randomBytes(16)), espera_min_horas: horas, rol: "propietario" as T.Rol };
      estado.clientes.push(c);
      estado.miembros.set(c.id, [{ cuenta: cuenta.id, rol: "propietario" }]);
      auditar(c.id, cuenta.id, "cliente.crear", c.nombre, { espera_min_horas: horas });
      return { id: c.id, nombre: c.nombre, sal_cliente: c.sal_cliente };
    },
  ],
  // 15nn: «Clientes del servidor», borrar, archivar y recuperar (como crates/servidor/src/api/servidor_clientes.rs).
  [
    "GET",
    /^\/api\/servidor\/clientes$/,
    (ctx) => {
      const cuenta = sesionDe(ctx);
      if (!cuenta.superusuario) throw err(403, "prohibido", "Solo quien administra el servidor.");
      const sinLimite: T.Cuotas = { equipos: null, historial: null, relevo_mb_mes: null, ordenes_min: null };
      return {
        publico: false,
        mes: new Date().toISOString().slice(0, 7),
        predeterminadas: sinLimite,
        de_fabrica: { equipos: 0, historial: 20_000, relevo_mb_mes: 0, ordenes_min: 300 },
        clientes: [...estado.clientes].sort((a, b) => a.nombre.localeCompare(b.nombre)).map((c) => clienteDelServidor(c, cuenta.id)),
      } satisfies T.ClientesDelServidor;
    },
  ],
  [
    "POST",
    /^\/api\/servidor\/clientes$/,
    (ctx) => {
      const cuenta = sesionDe(ctx);
      if (!cuenta.superusuario) throw err(403, "prohibido", "Solo quien administra el servidor.");
      const b = ctx.cuerpo as { nombre?: string; espera_min_horas?: number };
      const nombre = b.nombre?.trim() ?? "";
      if (!nombre || nombre.length > 80) throw err(422, "datos", "Escribe un nombre (hasta 80 caracteres).");
      const c = { id: randomUUID(), nombre, sal_cliente: aB64(randomBytes(16)), espera_min_horas: Number(b.espera_min_horas ?? 24), rol: "propietario" as T.Rol, creado: new Date().toISOString() };
      estado.clientes.push(c);
      estado.miembros.set(c.id, []);
      const token = randomBytes(24).toString("base64url");
      const caduca = Date.now() + 7 * 86_400_000;
      estado.invitaciones.set(token, { cliente: c.id, rol: "propietario", caduca });
      return { id: c.id, nombre: c.nombre, invitacion: { enlace: `/invitacion#${token}`, caduca: new Date(caduca).toISOString() } };
    },
  ],
  [
    "DELETE",
    /^\/api\/servidor\/clientes\/([^/]+)$/,
    (ctx, [c]) => {
      if (!sesionDe(ctx).superusuario) throw err(403, "prohibido", "Solo quien administra el servidor.");
      const cl = estado.clientes.find((x) => x.id === c);
      if (!cl) throw err(404, "no_existe", "Ese cliente no existe.");
      if (String((ctx.cuerpo as { nombre?: string }).nombre ?? "").trim() !== cl.nombre.trim())
        throw err(422, "datos", "El nombre no coincide: escribe el nombre del cliente tal cual para confirmar.");
      const n = estado.equipos.filter((e) => e.cliente === c).length;
      if (n) throw err(409, "conflicto", `Tiene ${n} ${n === 1 ? "equipo" : "equipos"} (también cuentan los sin confirmar): quítalos antes, o archívalo.`);
      estado.clientes = estado.clientes.filter((x) => x.id !== c);
      estado.miembros.delete(c);
      for (const [t, i] of estado.invitaciones) if (i.cliente === c) estado.invitaciones.delete(t);
      estado.auditoria.delete(c);
      return undefined;
    },
  ],
  [
    "POST",
    /^\/api\/servidor\/clientes\/([^/]+)\/(archivar|recuperar)$/,
    (ctx, [c, que]) => {
      const cuenta = sesionDe(ctx);
      if (!cuenta.superusuario) throw err(403, "prohibido", "Solo quien administra el servidor.");
      const cl = estado.clientes.find((x) => x.id === c);
      if (!cl) throw err(404, "no_existe", "Ese cliente no existe.");
      if (que === "archivar" && !cl.archivado) {
        cl.archivado = new Date().toISOString();
        auditar(c, cuenta.id, "archivar_cliente", c);
      } else if (que === "recuperar" && cl.archivado) {
        cl.archivado = null;
        auditar(c, cuenta.id, "recuperar_cliente", c);
      }
      return { archivado: cl.archivado ?? null };
    },
  ],
  [
    "GET",
    new RegExp(`^${C}$`),
    (ctx, [c]) => {
      const { cliente, rol } = miembro(ctx, c);
      return { id: cliente.id, nombre: cliente.nombre, sal_cliente: cliente.sal_cliente, espera_min_horas: cliente.espera_min_horas, rol, marca: marcaJson(c), aprobar_en_equipo: aprobarMock.get(c) ?? { activa: true } };
    },
  ],
  // 14a: «Aprobar en el equipo», como crates/servidor/src/api/aprobar_equipo.rs.
  [
    "PUT",
    new RegExp(`^${C}/aprobar-en-equipo$`),
    (ctx, [c]) => {
      const { cuenta } = miembro(ctx, c, "propietario");
      const activa = (ctx.cuerpo as { activa?: unknown }).activa === true;
      const o = { activa, actualizada: new Date().toISOString(), por: cuenta.nombre };
      aprobarMock.set(c, o);
      auditar(c, cuenta.id, "aprobar_en_equipo", c, { activa });
      return o;
    },
  ],
  // v1.32: marca del cliente (logo PNG y acento), como crates/servidor/src/api/marca.rs.
  ["GET", new RegExp(`^${C}/marca$`), (ctx, [c]) => (miembro(ctx, c), marcaJson(c))],
  [
    "PUT",
    new RegExp(`^${C}/marca$`),
    (ctx, [c]) => {
      const { cuenta } = miembro(ctx, c, "administrador");
      const b = ctx.cuerpo as { acento?: string | null; logo?: string; quitar_logo?: boolean };
      if (b.acento != null && !ACENTOS_MARCA.includes(b.acento)) throw err(422, "datos", "Ese color no está entre los de la consola.");
      const m = marcasMock.get(c) ?? {};
      let logo = "igual";
      if (b.quitar_logo) (m.logo = undefined), (logo = "quitado");
      else if (typeof b.logo === "string") {
        const png = Buffer.from(b.logo, "base64");
        if (png.length > 200 * 1024) throw err(422, "datos", "El logo pesa demasiado: como mucho 200 KB.");
        if (png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" || png.subarray(12, 16).toString() !== "IHDR") throw err(422, "datos", "El logo tiene que ser una imagen PNG.");
        m.logo = png;
        m.huella = createHash("sha256").update(png).digest("hex").slice(0, 16);
        logo = "puesto";
      }
      m.acento = b.acento ?? null;
      m.actualizada = new Date().toISOString();
      m.por = cuenta.nombre;
      marcasMock.set(c, m);
      auditar(c, cuenta.id, "cambiar_marca", c, { acento: m.acento, logo });
      return marcaJson(c);
    },
  ],
  [
    "GET",
    new RegExp(`^${C}/marca/logo$`),
    (ctx, [c]) => {
      miembro(ctx, c);
      const png = marcasMock.get(c)?.logo;
      if (!png) throw err(404, "no_existe", "Este cliente no tiene logo.");
      ctx.res.setHeader("Content-Type", "image/png");
      ctx.res.setHeader("Cache-Control", "private, max-age=86400");
      ctx.res.end(png);
      return SIN_CUERPO;
    },
  ],
  [
    "PATCH",
    new RegExp(`^${C}$`),
    (ctx, [c]) => {
      const { cliente, cuenta, rol } = miembro(ctx, c, "propietario");
      const nombre = String((ctx.cuerpo as { nombre?: string }).nombre ?? "").trim();
      if (!nombre) throw err(422, "datos", "El nombre no puede quedar vacío.");
      auditar(c, cuenta.id, "cliente.renombrar", nombre, { antes: cliente.nombre });
      cliente.nombre = nombre;
      return { ...cliente, rol };
    },
  ],
  [
    "GET",
    new RegExp(`^${C}/miembros$`),
    (ctx, [c]) => {
      miembro(ctx, c, "propietario");
      return (estado.miembros.get(c) ?? []).map((m) => {
        const x = estado.cuentas.find((k) => k.id === m.cuenta)!;
        return { cuenta: x.id, correo: x.correo, nombre: x.nombre, rol: m.rol };
      });
    },
  ],
  [
    "PUT",
    new RegExp(`^${C}/miembros/([^/]+)$`),
    (ctx, [c, cuentaId]) => {
      const { cuenta } = miembro(ctx, c, "propietario");
      const lista = estado.miembros.get(c) ?? [];
      const m = lista.find((x) => x.cuenta === cuentaId);
      if (!m) throw err(404, "no_existe", "Esa persona ya no es miembro.");
      const rol = (ctx.cuerpo as { rol?: T.Rol }).rol!;
      if (!(rol in RANGO)) throw err(422, "datos", "Ese papel no existe.");
      if (m.rol === "propietario" && rol !== "propietario" && lista.filter((x) => x.rol === "propietario").length === 1) throw err(409, "conflicto", "El cliente tiene que tener al menos una persona propietaria.");
      m.rol = rol;
      auditar(c, cuenta.id, "miembro.rol", estado.cuentas.find((k) => k.id === cuentaId)?.correo ?? cuentaId, { rol });
      return undefined;
    },
  ],
  [
    // v1.27: restablecer la verificación en dos pasos de otro (como el servidor: permisos, código de quien lo hace, fuera sesiones).
    "POST",
    new RegExp(`^${C}/miembros/([^/]+)/restablecer-totp$`),
    (ctx, [c, cuentaId]) => {
      const { cuenta: yo, rol } = miembro(ctx, c);
      if (!yo.superusuario && rol !== "propietario") throw err(403, "prohibido", "Tu papel en este cliente no permite hacer esto.");
      if (cuentaId === yo.id) throw err(422, "datos", "La tuya se cambia en «Mi cuenta» (o, sin el móvil, con un código de recuperación).");
      const otro = estado.cuentas.find((k) => k.id === cuentaId);
      if (!otro || !rolEn(cuentaId, c)) throw err(404, "no_existe", "No existe.");
      if (otro.superusuario) throw err(403, "prohibido", "La del propietario del servidor no se puede restablecer desde la consola.");
      const suyos = estado.clientes.filter((x) => rolEn(cuentaId, x.id));
      if (!yo.superusuario && suyos.some((x) => rolEn(cuentaId, x.id) === "propietario"))
        throw err(403, "prohibido", "Es propietario: solo el propietario del servidor puede restablecer su verificación en dos pasos.");
      if (!yo.superusuario && suyos.some((x) => rolEn(yo.id, x.id) !== "propietario"))
        throw err(403, "prohibido", "También está en clientes de los que no eres propietario: pídeselo al propietario del servidor.");
      if (!/^\d{6}$/.test(String((ctx.cuerpo as { codigo?: string }).codigo ?? ""))) throw err(401, "codigo", "El código de tu autenticador no es correcto.");
      const letras = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      const crudo = Array.from(randomBytes(16), (x) => letras[x % 32]).join("");
      const codigo = crudo.match(/.{4}/g)!.join("-");
      const caduca = Date.now() + 24 * 3600_000;
      otro.totp = false;
      otro.recuperacion = [];
      otro.restablecida = { codigo, caduca, cuando: new Date().toISOString(), por: yo.nombre };
      for (const [t, x] of estado.sesiones) if (x.cuenta === otro.id) estado.sesiones.delete(t);
      auditar(c, yo.id, "restablecer_totp", otro.correo, { correo: otro.correo, nombre: otro.nombre });
      return { codigo, caduca: new Date(caduca).toISOString() };
    },
  ],
  [
    "DELETE",
    new RegExp(`^${C}/miembros/([^/]+)$`),
    (ctx, [c, cuentaId]) => {
      const { cuenta } = miembro(ctx, c, "propietario");
      const lista = estado.miembros.get(c) ?? [];
      const m = lista.find((x) => x.cuenta === cuentaId);
      if (m?.rol === "propietario" && lista.filter((x) => x.rol === "propietario").length === 1) throw err(409, "conflicto", "No puedes quitar a la única persona propietaria.");
      estado.miembros.set(
        c,
        lista.filter((x) => x.cuenta !== cuentaId),
      );
      auditar(c, cuenta.id, "miembro.quitar", estado.cuentas.find((k) => k.id === cuentaId)?.correo ?? cuentaId);
      return undefined;
    },
  ],
  [
    "POST",
    new RegExp(`^${C}/invitaciones$`),
    (ctx, [c]) => {
      const { cuenta } = miembro(ctx, c, "propietario");
      const rol = (ctx.cuerpo as { rol?: T.Rol }).rol ?? "lectura";
      const token = randomBytes(24).toString("base64url");
      const caduca = Date.now() + 7 * 86_400_000;
      estado.invitaciones.set(token, { cliente: c, rol, caduca });
      auditar(c, cuenta.id, "miembro.invitar", rol);
      return { enlace: `/invitacion#${token}`, caduca: new Date(caduca).toISOString() };
    },
  ],
  [
    "POST",
    /^\/api\/invitaciones\/aceptar$/,
    (ctx) => {
      const b = ctx.cuerpo as { token?: string; correo?: string; nombre?: string; contrasena?: string };
      const inv = estado.invitaciones.get(String(b.token));
      if (!inv || inv.caduca < Date.now()) throw err(404, "no_existe", "La invitación no vale o ya caducó. Pide otra.");
      const actual = ctx.token ? estado.sesiones.get(ctx.token) : undefined;
      let cuentaId: string;
      let respuesta: unknown = {};
      if (actual?.completa) {
        cuentaId = actual.cuenta;
      } else {
        if (!b.correo?.includes("@") || !b.nombre?.trim() || (b.contrasena?.length ?? 0) < 12) throw err(422, "datos", "Escribe tu correo, tu nombre y una contraseña de al menos 12 caracteres.");
        if (estado.cuentas.some((x) => x.correo === b.correo)) throw err(409, "conflicto", "Ya hay una cuenta con ese correo: entra con ella y vuelve a abrir el enlace.");
        const cuenta = { id: randomUUID(), correo: b.correo, nombre: b.nombre.trim(), contrasena: b.contrasena!, superusuario: false, totp: false, recuperacion: [] };
        estado.cuentas.push(cuenta);
        cuentaId = cuenta.id;
        nuevaSesion(ctx, cuenta.id, false);
        respuesta = { necesita: "alta_totp", totp: totpDe(cuenta.correo) };
      }
      const lista = estado.miembros.get(inv.cliente) ?? [];
      if (!lista.some((m) => m.cuenta === cuentaId)) lista.push({ cuenta: cuentaId, rol: inv.rol });
      estado.miembros.set(inv.cliente, lista);
      estado.invitaciones.delete(String(b.token));
      auditar(inv.cliente, cuentaId, "miembro.aceptar", estado.cuentas.find((k) => k.id === cuentaId)?.correo ?? "");
      return respuesta;
    },
  ],

  // --- Equipos y emparejamiento ---------------------------------------------
  [
    "GET",
    new RegExp(`^${C}/equipos$`),
    (ctx, [c]) => {
      miembro(ctx, c);
      return estado.equipos.filter((e) => e.cliente === c).map(publico);
    },
  ],
  [
    "GET",
    new RegExp(`^${C}/equipos/([^/]+)$`),
    (ctx, [c, e]) => {
      miembro(ctx, c);
      const eq = equipoDe(c, e);
      return { ...publico(eq), ultimo_informe: eq.informes[0] ?? null };
    },
  ],
  [
    "PATCH",
    new RegExp(`^${C}/equipos/([^/]+)$`),
    (ctx, [c, e]) => {
      const { cuenta } = miembro(ctx, c, "administrador");
      const eq = equipoDe(c, e);
      const nombre = String((ctx.cuerpo as { nombre?: string }).nombre ?? "").trim();
      if (!nombre) throw err(422, "datos", "El nombre no puede quedar vacío.");
      auditar(c, cuenta.id, "equipo.renombrar", nombre, { antes: eq.nombre });
      eq.nombre = nombre;
      return publico(eq);
    },
  ],
  [
    // v1.18: etiquetas libres (técnico o más), limpias como en el servidor.
    "PUT",
    new RegExp(`^${C}/equipos/([^/]+)/etiquetas$`),
    (ctx, [c, e]) => {
      const { cuenta } = miembro(ctx, c, "tecnico");
      const eq = equipoDe(c, e);
      const xs = (ctx.cuerpo as { etiquetas?: unknown }).etiquetas;
      if (!Array.isArray(xs) || xs.length > 50) throw err(422, "datos", "Etiquetas no válidas.");
      const out: string[] = [];
      for (const x of xs) {
        const t = String(x).split(/\s+/).filter(Boolean).join(" ");
        if (!t) continue;
        if ([...t].length > 32 || /[\u0000-\u001f,]/.test(t)) throw err(422, "datos", `Etiqueta no válida: «${t.slice(0, 40)}» (hasta 32 caracteres, sin comas).`);
        if (!out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
      }
      if (out.length > 10) throw err(422, "datos", "Como mucho 10 etiquetas por equipo.");
      eq.etiquetas = out;
      auditar(c, cuenta.id, "etiquetas_equipo", eq.nombre, { etiquetas: out });
      return { ...publico(eq), ultimo_informe: eq.informes[0] ?? null };
    },
  ],
  [
    // 16ab: quitar de la consola un equipo sustituido (como el servidor: sin contacto y con
    // `recuperar_configuracion` hecha en el nuevo). Solo lo borra aquí.
    "POST",
    new RegExp(`^${C}/equipos/([^/]+)/sustituido$`),
    (ctx, [c, e]) => {
      const { cuenta } = miembro(ctx, c, "administrador");
      const viejo = equipoDe(c, e);
      const nuevoId = String((ctx.cuerpo as { sustituido_por?: string } | undefined)?.sustituido_por ?? "");
      if (viejo.conectado) throw err(409, "conflicto", "Ese equipo está conectado: no se ha sustituido.");
      const nuevo = equipoDe(c, nuevoId);
      if (!estado.ordenes.some((o) => o.equipo === nuevo.id && o.tipo === "recuperar_configuracion" && o.estado === "hecha"))
        throw err(409, "conflicto", "El otro equipo aún no ha recuperado su configuración: hazlo antes de quitarlo.");
      estado.equipos.splice(estado.equipos.indexOf(viejo), 1);
      auditar(c, cuenta.id, "quitar_equipo_sustituido", viejo.nombre, { sustituido_por: nuevo.id });
      return undefined;
    },
  ],
  [
    "POST",
    new RegExp(`^${C}/equipos/([^/]+)/atencion$`),
    (ctx, [c, e]) => {
      miembro(ctx, c);
      equipoDe(c, e);
      return undefined;
    },
  ],
  [
    "POST",
    new RegExp(`^${C}/emparejamientos$`),
    (ctx, [c]) => {
      const { cuenta } = miembro(ctx, c, "administrador");
      // v1.48: el código lo generó el navegador: solo llega su hash y no se devuelve código.
      const hash = hashDelCuerpo(ctx.cuerpo);
      if (hash) {
        if (estado.emparejamientos.some((x) => x.codigo_hash === hash)) throw err(409, "codigo_repetido", "Ese código ya existe. Genera otro.");
        const p: EmparejamientoMock = { id: randomUUID(), cliente: c, codigo: "", codigo_hash: hash, caduca: new Date(Date.now() + 15 * 60_000).toISOString(), estado: "abierto", creado: Date.now(), por: cuenta.id };
        estado.emparejamientos.push(p);
        auditar(c, cuenta.id, "emparejamiento.abrir", null);
        unirSolo(p, "ALMACEN-BODEGA", "Windows 11 Pro", 6000);
        return { id: p.id, caduca: p.caduca, reutilizado: false, codigo_navegador: true };
      }
      // v1.42: el abierto de esta cuenta (más de 2 min por delante), en vez de otro.
      const ya = codigoDe(c, cuenta.id);
      if (ya && ya.codigo && ya.estado === "abierto" && Date.parse(ya.caduca) > Date.now() + 120_000) return { id: ya.id, codigo: ya.codigo, caduca: ya.caduca, reutilizado: true };
      const letras = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      const crudo = Array.from(randomBytes(10), (b) => letras[b % letras.length]).join("");
      const p: EmparejamientoMock = { id: randomUUID(), cliente: c, codigo: `${crudo.slice(0, 4)}-${crudo.slice(4, 8)}-${crudo.slice(8)}`, caduca: new Date(Date.now() + 15 * 60_000).toISOString(), estado: "abierto", creado: Date.now(), por: cuenta.id };
      estado.emparejamientos.push(p);
      auditar(c, cuenta.id, "emparejamiento.abrir", null);
      // El «equipo» se une solo a los 6 s, como si alguien escribiera el código en el instalador.
      unirSolo(p, "ALMACEN-BODEGA", "Windows 11 Pro", 6000);
      return { id: p.id, codigo: p.codigo, caduca: p.caduca, reutilizado: false };
    },
  ],
  [
    // v1.42: los que se unieron y se quedaron a medias (unidos sin confirmar).
    "GET",
    new RegExp(`^${C}/a-medias$`),
    (ctx, [c]) => {
      miembro(ctx, c, "administrador");
      return estado.emparejamientos
        .filter((p) => p.cliente === c && p.estado === "unido" && p.equipo && Date.parse(p.caduca) > Date.now())
        .map((p) => ({ id: p.id, estado: p.estado, caduca: p.caduca, creado: new Date(p.creado).toISOString(), nombre: p.nombre ?? p.equipo!.nombre, equipo: { id: p.equipo!.id, nombre: p.equipo!.nombre, so: p.equipo!.so } }));
    },
  ],
  [
    // v1.42: el código de 15 min de esta cuenta que aún sirve (o null).
    "GET",
    new RegExp(`^${C}/codigo-abierto$`),
    (ctx, [c]) => {
      const { cuenta } = miembro(ctx, c, "administrador");
      const p = codigoDe(c, cuenta.id, ctx.url.searchParams.get("navegador") === "1");
      if (p?.codigo_hash) return { id: p.id, codigo: null, codigo_hash: p.codigo_hash, codigo_navegador: true, caduca: p.caduca, estado: p.estado };
      return p ? { id: p.id, codigo: p.codigo, caduca: p.caduca, estado: p.estado } : null;
    },
  ],
  [
    // v1.17: equipo preparado (instalador listo en Windows, o la línea de Linux), 24 h.
    "POST",
    new RegExp(`^${C}/instaladores$`),
    (ctx, [c]) => {
      const { cuenta } = miembro(ctx, c, "administrador");
      const b = ctx.cuerpo as { nombre?: string; so?: string; servidor?: string };
      const nombre = String(b.nombre ?? "").trim();
      const servidor = String(b.servidor ?? "").trim().replace(/\/+$/, "");
      if (b.so !== "windows" && b.so !== "linux") throw err(422, "datos", "Sistema no válido («windows» o «linux»).");
      if (!nombre || nombre.length > 80 || /["\u0000-\u001f]/.test(nombre)) throw err(422, "datos", "Nombre del equipo no válido.");
      if (!/^https:\/\/[A-Za-z0-9.\-:[\]]+$/.test(servidor)) throw err(422, "datos", "Dirección del servidor no válida (https://servidor:puerto, sin ruta).");
      // v1.48: con el hash del código del navegador, JSON (sin código): la consola arma la cola o la línea.
      const hash = hashDelCuerpo(ctx.cuerpo);
      if (hash) {
        if (estado.emparejamientos.some((x) => x.codigo_hash === hash)) throw err(409, "codigo_repetido", "Ese código ya existe. Genera otro.");
        const p: EmparejamientoMock = { id: randomUUID(), cliente: c, codigo: "", codigo_hash: hash, caduca: new Date(Date.now() + 24 * 3600_000).toISOString(), estado: "abierto", creado: Date.now(), nombre, so: b.so, por: cuenta.id };
        estado.emparejamientos.push(p);
        auditar(c, cuenta.id, "preparar_equipo", nombre, { so: b.so });
        unirSolo(p, nombre, b.so === "linux" ? "Debian 12" : "Windows 11 Pro", 25_000);
        return { id: p.id, nombre, so: b.so, caduca: p.caduca, servidor, huella_ca: HUELLA_CA, cliente: c, codigo_navegador: true, reutilizado: false };
      }
      const letras = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      const crudo = Array.from(randomBytes(10), (x) => letras[x % letras.length]).join("");
      const p: EmparejamientoMock = { id: randomUUID(), cliente: c, codigo: `${crudo.slice(0, 4)}-${crudo.slice(4, 8)}-${crudo.slice(8)}`, caduca: new Date(Date.now() + 24 * 3600_000).toISOString(), estado: "abierto", creado: Date.now(), nombre, so: b.so };
      estado.emparejamientos.push(p);
      auditar(c, cuenta.id, "preparar_equipo", nombre, { so: b.so });
      // Como si alguien lo instalara a los 25 s.
      unirSolo(p, nombre, b.so === "linux" ? "Debian 12" : "Windows 11 Pro", 25_000);
      if (b.so === "linux") return { id: p.id, nombre, so: b.so, codigo: p.codigo, caduca: p.caduca, servidor, huella_ca: HUELLA_CA };
      // Un «instalador» de mentira con la cola de verdad (crates/protocolo/src/instalador.rs).
      const json = Buffer.from(JSON.stringify({ v: 1, servidor, huella_ca: HUELLA_CA, cliente: c, nombre, codigo: p.codigo }));
      const n = Buffer.alloc(4);
      n.writeUInt32BE(json.length);
      const exe = Buffer.concat([Buffer.from("MZ Resguardo Agente (instalador simulado)\n"), Buffer.from("RESGUARDO-COLA-1"), n, json, n, Buffer.from("RESGUARDO-FIN-01")]);
      // Como el servidor (instaladores.rs, nombre_archivo): sin tildes y solo ASCII.
      const limpio = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
      const archivo = `Resguardo-Agente_${limpio(estado.clientes.find((x) => x.id === c)?.nombre ?? "")}_${limpio(nombre)}.exe`;
      ctx.res.setHeader("Content-Type", "application/vnd.microsoft.portable-executable");
      ctx.res.setHeader("Content-Disposition", `attachment; filename="${archivo}"`);
      ctx.res.setHeader("X-Resguardo-Emparejamiento", p.id);
      ctx.res.setHeader("X-Resguardo-Caduca", p.caduca);
      ctx.res.end(exe);
      return SIN_CUERPO;
    },
  ],
  [
    // v1.48: el instalador genérico (sin cola: la añade la consola).
    "GET",
    new RegExp(`^${C}/instalador-agente$`),
    (ctx, [c]) => {
      miembro(ctx, c, "administrador");
      ctx.res.setHeader("Content-Type", "application/vnd.microsoft.portable-executable");
      ctx.res.end(Buffer.from("MZ Resguardo Agente (instalador simulado)\n"));
      return SIN_CUERPO;
    },
  ],
  [
    // Tarea 7a: catálogo de destinos (en claro, sin secretos; como crates/servidor/src/api/destinos.rs).
    "GET",
    new RegExp(`^${C}/destinos$`),
    (ctx, [c]) => {
      miembro(ctx, c, "lectura");
      return [...(destinosMock.get(c) ?? new Map()).values()].sort((x, y) => x.nombre.localeCompare(y.nombre));
    },
  ],
  [
    "PUT",
    new RegExp(`^${C}/destinos/([^/]+)$`),
    (ctx, [c, id]) => {
      const { cuenta } = miembro(ctx, c, "administrador");
      const d = ctx.cuerpo as Record<string, unknown>;
      if (!/^[a-z0-9:_.-]{1,120}$/.test(id) || id.split(":").some((x) => !x || x === "." || x === "..")) throw err(422, "datos", "Id de destino no válido.");
      if (Object.keys(d).some((k) => !["nombre", "tipo", "donde", "carpeta", "atributos"].includes(k))) throw err(422, "datos", "Destino no válido: solo nombre, tipo, dirección y atributos (las credenciales nunca van al servidor).");
      // Tarea 8: los atributos para la regla 3-2-1-1-0 (sin el campo, se quedan los que había).
      let atributos: T.AtributosDestino | null = null;
      if (d.atributos && typeof d.atributos === "object") {
        const a = d.atributos as Record<string, unknown>;
        if (Object.keys(a).some((k) => !["lugar", "inmutable", "soporte", "tipo", "aislado", "bloqueo_dias", "aislado_dias"].includes(k))) throw err(422, "datos", "Destino no válido.");
        // 0.7.26: tipo y marcas.
        if (a.tipo != null && !["local", "fuera", "nube"].includes(String(a.tipo))) throw err(422, "datos", "Tipo no válido.");
        if (a.aislado != null && typeof a.aislado !== "boolean") throw err(422, "datos", "Destino no válido.");
        const dias = (v: unknown, max: number) => v == null || (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= max);
        if (!dias(a.bloqueo_dias, 36500) || !dias(a.aislado_dias, 365)) throw err(422, "datos", "Días no válidos.");
        if (a.lugar != null && !["este_equipo", "oficina", "otra_sede", "nube"].includes(String(a.lugar))) throw err(422, "datos", "Lugar no válido.");
        if (a.inmutable != null && !["solo_anadir", "object_lock", "instantaneas", "desconectado", "no"].includes(String(a.inmutable))) throw err(422, "datos", "Inmutable no válido.");
        const soporte = typeof a.soporte === "string" && a.soporte.trim() ? a.soporte.trim().slice(0, 60) : undefined;
        const limpio = {
          ...(a.lugar ? { lugar: a.lugar } : {}),
          ...(a.inmutable ? { inmutable: a.inmutable } : {}),
          ...(soporte ? { soporte } : {}),
          ...(a.tipo ? { tipo: a.tipo } : {}),
          ...(a.aislado != null ? { aislado: a.aislado } : {}),
          ...(a.bloqueo_dias != null ? { bloqueo_dias: a.bloqueo_dias } : {}),
          ...(a.aislado_dias != null ? { aislado_dias: a.aislado_dias } : {}),
        } as T.AtributosDestino;
        atributos = Object.keys(limpio).length ? limpio : null;
      }
      const nombre = String(d.nombre ?? "").trim();
      const tipo = String(d.tipo ?? "");
      if ((!nombre && !atributos) || nombre.length > 80) throw err(422, "datos", "Escribe un nombre para el destino (hasta 80 caracteres).");
      if (!("atributos" in d)) atributos = destinosMock.get(c)?.get(id)?.atributos ?? null;
      if (!["zona", "rest", "s3", "b2", "sftp", "nube", "local"].includes(tipo)) throw err(422, "datos", "Tipo de destino no válido.");
      const previo = destinosMock.get(c)?.get(id);
      // Plan 0.8.0 (B2): una nube puede llevar su bucket; sin `donde` ni `carpeta`, se quedan los que había.
      let donde = typeof d.donde === "string" && d.donde.trim() ? d.donde.trim() : null;
      if (donde && ["rest", "s3", "b2", "sftp"].includes(tipo)) {
        const e = errorDondeCatalogo(tipo as "rest" | "s3" | "b2" | "sftp", donde);
        if (e) throw err(422, "datos", e);
      } else if (donde && tipo === "nube") {
        if (/\s/.test(donde) || donde.includes("@") || /^[a-z]:|^[\\/~]/i.test(donde)) throw err(422, "datos", "Dirección no válida.");
      } else if (donde) throw err(422, "datos", "Solo los destinos de red y las nubes llevan dirección.");
      if (!donde && !("donde" in d) && previo?.tipo === tipo) donde = previo.donde ?? null;
      const carpetaPedida = typeof d.carpeta === "string" ? d.carpeta.trim().replace(/^\/+|\/+$/g, "") : null;
      if (carpetaPedida && errorSubcarpeta(carpetaPedida)) throw err(422, "datos", `La carpeta base: ${errorSubcarpeta(carpetaPedida)}`);
      const carpeta = "carpeta" in d ? carpetaPedida || null : previo?.tipo === tipo ? (previo.carpeta ?? null) : null;
      const m = destinosMock.get(c) ?? new Map();
      if (!m.has(id) && m.size >= 200) throw err(422, "datos", "Como mucho 200 destinos en el catálogo: quita alguno.");
      m.set(id, { id, nombre, tipo: tipo as T.DestinoCatalogo["tipo"], donde, carpeta, atributos, actualizado: new Date().toISOString(), por: cuenta.nombre });
      destinosMock.set(c, m);
      auditar(c, cuenta.id, "guardar_destino", id, { nombre, tipo });
      return undefined;
    },
  ],
  [
    "DELETE",
    new RegExp(`^${C}/destinos/([^/]+)$`),
    (ctx, [c, id]) => {
      const { cuenta } = miembro(ctx, c, "administrador");
      if (!destinosMock.get(c)?.delete(id)) throw err(404, "no_existe", "Ese destino ya no está en el catálogo.");
      auditar(c, cuenta.id, "borrar_destino", id, {});
      return undefined;
    },
  ],
  [
    // v1.20: plantillas de copia (bytes cifrados por la consola; aquí no se leen).
    "GET",
    new RegExp(`^${C}/plantillas$`),
    (ctx, [c]) => {
      miembro(ctx, c, "administrador");
      return [...(plantillasMock.get(c) ?? new Map()).entries()].map(([id, p]) => ({ id, ...p }));
    },
  ],
  [
    "PUT",
    new RegExp(`^${C}/plantillas/([^/]+)$`),
    (ctx, [c, id]) => {
      const { cuenta } = miembro(ctx, c, "administrador");
      const cifrado = String((ctx.cuerpo as { cifrado?: string }).cifrado ?? "");
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw err(422, "datos", "Id de plantilla no válido.");
      const n = Buffer.from(cifrado, "base64").length;
      if (n < 40 || n > 64 * 1024) throw err(422, "datos", "Plantilla demasiado grande o vacía (hasta 64 KiB).");
      const m = plantillasMock.get(c) ?? new Map();
      if (!m.has(id) && m.size >= 100) throw err(422, "datos", "Como mucho 100 plantillas por cliente: borra alguna.");
      m.set(id, { cifrado, actualizada: new Date().toISOString(), por: cuenta.nombre });
      plantillasMock.set(c, m);
      auditar(c, cuenta.id, "guardar_plantilla", id, {});
      return undefined;
    },
  ],
  [
    "DELETE",
    new RegExp(`^${C}/plantillas/([^/]+)$`),
    (ctx, [c, id]) => {
      const { cuenta } = miembro(ctx, c, "administrador");
      if (!plantillasMock.get(c)?.delete(id)) throw err(404, "no_existe", "Esa plantilla ya no existe.");
      auditar(c, cuenta.id, "borrar_plantilla", id, {});
      return undefined;
    },
  ],
  [
    // v1.19: «Vincular este servidor»: el agente de la máquina del servidor se une solo.
    "POST",
    new RegExp(`^${C}/equipo-local$`),
    (ctx, [c]) => {
      const { cuenta } = miembro(ctx, c, "administrador");
      const letras = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      const crudo = Array.from(randomBytes(10), (x) => letras[x % letras.length]).join("");
      const p: EmparejamientoMock = { id: randomUUID(), cliente: c, codigo: `${crudo.slice(0, 4)}-${crudo.slice(4, 8)}-${crudo.slice(8)}`, caduca: new Date(Date.now() + 30 * 60_000).toISOString(), estado: "abierto", creado: Date.now(), nombre: "SRV-RESGUARDO", so: "windows" };
      estado.emparejamientos.push(p);
      auditar(c, cuenta.id, "vincular_servidor_local", p.nombre ?? "", {});
      unirSolo(p, "SRV-RESGUARDO", "Windows Server 2022", 8000);
      return { id: p.id, nombre: p.nombre, so: p.so, estado: p.estado, caduca: p.caduca, creado: new Date(p.creado).toISOString(), equipo: null };
    },
  ],
  [
    "GET",
    new RegExp(`^${C}/emparejamientos$`),
    (ctx, [c]) => {
      miembro(ctx, c, "administrador");
      return estado.emparejamientos
        .filter((p) => p.cliente === c && p.nombre && (p.estado === "abierto" || p.estado === "unido") && Date.parse(p.caduca) > Date.now())
        .sort((a, b) => b.creado - a.creado)
        .map((p) => ({ id: p.id, nombre: p.nombre, so: p.so, estado: p.estado, caduca: p.caduca, creado: new Date(p.creado).toISOString(), equipo: p.equipo?.id ?? null }));
    },
  ],
  [
    "GET",
    new RegExp(`^${C}/emparejamientos/([^/]+)$`),
    (ctx, [c, id]) => {
      miembro(ctx, c, "administrador");
      const p = estado.emparejamientos.find((x) => x.id === id && x.cliente === c);
      if (!p) throw err(404, "no_existe", "Ese emparejamiento ya no existe.");
      if (p.estado === "abierto" && Date.parse(p.caduca) < Date.now()) p.estado = "caducado";
      const e = p.equipo;
      return {
        estado: p.estado,
        caduca: p.caduca,
        equipo: e ? { id: e.id, nombre: e.nombre, so: e.so, box_pub: e.box_pub, sign_pub: e.sign_pub, sal_equipo: e.sal_equipo } : undefined,
        // v1.26: v3 si el agente lo anuncia (0.7.10 o posterior); un agente antiguo (el del código suelto, aquí 0.7.0) se queda en v2.
        sas: e ? (agenteConSasV3(e.version_agente) ? sasV3(estado.servidor.identidad, e.box_pub, e.sign_pub, HUELLA_CA) : sasV2(estado.servidor.identidad, e.box_pub, e.sign_pub)) : undefined,
        sas_version: e ? (agenteConSasV3(e.version_agente) ? 3 : undefined) : undefined,
        // v1.17: preparados, con su nombre y (mientras sirve) el código para el alta.
        ...(p.nombre ? { nombre: p.nombre, so: p.so } : {}),
        // v1.42: el código mientras sirve, también el de 15 min (v1.48: del navegador, solo su hash).
        ...(p.estado === "abierto" || p.estado === "unido" ? (p.codigo_hash ? { codigo_hash: p.codigo_hash, codigo_navegador: true } : { codigo: p.codigo }) : {}),
      };
    },
  ],
  [
    "POST",
    new RegExp(`^${C}/emparejamientos/([^/]+)/confirmar$`),
    (ctx, [c, id]) => {
      const { cuenta } = miembro(ctx, c, "administrador");
      const p = estado.emparejamientos.find((x) => x.id === id && x.cliente === c);
      if (!p?.equipo || p.estado !== "unido") throw err(409, "conflicto", "Ese emparejamiento ya no espera confirmación.");
      const etiqueta = String((ctx.cuerpo as { etiqueta?: string }).etiqueta ?? "");
      if (!etiqueta) throw err(422, "datos", "Falta la etiqueta del equipo.");
      p.estado = "confirmado";
      p.equipo.etiqueta = etiqueta;
      p.equipo.confirmado = true;
      if (!estado.equipos.includes(p.equipo)) estado.equipos.push(p.equipo);
      // Como el servidor (`quitar_duplicados_sin_confirmar`): los intentos anteriores sin
      // confirmar de la misma máquina (mismo nombre o misma clave de firma) sobran.
      const alta = p.equipo;
      for (const d of estado.equipos.filter((x) => x.cliente === c && x !== alta && !x.confirmado && (x.nombre.toLowerCase() === alta.nombre.toLowerCase() || x.sign_pub === alta.sign_pub))) {
        estado.equipos.splice(estado.equipos.indexOf(d), 1);
        for (const q of estado.emparejamientos) if (q.equipo === d && q.estado !== "confirmado") q.estado = "cancelado";
        auditar(c, null, "quitar_equipo_duplicado", d.nombre, { queda: alta.id });
      }
      auditar(c, cuenta.id, "equipo.emparejar", p.equipo.nombre, { so: p.equipo.so });
      return undefined;
    },
  ],
  [
    "DELETE",
    new RegExp(`^${C}/emparejamientos/([^/]+)$`),
    (ctx, [c, id]) => {
      miembro(ctx, c, "administrador");
      const p = estado.emparejamientos.find((x) => x.id === id && x.cliente === c);
      if (p) p.estado = "cancelado";
      // Como el servidor: el equipo que se unió con ese código (sin el alta) se quita.
      if (p?.equipo && !p.equipo.confirmado) {
        const i = estado.equipos.indexOf(p.equipo);
        if (i >= 0) estado.equipos.splice(i, 1);
      }
      return undefined;
    },
  ],

  // --- Órdenes --------------------------------------------------------------
  [
    "POST",
    new RegExp(`^${C}/equipos/([^/]+)/ordenes$`),
    (ctx, [c, e]) => {
      const { cuenta, rol, cliente } = miembro(ctx, c, "tecnico");
      const eq = equipoDe(c, e);
      const b = ctx.cuerpo as unknown as T.NuevaOrden;
      if (!NIVEL[b.tipo]) throw err(422, "datos", "Tipo de orden desconocido.");
      if (rol === "tecnico" && SOLO_ADMIN_ROL.has(b.tipo)) throw err(403, "prohibido", "Los técnicos no pueden mandar esta orden.");
      if (b.seq !== eq.siguiente_seq) throw err(409, "conflicto", "Otra orden se adelantó. Se volverá a preparar.", { siguiente_seq: eq.siguiente_seq });
      if (Date.parse(b.caduca) > Date.now() + 7 * 86_400_000 + 120_000) throw err(422, "datos", "La orden caduca demasiado tarde (máximo 7 días).");
      if (typeof b.sellado !== "string" || b.sellado.length > 87_382) throw err(422, "datos", "El sobre ocupa más de 64 KiB.");
      // El servidor no ve el cuerpo: decide por el tipo. (desvincular y guarda_copias
      // solo son destructivas según el cuerpo; ahí manda el not_before que declara la consola.)
      const dest = esDestructiva(b.tipo) || b.not_before !== null;
      if (dest && (!b.not_before || Date.parse(b.not_before) < Date.now() + cliente.espera_min_horas * 3600_000 - 120_000))
        throw err(422, "datos", `Esta orden necesita esperar al menos ${cliente.espera_min_horas} h.`, { espera_min_horas: cliente.espera_min_horas });
      const o: OrdenMock = {
        id: randomUUID(),
        cliente: c,
        equipo: e,
        tipo: b.tipo,
        seq: b.seq,
        emitida: new Date().toISOString(),
        emitida_por: { id: cuenta.id, nombre: cuenta.nombre },
        not_before: b.not_before,
        caduca: b.caduca,
        estado: "pendiente",
        mensaje: null,
        detalle: null,
        firma_agente: null,
        actualizada: new Date().toISOString(),
        sellado: b.sellado,
        sesion: b.sesion,
        relevo: b.relevo,
      };
      // Como el servidor (protocolo/ordenes.rs): restaurar y descargar ya no abren sesión.
      if (b.sesion && !ABRE_SESION.has(b.tipo)) throw err(422, "datos", `«${b.tipo}» no abre sesión.`);
      eq.siguiente_seq++;
      estado.ordenes.push(o);
      if (b.relevo) estado.relevos.set(b.relevo.id, { id: b.relevo.id, cliente: c, estado: "subiendo", trozos: 0, bytes: 0, trozosDatos: [], maxBytes: b.relevo.max_bytes });
      if (b.not_before) {
        estado.avisos.push({ id: randomUUID(), cliente: c, equipo: e, tipo: "orden_destructiva", mensaje: `${cuenta.nombre} pidió «${b.tipo.replaceAll("_", " ")}» en ${eq.nombre}. Se hará cuando acabe la espera, salvo que alguien la cancele.`, creado: new Date().toISOString(), visto_por: null, abierto: true });
      }
      auditar(c, cuenta.id, `orden.${b.tipo}`, eq.nombre, { seq: b.seq, not_before: b.not_before });
      void procesarOrden(o);
      return ordenPublica(o);
    },
  ],
  [
    "GET",
    new RegExp(`^${C}/equipos/([^/]+)/ordenes$`),
    (ctx, [c, e]) => {
      miembro(ctx, c);
      const limite = Number(ctx.url.searchParams.get("limite") ?? 50);
      return estado.ordenes
        .filter((o) => o.cliente === c && o.equipo === e)
        .sort((a, b) => b.seq - a.seq)
        .slice(0, limite)
        .map(ordenPublica);
    },
  ],
  [
    "GET",
    new RegExp(`^${C}/ordenes$`),
    (ctx, [c]) => {
      miembro(ctx, c);
      const q = ctx.url.searchParams;
      if (q.get("pendientes") === "1")
        return estado.ordenes
          .filter((o) => o.cliente === c && o.estado === "pendiente" && o.not_before && Date.parse(o.not_before) > Date.now())
          .sort((a, b) => Date.parse(b.emitida) - Date.parse(a.emitida))
          .map(ordenPublica);
      // Todas, de la más reciente hacia atrás, con cursor (el índice de la siguiente).
      const limite = Math.min(200, Number(q.get("limite") ?? 50));
      const desde = Number(q.get("antes") ?? 0);
      const lista = estado.ordenes
        .filter((o) => o.cliente === c && (!q.get("equipo") || o.equipo === q.get("equipo")) && (!q.get("estado") || o.estado === q.get("estado")))
        .sort((a, b) => Date.parse(b.emitida) - Date.parse(a.emitida));
      const pagina = lista.slice(desde, desde + limite);
      return { ordenes: pagina.map(ordenPublica), siguiente: desde + limite < lista.length ? String(desde + limite) : null };
    },
  ],
  [
    "POST",
    new RegExp(`^${C}/ordenes/([^/]+)/cancelar$`),
    (ctx, [c, id]) => {
      const { cuenta } = miembro(ctx, c, "tecnico");
      const o = estado.ordenes.find((x) => x.id === id && x.cliente === c);
      if (!o) throw err(404, "no_existe", "Esa orden ya no existe.");
      const esperando = o.not_before && Date.parse(o.not_before) > Date.now();
      if (!(o.estado === "pendiente" && (esperando || !o.not_before))) throw err(409, "conflicto", "Esta orden ya no se puede cancelar: el equipo la recibió.");
      o.estado = "cancelada";
      o.actualizada = new Date().toISOString();
      const eq = estado.equipos.find((x) => x.id === o.equipo);
      for (const a of estado.avisos) if (a.tipo === "orden_destructiva" && a.equipo === o.equipo && a.abierto) a.abierto = false;
      auditar(c, cuenta.id, "orden.cancelar", eq?.nombre ?? o.equipo, { seq: o.seq, tipo: o.tipo });
      return undefined;
    },
  ],

  // --- Configuración, informes, avisos y auditoría --------------------------
  [
    "GET",
    new RegExp(`^${C}/informes$`),
    (ctx, [c]) => {
      miembro(ctx, c);
      // El último informe de cada equipo (v1.8); los que no tienen, no salen.
      // 16x (7): con `desde`, solo los que llegaron en ese segundo o después (como el servidor).
      const d = ctx.url.searchParams.get("desde");
      const desde = d ? Math.floor(Date.parse(d) / 1000) : null;
      if (d && !Number.isFinite(desde)) throw err(422, "datos", "Fecha no válida.");
      return estado.equipos
        .filter((e) => e.cliente === c && e.informes[0] && (desde === null || Math.floor(Date.parse(e.informes[0].recibido) / 1000) >= desde))
        .map((e) => ({ equipo: e.id, ...e.informes[0] }));
    },
  ],
  [
    "GET",
    new RegExp(`^${C}/progreso$`),
    (ctx, [c]) => {
      miembro(ctx, c);
      // v1.25: lo que está en marcha ahora (simulado en progreso.ts).
      return progresoDe(c);
    },
  ],
  [
    "GET",
    new RegExp(`^${C}/equipos/([^/]+)/config$`),
    (ctx, [c, e]) => {
      miembro(ctx, c);
      const eq = equipoDe(c, e);
      if (!eq.config) throw err(404, "no_existe", "Este equipo aún no ha subido su configuración.");
      return { ...eq.config, resumen: eq.resumen };
    },
  ],
  [
    "GET",
    new RegExp(`^${C}/resumen$`),
    (ctx, [c]) => {
      miembro(ctx, c);
      return {
        equipos: estado.equipos.filter((e) => e.cliente === c).map(publico),
        avisos_abiertos: estado.avisos.filter((a) => a.cliente === c && a.abierto).length,
        pendientes: estado.ordenes.filter((o) => o.cliente === c && o.estado === "pendiente" && o.not_before && Date.parse(o.not_before) > Date.now()).length,
        etiquetas: ajustesEtiquetasDe(c),
      };
    },
  ],
  [
    // v1.52: ajustes de las etiquetas (color, plantilla por defecto, avisos).
    "GET",
    new RegExp(`^${C}/etiquetas$`),
    (ctx, [c]) => (miembro(ctx, c), ajustesEtiquetasDe(c)),
  ],
  [
    "PUT",
    new RegExp(`^${C}/etiquetas$`),
    (ctx, [c]) => {
      const { cuenta, rol } = miembro(ctx, c, "administrador");
      const b = ctx.cuerpo as { nombre?: string; color?: number | null; plantilla?: string | null; avisos?: T.AvisosEtiqueta | null };
      const nombre = String(b.nombre ?? "").split(/\s+/).filter(Boolean).join(" ");
      if (!nombre || [...nombre].length > 32 || /[\u0000-\u001f,]/.test(nombre)) throw err(422, "datos", "Etiqueta no válida (hasta 32 caracteres, sin comas).");
      if (b.color != null && !(Number.isInteger(b.color) && b.color >= 0 && b.color < 7)) throw err(422, "datos", "Color no válido.");
      if (b.plantilla && !plantillasMock.get(c)?.has(b.plantilla)) throw err(422, "datos", "Esa plantilla ya no existe.");
      const l = ajustesEtiquetasDe(c);
      const previo = l.find((a) => a.nombre.toLowerCase() === nombre.toLowerCase());
      const avisos = b.avisos && (b.avisos.importancia || b.avisos.canales?.length) ? b.avisos : null;
      if (rol !== "propietario" && JSON.stringify(avisos ?? null) !== JSON.stringify(previo?.avisos ?? null)) throw err(403, "prohibido", "Tu papel en este cliente no permite hacer esto.");
      const resto = l.filter((a) => a !== previo);
      const nuevo: T.AjusteEtiqueta = { nombre, color: b.color ?? null, plantilla: b.plantilla ?? null, avisos, actualizada: new Date().toISOString(), por: cuenta.nombre };
      const lista = nuevo.color == null && !nuevo.plantilla && !nuevo.avisos ? resto : [...resto, nuevo];
      lista.sort((a, x) => a.nombre.toLowerCase().localeCompare(x.nombre.toLowerCase()));
      ajustesEtiquetasMock.set(c, lista);
      auditar(c, cuenta.id, "ajustes_etiqueta", nombre, { color: nuevo.color, plantilla: nuevo.plantilla, avisos });
      return lista;
    },
  ],
  [
    // Plan 0.8.0 (D1, D2): sedes, categorías y orden (cualquier miembro).
    "GET",
    new RegExp(`^${C}/organizacion$`),
    (ctx, [c]) => (miembro(ctx, c), organizacionDe(c)),
  ],
  [
    // Plan 0.8.1, C4 (15d): la infraestructura del cliente (como `crate::infraestructura`).
    "GET",
    new RegExp(`^${C}/infraestructura$`),
    (ctx, [c]) => (miembro(ctx, c), conComun(c, infraDe(c))),
  ],
  [
    "PUT",
    new RegExp(`^${C}/infraestructura$`),
    (ctx, [c]) => {
      miembro(ctx, c, "administrador");
      const x = ctx.cuerpo as Record<string, unknown>;
      if (!x || typeof x !== "object" || Object.keys(x).some((k) => !["servidores", "equipos", "destinos"].includes(k))) throw err(422, "datos", "Hay datos de más.");
      const limpia = leerInfra(x);
      if ((Array.isArray(x.servidores) ? x.servidores.length : 0) !== limpia.servidores.length) throw err(422, "datos", "Hay un servidor con un id no válido o repetido.");
      // 0.8.2 (A5): cada parte tiene que valer como dato común (como el protocolo) y caber.
      for (const [k, v] of Object.entries(datosInfra(limpia))) {
        const r = infraValida(k, v);
        if (!r.ok) throw err(422, "datos", `No se puede compartir con las demás consolas: ${r.error}`);
      }
      if (bytesInfra(limpia) > MAX_BYTES_INFRA) throw err(422, "datos", "Demasiado anotado para repartirlo a todas las consolas (como mucho 96 KB): acorta las notas o quita discos que no hagan falta.");
      const guardada = { ...limpia, actualizada: new Date().toISOString(), por: sesionDe(ctx).nombre };
      infraMock.set(c, guardada);
      auditar(c, sesionDe(ctx).id, "cambiar_infraestructura", c, { servidores: limpia.servidores.length });
      return conComun(c, guardada);
    },
  ],
  [
    // 0.7.26 (bloque 8): los datos comunes del cliente (solo administradores).
    "GET",
    new RegExp(`^${C}/datos-comunes$`),
    (ctx, [c]) => (miembro(ctx, c, "administrador"), datosComunesDe(c)),
  ],
  [
    "POST",
    new RegExp(`^${C}/datos-comunes$`),
    (ctx, [c]) => {
      const { cuenta } = miembro(ctx, c, "administrador");
      const b = ctx.cuerpo as { entradas?: { clave: string; valor: unknown; semilla?: boolean }[] };
      const d = datosComunesDe(c);
      const out = [];
      for (const x of b.entradas ?? []) {
        const cambiado = new Date().toISOString();
        const valor = x.clave.startsWith("plantilla:") && x.valor ? { cifrado: "AAAA", sal: "c2Fs", cliente: c } : (x.valor ?? null);
        const fila: FilaComun = { clave: x.clave, valor, cambiado, consola: null, esta: true, por: cuenta.nombre, semilla: !!x.semilla, estado: "aplicado", local: null, por_enviar: true };
        d.filas = [...d.filas.filter((y) => y.clave !== x.clave), fila];
        // Un color elegido se pone aquí (como el servidor).
        if (x.clave.startsWith("etiqueta.color:")) {
          const v = valor as { nombre?: string; color?: number } | null;
          const nombre = v?.nombre ?? x.clave.slice("etiqueta.color:".length);
          const l = ajustesEtiquetasDe(c).filter((a) => a.nombre.toLowerCase() !== nombre.toLowerCase());
          const previo = ajustesEtiquetasDe(c).find((a) => a.nombre.toLowerCase() === nombre.toLowerCase());
          const nuevo = { ...(previo ?? { nombre, plantilla: null, avisos: null }), color: v?.color ?? null, actualizada: cambiado, por: cuenta.nombre };
          ajustesEtiquetasMock.set(c, nuevo.color == null && !nuevo.plantilla && !nuevo.avisos ? l : [...l, nuevo]);
        }
        auditar(c, cuenta.id, "datos_comunes", x.clave, { semilla: !!x.semilla });
        out.push({ clave: x.clave, valor, cambiado, semilla: !!x.semilla, por: cuenta.nombre });
      }
      return { entradas: out };
    },
  ],
  [
    "POST",
    new RegExp(`^${C}/datos-comunes/enviadas$`),
    (ctx, [c]) => {
      miembro(ctx, c, "administrador");
      const b = ctx.cuerpo as { entradas?: { clave: string; cambiado: string }[] };
      const d = datosComunesDe(c);
      let n = 0;
      d.filas = d.filas.map((f) => (b.entradas ?? []).some((x) => x.clave === f.clave && x.cambiado === f.cambiado) ? (n++, { ...f, por_enviar: false }) : f);
      return { n };
    },
  ],
  [
    "POST",
    new RegExp(`^${C}/datos-comunes/traer$`),
    (ctx, [c]) => {
      miembro(ctx, c, "administrador");
      const b = ctx.cuerpo as { clave?: string };
      const d = datosComunesDe(c);
      d.filas = d.filas.map((f) => (f.clave === b.clave ? { ...f, estado: "aplicado" as const } : f));
      return { estado: "aplicado" };
    },
  ],
  [
    "GET",
    new RegExp(`^${C}/equipos/([^/]+)/informes$`),
    (ctx, [c, e]) => {
      miembro(ctx, c);
      return equipoDe(c, e).informes.slice(0, Number(ctx.url.searchParams.get("limite") ?? 20));
    },
  ],
  [
    "GET",
    new RegExp(`^${C}/equipos/([^/]+)/historial$`),
    (ctx, [c, e]) => {
      miembro(ctx, c);
      // v1.23: lo que guarda el propio equipo (aquí, unas entradas de ejemplo de antes de llegar a este servidor).
      // v1.26: por páginas (limite, antes) y con desde/hasta/tipo, como el servidor.
      const q = ctx.url.searchParams;
      const [desde, hasta, tipos] = [q.get("desde"), q.get("hasta"), (q.get("tipo") ?? "").split(",").filter(Boolean)];
      const limite = Math.min(Math.max(Number(q.get("limite") ?? 500) || 500, 1), 2000);
      // v1.45: las vueltas de la retención, solo pedidas con `tipo` (como el servidor).
      let l = [...historialMock(equipoDe(c, e)), ...(retencionesMock(equipoDe(c, e)) as unknown as T.EntradaHistorial[])]
        .filter((h) => (!desde || Date.parse(h.hora) > Date.parse(desde)) && (!hasta || Date.parse(h.hora) <= Date.parse(hasta)) && (tipos.length ? tipos.includes(h.tipo) : (h.tipo as string) !== "retencion" && h.tipo !== "orden"))
        .sort((a, b) => Date.parse(b.hora) - Date.parse(a.hora) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const antes = q.get("antes");
      if (antes) {
        const i = l.findIndex((h) => h.id === antes);
        l = i < 0 ? [] : l.slice(i + 1);
      }
      return l.slice(0, limite);
    },
  ],
  [
    "GET",
    new RegExp(`^${C}/avisos$`),
    (ctx, [c]) => {
      miembro(ctx, c);
      const abiertos = ctx.url.searchParams.get("abiertos") === "1";
      return estado.avisos
        .filter((a) => a.cliente === c && (!abiertos || a.abierto))
        .sort((a, b) => Date.parse(b.creado) - Date.parse(a.creado))
        .map(({ cliente: _c, abierto: _a, ...a }) => a);
    },
  ],
  [
    "POST",
    new RegExp(`^${C}/avisos/([^/]+)/visto$`),
    (ctx, [c, id]) => {
      // v1.10: técnico o más.
      const { cuenta } = miembro(ctx, c, "tecnico");
      const a = estado.avisos.find((x) => x.id === id && x.cliente === c);
      if (!a) throw err(404, "no_existe", "Ese aviso ya no existe.");
      a.abierto = false;
      a.visto_por = cuenta.nombre;
      return undefined;
    },
  ],
  [
    "GET",
    new RegExp(`^${C}/auditoria$`),
    (ctx, [c]) => {
      miembro(ctx, c);
      const q = ctx.url.searchParams;
      const limite = Number(q.get("limite") ?? 100);
      const todas = estado.auditoria.get(c) ?? [];
      if (q.get("orden") === "desc") {
        const antes = q.has("antes") ? Number(q.get("antes")) : Infinity;
        return todas.filter((e) => e.n < antes).reverse().slice(0, limite);
      }
      // Como el servidor: n > desde, en orden ascendente.
      const desde = Number(q.get("desde") ?? 0);
      return todas.filter((e) => e.n > desde).slice(0, limite);
    },
  ],
  ["GET", new RegExp(`^${C}/auditoria/verificar$`), (ctx, [c]) => (miembro(ctx, c), verificarCadena(c))],

  // --- F6: recibir un cliente, fichas, paquete e importación (§11) -----------
  [
    "POST",
    /^\/api\/clientes\/recibir$/,
    (ctx) => {
      const cuenta = sesionDe(ctx);
      if (!cuenta.superusuario) throw err(403, "prohibido", "Solo quien administra el servidor puede recibir clientes.");
      const b = ctx.cuerpo as { nombre?: string; sal_cliente?: string; espera_min_horas?: number; usos?: number; dias?: number };
      if (!b.nombre?.trim() || !b.sal_cliente) throw err(422, "datos", "Faltan el nombre o la sal del cliente.");
      if (estado.clientes.some((x) => x.sal_cliente === b.sal_cliente)) throw err(409, "conflicto", "Ese cliente ya está en este servidor.");
      const horas = Number(b.espera_min_horas ?? 24);
      const c = { id: randomUUID(), nombre: b.nombre.trim(), sal_cliente: b.sal_cliente, espera_min_horas: horas, rol: "propietario" as T.Rol };
      estado.clientes.push(c);
      estado.miembros.set(c.id, [{ cuenta: cuenta.id, rol: "propietario" }]);
      auditar(c.id, cuenta.id, "recibir_cliente", c.nombre, { espera_min_horas: horas });
      return { cliente: { id: c.id, nombre: c.nombre, sal_cliente: c.sal_cliente, espera_min_horas: horas }, ...darFicha(c.id, b.usos ?? 100, b.dias ?? 7) };
    },
  ],
  [
    "POST",
    new RegExp(`^${C}/fichas$`),
    (ctx, [c]) => {
      miembro(ctx, c, "propietario");
      const b = ctx.cuerpo as { usos?: number; dias?: number };
      const dias = Number(b.dias ?? 7);
      if (!(dias >= 1 && dias <= 365)) throw err(422, "datos", "La ficha vale entre 1 y 365 días.");
      return darFicha(c, Number(b.usos ?? 1), dias);
    },
  ],
  [
    "PUT",
    new RegExp(`^${C}/paquete$`),
    (ctx, [c]) => {
      const { cliente } = miembro(ctx, c, "administrador");
      if (ctx.crudo.length > 64 * 1024 * 1024) throw err(413, "datos", "El paquete pasa de 64 MB.");
      let sal: string;
      try {
        sal = cabeceraPaquete(new Uint8Array(ctx.crudo)).sal;
      } catch {
        throw err(422, "datos", "No es un paquete de Resguardo.");
      }
      if (sal !== cliente.sal_cliente) throw err(422, "datos", "Ese paquete es de otro cliente.");
      estado.paquetes.set(c, new Uint8Array(ctx.crudo));
      return undefined;
    },
  ],
  [
    "GET",
    new RegExp(`^${C}/paquete$`),
    (ctx, [c]) => {
      miembro(ctx, c, "administrador");
      const p = estado.paquetes.get(c);
      if (!p) throw err(404, "no_existe", "No hay ningún paquete guardado.");
      ctx.res.setHeader("Content-Type", "application/octet-stream");
      ctx.res.end(Buffer.from(p));
      return SIN_CUERPO;
    },
  ],
  ["DELETE", new RegExp(`^${C}/paquete$`), (ctx, [c]) => (miembro(ctx, c, "administrador"), estado.paquetes.delete(c), undefined)],
  [
    "POST",
    new RegExp(`^${C}/importar$`),
    (ctx, [c]) => {
      const { cuenta } = miembro(ctx, c, "propietario");
      if (estado.auditoriaImportada.has(c)) throw err(409, "conflicto", "Este cliente ya importó su historial.");
      const b = ctx.cuerpo as { origen?: string; auditoria?: T.EntradaAuditoria[]; informes?: unknown[]; avisos?: unknown[]; notas?: T.NotasExportadas };
      const aud = b.auditoria ?? [];
      // Como el servidor: la cadena, entera desde el génesis.
      let prev = "0".repeat(64);
      for (const [i, e] of aud.entries()) {
        if (e.n !== i + 1 || e.prev_hash !== prev) throw err(422, "datos", `La cadena de la actividad está rota en la entrada ${e.n}.`);
        prev = e.hash;
      }
      estado.auditoriaImportada.set(c, aud);
      const notas = importarNotas(c, b.notas);
      auditar(c, cuenta.id, "importar_cliente", b.origen ?? "", { entradas: aud.length, ultimo_hash: prev, informes: b.informes?.length ?? 0, avisos: b.avisos?.length ?? 0, ...notas });
      return { entradas: aud.length, ...notas };
    },
  ],
  [
    "GET",
    new RegExp(`^${C}/auditoria/importada$`),
    (ctx, [c]) => {
      miembro(ctx, c, "tecnico");
      const q = ctx.url.searchParams;
      const desde = Number(q.get("desde") ?? 0);
      return (estado.auditoriaImportada.get(c) ?? []).filter((e) => e.n > desde).slice(0, Number(q.get("limite") ?? 100));
    },
  ],

  // --- Sesiones interactivas ------------------------------------------------
  [
    "POST",
    new RegExp(`^${C}/sesiones/([^/]+)/mensajes$`),
    (ctx, [c, s]) => {
      miembro(ctx, c, "tecnico");
      const ses = estado.sesionesInteractivas.get(s);
      if (!ses || ses.cliente !== c) throw err(404, "no_existe", "La sesión terminó. Ábrela de nuevo.");
      const cifrado = String((ctx.cuerpo as { cifrado?: string }).cifrado ?? "");
      const n = ses.mensajes.length + 1;
      ses.mensajes.push({ n, de: "consola", cifrado });
      ses.ultimo = Date.now();
      void mensajeDeConsola(ses, cifrado);
      return { n };
    },
  ],
  [
    "GET",
    new RegExp(`^${C}/sesiones/([^/]+)/mensajes$`),
    async (ctx, [c, s]) => {
      miembro(ctx, c);
      const desde = Number(ctx.url.searchParams.get("desde") ?? 0);
      const nuevos = () => {
        const ses = estado.sesionesInteractivas.get(s);
        if (!ses || ses.cliente !== c) {
          // La orden que abre la sesión puede no haber llegado aún al «agente».
          const pendiente = estado.ordenes.some((o) => o.sesion === s && o.cliente === c && ["pendiente", "entregada", "en_marcha"].includes(o.estado));
          if (!pendiente) throw err(404, "no_existe", "La sesión terminó. Ábrela de nuevo.");
          return [];
        }
        return ses.mensajes.filter((m) => m.n > desde && m.de === "equipo");
      };
      let lista = nuevos();
      if (lista.length) return lista;
      // Espera larga: hasta 25 s o hasta que el «equipo» escriba.
      await new Promise<void>((ok) => {
        const t = setTimeout(ok, 25_000);
        const f = () => {
          clearTimeout(t);
          ok();
        };
        const set = esperando.get(s) ?? new Set();
        set.add(f);
        esperando.set(s, set);
        ctx.req.on("close", f);
        // Si la sesión aún no existía, se mira de vez en cuando.
        const i = setInterval(() => {
          if (estado.sesionesInteractivas.get(s)?.mensajes.some((m) => m.n > desde && m.de === "equipo")) {
            clearInterval(i);
            f();
          }
        }, 300);
        setTimeout(() => clearInterval(i), 25_000);
      });
      lista = nuevos();
      return lista;
    },
  ],
  [
    "DELETE",
    new RegExp(`^${C}/sesiones/([^/]+)$`),
    (ctx, [c, s]) => {
      miembro(ctx, c);
      cerrarSesion(s);
      return undefined;
    },
  ],

  // --- Relé -----------------------------------------------------------------
  [
    "GET",
    new RegExp(`^${C}/relevos/([^/]+)$`),
    (ctx, [c, r]) => {
      miembro(ctx, c);
      const rel = estado.relevos.get(r);
      if (!rel || rel.cliente !== c) throw err(404, "no_existe", "La descarga ya no está disponible.");
      return { estado: rel.estado, trozos: rel.trozos, bytes: rel.bytes };
    },
  ],
  [
    "GET",
    new RegExp(`^${C}/relevos/([^/]+)/trozos/(\\d+)$`),
    (ctx, [c, r, n]) => {
      miembro(ctx, c);
      const rel = estado.relevos.get(r);
      const t = rel?.cliente === c ? rel.trozosDatos[Number(n)] : undefined;
      if (!t) throw err(404, "no_existe", "Ese trozo no existe.");
      ctx.res.setHeader("Content-Type", "application/octet-stream");
      ctx.res.end(Buffer.from(t));
      return SIN_CUERPO;
    },
  ],
  [
    "DELETE",
    new RegExp(`^${C}/relevos/([^/]+)$`),
    (ctx, [c, r]) => {
      miembro(ctx, c);
      estado.relevos.delete(r);
      return undefined;
    },
  ],

  // --- Atajos del simulador -------------------------------------------------
  [
    "GET",
    /^\/api\/__mock\/entrar$/,
    (ctx) => {
      // Entra como Ana (sesión completa) y vuelve a la página pedida: para las capturas.
      const ana = estado.cuentas.find((c) => c.correo === DEMO.correo);
      if (!ana) throw err(404, "no_existe", "No hay cuenta de demostración.");
      nuevaSesion(ctx, ana.id, true);
      const volver = ctx.url.searchParams.get("volver") ?? "/";
      ctx.res.statusCode = 302;
      ctx.res.setHeader("Set-Cookie", `resguardo_sesion=${[...estado.sesiones].at(-1)![0]}; HttpOnly; SameSite=Lax; Path=/`);
      ctx.res.setHeader("Location", volver.startsWith("/") ? volver : "/");
      ctx.res.end();
      return SIN_CUERPO;
    },
  ],
  // v1.29: notificaciones (canales, prueba, registro y preferencias).
  ...rutasNotificaciones<Ctx>({ err, cuenta: (ctx) => sesionDe(ctx), miembro }),
  // Plan 0.8.0 (G1): el informe ejecutivo y el prestador.
  ...rutasInforme<Ctx>({
    err,
    cuenta: (ctx) => sesionDe(ctx),
    miembro,
    archivo: (ctx, tipo, nombre, datos) => {
      ctx.res.setHeader("Content-Type", tipo);
      ctx.res.setHeader("Content-Disposition", `attachment; filename="${nombre}"`);
      ctx.res.end(datos);
      return SIN_CUERPO;
    },
  }),
  // v1.40: observaciones y comentarios.
  ...rutasNotas<Ctx>({ err, miembro }),
  // Plan 0.8.0, E3 (14k): las pruebas funcionales.
  ...rutasPruebas<Ctx>({
    err,
    miembro,
    archivo: (ctx, tipo, nombre, datos) => {
      ctx.res.setHeader("Content-Type", tipo);
      ctx.res.setHeader("Content-Disposition", `attachment; filename="${nombre}"`);
      ctx.res.setHeader("X-Content-Type-Options", "nosniff");
      ctx.res.end(datos);
      return SIN_CUERPO;
    },
  }),
  [
    "POST",
    /^\/api\/__mock\/reiniciar$/,
    async (ctx) => {
      await iniciar(ctx.url.searchParams.get("vacio") === "1");
      return { ok: true };
    },
  ],
];

const SIN_CUERPO = Symbol("sin cuerpo");

/**
 * 16q: el informe resumido del panel, como el servidor (`api/panel.rs`, `resumir_informe`):
 * 60 versiones y 60 vueltas de 15 días por repositorio, y 4 MB en total por respuesta.
 * (El tope es de toda la respuesta; aquí, por cliente: con un solo cliente grande, lo mismo.)
 */
function informesDelPanel(cliente: string) {
  const corto = (t: unknown, n: number) => (typeof t === "string" && t.length > n ? `${t.slice(0, n)}…` : (t ?? null));
  const desde = Date.now() - 15 * 86_400_000;
  let quedan = 4 * 1024 * 1024;
  let completos = true;
  const informes: unknown[] = [];
  for (const e of estado.equipos.filter((x) => x.cliente === cliente && x.informes[0])) {
    const d = e.informes[0].datos as unknown as Record<string, unknown>;
    const repos = ((d.repos as Record<string, unknown>[] | undefined) ?? []).slice(0, 50).map((r) => {
      const vs = ((r.versiones as Record<string, unknown>[] | undefined) ?? []).slice(0, 60).map((v) => ({ id: v.id, hora: v.hora, copia: v.copia, total_bytes: v.total_bytes, anadido: v.anadido, anadido_empaquetado: v.anadido_empaquetado, etiquetas: [] }));
      const todas = (r.ejecuciones as Record<string, unknown>[] | undefined) ?? [];
      const es = todas
        .filter((x) => Date.parse(String(x.hora)) >= desde)
        .slice(0, 60)
        .map((x) => ({ hora: x.hora, copia: x.copia, resultado: x.resultado, duracion_s: x.duracion_s, anadido: x.anadido, mensaje_corto: corto(x.mensaje_corto, 160) }));
      const fuera = vs.length < ((r.versiones as unknown[]) ?? []).length || es.length < todas.length;
      return { id: r.id, nombre: r.nombre, solo_lectura: r.solo_lectura, versiones_leidas: r.versiones_leidas ?? null, espacio: r.espacio ?? null, verificacion: r.verificacion ?? null, prueba_restauracion: r.prueba_restauracion ?? null, externa: r.externa ?? null, proteccion: r.proteccion ?? null, versiones: vs, ejecuciones: es, ...(fuera || r.recortado ? { recortado: true } : {}) };
    });
    const copias = ((d.copias as Record<string, unknown>[] | undefined) ?? []).slice(0, 50).map((k) => ({ id: k.id, repo: k.repo, nombre: k.nombre, estado: k.estado, cuando: k.cuando, bytes: k.bytes, archivos: k.archivos, duracion_s: k.duracion_s, mensaje: corto(k.mensaje, 200) }));
    const x = { equipo: e.id, recibido: e.informes[0].recibido, datos: { version: d.version, proximas: d.proximas, disco: d.disco, copias, repos } };
    const n = JSON.stringify(x).length;
    if (n <= quedan) {
      quedan -= n;
      informes.push(x);
    } else completos = false;
  }
  return { informes, informes_completos: completos };
}
/** 16q: sin la latencia inventada con `MOCK_LATENCIA=0`. */
const LATENCIA = process.env.MOCK_LATENCIA !== "0";

/** Una ficha de este servidor (se muestra una vez; se guarda su hash). */
function darFicha(cliente: string, usos: number, dias: number) {
  const ficha = aB64(randomBytes(24)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const caduca = new Date(Date.now() + dias * 86_400_000).toISOString();
  estado.fichas.push({ hash: createHash("sha256").update(ficha).digest("hex"), cliente, usos, caduca });
  return {
    ficha,
    caduca,
    usos,
    servidor: { identidad: estado.servidor.identidad, ca_pem: "-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIU(simulado)\n-----END CERTIFICATE-----\n" },
  };
}

async function iniciar(vacio = false) {
  await sembrar(vacio);
  sembrarNotas();
  reiniciarPruebas();
  for (const e of estado.equipos) guardarConfig(e, configInicial(e), 12);
  console.log(`\n  Resguardo Server simulado: ${vacio ? `sin cuentas (código de primer arranque: ${DEMO.codigoArranque})` : `${DEMO.correo} / ${DEMO.contrasena}, TOTP cualquier código de 6 cifras`}\n`);
}

function leer(req: IncomingMessage): Promise<Buffer> {
  return new Promise((ok, mal) => {
    const partes: Buffer[] = [];
    req.on("data", (p) => partes.push(p));
    req.on("end", () => ok(Buffer.concat(partes)));
    req.on("error", mal);
  });
}

export function mockApi(): Plugin {
  let listo: Promise<void> | null = null;
  return {
    name: "resguardo-mock-api",
    // También con `vite preview --mode mock`: la consola ya compilada (con su
    // service worker, que en `dev` no se registra) contra el mismo simulador.
    configurePreviewServer(server) {
      montar(server.middlewares);
    },
    configureServer(server) {
      montar(server.middlewares);
    },
  };
  function montar(middlewares: { use: (f: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void }) {
    listo = iniciar(process.env.MOCK_VACIO === "1");
    setInterval(() => void revisarEsperas(), 5000);
    middlewares.use(async (req, res, next) => {
      // Marco de 375 px para las capturas de móvil (Edge sin ventana no baja de ~500 px).
      if (req.url?.startsWith("/__marco.html")) {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        return res.end(
          '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#888}iframe{border:0;display:block}</style><iframe id="f"></iframe><script>const p=new URLSearchParams(location.search),f=document.getElementById("f");f.width=p.get("w")||375;f.height=p.get("h")||2400;f.src=p.get("u");</script>',
        );
      }
      if (!req.url?.startsWith("/api/")) return next();
      await listo;
      const url = new URL(req.url, "http://localhost");
      // HEAD es un GET sin cuerpo (como en el servidor, axum).
      const metodo = req.method === "HEAD" ? "GET" : (req.method ?? "GET");
      const cookies: string[] = [];
      const crudo = await leer(req);
      let cuerpo: Record<string, unknown> = {};
      try {
        cuerpo = crudo.length ? JSON.parse(crudo.toString("utf8")) : {};
      } catch {
        cuerpo = {};
      }
      const token = /(?:^|;\s*)resguardo_sesion=([^;]+)/.exec(req.headers.cookie ?? "")?.[1] ?? null;
      const ctx: Ctx = { req, res, metodo, url, cuerpo, crudo, token, setCookie: (v) => cookies.push(v) };
      const enviar = (estadoH: number, datos: unknown) => {
        if (cookies.length) res.setHeader("Set-Cookie", cookies);
        res.statusCode = estadoH;
        if (datos === undefined) return res.end();
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify(datos));
      };
      try {
        if (metodo !== "GET" && req.headers["x-resguardo"] !== "1") throw err(403, "prohibido", "Falta la cabecera X-Resguardo (protección CSRF).");
        // Latencia de una red de verdad (600–1500 ms), para ver los esqueletos y la barra de carga;
        // las sesiones y el relé, más rápidos (ya tienen su propia espera).
        const rapida = /\/(sesiones|relevos)\//.test(url.pathname) || url.pathname === "/api/servidor";
        // 16q: MOCK_LATENCIA=0 para medir sin la espera inventada.
        if (LATENCIA) await new Promise((r) => setTimeout(r, rapida ? 120 + Math.random() * 180 : 600 + Math.random() * 900));
        for (const [m, re, f] of rutas) {
          if (m !== metodo) continue;
          const x = re.exec(url.pathname);
          if (!x) continue;
          const r = await f(ctx, x.slice(1).map(decodeURIComponent));
          if (r === SIN_CUERPO) return;
          return enviar(r === undefined ? 204 : 200, r);
        }
        throw err(404, "no_existe", "Esa ruta no existe en la API.");
      } catch (e) {
        if (e instanceof HttpError) return enviar(e.estado, { error: e.codigo, mensaje: e.message, ...e.extra });
        console.error(e);
        return enviar(500, { error: "interno", mensaje: "Error interno del simulador." });
      }
    });
  }
}

/** Huella de la autoridad TLS del servidor simulado. */
const HUELLA_CA = "3F:A2:91:0C:7D:44:E8:12:5B:C0:9A:61:2E:F3:88:D7:41:0B:6C:9E:25:73:AA:5D:08:E4:C1:7F:39:B2:66:1A";
/** Marca de cada cliente (v1.32). De salida, dos clientes con su acento. */
const ACENTOS_MARCA = ["teal", "blue", "indigo", "violet", "rose", "amber", "graphite"];
/** 14a: la opción «Aprobar en el equipo» de cada cliente (sin valor: activada). */
const aprobarMock = new Map<string, { activa: boolean; actualizada?: string; por?: string }>();
const marcasMock = new Map<string, { acento?: string | null; logo?: Buffer; huella?: string; actualizada?: string; por?: string }>([
  ["0a0e1b2c-0000-4000-8000-0000000000a1", { acento: "blue" }],
  ["0a0e1b2c-0000-4000-8000-0000000000a2", { acento: "amber" }],
  ["0a0e1b2c-0000-4000-8000-0000000000a4", { acento: "teal" }],
]);
function marcaJson(c: string) {
  const m = marcasMock.get(c);
  return { acento: m?.acento ?? null, logo: m?.logo ? `/api/clientes/${c}/marca/logo?v=${m.huella}` : null, actualizada: m?.actualizada ?? null, por: m?.por ?? null };
}
/** Tarea 7a: el catálogo de destinos de cada cliente. */
const destinosMock = new Map<string, Map<string, T.DestinoCatalogo>>([
  // 0.7.26: el «Disco 2» de CAJA-1 son discos USB que se rotan: marcado «Aislado» por una persona.
  [
    ID.sur,
    new Map([
      ["disco-2", { id: "disco-2", nombre: "", tipo: "local", donde: null, atributos: { inmutable: "desconectado", aislado: true, soporte: "Discos USB rotados" }, actualizado: new Date().toISOString(), por: "Ana Restrepo" }],
      // Plan 0.8.0 (B2, 14r): el mismo bucket que la nube B2 conectada en ALMACEN-SUR, marcado Inmutable 30 días: una sola ficha.
      ["destino-b2sur", { id: "destino-b2sur", nombre: "Backblaze del Sur", tipo: "b2", donde: "cafe-espejo", carpeta: null, atributos: { inmutable: "object_lock", bloqueo_dias: 30, tipo: "nube" }, actualizado: new Date().toISOString(), por: "Ana Restrepo" }],
    ]),
  ],
]);
/** Plantillas de copia (v1.20) por cliente: solo bytes cifrados por la consola. */
const plantillasMock = new Map<string, Map<string, { cifrado: string; actualizada: string; por: string }>>();
/** v1.52: ajustes de las etiquetas por cliente. Altamar empieza con «Servidores» en bermellón y sus avisos como críticos. */
const ajustesEtiquetasMock = new Map<string, T.AjusteEtiqueta[]>();
function ajustesEtiquetasDe(c: string): T.AjusteEtiqueta[] {
  if (!ajustesEtiquetasMock.has(c)) {
    const ahora = new Date().toISOString();
    ajustesEtiquetasMock.set(
      c,
      c === ID.altamar
        ? [{ nombre: "Servidores", color: 4, plantilla: null, avisos: { importancia: "critico" }, actualizada: ahora, por: "Ana Restrepo" }]
        : // 0.7.26 (bloque 8): en Café del Sur, «Servidor» en azul y «Contabilidad» en verde (en la otra consola, distintos).
          c === ID.sur
          ? [
              { nombre: "Contabilidad", color: 2, plantilla: null, avisos: null, actualizada: ahora, por: "Ana Restrepo" },
              { nombre: "Servidor", color: 0, plantilla: null, avisos: null, actualizada: ahora, por: "Ana Restrepo" },
            ]
          : [],
    );
  }
  return ajustesEtiquetasMock.get(c)!;
}

/**
 * 0.7.26 (bloque 8): los datos comunes del cliente. Café del Sur se compartió con la consola en
 * línea, que ya tenía otros colores y otro tipo para el «Disco 2»: tres diferencias por elegir y
 * una plantilla suya por traer.
 */
const datosComunesMock = new Map<string, DatosComunesCliente>();
/** 0.8.1 (H3): las llaves de acceso de cada cuenta (la de Ana con una de ejemplo). */
// 16h: las marcas «no llega a esa consola» de cada cliente.
const noLlegaMock = new Map<string, Record<string, Record<string, { motivo: string | null; por: string; cuando: string }>>>();
// 16k: sesiones de ejemplo (además de la actual) y plazos.
let plazosMock = { inactividad_horas: 8, maximo_horas: 24, recordar_dias: 14 };
const sesionesCerradasMock = new Set<string>();
function sesionesMockDe(cuenta: string, token: string) {
  const ahora = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  const actual = { id: `a${token.slice(0, 15).replace(/[^0-9a-f]/g, "0").padEnd(15, "0")}`, actual: true, navegador: "Chrome · Windows", ip: "192.0.2.10", creada: iso(ahora - 2 * 86_400_000), usada: iso(ahora), caduca: iso(ahora + 8 * 3_600_000), maximo: iso(ahora + 22 * 3_600_000), recordar: false, nueva: false };
  const ejemplos = estado.cuentas.find((c) => c.id === cuenta)?.correo === "ana@ejemplo.com"
    ? [
        { id: "b0000000000000000000000000000001", actual: false, navegador: "Safari · iPhone", ip: "198.51.100.7", creada: iso(ahora - 5 * 86_400_000), usada: iso(ahora - 3 * 3_600_000), caduca: iso(ahora + 4 * 86_400_000), maximo: iso(ahora + 9 * 86_400_000), recordar: true, nueva: false },
        { id: "b0000000000000000000000000000002", actual: false, navegador: "Firefox · Linux", ip: "203.0.113.25", creada: iso(ahora - 2 * 3_600_000), usada: iso(ahora - 40 * 60_000), caduca: iso(ahora + 7 * 3_600_000), maximo: iso(ahora + 22 * 3_600_000), recordar: false, nueva: true },
      ]
    : [];
  return [actual, ...ejemplos.filter((s) => !sesionesCerradasMock.has(s.id))];
}
const passkeysMock = new Map<string, { ref: string; nombre: string; creada: string; usada: string | null; dominio: string }[]>();
function passkeysDe(cuenta: string) {
  if (!passkeysMock.has(cuenta)) {
    const ana = estado.cuentas.find((c) => c.correo === DEMO.correo)?.id === cuenta;
    passkeysMock.set(cuenta, ana ? [{ ref: "0a1b2c3d4e5f6071", nombre: "Portátil de la oficina", creada: new Date(Date.now() - 40 * 86_400_000).toISOString(), usada: new Date(Date.now() - 3 * 86_400_000).toISOString(), dominio: "consola.ejemplo.com" }] : []);
  }
  return passkeysMock.get(cuenta)!;
}
function datosComunesDe(c: string): DatosComunesCliente {
  if (!datosComunesMock.has(c)) {
    const hace = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    const f = (x: Partial<FilaComun> & { clave: string }): FilaComun => ({ valor: null, cambiado: hace(30), consola: "Consola en línea", esta: false, por: "Bruno", semilla: true, estado: "conflicto", local: null, por_enviar: false, ...x });
    datosComunesMock.set(
      c,
      c === ID.sur
        ? {
            filas: [
              f({ clave: "etiqueta.color:servidor", valor: null, local: { nombre: "Servidor", color: 0 } }),
              f({ clave: "etiqueta.color:contabilidad", valor: { nombre: "Contabilidad", color: 1 }, local: { nombre: "Contabilidad", color: 2 } }),
              f({
                clave: "destino.regla:disco-2",
                valor: { clase: "local", atributos: { tipo: "fuera", aislado: true, aislado_dias: 14 } },
                local: { clase: "local", atributos: { inmutable: "desconectado", aislado: true, soporte: "Discos USB rotados" } },
              }),
              f({ clave: "etiqueta.color:caja", valor: { nombre: "Caja", color: 5 }, estado: "aplicado", semilla: false, cambiado: hace(120) }),
              // 0.8.1 (B5, 15pp): una observación de copia distinta en la otra consola.
              f({ clave: `nota.observacion:copia:${ID.caja}/caja`, valor: { texto: "Revisar los martes que el volcado de la caja terminó." }, local: { texto: "Copia de la caja: la revisa Luis." } }),
              f({ clave: "plantilla:pla-demo-sur", valor: { cifrado: "AAAA", sal: "c2FsLWRlLWxhLW90cmE=", cliente: "cliente-en-linea" }, estado: "por_traer", semilla: false }),
              // 0.8.2 (A5): el mismo servidor físico anotado distinto en la otra consola (un disco más).
              f({
                clave: "infra:servidor:hv-sur",
                valor: { nombre: "hv-sur", hipervisor: "hyperv", discos: [{ id: "b1", nombre: "Bahía 1", tipo: "ssd", tamano: 1e12 }, { id: "b2", nombre: "Bahía 2", tipo: "ssd", tamano: 1e12 }, { id: "b3", nombre: "Bahía 3", tipo: "hdd", tamano: 4e12 }], conjuntos: [{ id: "c1", nombre: "Espejo de datos", tipo: "raid1", miembros: ["b1", "b2"], capacidad: 1e12, estado: "bien" }] },
                local: { nombre: "hv-sur", hipervisor: "hyperv", discos: [{ id: "b1", nombre: "Bahía 1", tipo: "ssd", tamano: 1e12 }, { id: "b2", nombre: "Bahía 2", tipo: "ssd", tamano: 1e12 }], conjuntos: [{ id: "c1", nombre: "Espejo de datos", tipo: "raid1", miembros: ["b1", "b2"], capacidad: 1e12, estado: "bien" }] },
              }),
            ],
            sin_compartir: [],
          }
        : c === ID.altamar
          ? {
              // Plan 0.8.0 (D1, D2): dos sedes, sus equipos, dos categorías y un orden a mano.
              filas: [
                ["sede:norte-0a1b", { nombre: "Oficina Norte", notas: "Planta baja, junto a recepción", principal: true }],
                ["sede:sur-2c3d", { nombre: "Planta Sur", notas: "Nave de producción" }],
                [`sede.equipo:${ID.servidor}`, { sede: "norte-0a1b" }],
                [`sede.equipo:${ID.recepcion}`, { sede: "norte-0a1b" }],
                // 0.8.1 (H2, 15qq): lo anotado en el inventario de lo protegido.
                [`inventario:equipo:${ID.servidor}`, { responsable: "Luis Gómez", criticidad: "critica", datos_personales: true, rto_min: 240, rpo_min: 60, id_externo: "INV-0042" }],
                [`sede.equipo:${ID.contabilidad}`, { sede: "norte-0a1b" }],
                [`sede.equipo:${ID.archivos}`, { sede: "sur-2c3d" }],
                ["etiqueta.categoria:tipo-4e5f", { nombre: "Tipo", etiquetas: ["Servidores"] }],
                ["etiqueta.categoria:area-6a7b", { nombre: "Área", etiquetas: ["Recepción", "Contabilidad", "Gerencia"] }],
                ["orden.equipos:todos", { ids: [ID.servidor, ID.contabilidad, ID.recepcion, ID.archivos, ID.portatil] }],
                // 0.8.1 (B2, 15y): «Música» cambiado, un grupo propio y «Vídeo» quitado (los demás, de partida).
                ["exclusiones:musica", { nombre: "Música", reglas: ["*.mp3", "*.flac", "*.m4a", "*.wav", "*.ogg", "*.wma", "*.aac", "*.mid"] }],
                ["exclusiones:planos-7c8d", { nombre: "Planos antiguos", reglas: ["*.dwl", "*.dwl2", "*.bak", "Planos/Antiguos"] }],
                ["exclusiones:video", null],
              ].map(([clave, valor]) => f({ clave: clave as string, valor, estado: "aplicado", semilla: false, esta: true, consola: null, por: "Ana Restrepo", cambiado: hace(60 * 24) })),
              sin_compartir: [],
            }
          : { filas: [], sin_compartir: [] },
    );
  }
  return datosComunesMock.get(c)!;
}

/** Plan 0.8.0 (D1, D2): `GET /organizacion`, como el servidor (`crate::sedes`), de los datos comunes. */
function organizacionDe(c: string) {
  const o = {
    sedes: [] as { id: string; nombre: string; notas: string | null; principal: boolean }[],
    equipos: {} as Record<string, string>,
    destinos: {} as Record<string, string>,
    categorias: [] as { id: string; nombre: string; etiquetas: string[] }[],
    orden: [] as string[],
    exclusiones: [] as { id: string; nombre: string; reglas: string[] }[],
    exclusiones_quitadas: [] as string[],
    // 0.8.1 (H2): el inventario de lo protegido.
    inventario: {} as Record<string, unknown>,
  };
  for (const f of datosComunesDe(c).filas) {
    const v = f.valor as Record<string, unknown> | null;
    const [clase, ...resto] = f.clave.split(":");
    const sujeto = resto.join(":");
    // 0.8.1 (B2, 15y): un grupo de exclusiones quitado (null) se dice aparte.
    if (!v && clase === "exclusiones") o.exclusiones_quitadas.push(sujeto);
    if (!v) continue;
    if (clase === "exclusiones") o.exclusiones.push({ id: sujeto, nombre: String(v.nombre), reglas: (v.reglas as string[]) ?? [] });
    if (clase === "sede") o.sedes.push({ id: sujeto, nombre: String(v.nombre), notas: (v.notas as string) ?? null, principal: v.principal === true });
    else if (clase === "sede.equipo") o.equipos[sujeto] = String(v.sede);
    else if (clase === "sede.destino") o.destinos[sujeto] = String(v.sede);
    else if (clase === "etiqueta.categoria") o.categorias.push({ id: sujeto, nombre: String(v.nombre), etiquetas: (v.etiquetas as string[]) ?? [] });
    else if (clase === "orden.equipos") o.orden = (v.ids as string[]) ?? [];
    else if (clase === "inventario") o.inventario[sujeto] = v;
  }
  o.sedes.sort((a, b) => a.nombre.localeCompare(b.nombre));
  o.categorias.sort((a, b) => a.nombre.localeCompare(b.nombre));
  o.exclusiones.sort((a, b) => a.nombre.localeCompare(b.nombre));
  const existe = (s: string) => o.sedes.some((x) => x.id === s);
  for (const m of [o.equipos, o.destinos]) for (const k of Object.keys(m)) if (!existe(m[k])) delete m[k];
  return o;
}

/** El agente anuncia SAS v3 desde 0.7.10. */
function agenteConSasV3(v: string | null | undefined): boolean {
  const [a, b, c] = String(v ?? "0").split(".").map((x) => Number(x) || 0);
  return a > 0 || b > 7 || (b === 7 && c >= 10);
}

/** v1.48: el `codigo_hash` del cuerpo (64 hex, en minúsculas) o `null`; con otra forma, 422. */
function hashDelCuerpo(cuerpo: unknown): string | null {
  const h = (cuerpo as { codigo_hash?: unknown } | null)?.codigo_hash;
  if (h === undefined || h === null) return null;
  if (typeof h !== "string" || !/^[0-9a-fA-F]{64}$/.test(h)) throw err(422, "datos", "Código no válido.");
  return h.toLowerCase();
}

/** El «equipo» de un emparejamiento se une solo al cabo de `ms` (como si alguien instalara el agente). */
/** El código de 15 min de esa cuenta que aún sirve (abierto o unido), el más reciente. */
function codigoDe(c: string, cuenta: string, navegador = false): EmparejamientoMock | undefined {
  return estado.emparejamientos
    .filter((p) => p.cliente === c && p.por === cuenta && !p.nombre && (navegador || !p.codigo_hash) && (p.estado === "abierto" || p.estado === "unido") && Date.parse(p.caduca) > Date.now())
    .sort((a, b) => b.creado - a.creado)[0];
}

function unirSolo(p: EmparejamientoMock, nombre: string, so: string, ms: number) {
      setTimeout(() => {
        if (p.estado !== "abierto" || Date.parse(p.caduca) < Date.now()) return;
        const c = p.cliente;
        const secretaBox = x25519.utils.randomSecretKey();
        const secretaFirma = ed25519.utils.randomSecretKey();
        p.equipo = {
          id: randomUUID(),
          cliente: c,
          nombre,
          so,
          version_agente: p.nombre ? "0.7.10" : "0.7.0",
          box_pub: aB64(x25519.getPublicKey(secretaBox)),
          sign_pub: aB64(ed25519.getPublicKey(secretaFirma)),
          sal_equipo: aB64(randomBytes(16)),
          etiqueta: null,
          rol: "agente",
          modo: "gestionado",
          confirmado: false,
          conectado: true,
          ultimo_contacto: new Date().toISOString(),
          estado_servicio: "en_marcha",
          siguiente_seq: 1,
          // En el servidor, el 8000 suele estar ocupado: el agente propone otro (v1.19).
          resumen: { copias: [], repositorios: [], destinos: [], puerto_libre: nombre === "SRV-RESGUARDO" ? 8002 : 8000 },
          secretaBox,
          secretaFirma,
          verificador: null,
          kcfg: null,
          contrasenas: {},
          ultimoSeqAceptado: 0,
          intentosFallidos: 0,
          codigoEmparejamiento: p.codigo,
          informes: [],
          config: null,
        };
        p.estado = "unido";
      }, ms);
}

/** Plan 0.8.1, C4 (15d): la infraestructura de cada cliente (en memoria, como `infra:<cliente>` del servidor). */
const infraMock = new Map<string, Infraestructura>();
/** 0.8.2 (A5): como el servidor: si algún equipo la guarda para todas las consolas y lo que ocupa. */
const conComun = (c: string, i: Infraestructura): Infraestructura => ({
  ...i,
  comun: estado.equipos.some((e) => e.cliente === c && e.confirmado && (e.resumen?.admite as string[] | undefined)?.includes("infra_comun")),
  bytes_comunes: bytesInfra(i),
});
/**
 * La de un cliente. En el de ejemplo, un Proxmox («hv-01», con sus discos uno a uno, «tank» en
 * espejo y el SSD del sistema) con su almacén dentro, y el servidor de archivos (físico, con
 * Hyper-V) con su RAID de la controladora y sus Espacios de almacenamiento, donde vive RECEPCION.
 * En el otro, un anfitrión con su almacén. Todo inventado.
 */
function infraDe(c: string): Infraestructura {
  const ya = infraMock.get(c);
  if (ya) return ya;
  const T = 1_000_000_000_000;
  const sembrada =
    c === ID.altamar
      ? leerInfra({
          servidores: [
            {
              id: "hv-01",
              nombre: "hv-01",
              marca: "Marca X",
              modelo: "Servidor 1U",
              hipervisor: "proxmox",
              sede: "norte-0a1b",
              notas: "Rack de la oficina, abajo.",
              discos: [
                { id: "b1", nombre: "Bahía 1", tipo: "hdd", modelo: "Disco 4T", serie: "SN-EJ-0001", tamano: 4 * T, bahia: "1", estado: "bien" },
                { id: "b2", nombre: "Bahía 2", tipo: "hdd", modelo: "Disco 4T", serie: "SN-EJ-0002", tamano: 4 * T, bahia: "2", estado: "aviso", notas: "Avisos de sectores en marzo: vigilarlo." },
                { id: "m2", nombre: "SSD del sistema", tipo: "nvme", modelo: "NVMe 500G", tamano: 0.5 * T, bahia: "M.2" },
              ],
              conjuntos: [
                { id: "tank", nombre: "tank", tipo: "zfs_espejo", miembros: ["b1", "b2"], capacidad: 4 * T, estado: "bien" },
                { id: "ssd", nombre: "SSD del sistema", tipo: "disco", miembros: ["m2"], capacidad: 0.5 * T },
              ],
            },
            {
              id: "srv-archivos",
              nombre: "SERVIDOR-ARCHIVOS",
              marca: "HPE",
              modelo: "ProLiant DL380 Gen10 Plus",
              hipervisor: "hyperv",
              sede: "sur-2c3d",
              discos: [
                { id: "d0", nombre: "SSD del sistema", tipo: "ssd", modelo: "Disco SSD 240", tamano: 0.24 * T, bahia: "1", visto: "disco0", estado: "bien" },
                { id: "b2", nombre: "Bahía 2", tipo: "hdd", modelo: "Disco 4T", serie: "SN-EJ-1002", tamano: 4 * T, bahia: "2", estado: "bien" },
                { id: "b3", nombre: "Bahía 3", tipo: "hdd", modelo: "Disco 4T", serie: "SN-EJ-1003", tamano: 4 * T, bahia: "3", estado: "bien" },
                { id: "b4", nombre: "Bahía 4", tipo: "ssd", modelo: "Disco SSD 2T", tamano: 2 * T, bahia: "4" },
                { id: "b5", nombre: "Bahía 5", tipo: "ssd", modelo: "Disco SSD 2T", tamano: 2 * T, bahia: "5" },
              ],
              conjuntos: [
                { id: "dv2", nombre: "Disco virtual 2", tipo: "raid1", miembros: ["b2", "b3"], capacidad: 4 * T, estado: "bien", visto: "disco1" },
                { id: "datos", nombre: "Espacio de datos", tipo: "storage_spaces", miembros: ["b4", "b5"], capacidad: 2 * T, visto: "disco2" },
              ],
            },
          ],
          equipos: {
            [ID.servidor]: { servidor: "hv-01", conjunto: "ssd" },
            [ID.archivos]: { servidor: "srv-archivos" },
            [ID.recepcion]: { servidor: "srv-archivos", conjunto: "dv2", volumenes: [{ punto: "C:", disco: "d0" }] },
          },
          destinos: {
            [`zona:${ID.servidor}:principal`]: { servidor: "hv-01", conjunto: "tank" },
            "carpeta-d": { servidor: "srv-archivos", conjunto: "dv2" },
          },
        })
      : c === ID.sur
        ? leerInfra({
            servidores: [
              {
                id: "hv-sur",
                nombre: "hv-sur",
                hipervisor: "hyperv",
                discos: [
                  { id: "b1", nombre: "Bahía 1", tipo: "ssd", tamano: 1 * T },
                  { id: "b2", nombre: "Bahía 2", tipo: "ssd", tamano: 1 * T },
                ],
                conjuntos: [{ id: "c1", nombre: "Espejo de datos", tipo: "raid1", miembros: ["b1", "b2"], capacidad: 1 * T, estado: "bien" }],
              },
            ],
            equipos: { [ID.almacen]: { servidor: "hv-sur", conjunto: "c1" } },
            destinos: {},
          })
        : { ...INFRA_VACIA };
  const hay = sembrada.servidores.length > 0;
  const s = { ...sembrada, actualizada: hay ? new Date(Date.now() - 86_400_000 * 3).toISOString() : null, por: hay ? "Ana Restrepo" : null };
  infraMock.set(c, s);
  return s;
}

/** 0.8.1 (E2, H1): los ajustes de las restauraciones de un cliente, como el servidor (comunes a todas las consolas). */
function ajustesRestauraciones(c: string): T.Restauraciones["ajustes"] {
  const r = estado.recuperarRest.get(c);
  return { motivo_obligatorio: estado.ajustesRest.get(c) ?? true, comun: true, recuperar: { activo: r?.activo ?? false, max_mb: r?.max_mb ?? 1024, comun: !!r } };
}
