// Contas ligadas ao Sonora: janela de login do YouTube Music e o perfil público do Spotify.
use crate::api::{ApiErr, R};
use crate::playlists::{link, page_state, playlists_in};
use crate::store::{now_ms, read_json, s, write_json, State};
use axum::{extract::{Path as P, State as St}, Json};
use serde_json::{json, Value};
use std::{collections::HashSet, sync::{atomic::{AtomicU64, Ordering}, Arc, Mutex, OnceLock}, time::Duration};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

pub static APP: OnceLock<AppHandle> = OnceLock::new();
type S = St<Arc<State>>;

// ======================= YouTube Music =======================
const WINDOW: &str = "login-youtube";
const LOGIN: &str = "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26next%3Dhttps%253A%252F%252Fmusic.youtube.com%252F";
static LOGIN_STATE: Mutex<Option<Value>> = Mutex::new(None);
static TURN: AtomicU64 = AtomicU64::new(0);
fn login_state(turn: u64, v: Value) {
    if TURN.load(Ordering::SeqCst) == turn { *LOGIN_STATE.lock().unwrap() = Some(v); }
}

/// Junta os cookies num cabeçalho. Só vale quando o login chegou ao YouTube.
fn cookie_header(list: &[(String, String)]) -> Option<String> {
    let has = |n: &str| list.iter().any(|(k, v)| k == n && !v.is_empty());
    ((has("SAPISID") || has("__Secure-3PAPISID")) && has("LOGIN_INFO"))
        .then(|| list.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join("; "))
}

/// Abre a página de login do Google numa janela à parte. A senha fica só entre a pessoa e o Google.
pub async fn youtube_open() -> R {
    let app = APP.get().ok_or_else(|| ApiErr("A janela de login só abre no app do PC.".into()))?;
    if let Some(w) = app.get_webview_window(WINDOW) {
        let _ = w.set_focus();
        return Ok(Json(json!({ "ok": true })));
    }
    let turn = TURN.fetch_add(1, Ordering::SeqCst) + 1;
    // janela anônima: nada fica guardado no navegador, só o login cifrado pelo Windows
    let w = WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::External(LOGIN.parse().unwrap()))
        .title("Entrar no YouTube Music")
        .inner_size(520.0, 720.0)
        .center()
        .incognito(true)
        .on_navigation(|u| u.scheme() == "https" || u.as_str() == "about:blank")
        .build()
        .map_err(|e| ApiErr(format!("Não abriu a janela de login: {e}")))?;
    login_state(turn, json!({ "state": "waiting" }));
    tokio::spawn(async move {
        let app = w.app_handle().clone();
        for _ in 0..900 {
            tokio::time::sleep(Duration::from_secs(1)).await;
            if app.get_webview_window(WINDOW).is_none() { return login_state(turn, json!({ "state": "closed" })); }
            let w2 = w.clone();
            let list = tokio::task::spawn_blocking(move || w2.cookies_for_url("https://music.youtube.com/".parse().unwrap())).await;
            let Ok(Ok(list)) = list else { continue };
            let list: Vec<(String, String)> = list.iter().map(|c| (c.name().to_string(), c.value().to_string())).collect();
            let Some(cookie) = cookie_header(&list) else { continue };
            login_state(turn, json!({ "state": "checking" }));
            let r = crate::extra::use_cookie(&cookie).await;
            let _ = w.close();
            return login_state(turn, match r {
                Ok(a) => json!({ "state": "ok", "account": a }),
                Err(m) => json!({ "state": "error", "error": m }),
            });
        }
        let _ = w.close();
        login_state(turn, json!({ "state": "error", "error": "O tempo do login acabou. Tente de novo." }));
    });
    Ok(Json(json!({ "ok": true })))
}
pub async fn youtube_status() -> R {
    Ok(Json(LOGIN_STATE.lock().unwrap().clone().unwrap_or(json!({ "state": "idle" }))))
}

// ======================= Spotify =======================
// Só o que o perfil mostra em público: nome, foto e playlists. Sem senha e sem Premium.
const FILE: &str = "spotify-perfil.json";
const FRESH_MS: i64 = 30 * 60_000;

fn profile_in(page: &Value, id: &str) -> Option<Value> {
    let u = page["entities"]["items"].as_object()?.iter()
        .find(|(k, v)| v["publicPlaylistsV2"].is_object() || k.eq_ignore_ascii_case(&format!("spotify:user:{id}")))?.1;
    let (mut seen, mut items) = (HashSet::new(), vec![]);
    playlists_in(&u["publicPlaylistsV2"], &mut seen, &mut items);
    let photo = u["avatar"]["sources"].as_array().and_then(|a| a.iter().max_by_key(|x| x["width"].as_i64())).map(|x| s(x, "url")).unwrap_or_default();
    let name = if s(u, "name").is_empty() { id.to_string() } else { s(u, "name") };
    Some(json!({ "id": id, "name": name, "photo": photo, "total": u["publicPlaylistsV2"]["totalCount"].as_u64().unwrap_or(items.len() as u64), "items": items }))
}
async fn fetch_profile(id: &str) -> Result<Value, String> {
    let r = crate::net::http().get(format!("https://open.spotify.com/user/{id}")).timeout(Duration::from_secs(12)).header("User-Agent", "Mozilla/5.0")
        .send().await.map_err(|_| "Sem resposta do Spotify. Veja a internet e tente de novo.".to_string())?;
    if r.status().as_u16() == 404 { return Err("Não achei esse perfil no Spotify.".into()); }
    if !r.status().is_success() { return Err(format!("O Spotify não abriu esse perfil ({}).", r.status().as_u16())); }
    let html = r.text().await.map_err(|e| e.to_string())?;
    page_state(&html).and_then(|p| profile_in(&p, id)).ok_or_else(|| "Não achei esse perfil no Spotify.".to_string())
}
/// Perfil novo com as playlists que a pessoa juntou por link.
fn merge(mut fresh: Value, old: &Value) -> Value {
    fresh["added"] = if old["added"].is_array() { old["added"].clone() } else { json!([]) };
    fresh["at"] = json!(now_ms());
    fresh
}
/// O que a tela mostra: públicas e juntadas, sem repetir.
fn shown(v: &Value) -> Value {
    if s(v, "id").is_empty() { return json!({ "connected": false }); }
    let mut seen = HashSet::new();
    let items: Vec<&Value> = ["items", "added"].iter().flat_map(|k| v[*k].as_array().into_iter().flatten()).filter(|p| seen.insert(s(p, "id"))).collect();
    json!({ "connected": true, "id": v["id"], "name": v["name"], "photo": v["photo"], "total": v["total"], "public": v["items"].as_array().map_or(0, |a| a.len()), "items": items, "at": v["at"] })
}
fn load(st: &State) -> Value { read_json(&st.dir.join(FILE), json!({})) }
fn keep(st: &State, v: &Value) { write_json(&st.dir.join(FILE), v, false); }

