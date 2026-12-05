// 16ab (docs/sustituir-equipo.md): «Este equipo sustituye a…». Un equipo que perdió su vínculo
// y se volvió a vincular entra como nuevo, sin copias; el viejo se queda «sin contacto» con su
// configuración cifrada en el servidor. El nuevo puede recuperarla (orden
// `recuperar_configuracion`, agente con `admite: "recuperar_configuracion"`).
import type { Equipo } from "./tipos";

export const ADMITE_RECUPERAR = "recuperar_configuracion";

const normal = (s: string) => s.trim().toLocaleLowerCase("es");

/** ¿Puede este equipo recuperar la configuración de otro? Agente que lo admite, dado de alta, sin repositorios ni copias. */
export function puedeRecuperar(e: Equipo): boolean {
  const r = e.resumen;
  return !!r?.admite?.includes(ADMITE_RECUPERAR) && e.confirmado && e.modo === "gestionado" && !(r.repositorios?.length ?? 0) && !(r.copias?.length ?? 0);
}

/**
 * Los equipos de los que puede venir: del mismo cliente, sin contacto, que no son él y que tenían
 * repositorios. Primero los de su mismo nombre (los que se proponen solos), luego los más recientes.
 */
export function candidatos(e: Equipo, equipos: Equipo[]): { equipo: Equipo; mismoNombre: boolean }[] {
  return equipos
    .filter((o) => o.id !== e.id && !o.conectado && o.modo !== "trasladado" && (o.resumen?.repositorios?.length ?? 0) > 0)
    .map((o) => ({ equipo: o, mismoNombre: normal(o.nombre) === normal(e.nombre) }))
    .sort((a, b) => Number(b.mismoNombre) - Number(a.mismoNombre) || (b.equipo.ultimo_contacto ?? "").localeCompare(a.equipo.ultimo_contacto ?? ""));
}

/** El aviso sale por sí solo si hay alguno con el mismo nombre (si no, desde el menú del equipo). */
export function propuesto(e: Equipo, equipos: Equipo[]): Equipo | null {
  if (!puedeRecuperar(e)) return null;
  return candidatos(e, equipos).find((c) => c.mismoNombre)?.equipo ?? null;
}

/**
 * En la ficha del equipo viejo (sin contacto): el equipo conectado de su mismo nombre que pudo
 * sustituirlo (ya con repositorios: los recuperó), para ofrecer «Quitar de la consola» (el servidor comprueba que recuperó su configuración).
 */
export function sustituto(e: Equipo, equipos: Equipo[]): Equipo | null {
  if (e.conectado || e.modo === "trasladado") return null;
  return equipos.find((o) => o.id !== e.id && o.conectado && o.confirmado && normal(o.nombre) === normal(e.nombre) && !!o.resumen?.admite?.includes(ADMITE_RECUPERAR) && (o.resumen?.repositorios?.length ?? 0) > 0) ?? null;
}
