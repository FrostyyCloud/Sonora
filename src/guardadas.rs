// Músicas guardadas: o que tocou inteiro fica no PC e toca de novo sem pedir nada ao YouTube.
// O arquivo é montado com os mesmos pedaços que o player já recebeu, então não gasta pedido extra.
use crate::api::{ApiErr, R};
use crate::store::*;
use crate::yt::Source;
use axum::{extract::State as St, Json};
use serde_json::{json, Map, Value};
use std::{collections::HashMap, fs, io::{Seek, SeekFrom, Write}, path::{Path, PathBuf}, sync::{Arc, Mutex}};

type S = St<Arc<State>>;
/// Arquivo sendo montado. `tem` são os trechos que já chegaram, em ordem e sem encostar um no outro.
struct Parte { file: fs::File, path: PathBuf, size: u64, itag: u32, tem: Vec<(u64, u64)>, info: Value, vez: u64 }
static PARTES: Mutex<Option<HashMap<String, Parte>>> = Mutex::new(None);
static LISTA: Mutex<Option<(PathBuf, Map<String, Value>)>> = Mutex::new(None);
const ABERTAS: usize = 5; // a de agora, a que está saindo no crossfade, e as que estão sendo adiantadas

fn dir(root: &Path) -> PathBuf { root.join("guardadas") }
fn com_lista<T>(root: &Path, f: impl FnOnce(&mut Map<String, Value>) -> (T, bool)) -> T {
    let file = dir(root).join("lista.json");
    let mut g = LISTA.lock().unwrap();
    if g.as_ref().map_or(true, |(p, _)| *p != file) {
        *g = Some((file.clone(), read_json(&file, json!({})).as_object().cloned().unwrap_or_default()));
    }
    let m = &mut g.as_mut().unwrap().1;
    let (r, mudou) = f(m);
    if mudou { write_json(&file, &Value::Object(m.clone()), true); }
    r
}
pub fn ligado(st: &State) -> bool { st.cfg.lock().unwrap()["keepSongs"] != json!(false) }
fn limite(st: &State) -> u64 { (st.cfg.lock().unwrap()["keepLimitGb"].as_f64().unwrap_or(5.0).clamp(0.5, 200.0) * 1e9) as u64 }

/// Ao abrir: joga fora os pedaços que ficaram pela metade.
pub fn iniciar(root: &Path) {
    for f in fs::read_dir(dir(root)).into_iter().flatten().flatten() {
        if f.path().extension().is_some_and(|e| e == "parte") { let _ = fs::remove_file(f.path()); }
    }
}
/// Música guardada, no mesmo formato de uma baixada. `tocou`: conta como uso, e ela sai por último.
pub fn pega(st: &State, id: &str, tocou: bool) -> Option<Value> {
    com_lista(&st.root, |m| {
        let Some(d) = m.get_mut(id) else { return (None, false) };
        if fs::metadata(s(d, "file")).map(|f| f.len()).ok() != d["size"].as_u64() { m.remove(id); return (None, true); }
        if tocou { d["usada"] = json!(now_ms()); }
        (Some(d.clone()), tocou)
    })
}
/// Baixada ou guardada: qualquer uma toca sem internet.
pub fn no_pc(st: &State, id: &str) -> Option<Value> {
    crate::downloads::local_file(st, id).or_else(|| pega(st, id, false))
}

/// O arquivo desta música ainda está chegando?
pub fn chegando(id: &str) -> bool { PARTES.lock().unwrap().as_ref().is_some_and(|p| p.contains_key(id)) }

