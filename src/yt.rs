// Acesso ao YouTube Music (via rustypipe) no mesmo formato que o front-end já espera.
use rustypipe::client::{ClientType, RustyPipe};
use rustypipe::model::richtext::ToPlaintext;
use rustypipe::model::{AlbumItem, ArtistId, ArtistItem, MusicItem, MusicPlaylistItem, Thumbnail, TrackItem};
use rustypipe::param::{Country, Language};
use serde_json::{json, Value};
use std::{collections::HashMap, future::Future, path::Path, sync::Mutex, time::{Duration, Instant}};
use tokio::sync::OnceCell;

static RP: OnceCell<RustyPipe> = OnceCell::const_new();
static MEMO: Mutex<Option<HashMap<String, (Instant, Value)>>> = Mutex::new(None);

/// A rustypipe quebra (panic) sem rede; confere antes. Depois de um sucesso, só confere de novo em 30 s.
async fn online() -> bool {
    static LAST_OK: Mutex<Option<Instant>> = Mutex::new(None);
    if LAST_OK.lock().unwrap().map_or(false, |t| t.elapsed() < Duration::from_secs(30)) {
        return true;
    }
    let c = reqwest::Client::builder().timeout(Duration::from_secs(5)).build().unwrap();
    let ok = c.head("https://music.youtube.com/").send().await.is_ok();
    if ok { *LAST_OK.lock().unwrap() = Some(Instant::now()); }
    ok
}

pub async fn init(root: &Path) -> Result<&'static RustyPipe, String> {
    if !online().await {
        return Err("Sem internet. As músicas baixadas continuam tocando.".into());
    }
    RP.get_or_try_init(|| async {
        RustyPipe::builder()
            .storage_dir(root.join("rustypipe"))
            .botguard_bin(std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.join("rustypipe-botguard.exe"))).filter(|p| p.exists()).map(|p| p.into_os_string()).unwrap_or_else(|| "rustypipe-botguard".into()))
            .lang(Language::Pt)
            .country(Country::Br)
            .build()
            .map_err(|e| e.to_string())
    })
    .await
}

pub static HOME_FILE: std::sync::OnceLock<std::path::PathBuf> = std::sync::OnceLock::new();

pub fn forget_memo(key: &str) {
    if let Some(m) = MEMO.lock().unwrap().as_mut() { m.remove(key); }
}

pub fn clear_cache() {
    if let Some(p) = HOME_FILE.get() { let _ = std::fs::remove_file(p); }
    if let Some(m) = MEMO.lock().unwrap().as_mut() { m.clear(); }
    if let Some(m) = SRC.lock().unwrap().as_mut() { m.clear(); }
}

/// Guarda a resposta por um tempo: abrir de novo uma tela já vista é instantâneo.
pub async fn cached<F: Future<Output = Result<Value, String>>>(key: &str, ttl: u64, f: F) -> Result<Value, String> {
    {
        let m = MEMO.lock().unwrap();
        if let Some((exp, v)) = m.as_ref().and_then(|m| m.get(key)) {
            if *exp > Instant::now() {
                return Ok(v.clone());
            }
        }
    }
    let v = f.await?;
    let mut m = MEMO.lock().unwrap();
    let map = m.get_or_insert_with(HashMap::new);
    if map.len() > 400 {
        map.clear();
    }
    map.insert(key.to_string(), (Instant::now() + Duration::from_secs(ttl), v.clone()));
    Ok(v)
}

