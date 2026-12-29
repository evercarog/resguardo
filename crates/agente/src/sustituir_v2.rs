//! 16ab (docs/sustituir-equipo.md): «Este equipo sustituye a…». Un equipo que perdió su
//! vínculo (`servidor.bin`) y se volvió a vincular entra como nuevo, sin copias en la consola,
//! aunque sigue copiando con `agent.json` y `secrets.bin`. La orden `recuperar_configuracion
//! { equipo, seq, cifrado }` trae la configuración cifrada que la consola guarda del equipo
//! viejo; este equipo la abre con su `K_cfg` (la misma del cliente) y recupera solo los
//! repositorios que **ya tiene** en `agent.json` con el mismo id y la misma ubicación, con su
//! contraseña en `secrets.bin`. No crea, no inicializa y no borra nada en ningún destino, y
//! con los mismos ids cada entrada de `agent.json` se sustituye por la suya: sin duplicados.

use crate::agent::Secret;
use crate::gestion_v2::{ubicacion, Destino, RepoV2, Retencion};
use crate::servidor_v2::Vinculo;
use base64::Engine;
use serde_json::{json, Value};
use std::collections::HashMap;

const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;

/// Lo que hace falta de cada repositorio de `agent.json` para cuadrarlo.
#[derive(Debug, Clone, Default)]
pub struct Local {
    pub id: String,
    pub location: String,
    pub rest_username: Option<String>,
    pub cacert: Option<String>,
}

impl From<&crate::agent::AgentRepo> for Local {
    fn from(r: &crate::agent::AgentRepo) -> Self {
        Local { id: r.id.clone(), location: r.location.clone(), rest_username: r.rest_username.clone(), cacert: r.cacert.clone() }
    }
}

/// Lo que se recupera y lo que se deja fuera (con el motivo, sin rutas ni secretos).
#[derive(Debug, Default)]
pub struct Cuadre {
    pub repos: Vec<RepoV2>,
    pub destinos: Vec<Destino>,
    /// `(nombre, motivo)`.
    pub fuera: Vec<(String, String)>,
}

/// Cuadra el documento del equipo viejo con lo que este equipo tiene. Sin disco: `repos` es
/// `agent.json`, `secretos` los de `secrets.bin` y `leer_ca` lee la autoridad de una ruta.
pub fn cuadrar(doc: &Value, repos: &[Local], secretos: &HashMap<String, Secret>, leer_ca: &dyn Fn(&str) -> Option<String>) -> Cuadre {
    let mut out = Cuadre::default();
    let destinos_doc: Vec<&Value> = doc["destinos"].as_array().map(|a| a.iter().collect()).unwrap_or_default();
    for r in doc["repositorios"].as_array().into_iter().flatten() {
        let id = r["id"].as_str().unwrap_or_default();
        let nombre = r["nombre"].as_str().filter(|n| !n.trim().is_empty()).unwrap_or(id).to_string();
        let mut fuera = |motivo: &str| out.fuera.push((nombre.clone(), motivo.to_string()));
        if !crate::gestion_v2::id_valido(id) {
            fuera("su id no es válido");
            continue;
        }
        let Some(local) = repos.iter().find(|x| x.id == id) else {
            fuera("este equipo no lo tiene");
            continue;
        };
        let Some(sec) = secretos.get(id).filter(|s| !s.password.is_empty()) else {
            fuera("este equipo no tiene su contraseña");
            continue;
        };
        let destino_id = r["destino"].as_str().unwrap_or_default();
        let Some(d) = destinos_doc.iter().find(|d| d["id"] == destino_id) else {
            fuera("falta su destino en la configuración");
            continue;
        };
        let tipo = d["tipo"].as_str().unwrap_or_default();
        // Solo los destinos cuyas credenciales siguen en este equipo: una carpeta o un
        // servidor de copias (usuario en agent.json, contraseña en secrets.bin). En una nube o
        // en S3/B2 faltan datos que solo estaban en el vínculo.
        if tipo != "local" && tipo != "rest" {
            fuera("su destino no es una carpeta ni un servidor de copias: vuelve a ponerlo desde la consola");
            continue;
        }
        let destino = match out.destinos.iter().find(|x| x.id == destino_id) {
            Some(x) => x.clone(),
            None => Destino {
                id: destino_id.to_string(),
                nombre: d["nombre"].as_str().unwrap_or(destino_id).to_string(),
                tipo: tipo.to_string(),
                donde: d["donde"].as_str().unwrap_or_default().to_string(),
                usuario: if tipo == "rest" { local.rest_username.clone() } else { None },
                secreto: if tipo == "rest" { sec.rest_password.clone() } else { None },
                ca_pem: local.cacert.as_deref().and_then(leer_ca),
                ..Default::default()
            },
        };
        // La prueba de que es el mismo repositorio: la ubicación que daría el destino, con su
        // id o con su carpeta propia (renombrada o adoptada: `ruta` en el documento o, en uno
        // anterior, lo que queda de la ubicación de este equipo dentro de ese mismo destino).
        let Some(ruta) = ruta_en(&destino, id, r["ruta"].as_str(), &local.location) else {
            fuera("este equipo lo tiene en otro sitio");
            continue;
        };
        // Un mismo destino con otro usuario o contraseña en otro repositorio: no se mezclan.
        if out.destinos.iter().any(|x| x.id == destino.id && (x.usuario != destino.usuario || x.secreto != destino.secreto)) {
            fuera("su destino tiene otras credenciales en este equipo");
            continue;
        }
        if !out.destinos.iter().any(|x| x.id == destino.id) {
            out.destinos.push(destino);
        }
        let retencion: Option<Retencion> = serde_json::from_value(r["retencion"].clone()).ok().flatten();
        out.repos.push(RepoV2 {
            id: id.to_string(),
            nombre: nombre.clone(),
            destino: destino_id.to_string(),
            contrasena: sec.password.clone(),
            retencion,
            ubicacion_origen: (ruta != id).then_some(ruta),
            ..Default::default()
        });
    }
    out
}