fn junta(tem: &mut Vec<(u64, u64)>, a: u64, b: u64) {
    tem.push((a, b));
    tem.sort_unstable();
    let mut out: Vec<(u64, u64)> = Vec::with_capacity(tem.len());
    for &(a, b) in tem.iter() {
        match out.last_mut() { Some(u) if a <= u.1 => u.1 = u.1.max(b), _ => out.push((a, b)) }
    }
    *tem = out;
}
/// Um pedaço que acabou de passar para o player. Quando o último chega, a música vira guardada.
pub fn trecho(st: &State, id: &str, src: &Source, pos: u64, dados: &[u8]) {
    if dados.is_empty() || src.size == 0 || pos + dados.len() as u64 > src.size || !ligado(st) { return; }
    let mut g = PARTES.lock().unwrap();
    let ps = g.get_or_insert_with(HashMap::new);
    if ps.get(id).is_some_and(|p| p.size != src.size || p.itag != src.itag) {
        if let Some(p) = ps.remove(id) { drop(p.file); let _ = fs::remove_file(p.path); }
    }
    let vez = now_ms() as u64;
    if !ps.contains_key(id) {
        if pega(st, id, false).is_some() { return; }
        while ps.len() >= ABERTAS {
            let Some(k) = ps.iter().min_by_key(|(_, p)| p.vez).map(|(k, _)| k.clone()) else { break };
            if let Some(p) = ps.remove(&k) { drop(p.file); let _ = fs::remove_file(p.path); }
        }
        let _ = fs::create_dir_all(dir(&st.root));
        let path = dir(&st.root).join(format!("{id}.parte"));
        let Ok(file) = fs::File::create(&path) else { return };
        let format = if src.mime.contains("webm") { "webm" } else { "m4a" };
        let info = json!({ "codec": src.codec, "bitrate": src.bitrate, "loudnessDb": src.loudness_db, "sampleRate": src.rate, "channels": src.channels, "itag": src.itag, "mime": src.mime, "format": format, "size": src.size });
        ps.insert(id.to_string(), Parte { file, path, size: src.size, itag: src.itag, tem: vec![], info, vez });
    }
    let p = ps.get_mut(id).unwrap();
    p.vez = vez;
    if p.file.seek(SeekFrom::Start(pos)).and_then(|_| p.file.write_all(dados)).is_err() {
        // disco cheio ou sem permissão: a música toca igual, só não fica guardada
        if let Some(p) = ps.remove(id) { drop(p.file); let _ = fs::remove_file(p.path); }
        return;
    }
    junta(&mut p.tem, pos, pos + dados.len() as u64);
    if p.tem != [(0, p.size)] { return; }
    let p = ps.remove(id).unwrap();
    drop(g);
    drop(p.file);
    let file = p.path.with_extension(s(&p.info, "format"));
    if fs::rename(&p.path, &file).is_err() { let _ = fs::remove_file(&p.path); return; }
    let mut d = p.info;
    d["file"] = json!(file.to_string_lossy());
    d["usada"] = json!(now_ms());
    let sem_volume = d["loudnessDb"].is_null();
    com_lista(&st.root, |m| { m.insert(id.to_string(), d); ((), true) });
    aparar(st, id);
    if sem_volume { mede_volume(st.root.clone(), id.to_string(), file); }
}
/// Pela conta o YouTube não diz o volume da música. O ffmpeg mede, e assim todas tocam na mesma altura.
fn mede_volume(root: PathBuf, id: String, file: PathBuf) {
    tokio::spawn(async move {
        let mut c = tokio::process::Command::new(crate::downloads::ffmpeg_path());
        c.args(["-hide_banner", "-nostats", "-i"]).arg(&file).args(["-map", "0:a:0", "-af", "ebur128=framelog=verbose", "-f", "null", "-"]);
        #[cfg(windows)]
        c.creation_flags(0x0800_0000 | 0x0000_4000); // sem janela, prioridade abaixo do normal
        let Ok(o) = c.output().await else { return };
        let Some(db) = volume(&String::from_utf8_lossy(&o.stderr)) else { return };
        com_lista(&root, |m| { if let Some(d) = m.get_mut(&id) { d["loudnessDb"] = json!(db); } ((), true) });
    });
}
/// O resumo do ffmpeg traz "I: -9.3 LUFS". O YouTube conta a partir de -14.
fn volume(saida: &str) -> Option<f64> {
    let i: f64 = saida.lines().rev().find_map(|l| l.trim().strip_prefix("I:")?.trim().strip_suffix("LUFS")?.trim().parse().ok())?;
    (i > -60.0).then(|| ((i + 14.0) * 10.0).round() / 10.0)
}
/// Passou do limite: sai a que não toca há mais tempo. A que acabou de chegar fica.
fn aparar(st: &State, fica: &str) {
    let max = limite(st);
    com_lista(&st.root, |m| {
        let fora = saem(m, max, fica);
        for k in &fora {
            if let Some(d) = m.remove(k) { let _ = fs::remove_file(s(&d, "file")); }
        }
        ((), !fora.is_empty())
    });
}
/// Quem sai para caber no limite, da menos usada para a mais usada.
fn saem(m: &Map<String, Value>, max: u64, fica: &str) -> Vec<String> {
    let tam = |d: &Value| d["size"].as_u64().unwrap_or(0);
    let mut soma: u64 = m.values().map(tam).sum();
    let mut ordem: Vec<_> = m.iter().filter(|(k, _)| *k != fica).collect();
    ordem.sort_by_key(|(_, d)| d["usada"].as_i64().unwrap_or(0));
    let mut fora = vec![];
    for (k, d) in ordem {
        if soma <= max { break; }
        soma -= tam(d);
        fora.push(k.clone());
    }
    fora
}