// ---------- normalização ----------
fn resize(url: &str, size: u32) -> String {
    // pede uma capa maior ao servidor de imagens do Google: =w123-h123 ou =s123
    for pat in ["=w", "=s"] {
        if let Some(i) = url.rfind(pat) {
            let rest = &url[i + 2..];
            let digits = rest.chars().take_while(|c| c.is_ascii_digit()).count();
            if digits == 0 {
                continue;
            }
            let after = &rest[digits..];
            if pat == "=w" {
                if let Some(h) = after.strip_prefix("-h") {
                    let d2 = h.chars().take_while(|c| c.is_ascii_digit()).count();
                    return format!("{}=w{size}-h{size}{}", &url[..i], &h[d2..]);
                }
            } else {
                return format!("{}=s{size}{after}", &url[..i]);
            }
        }
    }
    url.to_string()
}
pub fn big(url: &str) -> String {
    resize(url, 1200)
}
pub fn thumb(v: &[Thumbnail], size: u32) -> String {
    v.iter().max_by_key(|t| t.width).map(|t| resize(&t.url, size)).unwrap_or_default()
}
fn artists(a: &[ArtistId]) -> Value {
    Value::Array(a.iter().map(|x| json!({ "name": x.name, "id": x.id })).collect())
}
fn track(t: &TrackItem) -> Value {
    json!({
        "kind": "song", "id": t.id, "title": t.name, "artists": artists(&t.artists), "thumb": thumb(&t.cover, 544), "subtitle": "",
        "album": t.album.as_ref().map(|a| json!({ "name": a.name, "id": a.id })), "duration": t.duration.unwrap_or(0),
    })
}
fn album_item(a: &AlbumItem) -> Value {
    json!({
        "kind": "album", "id": a.id, "title": a.name, "artists": artists(&a.artists), "thumb": thumb(&a.cover, 544),
        "subtitle": "", "year": a.year.map(|y| y.to_string()).unwrap_or_default(),
    })
}
fn artist_item(a: &ArtistItem) -> Value {
    json!({ "kind": "artist", "id": a.id, "title": a.name, "artists": [], "thumb": thumb(&a.avatar, 544), "subtitle": "" })
}
pub fn playlist_item(p: &MusicPlaylistItem) -> Value {
    json!({ "kind": "playlist", "id": p.id, "title": p.name, "artists": [], "thumb": thumb(&p.thumbnail, 544), "subtitle": "" })
}
fn item(m: &MusicItem) -> Option<Value> {
    match m {
        MusicItem::Track(t) => Some(track(t)),
        MusicItem::Album(a) => Some(album_item(a)),
        MusicItem::Artist(a) => Some(artist_item(a)),
        MusicItem::Playlist(p) => Some(playlist_item(p)),
        _ => None,
    }
}
fn section(title: &str, items: Vec<Value>) -> Value {
    json!({ "title": title, "items": items })
}
fn e<T: std::fmt::Display>(x: T) -> String {
    x.to_string()
}

// ---------- consultas ----------
pub async fn search(root: &Path, q: &str, ty: &str) -> Result<Value, String> {
    let rp = init(root).await?;
    let qy = rp.query();
    let items: Vec<Value> = match ty {
        "song" => qy.music_search_tracks(q).await.map_err(e)?.items.items.iter().map(track).collect(),
        "video" => qy.music_search_videos(q).await.map_err(e)?.items.items.iter().map(track).collect(),
        "artist" => qy.music_search_artists(q).await.map_err(e)?.items.items.iter().map(artist_item).collect(),
        "album" => qy.music_search_albums(q).await.map_err(e)?.items.items.iter().map(album_item).collect(),
        "playlist" => qy.music_search_playlists(q, false).await.map_err(e)?.items.items.iter().map(playlist_item).collect(),
        _ => {
            let r = qy.music_search_main(q).await.map_err(e)?;
            let (mut s, mut a, mut al, mut p) = (vec![], vec![], vec![], vec![]);
            for m in &r.items.items {
                match m {
                    MusicItem::Track(_) => s.extend(item(m)),
                    MusicItem::Artist(_) => a.extend(item(m)),
                    MusicItem::Album(_) => al.extend(item(m)),
                    MusicItem::Playlist(_) => p.extend(item(m)),
                    _ => {}
                }
            }
            let mut sections = vec![];
            for (title, kind, list) in [("Músicas", "song", s), ("Artistas", "artist", a), ("Álbuns", "album", al), ("Playlists", "playlist", p)] {
                if !list.is_empty() {
                    sections.push(json!({ "title": title, "kind": kind, "items": list }));
                }
            }
            return Ok(json!({ "sections": sections }));
        }
    };
    Ok(json!({ "sections": [section("", items)] }))
}

pub async fn suggestions(root: &Path, q: &str) -> Result<Value, String> {
    let rp = init(root).await?;
    let r = rp.query().music_search_suggestion(q).await.map_err(e)?;
    Ok(Value::Array(r.terms.into_iter().take(8).map(Value::String).collect()))
}

