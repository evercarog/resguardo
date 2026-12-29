// Escenario de extremo a extremo de Resguardo con los programas DE VERDAD:
// resguardo-server y dos resguardo-agente (compilación de desarrollo, en modo
// de pruebas), restic y rest-server, hablando entre ellos por la red local
// (127.0.0.1) como en una oficina. «La consola» es este script, que usa la
// criptografía y la lógica de la consola (src/lib) contra la API real.
//
// Y, con un tercer servidor, «varias consolas a la vez» y «Mover a otra consola»
// (docs/consolas-multiples.md).
//
// Busca los fallos que no ven las pruebas unitarias: lo que la consola enseña
// después de una copia («0 versiones»), lo que tarda en llegar un cambio, lo
// que pasa al restaurar la consola, etc.
//
//   cargo build -p resguardo-servidor -p resguardo-agente --bins
//   cd consola && npm run e2e
//
// Variables (opcionales):
//   RESGUARDO_E2E_TARGET     carpeta con resguardo-server y resguardo-agente (src-tauri/target/debug)
//   RESGUARDO_E2E_BINARIOS   carpeta con restic y rest-server (Windows: src-tauri/binaries, con sus
//                            nombres de Tauri; Linux: la de scripts/fetch-binarios-linux.sh)
//   RESGUARDO_E2E_TMP        dónde crear la carpeta temporal (la del sistema)
//   RESGUARDO_E2E_MB         tamaño de los datos de prueba del equipo B (64)
//   RESGUARDO_E2E_CONSERVAR  1: no borrar la carpeta temporal al terminar (para mirar los registros)
//   RESGUARDO_E2E_OBLIGATORIO 1: sin restic o rest-server, fallar en vez de saltarse
//
// Todo corre como procesos normales, con carpetas temporales en <tmp>/e2e-<azar>/ y puertos
// libres en 127.0.0.1. Nunca toca servicios instalados ni ProgramData.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes } from "node:crypto";
import { cuerpoAlmacen, cuerpoEquipo, errorTrabajos, FRENO_DEFECTO, sinTrabajo, trabajosDelAlmacen, trabajosDelEquipo, type TrabajoEspejo } from "../../src/lib/espejoTrabajos";
import { esDestructiva } from "../../src/lib/cripto/ordenes";
import { spawnSync } from "node:child_process";
import { aB64, aleatorio } from "../../src/lib/cripto/bytes";
import { etiquetaEquipo, etiquetaValida, hashCodigo, kCfg, materialCliente } from "../../src/lib/cripto/claves";
import { ClaveNueva } from "../../src/lib/cambioClave";
import { crearCodigo, cuerpoAnadir, leerCodigo } from "../../src/lib/conexion";
import { anclaDe, comprobarAncla, leerAncla, lineaAncla } from "../../src/lib/auditoria";
import { fraseEquipo, otrasConsolas } from "../../src/lib/consolasCliente";
import { publicaRespaldo, salRespaldo } from "../../src/lib/cripto/respaldo";
import { almacenDe, nuevaClave, reglaParaOrden, seQuedan } from "../../src/lib/retencion";
import { vueltasDelRepo, type EntradaRetencion } from "../../src/lib/retencionDetalle";
import { bytesRepo, destinoDe, informeDe, nVersiones, proteccion } from "../../src/lib/repo";
import { proximaDe } from "../../src/lib/copia";
import { claveZona, destinosDelCliente, errorRespuestaZona, idDestinoZona, zonaDeDestino, zonasDe } from "../../src/lib/destinos";
import { destinoNubeCuerpo, opcionesRepoNuevo } from "../../src/lib/repoNuevo";
import { nubesDelEquipo } from "../../src/lib/nubesEquipo";
import { unirBusqueda, type PaginaBusqueda } from "../../src/lib/buscarArchivos";
import { pasoAlDia, reglaDeCopia } from "../../src/lib/regla321";
import { nombreEnAlmacen } from "../../src/lib/espejo";
import type * as TP from "../../src/lib/tiposPruebas";
import zlib from "node:zlib";
import { comentariosDe, conservadaDe, destinosConservar } from "../../src/lib/versionesNotas";
import { unaVezAhora } from "../../src/lib/copiaGuiada";
import { leerOrganizacion } from "../../src/lib/sedes";
import { cuerpoMover, cuerpoRutaNueva, equiposEnAlmacen, planOrden, rutasPendientes, type Movido } from "../../src/lib/nombres";
import { diferencia, pendiente, trozos, type DatosComunesCliente, type EntradaOrden } from "../../src/lib/datosComunes";
import type { Cliente, DestinoCatalogo, EntradaAuditoria, Equipo, Informe, Regla } from "../../src/lib/tipos";
import { generarCodigo, LARGO_PREPARADO } from "../../src/lib/codigo";
import { aConfirmar, esperando, revisar, type LoteDetalle } from "../../src/lib/despliegue";
import { ADMITE_RECUPERAR, propuesto } from "../../src/lib/sustituir";
import { argon2, Agente, binario, Consola, SesionE2E, Servidor } from "./actores";
// @ts-expect-error: módulo de Node en JavaScript, sin tipos.
import { firmarPruebas, semillaPruebas } from "../../../scripts/lib/minisign.mjs";
import { OyenteVivo } from "./vivo";
import { borrarCarpeta, BuzonSmtp, comprobar, dormir, EXE, ejecutar, esperar, Fallo, igual, log, paso, pasoEnCurso, pararTodo, puertoLibre, WIN } from "./entorno";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, "../../..");
const TARGET = process.env.RESGUARDO_E2E_TARGET ?? path.join(RAIZ, "src-tauri", "target", "debug");
const CORREO = "ana@ejemplo.com";
const CONTRASENA = "una contraseña bien larga para la consola";
// Con tildes: la consola y el agente la normalizan igual (NFC).
const CLAVE_ADMIN = "caballo batería grapa correcta";
// La de después de «Cambiar la clave de administración» (paso 8b).
const CLAVE_NUEVA = "otra clave de administración, bien larga";
const CLAVE_RESPALDO = "clave de respaldo de la consola, larga";

// ---------------------------------------------------------------------------
// Programas
// ---------------------------------------------------------------------------

function buscarBinarios(): { restic: string; restServer: string } | null {
  const dir = process.env.RESGUARDO_E2E_BINARIOS ?? path.join(RAIZ, "src-tauri", "binaries");
  const candidatos = (n: string) => [path.join(dir, `${n}${EXE}`), path.join(dir, `${n}-x86_64-pc-windows-msvc.exe`), path.join(dir, `${n}-x86_64-unknown-linux-gnu`)];
  const restic = candidatos("restic").find((p) => fs.existsSync(p)) ?? (WIN ? null : (spawnSync("sh", ["-c", "command -v restic"], { encoding: "utf8" }).stdout.trim() || null));
  const restServer = candidatos("rest-server").find((p) => fs.existsSync(p));
  return restic && restServer ? { restic, restServer } : null;
}

/** El archivo de código (`src/`, `Cargo.toml`) más reciente de esas carpetas de crates. */
function codigoMasNuevo(carpetas: string[]): { archivo: string; t: number } | null {
  let mejor: { archivo: string; t: number } | null = null;
  const ver = (p: string) => {
    const t = fs.statSync(p).mtimeMs;
    if (!mejor || t > mejor.t) mejor = { archivo: p, t };
  };
  const recorrer = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) recorrer(p);
      else if (/\.(rs|toml|json|sql)$/.test(e.name)) ver(p);
    }
  };
  for (const c of carpetas) {
    if (fs.existsSync(path.join(c, "Cargo.toml"))) ver(path.join(c, "Cargo.toml"));
    if (fs.existsSync(path.join(c, "src"))) recorrer(path.join(c, "src"));
  }
  return mejor;
}

const resticVersion = (restic: string) => ejecutar(restic, ["version"]).salida.trim();

// ---------------------------------------------------------------------------
// Utilidades del escenario
// ---------------------------------------------------------------------------

/** La ruta de restic de un archivo del equipo («/F/datos/x.txt» en Windows). */
const rutaRestic = (p: string) => (WIN ? `/${p[0].toUpperCase()}${p.slice(2).replace(/\\/g, "/")}` : p);

/** Datos de prueba: unos pocos archivos de texto conocidos y relleno aleatorio (no se comprime). */
function crearDatos(dir: string, mb: number) {
  fs.mkdirSync(path.join(dir, "Facturas"), { recursive: true });
  fs.mkdirSync(path.join(dir, "cache"), { recursive: true });
  fs.writeFileSync(path.join(dir, "Facturas", "factura-001.txt"), "Factura 001 · Cliente Café del Sur · 1.234,56 €\n".repeat(50));
  fs.writeFileSync(path.join(dir, "notas.md"), "# Notas\nAlgo importante.\n");
  fs.writeFileSync(path.join(dir, "borrador.tmp"), "esto no se copia");
  fs.writeFileSync(path.join(dir, "cache", "basura.bin"), randomBytes(1024));
  const relleno = path.join(dir, "Relleno");
  fs.mkdirSync(relleno, { recursive: true });
  const porArchivo = 4 * 1024 * 1024;
  for (let i = 0; i * porArchivo < mb * 1024 * 1024; i++) fs.writeFileSync(path.join(relleno, `parte-${String(i).padStart(3, "0")}.bin`), randomBytes(porArchivo));
}

