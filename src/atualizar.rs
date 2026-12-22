// Atualização automática: olha a última versão publicada no GitHub, baixa por trás, confere e instala.
// O endereço é fixo no programa: nada na tela ou na rede local consegue trocar de onde o app se atualiza.
use crate::api::{ApiErr, R};
use crate::store::{now_ms, read_json, s, write_json, State};
use axum::{extract::State as St, Json};
use futures::StreamExt;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{io::Write, path::{Path, PathBuf}, sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex}, time::Duration};

const CHANNEL: &str = include_str!("../installer/canal.txt");
const NOW: &str = env!("CARGO_PKG_VERSION");
const EVERY: Duration = Duration::from_secs(6 * 3600);
const MAX: u64 = 600 * 1024 * 1024;
static VIEW: Mutex<Option<Value>> = Mutex::new(None);
static BUSY: AtomicBool = AtomicBool::new(false);

fn channel() -> String {
    // só no build de teste dá para apontar para outro lugar
    if cfg!(debug_assertions) { if let Ok(u) = std::env::var("SONORA_UPDATE_URL") { return u; } }
    CHANNEL.trim().to_string()
}
fn set(status: &str, available: Value, error: Value) {
    *VIEW.lock().unwrap() = Some(json!({ "status": status, "available": available, "progress": 0, "error": error, "checkedAt": now_ms() }));
}
/// Só o app instalado se atualiza; cópia de teste não mexe na instalação da pessoa.
fn installed() -> bool {
    std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.join("uninstall.ps1").exists())).unwrap_or(false)
}
fn newer(a: &str, b: &str) -> bool {
    let p = |x: &str| x.split('-').next().unwrap_or("").split('.').map(|n| n.parse::<u32>().unwrap_or(0)).collect::<Vec<_>>();
    p(a) > p(b)
}
fn folder(root: &Path) -> PathBuf { root.join("atualizacao") }