pub async fn home(root: &Path) -> Result<Value, String> {
    let rp = init(root).await?;
    let qy = rp.query();
    let (charts, albums, videos) = tokio::join!(qy.music_charts(None), qy.music_new_albums(), qy.music_new_videos());
    let mut sections = vec![];
    if let Ok(c) = charts {
        let t: Vec<Value> = c.top_tracks.iter().map(track).collect();
        if !t.is_empty() { sections.push(section("Mais tocadas", t)); }
        let t: Vec<Value> = c.trending_tracks.iter().map(track).collect();
        if !t.is_empty() { sections.push(section("Em alta", t)); }
        let a: Vec<Value> = c.artists.iter().map(artist_item).collect();
        if !a.is_empty() { sections.push(section("Artistas em alta", a)); }
    }
    if let Ok(a) = albums { sections.push(section("Novos álbuns", a.iter().map(album_item).collect())); }
    if let Ok(v) = videos { sections.push(section("Novos clipes", v.iter().map(track).collect())); }
    if sections.is_empty() {
        return Err("Sem conexão com o YouTube Music.".into());
    }
    Ok(json!({ "sections": sections }))
}
pub async fn album(root: &Path, id: &str) -> Result<Value, String> {
    let rp = init(root).await?;
    let a = rp.query().music_album(id).await.map_err(e)?;
    let cover = thumb(&a.cover, 800);
    let tracks: Vec<Value> = a.tracks.iter().map(|t| {
        let mut v = track(t);
        if v["thumb"] == "" { v["thumb"] = json!(cover); }
        if v["artists"].as_array().map_or(true, |x| x.is_empty()) { v["artists"] = artists(&a.artists); }
        v["album"] = json!({ "name": a.name, "id": id });
        v
    }).collect();
    let sub = format!("{:?}{}", a.album_type, a.year.map(|y| format!(" • {y}")).unwrap_or_default());
    Ok(json!({
        "kind": "album", "id": id, "title": a.name, "subtitle": sub, "second": format!("{} músicas", a.track_count),
        "description": a.description.map(|d| d.to_plaintext()).unwrap_or_default(), "thumb": cover,
        "artists": artists(&a.artists), "tracks": tracks, "playlistId": a.playlist_id,
    }))
}

pub async fn playlist(root: &Path, id: &str) -> Result<Value, String> {
    let rp = init(root).await?;
    let id = id.strip_prefix("VL").unwrap_or(id);
    let qy = rp.query();
    let mut p = match qy.music_playlist(id).await {
        Ok(p) => p,
        Err(er) => return video_playlist(&qy, id).await.ok_or_else(|| e(er)),
    };
    let _ = p.tracks.extend_limit(&qy, 600).await;
    Ok(json!({
        "kind": "playlist", "id": id, "title": p.name, "subtitle": "", "second": p.track_count.map(|n| format!("{n} músicas")).unwrap_or_default(),
        "description": p.description.map(|d| d.to_plaintext()).unwrap_or_default(), "thumb": thumb(&p.thumbnail, 800),
        "tracks": p.tracks.items.iter().map(track).collect::<Vec<_>>(),
    }))
}

/// Playlist comum do YouTube que o YouTube Music não abre: lê pelo site normal.
async fn video_playlist(qy: &rustypipe::client::RustyPipeQuery, id: &str) -> Option<Value> {
    let mut p = qy.playlist(id).await.ok()?;
    let _ = p.videos.extend_limit(qy, 600).await;
    let tracks: Vec<Value> = p.videos.items.iter().filter(|v| !v.is_live && !v.is_upcoming).map(|v| json!({
        "kind": "song", "id": v.id, "title": v.name, "thumb": thumb(&v.thumbnail, 544), "subtitle": "", "album": null, "duration": v.duration.unwrap_or(0),
        "artists": v.channel.iter().map(|c| json!({ "name": c.name.trim_end_matches(" - Topic"), "id": c.id })).collect::<Vec<_>>(),
    })).collect();
    (!tracks.is_empty()).then(|| json!({
        "kind": "playlist", "id": id, "title": p.name, "subtitle": p.channel.map(|c| c.name).unwrap_or_default(), "second": format!("{} músicas", p.video_count),
        "description": p.description.map(|d| d.to_plaintext()).unwrap_or_default(), "thumb": thumb(&p.thumbnail, 800), "tracks": tracks,
    }))
}

