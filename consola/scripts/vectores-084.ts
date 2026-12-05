// Pruebas de la 0.8.4: 16ab, «Este equipo sustituye a…» (docs/sustituir-equipo.md).
// `npm run test:vectores`.
import type { Equipo, ResumenEquipo } from "../src/lib/tipos";
import { candidatos, propuesto, puedeRecuperar, sustituto } from "../src/lib/sustituir";

let fallos = 0;
let total = 0;
function igual(nombre: string, obtenido: unknown, esperado: unknown) {
  total++;
  const ok = JSON.stringify(obtenido) === JSON.stringify(esperado);
  if (!ok) fallos++;
  console.log(`${ok ? "ok  " : "MAL "} ${nombre}${ok ? "" : `\n       obtenido: ${JSON.stringify(obtenido)}\n       esperado: ${JSON.stringify(esperado)}`}`);
}

console.log("\n· 16ab: este equipo sustituye a…");
{
  const eq = (id: string, x: Partial<Equipo>, resumen: Partial<ResumenEquipo> | null = { repositorios: [], copias: [] }): Equipo =>
    ({ id, nombre: "PC-01", conectado: false, confirmado: true, modo: "gestionado", ultimo_contacto: null, resumen, ...x }) as unknown as Equipo;
  const conRepos = { repositorios: [{ id: "datos" }], copias: [{ id: "c" }] } as unknown as Partial<ResumenEquipo>;
  const nuevo = eq("nuevo", { conectado: true }, { admite: ["recuperar_configuracion"], repositorios: [], copias: [] } as unknown as ResumenEquipo);
  const viejo = eq("viejo", { ultimo_contacto: "2026-12-04T10:00:00Z" }, conRepos);
  const otro = eq("otro", { nombre: "PC-02", ultimo_contacto: "2026-12-05T10:00:00Z" }, conRepos);
  const vacio = eq("vacio", {}, { repositorios: [], copias: [] });
  const conectado = eq("conectado", { conectado: true }, conRepos);
  const todos = [nuevo, viejo, otro, vacio, conectado];
  igual("puede: agente nuevo, sin copias", puedeRecuperar(nuevo), true);
  igual("no puede: agente anterior", puedeRecuperar(eq("x", {}, { repositorios: [], copias: [] })), false);
  igual("no puede: ya tiene repositorios", puedeRecuperar(eq("x", {}, { admite: ["recuperar_configuracion"], ...conRepos } as unknown as ResumenEquipo)), false);
  igual("no puede: sin dar de alta", puedeRecuperar({ ...nuevo, confirmado: false }), false);
  igual("candidatos: sin contacto y con repositorios, el mismo nombre primero", candidatos(nuevo, todos).map((c) => c.equipo.id), ["viejo", "otro"]);
  igual("propuesto: el del mismo nombre", propuesto(nuevo, todos)?.id, "viejo");
  igual("propuesto: ninguno sin el mismo nombre", propuesto(nuevo, [nuevo, otro]), null);
  igual("sustituto: aún no, el nuevo no tiene repositorios", sustituto(viejo, todos), null);
  const recuperado = { ...nuevo, resumen: { admite: ["recuperar_configuracion"], ...conRepos } as unknown as ResumenEquipo };
  igual("sustituto del viejo: el conectado de su nombre, ya con repositorios", sustituto(viejo, [viejo, recuperado])?.id, "nuevo");
  igual("sustituto: ninguno si el viejo está conectado", sustituto({ ...viejo, conectado: true }, [viejo, recuperado]), null);
  igual("sustituto: no con un agente anterior", sustituto(viejo, [viejo, { ...recuperado, resumen: conRepos as unknown as ResumenEquipo }]), null);
  igual("propuesto: nombre sin distinguir mayúsculas", propuesto({ ...nuevo, nombre: " pc-01 " }, todos)?.id, "viejo");
}

console.log(`\n${total - fallos} de ${total} bien`);
if (fallos) process.exit(1);
