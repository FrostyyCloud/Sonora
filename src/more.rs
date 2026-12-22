// Rádios, playlists inteligentes, compartilhar/importar playlist, importar do Spotify e atualização.
use crate::api::{add_tracks, summary, ApiErr, R};
use crate::store::*;
use axum::{
    extract::{Path as P, Query, State as St},
    http::{header, HeaderValue},
    response::{IntoResponse, Response},
    Json,
};
use base64::Engine;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    io::{Read, Write},
    sync::{Arc, Mutex},
};

type S = St<Arc<State>>;
fn err<T: Into<String>>(m: T) -> ApiErr {
    ApiErr(m.into())
}

// ======================= rádios =======================
fn radios() -> Vec<Value> {
    serde_json::from_str(include_str!("radios.json")).unwrap_or_default()
}
pub async fn radios_list() -> R {
    let v: Vec<Value> = radios()
        .into_iter()
        .map(|mut r| {
            r.as_object_mut().map(|o| o.remove("queries"));
            r
        })
        .collect();
    Ok(Json(Value::Array(v)))
}

fn rnd() -> u64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    let n = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(1) as u64;
    let mut x = n ^ 0x9E3779B97F4A7C15;
    x ^= x << 13; x ^= x >> 7; x ^= x << 17;
    x
}
fn shuffle(v: &mut Vec<Value>) {
    let mut seed = rnd();
    for i in (1..v.len()).rev() {
        seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17;
        let j = (seed % (i as u64 + 1)) as usize;
        v.swap(i, j);
    }
}
fn artist0(t: &Value) -> String {
    t["artists"][0]["name"].as_str().unwrap_or("").to_string()
}

async fn songs_for(root: &std::path::Path, q: &str) -> Vec<Value> {
    match crate::yt::cached(&format!("s:song:{}", q.to_lowercase()), 600, crate::yt::search(root, q, "song")).await {
        Ok(r) => r["sections"]
            .as_array()
            .map(|a| a.iter().flat_map(|s| s["items"].as_array().cloned().unwrap_or_default()).filter(|x| x["kind"] == "song").collect())
            .unwrap_or_default(),
        Err(_) => vec![],
    }
}

async fn build_radio(st: &State, queries: &[String]) -> Vec<Value> {
    let lists = futures::future::join_all(queries.iter().map(|q| songs_for(&st.root, q))).await;
    let mut seen = HashSet::new();
    let mut all = vec![];
    for i in 0..25 {
        for l in &lists {
            if let Some(t) = l.get(i) {
                if seen.insert(s(t, "id")) {
                    all.push(t.clone());
                }
            }
        }
    }
    shuffle(&mut all);
    all.truncate(60);
    for i in 1..all.len() {
        if !artist0(&all[i]).is_empty() && artist0(&all[i]) == artist0(&all[i - 1]) {
            let prev = artist0(&all[i - 1]);
            if let Some(j) = (i + 1..all.len()).find(|&k| artist0(&all[k]) != prev) {
                all.swap(i, j);
            }
        }
    }
    all
}

