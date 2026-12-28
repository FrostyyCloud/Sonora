// Acesso ao YouTube Music (via rustypipe) no mesmo formato que o front-end já espera.
use rustypipe::client::RustyPipe;
use rustypipe::model::richtext::ToPlaintext;
use rustypipe::model::{AlbumItem, ArtistId, ArtistItem, MusicItem, MusicPlaylistItem, Thumbnail, TrackItem};
use rustypipe::param::{Country, Language};
use serde_json::{json, Value};
use crate::motor::{Falha, Motivo};
use std::{collections::HashMap, future::Future, path::Path, sync::{atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering}, Mutex}, time::{Duration, Instant}};
use tokio::sync::OnceCell;

static RP: OnceCell<RustyPipe> = OnceCell::const_new();
static MEMO: Mutex<Option<HashMap<String, (Instant, Value)>>> = Mutex::new(None);

/// A rustypipe quebra (panic) sem rede; confere antes. Depois de um sucesso, só confere de novo em 30 s.
async fn online() -> bool {
    static LAST_OK: Mutex<Option<Instant>> = Mutex::new(None);
    if LAST_OK.lock().unwrap().map_or(false, |t| t.elapsed() < Duration::from_secs(30)) {
        return true;
    }
    let ok = crate::net::http().head("https://music.youtube.com/").timeout(Duration::from_secs(5)).send().await.is_ok();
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
    *NO_256.lock().unwrap() = None;
    *RECUSA.lock().unwrap() = None;
    *FALHOU.lock().unwrap() = None;
    PREMIUM.store(false, Ordering::SeqCst);
    crate::motor::esquece();
    anota_som();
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
/// O resultado em destaque: o artista, se a pessoa digitou o nome dele; se não, a primeira música.
fn best(q: &str, songs: &[Value], artists: &[Value]) -> Option<Value> {
    let clean = |x: &str| x.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect::<String>();
    let q = clean(q);
    let name = |v: &Value| clean(v["title"].as_str().unwrap_or(""));
    artists.iter().find(|a| !q.is_empty() && name(a) == q)
        .or_else(|| songs.first().filter(|t| name(t).contains(&q)))
        .or_else(|| artists.iter().find(|a| q.len() >= 3 && name(a).contains(&q)))
        .or(songs.first()).or(artists.first()).cloned()
}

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
            // a busca geral traz poucas músicas e sem o nome do cantor: as músicas vêm da busca própria delas
            let (r, songs) = tokio::join!(qy.music_search_main(q), qy.music_search_tracks(q));
            let r = r.map_err(e)?;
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
            if let Ok(x) = songs {
                let full: Vec<Value> = x.items.items.iter().map(track).collect();
                if !full.is_empty() { s = full; }
            }
            let mut sections = vec![];
            if let Some(top) = best(q, &s, &a) { sections.push(json!({ "title": "Melhor resultado", "kind": "top", "top": top, "items": s.iter().take(5).collect::<Vec<_>>() })); s.drain(..s.len().min(5)); }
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
    // mixes do YouTube (RD...) não têm página de playlist: vêm pela rádio
    if id.starts_with("RD") && !id.starts_with("RDCLAK") {
        if let Ok(r) = qy.music_radio(id).await {
            let tracks: Vec<Value> = r.items.iter().map(track).collect();
            if !tracks.is_empty() {
                return Ok(json!({ "kind": "playlist", "id": id, "title": "Mix", "subtitle": "YouTube Music", "second": format!("{} músicas", tracks.len()),
                    "description": "", "thumb": tracks[0]["thumb"], "tracks": tracks }));
            }
        }
    }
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

/// Canal comum, sem página no YouTube Music: mostra os vídeos dele.
async fn channel(qy: &rustypipe::client::RustyPipeQuery, id: &str) -> Option<Value> {
    let c = qy.channel_videos(id).await.ok()?;
    let items: Vec<Value> = c.content.items.iter().filter(|v| !v.is_live && !v.is_upcoming && !v.is_short).map(|v| json!({
        "kind": "song", "id": v.id, "title": v.name, "thumb": thumb(&v.thumbnail, 544), "subtitle": "", "album": null, "duration": v.duration.unwrap_or(0),
        "artists": [{ "name": c.name, "id": id }],
    })).collect();
    (!items.is_empty()).then(|| json!({
        "kind": "artist", "id": id, "title": c.name, "subtitle": c.subscriber_count.map(|n| format!("{n} inscritos")).unwrap_or_default(),
        "description": c.description, "thumb": thumb(if c.banner.is_empty() { &c.avatar } else { &c.banner }, 1200), "sections": [section("Vídeos", items)],
    }))
}

pub async fn artist(root: &Path, id: &str) -> Result<Value, String> {
    let rp = init(root).await?;
    let q = rp.query();
    // às vezes o YouTube responde uma página vazia: tenta outra vez antes de desistir
    let mut got = q.music_artist(id, true).await;
    if got.is_err() {
        tokio::time::sleep(Duration::from_millis(500)).await;
        got = q.music_artist(id, true).await;
    }
    let a = match got {
        Ok(a) => a,
        Err(er) => return match channel(&q, id).await { Some(v) => Ok(v), None => Err(e(er)) },
    };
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
    pub loudness_db: Option<f32>, pub channels: u8, pub rate: u32, pub ua: String, pub expires: Instant,
}
static SRC: Mutex<Option<HashMap<String, Source>>> = Mutex::new(None);

/// Músicas que falharam: a próxima tentativa testa o arquivo antes de tocar.
static SUSPECT: Mutex<Vec<String>> = Mutex::new(Vec::new());
/// Uma busca por música de cada vez (tocar, info e pré-carga pedem juntos).
static BUSY: Mutex<Option<HashMap<String, std::sync::Arc<tokio::sync::Mutex<()>>>>> = Mutex::new(None);
/// Conta sem o som de 256 kbps: só pergunta de novo depois desse tempo.
static NO_256: Mutex<Option<Instant>> = Mutex::new(None);

pub fn forget(id: &str) {
    if let Some(m) = SRC.lock().unwrap().as_mut() { m.remove(id); }
    let mut l = SUSPECT.lock().unwrap();
    if !l.iter().any(|x| x == id) { l.push(id.to_string()); }
}

/// Melhor arquivo da lista. Som original antes de dublagem, sem a versão achatada (DRC),
/// e Opus vale mais que AAC no mesmo peso.
fn best_audio(list: &[Value]) -> Option<&Value> {
    list.iter().filter(|f| f["url"].is_string()).max_by_key(|f| {
        let kbps = f["bitrate"].as_u64().unwrap_or(0);
        let opus = f["mime"].as_str().unwrap_or("").contains("opus");
        (f["dub"] != true, f["drc"] != true, if opus { kbps * 5 / 4 } else { kbps })
    })
}
/// Confere se o arquivo abre de verdade, perto do fim (alguns só entregam o começo).
pub async fn opens(url: &str, size: u64) -> bool {
    let at = size * 9 / 10; // os cortados entregam só o primeiro minuto
    match crate::net::http().get(url).header("User-Agent", UA).header("Range", format!("bytes={at}-{}", at + 1023)).timeout(Duration::from_secs(10)).send().await {
        Ok(r) => r.status().is_success() && r.bytes().await.is_ok(), // lido até o fim, a música usa a mesma ligação
        Err(_) => false,
    }
}
/// Abre a ligação com o servidor da música enquanto ela não é liberada, como a página do YouTube faz.
pub fn acena(url: &str) {
    let Some(u) = tauri::Url::parse(url).ok().and_then(|u| u.join("/generate_204").ok()) else { return };
    tokio::spawn(async move { if let Ok(r) = crate::net::http().get(u).header("User-Agent", UA).timeout(Duration::from_secs(5)).send().await { let _ = r.bytes().await; } });
}
pub const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";

/// Pede a lista de arquivos ao helper e devolve o melhor. `hq`: só serve se for o de 256 kbps do Premium.
async fn from_client(id: &str, client: &str, test: bool, hq: bool) -> Result<Source, String> {
    let j = crate::helper::get(&format!("/formats/{id}?client={client}")).await?;
    let list = j["formats"].as_array().cloned().unwrap_or_default();
    let f = best_audio(&list).ok_or("Nenhum formato de áudio disponível")?;
    let (url, itag, size) = (f["url"].as_str().unwrap_or("").to_string(), f["itag"].as_u64().unwrap_or(0) as u32, f["size"].as_u64().unwrap_or(0));
    if hq && ![141, 774].contains(&itag) {
        *NO_256.lock().unwrap() = Some(Instant::now() + Duration::from_secs(24 * 3600));
        anota_som();
        return Err("Conta sem o som de 256 kbps".into());
    }
    if hq { PREMIUM.store(true, Ordering::SeqCst); }
    if test && !opens(&url, size).await { return Err(format!("O YouTube não liberou o arquivo ({client})")); }
    let mime = f["mime"].as_str().unwrap_or("audio/mp4").to_string();
    let until = tauri::Url::parse(&url).ok().and_then(|u| u.query_pairs().find(|(k, _)| k == "expire").and_then(|(_, v)| v.parse::<i64>().ok()));
    let left = until.map_or(5 * 3600, |u| u - crate::store::now_ms() / 1000).max(120) as u64;
    Ok(Source {
        codec: if mime.contains("opus") { "Opus".into() } else if mime.contains("mp4a") { "AAC".into() } else { mime.clone() },
        url, mime, itag, size, bitrate: (f["bitrate"].as_u64().unwrap_or(0) / 1000) as u32, rate: f["sampleRate"].as_u64().unwrap_or(0) as u32,
        loudness_db: f["loudnessDb"].as_f64().map(|x| x as f32), channels: f["channels"].as_u64().unwrap_or(2) as u8,
        ua: UA.into(), expires: Instant::now() + Duration::from_secs(left),
    })
}
fn ready(id: &str) -> Option<Source> {
    SRC.lock().unwrap().as_ref().and_then(|m| m.get(id)).filter(|s| s.expires > Instant::now() + Duration::from_secs(60)).cloned()
}

/// A conta tem o som de 256 kbps. O motor pergunta pelo endereço do YouTube Music, que é onde ele aparece.
static PREMIUM: AtomicBool = AtomicBool::new(false);
pub fn premium() -> bool { PREMIUM.load(Ordering::SeqCst) }

tokio::task_local! { static FUNDO: (); }
/// Marca a busca que ninguém está esperando: as próximas da fila e os downloads.
pub async fn fundo<T>(f: impl Future<Output = T>) -> T { FUNDO.scope((), f).await }
pub fn no_fundo() -> bool { FUNDO.try_with(|_| ()).is_ok() }

/// Enquanto alguém espera por uma música, o que roda no fundo dá a vez.
static FRENTE: AtomicUsize = AtomicUsize::new(0);
pub struct Frente;
impl Frente { pub fn nova() -> Self { FRENTE.fetch_add(1, Ordering::SeqCst); Frente } }
impl Drop for Frente { fn drop(&mut self) { FRENTE.fetch_sub(1, Ordering::SeqCst); } }
pub fn ocupado() -> bool { FRENTE.load(Ordering::SeqCst) > 0 }

/// O que houve com cada música que não veio: a tela pergunta por aqui, e a que não existe não é pedida de novo à toa.
static FALHOU: Mutex<Option<HashMap<String, (Instant, Falha)>>> = Mutex::new(None);
pub fn falhou(id: &str) -> Option<Falha> {
    FALHOU.lock().unwrap().as_ref().and_then(|m| m.get(id)).filter(|(t, f)| f.motivo == Motivo::NaoExiste && t.elapsed() < Duration::from_secs(1800)).map(|(_, f)| f.clone())
}
pub fn anota(id: &str, f: &Falha) {
    let mut g = FALHOU.lock().unwrap();
    let m = g.get_or_insert_with(HashMap::new);
    if m.len() > 300 { m.retain(|_, (t, _)| t.elapsed() < Duration::from_secs(1800)); }
    m.insert(id.into(), (Instant::now(), f.clone()));
}
fn perdoa(id: &str) { if let Some(m) = FALHOU.lock().unwrap().as_mut() { m.remove(id); } }

/// O YouTube está pedindo login para mandar o som. Enquanto durar, ninguém insiste sem conta.
struct Recusa { passo: usize, id: String }
static RECUSA: Mutex<Option<Recusa>> = Mutex::new(None);
static VEZ: AtomicU64 = AtomicU64::new(0);
const ESPERAS_MIN: [u64; 4] = [10, 20, 30, 60];

fn e_recusa(m: &str) -> bool { let m = m.to_lowercase(); m.contains(" bot") || m.contains("robô") }
/// Anota a recusa e marca o próximo teste: uma música só, com um cliente só, mesmo que ninguém clique em nada.
/// `conta`: o som já vem pela conta, então basta perguntar de hora em hora.
fn recusou(id: &str, conta: bool) {
    let passo = {
        let mut g = RECUSA.lock().unwrap();
        let ultimo = ESPERAS_MIN.len() - 1;
        let passo = if conta { ultimo } else { g.as_ref().map_or(0, |r| (r.passo + 1).min(ultimo)) };
        *g = Some(Recusa { passo, id: id.into() });
        passo
    };
    anota_som();
    testa_depois(passo);
}
fn testa_depois(passo: usize) {
    let mut espera = Duration::from_secs(ESPERAS_MIN[passo] * 60);
    #[cfg(debug_assertions)] // só na versão de teste: não espera 10 minutos
    if let Some(s) = std::env::var("SONORA_TESTE_ESPERA").ok().and_then(|s| s.parse().ok()) { espera = Duration::from_secs(s); }
    let vez = VEZ.fetch_add(1, Ordering::SeqCst) + 1;
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(espera).await;
            if VEZ.load(Ordering::SeqCst) != vez { return; } // outro teste tomou o lugar deste
            let Some(id) = RECUSA.lock().unwrap().as_ref().map(|r| r.id.clone()) else { return };
            if id.is_empty() { continue; } // ninguém pediu música desde que o app abriu
            match from_client(&id, "VISIONOS", true, false).await {
                Ok(s) => { crate::diz!("o YouTube voltou a mandar o som sem conta"); return voltou(&id, s) }
                Err(m) if e_recusa(&m) => return recusou(&id, crate::motor::com_conta().await),
                Err(m) => { crate::diz!("teste sem conta {id}: {m}"); espera = Duration::from_secs(600); } // rede ou só esta música: não conclui nada
            }
        }
    });
}
fn guarda(id: &str, s: Source) { SRC.lock().unwrap().get_or_insert_with(HashMap::new).insert(id.into(), s); }
fn voltou(id: &str, s: Source) { guarda(id, s); *RECUSA.lock().unwrap() = None; anota_som(); }

