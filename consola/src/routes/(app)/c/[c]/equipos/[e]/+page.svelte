<script lang="ts">
  import { sinPrefijo } from "$lib/espejoTrabajos";
  import { velocidadEnFrase } from "$lib/franjas";
  import { NOMBRE_TIPO_DESTINO } from "$lib/direccion";
  import { copiar as alPortapapeles } from "$lib/portapapeles";
  import { listaFuncionales } from "$lib/funcionales.svelte";
  import { tip } from "$lib/tooltip";
  // Ficha de un equipo: estado, copias, repositorios, órdenes, informes y detalles.
  import Copiable from "$lib/componentes/Copiable.svelte";
  import Migas from "$lib/componentes/Migas.svelte";
  import { bytesRepo, destinoDe, dias, diasCopia, informeDe, nVersiones, proteccion, textoResultado, tonoResultado, ultimaEjecucion, ultimaVersion } from "$lib/repo";
  import AnilloProteccion from "$lib/componentes/repo/AnilloProteccion.svelte";
  import DiasCuadros from "$lib/componentes/repo/DiasCuadros.svelte";
  import { espacioTotal, fraseEnDisco, ultimas24h } from "$lib/panel";
  import HistorialVersiones from "$lib/componentes/repo/HistorialVersiones.svelte";
  import PanelDetalle from "$lib/componentes/detalle/PanelDetalle.svelte";
  import { abrirVersion, abrirVuelta, elegirDia, elegirFechas } from "$lib/componentes/detalle/navegar";
  import { leerSeleccion } from "$lib/detalle";
  import { usarHistorialEquipo } from "$lib/historialEquipo.svelte";
  import { reglaEfectiva } from "$lib/lineaTiempo";
  import { tick, untrack } from "svelte";
  import { seguirCambios, tocaEquipo } from "$lib/vivo.svelte";
  import { page } from "$app/state";
  import { goto } from "$app/navigation";
  import {
    BellRing,
    Check,
    Trash2,
    Plus,
    Cloud,
    CirclePause,
    CirclePlay,
    Copy,
    ChevronRight,
    Clock,
    CloudUpload,
    Database,
    FileBarChart,
    FolderOpen,
    FolderSync,
    HardDrive,
    History,
    Info,
    LayoutTemplate,
    Laptop,
    LoaderCircle,
    Monitor,
    FolderInput,
    Pencil,
    Play,
    Power,
    RefreshCw,
    Server,
    ShieldCheck,
    Tag,
    TriangleAlert,
    Unlink,
    X,
  } from "@lucide/svelte";
  import * as api from "$lib/api";
  import { enFondo } from "$lib/actividad.svelte";
  import { actual, cargarCliente, puede, reloj } from "$lib/estado.svelte";
  import { avisar, fallo } from "$lib/avisos.svelte";
  import { bytes, cuandoFrase, fechaLarga, horarioEnFrase, numero, plural, relativo } from "$lib/formato";
  import { enPausa, nombreOrden, proximaCopia, resultadoConError, saludEquipo, type Tono } from "$lib/salud";
  import { pistaAntivirus } from "$lib/antivirus";
  import { aLas } from "$lib/interrumpidas";
  import { huellaCorta } from "$lib/servidores";
  import { hostDe } from "$lib/conexion";
  import { claveEspejo } from "$lib/cripto/ordenes";
  import { admiteMasDestinos, etiquetaCarpeta, nombreTipoNube, TIPOS_NUBE } from "$lib/espejo";
  import { admiteEspejoFlexible, conRepos, cuandoEspejo, textoVerificacion, textoRetencion, errorDiasRetencion, diaLegible, RETENCION_ESPEJO, destinoParaOrden, horaParaConsolasAnteriores, horarioDiario, nombresRepos, nuevosEn, textoRepos, type DestinoEspejoOrden, type DestinoEspejoResumen } from "$lib/espejo";
  import { errorReglas, reglasDe } from "$lib/horario";
  import EspejoOpciones from "$lib/componentes/EspejoOpciones.svelte";
  import { errorCarpetaDestino, errorCarpetaEspejo, agruparResultados } from "$lib/ganchos";
  import { NOMBRE_GANCHO } from "$lib/ganchos";
  import { estadoCopia, proximaDe, ultimaVuelta } from "$lib/copia";
  import type { DestinoResumen, Equipo, EquipoDetalle, Horario, Informe, Orden, Regla, RepositorioResumen, RetencionAlmacen } from "$lib/tipos";
  import { admiteAlmacenPropio, admitePlazos, almacenDe, copiaRegla, errorRegla, esDeAlmacen, horarioDeCopias, REGLA_POR_DEFECTO, reglaDe, reglaParaOrden, repoDeRetencion, TEXTO_ALMACEN_PROPIO, textoHorario } from "$lib/retencion";
  import EditorRetencion from "$lib/componentes/EditorRetencion.svelte";
  import Ayuda from "$lib/componentes/Ayuda.svelte";
  import Cargando from "$lib/componentes/Cargando.svelte";
  import ErrorCarga from "$lib/componentes/ErrorCarga.svelte";
  import Esqueleto from "$lib/componentes/Esqueleto.svelte";
  import BotonCargando from "$lib/componentes/BotonCargando.svelte";
  import EtiquetaChip from "$lib/componentes/EtiquetaChip.svelte";
  import EditorEtiquetas from "$lib/componentes/EditorEtiquetas.svelte";
  import ElegirSede from "$lib/componentes/ElegirSede.svelte";
  import { sedePorDefecto } from "$lib/sedes";
  import { ponerSedeEquipos } from "$lib/organizacion.svelte";
  import { plantillasPropuestas } from "$lib/etiquetas.svelte";
  import PendienteItem from "$lib/componentes/PendienteItem.svelte";
  import { pendientesDe, terminada } from "$lib/pendientes.svelte";
  import Chip from "$lib/componentes/Chip.svelte";
  import { vistaActualizacion, type EstadoActualizacion } from "$lib/actualizaciones";
  import EstadoEquipo from "$lib/componentes/detalle/EstadoEquipo.svelte";
  import ListaOrdenes from "$lib/componentes/ListaOrdenes.svelte";
  import OrdenDialog from "$lib/componentes/OrdenDialog.svelte";
  import Tiempo from "$lib/componentes/Tiempo.svelte";
  import Vacio from "$lib/componentes/Vacio.svelte";
  import EnMarcha from "$lib/componentes/EnMarcha.svelte";
  import CopiarEnAlmacen from "$lib/componentes/CopiarEnAlmacen.svelte";
  import NuevoRepositorio from "$lib/componentes/NuevoRepositorio.svelte";
  import AdoptarRepositorio from "$lib/componentes/AdoptarRepositorio.svelte";
  import MapaProteccion from "$lib/componentes/mapa/MapaProteccion.svelte";
  import { cargarInformes as cargarUltimos, ultimos } from "$lib/informes.svelte";
  import ElegirCarpetas from "$lib/componentes/ElegirCarpetas.svelte";
  import ConectarNube from "$lib/componentes/ConectarNube.svelte";
  import { admiteRevocar, nubesDelEquipo, nubesPorAnular, queHaceAlDesconectar } from "$lib/nubesEquipo";
  import ConectarDestino from "$lib/componentes/ConectarDestino.svelte";
  import RestaurarDesdeEspejo from "$lib/componentes/RestaurarDesdeEspejo.svelte";
  // Plan 0.8.0, B1: «Ordenar nombres de carpeta» y las rutas que un equipo aún no usa.
  import OrdenarCarpetas from "$lib/componentes/OrdenarCarpetas.svelte";
  import RutasPendientes from "$lib/componentes/RutasPendientes.svelte";
  import { admiteNombres } from "$lib/nombres";
  import ZonasAlmacen from "$lib/componentes/ZonasAlmacen.svelte";
  import MenuAcciones, { type AccionMenu } from "$lib/componentes/MenuAcciones.svelte";
  import AlertaLlaves from "$lib/componentes/AlertaLlaves.svelte";
  import SinConfirmar from "$lib/componentes/SinConfirmar.svelte";
  import CampoClave from "$lib/componentes/CampoClave.svelte";
  // 14ii: «Generada / La escribo yo» también en la copia derivada con otra contraseña.
  import ContrasenaRepo from "$lib/componentes/ContrasenaRepo.svelte";
  import { claveElegida, errorContrasena, nuevaContrasena, olvidarContrasena } from "$lib/contrasenaRepo";
  import Modal from "$ui/componentes/Modal.svelte";
  import { comprobarLlaves, fijadaEl, type EstadoLlaves } from "$lib/fijadas";
  import { ErrorEtiqueta, kcfgComprobada } from "$lib/ordenar";
  // v1.41: dónde se guarda cada copia y repositorio, el aviso «copias en el mismo equipo» y «Mover a otro sitio…».
  import { comprobacionLugar, lugarRepo, riesgoMismoEquipo } from "$lib/dondeGuarda";
  import SeGuardaEn from "$lib/componentes/SeGuardaEn.svelte";
  import AvisoMismoEquipo from "$lib/componentes/AvisoMismoEquipo.svelte";
  import AvisoConsolas from "$lib/componentes/AvisoConsolas.svelte";
  import SustituyeA from "$lib/componentes/SustituyeA.svelte";
  import MoverRepositorio from "$lib/componentes/MoverRepositorio.svelte";
  import FormRepoExistente from "$lib/componentes/FormRepoExistente.svelte";
  import { admiteExternaExistente, cuerpoBloqueo, cuerpoExistente, detallesExterna, diasBloqueo, errorBloqueo, existenteCompleto, externaExtraVacia, MAX_BLOQUEO, ordenQuitarExterna, textoRetencionDestino } from "$lib/copiaExterna";
  // v1.47: un «Mover a otro sitio…» en marcha (también si lo empezó otra consola).
  import MoviendoseAviso from "$lib/componentes/MoviendoseAviso.svelte";
  // v1.56: nombre, etiquetas y observación del equipo iguales en todas sus consolas; quitar destinos sin uso.
  import { admiteDatosEquipo, alcanceDatos, cambiadoDesde, conDatosDelEquipo, destinoQueQuedaVacio, destinoQuitable, problemaDestinoPaso, TEXTO_PROBLEMA_PASO, textoDestinoAusente, usosDestino, variasConsolas } from "$lib/datosEquipo";
  import { pedirAlEquipo } from "$lib/pedirAlEquipo";
  import AlmacenEnOtraConsola from "$lib/componentes/AlmacenEnOtraConsola.svelte";
  import CopiaDerivada from "$lib/componentes/CopiaDerivada.svelte";
  import { cuandoEnFrase, filtroEnFrase, pasoDeEspejo } from "$lib/cadenas";
  import PasoEspejo from "$lib/componentes/PasoEspejo.svelte";
  import { admiteEspejoEquipo, admiteTrabajos, estadoTrabajo, hrefEspejos, opcionesRepos, textoCuando as textoCuandoTrabajo, textoRetencion as textoRetencionTrabajo, trabajosDelAlmacen, trabajosDelEquipo } from "$lib/espejoTrabajos";
  import PasosRepo from "$lib/componentes/PasosRepo.svelte";
  import { claveZona, nombreZonaPorDefecto, zonaDetras, zonasDe, type ZonaVista } from "$lib/destinos";
  // Plan 0.8.1, B3 (15dd, 15s, 15h): el almacén en una sola ficha, por secciones.
  import { almacenDetras, esAdoptado, retencionesDelAlmacen, TEXTO_ADOPTADO } from "$lib/almacenUnico";
  import { nubesVista, hrefNubes } from "$lib/nubesAlmacen";
  import { porOrdenar } from "$lib/nombres";
  import NubesConectadas from "$lib/componentes/almacen/NubesConectadas.svelte";
  import RetencionesDelAlmacen from "$lib/componentes/almacen/RetencionesDelAlmacen.svelte";
  import AvisoOrdenar from "$lib/componentes/almacen/AvisoOrdenar.svelte";
  import RepositoriosSueltos from "$lib/componentes/almacen/RepositoriosSueltos.svelte";
  import { sueltosDe } from "$lib/sueltos";
  // C1 (plan 0.8.0, 14kk): el camino de cada repositorio en su tarjeta, y cada copia derivada como repositorio propio.
  import CaminoCopia from "$lib/componentes/CaminoCopia.svelte";
  import { caminoDeCopia, hrefDerivada, textoEslabon, type Eslabon } from "$lib/camino";
  import { enVivoCamino } from "$lib/caminoVivo.svelte";
  import { reglaDeCopia, type ReglaCopia } from "$lib/regla321";
  import { saludCompleta } from "$lib/saludCompleta";
  import { catalogoDe, cargarCatalogo } from "$lib/catalogoDestinos.svelte";
  import { hrefDestino } from "$lib/fichaDestino";
  import type { DerivadaResumen } from "$lib/tipos";
  import { tareasDe } from "$lib/progreso.svelte";
  import { hayPlanMover, moviendoDe } from "$lib/mover";
  import { borrar } from "$lib/cripto/bytes";
  import Observaciones from "$lib/componentes/notas/Observaciones.svelte";
  import Comentarios from "$lib/componentes/notas/Comentarios.svelte";
  import ContadorNotas from "$lib/componentes/notas/ContadorNotas.svelte";
  import NotasDialogo from "$lib/componentes/notas/NotasDialogo.svelte";
  import { objetoDe } from "$lib/notas.svelte";
  import DatosDelEquipo from "$lib/componentes/DatosDelEquipo.svelte";
  import { datosBasicos, reinicioAntes, sistemaDe } from "$lib/datosBasicos";
  import ErrorCopia from "$lib/componentes/ErrorCopia.svelte";
  import RenombrarCopia, { type QueRenombrar } from "$lib/componentes/copias/RenombrarCopia.svelte";
  import CopiarAhora from "$lib/componentes/copias/CopiarAhora.svelte";

  const c = $derived(page.params.c ?? "");
  // Los informes de los demás equipos (para el camino de las copias de un almacén).
  $effect(() => {
    const [cc, ids] = [c, actual.equipos.map((x) => x.id)];
    untrack(() => void cargarUltimos(cc, ids));
  });
  const id = $derived(page.params.e ?? "");
  const tab = $derived(page.url.searchParams.get("tab") ?? "resumen");

  let equipo = $state<EquipoDetalle | null>(null);
  let ordenes = $state<Orden[]>([]);
  /** null: aún sin cargar. */
  let informes = $state<Informe[] | null>(null);
  let errorInformes = $state("");
  let error = $state("");
  let renombrando = $state(false);
  /** Las notas de un destino (no tiene página propia). */
  let notasDestino = $state<{ id: string; nombre: string } | null>(null);
  let editarEtiquetas = $state(false);
  let nuevoNombre = $state("");

  let llaves = $state<EstadoLlaves | null>(null);
  let fijadaFecha = $state<string | null>(null);
  let comprobar = $state(false);
  let claveComprobar = $state("");
  let errorComprobar = $state("");
  let comprobando = $state(false);

  async function cargar() {
    try {
      const [e, o] = await Promise.all([api.equipo(c, id), api.ordenesEquipo(c, id, 30)]);
      equipo = conDatosDelEquipo(e);
      ordenes = o;
      llaves = await comprobarLlaves(c, e);
      fijadaFecha = await fijadaEl(c, e.id);
      error = "";
    } catch (e) {
      error = (e as Error).message;
    }
  }
  async function cargarInformes() {
    try {
      informes = await api.informes(c, id, 20);
      errorInformes = "";
    } catch (e) {
      errorInformes = (e as Error).message;
    }
  }
  $effect(() => {
    void id;
    void c;
    equipo = null;
    informes = null;
    errorInformes = "";
    untrack(() => void cargar());
  });
  $effect(() => {
    if (tab === "informes" && id) untrack(() => void cargarInformes());
  });
  // Un enlace con ancla (p. ej. «#guarda» desde los espejos): la sección sale al llegar el equipo, después de navegar.
  let anclaVista = "";
  $effect(() => {
    const ancla = page.url.hash.slice(1);
    if (!equipo || !ancla || anclaVista === `${id}#${ancla}`) return;
    anclaVista = `${id}#${ancla}`;
    void tick().then(() => document.getElementById(ancla)?.scrollIntoView());
  });
  // Al día sin recargar: con el canal en vivo, cuando cambia algo de este equipo; sin él, cada 8 s.
  $effect(() => {
    const eq = id;
    return untrack(() => {
      const dejar = seguirCambios(() => enFondo(cargar), { ms: 8000, toca: (x) => x.t !== "historial" && (x.t !== "progreso" || x.estado === "termina") && tocaEquipo(x, eq) });
      const dejarInformes = seguirCambios(() => tab === "informes" && cargarInformes(), { ms: 0, toca: (x) => x.t === "informe" && tocaEquipo(x, eq) });
      return () => {
        dejar();
        dejarInformes();
      };
    });
  });

  const salud = $derived(equipo ? saludEquipo(equipo, reloj.ahora) : null);
  // 16z: dejó de responder justo después de una copia correcta: ¿el antivirus?
  const pistaAv = $derived(equipo ? pistaAntivirus(equipo, reloj.ahora) : null);
  const copias = $derived(equipo?.resumen?.copias ?? []);
  const repos = $derived(equipo?.resumen?.repositorios ?? []);
  // C1: lo que va después de cada repositorio (espejos y copias derivadas), con su estado: de la
  // regla de su primera copia activa (los mismos pasos que la tira 3-2-1 y el mapa).
  $effect(() => {
    const cc = c;
    if (cc) untrack(() => void cargarCatalogo(cc));
  });
  const reglasRepo = $derived.by(() => {
    const m = new Map<string, ReglaCopia>();
    if (!equipo) return m;
    const eq = equipo;
    const todos = actual.equipos.map((x) => (x.id === eq.id ? eq : x));
    for (const r of repos) {
      const k = copias.find((x) => x.repo === r.id && x.activa !== false);
      const rc = k ? reglaDeCopia(eq, k, todos, eq.ultimo_informe ?? null, catalogoDe(c), reloj.ahora, actual.organizacion, listaFuncionales(c), actual.infra) : null;
      if (rc) m.set(r.id, rc);
    }
    return m;
  });
  const caminoRepo = $derived.by(() => {
    const m = new Map<string, Eslabon[]>();
    if (!equipo) return m;
    const todos = actual.equipos.map((x) => (x.id === equipo!.id ? equipo! : x));
    for (const [id, rc] of reglasRepo) m.set(id, caminoDeCopia(rc, { cliente: c, ahora: reloj.ahora, enVivo: enVivoCamino, equipos: todos, informe: equipo.ultimo_informe ?? null }).filter((x) => x.clase !== "copia"));
    return m;
  });
  /** C1: cada copia derivada (también la «copia externa» de antes) como un repositorio propio, enlazado con su origen. */
  const reposDerivados = $derived(
    repos.flatMap((r) => [
      ...(r.externa ? [{ r, id: "externa", nombre: null, destino: r.externa.destino ?? "otro destino", destinoId: r.externa.destino_id ?? null }] : []),
      ...(r.derivadas ?? []).filter((dv) => dv.activa !== false).map((dv) => ({ r, id: dv.id, nombre: dv.nombre ?? null, destino: dv.destino ?? "otro destino", destinoId: dv.destino_id ?? null })),
    ]),
  );
  const eslabonDerivada = (repo: string, id: string) => caminoRepo.get(repo)?.find((x) => x.id === (id === "externa" ? "externa" : `derivada-${id}`));
  const destinos = $derived(equipo?.resumen?.destinos ?? []);
  /** Los equipos del cliente con este tal como se acaba de cargar (para lo que mira su propio resumen). */
  const conEste = $derived(equipo ? [...actual.equipos.filter((x) => x.id !== equipo!.id), equipo] : actual.equipos);
  // 15dd: los destinos del equipo, cada zona de un almacén una vez: la que dio el almacén y, debajo,
  // los demás accesos al mismo servidor (un «Servidor de copias» por donde llegan los adoptados).
  type GrupoDestino = { clave: string; zona: ZonaVista | null; principal: DestinoResumen; otros: DestinoResumen[] };
  const adoptadoAqui = (d: DestinoResumen) => !!equipo && esAdoptado(equipo, d, conEste);
  const destinosAgrupados = $derived.by(() => {
    const out: GrupoDestino[] = [];
    for (const d of destinos) {
      const zona = equipo && almacenDetras(equipo, d, conEste) ? zonaDetras(equipo, d, conEste) : null;
      const clave = zona ? claveZona(zona.almacen.id, zona.id) : d.id;
      const g = out.find((x) => x.clave === clave);
      if (!g) out.push({ clave, zona, principal: d, otros: [] });
      // El que dio el almacén va primero; los adoptados, debajo.
      else if (adoptadoAqui(g.principal) && !adoptadoAqui(d)) g.otros.unshift(g.principal), (g.principal = d);
      else g.otros.push(d);
    }
    return out;
  });
  const nReposEn = (id: string) => repos.filter((r) => destinoDe(destinos, r)?.id === id).length;
  const pausado = $derived(!!equipo && enPausa(equipo, reloj.ahora));
  // Cifras del resumen: última vuelta y próxima de todas sus copias, lo protegido y los 60 días.
  const ultimaDeTodas = $derived(
    [...copias.map((k) => k.ultima?.cuando), ...(equipo?.ultimo_informe?.datos.copias ?? []).map((k) => k.cuando)]
      .filter((x): x is string => !!x)
      .sort()
      .at(-1),
  );
  const proximaDeTodas = $derived(pausado ? null : proximaCopia(copias, reloj.ahora));
  const protegidoEquipo = $derived(repos.reduce((n, r) => n + (bytesRepo(r, informeDe(equipo?.ultimo_informe, r.id)) ?? 0), 0));
  /** 16w: lo que ocupan en disco sus repositorios (todas las versiones, comprimidas y sin duplicados). */
  const espacioEquipo = $derived(equipo ? espacioTotal([equipo], { [equipo.id]: equipo.ultimo_informe ?? null }) : null);
  // «Historial y versiones» de todas sus copias y repositorios (el mismo de la página de cada uno).
  const historia = usarHistorialEquipo(() => c, () => id);
  const sel = $derived(leerSeleccion(page.url.searchParams));
  const fuentesHistorial = $derived(
    repos.map((r) => {
      const ret = reglaEfectiva(r, destinoDe(destinos, r), actual.equipos);
      return { repo: r, inf: informeDe(equipo?.ultimo_informe, r.id), regla: ret?.regla ?? null, quien: ret?.quien ?? null };
    }),
  );
  /** El repositorio de lo que se abre en el cajón (la versión o la vuelta de la URL). */
  let repoCajon = $state<string | null>(null);
  const repoDetalle = $derived.by(() => {
    if (!sel.version && !sel.vuelta) return null;
    const t = sel.vuelta ? Date.parse(sel.vuelta) : NaN;
    const de = (r: RepositorioResumen) => {
      const inf = informeDe(equipo?.ultimo_informe, r.id);
      return (!!sel.version && !!inf?.versiones.some((v) => v.id === sel.version)) || (!sel.version && !!inf?.ejecuciones.some((x) => Math.abs(Date.parse(x.hora) - t) < 60_000));
    };
    return repos.find((r) => r.id === repoCajon && de(r)) ?? repos.find(de) ?? null;
  });
  /** La actualización automática del agente (docs/actualizaciones.md), de su último informe. */
  const actualizacionEq = $derived(equipo ? vistaActualizacion(equipo.ultimo_informe?.datos.actualizacion as EstadoActualizacion | undefined, equipo.version_agente, null) : null);
  const recientesEquipo = $derived(equipo ? ultimas24h([equipo], { [equipo.id]: equipo.ultimo_informe ?? null }, reloj.ahora) : { versiones: 0, fallos: 0 });
  const rolCliente = $derived(actual.cliente?.rol);
  /** Un equipo trasladado a otro servidor ya no recibe órdenes de este: se ve, pero no se toca. */
  const trasladado = $derived(equipo?.modo === "trasladado");
  /** C1 (plan 0.8.2, 15uu): dejó esta consola desde el propio equipo (y sigue sin volver). */
  const dejada = $derived(equipo?.modo === "local" ? (equipo.dejada ?? null) : null);
  const rol = $derived(trasladado && rolCliente ? "lectura" : rolCliente);
  // v1.36: las otras consolas que gestionan este equipo y el último cambio, si vino de una de ellas.
  const otrasConsolas = $derived((equipo?.resumen?.consolas ?? []).filter((x) => !x.esta));
  const cambioDeOtra = $derived.by(() => {
    const c = equipo?.resumen?.cambio_config;
    const esta = equipo?.resumen?.consolas?.find((x) => x.esta);
    return c && esta && c.consola.identidad !== esta.identidad ? c : null;
  });
  const nombreConsola = (x: { nombre: string; url: string }) => (x.nombre && x.nombre !== hostDe(x.url) ? `${x.nombre} (${hostDe(x.url)})` : hostDe(x.url));
  const Icono = $derived(equipo?.rol === "almacenamiento" ? Server : /portatil|laptop/i.test(equipo?.nombre ?? "") ? Laptop : /linux|debian|ubuntu/i.test(equipo?.so ?? "") ? HardDrive : Monitor);
  // Órdenes en camino de este equipo, en la sección donde se verá su resultado.
  const pendCopias = $derived(pendientesDe("copias", id));
  const pendRepos = $derived(pendientesDe("repositorios", id));
  const pendDestinos = $derived(pendientesDe("destinos", id));
  const pendGuarda = $derived(pendientesDe(["guarda", "espejo"], id));
  /** Conectar o desconectar nubes (en cualquier equipo; se ven en «Nubes conectadas»). */
  const pendNubes = $derived(pendientesDe(["nubes"], id));

  // --- Órdenes -------------------------------------------------------------
  type Dialogo = {
    tipo: string;
    cuerpo: Record<string, unknown>;
    titulo?: string;
    descripcion: string;
    repo?: { id: string; nombre: string };
    accion?: string;
    campos?: "pausar" | "retencion" | "desvincular" | "repo" | "guardar" | "quitar" | "destino" | "externa" | "espejo" | "quitarRepo";
    /** «Quitar el repositorio»: el destino que se queda sin uso (para ofrecer quitarlo también). */
    destinoVacio?: { id: string; nombre: string; tipo: string };
  };
  let dialogo = $state<Dialogo | null>(null);
  // 0.8.1 (15t): cambiar el nombre de una copia o de una copia derivada (con la clave).
  let renombrarCopia = $state<QueRenombrar | null>(null);
  // 15kk: «Copiar ahora» con «Al terminar: apagar / hibernar».
  let copiarK = $state<{ repo: string; id: string; nombre: string } | null>(null);
  const admiteNombreCopia = $derived(!!equipo?.resumen?.admite?.includes("nombre_copia"));
  /** Equipos del cliente que guardan copias (para «Copiar en …»). */
  const almacenes = $derived(actual.equipos.filter((x) => x.id !== equipo?.id && x.confirmado && x.modo !== "trasladado" && x.resumen?.guarda_copias?.activo));
  let copiarEn = $state<Equipo | null>(null);
  /** «Repositorio nuevo…» con este equipo ya elegido (almacén, nube o disco). */
  let repoNuevo = $state(false);
  // 15gg: «Usar un repositorio que ya existe», a la vista; desde «Dar a un equipo» del almacén
  // llega con ?adoptar=1&donde=<destino>&ruta=<carpeta> (nombres de carpeta, sin secretos).
  let adoptar = $state<{ donde?: string; ruta?: string } | null>(null);
  let adoptarPedido = false;
  $effect(() => {
    if (adoptarPedido || page.url.searchParams.get("adoptar") !== "1" || !equipo || !puede.administrar(rol)) return;
    adoptarPedido = true;
    untrack(() => (adoptar = { donde: page.url.searchParams.get("donde") ?? undefined, ruta: page.url.searchParams.get("ruta") ?? undefined }));
  });
  /** v1.28: un almacén puede tener un repositorio en sí mismo (para lo suyo, p. ej. las copias de la consola). */
  const propioPosible = $derived(!!equipo && admiteAlmacenPropio(equipo) && !destinos.some((d) => esDeAlmacen(d, equipo!)));
  function abrirGuardar() {
    abrir({
      tipo: "guarda_copias",
      // v1.19: el agente dice un puerto libre (si no lo dice, 8000).
      cuerpo: { activo: true, carpeta: "", puerto: equipo?.resumen?.puerto_libre ?? 8000, solo_red_local: true },
      titulo: "Este equipo guarda copias",
      descripcion: "Convierte este equipo en un almacén de copias para los demás equipos de su red (en modo solo añadir, con su propio certificado y su regla del cortafuegos). La consola (Resguardo Server) no guarda copias: solo coordina.",
      campos: "guardar",
    });
  }
  const abrir = (d: Dialogo) => (dialogo = { ...d, cuerpo: d.cuerpo });
  /** La regla que se edita en «Cambiar la retención» (EditorRetencion). */
  let reg = $state(copiaRegla(REGLA_POR_DEFECTO));
  // Desde «Vincular este servidor» (?guardar=1): se abre «Este equipo guarda copias» una vez.
  let guardarPedido = false;
  $effect(() => {
    if (guardarPedido || page.url.searchParams.get("guardar") !== "1" || !equipo || equipo.resumen?.guarda_copias?.activo || !puede.administrar(rol)) return;
    guardarPedido = true;
    abrirGuardar();
  });
  // v1.41: desde el aviso «copias en el mismo equipo» (?externa=<repo>): «Copia externa» de ese repositorio, una vez.
  let externaPedida = false;
  // Tarea 7 (parte B), desde la plantilla 3-2-1: ?paso_espejo=<repo> o ?derivada=<repo>, una vez.
  let cadenaPedida = false;
  $effect(() => {
    const pe = page.url.searchParams.get("paso_espejo");
    const dv = page.url.searchParams.get("derivada");
    const r = equipo?.resumen?.repositorios?.find((x) => x.id === (pe ?? dv));
    if (cadenaPedida || !r) return;
    cadenaPedida = true;
    untrack(() => {
      if (pe && puede.administrar(rol)) pasoEspejoPara = r;
      else if (dv && puede.ordenar(rol)) derivadaPara = { repo: r, derivada: null };
    });
  });
  $effect(() => {
    const r = page.url.searchParams.get("externa");
    const repo = r ? equipo?.resumen?.repositorios?.find((x) => x.id === r) : undefined;
    if (externaPedida || !repo || !puede.ordenar(rol)) return;
    externaPedida = true;
    untrack(() => abrirExterna(repo));
  });

  // --- Espejo del Servidor de copias (v1.9) ------------------------------
  // La orden lleva la lista ENTERA de destinos: al añadir uno se reenvían los
  // que ya hay (con sus opciones); quitar uno (o todo el espejo) es
  // destructiva y espera. Con `admite: "espejo_flexible"` (docs/espejo.md),
  // cada destino lleva su horario y sus opciones.
  type DestinoEspejoUI = DestinoEspejoOrden;
  const espejoActual = $derived(equipo?.resumen?.guarda_copias?.espejo ?? null);
  const nubes = $derived(equipo?.resumen?.guarda_copias?.nubes ?? []);
  const flexible = $derived(admiteEspejoFlexible(equipo));
  // Plan 0.7.26 (bloque 4): con trabajos, el espejo se cambia en su página («Espejos»).
  const conTrabajos = $derived(admiteTrabajos(equipo));
  const trabajosAlmacen = $derived([...trabajosDelAlmacen(equipo)].sort((a, b) => a.orden - b.orden));
  // 15s y 15h: la retención que aplica el almacén (y lo que no tiene), sus nubes ahí mismo y lo que hay por ordenar.
  const retAlmacen = $derived(equipo?.resumen?.guarda_copias?.activo ? retencionesDelAlmacen(equipo, conEste) : null);
  const nubesVistas = $derived(equipo ? nubesVista(equipo, conEste, catalogoDe(c), c) : []);
  const ordenables = $derived(equipo?.resumen?.guarda_copias?.activo ? porOrdenar(equipo, conEste) : []);
  /** El equipo con el que se abre «Ordenar nombres de carpeta» (desde el aviso). */
  let ordenarEquipo = $state<string | undefined>(undefined);
  const trabajosPropios = $derived([...trabajosDelEquipo(equipo)].sort((a, b) => a.orden - b.orden));
  /** Destinos actuales, en la forma de la orden (sin sus resultados, con sus opciones). */
  const destinosActuales = $derived<DestinoEspejoUI[]>((espejoActual?.destinos ?? []).map(destinoParaOrden));
  // `limite`: el campo es numérico (bind:value da número, o "" si se vacía).
  let esp = $state({
    tipo: "carpeta" as "carpeta" | "nube",
    carpeta: "",
    nube: "",
    carpetaNube: "",
    hora: "02:00",
    limite: "" as number | string,
    horario: horarioDiario("02:00") as Horario,
    trasCopia: false,
    /** §3f: todos los repositorios o solo `elegidos`. */
    todos: true,
    elegidos: [] as string[],
    /** §3d: % que se comprueba cada día. */
    verificarPct: 5,
    /** §3b: qué hacer con lo que ya no está en el almacén. */
    borrar: "nunca" as "nunca" | "retencion" | "bloqueo",
    dias: RETENCION_ESPEJO.defecto as number,
    /** Clave (claveEspejo) del destino que se cambia; null: uno nuevo. */
    editando: null as string | null,
  });
  const limiteTxt = $derived(String(esp.limite ?? "").trim());
  const nuevoDestino = $derived.by<DestinoEspejoUI>(() => {
    const d: DestinoEspejoUI = esp.tipo === "nube" ? { tipo: "nube", nube: esp.nube, carpeta: esp.carpetaNube.trim() } : { tipo: "carpeta", carpeta: esp.carpeta.trim() };
    if (!flexible) return d;
    return { ...d, horario: esp.horario, ...(esp.trasCopia ? { tras_copia: true } : {}), ...(esp.todos ? {} : { repos: [...esp.elegidos].sort(), vistos: reposAlmacen }), verificar_pct: Number(esp.verificarPct), ...(esp.borrar === "bloqueo" ? { bloqueo: true } : esp.borrar === "retencion" ? { retencion_dias: Number(esp.dias) } : {}) };
  });
  /** §3f: los repositorios del almacén, como los nombra el espejo. */
  const reposAlmacen = $derived(nombresRepos(equipo?.resumen?.guarda_copias?.repositorios));
  /** «Contabilidad, de RECEPCION» para `usuario/repo` (si se sabe de qué equipo es). */
  function nombreRepoAlmacen(r: string): string {
    if (!equipo) return r;
    const [usuario, repo] = r.includes("/") ? r.split("/") : [r, "."];
    const de = repoDeRetencion({ usuario, repo } as RetencionAlmacen, equipo, actual.equipos);
    return de ? `${de.repo.nombre}, de ${de.equipo.nombre}` : r;
  }
  /** Repositorios nuevos que no entran en algún destino con selección (la consola pregunta). */
  const nuevosEspejo = $derived([...new Set((espejoActual?.destinos ?? []).flatMap((d) => nuevosEn(d, reposAlmacen)))]);
  const conSeleccion = $derived((espejoActual?.destinos ?? []).filter((d) => nuevosEn(d, reposAlmacen).length));
  /** El espejo con un cambio en cada destino (los demás, tal cual). */
  const espejoCon = (f: (d: DestinoEspejoUI) => DestinoEspejoUI) => {
    const destinos = destinosActuales.map(conHorario).map(f);
    return { destinos, hora: horaParaConsolasAnteriores(destinos, espejoActual?.hora ?? "02:00"), ...(espejoActual?.limite_kib ? { limite_kib: espejoActual.limite_kib } : {}) };
  };
  /** §3b: el freno saltó en un destino; confirmarlo (espera) hace que se anote y se borre pasados sus días. */
  function confirmarFreno(d: DestinoEspejoResumen) {
    const de = destinoParaOrden(d);
    abrir({
      tipo: "guarda_copias",
      cuerpo: { espejo_freno: { tipo: de.tipo, carpeta: de.carpeta, ...(de.nube ? { nube: de.nube } : {}) } },
      titulo: "Confirmar lo que falta en el almacén",
      descripcion: `Hazlo solo si sabes por qué falta (una poda grande o un repositorio que quitaste). La próxima vez que se copie al espejo se anotará y se borrará de ${de.tipo === "nube" ? `«${de.nube}»` : de.carpeta} pasados ${d.retencion_dias ?? RETENCION_ESPEJO.defecto} días. Si no lo sabes, revisa antes el almacén: podría estar dañado.`,
    });
  }
  function preguntarNuevos(anadir: boolean) {
    const nombres = nuevosEspejo.map(nombreRepoAlmacen).join(", ");
    abrir({
      tipo: "guarda_copias",
      cuerpo: { espejo: espejoCon((d) => (d.repos ? (anadir ? conRepos(d, nuevosEn(d, reposAlmacen), reposAlmacen) : { ...d, vistos: reposAlmacen }) : d)) },
      titulo: anadir ? "Añadir los repositorios nuevos al espejo" : "Dejar fuera los repositorios nuevos",
      descripcion: anadir
        ? `${nombres} se copiarán también a los destinos del espejo que tienen una selección.`
        : `${nombres} no irán a los destinos del espejo con una selección (sí a los de «todos»). No se volverá a preguntar por ellos.`,
    });
  }
  const repetido = $derived(!esp.editando && destinosActuales.some((d) => claveEspejo(d) === claveEspejo(nuevoDestino)));
  /** Con un agente que lo admite, cada destino con su horario explícito (el de antes, `hora`, pasa a «cada día a esa hora»). */
  const conHorario = (d: DestinoEspejoUI): DestinoEspejoUI => (flexible && !d.horario ? { ...d, horario: horarioDiario(espejoActual?.hora ?? "02:00") } : d);
  const destinosEspejo = $derived.by(() => {
    const otros = destinosActuales.map(conHorario);
    if (!esp.editando) return [...otros, nuevoDestino];
    return otros.map((d) => (claveEspejo(d) === esp.editando ? nuevoDestino : d));
  });
  const cuerpoEspejo = $derived({
    espejo: {
      destinos: destinosEspejo,
      hora: flexible ? horaParaConsolasAnteriores(destinosEspejo, espejoActual?.hora ?? "02:00") : esp.hora,
      ...(limiteTxt ? { limite_kib: Math.max(1, Math.round(Number(limiteTxt))) } : espejoActual?.limite_kib ? { limite_kib: espejoActual.limite_kib } : {}),
    },
  });
  /** El espejo sin `quitar` (o `null` si era el último): con los demás destinos tal cual. */
  const espejoSin = (quitar: (d: DestinoEspejoUI) => boolean) => {
    const quedan = destinosActuales.filter((d) => !quitar(d)).map(conHorario);
    return quedan.length
      ? { destinos: quedan, hora: espejoActual?.hora ?? "02:00", ...(espejoActual?.limite_kib ? { limite_kib: espejoActual.limite_kib } : {}) }
      : null;
  };
  const win = $derived(/windows/i.test(equipo?.so ?? ""));
  const errorEspejo = $derived(esp.tipo === "carpeta" && esp.carpeta.trim() ? errorCarpetaEspejo(esp.carpeta, win) : null);
  const errorGuardar = $derived(dialogo?.campos === "guardar" && String(dialogo.cuerpo.carpeta ?? "").trim() ? errorCarpetaDestino(String(dialogo.cuerpo.carpeta), win) : null);
  /** Carpeta en la nube: relativa a la carpeta de la app (Aplicaciones/Resguardo ya es la raíz). */
  const errorCarpetaNube = $derived.by(() => {
    if (esp.tipo !== "nube") return null;
    const t = esp.carpetaNube.trim();
    if (!t) return null;
    if (/^[\/]/.test(t) || /^(aplicaciones|apps)[\/]/i.test(t)) return "Escríbela relativa a Aplicaciones/Resguardo: por ejemplo, «Sur» (sin «/» al principio ni «Aplicaciones/Resguardo/»).";
    if (t.length > 200 || t.includes(":") || t.split("/").some((x) => x === ".." || x === "." || x === "")) return "Usa nombres de carpeta separados por «/», sin «..», «.», «:» ni barras dobles o al final (hasta 200 caracteres).";
    if (/[\u0000-\u001f:*?"<>|]/.test(t)) return "La carpeta no puede llevar : * ? \" < > |.";
    return null;
  });
  const espejoValido = $derived(
    !errorEspejo &&
    !errorCarpetaNube &&
    (flexible ? !!(esp.horario.reglas?.length || esp.horario.horas?.length) && !errorReglas(reglasDe(esp.horario)) : /^([01]\d|2[0-3]):[0-5]\d$/.test(esp.hora)) &&
      !repetido &&
      (!flexible || esp.todos || esp.elegidos.length > 0) &&
      (!flexible || esp.borrar !== "retencion" || !errorDiasRetencion(Number(esp.dias))) &&
      (esp.tipo === "carpeta" ? !!esp.carpeta.trim() : !!esp.nube && !!esp.carpetaNube.trim()) &&
      (!limiteTxt || Number(limiteTxt) > 0),
  );

  /** Añadir un destino al espejo o, con `editar`, cambiar las opciones de uno que ya tiene. */
  function abrirEspejo(tipo: "carpeta" | "nube" = "carpeta", editar?: DestinoEspejoResumen) {
    const hora = espejoActual?.hora ?? "02:00";
    const de = editar ? conHorario(destinoParaOrden(editar)) : null;
    esp = {
      // (Un destino «zona» no se cambia aquí: solo se quita o se cambia desde su paso.)
      tipo: de ? (de.tipo === "nube" ? "nube" : "carpeta") : tipo,
      carpeta: de?.tipo === "carpeta" ? de.carpeta : "",
      nube: de?.nube ?? nubes[0]?.nombre ?? "",
      // Con el permiso «App folder», la raíz ya es Aplicaciones/Resguardo.
      carpetaNube: de?.tipo === "nube" ? de.carpeta : (equipo?.nombre ?? "copias").replace(/[\\/:*?"<>|]+/g, "-"),
      hora,
      limite: "",
      horario: de?.horario ?? horarioDiario(hora),
      trasCopia: !!de?.tras_copia,
      todos: !Array.isArray(de?.repos),
      elegidos: de?.repos ?? [],
      verificarPct: de?.verificar_pct ?? (( de?.tipo ?? tipo) === "nube" ? 0 : 5),
      borrar: de?.bloqueo ? "bloqueo" : de?.retencion_dias ? "retencion" : "nunca",
      dias: de?.retencion_dias ?? RETENCION_ESPEJO.defecto,
      editando: de ? claveEspejo(de) : null,
    };
    abrir({
      tipo: "guarda_copias",
      cuerpo: {},
      titulo: de ? `Cambiar el espejo en ${de.tipo === "nube" ? `«${de.nube}»` : de.carpeta}` : espejoActual ? "Añadir destino del espejo" : "Espejo de lo que guarda",
      descripcion: de
        ? "Cuándo y qué se copia a este destino. Lo que ya está allí no cambia."
        : flexible
          ? "Lo que guarda este equipo se copia a otro sitio: otra carpeta (mejor en otro disco) o una nube conectada en el equipo, cuando tú elijas. Solo añade: nunca borra allí, y deja fuera lo que se esté escribiendo."
          : "Cada noche se copia todo lo que guarda este equipo a otro sitio: otra carpeta (mejor en otro disco) o una nube conectada en el equipo. Solo añade: nunca borra allí, y deja fuera lo que se esté escribiendo.",
      campos: "espejo",
    });
  }
  /** Quitar un destino: se reenvía la lista sin él (o `espejo: null` si era el último). */
  function quitarDestinoEspejo(d: DestinoEspejoUI) {
    const nombre = d.tipo === "nube" ? `«${d.nube}» (${d.carpeta})` : `la carpeta ${d.carpeta}`;
    abrir({
      tipo: "guarda_copias",
      cuerpo: { espejo: espejoSin((x) => claveEspejo(x) === claveEspejo(d)) },
      titulo: "Quitar un destino del espejo",
      descripcion: `Dejará de copiarse a ${nombre}. Lo que ya está allí se queda.`,
    });
  }
  /** Plan 0.7.26 (1.1): las nubes conectadas en este equipo (sea o no almacén), qué las usa y las que faltan por anular. */
  const nubesEquipo = $derived(nubesDelEquipo(equipo));
  const porAnular = $derived(nubesPorAnular(equipo));
  let conectarNube = $state(false);
  /** §3c: «Conectar otro destino» (B2, S3, SFTP, SMB, WebDAV). */
  let conectarDestino = $state(false);
  /** §3e: «Restaurar desde el espejo…». */
  let desdeEspejo = $state(false);
  /** B1: «Ordenar nombres de carpeta…». */
  let ordenarCarpetas = $state(false);
  /**
   * Desconectar una nube (clave de administración). Con `admite: "nube_revocar"` el equipo
   * anula el permiso en el proveedor y no deja si algo la usa (la página ya no ofrece el botón).
   * Con un agente anterior: espera si el espejo la usa (lo decide esDestructiva con el contexto).
   */
  function quitarNube(nombre: string) {
    const tipo = nubesEquipo.find((n) => n.nombre === nombre)?.tipo ?? "dropbox";
    const usada = !admiteRevocar(equipo) && destinosActuales.some((d) => d.tipo === "nube" && d.nube === nombre);
    abrir({
      tipo: "quitar_nube",
      cuerpo: { nombre },
      titulo: `Desconectar «${nombre}»`,
      descripcion: usada
        ? `El espejo dejará de subir a «${nombre}» y el equipo olvidará su permiso. Lo ya subido se queda allí. ${queHaceAlDesconectar(equipo, tipo)}`
        : `${equipo!.nombre} olvidará el permiso de «${nombre}». Lo ya subido se queda allí. ${queHaceAlDesconectar(equipo, tipo)}`,
    });
  }

  function masAlmacen(conEspejo: boolean): AccionMenu[][] {
    return [
      [{ texto: "Conectar Dropbox…", onclick: () => (conectarNube = true) }, ...(admiteMasDestinos(equipo) ? [{ texto: "Conectar otro destino (B2, S3, SFTP, NAS, WebDAV)…", onclick: () => (conectarDestino = true) }] : []), { texto: "Quitar el acceso de un equipo…", onclick: () => abrir({ tipo: "guarda_copias", cuerpo: { quitar: "" }, titulo: "Quitar el acceso de un equipo", descripcion: "Ese equipo dejará de poder copiar aquí. Lo que ya copió se queda.", campos: "quitar" }) }],
      [
        ...(conEspejo ? [{ texto: "Restaurar desde el espejo…", onclick: () => (desdeEspejo = true) }] : []),
        ...(admiteNombres(equipo) && puede.administrar(rol) ? [{ texto: "Ordenar nombres de carpeta…", onclick: () => (ordenarCarpetas = true) }] : []),
        ...(conEspejo ? [{ texto: "Quitar todo el espejo", peligro: true, onclick: () => abrir({ tipo: "guarda_copias", cuerpo: { espejo: null }, titulo: "Quitar el espejo", descripcion: "Dejará de copiarse cada noche a todos sus destinos. Lo que ya está en ellos se queda." }) }] : []),
        { texto: "Dejar de guardar copias", peligro: true, onclick: () => abrir({ tipo: "guarda_copias", cuerpo: { activo: false }, titulo: "Dejar de guardar copias", descripcion: `${equipo!.nombre} dejará de recibir copias de los demás equipos. Lo ya guardado se queda en su disco.` }) },
      ],
    ];
  }

  const TIPO_DESTINO = NOMBRE_TIPO_DESTINO;

  /** Una línea en vez de cuatro cifras vacías: cuándo llegará la primera versión. */
  function sinVersiones(r: RepositorioResumen) {
    const suyas = copias.filter((k) => k.repo === r.id);
    if (r.solo_lectura) return "Todavía sin versiones que mostrar.";
    if (!suyas.length) return "Todavía sin versiones: ninguna copia guarda aquí.";
    const p = proximaCopia(suyas, reloj.ahora);
    return p ? `Todavía sin versiones: la primera copia será ${cuandoFrase(p, reloj.ahora)}.` : "Todavía sin versiones: pulsa «Copiar ahora» para hacer la primera.";
  }

  // --- Copias derivadas (tarea 4b) ----------------------------------------
  let derivadaPara = $state<{ repo: RepositorioResumen; derivada: DerivadaResumen | null } | null>(null);
  /** Tarea 7d.2: un paso «espejo» de un repositorio que está en un almacén (lo hace el almacén). */
  let pasoEspejoPara = $state<RepositorioResumen | null>(null);
  /** El nombre de una zona de este almacén («Almacén X · Disco E»), o el id si ya no está. */
  const nombreZonaAqui = (id: string | null | undefined) => {
    const z = equipo ? zonasDe(equipo).find((x) => x.id === (id ?? "principal")) : undefined;
    return z ? nombreZonaPorDefecto(z) : (id ?? "");
  };
  /** Quitar una copia derivada (espera: deja de proteger fuera). */
  function quitarDerivada(r: RepositorioResumen, d: DerivadaResumen) {
    abrir({
      tipo: "quitar_derivada",
      cuerpo: { repo: r.id, id: d.id },
      titulo: "Quitar la copia derivada",
      descripcion: `«${r.nombre}» dejará de copiarse a «${d.destino ?? "su destino"}». Lo ya copiado allí se queda.`,
      repo: { id: r.id, nombre: r.nombre },
    });
  }
  /** Lo último que dijo el informe de una derivada. */
  const ultimaDerivada = (r: RepositorioResumen, id: string) => informeDe(equipo?.ultimo_informe, r.id)?.derivadas?.find((x) => x.id === id);

  /** «Más…» de un repositorio: protección, y aparte (en rojo) lo que deja de proteger. */
  function masRepo(r: RepositorioResumen): AccionMenu[][] {
    const conCopias = !r.solo_lectura && copias.some((k) => k.repo === r.id);
    const ref = { id: r.id, nombre: r.nombre };
    const conVersiones = nVersiones(r, informeDe(equipo?.ultimo_informe, r.id)) > 0;
    // v1.22: en un almacén (solo añadir) la retención la aplica el almacén, desde la página del repositorio.
    const enAlm = almacenDe(r, destinoDe(destinos, r), actual.equipos);
    const paginaRet = `/c/${c}/equipos/${id}/repositorios/${encodeURIComponent(r.id)}?retencion=1`;
    // Lo frecuente (retención, verificación, prueba, espejo, derivadas) está a la vista (PasosRepo).
    const proteccion: AccionMenu[] = [
      ...(r.externa && !r.solo_lectura ? [{ texto: "Cambiar la copia derivada", onclick: () => abrirExterna(r) }] : []),
      // v1.41: con todo su historial, a otro destino (p. ej. el almacén de otro equipo).
      // Si ya se está moviendo (desde otra consola u otro navegador), aquí no se puede empezar otro.
      ...(!r.solo_lectura && puede.administrar(rol) && !moverBloqueado(r.id) ? [{ texto: "Mover a otro sitio…", onclick: () => (mover = r) }] : []),
    ];
    const peligro: AccionMenu[] = [
      // En un servidor de solo añadir, desde el equipo no se puede (403).
      ...(conVersiones && !r.solo_lectura && !r.solo_anadir && !enAlm
        ? [{ texto: "Aplicar retención (borra versiones)", peligro: true, onclick: () => abrir({ tipo: "aplicar_retencion", cuerpo: { repo: r.id }, descripcion: `Se borrarán de «${r.nombre}» las versiones que ya no entren en su retención.`, repo: ref }) }]
        : []),
      ...(r.externa ? [{ texto: "Quitar la copia derivada", peligro: true, onclick: () => quitarExterna(r) }] : []),
      ...(conCopias
        ? [{ texto: "Dejar de copiar", peligro: true, onclick: () => abrir({ tipo: "dejar_de_copiar", cuerpo: { repo: r.id }, descripcion: `${equipo!.nombre} dejará de copiar en «${r.nombre}». Lo ya guardado sigue en su destino.`, repo: ref }) }]
        : []),
      { texto: "Quitar el repositorio", peligro: true, onclick: () => quitarRepositorio(r) },
    ];
    return [proteccion, peligro];
  }

  /** «Mover a otro sitio…» de un repositorio. */
  let mover = $state<RepositorioResumen | null>(null);
  /** v1.47: ¿se está moviendo y no lo lleva este navegador? (Lo lleva otra consola u otro navegador: solo se ve.) */
  function moverBloqueado(repo: string): boolean {
    if (!equipo) return false;
    const m = moviendoDe(tareasDe(equipo.id), repo);
    return !!m && (!!m.otra_consola || !hayPlanMover(c, equipo.id, m.origen ?? repo));
  }
  /** «Ver los pasos» del movimiento de `r`, si lo lleva este navegador. */
  function seguirMover(r: RepositorioResumen): (() => void) | undefined {
    if (!equipo) return undefined;
    const m = moviendoDe(tareasDe(equipo.id), r.id);
    return m && !m.otra_consola && m.origen === r.id && hayPlanMover(c, equipo.id, r.id) ? () => (mover = r) : undefined;
  }

  /** Elegir una carpeta del equipo (sesión elegir_carpetas) para un campo «donde». */
  let elegirCarpeta = $state<((ruta: string) => void) | null>(null);
  /** Qué reglas tiene que cumplir la carpeta que se elige (la del espejo o la del Servidor de copias). */
  let validarEleccion = $state<((ruta: string) => string | null) | null>(null);
  /** La carpeta que ya estaba escrita (se ve marcada al abrir). */
  let inicialEleccion = $state("");

  // --- Copia externa (cambiar_copia_externa) ------------------------------
  // Cada día, a la hora fijada, el equipo copia el repositorio (restic copy)
  // a otro destino: uno que ya tenga o uno nuevo (p. ej. una carpeta del
  // segundo disco). Va con la contraseña del repositorio.
  const RET_EXT: Regla = { diarias: 7, semanales: 4, mensuales: 12, anuales: 2 };
  type TipoDestino = "local" | "rest" | "s3" | "b2" | "sftp";
  const extVacia = () => ({
    repo: "",
    destinoRepo: "",
    destino: "",
    idNuevo: "",
    nombre: "Disco 2",
    tipo: "local" as TipoDestino,
    donde: "",
    usuario: "",
    secreto: "",
    hora: "21:00",
    conRetencion: false,
    retencion: { ...RET_EXT },
    otraContrasena: false,
  });
  let ext = $state(extVacia());
  /** 14ii: la contraseña de «Otra contraseña para la copia derivada». */
  let extPw = $state(nuevaContrasena());
  /** v1.46 (agente con `externa_existente`): «Usar uno que ya existe», bloqueo de objetos y «Probar». */
  let extX = $state(externaExtraVacia());
  const extNueva = $derived(admiteExternaExistente(equipo));
  /** Destinos a los que puede ir la copia externa: cualquiera menos el del propio repositorio. */
  const destinosExt = $derived(destinos.filter((d) => d.id !== ext.destinoRepo));
  const cuerpoExterna = $derived({
    repo: ext.repo,
    ...(extNueva && extX.modo === "existente"
      ? cuerpoExistente(extX, ext.idNuevo)
      : {
          destino:
            ext.destino === "nuevo"
              ? {
                  id: ext.idNuevo,
                  nombre: ext.nombre.trim(),
                  tipo: ext.tipo,
                  donde: ext.donde.trim(),
                  ...(ext.tipo !== "local" && ext.usuario ? { usuario: ext.usuario } : {}),
                  ...(ext.tipo !== "local" && ext.secreto ? { secreto: ext.secreto } : {}),
                }
              : { id: ext.destino },
          ...(ext.otraContrasena && claveElegida(extPw) ? { contrasena_destino: claveElegida(extPw) } : {}),
        }),
    hora: ext.hora,
    ...(ext.conRetencion ? { retencion: reglaParaOrden(ext.retencion) } : {}),
    // Con un agente que lo entiende, siempre (0: sin bloqueo); si no, nada.
    ...(extNueva ? { bloqueo_dias: 0, ...cuerpoBloqueo(extX) } : {}),
  });
  const externaValida = $derived(
    (!ext.conRetencion || !errorRegla(ext.retencion, admitePlazos(equipo))) &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(ext.hora) &&
      (extNueva && extX.modo === "existente"
        ? existenteCompleto(extX)
        : !!ext.destino && (ext.destino !== "nuevo" || (!!ext.nombre.trim() && !!ext.donde.trim())) && (!ext.otraContrasena || !errorContrasena(extPw))) &&
      !errorBloqueo(extX),
  );
  /** Qué pasa con la retención allí (lo mismo que dirá el equipo al guardarla). */
  const efectoExterna = $derived(textoRetencionDestino(ext.conRetencion, extX.conBloqueo ? diasBloqueo(extX.bloqueoDias) : null));
  /** Dónde quedará el repositorio en un destino local: «donde» + separador + id del repositorio. */
  const rutaExterna = $derived(ext.donde.trim().replace(/[\\/]+$/, "") + (/windows/i.test(equipo?.so ?? "") ? "\\" : "/") + ext.repo);
  const idDestinoExterna = (r: RepositorioResumen) => (r.externa ? (r.externa.destino_id ?? destinos.find((d) => d.nombre === r.externa!.destino)?.id) : undefined);
  function abrirExterna(r: RepositorioResumen) {
    const propio = destinoDe(destinos, r)?.id ?? r.destino;
    const otros = destinos.filter((d) => d.id !== propio);
    ext = {
      ...extVacia(),
      repo: r.id,
      destinoRepo: propio,
      destino: idDestinoExterna(r) ?? (otros.length ? otros[0].id : "nuevo"),
      idNuevo: `externa-${crypto.randomUUID().slice(0, 8)}`,
      hora: r.externa?.hora ?? "21:00",
    };
    // El bloqueo que ya tiene (si lo tiene), para no quitarlo al cambiar la hora.
    extX = { ...externaExtraVacia(), conBloqueo: !!r.externa?.bloqueo_dias, bloqueoDias: r.externa?.bloqueo_dias ?? 30 };
    abrir({
      tipo: "cambiar_copia_externa",
      cuerpo: {},
      titulo: r.externa ? "Cambiar la copia derivada" : "Copia derivada",
      descripcion: admiteExternaExistente(equipo)
        ? `Cada día, a la hora que elijas, ${equipo!.nombre} copiará «${r.nombre}» a otro destino: a un repositorio nuevo (lo crea allí, en una carpeta con su id) o a uno que ya existe. Si algo le pasa al destino principal, queda esta.`
        : `Cada día, a la hora que elijas, ${equipo!.nombre} copiará «${r.nombre}» a otro destino (la primera vez crea allí el repositorio, en una carpeta con su id). Si algo le pasa al destino principal, queda esta.`,
      repo: { id: r.id, nombre: r.nombre },
      campos: "externa",
    });
  }
  /** «Quitar el repositorio» y, si su destino se queda sin uso, ofrecer quitarlo también (v1.56). */
  function quitarRepositorio(r: RepositorioResumen) {
    const vacio = destinoQueQuedaVacio(equipo!, r);
    // 15q: sin versiones (y un agente que lo comprueba), basta la clave de administración.
    const sinVersiones = r.versiones === 0 && !!equipo!.resumen?.admite?.includes("quitar_vacio");
    abrir({
      tipo: "quitar_repositorio",
      cuerpo: { repo: r.id, ...(vacio ? { quitar_destino: true } : {}), ...(sinVersiones ? { vacio: true } : {}) },
      descripcion: sinVersiones
        ? `«${r.nombre}» no tiene ninguna versión: basta la clave de administración. ${equipo!.nombre} comprueba que de verdad está vacío antes de olvidarlo (si no, te pedirá su contraseña).`
        : `${equipo!.nombre} dejará de copiar en «${r.nombre}» y lo olvidará. Lo guardado sigue en su destino.`,
      repo: { id: r.id, nombre: r.nombre },
      campos: vacio ? "quitarRepo" : undefined,
      destinoVacio: vacio ? { id: vacio.id, nombre: vacio.nombre, tipo: vacio.tipo } : undefined,
    });
  }
  /** v1.56: olvidar en el equipo un destino que ya no usa nada (nunca borra lo que hay en él). */
  function quitarDestino(d: { id: string; nombre: string; tipo: string }) {
    abrir({
      tipo: "quitar_destino",
      cuerpo: { destino: d.id },
      titulo: "Quitar este destino",
      descripcion:
        d.tipo === "local"
          ? `${equipo!.nombre} olvidará «${d.nombre}». No se borra nada de su carpeta: si aún tiene copias guardadas, te lo dirá y seguirán ahí.`
          : `${equipo!.nombre} olvidará «${d.nombre}» y sus credenciales. Lo guardado allí se queda.`,
      accion: "Quitar el destino",
    });
  }
  // 14nn: la misma orden que en la página del repositorio (lib/copiaExterna.ts).
  function quitarExterna(r: RepositorioResumen) {
    abrir(ordenQuitarExterna(r, destinos));
  }



  let guardandoNombre = $state(false);
  /** v1.56: el almacén de otra consola que sale en «Camino de sus copias» («Conectar también…»). */
  let fuera = $state<{ almacen: string; consolas: string[] } | null>(null);
  async function renombrar(e: SubmitEvent) {
    e.preventDefault();
    if (!equipo || !nuevoNombre.trim()) return;
    const nombre = nuevoNombre.trim();
    if (nombre === equipo.nombre) return void (renombrando = false);
    guardandoNombre = true;
    try {
      if (admiteDatosEquipo(equipo) && actual.cliente) {
        // v1.56: lo guarda el equipo y lo ven igual todas sus consolas (no solo esta).
        const r = await pedirAlEquipo(actual.cliente, equipo, "nombre_equipo", { nombre });
        avisar(r.hecha ? (variasConsolas(equipo) ? "Nombre cambiado en el equipo: lo verán igual todas sus consolas." : "Nombre cambiado.") : r.texto);
      } else {
        // Un agente anterior: como siempre, solo en esta consola.
        await api.renombrarEquipo(c, equipo.id, nombre);
        avisar(variasConsolas(equipo) ? "Nombre cambiado en esta consola (su agente aún no lo guarda para las demás)." : "Nombre cambiado.");
      }
      renombrando = false;
      await Promise.all([cargar(), cargarCliente(c, { silencioso: true })]);
    } catch (e) {
      fallo(e);
    } finally {
      guardandoNombre = false;
    }
  }

  /** Comprueba (o vuelve a comprobar) las llaves del equipo con la clave de administración y las fija aquí. */
  async function comprobarLlavesConClave(ev: SubmitEvent) {
    ev.preventDefault();
    if (!equipo || !actual.cliente) return;
    errorComprobar = "";
    comprobando = true;
    try {
      borrar(await kcfgComprobada(actual.cliente, equipo, claveComprobar, true));
      claveComprobar = "";
      comprobar = false;
      avisar("Llaves comprobadas: coinciden con las que se confirmaron al emparejar.");
      await cargar();
    } catch (err) {
      errorComprobar = err instanceof ErrorEtiqueta ? "No cuadran: o la clave no es correcta o las llaves no son las auténticas. No se ha fijado nada." : (err as Error).message;
    } finally {
      comprobando = false;
    }
  }

  let pidiendoAtencion = $state(false);
  async function atencion() {
    pidiendoAtencion = true;
    try {
      await api.pedirAtencion(c, id);
      avisar("Pedido: el equipo consultará cada 2 s durante 10 min.");
    } catch (e) {
      fallo(e);
    } finally {
      pidiendoAtencion = false;
    }
  }

  const tono = (estado?: string): Tono => (estado === "fallo" ? "bad" : estado === "aviso" ? "warn" : estado === "ok" ? "ok" : "neutral");
  const TEXTO_ESTADO: Record<string, string> = { ok: "Correcta", aviso: "Con avisos", fallo: "Fallida" };

  const cambiarTab = (t: string) => goto(`?tab=${t}`, { replaceState: true, noScroll: true, keepFocus: true });
</script>

<svelte:head><title>{equipo?.nombre ?? "Equipo"} · Resguardo Server</title></svelte:head>

<div class="page">
  <Migas items={[{ texto: "Equipos", href: `/c/${c}/equipos` }, { texto: equipo?.nombre ?? "Equipo" }]} />

  {#if error && !equipo}
    <div class="notice notice-danger"><p>{error}</p></div>
  {:else if !equipo || !salud}
    <Esqueleto forma="ficha" n={4} etiqueta="Cargando el equipo…" />
  {:else}
    <header class="page-head">
      <span class="page-icon"><Icono size={22} /></span>
      <div class="page-head-text">
        {#if renombrando}
          <form class="renombrar" onsubmit={renombrar}>
            <!-- svelte-ignore a11y_autofocus -->
            <input class="input" bind:value={nuevoNombre} aria-label="Nombre del equipo" aria-describedby="renombrar-alcance" maxlength={80} autofocus disabled={guardandoNombre} />
            <button class="icon-btn" aria-label="Guardar" disabled={guardandoNombre}>{#if guardandoNombre}<LoaderCircle size={16} class="spin" />{:else}<Check size={16} />{/if}</button>
            <button type="button" class="icon-btn" aria-label="Cancelar" onclick={() => (renombrando = false)}><X size={16} /></button>
          </form>
          {#if alcanceDatos(equipo)}<p class="alcance faint" id="renombrar-alcance">{alcanceDatos(equipo)}{#if cambiadoDesde(equipo.resumen?.datos_equipo?.nombre)}{" "}{cambiadoDesde(equipo.resumen?.datos_equipo?.nombre)}.{/if}</p>{/if}
        {:else}
          <div class="page-title-line">
            <h1 class="page-title">{equipo.nombre}</h1>
            <EstadoEquipo cliente={c} {equipo} ahora={reloj.ahora} />
            {#if puede.administrar(rol)}
              <button
                class="icon-btn"
                aria-label="Cambiar el nombre"
                use:tip={"Cambiar el nombre"}
                onclick={() => {
                  nuevoNombre = equipo!.nombre;
                  renombrando = true;
                }}><Pencil size={14} /></button
              >
            {/if}
          </div>
        {/if}
        <p class="sub">
          <span class="junto">{sistemaDe(equipo)} · agente <span class="pastilla mono">{equipo.version_agente}</span></span>
          <!-- La actualización automática (docs/actualizaciones.md): solo si hay algo que contar. -->
          {#if actualizacionEq && !["al_dia", "sin_datos"].includes(actualizacionEq.clave)}
            <a class="junto enlace-version" href="/c/{c}/ajustes/versiones" use:tip={actualizacionEq.detalle ?? actualizacionEq.texto}><Chip pequeno tono={actualizacionEq.tono} texto={actualizacionEq.texto} /></a>
          {/if}
          {#if equipo.rol === "almacenamiento"}<span class="junto">· Guarda copias <Ayuda id="guarda-copias" /></span>{/if}
          <!-- 15ii: sin conexión no es un fallo hasta pasar su margen. -->
          {#if equipo.resumen?.movil?.sale_oficina}<span class="junto" use:tip={`Sin conexión no cuenta como fallo hasta pasar ${equipo.resumen.movil.margen_dias ?? 7} días sin copia`}>· Sale de la oficina</span>{/if}
          <span class="junto">·
            {#if equipo.conectado}<span class="conn"><span class="dot" style="--tone: var(--ok)"></span>Conectado</span><Ayuda id="conectado" />{:else if dejada}dejó esta consola <Tiempo iso={dejada.cuando} />{:else}visto <Tiempo iso={equipo.ultimo_contacto} />{/if}</span
          >
        </p>
        {#if equipo.etiquetas?.length || puede.ordenar(rol)}
          <div class="etiquetas-eq">
            {#each equipo.etiquetas ?? [] as t (t)}<a class="et-enlace" href="/c/{c}/equipos?et={encodeURIComponent(t)}" use:tip={`Ver los equipos con «${t}»`}><EtiquetaChip nombre={t} /></a>{/each}
            {#if puede.ordenar(rol)}<button class="link mini-et" onclick={() => (editarEtiquetas = true)}><Tag size={12} />{equipo.etiquetas?.length ? "Cambiar etiquetas" : "Añadir etiquetas"}</button>{/if}
          </div>
        {/if}
        <!-- Plan 0.8.0, D1: su sede (cuenta en la regla 3-2-1-1-0). -->
        {#if actual.organizacion.sedes.length}
          {@const eqId = equipo.id}
          <div class="sede-eq">
            <ElegirSede
              id="sede-equipo"
              asignada={actual.organizacion.equipos[eqId] ?? null}
              sinAsignar={`Sin asignar: la principal (${sedePorDefecto(actual.organizacion)?.nombre ?? "—"})`}
              guardar={(s) => ponerSedeEquipos(c, [eqId], s)}
            />
          </div>
        {/if}
      </div>
      {#if puede.ordenar(rol)}
        <div class="page-actions">
          {#if pausado}
            <button class="btn" onclick={() => abrir({ tipo: "reanudar", cuerpo: { repo: "" }, descripcion: "Las copias automáticas vuelven a su horario a partir de ahora.", accion: "Reanudar", campos: "repo" })}><CirclePlay size={16} />Reanudar</button>
          {/if}
          {#if copias.length > 1}
            <MenuAcciones
              texto="Copiar ahora"
              primario
              etiqueta="Elegir qué copia hacer ahora"
              grupos={[
                copias.map((k) => ({
                  texto: k.nombre,
                  onclick: () => (copiarK = { repo: k.repo, id: k.id, nombre: k.nombre }),
                })),
              ]}
            />
          {:else if copias.length === 1}
            <button
              class="btn btn-primary"
              use:tip={`Hace ahora la copia «${copias[0].nombre}»`}
              onclick={() =>
                abrir({
                  tipo: "copiar_ahora",
                  cuerpo: { repo: copias[0].repo, copia: copias[0].id },
                  descripcion: `Se hará ahora la copia «${copias[0].nombre}», sin esperar a su hora. No borra nada.`,
                  accion: "Copiar ahora",
                })}><Play size={16} />Copiar ahora</button
            >
          {/if}
        </div>
      {/if}
    </header>
    {#if trasladado}
      <div class="notice notice-info trasladado"><Info size={16} /><p>{equipo.nombre} se trasladó a otro servidor y ya no recibe órdenes desde aquí. Se conserva su historial.</p></div>
    {/if}
    <!-- C1 (plan 0.8.2, 15uu): lo dijo el equipo, firmado, al dejar esta consola. -->
    {#if dejada}
      <div class="notice notice-warn trasladado">
        <Unlink size={16} />
        <p>
          {equipo.nombre} dejó esta consola desde el propio equipo el {fechaLarga(dejada.cuando)}, con la cuenta «{dejada.cuenta}».
          {dejada.todas || !dejada.siguen?.length ? "Sigue copiando, sin consola." : `Sigue copiando y lo gestiona${dejada.siguen.length > 1 ? "n" : ""} ${dejada.siguen.map((x) => `«${x}»`).join(", ")}.`}
          Ya no recibe órdenes desde aquí; se conserva su historial. Para volver a gestionarlo, vincúlalo otra vez (con «Añadir equipo» o, desde otra consola, «Conectar también…»).
        </p>
      </div>
    {/if}
    <Observaciones tipo="equipo" objeto={equipo.id} />
    {#if actual.cliente}<RutasPendientes cliente={actual.cliente} equipos={actual.equipos} {equipo} puede={puede.administrar(rol)} />{/if}

    {#if otrasConsolas.length && !trasladado}
      <section class="consolas-eq" aria-label="Otras consolas">
        <span class="ico"><Monitor size={16} /></span>
        <div class="txt">
          <p class="titulo">También lo gestiona{otrasConsolas.length > 1 ? "n" : ""}:</p>
          <ul>
            {#each otrasConsolas as x (x.id)}
              <li>
                <span><strong>{nombreConsola(x)}</strong> <span class="faint">· identidad <code>{huellaCorta(x.identidad)}</code> · {x.ultimo_contacto ? `último contacto ${relativo(x.ultimo_contacto, reloj.ahora)}` : "aún sin contacto"}</span></span>
                {#if puede.administrar(rol)}
                  <button
                    class="btn btn-sm btn-ghost"
                    onclick={() =>
                      abrir({
                        tipo: "quitar_consola",
                        cuerpo: { identidad: x.identidad },
                        titulo: `Quitar ${x.nombre}`,
                        descripcion: `${equipo!.nombre} dejará de conectarse a ${x.nombre} (${x.url}, identidad ${huellaCorta(x.identidad)}): desde allí ya no se podrá gestionar. Esta consola y las demás siguen igual, y el equipo sigue copiando.`,
                        accion: "Quitar la consola",
                      })}>Quitar</button
                  >
                {/if}
              </li>
            {/each}
          </ul>
          {#if equipo.resumen?.admite?.includes("dejar_en_equipo")}
            <p class="faint cambio">También se puede dejar una consola en el propio equipo: ventana de Resguardo → Ajustes → Consolas, con la clave de administración. La consola que se deja lo ve y lo avisa.</p>
          {/if}
          {#if cambioDeOtra}
            <p class="faint cambio">Cambiado desde otra consola {relativo(cambioDeOtra.cuando, reloj.ahora)}: «{nombreOrden(cambioDeOtra.tipo)}», desde {nombreConsola(cambioDeOtra.consola)}.</p>
          {/if}
        </div>
      </section>
    {/if}
    {#if !trasladado && actual.cliente}<AvisoConsolas cliente={actual.cliente} equipos={actual.equipos} {equipo} ahora={reloj.ahora} />{/if}
    {#if !trasladado && actual.cliente && puede.administrar(rol)}<SustituyeA cliente={actual.cliente} equipos={actual.equipos} {equipo} />{/if}
    {#if !trasladado && puede.administrar(rol)}
      <!-- v1.52: la plantilla de sus etiquetas, para un equipo aún sin copias (nunca se aplica sola). -->
      {#each plantillasPropuestas(equipo, actual.etiquetas) as pp (pp.plantilla)}
        <div class="notice notice-info">
          <LayoutTemplate size={16} />
          <p>
            {pp.etiquetas.length === 1 ? `La etiqueta «${pp.etiquetas[0]}» tiene` : `Las etiquetas ${pp.etiquetas.map((t) => `«${t}»`).join(" y ")} tienen`} una plantilla para los equipos nuevos y {equipo.nombre} aún no tiene copias.
            <a class="notice-action" href="/c/{c}/equipos/{equipo.id}/copias?plantilla={encodeURIComponent(pp.plantilla)}">Usarla (pide la clave)</a>
          </p>
        </div>
      {/each}
    {/if}

    {#if llaves === "cambiada"}
      <AlertaLlaves {equipo} cliente={c} />
    {/if}

    {#if !equipo.confirmado && !trasladado}
      <!-- Sin confirmar: qué falta y qué hacer (confirmar o quitar); si es un duplicado, lo dice. -->
      <div class="notice notice-info sin-confirmar"><div><SinConfirmar cliente={c} {equipo} /></div></div>
    {:else if salud.tono !== "ok"}
      <div class="notice {salud.tono === 'bad' ? 'notice-danger' : salud.tono === 'warn' ? 'notice-warn' : 'notice-info'}"><p>{salud.detalle}</p></div>
    {/if}
    {#if pistaAv}
      <div class="notice notice-warn"><TriangleAlert size={16} /><p>{equipo.nombre} dejó de responder justo después de una copia correcta (terminó {aLas(pistaAv, reloj.ahora)}). Si nadie lo apagó, puede que el antivirus haya puesto Resguardo Agente en cuarentena. <a href="/ayuda#si-antivirus">Qué mirar</a>.</p></div>
    {/if}

    <nav class="pestanas" aria-label="Secciones del equipo">
      {#each [["resumen", "Resumen"], ["ordenes", "Órdenes"], ["informes", "Informes"], ["detalles", "Detalles"]] as [t, txt] (t)}
        <button class:on={tab === t} aria-current={tab === t ? "page" : undefined} onclick={() => cambiarTab(t)}>{txt}{#if t === "ordenes" && ordenes.some((o) => o.estado === "pendiente")}<span class="punto" aria-hidden="true"></span><span class="sr-only"> (con pendientes)</span>{/if}</button>
      {/each}
    </nav>

    {#if tab === "resumen"}
      {#if copias.length || repos.length}
        <div class="stats">
          <div class="stat">
            <span class="stat-label">Última copia</span>
            <span class="stat-value">{ultimaDeTodas ? relativo(ultimaDeTodas, reloj.ahora) : "Todavía no"}</span>
            <span class="stat-sub">{ultimaDeTodas ? fechaLarga(ultimaDeTodas) : "sin copias todavía"}</span>
          </div>
          <div class="stat">
            <span class="stat-label">Próxima</span>
            <span class="stat-value">{proximaDeTodas ? relativo(proximaDeTodas, reloj.ahora) : "—"}</span>
            <span class="stat-sub">{pausado ? "en pausa" : proximaDeTodas ? cuandoFrase(proximaDeTodas, reloj.ahora) : "nada programado"}</span>
          </div>
          <div class="stat">
            <span class="stat-label">Protegido</span>
            <span class="stat-value">{protegidoEquipo ? bytes(protegidoEquipo) : "—"}</span>
            <span class="stat-sub" use:tip={espacioEquipo && fraseEnDisco(espacioEquipo) ? `${fraseEnDisco(espacioEquipo)}.${espacioEquipo.leido ? ` Medido ${relativo(espacioEquipo.leido, reloj.ahora)}.` : ""}` : undefined}>{#if espacioEquipo?.enDisco != null}ocupan {bytes(espacioEquipo.enDisco)} en disco con su historial{:else}en {plural(repos.length, "repositorio", "repositorios")}{/if}</span>
          </div>
          <div class="stat">
            <span class="stat-label">Versiones en 24 h</span>
            <span class="stat-value">{numero(recientesEquipo.versiones)}</span>
            <span class="stat-sub">{recientesEquipo.fallos ? plural(recientesEquipo.fallos, "copia fallida", "copias fallidas") : "sin copias fallidas"}</span>
          </div>
        </div>
      {/if}

      <!-- 14p: lo largo que no es de una copia ni de un repositorio (la actualización del agente, los espejos, la retención del almacén), en vivo. -->
      <EnMarcha equipo={equipo.id} tipos={["actualizacion", "espejo", ...(equipo.resumen?.guarda_copias?.activo ? (["retencion"] as const) : [])]} marco />

      <section>
        <div class="section-head">
          <h2>Copias <span class="count">· {copias.length}</span></h2>
          {#if puede.administrar(rol)}<a class="btn btn-primary" href="/c/{c}/equipos/{equipo.id}/copias"><Pencil size={16} />Añadir o cambiar copias</a>{/if}
        </div>
        {#each pendCopias as p (p.orden.id)}<div class="en-camino"><PendienteItem {p} /></div>{/each}
        {#if copias.length}
          <div class="card p-0 lista">
            {#each copias as k (k.id)}
              {@const vuelta = ultimaVuelta(k, equipo.ultimo_informe)}
              {@const est = estadoCopia(k, vuelta, pausado, reloj.ahora, equipo.resumen?.movil)}
              {@const prox = proximaDe(k, equipo.ultimo_informe, reloj.ahora)}
              {@const rk = repos.find((r) => r.id === k.repo)}
              <div class="fila">
                <span class="fila-texto">
                  <a class="fila-titulo enlace-copia" href="/c/{c}/equipos/{equipo.id}/copias/{encodeURIComponent(k.id)}" use:tip={`Ver el detalle de «${k.nombre}»`}>{k.nombre}<ContadorNotas tipo="copia" objeto={objetoDe(equipo.id, k.id)} /><ChevronRight size={14} /></a>
                  <span class="fila-sub">{#if k.tras}Después de «{copias.find((x) => x.id === k.tras)?.nombre ?? k.tras}»{#if typeof k.horario === "object" && (k.horario?.horas?.length || k.horario?.reglas?.length)}{" y "}{horarioEnFrase(k.horario).toLowerCase()}{/if}{:else}{horarioEnFrase(k.horario)}{/if}{k.carpetas !== undefined ? ` · ${plural(k.carpetas, "carpeta", "carpetas")}` : ""} → {rk?.nombre ?? k.repo}</span>
                  {#if rk}<span class="fila-sub"><SeGuardaEn pequeno lugar={lugarRepo(rk, equipo, actual.equipos)} riesgo={!!riesgoMismoEquipo(rk, equipo, actual.equipos)} /></span>{/if}
                  {#if vuelta?.resultado === "fallo" && vuelta.mensaje}<span class="fila-sub msg-fallo"><ErrorCopia mensaje={vuelta.mensaje} detalle={vuelta.detalle} /></span>{/if}
                  <!-- 14uu: si el equipo arrancó poco antes del fallo, se dice (suele explicarlo). -->
                  {#if vuelta?.resultado === "fallo" && reinicioAntes(datosBasicos(equipo), vuelta.cuando)}<span class="fila-sub reinicio"><Power size={12} />{reinicioAntes(datosBasicos(equipo), vuelta.cuando)}</span>{/if}
                  <EnMarcha equipo={equipo.id} copia={k.id} />
                  {#each agruparResultados(equipo.ultimo_informe?.datos.copias?.find((x) => x.id === k.id)?.ganchos ?? []) as g, gi (gi)}
                    <span class="fila-sub gancho-res">
                      <Chip pequeno tono={g.estado === "ok" ? "ok" : g.estado === "aviso" ? "warn" : "bad"} texto={NOMBRE_GANCHO[g.tipo] ?? g.tipo} />
                      {#if g.mensaje}<span class:msg-fallo={g.estado === "fallo"}>{g.mensaje}</span>{/if}
                    </span>
                  {/each}
                  {#if informeDe(equipo.ultimo_informe, k.repo)}
                    <span class="mini-copia"><DiasCuadros dias={diasCopia(informeDe(equipo.ultimo_informe, k.repo), k.id, 14, reloj.ahora)} tamano="mini" etiqueta="«{k.nombre}» en los últimos 14 días" /></span>
                  {/if}
                </span>
                <span class="fila-meta solo-ancho">
                  {#if vuelta}Última <Tiempo iso={vuelta.cuando} />{:else}Sin copias todavía{/if}
                  {#if prox && k.activa !== false && !pausado && Date.parse(prox) > reloj.ahora}<br />Próxima <Tiempo iso={prox} />{/if}
                </span>
                <Chip tono={est.tono} texto={est.texto} />
                {#if puede.administrar(rol)}
                  <button class="icon-btn" use:tip={"Cambiar el nombre"} aria-label="Cambiar el nombre de «{k.nombre}»" onclick={() => (renombrarCopia = { tipo: "copia", id: k.id, nombre: k.nombre })}><Pencil size={15} /></button>
                {/if}
                {#if puede.ordenar(rol)}
                  <button
                    class="icon-btn"
                    use:tip={"Copiar ahora"}
                    aria-label="Copiar ahora «{k.nombre}»"
                    onclick={() => (copiarK = { repo: k.repo, id: k.id, nombre: k.nombre })}
                    ><Play size={15} /></button
                  >
                {/if}
              </div>
            {/each}
          </div>
        {:else if !pendCopias.length}
          <div class="card">
            <Vacio icono={FolderSync} titulo="Este equipo aún no copia nada" texto="Elige qué carpetas copiar, dónde y cuándo.">
              {#if puede.administrar(rol)}<a class="btn btn-primary" href="/c/{c}/equipos/{equipo.id}/copias?nueva=1"><Plus size={16} />Crear la primera copia</a>{/if}
            </Vacio>
          </div>
        {/if}
      </section>


      <!-- El camino de sus datos (y, si guarda copias, lo de los demás que guarda). -->
      <MapaProteccion equipos={actual.equipos} informes={{ ...(ultimos.cliente === c ? ultimos.porEquipo : {}), [equipo.id]: equipo.ultimo_informe ?? null }} cliente={c} ahora={reloj.ahora} equipo={equipo.id} titulo="Camino de sus copias" alConectarFuera={(n) => (fuera = n.fuera ?? null)} />

      {#if repos.length || pendRepos.length}
        <section>
          <div class="section-head">
            <h2>Repositorios <span class="count">· {repos.length}{#if reposDerivados.length}{` y ${reposDerivados.length} ${reposDerivados.length === 1 ? "derivado" : "derivados"}`}{/if}</span></h2>
            <!-- 15gg: a la vista (antes, escondido dentro de «Nuevo repositorio»). -->
            {#if puede.administrar(rol) && equipo.confirmado && equipo.modo !== "trasladado"}<button class="btn btn-sm" onclick={() => (adoptar = {})}><FolderInput size={14} />Usar uno que ya existe</button>{/if}
          </div>
          {#each pendRepos as p (p.orden.id)}<div class="en-camino"><PendienteItem {p} /></div>{/each}
          <div class="rejilla repos">
            {#each repos as r (r.id)}
              {@const inf = informeDe(equipo.ultimo_informe, r.id)}
              {@const prot = saludCompleta(inf, { extra: comprobacionLugar(r, equipo, actual.equipos), rc: reglasRepo.get(r.id) ?? null, retencionAlmacen: reglaEfectiva(r, destinoDe(equipo.resumen?.destinos, r), actual.equipos)?.quien ?? null, ahora: reloj.ahora })}
              {@const ej = ultimaEjecucion(inf)}
              {@const riesgo = riesgoMismoEquipo(r, equipo, actual.equipos)}
              <article class="card repo">
                <a class="repo-cab enlace" href="/c/{c}/equipos/{equipo.id}/repositorios/{encodeURIComponent(r.id)}" use:tip={`Ver el detalle de «${r.nombre}»`}>
                  <span class="card-icon on"><Database size={18} /></span>
                  <div class="repo-nombre">
                    <h3>{r.nombre} <ContadorNotas tipo="repositorio" objeto={objetoDe(equipo.id, r.id)} />{#if r.solo_lectura} <span class="badge badge-sm tone-neutral" use:tip={"Importado de otro equipo: se puede explorar y restaurar, pero ninguna copia escribe en él."}>Solo lectura</span>{/if}</h3>
                    <p class="donde"><SeGuardaEn pequeno lugar={lugarRepo(r, equipo, actual.equipos)} riesgo={!!riesgo} /></p>
                  </div>
                  {#if ej}<Chip pequeno tono={tonoResultado(ej)} texto={ej.resultado === "ok" ? "Al día" : textoResultado(ej)} />{/if}
                  <ChevronRight size={16} />
                </a>
                <!-- C1: el camino del repositorio (espejos y copias derivadas), con el estado de cada uno. -->
                {#if caminoRepo.get(r.id)?.length}<div class="camino-repo"><span class="faint et-camino">Después</span><CaminoCopia eslabones={caminoRepo.get(r.id) ?? []} ahora={reloj.ahora} forma="lineas" etiqueta="Después de «{r.nombre}»" copiaEn /></div>{/if}
                {#if nVersiones(r, inf)}
                  <div class="fact-boxes">
                    <div><span class="faint">Versiones</span><strong class="num">{numero(nVersiones(r, inf))}</strong></div>
                    <div><span class="faint">Tamaño</span><strong class="num">{bytes(bytesRepo(r, inf))}</strong></div>
                    <div><span class="faint">Última versión</span><span><Tiempo iso={ultimaVersion(r, inf)} nada="todavía no" /></span></div>
                    <div>
                      <span class="faint">Protección</span>
                      {#if prot}<a class="prot" href="/c/{c}/equipos/{equipo.id}/repositorios/{encodeURIComponent(r.id)}#proteccion"><AnilloProteccion proteccion={prot} tamano={16} /><span class="num">{prot.puntuacion} de {prot.total}</span></a>
                      {:else}<span><Tiempo iso={r.verificado} nada="sin datos" /></span>{/if}
                    </div>
                  </div>
                  {#if inf}
                    <div class="mini">
                      <DiasCuadros dias={dias(inf, 14, reloj.ahora)} tamano="mini" etiqueta="Resultado de las copias en los últimos 14 días" />
                      <span class="faint">14 días</span>
                    </div>
                  {/if}
                {:else}
                  <p class="sin-versiones"><Clock size={14} />{sinVersiones(r)}</p>
                {/if}
                <MoviendoseAviso equipo={equipo.id} repo={r.id} onseguir={seguirMover(r)} />
                <EnMarcha equipo={equipo.id} repo={r.id} tipos={["verificar", "verificar_externa", "copia_externa", "prueba_restauracion", "historial", "retencion", "restauracion"]} sinMover />
                {#if riesgo}<AvisoMismoEquipo compacto {riesgo} onmover={puede.administrar(rol) && !moverBloqueado(r.id) ? () => (mover = r) : undefined} hrefExterna={puede.ordenar(rol) && copias.some((k) => k.repo === r.id) ? `/c/${c}/equipos/${equipo.id}?externa=${encodeURIComponent(r.id)}` : undefined} />{/if}
                {#if r.retencion}<p class="faint retencion">Guarda {r.retencion} <Ayuda id="retencion" /></p>{/if}
                {#if r.externa}<p class="externa"><CloudUpload size={14} /><a class="link-suave" href={hrefDerivada(c, equipo.id, r.id, "externa")}>Copia derivada a «{r.externa.destino ?? "un destino que ya no está"}»</a> cada día a las {r.externa.hora}{#each detallesExterna(r.externa) as d (d)}{" · "}{d}{/each} <Ayuda id="copia-externa" /></p>
                  {@const raro = problemaDestinoPaso(equipo, r.externa.destino_id, r.externa.destino)}
                  {#if raro}<p class="paso-raro" role="note"><TriangleAlert size={13} /><span class="txt"><strong>Copia derivada:</strong> {TEXTO_PROBLEMA_PASO[raro]}</span>{#if puede.ordenar(rol)}<button class="btn btn-sm" onclick={() => quitarExterna(r)}>Quitar la copia derivada</button>{/if}</p>{/if}
                  <!-- 14nn: su destino ya no existe: quitarla o volver a crearla desde cero. -->
                  {#if inf?.externa?.motivo === "destino_ausente"}<p class="paso-raro" role="note"><TriangleAlert size={13} /><span class="txt"><strong>Copia derivada:</strong> {textoDestinoAusente(inf.externa)}</span>{#if puede.ordenar(rol)}<button class="btn btn-sm" onclick={() => quitarExterna(r)}>Quitar esta copia</button>{#if !r.solo_lectura}<button class="btn btn-sm" onclick={() => abrirExterna(r)}>Volver a crearla desde cero</button>{/if}{/if}</p>{/if}
                {/if}
                {#each r.derivadas ?? [] as dv (dv.id)}
                  {@const ult = ultimaDerivada(r, dv.id)}
                  <div class="externa derivada">
                    <CloudUpload size={14} />
                    <span>
                      <!-- 15g: su página propia (versiones, retención, dónde está…). -->
                      <a class="link-suave" href={hrefDerivada(c, equipo.id, r.id, dv.id)}>Copia derivada a «{dv.destino ?? "otro destino"}»</a> · {cuandoEnFrase(dv.cuando).toLowerCase()}{#if filtroEnFrase(dv.filtro)}{" · "}solo las versiones {filtroEnFrase(dv.filtro)}{/if}{#each detallesExterna(dv) as d (d)}{" · "}{d}{/each}
                      {#if dv.activa === false}<span class="faint">{" · "}sin copias activas en el repositorio: no se hace</span>{/if}
                      {#if problemaDestinoPaso(equipo, dv.destino_id, dv.destino)}{@const raro = problemaDestinoPaso(equipo, dv.destino_id, dv.destino)!}<span class="paso-raro en-linea" role="note"><TriangleAlert size={13} /><span class="txt">{TEXTO_PROBLEMA_PASO[raro]}</span>{#if puede.ordenar(rol)}<button class="btn btn-sm" onclick={() => quitarDerivada(r, dv)}>Quitar la copia derivada</button>{/if}</span>{/if}
                      {#if ult?.resultado}{" · "}<Chip pequeno tono={ult.resultado === "fallo" ? "bad" : "ok"} texto={ult.resultado === "fallo" ? (ult.pausada ? "En pausa" : "Falló") : "Hecha"} />{/if}
                      <!-- 14nn: su destino ya no existe: quitarla o volver a crearla desde cero. -->
                      {#if ult?.motivo === "destino_ausente"}<span class="paso-raro en-linea" role="note"><TriangleAlert size={13} /><span class="txt">{textoDestinoAusente(ult)}</span>{#if puede.ordenar(rol)}<button class="btn btn-sm" onclick={() => quitarDerivada(r, dv)}>Quitar esta copia</button><button class="btn btn-sm" onclick={() => (derivadaPara = { repo: r, derivada: dv })}>Volver a crearla desde cero</button>{/if}</span>{/if}
                    </span>
                    {#if puede.ordenar(rol)}
                      <MenuAcciones
                        etiqueta="Copia derivada a «{dv.destino ?? ""}»"
                        grupos={[
                          [
                            { texto: "Cambiar", onclick: () => (derivadaPara = { repo: r, derivada: dv }) },
                            { texto: "Subir ahora", onclick: () => abrir({ tipo: "subir_ahora", cuerpo: { repo: r.id, derivada: dv.id }, descripcion: `Se subirán ahora las versiones nuevas de «${r.nombre}» a «${dv.destino ?? "su destino"}».`, accion: "Subir ahora" }) },
                          ],
                          [{ texto: "Quitar la copia derivada", peligro: true, onclick: () => quitarDerivada(r, dv) }],
                        ]}
                      />
                    {/if}
                  </div>
                {/each}
                {#if puede.ordenar(rol)}
                  <div class="acciones">
                    {#if nVersiones(r, inf) || r.solo_lectura}<a class="btn btn-sm btn-primary" href="/c/{c}/recuperar?equipo={equipo.id}&repo={r.id}"><History size={14} />Restaurar</a>{/if}
                    {#if actual.cliente}<PasosRepo cliente={actual.cliente} {equipo} repo={r} equipos={actual.equipos} administra={puede.administrar(rol)} ordena={puede.ordenar(rol)} alCambiar={() => void cargar()} />{/if}
                    <MenuAcciones etiqueta="Más acciones de «{r.nombre}»" grupos={masRepo(r)} />
                  </div>
                {/if}
              </article>
            {/each}
            <!-- C1 (14kk): cada copia derivada como repositorio propio, enlazado con su origen. -->
            {#each reposDerivados as d (d.r.id + "|" + d.id)}
              {@const x = eslabonDerivada(d.r.id, d.id)}
              <article class="card repo repo-derivado">
                <div class="repo-cab">
                  <span class="card-icon"><Database size={18} /></span>
                  <div class="repo-nombre">
                    <h3>{#if d.nombre}{d.nombre}{:else}{d.r.nombre} <span class="faint">en</span> {#if d.destinoId}<a class="link-suave" href={hrefDestino(c, d.destinoId)}>{d.destino}</a>{:else}{d.destino}{/if}{/if}{#if d.id !== "externa" && puede.administrar(rol) && admiteNombreCopia}<button class="icon-btn icon-btn-sm lapiz" aria-label="Cambiar el nombre de esta copia derivada" use:tip={"Cambiar el nombre"} onclick={() => (renombrarCopia = { tipo: "derivada", repo: d.r.id, id: d.id, nombre: d.nombre ?? `${d.r.nombre} (copia derivada)` })}><Pencil size={14} /></button>{/if}</h3>
                    {#if d.nombre}<p class="donde faint">En {#if d.destinoId}<a class="link-suave" href={hrefDestino(c, d.destinoId)}>{d.destino}</a>{:else}{d.destino}{/if}</p>{/if}
                    <p class="donde faint">Copia derivada de <a class="link-suave" href="/c/{c}/equipos/{equipo.id}/repositorios/{encodeURIComponent(d.r.id)}">«{d.r.nombre}»</a>: sus versiones, en otro repositorio <Ayuda id="copia-derivada" /></p>
                  </div>
                  {#if x}<Chip pequeno tono={x.tono} texto={x.estado} girando={x.vivo} />{/if}
                </div>
                {#if x}<p class="faint der-estado">{x.cuando || x.vivo ? textoEslabon(x, reloj.ahora).replace(/^./, (l) => l.toUpperCase()) : "Todavía no ha subido nada."}</p>{/if}
              </article>
            {/each}
          </div>
        </section>
      {/if}

      {#if repos.length}
        <HistorialVersiones
          fuentes={fuentesHistorial}
          {copias}
          equipo
          historial={historia.entradas}
          ultimas={equipo.ultimo_informe?.datos.copias ?? []}
          enlace={(r, v, todo) => `/c/${c}/recuperar?${new URLSearchParams({ equipo: equipo!.id, repo: r, version: v.id, ...(todo ? { todo: "1" } : {}) })}`}
          ahora={reloj.ahora}
          puedeRestaurar={puede.ordenar(rol)}
          vacio="Cada vez que se haga una copia se guardará aquí una versión que podrás explorar y restaurar."
          alAbrir={(v, r, f) => ((repoCajon = r), abrirVersion(v.id, f))}
          alAbrirVuelta={(h, r) => ((repoCajon = r), abrirVuelta(h))}
          elegida={sel.version}
          dia={sel.dia}
          alDia={elegirDia}
          fechas={sel.desde && sel.hasta ? { desde: sel.desde, hasta: sel.hasta } : null}
          alFechas={elegirFechas}
          hayMas={historia.hayMas}
          cargandoMas={historia.cargando}
          alCargarMas={historia.cargarMas}
          cliente={actual.cliente}
          delEquipo={equipo}
        />
      {/if}

      {#if destinos.length || pendDestinos.length}
        <section>
          <div class="section-head"><h2>Destinos <span class="count">· {destinosAgrupados.length}</span></h2></div>
          {#each pendDestinos as p (p.orden.id)}<div class="en-camino"><PendienteItem {p} /></div>{/each}
          <div class="card p-0 lista">
            <!-- 15dd: un almacén sale una vez, aunque también llegue a él un «Servidor de copias» (repositorios adoptados). -->
            {#each destinosAgrupados as gr (gr.clave)}
              {@render filaDestino(gr.principal, gr)}
              {#each gr.otros as d (d.id)}{@render filaDestino(d, null)}{/each}
            {/each}
          </div>
        </section>
      {/if}

      {#snippet filaDestino(d: DestinoResumen, gr: GrupoDestino | null)}
        {@const adoptado = adoptadoAqui(d)}
        <div class="fila" class:dentro-almacen={!gr}>
          <span class="fila-texto">
            <span class="fila-titulo">{#if gr?.zona}<a class="link-suave" href={hrefDestino(c, claveZona(gr.zona.almacen.id, gr.zona.id))}>{d.nombre}</a>{:else}{d.nombre}{/if} <ContadorNotas tipo="destino" objeto={d.id} />{#if adoptado} <span class="badge badge-sm tone-neutral" use:tip={TEXTO_ADOPTADO}>Adoptado</span>{/if}</span>
            {#if !gr}<span class="fila-sub">Por la dirección del servidor: es el mismo almacén{#if nReposEn(d.id)}{" · "}{plural(nReposEn(d.id), "repositorio adoptado", "repositorios adoptados")}{/if}</span>{/if}
            <span class="fila-sub">{#if gr?.zona}{gr.zona.principal ? "Almacén" : "Otra zona del almacén"} {gr.zona.almacen.nombre}{gr.zona.nombre ? ` · ${gr.zona.nombre}` : ""}{:else}{TIPO_DESTINO[d.tipo] ?? d.tipo}{/if}{#if d.donde}{" · "}<span class="pastilla mono">{d.donde}</span>{/if}{d.inmutable ? " · inmutable" : ""}</span>
            {#if gr?.otros.length}<span class="fila-sub">{gr.otros.length === 1 ? "Debajo, otro acceso a este mismo almacén" : `Debajo, ${gr.otros.length} accesos más a este mismo almacén`}: {adoptado || gr.otros.some(adoptadoAqui) ? "los repositorios adoptados llegan por la dirección del servidor, no por el usuario de cada equipo" : "el mismo servidor"}.</span>{/if}
            {#if !usosDestino(equipo!, d.id).length}<span class="fila-sub sin-uso">Sin repositorios ni copias que lo usen{#if d.tipo === "local"}{" · "}lo que haya en su carpeta se queda{/if}</span>{/if}
          </span>
          <button class="btn btn-sm btn-ghost" onclick={() => (notasDestino = { id: d.id, nombre: d.nombre })}>Notas</button>
          {#if puede.administrar(rol) && destinoQuitable(equipo!, d.id)}
            <button class="btn btn-sm btn-ghost quitar-dest" onclick={() => quitarDestino(d)}><Trash2 size={13} />Quitar este destino</button>
          {/if}
          {#if puede.administrar(rol) && d.tipo !== "local"}
            <button
              class="btn btn-sm btn-ghost"
              onclick={() =>
                abrir({
                  tipo: "cambiar_destino",
                  cuerpo: { destino: d.id, donde: "", usuario: "", secreto: "", ca_pem: "" },
                  titulo: "Cambiar las credenciales del destino",
                  descripcion: `Nuevos datos para «${d.nombre}». El equipo comprueba que cada repositorio se abre con ellos antes de guardarlos; si alguno no, no cambia nada. Deja en blanco lo que no cambie.`,
                  campos: "destino",
                })}>Cambiar credenciales</button
            >
          {/if}
        </div>
      {/snippet}

      {#if equipo.resumen?.guarda_copias?.activo}
        {@const g = equipo.resumen.guarda_copias}
        <section class="card p" id="guarda">
          <div class="repo-cab">
            <span class="card-icon on"><Server size={18} /></span>
            <div>
              <h3>Guarda copias <Ayuda id="guarda-copias" /></h3>
              <p class="faint">Puerto <span class="pastilla mono">{g.puerto}</span> · {g.solo_red_local ? "solo redes internas" : "abierto a otras sedes"} · {plural(g.usuarios ?? 0, "equipo copia aquí", "equipos copian aquí")}</p>
            </div>
          </div>
          {#each pendGuarda as p (p.orden.id)}<div class="en-camino dentro"><PendienteItem {p} /></div>{/each}
          <!-- Tarea 7b: las zonas (otros discos que sirve, cada uno con su puerto). -->
          {#if actual.cliente}<ZonasAlmacen cliente={actual.cliente} {equipo} equipos={actual.equipos} administra={puede.administrar(rol)} alCambiar={() => void cargar()} />{/if}
          <!-- 15h: «Ordenar nombres de carpeta», como aviso suave y con lo que costaría. -->
          {#if ordenables.length && puede.administrar(rol)}<AvisoOrdenar items={ordenables} onordenar={(id) => ((ordenarEquipo = id), (ordenarCarpetas = true))} />{/if}
          <!-- 15s: tres secciones, cada una con su título y sus acciones en la cabecera. -->
          <div class="sub-alm" role="group" aria-labelledby="t-alm-espejos">
            <div class="sub-cab">
              <h4 id="t-alm-espejos"><HardDrive size={15} />Espejos{#if conTrabajos && trabajosAlmacen.length}<span class="count">· {trabajosAlmacen.length}</span>{/if} <Ayuda id="espejo" /></h4>
              <div class="sub-acc">
                {#if conTrabajos}
                  {#if puede.administrar(rol)}<a class="btn btn-sm" href={hrefEspejos(c, equipo.id, { quien: "almacen" })}><Plus size={14} />Añadir un espejo</a>{/if}
                  <a class="btn btn-sm btn-ghost" href={hrefEspejos(c, equipo.id)}>Ver todos</a>
                {:else if puede.administrar(rol)}
                  <button class="btn btn-sm" onclick={() => abrirEspejo()}><Plus size={14} />{g.espejo ? "Añadir destino del espejo" : "Espejo de lo que guarda"}</button>
                {/if}
              </div>
            </div>
            {#if conTrabajos}
              <div class="espejo">
              {#if trabajosAlmacen.length}
                <ul class="destinos-espejo">
                  {#each trabajosAlmacen as t (t.id)}
                    {@const e = estadoTrabajo(t)}
                    <li>
                      <span class="ic-d">{#if t.adonde.tipo === "nube"}<Cloud size={14} />{:else}<HardDrive size={14} />{/if}</span>
                      <span class="d-texto">
                        <a class="link" href={hrefEspejos(c, equipo.id, undefined, t.id)}><strong>{t.nombre}</strong></a>
                        <span class="faint">{textoCuandoTrabajo(t, (x) => trabajosAlmacen.find((y) => y.id === x)?.nombre ?? x)} · {textoRetencionTrabajo(t)}{#if t.ultima}{" · "}<Tiempo iso={t.ultima} />{/if}</span>
                        {#if e === "error" && t.resultado}<span class="msg-fallo"><ErrorCopia mensaje={sinPrefijo(t.resultado)} /> <a href="/ayuda#si-espejo">Qué hacer</a></span>{/if}
                        {#if t.freno_aviso}<span class="msg-fallo">Freno: {t.freno_aviso}</span>{/if}
                      </span>
                      <Chip pequeno tono={e === "error" ? "bad" : e === "aviso" ? "warn" : e === "ok" ? "ok" : e === "pausado" ? "paused" : "neutral"} texto={e === "error" ? "Falló" : e === "aviso" ? "Por confirmar" : e === "ok" ? "Hecho" : e === "pausado" ? "Pausado" : "Todavía no"} />
                    </li>
                  {/each}
                </ul>
              {/if}
                {#if !trabajosAlmacen.length}<p class="faint vacio-sub">Ninguno todavía: un espejo copia lo que guarda a otro disco o a una nube, sin contraseñas.</p>{/if}
              </div>
            {:else if g.espejo}
            <div class="espejo">
              <p class="externa">
                <HardDrive size={14} /><span>{flexible ? "Espejo de lo que guarda" : `Espejo cada noche a las ${g.espejo.hora}`}{#if g.espejo.limite_kib}{" · "}subida limitada a {velocidadEnFrase(g.espejo.limite_kib)}{/if}{#if g.espejo.ultima}{" · "}la última subida <Tiempo iso={g.espejo.ultima} />{/if}</span>
                <Ayuda id="espejo" />
              </p>
              {#if g.espejo.destinos?.length}
                <ul class="destinos-espejo">
                  {#each g.espejo.destinos as d (d.tipo + (d.nube ?? "") + (d.carpeta ?? "") + (d.zona ?? ""))}
                    {@const paso = pasoDeEspejo(d, equipo, actual.equipos)}
                    <li>
                      <span class="ic-d">{#if d.tipo === "nube"}<Cloud size={14} />{:else}<HardDrive size={14} />{/if}</span>
                      <span class="d-texto">
                        <strong>{d.tipo === "nube" ? d.nube : d.tipo === "zona" ? nombreZonaAqui(d.carpeta) : d.carpeta}</strong>
                        <span class="faint">{d.tipo === "nube" ? `${nombreTipoNube(nubes.find((n) => n.nombre === d.nube)?.tipo ?? "")} · en la carpeta ${d.carpeta}` : d.tipo === "zona" ? "Otra zona de este almacén" : etiquetaCarpeta(d.carpeta)}{#if d.zona}{" · desde "}{nombreZonaAqui(d.zona)}{/if}{#if d.ultima}{" · "}<Tiempo iso={d.ultima} />{/if}</span>
                        <!-- Tarea 7e: un destino de un solo repositorio es un paso de la cadena de su copia (no se mueve nada). -->
                        {#if paso}<span class="faint">Paso de la cadena de «{paso.repo.nombre}» en <a href="/c/{c}/equipos/{paso.equipo.id}">{paso.equipo.nombre}</a></span>{/if}
                        {#if flexible}<span class="faint">{cuandoEspejo(d, g.espejo.hora)}{#if d.proxima}{" · la próxima "}<Tiempo iso={d.proxima} />{/if}</span>
                          <span class="faint">{textoRepos(d, nombreRepoAlmacen)}{#if textoVerificacion(d)}{" · "}{textoVerificacion(d)}{/if}</span>
                          <span class="faint">{textoRetencion(d)}{#if d.por_borrar?.archivos}{" · "}{plural(d.por_borrar.archivos, "archivo espera", "archivos esperan")} para borrarse ({bytes(d.por_borrar.bytes)}){#if d.por_borrar.primero}, el primero el {diaLegible(d.por_borrar.primero)}{/if}{/if}</span>
                          {#if d.freno && puede.administrar(rol)}<span class="freno"><button class="btn btn-sm" onclick={() => confirmarFreno(d)}>Confirmar lo que falta…</button></span>{/if}{/if}
                        {#if resultadoConError(d.resultado)}<span class="msg-fallo"><ErrorCopia mensaje={sinPrefijo(d.resultado ?? "")} /> <a href="/ayuda#{d.tipo === 'nube' && /permis|token|auth|401|403|expir|revoc/i.test(d.resultado ?? '') ? 'si-token' : 'si-espejo'}">Qué hacer</a></span>{/if}
                      </span>
                      {#if d.resultado}<Chip pequeno tono={resultadoConError(d.resultado) ? "bad" : "ok"} texto={resultadoConError(d.resultado) ? "Falló" : "Hecho"} />{:else}<Chip pequeno tono="neutral" texto="Todavía no" />{/if}
                      {#if puede.administrar(rol)}
                        {#if flexible && d.tipo !== "zona"}<button class="btn btn-sm btn-ghost" onclick={() => abrirEspejo(d.tipo === "nube" ? "nube" : "carpeta", d)}>Cambiar</button>{/if}
                        <button class="icon-btn" use:tip={"Quitar este destino"} aria-label="Quitar este destino del espejo" onclick={() => quitarDestinoEspejo(destinoParaOrden(d))}><Trash2 size={14} /></button>
                      {/if}
                    </li>
                  {/each}
                </ul>
              {#if flexible && nuevosEspejo.length}
                <div class="notice notice-info nuevos-espejo">
                  <p>{nuevosEspejo.length === 1 ? "Hay un repositorio nuevo" : `Hay ${nuevosEspejo.length} repositorios nuevos`} ({nuevosEspejo.map(nombreRepoAlmacen).join(", ")}) que no {nuevosEspejo.length === 1 ? "entra" : "entran"} en {conSeleccion.length === 1 ? "un destino del espejo con selección" : `${conSeleccion.length} destinos del espejo con selección`}. Los de «todos» ya {nuevosEspejo.length === 1 ? "lo copian" : "los copian"}.</p>
                  {#if puede.administrar(rol)}
                    <div class="acciones-nuevos">
                      <button class="btn btn-sm btn-primary" onclick={() => preguntarNuevos(true)}>Añadir{nuevosEspejo.length === 1 ? "lo" : "los"}</button>
                      <button class="btn btn-sm btn-ghost" onclick={() => preguntarNuevos(false)}>Dejar{nuevosEspejo.length === 1 ? "lo" : "los"} fuera</button>
                    </div>
                  {/if}
                </div>
              {/if}
              {:else if g.espejo.resultado}
                <p class="faint pequeno-e">{#if resultadoConError(g.espejo.resultado)}<span class="msg-fallo"><ErrorCopia mensaje={sinPrefijo(g.espejo.resultado ?? "")} /></span>{:else}{g.espejo.resultado}{/if}</p>
              {/if}
            </div>
            {:else}
              <p class="faint vacio-sub">Ninguno todavía: un espejo copia lo que guarda a otro disco o a una nube, sin contraseñas.</p>
            {/if}
          </div>
          <div class="sub-alm" role="group" aria-labelledby="t-alm-ret">
            <div class="sub-cab">
              <h4 id="t-alm-ret"><History size={15} />Retención en el almacén <Ayuda id="retencion-almacen" /></h4>
            </div>
            <p class="faint nota-sub">La aplica el almacén en local: los equipos no pueden borrar aquí.</p>
            {#if retAlmacen && !retAlmacen.admite}
              <p class="faint vacio-sub">Este almacén tiene un agente anterior: no aplica retención en local. Actualízalo para poder ponerla.</p>
            {:else if retAlmacen}
              <RetencionesDelAlmacen cliente={c} con={retAlmacen.con} sin={retAlmacen.sin} administra={puede.administrar(rol)} />
            {/if}
          </div>
          <div class="sub-alm" role="group" aria-labelledby="t-alm-nubes">
            <div class="sub-cab">
              <h4 id="t-alm-nubes"><Cloud size={15} />Nubes conectadas{#if nubesVistas.length}<span class="count">· {nubesVistas.length}</span>{/if}</h4>
              <div class="sub-acc">
                {#if puede.administrar(rol)}<button class="btn btn-sm" onclick={() => (admiteMasDestinos(equipo) ? (conectarDestino = true) : (conectarNube = true))}><Plus size={14} />Conectar una nube</button>{/if}
                {#if nubesVistas.length}<a class="btn btn-sm btn-ghost" href={hrefNubes(c, equipo.id)}>Ver todas</a>{/if}
              </div>
            </div>
            {#each pendNubes as p (p.orden.id)}<div class="en-camino dentro"><PendienteItem {p} /></div>{/each}
            {#if nubesVistas.length}
              <NubesConectadas cliente={c} equipo={equipo.id} nubes={nubesVistas} administra={puede.administrar(rol)} ondesconectar={quitarNube} />
              {#if !admiteRevocar(equipo)}<p class="faint nota-sub">Actualiza el agente de {equipo.nombre} para que, al desconectar, anule también el permiso en Dropbox.</p>{/if}
            {:else}
              <p class="faint vacio-sub">Ninguna: conecta Dropbox, Backblaze B2, S3, SFTP, una carpeta de red o WebDAV para usarla como destino de un espejo.</p>
            {/if}
            {#each porAnular as n (n.nombre)}
              <div class="notice notice-warn nube-por-anular"><p><strong>«{n.nombre}»</strong>: credenciales borradas de este equipo; no se pudo anular el permiso en {n.tipo === "dropbox" ? "Dropbox" : "el proveedor"} todavía: se reintentará{#if n.hasta}{" "}hasta el {fechaLarga(n.hasta)}{/if}.</p></div>
            {/each}
          </div>
          <!-- 15gg: los repositorios de su disco que no son de ningún equipo, y «Dar a un equipo». -->
          {#if actual.cliente}
            <div class="sub-alm" role="group" aria-labelledby="t-alm-sueltos">
              <div class="sub-cab">
                <h4 id="t-alm-sueltos"><FolderInput size={15} />Repositorios sueltos{#if sueltosDe(equipo).length}<span class="count">· {sueltosDe(equipo).length}</span>{/if}</h4>
              </div>
              <RepositoriosSueltos cliente={actual.cliente} almacen={equipo} equipos={actual.equipos} administra={puede.administrar(rol)} ahora={reloj.ahora} />
            </div>
          {/if}
          {#if puede.administrar(rol)}
            <div class="acciones"><MenuAcciones etiqueta="Más acciones de «Guarda copias»" grupos={masAlmacen(!!g.espejo)} /></div>
          {/if}
        </section>
      {:else if puede.administrar(rol)}
        <section class="card p">
          <div class="repo-cab">
            <span class="card-icon"><Server size={18} /></span>
            <div>
              <h3>Este equipo puede guardar copias <Ayuda id="guarda-copias" /></h3>
              <p class="faint">Convierte este equipo en un almacén de copias para los demás equipos de su red (en modo solo añadir): cada uno con su usuario y sin poder borrar lo ya copiado. La consola (Resguardo Server) no guarda copias: solo coordina. <a class="link" href="/ayuda#consola-y-almacen">¿Qué diferencia hay?</a></p>
            </div>
          </div>
          {#each pendGuarda as p (p.orden.id)}<div class="en-camino dentro"><PendienteItem {p} /></div>{/each}
          {#if !pendGuarda.some((p) => !terminada(p.orden))}<div class="acciones"><button class="btn btn-sm" onclick={abrirGuardar}><Server size={14} />Este equipo guarda copias</button></div>{/if}
        </section>
      {/if}

      {#if admiteEspejoEquipo(equipo) && (trabajosPropios.length || (puede.administrar(rol) && opcionesRepos(equipo, "equipo", []).length))}
        <!-- Plan 0.7.26 (bloque 4): espejos que hace el propio equipo con los repositorios de sus discos. -->
        <section class="card p" aria-labelledby="t-espejos-eq">
          <h3 class="section-title" id="t-espejos-eq">Espejos de este equipo</h3>
          {#if trabajosPropios.length}
            <ul class="destinos-espejo">
              {#each trabajosPropios as t (t.id)}
                {@const e = estadoTrabajo(t)}
                <li>
                  <span class="ic-d">{#if t.adonde.tipo === "nube"}<Cloud size={14} />{:else}<HardDrive size={14} />{/if}</span>
                  <span class="d-texto">
                    <a class="link" href={hrefEspejos(c, equipo.id, undefined, t.id)}><strong>{t.nombre}</strong></a>
                    <span class="faint">{textoCuandoTrabajo(t, (x) => trabajosPropios.find((y) => y.id === x)?.nombre ?? x)} · {textoRetencionTrabajo(t)}{#if t.ultima}{" · "}<Tiempo iso={t.ultima} />{/if}</span>
                    {#if e === "error" && t.resultado}<span class="msg-fallo"><ErrorCopia mensaje={sinPrefijo(t.resultado)} /></span>{/if}
                  </span>
                  <Chip pequeno tono={e === "error" ? "bad" : e === "aviso" ? "warn" : e === "ok" ? "ok" : e === "pausado" ? "paused" : "neutral"} texto={e === "error" ? "Falló" : e === "aviso" ? "Por confirmar" : e === "ok" ? "Hecho" : e === "pausado" ? "Pausado" : "Todavía no"} />
                </li>
              {/each}
            </ul>
          {:else}
            <p class="faint">Copia los repositorios de sus discos a otro disco o a una nube conectada aquí, sin almacén ni contraseñas.</p>
          {/if}
          <div class="acciones">
            <a class="btn btn-sm" href={hrefEspejos(c, equipo.id)}><HardDrive size={14} />Espejos</a>
            {#if puede.administrar(rol)}<a class="btn btn-sm btn-ghost" href={hrefEspejos(c, equipo.id, { quien: "equipo" })}><Plus size={14} />Añadir un espejo</a>{/if}
          </div>
        </section>
      {/if}

      {#if !equipo.resumen?.guarda_copias?.activo && (nubesEquipo.length || porAnular.length || pendNubes.length)}
        <!-- Plan 0.7.26 (1.1): en cualquier equipo, no solo en los almacenes (en un almacén, en su ficha: 15s). -->
        <section class="card p" aria-labelledby="t-nubes">
          <div class="sub-cab"><h3 class="section-title" id="t-nubes">Nubes conectadas</h3>{#if nubesVistas.length}<div class="sub-acc"><a class="btn btn-sm btn-ghost" href={hrefNubes(c, equipo.id)}>Ver todas</a></div>{/if}</div>
          {#each pendNubes as p (p.orden.id)}<div class="en-camino dentro"><PendienteItem {p} /></div>{/each}
          {#if nubesVistas.length}
            <NubesConectadas cliente={c} equipo={equipo.id} nubes={nubesVistas} administra={puede.administrar(rol)} ondesconectar={quitarNube} />
            {#if !admiteRevocar(equipo)}
              <p class="faint nota-almacen">Actualiza el agente de {equipo.nombre} para que, al desconectar, anule también el permiso en Dropbox.</p>
            {/if}
          {/if}
          {#each porAnular as n (n.nombre)}
            <div class="notice notice-warn nube-por-anular">
              <p>
                <strong>«{n.nombre}»</strong>: credenciales borradas de este equipo; no se pudo anular el permiso en {n.tipo === "dropbox" ? "Dropbox" : "el proveedor"} todavía: se reintentará{#if n.hasta}{" "}hasta el {fechaLarga(n.hasta)}{/if}.
              </p>
            </div>
          {/each}
        </section>
      {/if}

      <!-- 14uu (plan 0.8.0, D3): sistema exacto, procesador, memoria, discos, modelo y último arranque. -->
      <DatosDelEquipo {equipo} ahora={reloj.ahora} />

      <!-- C6 (bloque 5 de la 0.7.26): lo menos usado, plegado cuando el equipo ya copia (abierto en uno nuevo, que lo necesita). -->
      {@const hayMas = !!equipo.resumen?.escritorio || (propioPosible && puede.administrar(rol)) || (puede.administrar(rol) && equipo.confirmado && equipo.modo !== "trasladado") || (!!almacenes.length && puede.administrar(rol))}
      {#if hayMas}
      <details class="menos-usado" open={!repos.length}>
        <summary>Más opciones<span class="faint">Nuevo repositorio, copiar en otro equipo y la ventana del agente</span></summary>
        <div class="menos-usado-cuerpo">
      {#if equipo.resumen?.escritorio}
        {@const esc = equipo.resumen.escritorio}
        <section class="card p" aria-labelledby="t-en-equipo">
          <h3 class="section-title" id="t-en-equipo">En el equipo</h3>
          <p class="faint nota-almacen">
            Ventana: {({ off: "sin ventana", siempre_disponible: "desde el icono", al_trabajar: "se abre sola al trabajar" } as const)[esc.ventana]} · Avisos:
            {({ off: "ninguno", errores: "al fallar y al recuperarse", todo: "todos (empezar, terminar, fallar)" } as const)[esc.avisos]}
            {#if equipo.resumen.escritorio_cambiado_en_equipo}<br />Cambiado en el equipo {relativo(equipo.resumen.escritorio_cambiado_en_equipo)}.{/if}
          </p>
          {#if puede.administrar(rol)}<div class="acciones"><a class="btn btn-sm" href={`/c/${c}/equipos/${equipo.id}/copias#escritorio`}>Cambiar</a></div>{/if}
        </section>
      {/if}

      {#if propioPosible && puede.administrar(rol)}
        <section class="card p">
          <h3 class="section-title">Copiar en este mismo almacén <Ayuda id="almacen-propio" /></h3>
          <p class="faint nota-almacen">{TEXTO_ALMACEN_PROPIO}</p>
          <div class="acciones"><button class="btn btn-sm" onclick={() => (copiarEn = equipo)}><Server size={14} />Copiar en este mismo almacén</button></div>
        </section>
      {/if}

      {#if puede.administrar(rol) && equipo.confirmado && equipo.modo !== "trasladado"}
        <!-- Tarea 4a: un repositorio nuevo en cualquier destino (también directamente en una nube), con este equipo ya elegido. -->
        <section class="card p">
          <h3 class="section-title">Nuevo repositorio</h3>
          <p class="faint nota-almacen">En un almacén de la oficina, en una nube (Dropbox…) o en un disco. Si la nube aún no está conectada en {equipo.nombre}, se conecta desde ahí mismo.</p>
          <div class="acciones">
            <button class="btn btn-sm" onclick={() => (repoNuevo = true)}><Database size={14} />Nuevo repositorio…</button>
            <button class="btn btn-sm" onclick={() => (adoptar = {})}><FolderInput size={14} />Usar uno que ya existe…</button>
          </div>
        </section>
      {/if}

      {#if almacenes.length && puede.administrar(rol)}
        <section class="card p">
          <h3 class="section-title">Copiar en un equipo de la oficina</h3>
          <p class="faint nota-almacen">Rápido para restaurar y sin tocar el router. Lo recomendado: además, una copia derivada en la nube.</p>
          <div class="acciones">
            {#each almacenes as a (a.id)}<button class="btn btn-sm" onclick={() => (copiarEn = a)}><Server size={14} />Copiar en «{a.nombre}»</button>{/each}
          </div>
        </section>
      {/if}
        </div>
      </details>
      {/if}
      <Comentarios tipo="equipo" objeto={equipo.id} />
    {:else if tab === "ordenes"}
      <section>
        {#if ordenes.length}
          <div class="card p-0"><ListaOrdenes {ordenes} equipos={[equipo]} alCambiar={cargar} /></div>
        {:else}
          <div class="card"><Vacio icono={BellRing} titulo="Todavía no hay órdenes" texto="Aquí verás cada orden que se envíe a este equipo y su respuesta firmada." /></div>
        {/if}
      </section>
    {:else if tab === "informes"}
      <section>
        {#if errorInformes && !informes}
          <ErrorCarga que="los informes" error={errorInformes} reintentar={cargarInformes} />
        {:else if !informes}
          <Cargando />
        {:else if !informes.length}
          <div class="card"><Vacio icono={FileBarChart} titulo="Todavía no hay informes" texto="Cada vez que {equipo.nombre} termine una copia, su informe saldrá aquí." /></div>
        {:else}
          <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
          <div class="card p-0 desplazable" tabindex="0" role="region" aria-label="Informes recibidos (se desliza a los lados)">
            <table class="tabla">
              <caption class="sr-only">Informes recibidos de {equipo.nombre}</caption>
              <thead><tr><th scope="col">Recibido</th><th scope="col">Copias</th><th scope="col" class="der">Datos nuevos</th><th scope="col" class="der">Archivos</th><th scope="col">Resultado</th></tr></thead>
              <tbody>
                {#each informes as inf (inf.recibido)}
                  {@const cs = inf.datos.copias ?? []}
                  {@const peor = cs.some((x) => x.estado === "fallo") ? "fallo" : cs.some((x) => x.estado === "aviso") ? "aviso" : "ok"}
                  <tr>
                    <td><time datetime={inf.recibido} use:tip={fechaLarga(inf.recibido)}>{fechaLarga(inf.recibido)}</time></td>
                    <td>{cs.map((x) => x.nombre ?? x.id).join(", ") || "—"}</td>
                    <td class="num der">{bytes(cs.reduce((n, x) => n + (x.bytes ?? 0), 0))}</td>
                    <td class="num der">{numero(cs.reduce((n, x) => n + (x.archivos ?? 0), 0))}</td>
                    <td>
                      <Chip pequeno tono={tono(peor)} texto={TEXTO_ESTADO[peor]} />
                      {#each cs.filter((x) => x.mensaje) as x (x.id)}<div class="msg faint"><ErrorCopia mensaje={x.mensaje} /></div>{/each}
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
          <p class="faint nota">Los informes no llevan rutas ni nombres de archivos: solo cifras y estados.</p>
        {/if}
      </section>
    {:else}
      <section class="card p detalles">
        <dl>
          <div><dt>Identificador</dt><dd><Copiable texto={equipo.id} que="el identificador" /></dd></div>
          <div><dt>Modo</dt><dd>{equipo.modo === "gestionado" ? (otrasConsolas.length ? `Gestionado desde este servidor y ${plural(otrasConsolas.length, "consola más", "consolas más")}` : "Gestionado desde este servidor") : equipo.modo === "trasladado" ? "Trasladado a otro servidor" : dejada ? "Dejó esta consola desde el propio equipo" : "Local (sin servidor)"}</dd></div>
          <div><dt>Papel</dt><dd>{equipo.rol === "almacenamiento" ? "Guarda copias" : "Agente"}</dd></div>
          <div><dt>Siguiente orden</dt><dd class="num">N.º {equipo.siguiente_seq} <Ayuda id="seq" /></dd></div>
          <div><dt>Llave para recibir (X25519)</dt><dd class="llave"><Copiable texto={equipo.box_pub} que="la llave" /></dd></div>
          <div><dt>Llave para firmar (Ed25519)</dt><dd class="llave"><Copiable texto={equipo.sign_pub} que="la llave" /></dd></div>
          <div>
            <dt>En este navegador</dt>
            <dd>
              {#if llaves === "fijada"}<span class="badge badge-sm tone-ok"><ShieldCheck size={11} />Llaves comprobadas</span> <span class="faint">el {fechaLarga(fijadaFecha)}</span>
              {:else if llaves === "cambiada"}<Chip pequeno tono="bad" texto="Las llaves cambiaron" />
              {:else}<Chip pequeno tono="neutral" texto="Llaves aún sin comprobar" />{/if}
              {#if puede.ordenar(rol)}<button class="link" onclick={() => (comprobar = true)}>{llaves === "fijada" ? "Volver a comprobar" : "Comprobar con la clave de administración"}</button>{/if}
            </dd>
          </div>
          <div><dt>Etiqueta <Ayuda id="etiqueta" /></dt><dd>{#if equipo.etiqueta}<span class="llave"><Copiable texto={equipo.etiqueta} que="la etiqueta" /></span>{:else}<span class="faint">Sin confirmar</span>{/if}</dd></div>
        </dl>
        <div class="acciones">
          <BotonCargando class="btn btn-sm" cargando={pidiendoAtencion} onclick={atencion}><BellRing size={14} />Que consulte ahora</BotonCargando>
          <button
            class="btn btn-sm"
            onclick={async () => {
              if (await alPortapapeles(equipo!.id)) avisar("Identificador copiado.");
            }}><Copy size={14} />Copiar identificador</button
          >
          {#if puede.ordenar(rol)}
            <button class="btn btn-sm" onclick={() => abrir({ tipo: "desbloquear", cuerpo: { repo: "" }, descripcion: "Quita los bloqueos antiguos de los repositorios (de copias que se cortaron). Es seguro: no borra datos.", accion: "Quitar bloqueos", campos: "repo" })}>Quitar bloqueos antiguos</button>
          {/if}
        </div>
      </section>

      {#if puede.ordenar(rol)}
        <section class="card p peligro">
          <h2 class="section-title">Pausar, desvincular o dar de baja</h2>
          <p class="faint">Piden la clave de administración. Lo que puede dejar de proteger espera {actual.cliente?.espera_min_horas} h y se puede cancelar.</p>
          <div class="acciones">
            {#if !pausado}
              <button class="btn btn-sm" onclick={() => abrir({ tipo: "pausar", cuerpo: { repo: "", horas: 24 }, descripcion: "Las copias automáticas se detienen el tiempo que elijas. «Copiar ahora» sigue funcionando.", campos: "pausar" })}><CirclePause size={14} />Pausar las copias</button>
            {/if}
            {#if puede.administrar(rol)}
              {#if otrasConsolas.length}
                <!-- v1.36: con otras consolas, desvincular solo quita esta (las demás siguen). -->
                <button
                  class="btn btn-sm"
                  onclick={() =>
                    abrir({
                      tipo: "desvincular",
                      cuerpo: { modo: "seguir_local" },
                      titulo: "Dejar de gestionar este equipo",
                      descripcion: `Esta consola dejará de gestionar ${equipo!.nombre}. Lo seguirá${otrasConsolas.length > 1 ? "n" : ""} gestionando ${otrasConsolas.map(nombreConsola).join(", ")}, y el equipo sigue copiando igual.`,
                      accion: "Dejar de gestionar",
                    })}><Unlink size={14} />Dejar de gestionar desde aquí</button
                >
              {:else}
                <button class="btn btn-sm" onclick={() => abrir({ tipo: "desvincular", cuerpo: { modo: "seguir_local" }, descripcion: "El equipo dejará de obedecer a este servidor.", campos: "desvincular" })}><Unlink size={14} />Desvincular</button>
              {/if}
              <button class="btn btn-sm btn-danger" onclick={() => abrir({ tipo: "baja_equipo", cuerpo: {}, descripcion: `${equipo!.nombre} dejará de copiar y se quitará de este cliente. Lo ya copiado se conserva en sus destinos.` })}>Dar de baja</button>
            {/if}
          </div>
        </section>
      {/if}
    {/if}
  {/if}
</div>

{#if copiarK && equipo && actual.cliente}
  <CopiarAhora cliente={actual.cliente} {equipo} repo={copiarK.repo} copia={copiarK.id} nombre={copiarK.nombre} onclose={() => ((copiarK = null), void cargar())} />
{/if}
{#if renombrarCopia && equipo && actual.cliente}
  <RenombrarCopia cliente={actual.cliente} {equipo} que={renombrarCopia} alCambiar={() => void cargar()} onclose={() => (renombrarCopia = null)} />
{/if}
{#if dialogo && equipo && actual.cliente}
  {#key dialogo}
  <OrdenDialog
    cliente={actual.cliente}
    {equipo}
    tipo={dialogo.tipo}
    cuerpo={dialogo.campos === "externa" ? cuerpoExterna : dialogo.campos === "espejo" ? cuerpoEspejo : dialogo.campos === "retencion" ? { repo: dialogo.cuerpo.repo, ...reglaParaOrden(reg) } : dialogo.cuerpo}
    titulo={dialogo.titulo}
    descripcion={dialogo.descripcion}
    repo={dialogo.repo}
    accion={dialogo.accion}
    campos={dialogo.campos ? camposOrden : undefined}
    valido={dialogo.campos === "quitar" ? !!String(dialogo.cuerpo.quitar ?? "").trim() : dialogo.campos === "guardar" ? !!String(dialogo.cuerpo.carpeta ?? "").trim() && !errorGuardar : dialogo.campos === "externa" ? externaValida : dialogo.campos === "espejo" ? espejoValido : dialogo.campos === "retencion" ? !errorRegla(reg, admitePlazos(equipo)) : true}
    probar={dialogo.campos === "externa" && extNueva ? { cuerpo: { solo_probar: true }, texto: "Probar" } : null}
    onclose={() => {
      dialogo = null;
      ext.secreto = "";
      olvidarContrasena(extPw);
      extX.existente.secreto = extX.existente.contrasena = "";
      // Lo que haya cambiado el equipo (p. ej. el espejo) se ve al cerrar.
      void cargar();
    }}
    alEnviar={() => void cargar()}
    alTerminar={() => void cargar()}
  />
  {/key}
{/if}

{#if fuera && actual.cliente}<AlmacenEnOtraConsola cliente={actual.cliente} almacen={fuera.almacen} consolas={fuera.consolas} onclose={() => (fuera = null)} />{/if}

{#if editarEtiquetas && equipo}
  <EditorEtiquetas {equipo} onclose={() => (editarEtiquetas = false)} alGuardar={(e) => equipo && (equipo.etiquetas = e.etiquetas)} />
{/if}

{#if conectarNube && equipo && actual.cliente}
  <ConectarNube cliente={actual.cliente} {equipo} onclose={() => ((conectarNube = false), void cargar())} />
{/if}
{#if ordenarCarpetas && equipo && actual.cliente}
  <OrdenarCarpetas cliente={actual.cliente} almacen={equipo} equipos={actual.equipos} equipoInicial={ordenarEquipo} onclose={() => ((ordenarCarpetas = false), (ordenarEquipo = undefined))} />
{/if}

{#if desdeEspejo && equipo && actual.cliente}
  <RestaurarDesdeEspejo cliente={actual.cliente} almacen={equipo} equipos={actual.equipos} nombre={nombreRepoAlmacen} onclose={() => (desdeEspejo = false)} />
{/if}
{#if conectarDestino && equipo && actual.cliente}
  <ConectarDestino cliente={actual.cliente} {equipo} onclose={() => ((conectarDestino = false), void cargar())} />
{/if}

{#if elegirCarpeta && equipo && actual.cliente}
  <ElegirCarpetas
    cliente={actual.cliente}
    {equipo}
    unica
    validar={validarEleccion ?? undefined}
    iniciales={inicialEleccion ? [inicialEleccion] : []}
    onclose={() => ((elegirCarpeta = null), (validarEleccion = null))}
    alElegir={(rutas) => {
      elegirCarpeta?.(rutas[0] ?? "");
      elegirCarpeta = null;
    }}
  />
{/if}

{#if pasoEspejoPara && equipo && actual.cliente}
  <PasoEspejo
    cliente={actual.cliente}
    {equipo}
    repo={pasoEspejoPara}
    equipos={actual.equipos}
    destinoInicial={page.url.searchParams.get("destino")}
    onclose={() => {
      pasoEspejoPara = null;
      void cargar();
      void cargarCliente(c, { silencioso: true });
    }}
  />
{/if}

{#if derivadaPara && equipo && actual.cliente}
  {#key derivadaPara}
    <CopiaDerivada
      cliente={actual.cliente}
      {equipo}
      repo={derivadaPara.repo}
      derivada={derivadaPara.derivada}
      destinoInicial={derivadaPara.derivada ? null : page.url.searchParams.get("destino")}
      onclose={() => {
        derivadaPara = null;
        void cargar();
      }}
    />
  {/key}
{/if}

{#if adoptar && equipo && actual.cliente}
  <AdoptarRepositorio cliente={actual.cliente} equipos={actual.equipos.map((x) => (x.id === equipo!.id ? equipo! : x))} equipoInicial={equipo.id} dondeInicial={adoptar.donde} rutaInicial={adoptar.ruta} onclose={() => ((adoptar = null), void cargar())} />
{/if}
{#if repoNuevo && equipo && actual.cliente}
  <NuevoRepositorio
    cliente={actual.cliente}
    equipos={actual.equipos.map((x) => (x.id === equipo!.id ? equipo! : x))}
    destinos={equipo.resumen?.destinos ?? []}
    equipoInicial={equipo.id}
    onclose={() => ((repoNuevo = false), void cargar())}
  />
{/if}

{#if copiarEn && equipo && actual.cliente}
  <CopiarEnAlmacen cliente={actual.cliente} {equipo} almacen={copiarEn} onclose={() => ((copiarEn = null), void cargar())} />
{/if}

{#if mover && equipo && actual.cliente}
  <MoverRepositorio cliente={actual.cliente} {equipo} repo={mover} equipos={actual.equipos} onclose={() => (mover = null)} />
{/if}
{#if notasDestino}<NotasDialogo tipo="destino" objeto={notasDestino.id} nombre={notasDestino.nombre} onclose={() => (notasDestino = null)} />{/if}

{#if comprobar && equipo}
  <Modal labelledby="t-comprobar" onclose={() => ((comprobar = false), (claveComprobar = ""))} width={460} dismissible={false}>
    <form class="form" onsubmit={comprobarLlavesConClave}>
      <div class="dlg-title">
        <span class="ticon"><ShieldCheck size={18} /></span>
        <div>
          <h2 id="t-comprobar">Comprobar las llaves de {equipo.nombre}</h2>
          <p>Con la clave de administración se comprueba su etiqueta. Si cuadra, este navegador recuerda sus llaves y avisará si cambian.</p>
        </div>
      </div>
      {#if llaves === "cambiada"}<div class="notice notice-warn"><p>Hazlo solo si sabes que el equipo se reinstaló o se volvió a emparejar.</p></div>{/if}
      <CampoClave requerido id="clave-comprobar" etiqueta="Clave de administración" bind:value={claveComprobar} autofocus error={errorComprobar} />
      <footer>
        <button type="button" class="btn btn-ghost" onclick={() => ((comprobar = false), (claveComprobar = ""))}>Cancelar</button>
        <BotonCargando class="btn btn-primary" disabled={!claveComprobar} cargando={comprobando} textoCargando="Comprobando…">Comprobar</BotonCargando>
      </footer>
    </form>
  </Modal>
{/if}

{#snippet camposOrden()}
  {#if (dialogo?.campos === "pausar" || dialogo?.campos === "repo") && repos.length > 1}
    <div class="field">
      <label class="field-label" for="d-repo">Repositorio</label>
      <select id="d-repo" class="input" bind:value={dialogo.cuerpo.repo}>
        <option value="">Todos</option>
        {#each repos as r (r.id)}<option value={r.id}>{r.nombre}</option>{/each}
      </select>
    </div>
  {/if}
  {#if dialogo?.campos === "quitarRepo" && dialogo.destinoVacio}
    <label class="check quitar-destino">
      <input type="checkbox" checked={dialogo.cuerpo.quitar_destino === true} onchange={(e) => (dialogo!.cuerpo.quitar_destino = e.currentTarget.checked)} />
      <span>
        Quitar también el destino «{dialogo.destinoVacio.nombre}»: se queda sin repositorios.
        <span class="faint bloque">{dialogo.destinoVacio.tipo === "local" ? "No se borra nada de su carpeta (ni este repositorio): solo deja de estar en la lista del equipo." : "Se olvidan sus credenciales en el equipo; lo guardado allí se queda."}</span>
      </span>
    </label>
  {:else if dialogo?.campos === "pausar"}
    <div class="field">
      <label class="field-label" for="horas">Durante</label>
      <select id="horas" class="input" bind:value={dialogo.cuerpo.horas}>
        <option value={4}>4 horas</option>
        <option value={24}>1 día</option>
        <option value={72}>3 días</option>
        <option value={168}>1 semana</option>
        <option value={0}>Hasta que la reanude</option>
      </select>
    </div>
  {:else if dialogo?.campos === "retencion"}
    <EditorRetencion id="ret" bind:regla={reg} admite={admitePlazos(equipo)} {...horarioDeCopias(copias, String(dialogo.cuerpo.repo ?? ""))} />
  {:else if dialogo?.campos === "externa"}
    {#if extNueva}
      <div class="segmented" role="group" aria-label="Repositorio de la copia derivada">
        <button type="button" class:on={extX.modo === "nuevo"} aria-pressed={extX.modo === "nuevo"} onclick={() => (extX.modo = "nuevo")}><Plus size={14} />Crear uno nuevo</button>
        <button type="button" class:on={extX.modo === "existente"} aria-pressed={extX.modo === "existente"} onclick={() => (extX.modo = "existente")}><Database size={14} />Usar uno que ya existe</button>
      </div>
    {/if}
    {#if extNueva && extX.modo === "existente"}
      <p class="faint nota-esp">Por ejemplo, el de la nube al que subía la app de escritorio. Solo se sube lo que le falte: lo que ya tiene no se repite (si trocea igual que este repositorio; «Probar» lo comprueba). Nunca se crea otro allí.</p>
      <div class="field">
        <label class="field-label" for="xe-nombre">Nombre del destino <span class="faint">(opcional)</span></label>
        <input id="xe-nombre" class="input" bind:value={extX.nombreExistente} placeholder={extX.existente.tipo === "b2" ? "Backblaze B2" : extX.existente.tipo === "s3" ? "S3" : ""} />
      </div>
      <FormRepoExistente
        bind:repo={extX.existente}
        id="xe"
        nombreEquipo={equipo?.nombre}
        etiquetaContrasena="Contraseña de ese repositorio"
        ayudaContrasena="La que abre ese repositorio (p. ej. la que usaba la app de escritorio para la nube). Puede ser distinta de la del repositorio de origen."
      />
    {:else}
    <div class="field">
      <label class="field-label" for="x-destino">Copiar a</label>
      <select id="x-destino" class="input" bind:value={ext.destino}>
        {#each destinosExt as d (d.id)}<option value={d.id}>{d.nombre}{d.donde ? ` · ${d.donde}` : ""}</option>{/each}
        <option value="nuevo">Un destino nuevo…</option>
      </select>
    </div>
    {#if ext.destino === "nuevo"}
      <div class="nuevo-destino">
        <div class="fila-campos">
          <div class="field">
            <label class="field-label" for="x-tipo">Tipo</label>
            <select id="x-tipo" class="input" bind:value={ext.tipo}>
              <option value="local">Disco o carpeta</option>
              <option value="rest">Servidor de copias</option>
              <option value="sftp">SFTP</option>
              <option value="s3">S3 compatible</option>
              <option value="b2">Backblaze B2</option>
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="x-nombre">Nombre</label>
            <input id="x-nombre" class="input" bind:value={ext.nombre} placeholder="Disco 2" />
          </div>
        </div>
        <div class="field">
          <label class="field-label" for="x-donde">{ext.tipo === "local" ? "Carpeta" : ext.tipo === "rest" ? "Dirección (https://servidor:puerto)" : ext.tipo === "sftp" ? "Servidor y ruta (usuario@servidor:/ruta)" : "Contenedor (bucket)"}</label>
          <div class="con-boton">
            <input id="x-donde" class="input mono" bind:value={ext.donde} placeholder={ext.tipo === "local" ? (/windows/i.test(equipo?.so ?? "") ? "E:\\Resguardo" : "/mnt/disco2/resguardo") : ""} spellcheck="false" />
            {#if ext.tipo === "local"}<button type="button" class="btn" onclick={() => ((validarEleccion = (r: string) => errorCarpetaDestino(r, win, true)), (inicialEleccion = ext.donde.trim()), (elegirCarpeta = (ruta) => (ext.donde = ruta)))}><FolderOpen size={15} />Explorar…</button>{/if}
          </div>
          {#if ext.tipo === "local" && ext.donde.trim()}
            <span class="field-hint">El repositorio irá en <code>{rutaExterna}</code>.</span>
          {/if}
        </div>
        {#if ext.tipo !== "local"}
          <div class="fila-campos">
            <div class="field">
              <label class="field-label" for="x-usuario">{ext.tipo === "rest" || ext.tipo === "sftp" ? "Usuario" : "Identificador de la clave"}</label>
              <input id="x-usuario" class="input mono" bind:value={ext.usuario} autocomplete="off" spellcheck="false" />
            </div>
            <CampoClave requerido id="x-secreto" etiqueta={ext.tipo === "rest" || ext.tipo === "sftp" ? "Contraseña" : "Clave secreta"} bind:value={ext.secreto} />
          </div>
        {/if}
      </div>
    {/if}
    {/if}
    <div class="field">
      <label class="field-label" for="x-hora">Cada día a las</label>
      <input id="x-hora" class="input num corto" type="time" bind:value={ext.hora} />
    </div>
    <label class="switch-row"><input type="checkbox" bind:checked={ext.conRetencion} /><span>Retención propia en el destino externo<span class="faint">Si no, guarda las mismas versiones que el repositorio de origen.</span></span></label>
    {#if ext.conRetencion}
      <EditorRetencion id="xr" bind:regla={ext.retencion} admite={admitePlazos(equipo)} {...horarioDeCopias(copias, ext.repo)} />
    {/if}
    {#if extNueva}
      <label class="switch-row"><input type="checkbox" bind:checked={extX.conBloqueo} /><span>El destino tiene bloqueo de objetos (Object Lock)<span class="faint">Lo subido no se puede borrar durante unos días (p. ej. un bucket de B2 o S3 con bloqueo). Así no se intenta borrar lo que aún está bloqueado.</span></span></label>
      {#if extX.conBloqueo}
        <div class="field">
          <label class="field-label" for="x-bloqueo">Días de bloqueo</label>
          <input id="x-bloqueo" class="input num corto" type="number" min="1" max={MAX_BLOQUEO} step="1" bind:value={extX.bloqueoDias} />
          {#if errorBloqueo(extX)}<p class="error-campo">{errorBloqueo(extX)}</p>{:else}<span class="field-hint">Los del bucket (en B2: «Object Lock», periodo de retención por defecto).</span>{/if}
        </div>
      {/if}
      {#if efectoExterna}<p class="faint nota-esp">{efectoExterna}</p>{/if}
    {/if}
    {#if !(extNueva && extX.modo === "existente")}
    <label class="switch-row"><input type="checkbox" bind:checked={ext.otraContrasena} onchange={() => ext.otraContrasena && !extPw.generada && (extPw = nuevaContrasena())} /><span>Otra contraseña para la copia derivada<span class="faint">Si no, usa la del repositorio de origen (la de su kit).</span></span></label>
    {#if ext.otraContrasena}
      <ContrasenaRepo id="x-contrasena" bind:valor={extPw} etiqueta="Contraseña de la copia derivada" />
      <p class="faint nota-esp">Para su kit: <code class="selectable">{claveElegida(extPw)}</code>. Apúntala antes de guardar: sin ella no se puede leer la copia derivada.</p>
    {/if}
    {/if}
  {:else if dialogo?.campos === "espejo"}
    {#if esp.editando}
      <p class="faint nota-esp">Destino: <strong>{esp.tipo === "nube" ? `«${esp.nube}», carpeta ${esp.carpetaNube}` : esp.carpeta}</strong></p>
    {:else}
    {#if destinosActuales.length}
      <p class="faint nota-esp">Ya copia a {destinosActuales.map((d) => (d.tipo === "nube" ? `«${d.nube}»` : d.carpeta)).join(", ")}: se mantiene{destinosActuales.length === 1 ? "" : "n"} y se añade el nuevo.</p>
    {/if}
    <div class="segmented" role="group" aria-label="Tipo de destino">
      <button type="button" class:on={esp.tipo === "carpeta"} aria-pressed={esp.tipo === "carpeta"} onclick={() => (esp.tipo = "carpeta")}><HardDrive size={14} />Otra carpeta</button>
      <button type="button" class:on={esp.tipo === "nube"} aria-pressed={esp.tipo === "nube"} onclick={() => (esp.tipo = "nube")}><Cloud size={14} />Nube</button>
    </div>
    {#if esp.tipo === "carpeta"}
      <div class="field">
        <label class="field-label" for="e-carpeta">Carpeta (mejor en otro disco)</label>
        <div class="con-boton">
          <input id="e-carpeta" class="input mono" bind:value={esp.carpeta} placeholder={/windows/i.test(equipo?.so ?? "") ? "E:\\Resguardo-espejo" : "/mnt/disco2/espejo"} spellcheck="false" />
          <button type="button" class="btn" onclick={() => ((validarEleccion = (r: string) => errorCarpetaEspejo(r, win)), (inicialEleccion = esp.carpeta.trim()), (elegirCarpeta = (ruta) => (esp.carpeta = ruta)))}><FolderOpen size={15} />Explorar…</button>
        </div>
        {#if errorEspejo}<p class="error-campo">{errorEspejo}</p>{:else}<span class="field-hint">Si falla el disco principal, el espejo sigue ahí.</span>{/if}
      </div>
    {:else if !nubes.length}
      <div class="notice notice-info nube-vacia">
        <Cloud size={16} />
        <div>
          <p>Primero conecta Dropbox en {equipo?.nombre}: se hace desde aquí, en dos minutos, y el permiso se guarda solo en el equipo.</p>
          <button type="button" class="btn btn-sm btn-primary conectar-nube" onclick={() => ((dialogo = null), (conectarNube = true))}><Cloud size={14} />Conectar Dropbox</button>
        </div>
      </div>
    {:else}
      <div class="fila-campos">
        <div class="field">
          <label class="field-label" for="e-nube">Nube</label>
          <select id="e-nube" class="input" bind:value={esp.nube}>
            {#each nubes as n (n.nombre)}<option value={n.nombre}>{n.nombre} ({nombreTipoNube(n.tipo)})</option>{/each}
          </select>
        </div>
        <div class="field">
          <label class="field-label" for="e-cnube">Carpeta dentro de la nube</label>
          <input id="e-cnube" class="input mono" bind:value={esp.carpetaNube} spellcheck="false" />
          {#if errorCarpetaNube}<p class="error-campo">{errorCarpetaNube}</p>{:else}<span class="field-hint">Relativa a Aplicaciones/Resguardo, que ya es la raíz: por ejemplo, «Sur».</span>{/if}
        </div>
      </div>
      <div class="field">
        <label class="field-label" for="e-limite">Límite de subida (opcional)</label>
        <div class="con-boton">
          <input id="e-limite" class="input num corto" type="number" min="1" placeholder={espejoActual?.limite_kib ? String(espejoActual.limite_kib) : "sin límite"} bind:value={esp.limite} />
          <span class="faint unidad">KiB/s</span>
        </div>
        <span class="field-hint">Para no saturar la conexión de la oficina por la noche.</span>
      </div>
      {#if TIPOS_NUBE[nubes.find((n) => n.nombre === esp.nube)?.tipo ?? "dropbox"]?.inmutable}
        <p class="faint nota-esp">Si el bucket tiene bloqueo de objetos (Object Lock), elige abajo «Este destino tiene bloqueo de objetos»: así el espejo nunca intenta borrar allí.</p>
      {:else}
        <p class="faint nota-esp">{nombreTipoNube(nubes.find((n) => n.nombre === esp.nube)?.tipo ?? "dropbox")} no es inmutable: quien tenga la cuenta puede borrar lo subido{nubes.find((n) => n.nombre === esp.nube)?.tipo === "dropbox" || nubes.find((n) => n.nombre === esp.nube)?.tipo === "drive" ? " (el historial de versiones de la nube ayuda a recuperarlo)" : ""}.</p>
      {/if}
    {/if}
    {#if repetido}<p class="error-campo">Ese destino ya está en el espejo.</p>{/if}
    {/if}
    {#if flexible}
      <EspejoOpciones id="e-op" bind:horario={esp.horario} bind:trasCopia={esp.trasCopia} bind:todos={esp.todos} bind:elegidos={esp.elegidos} repositorios={reposAlmacen} nombre={nombreRepoAlmacen} bind:verificarPct={esp.verificarPct} nube={esp.tipo === "nube"} bind:borrar={esp.borrar} bind:dias={esp.dias} />
    {:else}
    <div class="field">
      <label class="field-label" for="e-hora">Cada noche a las{destinosActuales.length ? " (para todos los destinos)" : ""}</label>
      <input id="e-hora" class="input num corto" type="time" bind:value={esp.hora} />
    </div>
    {/if}

  {:else if dialogo?.campos === "guardar"}
    <div class="field">
      <label class="field-label" for="g-carpeta">Carpeta o disco donde guardar</label>
      <div class="con-boton">
        <input id="g-carpeta" class="input mono" bind:value={dialogo.cuerpo.carpeta} placeholder={/windows/i.test(equipo?.so ?? "") ? "D:\\Resguardo" : "/srv/resguardo"} spellcheck="false" />
        <button type="button" class="btn" onclick={() => ((validarEleccion = (r: string) => errorCarpetaDestino(r, win)), (inicialEleccion = String(dialogo?.cuerpo.carpeta ?? "").trim()), (elegirCarpeta = (ruta) => dialogo && (dialogo.cuerpo.carpeta = ruta)))}><FolderOpen size={15} />Explorar…</button>
      </div>
      {#if errorGuardar}<p class="error-campo">{errorGuardar}</p>{/if}
    </div>
    <div class="field">
      <label class="field-label" for="g-puerto">Puerto</label>
      <input id="g-puerto" class="input num corto" type="number" min="1024" max="65535" bind:value={dialogo.cuerpo.puerto} />
      {#if equipo?.resumen?.puerto_libre}
        <p class="faint">{equipo.resumen.puerto_libre === 8000 ? "8000, el habitual de los almacenes, está libre en" : `8000 está ocupado en ${equipo.nombre}: te proponemos ${equipo.resumen.puerto_libre}, libre en`} {equipo.nombre}. Si eliges otro, el equipo no lo activa si está ocupado.</p>
      {:else}
        <p class="faint">8000 es el habitual de los almacenes. Si ese equipo ya lo usa (otro servidor de copias u otro programa), elige otro, p. ej. 8002: el equipo no lo activa si el puerto está ocupado.</p>
      {/if}
    </div>
    <label class="switch-row"><input type="checkbox" bind:checked={dialogo.cuerpo.solo_red_local as boolean} /><span>Solo redes internas<span class="faint">Equipos de la empresa, también de otras subredes o VLAN; nunca desde internet. Para otra sede hará falta abrir el puerto en su router.</span></span></label>
  {:else if dialogo?.campos === "quitar"}
    <div class="field">
      <label class="field-label" for="g-usuario">Usuario del equipo</label>
      <input id="g-usuario" class="input mono" bind:value={dialogo.cuerpo.quitar} spellcheck="false" />
      <span class="field-hint">El que se le dio al añadirlo (aparece en su kit de recuperación).</span>
    </div>
  {:else if dialogo?.campos === "destino"}
    <div class="field">
      <label class="field-label" for="d-donde">Nueva dirección</label>
      <input id="d-donde" class="input mono" bind:value={dialogo.cuerpo.donde} spellcheck="false" placeholder="Sin cambios" />
    </div>
    <div class="field">
      <label class="field-label" for="d-usuario">Usuario o id de la clave</label>
      <input id="d-usuario" class="input mono" bind:value={dialogo.cuerpo.usuario} spellcheck="false" placeholder="Sin cambios" autocomplete="off" />
    </div>
    <CampoClave id="d-secreto" etiqueta="Contraseña o clave secreta" bind:value={dialogo.cuerpo.secreto as string} />
    <div class="field">
      <label class="field-label" for="d-ca">Certificado de la autoridad (PEM, opcional)</label>
      <textarea id="d-ca" class="input mono" rows="3" bind:value={dialogo.cuerpo.ca_pem} spellcheck="false" placeholder="Sin cambios"></textarea>
    </div>
  {:else if dialogo?.campos === "desvincular"}
    <div class="radios">
      <label class="radio"><input type="radio" bind:group={dialogo.cuerpo.modo} value="seguir_local" />Seguir copiando en local, sin servidor (no espera)</label>
      <label class="radio"><input type="radio" bind:group={dialogo.cuerpo.modo} value="dejar_de_copiar" />Dejar de copiar (espera {actual.cliente?.espera_min_horas} h)</label>
    </div>
  {/if}
{/snippet}

<!-- El cajón de detalle de lo que se abre en «Historial y versiones» (la versión o la copia de la URL, de su repositorio). -->
{#if equipo && repoDetalle && actual.cliente && tab === "resumen"}
  <PanelDetalle cliente={actual.cliente} {equipo} repo={repoDetalle} inf={informeDe(equipo.ultimo_informe, repoDetalle.id)} {copias} historial={historia.entradas} puedeRestaurar={puede.ordenar(rol)} ahora={reloj.ahora} />
{/if}

<style>
  .menos-usado > summary {
    list-style: none;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 10px;
    padding: var(--sp-2) 0;
    font-size: var(--fs-sm);
    font-weight: 500;
    color: var(--text-2);
    cursor: pointer;
  }
  .menos-usado > summary::-webkit-details-marker {
    display: none;
  }
  .menos-usado > summary::before {
    content: "›";
    display: inline-block;
    width: 12px;
    color: var(--text-3);
    transition: transform var(--dur) var(--ease);
  }
  .menos-usado[open] > summary::before {
    transform: rotate(90deg);
  }
  .menos-usado > summary .faint {
    font-weight: 400;
    font-size: var(--fs-xs);
  }
  .menos-usado-cuerpo {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    margin-top: var(--sp-2);
  }
  .consolas-eq {
    display: flex;
    gap: var(--sp-3);
    align-items: flex-start;
    margin-bottom: var(--sp-3);
    padding: 10px 14px;
    border: 1px solid var(--border);
    border-radius: var(--radius, 8px);
    background: var(--surface-2);
    font-size: var(--fs-sm);
  }
  .consolas-eq .ico {
    display: inline-flex;
    padding-top: 2px;
    color: var(--text-2);
  }
  .consolas-eq .txt {
    flex: 1;
    min-width: 0;
  }
  .consolas-eq p {
    margin: 0;
  }
  .consolas-eq .titulo {
    font-weight: 600;
  }
  .consolas-eq ul {
    margin: 4px 0 0;
    padding: 0;
    list-style: none;
  }
  .consolas-eq li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px 10px;
    padding: 2px 0;
  }
  .consolas-eq li code {
    font-size: 11px;
  }
  .consolas-eq .cambio {
    margin-top: 6px;
  }
  .en-camino {
    margin-bottom: var(--sp-2);
  }
  .sede-eq {
    margin-top: 6px;
  }
  .etiquetas-eq {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-top: 6px;
  }
  .et-enlace {
    display: inline-flex;
    text-decoration: none;
  }
  .mini-et {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: var(--fs-sm);
  }
  .en-camino.dentro {
    margin: var(--sp-3) 0 0;
  }
  .sub {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    margin: 0;
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .conn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .renombrar {
    display: flex;
    align-items: center;
    gap: 4px;
    max-width: 420px;
  }
  .alcance {
    margin: 4px 0 0;
    font-size: var(--fs-xs);
  }
  /* v1.56: quitar un destino sin uso y avisos de pasos con un destino que no protege. */
  .quitar-dest {
    color: var(--bad);
  }
  .sin-uso {
    color: var(--text-3);
  }
  .quitar-destino {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    font-size: var(--fs-sm);
  }
  .quitar-destino input {
    margin-top: 3px;
  }
  .quitar-destino .bloque {
    display: block;
    margin-top: 2px;
    font-size: var(--fs-xs);
  }
  .paso-raro {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    margin: 0;
    padding: 6px 10px;
    font-size: var(--fs-xs);
    color: var(--text-1);
    background: color-mix(in srgb, var(--warn) 9%, transparent);
    border: 1px solid color-mix(in srgb, var(--warn) 35%, var(--border));
    border-radius: var(--radius-sm);
  }
  .paso-raro :global(svg) {
    flex: none;
    color: var(--warn);
  }
  .paso-raro.en-linea {
    margin-top: 4px;
  }
  .paso-raro .txt {
    flex: 1 1 200px;
    min-width: 0;
  }
  .punto {
    display: inline-block;
    width: 6px;
    height: 6px;
    margin-left: 6px;
    vertical-align: 2px;
    border-radius: 999px;
    background: var(--warn);
  }
  .repo {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    padding: var(--sp-5);
  }
  .repo-derivado {
    gap: var(--sp-2);
    border-style: dashed;
  }
  .repo-derivado h3 {
    flex-wrap: wrap;
    gap: 0 0.3em;
  }
  .der-estado {
    margin: 0;
    font-size: var(--fs-sm);
  }
  .camino-repo {
    display: grid;
    gap: 4px;
  }
  .et-camino {
    font-size: var(--fs-xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .repo-cab {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
  }
  .repo-cab h3 {
    display: flex;
    align-items: center;
    font-size: var(--fs-h2);
  }
  .repo-cab p {
    margin: 2px 0 0;
    font-size: var(--fs-sm);
  }
  .fact-boxes strong {
    font-weight: 600;
  }
  .retencion {
    margin: 0;
    font-size: var(--fs-sm);
  }
  .acciones {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  /* Los botones del repositorio (PasosRepo) en la misma fila que «Restaurar» y «Más…». */
  .acciones > :global(.pasos-repo) {
    display: contents;
  }
  .detalles dl {
    display: grid;
    gap: var(--sp-3);
    margin: 0 0 var(--sp-5);
  }
  .detalles dl > div {
    display: grid;
    grid-template-columns: 220px minmax(0, 1fr);
    gap: var(--sp-3);
  }
  dt {
    display: flex;
    align-items: center;
    font-size: var(--fs-sm);
    color: var(--text-3);
  }
  dd {
    margin: 0;
    min-width: 0;
  }
  .llave {
    font-size: 12px;
    word-break: break-all;
  }
  .peligro h2 {
    margin-bottom: 4px;
  }
  .peligro p {
    margin: 0 0 var(--sp-4);
    font-size: var(--fs-sm);
  }
  .nota {
    margin: var(--sp-2) 0 0;
    font-size: var(--fs-xs);
  }
  .msg {
    margin: 4px 0 0;
    font-size: var(--fs-xs);
  }
  .nota-almacen {
    margin: 4px 0 var(--sp-3);
    font-size: var(--fs-sm);
  }
  .corto {
    width: 140px;
  }
  .rejilla.repos {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 400px), 1fr));
  }
  .repo-cab.enlace {
    color: inherit;
    text-decoration: none;
    border-radius: var(--radius);
  }
  .repo-cab.enlace > :global(svg:last-child) {
    margin-left: auto;
    color: var(--text-3);
  }
  .repo-cab.enlace:hover h3 {
    text-decoration: underline;
  }
  .repo-nombre {
    flex: 1;
    min-width: 0;
  }
  .repo-nombre .donde {
    margin: 2px 0 0;
  }
  .prot {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: inherit;
    text-decoration: none;
  }
  /* 15s: las secciones de la ficha del almacén (Espejos, Retención en el almacén, Nubes conectadas). */
  .sub-alm {
    display: grid;
    gap: 6px;
    padding-top: var(--sp-3);
    border-top: 1px solid var(--border);
  }
  .sub-cab {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px 12px;
  }
  .sub-cab h4 {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    font-size: var(--fs-body);
    font-weight: 600;
  }
  .sub-cab h4 .count {
    color: var(--text-3);
    font-weight: 400;
  }
  .sub-acc {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .vacio-sub,
  .nota-sub {
    margin: 0;
    font-size: var(--fs-sm);
  }
  /* 15dd: en pantallas estrechas, el texto de cada destino a lo ancho y sus botones debajo. */
  @media (max-width: 640px) {
    .lista > .fila {
      flex-wrap: wrap;
    }
    .lista > .fila > .fila-texto {
      flex: 1 1 100%;
    }
  }
  /* 15dd: otro acceso al mismo almacén, debajo del suyo. */
  .fila.dentro-almacen {
    padding-left: calc(var(--sp-3) + 18px);
  }
  .espejo {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .freno {
    display: block;
    margin-top: 0.35rem;
  }
  .nuevos-espejo {
    display: grid;
    gap: 0.5rem;
    margin-top: 0.6rem;
  }
  .acciones-nuevos {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .destinos-espejo {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
    border-top: 1px solid var(--border);
  }
  .destinos-espejo li {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
    padding: 8px 0;
    border-bottom: 1px solid var(--border);
  }
  .ic-d {
    display: grid;
    flex: none;
    color: var(--text-3);
  }
  .d-texto {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    font-size: var(--fs-sm);
  }
  .d-texto strong {
    font-weight: 500;
    overflow-wrap: anywhere;
  }
  .d-texto .faint,
  .d-texto .msg-fallo {
    font-size: var(--fs-xs);
  }
  .pequeno-e {
    margin: 0;
    font-size: var(--fs-xs);
  }
  .nota-esp {
    margin: 0;
    font-size: var(--fs-sm);
  }
  .nube-vacia p {
    margin: 0;
  }
  .conectar-nube {
    margin-top: 8px;
  }
  .nube-por-anular {
    margin-top: 8px;
  }
  .nube-por-anular p {
    margin: 0;
  }
  .unidad {
    align-self: center;
    font-size: var(--fs-sm);
  }
  .gancho-res {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-top: 2px;
    white-space: normal;
  }
  .reinicio {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .msg-fallo {
    color: var(--bad);
  }
  .mini-copia {
    display: block;
    margin-top: 4px;
  }
  .mini {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--fs-xs);
  }
  .sin-versiones {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    padding: 10px 12px;
    font-size: var(--fs-sm);
    color: var(--text-2);
    background: var(--surface-2);
    border-radius: var(--radius);
  }
  .externa {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .derivada {
    align-items: flex-start;
  }
  .derivada > span {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .derivada :global(svg:first-child) {
    flex: none;
    margin-top: 3px;
  }
  .con-boton {
    display: flex;
    gap: 8px;
  }
  .con-boton .input {
    flex: 1;
    min-width: 0;
  }
  .nuevo-destino {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    padding: var(--sp-3);
    background: var(--surface-2);
    border-radius: var(--radius);
  }
  .fila-campos {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--sp-3);
  }
  @media (max-width: 640px) {
    .solo-ancho {
      display: none;
    }
    .detalles dl > div {
      grid-template-columns: 1fr;
      gap: 2px;
    }
    .fila-campos {
      grid-template-columns: 1fr;
    }
  }
  .sub .junto {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
  }
</style>