/// La carpeta del repositorio en el destino si con ella sale exactamente la ubicación que tiene
/// este equipo: su id, la `ruta` del documento o lo que queda tras la base del destino.
fn ruta_en(d: &Destino, id: &str, ruta_doc: Option<&str>, location: &str) -> Option<String> {
    const SEP: [char; 2] = ['/', '\\'];
    let base = ubicacion(d, "").ok();
    let resto = base.as_deref().and_then(|b| location.strip_prefix(b.trim_end_matches(SEP))).map(|x| x.trim_start_matches(SEP).to_string());
    let probar = [Some(id.to_string()), ruta_doc.map(str::to_string), resto];
    probar.into_iter().flatten().find(|ruta| {
        !ruta.is_empty() && !ruta.split(SEP).any(|p| p.is_empty() || p == "." || p == "..") && ubicacion(d, ruta).ok().as_deref() == Some(location)
    })
}

/// Las copias del documento que van a los repositorios recuperados.
pub fn copias_recuperadas(doc: &Value, repos: &[RepoV2]) -> Value {
    let mut cfg = doc.clone();
    if let Some(o) = cfg.as_object_mut() {
        o.remove("repositorios");
        o.remove("destinos");
    }
    let dentro = |id: &str| repos.iter().any(|r| r.id == id);
    if let Some(copias) = cfg["copias"].as_array_mut() {
        copias.retain(|k| dentro(k["repo"].as_str().unwrap_or_default()));
    }
    for clave in ["verificaciones", "pruebas_restauracion"] {
        if let Some(m) = cfg[clave].as_object_mut() {
            m.retain(|repo, _| dentro(repo));
        }
    }
    cfg
}

