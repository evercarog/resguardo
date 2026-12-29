# Un equipo que perdió su vínculo: «Este equipo sustituye a…»

Propuesta para la 0.8.4, aprobada por el responsable el 2026-12-05 y hecha en la rama `ia/084-vinculo-duradero` (lo que cambió al hacerla, en el §8). Tarea 16ab de [plan-mejoras.md](plan-mejoras.md).

## 1. El caso

Una máquina virtual (aquí, **PC-01**) se reinicia a la fuerza justo cuando el agente guarda `privado/servidor.bin`. El archivo queda con su tamaño y todo a cero. Desde la 0.8.4 eso ya no debería pasar: se guarda con `sync_all` y con una copia del último bueno, `servidor.bin.anterior`. Pero en los equipos que ya lo perdieron, o si se pierden los dos archivos, pasa esto:

- El equipo sigue haciendo sus copias: salen de `agent.json` y `secrets.bin`, que no se tocaron.
- No sabe que tiene consolas. La consola lo ve «sin contacto» con sus copias de antes.
- Se puede volver a vincular, pero entra como un **equipo nuevo**: sin copias ni repositorios en la consola, aunque en el equipo siguen funcionando. Desde la consola no se gestionan, no se desbloquean y no se verifican.
- Crear de nuevo los repositorios desde la consola no sirve. El equipo nuevo tendría otro usuario en el almacén y empezaría repositorios vacíos. Y una copia con otro id correría **a la vez** que la vieja de `agent.json`.

Hoy no hay forma de arreglarlo sin tocar archivos a mano.

## 2. Lo que sigue existiendo

| Dato | Dónde sigue |
|---|---|
| Contraseña de cada repositorio y del usuario del almacén (`password`, `rest_password`, las de las derivadas) | En el equipo: `secrets.bin`, por id de repositorio |
| Ubicación, usuario del almacén, autoridad TLS, horarios y carpetas de cada copia | En el equipo: `agent.json` |
| Nombres, copias tal como las ve la consola (`config_v1`), repositorios (`repos_v2`), destinos sin secretos, retenciones, verificación y pruebas | En el servidor de cada consola: la **configuración cifrada** del equipo viejo (`GET …/equipos/{e}/config`), cifrada con su `K_cfg` |

La `K_cfg` sale de la clave de administración y de la sal del cliente. El equipo nuevo, dado de alta en el mismo cliente con la misma clave, recibe **la misma `K_cfg`**, así que puede abrir el documento del viejo. El servidor no puede: no tiene la clave.

## 3. Propuesta

### En la consola

En la ficha de un equipo recién dado de alta **sin copias**, si en el cliente hay otro equipo «sin contacto» con el mismo nombre (o, a elección, cualquiera sin contacto), un aviso:

> **¿PC-01 sustituye a «PC-01 (sin contacto desde ayer)»?** Si es el mismo equipo, que volvió a vincularse, puede recuperar su configuración: sus copias, repositorios y destinos siguen como estaban, sin copiar nada de nuevo.
> **Recuperar su configuración** · No es el mismo

«Recuperar su configuración» pide la **clave de administración** (como `config`) y dice qué va a pasar:

- qué copias y repositorios recupera, con sus nombres;
- que el equipo comprueba que los tiene y que solo los recupera si cuadran;
- que el equipo viejo queda en la lista como «Sustituido por PC-01», para quitarlo después.

### La orden nueva: `recuperar_configuracion`

Cuerpo: `{ equipo: "<id del viejo>", seq, cifrado }`, es decir, el documento cifrado del viejo **tal cual** lo guarda el servidor. La consola no lo descifra para mandarlo, y nada viaja en claro. Va con la clave de administración (etiqueta y firma, como `config`). **Sin espera:** no quita protección; deja el equipo como ya estaba funcionando. En el resumen, `admite: "recuperar_configuracion"`; un agente anterior no la ofrece.

### En el equipo

1. Descifra el documento con su `K_cfg`, el **id del viejo** y su `seq` (los datos asociados del cifrado). Si no se abre, rechaza: «La configuración no se abre con la clave de este cliente».
2. Solo si **no tiene** repositorios ni copias gestionadas (`repos_v2` y `config_v1` vacíos). Si ya tiene, rechaza: así no mezcla dos configuraciones.
3. Por cada repositorio del documento, busca en `agent.json` uno con **el mismo id y la misma ubicación**, y comprueba que su contraseña está en `secrets.bin`. Si cuadra, lo recupera. Si no, lo deja fuera y lo dice. No crea nada en ningún destino y no ejecuta `init`.
4. Los destinos: los del documento, con los secretos que hay en `secrets.bin`. El usuario del almacén es **el del equipo viejo** (está en la ubicación y en `rest_username`): se conserva tal cual.
5. Pone `repos_v2`, `destinos` y `config_v1` con los **mismos ids** de repositorios y de copias, y aplica la configuración como una `config`. Como los ids coinciden, cada entrada de `agent.json` se sustituye por la suya (`set_schedule_full` por id): **no hay copias duplicadas**.
6. Contesta con lo recuperado y lo que no («Recuperados 3 repositorios y 4 copias»), sube su configuración y avisa a todas sus consolas (`cambio_inusual`: «PC-01 recuperó la configuración de un equipo anterior»).

