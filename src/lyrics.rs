// Letras: vários provedores + repositório local (porte do server/lyrics.js).
use crate::api::{ApiErr, R};
use crate::store::*;
use axum::{extract::{Path as P, Query, State as St}, Json};
use regex::Regex;
use serde_json::{json, Value};
use std::{collections::HashMap, fs, path::PathBuf, sync::{Arc, OnceLock}, time::Duration};
use unicode_normalization::UnicodeNormalization;

type S = St<Arc<State>>;
const ORDER: [&str; 5] = ["lrcred", "lrclib", "netease", "youtube", "lyricsovh"];
/// Versão do formato guardado. Letras antigas não têm tempo por palavra: buscamos de novo quando houver internet.
const FORMAT: i64 = 2;
fn provider_name(p: &str) -> &str {
    match p { "lrcred" => "lrc.red", "lrclib" => "LRCLIB", "netease" => "NetEase", "youtube" => "YouTube Music", "lyricsovh" => "Lyrics.ovh", "custom" => "Sua letra", x => x }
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

/// Fecha as palavras de uma linha: quem não tem fim termina quando a próxima começa (ou no fim da linha).
fn close_words(mut ws: Vec<(String, f64, Option<f64>)>, line_end: Option<f64>) -> Vec<Value> {
    ws.retain(|w| !w.0.trim().is_empty());
    let starts: Vec<f64> = ws.iter().map(|w| w.1).collect();
    ws.into_iter().enumerate().map(|(i, (w, t, e))| {
        let next = starts.get(i + 1).copied();
        let end = e.or(next).or(line_end.map(|x| x.min(t + 1.6))).unwrap_or(t + 0.6);
        let end = next.map_or(end, |n| end.min(n)).max(t);
        json!({ "w": w.trim(), "t": r3(t), "e": r3(end) })
    }).collect()
}
fn r3(x: f64) -> f64 { (x * 1000.0).round() / 1000.0 }

/// Tempo por palavra só vale se for de verdade: em ordem e sem um monte de palavras espremidas no mesmo instante.
fn words_ok(lines: &[Value]) -> bool {
    let (mut n, mut bad) = (0, 0);
    for l in lines {
        let Some(ws) = l["words"].as_array() else { continue };
        for p in ws.windows(2) {
            n += 1;
            if p[1]["t"].as_f64().unwrap_or(0.0) - p[0]["t"].as_f64().unwrap_or(0.0) < 0.05 { bad += 1; }
        }
    }
    n >= 10 && bad * 5 < n
}

pub fn parse_lrc(lrc: &str) -> Vec<Value> {
    static TAG: OnceLock<Regex> = OnceLock::new();
    static ANY: OnceLock<Regex> = OnceLock::new();
    static WORD: OnceLock<Regex> = OnceLock::new();
    let (tag, any, word) = (re(&TAG, r"\[(\d+):(\d+(?:[.:]\d+)?)\]"), re(&ANY, r"\[[^\]]*\]"), re(&WORD, r"<(\d+):(\d+(?:\.\d+)?)>([^<]*)"));
    let secs = |a: &str, b: &str| a.parse::<f64>().unwrap_or(0.0) * 60.0 + b.replace(':', ".").parse::<f64>().unwrap_or(0.0);
    let mut out: Vec<(f64, String, Vec<Value>)> = vec![];
    for line in lrc.lines() {
        let tags: Vec<_> = tag.captures_iter(line).collect();
        if tags.is_empty() { continue; }
        let body = any.replace_all(line, "").to_string();
        // LRC estendido: <mm:ss.xx>palavra ... e uma marca vazia no fim, que fecha a última palavra
        let mut ws: Vec<(String, f64, Option<f64>)> = vec![];
        let mut line_end = None;
        for c in word.captures_iter(&body) {
            let t = secs(&c[1], &c[2]);
            if c[3].trim().is_empty() { line_end = Some(t); } else { ws.push((c[3].to_string(), t, None)); }
        }
        if let (Some(l), Some(e)) = (ws.last_mut(), line_end) { l.2 = Some(e); }
        let text = word.replace_all(&body, "$3").split_whitespace().collect::<Vec<_>>().join(" ");
        let words = if tags.len() == 1 && ws.len() > 1 { close_words(ws, line_end) } else { vec![] };
        for m in tags { out.push((secs(&m[1], &m[2]), text.clone(), words.clone())); }
    }
    out.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
    out.into_iter().map(|(t, text, words)| if words.is_empty() { json!({ "t": t, "text": text }) } else { json!({ "t": t, "text": text, "words": words }) }).collect()
}

fn unxml(s: &str) -> String {
    s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&#39;", "'").replace("&amp;", "&")
}
/// "1:02.5", "62.5" ou "62.5s" em segundos.
fn clock(x: &str) -> f64 {
    x.trim_end_matches('s').split(':').fold(0.0, |a, p| a * 60.0 + p.parse::<f64>().unwrap_or(0.0))
}

/// TTML (lrc.red): <p> é a linha e cada <span> é uma palavra ou uma sílaba. Sílabas coladas viram uma palavra só.
pub fn parse_ttml(x: &str) -> Vec<Value> {
    static P: OnceLock<Regex> = OnceLock::new();
    static SPAN: OnceLock<Regex> = OnceLock::new();
    static TAGS: OnceLock<Regex> = OnceLock::new();
    let p = re(&P, r#"(?s)<p\b[^>]*?\bbegin="([^"]+)"(?:[^>]*?\bend="([^"]+)")?[^>]*>(.*?)</p>"#);
    let span = re(&SPAN, r#"(?s)<span\b[^>]*?\bbegin="([^"]+)"[^>]*?\bend="([^"]+)"[^>]*>([^<]*)</span>((?:\s|</span>)*)"#);
    let tags = re(&TAGS, r"<[^>]*>");
    let mut out: Vec<Value> = vec![];
    for c in p.captures_iter(x) {
        let (t, end) = (clock(&c[1]), c.get(2).map(|e| clock(e.as_str())));
        let mut ws: Vec<(String, f64, Option<f64>)> = vec![];
        let mut glue = false;
        for w in span.captures_iter(&c[3]) {
            let raw = unxml(&w[3]);
            if raw.trim().is_empty() { glue = false; continue; }
            if glue && !raw.starts_with(char::is_whitespace) {
                let l = ws.last_mut().unwrap();
                l.0 += &raw;
                l.2 = Some(clock(&w[2]));
            } else {
                ws.push((raw.clone(), clock(&w[1]), Some(clock(&w[2]))));
            }
            glue = !raw.ends_with(char::is_whitespace) && !w[4].contains(char::is_whitespace);
        }
        // vozes de fundo podem vir fora de ordem
        ws.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap());
        let text = if ws.is_empty() { unxml(&tags.replace_all(&c[3], "")) } else { ws.iter().map(|w| w.0.trim().to_string()).collect::<Vec<_>>().join(" ") };
        let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
        if text.is_empty() { continue; }
        let mut l = json!({ "t": r3(t), "text": text });
        if let Some(e) = end { l["e"] = json!(r3(e)); }
        if !ws.is_empty() { l["words"] = Value::Array(close_words(ws, end)); }
        out.push(l);
    }
    out.sort_by(|a, b| a["t"].as_f64().partial_cmp(&b["t"].as_f64()).unwrap());
    out
}

/// "lyricsfile" do LRCLIB (YAML): linhas com palavras marcadas em milissegundos.
pub fn parse_lyricsfile(x: &str) -> Vec<Value> {
    let Ok(y) = serde_yaml::from_str::<Value>(x) else { return vec![] };
    let ms = |v: &Value| v.as_f64().map(|n| n / 1000.0);
    y["lines"].as_array().into_iter().flatten().filter_map(|l| {
        let t = ms(&l["start_ms"])?;
        let end = ms(&l["end_ms"]);
        let ws: Vec<_> = l["words"].as_array().into_iter().flatten().filter_map(|w| Some((s(w, "text"), ms(&w["start_ms"])?, ms(&w["end_ms"])))).collect();
        let mut o = json!({ "t": r3(t), "text": s(l, "text").trim() });
        if let Some(e) = end { o["e"] = json!(r3(e)); }
        if !ws.is_empty() { o["words"] = Value::Array(close_words(ws, end)); }
        Some(o)
    }).collect()
}

/// Só passa adiante as palavras quando o tempo delas presta.
fn trust(mut lines: Vec<Value>) -> Vec<Value> {
    if !words_ok(&lines) { for l in &mut lines { l.as_object_mut().map(|o| o.remove("words")); } }
    lines
}
fn has_words(d: &Value) -> bool {
    d["synced"].as_array().map_or(false, |a| a.iter().any(|l| l["words"].is_array()))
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
async fn get_text(url: &str) -> Result<Option<String>, String> {
    let r = crate::net::http().get(url).timeout(Duration::from_secs(9)).header("User-Agent", "Sonora/1.0 (player de musica pessoal)").send().await.map_err(|e| e.to_string())?;
    if r.status().as_u16() == 404 { return Ok(None); }
    if !r.status().is_success() { return Err(format!("HTTP {}", r.status().as_u16())); }
    r.text().await.map(Some).map_err(|e| e.to_string())
}
async fn get(url: &str, referer: Option<&str>) -> Result<Value, String> {
    let mut rq = crate::net::http().get(url).timeout(Duration::from_secs(7)).header("User-Agent", "Sonora/1.0 (player de musica pessoal)").header("Accept", "application/json");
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

/// Nota de um candidato: título e artista precisam bater, e a duração decide entre as versões
/// (remix, ao vivo e acelerada têm outra duração e ficam de fora).
fn score(c: &Ctx, title: &str, artist: &str, dur: f64) -> Option<f64> {
    if !similar(&clean(title), &clean(&c.title)) || !similar(artist, &first_artist(&c.artist)) { return None; }
    let diff = if c.duration > 0.0 && dur > 0.0 { (dur - c.duration).abs() } else { 2.0 };
    if diff > 3.5 { return None; }
    let same = norm(title) == norm(&c.title) || norm(&clean(title)) == norm(&clean(&c.title));
    Some(10.0 - diff * 2.0 + if same { 2.0 } else { 0.0 })
}

/// lrc.red: tempo por palavra, achado pelo código da gravação (ISRC), que a Deezer informa de graça.
async fn lrcred(c: &Ctx) -> Result<Option<Value>, String> {
    let q = format!("artist:\"{}\" track:\"{}\"", first_artist(&c.artist), clean(&c.title));
    let r = get(&format!("https://api.deezer.com/search?limit=10&q={}", enc(&q)), None).await?;
    let mut hits: Vec<(f64, String)> = r["data"].as_array().into_iter().flatten()
        .filter_map(|x| Some((score(c, &s(x, "title"), &s(&x["artist"], "name"), x["duration"].as_f64()?)?, s(x, "isrc"))))
        .filter(|x| x.1.len() == 12 && x.1.chars().all(|c| c.is_ascii_alphanumeric())).collect();
    hits.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap());
    hits.dedup_by(|a, b| a.1 == b.1);
    let mut second = None;
    for (_, isrc) in hits.into_iter().take(3) {
        let Some(x) = get_text(&format!("https://lrc.red/s/{isrc}.ttml")).await? else { continue };
        let lines = trust(parse_ttml(&x));
        if lines.len() < 3 { continue; }
        let d = found(lines, String::new());
        if d.as_ref().map_or(false, has_words) { return Ok(d); }
        second = second.or(d);
    }
    Ok(second)
}

async fn lrclib(c: &Ctx) -> Result<Option<Value>, String> {
    // primeiro, uma gravação igual que tenha o tempo de cada palavra
    let v2 = format!("https://lrclib.net/api/v2/search?track_name={}&artist_name={}", enc(&clean(&c.title)), enc(&first_artist(&c.artist)));
    if let Ok(Value::Array(list)) = get(&v2, None).await {
        let mut ok: Vec<(f64, i64)> = list.iter().filter(|x| x["hasWordSync"] == json!(true))
            .filter_map(|x| Some((score(c, &s(x, "trackName"), &s(x, "artistName"), x["duration"].as_f64()?)?, x["id"].as_i64()?))).collect();
        ok.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap());
        for (_, id) in ok.into_iter().take(2) {
            let Ok(h) = get(&format!("https://lrclib.net/api/get/{id}"), None).await else { continue };
            let lines = trust(parse_lyricsfile(h["lyricsfile"].as_str().unwrap_or("")));
            let d = found(lines, h["plainLyrics"].as_str().unwrap_or("").to_string());
            if d.as_ref().map_or(false, has_words) { return Ok(d); }
        }
    }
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
        "lrcred" => lrcred(c).await,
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

/// O acerto feito à mão vale só para a letra em que foi feito: outra fonte tem outro tempo.
/// Os antigos não diziam a fonte; esses valem enquanto o som da música não disser outra coisa.
fn mine(repo: &Value, provider: &str) -> bool {
    match repo["offsetFor"].as_str() { Some(p) => p == provider, None => repo["fit"][provider]["sure"] != true }
}

fn pack(id: &str, repo: &Value, provider: &str, data: &Value) -> Value {
    let mut available = vec![];
    if !repo["custom"].is_null() { available.push(json!({ "id": "custom", "name": "Sua letra", "synced": !repo["custom"]["synced"].is_null() })); }
    for p in ORDER {
        let c = &repo["cache"][p];
        if !c.is_null() && c != "miss" { available.push(json!({ "id": p, "name": provider_name(p), "synced": !c["synced"].is_null(), "words": has_words(c) })); }
    }
    let auto = &repo["fit"][provider];
    let sure = auto["sure"] == true;
    let (offset, by) = match repo["offset"].as_f64() {
        Some(o) if mine(repo, provider) => (o, "voce"),
        _ if sure => (auto["o"].as_f64().unwrap_or(0.0), "som"),
        _ => (0.0, "original"),
    };
    json!({
        "id": id, "provider": provider, "providerName": provider_name(provider), "synced": data["synced"], "text": data["plain"].as_str().unwrap_or(""),
        "offset": offset, "offsetBy": by, "auto": if sure { auto["o"].clone() } else { Value::Null }, "available": available,
        // falta ouvir a música para conferir o tempo desta letra
        "check": !data["synced"].is_null() && auto.is_null(),
        // "palavra" = tempo real de cada palavra; "linha" = só a linha tem tempo e o app reparte
        "timing": if has_words(data) { "palavra" } else if data["synced"].is_null() { "nenhum" } else { "linha" },
    })
}

pub async fn get_lyrics(St(st): S, P(id): P<String>, Query(q): Query<HashMap<String, String>>) -> R {
    let g = |k: &str| q.get(k).cloned().unwrap_or_default();
    let c = Ctx { id: id.clone(), title: g("title"), artist: g("artist"), album: g("album"), duration: g("duration").parse().unwrap_or(0.0) };
    let provider = g("provider");
    let mut repo = load(&st, &id);
    repo["meta"] = json!({ "title": c.title, "artist": c.artist, "album": c.album, "duration": c.duration });
    if !repo["cache"].is_object() { repo["cache"] = json!({}); }
    // letra guardada antes do tempo por palavra: tenta as fontes novas e só troca o que conseguir baixar
    let old = repo["cache"].clone();
    if repo["v"].as_i64().unwrap_or(1) < FORMAT {
        for p in ["lrcred", "lrclib"] { repo["cache"].as_object_mut().map(|o| o.remove(p)); }
        if repo["chosen"] != "custom" { repo.as_object_mut().map(|o| o.remove("chosen")); }
    }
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
        if ok { repo["chosen"] = json!(provider); repo["picked"] = json!(true); repo["fit"].as_object_mut().map(|o| o.remove(&provider)); }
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
    let mut online = false;
    for (p, r) in order.iter().zip(results) {
        match r {
            Some(r) => { online |= *p == "lrcred" || *p == "lrclib"; store(&mut repo, p, &r); }
            None if !old[*p].is_null() => repo["cache"][*p] = old[*p].clone(), // sem internet: a antiga continua valendo
            None => {}
        }
    }
    if online { repo["v"] = json!(FORMAT); }
    let good = |p: &&str| { let x = &repo["cache"][*p]; !x.is_null() && x != "miss" };
    let pick = order.iter().find(|p| good(p) && has_words(&repo["cache"][**p])).or_else(|| order.iter().find(|p| !repo["cache"][**p]["synced"].is_null() && good(p))).or_else(|| order.iter().find(|p| good(p))).copied();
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
    let synced = trust(if raw.trim_start().starts_with("<") { parse_ttml(&raw) } else { parse_lrc(&raw) });
    static ANY: OnceLock<Regex> = OnceLock::new();
    let custom = if synced.len() > 3 {
        json!({ "synced": synced, "plain": synced.iter().map(|l| s(l, "text")).collect::<Vec<_>>().join("\n") })
    } else {
        json!({ "synced": Value::Null, "plain": re(&ANY, r"\[[^\]]*\]").replace_all(&raw, "").trim() })
    };
    if custom["plain"] == "" && custom["synced"].is_null() { return Err(ApiErr("O arquivo está vazio.".into())); }
    repo["custom"] = custom;
    repo["fit"].as_object_mut().map(|o| o.remove("custom"));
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
    // "auto": volta a valer o tempo achado pelo som
    if b["auto"] == true {
        repo.as_object_mut().map(|o| { o.remove("offset"); o.remove("offsetFor") });
    } else {
        repo["offset"] = json!(off);
        repo["offsetFor"] = repo["chosen"].clone();
    }
    save(&st, &id, &repo);
    Ok(Json(json!({ "offset": off })))
}
/// Música que o YouTube não manda inteira para o app: com a conta conectada ele ainda manda o começo do arquivo.
/// É perto de um minuto de música, e já serve para ouvir a voz.
async fn part(id: &str) -> Option<Vec<u8>> {
    let j = crate::helper::get(&format!("/formats/{id}?client=YTMUSIC")).await.ok()?;
    let f = j["formats"].as_array()?.iter().filter(|f| f["url"].is_string() && s(f, "mime").contains("opus") && f["drc"] != true)
        .min_by_key(|f| f["bitrate"].as_u64().unwrap_or(u64::MAX))?.clone();
    let end = f["bitrate"].as_u64().unwrap_or(56_000).clamp(24_000, 200_000) * 55 / 8;
    let r = crate::net::http().get(s(&f, "url")).header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)").header("Range", format!("bytes=0-{end}")).timeout(Duration::from_secs(25)).send().await.ok()?;
    if !r.status().is_success() { return None; }
    r.bytes().await.ok().map(|b| b.to_vec())
}
/// Bytes do som de uma música que não está baixada (do mesmo jeito que o player toca).
async fn sound(id: &str) -> Option<Vec<u8>> {
    let src = match crate::yt::audio_source(id).await { Ok(s) => s, Err(_) if crate::yt::recusando(id) => return None, Err(_) => return part(id).await };
    if src.size > 24_000_000 { return None; }
    let mut out: Vec<u8> = vec![];
    loop {
        let end = out.len() as u64 + 2 * 1024 * 1024 - 1;
        let r = crate::net::http().get(&src.url).header("User-Agent", &src.ua).header("Range", format!("bytes={}-{end}", out.len())).timeout(Duration::from_secs(40)).send().await.ok()?;
        if r.status().as_u16() == 416 { break; }
        if !r.status().is_success() { return None; }
        let whole = r.status().as_u16() == 200;
        let b = r.bytes().await.ok()?;
        out.extend_from_slice(&b);
        if whole || b.len() < 2 * 1024 * 1024 || (src.size > 0 && out.len() as u64 >= src.size) || out.len() > 24_000_000 { break; }
    }
    (!out.is_empty()).then_some(out)
}

/// Ouve a música e acerta a letra: mede todas as que têm tempo, fica com a que encaixa melhor e guarda o acerto.
pub async fn sync(St(st): S, P(id): P<String>) -> R {
    static ONE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _g = ONE.lock().await; // uma música por vez: o PC pode estar rodando um jogo
    let mut repo = load(&st, &id);
    let done = |repo: &Value| { let ch = s(repo, "chosen"); let d = if ch == "custom" { &repo["custom"] } else { &repo["cache"][&ch] }; if ch.is_empty() { Value::Null } else { pack(&id, repo, &ch, d) } };
    if done(&repo)["check"] != true { return Ok(Json(done(&repo))); }
    // o arquivo está chegando para o player: espera ele, em vez de baixar a mesma música duas vezes
    for _ in 0..25 { if !crate::guardadas::chegando(&id) { break; } tokio::time::sleep(Duration::from_millis(400)).await; }
    let file = crate::guardadas::no_pc(&st, &id).map(|d| s(&d, "file"));
    let whole = file.is_some() || crate::yt::audio_source(&id).await.is_ok();
    let bytes = if file.is_some() { vec![] } else { sound(&id).await.ok_or_else(|| ApiErr("Não deu para ouvir a música agora.".into()))? };
    let heard = tokio::task::spawn_blocking(move || {
        let pcm = crate::sincronia::decode(&crate::downloads::ffmpeg_path(), file.as_deref(), bytes)?;
        Some((crate::sincronia::seconds(&pcm), crate::sincronia::voice(&pcm)))
    }).await.ok().flatten().ok_or_else(|| ApiErr("Não deu para ouvir a música agora.".into()))?;
    let (secs, voice) = heard;
    repo = load(&st, &id); // pode ter mudado enquanto ouvia
    let mut best = measure(&mut repo, &voice, whole);
    // a letra foi escolhida sem saber a duração certa e não encaixou: procura de novo, agora sabendo
    let known = repo["meta"]["duration"].as_f64().unwrap_or(0.0);
    // (só um pedaço da música não diz a duração)
    if best.is_none() && whole && (known - secs).abs() > 3.0 && s(&repo, "chosen") != "custom" {
        let c = Ctx { id: id.clone(), title: s(&repo["meta"], "title"), artist: s(&repo["meta"], "artist"), album: s(&repo["meta"], "album"), duration: secs };
        repo["meta"]["duration"] = json!(secs.round());
        let empty = json!({ "cache": {} });
        let names = ["lrcred", "lrclib", "netease"];
        for (p, r) in names.iter().zip(futures_join(names.iter().map(|p| fetch_one(&st, p, &c, &empty))).await) {
            if let Some(r) = r.filter(|r| !r.is_null()) { store(&mut repo, p, &r); }
        }
        repo["fit"] = json!({});
        best = measure(&mut repo, &voice, whole);
    }
    let ch = s(&repo, "chosen");
    if let Some(p) = best {
        // só troca de fonte quando a atual não encaixou, ou quando a outra tem o tempo de cada palavra
        let better = repo["fit"][&ch]["sure"] != true || (has_words(&repo["cache"][&p]) && !has_words(&repo["cache"][&ch]));
        if ch != "custom" && repo["picked"] != true && better { repo["chosen"] = json!(p); }
    }
    save(&st, &id, &repo);
    Ok(Json(done(&repo)))
}
/// Mede cada letra com tempo e guarda em `fit`. Devolve a melhor entre as que encaixaram com certeza.
fn measure(repo: &mut Value, voice: &crate::sincronia::Voice, whole: bool) -> Option<String> {
    let mut best: Option<(bool, f64, String)> = None;
    for p in ORDER.iter().copied().chain(["custom"]) {
        let d = if p == "custom" { &repo["custom"] } else { &repo["cache"][p] };
        let Some(lines) = d["synced"].as_array() else { continue };
        let (words, f) = (has_words(d), crate::sincronia::fit(voice, lines));
        let sure = f.map_or(false, |f| crate::sincronia::sure(&f) && (whole || f.margin >= 0.6)); // só com um pedaço, exige mais
        repo["fit"][p] = json!({ "o": f.map(|f| r3(f.offset)), "sure": sure });
        let score = f.map_or(0.0, |f| f.score);
        if sure && p != "custom" && best.as_ref().map_or(true, |b| (words, score) > (b.0, b.1)) { best = Some((words, score, p.into())); }
    }
    best.map(|b| b.2)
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
        "providers": { "lrcred": "lrc.red", "lrclib": "LRCLIB", "netease": "NetEase", "youtube": "YouTube Music", "lyricsovh": "Lyrics.ovh" },
    })))
}
pub async fn clear_repo(St(st): S) -> R {
    let mut n = 0;
    for e in fs::read_dir(dir(&st)).into_iter().flatten().flatten() {
        let p = e.path();
        let mut r = read_json(&p, Value::Null);
        if r.is_null() { continue; }
        if !r["custom"].is_null() || !r["offset"].is_null() {
            if let Some(o) = r.as_object_mut() { o.remove("cache"); o.remove("fit"); o.remove("chosen"); o.remove("missAt"); }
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
/// Linhas em LRC; com tempo por palavra sai o formato estendido, que outros players também leem.
pub fn to_lrc(lines: &[Value]) -> String {
    let word = |x: &Value| lrc_ts(x.as_f64().unwrap_or(0.0)).replace('[', "<").replace(']', ">");
    lines.iter().map(|l| {
        let body = match l["words"].as_array() {
            Some(ws) if !ws.is_empty() => ws.iter().map(|w| format!("{}{}", word(&w["t"]), s(w, "w"))).collect::<Vec<_>>().join(" ") + &word(&ws[ws.len() - 1]["e"]),
            _ => s(l, "text"),
        };
        format!("{}{}\n", lrc_ts(l["t"].as_f64().unwrap_or(0.0)), body)
    }).collect()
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
            t += &to_lrc(sy);
            ("lrc", t)
        } else if let Some(t) = d["plain"].as_str().filter(|t| !t.is_empty()) { ("txt", t.to_string()) } else { continue };
        let stem = p.file_stem().unwrap().to_string_lossy().to_string();
        let title = safe(&s(&r["meta"], "title"));
        let name = format!("{} - {}.{ext}", safe(&s(&r["meta"], "artist")), if title.is_empty() { stem } else { title });
        if fs::write(out_dir.join(name), data).is_ok() { n += 1; }
    }
    Ok(Json(json!({ "exported": n, "dir": out_dir.to_string_lossy() })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ttml_junta_silabas_e_guarda_o_fim() {
        let x = r#"<tt><body><p begin="1.0" end="3.0"><span begin="1.0" end="1.4">um</span> <span begin="1.5" end="1.8">do</span><span begin="1.8" end="2.2">is &amp;</span> <span begin="2.4" end="3.0">fim</span></p><p begin="1:02.5" end="1:03">só a linha</p></body></tt>"#;
        let l = parse_ttml(x);
        assert_eq!(l.len(), 2);
        assert_eq!(l[0]["text"], "um dois & fim");
        assert_eq!(l[0]["words"][1], json!({ "w": "dois &", "t": 1.5, "e": 2.2 }));
        assert_eq!(l[1]["t"], 62.5);
        assert!(l[1]["words"].is_null());
    }

    #[test]
    fn lyricsfile_sem_fim_usa_a_proxima_palavra() {
        let y = "version: '1.0'\nlines:\n- text: 'oi tudo'\n  start_ms: 1000\n  end_ms: 2000\n  words:\n  - text: 'oi '\n    start_ms: 1000\n  - text: tudo\n    start_ms: 1400\n";
        let l = parse_lyricsfile(y);
        assert_eq!(l[0]["words"], json!([{ "w": "oi", "t": 1.0, "e": 1.4 }, { "w": "tudo", "t": 1.4, "e": 2.0 }]));
    }

    #[test]
    fn lrc_estendido_vai_e_volta() {
        let l = parse_lrc("[00:01.00]<00:01.00>um <00:01.50>dois<00:02.00>\n[00:03.00]linha comum\n[00:05.00][00:09.00]refrão");
        assert_eq!(l.len(), 4);
        assert_eq!(l[0]["text"], "um dois");
        assert_eq!(l[0]["words"][1], json!({ "w": "dois", "t": 1.5, "e": 2.0 }));
        assert_eq!(parse_lrc(&to_lrc(&l)), l);
    }

    #[test]
    fn tempo_por_palavra_ruim_e_descartado() {
        let w: Vec<Value> = (0..20).map(|i| json!({ "w": "a", "t": i as f64 * 0.01, "e": i as f64 * 0.01 })).collect();
        assert!(!has_words(&json!({ "synced": trust(vec![json!({ "t": 0, "text": "a", "words": w })]) })));
    }

    #[test]
    fn acerto_na_mao_vale_so_para_a_fonte_dele() {
        let d = json!({ "synced": [{ "t": 1, "text": "a" }], "plain": "a" });
        let mut r = json!({ "cache": { "lrcred": d, "lrclib": d }, "chosen": "lrcred", "offset": -10.0 });
        let get = |r: &Value, p: &str| { let x = pack("x", r, p, &r["cache"][p]); (x["offset"].as_f64().unwrap(), s(&x, "offsetBy"), x["check"] == true) };
        assert_eq!(get(&r, "lrcred"), (-10.0, "voce".into(), true)); // antigo, som ainda não ouvido
        r["fit"] = json!({ "lrcred": { "o": 0.02, "sure": true }, "lrclib": { "o": 5.0, "sure": false } });
        assert_eq!(get(&r, "lrcred"), (0.02, "som".into(), false));
        r["offset"] = json!(0.4); r["offsetFor"] = json!("lrcred");
        assert_eq!(get(&r, "lrcred"), (0.4, "voce".into(), false));
        assert_eq!(get(&r, "lrclib"), (0.0, "original".into(), false));
    }

    #[test]
    fn versao_errada_fica_de_fora() {
        let c = Ctx { id: "x".into(), title: "Te Amar Demais".into(), artist: "Sodré".into(), album: String::new(), duration: 132.0 };
        assert!(score(&c, "Te Amar Demais (Paused)", "Sodré", 131.97).is_some());
        assert!(score(&c, "Te Amar Demais (Remix)", "Sodré", 139.0).is_none());
        assert!(score(&c, "Outra Coisa", "Sodré", 132.0).is_none());
    }
}