/// GET /api/guardadas
pub async fn lista(St(st): S) -> R {
    let (ids, size) = com_lista(&st.root, |m| ((m.keys().cloned().collect::<Vec<_>>(), m.values().filter_map(|d| d["size"].as_u64()).sum::<u64>()), false));
    Ok(Json(json!({ "ids": ids, "size": size, "limit": limite(&st), "on": ligado(&st) })))
}
/// POST /api/guardadas/limpar: apaga só o que o próprio Sonora guardou. As baixadas não mudam.
pub async fn limpar(St(st): S) -> R {
    let n = com_lista(&st.root, |m| {
        let n = m.len();
        m.retain(|_, d| fs::remove_file(s(d, "file")).is_err() && Path::new(&s(d, "file")).exists());
        (n - m.len(), true)
    });
    Ok(Json(json!({ "ok": true, "apagadas": n })))
}
/// POST /api/guardadas/limite: vale já para o que está guardado.
pub async fn ajustar(St(st): S, Json(b): Json<Value>) -> R {
    let gb = b["gb"].as_f64().filter(|x| (0.5..=200.0).contains(x)).ok_or_else(|| ApiErr("Limite inválido".into()))?;
    let mut p = Map::new();
    p.insert("keepLimitGb".into(), json!(gb));
    st.save_cfg(&p);
    aparar(&st, "");
    lista(St(st)).await
}

#[cfg(test)]
mod testes {
    use super::*;
    #[test]
    fn so_fecha_quando_chega_tudo() {
        let mut t = vec![];
        junta(&mut t, 0, 10);
        junta(&mut t, 20, 30);
        assert_eq!(t, [(0, 10), (20, 30)]);
        junta(&mut t, 5, 20);
        assert_eq!(t, [(0, 30)]);
        junta(&mut t, 2, 4);
        assert_eq!(t, [(0, 30)]);
    }
    #[test]
    fn le_o_volume_do_ffmpeg() {
        let s = "[Parsed_ebur128_0 @ 0] Summary:\n\n  Integrated loudness:\n    I:          -8.7 LUFS\n    Threshold: -19.0 LUFS\n\n  Loudness range:\n    LRA:         5.1 LU\n";
        assert_eq!(volume(s), Some(5.3));
        assert_eq!(volume("I: -70.0 LUFS"), None, "silêncio não conta");
        assert_eq!(volume("nada"), None);
    }
    #[test]
    fn limite_tira_a_menos_usada() {
        let m = json!({ "a": { "size": 10, "usada": 3 }, "b": { "size": 10, "usada": 1 }, "c": { "size": 10, "usada": 2 }, "nova": { "size": 10, "usada": 0 } });
        let m = m.as_object().unwrap();
        assert!(saem(m, 40, "nova").is_empty());
        assert_eq!(saem(m, 25, "nova"), ["b", "c"]);
        assert_eq!(saem(m, 5, "nova"), ["b", "c", "a"]);
    }
}
