// Contas ligadas ao Sonora: janela de login do YouTube Music e o perfil público do Spotify.
use crate::api::{ApiErr, R};
use crate::playlists::{link, page_state, playlists_in};
use crate::store::{now_ms, read_json, s, write_json, State};
use axum::{extract::{Path as P, State as St}, Json};
use serde_json::{json, Value};
use std::{collections::HashSet, path::PathBuf, sync::{atomic::{AtomicBool, AtomicU64, Ordering}, Arc, Mutex, OnceLock}, time::{Duration, Instant}};
use tauri::{webview::PageLoadEvent, AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub static APP: OnceLock<AppHandle> = OnceLock::new();
type S = St<Arc<State>>;

// ======================= YouTube Music =======================
const WINDOW: &str = "login-youtube";
const LOGIN: &str = "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26next%3Dhttps%253A%252F%252Fmusic.youtube.com%252F";
const SITE: &str = "https://music.youtube.com/";
const QUIETA: &str = "https://www.youtube.com/robots.txt";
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

/// O login que está na janela agora, se já chegou inteiro.
async fn na_janela(w: &WebviewWindow) -> Option<String> {
    let w = w.clone();
    let l = tokio::task::spawn_blocking(move || w.cookies_for_url(site(SITE))).await.ok()?.ok()?;
    cookie_header(&l.iter().map(|c| (c.name().to_string(), c.value().to_string())).collect::<Vec<_>>())
}
/// Na versão de teste, o site do login pode ser um de mentira, neste PC.
fn site(x: &str) -> tauri::Url {
    let u: tauri::Url = x.parse().unwrap();
    #[cfg(debug_assertions)]
    if let Ok(b) = std::env::var("SONORA_TESTE_LOGIN") { return format!("{b}{}", u.path()).parse().unwrap(); }
    u
}
/// O navegador da conta: um perfil só do Sonora, onde a pessoa entra uma vez e fica conectada, como em qualquer navegador.
/// Quando o YouTube encerra o login em uso, é daqui que sai um novo. Sair da conta apaga tudo.
fn perfil() -> PathBuf { crate::motor_versao::raiz().with_file_name("navegador-conta") }
/// Sem login guardado, não sobra perfil: vale para quem saiu da conta ou fechou a janela no meio.
pub fn iniciar() {
    if !perfil().with_file_name("youtube-login.bin").exists() { let _ = std::fs::remove_dir_all(perfil()); }
}
/// Saiu da conta. O navegador leva um instante para soltar os arquivos; o que sobrar sai na próxima abertura.
pub fn esquece() {
    if let Some(app) = APP.get() { for n in [WINDOW, ESCONDIDA] { if let Some(w) = app.get_webview_window(n) { let _ = w.close(); } } }
    tokio::spawn(async { for _ in 0..40 { if std::fs::remove_dir_all(perfil()).is_ok() || !perfil().exists() { return; } tokio::time::sleep(Duration::from_millis(250)).await; } });
}

/// Abre a página de login do Google. `zera`: começa sem conta nenhuma. Senão, sai só o login do YouTube, que já não vale, e o do Google fica.
async fn abre(app: &AppHandle, nome: &str, a_vista: bool, zera: bool) -> Result<(WebviewWindow, Arc<AtomicBool>), String> {
    let quieta = Arc::new(AtomicBool::new(false));
    let chegou = quieta.clone();
    let w = WebviewWindowBuilder::new(app, nome, WebviewUrl::External("about:blank".parse().unwrap()));
    let (x, y) = crate::canto(app);
    let w = if !a_vista { w.visible(false).focused(false).skip_taskbar(true) } else if crate::quieto() { w.position(x, y).focused(false).skip_taskbar(true) } else { w.center() };
    let w = w
        .title("Entrar no YouTube Music")
        .inner_size(520.0, 720.0)
        .data_directory(perfil())
        .on_navigation(|u| u.scheme() == "https" || u.as_str() == "about:blank" || (cfg!(debug_assertions) && u.host_str() == Some("127.0.0.1")))
        .on_page_load(move |_, p| if p.event() == PageLoadEvent::Finished && p.url().path() == "/robots.txt" { chegou.store(true, Ordering::SeqCst) })
        .build()
        .map_err(|e| format!("Não abriu a janela de login: {e}"))?;
    let v = w.clone();
    let _ = tokio::task::spawn_blocking(move || {
        if zera { let _ = v.clear_all_browsing_data(); }
        for u in [SITE, QUIETA] { for c in v.cookies_for_url(site(u)).unwrap_or_default() { let _ = v.delete_cookie(c); } }
    }).await;
    // o login velho tem que ter saído: senão ele seria lido como se fosse o novo
    for _ in 0..15 { if na_janela(&w).await.is_none() { break; } tokio::time::sleep(Duration::from_millis(200)).await; }
    if na_janela(&w).await.is_some() { let _ = w.close(); return Err("Não deu para limpar o login antigo. Tente de novo.".into()); }
    let _ = w.navigate(site(LOGIN));
    Ok((w, quieta))
}
/// O login chegou: copia ele e fecha a janela.
async fn copia(w: &WebviewWindow, quieta: &AtomicBool, mut cookie: String, como: &str) -> String {
    let _ = w.hide(); // a parte da pessoa acabou
    // Com uma página do YouTube aberta, ele troca o login de tempos em tempos, e o copiado antes logo deixa de valer.
    // Por isso a janela vai para uma página sem programa nenhum e só aí o login é lido. É a receita do yt-dlp.
    let _ = w.navigate(site(QUIETA));
    for _ in 0..40 { if quieta.load(Ordering::SeqCst) { break; } tokio::time::sleep(Duration::from_millis(200)).await; }
    tokio::time::sleep(Duration::from_millis(700)).await; // uma troca que já estava a caminho ainda entra
    if let Some(c) = na_janela(w).await { cookie = c; }
    let _ = w.close();
    let tem = |n: &str| if cookie.contains(n) { "com" } else { "sem" };
    crate::diz!("login novo {como}: {} pedaços, {} o que gira, página quieta {}", cookie.split("; ").count(), tem("__Secure-1PSIDTS="), if quieta.load(Ordering::SeqCst) { "abriu" } else { "não abriu" });
    cookie
}

/// A janela para a pessoa entrar. A senha fica só entre ela e o Google.
pub async fn youtube_open() -> R {
    let app = APP.get().ok_or_else(|| ApiErr("A janela de login só abre no app do PC.".into()))?;
    if let Some(w) = app.get_webview_window(WINDOW) {
        let _ = w.set_focus();
        return Ok(Json(json!({ "ok": true })));
    }
    let turn = TURN.fetch_add(1, Ordering::SeqCst) + 1;
    // com um login que ainda vale, quem abre a janela quer outra conta
    let zera = crate::motor::com_conta().await && !crate::motor::login_caiu() && !crate::extra::login_recusado();
    let (w, quieta) = abre(app, WINDOW, true, zera).await.map_err(ApiErr)?;
    login_state(turn, json!({ "state": "waiting" }));
    tokio::spawn(async move {
        let app = w.app_handle().clone();
        for _ in 0..3000 {
            tokio::time::sleep(Duration::from_millis(300)).await;
            if app.get_webview_window(WINDOW).is_none() { return login_state(turn, json!({ "state": "closed" })); }
            let Some(cookie) = na_janela(&w).await else { continue };
            login_state(turn, json!({ "state": "checking" }));
            let cookie = copia(&w, &quieta, cookie, "pela janela").await;
            let r = crate::extra::use_cookie(&cookie).await;
            if r.is_ok() { *VOLTAS.lock().await = Voltas::nova(); }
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

// ---------- o login volta sozinho ----------
const ESCONDIDA: &str = "login-volta";
const PRAZO: Duration = Duration::from_secs(15);
const DESCANSO: Duration = Duration::from_secs(10 * 60);
fn descanso() -> Duration {
    #[cfg(debug_assertions)]
    if let Some(s) = std::env::var("SONORA_TESTE_DESCANSO").ok().and_then(|s| s.parse().ok()) { return Duration::from_secs(s); }
    DESCANSO
}
const JANELA: Duration = Duration::from_secs(6 * 3600);
const MAXIMO: usize = 6; // por janela de 6 h: se o YouTube encerra um atrás do outro, ele não quer, e o Sonora para
/// As últimas voltas. Depois de uma que não deu (o Google pediu a senha), só a pessoa entrando.
struct Voltas { quando: Vec<Instant>, parou: bool }
static VOLTAS: tokio::sync::Mutex<Voltas> = tokio::sync::Mutex::const_new(Voltas::nova());
impl Voltas {
    const fn nova() -> Voltas { Voltas { quando: Vec::new(), parou: false } }
    fn pode(&mut self, agora: Instant) -> bool {
        self.quando.retain(|t| agora.duration_since(*t) < JANELA);
        !self.parou && self.quando.len() < MAXIMO && self.quando.last().is_none_or(|t| agora.duration_since(*t) >= descanso())
    }
}
/// O YouTube encerrou o login em uso. Se a pessoa continua conectada no navegador da conta, pega um novo ali, sem mostrar nada
/// e sem senha: é a mesma página de entrar, que passa direto. Verdadeiro quando o login voltou a valer.
pub async fn volta_sozinho() -> bool {
    let mut v = VOLTAS.lock().await; // duas músicas esperando: uma abre, a outra aproveita
    if !crate::motor::login_caiu() && !crate::extra::login_recusado() { return true; }
    let Some(app) = APP.get().filter(|_| perfil().is_dir()) else { return false };
    if app.get_webview_window(WINDOW).is_some() || !v.pode(Instant::now()) { return false; } // a pessoa já está entrando, ou é cedo demais
    let t = Instant::now();
    v.quando.push(t);
    let (w, quieta) = match abre(app, ESCONDIDA, false, false).await { Ok(x) => x, Err(m) => { crate::diz!("login não voltou: {m}"); return false } };
    while t.elapsed() < PRAZO {
        tokio::time::sleep(Duration::from_millis(300)).await;
        if app.get_webview_window(ESCONDIDA).is_none() { return false; } // saiu da conta no meio
        let Some(cookie) = na_janela(&w).await else { continue };
        let cookie = copia(&w, &quieta, cookie, "sozinho").await;
        let r = crate::extra::renova_cookie(&cookie).await;
        crate::diz!("login {} em {:.1} s", if r.is_ok() { "voltou sozinho" } else { "novo não foi aceito" }, t.elapsed().as_secs_f64());
        v.parou = r.is_err();
        return r.is_ok();
    }
    // sem internet a página de entrar nem abre: isso não conta como recusa
    let abriu = w.url().is_ok_and(|u| u.host_str().is_some());
    let _ = w.close();
    v.parou = abriu;
    crate::diz!("login não voltou: {}", if abriu { "o Google pede para entrar de novo" } else { "sem resposta" });
    false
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
    fn login_volta_com_limite() {
        let (mut v, t) = (Voltas::nova(), Instant::now());
        assert!(v.pode(t), "a primeira vez pode");
        v.quando.push(t);
        assert!(!v.pode(t + Duration::from_secs(60)), "não insiste em seguida");
        for i in 1..6 { let h = t + DESCANSO * i; assert!(v.pode(h)); v.quando.push(h); }
        assert!(!v.pode(t + DESCANSO * 7), "seis em 6 h é o teto");
        assert!(v.pode(t + JANELA + Duration::from_secs(1)), "e depois volta a poder");
        v.parou = true;
        assert!(!v.pode(t + JANELA * 3), "o Google pediu a senha: só a pessoa");
    }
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
