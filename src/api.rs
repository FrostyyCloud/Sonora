// Rotas locais da API (porte do server/index.js). YouTube Music, letras e downloads vêm depois.
use crate::{atualizar, blur, contas, downloads, extra, lyrics, mobile, more, playlists};
use crate::store::*;
use axum::{
    body::Body,
    extract::{Path as P, Query, State as St},
    http::{header, HeaderMap, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
    Json, Router,
};
use rust_embed::RustEmbed;
use serde_json::{json, Map, Value};
use std::{collections::HashMap, fs, sync::Arc};

#[derive(RustEmbed)]
#[folder = "public/"]
struct Assets;

type S = St<Arc<State>>;
pub struct ApiErr(pub String);
impl IntoResponse for ApiErr {
    fn into_response(self) -> Response {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": self.0 }))).into_response()
    }
}
pub type R = Result<Json<Value>, ApiErr>;
fn err<T: Into<String>>(m: T) -> ApiErr {
    ApiErr(m.into())
}
fn ok(v: Value) -> R {
    Ok(Json(v))
}

fn cover_url(p: &Value) -> String {
    match p.get("cover").and_then(|c| c.as_str()) {
        Some("file") => format!("/api/my-playlists/{}/cover?v={}", s(p, "id"), p.get("coverAt").and_then(|v| v.as_i64()).unwrap_or(0)),
        Some(u) => u.to_string(),
        None => String::new(),
    }
}
pub fn summary(p: &Value) -> Value {
    let tracks = p["tracks"].as_array().cloned().unwrap_or_default();
    let cu = cover_url(p);
    let thumb = if cu.is_empty() { tracks.first().map(|t| s(t, "thumb")).unwrap_or_default() } else { cu.clone() };
    json!({
        "id": p["id"], "title": p["title"], "description": p.get("description").cloned().unwrap_or(json!("")),
        "count": tracks.len(), "cover": cu, "thumb": thumb,
        "thumbs": tracks.iter().take(4).map(|t| t["thumb"].clone()).collect::<Vec<_>>(), "updated": p["updated"],
    })
}
fn slim(t: &Value) -> Value {
    json!({
        "kind": "song", "id": t["id"], "title": t.get("title").cloned().unwrap_or(json!("")),
        "artists": t["artists"].as_array().map(|a| a.iter().map(|x| json!({"name": x["name"], "id": x.get("id").cloned().unwrap_or(Value::Null)})).collect::<Vec<_>>()).unwrap_or_default(),
        "album": t.get("album").filter(|a| !a.is_null()).map(|a| json!({"name": a["name"], "id": a.get("id").cloned().unwrap_or(Value::Null)})).unwrap_or(Value::Null),
        "thumb": t.get("thumb").cloned().unwrap_or(json!("")), "duration": t.get("duration").cloned().unwrap_or(json!(0)),
    })
}
fn with_pl<T>(st: &State, id: &str, f: impl FnOnce(&mut Value) -> T) -> Result<T, ApiErr> {
    let mut pls = st.playlists.lock().unwrap();
    let p = pls.iter_mut().find(|p| s(p, "id") == id).ok_or_else(|| err("Playlist não encontrada"))?;
    Ok(f(p))
}
pub fn add_tracks(p: &mut Value, tracks: &[Value]) -> usize {
    let mut have: std::collections::HashSet<String> = p["tracks"].as_array().unwrap().iter().map(|t| s(t, "id")).collect();
    let mut added = 0;
    for t in tracks {
        let id = s(t, "id");
        if id.is_empty() || have.contains(&id) {
            continue;
        }
        p["tracks"].as_array_mut().unwrap().push(slim(t));
        have.insert(id);
        added += 1;
    }
    p["updated"] = json!(now_ms());
    added
}
fn body_obj(b: &Value) -> Map<String, Value> {
    b.as_object().cloned().unwrap_or_default()
}

// ---------- geral ----------
async fn ping() -> Response {
    ([(header::CACHE_CONTROL, "no-store")], Json(json!({ "ok": true }))).into_response()
}
async fn info(St(st): S) -> R {
    ok(json!({
        "name": "Sonora", "version": env!("CARGO_PKG_VERSION"), "engine": "rust", "createdAt": "2025-12-14", "conta": st.active,
        "credits": ["Team OverTakers", "Team77 Devs", "Cruzx7"], "communityUrl": ""
    }))
}
async fn get_config(St(st): S) -> R {
    ok(st.public_cfg())
}
async fn post_config(St(st): S, Json(b): Json<Value>) -> R {
    const OK: [&str; 15] = ["keepSongs", "downloadDir", "format", "embedLyrics", "closeToTray", "gameMode", "logDetail", "logActions", "autoUpdate", "saveLrc", "lyricsProviders", "lyricsDelay", "volume", "normalize", "crossfade"];
    let patch: Map<String, Value> = body_obj(&b).into_iter().filter(|(k, _)| OK.contains(&k.as_str())).collect();
    st.save_cfg(&patch);
    ok(st.public_cfg())
}
async fn log_post() -> R {
    ok(json!({ "ok": true }))
}

// ---------- contas ----------
fn avatar_of(st: &State, id: &str) -> Option<(std::path::PathBuf, String, i64)> {
    let d = dir_of(&st.root, id);
    let p = read_json(&d.join("perfil.json"), Value::Null);
    let f = d.join("perfil-avatar.img");
    if p.get("avatar").and_then(|v| v.as_bool()).unwrap_or(false) && f.exists() {
        let t = p.get("avatarType").and_then(|v| v.as_str()).unwrap_or("image/jpeg").to_string();
        Some((f, t, p.get("avatarAt").and_then(|v| v.as_i64()).unwrap_or(0)))
    } else {
        None
    }
}
async fn accounts_list(St(st): S) -> R {
    let a = st.accounts.lock().unwrap().clone();
    let list: Vec<Value> = a["accounts"].as_array().unwrap().iter().map(|x| {
        let id = s(x, "id");
        let av = avatar_of(&st, &id).map(|(_, _, at)| format!("/api/accounts/{id}/avatar?v={at}")).unwrap_or_default();
        json!({ "id": id, "name": x["name"], "createdAt": x["createdAt"], "avatar": av })
    }).collect();
    ok(json!({ "active": a["active"], "accounts": list }))
}
async fn accounts_create(St(st): S, Json(b): Json<Value>) -> R {
    let name = clean_name(&s(&b, "name"));
    if name.is_empty() { return Err(err("Escolha um nome para a conta.")); }
    let mut a = st.accounts.lock().unwrap();
    if a["accounts"].as_array().unwrap().len() >= 12 { return Err(err("Limite de 12 contas neste PC.")); }
    let id = format!("c{}", rand_hex(8));
    let dir = dir_of(&st.root, &id);
    fs::create_dir_all(&dir).map_err(|e| err(e.to_string()))?;
    write_json(&dir.join("perfil.json"), &json!({ "name": name, "createdAt": now_ms(), "setupDone": false }), true);
    a["accounts"].as_array_mut().unwrap().push(json!({ "id": id, "name": name, "createdAt": now_ms() }));
    drop(a);
    st.save_accounts();
    ok(json!({ "id": id, "name": name }))
}
async fn accounts_switch(St(st): S, Json(b): Json<Value>) -> R {
    let id = s(&b, "id");
    {
        let mut a = st.accounts.lock().unwrap();
        if !a["accounts"].as_array().unwrap().iter().any(|x| s(x, "id") == id) { return Err(err("Conta não encontrada.")); }
        a["active"] = json!(id);
    }
    st.save_accounts();
    // reinicia o app já com a outra conta
    tokio::spawn(async {
        tokio::time::sleep(std::time::Duration::from_millis(400)).await;
        crate::motor::fechar();
        if let Ok(exe) = std::env::current_exe() {
            let _ = std::process::Command::new(exe).spawn();
        }
        std::process::exit(0);
    });
    ok(json!({ "ok": true, "restart": true }))
}
async fn accounts_delete(St(st): S, P(id): P<String>) -> R {
    if id == "principal" { return Err(err("A conta principal não pode ser apagada.")); }
    if id == st.active { return Err(err("Troque para outra conta antes de apagar esta.")); }
    if !id.chars().all(|c| c.is_ascii_alphanumeric()) { return Err(err("Pasta inválida.")); }
    {
        let mut a = st.accounts.lock().unwrap();
        let arr = a["accounts"].as_array_mut().unwrap();
        let i = arr.iter().position(|x| s(x, "id") == id).ok_or_else(|| err("Conta não encontrada."))?;
        arr.remove(i);
    }
    let _ = fs::remove_dir_all(dir_of(&st.root, &id)); // só dentro de "contas"
    st.save_accounts();
    ok(json!({ "ok": true }))
}
async fn account_avatar(St(st): S, P(id): P<String>) -> Response {
    img_file(avatar_of(&st, &id).map(|(f, t, _)| (f, t)), "max-age=3600")
}
fn img_file(i: Option<(std::path::PathBuf, String)>, cache: &str) -> Response {
    match i.and_then(|(f, t)| fs::read(f).ok().map(|b| (b, t))) {
        Some((b, t)) => ([(header::CONTENT_TYPE, t), (header::CACHE_CONTROL, cache.to_string())], b).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

// ---------- perfil ----------
fn profile_json(st: &State) -> Value {
    match st.profile.lock().unwrap().as_ref() {
        None => json!({ "exists": false }),
        Some(p) => json!({
            "exists": true, "name": p["name"], "createdAt": p["createdAt"],
            "avatar": if p.get("avatar").and_then(|v| v.as_bool()).unwrap_or(false) { format!("/api/profile/avatar?v={}", p.get("avatarAt").and_then(|v| v.as_i64()).unwrap_or(0)) } else { String::new() },
            "setupDone": p.get("setupDone").and_then(|v| v.as_bool()).unwrap_or(false),
            "ui": p.get("ui").cloned().unwrap_or(Value::Null), "prefs": p.get("prefs").cloned().unwrap_or(json!({})),
        }),
    }
}
async fn profile_get(St(st): S) -> R {
    ok(profile_json(&st))
}
async fn profile_save(St(st): S, Json(b): Json<Value>) -> R {
    let name = {
        let cur = st.profile.lock().unwrap();
        let raw = b.get("name").and_then(|v| v.as_str()).map(String::from).or_else(|| cur.as_ref().map(|p| s(p, "name"))).unwrap_or_default();
        clean_name(&raw)
    };
    if name.is_empty() { return Err(err("Escolha um nome para a conta.")); }
    {
        let mut cur = st.profile.lock().unwrap();
        let mut p = cur.take().unwrap_or_else(|| json!({ "createdAt": now_ms() }));
        p["name"] = json!(name);
        if let Some(ui) = b.get("ui").filter(|v| !v.is_null()) { p["ui"] = ui.clone(); }
        if let Some(pr) = b.get("prefs").and_then(|v| v.as_object()) {
            let mut m = p.get("prefs").and_then(|v| v.as_object()).cloned().unwrap_or_default();
            for (k, v) in pr { m.insert(k.clone(), v.clone()); }
            p["prefs"] = Value::Object(m);
        }
        if let Some(d) = b.get("setupDone").and_then(|v| v.as_bool()) { p["setupDone"] = json!(d); }
        *cur = Some(p);
    }
    st.save_profile();
    {
        let mut a = st.accounts.lock().unwrap();
        let act = st.active.clone();
        if let Some(x) = a["accounts"].as_array_mut().unwrap().iter_mut().find(|x| s(x, "id") == act) { x["name"] = json!(name); }
    }
    st.save_accounts();
    ok(profile_json(&st))
}
async fn profile_delete(St(st): S) -> R {
    let _ = fs::remove_file(st.dir.join("perfil-avatar.img"));
    let _ = fs::remove_file(st.dir.join("perfil.json"));
    *st.profile.lock().unwrap() = None;
    ok(json!({ "ok": true }))
}
pub fn parse_data_url(u: &str) -> Option<(String, Vec<u8>)> {
    use base64::Engine;
    let rest = u.strip_prefix("data:")?;
    let (mime, b64) = rest.split_once(";base64,")?;
    if !["image/png", "image/jpeg", "image/webp", "image/gif"].contains(&mime) { return None; }
    base64::engine::general_purpose::STANDARD.decode(b64.trim()).ok().map(|b| (mime.to_string(), b))
}
async fn profile_avatar_set(St(st): S, Json(b): Json<Value>) -> R {
    if st.profile.lock().unwrap().is_none() { return Err(err("Crie a conta primeiro.")); }
    let (mime, bytes) = parse_data_url(&s(&b, "dataUrl")).ok_or_else(|| err("Formato de imagem não suportado (use JPG, PNG, WEBP ou GIF)."))?;
    if bytes.len() > 6 * 4 * 1024 * 1024 { return Err(err("Imagem muito grande (máximo 6 MB).")); }
    fs::write(st.dir.join("perfil-avatar.img"), bytes).map_err(|e| err(e.to_string()))?;
    {
        let mut c = st.profile.lock().unwrap();
        let p = c.as_mut().unwrap();
        p["avatar"] = json!(true);
        p["avatarType"] = json!(mime);
        p["avatarAt"] = json!(now_ms());
    }
    st.save_profile();
    ok(profile_json(&st))
}
async fn profile_avatar_del(St(st): S) -> R {
    let _ = fs::remove_file(st.dir.join("perfil-avatar.img"));
    {
        let mut c = st.profile.lock().unwrap();
        if let Some(p) = c.as_mut() {
            let o = p.as_object_mut().unwrap();
            o.remove("avatar");
            o.remove("avatarType");
            o.insert("avatarAt".into(), json!(now_ms()));
        }
    }
    st.save_profile();
    ok(profile_json(&st))
}
async fn profile_avatar_get(St(st): S) -> Response {
    let t = st.profile.lock().unwrap().as_ref().and_then(|p| p.get("avatarType").and_then(|v| v.as_str()).map(String::from)).unwrap_or_else(|| "image/jpeg".into());
    img_file(Some((st.dir.join("perfil-avatar.img"), t)), "no-cache")
}

// ---------- playlists próprias ----------
async fn pl_list(St(st): S) -> R {
    ok(Value::Array(st.playlists.lock().unwrap().iter().map(summary).collect()))
}
async fn pl_create(St(st): S, Json(b): Json<Value>) -> R {
    let title: String = s(&b, "title").trim().chars().take(100).collect();
    let title = if title.is_empty() { "Nova playlist".to_string() } else { title };
    let mut p = json!({ "id": rand_hex(8), "title": title, "tracks": [], "created": now_ms(), "updated": now_ms() });
    let tracks = b.get("tracks").and_then(|t| t.as_array()).cloned().unwrap_or_default();
    add_tracks(&mut p, &tracks);
    let sm = summary(&p);
    st.playlists.lock().unwrap().insert(0, p);
    st.save_playlists();
    ok(sm)
}
async fn pl_get(St(st): S, P(id): P<String>) -> R {
    let v = with_pl(&st, &id, |p| { let mut o = p.clone(); o["cover"] = json!(cover_url(p)); o })?;
    ok(v)
}
async fn pl_patch(St(st): S, P(id): P<String>, Json(b): Json<Value>) -> R {
    let v = with_pl(&st, &id, |p| {
        if let Some(t) = b.get("title").and_then(|v| v.as_str()) {
            let t: String = t.trim().chars().take(100).collect();
            if !t.is_empty() { p["title"] = json!(t); }
        }
        if let Some(d) = b.get("description").and_then(|v| v.as_str()) { p["description"] = json!(d.trim().chars().take(500).collect::<String>()); }
        // nova ordem das músicas: quem não veio na lista fica no fim, nada some
        if let Some(o) = b.get("order").and_then(|v| v.as_array()) {
            let pos: std::collections::HashMap<&str, usize> = o.iter().enumerate().filter_map(|(i, x)| Some((x.as_str()?, i))).collect();
            if let Some(tr) = p["tracks"].as_array_mut() { tr.sort_by_key(|t| pos.get(t["id"].as_str().unwrap_or("")).copied().unwrap_or(usize::MAX)); }
        }
        p["updated"] = json!(now_ms());
        summary(p)
    })?;
    st.save_playlists();
    ok(v)
}
async fn pl_delete(St(st): S, P(id): P<String>) -> R {
    st.playlists.lock().unwrap().retain(|p| s(p, "id") != id);
    let _ = fs::remove_file(cover_path(&st, &id));
    st.save_playlists();
    ok(json!({ "ok": true }))
}
fn cover_path(st: &State, id: &str) -> std::path::PathBuf {
    let clean: String = id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').collect();
    st.dir.join("capas").join(format!("{clean}.img"))
}
async fn pl_cover_set(St(st): S, P(id): P<String>, Json(b): Json<Value>) -> R {
    let _ = fs::remove_file(cover_path(&st, &id));
    let mut file_type = String::new();
    if b.get("remove").and_then(|v| v.as_bool()).unwrap_or(false) {
    } else if let Some(d) = b.get("dataUrl").and_then(|v| v.as_str()) {
        let (mime, bytes) = parse_data_url(d).ok_or_else(|| err("Formato de imagem não suportado (use JPG, PNG, WEBP ou GIF)."))?;
        if bytes.len() > 8 * 4 * 1024 * 1024 { return Err(err("Imagem muito grande (máximo 8 MB).")); }
        fs::write(cover_path(&st, &id), bytes).map_err(|e| err(e.to_string()))?;
        file_type = mime;
    } else if let Some(u) = b.get("url").and_then(|v| v.as_str()) {
        let okhost = u.strip_prefix("https://").and_then(|r| r.split('/').next()).map_or(false, |h| ["googleusercontent.com", "ytimg.com", "ggpht.com"].iter().any(|d| h == *d || h.ends_with(&format!(".{d}"))));
        if !okhost { return Err(err("Endereço de imagem não permitido.")); }
        file_type = format!("url:{u}");
    }
    let v = with_pl(&st, &id, |p| {
        let o = p.as_object_mut().unwrap();
        o.remove("cover");
        if let Some(u) = file_type.strip_prefix("url:") { o.insert("cover".into(), json!(u)); }
        else if !file_type.is_empty() { o.insert("cover".into(), json!("file")); o.insert("coverType".into(), json!(file_type)); }
        o.insert("coverAt".into(), json!(now_ms()));
        o.insert("updated".into(), json!(now_ms()));
        summary(p)
    })?;
    st.save_playlists();
    ok(v)
}
async fn pl_cover_get(St(st): S, P(id): P<String>) -> Response {
    let t = st.playlists.lock().unwrap().iter().find(|p| s(p, "id") == id && s(p, "cover") == "file").map(|p| { let t = s(p, "coverType"); if t.is_empty() { "image/jpeg".into() } else { t } });
    img_file(t.map(|t| (cover_path(&st, &id), t)), "max-age=31536000")
}
async fn pl_add(St(st): S, P(id): P<String>, Json(b): Json<Value>) -> R {
    let tracks = b.get("tracks").and_then(|t| t.as_array()).cloned().unwrap_or_default();
    let (added, total) = with_pl(&st, &id, |p| { let a = add_tracks(p, &tracks); (a, p["tracks"].as_array().unwrap().len()) })?;
    st.save_playlists();
    ok(json!({ "added": added, "total": total }))
}
async fn pl_remove(St(st): S, P((id, tid)): P<(String, String)>) -> R {
    let total = with_pl(&st, &id, |p| { p["tracks"].as_array_mut().unwrap().retain(|t| s(t, "id") != tid); p["updated"] = json!(now_ms()); p["tracks"].as_array().unwrap().len() })?;
    st.save_playlists();
    ok(json!({ "total": total }))
}
async fn pl_move(St(st): S, P(id): P<String>, Json(b): Json<Value>) -> R {
    let (from, to) = (b["from"].as_i64().unwrap_or(-1), b["to"].as_i64().unwrap_or(-1));
    with_pl(&st, &id, |p| {
        let arr = p["tracks"].as_array_mut().unwrap();
        let n = arr.len() as i64;
        if from < 0 || from >= n || to < 0 || to >= n { return Err(err("Posição inválida")); }
        let t = arr.remove(from as usize);
        arr.insert(to as usize, t);
        p["updated"] = json!(now_ms());
        Ok(())
    })??;
    st.save_playlists();
    ok(json!({ "ok": true }))
}

// ---------- histórico ----------
async fn hist_post(St(st): S, Json(b): Json<Value>) -> R {
    if let Some(id) = b.get("close").and_then(|v| v.as_str()) {
        {
            let mut h = st.history.lock().unwrap();
            if let Some(last) = h["plays"].as_array_mut().and_then(|a| a.last_mut()) {
                if s(last, "id") == id { last["closed"] = json!(true); }
            }
        }
        st.save_history();
        return ok(json!({ "ok": true }));
    }
    let track = &b["track"];
    let sec = b["seconds"].as_f64().unwrap_or(0.0).min(3600.0);
    let id = s(track, "id");
    if id.is_empty() || sec <= 0.0 { return ok(json!({ "ok": false })); }
    {
        let mut h = st.history.lock().unwrap();
        h["tracks"][&id] = slim(track);
        let now = now_ms();
        let plays = h["plays"].as_array_mut().unwrap();
        let merge = plays.last().map_or(false, |l| s(l, "id") == id && now - l["at"].as_i64().unwrap_or(0) < 600_000 && !l.get("closed").and_then(|c| c.as_bool()).unwrap_or(false));
        if merge {
            let l = plays.last_mut().unwrap();
            l["sec"] = json!(l["sec"].as_f64().unwrap_or(0.0) + sec);
            l["at"] = json!(now);
        } else {
            plays.push(json!({ "id": id, "at": now, "sec": sec }));
        }
        if plays.len() > 50_000 { let n = plays.len() - 50_000; plays.drain(0..n); }
    }
    st.save_history();
    ok(json!({ "ok": true }))
}
async fn hist_recent(St(st): S, Query(q): Query<HashMap<String, String>>) -> R {
    let limit: usize = q.get("limit").and_then(|v| v.parse().ok()).unwrap_or(30);
    let h = st.history.lock().unwrap();
    let mut seen = std::collections::HashSet::new();
    let mut out = vec![];
    for p in h["plays"].as_array().unwrap().iter().rev() {
        if out.len() >= limit { break; }
        let id = s(p, "id");
        if seen.contains(&id) || p["sec"].as_f64().unwrap_or(0.0) < 20.0 { continue; }
        seen.insert(id.clone());
        if let Some(t) = h["tracks"].get(&id) {
            let mut t = t.clone();
            t["playedAt"] = p["at"].clone();
            out.push(t);
        }
    }
    ok(Value::Array(out))
}
async fn hist_clear(St(st): S) -> R {
    *st.history.lock().unwrap() = json!({ "plays": [], "tracks": {} });
    st.save_history();
    ok(json!({ "ok": true }))
}

// ---------- YouTube Music ----------
fn yr(r: Result<Value, String>) -> R {
    r.map(Json).map_err(|e| { let m = plain_error(&e); if m != e { eprintln!("youtube: {e}"); } ApiErr(m) })
}
/// Erro técnico do YouTube em palavras que dizem o que fazer.
fn plain_error(e: &str) -> String {
    let l = e.to_lowercase();
    if l.contains("not found") || l.contains("no contents") || l.contains("unavailable") { "O YouTube não mostrou esta página agora. Ela pode ter saído do ar ou ser privada.".into() }
    else if l.contains("extraction error") || l.contains("invalid data") || l.contains("deserializ") || l.contains("deobfuscation") { "O YouTube respondeu de um jeito que o app não entendeu.".into() }
    else if l.contains("http error") || l.contains("error sending request") || l.contains("timed out") { "O YouTube não respondeu.".into() }
    else { e.into() }
}
type Q = Query<HashMap<String, String>>;
fn qs(q: &HashMap<String, String>, k: &str) -> String {
    q.get(k).cloned().unwrap_or_default()
}
async fn home_fresh(st: &State) -> Result<Value, String> {
    let v = if crate::helper::get("/account").await.map_or(false, |a| a["loggedIn"] == true) {
        match crate::helper::get("/home").await { Ok(h) => h, Err(_) => crate::yt::home(&st.root).await? }
    } else {
        crate::yt::home(&st.root).await?
    };
    if v["sections"].as_array().map_or(false, |a| !a.is_empty()) { write_json(&st.dir.join("home-cache.json"), &v, false); }
    Ok(v)
}
/// Mostra a última Início na hora e atualiza por trás (se passou de 8 min).
async fn yt_home(St(st): S) -> R {
    let file = st.dir.join("home-cache.json");
    let _ = crate::yt::HOME_FILE.set(file.clone());
    let cached = read_json(&file, Value::Null);
    if cached["sections"].as_array().map_or(false, |a| !a.is_empty()) {
        let age = fs::metadata(&file).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).map_or(u64::MAX, |d| d.as_secs());
        if age > 480 {
            let st2 = st.clone();
            tokio::spawn(async move { let _ = home_fresh(&st2).await; });
        }
        return ok(cached);
    }
    let st2 = st.clone();
    match tokio::spawn(async move { home_fresh(&st2).await }).await.unwrap_or_else(|e| Err(e.to_string())) {
        Ok(v) => ok(v),
        Err(_) => ok(json!({ "sections": [], "offline": true })),
    }
}
async fn yt_search(St(st): S, Query(q): Q) -> R {
    let (text, ty) = (qs(&q, "q"), q.get("type").cloned().unwrap_or_else(|| "all".into()));
    yr(crate::yt::cached(&format!("s:{ty}:{}", text.to_lowercase()), 600, crate::yt::search(&st.root, &text, &ty)).await)
}
async fn yt_suggest(St(st): S, Query(q): Q) -> R {
    let text = qs(&q, "q");
    yr(crate::yt::cached(&format!("g:{}", text.to_lowercase()), 1800, crate::yt::suggestions(&st.root, &text)).await)
}
async fn yt_album(St(st): S, P(id): P<String>) -> R {
    yr(kept(&st, &format!("a:{id}"), 1800, crate::yt::album(&st.root, &id)).await)
}
async fn yt_playlist(St(st): S, P(id): P<String>) -> R {
    yr(playlist_kept(&st, &id).await)
}
async fn playlist_kept(st: &State, id: &str) -> Result<Value, String> {
    let bare = id.strip_prefix("VL").unwrap_or(id);
    // playlists da conta (privadas) só abrem pelo helper com login; as públicas seguem pelo caminho normal
    kept(st, &format!("p:{bare}"), 600, async {
        match crate::yt::playlist(&st.root, bare).await {
            Err(e) if !e.starts_with(NO_NET) => match crate::helper::get(&format!("/playlist/{bare}")).await {
                Ok(v) if v["tracks"].as_array().map_or(false, |a| !a.is_empty()) => Ok(v),
                _ => Err(e),
            },
            r => r,
        }
    }).await
}
async fn yt_artist(St(st): S, P(id): P<String>) -> R {
    yr(kept(&st, &format!("r:{id}"), 1200, crate::yt::artist(&st.root, &id)).await)
}
const NO_NET: &str = "Sem internet";

fn page_file(st: &State, key: &str) -> std::path::PathBuf {
    let c: String = key.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '.' }).take(120).collect();
    // o Windows não separa maiúscula de minúscula no nome, e os códigos do YouTube separam
    let h = key.bytes().fold(5381u32, |h, b| h.wrapping_mul(33) ^ b as u32);
    st.dir.join("telas").join(format!("{c}.{h:08x}.json"))
}
/// Tela do YouTube que também fica guardada no PC: sem internet (ou se o YouTube falhar) abre a última que deu certo.
async fn kept<F: std::future::Future<Output = Result<Value, String>>>(st: &State, key: &str, ttl: u64, f: F) -> Result<Value, String> {
    let file = page_file(st, key);
    let full = |v: &Value| ["tracks", "sections"].iter().any(|k| v[*k].as_array().map_or(false, |a| !a.is_empty()));
    let r = crate::yt::cached(key, ttl, async {
        let v = f.await?;
        if full(&v) {
            let _ = fs::create_dir_all(st.dir.join("telas"));
            write_json(&file, &v, false);
        }
        Ok(v)
    }).await;
    match r {
        Ok(v) if full(&v) => Ok(v),
        other => {
            let mut old = read_json(&file, Value::Null);
            if !full(&old) { return other; }
            old["saved"] = json!(true);
            Ok(old)
        }
    }
}
/// Guarda por trás as playlists da conta, para abrirem sem internet mesmo as que ainda não foram abertas.
pub fn keep_library(st: Arc<State>, lib: &Value) {
    static BUSY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    let ids: Vec<String> = lib["sections"].as_array().into_iter().flatten().flat_map(|x| x["items"].as_array().cloned().unwrap_or_default())
        .filter(|i| i["kind"] == "playlist").map(|i| s(&i, "id")).filter(|i| !i.is_empty())
        .filter(|i| fs::metadata(page_file(&st, &format!("p:{}", i.strip_prefix("VL").unwrap_or(i)))).and_then(|m| m.modified()).ok()
            .and_then(|t| t.elapsed().ok()).map_or(true, |d| d.as_secs() > 12 * 3600)).take(60).collect();
    if ids.is_empty() || BUSY.swap(true, std::sync::atomic::Ordering::SeqCst) { return; }
    tokio::spawn(async move {
        for id in ids {
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            if let Err(e) = playlist_kept(&st, &id).await { if e.starts_with(NO_NET) { break; } }
        }
        BUSY.store(false, std::sync::atomic::Ordering::SeqCst);
    });
}
async fn yt_upnext(St(st): S, P(id): P<String>) -> R {
    yr(crate::yt::cached(&format!("u:{id}"), 900, crate::yt::up_next(&st.root, &id)).await)
}
async fn yt_resolve(St(st): S, Query(q): Q) -> R {
    yr(crate::yt::resolve_link(&st.root, &qs(&q, "url")).await)
}
/// O som está vindo? E o que houve com esta música? A tela pergunta só quando falta som.
async fn yt_som(Query(q): Q) -> R { Ok(Json(crate::yt::estado(&qs(&q, "id")).await)) }
fn sem_som(f: crate::motor::Falha) -> Response { (StatusCode::BAD_GATEWAY, Json(json!({ "error": f.texto, "motivo": f.motivo.nome() }))).into_response() }
async fn yt_tentar(P(id): P<String>) -> Response {
    match crate::yt::tentar(&id).await { Ok(()) => Json(json!({ "ok": true })).into_response(), Err(f) => sem_som(f) }
}
/// Deixa a música pronta para tocar. A tela só troca de música quando isto responde; se ela desistir, a busca para.
async fn yt_preparar(St(st): S, P(id): P<String>) -> Response {
    let no_pc = crate::guardadas::no_pc(&st, &id).is_some();
    if !no_pc { if let Err(f) = crate::yt::esperando(&id).await { return sem_som(f); } }
    Json(json!({ "ok": true, "noPc": no_pc })).into_response()
}
/// Sem nenhum byte por 10 s, corta: o navegador pede de novo do mesmo ponto, em vez de ficar mudo.
fn com_prazo(r: reqwest::Response) -> impl futures::Stream<Item = std::io::Result<bytes::Bytes>> {
    futures::stream::unfold(Some(r), |r| async move {
        let mut r = r?;
        match tokio::time::timeout(std::time::Duration::from_secs(10), r.chunk()).await {
            Ok(Ok(Some(b))) => Some((Ok(b), Some(r))),
            Ok(Ok(None)) => None,
            Ok(Err(e)) => Some((Err(std::io::Error::other(e)), None)),
            Err(_) => { crate::diz!("o som parou por 10 s: a tela pede de novo do mesmo ponto"); Some((Err(std::io::ErrorKind::TimedOut.into()), None)) }
        }
    })
}
async fn yt_source(St(st): S, P(id): P<String>) -> R {
    if let Some(d) = downloads::local_file(&st, &id) {
        let size = fs::metadata(s(&d, "file")).map(|m| m.len()).unwrap_or(0);
        return ok(json!({ "local": true, "codec": d["codec"], "bitrate": d["bitrate"], "format": d["format"], "file": d["file"], "size": size }));
    }
    if let Some(d) = crate::guardadas::pega(&st, &id, false) {
        return ok(json!({ "local": true, "guardada": true, "codec": d["codec"], "bitrate": d["bitrate"], "format": d["format"], "size": d["size"], "loudnessDb": d["loudnessDb"], "sampleRate": d["sampleRate"], "channels": d["channels"], "mime": d["mime"], "itag": d["itag"] }));
    }
    let s = crate::yt::audio_source(&id).await.map_err(|f| ApiErr(f.texto))?;
    ok(json!({
        "local": false, "codec": s.codec, "bitrate": s.bitrate, "itag": s.itag, "loudnessDb": s.loudness_db,
        "sampleRate": s.rate, "mime": s.mime, "client": "rust", "channels": s.channels, "size": s.size,
    }))
}
async fn yt_stream(St(st): S, P(id): P<String>, headers: HeaderMap) -> Response {
    if let Some(d) = downloads::local_file(&st, &id) {
        return downloads::serve_local(&d, headers.get(header::RANGE).and_then(|v| v.to_str().ok())).await;
    }
    if let Some(d) = crate::guardadas::pega(&st, &id, true) {
        return downloads::serve_local(&d, headers.get(header::RANGE).and_then(|v| v.to_str().ok())).await;
    }
    for attempt in 0..2 {
        let achada = if crate::yt::pronta(&id) { crate::yt::audio_source(&id).await } else { crate::yt::esperando(&id).await };
        let src = match achada { Ok(s) => s, Err(f) => return sem_som(f) };
        // o YouTube estrangula pedidos sem fim: pedimos no máximo 4 MB por vez
        let rng = headers.get(header::RANGE).and_then(|v| v.to_str().ok()).unwrap_or("bytes=0-");
        let (a, b) = rng.trim_start_matches("bytes=").split_once('-').unwrap_or(("0", ""));
        let start: u64 = a.parse().unwrap_or(0);
        let mut end: u64 = b.parse().unwrap_or(start + 4 * 1024 * 1024 - 1);
        if src.size > 0 { end = end.min(src.size - 1).min(start + 4 * 1024 * 1024 - 1); }
        let fim = src.size;
        if fim > 0 {
            if start >= fim { return (StatusCode::RANGE_NOT_SATISFIABLE, [(header::CONTENT_RANGE, format!("bytes */{fim}"))]).into_response(); }
            end = end.min(fim - 1);
        }
        let client = crate::net::http();
        let up = match client.get(&src.url).header("User-Agent", &src.ua).header("Range", format!("bytes={start}-{end}")).send().await {
            Ok(u) => u,
            Err(_) if attempt == 0 => { crate::yt::forget(&id); continue; }
            Err(_) => return caiu(&id),
        };
        eprintln!("stream {id} bytes={start}-{end} client={} -> {}", src.ua.split('/').next().unwrap_or(""), up.status());
        if !up.status().is_success() { crate::diz!("stream {id} em {start}: {}", up.status().as_u16()); }
        if matches!(up.status().as_u16(), 403 | 410) && attempt == 0 { crate::yt::forget(&id); continue; }
        if !up.status().is_success() { crate::yt::forget(&id); return caiu(&id); }
        let len = up.content_length().unwrap_or(0);
        let total = if fim > 0 { fim.to_string() } else { "*".into() };
        let mime = src.mime.split(';').next().unwrap_or("audio/mp4").to_string();
        return Response::builder()
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_TYPE, mime)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_LENGTH, len)
            .header(header::CONTENT_RANGE, format!("bytes {start}-{}/{total}", start + len.saturating_sub(1)))
            .body(Body::from_stream(futures::TryStreamExt::inspect_ok(com_prazo(up), {
                let (st, id, mut pos) = (st.clone(), id.clone(), start);
                move |b| { crate::guardadas::trecho(&st, &id, &src, pos, b); pos += b.len() as u64; }
            })))
            .unwrap();
    }
    caiu(&id)
}
/// O endereço do som morreu e o novo também não serviu: a tela tenta de novo do mesmo ponto.
fn caiu(id: &str) -> Response {
    let f = crate::motor::Falha::nova(crate::motor::Motivo::Rede, "Sem resposta do YouTube. Pode ser a internet.");
    crate::yt::anota(id, &f);
    sem_som(f)
}
pub fn capa_conhecida(u: &str) -> bool {
    u.strip_prefix("https://").and_then(|r| r.split('/').next()).is_some_and(|h| IMG_HOSTS.iter().any(|d| h == *d || h.ends_with(&format!(".{d}"))))
}
const IMG_HOSTS: [&str; 5] = ["googleusercontent.com", "ytimg.com", "ggpht.com", "scdn.co", "spotifycdn.com"];
/// Bytes de uma capa: da internet (e guarda) ou da cópia no disco. Endereços do próprio app também valem.
pub async fn image_bytes(st: &State, u: &str) -> Option<Vec<u8>> {
    if u.starts_with("/api/") {
        if u.starts_with("/api/blur") || u.contains("..") { return None; }
        let r = crate::net::http().get(format!("http://127.0.0.1:{}{u}", crate::port())).timeout(std::time::Duration::from_secs(8)).send().await.ok()?;
        return if r.status().is_success() { r.bytes().await.ok().map(|b| b.to_vec()) } else { None };
    }
    let host = u.strip_prefix("https://").and_then(|r| r.split('/').next())?;
    if !IMG_HOSTS.iter().any(|d| host == *d || host.ends_with(&format!(".{d}"))) { return None; }
    let cache = img_cache_path(&st.root, u);
    if let Ok(r) = crate::net::http().get(u).timeout(std::time::Duration::from_secs(12)).send().await {
        if r.status().is_success() {
            if let Ok(b) = r.bytes().await {
                let _ = fs::write(&cache, &b);
                return Some(b.to_vec());
            }
        }
    }
    fs::read(&cache).ok() // sem internet (ou servidor recusou): usa a cópia guardada
}
async fn yt_img(St(st): S, Query(q): Q) -> Response {
    let u = qs(&q, "u");
    if u.starts_with('/') { return StatusCode::BAD_REQUEST.into_response(); }
    let Some(b) = image_bytes(&st, &u).await else { return StatusCode::BAD_GATEWAY.into_response() };
    let t = if b.starts_with(&[0x89, b'P']) { "image/png" } else if b.starts_with(b"RIFF") { "image/webp" } else { "image/jpeg" };
    ([(header::CONTENT_TYPE, t), (header::CACHE_CONTROL, "max-age=86400")], b).into_response()
}

