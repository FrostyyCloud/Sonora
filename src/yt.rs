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
async fn opens(url: &str, size: u64) -> bool {
    let at = size * 9 / 10; // os cortados entregam só o primeiro minuto
    match crate::net::http().get(url).header("User-Agent", UA).header("Range", format!("bytes={at}-{}", at + 1023)).timeout(Duration::from_secs(10)).send().await {
        Ok(r) => r.status().is_success(),
        Err(_) => false,
    }
}
const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";

/// Pede a lista de arquivos ao helper e devolve o melhor. `hq`: só serve se for o de 256 kbps do Premium.
async fn from_client(id: &str, client: &str, test: bool, hq: bool) -> Result<Source, String> {
    let j = crate::helper::get(&format!("/formats/{id}?client={client}")).await?;
    let list = j["formats"].as_array().cloned().unwrap_or_default();
    let f = best_audio(&list).ok_or("Nenhum formato de áudio disponível")?;
    let (url, itag, size) = (f["url"].as_str().unwrap_or("").to_string(), f["itag"].as_u64().unwrap_or(0) as u32, f["size"].as_u64().unwrap_or(0));
    if hq && ![141, 774].contains(&itag) {
        *NO_256.lock().unwrap() = Some(Instant::now() + Duration::from_secs(3600));
        return Err("Conta sem o som de 256 kbps".into());
    }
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

/// O YouTube está pedindo login para provar que não é robô. Enquanto durar, ninguém insiste.
struct Recusa { ate: Instant, passo: usize, testando: bool }
static RECUSA: Mutex<Option<Recusa>> = Mutex::new(None);
const ESPERAS_MIN: [u64; 4] = [10, 20, 30, 30];
const AVISO: &str = "O YouTube pediu login para confirmar que você não é um bot";

fn e_recusa(m: &str) -> bool { let m = m.to_lowercase(); m.contains(" bot") || m.contains("robô") }
fn recusou() {
    let mut g = RECUSA.lock().unwrap();
    let passo = g.as_ref().map_or(0, |r| (r.passo + 1).min(ESPERAS_MIN.len() - 1));
    *g = Some(Recusa { ate: Instant::now() + Duration::from_secs(ESPERAS_MIN[passo] * 60), passo, testando: false });
}
/// Está recusando? Passado o prazo continua valendo "sim" para quem clicou,
/// e UM teste, com um cliente só, roda por trás com a música atual.
pub fn recusando(id: &str) -> bool {
    #[cfg(debug_assertions)]
    if std::env::var("SONORA_TESTE_RECUSA").is_ok() { return true; } // só na versão de teste
    let mut g = RECUSA.lock().unwrap();
    let Some(r) = g.as_mut() else { return false };
    if Instant::now() >= r.ate && !r.testando {
        r.testando = true;
        let id = id.to_string();
        tokio::spawn(async move {
            match from_client(&id, "VISIONOS", true, false).await {
                Ok(s) => { SRC.lock().unwrap().get_or_insert_with(HashMap::new).insert(id, s); *RECUSA.lock().unwrap() = None; }
                Err(m) if e_recusa(&m) => recusou(),
                Err(_) => if let Some(r) = RECUSA.lock().unwrap().as_mut() { r.testando = false; r.ate = Instant::now() + Duration::from_secs(120); }, // rede ou só esta música: não conclui nada
            }
        });
    }
    true
}
pub async fn audio_source(root: &Path, id: &str) -> Result<Source, String> {
    if let Some(s) = ready(id) { return Ok(s); }
    let lock = BUSY.lock().unwrap().get_or_insert_with(HashMap::new).entry(id.to_string()).or_default().clone();
    let r = {
        let _g = lock.lock().await;
        match ready(id) { Some(s) => Ok(s), None => find_audio(root, id).await }
    };
    if let Some(m) = BUSY.lock().unwrap().as_mut() { m.remove(id); }
    let s = r?;
    SRC.lock().unwrap().get_or_insert_with(HashMap::new).insert(id.to_string(), s.clone());
    Ok(s)
}
/// "Tentar de novo" apertado pela pessoa: um pedido só, e no máximo um por minuto.
pub async fn tentar(id: &str) -> Result<(), String> {
    static ULTIMA: Mutex<Option<Instant>> = Mutex::new(None);
    if RECUSA.lock().unwrap().is_none() { return Ok(()); }
    {
        let mut u = ULTIMA.lock().unwrap();
        if u.is_some_and(|t| t.elapsed() < Duration::from_secs(60)) { return Err("Ainda não. Espere um minuto para tentar de novo.".into()); }
        *u = Some(Instant::now());
    }
    match from_client(id, "VISIONOS", true, false).await {
        Ok(s) => { SRC.lock().unwrap().get_or_insert_with(HashMap::new).insert(id.into(), s); *RECUSA.lock().unwrap() = None; Ok(()) }
        Err(m) => { if e_recusa(&m) { recusou(); } Err("O YouTube ainda está recusando.".into()) }
    }
}
async fn find_audio(root: &Path, id: &str) -> Result<Source, String> {
    let bad = { let mut l = SUSPECT.lock().unwrap(); let n = l.len(); l.retain(|x| x != id); l.len() != n };
    let mut why: Option<String> = None; // o motivo do 1º caminho é o que vale mostrar
    // conta com Premium: 256 kbps
    let try_hq = NO_256.lock().unwrap().map_or(true, |t| t < Instant::now());
    if try_hq {
        match from_client(id, "YTMUSIC", true, true).await { Ok(s) => return Ok(s), Err(m) => {
            eprintln!("256 kbps: {m}");
            // conta fora do ar ou recusada: não insiste a cada música
            let mut g = NO_256.lock().unwrap();
            if g.map_or(true, |t| t < Instant::now()) { *g = Some(Instant::now() + Duration::from_secs(600)); }
        } }
    }
    // Igual às versões 4.0 a 5.0: sem conta, VISIONOS primeiro (entrega a música inteira, em Opus).
    if !recusando(id) {
        let mut robo = 0;
        for c in ["VISIONOS", "ANDROID_VR", "TV_SIMPLY"] {
            match from_client(id, c, bad || c != "VISIONOS", false).await {
                Ok(s) => return Ok(s),
                Err(m) => {
                    eprintln!("som {c}: {m}");
                    if e_recusa(&m) { robo += 1; }
                    why.get_or_insert(m);
                }
            }
            // dois avisos de robô: nas próximas músicas nem pergunta, e tenta estes de novo mais tarde
            if robo >= 2 { recusou(); break; }
        }
    }
    // Recusado: devolve na hora, e a tela toca pelo player oficial. O AAC do IOS vem cortado perto de 1 minuto, então não serve.
    if RECUSA.lock().unwrap().is_some() { return Err(AVISO.into()); }
    // o IOS só entra se o arquivo vier inteiro
    match from_client(id, "IOS", true, false).await { Ok(s) => return Ok(s), Err(m) => { eprintln!("som IOS: {m}"); why.get_or_insert(m); } }
    // músicas que pedem login
    for c in ["YTMUSIC", "TV"] {
        match from_client(id, c, true, false).await { Ok(s) => return Ok(s), Err(m) => eprintln!("som {c}: {m}") }
    }
    let rp = init(root).await?;
    let p = rp.query().player_from_clients(id, &[ClientType::Desktop, ClientType::DesktopMusic, ClientType::Mobile, ClientType::Tv, ClientType::Ios]).await.map_err(|x| why.unwrap_or_else(|| e(x)))?;
    let a = p.audio_streams.iter().max_by_key(|a| a.bitrate).ok_or("Nenhum formato de áudio disponível")?;
    Ok(Source {
        rate: 0, url: a.url.clone(), mime: a.mime.clone(), codec: format!("{:?}", a.codec), bitrate: a.average_bitrate.max(a.bitrate) / 1000,
        itag: a.itag, size: a.size, loudness_db: a.loudness_db, channels: a.channels.unwrap_or(2), ua: rp.query().user_agent(p.client_type).to_string(),
        expires: Instant::now() + Duration::from_secs(p.expires_in_seconds.max(120) as u64),
    })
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
        assert!(e_recusa("Faça login para confirmar que você não é um bot") && e_recusa(AVISO));
        assert!(!e_recusa("Faixa indisponível") && !e_recusa("O YouTube não liberou o arquivo (IOS)"));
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
