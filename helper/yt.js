// Camada de acesso ao YouTube Music (via youtubei.js / Innertube).
import vm from 'node:vm';
import { Innertube, Platform, UniversalCache } from 'youtubei.js';
import { loadConfig, state, persist } from './config.js';
import { nodeFetch } from './nodefetch.js';
import { logError } from './logger.js';

// A biblioteca precisa de um avaliador de JS para decifrar as URLs de áudio.
// Rodamos o script do player num contexto isolado do Node (vm), com timeout.
Platform.shim.eval = (data) =>
  vm.runInNewContext(`(function(){${data.output}\n})()`, {}, { timeout: 5000 });

let yt = null;
let creating = null;

export async function getYT() {
  if (yt) return yt;
  if (!creating) {
    creating = (async () => {
      const cfg = loadConfig();
      const opts = { lang: 'pt', location: 'BR', cache: new UniversalCache(false), generate_session_locally: false, fetch: nodeFetch };
      if (cfg.cookie) opts.cookie = cfg.cookie;
      yt = await Innertube.create(opts);
      yt.session.on('update-credentials', ({ credentials }) => { state.creds = credentials; persist(); });
      if (!cfg.cookie && state.creds) { try { await yt.session.signIn(state.creds); } catch (e) { console.error('login Google falhou', e.message); } }
      return yt;
    })().finally(() => { creating = null; });
  }
  return creating;
}

// O login do Google (OAuth) só vale para o cliente TV: nos outros o YouTube responde 400.
// Por isso o áudio usa uma sessão sem login (com cookie, a própria sessão logada serve).
let anon = null;
function getPlayYT() {
  if (loadConfig().cookie || !state.creds) return getYT();
  anon ??= Innertube.create({ lang: 'pt', location: 'BR', cache: new UniversalCache(false), generate_session_locally: false, fetch: nodeFetch })
    .catch((e) => { anon = null; throw e; });
  return anon;
}

/** Recria a sessão (ex.: depois de conectar/desconectar a conta). */
export async function resetYT() {
  yt = null;
  urlCache.clear();
  return getYT();
}

// ---------- normalização dos itens para o front-end ----------

const txt = (v) => (v == null ? '' : typeof v === 'string' ? v : v.toString?.() ?? '');

function bestThumb(node, size = 544) {
  const list =
    node?.thumbnail?.contents ?? node?.thumbnails ?? node?.thumbnail ?? node?.header?.thumbnail?.contents ?? [];
  const arr = Array.isArray(list) ? list : [];
  if (!arr.length) return '';
  const pick = arr[arr.length - 1];
  let url = pick?.url ?? '';
  // Pede uma versão maior da capa ao servidor de imagens do Google.
  url = url.replace(/=w\d+-h\d+/, `=w${size}-h${size}`).replace(/=s\d+/, `=s${size}`);
  return url;
}

function artistsOf(it) {
  const list = it.artists ?? it.authors ?? (it.author ? [it.author] : []);
  return list.filter(Boolean).map((a) => ({ name: a.name ?? txt(a), id: a.channel_id ?? a.id ?? null }));
}

export function normItem(it) {
  if (!it) return null;
  const type = it.item_type ?? (it.type === 'PlaylistPanelVideo' ? 'song' : null);
  const base = {
    id: it.id ?? it.video_id ?? null,
    title: txt(it.title ?? it.name),
    artists: artistsOf(it),
    thumb: bestThumb(it),
    subtitle: txt(it.subtitle),
  };
  switch (type) {
    case 'song':
    case 'video':
    case 'non_music_track':
      return {
        ...base,
        kind: 'song',
        album: it.album ? { name: it.album.name, id: it.album.id } : null,
        duration: it.duration?.seconds ?? 0,
      };
    case 'album':
      return { ...base, kind: 'album', year: it.year ?? '' };
    case 'playlist':
      return { ...base, kind: 'playlist' };
    case 'artist':
    case 'library_artist':
      return { ...base, kind: 'artist' };
    default:
      if (it.type === 'PlaylistPanelVideo')
        return { ...base, kind: 'song', duration: it.duration?.seconds ?? 0, album: it.album ? { name: it.album.name, id: it.album.id } : null };
      return null;
  }
}