function horaLocal(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

const HH = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:00`;

// ---------------------------------------------------------------------------
// El escenario
// ---------------------------------------------------------------------------

async function principal() {
  const bins = buscarBinarios();
  if (!bins) {
    const m = "No hay restic y rest-server (RESGUARDO_E2E_BINARIOS, src-tauri/binaries o restic en el PATH): escenario saltado.";
    if (process.env.RESGUARDO_E2E_OBLIGATORIO === "1") throw new Fallo(m);
    console.log(`SALTADO: ${m}`);
    return;
  }
  for (const b of ["resguardo-server", "resguardo-agente"]) {
    comprobar(fs.existsSync(binario(TARGET, b)), `Falta ${binario(TARGET, b)}: compila antes con «cargo build -p resguardo-servidor -p resguardo-agente --bins».`);
  }
  // Un binario anterior a su código (p. ej. solo se recompiló el servidor) prueba otra cosa
  // y falla lejos de la causa: mejor decirlo aquí (como cargo, por la fecha de los archivos).
  if (process.env.RESGUARDO_E2E_BINARIOS_VIEJOS !== "1") {
    const fuentes: Record<string, string[]> = { "resguardo-server": ["servidor", "motor", "protocolo"], "resguardo-agente": ["agente", "motor", "protocolo"] };
    for (const [b, crates] of Object.entries(fuentes)) {
      const nuevo = codigoMasNuevo(crates.map((k) => path.join(RAIZ, "crates", k)));
      const t = fs.statSync(binario(TARGET, b)).mtimeMs;
      comprobar(
        !nuevo || nuevo.t <= t,
        `${binario(TARGET, b)} es anterior a su código (${path.relative(RAIZ, nuevo?.archivo ?? "")}): compila antes con «cargo build -p resguardo-servidor -p resguardo-agente --bins» (o RESGUARDO_E2E_BINARIOS_VIEJOS=1 para probarlo igual).`,
      );
    }
  }
  const base = fs.mkdtempSync(path.join(process.env.RESGUARDO_E2E_TMP ?? os.tmpdir(), "e2e-"));
  const dir = (...p: string[]) => path.join(base, ...p);
  const registros = dir("registros");
  fs.mkdirSync(registros, { recursive: true });
  console.log(`Carpeta del escenario: ${base}`);
  console.log(`restic: ${resticVersion(bins.restic)}`);

  // El agente busca restic y rest-server junto a él: una carpeta con los tres.
  const binDir = dir("bin");
  fs.mkdirSync(binDir);
  fs.copyFileSync(binario(TARGET, "resguardo-agente"), binario(binDir, "resguardo-agente"));
  fs.copyFileSync(bins.restic, binario(binDir, "restic"));
  fs.copyFileSync(bins.restServer, binario(binDir, "rest-server"));
  if (!WIN) for (const b of ["resguardo-agente", "restic", "rest-server"]) fs.chmodSync(binario(binDir, b), 0o755);
  // Tarea 4a (paso 3c): el rclone que acompaña al agente, para una copia derivada por rclone.
  const rclone = [path.dirname(bins.restic), path.join(RAIZ, "src-tauri", "binaries")]
    .flatMap((d) => [path.join(d, `rclone${EXE}`), path.join(d, "rclone-x86_64-pc-windows-msvc.exe"), path.join(d, "rclone-x86_64-unknown-linux-gnu")])
    .find((p) => fs.existsSync(p));
  if (rclone) {
    fs.copyFileSync(rclone, binario(binDir, "rclone"));
    if (!WIN) fs.chmodSync(binario(binDir, "rclone"), 0o755);
  }
  const agenteBin = binario(binDir, "resguardo-agente");
  const resticBin = binario(binDir, "restic");
  const servidorBin = binario(TARGET, "resguardo-server");

  let ok = false;
  const buzon = new BuzonSmtp(registros);
  try {
    await buzon.abrir();
    const s1 = new Servidor("Servidor 1", servidorBin, dir("servidor-1"), await puertoLibre(), path.join(registros, "servidor-1.log"));
    const A = new Agente("ALMACEN-A", agenteBin, dir("agente-a"), path.join(registros, "agente-a.log"));
    const B = new Agente("EQUIPO-B", agenteBin, dir("agente-b"), path.join(registros, "agente-b.log"));
    const datosB = dir("datos-b");
    const almacen = dir("almacen-a");
    const mb = Number(process.env.RESGUARDO_E2E_MB ?? 64);
    crearDatos(datosB, mb);

    // -----------------------------------------------------------------------
    paso("1. Resguardo Server: primer arranque, cuenta de propietario con TOTP y un cliente");
    await s1.arrancar();
    const consola = new Consola(s1);
    await consola.primerArranque(CORREO, "Ana", CONTRASENA);
    const c: Cliente = await consola.ok("POST", "/api/clientes", { nombre: "Café del Sur", espera_min_horas: 1 });
    comprobar(c.sal_cliente, "El cliente nuevo trae su sal", c);
    Object.assign(c, await consola.ok("GET", `/api/clientes/${c.id}`));
    log(`Cliente «${c.nombre}» (${c.id})`);

    // -----------------------------------------------------------------------
    paso("2. Dos agentes: A guarda copias, B es un equipo normal (emparejados con SAS v3)");
    // A con el instalador listo armado en el navegador (v1.48); B con el código de la forma de antes
    // (lo genera el servidor: consolas anteriores). B se vuelve a vincular en el paso 7 con el código
    // de 15 min generado en el navegador.
    const eqA = await consola.emparejar(c, A, CLAVE_ADMIN, "instalador");
    const eqB = await consola.emparejar(c, B, CLAVE_ADMIN, "servidor");
    const puertoAlmacen = await puertoLibre();
    await consola.hecha(c, eqA.id, "guarda_copias", { activo: true, carpeta: almacen, puerto: puertoAlmacen, solo_red_local: true }, { claveAdmin: CLAVE_ADMIN });
    // La consola ofrece «Copiar en ALMACEN-A» cuando su resumen dice que guarda copias.
    const almacenListo = await esperar("que el resumen de A diga que guarda copias", async () => {
      const e = await consola.equipo(c, eqA.id);
      return e.resumen?.guarda_copias?.activo && e.rol === "almacenamiento" ? e : null;
    }, { plazo: 30_000 });
    igual(almacenListo.resumen!.guarda_copias!.puerto, puertoAlmacen, "Puerto del almacén en el resumen");
    log(`A guarda copias en ${almacen} (puerto ${puertoAlmacen})`);

    // -----------------------------------------------------------------------
    paso("3. B copia en el almacén de A: «Copiar en», copia con horario y exclusiones, «Copiar ahora»");
    interface Acceso {
      usuario: string;
      contrasena: string;
      destino: { tipo: "rest"; donde: string; usuario: string; secreto: string; ca_pem: string };
      huella_tls: string;
    }
    const acceso = await consola.hechaSellada<Acceso>(c, eqA.id, "guarda_copias", { anadir: eqB.id }, { claveAdmin: CLAVE_ADMIN });
    comprobar(acceso.destino?.ca_pem?.includes("BEGIN CERTIFICATE") && acceso.huella_tls, "El acceso sellado trae la autoridad del almacén", acceso);
    const repoId = `almacen-a-${randomBytes(2).toString("hex")}`;
    const contrasenaRepo = Buffer.from(aleatorio(32)).toString("base64url");
    await consola.hecha(
      c,
      eqB.id,
      "crear_repositorio",
      {
        id: repoId,
        nombre: "Copias en ALMACEN-A",
        contrasena: contrasenaRepo,
        // Como CopiarEnAlmacen.svelte (v1.30: con `equipo_almacen`).
        destino: {
          id: `almacen-${eqA.id.slice(0, 8)}`,
          nombre: eqA.nombre,
          tipo: "rest",
          donde: acceso.destino.donde,
          usuario: acceso.destino.usuario,
          secreto: acceso.destino.secreto,
          ca_pem: acceso.destino.ca_pem,
          equipo_almacen: eqA.id,
        },
      },
      { claveAdmin: CLAVE_ADMIN },
      {},
      120_000,
    );
    // Sin esperar al informe de 5 minutos: el repositorio nuevo sale ya en el resumen.
    const conRepo = await esperar("el repositorio nuevo en el resumen de B", async () => {
      const e = await consola.equipo(c, eqB.id);
      return e.resumen?.repositorios?.find((r) => r.id === repoId) ? e : null;
    }, { plazo: 20_000 });
    // v1.30: el destino dice de qué almacén es (la consola ya no tiene que adivinarlo por el nombre).
    const destinoB = destinoDe(conRepo.resumen?.destinos, conRepo.resumen!.repositorios!.find((r) => r.id === repoId));
    igual(destinoB?.equipo_almacen, eqA.id, "El resumen de B dice que el destino es el almacén de A (equipo_almacen)");

    const ahora = new Date();
    const horaCopia = HH(new Date(ahora.getTime() + 3 * 3600_000));
    const copia = {
      id: "documentos",
      nombre: "Documentos",
      repo: repoId,
      carpetas: [datosB],
      exclusiones: ["*.tmp", "cache"],
      horario: { dias: [1, 2, 3, 4, 5, 6, 7], horas: [horaCopia], reglas: [{ tipo: "horas", dias: [1, 2, 3, 4, 5, 6, 7], horas: [horaCopia] }, { tipo: "mensual", dia: -1, hora: "23:30" }] },
      activa: true,
      gancho: null,
      solo_si_cambios: true,
    };
    await consola.hecha(c, eqB.id, "config", { config: { v: 1, copias: [copia] } }, { claveAdmin: CLAVE_ADMIN });
    await esperar("la copia en el resumen de B, con su próxima vez", async () => {
      const k = (await consola.equipo(c, eqB.id)).resumen?.copias?.find((x) => x.id === "documentos");
      return k?.proxima ? k : null;
    }, { plazo: 20_000 });

    // «Modo discreto» en B (agent.json, lo que pone un administrador en el equipo): la subida a
    // destinos remotos, limitada. Así la copia dura unos segundos y se ve su progreso en vivo
    // (el agente lo manda cada 5 s), y de paso se prueba el límite.
    const p2 = (n: number) => String(n).padStart(2, "0");
    const hm = (d: Date) => `${p2(d.getHours())}:${p2(d.getMinutes())}`;
    const cfgB = JSON.parse(fs.readFileSync(path.join(B.dir, "agent.json"), "utf8"));
    cfgB.discreet = { days: [0, 1, 2, 3, 4, 5, 6], from: hm(new Date(Date.now() - 3600_000)), to: hm(new Date(Date.now() + 3 * 3600_000)), upload_kib: 4096 };
    fs.writeFileSync(path.join(B.dir, "agent.json"), JSON.stringify(cfgB, null, 2));

    // «Copiar ahora» y el progreso en vivo (lo que pinta la barra de la consola).
    const antes = Date.now();
    const vistas: any[] = [];
    let siguiendo = true;
    const seguir = (async () => {
      while (siguiendo) {
        const p = await consola.ok("GET", `/api/clientes/${c.id}/progreso`).catch(() => []);
        for (const x of p as { equipo: string; tareas: any[] }[]) if (x.equipo === eqB.id) vistas.push(...x.tareas);
        await dormir(300);
      }
    })();
    await consola.hecha(c, eqB.id, "copiar_ahora", { copia: "documentos", repo: repoId });
    const ultima = await esperar("que termine la copia de B", async () => {
      const k = (await consola.equipo(c, eqB.id)).resumen?.copias?.find((x) => x.id === "documentos");
      return k?.ultima && new Date(k.ultima.cuando).getTime() >= antes - 5_000 ? k.ultima : null;
    }, { plazo: 180_000, cada: 1000 });
    const finVisto = Date.now();
    siguiendo = false;
    await seguir;
    igual(ultima.estado, "ok", `La copia terminó bien (${ultima.mensaje ?? ""})`);
    const copias = vistas.filter((t) => t.tipo === "copia" && t.repo === repoId);
    log(`Progreso en vivo: ${copias.length} mensajes (${[...new Set(copias.map((t) => t.fase))].join(", ")})`);
    comprobar(copias.length > 0, "La consola vio el progreso en vivo de la copia");
    comprobar(copias.some((t) => ["escaneando", "subiendo", "terminando"].includes(t.fase) && t.bytes_total > 0), "Con cifras de restic", copias.slice(-3));

    // Lo que enseña la consola: versiones, tamaño, próxima vez, cifras de la vuelta y salud de la protección.
    const vista = await esperar("versiones > 0 en lo que ve la consola", async () => {
      const e = await consola.equipo(c, eqB.id);
      const r = e.resumen?.repositorios?.find((x) => x.id === repoId);
      const inf = informeDe(e.ultimo_informe as any, repoId);
      return r && nVersiones(r, inf) > 0 && bytesRepo(r, inf) && inf?.ejecuciones?.length ? { e, r, inf } : null;
    }, { plazo: 60_000, cada: 500 });
    // v1.30: el informe de cuando termina la copia ya lleva sus versiones (antes llegaban 15–35 s después).
    const retraso = Date.now() - finVisto;
    log(`Versiones en la consola ${(retraso / 1000).toFixed(1)} s después de ver terminar la copia`);
    comprobar(retraso < 5_000, `Las versiones llegan con el final de la copia, no en el informe siguiente (${retraso} ms)`);
    const k = vista.e.resumen!.copias!.find((x) => x.id === "documentos")!;
    const proxima = proximaDe(k, vista.e.ultimo_informe as any);
    comprobar(proxima && new Date(proxima).getTime() > Date.now(), "Próxima copia en el futuro", { proxima });
    const vuelta = vista.inf!.ejecuciones[0];
    comprobar(vuelta.resultado === "ok" && vuelta.duracion_s !== null && (vuelta.anadido ?? 0) > 0 && (vuelta.archivos_nuevos ?? 0) > 0, "Cifras de la vuelta (añadido, archivos, duración)", vuelta);
    const prot = proteccion(vista.inf);
    comprobar(prot && prot.total > 0 && prot.puntuacion > 0, "Salud de la protección", vista.inf?.proteccion);
    log(`Consola: ${nVersiones(vista.r, vista.inf)} versiones · ${bytesRepo(vista.r, vista.inf)} B · próxima ${proxima} · protección ${prot.puntuacion}/${prot.total}`);

    /** «Copiar ahora» en B y espera a que termine: devuelve `ultima` de la copia en el resumen. */
    const copiarAhora = async (srvConsola: Consola, cl: Cliente, plazo = 180_000) => {
      const desde = Date.now();
      // La vuelta anterior no cuenta (puede haber terminado justo antes de la orden).
      const anterior = (await srvConsola.equipo(cl, eqB.id)).resumen?.copias?.find((x) => x.id === "documentos")?.ultima?.cuando;
      await srvConsola.hecha(cl, eqB.id, "copiar_ahora", { copia: "documentos", repo: repoId });
      return esperar("que termine la copia de B", async () => {
        const k = (await srvConsola.equipo(cl, eqB.id)).resumen?.copias?.find((x) => x.id === "documentos");
        return k?.ultima && k.ultima.cuando !== anterior && new Date(k.ultima.cuando).getTime() >= desde - 1_000 ? k.ultima : null;
      }, { plazo, cada: 1000 });
    };
    const secretosRepo = { repo: { repo: repoId, contrasena: contrasenaRepo } };
    /** La carpeta del repositorio de B en el almacén (cambia en 3a). */
    let carpetaB = repoId;

    // -----------------------------------------------------------------------
    paso("3a. Nombres legibles (plan 0.8.0, B1): renombrar el repositorio y «Ordenar nombres de carpeta» en el almacén y en B");
    {
      // Renombrar: lo guarda B y sale en su resumen (igual en todas sus consolas). La carpeta no cambia.
      await consola.hecha(c, eqB.id, "nombre_repositorio", { repo: repoId, nombre: "Contabilidad" });
      await esperar("el nombre nuevo en el resumen de B", async () => ((await consola.equipo(c, eqB.id)).resumen?.repositorios?.find((r) => r.id === repoId)?.nombre === "Contabilidad" ? true : null), { plazo: 20_000 });
      // Ordenar: el usuario de B es su id y la carpeta, la del nombre del almacén.
      const [eA, eB] = await Promise.all([consola.equipo(c, eqA.id), consola.equipo(c, eqB.id)]);
      const en = equiposEnAlmacen(eA, [eA, eB]).find((x) => x.equipo.id === eqB.id)!;
      const plan = planOrden(en);
      igual([plan.usuario, plan.repos.map((r) => [r.de, r.propuesta])], [true, [[repoId, "contabilidad"]]], "Qué se ordena: la carpeta de B y la de «Contabilidad»");
      const r = await consola.hecha(c, eqA.id, "guarda_copias", cuerpoMover(en, plan), { claveAdmin: CLAVE_ADMIN }, {}, 180_000);
      const movido = (JSON.parse(r.detalle ?? "{}") as { mover?: Movido }).mover!;
      comprobar(/-[0-9a-f]{4}$/.test(movido.usuario?.a ?? "") && movido.repos[0]?.a === "contabilidad", "El almacén movió las dos carpetas", movido);
      comprobar(fs.existsSync(path.join(almacen, movido.usuario!.a, "contabilidad", "config")) && !fs.existsSync(path.join(almacen, acceso.destino.usuario)), "En el disco del almacén, con los nombres nuevos");
      // Hasta que B pone la ruta nueva, la consola lo ve pendiente.
      const pend = await esperar("la ruta pendiente de B", async () => {
        const a2 = await consola.equipo(c, eqA.id);
        const p = rutasPendientes(a2, [a2, await consola.equipo(c, eqB.id)]);
        return p.length ? p : null;
      }, { plazo: 30_000 });
      igual(pend[0].cuerpo, cuerpoRutaNueva(en, movido), "La consola sabe qué le falta a B");
      await consola.hecha(c, eqB.id, "cambiar_destino", cuerpoRutaNueva(en, movido)!, { claveAdmin: CLAVE_ADMIN }, {}, 120_000);
      const despues = await esperar("la ruta nueva en el resumen de B", async () => {
        const e = await consola.equipo(c, eqB.id);
        return e.resumen?.repositorios?.find((x) => x.id === repoId)?.ruta === "contabilidad" ? e : null;
      }, { plazo: 20_000 });
      const a3 = await consola.equipo(c, eqA.id);
      igual(rutasPendientes(a3, [a3, despues]).length, 0, "Ya no queda nada pendiente");
      acceso.destino.donde = acceso.destino.donde.replace(`/${acceso.destino.usuario}/`, `/${movido.usuario!.a}/`);
      acceso.destino.usuario = movido.usuario!.a;
      carpetaB = "contabilidad";
      const tras = await copiarAhora(consola, c);
      igual(tras.estado, "ok", `B sigue copiando con la ruta nueva (${tras.mensaje ?? ""})`);
    }

    // -----------------------------------------------------------------------
    paso("3b. Otra zona en el almacén de A (tarea 7b): «Disco E» con su puerto; B copia también allí");
    {
      const resumenA = (await consola.equipo(c, eqA.id)).resumen;
      comprobar(resumenA?.admite?.includes("zonas_almacen"), "El almacén dice que admite zonas", resumenA?.admite);
      const carpetaE = dir("almacen-a-disco-e");
      const puertoE = await puertoLibre();
      // Dentro de la carpeta del almacén, no: el agente lo rechaza.
      const mal = await consola.resultado(c, eqA.id, await consola.mandar(c, eqA.id, "guarda_copias", { zona: { carpeta: path.join(almacen, "dentro"), puerto: puertoE } }, { claveAdmin: CLAVE_ADMIN }));
      igual(mal.estado, "fallida", `Una zona dentro de la carpeta del almacén se rechaza (${mal.mensaje ?? ""})`);
      const r = await consola.hecha(c, eqA.id, "guarda_copias", { zona: { nombre: "Disco E", carpeta: carpetaE, puerto: puertoE } }, { claveAdmin: CLAVE_ADMIN }, {}, 60_000);
      log(`Zona: ${r.mensaje}`);
      const zona = await esperar("la zona en el resumen de A, en marcha", async () => {
        const z = (await consola.equipo(c, eqA.id)).resumen?.guarda_copias?.zonas?.find((x) => x.puerto === puertoE);
        return z?.escucha ? z : null;
      }, { plazo: 30_000 });
      igual([zona.nombre, zona.carpeta, zona.usuarios], ["Disco E", carpetaE, 0], "La zona con su nombre, su carpeta y sin equipos todavía");
      // El acceso de B en esa zona: su propio usuario, por el puerto de la zona (lo comprueba la consola).
      const accesoE = await consola.hechaSellada<{ usuario: string; zona?: string; destino: { donde: string; usuario: string; secreto: string; ca_pem: string } }>(
        c,
        eqA.id,
        "guarda_copias",
        // B1: con `nombre`, una carpeta legible («<equipo>-xxxx»).
        { anadir: eqB.id, zona: zona.id, nombre: eqB.nombre },
        { claveAdmin: CLAVE_ADMIN },
      );
      const vista = zonasDe(await consola.equipo(c, eqA.id)).find((z) => z.id === zona.id)!;
      igual(errorRespuestaZona(accesoE, vista), null, "La respuesta es de la zona pedida y por su puerto");
      comprobar(accesoE.usuario !== acceso.usuario, "En la zona, B tiene otro usuario (únicos en todo el almacén)", [accesoE.usuario, acceso.usuario]);
      comprobar(/-[0-9a-f]{4}$/.test(accesoE.usuario) && !accesoE.usuario.includes(eqB.id.slice(0, 8)), "Con el nombre del equipo y un sufijo, no su id", accesoE.usuario);
      const repoE = `disco-e-${randomBytes(2).toString("hex")}`;
      const contrasenaE = Buffer.from(aleatorio(32)).toString("base64url");
      await consola.hecha(
        c,
        eqB.id,
        "crear_repositorio",
        {
          id: repoE,
          nombre: "Copias en ALMACEN-A · Disco E",
          contrasena: contrasenaE,
          // Como CopiarEnAlmacen.svelte con una zona.
          destino: { id: idDestinoZona(eqA.id, zona.id), nombre: `${eqA.nombre} · Disco E`, tipo: "rest", donde: accesoE.destino.donde, usuario: accesoE.destino.usuario, secreto: accesoE.destino.secreto, ca_pem: accesoE.destino.ca_pem, equipo_almacen: eqA.id },
        },
        { claveAdmin: CLAVE_ADMIN },
        {},
        120_000,
      );
      const copiaE = { ...copia, id: "documentos-e", nombre: "Documentos a Disco E", repo: repoE };
      await consola.hecha(c, eqB.id, "config", { config: { v: 1, copias: [copia, copiaE] } }, { claveAdmin: CLAVE_ADMIN });
      const desde = Date.now();
      await consola.hecha(c, eqB.id, "copiar_ahora", { copia: "documentos-e", repo: repoE });
      const ultimaE = await esperar("que termine la copia de B en la zona", async () => {
        const k = (await consola.equipo(c, eqB.id)).resumen?.copias?.find((x) => x.id === "documentos-e");
        return k?.ultima && new Date(k.ultima.cuando).getTime() >= desde - 5_000 ? k.ultima : null;
      }, { plazo: 180_000, cada: 1000 });
      igual(ultimaE.estado, "ok", `La copia en la zona terminó bien (${ultimaE.mensaje ?? ""})`);
      comprobar(fs.existsSync(path.join(carpetaE, accesoE.usuario, repoE, "config")), "El repositorio está en la carpeta de la zona");
      comprobar(!fs.existsSync(path.join(almacen, accesoE.usuario)), "Y no en la carpeta principal del almacén");
      // El resumen de A dice que un equipo copia en la zona (sale tras la orden `anadir`; la lista de
      // repositorios de cada zona llega con su informe periódico, como la de la principal).
      await esperar("un equipo en la zona, en el resumen de A", async () => {
        const z = (await consola.equipo(c, eqA.id)).resumen?.guarda_copias?.zonas?.find((x) => x.id === zona.id);
        return z?.usuarios === 1 ? z : null;
      }, { plazo: 30_000 });
      // «Se guarda en» y el destino de la consola: dentro de esa zona.
      const eqBAhora = await consola.equipo(c, eqB.id);
      const eqAAhora = await consola.equipo(c, eqA.id);
      const dE = destinoDe(eqBAhora.resumen?.destinos, eqBAhora.resumen?.repositorios?.find((x) => x.id === repoE));
      igual(zonaDeDestino(dE, [eqAAhora, eqBAhora])?.id, zona.id, "La consola reconoce el destino de B como la zona E de A");
      // El catálogo de destinos (7a): un nombre para la zona, en claro y sin secretos.
      await consola.ok("PUT", `/api/clientes/${c.id}/destinos/${encodeURIComponent(claveZona(eqA.id, zona.id))}`, { nombre: "Almacén · Disco E", tipo: "zona" });
      const catalogo = await consola.ok<DestinoCatalogo[]>("GET", `/api/clientes/${c.id}/destinos`);
      igual(destinosDelCliente([eqAAhora, eqBAhora], catalogo).find((v) => v.clave === claveZona(eqA.id, zona.id))?.nombre, "Almacén · Disco E", "El nombre del catálogo se ve en la zona");
      // Tarea 8: el sistema de archivos de la zona (solo un dato) y la regla 3-2-1-1-0 de la copia de B en ella.
      const zE = eqAAhora.resumen?.guarda_copias?.zonas?.find((x) => x.id === zona.id);
      comprobar(typeof zE?.sistema_archivos === "string" && zE.sistema_archivos.length > 0, "El almacén dice el sistema de archivos de la zona", zE);
      const urlZona = `/api/clientes/${c.id}/destinos/${encodeURIComponent(claveZona(eqA.id, zona.id))}`;
      await consola.ok("PUT", urlZona, { nombre: "Almacén · Disco E", tipo: "zona", atributos: { inmutable: "instantaneas" } });
      // Renombrar sin `atributos` (como una consola anterior) no los borra.
      await consola.ok("PUT", urlZona, { nombre: "Almacén · Disco E (zona)", tipo: "zona" });
      const catalogo8 = await consola.ok<DestinoCatalogo[]>("GET", `/api/clientes/${c.id}/destinos`);
      igual(catalogo8.find((x) => x.id === claveZona(eqA.id, zona.id))?.atributos, { inmutable: "instantaneas" }, "Lo marcado para la regla 3-2-1 se queda al renombrar");
      const kE = eqBAhora.resumen?.copias?.find((x) => x.id === "documentos-e");
      const rcE = kE ? reglaDeCopia(eqBAhora, kE, [eqAAhora, eqBAhora], null, catalogo8, Date.now()) : null;
      igual(
        rcE?.pasos.map((p) => [p.lugar, p.inmutable, p.porDefecto.inmutable, pasoAlDia(p, Date.now())]),
        [["oficina", "instantaneas", "solo_anadir", true]],
        "La regla ve la copia de B en la zona E: otro equipo de la oficina, al día y con lo marcado",
      );
      igual(rcE?.regla.avisos, ["inmutable_local"], "…y avisa de que lo inmutable es local");
      log(`B copia también en «Disco E» (puerto ${puertoE}, usuario ${accesoE.usuario})`);

      // ---------------------------------------------------------------------
      paso("3b2. Sedes (plan 0.8.0, D1): A en «Oficina Norte», B en «Planta Sur»; la regla dice «fuera» según la sede");
      {
        const ahora = () => new Date().toISOString();
        const sedes = [
          { clave: "sede:norte-e2e", valor: { nombre: "Oficina Norte", principal: true } },
          { clave: "sede:sur-e2e", valor: { nombre: "Planta Sur" } },
          { clave: `sede.equipo:${eqA.id}`, valor: { sede: "norte-e2e" } },
          { clave: `sede.equipo:${eqB.id}`, valor: { sede: "sur-e2e" } },
        ];
        const r = (await consola.ok("POST", `/api/clientes/${c.id}/datos-comunes`, { entradas: sedes })) as { entradas: EntradaOrden[] };
        igual(r.entradas.length, 4, "Las sedes y la sede de los dos equipos se guardan en el servidor");
        const org = () => consola.ok("GET", `/api/clientes/${c.id}/organizacion`).then(leerOrganizacion);
        const o1 = await org();
        igual([o1.sedes.map((s) => s.nombre), o1.equipos[eqA.id], o1.equipos[eqB.id]], [["Oficina Norte", "Planta Sur"], "norte-e2e", "sur-e2e"], "La organización del cliente las dice");
        // Al agente: la lista de sedes sin clave; la sede de un equipo, solo con la clave de administración.
        comprobar((await consola.equipo(c, eqB.id)).resumen?.admite?.includes("sedes"), "B guarda las sedes (admite «sedes»)");
        const conHora = (x: { clave: string; valor: unknown }) => ({ ...x, cambiado: ahora() });
        await consola.hecha(c, eqB.id, "datos_cliente", { entradas: sedes.slice(0, 2).map(conHora) });
        const sinClave = await consola.resultado(c, eqB.id, await consola.mandar(c, eqB.id, "datos_cliente", { entradas: sedes.slice(2).map(conHora) }));
        comprobar(sinClave.estado === "fallida" && /clave de administración/.test(sinClave.mensaje ?? ""), "La sede de un equipo sin la clave de administración: el equipo la rechaza", sinClave);
        await consola.hecha(c, eqB.id, "datos_cliente_admin", { entradas: sedes.slice(2).map(conHora) }, { claveAdmin: CLAVE_ADMIN });
        const regla = async () => {
          const [eA, eB] = [await consola.equipo(c, eqA.id), await consola.equipo(c, eqB.id)];
          const k = eB.resumen?.copias?.find((x) => x.id === "documentos-e");
          return k ? reglaDeCopia(eB, k, [eA, eB], null, catalogo8, Date.now(), await org()) : null;
        };
        const fueraDe = (x: Awaited<ReturnType<typeof regla>>) => x?.regla.partes.find((p) => p.id === "fuera")?.valor;
        const r1 = await regla();
        igual([r1?.entrada.origen.sede, r1?.pasos[0].sede, fueraDe(r1)], ["sur-e2e", "norte-e2e", 1], "B (Planta Sur) copia en la zona E de A (Oficina Norte): fuera del sitio");
        igual(r1?.regla.avisos, [], "…y lo inmutable ya no está todo en el sitio");
        // La zona E en la sede de B: en el sitio otra vez.
        const zonaE = claveZona(eqA.id, zona.id);
        await consola.ok("POST", `/api/clientes/${c.id}/datos-comunes`, { entradas: [{ clave: `sede.destino:${zonaE}`, valor: { sede: "sur-e2e" } }] });
        const r2 = await regla();
        igual([r2?.pasos[0].sede, fueraDe(r2), r2?.regla.avisos], ["sur-e2e", 0, ["inmutable_local"]], "La zona E puesta en Planta Sur: en el sitio para B");
        // Se quitan para no cambiar lo que comprueban los pasos siguientes (sin sedes, como siempre).
        await consola.ok("POST", `/api/clientes/${c.id}/datos-comunes`, { entradas: [...sedes, { clave: `sede.destino:${zonaE}`, valor: null }].map((x) => ({ clave: x.clave, valor: null })) });
        const o3 = await org();
        igual([o3.sedes.length, Object.keys(o3.equipos).length, fueraDe(await regla())], [0, 0, 0], "Sin sedes, la regla vuelve a mirar el tipo del destino");
        log("Sedes: «fuera» según la sede del equipo y la del destino");
      }

      // ---------------------------------------------------------------------
      paso("3c. Copias en cadena (tarea 7, parte B): Documentos → zona D; después → zona E; espejo E → D; copia derivada por rclone con otra contraseña");
      const eqBVer = await consola.equipo(c, eqB.id);
      comprobar(["cadenas", "derivadas", "filtros", "nube_equipo"].every((x) => eqBVer.resumen?.admite?.includes(x)), "B admite cadenas, derivadas, filtros y nubes en el equipo", eqBVer.resumen?.admite);
      comprobar(eqAAhora.resumen?.admite?.includes("espejo_zonas"), "A admite el espejo por zonas", eqAAhora.resumen?.admite);
      // 1. «Después de la anterior»: la copia a la zona E empieza cuando termina bien la de la zona D.
      // (Una copia aparte al mismo repositorio: «Documentos» sigue con su última vez, que el paso 5b cuenta.)
      const copiaD = { ...copia, id: "cadena-d", nombre: "Cadena: Documentos a Disco D" };
      const copiaTras = { ...copiaE, horario: { dias: [], horas: [] }, tras: "cadena-d" };
      await consola.hecha(c, eqB.id, "config", { config: { v: 1, copias: [copia, copiaD, copiaTras] } }, { claveAdmin: CLAVE_ADMIN });
      const antesE = (await consola.equipo(c, eqB.id)).resumen?.copias?.find((x) => x.id === "documentos-e")?.ultima?.cuando;
      const desdeD = Date.now();
      await consola.hecha(c, eqB.id, "copiar_ahora", { copia: "cadena-d", repo: repoId });
      const ultimaD = await esperar("que termine la primera de la cadena", async () => {
        const k = (await consola.equipo(c, eqB.id)).resumen?.copias?.find((x) => x.id === "cadena-d");
        return k?.ultima && new Date(k.ultima.cuando).getTime() >= desdeD - 1_000 ? k.ultima : null;
      }, { plazo: 180_000, cada: 1000 });
      igual(ultimaD.estado, "ok", "La primera de la cadena terminó bien");
      const ultimaTras = await esperar("que la cadena lance la copia a la zona E", async () => {
        const k = (await consola.equipo(c, eqB.id)).resumen?.copias?.find((x) => x.id === "documentos-e");
        return k?.ultima && k.ultima.cuando !== antesE ? k : null;
      }, { plazo: 180_000, cada: 1000 });
      igual([ultimaTras.ultima!.estado, ultimaTras.tras], ["ok", "cadena-d"], "La segunda se hizo sola, después de la primera");
      // 2. Paso «espejo»: el almacén copia ese repositorio de la zona E a la principal, en local (sin contraseñas).
      const nombreEnA = `${accesoE.usuario}/${repoE}`;
      // El espejo deja para la vuelta siguiente lo escrito en los últimos 10 minutos (una subida a medias):
      // aquí, como si la copia hubiera sido hace una hora.
      const haceUnaHora = new Date(Date.now() - 3600_000);
      const envejecer = (d: string) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, e.name);
          if (e.isDirectory()) envejecer(p);
          else fs.utimesSync(p, haceUnaHora, haceUnaHora);
        }
      };
      envejecer(path.join(carpetaE, accesoE.usuario, repoE));
      await consola.hecha(
        c,
        eqA.id,
        "guarda_copias",
        { espejo: { hora: "02:00", destinos: [{ tipo: "zona", carpeta: "principal", zona: zona.id, repos: [nombreEnA], vistos: [nombreEnA], tras_copia: true }] } },
        { claveAdmin: CLAVE_ADMIN },
      );
      await esperar("el espejo de la zona E en la principal", async () => (fs.existsSync(path.join(almacen, accesoE.usuario, repoE, "config")) ? true : null), { plazo: 120_000, cada: 1000 });
      const dEsp = (await consola.equipo(c, eqA.id)).resumen?.guarda_copias?.espejo?.destinos?.[0];
      igual([dEsp?.tipo, dEsp?.zona], ["zona", zona.id], "El resumen de A dice el destino «zona» y su zona de origen");
      comprobar(!fs.existsSync(path.join(almacen, accesoE.usuario, "documentos")), "Solo ese repositorio");
      if (rclone) {
        // 3. Una nube en B (por rclone; en las pruebas, una carpeta) y una copia derivada a ella: otra contraseña y un filtro de fechas.
        const carpetaNube = dir("nube-b");
        fs.mkdirSync(carpetaNube, { recursive: true });
        await consola.hecha(c, eqB.id, "conectar_nube", { tipo: "alias", nombre: "Nube de pruebas", parametros: { carpeta: carpetaNube } }, { claveAdmin: CLAVE_ADMIN }, {}, 60_000);
        const otraClave = Buffer.from(aleatorio(24)).toString("base64url");
        const secretosE = { repo: { repo: repoE, contrasena: contrasenaE } };
        await consola.hecha(
          c,
          eqB.id,
          "cambiar_derivada",
          {
            repo: repoE,
            id: "d1",
            destino: { id: "nube-pruebas", nombre: "Nube de pruebas", tipo: "nube", nube: "Nube de pruebas", donde: "Resguardo" },
            tras_copia: true,
            contrasena_destino: otraClave,
            filtro: { ultimos_dias: 30 },
            verificacion: { cada_dias: 7, porcentaje: 5 },
          },
          secretosE,
          {},
          120_000,
        );
        await consola.hecha(c, eqB.id, "subir_ahora", { repo: repoE, derivada: "d1" });
        const dv = await esperar("la copia derivada hecha (informe de B)", async () => {
          const inf = informeDe((await consola.equipo(c, eqB.id)).ultimo_informe as any, repoE) as any;
          const x = inf?.derivadas?.find((d: { id: string }) => d.id === "d1");
          return x?.resultado === "ok" ? x : x?.resultado === "fallo" ? Promise.reject(new Error(x.mensaje_corto)) : null;
        }, { plazo: 180_000, cada: 1500 });
        log(`Derivada: ${dv.mensaje_corto}`);
        const derivada = { ...{ RESTIC_REPOSITORY: path.join(carpetaNube, "Resguardo", `${repoE}-d1`), RESTIC_PASSWORD: otraClave } };
        const vistas = JSON.parse(ejecutar(resticBin, ["snapshots", "--json", "--no-lock"], { env: derivada }).salida || "[]") as unknown[];
        const enE = JSON.parse(ejecutar(resticBin, ["snapshots", "--json", "--no-lock"], { env: { RESTIC_REPOSITORY: path.join(carpetaE, accesoE.usuario, repoE), RESTIC_PASSWORD: contrasenaE } }).salida || "[]") as unknown[];
        comprobar(vistas.length > 0 && vistas.length === enE.length, "La derivada tiene las versiones de los últimos 30 días (todas) y se abre con SU contraseña", [vistas.length, enE.length]);
        const conLaDelOrigen = ejecutar(resticBin, ["snapshots", "--json", "--no-lock"], { env: { ...derivada, RESTIC_PASSWORD: contrasenaE } });
        comprobar(conLaDelOrigen.codigo !== 0, "La contraseña del origen no la abre");
        const rB = (await consola.equipo(c, eqB.id)).resumen?.repositorios?.find((x) => x.id === repoE);
        igual([rB?.derivadas?.[0]?.id, rB?.derivadas?.[0]?.cuando?.tras_copia, rB?.derivadas?.[0]?.filtro?.ultimos_dias], ["d1", true, 30], "El resumen de B lleva la derivada (sin rutas ni secretos)");
        comprobar(!JSON.stringify(rB).includes(otraClave) && !JSON.stringify(rB).includes(carpetaNube), "Ni la contraseña ni la carpeta en el resumen");

        // 4. Tarea 4a completa: un repositorio DIRECTAMENTE en la nube, como lo crea «+ Repositorio nuevo…»
        //    del editor de copias (lib/repoNuevo.ts), una copia de las carpetas a él y una restauración.
        const eqBNube = await consola.equipo(c, eqB.id);
        comprobar(eqBNube.resumen?.admite?.includes("repo_en_nube"), "B admite repositorios directamente en una nube", eqBNube.resumen?.admite);
        const opcion = opcionesRepoNuevo(eqBNube, [eqAAhora, eqBNube]).find((o) => o.nombre === "Nube de pruebas" && o.uso.ok);
        comprobar(opcion?.que.tipo === "nube" || opcion?.que.tipo === "propio", "«Nuevo repositorio» ofrece la nube conectada en B", opcion);
        const repoNube = `directo-nube-${randomBytes(2).toString("hex")}`;
        const claveNube = Buffer.from(aleatorio(32)).toString("base64url");
        const destNube = destinoNubeCuerpo(eqBNube, "Nube de pruebas", "Directo");
        await consola.hecha(c, eqB.id, "crear_repositorio", { id: repoNube, nombre: "Documentos en la nube", contrasena: claveNube, destino: destNube }, { claveAdmin: CLAVE_ADMIN }, {}, 120_000);
        comprobar(fs.existsSync(path.join(carpetaNube, "Directo", repoNube, "config")), "El repositorio está en la nube (la carpeta de la nube de pruebas)");
        const copiaNube = { ...copia, id: "documentos-nube", nombre: "Documentos a la nube", repo: repoNube };
        await consola.hecha(c, eqB.id, "config", { config: { v: 1, copias: [copia, copiaD, copiaTras, copiaNube] } }, { claveAdmin: CLAVE_ADMIN });
        const desdeNube = Date.now();
        await consola.hecha(c, eqB.id, "copiar_ahora", { copia: "documentos-nube", repo: repoNube });
        const ultimaNube = await esperar("que termine la copia directa a la nube", async () => {
          const k = (await consola.equipo(c, eqB.id)).resumen?.copias?.find((x) => x.id === "documentos-nube");
          return k?.ultima && new Date(k.ultima.cuando).getTime() >= desdeNube - 5_000 ? k.ultima : null;
        }, { plazo: 180_000, cada: 1000 });
        igual(ultimaNube.estado, "ok", `La copia directa a la nube terminó bien (${ultimaNube.mensaje ?? ""})`);
        const enNube = JSON.parse(ejecutar(resticBin, ["snapshots", "--json", "--no-lock"], { env: { RESTIC_REPOSITORY: path.join(carpetaNube, "Directo", repoNube), RESTIC_PASSWORD: claveNube } }).salida || "[]") as unknown[];
        comprobar(enNube.length === 1, "En la nube hay una versión y se abre con su contraseña", enNube.length);
        const secretosNube = { repo: { repo: repoNube, contrasena: claveNube } };
        const sesNube = new SesionE2E(consola, c);
        await sesNube.abrir(eqB.id, "explorar", { repo: repoNube }, secretosNube);
        const vNube = ((await sesNube.pedir("versiones")).versiones as { id: string }[])[0]?.id;
        await sesNube.cerrar();
        comprobar(!!vNube, "Explorar el repositorio de la nube enseña su versión");
        const facturaNube = path.join(datosB, "Facturas", "factura-001.txt");
        const antesNube = new Set(fs.readdirSync(path.join(datosB, "Facturas")));
        const restN = await consola.mandar(c, eqB.id, "restaurar", { repo: repoNube, version: vNube, rutas: [rutaRestic(facturaNube)], destino: "junto", reemplazar: false }, secretosNube);
        const rN = await consola.resultado(c, eqB.id, restN, { plazo: 120_000 });
        igual(rN.estado, "hecha", `Restaurar desde la nube: ${rN.mensaje}`);
        const nuevaCarpeta = fs.readdirSync(path.join(datosB, "Facturas")).find((n) => n.startsWith("Restaurado ") && !antesNube.has(n));
        comprobar(nuevaCarpeta && fs.readFileSync(path.join(datosB, "Facturas", nuevaCarpeta, "factura-001.txt"), "utf8") === fs.readFileSync(facturaNube, "utf8"), "El archivo restaurado desde la nube es el de la versión");
        if (nuevaCarpeta) fs.rmSync(path.join(datosB, "Facturas", nuevaCarpeta), { recursive: true, force: true });
        const rNube = (await consola.equipo(c, eqB.id)).resumen;
        comprobar(!JSON.stringify(rNube).includes(claveNube) && !JSON.stringify(rNube).includes(carpetaNube), "Ni la contraseña ni la carpeta de la nube en el resumen de B");
        // Se quita (los pasos siguientes cuentan los repositorios de B); lo de la nube se queda.
        await consola.hecha(c, eqB.id, "config", { config: { v: 1, copias: [copia, copiaD, copiaTras] } }, { claveAdmin: CLAVE_ADMIN });
        await consola.hecha(c, eqB.id, "quitar_repositorio", { repo: repoNube, quitar_destino: true }, { claveAdmin: CLAVE_ADMIN, ...secretosNube }, {}, 120_000);
        log(`B copió directamente a la nube («${repoNube}») y restauró desde ella`);
        // Quitar la derivada (espera; aquí de 0 s) y la nube; vuelve la configuración de antes (los pasos siguientes cuentan con una sola copia).
        // Plan 0.7.26 (1.1): desconectar la nube. Mientras la usa la derivada, el equipo no deja (y dice cuál).
        comprobar(nubesDelEquipo(await consola.equipo(c, eqB.id)).find((n) => n.nombre === "Nube de pruebas")?.usos.length, "La consola sabe qué usa la nube de B");
        const usada = await consola.resultado(c, eqB.id, await consola.mandar(c, eqB.id, "quitar_nube", { nombre: "Nube de pruebas" }, { claveAdmin: CLAVE_ADMIN }), { plazo: 60_000 });
        comprobar(usada.estado === "fallida" && /la usa una copia derivada/.test(usada.mensaje ?? ""), "Con la derivada puesta, B no deja desconectar la nube", usada);
        await consola.hecha(c, eqB.id, "quitar_derivada", { repo: repoE, id: "d1" }, secretosE);
        const fuera = await consola.resultado(c, eqB.id, await consola.mandar(c, eqB.id, "quitar_nube", { nombre: "Nube de pruebas" }, { claveAdmin: CLAVE_ADMIN }), { plazo: 60_000 });
        comprobar(fuera.estado === "hecha" && /credenciales borradas/.test(fuera.mensaje ?? ""), "Sin uso, la nube se desconecta y el equipo borra sus credenciales", fuera);
        comprobar(!(await consola.equipo(c, eqB.id)).resumen?.nubes?.some((n) => n.nombre === "Nube de pruebas"), "La nube ya no sale en el resumen de B");
        log(`Nube desconectada: ${fuera.mensaje}`);
      } else log("Sin rclone junto a restic: se salta la copia derivada por rclone.");
      await consola.hecha(c, eqA.id, "guarda_copias", { espejo: null }, { claveAdmin: CLAVE_ADMIN });
      await consola.hecha(c, eqB.id, "config", { config: { v: 1, copias: [copia] } }, { claveAdmin: CLAVE_ADMIN });

      // ---------------------------------------------------------------------
      paso("3d. Espejos como trabajos (plan 0.7.26, bloque 4): zona E → principal «igual que el origen», a una nube simulada «nunca borra», freno y su confirmación");
      const eqA4 = await consola.equipo(c, eqA.id);
      comprobar(["espejo_trabajos", "espejo_equipo"].every((x) => eqA4.resumen?.admite?.includes(x)), "A admite los trabajos de espejo y los del propio equipo", eqA4.resumen?.admite);
      // Un repositorio de mentira en la zona E: el espejo no abre nada, solo copia archivos con nombre de su huella.
      const usuarioE = accesoE.usuario;
      const repoFalso = `${usuarioE}/espejo-e2e`;
      const raizFalsa = path.join(carpetaE, usuarioE, "espejo-e2e");
      const antiguo = (p: string) => fs.utimesSync(p, new Date(Date.now() - 3600_000), new Date(Date.now() - 3600_000));
      const paquete = (i: number) => {
        const contenido = `paquete ${i} ${randomBytes(8).toString("hex")}`;
        const h = createHash("sha256").update(contenido).digest("hex");
        const rel = path.join("data", h.slice(0, 2), h);
        fs.mkdirSync(path.dirname(path.join(raizFalsa, rel)), { recursive: true });
        fs.writeFileSync(path.join(raizFalsa, rel), contenido);
        antiguo(path.join(raizFalsa, rel));
        return rel;
      };
      fs.mkdirSync(path.join(raizFalsa, "snapshots"), { recursive: true });
      fs.writeFileSync(path.join(raizFalsa, "config"), "config de prueba");
      antiguo(path.join(raizFalsa, "config"));
      const paquetes = Array.from({ length: 6 }, (_, i) => paquete(i));
      const carpetaNubeA = dir("nube-a");
      if (rclone) {
        fs.mkdirSync(carpetaNubeA, { recursive: true });
        await consola.hecha(c, eqA.id, "conectar_nube", { tipo: "alias", nombre: "Nube simulada", parametros: { carpeta: carpetaNubeA } }, { claveAdmin: CLAVE_ADMIN }, {}, 60_000);
      }
      // «Igual que el origen» con un freno estricto (para que salte con pocos archivos) y «nunca borra» después de él.
      const igualT: TrabajoEspejo = {
        id: "e2e-igual", nombre: "Zona E igual", activo: true, quien: "almacen", que: { tipo: "repos", repos: [repoFalso] }, zona: zona.id,
        adonde: { tipo: "zona", carpeta: "principal" }, cuando: { horario: { dias: [1, 2, 3, 4, 5, 6, 7], horas: ["00:01"] } },
        retencion: { modo: "igual" }, freno: { pct: 10, min_archivos: 0, min_faltan: 2, accion: "confirmar" }, orden: 0,
      };
      const nubeT: TrabajoEspejo = {
        id: "e2e-nube", nombre: "Nube nunca borra", activo: true, quien: "almacen", que: { tipo: "repos", repos: [repoFalso] }, zona: zona.id,
        adonde: { tipo: "nube", nube: "Nube simulada", carpeta: "Espejo" }, cuando: { despues: "e2e-igual" }, retencion: { modo: "nunca" }, freno: { ...FRENO_DEFECTO }, orden: 1,
      };
      const trabajos = rclone ? [igualT, nubeT] : [igualT];
      igual(errorTrabajos(trabajos, "almacen"), null, "La consola da por buenos los dos espejos");
      await consola.hecha(c, eqA.id, "guarda_copias", cuerpoAlmacen(trabajos), { claveAdmin: CLAVE_ADMIN });
      const enPrincipal = (rel: string) => fs.existsSync(path.join(almacen, usuarioE, "espejo-e2e", rel));
      const enNube = (rel: string) => fs.existsSync(path.join(carpetaNubeA, "Espejo", usuarioE, "espejo-e2e", rel));
      const trabajoDeA = async (id: string) => trabajosDelAlmacen(await consola.equipo(c, eqA.id)).find((t) => t.id === id);
      await esperar("el espejo «igual que el origen» en la zona principal", async () => (paquetes.every(enPrincipal) && enPrincipal("config") ? true : null), { plazo: 120_000, cada: 1000 });
      if (rclone) await esperar("el espejo a la nube, después del otro", async () => (paquetes.every(enNube) ? true : null), { plazo: 120_000, cada: 1000 });
      const visto = await esperar("los trabajos en el resumen de A, con su resultado", async () => {
        const t = await trabajoDeA("e2e-igual");
        return t?.resultado && !t.resultado.startsWith("ERROR") ? t : null;
      }, { plazo: 90_000, cada: 1500 });
      igual([visto.retencion.modo, visto.zona, visto.adonde.tipo], ["igual", zona.id, "zona"], "El resumen dice la retención, de qué zona copia y adónde");
      comprobar((await consola.equipo(c, eqA.id)).resumen?.guarda_copias?.espejo?.destinos?.some((d) => d.trabajo === "e2e-igual"), "…y la vista para una consola anterior");
      // Una orden de antes (por destinos) ya no puede cambiar estos espejos: el equipo la rechaza.
      const vieja = await consola.resultado(c, eqA.id, await consola.mandar(c, eqA.id, "guarda_copias", { espejo: { hora: "02:00", destinos: [{ tipo: "zona", carpeta: "principal", zona: zona.id }] } }, { claveAdmin: CLAVE_ADMIN }), { plazo: 60_000 });
      comprobar(vieja.estado === "fallida" && /consola actualizada/.test(vieja.mensaje ?? ""), "Una consola anterior no deshace los espejos nuevos", vieja);
      /** Una vuelta más de «igual que el origen» («Hacer ahora») y su resultado. */
      const pasada = async (que: string) => {
        const antes = (await trabajoDeA("e2e-igual"))?.ultima ?? null;
        await consola.hecha(c, eqA.id, "guarda_copias", { espejo_ahora: { trabajo: "e2e-igual" } }, { claveAdmin: CLAVE_ADMIN });
        return esperar(que, async () => {
          const t = await trabajoDeA("e2e-igual");
          return t?.ultima && t.ultima !== antes ? t : null;
        }, { plazo: 120_000, cada: 1000 });
      };
      // La poda del original quita un paquete: se anota en una vuelta y se borra en la siguiente.
      fs.rmSync(path.join(raizFalsa, paquetes[0]));
      const p1 = await pasada("la vuelta que ve faltar un paquete");
      comprobar(enPrincipal(paquetes[0]) && p1.por_borrar?.archivos === 1, "«Igual que el origen»: primero se anota", p1.por_borrar);
      const p2 = await pasada("la vuelta que lo borra");
      comprobar(!enPrincipal(paquetes[0]) && !p2.por_borrar?.archivos, "…y en la vuelta siguiente se borra del espejo", p2);
      if (rclone) {
        await dormir(12_000);
        comprobar(enNube(paquetes[0]), "La nube «nunca borra» lo sigue teniendo");
      }
      // Falta de golpe casi todo: salta el freno, no se borra nada y avisa.
      for (const rel of paquetes.slice(1)) fs.rmSync(path.join(raizFalsa, rel));
      const f1 = await pasada("la vuelta en la que salta el freno");
      // B3 (plan 0.8.2): lo nuevo se subió: es un aviso («AVISO:», aviso espejo_freno), no un fallo.
      comprobar(f1.resultado?.startsWith("AVISO") && /falta de golpe/.test(f1.freno_aviso ?? ""), "El freno salta y lo dice (como aviso, no como fallo)", f1);
      comprobar(paquetes.slice(1).every(enPrincipal), "Con el freno, no se borra nada");
      // Confirmado con la clave (espera; aquí de 0 s): se anota y se borra en la vuelta siguiente.
      await consola.hecha(c, eqA.id, "guarda_copias", { espejo_freno: { trabajo: "e2e-igual" } }, { claveAdmin: CLAVE_ADMIN });
      const f2 = await pasada("la vuelta tras confirmar el freno");
      comprobar(!f2.freno_aviso && f2.por_borrar?.archivos === 5, "Confirmado: se anota lo que falta", f2);
      await pasada("la vuelta que borra lo confirmado");
      comprobar(!paquetes.slice(1).some(enPrincipal) && enPrincipal("config"), "…y se borra (el repositorio sigue)");
      if (rclone) comprobar(paquetes.every(enNube), "La nube sigue con todo: nunca borra");
      log(`Espejos como trabajos: «igual que el origen» a la zona principal${rclone ? " y «nunca borra» a la nube simulada" : ""}, con freno confirmado`);
      await consola.hecha(c, eqA.id, "guarda_copias", { espejo: null }, { claveAdmin: CLAVE_ADMIN });
      if (rclone) await consola.hecha(c, eqA.id, "quitar_nube", { nombre: "Nube simulada" }, { claveAdmin: CLAVE_ADMIN }, {}, 60_000);
      for (const d of [raizFalsa, path.join(almacen, usuarioE, "espejo-e2e")]) fs.rmSync(d, { recursive: true, force: true });
    }

    // -----------------------------------------------------------------------
    paso("4. Restaurar un archivo desde la consola, «junto al original»");
    const sesion = new SesionE2E(consola, c);
    await sesion.abrir(eqB.id, "explorar", { repo: repoId }, secretosRepo);
    const versiones = (await sesion.pedir("versiones")).versiones as { id: string; cuando: string }[];
    comprobar(versiones.length >= 1, "La sesión enseña las versiones", versiones);
    const version = versiones[0].id;
    const raiz = (await sesion.pedir("listar", { version, ruta: rutaRestic(datosB) })).entradas as { nombre: string; tipo: string }[];
    const nombres = raiz.map((x) => x.nombre).sort();
    comprobar(nombres.includes("Facturas") && nombres.includes("notas.md"), "La versión tiene las carpetas y archivos copiados", nombres);
    comprobar(!nombres.includes("borrador.tmp") && !nombres.includes("cache"), "Las exclusiones (*.tmp, cache) no entraron en la copia", nombres);
    const facturas = (await sesion.pedir("listar", { version, ruta: rutaRestic(path.join(datosB, "Facturas")) })).entradas as { nombre: string }[];
    comprobar(facturas.some((x) => x.nombre === "factura-001.txt"), "La factura está en la versión", facturas);
    // v1.33: «Qué cambió», «Lo que más ocupa» y las versiones de un archivo, por la misma sesión cifrada.
    const dif = await sesion.pedir("diferencias", { hasta: version });
    if (dif.primera) igual(dif.desde, null, "La primera versión de su copia no tiene con qué compararse");
    else comprobar(Array.isArray(dif.cambios) && typeof (dif.resumen as { nuevos?: number })?.nuevos === "number", "«Qué cambió» trae los cambios y sus recuentos", dif);
    const ocupa = await sesion.pedir("ocupa", { version });
    comprobar((ocupa.total_archivos as number) > 0 && (ocupa.archivos as unknown[]).length > 0, "«Lo que más ocupa» cuenta los archivos de la versión", ocupa);
    const rutaFactura = `${rutaRestic(path.join(datosB, "Facturas"))}/factura-001.txt`;
    const hist = (await sesion.pedir("historial_archivo", { ruta: rutaFactura })).versiones as { version: string }[];
    comprobar(hist.some((x) => version.startsWith(x.version) || x.version.startsWith(version)), "Las versiones de la factura incluyen la última", hist);
    await sesion.cerrar();
    const original = path.join(datosB, "Facturas", "factura-001.txt");
    const contenido = fs.readFileSync(original, "utf8");
    fs.writeFileSync(original, "cambiada después de la copia\n");
    const rest = await consola.mandar(c, eqB.id, "restaurar", { repo: repoId, version, rutas: [rutaRestic(original)], destino: "junto", reemplazar: false }, secretosRepo);
    const rr = await consola.resultado(c, eqB.id, rest, { plazo: 120_000 });
    igual(rr.estado, "hecha", `Restaurar: ${rr.mensaje}`);
    comprobar(!(rr.mensaje ?? "").includes(datosB), "El mensaje del resultado va sin rutas del equipo", rr.mensaje);
    const restaurado = fs.readdirSync(path.join(datosB, "Facturas")).find((n) => n.startsWith("Restaurado "));
    comprobar(restaurado, "Hay una carpeta «Restaurado …» junto al original", fs.readdirSync(path.join(datosB, "Facturas")));
    igual(fs.readFileSync(path.join(datosB, "Facturas", restaurado, "factura-001.txt"), "utf8"), contenido, "El archivo restaurado es el de la versión");
    igual(fs.readFileSync(original, "utf8"), "cambiada después de la copia\n", "El original no se tocó");
    log(`Restaurado en «Facturas/${restaurado}»`);

    // -----------------------------------------------------------------------
    paso("4b. Restaurar en otra carpeta (nueva o vacía) y en un .zip con contraseña; su registro (plan 0.8.0, E1 y E2)");
    {
      const conAdmin = { ...secretosRepo, claveAdmin: CLAVE_ADMIN };
      const facturasV = rutaRestic(path.join(datosB, "Facturas"));
      // 13a: en una carpeta nueva (la crea el equipo), con su motivo.
      const carpetaNueva = path.join(base, "restaurado-otra-carpeta");
      const cuerpoNueva = { repo: repoId, version, rutas: [facturasV], destino: "nueva", carpeta: carpetaNueva, motivo: { tipo: "prueba", notas: "Prueba de extremo a extremo" } };
      const oNueva = await consola.mandar(c, eqB.id, "restaurar", cuerpoNueva, conAdmin);
      const rNueva = await consola.resultado(c, eqB.id, oNueva, { plazo: 120_000 });
      igual(rNueva.estado, "hecha", `Restaurar en otra carpeta: ${rNueva.mensaje}`);
      comprobar(!(rNueva.mensaje ?? "").includes(base), "El resultado va sin rutas del equipo", rNueva.mensaje);
      igual(fs.readFileSync(path.join(carpetaNueva, "Facturas", "factura-001.txt"), "utf8"), contenido, "En la carpeta nueva, la factura de la versión");
      // Otra vez a la misma: ya no está vacía, el equipo se niega (nunca sobrescribe).
      const rOtra = await consola.resultado(c, eqB.id, await consola.mandar(c, eqB.id, "restaurar", cuerpoNueva, conAdmin), { plazo: 120_000 });
      igual(rOtra.estado, "fallida", "Una carpeta con algo dentro: no se restaura encima");
      comprobar(/no está vacía/.test(rOtra.mensaje ?? ""), "Dice que la carpeta no está vacía", rOtra.mensaje);
      // Una carpeta del sistema, tampoco.
      const sistema = WIN ? path.join(process.env.SystemRoot ?? "C:\\Windows", "Temp", "resguardo-e2e") : "/etc/resguardo-e2e";
      const rSis = await consola.resultado(c, eqB.id, await consola.mandar(c, eqB.id, "restaurar", { ...cuerpoNueva, carpeta: sistema }, conAdmin), { plazo: 120_000 });
      igual(rSis.estado, "fallida", "En una carpeta del sistema: no");
      comprobar(!fs.existsSync(sistema), "Nada creado en la carpeta del sistema", sistema);

      // 13b: en un .zip con contraseña (AES-256) en una carpeta que ya existe.
      const carpetaZip = dir("zips-e2e");
      fs.mkdirSync(carpetaZip, { recursive: true });
      const claveZip = "una clave del zip de prueba";
      const rZip = await consola.resultado(
        c,
        eqB.id,
        await consola.mandar(c, eqB.id, "restaurar", { repo: repoId, version, rutas: [facturasV], destino: "zip", carpeta: carpetaZip, nombre: "Facturas", contrasena_zip: claveZip }, conAdmin),
        { plazo: 120_000 },
      );
      igual(rZip.estado, "hecha", `Restaurar en un .zip: ${rZip.mensaje}`);
      const zip = fs.readFileSync(path.join(carpetaZip, "Facturas.zip"));
      igual(zip.readUInt32LE(0), 0x04034b50, "Es un .zip");
      comprobar(zip.includes(Buffer.from([0x01, 0x99, 0x07, 0x00])), "Lleva el campo de AES (0x9901) en cada archivo", zip.length);
      comprobar(!zip.includes(Buffer.from(contenido)) && !zip.includes(Buffer.from(claveZip)), "Ni el contenido ni la contraseña van en claro");
      // Otra vez con el mismo nombre: otro .zip, nunca encima.
      const rZip2 = await consola.resultado(c, eqB.id, await consola.mandar(c, eqB.id, "restaurar", { repo: repoId, version, rutas: [rutaRestic(original)], destino: "zip", carpeta: carpetaZip, nombre: "Facturas" }, conAdmin), { plazo: 120_000 });
      igual(rZip2.estado, "hecha", `El segundo .zip: ${rZip2.mensaje}`);
      comprobar(fs.existsSync(path.join(carpetaZip, "Facturas (2).zip")), "El segundo, «Facturas (2).zip»", fs.readdirSync(carpetaZip));

      // 13d, 14l: el equipo anota cada restauración en su bitácora (sin rutas) y llega al servidor.
      type Reg = { entradas: { id: string; destino?: string; resultado: string; cifrado?: boolean; motivo?: { tipo: string } | null; por?: string | null }[]; notas: { id: string; motivo: string }[] };
      const reg = await esperar(
        "el registro de restauraciones en el servidor",
        async () => {
          const r = await consola.ok<Reg>("GET", `/api/clientes/${c.id}/restauraciones?equipo=${eqB.id}`);
          return r.entradas.some((x) => x.id === `restauracion-${oNueva.id}`) && r.entradas.some((x) => x.destino === "zip" && x.cifrado) ? r : undefined;
        },
        { plazo: 150_000, cada: 2_000 },
      );
      const laNueva = reg.entradas.find((x) => x.id === `restauracion-${oNueva.id}`)!;
      igual([laNueva.destino, laNueva.resultado, laNueva.motivo?.tipo, laNueva.por], ["nueva", "ok", "prueba", "Ana"], "La entrada de la restauración en otra carpeta");
      comprobar(reg.entradas.some((x) => x.destino === "nueva" && x.resultado === "fallo"), "También la que no se pudo hacer", reg.entradas);
      const texto = JSON.stringify(reg);
      comprobar(!texto.includes(base) && !texto.includes("factura-001") && !texto.includes(claveZip), "El registro no lleva rutas, nombres de archivos ni la contraseña del .zip");
      // El motivo que añade una persona en esta consola.
      await consola.ok("PUT", `/api/clientes/${c.id}/equipos/${eqB.id}/restauraciones/restauracion-${oNueva.id}`, { motivo: "borrado", notas: "Lo pidió el cliente" });
      const reg2 = await consola.ok<Reg>("GET", `/api/clientes/${c.id}/restauraciones?equipo=${eqB.id}`);
      comprobar(reg2.notas.some((n) => n.id === `restauracion-${oNueva.id}` && n.motivo === "borrado"), "El motivo de esta consola queda guardado", reg2.notas);
      // 13e: una restauración real correcta cuenta como prueba de restauración del repositorio.
      const conReal = await esperar(
        "la restauración real en el informe de B",
        async () => {
          const inf = (await consola.ok<{ datos: { repos?: { id: string; restauracion_real?: { ultima: string } | null }[] } }[]>("GET", `/api/clientes/${c.id}/equipos/${eqB.id}/informes?limite=1`))[0];
          return inf?.datos.repos?.find((x) => x.id === repoId)?.restauracion_real ?? undefined;
        },
        { plazo: 150_000, cada: 2_000 },
      );
      comprobar(!!conReal.ultima, "El informe dice cuándo fue la restauración real", conReal);
      log("Restaurado en otra carpeta y en .zip (AES-256), con su registro");
    }

    // -----------------------------------------------------------------------
    paso("4c. Pruebas funcionales (plan 0.8.0, E3) con RTO y RPO en la regla y en el PDF; prueba de restauración desde un espejo en disco (E4)");
    {
      // E3: registrar un simulacro (con la restauración de 4b) y verlo en el «0» de la regla.
      const hoy = new Date().toISOString().slice(0, 10);
      const pf = {
        fecha: hoy, motivo: "programada", alcance: "repos", repos: [{ equipo: eqB.id, repo: repoId }],
        que: "Las facturas del último mes", donde: "Otra carpeta del equipo", quien: "", resultado: "ok",
        rto_min: 35, rpo_min: 720, notas: "Simulacro de extremo a extremo.",
      };
      const malo = await consola.pedir("POST", `/api/clientes/${c.id}/pruebas-funcionales`, { ...pf, fecha: "2999-01-01" });
      igual(malo.estado, 422, "Una prueba con fecha futura se rechaza");
      await consola.ok("PUT", `/api/clientes/${c.id}/pruebas-funcionales/ajustes`, { activo: true, meses: 6, aviso_dias: 30, rto_objetivo_min: 60, rpo_objetivo_min: 1440 });
      const reg = await consola.ok<TP.PruebasFuncionales & { id: string }>("POST", `/api/clientes/${c.id}/pruebas-funcionales`, pf);
      const guardada = reg.pruebas.find((p) => p.id === reg.id)!;
      igual([guardada.rto_min, guardada.rpo_min, guardada.quien, guardada.cumple_rto, guardada.cumple_rpo], [35, 720, "Ana", true, true], "La prueba guardada, con quién y si cumple los objetivos");
      igual(reg.estado?.cliente.fase, "al_dia", "Con ella, el plazo del cliente está al día");
      // Un adjunto PDF (comprobado por su contenido) y uno que no lo es.
      const pdfAdj = Buffer.from("%PDF-1.4\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n");
      const conAdj = await consola.ok<TP.PruebasFuncionales>("POST", `/api/clientes/${c.id}/pruebas-funcionales/${reg.id}/adjuntos`, { nombre: "acta.pdf", datos: pdfAdj.toString("base64") });
      igual(conAdj.pruebas.find((p) => p.id === reg.id)?.adjuntos.map((a) => a.tipo), ["application/pdf"], "El acta en PDF queda adjunta");
      const html = await consola.pedir("POST", `/api/clientes/${c.id}/pruebas-funcionales/${reg.id}/adjuntos`, { nombre: "x.pdf", datos: Buffer.from("<html><script>1</script>").toString("base64") });
      igual(html.estado, 422, "Un adjunto que no es PDF, PNG ni JPG se rechaza");
      const descarga = await consola.pedir("GET", `/api/clientes/${c.id}/pruebas-funcionales/${reg.id}/adjuntos/1`);
      comprobar(descarga.estado === 200 && String(descarga.cabeceras["content-disposition"]).startsWith("attachment") && descarga.cabeceras["x-content-type-options"] === "nosniff", "El adjunto se descarga siempre como archivo", descarga.cabeceras);
      // La regla 3-2-1-1-0 de su copia: sin otra prueba más reciente, la que cuenta es la funcional.
      const eqB4 = await consola.equipo(c, eqB.id);
      const k = eqB4.resumen?.copias?.find((x) => x.repo === repoId && x.activa !== false);
      comprobar(k, "B tiene una copia de ese repositorio", eqB4.resumen?.copias);
      const infB = (await consola.ok<Informe[]>("GET", `/api/clientes/${c.id}/equipos/${eqB.id}/informes?limite=1`))[0];
      const sinOtras: Informe = { ...infB, datos: { ...infB.datos, repos: infB.datos.repos?.map((r) => (r.id === repoId ? { ...r, prueba_restauracion: null, restauracion_real: null } : r)) } };
      const todos = [await consola.equipo(c, eqA.id), eqB4];
      const rcF = reglaDeCopia(eqB4, k!, todos, sinOtras, [], Date.now(), null, reg.pruebas);
      igual([rcF?.entrada.prueba_restauracion.origen, rcF?.entrada.prueba_restauracion.fallo], ["funcional", false], "En el «0», la prueba de restauración es la prueba funcional");
      const rcSin = reglaDeCopia(eqB4, k!, todos, sinOtras, [], Date.now(), null, []);
      comprobar(!rcSin?.entrada.prueba_restauracion.ultima_ok, "Sin la prueba funcional (ni otra), el «0» no tiene prueba de restauración", rcSin?.entrada.prueba_restauracion);
      // En el informe ejecutivo en PDF: su sección, con lo que tardó (el texto va comprimido: se descomprime).
      const pdf = await consola.pedir("GET", `/api/clientes/${c.id}/informe-ejecutivo/pdf?periodo=semanal&cual=actual`);
      igual(pdf.estado, 200, "El PDF del informe");
      const crudo = pdf.bytes;
      const textoPdf: string[] = [];
      for (let i = crudo.indexOf("stream\n"); i >= 0; i = crudo.indexOf("stream\n", i + 7)) {
        if (crudo.subarray(i - 3, i).toString("latin1") === "end") continue;
        const fin = crudo.indexOf("endstream", i);
        try {
          const flujo = zlib.inflateSync(crudo.subarray(i + 7, fin)).toString("latin1");
          // Cada texto, en literal («(…) Tj») o en hexadecimal («<…> Tj», con letras fuera de ASCII).
          for (const m of flujo.matchAll(/\(((?:\\.|[^\\)])*)\)\s*Tj|<([0-9A-Fa-f]*)>\s*Tj/g))
            textoPdf.push(m[2] !== undefined ? Buffer.from(m[2], "hex").toString("latin1") : m[1].replace(/\\(.)/g, "$1"));
        } catch {
          /* la imagen del logo u otro flujo */
        }
      }
      const todoPdf = textoPdf.join("\n");
      comprobar(todoPdf.includes("Pruebas funcionales (simulacros de recuperación)") && textoPdf.includes("35 min") && textoPdf.includes("12 h"), "El PDF lleva la sección de pruebas funcionales con su RTO y RPO", textoPdf.filter((x) => /funcionales|min| h$/.test(x)));
      comprobar(!todoPdf.toLowerCase().includes("restic"), "Sin «restic» en el PDF");

      // E4: el espejo del almacén en un disco, conectado a B (aquí, la misma máquina): B restaura unos
      // archivos desde esa copia con la contraseña que ya tiene y los compara. El almacén no la ve.
      comprobar(eqB4.resumen?.admite?.includes("prueba_espejo"), "B sabe probar desde un espejo", eqB4.resumen?.admite);
      const rB = eqB4.resumen?.repositorios?.find((x) => x.id === repoId)!;
      const rel = nombreEnAlmacen(destinoDe(eqB4.resumen?.destinos, rB)?.donde, rB);
      comprobar(rel, "Se sabe en qué carpeta del almacén está", rB);
      const origen = path.join(almacen, ...rel!.split("/"));
      const discoEspejo = dir("disco-espejo", ...rel!.split("/"));
      fs.cpSync(origen, discoEspejo, { recursive: true });
      const pruebaE = { id: "e-e2e-disco", nombre: "Disco del espejo", destino: "espejo:e2e", carpeta: discoEspejo };
      const deEspejo = async (antes: string | null) =>
        esperar(
          "la prueba desde el espejo en el informe de B",
          async () => {
            const inf = (await consola.ok<Informe[]>("GET", `/api/clientes/${c.id}/equipos/${eqB.id}/informes?limite=1`))[0];
            const x = inf?.datos.repos?.find((r) => r.id === repoId)?.pruebas_espejo?.find((p) => p.id === pruebaE.id);
            return x?.ultima && x.ultima !== antes ? x : undefined;
          },
          { plazo: 180_000, cada: 2_000 },
        );
      const o1 = await consola.resultado(c, eqB.id, await consola.mandar(c, eqB.id, "probar_restauracion", { repo: repoId, espejo: pruebaE }), { plazo: 60_000 });
      igual(o1.estado, "hecha", `Probar desde el espejo: ${o1.mensaje}`);
      const bien = await deEspejo(null);
      igual(bien.resultado, "ok", `La prueba desde el disco del espejo sale bien: ${bien.mensaje_corto}`);
      comprobar((bien.archivos ?? 0) > 0 && !JSON.stringify(bien).includes(base), "Restauró archivos y el informe no lleva la ruta", bien);
      // Una copia del espejo dañada: la prueba falla y lo dice (y avisa como «prueba_fallida»).
      const paquetes = (function todos(d: string): string[] {
        return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? todos(path.join(d, e.name)) : [path.join(d, e.name)]));
      })(path.join(discoEspejo, "data"));
      for (const p of paquetes) fs.writeFileSync(p, "dañado");
      const o2 = await consola.resultado(c, eqB.id, await consola.mandar(c, eqB.id, "probar_restauracion", { repo: repoId, espejo: pruebaE }), { plazo: 60_000 });
      igual(o2.estado, "hecha", "La segunda prueba se pide");
      const mal = await deEspejo(bien.ultima ?? null);
      igual(mal.resultado, "fallo", `Con la copia dañada, la prueba falla: ${mal.mensaje_corto}`);
      // Programarla (cada mes) y quitarla.
      const o3 = await consola.resultado(c, eqB.id, await consola.mandar(c, eqB.id, "probar_restauracion", { repo: repoId, programar_espejo: { ...pruebaE, cada_dias: 30 } }), { plazo: 60_000 });
      igual(o3.estado, "hecha", `Programar la prueba desde el espejo: ${o3.mensaje}`);
      const prog = await esperar(
        "la prueba programada en el informe de B",
        async () => {
          const inf = (await consola.ok<Informe[]>("GET", `/api/clientes/${c.id}/equipos/${eqB.id}/informes?limite=1`))[0];
          const x = inf?.datos.repos?.find((r) => r.id === repoId)?.pruebas_espejo?.find((p) => p.id === pruebaE.id);
          return x?.cada_dias === 30 && x.proxima ? x : undefined;
        },
        { plazo: 180_000, cada: 2_000 },
      );
      comprobar(Date.parse(prog.proxima!) > Date.now(), "La próxima, más adelante (la primera, de madrugada)", prog.proxima);
      const o4 = await consola.resultado(c, eqB.id, await consola.mandar(c, eqB.id, "probar_restauracion", { repo: repoId, quitar_espejo: pruebaE.id }), { plazo: 60_000 });
      igual(o4.estado, "hecha", `Quitarla: ${o4.mensaje}`);
      // Una carpeta sin la copia (el disco no está): se dice al momento, sin probar nada.
      const o5 = await consola.resultado(c, eqB.id, await consola.mandar(c, eqB.id, "probar_restauracion", { repo: repoId, espejo: { ...pruebaE, carpeta: dir("no-esta-el-disco") } }), { plazo: 60_000 });
      comprobar(o5.estado === "fallida" && /conectado el disco/.test(o5.mensaje ?? ""), "Sin el disco del espejo, falla enseguida y lo dice", o5);
      fs.rmSync(dir("disco-espejo"), { recursive: true, force: true });
      log("Prueba funcional registrada (en la regla y en el PDF) y prueba de restauración desde un espejo en disco: bien, dañada, programada y quitada");
    }

    // -----------------------------------------------------------------------
    paso("4a. Actualización automática: la consola sirve una versión firmada (llave de PRUEBAS) y B «se actualiza»");
    {
      // docs/actualizaciones.md: la sustitución real del programa se prueba en máquinas virtuales
      // (§11); aquí el agente de desarrollo la simula (simular-actualizacion.txt) y todo lo demás
      // es de verdad: firma, servidor espejo, política, anillo, descarga con su SHA-256 e informe.
      const cargo = fs.readFileSync(path.join(RAIZ, "crates", "agente", "Cargo.toml"), "utf8");
      const actualV = /^version\s*=\s*"([^"]+)"/m.exec(cargo)![1].split("-")[0];
      const [ma, mi, pa] = actualV.split(".").map(Number);
      const nueva = `${ma}.${mi}.${pa + 1}`;
      const plataforma = WIN ? "windows-x86_64" : process.arch === "arm64" ? "linux-aarch64" : "linux-x86_64";
      const nombre = WIN ? `Resguardo-Agente_${nueva}_x64-setup.exe` : `resguardo-agente-${process.arch === "arm64" ? "aarch64" : "x86_64"}-linux-musl.tar.gz`;
      const paquete = randomBytes(200_000);
      const { createHash } = await import("node:crypto");
      const manifiesto = {
        formato: 1,
        producto: "resguardo-agente",
        version: nueva,
        fecha: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
        canal: "estable",
        archivos: [{ plataforma, tipo: WIN ? "instalador-nsis" : "tar.gz", nombre, sha256: createHash("sha256").update(paquete).digest("hex"), tamano: paquete.length }],
      };
      const texto = JSON.stringify(manifiesto, null, 2) + "\n";
      const fixtures = fs.readFileSync(path.join(RAIZ, "crates", "protocolo", "tests", "fixtures", "LLAVES-DE-PRUEBAS-LEEME.txt"), "utf8");
      const firmaA = firmarPruebas(Buffer.from(texto), semillaPruebas(fixtures, "C57E2BA1129956D5"), "C57E2BA1129956D5");
      const firmaB = firmarPruebas(Buffer.from(texto), semillaPruebas(fixtures, "851E4472FB75946F"), "851E4472FB75946F");
      // El servidor no acepta nada que no firme la llave fijada (la B no lo está), ni un manifiesto cambiado.
      igual((await consola.pedir("PUT", "/api/servidor/publicacion", { manifiesto: texto, firma: firmaB })).estado, 422, "Firmada con otra llave: no se acepta");
      igual((await consola.pedir("PUT", "/api/servidor/publicacion", { manifiesto: texto.replace(nueva, `${nueva}9`), firma: firmaA })).estado, 422, "Manifiesto cambiado: no se acepta");
      await consola.ok("PUT", "/api/servidor/publicacion", { manifiesto: texto, firma: firmaA });
      const cambiado = Buffer.from(paquete);
      cambiado[0] ^= 1;
      igual((await consola.pedir("PUT", `/api/servidor/publicacion/${nueva}/${nombre}`, cambiado)).estado, 422, "Un archivo que no es el firmado: no se acepta");
      const pub = await consola.ok<{ vigente: { version: string } | null }>("PUT", `/api/servidor/publicacion/${nueva}/${nombre}`, paquete);
      igual(pub.vigente?.version, nueva, "El servidor da la versión firmada");
      const disponible = await consola.ok<{ disponible: { version: string } | null; equipos: Record<string, { anillo: string }> }>("GET", `/api/clientes/${c.id}/actualizaciones`);
      igual([disponible.disponible?.version, disponible.equipos[eqB.id]?.anillo], [nueva, "general"], "La consola del cliente la ve; B está en el anillo general");
      // B, en el anillo de prueba (le llega un toque por el canal): la busca, la comprueba, la baja y se «instala».
      fs.writeFileSync(path.join(B.dir, "simular-actualizacion.txt"), "ok");
      await consola.ok("PUT", `/api/clientes/${c.id}/equipos/${eqB.id}/anillo`, { anillo: "prueba" });
      const informeB = async () =>
        (await consola.ok<{ equipo: string; datos: any }[]>("GET", `/api/clientes/${c.id}/informes`)).find((x) => x.equipo === eqB.id)?.datos?.actualizacion;
      let visto: any = null;
      await esperar(
        "que B diga que se actualizó",
        async () => {
          visto = await informeB();
          return visto?.estado === "actualizada" && visto?.version_objetivo === nueva;
        },
        { plazo: 240_000, cada: 2_000 },
      ).catch((e) => {
        console.log(`Lo último de B: ${JSON.stringify(visto)}\n${B.ultimasLineas(30)}`);
        throw e;
      });
      const simulada = JSON.parse(fs.readFileSync(path.join(B.dir, "privado", "actualizacion", "simulada.json"), "utf8"));
      igual(simulada.sha256, manifiesto.archivos[0].sha256, "B bajó de la consola justo el archivo firmado");
      igual(visto.anillo, "prueba", "B dice su anillo");
      fs.rmSync(path.join(B.dir, "simular-actualizacion.txt"), { force: true });
      log(`B «se actualizó» a la ${nueva} (simulada) desde ${visto.origen}`);
    }

    // -----------------------------------------------------------------------
    paso("5. Retención en el almacén con plazos, sin fiarse de las horas que pone el equipo");
    // Versiones con otras horas, como las haría B (su usuario y su contraseña: solo añadir).
    const caAlmacen = dir("ca-almacen.pem");
    fs.writeFileSync(caAlmacen, acceso.destino.ca_pem);
    const repoUrl = `rest:${acceso.destino.donde.replace(/\/?$/, "/")}${carpetaB}`;
    const envRestic = { RESTIC_REPOSITORY: repoUrl, RESTIC_PASSWORD: contrasenaRepo, RESTIC_REST_USERNAME: acceso.destino.usuario, RESTIC_REST_PASSWORD: acceso.destino.secreto, RESTIC_CACERT: caAlmacen, RESTIC_CACHE_DIR: dir("cache-restic") };
    const comoB = (args: string[]) => {
      const r = ejecutar(resticBin, args, { env: envRestic, plazo: 300_000 });
      comprobar(r.codigo === 0, `restic ${args[0]} (como B) falló`, r.salida);
      return r.salida;
    };
    type Snap = { id: string; short_id: string; time: string; hostname: string; paths: string[] };
    const snapshots = () => JSON.parse(comoB(["snapshots", "--json", "--no-lock"])) as Snap[];
    const delAgente = snapshots();
    comprobar(delAgente.length >= 1, "La copia del agente está en el almacén", delAgente);
    const { hostname } = delAgente[0];
    const H = 3600_000;
    const confiables = [-1 * H, -3 * H, -4 * H, -5 * H];
    const falsas = [3 * 24 * H, -10 * 24 * H]; // hora futura, y una de hace 10 días subida ahora
    for (const d of [...confiables, ...falsas]) {
      fs.writeFileSync(path.join(datosB, "notas.md"), `# Notas\n${d} ${randomBytes(8).toString("hex")}\n`);
      comoB(["backup", datosB, "--host", hostname, "--time", horaLocal(new Date(Date.now() + d)), "--exclude", "*.tmp", "--exclude", "cache"]);
    }
    const todas = snapshots();
    comprobar(todas.every((s) => JSON.stringify(s.paths) === JSON.stringify(delAgente[0].paths)), "Todas en el mismo grupo (equipo y carpetas)", todas);
    // Lo que espera la consola (seQuedan, como el editor de retención) con las de confianza; las sospechosas no se tocan.
    const regla: Regla = { diarias: 0, semanales: 0, mensuales: 0, anuales: 0, plazos: { horarias: "2h" } };
    const ahoraMs = Date.now();
    const sospechosa = (s: Snap) => new Date(s.time).getTime() > ahoraMs + 24 * H || new Date(s.time).getTime() < ahoraMs - 48 * H;
    const buenas = todas.filter((s) => !sospechosa(s)).sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime() || b.id.localeCompare(a.id));
    const quedan = seQuedan(buenas.map((s) => new Date(s.time)), regla);
    const esperadas = new Set([...buenas.filter((_, i) => quedan[i]).map((s) => s.id), ...todas.filter(sospechosa).map((s) => s.id)]);
    log(`${todas.length} versiones (${todas.filter(sospechosa).length} con hora falsa); según la consola quedan ${esperadas.size}`);
    comprobar(esperadas.size < todas.length && todas.filter(sospechosa).length === 2, "El caso tiene algo que quitar y dos sospechosas");

    // Como «Retención en el almacén» (RetencionAlmacen.svelte): la regla en el equipo, su clave para el almacén y la regla en el almacén.
    const eqBAhora = await consola.equipo(c, eqB.id);
    const eqAAhora = await consola.equipo(c, eqA.id);
    const repoResumen = eqBAhora.resumen!.repositorios!.find((r) => r.id === repoId)!;
    const en = almacenDe(repoResumen, destinoDe(eqBAhora.resumen?.destinos, repoResumen), [eqAAhora, eqBAhora]);
    comprobar(en && en.admite, "La consola reconoce el almacén del repositorio (y que sabe aplicar la retención)", { repoResumen, destinos: eqBAhora.resumen?.destinos });
    comprobar(eqBAhora.resumen?.admite?.includes("retencion_plazos") && eqAAhora.resumen?.admite?.includes("retencion_plazos"), "Los dos agentes admiten plazos");
    await consola.hecha(c, eqB.id, "cambiar_retencion", { repo: repoId, ...reglaParaOrden(regla) }, { ...secretosRepo, claveAdmin: CLAVE_ADMIN });
    const claveAlmacen = nuevaClave();
    await consola.hecha(c, eqB.id, "clave_almacen", { repo: repoId, clave: claveAlmacen }, { ...secretosRepo, claveAdmin: CLAVE_ADMIN });
    const horaRetencion = HH(new Date(Date.now() + 6 * H));
    await consola.hecha(c, eqA.id, "retencion_almacen", { usuario: en.usuario, repo: en.carpeta, clave: claveAlmacen, retencion: reglaParaOrden(regla), horario: { dias: [1, 2, 3, 4, 5, 6, 7], hora: horaRetencion }, verificar: true }, { claveAdmin: CLAVE_ADMIN });
    const enAlmacen = await esperar("la regla en el resumen del almacén, con la clave comprobada", async () => {
      const r = (await consola.equipo(c, eqA.id)).resumen?.guarda_copias?.retenciones?.find((x) => x.usuario === en.usuario && x.repo === en.carpeta);
      return r?.clave === "ok" ? r : null;
    }, { plazo: 30_000 });
    comprobar(!JSON.stringify(enAlmacen).includes(claveAlmacen), "El resumen no lleva la clave del almacén");

    // Plan 0.8.0, F2 (14cc): «Conservar para siempre» una versión que la regla quitaría, con su
    // motivo, en el equipo dueño y en el almacén (como ConservarVersion.svelte); y un comentario.
    const victima = buenas.find((_, i) => !quedan[i]);
    comprobar(victima, "Hay una versión que la regla quitaría (para conservarla)", buenas.map((s, i) => [s.short_id, quedan[i]]));
    const destinosCons = destinosConservar(eqBAhora, repoResumen, [eqAAhora, eqBAhora], victima!.short_id, "Cierre contable de prueba", true);
    igual(destinosCons.map((d) => [d.quien, d.equipo.id]), [["equipo", eqB.id], ["almacen", eqA.id]], "«Conservar» va al equipo dueño y a su almacén");
    for (const d of destinosCons) await consola.hecha(c, d.equipo.id, "conservar_version", d.cuerpo, { claveAdmin: CLAVE_ADMIN });
    await esperar("la versión conservada en el resumen de B y en el del almacén", async () => {
      const [b, a] = [await consola.equipo(c, eqB.id), await consola.equipo(c, eqA.id)];
      const enA = a.resumen?.guarda_copias?.conservadas?.find((x) => x.usuario === en.usuario && x.repo === en.carpeta);
      return conservadaDe(b, repoId, victima!.id)?.motivo === "Cierre contable de prueba" && enA?.versiones.some((v) => v.version === victima!.short_id) ? b : null;
    }, { plazo: 30_000 });
    // Sin motivo, no; y quitarla reduce la protección: sin espera, el equipo la rechaza.
    const sinMotivo = await consola.mandar(c, eqB.id, "conservar_version", { repo: repoId, version: victima!.short_id, motivo: "", conservar: true }, { claveAdmin: CLAVE_ADMIN });
    comprobar((await consola.resultado(c, eqB.id, sinMotivo)).estado !== "hecha", "Sin motivo no se conserva");
    esperadas.add(victima!.id);
    // Un comentario en esa versión (inofensivo): lo guarda el equipo y lo ven sus consolas.
    await consola.hecha(c, eqB.id, "comentario_version", { repo: repoId, version: victima!.short_id, texto: "Antes de limpiar los .bak", autor: "cuenta-e2e" }, {});
    const conComentario = await esperar("el comentario en el resumen de B", async () => {
      const b = await consola.equipo(c, eqB.id);
      return comentariosDe(b, repoId, victima!.short_id).length ? b : null;
    }, { plazo: 30_000 });
    igual(comentariosDe(conComentario, repoId, victima!.short_id).map((x) => [x.texto, x.autor]), [["Antes de limpiar los .bak", "cuenta-e2e"]], "El comentario, con quién lo escribió");
    const conSecreto = await consola.mandar(c, eqB.id, "comentario_version", { repo: repoId, version: victima!.short_id, texto: "contraseña: Verano2026" }, {});
    comprobar((await consola.resultado(c, eqB.id, conSecreto)).estado !== "hecha", "Un comentario con una contraseña se rechaza");

    const ap = await consola.mandar(c, eqA.id, "aplicar_retencion_almacen", { usuario: en.usuario, repo: en.carpeta }, { claveAdmin: CLAVE_ADMIN });
    const apr = await consola.resultado(c, eqA.id, ap, { plazo: 180_000 });
    igual(apr.estado, "hecha", `Aplicar la retención en el almacén: ${apr.mensaje}`);
    log(`Almacén: ${apr.mensaje}`);
    const despues = snapshots();
    igual(despues.map((s) => s.id).sort(), [...esperadas].sort(), "Las versiones que quedan son las que dice la consola (y las de hora falsa siguen ahí)");
    comprobar(/2 versiones con una fecha que no cuadra/.test(apr.mensaje ?? ""), "El mensaje cuenta las sospechosas", apr.mensaje);
    comprobar(despues.some((x) => x.id === victima!.id) && /1 versión conservada para siempre no se toca/.test(apr.mensaje ?? ""), "La retención del almacén no quitó la conservada (y lo dice)", apr.mensaje);
    // Desde B (solo añadir) sigue sin poderse borrar nada.
    comprobar(ejecutar(resticBin, ["forget", despues[0].id], { env: envRestic }).codigo !== 0, "B no puede borrar versiones en el almacén");
    await esperar("el resultado en el resumen del almacén", async () => {
      const r = (await consola.equipo(c, eqA.id)).resumen?.guarda_copias?.retenciones?.find((x) => x.usuario === en.usuario && x.repo === en.carpeta);
      return r?.resultado === "ok" && r.versiones === despues.length ? r : null;
    }, { plazo: 60_000 });
    // v1.30: y el dueño (B) lo ve enseguida (pista `refrescar` del servidor), sin esperar a su próxima copia ni 6 h.
    const cortas = despues.map((s) => s.id.slice(0, 8)).sort();
    const trasAlmacen = Date.now();
    await esperar("las versiones que quedan en lo que ve la consola de B", async () => {
      const e = await consola.equipo(c, eqB.id);
      const r = e.resumen?.repositorios?.find((x) => x.id === repoId);
      const inf = informeDe(e.ultimo_informe as any, repoId);
      const ids = (inf?.versiones ?? []).map((v) => v.id).sort();
      return r && nVersiones(r, inf) === despues.length && JSON.stringify(ids) === JSON.stringify(cortas) ? r : null;
    }, { plazo: 45_000, cada: 1000 });
    log(`B cuenta ${despues.length} versiones ${((Date.now() - trasAlmacen) / 1000).toFixed(1)} s después del resultado del almacén`);

    // v1.45: «Retención en detalle»: lo que anotó el almacén en su historial es lo que quitó de verdad,
    // y la consola (retencionDetalle.ts, como la página) lo enseña con el repositorio de B.
    const quitadasDeVerdad = todas.filter((s) => !despues.some((d) => d.id === s.id)).map((s) => s.id.slice(0, 8)).sort();
    const infB = informeDe((await consola.equipo(c, eqB.id)).ultimo_informe as any, repoId);
    const deA = await esperar("lo que quitó la retención, en el historial del almacén", async () => {
      const l = (await consola.ok("GET", `/api/clientes/${c.id}/equipos/${eqA.id}/historial?tipo=retencion`)) as EntradaRetencion[];
      return l.some((x) => x.usuario === en.usuario && x.repo === en.carpeta) ? l : null;
    }, { plazo: 90_000, cada: 1000 });
    const vueltas = vueltasDelRepo({ propias: [], delAlmacen: deA, repo: repoId, enAlmacen: { usuario: en.usuario, carpeta: en.carpeta }, copiaDe: (id) => infB?.versiones.find((v) => v.id === id)?.copia ?? null });
    comprobar(vueltas.length === 1, "Una vez aplicada en el almacén (las de antes del paso 5 no hay)", vueltas);
    const vr = vueltas[0];
    igual(vr.versiones.map((x) => x.id).sort(), quitadasDeVerdad, "La retención en detalle enseña las versiones que quitó el almacén");
    igual([vr.origen, vr.por, vr.ok, vr.quitadas, vr.quedan, vr.antes, vr.sospechosas], ["almacen", "orden", true, quitadasDeVerdad.length, despues.length, todas.length, 2], "Quién, cuántas y las sospechosas");
    comprobar(vr.versiones.every((x) => x.motivo && x.motivo.tipo !== "restic" && x.hora), "Cada una con su hora y por qué no la guardó la regla (lo mismo que decidió el almacén)", vr.versiones);
    comprobar(vr.liberado !== null && vr.liberado > 0, "Con lo que liberó prune", vr);
    comprobar([datosB, almacen].every((p) => !JSON.stringify(deA).includes(JSON.stringify(p).slice(1, -1))), "Sin rutas", deA);
    // Sin `tipo`, el historial de siempre: una consola anterior no ve las de la retención.
    const sinTipo = (await consola.ok("GET", `/api/clientes/${c.id}/equipos/${eqA.id}/historial`)) as { tipo: string }[];
    comprobar(!sinTipo.some((x) => x.tipo === "retencion"), "Sin `tipo`, el historial no trae las de la retención", sinTipo.map((x) => x.tipo));
    log(`Retención en detalle: ${vr.versiones.length} versiones quitadas (${vr.versiones.map((x) => `${x.id} ${x.motivo?.tipo}:${x.motivo?.periodo} ${x.copia ?? "?"}`).join(", ")}), ${vr.liberado} bytes liberados`);

    // -----------------------------------------------------------------------
    paso("5a. «Buscar archivos» en todas las versiones (buscar_todas), por la sesión cifrada");
    {
      const sb = new SesionE2E(consola, c);
      await sb.abrir(eqB.id, "explorar", { repo: repoId }, secretosRepo);
      comprobar(sb.ops?.includes("buscar_todas"), "El agente anuncia «buscar_todas» en lista.ops", sb.ops);
      // Todas las páginas de una búsqueda, unidas como en la consola.
      const buscarTodo = async (args: Record<string, unknown>) => {
        const paginas: PaginaBusqueda[] = [];
        let indice: number | null = 0;
        while (indice != null) {
          const p = (await sb.pedir("buscar_todas", { ...args, indice })) as PaginaBusqueda;
          paginas.push(p);
          indice = typeof p.siguiente === "number" && p.siguiente > indice ? p.siguiente : null;
        }
        return unirBusqueda(repoId, paginas);
      };
      // «notas.md» cambió en cada versión del paso 5: está en todas las que quedan, con tamaños distintos.
      const r = await buscarTodo({ texto: "NOTAS" });
      const notas = r.archivos.find((a) => a.ruta === `${rutaRestic(datosB)}/notas.md`);
      comprobar(notas, "Encuentra notas.md (sin distinguir mayúsculas)", r.archivos.map((a) => a.ruta));
      igual(r.versionesBuscadas, despues.length, "Busca en todas las versiones del repositorio");
      igual(notas!.versiones.map((v) => v.version).sort(), cortas, "notas.md está en todas las versiones que quedan");
      comprobar(notas!.versiones.every((v, i, xs) => i === 0 || Date.parse(xs[i - 1].cuando) >= Date.parse(v.cuando)), "Sus versiones, la más reciente primero", notas!.versiones);
      comprobar(notas!.cambios >= 1 && notas!.ultimoCambio, "Sabe cuándo cambió por última vez", notas);
      comprobar(!r.recortado && r.motivo === null, "Sin recortes", r);
      const hist = (await sb.pedir("historial_archivo", { ruta: notas!.ruta })).versiones as { version: string; bytes: number }[];
      igual(notas!.versiones.map((v) => [v.version, v.bytes]), hist.map((v) => [v.version, v.bytes]), "Cuadra con «historial_archivo»");
      comprobar(!r.archivos.some((a) => a.nombre === "Facturas" || a.ruta.includes("/cache/")), "Solo archivos (ni carpetas ni lo excluido)", r.archivos.map((a) => a.ruta));
      // La factura, dentro de una carpeta: por una parte del nombre y con un rango de fechas.
      const ordenadas = [...despues].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
      const desde = ordenadas[1].time;
      const hasta = ordenadas[ordenadas.length - 2].time;
      const enRango = ordenadas.filter((s) => Date.parse(s.time) >= Date.parse(desde) && Date.parse(s.time) <= Date.parse(hasta));
      comprobar(ordenadas.length >= 3, "Hay versiones para acotar por fechas", ordenadas.length);
      const rf = await buscarTodo({ texto: "factura-0", desde, hasta });
      // (También la restaurada en el paso 4, en «Facturas/Restaurado …», que entró en las copias del paso 5.)
      const factura = rf.archivos.find((a) => a.ruta === `${rutaRestic(path.join(datosB, "Facturas"))}/factura-001.txt`);
      comprobar(factura && rf.archivos.every((a) => a.nombre === "factura-001.txt"), "Encuentra la factura por una parte del nombre", rf.archivos.map((a) => a.ruta));
      igual(rf.versionesBuscadas, enRango.length, "Con fechas, solo las versiones de esas fechas");
      igual(factura!.versiones.length, enRango.length, "La factura, en todas las de esas fechas");
      // Caracteres de los patrones: ni rompen restic ni encuentran de más.
      const rc = await buscarTodo({ texto: "otas[1]*" });
      igual(rc.archivos.length, 0, "«[», «]» y «*» se buscan como texto (nada se llama así)");
      const rmax = await buscarTodo({ texto: "notas", max: 1 });
      igual([rmax.coincidencias, rmax.recortado, rmax.motivo], [1, true, "limite"], "Con «max», recorta y dice por qué");
      const mal = await sb.pedir("buscar_todas", { texto: "x" }, true);
      comprobar(/de 2 a 100/.test(mal.error ?? ""), "Valida el texto", mal);
      const malFecha = await sb.pedir("buscar_todas", { texto: "notas", desde: "ayer" }, true);
      comprobar(/Fecha no válida/.test(malFecha.error ?? ""), "Valida las fechas", malFecha);
      await sb.cerrar();
      log(`Buscar archivos: notas.md en ${notas!.versiones.length} versiones (${notas!.cambios} cambios); la factura en ${factura!.versiones.length} de ${enRango.length} en el rango`);
    }

    // -----------------------------------------------------------------------
    paso("5a2. Una copia «Una sola vez · Ahora» (plan 0.8.0, F1): se hace y queda completada");
    {
      comprobar((await consola.equipo(c, eqB.id)).resumen?.admite?.includes("termina"), "B admite «termina»");
      const unaVez = { ...copia, id: "una-vez", nombre: "Una sola vez", horario: { dias: [], horas: [] }, termina: { una_vez: unaVezAhora(), desde: new Date().toISOString() } };
      await consola.hecha(c, eqB.id, "config", { config: { v: 1, copias: [copia, unaVez] } }, { claveAdmin: CLAVE_ADMIN });
      const hecha = await esperar("la copia «una sola vez» completada en el resumen de B", async () => {
        const k = (await consola.equipo(c, eqB.id)).resumen?.copias?.find((x) => x.id === "una-vez");
        return k?.completada ? k : null;
      }, { plazo: 180_000, cada: 2000 });
      igual([hecha.hechas, hecha.proxima ?? null, hecha.ultima?.estado], [1, null, "ok"], "Hecha una vez, sin próxima y correcta");
      // Ya no vuelve a hacerse sola (el agente da una vuelta cada 10 s).
      await dormir(25_000);
      const despuesUnaVez = (await consola.equipo(c, eqB.id)).resumen?.copias?.find((x) => x.id === "una-vez");
      igual(despuesUnaVez?.ultima?.cuando, hecha.ultima?.cuando, "Completada: no se vuelve a hacer sola");
      // «Solo a mano» y una que no tiene horario sin decirlo: la primera vale; la segunda, no.
      const aMano = { ...copia, id: "a-mano", nombre: "Solo a mano", horario: { dias: [], horas: [] }, a_mano: true };
      await consola.hecha(c, eqB.id, "config", { config: { v: 1, copias: [copia, aMano] } }, { claveAdmin: CLAVE_ADMIN });
      const km = await esperar("la copia «solo a mano» en el resumen, sin próxima", async () => {
        const k = (await consola.equipo(c, eqB.id)).resumen?.copias?.find((x) => x.id === "a-mano");
        return k?.a_mano ? k : null;
      }, { plazo: 20_000 });
      igual(km.proxima ?? null, null, "Solo a mano: sin próxima");
      const mal = await consola.mandar(c, eqB.id, "config", { config: { v: 1, copias: [copia, { ...aMano, a_mano: false }] } }, { claveAdmin: CLAVE_ADMIN });
      comprobar((await consola.resultado(c, eqB.id, mal)).estado === "fallida", "Sin horario y sin «solo a mano» no vale");
      await consola.hecha(c, eqB.id, "config", { config: { v: 1, copias: [copia] } }, { claveAdmin: CLAVE_ADMIN });
      log(`Una sola vez: completada ${hecha.completada}`);
    }

    // -----------------------------------------------------------------------
    paso("5b. Consola en vivo: la copia programada se ve empezar y sus cifras llegan sin recargar (canal en vivo)");
    {
      // El canal como lo abre el navegador: cookie de sesión y Origin de este servidor (desde otra web, no).
      const ajeno = await OyenteVivo.abrir(s1.url, c.id, consola.cookieSesion, s1.ca, "https://otra.example").then(
        () => null,
        (e) => e as { estado?: number },
      );
      igual(ajeno?.estado, 403, "El canal en vivo no se abre desde otra web");
      const oyente = await OyenteVivo.abrir(s1.url, c.id, consola.cookieSesion, s1.ca);
      try {
        await oyente.esperar("el saludo", (m) => m.t === "hola", { plazo: 10_000 });
        // Una hora de copia dentro de un minuto o dos (y al menos 5 min después de la anterior: el agente no copia antes).
        const minimo = Math.max(Date.now() + 75_000, antes + 5 * 60_000 + 20_000);
        const slot = new Date(Math.ceil(minimo / 60_000) * 60_000);
        const horas = [horaCopia, hm(slot)];
        const conVivo = { ...copia, horario: { ...copia.horario, horas, reglas: [{ tipo: "horas", dias: [1, 2, 3, 4, 5, 6, 7], horas }, copia.horario.reglas[1]] } };
        await consola.hecha(c, eqB.id, "config", { config: { v: 1, copias: [conVivo] } }, { claveAdmin: CLAVE_ADMIN });
        await oyente.esperar("que B subió su configuración", (m) => m.t === "config" && m.equipo === eqB.id, { plazo: 20_000 });
        // Algo nuevo que copiar (la copia solo guarda versión si hay cambios), y que dure unos
        // segundos con la subida limitada del modo discreto (el agente cuenta el progreso cada 5 s).
        fs.writeFileSync(path.join(datosB, "notas.md"), `# Notas\nantes de la copia programada ${randomBytes(4).toString("hex")}\n`);
        fs.mkdirSync(path.join(datosB, "Relleno-programada"), { recursive: true });
        for (let n = 0; n < 12; n++) fs.writeFileSync(path.join(datosB, "Relleno-programada", `parte-${n}.bin`), randomBytes(4 * 1024 * 1024));
        // Lo que ve la consola antes (como «Estado»: el resumen y los últimos informes).
        type ResumenCliente = { equipos: { id: string; resumen?: { copias?: { id: string; ultima?: { cuando: string } }[]; repositorios?: { id: string }[] } }[] };
        const cifras = async () => {
          const [res, infs] = await Promise.all([consola.ok<ResumenCliente>("GET", `/api/clientes/${c.id}/resumen`), consola.ok<{ equipo: string; recibido: string; datos: any }[]>("GET", `/api/clientes/${c.id}/informes`)]);
          const e = res.equipos.find((x) => x.id === eqB.id);
          const r = e?.resumen?.repositorios?.find((x) => x.id === repoId);
          const inf = informeDe(infs.find((x) => x.equipo === eqB.id) ?? null, repoId);
          return { ultima: e?.resumen?.copias?.find((x) => x.id === "documentos")?.ultima?.cuando ?? null, versiones: r ? nVersiones(r as any, inf) : 0 };
        };
        const previas = await cifras();
        log(`Copia programada a las ${hm(slot)} (en ${Math.round((slot.getTime() - Date.now()) / 1000)} s); la consola ve ${previas.versiones} versiones`);
        const desde = oyente.mensajes.length;
        const empieza = await oyente.esperar("que empieza la copia programada de B", (m) => m.t === "progreso" && m.equipo === eqB.id && m.estado === "empieza", {
          plazo: slot.getTime() - Date.now() + 60_000,
          desde,
        });
        const tarde = (empieza.llegada - slot.getTime()) / 1000;
        log(`La consola en vivo vio empezar la copia ${tarde.toFixed(1)} s después de su hora`);
        comprobar(tarde < 30, `La consola se entera de que la copia programada empezó sin recargar (${tarde.toFixed(1)} s)`);
        // Lo que pide la consola al oírlo: el progreso, con la copia en marcha.
        const enMarcha = await consola.ok<{ equipo: string; tareas: any[] }[]>("GET", `/api/clientes/${c.id}/progreso`);
        comprobar(
          enMarcha.some((x) => x.equipo === eqB.id && x.tareas.some((t) => t.tipo === "copia" && t.copia === "documentos")),
          "Al oír «empieza», el progreso trae la copia en marcha",
          enMarcha,
        );
        const termina = await oyente.esperar("que termina la copia programada de B", (m) => m.t === "progreso" && m.equipo === eqB.id && m.estado === "termina", {
          plazo: 180_000,
          desde: oyente.mensajes.indexOf(empieza) + 1,
        });
        // Como la consola: con cada aviso de B desde el final, vuelve a pedir las cifras, hasta que traen la copia nueva.
        let i = oyente.mensajes.indexOf(termina);
        let fresco: { aviso: (typeof oyente.mensajes)[number]; listo: number } | null = null;
        const limite = Date.now() + 30_000;
        while (!fresco) {
          const aviso = oyente.mensajes[i];
          const ahora = await cifras();
          if (ahora.ultima && ahora.ultima !== previas.ultima && ahora.versiones > previas.versiones) fresco = { aviso, listo: Date.now() };
          else {
            const sig = await oyente.esperar("las cifras nuevas de B", (m) => m.equipo === eqB.id && ["informe", "config", "progreso"].includes(m.t), { plazo: Math.max(1_000, limite - Date.now()), desde: i + 1 });
            i = oyente.mensajes.indexOf(sig);
          }
        }
        const tras = (fresco.listo - termina.llegada) / 1000;
        log(`Cifras nuevas en la consola ${tras.toFixed(1)} s después del final (al oír «${fresco.aviso.m.t}»)`);
        comprobar(tras < 10, `Las cifras de la copia programada llegan en segundos, sin recargar (${tras.toFixed(1)} s)`);
        comprobar(fresco.listo - fresco.aviso.llegada < 3_000, "Las cifras ya estaban al llegar el aviso (sin esperar a ningún sondeo)");
      } finally {
        oyente.cerrar();
      }
    }

    // -----------------------------------------------------------------------
    paso("6a. Notificaciones por correo: aviso de una copia fallida y «Volvió a funcionar»");
    const canal = await consola.ok("POST", "/api/servidor/notificaciones/canales", {
      tipo: "correo",
      nombre: "Correo de prueba",
      config: { host: "127.0.0.1", puerto: buzon.puerto, seguridad: "ninguna", remitente: "Resguardo <avisos@prueba.example>" },
      codigo: await consola.totp!.codigo(),
    });
    comprobar(canal.completo === true, "El canal de correo queda completo", canal);
    const prueba = await consola.ok("POST", `/api/servidor/notificaciones/canales/${canal.id}/prueba`);
    comprobar(prueba.ok, `«Enviar prueba»: ${prueba.mensaje}`, prueba);
    await esperar("el correo de prueba en el buzón", () => buzon.correos.find((m) => m.para.some((p) => p.includes(CORREO))), { plazo: 30_000 });
    // La copia de B falla: su carpeta ya no está.
    const fuera = `${datosB}-fuera`;
    fs.renameSync(datosB, fuera);
    const fallo = await copiarAhora(consola, c);
    igual(fallo.estado, "fallo", `La copia sin su carpeta falla (${fallo.mensaje})`);
    const aviso = await esperar("el correo del aviso (copia fallida)", () => buzon.correos.find((m) => /Falló la copia «Documentos» en «EQUIPO-B»/.test(m.asunto)), { plazo: 90_000 });
    log(`Correo: «${aviso.asunto}»`);
    comprobar(!aviso.datos.includes(datosB) && !aviso.datos.includes(acceso.destino.secreto), "El correo no lleva rutas ni secretos");
    const avisos = await consola.ok("GET", `/api/clientes/${c.id}/avisos?abiertos=1`);
    comprobar(avisos.some((a: any) => a.tipo === "copia_fallida" && a.equipo === eqB.id), "El aviso está en la lista de la consola", avisos);
    fs.renameSync(fuera, datosB);
    const otraVez = await copiarAhora(consola, c);
    igual(otraVez.estado, "ok", `La copia vuelve a funcionar (${otraVez.mensaje})`);
    const vuelve = await esperar("el correo «Volvió a funcionar»", () => buzon.correos.find((m) => /Volvió a funcionar la copia «Documentos» en «EQUIPO-B»/.test(m.asunto)), { plazo: 90_000 });
    log(`Correo: «${vuelve.asunto}»`);
    const registro = await consola.ok("GET", "/api/servidor/notificaciones/registro");
    comprobar(registro.some((e: any) => e.tipo === "recuperacion" && e.estado === "enviado"), "El registro de envíos tiene la recuperación enviada", registro);

    // -----------------------------------------------------------------------
    paso("6a1. Informe ejecutivo (G1): programado, «Descargar el informe» y «Enviar ahora» con el PDF adjunto");
    const progInforme = await consola.ok("PUT", `/api/clientes/${c.id}/informe-ejecutivo`, { activo: true, periodo: "semanal", dia_semana: 1, destinatarios: ["direccion@prueba.example"], logo: "prestador" });
    comprobar(progInforme.activo === true && progInforme.destinatarios.length === 1, "El informe semanal queda programado", progInforme);
    const maloInforme = await consola.pedir("PUT", `/api/clientes/${c.id}/informe-ejecutivo`, { destinatarios: ["no es un correo"] });
    igual(maloInforme.estado, 422, "Un destinatario que no es un correo se rechaza");
    // La regla que manda la consola (solo ids y estados) y el prestador, con su nombre.
    await consola.ok("PUT", `/api/clientes/${c.id}/informe-ejecutivo/regla`, { copias: [{ equipo: eqB.id, copia: "otra", partes: ["cumple", "cumple", "falta", "falta", "cumple"] }] });
    await consola.ok("PUT", "/api/servidor/informes", { nombre: "Soporte de prueba" });
    const verInforme = await consola.ok("GET", `/api/clientes/${c.id}/informe-ejecutivo`);
    comprobar(verInforme.correo === true && verInforme.regla?.copias === 1 && verInforme.prestador?.nombre === "Soporte de prueba", "El informe sabe del correo, la regla y el prestador", verInforme);
    const pdfInforme = await consola.pedir("GET", `/api/clientes/${c.id}/informe-ejecutivo/pdf?periodo=semanal&cual=actual`);
    comprobar(pdfInforme.estado === 200 && pdfInforme.texto.startsWith("%PDF-") && String(pdfInforme.cabeceras["content-type"]).includes("application/pdf"), "«Descargar el informe» da un PDF", pdfInforme.estado);
    const enviadoInforme = await consola.ok("POST", `/api/clientes/${c.id}/informe-ejecutivo/enviar`, { periodo: "semanal", cual: "actual" });
    igual(enviadoInforme.enviados, 1, "«Enviar ahora» lo pone en la cola para su destinatario");
    const correoInforme = await esperar(
      "el correo del informe ejecutivo con el PDF",
      () => buzon.correos.find((m) => m.para.some((p) => p.includes("direccion@prueba.example")) && /Informe semanal de copias/.test(m.asunto)),
      { plazo: 60_000 },
    );
    log(`Correo: «${correoInforme.asunto}»`);
    comprobar(/application\/pdf/.test(correoInforme.datos) && correoInforme.datos.includes("JVBERi0"), "El correo lleva el PDF adjunto");
    comprobar(!correoInforme.datos.includes(datosB) && !correoInforme.datos.includes(acceso.destino.secreto), "El correo del informe no lleva rutas ni secretos");
    const regInforme = await consola.ok("GET", `/api/clientes/${c.id}/notificaciones/registro`);
    comprobar(regInforme.some((e: any) => e.tipo === "informe" && e.estado === "enviado"), "El registro de envíos tiene el informe enviado", regInforme);

    // -----------------------------------------------------------------------
    paso("6a2. «Orden destructiva pendiente»: se cierra al aplicarse o cancelarse, y la siguiente vuelve a avisar");
    // La de la retención del paso 5 ya se aplicó: su aviso está cerrado, así que esta avisa otra vez.
    const destructivas = () => buzon.correos.filter((m) => /Orden con espera en «ALMACEN-A»/.test(m.asunto));
    const cancelar = async (o: { id: string }) => {
      await consola.ok("POST", `/api/clientes/${c.id}/ordenes/${o.id}/cancelar`);
      await consola.resultado(c, eqA.id, o as any, { estados: ["cancelada"], plazo: 10_000 });
    };
    const d1 = await consola.mandar(c, eqA.id, "aplicar_retencion_almacen", { usuario: en.usuario, repo: en.carpeta }, { claveAdmin: CLAVE_ADMIN }, { esperar: true });
    await esperar("el correo de la orden destructiva pendiente", () => destructivas().length === 1 || null, { plazo: 60_000 });
    log(`Correo: «${destructivas()[0].asunto}»`);
    await cancelar(d1);
    // El servidor la cierra en cuanto se cancela (sin «Volvió a funcionar»).
    await dormir(5_000);
    const d2 = await consola.mandar(c, eqA.id, "aplicar_retencion_almacen", { usuario: en.usuario, repo: en.carpeta }, { claveAdmin: CLAVE_ADMIN }, { esperar: true });
    await esperar("otro correo para la orden destructiva siguiente", () => destructivas().length === 2 || null, { plazo: 60_000 });
    await cancelar(d2);
    await dormir(5_000);
    comprobar(!buzon.correos.some((m) => /Orden con espera/.test(m.asunto) && /^Resuelto|Volvió a funcionar/.test(m.asunto)), "Ningún «Resuelto» ni «Volvió a funcionar» de una orden destructiva", buzon.correos.map((m) => m.asunto));
    const reg2 = await consola.ok("GET", "/api/servidor/notificaciones/registro");
    comprobar(!reg2.some((e: any) => e.tipo === "recuperacion" && /Orden con espera/.test(e.titulo)), "El registro no tiene recuperación de una orden destructiva", reg2);

    // -----------------------------------------------------------------------
    paso("6b. Verificación automática y «Verificar ahora»");
    comprobar(eqBAhora.resumen?.admite?.includes("verificacion_auto"), "B admite la verificación automática");
    await consola.hecha(c, eqB.id, "config", { config: { v: 1, copias: [copia], verificaciones: { [repoId]: { cada_dias: 7, porcentaje: 25 } } } }, { claveAdmin: CLAVE_ADMIN });
    const va = await esperar("la verificación automática en el resumen", async () => (await consola.equipo(c, eqB.id)).resumen?.repositorios?.find((r) => r.id === repoId)?.verificacion_auto, { plazo: 30_000 });
    comprobar(va.cada_dias === 7 && va.porcentaje === 25 && va.proxima && new Date(va.proxima).getTime() > Date.now(), "Cada 7 días, 25 %, con su próxima vez", va);
    const antesVerificar = Date.now();
    await consola.hecha(c, eqB.id, "verificar_ahora", { repo: repoId });
    const ver = await esperar("el resultado de la verificación en el informe", async () => {
      const inf = informeDe((await consola.equipo(c, eqB.id)).ultimo_informe as any, repoId);
      return inf?.verificacion?.ultima && new Date(inf.verificacion.ultima).getTime() >= antesVerificar - 2_000 ? inf.verificacion : null;
    }, { plazo: 180_000, cada: 1000 });
    igual(ver.resultado, "ok", `Verificación (${ver.mensaje_corto ?? ""})`);
    // v1.40: con un horario de reglas (como el de las copias); `cada_dias` sigue para un agente anterior.
    comprobar(eqBAhora.resumen?.admite?.includes("verificacion_horario"), "B admite la verificación con horario");
    const horarioVerif = { dias: [], horas: [], reglas: [{ tipo: "mensual", dia: 1, hora: "04:00" }, { tipo: "horas", dias: [6, 7], horas: ["02:30"] }] };
    await consola.hecha(c, eqB.id, "config", { config: { v: 1, copias: [copia], verificaciones: { [repoId]: { cada_dias: 7, porcentaje: 25, horario: horarioVerif } } } }, { claveAdmin: CLAVE_ADMIN });
    const vh = await esperar("la verificación con horario en el resumen", async () => {
      const v = (await consola.equipo(c, eqB.id)).resumen?.repositorios?.find((r) => r.id === repoId)?.verificacion_auto as any;
      return v?.horario?.reglas?.length === 2 ? v : null;
    }, { plazo: 30_000 });
    comprobar(vh.porcentaje === 25 && vh.cada_dias >= 1 && vh.cada_dias <= 31 && vh.proxima && new Date(vh.proxima).getTime() > Date.now(), "Con horario: 25 %, un cada_dias para consolas anteriores y la próxima vez", vh);
    const enProx = new Date(vh.proxima);
    comprobar((enProx.getDate() === 1 && enProx.getHours() === 4) || ([0, 6].includes(enProx.getDay()) && enProx.getHours() === 2 && enProx.getMinutes() === 30), "La próxima, en una de sus reglas", vh.proxima);

    // v1.40: observaciones y comentarios (en el servidor, sin la clave); se comprueban tras restaurar la copia de la consola.
    await consola.ok("PUT", `/api/clientes/${c.id}/notas/observacion`, { tipo: "equipo", objeto: eqB.id, texto: "**Caja**: llamar a Luis si falla" });
    await consola.ok("POST", `/api/clientes/${c.id}/notas/comentarios`, { tipo: "repositorio", objeto: `${eqB.id}/${repoId}`, texto: "Verificación con horario puesta." });

    // -----------------------------------------------------------------------
    paso("6b2. Copia externa a un repositorio que ya existe (como la subida a la nube de la app de escritorio), con bloqueo");
    {
      comprobar(eqBAhora.resumen?.admite?.includes("externa_existente"), "B admite la copia externa a uno que ya existe");
      // «La nube»: un repositorio con el troceado del de B y sus versiones de hasta ahora (lo que subió la app antigua), con otra contraseña.
      const nube = dir("nube-copias");
      const claveNube = Buffer.from(aleatorio(24)).toString("base64url");
      const envNube = { ...envRestic, RESTIC_REPOSITORY: path.join(nube, "ventas"), RESTIC_PASSWORD: claveNube, RESTIC_FROM_REPOSITORY: repoUrl, RESTIC_FROM_PASSWORD: contrasenaRepo };
      for (const args of [["init", "--copy-chunker-params"], ["copy"]]) {
        const r = ejecutar(resticBin, args, { env: envNube, plazo: 300_000 });
        comprobar(r.codigo === 0, `restic ${args[0]} de «la nube» falló`, r.salida);
      }
      const enNube = () => (JSON.parse(ejecutar(resticBin, ["snapshots", "--json", "--no-lock"], { env: envNube }).salida) as Snap[]).length;
      const yaSubidas = enNube();
      // Algo nuevo en B (lo que falta allí).
      fs.writeFileSync(path.join(datosB, "notas.md"), `# Notas\nantes de la copia externa ${randomBytes(4).toString("hex")}\n`);
      const nueva = await copiarAhora(consola, c);
      igual(nueva.estado, "ok", `Una copia más en B (${nueva.mensaje ?? ""})`);
      const externa = {
        repo: repoId,
        destino: { id: `externa-${randomBytes(3).toString("hex")}`, tipo: "local", donde: nube },
        ruta: "ventas",
        existente: true,
        contrasena_destino: claveNube,
        hora: "03:00",
        retencion: reglaParaOrden({ diarias: 7, semanales: 4, mensuales: 12, anuales: 2 }),
        bloqueo_dias: 30,
      };
      // «Probar»: dice lo que hay y no guarda nada.
      const prueba = await consola.hecha(c, eqB.id, "cambiar_copia_externa", { ...externa, solo_probar: true }, secretosRepo);
      comprobar(/se abre con esa contraseña \(\d+ versiones?\)/.test(prueba.mensaje ?? "") && /Trocea igual/.test(prueba.mensaje ?? ""), `«Probar»: ${prueba.mensaje}`);
      comprobar(!(prueba.mensaje ?? "").includes(nube) && !(prueba.mensaje ?? "").includes(claveNube), "«Probar» no dice rutas ni contraseñas", prueba.mensaje);
      comprobar(!(await consola.equipo(c, eqB.id)).resumen?.repositorios?.find((r) => r.id === repoId)?.externa, "Probar no guardó la copia externa");
      // Con otra contraseña de «la nube»: no se abre y no se guarda nada.
      const mala = await consola.resultado(c, eqB.id, await consola.mandar(c, eqB.id, "cambiar_copia_externa", { ...externa, contrasena_destino: "no es esta" }, secretosRepo), { plazo: 120_000 });
      comprobar(mala.estado === "fallida" && /contraseña no abre/.test(mala.mensaje ?? ""), `Con otra contraseña, fallida: ${mala.mensaje}`);
      // Guardarla y subir ahora: solo lo nuevo.
      const guardada = await consola.hecha(c, eqB.id, "cambiar_copia_externa", externa, secretosRepo, {}, 120_000);
      log(`Copia externa: ${guardada.mensaje}`);
      const ext = await esperar("la copia externa en el resumen de B", async () => (await consola.equipo(c, eqB.id)).resumen?.repositorios?.find((r) => r.id === repoId)?.externa, { plazo: 20_000 });
      comprobar(ext.existente === true && ext.bloqueo_dias === 30 && ext.con_retencion === true, "El resumen dice: a uno que ya existía, bloqueo de 30 días, con retención", ext);
      const antesSubir = Date.now();
      await consola.hecha(c, eqB.id, "subir_ahora", { repo: repoId });
      const subida = await esperar("el resultado de la copia externa en el informe", async () => {
        const inf = informeDe((await consola.equipo(c, eqB.id)).ultimo_informe as any, repoId);
        return inf?.externa?.ultima && new Date(inf.externa.ultima).getTime() >= antesSubir - 2_000 ? inf.externa : null;
      }, { plazo: 180_000, cada: 1000 });
      igual(subida.resultado, "ok", `Copia externa (${subida.mensaje_corto ?? ""})`);
      comprobar(/copias? subidas? \(\d+ ya estaba/.test(subida.mensaje_corto ?? ""), "Solo subió lo que faltaba (lo demás ya estaba en el destino)", subida.mensaje_corto);
      const total = enNube();
      comprobar(total > yaSubidas, `«La nube» tiene lo nuevo (${yaSubidas} → ${total} versiones)`);
      // Sin repetir ninguna: las mismas que en el almacén.
      igual(total, snapshots().length, "Ni una versión repetida en «la nube»");
    }

    // -----------------------------------------------------------------------
    paso("6b3. «Comprobar la contraseña» (14bbb): el equipo abre de verdad el repositorio; una que no es se rechaza y cuenta como intento");
    {
      comprobar(eqBAhora.resumen?.admite?.includes("comprobar_contrasena"), "B admite «Comprobar la contraseña»");
      const bien = await consola.hecha(c, eqB.id, "comprobar_contrasena", { repo: repoId }, secretosRepo, {}, 180_000);
      comprobar(/La contraseña abre/.test(bien.mensaje ?? ""), `Bien: ${bien.mensaje}`);
      // La copia externa a «la nube» usa otra contraseña: se dice, no se prueba con esta.
      comprobar(/usa otra contraseña/.test(bien.mensaje ?? ""), "La copia externa con otra contraseña se dice aparte", bien.mensaje);
      comprobar(!(bien.mensaje ?? "").includes(contrasenaRepo) && !(bien.mensaje ?? "").toLowerCase().includes("restic"), "Sin la contraseña ni la palabra del motor", bien.mensaje);
      const detalle = JSON.parse(bien.detalle ?? "{}");
      igual(detalle.resultado, "abre", "El detalle dice que abre");
      const cc = await esperar("la fecha de la comprobación en el resumen de B", async () => (await consola.equipo(c, eqB.id)).resumen?.repositorios?.find((r) => r.id === repoId)?.contrasena_comprobada, { plazo: 30_000 });
      comprobar(cc.resultado === "abre" && cc.bien && Date.now() - new Date(cc.bien).getTime() < 10 * 60_000, "Queda la fecha en el resumen", cc);
      // Una que no es: el equipo la rechaza sin probar nada (y cuenta para el bloqueo por intentos).
      const mal = await consola.resultado(c, eqB.id, await consola.mandar(c, eqB.id, "comprobar_contrasena", { repo: repoId }, { repo: { repo: repoId, contrasena: "no es esta" } }), { plazo: 60_000 });
      comprobar(mal.estado === "rechazada" && /no es correcta/.test(mal.mensaje ?? ""), `Mal: ${mal.estado}: ${mal.mensaje}`);
      const tras = (await consola.equipo(c, eqB.id)).resumen?.repositorios?.find((r) => r.id === repoId)?.contrasena_comprobada;
      igual(tras?.bien, cc.bien, "Una que no es no cambia la fecha");
    }

    // -----------------------------------------------------------------------
    paso("6c. Copia de la consola, restaurarla en otra carpeta y que los equipos vuelvan solos");
    // v1.50 (9b): un ancla de antes de la copia (como la de un resumen por correo).
    const anclaAntes = anclaDe(c.id, ((await consola.ok("GET", `/api/clientes/${c.id}/auditoria?orden=desc&limite=1`)) as EntradaAuditoria[])[0]);
    const sal = salRespaldo();
    await consola.ok("PUT", "/api/servidor/respaldo", { activo: true, publica: await publicaRespaldo(argon2, CLAVE_RESPALDO, sal), sal });
    const hecho = await consola.ok("POST", "/api/servidor/respaldo/ahora");
    comprobar(hecho.ultima?.ok && hecho.ultima.archivo, "«Hacer ahora» hizo la copia", hecho);
    const archivo = path.join(s1.datos, "respaldos", hecho.ultima.archivo);
    comprobar(fs.existsSync(archivo), "El archivo de la copia está en respaldos/", archivo);
    const identidad = (await consola.ok("GET", "/api/servidor")).identidad as string;
    // Después de la copia, una orden más: el equipo va por delante de lo que recuerda la copia.
    const trasCopia = await copiarAhora(consola, c);
    igual(trasCopia.estado, "ok", "Copia después de la copia de la consola");
    // v1.50 (9b): el ancla de la auditoría. La de la copia de la consola y la de ahora (más entradas).
    const cabeza = async (k: Consola) => ((await k.ok("GET", `/api/clientes/${c.id}/auditoria?orden=desc&limite=1`)) as EntradaAuditoria[])[0];
    const anclaAhora = anclaDe(c.id, await cabeza(consola));
    comprobar(anclaAhora.n > anclaAntes.n, "Hay actividad después de la copia de la consola", [anclaAntes, anclaAhora]);
    // B vuelve a conectar y guarda el ancla de ahora (llega firmada en el saludo del canal).
    const anclasB = path.join(B.dir, "privado", "anclas-auditoria.json");
    await B.parar();
    B.arrancar();
    await esperar("que B guarde el ancla de ahora", async () => {
      if (!fs.existsSync(anclasB)) return null;
      const l = (JSON.parse(fs.readFileSync(anclasB, "utf8")).consolas?.[`${identidad}|${c.id}`] ?? []) as { n: number; hash: string }[];
      return l.at(-1)?.n === anclaAhora.n && l.at(-1)?.hash === anclaAhora.hash ? l : null;
    }, { plazo: 60_000, cada: 500 });
    await s1.parar();
    const datosRestaurados = dir("servidor-1-restaurado");
    const rest1 = ejecutar(servidorBin, ["restaurar-respaldo", archivo, "--datos", datosRestaurados, "--confiar-en", identidad], { env: { RESGUARDO_CLAVE_RESPALDO: CLAVE_RESPALDO } });
    comprobar(rest1.codigo === 0, "restaurar-respaldo", rest1.salida);
    const s1r = new Servidor("Servidor 1 (restaurado)", servidorBin, datosRestaurados, s1.puerto, path.join(registros, "servidor-1-restaurado.log"));
    await s1r.arrancar();
    const consolaR = new Consola(s1r);
    await consolaR.entrar(CORREO, CONTRASENA, consola.totp!);
    igual((await consolaR.ok("GET", "/api/servidor")).identidad, identidad, "La misma identidad (la que fijaron los equipos)");
    for (const e of [eqA, eqB]) {
      await esperar(`que ${e.nombre} vuelva a conectar con el servidor restaurado`, async () => (await consolaR.equipo(c, e.id)).conectado, { plazo: 120_000, cada: 1000 });
    }
    const canales = (await consolaR.ok("GET", "/api/servidor/notificaciones")).canales;
    const notasR = (await consolaR.ok("GET", `/api/clientes/${c.id}/notas`)).objetos as any[];
    comprobar(notasR.some((o) => o.tipo === "equipo" && o.titulo === "Caja: llamar a Luis si falla") && notasR.some((o) => o.tipo === "repositorio" && o.comentarios === 1), "Las observaciones y los comentarios vinieron en la copia", notasR);
    comprobar(canales.length === 1 && canales[0].completo, "El canal de correo vino en la copia", canales);
    // Una orden desde el servidor restaurado (que recuerda un número de orden anterior).
    const tras = await copiarAhora(consolaR, c);
    igual(tras.estado, "ok", "Copia pedida desde el servidor restaurado");
    // 9b: la actividad del servidor restaurado vuelve atrás. B lo nota con el ancla que guardó y
    // lo cuenta en su historial: aviso «auditoria_rehecha» («Este servidor…»).
    await esperar("el aviso «auditoria_rehecha» de B en el servidor restaurado", async () => {
      const av = (await consolaR.ok("GET", `/api/clientes/${c.id}/avisos`)) as any[];
      return av.find((a) => a.tipo === "auditoria_rehecha" && a.equipo === eqB.id && /^Este servidor rehízo/.test(a.mensaje)) ?? null;
    }, { plazo: 90_000, cada: 1000 });
    const rehechaB = ((await consolaR.ok("GET", `/api/clientes/${c.id}/equipos/${eqB.id}/historial?tipo=auditoria_rehecha`)) as any[])[0];
    comprobar(rehechaB?.antes?.n === anclaAhora.n && rehechaB?.antes?.hash === anclaAhora.hash && !JSON.stringify(rehechaB).includes("http"), "B cuenta qué ancla no cuadró (sin la dirección de la consola)", rehechaB);
    // «Comprobar con un ancla» (lo mismo que hace la consola, lib/auditoria.ts) con la actividad del restaurado.
    const actividadR: EntradaAuditoria[] = [];
    for (let desde = 0; ; ) {
      const p = (await consolaR.ok("GET", `/api/clientes/${c.id}/auditoria?desde=${desde}&limite=1000`)) as EntradaAuditoria[];
      actividadR.push(...p);
      if (p.length < 1000) break;
      desde = p[p.length - 1].n;
    }
    igual(comprobarAncla(actividadR, anclaAntes).estado, "bien", "El ancla de antes de la copia cuadra con el servidor restaurado");
    comprobar(comprobarAncla(actividadR, anclaAhora).estado !== "bien", "El ancla de después no cuadra (la actividad volvió atrás)", comprobarAncla(actividadR, anclaAhora));
    comprobar(leerAncla(`Ancla: ${lineaAncla(anclaAntes)}`)?.hash === anclaAntes.hash, "La línea del ancla se lee", lineaAncla(anclaAntes));

    // -----------------------------------------------------------------------
    paso("7. Volver a vincular B con otro servidor (misma clave de administración): sube su historial");
    const s2 = new Servidor("Servidor 2", servidorBin, dir("servidor-2"), await puertoLibre(), path.join(registros, "servidor-2.log"));
    await s2.arrancar();
    const consola2 = new Consola(s2);
    await consola2.primerArranque(CORREO, "Ana", CONTRASENA);
    const c2: Cliente = await consola2.ok("POST", "/api/clientes", { nombre: "Café del Sur", espera_min_horas: 1 });
    Object.assign(c2, await consola2.ok("GET", `/api/clientes/${c2.id}`));
    const eqB2 = await consola2.emparejar(c2, B, CLAVE_ADMIN, "navegador");
    const historial = (await esperar("el historial de B en el servidor nuevo", async () => {
      const h = (await consola2.ok("GET", `/api/clientes/${c2.id}/equipos/${eqB2.id}/historial?limite=500`)) as any[];
      return h.filter((x) => x.tipo === "copia").length >= 4 ? h : null;
    }, { plazo: 120_000, cada: 1000 })) as any[];
    const copiasH = historial.filter((x) => x.tipo === "copia");
    comprobar(copiasH.some((x) => x.resultado === "fallo") && copiasH.some((x) => x.resultado === "ok"), "El historial trae las vueltas de antes (también la que falló)", copiasH);
    comprobar(historial.some((x) => x.tipo === "verificacion"), "Y la verificación", historial);
    log(`Historial en el servidor nuevo: ${historial.length} entradas (${copiasH.length} vueltas de copia)`);
    // La consola nueva ve el repositorio con sus versiones sin esperar al informe de 5 minutos.
    await esperar("el repositorio con versiones en el servidor nuevo", async () => {
      const e = await consola2.equipo(c2, eqB2.id);
      const r = e.resumen?.repositorios?.find((x) => x.id === repoId);
      return r && nVersiones(r, informeDe(e.ultimo_informe as any, repoId)) > 0;
    }, { plazo: 60_000, cada: 1000 });

    // -----------------------------------------------------------------------
    paso("7b. «Este equipo sustituye a…» (0.8.4): D pierde su vínculo, entra como nuevo y recupera su configuración sin duplicar copias");
    {
      const D = new Agente("EQUIPO-D", agenteBin, dir("agente-d"), path.join(registros, "agente-d.log"));
      const datosD = dir("datos-d");
      crearDatos(datosD, 4);
      const viejo = await consolaR.emparejar(c, D, CLAVE_ADMIN);
      const accesoD = await consolaR.hechaSellada<Acceso>(c, eqA.id, "guarda_copias", { anadir: viejo.id }, { claveAdmin: CLAVE_ADMIN });
      const repoD = "ventas-d";
      const contrasenaD = Buffer.from(aleatorio(32)).toString("base64url");
      const destinoD = {
        id: `almacen-${eqA.id.slice(0, 8)}`,
        nombre: eqA.nombre,
        tipo: "rest",
        donde: accesoD.destino.donde,
        usuario: accesoD.destino.usuario,
        secreto: accesoD.destino.secreto,
        ca_pem: accesoD.destino.ca_pem,
        equipo_almacen: eqA.id,
      };
      await consolaR.hecha(c, viejo.id, "crear_repositorio", { id: repoD, nombre: "Ventas", contrasena: contrasenaD, destino: destinoD }, { claveAdmin: CLAVE_ADMIN }, {}, 120_000);
      const horaD = HH(new Date(Date.now() + 5 * 3600_000));
      const horario = { dias: [1, 2, 3, 4, 5, 6, 7], horas: [horaD] };
      const copiasD = [
        { id: "ventas", nombre: "Ventas", repo: repoD, carpetas: [path.join(datosD, "Facturas")], exclusiones: ["*.tmp"], horario, activa: true, gancho: null },
        { id: "notas", nombre: "Notas", repo: repoD, carpetas: [datosD], exclusiones: ["cache"], horario, activa: true, gancho: null },
      ];
      // Con su verificación semanal, como el equipo real: también tiene que recuperarse.
      const configD = { v: 1, copias: copiasD, verificaciones: { [repoD]: { cada_dias: 7, porcentaje: 25 } } };
      await consolaR.hecha(c, viejo.id, "config", { config: configD }, { claveAdmin: CLAVE_ADMIN });
      const copiar = async (id: string, copia: string) => {
        const de = async () => (await consolaR.equipo(c, id)).resumen?.copias?.find((x) => x.id === copia)?.ultima;
        const antes = (await de())?.cuando;
        await consolaR.hecha(c, id, "copiar_ahora", { copia, repo: repoD });
        const u = await esperar(`que termine «${copia}» de D`, async () => {
          const x = await de();
          return x && x.cuando !== antes ? x : null;
        }, { plazo: 120_000, cada: 500 });
        igual(u.estado, "ok", `La copia «${copia}» de D`);
      };
      await copiar(viejo.id, "ventas");
      await copiar(viejo.id, "notas");
      const versionesD = () => {
        // Con --no-lock, para no dejar nada en el repositorio que se mira.
        const ca = dir("ca-almacen-d.crt");
        fs.writeFileSync(ca, accesoD.destino.ca_pem);
        const conf = JSON.parse(fs.readFileSync(path.join(D.dir, "agent.json"), "utf8"));
        const ubicacion = conf.repos.find((r: any) => r.id === repoD).location as string;
        const r = ejecutar(resticBin, ["-r", ubicacion, "--cacert", ca, "--no-lock", "snapshots", "--json"], {
          env: { RESTIC_PASSWORD: contrasenaD, RESTIC_REST_USERNAME: accesoD.destino.usuario, RESTIC_REST_PASSWORD: accesoD.destino.secreto },
        });
        comprobar(r.codigo === 0, "restic snapshots del repositorio de D", r.salida);
        return (JSON.parse(r.salida.slice(r.salida.indexOf("["))) as unknown[]).length;
      };
      igual(versionesD(), 2, "Versiones de D antes de perder el vínculo");
      const planesD = () => {
        const conf = JSON.parse(fs.readFileSync(path.join(D.dir, "agent.json"), "utf8"));
        return { repos: conf.repos.map((r: any) => [r.id, r.location]), planes: conf.repos.flatMap((r: any) => (r.plans ?? []).map((p: any) => p.id)).sort() };
      };
      const antesD = planesD();
      comprobar(antesD.planes.length >= 2, "agent.json tiene las dos copias", antesD);

      // El caso real: un reinicio forzado deja los archivos del vínculo con su tamaño y todo a cero.
      await D.parar();
      for (const n of ["servidor.bin", "servidor.bin.anterior"]) {
        const f = path.join(D.dir, "privado", n);
        if (fs.existsSync(f)) fs.writeFileSync(f, Buffer.alloc(fs.statSync(f).size));
      }
      D.arrancar();
      await esperar("que el servidor vea a D sin conexión", async () => !(await consolaR.equipo(c, viejo.id)).conectado, { plazo: 60_000, cada: 500 });
      const nuevo = await consolaR.emparejar(c, D, CLAVE_ADMIN);
      comprobar(nuevo.id !== viejo.id, "Entra como un equipo nuevo", [viejo.id, nuevo.id]);
      const listo = await esperar("el resumen del D nuevo", async () => {
        const e = await consolaR.equipo(c, nuevo.id);
        return e.resumen?.admite?.includes(ADMITE_RECUPERAR) ? e : null;
      }, { plazo: 60_000, cada: 500 });
      const lista = (await consolaR.ok("GET", `/api/clientes/${c.id}/equipos`)) as Equipo[];
      igual(propuesto(listo, lista)?.id, viejo.id, "La consola propone recuperar la configuración del viejo");

      // Antes de recuperar no se puede quitar el viejo.
      const pronto = await consolaR.pedir("POST", `/api/clientes/${c.id}/equipos/${viejo.id}/sustituido`, { sustituido_por: nuevo.id });
      igual(pronto.estado, 409, "Quitar el viejo antes de recuperar");
      const cfg = await consolaR.ok("GET", `/api/clientes/${c.id}/equipos/${viejo.id}/config`);
      comprobar(cfg?.cifrado, "El servidor guarda la configuración cifrada del viejo", cfg);
      const rec = await consolaR.hecha(c, nuevo.id, "recuperar_configuracion", { equipo: viejo.id, seq: cfg.seq, cifrado: cfg.cifrado }, { claveAdmin: CLAVE_ADMIN });
      log(`Recuperación: ${rec.mensaje}`);
      comprobar(/1 repositorio/.test(rec.mensaje ?? "") && /2 copias/.test(rec.mensaje ?? ""), "Dice lo que recuperó", rec.mensaje);
      const recuperado = await esperar("las copias de D en su ficha nueva", async () => {
        const e = await consolaR.equipo(c, nuevo.id);
        return e.resumen?.copias?.length === 2 && e.resumen?.repositorios?.length === 1 ? e : null;
      }, { plazo: 60_000, cada: 500 });
      igual(recuperado.resumen!.copias!.map((k) => k.id).sort(), ["notas", "ventas"], "Las mismas copias, con sus ids");
      igual(planesD(), antesD, "agent.json: el mismo repositorio y las mismas copias, sin duplicar");
      igual(recuperado.resumen!.repositorios![0].verificacion_auto?.cada_dias, 7, "La verificación semanal también se recupera");

      // Y se gestiona de verdad: copia, desbloquea y verifica en el mismo repositorio de siempre.
      await copiar(nuevo.id, "ventas");
      igual(versionesD(), 3, "La copia nueva va al mismo repositorio, una sola vez");
      await consolaR.hecha(c, nuevo.id, "desbloquear", { repo: repoD });
      const antesVerD = Date.now();
      await consolaR.hecha(c, nuevo.id, "verificar_ahora", { repo: repoD });
      const verD = await esperar("la verificación del repositorio recuperado", async () => {
        const inf = informeDe((await consolaR.equipo(c, nuevo.id)).ultimo_informe as any, repoD);
        return inf?.verificacion?.ultima && new Date(inf.verificacion.ultima).getTime() >= antesVerD - 2_000 ? inf.verificacion : null;
      }, { plazo: 180_000, cada: 1000 });
      igual(verD.resultado, "ok", `Verificación del repositorio recuperado (${verD.mensaje_corto ?? ""})`);
      // Una configuración posterior sigue sin duplicar nada.
      await consolaR.hecha(c, nuevo.id, "config", { config: configD }, { claveAdmin: CLAVE_ADMIN });
      igual(planesD().planes, antesD.planes, "Tras otra configuración, las mismas copias");

      // Quitar el viejo: solo de la lista; el nuevo sigue copiando con el mismo usuario del almacén.
      await consolaR.ok("POST", `/api/clientes/${c.id}/equipos/${viejo.id}/sustituido`, { sustituido_por: nuevo.id });
      const quedan = (await consolaR.ok("GET", `/api/clientes/${c.id}/equipos`)) as Equipo[];
      comprobar(!quedan.some((e) => e.id === viejo.id) && quedan.some((e) => e.id === nuevo.id), "El viejo ya no está en la lista", quedan.map((e) => [e.id, e.nombre]));
      await copiar(nuevo.id, "notas");
      igual(versionesD(), 4, "Quitar el viejo no toca el almacén: la siguiente copia entra igual");
      await D.parar();
    }

    // -----------------------------------------------------------------------
    paso("8. Varias consolas a la vez: B se gestiona también desde un tercer servidor (otra sal); quitar una deja la otra");
    const s3 = new Servidor("Servidor 3 (en línea)", servidorBin, dir("servidor-3"), await puertoLibre(), path.join(registros, "servidor-3.log"));
    await s3.arrancar();
    const consola3 = new Consola(s3);
    await consola3.primerArranque(CORREO, "Ana", CONTRASENA);
    // En la consola en línea: «Recibir un cliente → Gestionarlo también desde aquí» (cliente nuevo, sal nueva).
    const recibido = await consola3.ok("POST", "/api/clientes/recibir", { nombre: "Café del Sur", sal_cliente: aB64(aleatorio(16)), usos: 5, dias: 7 });
    // 0.7.26 (bloque 8, paso 8a4): la en línea ya tenía «Servidor» en rosa antes de tener equipos.
    await consola3.ok("PUT", `/api/clientes/${recibido.cliente.id}/etiquetas`, { nombre: "Servidor", color: 3 });
    const srv3 = await consola3.ok("GET", "/api/servidor");
    const codigo = crearCodigo({
      url: s3.url, identidad: srv3.identidad, huella_ca: srv3.huella_ca, ficha: recibido.ficha, sal_cliente: recibido.cliente.sal_cliente,
      nombre: "Consola en línea", cliente: "Café del Sur", caduca: recibido.caduca,
    });
    log(`Código de conexión: ${codigo.length} caracteres`);
    // En la consola de siempre (servidor 2): pegar el código y mandar anadir_consola con la K_cfg de la otra.
    const leido = leerCodigo(codigo, new Date(), s2.url);
    comprobar(typeof leido !== "string", "El código de conexión se lee", leido);
    // La clave de B (cambia en el paso 8b); la K_cfg de la otra consola, con su sal y esa clave.
    let claveB = CLAVE_ADMIN;
    const anadir = async () => cuerpoAnadir(leido, aB64(kCfg(await materialCliente(argon2, claveB, leido.sal_cliente))), c2.sal_cliente);
    const conectada = await consola2.hecha(c2, eqB2.id, "anadir_consola", await anadir(), { claveAdmin: claveB }, {}, 120_000);
    log(`anadir_consola: ${conectada.mensaje}`);
    const c3: Cliente = await consola3.ok("GET", `/api/clientes/${recibido.cliente.id}`);
    await esperar("que B se conecte también al servidor 3", async () => {
      const e = await consola3.equipo(c3, eqB2.id);
      return e.confirmado && e.conectado && e.resumen?.consolas?.length === 2;
    }, { plazo: 90_000, cada: 1000 });
    log("B conectado también a la consola en línea");
    // La consola en línea ve su configuración (con SU K_cfg) y el historial de antes.
    const hist3 = (await consola3.ok("GET", `/api/clientes/${c3.id}/equipos/${eqB2.id}/historial?limite=500`)) as any[];
    comprobar(hist3.some((x) => x.tipo === "copia"), "El historial de B llega también a la consola en línea", hist3.length);
    // Órdenes de las dos (cada una con su seq): una desde la en línea…
    await consola3.hecha(c3, eqB2.id, "cambiar_espera", { horas: 2 }, { claveAdmin: claveB });
    log("Orden desde la consola en línea: hecha");
    // … y la otra consola se entera sola (la espera va con la configuración) y ve de dónde vino.
    await esperar("que el servidor 2 sepa la espera que puso la consola en línea", async () => (await consola2.equipo(c2, eqB2.id)).espera_min_horas === 2, { plazo: 60_000, cada: 1000 });
    await esperar("«Cambiado desde otra consola» en el servidor 2", async () => (await consola2.equipo(c2, eqB2.id)).resumen?.cambio_config?.consola.identidad === srv3.identidad, { plazo: 60_000, cada: 1000 });
    log("La consola local ve el cambio de la en línea");
    await consola2.hecha(c2, eqB2.id, "cambiar_espera", { horas: 3 }, { claveAdmin: claveB });
    await esperar("la espera de la consola local en la en línea", async () => (await consola3.equipo(c3, eqB2.id)).espera_min_horas === 3, { plazo: 60_000, cada: 1000 });

    // Tarea 2 («Equipos que no están en todas las consolas»): la consola local sabe, por el
    // resumen de B, que el cliente también está en la en línea (lib/consolasCliente.ts).
    const eB8 = await consola2.equipo(c2, eqB2.id);
    const otras8 = otrasConsolas([eB8], Date.now());
    comprobar(otras8.length === 1 && otras8[0].identidad === srv3.identidad && otras8[0].nombre === "Consola en línea" && !otras8[0].sin.length, "La local sabe que el cliente está también en la en línea (y B no falta)", otras8);
    // Un equipo nuevo del cliente que solo estuviera aquí faltaría allí, con la frase del alta.
    const soloAqui: Equipo = { ...eB8, id: "equipo-nuevo", nombre: "PORTATIL-NUEVO", resumen: { admite: ["consolas_multiples"], consolas: eB8.resumen!.consolas!.filter((x) => x.esta) } };
    const conNuevo = otrasConsolas([eB8, soloAqui], Date.now());
    igual(conNuevo[0].sin.map((e) => e.id), ["equipo-nuevo"], "El equipo que solo está aquí falta en la en línea");
    igual(fraseEquipo(soloAqui, conNuevo[0], [eB8, soloAqui]), "Este equipo solo está en esta consola; los demás también están en «Consola en línea».", "La frase del alta");
    // Repetir «Conectar también» con un equipo que ya está allí es inofensivo: el equipo
    // contesta «ya gestiona este equipo» y nada cambia (ni allí ni aquí).
    const equipos3 = ((await consola3.ok("GET", `/api/clientes/${c3.id}/equipos`)) as Equipo[]).length;
    const repetida = await consola2.resultado(c2, eqB2.id, await consola2.mandar(c2, eqB2.id, "anadir_consola", await anadir(), { claveAdmin: claveB }));
    comprobar(repetida.estado === "fallida" && /ya gestiona este equipo/.test(repetida.mensaje ?? ""), "Repetir anadir_consola: «ya gestiona este equipo»", repetida);
    igual(((await consola3.ok("GET", `/api/clientes/${c3.id}/equipos`)) as Equipo[]).length, equipos3, "La en línea sigue con los mismos equipos");
    const eB8b = await consola3.equipo(c3, eqB2.id);
    comprobar(eB8b.conectado && eB8b.resumen?.consolas?.length === 2, "B sigue conectado a las dos", eB8b.resumen?.consolas);
    await consola3.hecha(c3, eqB2.id, "cambiar_espera", { horas: 3 }, { claveAdmin: claveB });
    log("Repetir «Conectar también» no cambia nada; la en línea sigue mandando");

    // -----------------------------------------------------------------------
    paso("8a. «Mover a otro sitio…» desde la consola local: la en línea lo ve (progreso y, al terminar, en el historial)");
    // Como MoverRepositorio.svelte: el repositorio nuevo con el mismo troceado y luego el historial, con `mover`.
    const destinoAlmacen = `almacen-${eqA.id.slice(0, 8)}`;
    const nuevoId = `movido-${randomBytes(2).toString("hex")}`;
    await consola2.hecha(
      c2,
      eqB2.id,
      "crear_repositorio",
      { id: nuevoId, nombre: "Copias movidas", destino: { id: destinoAlmacen }, contrasena: Buffer.from(aleatorio(32)).toString("base64url"), parametros_de: { repo: repoId } },
      { claveAdmin: claveB },
      {},
      120_000,
    );
    // Mientras se trae, la en línea pregunta su progreso (puede acabar antes de que llegue: solo se anota).
    let vistoEnLinea: any = null;
    let mirando = true;
    const mirar = (async () => {
      while (mirando && !vistoEnLinea) {
        const p = (await consola3.ok("GET", `/api/clientes/${c3.id}/progreso`).catch(() => [])) as any[];
        vistoEnLinea = p.flatMap((x) => x.tareas ?? []).find((t: any) => t.tipo === "historial" && t.mover) ?? null;
        await dormir(250);
      }
    })();
    const movido = await consola2.hecha(c2, eqB2.id, "copiar_historial", { repo: nuevoId, origen: { repo: repoId }, mover: { paso: "historial" } }, { claveAdmin: claveB }, {}, 300_000);
    mirando = false;
    await mirar;
    log(`copiar_historial (mover): ${movido.mensaje}`);
    if (vistoEnLinea) {
      comprobar(vistoEnLinea.otra_consola === true && vistoEnLinea.origen === repoId && vistoEnLinea.repo === nuevoId, "La en línea lo ve como de otra consola, de qué repositorio a cuál", vistoEnLinea);
      comprobar(!JSON.stringify(vistoEnLinea).includes(s2.url), "Sin la dirección de la otra consola", vistoEnLinea);
      log("La consola en línea vio el movimiento en marcha");
    } else log("(El historial se trajo antes de que la consola en línea viera su progreso: se comprueba el historial)");
    const entrada = (await esperar("«Mover a otro sitio» en el historial de B en la consola en línea", async () => {
      const h = (await consola3.ok("GET", `/api/clientes/${c3.id}/equipos/${eqB2.id}/historial?limite=50`)) as any[];
      return h.find((x) => x.tipo === "historial" && x.mover && x.repo === nuevoId) ?? null;
    }, { plazo: 120_000, cada: 1000 })) as any;
    comprobar(entrada.resultado === "ok" && entrada.origen === repoId && entrada.paso === "historial", "La entrada del historial dice de dónde a dónde y cómo acabó", entrada);
    // Y en la consola que lo mandó, igual.
    await esperar("la misma entrada en la consola local", async () => {
      const h = (await consola2.ok("GET", `/api/clientes/${c2.id}/equipos/${eqB2.id}/historial?limite=50`)) as any[];
      return h.some((x) => x.id === entrada.id) || null;
    }, { plazo: 60_000, cada: 1000 });
    // Terminado: ya no está en marcha en ninguna.
    await esperar("que el movimiento ya no salga en marcha en la en línea", async () => {
      const p = (await consola3.ok("GET", `/api/clientes/${c3.id}/progreso`)) as any[];
      return !p.flatMap((x) => x.tareas ?? []).some((t: any) => t.tipo === "historial") || null;
    }, { plazo: 30_000, cada: 1000 });

    // -----------------------------------------------------------------------
    paso("8a2. Órdenes en espera: la en línea ve una destructiva de la local, la cancela y nunca se aplica; otra se aplica a su hora");
    // v1.49 (docs/consolas-multiples.md §5). Con su espera de verdad (3 h): el equipo la recibe ya y la guarda.
    const srv2Id = (await consola2.ok("GET", "/api/servidor")).identidad;
    const pausa = await consola2.mandar(c2, eqB2.id, "pausar", {}, { claveAdmin: claveB }, { esperar: true });
    const enEspera3 = (await esperar("la orden en espera de la local en el resumen de la en línea", async () => {
      const e = await consola3.equipo(c3, eqB2.id);
      return (e.resumen?.en_espera ?? []).find((x: any) => x.id === pausa.id) ?? null;
    }, { plazo: 60_000, cada: 1000 })) as any;
    comprobar(enEspera3.consola.esta === false && enEspera3.consola.identidad === srv2Id && enEspera3.por === "Ana", "La en línea sabe desde qué consola vino y quién la pidió", enEspera3);
    comprobar(!JSON.stringify(enEspera3).includes(s2.url), "Sin la dirección de la otra consola", enEspera3);
    igual((await consola2.resultado(c2, eqB2.id, pausa, { estados: ["entregada"], plazo: 30_000 })).estado, "entregada", "En la local, entregada (el equipo la tiene en espera)");
    await esperar("el aviso «Orden en espera desde otra consola» en la en línea", async () => {
      const av = (await consola3.ok("GET", `/api/clientes/${c3.id}/avisos?abiertos=1`)) as any[];
      return av.some((a) => a.tipo === "orden_en_espera") || null;
    }, { plazo: 60_000, cada: 1000 });
    log("La consola en línea ve la orden de la local y recibió el aviso");
    // La en línea la cancela (inofensiva, sin clave) y la local se entera.
    const cancelada = await consola3.hecha(c3, eqB2.id, "cancelar_espera", { id: pausa.id });
    log(`cancelar_espera: ${cancelada.mensaje}`);
    // `rechazada` firmada por el equipo, con `detalle.cancelada` (la firma comprobada como en la consola).
    const enLocal = await consola2.resultado(c2, eqB2.id, pausa, { estados: ["rechazada"], plazo: 60_000 });
    comprobar(/otra consola/.test(enLocal.mensaje ?? "") && /"cancelada":true/.test(enLocal.detalle ?? ""), "La local la ve cancelada desde otra consola", enLocal);
    await esperar("la cancelación en el historial común (en la local)", async () => {
      const h = (await consola2.ok("GET", `/api/clientes/${c2.id}/equipos/${eqB2.id}/historial?tipo=orden&limite=100`)) as any[];
      return h.find((x) => x.orden_id === pausa.id && x.resultado === "cancelada" && x.cancelada_desde) ?? null;
    }, { plazo: 60_000, cada: 1000 });
    comprobar(!((await consola2.equipo(c2, eqB2.id)).resumen?.pausado_hasta), "La pausa nunca se aplicó");
    // Otra destructiva con una espera corta (pausar 1 h): no se aplica antes de tiempo, y sí a su hora.
    const pausaCorta = await consola2.mandar(c2, eqB2.id, "pausar", { horas: 1 }, { claveAdmin: claveB }, { esperaS: 25 });
    await dormir(8_000);
    igual((await consola2.resultado(c2, eqB2.id, pausaCorta, { estados: ["entregada"], plazo: 10_000 })).estado, "entregada", "Antes de su hora sigue en espera");
    comprobar(!((await consola2.equipo(c2, eqB2.id)).resumen?.pausado_hasta), "…y no se aplicó");
    const aplicada = await consola2.resultado(c2, eqB2.id, pausaCorta, { plazo: 90_000 });
    igual(aplicada.estado, "hecha", `A su hora se aplica (${aplicada.mensaje})`);
    await esperar("la pausa en la en línea", async () => !!(await consola3.equipo(c3, eqB2.id)).resumen?.pausado_hasta || null, { plazo: 60_000, cada: 1000 });
    await esperar("la orden aplicada en el historial común (en la en línea)", async () => {
      const h = (await consola3.ok("GET", `/api/clientes/${c3.id}/equipos/${eqB2.id}/historial?tipo=orden&limite=100`)) as any[];
      return h.find((x) => x.orden_id === pausaCorta.id && x.resultado === "hecha" && x.identidad === srv2Id) ?? null;
    }, { plazo: 60_000, cada: 1000 });
    // Y se reanuda (inofensiva: al momento) para lo que sigue.
    await consola2.hecha(c2, eqB2.id, "reanudar", {});
    log("Órdenes en espera entre consolas: bien");

    // -----------------------------------------------------------------------
    paso("8a2b. Aprobar en el equipo (14a): una orden en espera de la local, aprobada con la línea de órdenes de B, se aplica ya y las dos consolas lo ven");
    {
      comprobar((await consola2.equipo(c2, eqB2.id)).resumen?.admite?.includes("aprobar_en_equipo"), "B admite aprobar en el equipo");
      const pausaLarga = await consola2.mandar(c2, eqB2.id, "pausar", {}, { claveAdmin: claveB }, { esperar: true });
      const enB = (await esperar("la orden en espera, aprobable, en el resumen de la en línea", async () => {
        const e = await consola3.equipo(c3, eqB2.id);
        return (e.resumen?.en_espera ?? []).find((x: any) => x.id === pausaLarga.id && x.aprobable === true) ?? null;
      }, { plazo: 60_000, cada: 1000 })) as any;
      log(`En espera y aprobable en el equipo: ${enB.descripcion}`);
      const lista = B.cli(["ordenes"]);
      comprobar(lista.codigo === 0 && /Pausar las copias/.test(lista.salida) && /ordenes aprobar 1/.test(lista.salida), "«ordenes» la enseña con cómo aprobarla", lista.salida);
      // La clave, mal: no se aplica (cuenta como intento fallido).
      const mal = B.cli(["ordenes", "aprobar", "1"], "otra clave cualquiera\n");
      comprobar(mal.codigo !== 0 && /no es correcta/.test(mal.salida), "Con la clave mal no se aprueba", mal.salida);
      await dormir(1_200);
      const bien = B.cli(["ordenes", "aprobar", "1"], `${claveB}\n`);
      comprobar(bien.codigo === 0 && /Aprobada en el equipo por/.test(bien.salida), "Con la clave buena se aprueba", bien.salida);
      comprobar(!bien.salida.includes(claveB) && !mal.salida.includes("otra clave cualquiera"), "La clave no sale en la terminal ni en el registro");
      const aplicada = await consola2.resultado(c2, eqB2.id, pausaLarga, { plazo: 60_000 });
      igual(aplicada.estado, "hecha", `Aplicada ya en la local, sin esperar a su hora (${aplicada.mensaje})`);
      comprobar(/^Aprobada en el equipo por /.test(aplicada.mensaje ?? ""), "El resultado firmado dice que se aprobó en el equipo", aplicada);
      for (const [consola, c] of [[consola2, c2], [consola3, c3]] as const) {
        await esperar("«Aprobada en el equipo por …» en el historial común", async () => {
          const h = (await consola.ok("GET", `/api/clientes/${c.id}/equipos/${eqB2.id}/historial?tipo=orden&limite=100`)) as any[];
          return h.find((x) => x.orden_id === pausaLarga.id && x.aprobada_en_equipo && x.resultado === "hecha") ?? null;
        }, { plazo: 60_000, cada: 1000 });
        await esperar("el aviso «Se aprobó en el equipo…»", async () => {
          const av = (await consola.ok("GET", `/api/clientes/${c.id}/avisos?abiertos=1`)) as any[];
          return av.some((a) => a.tipo === "orden_aprobada_en_equipo") || null;
        }, { plazo: 60_000, cada: 1000 });
      }
      await esperar("la pausa en la en línea", async () => !!(await consola3.equipo(c3, eqB2.id)).resumen?.pausado_hasta || null, { plazo: 60_000, cada: 1000 });
      await consola2.hecha(c2, eqB2.id, "reanudar", {});
      // Con la opción desactivada en la local, B ya no deja aprobar sus órdenes.
      await consola2.ok("PUT", `/api/clientes/${c2.id}/aprobar-en-equipo`, { activa: false });
      await esperar("que B sepa que la local no deja aprobar", async () => (await consola2.equipo(c2, eqB2.id)).resumen?.aprobar_en_equipo === false || null, { plazo: 60_000, cada: 1000 });
      const otra = await consola2.mandar(c2, eqB2.id, "pausar", {}, { claveAdmin: claveB }, { esperar: true });
      await esperar("la nueva en espera en B", async () => (B.cli(["ordenes"]).salida.includes("no deja aprobarla") ? true : null), { plazo: 60_000, cada: 2000 });
      const no = B.cli(["ordenes", "aprobar", "1"], `${claveB}\n`);
      comprobar(no.codigo !== 0 && /no deja aprobar/.test(no.salida), "Desactivado: no se aprueba en el equipo", no.salida);
      await consola2.ok("POST", `/api/clientes/${c2.id}/ordenes/${otra.id}/cancelar`);
      await consola2.ok("PUT", `/api/clientes/${c2.id}/aprobar-en-equipo`, { activa: true });
      log("Aprobar en el equipo: bien");
    }

    // -----------------------------------------------------------------------
    paso("8a3. Lo que comparten las consolas: nombre, etiquetas y observación del equipo; quitar un destino que se queda vacío");
    {
      // Convivencia: cada consola con su nombre (como antes de actualizar) y nada se pisa
      // mientras nadie lo cambie con la orden.
      await consola3.ok("PATCH", `/api/clientes/${c3.id}/equipos/${eqB2.id}`, { nombre: "B (en línea)" });
      const antes2 = (await consola2.equipo(c2, eqB2.id)).nombre;
      comprobar((await consola2.equipo(c2, eqB2.id)).resumen?.admite?.includes("datos_equipo"), "B admite los datos compartidos");
      comprobar(!(await consola3.equipo(c3, eqB2.id)).resumen?.datos_equipo, "Nadie ha puesto aún los datos del equipo");
      // Renombrar en la local: lo ve la en línea (el servidor lo copia del resumen).
      const nombre = await consola2.hecha(c2, eqB2.id, "nombre_equipo", { nombre: "B Recepción" });
      log(`nombre_equipo: ${nombre.mensaje}`);
      comprobar(antes2 !== "B Recepción", "El nombre de antes era otro", antes2);
      await esperar("el nombre nuevo en la en línea", async () => (await consola3.equipo(c3, eqB2.id)).nombre === "B Recepción", { plazo: 60_000, cada: 1000 });
      igual((await consola2.equipo(c2, eqB2.id)).nombre, "B Recepción", "Y en la local");
      const quien = (await consola3.equipo(c3, eqB2.id)).resumen?.datos_equipo?.nombre;
      comprobar(quien?.esta === false, "La en línea sabe que lo cambió otra consola", quien);
      await esperar("el cambio de nombre en el historial común de la en línea", async () => {
        const h = (await consola3.ok("GET", `/api/clientes/${c3.id}/equipos/${eqB2.id}/historial?tipo=orden&limite=100`)) as any[];
        return h.some((x) => x.orden === "nombre_equipo" && x.resultado === "hecha" && x.identidad !== srv3.identidad) || null;
      }, { plazo: 60_000, cada: 1000 });
      // Etiquetas y observación desde la en línea: llegan a la local.
      await consola3.hecha(c3, eqB2.id, "etiquetas_equipo", { etiquetas: ["Recepción", "Sede norte"] });
      await consola3.hecha(c3, eqB2.id, "observacion_equipo", { texto: "Disco cambiado el 3/10" });
      await esperar("las etiquetas de la en línea en la local", async () => JSON.stringify((await consola2.equipo(c2, eqB2.id)).etiquetas) === JSON.stringify(["Recepción", "Sede norte"]), { plazo: 60_000, cada: 1000 });
      await esperar("la observación de la en línea en la local", async () => {
        const n = await consola2.ok("GET", `/api/clientes/${c2.id}/notas/objeto?tipo=equipo&objeto=${eqB2.id}`);
        return n.observacion?.texto === "Disco cambiado el 3/10" || null;
      }, { plazo: 60_000, cada: 1000 });
      log("Nombre, etiquetas y observación iguales en las dos consolas");

      // Quitar un repositorio de un disco del propio equipo con «Quitar también el destino»: el
      // destino se va del equipo (en las dos consolas) y lo guardado en su carpeta se queda.
      const carpeta = dir("disco-del-equipo");
      fs.mkdirSync(carpeta, { recursive: true });
      const idDestino = `local-${randomBytes(3).toString("hex")}`;
      const idRepo = `prueba-${randomBytes(2).toString("hex")}`;
      const contrasena = Buffer.from(aleatorio(24)).toString("base64url");
      await consola2.hecha(c2, eqB2.id, "crear_repositorio", { id: idRepo, nombre: "En el mismo disco", destino: { id: idDestino, nombre: "Disco o carpeta del equipo", tipo: "local", donde: carpeta }, contrasena }, { claveAdmin: claveB }, {}, 120_000);
      await esperar("el destino nuevo en la en línea", async () => (await consola3.equipo(c3, eqB2.id)).resumen?.destinos?.some((d) => d.id === idDestino) || null, { plazo: 60_000, cada: 1000 });
      // Con un repositorio dentro no se puede quitar (v1.59: con la clave de administración).
      const enUso = await consola3.resultado(c3, eqB2.id, await consola3.mandar(c3, eqB2.id, "quitar_destino", { destino: idDestino }, { claveAdmin: claveB }));
      comprobar(enUso.estado === "fallida" && /En el mismo disco/.test(enUso.mensaje ?? ""), "Un destino con un repositorio no se quita", enUso);
      const quitado = await consola2.hecha(c2, eqB2.id, "quitar_repositorio", { repo: idRepo, quitar_destino: true }, { claveAdmin: claveB, repo: { repo: idRepo, contrasena } }, {}, 120_000);
      comprobar(/aún tiene copias guardadas/.test(quitado.mensaje ?? ""), `Quitar el repositorio y su destino: ${quitado.mensaje}`);
      comprobar(!(quitado.mensaje ?? "").includes(carpeta), "Sin la ruta de la carpeta", quitado.mensaje);
      comprobar(fs.existsSync(path.join(carpeta, idRepo, "config")), "Lo guardado en la carpeta se queda");
      await esperar("el destino quitado también en la en línea", async () => !(await consola3.equipo(c3, eqB2.id)).resumen?.destinos?.some((d) => d.id === idDestino) || null, { plazo: 60_000, cada: 1000 });
      log("Destino vacío quitado; su carpeta sigue con sus copias");
    }

    // -----------------------------------------------------------------------
    paso("8a3b. Lo largo en vivo en las dos consolas (C3, 14p): una verificación y la subida de un espejo de B; uno que nunca terminó se quita sin espera y la orden en espera dice qué cambia (C2, 14c)");
    {
      const eB = await consola2.equipo(c2, eqB2.id);
      /** Lo que está en marcha en B, como lo ve la consola en línea (lo que pide su navegador). */
      const enLinea = async () => ((await consola3.ok("GET", `/api/clientes/${c3.id}/progreso`).catch(() => [])) as any[]).filter((x) => x.equipo === eqB2.id).flatMap((x) => x.tareas ?? []);
      // 1. «Verificar ahora» desde la local: la en línea la ve «en cola» y después en marcha, de la otra consola.
      const vistas: any[] = [];
      let mirando = true;
      const mirar = (async () => {
        while (mirando) {
          const t = (await enLinea()).find((x: any) => x.tipo === "verificar" && x.repo === repoId);
          if (t) vistas.push(t);
          await dormir(300);
        }
      })();
      // Una verificación pequeña dura un par de segundos: si no se llega a ver, se pide otra (como mucho 3).
      for (let intento = 1; intento <= 3 && !vistas.length; intento++) {
        const antesVer = Date.now();
        await consola2.hecha(c2, eqB2.id, "verificar_ahora", { repo: repoId });
        await esperar("que la verificación de B termine", async () => {
          const inf = informeDe((await consola2.equipo(c2, eqB2.id)).ultimo_informe as any, repoId);
          return inf?.verificacion?.ultima && new Date(inf.verificacion.ultima).getTime() >= antesVer - 2_000 ? true : null;
        }, { plazo: 240_000, cada: 1000 });
        await dormir(2_000);
        if (!vistas.length) log(`(Intento ${intento}: la verificación terminó sin que la en línea la viera; otra vez)`);
      }
      comprobar(vistas.length > 0, "La en línea ve la verificación de B (en cola o en marcha)");
      mirando = false;
      await mirar;
      const fases = [...new Set(vistas.map((t) => t.fase))];
      log(`La en línea vio la verificación de B: ${fases.join(" → ")}`);
      comprobar(vistas.every((t) => t.otra_consola === true && t.por === "Ana"), "La en línea la ve como de la otra consola, con quién la pidió", vistas[0]);
      comprobar(!JSON.stringify(vistas).includes(s2.url), "Sin la dirección de la otra consola", vistas[0]);
      if (!fases.includes("en_cola")) log("(La verificación empezó antes de que la en línea la viera en cola)");

      // 2. Un espejo del propio B a una nube (simulada), con la subida limitada: la en línea ve su subida en vivo.
      if (!rclone || !eB.resumen?.admite?.includes("espejo_equipo") || !eB.resumen?.admite?.includes("espejo_primera")) {
        log("(Sin rclone o B sin espejos propios: no se prueba el espejo en vivo)");
      } else {
        const carpeta = dir("disco-de-b-espejo");
        fs.mkdirSync(carpeta, { recursive: true });
        const idDestino = `local-${randomBytes(3).toString("hex")}`;
        const idRepo = `espejado-${randomBytes(2).toString("hex")}`;
        const contrasena = Buffer.from(aleatorio(24)).toString("base64url");
        await consola2.hecha(c2, eqB2.id, "crear_repositorio", { id: idRepo, nombre: "Para el espejo", destino: { id: idDestino, nombre: "Disco de B", tipo: "local", donde: carpeta }, contrasena }, { claveAdmin: claveB }, {}, 120_000);
        // Un paquete grande con el nombre de su huella (el espejo no abre nada: copia archivos) y todo «antiguo».
        const raiz = path.join(carpeta, idRepo);
        const grande = randomBytes(20 * 1024 * 1024);
        const h = createHash("sha256").update(grande).digest("hex");
        fs.mkdirSync(path.join(raiz, "data", h.slice(0, 2)), { recursive: true });
        fs.writeFileSync(path.join(raiz, "data", h.slice(0, 2), h), grande);
        const envejecer = (d: string) => {
          for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            const p = path.join(d, e.name);
            if (e.isDirectory()) envejecer(p);
            else fs.utimesSync(p, new Date(Date.now() - 3600_000), new Date(Date.now() - 3600_000));
          }
        };
        envejecer(raiz);
        const nubeB = dir("nube-de-b");
        fs.mkdirSync(nubeB, { recursive: true });
        await consola2.hecha(c2, eqB2.id, "conectar_nube", { tipo: "alias", nombre: "Nube de B", parametros: { carpeta: nubeB } }, { claveAdmin: claveB }, {}, 60_000);
        const vivoT: TrabajoEspejo = {
          id: "e2e-vivo", nombre: "B a la nube", activo: true, quien: "equipo", que: { tipo: "repos", repos: [idRepo] },
          adonde: { tipo: "nube", nube: "Nube de B", carpeta: "Espejo" }, cuando: { horario: { dias: [1, 2, 3, 4, 5, 6, 7], horas: ["03:00"] } },
          retencion: { modo: "nunca" }, freno: { ...FRENO_DEFECTO }, limite_kib: 1024, orden: 0,
        };
        // 14s: otro cuya primera subida espera a la madrugada (dentro de horas): nunca ha terminado bien.
        const nuncaT: TrabajoEspejo = {
          id: "e2e-nunca", nombre: "Todavía no", activo: true, quien: "equipo", que: { tipo: "repos", repos: [idRepo] },
          adonde: { tipo: "carpeta", carpeta: dir("espejo-de-b") }, cuando: { tras_copia: true, primera_desde: new Date(Date.now() + 6 * 3600_000).toISOString() },
          retencion: { modo: "nunca" }, freno: { ...FRENO_DEFECTO }, orden: 1,
        };
        igual(errorTrabajos([vivoT, nuncaT], "equipo"), null, "La consola da por buenos los dos espejos de B");
        const vistosEsp: any[] = [];
        mirando = true;
        const mirarEsp = (async () => {
          while (mirando) {
            const t = (await enLinea()).find((x: any) => x.tipo === "espejo" && x.repo === "e2e-vivo");
            if (t) vistosEsp.push(t);
            await dormir(500);
          }
        })();
        await consola2.hecha(c2, eqB2.id, "guarda_copias", cuerpoEquipo([vivoT, nuncaT]), { claveAdmin: claveB });
        const subiendo = (await esperar("la subida del espejo de B, en vivo en la en línea", async () => vistosEsp.find((t) => t.fase === "subiendo" && t.bytes_total) ?? null, { plazo: 180_000, cada: 500 })) as any;
        comprobar(subiendo.espejo === "e2e-vivo" && subiendo.nombre === "B a la nube" && subiendo.quien === "equipo" && subiendo.primera === true, "Con su espejo, quién lo hace y que es la primera subida", subiendo);
        comprobar(subiendo.bytes_total >= grande.length, "Con lo que hay que subir", subiendo);
        comprobar(!JSON.stringify(subiendo).includes(carpeta) && !JSON.stringify(subiendo).includes(nubeB), "Sin rutas", subiendo);
        const terminado = (await esperar("el espejo de B terminado, con su registro", async () => {
          const t = trabajosDelEquipo(await consola3.equipo(c3, eqB2.id)).find((x) => x.id === "e2e-vivo");
          return t?.subidas?.length && t.ocupa ? t : null;
        }, { plazo: 180_000, cada: 1000 })) as any;
        mirando = false;
        await mirarEsp;
        const conBytes = vistosEsp.filter((t) => t.bytes != null).map((t) => t.bytes);
        log(`La en línea vio ${vistosEsp.length} noticias de la subida (de ${conBytes[0] ?? 0} a ${conBytes.at(-1) ?? 0} bytes)`);
        comprobar(conBytes.length >= 2 && conBytes.at(-1) > conBytes[0], "Las cifras avanzan en vivo", conBytes);
        const sub = terminado.subidas.at(-1);
        comprobar(sub.resultado === "ok" && sub.bytes >= grande.length && terminado.ocupa.bytes >= grande.length && terminado.ocupa.repos?.[idRepo] >= grande.length, "Su registro: lo subido y lo que ocupa allí", { sub, ocupa: terminado.ocupa });
        comprobar(terminado.nunca_bien === false && !!terminado.bien, "Ya terminó bien", terminado);
        const nunca = trabajosDelEquipo(await consola3.equipo(c3, eqB2.id)).find((x) => x.id === "e2e-nunca");
        comprobar(nunca?.nunca_bien === true && !nunca.ultima, "El de la madrugada aún no ha empezado: nunca terminó bien", nunca);
        // 14c: quitar el que nunca terminó no espera (la consola no le pone espera y el equipo lo acepta así).
        const sinNunca = cuerpoEquipo(sinTrabajo([vivoT, nuncaT], "e2e-nunca"));
        const eB3 = await consola3.equipo(c3, eqB2.id);
        const ctx = { espejoEquipo: eB3.resumen?.espejo_equipo ?? null };
        comprobar(!esDestructiva("guarda_copias", sinNunca, 3, ctx), "Quitar uno que nunca terminó no reduce la protección");
        comprobar(esDestructiva("guarda_copias", cuerpoEquipo([nuncaT]), 3, ctx), "Quitar el que ya subió, sí");
        await consola3.hecha(c3, eqB2.id, "guarda_copias", sinNunca, { claveAdmin: claveB });
        await esperar("el espejo que nunca terminó, quitado", async () => !trabajosDelEquipo(await consola2.equipo(c2, eqB2.id)).some((x) => x.id === "e2e-nunca") || null, { plazo: 60_000, cada: 1000 });
        log("Un espejo que nunca terminó se quita sin espera");
        // Quitar el otro sí espera, y la orden en espera dice exactamente qué cambia (en las dos consolas).
        const quitar = await consola2.mandar(c2, eqB2.id, "guarda_copias", cuerpoEquipo([]), { claveAdmin: claveB }, { esperar: true });
        const enEspera = (await esperar("la orden de quitar el espejo, en espera en la en línea", async () => (await consola3.equipo(c3, eqB2.id)).resumen?.en_espera?.find((x: any) => x.id === quitar.id) ?? null, { plazo: 60_000, cada: 1000 })) as any;
        comprobar(/quitar «B a la nube»/i.test(enEspera.descripcion ?? ""), `La orden en espera dice qué cambia: «${enEspera.descripcion}»`, enEspera);
        comprobar(!(enEspera.descripcion ?? "").includes(nubeB), "Sin rutas", enEspera.descripcion);
        await consola3.hecha(c3, eqB2.id, "cancelar_espera", { id: quitar.id });
        // Lo de esta prueba, fuera (al momento).
        await consola2.hecha(c2, eqB2.id, "guarda_copias", cuerpoEquipo([]), { claveAdmin: claveB });
        await consola2.hecha(c2, eqB2.id, "quitar_nube", { nombre: "Nube de B" }, { claveAdmin: claveB }, {}, 60_000);
        await consola2.hecha(c2, eqB2.id, "quitar_repositorio", { repo: idRepo, quitar_destino: true }, { claveAdmin: claveB, repo: { repo: idRepo, contrasena } }, {}, 120_000);
        log("Espejo de B en vivo en las dos consolas, con su registro; la orden en espera dice qué cambia");
      }
    }

    // -----------------------------------------------------------------------
    paso("8a4. Lo mismo en todas las consolas: colores de las etiquetas, tipo de un destino (con la clave) y una diferencia que se elige");
    {
      // Lo que hace el navegador (lib/datosComunes.svelte.ts): lo «por enviar» de esa consola, a sus
      // equipos con la orden (con la clave si es el tipo o las marcas), y marcarlo enviado.
      const repartir = async (consola: Consola, c: Cliente, conClave = false) => {
        const d = (await consola.ok("GET", `/api/clientes/${c.id}/datos-comunes`)) as DatosComunesCliente;
        const p = pendiente(d);
        const entradas: EntradaOrden[] = conClave ? p.porEnviarConClave : p.porEnviar;
        for (const t of trozos(entradas)) await consola.hecha(c, eqB2.id, conClave ? "datos_cliente_admin" : "datos_cliente", { entradas: t }, conClave ? { claveAdmin: claveB } : {});
        if (entradas.length) await consola.ok("POST", `/api/clientes/${c.id}/datos-comunes/enviadas`, { entradas: entradas.map((x) => ({ clave: x.clave, cambiado: x.cambiado })) });
        return entradas;
      };
      const color = async (consola: Consola, c: Cliente, nombre: string) =>
        ((await consola.ok("GET", `/api/clientes/${c.id}/etiquetas`)) as { nombre: string; color: number | null }[]).find((x) => x.nombre === nombre)?.color ?? null;
      comprobar((await consola2.equipo(c2, eqB2.id)).resumen?.admite?.includes("datos_cliente"), "B guarda los datos comunes del cliente");
      // En la local, con su pantalla de siempre: «Oficina» en azul y «Servidor» en azul.
      await consola2.ok("PUT", `/api/clientes/${c2.id}/etiquetas`, { nombre: "Oficina", color: 0 });
      await consola2.ok("PUT", `/api/clientes/${c2.id}/etiquetas`, { nombre: "Servidor", color: 0 });
      const enviadas = await repartir(consola2, c2);
      igual(enviadas.map((x) => x.clave).sort(), ["etiqueta.color:oficina", "etiqueta.color:servidor"], "La local reparte los dos colores");
      // La en línea pone el que no tenía…
      await esperar("el color de «Oficina» en la en línea", async () => (await color(consola3, c3, "Oficina")) === 0 || null, { plazo: 60_000, cada: 1000 });
      // …y el que sí tenía (rosa) no lo pisa: lo enseña como diferencia.
      const dif = (await esperar("la diferencia de «Servidor» en la en línea", async () => {
        const d = (await consola3.ok("GET", `/api/clientes/${c3.id}/datos-comunes`)) as DatosComunesCliente;
        return pendiente(d).diferencias.find((f) => f.clave === "etiqueta.color:servidor") ?? null;
      }, { plazo: 60_000, cada: 1000 })) as DatosComunesCliente["filas"][number];
      igual(await color(consola3, c3, "Servidor"), 3, "La en línea sigue con su rosa hasta que alguien elija");
      igual(diferencia(dif).frase, "En esta consola: rosa · En la otra: azul", "La diferencia, en palabras");
      // Se elige en la en línea el de la otra (azul) para todas.
      const { entradas } = (await consola3.ok("POST", `/api/clientes/${c3.id}/datos-comunes`, { entradas: [{ clave: dif.clave, valor: diferencia(dif).valorOtra }] })) as { entradas: EntradaOrden[] };
      await consola3.hecha(c3, eqB2.id, "datos_cliente", { entradas });
      await consola3.ok("POST", `/api/clientes/${c3.id}/datos-comunes/enviadas`, { entradas: entradas.map((x) => ({ clave: x.clave, cambiado: x.cambiado })) });
      igual(await color(consola3, c3, "Servidor"), 0, "Elegido: azul también en la en línea");
      comprobar(pendiente((await consola3.ok("GET", `/api/clientes/${c3.id}/datos-comunes`)) as DatosComunesCliente).diferencias.length === 0, "Sin diferencias");
      igual(await color(consola2, c2, "Servidor"), 0, "Y la local sigue en azul");
      // Un cambio después en la en línea llega a la local sin preguntar (ya se juntaron).
      await consola3.ok("PUT", `/api/clientes/${c3.id}/etiquetas`, { nombre: "Oficina", color: 2 });
      await repartir(consola3, c3);
      await esperar("el verde de la en línea en la local", async () => (await color(consola2, c2, "Oficina")) === 2 || null, { plazo: 60_000, cada: 1000 });
      const et = ((await consola2.ok("GET", `/api/clientes/${c2.id}/etiquetas`)) as { nombre: string; por: string }[]).find((x) => x.nombre === "Oficina");
      comprobar(/desde la consola «Consola en línea»/.test(et?.por ?? ""), "La local dice desde qué consola", et);
      log("Colores de las etiquetas iguales en las dos consolas");

      // El tipo de un destino cuenta en la regla 3-2-1: sin la clave, el equipo no lo guarda.
      const idDest = "destino-b8e2e000";
      await consola2.ok("PUT", `/api/clientes/${c2.id}/destinos/${idDest}`, { nombre: "Nube del sur", tipo: "b2", donde: "copias-sur", atributos: { tipo: "nube", inmutable: "object_lock", bloqueo_dias: 30 } });
      const d2 = pendiente((await consola2.ok("GET", `/api/clientes/${c2.id}/datos-comunes`)) as DatosComunesCliente);
      igual(d2.porEnviarConClave.map((x) => x.clave), [`destino.regla:${idDest}`], "El tipo y las marcas esperan a la clave");
      const sinClave = await consola2.resultado(c2, eqB2.id, await consola2.mandar(c2, eqB2.id, "datos_cliente", { entradas: d2.porEnviarConClave }));
      comprobar(sinClave.estado === "fallida" && /clave de administración/.test(sinClave.mensaje ?? ""), "Sin la clave, el equipo no lo guarda", sinClave);
      await repartir(consola2, c2); // el nombre (no pide clave)
      await repartir(consola2, c2, true); // el tipo y las marcas, con la clave
      const cat = (await esperar("el destino con su tipo en la en línea", async () => {
        const l = (await consola3.ok("GET", `/api/clientes/${c3.id}/destinos`)) as DestinoCatalogo[];
        return l.find((x) => x.id === idDest && x.atributos?.tipo === "nube") ?? null;
      }, { plazo: 60_000, cada: 1000 })) as DestinoCatalogo;
      igual([cat.nombre, cat.donde, cat.atributos?.bloqueo_dias], ["Nube del sur", "copias-sur", 30], "La en línea tiene el destino con su nombre, su dirección y sus marcas");
      const resumenB = (await consola3.equipo(c3, eqB2.id)).resumen as { datos_cliente?: { n: number } };
      comprobar((resumenB.datos_cliente?.n ?? 0) >= 4, "El resumen dice cuántos datos comunes guarda B", resumenB.datos_cliente);
      comprobar(!JSON.stringify(await consola3.ok("GET", `/api/clientes/${c3.id}/datos-comunes`)).includes(s2.url), "Sin la dirección de la otra consola");
      log("Tipo y marcas de un destino, con la clave, iguales en las dos consolas");
    }

    // -----------------------------------------------------------------------
    paso("8b. Cambiar la clave de administración desde la consola local, con la en línea conectada");
    // Como CambiarClaveAdmin.svelte: verificador del equipo y K_cfg de cada consola (la otra, con su sal).
    const nueva = new ClaveNueva(argon2, CLAVE_NUEVA, c2.sal_cliente);
    const cuerpoClave = await nueva.cuerpo(await consola2.equipo(c2, eqB2.id));
    comprobar(cuerpoClave.k_cfg_consolas?.[srv3.identidad], "La orden lleva la K_cfg nueva de la consola en línea (con su sal)", cuerpoClave);
    const cambio = await consola2.hecha(c2, eqB2.id, "cambiar_clave_admin", cuerpoClave, { claveAdmin: claveB });
    log(`cambiar_clave_admin: ${cambio.mensaje}`);
    const claveVieja = claveB;
    claveB = CLAVE_NUEVA;
    // El equipo sube la etiqueta nueva a las dos (cada una con su K_cfg).
    const k2 = kCfg(await materialCliente(argon2, CLAVE_NUEVA, c2.sal_cliente));
    const k3 = kCfg(await materialCliente(argon2, CLAVE_NUEVA, c3.sal_cliente));
    await esperar("la etiqueta con la clave nueva en el servidor 2", async () => etiquetaValida(k2, await consola2.equipo(c2, eqB2.id)), { plazo: 60_000, cada: 1000 });
    await esperar("la etiqueta con la clave nueva en el servidor 3", async () => etiquetaValida(k3, await consola3.equipo(c3, eqB2.id)), { plazo: 60_000, cada: 1000 });
    // Con la nueva, las órdenes de administración funcionan desde las dos consolas.
    await consola2.hecha(c2, eqB2.id, "cambiar_espera", { horas: 3 }, { claveAdmin: claveB });
    await consola3.hecha(c3, eqB2.id, "cambiar_espera", { horas: 3 }, { claveAdmin: claveB });
    log("Con la clave nueva: órdenes hechas desde las dos consolas");
    // Con la anterior: la consola ya no la da por buena (la etiqueta no cuadra)…
    let paro = "";
    try {
      await consola2.mandar(c2, eqB2.id, "cambiar_espera", { horas: 4 }, { claveAdmin: claveVieja });
    } catch (e) {
      paro = (e as Error).message;
    }
    comprobar(/etiqueta/.test(paro), "La consola no acepta la clave anterior", paro);
    // … y, mandada igualmente, el equipo la rechaza.
    const conVieja = await consola2.mandar(c2, eqB2.id, "cambiar_espera", { horas: 4 }, { claveAdmin: claveVieja }, { sinComprobar: true });
    const rechazo = await consola2.resultado(c2, eqB2.id, conVieja);
    igual(rechazo.estado, "rechazada", `Con la clave anterior, el equipo la rechaza (${rechazo.mensaje})`);
    // La consola en línea recibe el aviso del cambio (no le llegó el resultado de la orden: sí la etiqueta nueva).
    await esperar("el aviso «cambio_clave» en la consola en línea", async () => {
      const av = (await consola3.ok("GET", `/api/clientes/${c3.id}/avisos?abiertos=1`)) as any[];
      return av.some((a) => a.tipo === "cambio_clave" && /otra consola/.test(a.mensaje)) || null;
    }, { plazo: 30_000, cada: 1000 });
    const aud = (await consola2.ok("GET", `/api/clientes/${c2.id}/auditoria?desde=0&limite=500`)) as any[];
    comprobar(aud.some((x) => x.accion === "clave_admin_cambiada"), "La auditoría del servidor 2 lo cuenta", aud.map((x) => x.accion));
    // Quitar la en línea desde la local: la local sigue.
    await consola2.hecha(c2, eqB2.id, "quitar_consola", { identidad: srv3.identidad }, { claveAdmin: claveB });
    await esperar("que B deje de conectarse al servidor 3", async () => !(await consola3.equipo(c3, eqB2.id)).conectado, { plazo: 60_000, cada: 1000 });
    const avisos3 = (await consola3.ok("GET", `/api/clientes/${c3.id}/avisos?abiertos=1`)) as any[];
    comprobar(avisos3.some((a) => /dejó de conectarse/.test(a.mensaje)), "La en línea recibe un último aviso", avisos3);
    log("Quitada la en línea desde la local");
    await consola2.hecha(c2, eqB2.id, "cambiar_espera", { horas: 4 }, { claveAdmin: claveB });
    // Y al revés: otra vez la en línea, y es ella la que deja de gestionarlo («Dejar de gestionar»): la local sigue.
    await consola2.hecha(c2, eqB2.id, "anadir_consola", await anadir(), { claveAdmin: claveB }, {}, 120_000);
    await esperar("B otra vez en el servidor 3", async () => (await consola3.equipo(c3, eqB2.id)).conectado, { plazo: 90_000, cada: 1000 });
    log("Otra vez en la en línea");
    const deja = await consola3.hecha(c3, eqB2.id, "desvincular", { modo: "seguir_local" }, { claveAdmin: claveB });
    comprobar(/siguen gestionando/.test(deja.mensaje ?? ""), "«Dejar de gestionar» solo quita la en línea", deja.mensaje);
    igual((await consola3.equipo(c3, eqB2.id)).modo, "local", "En la en línea, el equipo queda en local");
    const traslocal = await consola2.hecha(c2, eqB2.id, "cambiar_espera", { horas: 5 }, { claveAdmin: claveB });
    log(`La consola local sigue: ${traslocal.mensaje}`);
    const lista = B.cli(["consolas"]);
    comprobar(lista.codigo === 0 && lista.salida.includes(s2.url) && !lista.salida.includes(s3.url), "`resguardo-agente consolas`: solo la local", lista.salida);

    // -----------------------------------------------------------------------
    paso("9. «Mover a otra consola»: B se va del servidor 2 al 3 sin quedarse nunca sin consola");
    // 1) Conectar también a la otra.
    await consola2.hecha(c2, eqB2.id, "anadir_consola", await anadir(), { claveAdmin: claveB }, {}, 120_000);
    // 2) Esperar a que informe allí (como la consola: su resumen aquí la lista con su último contacto).
    await esperar("que B informe en el servidor 3 (visto desde el 2)", async () => {
      const e = await consola2.equipo(c2, eqB2.id);
      return e.resumen?.consolas?.some((x) => x.identidad === srv3.identidad && !x.esta && x.ultimo_contacto);
    }, { plazo: 90_000, cada: 1000 });
    log("B ya informa en la consola de destino");
    // 3) «Dejar esta consola»: quitar_consola de la propia.
    const srv2 = await consola2.ok("GET", "/api/servidor");
    const sale = await consola2.hecha(c2, eqB2.id, "quitar_consola", { identidad: srv2.identidad }, { claveAdmin: claveB });
    comprobar(JSON.parse(sale.detalle ?? "{}").deja_esta_consola === true, "El equipo dice, firmado, que deja esta consola", sale);
    // 4) Comprobación final: aquí ya no está; allí manda.
    igual((await consola2.equipo(c2, eqB2.id)).modo, "local", "En la consola de origen, el equipo queda fuera");
    await consola3.hecha(c3, eqB2.id, "cambiar_espera", { horas: 6 }, { claveAdmin: claveB });
    const solo = B.cli(["consolas"]);
    comprobar(solo.codigo === 0 && solo.salida.includes(s3.url) && !solo.salida.includes(s2.url), "`resguardo-agente consolas`: solo la de destino", solo.salida);
    log("B movido al servidor 3");

    // -----------------------------------------------------------------------
    paso("10. Despliegue masivo (bloque 7): un código para varios equipos; dos se unen y se confirman en bloque; anulado, el tercero no entra");
    {
      // Un cliente nuevo en el servidor 3, para no cambiar las cuentas de los pasos anteriores.
      const cv: Cliente = await consola3.ok("POST", "/api/clientes", { nombre: "Panadería Norte", espera_min_horas: 1 });
      Object.assign(cv, await consola3.ok("GET", `/api/clientes/${cv.id}`));
      const codigoVarios = generarCodigo(LARGO_PREPARADO);
      const lote = await consola3.ok("POST", `/api/clientes/${cv.id}/codigos-varios`, { codigo_hash: hashCodigo(codigoVarios), usos: 5, dias: 7, nombre: "Planta 2" });
      igual([lote.usos, lote.usados, lote.estado, lote.codigo], [5, 0, "activo", undefined], "El código para varios equipos: solo su hash en el servidor");
      const puestos = [1, 2, 3].map((n) => new Agente(`PUESTO-0${n}`, agenteBin, dir(`puesto-${n}`), path.join(registros, `puesto-${n}.log`)));
      // Dos equipos con el MISMO código: cada uno enseña su número.
      const sasPuesto = new Map<string, string>();
      for (const ag of puestos.slice(0, 2)) sasPuesto.set(ag.nombre, ag.vincular(codigoVarios, s3));
      const srvInfo = await consola3.ok("GET", "/api/servidor");
      const detalle: LoteDetalle = await esperar("los dos esperando confirmación", async () => {
        const d: LoteDetalle = await consola3.ok("GET", `/api/clientes/${cv.id}/codigos-varios/${lote.id}`);
        return esperando(d.equipos).length === 2 ? d : null;
      });
      igual([detalle.usados, detalle.quedan, detalle.pendientes], [2, 3, 2], "Dos usos gastados, dos esperando");
      comprobar(
        ((await consola3.ok("GET", `/api/clientes/${cv.id}/equipos`)) as Equipo[]).every((e) => !e.confirmado),
        "Nada entra sin confirmar",
      );
      // La consola calcula el número de cada uno y lo compara con el que enseñó el equipo; la persona
      // marca los que coinciden (aquí, los dos) y «Confirmar los seleccionados».
      const revisiones = esperando(detalle.equipos).map((e) => revisar(e, srvInfo.identidad, srvInfo.huella_ca));
      for (const r of revisiones) igual(r.sas, sasPuesto.get(r.e.equipo!.nombre), `${r.e.equipo!.nombre}: el número de la consola y el del equipo`);
      igual(aConfirmar(revisiones, new Set()).length, 0, "Sin marcar ninguno, no se confirma ninguno");
      const seleccion = aConfirmar(revisiones, new Set(revisiones.map((r) => r.e.id)));
      igual(seleccion.length, 2, "Los dos marcados se confirman en bloque");
      const kcfgV = kCfg(await materialCliente(argon2, CLAVE_ADMIN, cv.sal_cliente));
      for (const r of seleccion) {
        const eq = r.e.equipo!;
        await consola3.ok("POST", `/api/clientes/${cv.id}/emparejamientos/${r.e.id}/confirmar`, { etiqueta: etiquetaEquipo(kcfgV, eq.id, eq.box_pub, eq.sign_pub) });
        const ag = puestos.find((x) => x.nombre === eq.nombre)!;
        ag.id = eq.id;
        ag.arrancar();
      }
      // El alta de cada uno, con el mismo código (la `prueba_codigo` es por equipo).
      for (const r of seleccion) await consola3.hecha(cv, r.e.equipo!.id, "alta", {}, { claveAdmin: CLAVE_ADMIN }, { alta: { codigo: codigoVarios } });
      const tras = await esperar("los dos dados de alta", async () => {
        const d: LoteDetalle = await consola3.ok("GET", `/api/clientes/${cv.id}/codigos-varios/${lote.id}`);
        return d.equipos.filter((e) => e.estado === "dado_de_alta").length === 2 ? d : null;
      });
      igual(tras.pendientes, 0, "Ya no espera ninguno");
      // «Anular el código»: el tercero ya no entra.
      const anulado = await consola3.pedir("DELETE", `/api/clientes/${cv.id}/codigos-varios/${lote.id}`);
      igual(anulado.estado, 204, "Anular el código");
      const tercero = puestos[2].cli(["vincular", codigoVarios, "--servidor", s3.url, "--nombre", puestos[2].nombre]);
      comprobar(tercero.codigo !== 0, "Con el código anulado, el tercer equipo no se vincula", tercero.salida);
      const fin: LoteDetalle = await consola3.ok("GET", `/api/clientes/${cv.id}/codigos-varios/${lote.id}`);
      igual([fin.estado, fin.usados, fin.rechazos, fin.equipos.length], ["anulado", 2, 1, 2], "Anulado, con dos usos y el intento rechazado");
      const aud = (await consola3.ok("GET", `/api/clientes/${cv.id}/auditoria?limite=1000`)) as EntradaAuditoria[];
      for (const [accion, n] of [["crear_codigo_varios", 1], ["anular_codigo_varios", 1], ["codigo_varios_rechazado", 1]] as const)
        igual(aud.filter((e) => e.accion === accion).length, n, `Auditoría: ${accion}`);
      igual(aud.filter((e) => e.accion === "unirse" && String(e.datos).includes(lote.id)).length, 2, "Auditoría: cada uso, con su código");
      for (const ag of puestos) await ag.parar();
      log("Dos equipos con un mismo código, confirmados en bloque; anulado, el tercero no entra");
    }

    ok = true;
  } catch (e) {
    console.error(`\n✗ FALLO en «${pasoEnCurso()}»:\n  ${(e as Error).stack ?? e}`);
    console.error(`  Registros en ${registros}`);
    process.exitCode = 1;
  } finally {
    buzon.cerrar();
    await pararTodo();
    if (ok && process.env.RESGUARDO_E2E_CONSERVAR !== "1") borrarCarpeta(base);
    else console.log(`Se conserva ${base}`);
  }
  if (ok) console.log("\n✓ Escenario completo.");
}

void principal().catch(async (e) => {
  console.error(e);
  await pararTodo();
  process.exit(1);
});
