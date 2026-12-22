// Busca de playlists: oficiais e da comunidade no YouTube Music, YouTube comum e Spotify (páginas públicas).
use crate::api::{ApiErr, R};
use crate::more;
use crate::store::*;
use crate::yt;
use axum::{
    extract::{Path as P, Query, State as St},
    Json,
};
use base64::Engine;
use futures::StreamExt;
use rustypipe::model::{paginator::Paginator, MusicPlaylistItem, PlaylistItem};
use rustypipe::param::search_filter::{ItemType, SearchFilter};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex, OnceLock},
    time::Duration,
};

type S = St<Arc<State>>;
type Q = Query<HashMap<String, String>>;

// ---------- páginas guardadas para o "Mostrar mais" ----------
#[derive(Clone)]
enum Page {
    Music(Paginator<MusicPlaylistItem>),
    Video(Paginator<PlaylistItem>),
}
static PAGES: Mutex<Option<HashMap<String, Page>>> = Mutex::new(None);

fn keep(p: Page) -> Value {
    let more = match &p {
        Page::Music(x) => x.ctoken.is_some(),
        Page::Video(x) => x.ctoken.is_some(),
    };
    if !more { return Value::Null; }
    let id = rand_hex(12);
    let mut g = PAGES.lock().unwrap();
    let m = g.get_or_insert_with(HashMap::new);
    if m.len() > 200 { m.clear(); }
    m.insert(id.clone(), p);
    json!(id)
}
fn e<E: std::fmt::Display>(x: E) -> String {
    x.to_string()
}
fn sub(owner: Option<&str>, n: Option<u64>) -> String {
    let n = n.filter(|n| *n > 0).map(|n| format!("{n} músicas"));
    [owner.filter(|o| !o.is_empty()).map(str::to_string), n].into_iter().flatten().collect::<Vec<_>>().join(" · ")
}
fn from_music(v: &[MusicPlaylistItem]) -> Vec<Value> {
    v.iter().filter(|p| !p.is_podcast).map(|p| {
        let mut j = yt::playlist_item(p);
        j["subtitle"] = json!(sub(p.channel.as_ref().map(|c| c.name.as_str()), p.track_count));
        j
    }).collect()
}
fn from_video(v: &[PlaylistItem]) -> Vec<Value> {
    v.iter().filter(|p| p.video_count.unwrap_or(2) > 1).map(|p| json!({
        "kind": "playlist", "id": p.id, "title": p.name, "artists": [], "thumb": yt::thumb(&p.thumbnail, 544),
        "subtitle": sub(p.channel.as_ref().map(|c| c.name.as_str()), p.video_count),
    })).collect()
}

pub async fn search(St(st): S, Query(q): Q) -> R {
    let text = q.get("q").map(|x| x.trim().to_string()).unwrap_or_default();
    let src = q.get("src").cloned().unwrap_or_default();
    let next = q.get("next").cloned().unwrap_or_default();
    if text.is_empty() && next.is_empty() { return Err(ApiErr("Escreva algo para buscar.".into())); }
    let key = format!("pl:{src}:{next}:{}", text.to_lowercase());
    let ttl = if src == "spotify" { 21600 } else { 900 };
    yt::cached(&key, ttl, fetch(st, src, text, next)).await.map(Json).map_err(ApiErr)
}
async fn fetch(st: Arc<State>, src: String, text: String, next: String) -> Result<Value, String> {
    if src == "spotify" { return Ok(json!({ "items": spotify_search(&st, &text).await, "next": null })); }
    let rp = yt::init(&st.root).await?;
    let qy = rp.query();
    // continuação: pega a página guardada e pede a seguinte
    let saved = PAGES.lock().unwrap().as_ref().and_then(|m| m.get(&next).cloned());
    if !next.is_empty() && saved.is_none() { return Err("Essa busca ficou velha. Busque de novo.".into()); }
    let page = match (saved, src.as_str()) {
        (Some(Page::Music(p)), _) => Page::Music(p.next(&qy).await.map_err(e)?.unwrap_or_default()),
        (Some(Page::Video(p)), _) => Page::Video(p.next(&qy).await.map_err(e)?.unwrap_or_default()),
        (_, "youtube") => Page::Video(qy.search_filter::<PlaylistItem, _>(&text, &SearchFilter::new().item_type(ItemType::Playlist)).await.map_err(e)?.items),
        (_, s) => Page::Music(qy.music_search_playlists(&text, s == "comunidade").await.map_err(e)?.items),
    };
    // já traz duas páginas por vez; se a segunda falhar, fica com a primeira
    let page = match page {
        Page::Music(mut p) => { let _ = p.extend(&qy).await; Page::Music(p) }
        Page::Video(mut p) => { let _ = p.extend(&qy).await; Page::Video(p) }
    };
    let items = match &page { Page::Music(p) => from_music(&p.items), Page::Video(p) => from_video(&p.items) };
    let mut seen = HashSet::new();
    let items: Vec<Value> = items.into_iter().filter(|i| seen.insert(s(i, "id"))).collect();
    Ok(json!({ "items": items, "next": keep(page) }))
}