const normList = (arr) => (arr ?? []).map(normItem).filter((x) => x && x.id);

function normSections(sections) {
  return (sections ?? [])
    .map((s) => ({
      title: txt(s.header?.title ?? s.title),
      items: normList(s.contents),
    }))
    .filter((s) => s.items.length);
}

// ---------- consultas ----------

export async function search(q, type) {
  const yt = await getYT();
  if (type && type !== 'all') {
    const res = await yt.music.search(q, { type });
    const items = (res.contents ?? []).flatMap((s) => s.contents ?? []);
    return { sections: [{ title: '', items: normList(items) }] };
  }
  const res = await yt.music.search(q);
  const sections = [];
  // O YouTube Music devolve vários blocos soltos; agrupamos por tipo.
  const groups = { song: [], artist: [], album: [], playlist: [] };
  const seen = new Set();
  for (const s of res.contents ?? []) {
    if (s.type === 'MusicCardShelf') {
      const top = normItem({ ...s, item_type: guessCardType(s), id: s.title?.endpoint?.payload?.browseId ?? s.on_tap?.payload?.browseId ?? s.on_tap?.payload?.videoId });
      const items = normList(s.contents);
      items.forEach((i) => seen.add(i.id));
      sections.push({ title: 'Melhor resultado', top, items });
    } else {
      for (const it of normList(s.contents)) {
        if (seen.has(it.id)) continue;
        seen.add(it.id);
        groups[it.kind]?.push(it);
      }
    }
  }
  const labels = { song: 'Músicas', artist: 'Artistas', album: 'Álbuns', playlist: 'Playlists' };
  for (const k of ['song', 'artist', 'album', 'playlist']) {
    if (groups[k].length) sections.push({ title: labels[k], kind: k, items: groups[k] });
  }
  return { sections: sections.filter((s) => s.top || s.items.length) };
}

function guessCardType(card) {
  const id = card.title?.endpoint?.payload?.browseId ?? '';
  if (id.startsWith('UC')) return 'artist';
  if (id.startsWith('MPRE')) return 'album';
  if (id.startsWith('VL')) return 'playlist';
  if (card.on_tap?.payload?.videoId) return 'song';
  return 'artist';
}

export async function suggestions(q) {
  const yt = await getYT();
  const res = await yt.music.getSearchSuggestions(q);
  const out = [];
  for (const sec of res ?? []) for (const c of sec.contents ?? []) {
    const t = txt(c.suggestion ?? c.title);
    if (t) out.push(t);
  }
  return [...new Set(out)].slice(0, 8);
}

export async function home() {
  const yt = await getYT();
  let feed = await yt.music.getHomeFeed();
  const sections = normSections(feed.sections);
  // Carrega mais algumas seções da página inicial, se houver.
  for (let i = 0; i < 2 && feed.has_continuation; i++) {
    try {
      feed = await feed.getContinuation();
      sections.push(...normSections(feed.sections));
    } catch { break; }
  }
  return { sections };
}

export async function album(id) {
  const yt = await getYT();
  const a = await yt.music.getAlbum(id);
  const h = a.header;
  const cover = bestThumb(h, 800);
  const artists = h?.strapline_text_one ? [{ name: txt(h.strapline_text_one), id: h.strapline_text_one?.endpoint?.payload?.browseId ?? null }] : artistsOf(h ?? {});
  const tracks = (a.contents ?? []).map((t) => {
    const n = normItem({ ...t, item_type: 'song' });
    if (!n) return null;
    if (!n.thumb) n.thumb = cover;
    if (!n.artists.length) n.artists = artists;
    n.album = { name: txt(h?.title), id };
    return n;
  }).filter((x) => x && x.id);
  return {
    kind: 'album', id, title: txt(h?.title), subtitle: txt(h?.subtitle), second: txt(h?.second_subtitle),
    description: txt(h?.description?.description ?? h?.description), thumb: cover, artists, tracks,
    playlistId: a.url ?? null,
  };
}

