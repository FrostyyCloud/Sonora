// Ouvir junto: este PC vira o servidor de uma sala e os amigos tocam a mesma música, no mesmo segundo.
// Pela rede passa só qual música é, em que ponto está e se está tocando. O som nunca passa por aqui.
// A porta (a do app + 2) só fica aberta enquanto a sala existe, e só responde a quem tem a chave do convite.
use crate::api::{ApiErr, R};
use crate::store::*;
use crate::upnp;
use axum::{
    extract::{DefaultBodyLimit, Query, Request, State as St},
    http::StatusCode,
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    net::{Ipv4Addr, SocketAddrV4, UdpSocket},
    sync::{Arc, LazyLock, Mutex, MutexGuard},
    time::Duration,
};
use tokio::{sync::watch, task::AbortHandle};

const MAX_GENTE: usize = 20;
const ESPERA: Duration = Duration::from_secs(20);

#[derive(Default, Clone, Copy, PartialEq)]
enum Papel { #[default] Nada, Dono, Convidado }

struct Pessoa { nome: String, visto: i64, atraso: Option<i64> }

#[derive(Default)]
struct Sala {
    papel: Papel,
    chave: String,
    convite: String,
    livre: bool,
    /// Resultado de abrir a porta no roteador: vazio, "ok" ou a explicação do que não deu.
    internet: String,
    /// O último ponto anunciado: { track, prox, t, tocando, em }, com `em` no relógio deste PC.
    estado: Value,
    gente: BTreeMap<String, Pessoa>,
    pedidos: Vec<Value>,
    seq: u64,
    // só para quem entrou na sala de outra pessoa
    dono: String,
    id: String,
    base: String,
    presentes: Value,
    voltando: bool,
    aviso: String,
    tarefas: Vec<AbortHandle>,
    porta: Option<upnp::Porta>,
}

static SALA: LazyLock<Mutex<Sala>> = LazyLock::new(Default::default);
static VERSAO: LazyLock<watch::Sender<u64>> = LazyLock::new(|| watch::channel(1).0);

fn sala() -> MutexGuard<'static, Sala> { SALA.lock().unwrap_or_else(|e| e.into_inner()) }
fn mudou() { VERSAO.send_modify(|v| *v += 1); }
/// Espera alguma coisa mudar depois da versão `desde` (ou o tempo acabar).
async fn novidade(desde: u64) -> u64 {
    let mut r = VERSAO.subscribe();
    let _ = tokio::time::timeout(ESPERA, r.wait_for(|v| *v != desde)).await;
    let v = *VERSAO.borrow();
    v
}
fn erro(m: &str) -> ApiErr { ApiErr(m.into()) }

// ---------- limpeza do que chega pela rede ----------
fn texto(v: &Value, k: &str, max: usize) -> String {
    s(v, k).chars().filter(|c| !c.is_control()).take(max).collect()
}
/// Só passam músicas do YouTube, só com os campos conhecidos e com capa de endereço conhecido.
fn musica(v: &Value) -> Value {
    let id = s(v, "id");
    if id.len() != 11 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') { return Value::Null; }
    let cantores: Vec<Value> = v["artists"].as_array().into_iter().flatten().take(8).map(|a| json!({ "name": texto(a, "name", 120) })).collect();
    let capa = Some(texto(v, "thumb", 600)).filter(|u| crate::api::capa_conhecida(u)).unwrap_or_default();
    json!({ "kind": "song", "id": id, "title": texto(v, "title", 200), "artists": cantores, "thumb": capa, "duration": segundos(&v["duration"]) })
}
fn segundos(v: &Value) -> f64 { v.as_f64().filter(|n| n.is_finite()).unwrap_or(0.0).clamp(0.0, 86_400.0) }

fn velocidade(v: &Value) -> f64 { v.as_f64().filter(|n| n.is_finite()).unwrap_or(1.0).clamp(0.25, 4.0) }

// ---------- convite ----------
fn escrever_convite(onde: &[SocketAddrV4], chave: &str) -> String {
    let mut b = vec![1u8, onde.len() as u8];
    for a in onde { b.extend(a.ip().octets()); b.extend(a.port().to_be_bytes()); }
    b.extend((0..16).map(|i| u8::from_str_radix(&chave[i * 2..i * 2 + 2], 16).unwrap_or(0)));
    format!("SNR-{}", URL_SAFE_NO_PAD.encode(b))
}
fn ler_convite(t: &str) -> Option<(Vec<SocketAddrV4>, String)> {
    let c: String = t.split("SNR-").nth(1)?.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
    let b = URL_SAFE_NO_PAD.decode(c).ok()?;
    let n = *b.get(1)? as usize;
    if b[0] != 1 || n == 0 || n > 8 || b.len() != 2 + n * 6 + 16 { return None; }
    let onde = b[2..2 + n * 6].chunks(6).map(|c| SocketAddrV4::new(Ipv4Addr::new(c[0], c[1], c[2], c[3]), u16::from_be_bytes([c[4], c[5]]))).collect();
    Some((onde, b[2 + n * 6..].iter().map(|x| format!("{x:02x}")).collect()))
}
/// Os endereços deste PC: rede da casa e redes privadas (Tailscale, Radmin VPN, Hamachi).
/// "Conectar" em UDP não envia nada, só diz qual placa de rede seria usada.
fn enderecos() -> Vec<Ipv4Addr> {
    if let Ok(b) = std::env::var("SONORA_LAN_BIND") { if let Ok(ip) = b.parse() { return vec![ip]; } }
    let mut v: Vec<Ipv4Addr> = vec![];
    for alvo in ["192.168.255.255:9", "10.255.255.255:9", "172.16.0.1:9", "1.1.1.1:9", "100.100.100.100:9", "26.0.0.1:9", "25.0.0.1:9"] {
        let ip = UdpSocket::bind("0.0.0.0:0").and_then(|u| { u.connect(alvo)?; u.local_addr() });
        if let Ok(std::net::SocketAddr::V4(a)) = ip { if !a.ip().is_loopback() && !a.ip().is_unspecified() && !v.contains(a.ip()) { v.push(*a.ip()); } }
    }
    v
}

// ---------- o servidor da sala (só o dono) ----------
async fn porteiro(req: Request, next: Next) -> Response {
    let certo = { let d = sala(); d.papel == Papel::Dono && req.headers().get("x-sala").and_then(|v| v.to_str().ok()) == Some(d.chave.as_str()) };
    if certo { next.run(req).await } else { StatusCode::GONE.into_response() }
}
async fn hora() -> Json<Value> { Json(json!({ "agora": now_ms() })) }
async fn rede_entrar(Json(b): Json<Value>) -> Response {
    let nome = Some(clean_name(&texto(&b, "nome", 40))).filter(|n| !n.is_empty()).unwrap_or("Convidado".into());
    let r = {
        let mut d = sala();
        if d.gente.len() >= MAX_GENTE { return (StatusCode::CONFLICT, "cheia").into_response(); }
        let id = rand_hex(16);
        d.gente.insert(id.clone(), Pessoa { nome, visto: now_ms(), atraso: None });
        json!({ "id": id, "dono": d.dono })
    };
    mudou();
    Json(r).into_response()
}
async fn rede_estado(Query(q): Query<HashMap<String, String>>) -> Response {
    let id = q.get("id").cloned().unwrap_or_default();
    let marcar = || sala().gente.get_mut(&id).map(|p| {
        p.visto = now_ms();
        if let Some(a) = q.get("atraso").and_then(|a| a.parse::<i64>().ok()) { p.atraso = Some(a.clamp(-99_999, 99_999)); }
    });
    if marcar().is_none() { return StatusCode::NOT_FOUND.into_response(); }
    let v = novidade(q.get("desde").and_then(|x| x.parse().ok()).unwrap_or(0)).await;
    marcar();
    let d = sala();
    if d.papel != Papel::Dono { return StatusCode::GONE.into_response(); }
    let nomes: Vec<&String> = d.gente.values().map(|p| &p.nome).collect();
    Json(json!({ "v": v, "estado": d.estado, "livre": d.livre, "dono": d.dono, "gente": nomes })).into_response()
}
async fn rede_pedir(Json(b): Json<Value>) -> Response {
    {
        let mut d = sala();
        let Some(nome) = d.gente.get(&s(&b, "id")).map(|p| p.nome.clone()) else { return StatusCode::NOT_FOUND.into_response() };
        if !d.livre { return StatusCode::FORBIDDEN.into_response(); }
        let acao = s(&b, "acao");
        if !["tocar", "pausar", "tempo", "proxima", "anterior", "musica", "fila"].contains(&acao.as_str()) { return StatusCode::BAD_REQUEST.into_response(); }
        let track = musica(&b["track"]);
        if ["musica", "fila"].contains(&acao.as_str()) && track.is_null() { return StatusCode::BAD_REQUEST.into_response(); }
        d.seq += 1;
        let seq = d.seq;
        d.pedidos.push(json!({ "seq": seq, "nome": nome, "acao": acao, "t": segundos(&b["t"]), "track": track }));
        if d.pedidos.len() > 30 { d.pedidos.remove(0); }
    }
    mudou();
    Json(json!({ "ok": true })).into_response()
}
async fn rede_sair(Json(b): Json<Value>) -> Json<Value> {
    if sala().gente.remove(&s(&b, "id")).is_some() { mudou(); }
    Json(json!({ "ok": true }))
}
fn servidor() -> Router {
    Router::new()
        .route("/sala/hora", get(hora))
        .route("/sala/entrar", post(rede_entrar))
        .route("/sala/estado", get(rede_estado))
        .route("/sala/pedir", post(rede_pedir))
        .route("/sala/sair", post(rede_sair))
        .layer(DefaultBodyLimit::max(16 * 1024))
        .layer(middleware::from_fn(porteiro))
}

// ---------- quem entra na sala de outra pessoa ----------
fn cliente() -> &'static reqwest::Client {
    static C: LazyLock<reqwest::Client> = LazyLock::new(|| {
        reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).connect_timeout(Duration::from_secs(5)).timeout(Duration::from_secs(8)).build().expect("cliente da sala")
    });
    &C
}
/// Lê a resposta com limite de tamanho: do outro lado está o PC de outra pessoa.
async fn corpo(mut r: reqwest::Response) -> Option<Value> {
    let mut b = vec![];
    while let Some(p) = r.chunk().await.ok()? { b.extend_from_slice(&p); if b.len() > 64 * 1024 { return None; } }
    serde_json::from_slice(&b).ok()
}
async fn apresentar(base: &str, chave: &str, nome: &str) -> Result<Value, StatusCode> {
    let r = cliente().post(format!("{base}/sala/entrar")).header("x-sala", chave).json(&json!({ "nome": nome })).send().await.map_err(|_| StatusCode::BAD_GATEWAY)?;
    if !r.status().is_success() { return Err(r.status()); }
    corpo(r).await.filter(|v| !s(v, "id").is_empty()).ok_or(StatusCode::BAD_GATEWAY)
}
/// Diferença entre o relógio do dono e o deste PC, em ms: vale a resposta mais rápida de cinco.
async fn relogio(base: &str, chave: &str) -> Option<i64> {
    let mut melhor: Option<(i64, i64)> = None;
    for _ in 0..5 {
        let (a, t) = (now_ms(), std::time::Instant::now());
        let Ok(r) = cliente().get(format!("{base}/sala/hora")).header("x-sala", chave).send().await else { continue };
        let volta = t.elapsed().as_millis() as i64;
        let Some(h) = corpo(r).await.and_then(|v| v["agora"].as_i64()) else { continue };
        if melhor.map_or(true, |m| volta < m.0) { melhor = Some((volta, h - (a + volta / 2))); }
    }
    melhor.map(|m| m.1)
}
async fn acompanhar(base: String, chave: String, nome: String) {
    let (mut desde, mut dif, mut medido, mut falhas) = (0u64, None::<i64>, std::time::Instant::now(), 0u32);
    loop {
        if dif.is_none() || medido.elapsed().as_secs() > 60 {
            if let Some(d) = relogio(&base, &chave).await { dif = Some(d); }
            medido = std::time::Instant::now();
        }
        let (id, atraso) = { let d = sala(); (d.id.clone(), d.estado["atraso"].as_i64().unwrap_or(0)) };
        let r = cliente().get(format!("{base}/sala/estado?id={id}&desde={desde}&atraso={atraso}")).header("x-sala", &chave).timeout(ESPERA + Duration::from_secs(8)).send().await;
        let status = r.as_ref().map(|r| r.status()).unwrap_or(StatusCode::BAD_GATEWAY);
        if status == StatusCode::GONE { return acabou("A sala foi fechada."); }
        if status == StatusCode::NOT_FOUND {
            match apresentar(&base, &chave, &nome).await { Ok(v) => { sala().id = s(&v, "id"); desde = 0; continue; } Err(_) => {} }
        }
        let v = match r { Ok(r) if status.is_success() => corpo(r).await, _ => None };
        let (Some(v), Some(dif)) = (v, dif) else {
            falhas += 1;
            if falhas > 20 { return acabou("Perdi a ligação com o PC que abriu a sala."); }
            { sala().voltando = true; }
            mudou();
            desde = 0;
            tokio::time::sleep(Duration::from_secs(falhas.min(4) as u64)).await;
            continue;
        };
        falhas = 0;
        desde = v["v"].as_u64().unwrap_or(0);
        {
            let mut d = sala();
            let e = &v["estado"];
            let atraso = d.estado["atraso"].clone();
            d.voltando = false;
            d.livre = v["livre"] == true;
            d.presentes = v["gente"].as_array().into_iter().flatten().take(MAX_GENTE).map(|n| json!(clean_name(n.as_str().unwrap_or("")))).collect();
            d.estado = json!({ "track": musica(&e["track"]), "prox": musica(&e["prox"]), "t": segundos(&e["t"]), "tocando": e["tocando"] == true, "vel": velocidade(&e["vel"]), "em": e["em"].as_i64().unwrap_or(0) - dif, "atraso": atraso });
        }
        mudou();
    }
}
fn acabou(aviso: &str) {
    { let mut d = sala(); *d = Sala { aviso: aviso.into(), ..Default::default() }; }
    mudou();
}

