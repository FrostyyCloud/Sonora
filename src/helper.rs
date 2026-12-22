// Helper Node (youtubei.js): link de áudio atual do YouTube e login com o Google.
use serde_json::Value;
use std::{path::{Path, PathBuf}, process::Command, sync::OnceLock, time::Duration};

static PORT: OnceLock<u16> = OnceLock::new();

pub fn port() -> u16 {
    *PORT.get().unwrap_or(&48823)
}

fn beside(rel: &str) -> Option<PathBuf> {
    std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.join(rel))).filter(|p| p.exists())
}

/// Inicia o helper em segundo plano. Ele se encerra sozinho quando o app fecha.
pub fn start(main_port: u16, data_dir: &Path) {
    let p = main_port + 1000;
    let _ = PORT.set(p);
    let script = beside("helper/helper.mjs")
        .or_else(|| std::env::var_os("SONORA_HELPER_JS").map(PathBuf::from))
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("helper").join("helper.mjs"));
    let node = beside("node/node.exe").unwrap_or_else(|| PathBuf::from("node"));
    let mut cmd = Command::new(node);
    cmd.arg(&script)
        .env("SONORA_HELPER_PORT", p.to_string())
        .env("SONORA_HELPER_DIR", data_dir)
        .env("SONORA_PARENT_PID", std::process::id().to_string());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    if let Err(e) = cmd.spawn() {
        eprintln!("helper não iniciou: {e}");
    }
}

fn client(secs: u64) -> reqwest::Client {
    reqwest::Client::builder().timeout(Duration::from_secs(secs)).build().unwrap()
}

pub async fn get(path: &str) -> Result<Value, String> {
    call(client(60).get(format!("http://127.0.0.1:{}{path}", port()))).await
}
pub async fn post(path: &str, body: &Value) -> Result<Value, String> {
    call(client(60).post(format!("http://127.0.0.1:{}{path}", port())).json(body)).await
}
async fn call(rq: reqwest::RequestBuilder) -> Result<Value, String> {
    let r = rq.send().await.map_err(|e| format!("helper indisponível: {e}"))?;
    let ok = r.status().is_success();
    let j: Value = r.json().await.map_err(|e| e.to_string())?;
    if ok { Ok(j) } else { Err(j["error"].as_str().unwrap_or("erro no helper").to_string()) }
}