export async function playlist(id) {
  const yt = await getYT();
  let p = await yt.music.getPlaylist(id);
  const h = p.header;
  const items = [...(p.items ?? p.contents ?? [])];
  for (let i = 0; i < 6 && p.has_continuation; i++) {
    try { p = await p.getContinuation(); items.push(...(p.items ?? p.contents ?? [])); } catch { break; }
  }
  return {
    kind: 'playlist', id, title: txt(h?.title), subtitle: txt(h?.subtitle), second: txt(h?.second_subtitle),
    description: txt(h?.description?.description ?? h?.description), thumb: bestThumb(h, 800),
    tracks: normList(items.map((t) => ({ ...t, item_type: t.item_type ?? 'song' }))),
  };
}

export async function artist(id) {
  const yt = await getYT();
  const a = await yt.music.getArtist(id);
  const h = a.header;
  const sections = [];
  for (const s of a.sections ?? []) {
    const items = normList(s.contents);
    if (items.length) sections.push({ title: txt(s.header?.title ?? s.title), items });
  }
  return {
    kind: 'artist', id, title: txt(h?.title), subtitle: txt(h?.subscription_button?.subscriber_count ?? h?.subtitle),
    description: txt(h?.description), thumb: bestThumb(h, 1200), sections,
  };
}

export async function upNext(videoId) {
  const yt = await getYT();
  const panel = await yt.music.getUpNext(videoId, true);
  return normList(panel.contents).filter((t) => t.id !== videoId);
}

export async function lyrics(videoId) {
  const yt = await getYT();
  try {
    const l = await yt.music.getLyrics(videoId);
    if (!l) return null;
    return { text: txt(l.description), source: txt(l.footer) };
  } catch {
    return null;
  }
}

// Letras sincronizadas (linha a linha) do LRCLIB, um banco aberto e gratuito.
// Só o nome da música/artista é enviado — nada da sua conta.
function parseLRC(lrc) {
  const out = [];
  for (const line of String(lrc || '').split(/\r?\n/)) {
    const tags = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (!tags.length) continue;
    const text = line.replace(/\[[^\]]*\]/g, '').trim();
    for (const m of tags) out.push({ t: Number(m[1]) * 60 + Number(m[2]), text });
  }
  return out.sort((a, b) => a.t - b.t);
}

export async function syncedLyrics({ title, artist, album, duration }) {
  if (!title || !artist) return null;
  const headers = { 'User-Agent': 'Sonora/1.0 (player de musica pessoal)' };
  const clean = (s) => String(s).replace(/\s*[([](feat|ft|com|part|with)\.?[^)\]]*[)\]]/gi, '').replace(/\s*-\s*(Remaster|Ao Vivo|Live).*$/i, '').trim();
  try {
    const p = new URLSearchParams({ track_name: clean(title), artist_name: artist.split(',')[0].trim() });
    if (album) p.set('album_name', album);
    if (duration) p.set('duration', Math.round(duration));
    let r = await fetch('https://lrclib.net/api/get?' + p, { headers, signal: AbortSignal.timeout(6000) });
    let hit = r.ok ? await r.json() : null;
    if (!hit?.syncedLyrics) {
      const q = new URLSearchParams({ track_name: clean(title), artist_name: artist.split(',')[0].trim() });
      r = await fetch('https://lrclib.net/api/search?' + q, { headers, signal: AbortSignal.timeout(6000) });
      const list = r.ok ? await r.json() : [];
      hit = list.filter((x) => x.syncedLyrics)
        .sort((a, b) => Math.abs((a.duration || 0) - (duration || 0)) - Math.abs((b.duration || 0) - (duration || 0)))[0];
      if (hit && duration && Math.abs((hit.duration || 0) - duration) > 8) hit = null;
    }
    const lines = parseLRC(hit?.syncedLyrics);
    return lines.length ? lines : null;
  } catch {
    return null;
  }
}

const libTitles = new Map();

