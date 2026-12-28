// Sonora no celular: um segundo servidor na rede local (porta +1), desligado por padrão,
// que só responde a aparelhos pareados (link do QR ou código de 8 dígitos).
use crate::api::{ApiErr, R};
use crate::store::*;
use axum::{
    body::Body,
    extract::{Query, Request, State as St},
    http::{header, Method, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Redirect, Response},
    Json, Router,
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Arc,
    },
};

static STARTED: AtomicBool = AtomicBool::new(false);
static FAILS: AtomicU32 = AtomicU32::new(0);
const MAX_FAILS: u32 = 10;

fn file(st: &State) -> PathBuf {
    st.root.join("mobile.json")
}
fn conf(st: &State) -> Value {
    let mut c = read_json(&file(st), json!({}));
    if s(&c, "token").len() < 32 {
        c = new_keys(c["enabled"].as_bool().unwrap_or(false));
        write_json(&file(st), &c, true);
    }
    c
}
// números aleatórios do sistema: cada RandomState do Rust é semeado pelo gerador do Windows
fn random_u64() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    std::collections::hash_map::RandomState::new().build_hasher().finish()
}
fn new_keys(enabled: bool) -> Value {
    let token = format!("{:016x}{:016x}{:016x}", random_u64(), random_u64(), random_u64());
    let code = format!("{:08}", random_u64() % 100_000_000);
    json!({ "enabled": enabled, "token": token, "code": code })
}
pub fn enabled(st: &State) -> bool {
    conf(st)["enabled"].as_bool().unwrap_or(false)
}
fn lan_port(main: u16) -> u16 {
    main + 1
}
fn lan_ip() -> String {
    // "conectar" em UDP não envia nada; só descobre qual placa de rede seria usada
    std::net::UdpSocket::bind("0.0.0.0:0")
        .and_then(|u| {
            u.connect("192.168.255.255:9").or_else(|_| u.connect("10.255.255.255:9"))?;
            u.local_addr()
        })
        .map(|a| a.ip().to_string())
        .unwrap_or_else(|_| "127.0.0.1".into())
}

/// Liga o servidor da rede local (uma vez só). Precisa rodar dentro do runtime do tokio.
pub async fn start(st: Arc<State>, main_port: u16) -> Result<(), String> {
    if STARTED.swap(true, Ordering::SeqCst) {
        return Ok(());
    }
    let bind = std::env::var("SONORA_LAN_BIND").unwrap_or_else(|_| "0.0.0.0".into());
    let l = match tokio::net::TcpListener::bind((bind.as_str(), lan_port(main_port))).await {
        Ok(l) => l,
        Err(e) => {
            STARTED.store(false, Ordering::SeqCst);
            return Err(format!("Não consegui abrir a porta {}: {e}", lan_port(main_port)));
        }
    };
    let app: Router = crate::api::router(st.clone()).layer(tower_http::compression::CompressionLayer::new()).layer(middleware::from_fn_with_state(st, guard));
    tokio::spawn(async move {
        let _ = axum::serve(l, app).await;
    });
    Ok(())
}

/// O que um celular pareado pode fazer: ouvir, buscar e cuidar das playlists. Nada de conta, backup ou ajustes do PC.
fn allowed(method: &Method, path: &str) -> bool {
    if !path.starts_with("/api/") {
        return true;
    }
    let under = |p: &str| path == p || path.starts_with(&format!("{p}/"));
    if under("/api/mobile") || under("/api/sala") || under("/api/backup") || under("/api/open-url") || path.starts_with("/api/account/") {
        return false;
    }
    if method == Method::GET || method == Method::HEAD {
        return true;
    }
    ["/api/history", "/api/favorites", "/api/saved", "/api/my-playlists", "/api/my-playlists-import", "/api/radios", "/api/smart", "/api/lyrics", "/api/log", "/api/preparar", "/api/adiantar", "/api/tentar"]
        .iter()
        .any(|p| under(p))
}