/// `recuperar_configuracion { equipo, seq, cifrado }` (clave de administración, sin espera).
pub fn recuperar_configuracion(v: &mut Vinculo, c: &Value) -> Result<String, String> {
    let viejo = c["equipo"].as_str().unwrap_or_default();
    if !crate::gestion_v2::id_valido(viejo) || viejo == v.equipo_id {
        return Err("Di de qué otro equipo es la configuración.".into());
    }
    let seq = c["seq"].as_u64().ok_or("Falta el número de la configuración (seq).")?;
    let cifrado = B64.decode(c["cifrado"].as_str().unwrap_or_default()).map_err(|_| "La configuración no viene bien.")?;
    let tiene = !v.repos_v2.is_empty() || v.config_v1.as_ref().and_then(|c| c["copias"].as_array()).is_some_and(|a| !a.is_empty());
    if tiene {
        return Err("Este equipo ya tiene repositorios o copias en la consola: solo se recupera en un equipo sin ninguno.".into());
    }
    let k = v
        .k_cfg
        .as_deref()
        .and_then(|k| B64.decode(k).ok())
        .and_then(|k| <[u8; 32]>::try_from(k).ok())
        .ok_or("Este equipo aún no tiene la clave del cliente: dalo de alta antes.")?;
    let claro = resguardo_protocolo::simetrico::descifrar_config(&k, viejo, seq, &cifrado)
        .map_err(|_| "La configuración no se abre con la clave de este cliente: ¿es de otro cliente o de otro equipo?")?;
    let doc: Value = serde_json::from_slice(&claro).map_err(|_| "La configuración no se entiende.")?;
    let cuadre = cuadrar(&doc, &crate::agent::load_config().repos.iter().map(Local::from).collect::<Vec<_>>(), &crate::agent::load_secrets()?, &|ruta| {
        std::fs::read_to_string(ruta).ok()
    });
    if cuadre.repos.is_empty() {
        let motivos = cuadre.fuera.iter().map(|(n, m)| format!("«{n}»: {m}")).collect::<Vec<_>>().join("; ");
        return Err(format!(
            "No hay nada que recuperar: ningún repositorio de esa configuración cuadra con lo que tiene este equipo{}.",
            if motivos.is_empty() { String::new() } else { format!(" ({motivos})") }
        ));
    }
    let antes = (v.repos_v2.clone(), v.destinos.clone());
    v.repos_v2 = cuadre.repos.clone();
    v.destinos = cuadre.destinos.clone();
    let cfg = copias_recuperadas(&doc, &cuadre.repos);
    let n_copias = cfg["copias"].as_array().map_or(0, Vec::len);
    if let Err(e) = crate::gestion_v2::aplicar_config_recuperada(v, &json!({ "config": cfg })) {
        (v.repos_v2, v.destinos) = antes;
        return Err(e);
    }
    crate::agent::log(&format!("Configuración recuperada de un equipo anterior ({viejo}): {} repositorios y {n_copias} copias.", cuadre.repos.len()));
    let mut m = format!(
        "Recuperados {} y {}.",
        if cuadre.repos.len() == 1 { "1 repositorio".to_string() } else { format!("{} repositorios", cuadre.repos.len()) },
        if n_copias == 1 { "1 copia".to_string() } else { format!("{n_copias} copias") }
    );
    if !cuadre.fuera.is_empty() {
        m.push_str(" No se recuperaron: ");
        m.push_str(&cuadre.fuera.iter().map(|(n, mo)| format!("«{n}» ({mo})")).collect::<Vec<_>>().join(", "));
        m.push('.');
    }
    if doc["repositorios"].as_array().into_iter().flatten().any(|r| r.get("derivadas").is_some_and(|d| d.as_array().is_some_and(|a| !a.is_empty()))) {
        m.push_str(" Sus copias derivadas siguen haciéndose; para verlas y cambiarlas en la consola, vuelve a ponerlas.");
    }
    Ok(m)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crypto_box::aead::{AeadCore, OsRng};

    fn repo(id: &str, location: &str) -> Local {
        Local { id: id.into(), location: location.into(), rest_username: Some("u-viejo".into()), cacert: Some("ca.pem".into()) }
    }

    fn secreto(p: &str) -> Secret {
        Secret { password: p.into(), rest_password: Some("rp".into()), ..Default::default() }
    }

    fn doc() -> Value {
        json!({
            "v": 1,
            "copias": [
                { "id": "copia-1", "repo": "datos", "nombre": "Datos cada hora" },
                { "id": "copia-2", "repo": "otro", "nombre": "Otro" },
            ],
            "verificaciones": { "datos": {}, "otro": {} },
            "repositorios": [
                { "id": "datos", "nombre": "Datos", "destino": "almacen", "retencion": null },
                { "id": "otro", "nombre": "Otro", "destino": "almacen" },
                { "id": "nube", "nombre": "En la nube", "destino": "dropbox" },
            ],
            "destinos": [
                { "id": "almacen", "nombre": "Almacén", "tipo": "rest", "donde": "https://192.0.2.10:8000/u-viejo" },
                { "id": "dropbox", "nombre": "Dropbox", "tipo": "nube", "donde": "Copias" },
            ],
        })
    }

    #[test]
    fn recupera_solo_lo_que_cuadra() {
        let repos = vec![
            repo("datos", "rest:https://192.0.2.10:8000/u-viejo/datos"),
            // En otro sitio: no es el mismo repositorio.
            repo("otro", "rest:https://192.0.2.99:8000/u-viejo/otro"),
            repo("nube", "rclone:x:Copias/nube"),
        ];
        let secretos: HashMap<String, Secret> =
            [("datos", "p1"), ("otro", "p2"), ("nube", "p3")].into_iter().map(|(k, p)| (k.to_string(), secreto(p))).collect();
        let c = cuadrar(&doc(), &repos, &secretos, &|_| Some("PEM".into()));
        assert_eq!(c.repos.len(), 1);
        assert_eq!((c.repos[0].id.as_str(), c.repos[0].contrasena.as_str()), ("datos", "p1"));
        let d = &c.destinos[0];
        assert_eq!((d.usuario.as_deref(), d.secreto.as_deref(), d.ca_pem.as_deref()), (Some("u-viejo"), Some("rp"), Some("PEM")));
        let motivos: Vec<&str> = c.fuera.iter().map(|(_, m)| m.as_str()).collect();
        assert!(motivos.iter().any(|m| m.contains("otro sitio")), "{motivos:?}");
        assert!(motivos.iter().any(|m| m.contains("ni un servidor de copias")), "{motivos:?}");
        let cfg = copias_recuperadas(&doc(), &c.repos);
        assert_eq!(cfg["copias"].as_array().unwrap().len(), 1);
        assert_eq!(cfg["copias"][0]["id"], "copia-1", "el mismo id de copia: sustituye a la de agent.json");
        assert!(cfg["verificaciones"].get("otro").is_none() && cfg.get("repositorios").is_none());
    }

    #[test]
    fn con_la_carpeta_renombrada_tambien() {
        let repos = vec![repo("datos", "rest:https://192.0.2.10:8000/u-viejo/datos-legible")];
        let secretos: HashMap<String, Secret> = [("datos".to_string(), secreto("p1"))].into_iter().collect();
        let c = cuadrar(&doc(), &repos, &secretos, &|_| None);
        assert_eq!(c.repos[0].ubicacion_origen.as_deref(), Some("datos-legible"));
        // Otro servidor con el mismo final de ruta: no.
        let otro = vec![repo("datos", "rest:https://192.0.2.99:8000/u-viejo/datos-legible")];
        assert!(cuadrar(&doc(), &otro, &secretos, &|_| None).repos.is_empty());
    }

    #[test]
    fn sin_contrasena_o_sin_repositorio_no_se_recupera() {
        let repos = vec![repo("datos", "rest:https://192.0.2.10:8000/u-viejo/datos")];
        let c = cuadrar(&doc(), &repos, &HashMap::new(), &|_| None);
        assert!(c.repos.is_empty());
        assert!(c.fuera.iter().any(|(n, m)| n == "Datos" && m.contains("contraseña")));
        assert!(c.fuera.iter().any(|(n, m)| n == "Otro" && m.contains("no lo tiene")));
    }

    #[test]
    fn no_abre_lo_de_otro_equipo_ni_con_otra_clave() {
        // Al azar, como los de verdad (y para que CodeQL no los tome por claves escritas en el código).
        let k = crypto_box::SecretKey::generate(&mut OsRng).to_bytes();
        let nonce: [u8; 24] = crypto_box::SalsaBox::generate_nonce(&mut OsRng).into();
        let cifrado = resguardo_protocolo::simetrico::cifrar_config(&k, "viejo", 3, b"{}", &nonce);
        let mut v = Vinculo { equipo_id: "nuevo".into(), k_cfg: Some(B64.encode(k)), ..Default::default() };
        let orden = |equipo: &str, seq: u64| json!({ "equipo": equipo, "seq": seq, "cifrado": B64.encode(&cifrado) });
        assert!(recuperar_configuracion(&mut v, &orden("otro", 3)).unwrap_err().contains("no se abre"));
        assert!(recuperar_configuracion(&mut v, &orden("viejo", 4)).unwrap_err().contains("no se abre"));
        assert!(recuperar_configuracion(&mut v, &orden("nuevo", 3)).unwrap_err().contains("otro equipo"));
        v.k_cfg = Some(B64.encode([8u8; 32]));
        assert!(recuperar_configuracion(&mut v, &orden("viejo", 3)).unwrap_err().contains("no se abre"));
        // Con repositorios ya gestionados, no mezcla.
        v.k_cfg = Some(B64.encode(k));
        v.repos_v2.push(RepoV2 { id: "x".into(), ..Default::default() });
        assert!(recuperar_configuracion(&mut v, &orden("viejo", 3)).unwrap_err().contains("ya tiene"));
    }
}