pub async fn artist(root: &Path, id: &str) -> Result<Value, String> {
    let rp = init(root).await?;
    let a = rp.query().music_artist(id, true).await.map_err(e)?;
    let mut sections = vec![];
    if !a.tracks.is_empty() { sections.push(section("Músicas populares", a.tracks.iter().map(track).collect())); }
    if !a.albums.is_empty() { sections.push(section("Álbuns", a.albums.iter().map(album_item).collect())); }
    if !a.playlists.is_empty() { sections.push(section("Playlists", a.playlists.iter().map(playlist_item).collect())); }
    if !a.similar_artists.is_empty() { sections.push(section("Artistas semelhantes", a.similar_artists.iter().map(artist_item).collect())); }
    Ok(json!({
        "kind": "artist", "id": id, "title": a.name, "subtitle": a.subscriber_count.map(|n| format!("{n} inscritos")).unwrap_or_default(),
        "description": a.description.unwrap_or_default(), "thumb": thumb(&a.header_image, 1200), "sections": sections,
    }))
}

pub async fn up_next(root: &Path, id: &str) -> Result<Value, String> {
    let rp = init(root).await?;
    let r = rp.query().music_radio_track(id).await.map_err(e)?;
    Ok(Value::Array(r.items.iter().filter(|t| t.id != id).map(track).collect()))
}

pub async fn resolve_link(root: &Path, raw: &str) -> Result<Value, String> {
    let rest = raw.trim();
    let rest = rest.strip_prefix("https://").or_else(|| rest.strip_prefix("http://")).unwrap_or(rest);
    let (host, path_q) = rest.split_once('/').unwrap_or((rest, ""));
    if !(host.ends_with("youtube.com") || host.ends_with("youtu.be")) { return Ok(Value::Null); }
    let (path, query) = path_q.split_once('?').unwrap_or((path_q, ""));
    let param = |k: &str| query.split('&').filter_map(|kv| kv.split_once('=')).find(|(a, _)| *a == k).map(|(_, v)| v.to_string());
    let list = param("list");
    let v = if host.ends_with("youtu.be") { Some(path.to_string()).filter(|s| !s.is_empty()) } else { param("v") };
    let tail = |p: &str| path.strip_prefix(p).map(|s| s.split('/').next().unwrap_or("").to_string());
    if let Some(c) = tail("channel/").filter(|c| c.starts_with("UC")) { return Ok(json!({ "kind": "artist", "id": c })); }
    if let Some(b) = tail("browse/") {
        if b.starts_with("MPRE") { return Ok(json!({ "kind": "album", "id": b })); }
        if b.starts_with("UC") { return Ok(json!({ "kind": "artist", "id": b })); }
        if let Some(p) = b.strip_prefix("VL") { return Ok(json!({ "kind": "playlist", "id": p })); }
    }
    if let Some(l) = list.filter(|l| !l.starts_with("RD")) { return Ok(json!({ "kind": "playlist", "id": l })); }
    if let Some(v) = v {
        let rp = init(root).await?;
        let t = rp.query().music_details(&v).await.map(|d| track(&d.track)).unwrap_or_else(|_| json!({ "kind": "song", "id": v, "title": "Música", "artists": [], "thumb": "", "duration": 0, "album": null }));
        return Ok(json!({ "kind": "song", "track": t }));
    }
    Ok(Value::Null)
}

// ---------- áudio ----------
#[derive(Clone)]
pub struct Source {
    pub url: String, pub mime: String, pub codec: String, pub bitrate: u32, pub itag: u32, pub size: u64,
    pub loudness_db: Option<f32>, pub channels: u8, pub ua: String, pub expires: Instant,
}
static SRC: Mutex<Option<HashMap<String, Source>>> = Mutex::new(None);

pub fn forget(id: &str) {
    let hid = id.to_string();
    tokio::spawn(async move { let _ = crate::helper::get(&format!("/forget/{hid}")).await; });
    if let Some(m) = SRC.lock().unwrap().as_mut() { m.remove(id); }
}

const VR_UA: &str = "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip";