/// Lê o manifesto e só aceita o que faz sentido.
fn manifest(text: &str) -> Result<Value, String> {
    let m: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|_| "O aviso de versão veio quebrado.".to_string())?;
    let (hash, size) = (s(&m, "sha256").to_lowercase(), m["size"].as_u64().unwrap_or(0));
    let version = s(&m, "version");
    if version.is_empty() || !version.chars().all(|c| c.is_ascii_digit() || c == '.') { return Err("O aviso de versão veio sem número.".into()); }
    if hash.len() != 64 || !hash.chars().all(|c| c.is_ascii_hexdigit()) || size == 0 || size > MAX { return Err("O aviso de versão veio incompleto.".into()); }
    if s(&m, "file") != "SonoraSetup.exe" { return Err("O aviso de versão aponta para outro arquivo.".into()); }
    Ok(json!({ "version": version, "sha256": hash, "size": size, "notes": m["notes"], "date": m["date"] }))
}
fn hash_file(p: &Path) -> Option<String> {
    let mut f = std::fs::File::open(p).ok()?;
    let mut h = Sha256::new();
    std::io::copy(&mut f, &mut h).ok()?;
    Some(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}
/// Instalador já baixado, mais novo que este app e com a conta certa.
fn ready(root: &Path) -> Option<(PathBuf, Value)> {
    let m = read_json(&folder(root).join("pronta.json"), Value::Null);
    let exe = folder(root).join("SonoraSetup.exe");
    (newer(&s(&m, "version"), NOW) && hash_file(&exe)? == s(&m, "sha256")).then_some((exe, m))
}

async fn look() -> Result<Value, String> {
    let url = channel();
    if url.is_empty() { return Err("As atualizações ainda não foram ligadas nesta versão.".into()); }
    let r = crate::net::http().get(&url).timeout(Duration::from_secs(20)).send().await.map_err(|_| "Sem internet para procurar atualização.".to_string())?;
    if r.status().as_u16() == 404 { return Err("Nenhuma versão publicada ainda.".into()); }
    if !r.status().is_success() { return Err(format!("O GitHub não respondeu direito ({}).", r.status().as_u16())); }
    manifest(&r.text().await.map_err(|e| e.to_string())?)
}
async fn download(root: &Path, m: &Value) -> Result<(), String> {
    let dir = folder(root);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let part = dir.join("SonoraSetup.part");
    let url = channel();
    let url = format!("{}/SonoraSetup.exe", url.rsplit_once('/').map(|x| x.0).unwrap_or(""));
    let r = crate::net::http().get(url).timeout(Duration::from_secs(3600)).send().await.map_err(|e| e.to_string())?;
    if !r.status().is_success() { return Err(format!("O arquivo da atualização não abriu ({}).", r.status().as_u16())); }
    let size = m["size"].as_u64().unwrap_or(0);
    let (mut got, mut h) = (0u64, Sha256::new());
    let mut f = std::io::BufWriter::new(std::fs::File::create(&part).map_err(|e| e.to_string())?);
    let mut st = r.bytes_stream();
    while let Some(c) = st.next().await {
        let c = c.map_err(|_| "A internet caiu no meio do download.".to_string())?;
        got += c.len() as u64;
        if got > size { break; }
        h.update(&c);
        f.write_all(&c).map_err(|e| e.to_string())?;
        if let Some(v) = VIEW.lock().unwrap().as_mut() { v["progress"] = json!(got as f64 / size as f64); }
    }
    f.flush().map_err(|e| e.to_string())?;
    drop(f);
    let hash: String = h.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if got != size || hash != s(m, "sha256") {
        let _ = std::fs::remove_file(&part);
        return Err("O arquivo baixado não confere com o publicado. Nada foi instalado.".into());
    }
    let _ = std::fs::remove_file(dir.join("pronta.json"));
    std::fs::rename(&part, dir.join("SonoraSetup.exe")).map_err(|e| e.to_string())?;
    let mut ok = m.clone();
    ok["tries"] = json!(0);
    write_json(&dir.join("pronta.json"), &ok, false);
    Ok(())
}
async fn run(root: &Path, fetch: bool) {
    if BUSY.swap(true, Ordering::SeqCst) { return; }
    match look().await {
        Err(e) => set("erro", Value::Null, json!(e)),
        Ok(m) if !newer(&s(&m, "version"), NOW) => {
            let _ = std::fs::remove_file(folder(root).join("SonoraSetup.exe")); // sobra da atualização anterior
            let _ = std::fs::remove_file(folder(root).join("pronta.json"));
            set("atualizado", Value::Null, Value::Null);
        }
        Ok(m) => {
            if ready(root).map_or(false, |(_, r)| r["sha256"] == m["sha256"]) { set("pronto", m, Value::Null); }
            else if !fetch { set("disponivel", m, Value::Null); }
            else {
                set("baixando", m.clone(), Value::Null);
                match download(root, &m).await { Ok(()) => set("pronto", m, Value::Null), Err(e) => set("disponivel", m, json!(e)) }
            }
        }
    }
    BUSY.store(false, Ordering::SeqCst);
}
fn auto(st: &State) -> bool { st.cfg.lock().unwrap()["autoUpdate"].as_bool().unwrap_or(true) }

/// Procura sozinho pouco depois de abrir e a cada 6 horas.
pub async fn watch(st: Arc<State>) {
    tokio::time::sleep(Duration::from_secs(25)).await;
    loop {
        if auto(&st) && !channel().is_empty() && (installed() || std::env::var("SONORA_UPDATE_URL").is_ok()) { run(&st.root, true).await; }
        tokio::time::sleep(EVERY).await;
    }
}

/// Abre o instalador sem perguntas. Ele fecha o Sonora, troca os arquivos e, se pedido, abre de novo.
fn launch(root: &Path, reopen: bool) -> Result<(), String> {
    if !installed() { return Err("Só o Sonora instalado se atualiza sozinho.".into()); }
    let (exe, mut m) = ready(root).ok_or("Não há atualização pronta.")?;
    m["tries"] = json!(m["tries"].as_i64().unwrap_or(0) + 1);
    write_json(&folder(root).join("pronta.json"), &m, false);
    let args = format!("/Q /C:\"powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File install.ps1 -Silent -NoShortcuts {}\"", if reopen { "-Aviso" } else { "-NoLaunch" });
    let mut c = std::process::Command::new(exe);
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; c.raw_arg(args); }
    c.spawn().map(|_| ()).map_err(|e| e.to_string())
}
/// Ao abrir: se ficou uma atualização pronta, instala antes. Tenta uma vez só, para nunca travar a abertura.
pub fn on_start(st: &State) -> bool {
    let m = read_json(&folder(&st.root).join("pronta.json"), Value::Null);
    installed() && auto(st) && m["tries"].as_i64() == Some(0) && launch(&st.root, true).is_ok()
}
/// Ao fechar a janela: instala por trás, sem reabrir.
pub fn on_close(st: &State) {
    if installed() && auto(st) { let _ = launch(&st.root, false); }
}

