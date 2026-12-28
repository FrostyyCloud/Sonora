// Fila de downloads: baixa o áudio original, grava metadados, capa e letra (porte do server/downloads.js).
use crate::api::{ApiErr, R};
use crate::store::*;
use axum::{
    body::Body,
    extract::{Path as P, Query, State as St},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde_json::{json, Value};
use std::{collections::HashMap, fs, path::PathBuf, sync::{Arc, Mutex, OnceLock}};
use tokio::{io::{AsyncReadExt, AsyncSeekExt}, sync::Semaphore};

type S = St<Arc<State>>;
const CHUNK: u64 = 8 * 1024 * 1024;

#[derive(Clone)]
struct Job { track: Value, status: String, progress: f64, error: Option<String>, cancelled: bool }
static JOBS: Mutex<Option<HashMap<String, Job>>> = Mutex::new(None);
static SEM: OnceLock<Arc<Semaphore>> = OnceLock::new();
static MAN: Mutex<()> = Mutex::new(());

fn jobs<T>(f: impl FnOnce(&mut HashMap<String, Job>) -> T) -> T {
    f(JOBS.lock().unwrap().get_or_insert_with(HashMap::new))
}
/// Tudo o que já foi baixado, mesmo que o arquivo tenha sumido: assim dá para baixar de novo.
/// Fica na memória e só relê se o arquivo mudar: antes relia tudo do disco a cada música.
pub fn manifest(st: &State) -> Arc<Manifest> {
    let file = st.dir.join("downloads.json");
    let at = fs::metadata(&file).and_then(|m| m.modified()).ok();
    let mut g = CACHE.lock().unwrap();
    if let Some((f, t, m)) = g.as_ref() { if *f == file && *t == at { return m.clone(); } }
    let m = Arc::new(read_json(&file, json!({})).as_object().cloned().unwrap_or_default());
    *g = Some((file, at, m.clone()));
    m
}
type Manifest = serde_json::Map<String, Value>;
static CACHE: Mutex<Option<(std::path::PathBuf, Option<std::time::SystemTime>, Arc<Manifest>)>> = Mutex::new(None);
fn on_disk(d: &Value) -> bool { fs::metadata(s(d, "file")).is_ok() }
fn save_manifest(st: &State, m: &serde_json::Map<String, Value>) {
    write_json(&st.dir.join("downloads.json"), &Value::Object(m.clone()), true);
    *CACHE.lock().unwrap() = None;
}
pub fn local_file(st: &State, id: &str) -> Option<Value> {
    manifest(st).get(id).filter(|d| on_disk(d)).cloned()
}
fn safe(x: &str) -> String {
    let t: String = x.chars().filter(|c| !"<>:\"/\\|?*".contains(*c) && !c.is_control()).collect();
    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    let t: String = t.chars().take(120).collect();
    if t.is_empty() { "Sem título".into() } else { t }
}

pub async fn list(St(st): S) -> R {
    let mut all: Vec<Value> = manifest(&st).values().cloned().collect();
    all.sort_by_key(|d| -d["at"].as_i64().unwrap_or(0));
    let (mut done, missing): (Vec<Value>, Vec<Value>) = all.into_iter().partition(on_disk);
    for d in &mut done { d["size"] = json!(fs::metadata(s(d, "file")).map(|m| m.len()).unwrap_or(0)); }
    let active: Vec<Value> = jobs(|j| j.values().map(|j| json!({ "id": j.track["id"], "track": j.track, "status": j.status, "progress": j.progress, "error": j.error })).collect());
    Ok(Json(json!({ "done": done, "missing": missing, "active": active })))
}

pub async fn enqueue(St(st): S, Json(b): Json<Value>) -> R {
    let tracks: Vec<Value> = match b["tracks"].as_array() { Some(a) => a.clone(), None => vec![b["track"].clone()] };
    let mut out = vec![];
    for t in tracks.into_iter().filter(|t| !t.is_null()) {
        let id = s(&t, "id");
        if id.is_empty() { return Err(ApiErr("Faixa inválida".into())); }
        if local_file(&st, &id).is_some() { out.push(json!({ "id": id, "already": true })); continue; }
        let busy = jobs(|j| j.get(&id).map_or(false, |x| x.status != "erro"));
        if busy { out.push(json!({ "id": id, "queued": true })); continue; }
        jobs(|j| j.insert(id.clone(), Job { track: t.clone(), status: "na fila".into(), progress: 0.0, error: None, cancelled: false }));
        spawn_job(st.clone(), id.clone());
        out.push(json!({ "id": id, "queued": true }));
    }
    Ok(Json(Value::Array(out)))
}

fn spawn_job(st: Arc<State>, id: String) {
    tokio::spawn(async move {
        let sem = SEM.get_or_init(|| Arc::new(Semaphore::new(1))).clone();
        let _permit = sem.acquire().await.unwrap();
        if jobs(|j| j.get(&id).map_or(true, |x| x.cancelled)) { jobs(|j| j.remove(&id)); return; }
        let da_rede = crate::guardadas::pega(&st, &id, false).is_none();
        match run(&st, &id).await {
            Ok(()) => {
                jobs(|j| j.remove(&id));
                // respiro entre uma e outra: muito pedido seguido faz o YouTube recusar tudo
                if da_rede { tokio::time::sleep(std::time::Duration::from_secs(2)).await; }
            }
            Err(m) => {
                let cancelled = jobs(|j| j.get(&id).map_or(true, |x| x.cancelled));
                if cancelled { jobs(|j| j.remove(&id)); }
                else { jobs(|j| { if let Some(x) = j.get_mut(&id) { x.status = "erro".into(); x.error = Some(m.clone()); } }); eprintln!("download {id}: {m}"); }
            }
        }
    });
}
fn set(id: &str, f: impl FnOnce(&mut Job)) {
    jobs(|j| { if let Some(x) = j.get_mut(id) { f(x) } });
}
fn cancelled(id: &str) -> bool {
    jobs(|j| j.get(id).map_or(true, |x| x.cancelled))
}

pub async fn remove(St(st): S, P(id): P<String>, Query(q): Query<HashMap<String, String>>) -> R {
    let _g = MAN.lock().unwrap();
    let mut m = (*manifest(&st)).clone();
    let Some(d) = m.remove(&id) else { return Ok(Json(json!({ "ok": false }))) };
    if q.get("file").map_or(false, |f| f == "1") { let _ = fs::remove_file(s(&d, "file")); }
    save_manifest(&st, &m);
    Ok(Json(json!({ "ok": true })))
}
pub async fn cancel(P(id): P<String>) -> R {
    let ok = jobs(|j| { if let Some(x) = j.get_mut(&id) { x.cancelled = true; true } else { false } });
    Ok(Json(json!({ "ok": ok })))
}
pub async fn retry(St(st): S, P(id): P<String>) -> R {
    let ok = jobs(|j| match j.get_mut(&id) {
        Some(x) if x.status == "erro" => { x.status = "na fila".into(); x.progress = 0.0; x.error = None; x.cancelled = false; true }
        _ => false,
    });
    if ok { spawn_job(st, id); }
    Ok(Json(json!({ "ok": ok })))
}
pub async fn clear_failed() -> R {
    let n = jobs(|j| { let before = j.len(); j.retain(|_, x| x.status != "erro"); before - j.len() });
    Ok(Json(json!({ "cleared": n })))
}
pub async fn open_folder(St(st): S) -> R {
    let dir = s(&st.cfg.lock().unwrap(), "downloadDir");
    let _ = fs::create_dir_all(&dir);
    let _ = std::process::Command::new("explorer.exe").arg(&dir).spawn();
    Ok(Json(json!({ "ok": true })))
}

pub fn ffmpeg_path() -> PathBuf {
    let beside = std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.join("ffmpeg.exe")));
    match beside { Some(p) if p.exists() => p, _ => PathBuf::from("ffmpeg") }
}
fn ff_esc(x: &str) -> String {
    let mut o = String::new();
    for c in x.chars() { if "=;#\\\n".contains(c) { o.push('\\'); } o.push(c); }
    o
}
fn opus_picture(jpg: &[u8]) -> String {
    use base64::Engine;
    let mime = b"image/jpeg";
    let mut b = vec![];
    for n in [3u32, mime.len() as u32] { b.extend(n.to_be_bytes()); }
    b.extend(mime);
    for n in [0u32, 0, 0, 0, 0, jpg.len() as u32] { b.extend(n.to_be_bytes()); }
    b.extend(jpg);
    base64::engine::general_purpose::STANDARD.encode(b)
}

