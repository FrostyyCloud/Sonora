// Letras: vários provedores + repositório local (porte do server/lyrics.js).
use crate::api::{ApiErr, R};
use crate::store::*;
use axum::{extract::{Path as P, Query, State as St}, Json};
use regex::Regex;
use serde_json::{json, Value};
use std::{collections::HashMap, fs, path::PathBuf, sync::{Arc, OnceLock}, time::Duration};
use unicode_normalization::UnicodeNormalization;

type S = St<Arc<State>>;
const ORDER: [&str; 4] = ["lrclib", "netease", "youtube", "lyricsovh"];
fn provider_name(p: &str) -> &str {
    match p { "lrclib" => "LRCLIB", "netease" => "NetEase", "youtube" => "YouTube Music", "lyricsovh" => "Lyrics.ovh", "custom" => "Sua letra", x => x }
}
fn re(cell: &'static OnceLock<Regex>, p: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(p).unwrap())
}

fn dir(st: &State) -> PathBuf {
    let d = st.dir.join("letras");
    let _ = fs::create_dir_all(&d);
    d
}
fn file(st: &State, id: &str) -> PathBuf {
    let c: String = id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').collect();
    dir(st).join(format!("{c}.json"))
}
fn load(st: &State, id: &str) -> Value {
    read_json(&file(st, id), json!({ "cache": {} }))
}
fn save(st: &State, id: &str, r: &Value) {
    write_json(&file(st, id), r, false);
}