### En el servidor

- Deja leer `GET …/equipos/{viejo}/config` a quien ya puede (sin cambios).
- Al ver la orden hecha, marca el viejo como «Sustituido por <nuevo>» (dato del servidor) y lo dice en la auditoría.
- **Quitar el equipo viejo** de la consola: solo de la lista, sin mandarle nada (no responde) y **sin** que el almacén borre su usuario, que ahora usa el nuevo. Hay que comprobar que hoy quitar un equipo no le pide nada al almacén; si se lo pide, en este caso no.

### En las demás consolas

La configuración llega a todas con la siguiente subida (`config_pendiente`). El viejo sigue en cada una hasta que alguien lo quite ahí; el aviso de «sustituido» sale también en ellas. Conectar el nuevo a otra consola (`anadir_consola`) sigue como siempre.

## 4. Seguridad

- Hace falta la clave de administración: la `K_cfg`, para que el documento se abra, y la etiqueta de la orden. Un servidor malicioso no puede inventar ni cambiar el documento (cifrado autenticado con el id y el `seq`). Solo podría mandar el documento de **otro** equipo del mismo cliente, y entonces sus repositorios no cuadran con `agent.json` (el id y la ubicación) y no se recupera nada.
- No viaja ninguna contraseña: las pone el equipo desde `secrets.bin`.
- No se crea, no se borra y no se inicializa nada en los destinos.
- Si el equipo ya tiene configuración gestionada, no hace nada.

## 5. Lo que no cubre

- Si también se perdió `agent.json` o `secrets.bin`, el equipo no tiene las contraseñas. Entonces es una reinstalación: «Usar un repositorio que ya existe» con la contraseña del kit.
- Los datos que solo estaban en el vínculo y no van en el documento (p. ej. las órdenes en espera) no vuelven. Las órdenes en espera del viejo se cancelan solas al quitarlo.
- El historial del viejo (vueltas de cada copia, informes) sigue en el servidor con el viejo. Las versiones están en los repositorios y se ven igual.

## 6. Pruebas

- Unidad (agente): documento de otro equipo o con otra `K_cfg` → rechaza; repositorio con otra ubicación → fuera; equipo con `repos_v2` → rechaza; recuperación correcta → `agent.json` sin entradas repetidas y con los mismos ids de plan.
- Integración (`consolas_it.rs`): vincular, perder `servidor.bin`, vincular de nuevo, `recuperar_configuracion` con el documento del viejo → el resumen trae las copias y una `config` posterior no duplica nada.
- e2e de la consola: el aviso, la orden y «Sustituido por».

## 7. Mientras tanto (equipos ya afectados)

Las copias siguen funcionando. Las verificaciones fallan si hay bloqueos antiguos, porque «Desbloquear» necesita que la consola conozca el repositorio. No tocar `agent.json` a mano ni crear repositorios desde la consola. Con la 0.8.4 instalada, se recupera con un clic.

## 8. Lo que cambió al hacerla

- **Sin espera** y solo para administradores, como se propuso.
- **A quién se propone.** El aviso sale solo cuando hay un equipo sin contacto con el mismo nombre. Si no lo hay, un enlace discreto en la ficha («¿sustituye a un equipo anterior…?») deja elegir cualquiera sin contacto que tuviera repositorios.
- **Solo destinos de carpeta y de servidor de copias** (`local` y `rest`). En una nube o en S3/B2 faltan datos que solo estaban en el vínculo: ese repositorio queda fuera, con el motivo, y se vuelve a poner desde la consola.
- **Carpeta propia.** Si la carpeta del repositorio en su destino no es su id (renombrada con «Ordenar nombres de carpeta», o adoptada), el documento lleva ahora `repositorios[].ruta`. En uno anterior, el equipo la deduce de su propia ubicación dentro de ese mismo destino.
- **Las copias derivadas** siguen haciéndose (son tareas del equipo), pero no se recuperan en la configuración. El resultado lo dice.
- **Quitar el viejo.** Hoy no había forma de quitar de la consola un equipo dado de alta que ya no contesta («Dar de baja» es una orden que nunca le llegaría). Ruta nueva `POST …/equipos/{e}/sustituido`: el servidor la acepta si el viejo no está conectado y el nuevo tiene una orden `recuperar_configuracion` hecha después del último contacto del viejo. Cancela sus órdenes sin aplicar y no le pide nada al almacén. Se ofrece al terminar de recuperar y en la ficha del viejo cuando el equipo conectado de su mismo nombre ya tiene repositorios.
- **En las demás consolas** (0.8.5): allí sale el mismo aviso en la ficha del viejo en cuanto el nuevo se conecta a esa consola, y «Quitar de la consola» funciona aunque la orden se mandara desde otra: el servidor mira también el historial común del equipo nuevo (la entrada `orden` de `recuperar_configuracion` hecha). En la 0.8.4 contestaba «aún no ha recuperado su configuración» y el viejo no se podía quitar ahí. Necesita que el historial del equipo llegue a esa consola (unos minutos tras conectarlo).
- **No hecho:** marcar el viejo como «Sustituido por…» en las demás consolas sin que nadie entre en su ficha.

