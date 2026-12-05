<script lang="ts">
  // 16ab (docs/sustituir-equipo.md): «Este equipo sustituye a…». En un equipo recién dado de
  // alta sin copias, si en el cliente hay otro sin contacto con su mismo nombre, el aviso
  // propone recuperar su configuración; si no, un enlace discreto deja elegir cualquiera sin
  // contacto. La consola manda el documento cifrado del viejo tal cual (no lo descifra) y el
  // equipo recupera solo los repositorios que ya tiene, con su contraseña: no crea nada ni
  // duplica copias. Con la clave de administración y sin espera.
  import { History, TriangleAlert } from "@lucide/svelte";
  import Modal from "$ui/componentes/Modal.svelte";
  import { goto } from "$app/navigation";
  import * as api from "$lib/api";
  import { pedirAlEquipo } from "$lib/pedirAlEquipo";
  import { avisar } from "$lib/avisos.svelte";
  import { cargarCliente } from "$lib/estado.svelte";
  import { ErrorLlavesCambiadas } from "$lib/ordenar";
  import { relativo } from "$lib/formato";
  import { candidatos, propuesto, puedeRecuperar, sustituto } from "$lib/sustituir";
  import type { Cliente, Equipo } from "$lib/tipos";
  import BotonFalta from "./BotonFalta.svelte";
  import CampoClave from "./CampoClave.svelte";
  import AlertaLlaves from "./AlertaLlaves.svelte";

  let { cliente, equipo, equipos }: { cliente: Cliente; equipo: Equipo; equipos: Equipo[] } = $props();

  const lista = $derived(puedeRecuperar(equipo) ? candidatos(equipo, equipos) : []);
  const sugerido = $derived(propuesto(equipo, equipos));
  /** En la ficha del viejo: el que pudo sustituirlo. */
  const nuevo = $derived(sustituto(equipo, equipos));
  let quitandoViejo = $state(false);
  let errorViejo = $state("");

  async function quitarEste() {
    if (!nuevo || quitandoViejo) return;
    quitandoViejo = true;
    errorViejo = "";
    try {
      await api.quitarSustituido(cliente.id, equipo.id, nuevo.id);
      avisar(`«${equipo.nombre}» ya no está en esta consola.`);
      void cargarCliente(cliente.id, { silencioso: true });
      await goto(`/c/${cliente.id}/equipos/${nuevo.id}`);
    } catch (err) {
      errorViejo = (err as Error).message;
    } finally {
      quitandoViejo = false;
    }
  }
  let abierto = $state(false);
  let elegido = $state("");
  let clave = $state("");
  let ocupado = $state(false);
  let error = $state("");
  let hecho = $state("");
  let llaves = $state(false);
  /** El equipo anterior, guardado al recuperar (después ya no sale en la lista: el nuevo tiene copias). */
  let anterior = $state<{ id: string; nombre: string } | null>(null);
  let quitado = $state(false);
  const viejo = $derived(lista.find((c) => c.equipo.id === elegido)?.equipo ?? null);
  const falta = $derived(!viejo ? { texto: "Elige el equipo anterior", campo: "sa-equipo" } : !clave ? { texto: "Falta la clave de administración", campo: "sa-clave" } : null);
  const visto = (e: Equipo) => (e.ultimo_contacto ? `sin contacto desde ${relativo(e.ultimo_contacto)}` : "sin contacto");

  function abrir() {
    elegido = sugerido?.id ?? lista[0]?.equipo.id ?? "";
    clave = "";
    error = "";
    hecho = "";
    llaves = false;
    anterior = null;
    quitado = false;
    abierto = true;
  }

  async function quitarAnterior() {
    if (!anterior || ocupado) return;
    ocupado = true;
    error = "";
    try {
      await api.quitarSustituido(cliente.id, anterior.id, equipo.id);
      quitado = true;
      avisar(`«${anterior.nombre}» ya no está en esta consola.`);
      void cargarCliente(cliente.id, { silencioso: true });
    } catch (err) {
      error = (err as Error).message;
    } finally {
      ocupado = false;
    }
  }

  async function recuperar(e: SubmitEvent) {
    e.preventDefault();
    if (falta || ocupado || !viejo) return;
    ocupado = true;
    error = "";
    try {
      const cfg = await api.configEquipo(cliente.id, viejo.id);
      if (!cfg?.cifrado) throw new Error(`El servidor no guarda la configuración de ${viejo.nombre}: no hay nada que recuperar.`);
      const r = await pedirAlEquipo(cliente, equipo, "recuperar_configuracion", { equipo: viejo.id, seq: cfg.seq, cifrado: cfg.cifrado }, 60, { claveAdmin: clave });
      clave = "";
      hecho = r.texto;
      if (r.hecha) anterior = { id: viejo.id, nombre: viejo.nombre };
      avisar(r.hecha ? `${equipo.nombre} recuperó la configuración de «${viejo.nombre}».` : r.texto);
      void cargarCliente(cliente.id, { silencioso: true });
    } catch (err) {
      if (err instanceof ErrorLlavesCambiadas) llaves = true;
      error = (err as Error).message;
    } finally {
      ocupado = false;
    }
  }
</script>