// ---------- rotas da tela ----------
pub fn rotas() -> Router<Arc<State>> {
    Router::new()
        .route("/api/sala", get(agora))
        .route("/api/sala/criar", post(criar))
        .route("/api/sala/ajustar", post(ajustar))
        .route("/api/sala/ponto", post(ponto))
        .route("/api/sala/entrar", post(entrar))
        .route("/api/sala/pedir", post(pedir))
        .route("/api/sala/sair", post(sair))
}
/// O navegador só faz 6 pedidos por vez em cada endereço. Com o YouTube lento, a sala ficaria na fila atrás dele.
/// Por isso ela também atende em 127.0.0.2: continua sendo só este PC, e só a tela do Sonora pode usar.
pub async fn caminho_proprio(st: Arc<State>) {
    use axum::http::{header, HeaderValue, Method};
    let porta = crate::port();
    let Ok(l) = tokio::net::TcpListener::bind(("127.0.0.2", porta)).await else { return };
    let Ok(tela) = HeaderValue::from_str(&format!("http://127.0.0.1:{porta}")) else { return };
    let cors = tower_http::cors::CorsLayer::new().allow_origin(tela).allow_methods([Method::GET, Method::POST]).allow_headers([header::CONTENT_TYPE]).max_age(Duration::from_secs(7200));
    let _ = axum::serve(l, rotas().with_state(st).layer(cors)).await;
}
fn ver(v: u64) -> Value {
    let d = sala();
    match d.papel {
        Papel::Nada => json!({ "v": v, "papel": "", "aviso": d.aviso }),
        Papel::Dono => {
            let gente: Vec<Value> = d.gente.values().map(|p| json!({ "nome": p.nome, "atraso": p.atraso, "longe": now_ms() - p.visto > 45_000 })).collect();
            json!({ "v": v, "papel": "dono", "nome": d.dono, "convite": d.convite, "livre": d.livre, "internet": d.internet, "gente": gente, "pedidos": d.pedidos, "seq": d.seq })
        }
        Papel::Convidado => json!({ "v": v, "papel": "convidado", "dono": d.dono, "livre": d.livre, "estado": d.estado, "gente": d.presentes.as_array().cloned().unwrap_or_default(), "voltando": d.voltando }),
    }
}
pub async fn agora(Query(q): Query<HashMap<String, String>>) -> R {
    let v = novidade(q.get("desde").and_then(|x| x.parse().ok()).unwrap_or(0)).await;
    Ok(Json(ver(v)))
}
fn meu_nome(st: &State) -> String {
    let n = st.profile.lock().unwrap().as_ref().map(|p| clean_name(&s(p, "name"))).unwrap_or_default();
    if n.is_empty() { "Amigo do Sonora".into() } else { n }
}
pub async fn criar(St(st): St<Arc<State>>, Json(b): Json<Value>) -> R {
    encerrar().await;
    let porta = crate::port() + 2;
    let onde = std::env::var("SONORA_LAN_BIND").unwrap_or("0.0.0.0".into());
    let l = tokio::net::TcpListener::bind((onde.as_str(), porta)).await.map_err(|e| ApiErr(format!("Não consegui abrir a porta {porta}: {e}")))?;
    let chave = rand_hex(32);
    let mut lista: Vec<SocketAddrV4> = enderecos().into_iter().map(|ip| SocketAddrV4::new(ip, porta)).collect();
    let (mut internet, mut aberta) = (String::new(), None);
    if b["internet"] == true {
        match upnp::abrir(porta).await {
            Ok(p) => { lista.insert(0, p.fora); internet = "ok".into(); aberta = Some(p); }
            Err(e) => internet = e,
        }
    }
    if lista.is_empty() { return Err(erro("Este PC está sem rede.")); }
    let servindo = tokio::spawn(async move { let _ = axum::serve(l, servidor()).await; });
    let mut tarefas = vec![servindo.abort_handle(), tokio::spawn(faxina()).abort_handle()];
    if let Some(p) = aberta.clone() { tarefas.push(tokio::spawn(async move { loop { tokio::time::sleep(upnp::RENOVAR).await; let _ = p.pedir().await; } }).abort_handle()); }
    { *sala() = Sala { papel: Papel::Dono, convite: escrever_convite(&lista, &chave), chave, livre: b["livre"] != false, internet, dono: meu_nome(&st), tarefas, porta: aberta, ..Default::default() }; }
    mudou();
    Ok(Json(ver(*VERSAO.borrow())))
}
/// Tira da lista quem sumiu sem se despedir.
async fn faxina() {
    loop {
        tokio::time::sleep(Duration::from_secs(20)).await;
        let foi = { let mut d = sala(); let n = d.gente.len(); d.gente.retain(|_, p| now_ms() - p.visto < 90_000); n != d.gente.len() };
        if foi { mudou(); }
    }
}
pub async fn ajustar(Json(b): Json<Value>) -> R {
    if let Some(l) = b["livre"].as_bool() { let mut d = sala(); if d.papel == Papel::Dono { d.livre = l; } }
    mudou();
    Ok(Json(json!({ "ok": true })))
}
/// O ponto anunciado ainda serve? Só avisa a sala quando muda algo que dá para ouvir.
fn mudanca(antes: &Value, novo: &Value) -> bool {
    if antes["track"]["id"] != novo["track"]["id"] || antes["tocando"] != novo["tocando"] || antes["vel"] != novo["vel"] || antes["prox"]["id"] != novo["prox"]["id"] { return true; }
    let andou = if antes["tocando"] == true { (novo["em"].as_i64().unwrap_or(0) - antes["em"].as_i64().unwrap_or(0)) as f64 / 1000.0 * velocidade(&antes["vel"]) } else { 0.0 };
    (novo["t"].as_f64().unwrap_or(0.0) - antes["t"].as_f64().unwrap_or(0.0) - andou).abs() > 0.3
}
/// A tela conta onde a música está. No dono isso vai para a sala; no convidado, só guarda o quanto está fora do tempo.
pub async fn ponto(Json(b): Json<Value>) -> R {
    let avisar = {
        let mut d = sala();
        match d.papel {
            Papel::Dono => {
                let novo = json!({ "track": musica(&b["track"]), "prox": musica(&b["prox"]), "t": segundos(&b["t"]), "tocando": b["tocando"] == true, "vel": velocidade(&b["vel"]), "em": now_ms() });
                let m = mudanca(&d.estado, &novo);
                if m { d.estado = novo; }
                m
            }
            Papel::Convidado => { if d.estado.is_object() { d.estado["atraso"] = json!(b["atraso"].as_i64().unwrap_or(0)); } false }
            Papel::Nada => false,
        }
    };
    if avisar { mudou(); }
    Ok(Json(json!({ "ok": true })))
}
pub async fn entrar(St(st): St<Arc<State>>, Json(b): Json<Value>) -> R {
    let (onde, chave) = ler_convite(&s(&b, "convite")).ok_or_else(|| erro("Esse convite não está inteiro. Copie de novo, do SNR- até o fim."))?;
    encerrar().await;
    let nome = meu_nome(&st);
    // o convite traz todos os caminhos até o PC: vale o primeiro que abrir a porta
    let mut tentando = futures::stream::FuturesUnordered::new();
    for a in onde {
        let (chave, base) = (chave.clone(), format!("http://{a}"));
        tentando.push(async move {
            let ok = cliente().get(format!("{base}/sala/hora")).header("x-sala", &chave).send().await.map(|r| r.status());
            (base, ok)
        });
    }
    let (mut achei, mut fechada) = (None, false);
    while let Some((base, r)) = futures::StreamExt::next(&mut tentando).await {
        match r { Ok(c) if c.is_success() => { achei = Some(base); break; } Ok(c) if c == StatusCode::GONE => fechada = true, _ => {} }
    }
    drop(tentando);
    let base = achei.ok_or_else(|| erro(if fechada { "Essa sala já foi fechada. Peça um convite novo." } else { "Não cheguei no PC do seu amigo. Se ele está em outra casa, ele precisa marcar “Amigo em outra casa” ao criar a sala. Na mesma casa, veja se o Windows dele deixou o Sonora usar a rede." }))?;
    let v = apresentar(&base, &chave, &nome).await.map_err(|c| erro(if c == StatusCode::CONFLICT { "A sala está cheia." } else { "O PC do seu amigo não respondeu. Tente de novo." }))?;
    {
        *sala() = Sala { papel: Papel::Convidado, chave: chave.clone(), base: base.clone(), id: s(&v, "id"), dono: clean_name(&s(&v, "dono")), ..Default::default() };
        let t = tokio::spawn(acompanhar(base, chave, nome));
        sala().tarefas.push(t.abort_handle());
    }
    mudou();
    Ok(Json(ver(*VERSAO.borrow())))
}
pub async fn pedir(Json(mut b): Json<Value>) -> R {
    let (base, chave, id) = { let d = sala(); if d.papel != Papel::Convidado { return Err(erro("Você não está em uma sala.")); } (d.base.clone(), d.chave.clone(), d.id.clone()) };
    b["id"] = json!(id);
    if !b["track"].is_null() { b["track"] = musica(&b["track"]); }
    let r = cliente().post(format!("{base}/sala/pedir")).header("x-sala", chave).json(&b).send().await.map_err(|_| erro("O PC que abriu a sala não respondeu."))?;
    match r.status() {
        c if c.is_success() => Ok(Json(json!({ "ok": true }))),
        StatusCode::FORBIDDEN => Err(erro("Só quem abriu a sala escolhe a música.")),
        StatusCode::BAD_REQUEST => Err(erro("Essa música não dá para tocar na sala.")),
        _ => Err(erro("O PC que abriu a sala não respondeu.")),
    }
}
/// Sai da sala (ou fecha a sua): para tudo, fecha a porta deste PC e a do roteador.
async fn encerrar() {
    let velha = std::mem::take(&mut *sala());
    if velha.papel == Papel::Nada { return; }
    mudou(); // solta quem está esperando notícia: a chave já não vale, então todos recebem "fechada"
    if velha.papel == Papel::Convidado {
        for t in &velha.tarefas { t.abort(); }
        let _ = cliente().post(format!("{}/sala/sair", velha.base)).header("x-sala", &velha.chave).json(&json!({ "id": velha.id })).timeout(Duration::from_secs(2)).send().await;
        return;
    }
    if let Some(p) = &velha.porta { p.fechar().await; }
    tokio::time::sleep(Duration::from_millis(300)).await;
    for t in &velha.tarefas { t.abort(); }
}
pub async fn sair(Json(_): Json<Value>) -> R {
    encerrar().await;
    mudou();
    Ok(Json(json!({ "ok": true })))
}
/// O app está fechando: avisa a sala e fecha a porta do roteador, sem segurar a janela.
pub fn ao_fechar() {
    if sala().papel == Papel::Nada { return; }
    let t = std::thread::spawn(|| {
        if let Ok(rt) = tokio::runtime::Builder::new_current_thread().enable_all().build() { rt.block_on(async { let _ = tokio::time::timeout(Duration::from_secs(3), encerrar()).await; }); }
    });
    let _ = t.join();
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn convite_vai_e_volta() {
        let onde = [SocketAddrV4::new(Ipv4Addr::new(192, 168, 0, 7), 47825), SocketAddrV4::new(Ipv4Addr::new(26, 1, 2, 3), 47825)];
        let chave = rand_hex(32);
        let c = escrever_convite(&onde, &chave);
        assert_eq!(ler_convite(&format!("Entra na minha sala: {c}\n")).unwrap(), (onde.to_vec(), chave));
        assert!(ler_convite(&c[..c.len() - 3]).is_none() && ler_convite("SNR-").is_none() && ler_convite("oi").is_none());
    }
    #[test]
    fn musica_da_rede_e_limpa() {
        let m = musica(&json!({ "id": "dQw4w9WgXcQ", "title": "Oi\u{7}", "artists": [{ "name": "A", "x": 1 }], "thumb": "http://mau.exemplo/x", "duration": -4, "extra": 1 }));
        assert_eq!(m, json!({ "kind": "song", "id": "dQw4w9WgXcQ", "title": "Oi", "artists": [{ "name": "A" }], "thumb": "", "duration": 0.0 }));
        assert!(musica(&json!({ "id": "../../../etc" })).is_null() && musica(&json!({ "id": "curto" })).is_null());
        assert_eq!(s(&musica(&json!({ "id": "dQw4w9WgXcQ", "thumb": "https://i.ytimg.com/a.jpg" })), "thumb"), "https://i.ytimg.com/a.jpg");
    }
    #[test]
    fn so_avisa_quando_da_para_ouvir() {
        let e = |t: f64, em: i64, on: bool| json!({ "track": { "id": "a" }, "prox": null, "t": t, "tocando": on, "em": em });
        assert!(!mudanca(&e(10.0, 0, true), &e(15.1, 5000, true)));
        assert!(mudanca(&e(10.0, 0, true), &e(60.0, 5000, true)));
        assert!(mudanca(&e(10.0, 0, true), &e(15.0, 5000, false)));
        assert!(!mudanca(&e(10.0, 0, false), &e(10.0, 90_000, false)));
        assert!(mudanca(&Value::Null, &e(0.0, 0, false)));
    }
}