pub async fn get(St(st): St<Arc<State>>) -> R {
    let mut v = VIEW.lock().unwrap().clone().unwrap_or(json!({ "status": "ocioso", "available": null, "progress": 0, "error": null }));
    v["current"] = json!(NOW);
    v["canInstall"] = json!(installed());
    v["autoUpdate"] = json!(auto(&st));
    Ok(Json(v))
}
pub async fn check(St(st): St<Arc<State>>) -> R {
    run(&st.root, false).await;
    get(St(st)).await
}
pub async fn fetch(St(st): St<Arc<State>>) -> R {
    let st2 = st.clone();
    tokio::spawn(async move { run(&st2.root, true).await });
    tokio::time::sleep(Duration::from_millis(300)).await;
    get(St(st)).await
}
pub async fn install(St(st): St<Arc<State>>) -> R {
    launch(&st.root, true).map_err(ApiErr)?;
    if let Some(v) = VIEW.lock().unwrap().as_mut() { v["status"] = json!("instalando"); }
    get(St(st)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn versoes() {
        assert!(newer("5.6.0", "5.5.9") && newer("5.10.0", "5.9.0") && !newer("5.5.0", "5.5.0") && !newer("", "5.5.0"));
    }
    #[test]
    fn aviso_de_versao() {
        let ok = |f: &str, h: &str, v: &str| manifest(&json!({ "version": v, "file": f, "sha256": h, "size": 10 }).to_string()).is_ok();
        let h = "a".repeat(64);
        assert!(ok("SonoraSetup.exe", &h, "5.6.0"));
        assert!(!ok("..\\outro.exe", &h, "5.6.0") && !ok("SonoraSetup.exe", "abc", "5.6.0") && !ok("SonoraSetup.exe", &h, "5.6 & x"));
        assert!(manifest("<html>").is_err());
        let c = CHANNEL.trim();
        assert!(c.is_empty() || (c.starts_with("https://github.com/") && c.ends_with("/releases/latest/download/atualizacao.json")));
    }
    #[test]
    fn arquivo_trocado_nao_instala() {
        let root = std::env::temp_dir().join(format!("sonora-upd-{}", std::process::id()));
        std::fs::create_dir_all(folder(&root)).unwrap();
        std::fs::write(folder(&root).join("SonoraSetup.exe"), b"ok").unwrap();
        let hash = hash_file(&folder(&root).join("SonoraSetup.exe")).unwrap();
        write_json(&folder(&root).join("pronta.json"), &json!({ "version": "99.0.0", "sha256": hash }), false);
        assert!(ready(&root).is_some());
        std::fs::write(folder(&root).join("SonoraSetup.exe"), b"trocado").unwrap();
        assert!(ready(&root).is_none());
        let _ = std::fs::remove_dir_all(&root);
    }
}