{#if nuevo}
  <div class="notice notice-info">
    <History size={16} />
    <p>
      <strong>¿Lo sustituyó «{nuevo.nombre}»?</strong>
      Si es el mismo equipo, que volvió a vincularse y ya recuperó su configuración, quita este de la consola: solo desaparece de la lista; no le manda nada a ningún equipo ni toca el almacén ni las copias.
      <button type="button" class="notice-action link" disabled={quitandoViejo} onclick={quitarEste}>{quitandoViejo ? "Quitando…" : "Quitar de la consola"}</button>
    </p>
  </div>
  {#if errorViejo}<div class="notice notice-danger" role="alert"><TriangleAlert size={16} /><p>{errorViejo}</p></div>{/if}
{/if}

{#if lista.length}
  {#if sugerido}
    <div class="notice notice-info">
      <History size={16} />
      <p>
        <strong>¿{equipo.nombre} sustituye a «{sugerido.nombre}» ({visto(sugerido)})?</strong>
        Si es el mismo equipo, que volvió a vincularse, puede recuperar su configuración: sus copias, repositorios y destinos siguen como estaban, sin copiar nada de nuevo.
        <button type="button" class="notice-action link" onclick={abrir}>Recuperar su configuración</button>
      </p>
    </div>
  {:else}
    <p class="faint sa-enlace">¿{equipo.nombre} sustituye a un equipo anterior que perdió su vínculo? <button type="button" class="link" onclick={abrir}>Recuperar su configuración</button></p>
  {/if}
{/if}

{#if abierto}
  <Modal labelledby="t-sustituye" onclose={() => (abierto = false)} width={560}>
    <div class="dlg-title">
      <span class="ticon"><History size={18} /></span>
      <div>
        <h2 id="t-sustituye">Recuperar la configuración de un equipo anterior</h2>
        <p>Para un equipo que perdió su vínculo con las consolas y se volvió a vincular. {equipo.nombre} recupera solo los repositorios que ya tiene, con su contraseña y en el mismo sitio: no crea nada en los destinos ni duplica copias.</p>
      </div>
    </div>
    {#if llaves}
      <AlertaLlaves {equipo} cliente={cliente.id} />
    {:else if hecho}
      <div class="notice notice-success" role="status"><p>{hecho}</p></div>
      {#if anterior && !quitado}
        <p>«{anterior.nombre}» sigue en la lista de equipos. Quítalo de esta consola cuando quieras: solo desaparece de la lista; no le manda nada a ningún equipo ni toca el almacén ni las copias. En cada una de las demás consolas del cliente, quítalo también allí.</p>
      {:else if quitado && anterior}
        <p>«{anterior.nombre}» ya no está en esta consola.</p>
      {/if}
      {#if error}<div class="notice notice-danger" role="alert"><TriangleAlert size={16} /><p>{error}</p></div>{/if}
      <footer>
        {#if anterior && !quitado}<button type="button" class="btn btn-ghost" disabled={ocupado} onclick={quitarAnterior}>{ocupado ? "Quitando…" : `Quitar «${anterior.nombre}» de la consola`}</button>{/if}
        <button type="button" class="btn btn-primary" onclick={() => (abierto = false)}>Cerrar</button>
      </footer>
    {:else}
      <form class="form" onsubmit={recuperar}>
        <div class="field">
          <label class="field-label" for="sa-equipo">El equipo anterior</label>
          <select id="sa-equipo" class="input" bind:value={elegido} disabled={ocupado}>
            {#each lista as c (c.equipo.id)}
              <option value={c.equipo.id}>{c.equipo.nombre} · {visto(c.equipo)}{c.mismoNombre ? " · mismo nombre" : ""}</option>
            {/each}
          </select>
        </div>
        {#if viejo}
          <div class="sa-que">
            <p class="faint">Lo que tenía «{viejo.nombre}»:</p>
            <ul>
              {#each viejo.resumen?.repositorios ?? [] as r (r.id)}
                <li>
                  <strong>{r.nombre}</strong>{#if (viejo.resumen?.copias ?? []).some((k) => k.repo === r.id)}: {(viejo.resumen?.copias ?? []).filter((k) => k.repo === r.id).map((k) => k.nombre).join(", ")}{/if}
                </li>
              {/each}
            </ul>
            <p class="faint">{equipo.nombre} comprueba cada uno y dice cuáles no pudo recuperar (p. ej. si no lo tiene o está en otro sitio).</p>
          </div>
        {/if}
        <CampoClave id="sa-clave" etiqueta="Clave de administración" bind:value={clave} requerido ayuda="Abre la configuración del equipo anterior. Va cifrada solo para el equipo." />
        {#if error}<div class="notice notice-danger" role="alert"><TriangleAlert size={16} /><p>{error}</p></div>{/if}
        <footer>
          <button type="button" class="btn btn-ghost" disabled={ocupado} onclick={() => (abierto = false)}>Cancelar</button>
          <BotonFalta disabled={ocupado} {falta}>{ocupado ? "Recuperando…" : "Recuperar su configuración"}</BotonFalta>
        </footer>
      </form>
    {/if}
  </Modal>
{/if}

<style>
  .sa-enlace {
    margin: 0;
    font-size: 0.875rem;
  }
  .sa-que ul {
    margin: 0.25rem 0 0.5rem;
    padding-left: 1.25rem;
  }
  .sa-que p {
    margin: 0;
  }
</style>