// ---------- Spotify ----------
// A busca oficial do Spotify pede dono com Premium. Aqui: tabela pública (Wikidata, CC0) artista -> endereço,
// e a página pública do artista, que mostra as playlists dele e as em que ele aparece.
fn table() -> &'static HashMap<String, &'static str> {
    static T: OnceLock<HashMap<String, &'static str>> = OnceLock::new();
    T.get_or_init(|| {
        let mut m = HashMap::new();
        for l in include_str!("spotify_artists.tsv").lines() {
            if let Some((id, n)) = l.split_once('\t') { m.entry(plain(n)).or_insert(id); }
        }
        m
    })
}
fn plain(x: &str) -> String {
    more::norm(x).chars().map(|c| if c.is_alphanumeric() { c } else { ' ' }).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")
}
fn http() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| reqwest::Client::builder().timeout(Duration::from_secs(12)).user_agent("Mozilla/5.0").build().unwrap())
}
fn page_state(html: &str) -> Option<Value> {
    let a = html.split_once("id=\"initialState\"")?.1;
    let b = a.split_once('>')?.1.split_once('<')?.0;
    serde_json::from_slice(&base64::engine::general_purpose::STANDARD.decode(b.trim()).ok()?).ok()
}
/// Todas as playlists citadas na página, sem repetir.
fn playlists_in(v: &Value, seen: &mut HashSet<String>, out: &mut Vec<Value>) {
    match v {
        Value::Object(o) => {
            if let Some(id) = o.get("uri").and_then(|u| u.as_str()).and_then(|u| u.strip_prefix("spotify:playlist:")) {
                let name = s(v, "name");
                if !name.is_empty() && seen.insert(id.to_string()) {
                    let img = v["images"]["items"][0]["sources"][0]["url"].as_str().unwrap_or("");
                    let owner = v["ownerV2"]["data"]["name"].as_str().unwrap_or("");
                    let by = if owner.is_empty() { "Spotify".to_string() } else { format!("Spotify · {owner}") };
                    out.push(json!({ "kind": "spotify", "id": id, "title": name, "artists": [], "thumb": img, "subtitle": by }));
                }
            }
            for x in o.values() { playlists_in(x, seen, out); }
        }
        Value::Array(a) => for x in a { playlists_in(x, seen, out); },
        _ => {}
    }
}
async fn page_playlists(path: &str) -> Result<Vec<Value>, String> {
    let v = yt::cached(&format!("sp:{path}"), 21600, async {
        let r = http().get(format!("https://open.spotify.com/{path}")).send().await.map_err(|_| "Sem resposta do Spotify.".to_string())?;
        if !r.status().is_success() { return Err(format!("O Spotify não abriu essa página ({}).", r.status().as_u16())); }
        let st = page_state(&r.text().await.map_err(e)?).ok_or("Não entendi a página do Spotify.")?;
        let (mut seen, mut out) = (HashSet::new(), vec![]);
        playlists_in(&st, &mut seen, &mut out);
        Ok(Value::Array(out))
    }).await?;
    Ok(v.as_array().cloned().unwrap_or_default())
}
async fn spotify_search(st: &State, text: &str) -> Vec<Value> {
    // artistas: o próprio texto e quem o YouTube Music mostra para ele
    let mut names = vec![text.to_string()];
    let (ka, kb) = (format!("s:artist:{}", text.to_lowercase()), format!("s:song:{}", text.to_lowercase()));
    let (a, b) = tokio::join!(
        yt::cached(&ka, 600, yt::search(&st.root, text, "artist")),
        yt::cached(&kb, 600, yt::search(&st.root, text, "song"))
    );
    let list = |r: Result<Value, String>| r.ok().and_then(|v| v["sections"][0]["items"].as_array().cloned()).unwrap_or_default();
    names.extend(list(a).iter().take(3).map(|i| s(i, "title")));
    let songs = list(b);
    names.extend(songs.iter().flat_map(|i| i["artists"].as_array().cloned().unwrap_or_default()).map(|x| s(&x, "name")));
    let mut seen = HashSet::new();
    let ids: Vec<String> = names.iter().filter_map(|n| table().get(&plain(n)).copied()).filter(|i| seen.insert(*i)).take(6).map(String::from).collect();
    let pages: Vec<Vec<Value>> = futures::stream::iter(ids).map(|id| async move { page_playlists(&format!("artist/{id}")).await.unwrap_or_default() }).buffered(3).collect().await;
    let words = plain(text);
    let mut seen = HashSet::new();
    let mut out: Vec<Value> = pages.into_iter().flatten().filter(|p| seen.insert(s(p, "id"))).collect();
    out.sort_by_key(|p| !plain(&s(p, "title")).contains(&words)); // quem tem o texto no nome vem antes
    out
}
/// Link colado na busca: diz o que abrir.
fn link(url: &str) -> Option<(String, String)> {
    let u = url.trim();
    let path = match u.strip_prefix("spotify:") { Some(r) => r.replace(':', "/"), None => u.split_once("open.spotify.com/")?.1.to_string() };
    let parts: Vec<&str> = path.split(['?', '#']).next()?.split('/').collect();
    let i = parts.iter().position(|p| ["playlist", "album", "track", "artist", "user"].contains(p))?;
    let id = *parts.get(i + 1)?;
    let ok = if parts[i] == "user" { !id.is_empty() && id.len() < 80 && id.chars().all(|c| c.is_ascii_alphanumeric() || "-_.%".contains(c)) } else { id.len() == 22 && id.chars().all(|c| c.is_ascii_alphanumeric()) };
    ok.then(|| (parts[i].to_string(), id.to_string()))
}
pub async fn spotify_resolve(Query(q): Q) -> R {
    let (kind, id) = link(q.get("url").map(String::as_str).unwrap_or("")).ok_or_else(|| ApiErr("Não reconheci esse link do Spotify.".into()))?;
    if kind == "user" || kind == "artist" {
        let items = page_playlists(&format!("{kind}/{id}")).await.map_err(ApiErr)?;
        return Ok(Json(json!({ "kind": kind, "items": items })));
    }
    Ok(Json(json!({ "kind": kind, "id": id })))
}
/// Abre uma playlist, álbum ou música: id puro é playlist; "album-ID" e "track-ID" são os outros.
pub async fn spotify_open(P(id): P<String>) -> R {
    let (kind, id) = id.split_once('-').map(|(k, i)| (k.to_string(), i.to_string())).unwrap_or(("playlist".into(), id.clone()));
    let (kind, id) = link(&format!("spotify:{kind}:{id}")).filter(|(k, _)| ["playlist", "album", "track"].contains(&k.as_str())).ok_or_else(|| ApiErr("Playlist do Spotify inválida.".into()))?;
    yt::cached(&format!("spo:{kind}:{id}"), 1800, async { more::spotify_fetch(http(), &kind, &id).await }).await.map(Json).map_err(ApiErr)
}
/// Acha no YouTube Music a música de uma linha do Spotify.
pub async fn spotify_find(St(st): S, Json(b): Json<Value>) -> R {
    Ok(Json(more::find_track(&st, &b).await.unwrap_or(Value::Null)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn links() {
        let id = "37i9dQZF1DXcBWIGoYBM5M";
        assert_eq!(link(&format!("https://open.spotify.com/intl-pt/playlist/{id}?si=1")), Some(("playlist".into(), id.into())));
        assert_eq!(link("https://open.spotify.com/user/spotify"), Some(("user".into(), "spotify".into())));
        assert_eq!(link("https://open.spotify.com/artist/../../x"), None);
        assert_eq!(link("https://exemplo.com/user/x"), None);
    }
    #[test]
    fn pagina_publica() {
        let j = r#"{"a":[{"data":{"uri":"spotify:playlist:abc","name":"Pagode","images":{"items":[{"sources":[{"url":"u"}]}]}}},{"uri":"spotify:playlist:abc","name":"Pagode"},{"uri":"spotify:track:x","name":"n"}]}"#;
        let h = format!("<script id=\"initialState\" type=\"text/plain\">{}</script>", base64::engine::general_purpose::STANDARD.encode(j));
        let (mut seen, mut out) = (HashSet::new(), vec![]);
        playlists_in(&page_state(&h).unwrap(), &mut seen, &mut out);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0]["thumb"], "u");
        assert!(page_state("<html>").is_none());
    }
    #[test]
    fn tabela_de_artistas() {
        assert!(table().len() > 5000);
        assert!(table().contains_key(&plain("Grupo Revelação")));
        assert!(table().values().all(|v| v.len() == 22));
    }
}