/// A chave ignora o tamanho pedido (=w544-h544, =s120): uma cópia serve para todos.
pub fn img_cache_path(root: &std::path::Path, url: &str) -> std::path::PathBuf {
    use sha2::{Digest, Sha256};
    let base = url.split("=w").next().unwrap_or(url);
    let base = base.split("=s").next().unwrap_or(base);
    let dir = root.join("imgcache");
    let _ = fs::create_dir_all(&dir);
    let h: String = Sha256::digest(base.as_bytes()).iter().take(16).map(|b| format!("{b:02x}")).collect();
    dir.join(h)
}
// ---------- arquivos da interface ----------
async fn static_files(uri: Uri, rq: HeaderMap) -> Response {
    let mut path = uri.path().trim_start_matches('/').to_string();
    if path.is_empty() { path = "index.html".into(); }
    match Assets::get(&path) {
        Some(f) => {
            // com etiqueta, a janela reaproveita o que já leu (e o código já compilado) em vez de baixar tudo a cada abertura
            let tag = format!("\"{}\"", f.metadata.sha256_hash().iter().take(8).map(|b| format!("{b:02x}")).collect::<String>());
            if rq.get(header::IF_NONE_MATCH).map_or(false, |v| v.as_bytes() == tag.as_bytes()) { return StatusCode::NOT_MODIFIED.into_response(); }
            let mime = mime_guess::from_path(&path).first_or_octet_stream();
            let mut h = HeaderMap::new();
            h.insert(header::ETAG, tag.parse().unwrap());
            h.insert(header::CONTENT_TYPE, mime.as_ref().parse().unwrap());
            h.insert(header::CACHE_CONTROL, "no-cache".parse().unwrap());
            let body = match f.data { std::borrow::Cow::Borrowed(b) => Body::from(b), std::borrow::Cow::Owned(v) => Body::from(v) };
            (h, body).into_response()
        }
        None => StatusCode::NOT_FOUND.into_response(),
    }
}
async fn api_missing(uri: Uri) -> Response {
    // Rotas que ainda não foram portadas para Rust (YouTube Music, letras, downloads...).
    (StatusCode::NOT_IMPLEMENTED, Json(json!({ "error": format!("Ainda não disponível na versão Rust: {}", uri.path()) }))).into_response()
}