pub fn parse_lrc(lrc: &str) -> Vec<Value> {
    static TAG: OnceLock<Regex> = OnceLock::new();
    static ANY: OnceLock<Regex> = OnceLock::new();
    static WORD: OnceLock<Regex> = OnceLock::new();
    let (tag, any, word) = (re(&TAG, r"\[(\d+):(\d+(?:[.:]\d+)?)\]"), re(&ANY, r"\[[^\]]*\]"), re(&WORD, r"<\d+:\d+(?:\.\d+)?>"));
    let mut out: Vec<(f64, String)> = vec![];
    for line in lrc.lines() {
        let tags: Vec<_> = tag.captures_iter(line).collect();
        if tags.is_empty() { continue; }
        let text = word.replace_all(&any.replace_all(line, ""), "").trim().to_string();
        for m in tags {
            let t = m[1].parse::<f64>().unwrap_or(0.0) * 60.0 + m[2].replace(':', ".").parse::<f64>().unwrap_or(0.0);
            out.push((t, text.clone()));
        }
    }
    out.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
    out.into_iter().map(|(t, text)| json!({ "t": t, "text": text })).collect()
}
fn norm(s: &str) -> String {
    let d: String = s.to_lowercase().nfd().filter(|c| !('\u{300}'..='\u{36f}').contains(c)).collect();
    d.chars().map(|c| if c.is_ascii_alphanumeric() || ('\u{4e00}'..='\u{9fff}').contains(&c) { c } else { ' ' }).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")
}
fn clean(s: &str) -> String {
    static A: OnceLock<Regex> = OnceLock::new();
    static B: OnceLock<Regex> = OnceLock::new();
    static C: OnceLock<Regex> = OnceLock::new();
    let s = re(&A, r"(?i)\s*[(\[](feat|ft|com|part|with|participa)[^)\]]*[)\]]").replace_all(s, "");
    let s = re(&B, r"(?i)\s*[-–]\s*(remaster(ed)?|ao vivo|live|versão|version|\d{4}).*$").replace_all(&s, "");
    re(&C, r"(?i)\s*\((remaster|ao vivo|live)[^)]*\)").replace_all(&s, "").trim().to_string()
}
fn first_artist(a: &str) -> String {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"(?i),|&| e |feat\.").split(a).next().unwrap_or("").trim().to_string()
}
fn similar(a: &str, b: &str) -> bool {
    let (a, b) = (norm(a), norm(b));
    !a.is_empty() && !b.is_empty() && (a == b || a.contains(&b) || b.contains(&a))
}
async fn get(url: &str, referer: Option<&str>) -> Result<Value, String> {
    let c = reqwest::Client::builder().timeout(Duration::from_secs(7)).user_agent("Sonora/1.0 (player de musica pessoal)").build().map_err(|e| e.to_string())?;
    let mut rq = c.get(url).header("Accept", "application/json");
    if let Some(r) = referer { rq = rq.header("Referer", r); }
    let r = rq.send().await.map_err(|e| e.to_string())?;
    if !r.status().is_success() { return Err(format!("HTTP {}", r.status().as_u16())); }
    r.json().await.map_err(|e| e.to_string())
}
fn enc(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

struct Ctx { id: String, title: String, artist: String, album: String, duration: f64 }

fn found(synced: Vec<Value>, plain: String) -> Option<Value> {
    Some(json!({ "synced": if synced.is_empty() { Value::Null } else { Value::Array(synced.clone()) },
        "plain": if plain.is_empty() { synced.iter().map(|l| s(l, "text")).collect::<Vec<_>>().join("\n") } else { plain } }))
}

async fn lrclib(c: &Ctx) -> Result<Option<Value>, String> {
    let base = format!("track_name={}&artist_name={}", enc(&clean(&c.title)), enc(&first_artist(&c.artist)));
    let mut u = format!("https://lrclib.net/api/get?{base}");
    if !c.album.is_empty() { u += &format!("&album_name={}", enc(&c.album)); }
    if c.duration > 0.0 { u += &format!("&duration={}", c.duration.round() as i64); }
    let mut hit = get(&u, None).await.ok().filter(|h| h["syncedLyrics"].as_str().map_or(false, |x| !x.is_empty()));
    if hit.is_none() {
        if let Ok(Value::Array(list)) = get(&format!("https://lrclib.net/api/search?{base}"), None).await {
            let ok: Vec<&Value> = list.iter().filter(|x| c.duration <= 0.0 || (x["duration"].as_f64().unwrap_or(0.0) - c.duration).abs() <= 6.0).collect();
            hit = ok.iter().find(|x| x["syncedLyrics"].as_str().map_or(false, |s| !s.is_empty())).or_else(|| ok.iter().find(|x| x["plainLyrics"].as_str().map_or(false, |s| !s.is_empty()))).map(|x| (*x).clone());
        }
    }
    let Some(h) = hit else { return Ok(None) };
    Ok(found(parse_lrc(h["syncedLyrics"].as_str().unwrap_or("")), h["plainLyrics"].as_str().unwrap_or("").to_string()))
}

async fn netease(c: &Ctx) -> Result<Option<Value>, String> {
    let q = format!("{} {}", clean(&c.title), first_artist(&c.artist));
    let r = Some("https://music.163.com/");
    let sr = get(&format!("https://music.163.com/api/search/get/web?csrf_token=&hlpretag=&hlposttag=&s={}&type=1&offset=0&total=true&limit=8", enc(&q)), r).await?;
    let songs = sr["result"]["songs"].as_array().cloned().unwrap_or_default();
    let mut scored: Vec<(i32, Value)> = songs.into_iter().map(|x| {
        let dur = x["duration"].as_f64().or(x["dt"].as_f64()).unwrap_or(0.0) / 1000.0;
        let arts = x["artists"].as_array().or(x["ar"].as_array()).cloned().unwrap_or_default();
        let artist_ok = arts.iter().any(|a| similar(&s(a, "name"), &first_artist(&c.artist)));
        let title_ok = similar(&s(&x, "name"), &clean(&c.title));
        let dur_ok = c.duration <= 0.0 || dur == 0.0 || (dur - c.duration).abs() <= 6.0;
        ((title_ok as i32) * 2 + (artist_ok as i32) * 2 + if dur_ok { 1 } else { -2 }, x)
    }).filter(|(sc, _)| *sc >= 4).collect();
    scored.sort_by(|a, b| b.0.cmp(&a.0));
    let Some((_, best)) = scored.first() else { return Ok(None) };
    let l = get(&format!("https://music.163.com/api/song/lyric?id={}&lv=1&kv=1&tv=-1", best["id"]), r).await?;
    let synced = parse_lrc(l["lrc"]["lyric"].as_str().unwrap_or(""));
    if synced.is_empty() { return Ok(None); }
    static CRED: OnceLock<Regex> = OnceLock::new();
    let cred = re(&CRED, r"(?i)^(作词|作曲|编曲|制作人|lyrics?|music|composer|arranger)\s*[:：]");
    let lines: Vec<Value> = synced.into_iter().filter(|x| !cred.is_match(&s(x, "text"))).collect();
    Ok(found(lines, String::new()))
}

async fn youtube(st: &State, c: &Ctx) -> Result<Option<Value>, String> {
    let rp = crate::yt::init(&st.root).await?;
    let q = rp.query();
    let d = q.music_details(&c.id).await.map_err(|e| e.to_string())?;
    let Some(lid) = d.lyrics_id else { return Ok(None) };
    let l = q.music_lyrics(lid).await.map_err(|e| e.to_string())?;
    Ok(if l.body.trim().is_empty() { None } else { found(vec![], l.body) })
}

async fn lyricsovh(c: &Ctx) -> Result<Option<Value>, String> {
    let j = get(&format!("https://api.lyrics.ovh/v1/{}/{}", enc(&first_artist(&c.artist)), enc(&clean(&c.title))), None).await?;
    let t = j["lyrics"].as_str().unwrap_or("").replace('\r', "");
    let t = t.trim();
    Ok(if t.is_empty() { None } else { found(vec![], t.to_string()) })
}

async fn run(st: &State, name: &str, c: &Ctx) -> Result<Option<Value>, String> {
    match name {
        "lrclib" => lrclib(c).await,
        "netease" => netease(c).await,
        "youtube" => youtube(st, c).await,
        _ => lyricsovh(c).await,
    }
}

/// Busca em um provedor, usando e atualizando o cache da música. `None` = falhou por rede (tenta de novo depois).
async fn fetch_one(st: &State, name: &str, c: &Ctx, repo: &Value) -> Option<Value> {
    let cached = &repo["cache"][name];
    if !cached.is_null() && cached != "miss" { return Some(cached.clone()); }
    if cached == "miss" && now_ms() - repo["missAt"][name].as_i64().unwrap_or(0) < 7 * 86_400_000 { return Some(Value::Null); }
    match run(st, name, c).await {
        Ok(r) => Some(r.unwrap_or(Value::Null)),
        Err(m) => { eprintln!("letras: {name} falhou: {m}"); None }
    }
}
fn store(repo: &mut Value, name: &str, r: &Value) {
    if r.is_null() {
        repo["cache"][name] = json!("miss");
        repo["missAt"][name] = json!(now_ms());
    } else {
        repo["cache"][name] = r.clone();
    }
}

fn pack(id: &str, repo: &Value, provider: &str, data: &Value) -> Value {
    let mut available = vec![];
    if !repo["custom"].is_null() { available.push(json!({ "id": "custom", "name": "Sua letra", "synced": !repo["custom"]["synced"].is_null() })); }
    for p in ORDER {
        let c = &repo["cache"][p];
        if !c.is_null() && c != "miss" { available.push(json!({ "id": p, "name": provider_name(p), "synced": !c["synced"].is_null() })); }
    }
    json!({
        "id": id, "provider": provider, "providerName": provider_name(provider), "synced": data["synced"], "text": data["plain"].as_str().unwrap_or(""),
        "offset": repo["offset"].as_f64().unwrap_or(0.0), "available": available,
    })
}

pub async fn get_lyrics(St(st): S, P(id): P<String>, Query(q): Query<HashMap<String, String>>) -> R {
    let g = |k: &str| q.get(k).cloned().unwrap_or_default();
    let c = Ctx { id: id.clone(), title: g("title"), artist: g("artist"), album: g("album"), duration: g("duration").parse().unwrap_or(0.0) };
    let provider = g("provider");
    let mut repo = load(&st, &id);
    repo["meta"] = json!({ "title": c.title, "artist": c.artist, "album": c.album, "duration": c.duration });
    if !repo["cache"].is_object() { repo["cache"] = json!({}); }
    let chosen = s(&repo, "chosen");

    if (provider == "custom" || (provider.is_empty() && chosen == "custom")) && !repo["custom"].is_null() {
        repo["chosen"] = json!("custom");
        save(&st, &id, &repo);
        return Ok(Json(pack(&id, &repo, "custom", &repo["custom"])));
    }
    if ORDER.contains(&provider.as_str()) {
        let r = fetch_one(&st, &provider, &c, &repo).await;
        if let Some(r) = &r { store(&mut repo, &provider, r); }
        let ok = r.as_ref().map_or(false, |x| !x.is_null());
        if ok { repo["chosen"] = json!(provider); }
        save(&st, &id, &repo);
        let ch = s(&repo, "chosen");
        let (pv, data) = if ok { (provider.clone(), r.unwrap()) } else { (if ch.is_empty() { provider.clone() } else { ch.clone() }, repo["cache"][&ch].clone()) };
        return Ok(Json(pack(&id, &repo, &pv, if data == "miss" { &Value::Null } else { &data })));
    }
    if !chosen.is_empty() && chosen != "custom" && !repo["cache"][&chosen].is_null() && repo["cache"][&chosen] != "miss" {
        return Ok(Json(pack(&id, &repo, &chosen, &repo["cache"][&chosen])));
    }
    let cfg = st.cfg.lock().unwrap().get("lyricsProviders").cloned().unwrap_or(json!({}));
    let order: Vec<&str> = ORDER.iter().copied().filter(|p| cfg[*p] != json!(false)).collect();
    let futs = order.iter().map(|p| fetch_one(&st, p, &c, &repo));
    let results = futures_join(futs).await;
    for (p, r) in order.iter().zip(results) {
        if let Some(r) = r { store(&mut repo, p, &r); }
    }
    let good = |p: &&str| { let x = &repo["cache"][*p]; !x.is_null() && x != "miss" };
    let pick = order.iter().find(|p| !repo["cache"][**p]["synced"].is_null() && good(p)).or_else(|| order.iter().find(|p| good(p))).copied();
    if let Some(p) = pick { repo["chosen"] = json!(p); }
    save(&st, &id, &repo);
    match pick {
        Some(p) => Ok(Json(pack(&id, &repo, p, &repo["cache"][p]))),
        None => Ok(Json(Value::Null)),
    }
}

async fn futures_join<F: std::future::Future>(futs: impl Iterator<Item = F>) -> Vec<F::Output> {
    futures::future::join_all(futs.collect::<Vec<_>>()).await
}

pub async fn set_custom(St(st): S, P(id): P<String>, Json(b): Json<Value>) -> R {
    let mut repo = load(&st, &id);
    let raw = s(&b, "text").trim_start_matches('\u{feff}').to_string();
    if raw.len() > 400_000 { return Err(ApiErr("Arquivo grande demais para ser uma letra.".into())); }
    let synced = parse_lrc(&raw);
    static ANY: OnceLock<Regex> = OnceLock::new();
    let custom = if synced.len() > 3 {
        json!({ "synced": synced, "plain": synced.iter().map(|l| s(l, "text")).collect::<Vec<_>>().join("\n") })
    } else {
        json!({ "synced": Value::Null, "plain": re(&ANY, r"\[[^\]]*\]").replace_all(&raw, "").trim() })
    };
    if custom["plain"] == "" && custom["synced"].is_null() { return Err(ApiErr("O arquivo está vazio.".into())); }
    repo["custom"] = custom;
    repo["chosen"] = json!("custom");
    if let (Some(m), Some(n)) = (repo["meta"].as_object().cloned().or(Some(Default::default())), b["meta"].as_object()) {
        let mut m = m;
        for (k, v) in n { m.insert(k.clone(), v.clone()); }
        repo["meta"] = Value::Object(m);
    }
    save(&st, &id, &repo);
    Ok(Json(pack(&id, &repo, "custom", &repo["custom"])))
}
pub async fn remove_custom(St(st): S, P(id): P<String>) -> R {
    let mut repo = load(&st, &id);
    repo.as_object_mut().map(|o| o.remove("custom"));
    if repo["chosen"] == "custom" { repo.as_object_mut().map(|o| o.remove("chosen")); }
    save(&st, &id, &repo);
    Ok(Json(json!({ "ok": true })))
}
pub async fn set_offset(St(st): S, P(id): P<String>, Json(b): Json<Value>) -> R {
    let mut repo = load(&st, &id);
    let off = b["offset"].as_f64().unwrap_or(0.0).clamp(-10.0, 10.0);
    repo["offset"] = json!(off);
    save(&st, &id, &repo);
    Ok(Json(json!({ "offset": off })))
}
pub async fn list_repo(St(st): S) -> R {
    let mut out = vec![];
    for e in fs::read_dir(dir(&st)).into_iter().flatten().flatten() {
        let p = e.path();
        if p.extension().map_or(true, |x| x != "json") { continue; }
        let r = read_json(&p, Value::Null);
        let ch = s(&r, "chosen");
        let d = if ch == "custom" { &r["custom"] } else { &r["cache"][&ch] };
        if ch.is_empty() || d.is_null() || d == "miss" { continue; }
        let at = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64);
        out.push(json!({
            "id": p.file_stem().unwrap().to_string_lossy(), "title": r["meta"]["title"], "artist": r["meta"]["artist"], "provider": ch,
            "synced": !d["synced"].is_null(), "lines": d["synced"].as_array().map_or(0, |a| a.len()), "at": at,
        }));
    }
    out.sort_by_key(|x| -x["at"].as_i64().unwrap_or(0));
    Ok(Json(json!({
        "items": out,
        "providers": { "lrclib": "LRCLIB", "netease": "NetEase", "youtube": "YouTube Music", "lyricsovh": "Lyrics.ovh" },
    })))
}
pub async fn clear_repo(St(st): S) -> R {
    let mut n = 0;
    for e in fs::read_dir(dir(&st)).into_iter().flatten().flatten() {
        let p = e.path();
        let mut r = read_json(&p, Value::Null);
        if r.is_null() { continue; }
        if !r["custom"].is_null() || !r["offset"].is_null() {
            if let Some(o) = r.as_object_mut() { o.remove("cache"); o.remove("chosen"); o.remove("missAt"); }
            write_json(&p, &r, false);
        } else {
            let _ = fs::remove_file(&p);
        }
        n += 1;
    }
    Ok(Json(json!({ "cleared": n })))
}
fn lrc_ts(t: f64) -> String {
    format!("[{:02}:{:05.2}]", (t / 60.0).floor() as i64, t % 60.0)
}
pub async fn export_repo(St(st): S) -> R {
    let out_dir = PathBuf::from(s(&st.cfg.lock().unwrap(), "downloadDir")).join("Letras");
    fs::create_dir_all(&out_dir).map_err(|e| ApiErr(e.to_string()))?;
    let safe = |x: &str| x.chars().filter(|c| !"<>:\"/\\|?*".contains(*c) && !c.is_control()).collect::<String>().trim().chars().take(100).collect::<String>();
    let mut n = 0;
    for e in fs::read_dir(dir(&st)).into_iter().flatten().flatten() {
        let p = e.path();
        let r = read_json(&p, Value::Null);
        let ch = s(&r, "chosen");
        let d = if ch == "custom" { r["custom"].clone() } else { r["cache"][&ch].clone() };
        if d.is_null() || d == "miss" { continue; }
        let (ext, data) = if let Some(sy) = d["synced"].as_array() {
            let mut t = format!("[ti:{}]\n[ar:{}]\n[al:{}]\n[by:Sonora]\n", s(&r["meta"], "title"), s(&r["meta"], "artist"), s(&r["meta"], "album"));
            for l in sy { t += &format!("{}{}\n", lrc_ts(l["t"].as_f64().unwrap_or(0.0)), s(l, "text")); }
            ("lrc", t)
        } else if let Some(t) = d["plain"].as_str().filter(|t| !t.is_empty()) { ("txt", t.to_string()) } else { continue };
        let stem = p.file_stem().unwrap().to_string_lossy().to_string();
        let title = safe(&s(&r["meta"], "title"));
        let name = format!("{} - {}.{ext}", safe(&s(&r["meta"], "artist")), if title.is_empty() { stem } else { title });
        if fs::write(out_dir.join(name), data).is_ok() { n += 1; }
    }
    Ok(Json(json!({ "exported": n, "dir": out_dir.to_string_lossy() })))
}