/** Abre uma playlist da conta (privada ou não) pelo cliente TV, que aceita o login do Google. */
export async function accountPlaylist(id) {
  const yt = await getYT();
  if (!yt.session.logged_in) throw new Error('Conecte sua conta para abrir esta playlist.');
  const r = await yt.actions.execute('/browse', { browseId: 'VL' + id, client: 'TV' });
  const tiles = [];
  const walk = (o) => { if (!o || typeof o !== 'object') return; if (o.tileRenderer) tiles.push(o.tileRenderer); for (const k in o) walk(o[k]); };
  walk(r.data);
  const dur = (t) => String(t ?? '').split(':').reduce((a, n) => a * 60 + (parseInt(n, 10) || 0), 0);
  const tracks = tiles.map((x) => {
    const vid = x.onSelectCommand?.watchEndpoint?.videoId;
    const m = x.metadata?.tileMetadataRenderer;
    const th = x.header?.tileHeaderRenderer?.thumbnail?.thumbnails ?? [];
    const dtxt = (x.header?.tileHeaderRenderer?.thumbnailOverlays ?? []).map((o) => o.thumbnailOverlayTimeStatusRenderer?.text?.simpleText).find(Boolean);
    const first = m?.lines?.[0]?.lineRenderer?.items?.[0]?.lineItemRenderer?.text?.simpleText ?? '';
    if (!vid) return null;
    return { kind: 'song', id: vid, title: m?.title?.simpleText ?? m?.title?.runs?.map((q) => q.text).join('') ?? '', artists: [{ name: first.replace(/ - Topic$/, ''), id: null }], album: null, thumb: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`, duration: dur(dtxt) };
  }).filter(Boolean);
  const meta = libTitles.get(id);
  return { kind: 'playlist', id, title: meta?.title ?? 'Playlist', subtitle: '', second: `${tracks.length} músicas`, description: '', thumb: meta?.thumb || tracks[0]?.thumb || '', tracks };
}

/** Adiciona ou tira uma música de uma playlist da conta ("LL" é a lista de curtidas). */
export async function editPlaylist(id, videoId, remove) {
  const yt = await getYT();
  if (!yt.session.logged_in) throw new Error('Conecte sua conta para editar playlists do YouTube.');
  const client = loadConfig().cookie ? 'WEB' : 'TV';
  const r = id === 'LL'
    ? await yt.actions.execute(remove ? '/like/removelike' : '/like/like', { target: { videoId }, client })
    : await yt.actions.execute('/browse/edit_playlist', { playlistId: id, actions: [remove ? { action: 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID', removedVideoId: videoId } : { action: 'ACTION_ADD_VIDEO', addedVideoId: videoId }], client });
  const status = r.data?.status;
  if (status && status !== 'STATUS_SUCCEEDED') throw new Error('O YouTube não aceitou a mudança (essa playlist é sua?).');
  return { ok: true };
}

export async function library() {
  const yt = await getYT();
  if (!yt.session.logged_in) return { loggedIn: false, sections: [] };
  const sections = [];
  // lib.contents é uma lista de Grid/MusicShelf; os itens ficam dentro de cada um (.items ou .contents)
  const flat = (blocks) => (blocks ?? []).flatMap((b) => b?.items ?? b?.contents ?? (b?.item_type ? [b] : []));
  try {
    let lib = await yt.music.getLibrary();
    let items = normList(flat(lib.contents));
    if (!items.some((x) => x.kind === 'playlist')) {
      try { const f = await lib.applyFilter('Playlists'); const more = normList(flat(f.contents)); if (more.length) { lib = f; items = more; } } catch {}
    }
    for (let i = 0; i < 5 && lib.has_continuation; i++) {
      try { lib = await lib.getContinuation(); items.push(...normList(flat([lib.contents]))); } catch { break; }
    }
    const seen = new Set();
    items = items.filter((x) => !seen.has(x.id) && seen.add(x.id));
    if (items.length) sections.push({ title: 'Playlists', items });
  } catch (e) {
    // o login do Google (OAuth) costuma dar erro 400 na biblioteca do YouTube Music: usa as playlists do YouTube normal
    try {
      const r = await yt.actions.execute('/browse', { browseId: 'FEplaylist_aggregation', client: 'TV' });
      const tiles = [];
      const walk = (o) => { if (!o || typeof o !== 'object') return; if (o.tileRenderer) tiles.push(o.tileRenderer); for (const k in o) walk(o[k]); };
      walk(r.data);
      const items = tiles.filter((x) => x.contentType === 'TILE_CONTENT_TYPE_PLAYLIST' && x.contentId).map((x) => {
        const m = x.metadata?.tileMetadataRenderer;
        const th = x.header?.tileHeaderRenderer?.thumbnail?.thumbnails ?? [];
        const cnt = (x.header?.tileHeaderRenderer?.thumbnailOverlays ?? []).map((o) => o.thumbnailOverlayTimeStatusRenderer?.text).find(Boolean);
        const cntText = cnt?.runs ? cnt.runs.map((q) => q.text).join('') : cnt?.simpleText ?? '';
        return { kind: 'playlist', id: x.contentId, title: m?.title?.simpleText ?? m?.title?.runs?.map((q) => q.text).join('') ?? '', artists: [], subtitle: cntText, thumb: th[th.length - 1]?.url ?? '' };
      }).filter((x) => x.title && x.id !== 'YS');
      for (const x of items) libTitles.set(x.id, x);      sections.push({ title: items.length ? 'Playlists' : 'Você ainda não tem playlists nessa conta.', items });
    } catch (e2) {
      sections.push({ title: 'Não foi possível carregar a biblioteca: ' + e.message + ' / ' + e2.message, items: [] });
    }
  }
  return { loggedIn: true, sections };
}

export async function accountInfo() {
  const yt = await getYT();
  if (!yt.session.logged_in) return { loggedIn: false };
  try {
    const info = await yt.account.getInfo();
    const c = info.contents?.contents?.[0] ?? info.contents;
    return { loggedIn: true, name: txt(c?.account_name), photo: c?.account_photo?.[0]?.url ?? '' };
  } catch {
    return { loggedIn: true, name: 'Conta conectada' };
  }
}

/** Entende links do YouTube / YouTube Music e diz para onde ir no app. */
export async function resolveLink(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { return null; }
  if (!/(^|\.)youtube\.com$|(^|\.)youtu\.be$/.test(u.hostname)) return null;
  const list = u.searchParams.get('list');
  const v = u.hostname.endsWith('youtu.be') ? u.pathname.slice(1) : u.searchParams.get('v');
  const browse = u.pathname.match(/^\/browse\/([\w-]+)/)?.[1];
  const channel = u.pathname.match(/^\/channel\/(UC[\w-]+)/)?.[1];
  if (channel) return { kind: 'artist', id: channel };
  if (browse?.startsWith('MPRE')) return { kind: 'album', id: browse };
  if (browse?.startsWith('UC')) return { kind: 'artist', id: browse };
  if (browse?.startsWith('VL')) return { kind: 'playlist', id: browse.slice(2) };
  if (list && !list.startsWith('RD')) {
    // Álbuns também aparecem como playlist "OLAK5uy_..."; abrimos como playlist.
    return { kind: 'playlist', id: list };
  }
  if (v) {
    const yt = await getYT();
    const info = await yt.getBasicInfo(v, { client: 'VISIONOS' }).catch(() => null);
    const b = info?.basic_info;
    return {
      kind: 'song',
      track: { kind: 'song', id: v, title: b?.title ?? 'Música', artists: [{ name: (b?.author ?? '').replace(/ - Topic$/, ''), id: b?.channel_id ?? null }], thumb: bestThumb(b, 544), duration: b?.duration ?? 0, album: null },
    };
  }
  return null;
}

// ---------- áudio ----------

const urlCache = new Map(); // videoId -> { url, mime, bitrate, itag, expires, ... }
const AUDIO_CLIENTS = ['VISIONOS', 'ANDROID_VR', 'TV_SIMPLY', 'IOS'];

/**
 * Descobre a URL de áudio de melhor qualidade de uma faixa.
 * Prefere o maior bitrate (com Premium, o YouTube Music libera AAC 256 kbps).
 */
const inflight = new Map();
export function audioSource(videoId, { probe = false } = {}) {
  const cached = urlCache.get(videoId);
  if (cached && cached.expires > Date.now() + 60_000) return Promise.resolve(cached);
  // Várias partes do app pedem a mesma faixa ao mesmo tempo (tocar + info + pré-carga): uma busca só serve todas.
  let p = inflight.get(videoId);
  if (!p) { p = resolveAudio(videoId, probe).finally(() => inflight.delete(videoId)); inflight.set(videoId, p); }
  return p;
}

async function resolveAudio(videoId, probe) {
  const yt = await getPlayYT();
  // Vários clientes do YouTube exigem um "PO token" e cortam o áudio depois do
  // primeiro pedaço. Testamos os clientes em ordem e ficamos com o primeiro
  // cujo arquivo dá para baixar inteiro.
  let info, f, url, lastErr, usedClient;
  for (const client of AUDIO_CLIENTS) {
    try {
      info = await yt.getBasicInfo(videoId, { client });
      const status = info.playability_status?.status;
      if (status && status !== 'OK') throw new Error(info.playability_status?.reason || 'Faixa indisponível');
      const audios = (info.streaming_data?.adaptive_formats ?? []).filter((x) => x.has_audio && !x.has_video);
      if (!audios.length) throw new Error('Nenhum formato de áudio disponível');
      audios.sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0));
      f = audios[0];
      url = await f.decipher(yt.session.player);
      // O cliente VISIONOS é o que sabemos que libera a faixa inteira: pula o teste extra (economiza uma ida e volta).
      // Se a música falhar mesmo assim, a nova tentativa testa de verdade.
      if (probe || client !== AUDIO_CLIENTS[0]) {
        const size = Number(f.content_length || 0);
        const probeAt = size > 2_000_000 ? 1_500_000 : 0;
        const r = await fetch(url, { headers: { Range: `bytes=${probeAt}-${probeAt + 1023}` } });
        await r.arrayBuffer().catch(() => {});
        if (r.status !== 206 && r.status !== 200) throw new Error(`cliente ${client} bloqueado (HTTP ${r.status})`);
      }
      usedClient = client;
      break;
    } catch (e) {
      lastErr = e;
      url = null;
    }
  }
  if (!url) { logError('audio', lastErr ?? new Error('Não foi possível obter o áudio'), { id: videoId }); throw lastErr ?? new Error('Não foi possível obter o áudio'); }
  const expireParam = Number(new URL(url).searchParams.get('expire') || 0) * 1000;
  const b = info.basic_info;
  const src = {
    url,
    client: usedClient,
    sampleRate: Number(f.audio_sample_rate || 0),
    channels: f.audio_channels ?? 2,
    itag: f.itag,
    mime: f.mime_type,
    codec: /opus/.test(f.mime_type) ? 'Opus' : /mp4a/.test(f.mime_type) ? 'AAC' : f.mime_type,
    bitrate: Math.round((f.average_bitrate ?? f.bitrate ?? 0) / 1000),
    size: Number(f.content_length || 0),
    loudnessDb: f.loudness_db ?? null,
    expires: expireParam || Date.now() + 5 * 3600_000,
    meta: { title: b?.title ?? '', artist: b?.author?.replace(/ - Topic$/, '') ?? '', duration: b?.duration ?? 0, thumb: bestThumb(b, 1200) },
  };
  urlCache.set(videoId, src);
  return src;
}

export function forgetSource(videoId) { urlCache.delete(videoId); }

// ---------- login com o Google (código de dispositivo) ----------
let pending = { state: 'idle' };
export function googleStatus() { return { state: pending.state, error: pending.error || null }; }

export async function googleStart() {
  const cfg = loadConfig();
  const y = await Innertube.create({ lang: 'pt', location: 'BR', cache: new UniversalCache(false), generate_session_locally: false, fetch: nodeFetch });
  pending = { state: 'waiting' };
  const mine = pending;
  const shown = new Promise((resolve, reject) => {
    y.session.once('auth-pending', (d) => resolve({ url: d.verification_url || 'https://www.google.com/device', code: d.user_code }));
    setTimeout(() => reject(new Error('O Google não respondeu. Tente de novo.')), 20000);
  });
  y.session.once('auth', async ({ credentials }) => {
    state.creds = credentials; state.cookie = ''; persist();
    mine.state = 'ok';
    await resetYT();
  });
  y.session.once('auth-error', (e) => { mine.state = 'error'; mine.error = e?.message || 'Falha no login'; });
  y.session.signIn().catch((e) => { if (mine.state === 'waiting') { mine.state = 'error'; mine.error = e.message; } });
  return shown;
}

export async function setCookie(cookie) {
  state.cookie = cookie; state.creds = cookie ? null : state.creds; persist();
  return resetYT();
}
export async function logout() {
  state.creds = null; state.cookie = ''; persist(); pending = { state: 'idle' };
  return resetYT();
}