pub fn router(st: Arc<State>) -> Router {
    Router::new()
        .route("/api/ping", get(ping))
        .route("/api/info", get(info))
        .route("/api/config", get(get_config).post(post_config))
        .route("/api/log", post(log_post))
        .route("/api/accounts", get(accounts_list).post(accounts_create))
        .route("/api/accounts/switch", post(accounts_switch))
        .route("/api/accounts/{id}", delete(accounts_delete))
        .route("/api/accounts/{id}/avatar", get(account_avatar))
        .route("/api/profile", get(profile_get).post(profile_save).delete(profile_delete))
        .route("/api/profile/avatar", get(profile_avatar_get).post(profile_avatar_set).delete(profile_avatar_del))
        .route("/api/my-playlists", get(pl_list).post(pl_create))
        .route("/api/my-playlists/{id}", get(pl_get).patch(pl_patch).delete(pl_delete))
        .route("/api/my-playlists/{id}/cover", get(pl_cover_get).post(pl_cover_set))
        .route("/api/my-playlists/{id}/tracks", post(pl_add))
        .route("/api/my-playlists/{id}/tracks/{tid}", delete(pl_remove))
        .route("/api/my-playlists/{id}/move", post(pl_move))
        .route("/api/history", post(hist_post).delete(hist_clear))
        .route("/api/aleatorio", post(crate::aleatorio::post))
        .route("/api/history/recent", get(hist_recent))
        .route("/api/favorites", get(extra::fav_list).post(extra::fav_toggle))
        .route("/api/saved", get(extra::saved_list).post(extra::saved_toggle))
        .route("/api/background", get(extra::bg_get).post(extra::bg_set).delete(extra::bg_del))
        .route("/api/stats", get(extra::stats_get))
        .route("/api/library/known", get(extra::known_get))
        .route("/api/mixes", get(extra::mixes))
        .route("/api/para-voce", get(crate::paravoce::mixes))
        .route("/api/replay", get(crate::paravoce::replay))
        .route("/api/backup", get(extra::backup_get).post(extra::backup_post))
        .route("/api/account", get(extra::account_info))
        .route("/api/account/cookie", post(extra::account_cookie))
        .route("/api/account/youtube/open", post(contas::youtube_open))
        .route("/api/account/youtube/status", get(contas::youtube_status))
        .route("/api/account/spotify", get(contas::spotify_get).post(contas::spotify_set).delete(contas::spotify_off))
        .route("/api/account/spotify/playlists", post(contas::spotify_add))
        .route("/api/account/spotify/playlists/{id}", delete(contas::spotify_remove))
        .route("/api/account/logout", post(extra::account_logout))
        .route("/api/account/google/start", post(extra::google_start))
        .route("/api/account/google/status", get(extra::google_status))
        .route("/api/open-url", post(extra::open_url))
        .route("/api/library", get(extra::library_yt))
        .route("/api/library/hidden", post(extra::yt_pl_hide))
        .route("/api/yt-playlist/{id}/tracks/{vid}", post(extra::yt_pl_add).delete(extra::yt_pl_remove))
        .route("/api/registro", get(extra::registro))
        .route("/api/lyrics/{id}", get(lyrics::get_lyrics))
        .route("/api/lyrics/{id}/custom", post(lyrics::set_custom).delete(lyrics::remove_custom))
        .route("/api/lyrics/{id}/sync", get(crate::lyrics::sync))
        .route("/api/lyrics/{id}/offset", post(lyrics::set_offset))
        .route("/api/lyrics-repo", get(lyrics::list_repo).delete(lyrics::clear_repo))
        .route("/api/lyrics-repo/export", post(lyrics::export_repo))
        .route("/api/guardadas", get(crate::guardadas::lista))
        .route("/api/guardadas/limpar", post(crate::guardadas::limpar))
        .route("/api/guardadas/limite", post(crate::guardadas::ajustar))
        .route("/api/som", get(yt_som))
        .route("/api/tentar/{id}", post(yt_tentar))
        .route("/api/preparar/{id}", post(yt_preparar))
        .route("/api/adiantar", post(crate::adiantar::pedir))
        .route("/api/palpite", post(crate::palpite::pedir))
        .route("/api/downloads", get(downloads::list).post(downloads::enqueue))
        .route("/api/downloads/open-folder", post(downloads::open_folder))
        .route("/api/downloads/{id}", delete(downloads::remove))
        .route("/api/downloads/{id}/cancel", post(downloads::cancel))
        .route("/api/downloads/{id}/retry", post(downloads::retry))
        .route("/api/downloads-clear-failed", post(downloads::clear_failed))
        .route("/api/home", get(yt_home))
        .route("/api/search", get(yt_search))
        .route("/api/suggest", get(yt_suggest))
        .route("/api/album/{id}", get(yt_album))
        .route("/api/playlist/{id}", get(yt_playlist))
        .route("/api/artist/{id}", get(yt_artist))
        .route("/api/upnext/{id}", get(yt_upnext))
        .route("/api/resolve", get(yt_resolve))
        .route("/api/source/{id}", get(yt_source))
        .route("/api/stream/{id}", get(yt_stream))
        .route("/api/img", get(yt_img))
        .merge(crate::sala::rotas())
        .route("/api/mobile", get(mobile::get).post(mobile::set))
        .route("/api/radios", get(more::radios_list))
        .route("/api/radios/custom", post(more::radio_custom))
        .route("/api/radios/{id}", get(more::radio_get))
        .route("/api/smart", get(more::smart_list).post(more::smart_create))
        .route("/api/smart/preview", post(more::smart_preview))
        .route("/api/smart/{id}", get(more::smart_get).put(more::smart_update).delete(more::smart_delete))
        .route("/api/import/spotify", post(more::spotify_start))
        .route("/api/blur", get(blur::get))
        .route("/api/playlists/search", get(playlists::search))
        .route("/api/spotify/{id}", get(playlists::spotify_open))
        .route("/api/spotify-resolve", get(playlists::spotify_resolve))
        .route("/api/spotify-find", post(playlists::spotify_find))
        .route("/api/spotify-link", get(more::spotify_link))
        .route("/api/import/{id}", get(more::spotify_status))
        .route("/api/my-playlists/{id}/share", get(more::share_get))
        .route("/api/my-playlists-import", post(more::share_import))
        .route("/api/update", get(atualizar::get))
        .route("/api/update/check", post(atualizar::check))
        .route("/api/update/download", post(atualizar::fetch))
        .route("/api/update/install", post(atualizar::install))
        .route("/api/{*rest}", axum::routing::any(api_missing))
        .fallback(static_files)
        .layer(axum::extract::DefaultBodyLimit::max(40 * 4 * 1024 * 1024))
        .with_state(st)
}