/// O que se aprendeu sobre o som vale por um dia: ao abrir de novo, a primeira música já vai pelo caminho certo.
fn anota_som() {
    let agora = crate::store::now_ms();
    let v = json!({ "recusou": RECUSA.lock().unwrap().as_ref().map(|_| agora), "sem256": NO_256.lock().unwrap().filter(|t| *t > Instant::now() + Duration::from_secs(3600)).map(|_| agora) });
    let dir = crate::motor_versao::raiz();
    if std::fs::create_dir_all(dir).is_ok() { crate::store::write_json(&dir.join("som.json"), &v, false); }
}
pub fn lembra() {
    let v = crate::store::read_json(&crate::motor_versao::raiz().join("som.json"), Value::Null);
    let falta = |k: &str| v[k].as_i64().map(|t| 24 * 3600_000 - (crate::store::now_ms() - t)).filter(|d| (1..=24 * 3600_000).contains(d));
    if falta("recusou").is_some() { *RECUSA.lock().unwrap() = Some(Recusa { passo: ESPERAS_MIN.len() - 1, id: String::new() }); }
    if let Some(d) = falta("sem256") { *NO_256.lock().unwrap() = Some(Instant::now() + Duration::from_millis(d as u64)); }
}
/// Ao abrir: se a recusa de antes ainda vale, marca o próximo teste sem conta.
pub fn vigia() { if RECUSA.lock().unwrap().is_some() { testa_depois(ESPERAS_MIN.len() - 1); } }