fn has_cookie(req: &Request<Body>, token: &str) -> bool {
    req.headers()
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .any(|p| p.trim().strip_prefix("sonora_key=") == Some(token))
}
fn paired(token: &str) -> Response {
    let cookie = format!("sonora_key={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000");
    ([(header::SET_COOKIE, cookie)], Redirect::to("/")).into_response()
}
fn pair_page(msg: &str) -> Response {
    let html = format!(
        r#"<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sonora</title>
<style>body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#121216;color:#f5f5f7;font:16px system-ui}}form{{width:min(320px,86vw);text-align:center}}input,button{{width:100%;box-sizing:border-box;border-radius:14px;border:0;padding:16px;font-size:24px;text-align:center;margin-top:12px}}input{{background:#26262e;color:#fff;letter-spacing:6px}}button{{background:#fa2d48;color:#fff;font-weight:700;font-size:18px}}p{{color:#a0a0ac}}</style>
<form method="post" action="/pair"><h1>Sonora</h1><p>Digite o código que aparece no PC em Ajustes › Celular.</p><input name="code" inputmode="numeric" maxlength="8" autocomplete="one-time-code" required><button>Conectar</button><p>{msg}</p></form></html>"#
    );
    (StatusCode::UNAUTHORIZED, [(header::CONTENT_TYPE, "text/html; charset=utf-8")], html).into_response()
}

async fn guard(St(st): St<Arc<State>>, req: Request<Body>, next: Next) -> Response {
    let c = conf(&st);
    if !c["enabled"].as_bool().unwrap_or(false) {
        return (StatusCode::FORBIDDEN, "O acesso pelo celular está desligado no PC.").into_response();
    }
    let token = s(&c, "token");
    let path = req.uri().path().to_string();
    if path == "/pair" {
        if req.method() == Method::GET {
            let k = Query::<HashMap<String, String>>::try_from_uri(req.uri()).ok().and_then(|q| q.0.get("k").cloned());
            return if k.as_deref() == Some(token.as_str()) { paired(&token) } else { pair_page("") };
        }
        if FAILS.load(Ordering::SeqCst) >= MAX_FAILS {
            return pair_page("Muitas tentativas. Gere um código novo no PC.");
        }
        let bytes = axum::body::to_bytes(req.into_body(), 1024).await.unwrap_or_default();
        let code = String::from_utf8_lossy(&bytes).split('&').find_map(|p| p.strip_prefix("code=").map(str::to_string)).unwrap_or_default();
        return if code == s(&c, "code") {
            FAILS.store(0, Ordering::SeqCst);
            paired(&token)
        } else {
            FAILS.fetch_add(1, Ordering::SeqCst);
            pair_page("Código errado.")
        };
    }
    let public = path == "/manifest.webmanifest" || path == "/app-icon.png" || path == "/icon.svg";
    if !public && !has_cookie(&req, &token) {
        return if path == "/" { pair_page("") } else { StatusCode::UNAUTHORIZED.into_response() };
    }
    if !allowed(req.method(), &path) {
        return (StatusCode::FORBIDDEN, Json(json!({ "error": "Isso só pode ser feito no PC." }))).into_response();
    }
    next.run(req).await
}

// ---------- rotas usadas pelos Ajustes no PC ----------
fn info(st: &State) -> Value {
    let c = conf(st);
    let on = c["enabled"].as_bool().unwrap_or(false);
    if !on {
        return json!({ "enabled": false });
    }
    let url = format!("http://{}:{}/", lan_ip(), lan_port(crate::port()));
    let link = format!("{url}pair?k={}", s(&c, "token"));
    let qr = qrcode::QrCode::new(link.as_bytes())
        .map(|q| q.render::<qrcode::render::svg::Color>().min_dimensions(220, 220).build())
        .unwrap_or_default();
    json!({ "enabled": true, "url": url, "code": c["code"], "qr": qr })
}
pub async fn get(St(st): St<Arc<State>>) -> R {
    Ok(Json(info(&st)))
}
pub async fn set(St(st): St<Arc<State>>, Json(b): Json<Value>) -> R {
    let mut c = conf(&st);
    if b["reset"].as_bool().unwrap_or(false) {
        c = new_keys(c["enabled"].as_bool().unwrap_or(false));
        FAILS.store(0, Ordering::SeqCst);
    }
    if let Some(on) = b["enabled"].as_bool() {
        if on {
            start(st.clone(), crate::port()).await.map_err(ApiErr)?;
        }
        c["enabled"] = json!(on);
    }
    write_json(&file(&st), &c, true);
    Ok(Json(info(&st)))
}