/// Cliente ANDROID_VR: entrega o áudio inteiro sem PO token nem cifra.
async fn vr_source(id: &str) -> Result<Source, String> {
    let body = json!({
        "context": { "client": { "clientName": "ANDROID_VR", "clientVersion": "1.60.19", "deviceMake": "Oculus", "deviceModel": "Quest 3",
            "androidSdkVersion": 32, "osName": "Android", "osVersion": "12L", "hl": "pt", "gl": "BR" } },
        "videoId": id, "contentCheckOk": true, "racyCheckOk": true,
    });
    let r = reqwest::Client::new().post("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
        .header("User-Agent", VR_UA).header("X-YouTube-Client-Name", "28").header("X-YouTube-Client-Version", "1.60.19")
        .json(&body).send().await.map_err(e)?;
    let j: Value = r.json().await.map_err(e)?;
    if j["playabilityStatus"]["status"] != "OK" {
        return Err(j["playabilityStatus"]["reason"].as_str().unwrap_or("Faixa indisponível").to_string());
    }
    let best = j["streamingData"]["adaptiveFormats"].as_array().into_iter().flatten()
        .filter(|f| f["mimeType"].as_str().map_or(false, |m| m.starts_with("audio/")) && f["url"].is_string())
        .max_by_key(|f| f["bitrate"].as_u64().unwrap_or(0)).ok_or("Nenhum formato de áudio disponível")?;
    let mime = best["mimeType"].as_str().unwrap_or("audio/mp4").to_string();
    let codec = if mime.contains("opus") { "Opus" } else if mime.contains("mp4a") { "AAC" } else { "?" };
    Ok(Source {
        url: best["url"].as_str().unwrap().to_string(), codec: codec.into(), mime,
        bitrate: (best["averageBitrate"].as_u64().or(best["bitrate"].as_u64()).unwrap_or(0) / 1000) as u32,
        itag: best["itag"].as_u64().unwrap_or(0) as u32,
        size: best["contentLength"].as_str().and_then(|x| x.parse().ok()).unwrap_or(0),
        loudness_db: best["loudnessDb"].as_f64().map(|x| x as f32), channels: best["audioChannels"].as_u64().unwrap_or(2) as u8,
        ua: VR_UA.into(), expires: Instant::now() + Duration::from_secs(5 * 3600),
    })
}

pub async fn audio_source(root: &Path, id: &str) -> Result<Source, String> {
    if let Some(s) = SRC.lock().unwrap().as_ref().and_then(|m| m.get(id)) {
        if s.expires > Instant::now() + Duration::from_secs(60) { return Ok(s.clone()); }
    }
    // 1º: helper Node (youtubei.js), que acompanha o YouTube de hoje e entrega o áudio inteiro
    let mut why: Option<String> = None; // o motivo do 1º caminho é o que vale mostrar
    match crate::helper::get(&format!("/source/{id}")).await {
        Ok(j) if j["url"].is_string() => {
            let left = (j["expires"].as_i64().unwrap_or(0) - crate::store::now_ms()) / 1000;
            let s = Source {
                url: j["url"].as_str().unwrap().into(), mime: j["mime"].as_str().unwrap_or("audio/mp4").into(), codec: j["codec"].as_str().unwrap_or("?").into(),
                bitrate: j["bitrate"].as_u64().unwrap_or(0) as u32, itag: j["itag"].as_u64().unwrap_or(0) as u32, size: j["size"].as_u64().unwrap_or(0),
                loudness_db: j["loudnessDb"].as_f64().map(|x| x as f32), channels: j["channels"].as_u64().unwrap_or(2) as u8,
                ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)".into(), expires: Instant::now() + Duration::from_secs(left.max(120) as u64),
            };
            SRC.lock().unwrap().get_or_insert_with(HashMap::new).insert(id.to_string(), s.clone());
            return Ok(s);
        }
        Ok(_) => {}
        Err(m) => { eprintln!("helper/source: {m}"); why = Some(m); }
    }
    let rp = init(root).await?;
    let p = rp.query().player_from_clients(id, &[ClientType::Desktop, ClientType::DesktopMusic, ClientType::Mobile, ClientType::Tv, ClientType::Ios]).await.map_err(|x| why.unwrap_or_else(|| e(x)))?;
    let a = p.audio_streams.iter().max_by_key(|a| a.bitrate).ok_or("Nenhum formato de áudio disponível")?;
    let src = Source {
        url: a.url.clone(), mime: a.mime.clone(), codec: format!("{:?}", a.codec), bitrate: a.average_bitrate.max(a.bitrate) / 1000,
        itag: a.itag, size: a.size, loudness_db: a.loudness_db, channels: a.channels.unwrap_or(2), ua: rp.query().user_agent(p.client_type).to_string(),
        expires: Instant::now() + Duration::from_secs(p.expires_in_seconds.max(120) as u64),
    };
    SRC.lock().unwrap().get_or_insert_with(HashMap::new).insert(id.to_string(), src.clone());
    Ok(src)
}