/// O YouTube está recusando o som sem conta?
pub fn fora() -> bool {
    // só na versão de teste: "1" recusa sempre; um arquivo recusa enquanto ele existir
    #[cfg(debug_assertions)]
    if std::env::var("SONORA_TESTE_RECUSA").is_ok_and(|f| f == "1" || Path::new(&f).exists()) { return true; }
    RECUSA.lock().unwrap().is_some()
}
/// Está recusando? Se estiver, o próximo teste usa a música que a pessoa quer ouvir agora.
pub fn recusando(id: &str) -> bool {
    if let Some(r) = RECUSA.lock().unwrap().as_mut() { r.id = id.into(); }
    fora()
}
/// O que a tela precisa saber quando falta som: se nenhuma música nova vem agora, e o que houve com esta.
pub async fn estado(id: &str) -> Value {
    let geral = if fora() { crate::motor::parado().await } else { None };
    let desta = FALHOU.lock().unwrap().as_ref().and_then(|m| m.get(id)).filter(|(t, _)| t.elapsed() < Duration::from_secs(600)).map(|(_, f)| f.clone());
    let recusando = geral.is_some();
    let f = desta.or(geral);
    json!({ "recusando": recusando, "motivo": f.as_ref().map(|f| f.motivo.nome()), "texto": f.map(|f| f.texto) })
}
pub fn pronta(id: &str) -> bool { ready(id).is_some() }
/// O som que a pessoa está esperando agora. Quanto ela esperou vai para o registro.
pub async fn esperando(id: &str) -> Result<Source, Falha> {
    let (_f, t) = (Frente::nova(), Instant::now());
    let r = audio_source(id).await;
    if t.elapsed() > Duration::from_millis(50) || r.is_err() { crate::diz!("clique {id}: {} em {:.1} s", if r.is_ok() { "som" } else { "sem som" }, t.elapsed().as_secs_f64()); } else { crate::diz!("clique {id}: na hora"); }
    r
}
pub async fn audio_source(id: &str) -> Result<Source, Falha> {
    if let Some(s) = ready(id) { return Ok(s); }
    if let Some(f) = falhou(id) { return Err(f); }
    let lock = BUSY.lock().unwrap().get_or_insert_with(HashMap::new).entry(id.to_string()).or_default().clone();
    let r = {
        let _g = lock.lock().await;
        match (ready(id), falhou(id)) { (Some(s), _) => Ok(s), (_, Some(f)) => Err(f), _ => find_audio(id).await }
    };
    if let Some(m) = BUSY.lock().unwrap().as_mut() { m.remove(id); }
    match r {
        Ok(s) => { perdoa(id); guarda(id, s.clone()); Ok(s) }
        Err(f) => { crate::diz!("sem som {id}: {} ({})", f.motivo.nome(), f.texto); anota(id, &f); Err(f) }
    }
}
/// "Tentar de novo" apertado pela pessoa. Se a conta está em pausa, vale no máximo uma vez por minuto.
pub async fn tentar(id: &str) -> Result<(), Falha> {
    static ULTIMA: Mutex<Option<Instant>> = Mutex::new(None);
    perdoa(id);
    if fora() && crate::motor::parado().await.is_some_and(|f| f.motivo == Motivo::Recusa) {
        let mut u = ULTIMA.lock().unwrap();
        if u.is_some_and(|t| t.elapsed() < Duration::from_secs(60)) { return Err(Falha::nova(Motivo::Recusa, "Ainda não. Espere um minuto para tentar de novo.")); }
        *u = Some(Instant::now());
        crate::motor::solta();
    }
    let _f = Frente::nova();
    audio_source(id).await.map(|_| ())
}
/// O motivo, quando a resposta veio do ajudante (em português) e não do motor.
fn motivo_de(m: &str) -> Falha {
    let l = m.to_lowercase();
    let tem = |x: &[&str]| x.iter().any(|k| l.contains(k));
    if e_recusa(m) { return Falha::nova(Motivo::SemConta, "O YouTube está pedindo login para mandar o som."); }
    if tem(&["helper", "fetch", "econn", "enotfound", "eai_again", "timeout", "socket", "timed out"]) { return Falha::nova(Motivo::Rede, "Sem resposta do YouTube. Pode ser a internet."); }
    if tem(&["indispon", "unavailable", "não está disponível", "privad", "private", "removid", "não existe"]) { return Falha::nova(Motivo::NaoExiste, "Essa não existe mais no YouTube"); }
    Falha::nova(Motivo::Programa, "O YouTube não mandou o som desta música.")
}
async fn find_audio(id: &str) -> Result<Source, Falha> {
    let bad = { let mut l = SUSPECT.lock().unwrap(); let n = l.len(); l.retain(|x| x != id); l.len() != n };
    let conta = crate::motor::com_conta().await;
    // conta com Premium: 256 kbps. Com a conta em pausa ou sem login, nem pergunta.
    let try_hq = conta && NO_256.lock().unwrap().map_or(true, |t| t < Instant::now()) && crate::motor::parado().await.is_none_or(|f| f.motivo == Motivo::Programa);
    if try_hq {
        match from_client(id, "YTMUSIC", true, true).await { Ok(s) => { crate::diz!("som 256 {id}: {} {} kbps", s.codec, s.bitrate); return Ok(s) } Err(m) => {
            crate::diz!("256 kbps: {m}");
            // conta fora do ar: não insiste a cada música
            let mut g = NO_256.lock().unwrap();
            if g.map_or(true, |t| t < Instant::now()) { *g = Some(Instant::now() + Duration::from_secs(600)); }
        } }
    }
    // Igual às versões 4.0 a 5.0: sem conta, VISIONOS primeiro (entrega a música inteira, em Opus). Só enquanto o YouTube não recusa.
    let mut por: Option<Falha> = None; // o motivo do 1º caminho é o que vale mostrar
    let recusava = recusando(id);
    if !recusava {
        let mut robo = 0;
        for c in ["VISIONOS", "ANDROID_VR", "TV_SIMPLY"] {
            match from_client(id, c, bad || c != "VISIONOS", false).await {
                Ok(s) => { crate::diz!("som {c} {id}: {} {} kbps, sem conta", s.codec, s.bitrate); return Ok(s) }
                Err(m) => {
                    crate::diz!("som {c}: {m}");
                    if e_recusa(&m) { robo += 1; }
                    por.get_or_insert_with(|| motivo_de(&m));
                }
            }
            if robo >= if conta { 1 } else { 2 } { break; }
        }
        // pediu login: nas próximas músicas nem pergunta sem conta, e testa de novo mais tarde
        if robo > 0 { recusou(id, conta); }
    }
    // O som vem pela conta da pessoa. Se ela for recusada, para aqui: não existe outro disfarce.
    match crate::motor::som(id).await {
        Ok(s) => return Ok(s),
        Err(f) if f.motivo != Motivo::SemConta => return Err(f),
        Err(f) => {
            // quem entrou pelo código, sem a janela
            match from_client(id, "TV", true, false).await { Ok(s) => return Ok(s), Err(m) => crate::diz!("som TV: {m}") }
            if fora() { return Err(f); }
            // o YouTube voltou a mandar no meio desta busca: o teste já pode ter trazido o som, senão começa de novo
            if recusava { return match ready(id) { Some(s) => Ok(s), None => Box::pin(find_audio(id)).await }; }
        }
    }
    // sem conta e sem recusa: o IOS só entra se o arquivo vier inteiro
    match from_client(id, "IOS", true, false).await { Ok(s) => return Ok(s), Err(m) => { crate::diz!("som IOS: {m}"); por.get_or_insert_with(|| motivo_de(&m)); } }
    // Não tem outro caminho que entregue a música inteira: avisa logo, em vez de deixar a pessoa esperando.
    Err(por.unwrap_or_else(|| Falha::nova(Motivo::Programa, "O YouTube não mandou o som desta música.")))
}