pub async fn spotify_get(St(st): S) -> R {
    let v = load(&st);
    let id = s(&v, "id");
    if !id.is_empty() && now_ms() - v["at"].as_i64().unwrap_or(0) > FRESH_MS {
        // mostra o guardado já e atualiza por trás
        let st2 = st.clone();
        tokio::spawn(async move {
            if let Ok(f) = fetch_profile(&id).await {
                let now = load(&st2);
                if s(&now, "id") == id { keep(&st2, &merge(f, &now)); }
            }
        });
    }
    Ok(Json(shown(&v)))
}
/// Conecta (com link) ou atualiza (sem link) o perfil.
pub async fn spotify_set(St(st): S, Json(b): Json<Value>) -> R {
    let old = load(&st);
    let url = s(&b, "url");
    let id = if url.trim().is_empty() { s(&old, "id") } else {
        link(&url).filter(|(k, _)| k == "user").map(|(_, i)| i).ok_or_else(|| ApiErr("Esse link não é de um perfil. No Spotify, abra seu perfil, toque em ⋯ e copie o link.".into()))?
    };
    if id.is_empty() { return Err(ApiErr("Cole o link do seu perfil do Spotify.".into())); }
    let v = merge(fetch_profile(&id).await.map_err(ApiErr)?, &old);
    keep(&st, &v);
    Ok(Json(shown(&v)))
}
pub async fn spotify_off(St(st): S) -> R {
    let _ = std::fs::remove_file(st.dir.join(FILE));
    Ok(Json(json!({ "ok": true })))
}
pub async fn spotify_add(St(st): S, Json(b): Json<Value>) -> R {
    let (kind, id) = link(&s(&b, "url")).filter(|(k, _)| k == "playlist").ok_or_else(|| ApiErr("Esse link não é de uma playlist do Spotify.".into()))?;
    let p = crate::more::spotify_fetch(&kind, &id).await.map_err(ApiErr)?;
    let mut v = load(&st);
    if s(&v, "id").is_empty() { return Err(ApiErr("Conecte seu perfil do Spotify antes.".into())); }
    let owner = s(&p, "owner");
    let card = json!({ "kind": "spotify", "id": id, "title": p["name"], "artists": [], "thumb": p["thumb"], "subtitle": if owner.is_empty() { "Spotify".into() } else { format!("Spotify · {owner}") }, "added": true });
    let mut list: Vec<Value> = v["added"].as_array().cloned().unwrap_or_default().into_iter().filter(|x| s(x, "id") != id).collect();
    list.insert(0, card);
    v["added"] = Value::Array(list);
    keep(&st, &v);
    Ok(Json(shown(&v)))
}
pub async fn spotify_remove(St(st): S, P(id): P<String>) -> R {
    let mut v = load(&st);
    if let Some(a) = v["added"].as_array_mut() { a.retain(|x| s(x, "id") != id); }
    if !s(&v, "id").is_empty() { keep(&st, &v); }
    Ok(Json(shown(&v)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn so_aceita_login_completo() {
        let c = |l: &[(&str, &str)]| cookie_header(&l.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect::<Vec<_>>());
        assert_eq!(c(&[("SAPISID", "a")]), None);
        assert_eq!(c(&[("LOGIN_INFO", "b"), ("PREF", "x")]), None);
        assert_eq!(c(&[("SAPISID", "a"), ("LOGIN_INFO", "b")]).unwrap(), "SAPISID=a; LOGIN_INFO=b");
    }
    #[test]
    fn perfil_do_spotify() {
        let page = json!({ "entities": { "items": { "spotify:user:ana": { "name": "Ana", "avatar": { "sources": [{ "url": "p", "width": 64 }, { "url": "g", "width": 300 }] },
            "publicPlaylistsV2": { "totalCount": 12, "items": [{ "data": { "uri": "spotify:playlist:abc", "name": "Pagode" } }] } } } } });
        let p = profile_in(&page, "ana").unwrap();
        assert_eq!((s(&p, "name"), s(&p, "photo"), p["total"].as_u64()), ("Ana".into(), "g".into(), Some(12)));
        let old = json!({ "added": [{ "id": "abc" }, { "id": "xyz" }] });
        let v = shown(&merge(p, &old));
        assert_eq!(v["items"].as_array().unwrap().len(), 2); // sem repetir a pública
        assert_eq!(shown(&json!({}))["connected"], false);
    }
}