async fn run(st: &Arc<State>, id: &str) -> Result<(), String> {
    let cfg = st.cfg.lock().unwrap().clone();
    let t = jobs(|j| j.get(id).map(|x| x.track.clone())).ok_or("sumiu da fila")?;
    set(id, |j| j.status = "baixando".into());
    let tmp = st.dir.join("tmp");
    fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let raw = tmp.join(format!("{id}.src"));

    // 1) áudio, em pedaços (o YouTube limita pedidos grandes)
    let client = crate::net::http();
    let mut src = None;
    // já está guardada: copia, sem pedir de novo
    if let Some(d) = crate::guardadas::pega(st, id, false) {
        fs::copy(s(&d, "file"), &raw).map_err(|e| e.to_string())?;
        src = Some((s(&d, "mime"), s(&d, "codec"), d["bitrate"].as_u64().unwrap_or(0) as u32));
    }
    'attempt: for attempt in 0..2 {
        if src.is_some() { break; }
        if attempt == 0 && !crate::yt::pronta(id) { crate::adiantar::respiro().await; if cancelled(id) { return Err("cancelado".into()); } }
        let s_ = crate::yt::fundo(crate::yt::audio_source(id)).await?;
        let total = s_.size;
        let mut out = tokio::fs::File::create(&raw).await.map_err(|e| e.to_string())?;
        let mut pos: u64 = 0;
        while total == 0 || pos < total {
            if cancelled(id) { return Err("cancelado".into()); }
            let end = if total > 0 { (pos + CHUNK).min(total) - 1 } else { pos + CHUNK - 1 };
            let r = client.get(&s_.url).header("User-Agent", &s_.ua).header("Range", format!("bytes={pos}-{end}")).send().await.map_err(|e| e.to_string())?;
            let code = r.status().as_u16();
            if (code == 403 || code == 410) && attempt == 0 { crate::yt::forget(id); continue 'attempt; }
            if !r.status().is_success() { return Err(format!("Falha no download (HTTP {code})")); }
            let buf = r.bytes().await.map_err(|e| e.to_string())?;
            if buf.is_empty() { break; }
            tokio::io::AsyncWriteExt::write_all(&mut out, &buf).await.map_err(|e| e.to_string())?;
            pos += buf.len() as u64;
            if total > 0 { set(id, |j| j.progress = pos as f64 / total as f64 * 0.9); }
            if total == 0 && (buf.len() as u64) < CHUNK { break; }
        }
        src = Some((s_.mime, s_.codec, s_.bitrate));
        break;
    }
    let (mime, codec, bitrate) = src.ok_or("Não foi possível baixar o áudio")?;

    // 2) tags, capa e letra
    set(id, |j| j.status = "gravando tags".into());
    let title = { let x = s(&t, "title"); if x.is_empty() { "Sem título".into() } else { x } };
    let artist_list: Vec<String> = t["artists"].as_array().map(|a| a.iter().map(|x| s(x, "name")).collect()).unwrap_or_default();
    let artist = if artist_list.is_empty() { "Desconhecido".to_string() } else { artist_list.join(", ") };
    let album = t["album"]["name"].as_str().unwrap_or("").to_string();
    let cover_url = crate::yt::big(&s(&t, "thumb"));
    let mut cover: Option<PathBuf> = None;
    if !cover_url.is_empty() {
        if let Ok(r) = client.get(&cover_url).send().await {
            if r.status().is_success() {
                if let Ok(b) = r.bytes().await { let p = tmp.join(format!("{id}.jpg")); let _ = fs::write(crate::api::img_cache_path(&st.root, &s(&t, "thumb")), &b); if fs::write(&p, b).is_ok() { cover = Some(p); } }
            }
        }
    }
    let mut lyric = Value::Null;
    if cfg["embedLyrics"] != json!(false) || cfg["saveLrc"] != json!(false) {
        let q: HashMap<String, String> = [("title", title.clone()), ("artist", artist.clone()), ("album", album.clone()), ("duration", t["duration"].to_string())].into_iter().map(|(k, v)| (k.to_string(), v)).collect();
        if let Ok(Json(l)) = crate::lyrics::get_lyrics(St(st.clone()), P(id.to_string()), Query(q)).await { lyric = l; }
    }
    let lyric_text = lyric["text"].as_str().unwrap_or("").to_string();

    let is_opus = mime.contains("opus");
    let fmt = s(&cfg, "format");
    let ext = match fmt.as_str() { "mp3" => "mp3", "flac" => "flac", _ => if is_opus { "opus" } else { "m4a" } };
    let dir = PathBuf::from(s(&cfg, "downloadDir")).join(safe(artist.split(',').next().unwrap_or(""))).join(safe(if album.is_empty() { "Singles" } else { &album }));
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = dir.join(format!("{}.{ext}", safe(&title)));

    let mut meta = vec![";FFMETADATA1".to_string(), format!("title={}", ff_esc(&title)), format!("artist={}", ff_esc(&artist))];
    if !album.is_empty() { meta.push(format!("album={}", ff_esc(&album))); }
    if !lyric_text.is_empty() && cfg["embedLyrics"] != json!(false) { meta.push(format!("lyrics={}", ff_esc(&lyric_text))); }
    meta.push(format!("comment={}", ff_esc(&format!("https://music.youtube.com/watch?v={id}"))));
    if ext == "opus" { if let Some(c) = &cover { if let Ok(b) = fs::read(c) { meta.push(format!("METADATA_BLOCK_PICTURE={}", ff_esc(&opus_picture(&b)))); } } }
    let meta_file = tmp.join(format!("{id}.ffmeta"));
    fs::write(&meta_file, meta.join("\n") + "\n").map_err(|e| e.to_string())?;

    let mut args: Vec<String> = ["-hide_banner", "-loglevel", "error", "-y", "-i"].iter().map(|x| x.to_string()).collect();
    args.push(raw.to_string_lossy().into());
    args.extend(["-i".into(), meta_file.to_string_lossy().into()]);
    let with_cover = cover.is_some() && ext != "opus";
    if with_cover { args.extend(["-i".into(), cover.as_ref().unwrap().to_string_lossy().into()]); }
    args.extend(["-map", "0:a", "-map_metadata", "1"].map(String::from));
    if with_cover {
        args.extend(["-map", "2:v", "-c:v"].map(String::from));
        args.push(if ext == "m4a" { "copy".into() } else { "mjpeg".into() });
        args.extend(["-disposition:v", "attached_pic", "-metadata:s:v", "comment=Cover (front)"].map(String::from));
    }
    match ext {
        "mp3" => args.extend(["-c:a", "libmp3lame", "-b:a", "320k", "-id3v2_version", "3"].map(String::from)),
        "flac" => args.extend(["-c:a", "flac", "-compression_level", "8"].map(String::from)),
        _ => args.extend(["-c:a", "copy"].map(String::from)), // original: sem recompressão
    }
    args.push(file.to_string_lossy().into());
    set(id, |j| j.progress = 0.92);
    let mut cmd = tokio::process::Command::new(ffmpeg_path());
    cmd.args(&args);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000); // sem janela de console
    let out = cmd.output().await.map_err(|e| format!("ffmpeg não encontrado: {e}"))?;
    if !out.status.success() {
        let e = String::from_utf8_lossy(&out.stderr);
        return Err(format!("ffmpeg: {}", e.trim().chars().rev().take(300).collect::<Vec<_>>().into_iter().rev().collect::<String>()));
    }

    // letra ao lado do arquivo (.lrc com tempo ou .txt)
    if cfg["saveLrc"] != json!(false) && !lyric.is_null() {
        let side = if let Some(sy) = lyric["synced"].as_array() {
            let mut x = format!("[ti:{title}]\n[ar:{artist}]\n[al:{album}]\n[by:Sonora]\n");
            x += &crate::lyrics::to_lrc(sy);
            Some(("lrc", x))
        } else if !lyric_text.is_empty() { Some(("txt", lyric_text.clone())) } else { None };
        if let Some((e, data)) = side { let _ = fs::write(file.with_extension(e), data); }
    }
    for f in [Some(raw), Some(meta_file), cover].into_iter().flatten() { let _ = fs::remove_file(f); }

    {
        let _g = MAN.lock().unwrap();
        let mut m = (*manifest(st)).clone();
        m.insert(id.to_string(), json!({
            "id": id, "title": title, "artist": artist, "artists": t["artists"], "album": t["album"], "thumb": t["thumb"],
            "duration": t["duration"], "file": file.to_string_lossy(), "format": ext,
            "codec": if fmt == "original" || fmt.is_empty() { codec } else { ext.to_uppercase() }, "bitrate": bitrate, "at": now_ms(),
        }));
        save_manifest(st, &m);
    }
    set(id, |j| { j.status = "concluído".into(); j.progress = 1.0; });
    Ok(())
}