pub async fn radio_get(St(st): S, P(id): P<String>) -> R {
    let r = radios().into_iter().find(|r| s(r, "id") == id).ok_or_else(|| err("Rádio não encontrada."))?;
    let q: Vec<String> = r["queries"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
    let tracks = build_radio(&st, &q).await;
    Ok(Json(json!({ "id": r["id"], "name": r["name"], "a": r["a"], "b": r["b"], "tracks": tracks })))
}
pub async fn radio_custom(St(st): S, Json(b): Json<Value>) -> R {
    let t: String = s(&b, "text").trim().chars().take(80).collect();
    if t.is_empty() {
        return Err(err("Digite o tema da rádio."));
    }
    let q = vec![t.clone(), format!("{t} mix"), format!("melhores {t}"), format!("{t} hits")];
    let tracks = build_radio(&st, &q).await;
    Ok(Json(json!({ "id": "custom", "name": format!("Rádio: {t}"), "a": "#fa2d48", "b": "#7c3aed", "tracks": tracks })))
}

// ======================= inteligentes =======================
fn smart_meta() -> Value {
    serde_json::from_str(include_str!("smart.json")).unwrap_or(json!({}))
}
fn customs(st: &State) -> Vec<Value> {
    read_json(&st.dir.join("inteligentes.json"), json!([])).as_array().cloned().unwrap_or_default()
}
fn save_customs(st: &State, v: &[Value]) {
    write_json(&st.dir.join("inteligentes.json"), &Value::Array(v.to_vec()), true);
}
fn all_smart(st: &State) -> Vec<Value> {
    let mut v = smart_meta()["presets"].as_array().cloned().unwrap_or_default();
    v.extend(customs(st));
    v
}
pub fn norm(x: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    x.to_lowercase().nfd().filter(|c| !('\u{300}'..='\u{36f}').contains(c)).collect()
}

fn known_rows(st: &State) -> Vec<Value> {
    let done: HashSet<String> = read_json(&st.dir.join("downloads.json"), json!([]))
        .as_array()
        .map(|a| a.iter().map(|x| s(x, "id")).collect())
        .unwrap_or_default();
    let mut k = crate::extra::known(st);
    for t in k.iter_mut() {
        let d = done.contains(&s(t, "id"));
        t["downloaded"] = json!(d);
    }
    k
}

struct Row {
    t: Value,
    titulo: String,
    artista: String,
    album: String,
    ouvidas: f64,
    dias: f64,
    minutos: f64,
    duracao: f64,
    fav: bool,
    baixada: bool,
    nao: bool,
    last: f64,
}

fn evaluate(rule: &Value, tracks: &[Value]) -> Vec<Value> {
    let now = now_ms() as f64;
    let rows: Vec<Row> = tracks
        .iter()
        .map(|t| {
            let plays = t["plays"].as_f64().unwrap_or(0.0);
            let last = t["lastAt"].as_f64().unwrap_or(0.0);
            Row {
                t: t.clone(),
                titulo: s(t, "title"),
                artista: t["artists"].as_array().map(|a| a.iter().map(|x| s(x, "name")).collect::<Vec<_>>().join(", ")).unwrap_or_default(),
                album: s(&t["album"], "name"),
                ouvidas: plays,
                dias: if last > 0.0 { (now - last) / 86_400_000.0 } else { f64::INFINITY },
                minutos: t["sec"].as_f64().unwrap_or(0.0) / 60.0,
                duracao: t["duration"].as_f64().unwrap_or(0.0) / 60.0,
                fav: t["favorite"].as_bool().unwrap_or(false),
                baixada: t["downloaded"].as_bool().unwrap_or(false),
                nao: !(plays > 0.0),
                last,
            }
        })
        .collect();
    let conds: Vec<&Value> = rule["conds"].as_array().map(|a| a.iter().filter(|c| c["f"].is_string()).collect()).unwrap_or_default();
    let test = |r: &Row, c: &Value| -> bool {
        let f = c["f"].as_str().unwrap_or("");
        let op = c["op"].as_str().unwrap_or("");
        let vs = match &c["v"] { Value::String(x) => x.clone(), o => o.to_string() };
        let text = match f { "titulo" => Some(&r.titulo), "artista" => Some(&r.artista), "album" => Some(&r.album), _ => None };
        if let Some(val) = text {
            let (a, b) = (norm(val), norm(&vs));
            return match op { "contém" => a.contains(&b), "não contém" => !a.contains(&b), "é" => a == b, _ => false };
        }
        let num = match f { "ouvidas" => Some(r.ouvidas), "diasUltima" => Some(r.dias), "minutos" => Some(r.minutos), "duracao" => Some(r.duracao), _ => None };
        if let Some(val) = num {
            let n: f64 = vs.parse().unwrap_or(0.0);
            return match op { ">=" => val >= n, "<=" => val <= n, "=" => (val - n).abs() < 0.5, _ => false };
        }
        let val = match f { "favorita" => r.fav, "baixada" => r.baixada, "naoOuvida" => r.nao, _ => return false };
        val == (c["v"] == json!(true) || vs == "true" || vs == "sim")
    };
    let any = rule["match"] == "any";
    let mut hit: Vec<&Row> = rows.iter().filter(|r| conds.is_empty() || if any { conds.iter().any(|c| test(r, c)) } else { conds.iter().all(|c| test(r, c)) }).collect();
    match rule["sort"].as_str().unwrap_or("") {
        "ouvidas" => hit.sort_by(|a, b| b.ouvidas.partial_cmp(&a.ouvidas).unwrap()),
        "menosOuvidas" => hit.sort_by(|a, b| a.ouvidas.partial_cmp(&b.ouvidas).unwrap()),
        "recentes" => hit.sort_by(|a, b| b.last.partial_cmp(&a.last).unwrap()),
        "antigas" => hit.sort_by(|a, b| {
            let (x, y) = (if a.last == 0.0 { 1e15 } else { a.last }, if b.last == 0.0 { 1e15 } else { b.last });
            x.partial_cmp(&y).unwrap()
        }),
        "titulo" => hit.sort_by(|a, b| a.titulo.to_lowercase().cmp(&b.titulo.to_lowercase())),
        "duracao" => hit.sort_by(|a, b| b.duracao.partial_cmp(&a.duracao).unwrap()),
        "curtas" => hit.sort_by(|a, b| a.duracao.partial_cmp(&b.duracao).unwrap()),
        _ => {
            let mut seed = rnd();
            for i in (1..hit.len()).rev() {
                seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17;
                hit.swap(i, (seed % (i as u64 + 1)) as usize);
            }
        }
    }
    let limit = rule["limit"].as_f64().unwrap_or(100.0).clamp(1.0, 500.0) as usize;
    hit.into_iter().take(limit).map(|r| r.t.clone()).collect()
}

fn clean_rule(r: &Value) -> Value {
    let fields = smart_meta()["fields"].clone();
    let sorts = smart_meta()["sorts"].clone();
    let conds: Vec<Value> = r["conds"]
        .as_array()
        .map(|a| {
            a.iter()
                .take(8)
                .filter(|c| c["f"].as_str().map(|f| fields.get(f).is_some()).unwrap_or(false))
                .map(|c| {
                    let f = c["f"].as_str().unwrap();
                    let v = if fields[f]["type"] == "bool" {
                        json!(c["v"] == json!(true) || c["v"] == json!("true"))
                    } else {
                        json!(match &c["v"] { Value::String(x) => x.chars().take(80).collect::<String>(), Value::Null => String::new(), o => o.to_string() })
                    };
                    json!({ "f": f, "op": s(c, "op").chars().take(12).collect::<String>(), "v": v })
                })
                .collect()
        })
        .unwrap_or_default();
    let sort = r["sort"].as_str().filter(|x| sorts.get(*x).is_some()).unwrap_or("aleatorio");
    json!({ "match": if r["match"] == "any" { "any" } else { "all" }, "conds": conds, "sort": sort, "limit": r["limit"].as_f64().unwrap_or(100.0).clamp(1.0, 500.0) as i64 })
}

pub async fn smart_list(St(st): S) -> R {
    let known = known_rows(&st);
    let m = smart_meta();
    let items: Vec<Value> = all_smart(&st)
        .iter()
        .map(|x| json!({ "id": x["id"], "name": x["name"], "desc": x["desc"], "builtin": x["builtin"], "rule": x["rule"], "count": evaluate(&x["rule"], &known).len() }))
        .collect();
    Ok(Json(json!({ "fields": m["fields"], "sorts": m["sorts"], "items": items })))
}
pub async fn smart_get(St(st): S, P(id): P<String>) -> R {
    let x = all_smart(&st).into_iter().find(|x| s(x, "id") == id).ok_or_else(|| err("Playlist inteligente não encontrada."))?;
    let tracks = evaluate(&x["rule"], &known_rows(&st));
    Ok(Json(json!({ "id": x["id"], "name": x["name"], "desc": x["desc"], "builtin": x["builtin"], "rule": x["rule"], "tracks": tracks })))
}
pub async fn smart_preview(St(st): S, Json(b): Json<Value>) -> R {
    Ok(Json(json!({ "tracks": evaluate(&b["rule"], &known_rows(&st)) })))
}
pub async fn smart_create(St(st): S, Json(b): Json<Value>) -> R {
    let name: String = s(&b, "name").trim().chars().take(80).collect();
    let x = json!({ "id": format!("s-{}", rand_hex(4)), "name": if name.is_empty() { "Playlist inteligente".to_string() } else { name }, "desc": "Criada por você", "builtin": false, "rule": clean_rule(&b["rule"]), "at": now_ms() });
    let mut c = customs(&st);
    c.insert(0, x.clone());
    save_customs(&st, &c);
    Ok(Json(x))
}
pub async fn smart_update(St(st): S, P(id): P<String>, Json(b): Json<Value>) -> R {
    let mut c = customs(&st);
    let x = c.iter_mut().find(|x| s(x, "id") == id).ok_or_else(|| err("Só as playlists inteligentes criadas por você podem ser editadas."))?;
    if let Some(n) = b["name"].as_str() {
        let n: String = n.trim().chars().take(80).collect();
        if !n.is_empty() { x["name"] = json!(n); }
    }
    if b["rule"].is_object() { x["rule"] = clean_rule(&b["rule"]); }
    let out = x.clone();
    save_customs(&st, &c);
    Ok(Json(out))
}
pub async fn smart_delete(St(st): S, P(id): P<String>) -> R {
    let mut c = customs(&st);
    let n = c.len();
    c.retain(|x| s(x, "id") != id);
    if c.len() == n {
        return Err(err("Só as playlists inteligentes criadas por você podem ser apagadas."));
    }
    save_customs(&st, &c);
    Ok(Json(json!({ "ok": true })))
}

// ======================= compartilhar =======================
fn find_pl(st: &State, id: &str) -> Result<Value, ApiErr> {
    st.playlists.lock().unwrap().iter().find(|p| s(p, "id") == id).cloned().ok_or_else(|| err("Playlist não encontrada"))
}
fn share_obj(st: &State, id: &str) -> Result<Value, ApiErr> {
    let p = find_pl(st, id)?;
    let tracks: Vec<Value> = p["tracks"].as_array().cloned().unwrap_or_default();
    Ok(json!({ "app": "Sonora", "type": "playlist", "version": 1, "exportedAt": chrono::Utc::now().to_rfc3339(), "title": p["title"], "description": p.get("description").cloned().unwrap_or(json!("")), "tracks": tracks, "cover": Value::Null }))
}
pub async fn share_get(St(st): S, P(id): P<String>, Query(q): Query<HashMap<String, String>>) -> Result<Response, ApiErr> {
    let obj = share_obj(&st, &id)?;
    if q.get("format").map(|f| f == "code").unwrap_or(false) {
        let raw = serde_json::to_vec(&obj).unwrap();
        let mut e = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::best());
        e.write_all(&raw).map_err(|e| err(e.to_string()))?;
        let z = e.finish().map_err(|e| err(e.to_string()))?;
        let code = format!("SONORA1:{}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(z));
        let n = obj["tracks"].as_array().map(|a| a.len()).unwrap_or(0);
        return Ok(Json(json!({ "code": code, "title": obj["title"], "count": n })).into_response());
    }
    let title: String = s(&obj, "title").chars().filter(|c| !"<>:\"/\\|?*".contains(*c) && !c.is_control()).take(60).collect();
    let title = if title.is_empty() { "playlist".to_string() } else { title };
    let mut r = Json(obj).into_response();
    if let Ok(h) = HeaderValue::from_str(&format!("attachment; filename=\"{}.sonora\"", title.chars().filter(|c| c.is_ascii()).collect::<String>())) {
        r.headers_mut().insert(header::CONTENT_DISPOSITION, h);
    }
    Ok(r)
}
fn parse_code(code: &str) -> Result<Value, ApiErr> {
    let c = code.trim();
    let body = c.strip_prefix("SONORA1:").ok_or_else(|| err("Esse código não é de uma playlist do Sonora."))?;
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(body).map_err(|_| err("O código está incompleto ou corrompido."))?;
    let mut out = Vec::new();
    flate2::read::DeflateDecoder::new(&bytes[..]).take(20 * 1024 * 1024).read_to_end(&mut out).map_err(|_| err("O código está incompleto ou corrompido."))?;
    serde_json::from_slice(&out).map_err(|_| err("O código está incompleto ou corrompido."))
}
fn valid_id(id: &str) -> bool {
    (6..=20).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}
fn create_pl(st: &State, title: &str, tracks: &[Value], desc: &str) -> Value {
    let t: String = title.trim().chars().take(100).collect();
    let mut p = json!({ "id": rand_hex(8), "title": if t.is_empty() { "Nova playlist".to_string() } else { t }, "tracks": [], "created": now_ms(), "updated": now_ms() });
    if !desc.is_empty() { p["description"] = json!(desc.chars().take(500).collect::<String>()); }
    add_tracks(&mut p, tracks);
    let sm = summary(&p);
    st.playlists.lock().unwrap().insert(0, p);
    st.save_playlists();
    sm
}
pub async fn share_import(St(st): S, Json(b): Json<Value>) -> R {
    let obj = if let Some(c) = b["code"].as_str() { parse_code(c)? } else { b["data"].clone() };
    if obj["app"] != "Sonora" || obj["type"] != "playlist" || !obj["tracks"].is_array() {
        return Err(err("Esse arquivo não é uma playlist do Sonora."));
    }
    let all = obj["tracks"].as_array().unwrap();
    let tracks: Vec<Value> = all.iter().take(2000).filter(|t| t["id"].as_str().map(valid_id).unwrap_or(false) && t["title"].is_string()).cloned().collect();
    if tracks.is_empty() {
        return Err(err("A playlist está vazia ou inválida."));
    }
    let mut sm = create_pl(&st, &s(&obj, "title"), &tracks, &s(&obj, "description"));
    sm["imported"] = json!(tracks.len());
    sm["skipped"] = json!(all.len() - tracks.len());
    Ok(Json(sm))
}

// ======================= Spotify =======================
static JOBS: Mutex<Option<HashMap<String, Value>>> = Mutex::new(None);
fn job_set(id: &str, f: impl FnOnce(&mut Value)) {
    let mut g = JOBS.lock().unwrap();
    if let Some(j) = g.get_or_insert_with(HashMap::new).get_mut(id) { f(j); }
}
fn strip(x: &str) -> String {
    let mut out = String::new();
    let mut depth = 0;
    for c in x.chars() {
        match c { '(' | '[' => depth += 1, ')' | ']' => { if depth > 0 { depth -= 1 } } _ => if depth == 0 { out.push(c) } }
    }
    let o = out.split(" - ").next().unwrap_or("").to_string();
    norm(&o).chars().map(|c| if c.is_alphanumeric() { c } else { ' ' }).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")
}
fn score(want: &Value, got: &Value) -> i32 {
    let (wt, gt) = (strip(&s(want, "title")), strip(&s(got, "title")));
    let mut sc = 0;
    if !wt.is_empty() && gt == wt { sc += 3 } else if !wt.is_empty() && gt.len() > 2 && (gt.contains(&wt) || wt.contains(&gt)) { sc += 2 } else { return -1 }
    let wa = norm(s(want, "artist").split(|c| c == ',' || c == ';' || c == '&').next().unwrap_or("")).trim().to_string();
    if !wa.is_empty() && got["artists"].as_array().map(|a| a.iter().any(|x| { let n = norm(&s(x, "name")); n.contains(&wa) || wa.contains(&n) })).unwrap_or(false) { sc += 2 }
    let (wd, gd) = (want["durationMs"].as_f64().unwrap_or(0.0), got["duration"].as_f64().unwrap_or(0.0));
    if wd > 0.0 && gd > 0.0 && (gd - wd / 1000.0).abs() <= 8.0 { sc += 1 }
    let bad = |x: &str| { let l = x.to_lowercase(); ["live", "ao vivo", "karaoke", "cover", "remix", "instrumental", "tribute", "8d", "slowed", "sped up", "nightcore"].iter().any(|w| l.contains(w)) };
    if bad(&s(got, "title")) && !bad(&s(want, "title")) { sc -= 2 }
    sc
}
pub async fn find_track(st: &State, want: &Value) -> Option<Value> {
    let q: String = format!("{} {}", s(want, "artist"), s(want, "title")).trim().chars().take(120).collect();
    if q.is_empty() { return None; }
    let items = songs_for(&st.root, &q).await;
    items.into_iter().take(6).map(|i| (score(want, &i), i)).filter(|(sc, _)| *sc >= 3).max_by_key(|(sc, _)| *sc).map(|(_, i)| i)
}
/// Link público do Spotify: "playlist/ID", "album/ID" ou "track/ID" (aceita também spotify:playlist:ID).
fn spotify_ref(url: &str) -> Option<(String, String)> {
    let u = url.trim();
    let path = if let Some(r) = u.strip_prefix("spotify:") { r.replace(':', "/") } else { u.split_once("open.spotify.com/")?.1.to_string() };
    let parts: Vec<&str> = path.split(['?', '#']).next()?.split('/').collect();
    let i = parts.iter().position(|p| ["playlist", "album", "track"].contains(p))?;
    let id = parts.get(i + 1)?;
    (id.len() == 22 && id.chars().all(|c| c.is_ascii_alphanumeric())).then(|| (parts[i].to_string(), id.to_string()))
}
/// Lê a lista de músicas da página pública de incorporar (sem login). Só nome, artista e duração.
fn spotify_parse(html: &str) -> Option<Value> {
    let a = html.split_once("id=\"__NEXT_DATA__\"")?.1;
    let j: Value = serde_json::from_str(a.split_once('>')?.1.split_once("</script>")?.0).ok()?;
    let e = &j["props"]["pageProps"]["state"]["data"]["entity"];
    let mut tracks: Vec<Value> = e["trackList"].as_array().into_iter().flatten()
        .map(|t| json!({ "title": s(t, "title"), "artist": s(t, "subtitle").replace('\u{a0}', " "), "durationMs": t["duration"].as_f64().unwrap_or(0.0) }))
        .filter(|t| t["title"] != "").collect();
    if tracks.is_empty() && !s(e, "title").is_empty() && e["artists"].is_array() {
        let ar: Vec<String> = e["artists"].as_array().into_iter().flatten().map(|x| s(x, "name")).collect();
        tracks.push(json!({ "title": s(e, "title"), "artist": ar.join(", "), "durationMs": e["duration"].as_f64().unwrap_or(0.0) }));
    }
    let name = if s(e, "name").is_empty() { s(e, "title") } else { s(e, "name") };
    (!tracks.is_empty()).then(|| {
        let img = e["visualIdentity"]["image"].as_array().and_then(|a| a.iter().max_by_key(|x| x["maxWidth"].as_i64())).map(|x| s(x, "url"))
            .or_else(|| e["coverArt"]["sources"][0]["url"].as_str().map(String::from)).unwrap_or_default();
        json!({ "name": name, "thumb": img, "owner": s(e, "subtitle"), "tracks": tracks })
    })
}
pub async fn spotify_link(Query(q): Query<HashMap<String, String>>) -> R {
    let (kind, id) = spotify_ref(q.get("url").map(String::as_str).unwrap_or("")).ok_or_else(|| err("Esse link não é de playlist, álbum ou música do Spotify."))?;
    let c = reqwest::Client::builder().timeout(std::time::Duration::from_secs(12)).build().map_err(|e| err(e.to_string()))?;
    spotify_fetch(&c, &kind, &id).await.map(Json).map_err(ApiErr)
}
pub async fn spotify_fetch(c: &reqwest::Client, kind: &str, id: &str) -> Result<Value, String> {
    let r = c.get(format!("https://open.spotify.com/embed/{kind}/{id}")).header("User-Agent", "Mozilla/5.0").send().await.map_err(|_| "Sem resposta do Spotify. Veja a internet e tente de novo.".to_string())?;
    if !r.status().is_success() { return Err("O Spotify não abriu essa lista. Ela é pública?".into()); }
    let html = r.text().await.map_err(|e| e.to_string())?;
    spotify_parse(&html).ok_or_else(|| "Não achei músicas nesse link. Confira se a playlist é pública.".to_string())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn link_do_spotify() {
        let id = "37i9dQZF1DXcBWIGoYBM5M";
        let ok = Some(("playlist".to_string(), id.to_string()));
        assert_eq!(spotify_ref(&format!("https://open.spotify.com/intl-pt/playlist/{id}?si=abc")), ok);
        assert_eq!(spotify_ref(&format!("spotify:playlist:{id}")), ok);
        assert_eq!(spotify_ref("https://exemplo.com/playlist/x"), None);
        assert_eq!(spotify_ref("https://open.spotify.com/artist/x"), None);
    }
    #[test]
    fn pagina_do_spotify() {
        let h = r#"<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"state":{"data":{"entity":{"name":"L","trackList":[{"title":"A","subtitle":"B","duration":1000}]}}}}}}</script>"#;
        assert_eq!(spotify_parse(h).unwrap()["tracks"][0]["artist"], "B");
        assert!(spotify_parse("<html>").is_none());
    }
}
pub async fn spotify_start(St(st): S, Json(b): Json<Value>) -> R {
    let lists: Vec<Value> = b["lists"].as_array().cloned().unwrap_or_default().into_iter().take(30).map(|l| {
        let tr: Vec<Value> = l["tracks"].as_array().cloned().unwrap_or_default().into_iter().filter(|t| t["title"].as_str().map(|x| !x.is_empty()).unwrap_or(false)).map(|t| json!({ "title": s(&t, "title").chars().take(200).collect::<String>(), "artist": s(&t, "artist").chars().take(200).collect::<String>(), "durationMs": t["durationMs"].as_f64().unwrap_or(0.0) })).collect();
        let n = s(&l, "name");
        let n: String = if n.is_empty() { "Importada do Spotify".to_string() } else { n.chars().take(100).collect() };
        json!({ "name": n, "tracks": tr })
    }).filter(|l| !l["tracks"].as_array().unwrap().is_empty()).collect();
    let total: usize = lists.iter().map(|l| l["tracks"].as_array().unwrap().len()).sum();
    if total == 0 { return Err(err("Não encontrei nenhuma música nos arquivos.")); }
    if total > 3000 { return Err(err(format!("São músicas demais de uma vez ({total}). O limite é 3000 por importação."))); }
    let id = rand_hex(4);
    JOBS.lock().unwrap().get_or_insert_with(HashMap::new).insert(id.clone(), json!({ "id": id, "status": "rodando", "total": total, "done": 0, "matched": 0, "current": "", "results": [], "startedAt": now_ms() }));
    let (jid, st2) = (id.clone(), st.clone());
    tokio::spawn(async move {
        for l in lists {
            let name = s(&l, "name");
            job_set(&jid, |j| j["current"] = json!(name));
            let tr = l["tracks"].as_array().cloned().unwrap_or_default();
            let found: Vec<Option<Value>> = futures::stream::iter(tr.iter().cloned())
                .map(|t| {
                    let (st3, jid2) = (st2.clone(), jid.clone());
                    async move {
                        let r = find_track(&st3, &t).await;
                        job_set(&jid2, |j| { j["done"] = json!(j["done"].as_i64().unwrap_or(0) + 1); if r.is_some() { j["matched"] = json!(j["matched"].as_i64().unwrap_or(0) + 1); } });
                        r
                    }
                })
                .buffered(4)
                .collect()
                .await;
            let tracks: Vec<Value> = found.iter().flatten().cloned().collect();
            let missing: Vec<Value> = tr.iter().zip(found.iter()).filter(|(_, f)| f.is_none()).map(|(t, _)| json!({ "title": t["title"], "artist": t["artist"] })).collect();
            let pid = if tracks.is_empty() { Value::Null } else { create_pl(&st2, &name, &tracks, "")["id"].clone() };
            job_set(&jid, |j| j["results"].as_array_mut().unwrap().push(json!({ "name": name, "playlistId": pid, "total": tr.len(), "matched": tracks.len(), "missing": missing })));
        }
        job_set(&jid, |j| j["status"] = json!("concluido"));
    });
    Ok(Json(json!({ "id": id, "total": total })))
}
pub async fn spotify_status(P(id): P<String>) -> R {
    JOBS.lock().unwrap().as_ref().and_then(|m| m.get(&id).cloned()).map(Json).ok_or_else(|| err("Importação não encontrada (talvez já tenha sido concluída há muito tempo)."))
}
use futures::StreamExt;

// ======================= atualização =======================
static UPD: Mutex<Option<Value>> = Mutex::new(None);
fn upd_state(st: &State) -> Value {
    let mut v = UPD.lock().unwrap().clone().unwrap_or(json!({ "status": "ocioso", "available": null, "progress": 0, "error": null }));
    let cfg = st.cfg.lock().unwrap().clone();
    v["current"] = json!(env!("CARGO_PKG_VERSION"));
    v["channel"] = json!("beta fechada");
    v["canInstall"] = json!(false);
    v["updateUrl"] = json!(s(&cfg, "updateUrl"));
    v["autoUpdate"] = json!(cfg["autoUpdate"].as_bool().unwrap_or(false));
    v
}
fn newer(a: &str, b: &str) -> bool {
    let p = |x: &str| x.split('-').next().unwrap_or("").split('.').map(|n| n.parse::<u32>().unwrap_or(0)).collect::<Vec<_>>();
    p(a) > p(b)
}
pub async fn update_get(St(st): S) -> R {
    Ok(Json(upd_state(&st)))
}
pub async fn update_check(St(st): S) -> R {
    let url = s(&st.cfg.lock().unwrap().clone(), "updateUrl");
    let set = |v: Value| *UPD.lock().unwrap() = Some(v);
    if url.trim().is_empty() {
        set(json!({ "status": "sem-canal", "available": null, "progress": 0, "error": null }));
        return Ok(Json(upd_state(&st)));
    }
    let r: Result<Value, String> = async {
        if !url.starts_with("http") { return Err("Por enquanto só canais https:// funcionam na versão Rust.".to_string()); }
        let t = reqwest::Client::new().get(&url).timeout(std::time::Duration::from_secs(12)).send().await.map_err(|e| e.to_string())?.text().await.map_err(|e| e.to_string())?;
        serde_json::from_str::<Value>(t.trim_start_matches('\u{feff}')).map_err(|e| e.to_string())
    }.await;
    match r {
        Ok(m) if newer(&s(&m, "version"), env!("CARGO_PKG_VERSION")) => set(json!({ "status": "disponivel", "available": { "version": m["version"], "notes": m["notes"], "date": m["date"], "size": m["size"] }, "progress": 0, "error": null })),
        Ok(_) => set(json!({ "status": "atualizado", "available": null, "progress": 0, "error": null })),
        Err(e) => set(json!({ "status": "erro", "available": null, "progress": 0, "error": e })),
    }
    Ok(Json(upd_state(&st)))
}
pub async fn update_unavailable() -> R {
    Err(err("Baixar e instalar pelo app ainda não está disponível na versão Rust. Use o SonoraSetup.exe novo."))
}
