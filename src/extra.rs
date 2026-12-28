// Favoritas, salvos, fundo, estatísticas, mixes, backup e rotas de conta/registro.
use crate::api::{ApiErr, R};
use crate::store::*;
use axum::{
    extract::{Path as P, Query, State as St},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use chrono::{Local, TimeZone, Timelike};
use serde_json::{json, Value};
use std::{collections::HashMap, fs, sync::{Arc, Mutex}};

static IO: Mutex<()> = Mutex::new(());
type S = St<Arc<State>>;

fn list(st: &State, f: &str) -> Vec<Value> {
    read_json(&st.dir.join(f), json!([])).as_array().cloned().unwrap_or_default()
}
fn put(st: &State, f: &str, v: &[Value]) {
    write_json(&st.dir.join(f), &Value::Array(v.to_vec()), true);
}

// ---------- favoritas ----------
pub async fn fav_list(St(st): S) -> R {
    Ok(Json(Value::Array(list(&st, "favoritas.json"))))
}
pub async fn fav_toggle(St(st): S, Json(b): Json<Value>) -> R {
    let t = &b["track"];
    let id = s(t, "id");
    if id.is_empty() { return Err(ApiErr("Faixa inválida".into())); }
    let _g = IO.lock().unwrap();
    let mut f = list(&st, "favoritas.json");
    let favorite = if let Some(i) = f.iter().position(|x| s(x, "id") == id) {
        f.remove(i);
        false
    } else {
        f.insert(0, json!({
            "kind": "song", "id": id, "title": t["title"], "artists": t.get("artists").cloned().unwrap_or(json!([])),
            "album": t.get("album").cloned().unwrap_or(Value::Null), "thumb": t.get("thumb").cloned().unwrap_or(json!("")),
            "duration": t.get("duration").cloned().unwrap_or(json!(0)),
        }));
        true
    };
    put(&st, "favoritas.json", &f);
    Ok(Json(json!({ "favorite": favorite })))
}

// ---------- salvos (álbuns, playlists, artistas) ----------
pub async fn saved_list(St(st): S) -> R {
    Ok(Json(Value::Array(list(&st, "salvos.json"))))
}
pub async fn saved_toggle(St(st): S, Json(b): Json<Value>) -> R {
    let it = &b["item"];
    let (kind, id) = (s(it, "kind"), s(it, "id"));
    if id.is_empty() || !["album", "playlist", "artist"].contains(&kind.as_str()) { return Err(ApiErr("Item inválido".into())); }
    let _g = IO.lock().unwrap();
    let mut v = list(&st, "salvos.json");
    let saved = if let Some(i) = v.iter().position(|x| s(x, "kind") == kind && s(x, "id") == id) {
        v.remove(i);
        false
    } else {
        let cut = |k: &str| s(it, k).chars().take(200).collect::<String>();
        v.insert(0, json!({ "kind": kind, "id": id, "title": cut("title"), "thumb": s(it, "thumb"), "subtitle": cut("subtitle"), "at": now_ms() }));
        true
    };
    put(&st, "salvos.json", &v);
    Ok(Json(json!({ "saved": saved })))
}

// ---------- fundo personalizado ----------
pub async fn bg_get(St(st): S) -> Response {
    let meta = read_json(&st.dir.join("fundo.json"), Value::Null);
    match fs::read(st.dir.join("fundo.img")) {
        Ok(b) if !meta.is_null() => ([(header::CONTENT_TYPE, s(&meta, "type")), (header::CACHE_CONTROL, "max-age=31536000".into())], b).into_response(),
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}
pub async fn bg_set(St(st): S, Json(b): Json<Value>) -> R {
    let (mime, bytes) = crate::api::parse_data_url(&s(&b, "dataUrl")).ok_or_else(|| ApiErr("Formato de imagem não suportado (use JPG, PNG, WEBP ou GIF).".into()))?;
    if bytes.len() > 20 * 1024 * 1024 { return Err(ApiErr("Imagem muito grande (máximo 20 MB).".into())); }
    fs::write(st.dir.join("fundo.img"), bytes).map_err(|e| ApiErr(e.to_string()))?;
    let at = now_ms();
    write_json(&st.dir.join("fundo.json"), &json!({ "type": mime, "at": at }), false);
    Ok(Json(json!({ "ok": true, "v": at })))
}
pub async fn bg_del(St(st): S) -> R {
    let _ = fs::remove_file(st.dir.join("fundo.img"));
    let _ = fs::remove_file(st.dir.join("fundo.json"));
    Ok(Json(json!({ "ok": true })))
}

// ---------- estatísticas ----------
fn day_key(ms: i64) -> String {
    Local.timestamp_millis_opt(ms).single().map(|d| d.format("%Y-%m-%d").to_string()).unwrap_or_default()
}
pub fn stats(st: &State, days: i64) -> Value {
    let h = st.history.lock().unwrap();
    let since = if days > 0 { now_ms() - days * 86_400_000 } else { 0 };
    let all = h["plays"].as_array().cloned().unwrap_or_default();
    let plays: Vec<&Value> = all.iter().filter(|p| p["at"].as_i64().unwrap_or(0) >= since && p["sec"].as_f64().unwrap_or(0.0) >= 20.0).collect();
    let total: f64 = plays.iter().map(|p| p["sec"].as_f64().unwrap_or(0.0)).sum();
    let (mut by_track, mut by_artist, mut by_album): (HashMap<String, Value>, HashMap<String, Value>, HashMap<String, Value>) = Default::default();
    let mut by_day: HashMap<String, f64> = HashMap::new();
    let mut by_hour = vec![0.0f64; 24];
    fn bump(m: &mut HashMap<String, Value>, k: String, init: Value, sec: f64) {
        let e = m.entry(k).or_insert(init);
        e["plays"] = json!(e["plays"].as_i64().unwrap_or(0) + 1);
        e["sec"] = json!(e["sec"].as_f64().unwrap_or(0.0) + sec);
    }
    for p in &plays {
        let id = s(p, "id");
        let sec = p["sec"].as_f64().unwrap_or(0.0);
        let at = p["at"].as_i64().unwrap_or(0);
        let Some(t) = h["tracks"].get(&id) else { continue };
        bump(&mut by_track, id.clone(), json!({ "track": t, "plays": 0, "sec": 0 }), sec);
        if let Some(name) = t["artists"][0]["name"].as_str() {
            bump(&mut by_artist, name.into(), json!({ "name": name, "id": t["artists"][0]["id"], "plays": 0, "sec": 0, "thumb": t["thumb"] }), sec);
        }
        if let Some(an) = t["album"]["name"].as_str() {
            let k = t["album"]["id"].as_str().unwrap_or(an).to_string();
            bump(&mut by_album, k, json!({ "name": an, "id": t["album"]["id"], "artist": t["artists"][0]["name"], "plays": 0, "sec": 0, "thumb": t["thumb"] }), sec);
        }
        *by_day.entry(day_key(at)).or_insert(0.0) += sec;
        if let Some(d) = Local.timestamp_millis_opt(at).single() { by_hour[d.hour() as usize] += sec; }
    }
    let n_days = if days > 0 { days.min(30) } else { 30 };
    let day_series: Vec<Value> = (0..n_days).rev().map(|i| {
        let k = day_key(now_ms() - i * 86_400_000);
        json!({ "day": k, "sec": by_day.get(&k).copied().unwrap_or(0.0) })
    }).collect();
    let sorted = |m: HashMap<String, Value>, n: usize| -> Vec<Value> {
        let mut v: Vec<Value> = m.into_values().collect();
        v.sort_by(|a, b| b["plays"].as_i64().cmp(&a["plays"].as_i64()).then(b["sec"].as_f64().partial_cmp(&a["sec"].as_f64()).unwrap_or(std::cmp::Ordering::Equal)));
        v.truncate(n);
        v
    };
    let (nt, na) = (by_track.len(), by_artist.len());
    let active: std::collections::HashSet<String> = all.iter().filter(|p| p["sec"].as_f64().unwrap_or(0.0) >= 20.0).map(|p| day_key(p["at"].as_i64().unwrap_or(0))).collect();
    let mut streak = 0;
    for i in 0..1000 {
        if active.contains(&day_key(now_ms() - i * 86_400_000)) { streak += 1 } else if i > 0 { break }
    }
    json!({
        "totalSec": total, "plays": plays.len(), "tracks": nt, "artists": na, "streak": streak,
        "topTracks": sorted(by_track, 15), "topArtists": sorted(by_artist, 12), "topAlbums": sorted(by_album, 10),
        "days": day_series, "hours": by_hour,
    })
}
pub async fn stats_get(St(st): S, Query(q): Query<HashMap<String, String>>) -> R {
    Ok(Json(stats(&st, q.get("days").and_then(|d| d.parse().ok()).unwrap_or(0))))
}

// ---------- biblioteca conhecida (histórico + favoritas) ----------
pub fn known(st: &State) -> Vec<Value> {
    let mut map: HashMap<String, Value> = HashMap::new();
    {
        let h = st.history.lock().unwrap();
        let mut stat: HashMap<String, (i64, f64, i64)> = HashMap::new();
        for p in h["plays"].as_array().unwrap() {
            let sec = p["sec"].as_f64().unwrap_or(0.0);
            if sec < 20.0 { continue; }
            let e = stat.entry(s(p, "id")).or_insert((0, 0.0, 0));
            e.0 += 1; e.1 += sec; e.2 = e.2.max(p["at"].as_i64().unwrap_or(0));
        }
        for (id, t) in h["tracks"].as_object().unwrap() {
            let (pl, sc, la) = stat.get(id).copied().unwrap_or((0, 0.0, 0));
            let mut t = t.clone();
            t["plays"] = json!(pl); t["sec"] = json!(sc); t["lastAt"] = json!(la);
            map.insert(id.clone(), t);
        }
    }
    for f in list(st, "favoritas.json") {
        let id = s(&f, "id");
        let mut base = map.remove(&id).unwrap_or(json!({ "plays": 0 }));
        if let (Some(b), Some(n)) = (base.as_object_mut(), f.as_object()) { for (k, v) in n { b.insert(k.clone(), v.clone()); } }
        base["favorite"] = json!(true);
        map.insert(id, base);
    }
    map.into_values().collect()
}
pub async fn known_get(St(st): S) -> R {
    Ok(Json(Value::Array(known(&st))))
}

// ---------- mixes ----------
pub async fn mixes(St(st): S) -> R {
    let st2 = st.clone();
    let r = crate::yt::cached("mixes", 1200, async move {
        let s_ = stats(&st2, 90);
        let (mut seeds, mut seen) = (vec![], std::collections::HashSet::new());
        for x in s_["topTracks"].as_array().unwrap() {
            let t = &x["track"];
            let Some(a) = t["artists"][0]["name"].as_str() else { continue };
            if !seen.insert(a.to_string()) { continue; }
            seeds.push(t.clone());
            if seeds.len() >= 4 { break; }
        }
        let mut out = vec![];
        for t in seeds {
            if let Ok(Value::Array(more)) = crate::yt::up_next(&st2.root, &s(&t, "id")).await {
                let mut tracks = vec![t.clone()];
                tracks.extend(more);
                tracks.truncate(30);
                out.push(json!({ "id": t["id"], "title": format!("Mix de {}", t["artists"][0]["name"].as_str().unwrap_or("")), "subtitle": "Parecido com o que você ouve", "thumb": t["thumb"], "tracks": tracks }));
            }
        }
        Ok(Value::Array(out))
    }).await;
    r.map(Json).map_err(ApiErr)
}

// ---------- backup ----------
pub async fn backup_get(St(st): S) -> Response {
    let covers: serde_json::Map<String, Value> = st.playlists.lock().unwrap().iter()
        .filter(|p| s(p, "cover") == "file")
        .filter_map(|p| {
            use base64::Engine;
            let id = s(p, "id");
            fs::read(st.dir.join("capas").join(format!("{id}.img"))).ok().map(|b| (id, json!(format!("data:{};base64,{}", s(p, "coverType"), base64::engine::general_purpose::STANDARD.encode(b)))))
        }).collect();
    let v = json!({
        "app": "Sonora", "version": 1, "exportedAt": chrono::Utc::now().to_rfc3339(),
        "playlists": *st.playlists.lock().unwrap(), "history": *st.history.lock().unwrap(), "covers": covers,
        "favorites": list(&st, "favoritas.json"), "saved": list(&st, "salvos.json"),
    });
    ([(header::CONTENT_TYPE, "application/json".to_string()), (header::CONTENT_DISPOSITION, "attachment; filename=\"sonora-backup.json\"".to_string())], v.to_string()).into_response()
}
pub async fn backup_post(St(st): S, Json(d): Json<Value>) -> R {
    if d["app"] != "Sonora" { return Err(ApiErr("Esse arquivo não é um backup do Sonora.".into())); }
    let (mut n_pl, mut n_plays) = (0, 0);
    {
        let mut pls = st.playlists.lock().unwrap();
        let have: std::collections::HashSet<String> = pls.iter().map(|p| s(p, "id")).collect();
        for p in d["playlists"].as_array().cloned().unwrap_or_default() {
            if have.contains(&s(&p, "id")) { continue; }
            pls.push(p);
            n_pl += 1;
        }
    }
    {
        let mut h = st.history.lock().unwrap();
        let seen: std::collections::HashSet<String> = h["plays"].as_array().unwrap().iter().map(|p| format!("{}{}", s(p, "id"), p["at"])).collect();
        for p in d["history"]["plays"].as_array().cloned().unwrap_or_default() {
            if seen.contains(&format!("{}{}", s(&p, "id"), p["at"])) { continue; }
            h["plays"].as_array_mut().unwrap().push(p);
            n_plays += 1;
        }
        h["plays"].as_array_mut().unwrap().sort_by_key(|p| p["at"].as_i64().unwrap_or(0));
        if let Some(t) = d["history"]["tracks"].as_object() {
            for (k, v) in t { h["tracks"][k] = v.clone(); }
        }
    }
    {
        let _g = IO.lock().unwrap();
        for (file, key) in [("favoritas.json", "favorites"), ("salvos.json", "saved")] {
            let mut cur = list(&st, file);
            for x in d[key].as_array().cloned().unwrap_or_default() {
                if !cur.iter().any(|c| s(c, "id") == s(&x, "id") && s(c, "kind") == s(&x, "kind")) { cur.push(x); }
            }
            put(&st, file, &cur);
        }
    }
    st.save_playlists();
    st.save_history();
    Ok(Json(json!({ "playlists": n_pl, "plays": n_plays })))
}

// ---------- conta do YouTube (via helper) e registro ----------
pub async fn account_info() -> R {
    let mut a = crate::helper::get("/account").await.unwrap_or(json!({ "loggedIn": false }));
    a["expired"] = json!(a["loggedIn"] == true && (crate::motor::login_caiu() || login_recusado()));
    Ok(Json(a))
}
pub async fn yt_pl_add(P((id, vid)): P<(String, String)>) -> R {
    yt_pl_edit(id, vid, "add").await
}
pub async fn yt_pl_remove(P((id, vid)): P<(String, String)>) -> R {
    yt_pl_edit(id, vid, "remove").await
}
async fn yt_pl_edit(id: String, vid: String, op: &str) -> R {
    let ok = |x: &str| !x.is_empty() && x.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if !ok(&id) || !ok(&vid) { return Err(ApiErr("Pedido inválido".into())); }
    let r = crate::helper::post(&format!("/playlist/{id}/{op}/{vid}"), &json!({})).await.map_err(ApiErr)?;
    crate::yt::forget_memo(&format!("p:{id}"));
    Ok(Json(r))
}
/// Esconder uma playlist da conta só neste PC (não mexe no YouTube).
pub async fn yt_pl_hide(St(st): S, Json(b): Json<Value>) -> R {
    let id = s(&b, "id");
    let _g = IO.lock().unwrap();
    let mut h = list(&st, "ocultas.json");
    h.retain(|x| x.as_str() != Some(id.as_str()));
    if b["hidden"].as_bool().unwrap_or(false) && !id.is_empty() { h.push(json!(id)); }
    put(&st, "ocultas.json", &h);
    Ok(Json(json!({ "ok": true })))
}
/// O YouTube recusou o login guardado (venceu ou foi encerrado): a tela pede para entrar de novo.
static REFUSED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
pub fn login_recusado() -> bool { REFUSED.load(std::sync::atomic::Ordering::SeqCst) }
/// Só vale como recusado com os dois sinais: biblioteca negada (401) e conta sem nome. Um só pode ser falha passageira.
fn refused(lib: &Value, acc: &Value) -> bool {
    lib["loggedIn"] == true && acc["loggedIn"] == true && s(acc, "name").is_empty()
        && lib["sections"].as_array().map_or(false, |a| a.iter().any(|x| s(x, "title").contains("status code 401")))
}
/// Biblioteca da conta; guarda a última para aparecer também sem internet.
pub async fn library_yt(St(st): S) -> R {
    let cache = st.dir.join("library-cache.json");
    let mut v = crate::helper::get("/library").await.unwrap_or(json!({ "loggedIn": false, "sections": [], "failed": true }));
    tokio::spawn(crate::motor::guarda_login());
    let has = |v: &Value| v["sections"].as_array().map_or(false, |a| a.iter().any(|s| s["items"].as_array().map_or(false, |i| !i.is_empty())));
    if has(&v) {
        write_json(&cache, &v, false);
    } else if v["failed"] == true || v["loggedIn"] == true {
        let no = match crate::helper::get("/account").await { Ok(a) => refused(&v, &a), Err(_) => false };
        let old = read_json(&cache, Value::Null);
        if has(&old) { v = old; }
        v["expired"] = json!(no);
    }
    REFUSED.store(v["expired"] == true, std::sync::atomic::Ordering::SeqCst);
    if v["expired"] == true && crate::contas::volta_sozinho().await { v["expired"] = json!(false); }
    // também com a lista antiga: as playlists públicas abrem mesmo com o login recusado
    if has(&v) { crate::api::keep_library(st.clone(), &v); }
    let hidden = list(&st, "ocultas.json");
    if let Some(secs) = v["sections"].as_array_mut() {
        for sec in secs {
            if let Some(items) = sec["items"].as_array_mut() {
                for it in items { let h = hidden.contains(&it["id"]); it["hidden"] = json!(h); }
            }
        }
    }
    Ok(Json(v))
}

pub async fn account_cookie(Json(b): Json<Value>) -> R {
    let cookie = s(&b, "cookie").trim().trim_start_matches("cookie:").trim().to_string();
    if !cookie.contains("SAPISID=") && !cookie.contains("__Secure-3PAPISID=") {
        return Err(ApiErr("Esse texto não parece o cookie do YouTube Music (falta SAPISID).".into()));
    }
    use_cookie(&cookie).await.map(Json).map_err(ApiErr)
}
/// Entra com o cookie. Se o YouTube não aceitar, o login que já existia continua valendo.
pub async fn use_cookie(cookie: &str) -> Result<Value, String> {
    let info = aceita(cookie).await?;
    crate::yt::clear_cache();
    Ok(info)
}
/// A mesma conta com o login novo: nada do que já foi achado se perde, e uma pausa pedida pelo YouTube continua valendo.
pub async fn renova_cookie(cookie: &str) -> Result<Value, String> {
    let info = aceita(cookie).await?;
    crate::motor::login_voltou();
    Ok(info)
}
async fn aceita(cookie: &str) -> Result<Value, String> {
    let info = crate::helper::post("/auth/cookie", &json!({ "cookie": cookie })).await?;
    if info["loggedIn"] != true { return Err("O YouTube não aceitou esse login. Tente de novo.".into()); }
    REFUSED.store(false, std::sync::atomic::Ordering::SeqCst);
    Ok(info)
}
pub async fn account_logout() -> R {
    crate::helper::get("/auth/logout").await.map_err(ApiErr)?;
    crate::contas::esquece();
    crate::yt::clear_cache();
    Ok(Json(json!({ "ok": true })))
}
pub async fn google_start() -> R {
    crate::helper::get("/auth/google/start").await.map(Json).map_err(ApiErr)
}
pub async fn google_status() -> R {
    let mut st = crate::helper::get("/auth/google/status").await.map_err(ApiErr)?;
    if st["state"] == "ok" {
        crate::yt::clear_cache();
        if let Ok(a) = crate::helper::get("/account").await { st["account"] = a; }
    }
    Ok(Json(st))
}
/// Abre só a página de login do Google no navegador padrão.
pub async fn open_url(Json(b): Json<Value>) -> R {
    let u = s(&b, "url");
    if u != "https://www.google.com/device" { return Err(ApiErr("Endereço não permitido.".into())); }
    let _ = std::process::Command::new("rundll32").args(["url.dll,FileProtocolHandler", &u]).spawn();
    Ok(Json(json!({ "ok": true })))
}
pub async fn registro() -> R {
    Ok(Json(json!({ "entries": [], "counts": {}, "files": [], "session": "" })))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn login_recusado_precisa_dos_dois_sinais() {
        let lib = |t: &str| json!({ "loggedIn": true, "sections": [{ "title": t, "items": [] }] });
        let acc = |n: &str| json!({ "loggedIn": true, "mode": "janela", "name": n });
        let no = "Não foi possível: failed with status code 401";
        assert!(refused(&lib(no), &acc("")));
        assert!(!refused(&lib(no), &acc("Ana")));
        assert!(!refused(&lib("failed with status code 500"), &acc("")));
        assert!(!refused(&json!({ "loggedIn": false, "failed": true, "sections": [] }), &acc("")));
    }
}