#[cfg(test)]
mod som {
    use super::*;
    #[test]
    fn escolhe_o_melhor() {
        let f = |itag: u32, mime: &str, kbps: u64| json!({ "itag": itag, "mime": mime, "bitrate": kbps * 1000, "url": "u" });
        let (aac, opus, hq) = (f(140, "audio/mp4; codecs=\"mp4a.40.2\"", 129), f(251, "audio/webm; codecs=\"opus\"", 118), f(141, "audio/mp4; codecs=\"mp4a.40.2\"", 256));
        assert_eq!(best_audio(&[aac.clone(), opus.clone()]).unwrap()["itag"], 251);
        assert_eq!(best_audio(&[opus.clone(), hq]).unwrap()["itag"], 141);
        let (mut drc, mut dub) = (f(251, "audio/webm; codecs=\"opus\"", 160), f(251, "audio/webm; codecs=\"opus\"", 170));
        drc["drc"] = json!(true); dub["dub"] = json!(true);
        assert_eq!(best_audio(&[drc, dub, aac]).unwrap()["itag"], 140);
        assert!(best_audio(&[]).is_none());
    }
    #[test]
    fn reconhece_recusa() {
        assert!(e_recusa("Faça login para confirmar que você não é um bot"));
        assert!(!e_recusa("Faixa indisponível") && !e_recusa("O YouTube não liberou o arquivo (IOS)"));
    }
    #[test]
    fn motivo_do_ajudante() {
        let m = |x: &str| motivo_de(x).motivo;
        assert_eq!(m("Faça login para confirmar que você não é um bot"), Motivo::SemConta);
        assert_eq!(m("helper indisponível: connection refused"), Motivo::Rede);
        assert_eq!(m("Faixa indisponível"), Motivo::NaoExiste);
        assert_eq!(m("This video is unavailable"), Motivo::NaoExiste);
        assert_eq!(m("O YouTube não liberou o arquivo (IOS)"), Motivo::Programa);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn destaque_da_busca() {
        let (songs, arts) = (vec![json!({ "title": "Billie Jean" })], vec![json!({ "title": "Michael Jackson" })]);
        assert_eq!(best("michael  jackson", &songs, &arts).unwrap()["title"], "Michael Jackson");
        assert_eq!(best("billie", &songs, &arts).unwrap()["title"], "Billie Jean");
        assert_eq!(best("jackson", &songs, &arts).unwrap()["title"], "Michael Jackson");
        assert_eq!(best("outra coisa", &songs, &arts).unwrap()["title"], "Billie Jean");
        assert!(best("x", &[], &[]).is_none());
    }
}