/// Toca o arquivo baixado (offline), com suporte a Range.
pub async fn serve_local(d: &Value, range: Option<&str>) -> Response {
    let file = s(d, "file");
    let size = fs::metadata(&file).map(|m| m.len()).unwrap_or(0);
    let mime = match s(d, "format").as_str() { "opus" => "audio/ogg", "m4a" => "audio/mp4", "webm" => "audio/webm", "mp3" => "audio/mpeg", "flac" => "audio/flac", _ => "application/octet-stream" };
    let Ok(mut f) = tokio::fs::File::open(&file).await else { return StatusCode::NOT_FOUND.into_response() };
    let (start, end, partial) = match range.and_then(|r| r.strip_prefix("bytes=")).and_then(|r| r.split_once('-')) {
        Some((a, b)) => (a.parse().unwrap_or(0), b.parse().map(|e: u64| e.min(size.saturating_sub(1))).unwrap_or(size.saturating_sub(1)), true),
        None => (0, size.saturating_sub(1), false),
    };
    let len = end + 1 - start.min(end + 1);
    let _ = f.seek(std::io::SeekFrom::Start(start)).await;
    let stream = tokio_util_stream(f.take(len));
    let mut r = Response::builder().header(header::CONTENT_TYPE, mime).header(header::ACCEPT_RANGES, "bytes").header(header::CONTENT_LENGTH, len);
    if partial { r = r.status(StatusCode::PARTIAL_CONTENT).header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{size}")); }
    r.body(Body::from_stream(stream)).unwrap()
}
fn tokio_util_stream<R: tokio::io::AsyncRead + Send + 'static>(r: R) -> impl futures::Stream<Item = std::io::Result<bytes::Bytes>> {
    futures::stream::unfold(Box::pin(r), |mut r| async move {
        let mut buf = vec![0u8; 64 * 1024];
        match r.read(&mut buf).await {
            Ok(0) => None,
            Ok(n) => { buf.truncate(n); Some((Ok(bytes::Bytes::from(buf)), r)) }
            Err(e) => Some((Err(e), r)),
        }
    })
}
