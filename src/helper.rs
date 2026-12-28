// Helper Node (youtubei.js): link de áudio atual do YouTube e login com o Google.
use serde_json::Value;
use std::{path::{Path, PathBuf}, process::Command, sync::OnceLock, time::Duration};

static PORT: OnceLock<u16> = OnceLock::new();
/// Muda a cada vez que o Sonora abre. Sem ela, o ajudante não entrega nem troca o login.
fn chave() -> &'static str {
    static C: OnceLock<String> = OnceLock::new();
    C.get_or_init(|| crate::store::rand_hex(24))
}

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
        .env("SONORA_HELPER_CHAVE", chave())
        .env("SONORA_PARENT_PID", std::process::id().to_string());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    // se ele cair, levanta de novo: sem ele não tem conta, nem biblioteca
    std::thread::spawn(move || {
        let mut seguidas = 0u32;
        loop {
            let t = std::time::Instant::now();
            match cmd.spawn().and_then(|mut f| f.wait()) {
                Ok(s) => crate::diz!("o ajudante parou ({s}); abrindo de novo"),
                Err(e) => crate::diz!("o ajudante não abriu: {e}"),
            }
            seguidas = if t.elapsed() > Duration::from_secs(60) { 0 } else { (seguidas + 1).min(7) };
            std::thread::sleep(Duration::from_millis(200 << seguidas));
        }
    });
}

pub async fn get(path: &str) -> Result<Value, String> {
    call(cliente().get(format!("http://127.0.0.1:{}{path}", port()))).await
}
pub async fn post(path: &str, body: &Value) -> Result<Value, String> {
    call(cliente().post(format!("http://127.0.0.1:{}{path}", port())).json(body)).await
}
/// Rotas do login: só o próprio Sonora entra.
pub async fn do_sonora(path: &str, body: Option<&Value>) -> Result<Value, String> {
    let url = format!("http://127.0.0.1:{}{path}", port());
    let rq = match body { Some(b) => cliente().post(url).json(b), None => cliente().get(url) };
    call(rq.header("X-Sonora", chave())).await
}
/// O Node fecha a conexão que ficou parada uns 5 s. Aqui ela é largada antes: um pedido bem nessa hora se perderia.
fn cliente() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| reqwest::Client::builder().no_proxy().pool_idle_timeout(Duration::from_secs(3)).build().expect("cliente do ajudante"))
}
async fn call(rq: reqwest::RequestBuilder) -> Result<Value, String> {
    let rq = rq.timeout(Duration::from_secs(60)).build().map_err(|e| e.to_string())?;
    let mut esperas = [200, 600, 1500].into_iter(); // o tempo de ele levantar, se tiver caído
    let r = loop {
        let Some(copia) = rq.try_clone() else { break cliente().execute(rq).await };
        match cliente().execute(copia).await {
            // leitura pode ser repetida; o que muda alguma coisa na conta, só se nem chegou a conectar
            Err(e) if e.is_connect() || (rq.method() == reqwest::Method::GET && !e.is_timeout()) => match esperas.next() {
                Some(ms) => tokio::time::sleep(Duration::from_millis(ms)).await,
                None => break Err(e),
            },
            r => break r,
        }
    };
    let r = r.map_err(|e| format!("helper indisponível: {e}"))?;
    let ok = r.status().is_success();
    let j: Value = r.json().await.map_err(|e| e.to_string())?;
    if ok { Ok(j) } else { Err(j["error"].as_str().unwrap_or("erro no helper").to_string()) }
}

#[cfg(test)]
mod testes {
    use super::*;
    /// O Node fecha sozinho a conexão que ficou parada uns 5 s. Um pedido bem nessa hora não pode se perder.
    #[tokio::test(flavor = "multi_thread")]
    async fn pedido_na_hora_em_que_o_node_fecha() {
        let servidor = "require('http').createServer((q,r)=>setTimeout(()=>r.end('{}'),60)).listen(0,'127.0.0.1',function(){console.log(this.address().port)})";
        let Ok(mut node) = Command::new("node").args(["-e", servidor]).stdout(std::process::Stdio::piped()).spawn() else { return };
        let mut porta = String::new();
        std::io::BufRead::read_line(&mut std::io::BufReader::new(node.stdout.take().unwrap()), &mut porta).unwrap();
        let url = format!("http://127.0.0.1:{}/", porta.trim());
        let pede = |ms: u64| { let url = url.clone(); tokio::spawn(async move { tokio::time::sleep(Duration::from_millis(ms)).await; call(cliente().get(url)).await.err() }) };
        let mut perdidos = vec![];
        // 240 conexões abertas juntas; depois, vários pedidos por milissegundo em volta da hora em que o Node fecha
        for h in (0..240).map(|_| pede(0)).collect::<Vec<_>>() { assert_eq!(h.await.unwrap(), None); }
        for h in (0..240).map(|i| pede(5970 + i / 2)).collect::<Vec<_>>() { perdidos.extend(h.await.unwrap()); }
        let _ = node.kill();
        assert!(perdidos.is_empty(), "{} de 240 perdidos: {}", perdidos.len(), perdidos[0]);
    }
}
