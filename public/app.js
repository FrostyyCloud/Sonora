// Sonora — interface do player (visual inspirado no Spotify e no BitChord).
import { initExtras } from './extras.js';
import { ui, setUI, undoUI, resetUI, THEMES, GRADIENTS, SOLIDS, setAccentHSL, applyAccent, DEFAULTS, onUI, hadSavedUI } from './appearance.js';
import { initModules } from './modules.js';
import { initComunidade } from './comunidade.js';
import { mountLyrics, LYRIC_STYLES, LYRIC_FONTS, lyricStyle, lyricFont } from './lyric-styles.js';
import { TABS, initPersonalizar } from './personalizar.js';
import { initContas } from './contas.js';
import { initBiblioteca, libGroups, sizeText } from './biblioteca.js';
import { initNovidades } from './novidades.js';
import { initSala } from './sala.js';
import { initBuscaPlaylists } from './busca-playlists.js';
const $ = (s, el = document) => el.querySelector(s);
// Rodando na janela própria do Sonora (e não num navegador)? Ajusta a barra de cima para a barra de título nova.
const IN_SHELL = !!window.sonoraShell?.isShell;
if (IN_SHELL) document.body.classList.add('shell');
const view = $('#view');
const audio = $('#audio');

// ---------- utilidades ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const artistNames = (t) => (t.artists || []).map((a) => a.name).filter(Boolean).join(', ');
const artistLinks = (t) => (t.artists || []).map((a) => a.id ? `<span class="link" data-artist="${esc(a.id)}">${esc(a.name)}</span>` : esc(a.name)).join(', ');
// O servidor de imagens do Google só aceita alguns tamanhos; qualquer outro dá erro. Ajusta para o mais próximo permitido.
const IMG_SIZES = [60, 120, 160, 226, 300, 512, 544, 720, 1200];
const bigThumb = (u, n = 1200) => {
  n = IMG_SIZES.find((s) => s >= n) ?? 1200;
  return String(u || '').replace(/=w\d+-h\d+/, `=w${n}-h${n}`).replace(/=s\d+/, `=s${n}`);
};
// Capa já borrada, feita uma vez no Rust (src/blur.rs). A placa de vídeo só estica.
const soft = (u, b = 2.5, w = 64) => (/^https:\/\/[^/]*\.(googleusercontent|ytimg|ggpht|spotifycdn)\.com\/|^https:\/\/i\.scdn\.co\/|^\/api\//.test(u || '') ? `/api/blur?w=${w}&b=${b.toFixed(2)}&u=${encodeURIComponent(bigThumb(u, 226))}` : u || '');
// Se algum tamanho falhar, volta para o tamanho original (544) em vez de mostrar imagem quebrada.
document.addEventListener('error', (e) => {
  const im = e.target;
  if (im?.tagName !== 'IMG' || im.dataset.fb || !/googleusercontent\.com\/.*=(w|s)\d+/.test(im.src)) return;
  im.dataset.fb = '1';
  im.src = im.src.replace(/=w\d+-h\d+/, '=w544-h544').replace(/=s\d+/, '=s544');
}, true);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

async function api(path, opts = {}) {
  // A página já pediu o essencial logo ao abrir (veja index.html): aproveita essa resposta em vez de pedir de novo.
  const early = !opts.body && window.__pre?.['/api' + path];
  if (early) { delete window.__pre['/api' + path]; try { const d = await early; if (d) return d; } catch {} }
  const res = await fetch('/api' + path, {
    ...opts,
    headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data?.error || `Erro ${res.status}`), { motivo: data?.motivo });
  return data;
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  t.style.animation = 'none'; void t.offsetWidth; t.style.animation = '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2600);
}

const ICON = {
  play: '<svg viewBox="0 0 24 24" class="fill"><path d="M7 4.5v15l12.5-7.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" class="fill"><rect x="5.5" y="4.5" width="4.5" height="15" rx="1.2"/><rect x="14" y="4.5" width="4.5" height="15" rx="1.2"/></svg>',
  dl: '<svg viewBox="0 0 24 24"><path d="M12 3v12m0 0-5-5m5 5 5-5M4 21h16"/></svg>',
  check: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg>',
  starFill: '<svg viewBox="0 0 24 24" class="fill"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M4 7h11M4 12h11M4 17h7M18 14l3 3-3 3"/></svg>',
  shuffle: '<svg viewBox="0 0 24 24"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  chev: '<svg viewBox="0 0 24 24" class="chev"><path d="m9 18 6-6-6-6"/></svg>',
  music: '<svg viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  radio: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8a6 6 0 0 1 0 8.4M7.8 16.2a6 6 0 0 1 0-8.4M19 5a10 10 0 0 1 0 14M5 19A10 10 0 0 1 5 5"/></svg>',
  compass: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/></svg>',
  user: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
  more: '<svg viewBox="0 0 24 24" class="fill"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
  listPlus: '<svg viewBox="0 0 24 24"><path d="M3 6h12M3 12h12M3 18h7M17 14v7M13.5 17.5h7"/></svg>',
  queueEnd: '<svg viewBox="0 0 24 24"><path d="M3 6h13M3 12h13M3 18h9M19 15v6M16 18h6"/></svg>',
  album: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/></svg>',
  link: '<svg viewBox="0 0 24 24"><path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  pencil: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  chart: '<svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  retry: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
  clock: '<svg viewBox="0 0 24 24" style="width:15px;height:15px"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  palette: '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.9 1.5-1.9-.3-1 .4-2.1 1.5-2.1H17a4 4 0 0 0 4-4c0-5-4-10-9-10z"/><circle cx="7.5" cy="11" r="1" fill="currentColor"/><circle cx="10" cy="7" r="1" fill="currentColor"/><circle cx="15" cy="7.5" r="1" fill="currentColor"/></svg>',
  play2: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m10 8.5 5 3.5-5 3.5z" fill="currentColor"/></svg>',
  disk: '<svg viewBox="0 0 24 24"><path d="M4 7a2 2 0 0 1 2-2h10l4 4v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M8 5v5h7V5M8 21v-6h8v6"/></svg>',
  home: '<svg viewBox="0 0 24 24"><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>',
  keys: '<svg viewBox="0 0 24 24"><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/></svg>',
  info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 8v.01M11 12h1v5h1"/></svg>',
  image: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/></svg>',
  upload: '<svg viewBox="0 0 24 24"><path d="M12 16V4m0 0-4 4m4-4 4 4M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>',
  sliders: '<svg viewBox="0 0 24 24"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/></svg>',
  lyrics: '<svg viewBox="0 0 24 24"><path d="M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7l-5 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/><path d="M8 9h8M8 12.5h5"/></svg>',
  bolt: '<svg viewBox="0 0 24 24"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>',
  heart: '<svg viewBox="0 0 24 24"><path d="M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.800-8 11-8 11z"/></svg>',
  camera: '<svg viewBox="0 0 24 24"><path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="4"/></svg>',
  spark: '<svg viewBox="0 0 24 24" class="fill"><path d="M12 2l2.2 6.3L21 10.5l-5.6 4.1L17.5 22 12 17.8 6.500 22l2.100-7.400L3 10.500l6.800-2.200z"/></svg>',
};

const loading = () => (view.innerHTML = '<div class="loading"><div class="spinner"></div></div>');
const showError = (e) => { view.innerHTML = `<div class="error-box"><span>${esc(e.message || e)}</span><button class="btn" id="err-again">Tentar de novo</button></div>`; $('#err-again').onclick = () => route(); };
const kindLabel = { song: 'Música', album: 'Álbum', playlist: 'Playlist', artist: 'Artista', spotify: 'Playlist do Spotify' };

// ---------- favoritas e downloads ----------
let favorites = new Map();
let saved = []; // álbuns, playlists e artistas salvos na biblioteca
async function loadFavorites() {
  try { favorites = new Map((await api('/favorites')).map((f) => [f.id, f])); } catch {}
}
async function toggleFavorite(t) {
  if (!t?.id) return;
  const r = await api('/favorites', { method: 'POST', body: { track: t } });
  if (r.favorite) favorites.set(t.id, t); else favorites.delete(t.id);
  toast(r.favorite ? 'Adicionada às Favoritas' : 'Removida das Favoritas');
  refreshFavButtons();
  if (location.hash.startsWith('#/favorites') && !r.favorite) route();
}
function refreshFavButtons() {
  document.querySelectorAll('[data-fav-id]').forEach((b) => {
    const on = favorites.has(b.dataset.favId);
    b.classList.toggle('keep', on);
    b.classList.toggle('fav', on);
    b.innerHTML = on ? ICON.starFill : ICON.star;
    b.title = on ? 'Remover das Favoritas' : 'Favoritar';
  });
  const t = player.current;
  const on = t && favorites.has(t.id);
  for (const id of ['#np-fav', '#fp-fav']) {
    const b = $(id);
    b.hidden = !t;
    b.classList.toggle('on', !!on);
    b.innerHTML = on ? ICON.starFill : ICON.star;
    b.title = on ? 'Remover das Favoritas' : 'Favoritar';
  }
}

let downloaded = new Set();
let kept = new Set(); // tocaram inteiras e ficaram guardadas pelo Sonora
const onPc = (id) => downloaded.has(id) || kept.has(id);
async function refreshSaved() {
  const d = await api('/guardadas').catch(() => null);
  if (!d) return null;
  kept = new Set(d.ids);
  document.querySelectorAll('.track[data-id]').forEach((r) => r.classList.toggle('saved', kept.has(r.dataset.id) && !downloaded.has(r.dataset.id)));
  return d;
}
let activeDownloads = [];
async function refreshDownloads() {
  try {
    const d = await api('/downloads');
    downloaded = new Set(d.done.map((x) => x.id));
    activeDownloads = d.active;
    const pending = d.active.filter((a) => a.status !== 'erro').length;
    const b = $('#dl-badge');
    if (b) { b.hidden = !pending; b.textContent = pending; }
    if (typeof renderLibList === 'function') renderLibList();
    return d;
  } catch { return null; }
}
let dlPoll = null;
function startDlPolling() {
  if (dlPoll) return;
  dlPoll = setInterval(async () => {
    const before = downloaded.size;
    const d = await refreshDownloads();
    if (location.hash.startsWith('#/downloads')) renderDownloadsInto(d);
    if (downloaded.size !== before) markDownloadedRows();
    if (d && !d.active.some((a) => a.status !== 'erro' && a.status !== 'concluído')) { clearInterval(dlPoll); dlPoll = null; }
  }, 1000);
}
async function download(tracks) {
  tracks = tracks.filter((t) => t && t.id && !downloaded.has(t.id));
  if (!tracks.length) return toast('Já está baixado');
  await api('/downloads', { method: 'POST', body: { tracks } });
  toast(tracks.length > 1 ? `${tracks.length} músicas na fila de download` : 'Baixando…');
  refreshDownloads();
  startDlPolling();
}
function markDownloadedRows() {
  document.querySelectorAll('[data-dl-id]').forEach((b) => {
    if (downloaded.has(b.dataset.dlId)) { b.classList.add('keep', 'done'); b.innerHTML = ICON.check; b.title = 'Baixada'; }
  });
}

// ---------- componentes ----------
const registry = new Map();
function reg(item) { registry.set(item.kind + ':' + item.id, item); return item.kind + ':' + item.id; }

function cardHTML(it) {
  const key = reg(it);
  const sub = it.kind === 'song' ? artistNames(it) : it.subtitle || artistNames(it);
  return `<div class="card ${it.kind}" data-key="${esc(key)}">
    <div class="art">${it.thumb ? `<img loading="lazy" decoding="async" src="${esc(bigThumb(it.thumb, 300))}" alt="">` : ''}
      ${it.kind !== 'artist' ? `<button class="hover-play" data-play-key="${esc(key)}" title="Tocar">${ICON.play}</button>` : ''}</div>
    <div class="c-title" title="${esc(it.title)}">${esc(it.title)}</div>
    <div class="c-sub">${esc(sub)}</div></div>`;
}

function featureHTML(it) {
  const key = reg(it);
  const sub = it.kind === 'song' ? artistNames(it) : it.subtitle || artistNames(it);
  return `<div class="feature" data-key="${esc(key)}"><div class="bg" style="background-image:url('${esc(soft(it.thumb))}')"></div>
    <img loading="lazy" decoding="async" src="${esc(bigThumb(it.thumb, 300))}" alt="">
    <div style="min-width:0"><div class="f-kind">${esc(kindLabel[it.kind] || '')}</div><div class="f-title">${esc(it.title)}</div><div class="f-sub">${esc(sub)}</div></div></div>`;
}

function trackRowsHTML(tracks, { numbered = false, listKey, compact = false } = {}) {
  const head = numbered ? `<div class="track-head"><span>#</span><span></span><span>Título</span><span>Álbum</span><span>${ICON.clock}</span><span></span></div>` : '';
  return `<div class="tracks ${compact ? 'compact' : ''}" data-list="${esc(listKey)}">${head}${tracks.map((t, i) => {
    const isDl = downloaded.has(t.id);
    const isFav = favorites.has(t.id);
    return `<div class="track ${player.current?.id === t.id ? 'playing' : ''} ${kept.has(t.id) && !isDl ? 'saved' : ''}" data-index="${i}" data-id="${esc(t.id)}">
      <span class="t-n">${numbered ? i + 1 : ''}</span>
      <img loading="lazy" decoding="async" src="${esc(bigThumb(t.thumb, 120))}" alt="">
      <div style="min-width:0"><div class="t-title" title="${esc(t.title)}">${esc(t.title)}</div>
        <div class="t-artist">${artistLinks(t)}</div></div>
      <div class="t-album">${t.album?.id ? `<span class="link" data-album="${esc(t.album.id)}">${esc(t.album.name)}</span>` : esc(t.album?.name || '')}</div>
      <span class="t-dur">${t.duration ? fmtTime(t.duration) : ''}</span>
      <div class="t-actions">
        <button class="icon-btn" data-addq="${i}" title="Tocar a seguir">${ICON.next}</button>
        <button class="icon-btn ${isFav ? 'keep fav' : ''}" data-fav-id="${esc(t.id)}" data-fav-index="${i}" title="${isFav ? 'Remover das Favoritas' : 'Favoritar'}">${isFav ? ICON.starFill : ICON.star}</button>
        <button class="icon-btn ${isDl ? 'keep done' : ''}" data-dl-id="${esc(t.id)}" data-dl-index="${i}" title="${isDl ? 'Baixada' : 'Baixar'}">${isDl ? ICON.check : ICON.dl}</button>
        <button class="icon-btn more" data-more="${i}" title="Mais opções">${ICON.more}</button>
      </div></div>`;
  }).join('')}</div>`;
}

const lists = new Map();
let listSeq = 0;
function trackList(tracks, opts = {}) {
  const key = 'l' + listSeq++;
  lists.set(key, { tracks, context: opts.context || '', playlistId: opts.playlistId || null });
  return trackRowsHTML(tracks, { ...opts, listKey: key });
}
const nextListKey = () => 'l' + listSeq;

function sectionHTML(sec, { context = '' } = {}) {
  if (!sec.items?.length) return '';
  const songs = sec.items.filter((i) => i.kind === 'song');
  const title = sec.title ? `<h2>${esc(sec.title)}${ICON.chev}</h2>` : '';
  if (songs.length === sec.items.length && songs.length <= 30 && sec.kind === 'song') return title + trackList(songs, { context });
  return title + `<div class="row">${sec.items.map(cardHTML).join('')}</div>`;
}

// ---------- roteamento ----------
const routes = {
  home: renderHome,
  search: renderSearch,
  album: (id) => renderCollection('album', id),
  playlist: (id) => renderCollection('playlist', id),
  artist: renderArtist,
  favorites: renderFavorites,
  library: renderLibrary,
  downloads: renderDownloads,
  settings: renderSettings,
  personalizar: renderSettings,
  stats: renderStats,
  mypl: renderMyPlaylist,
};

function parseHash() {
  const [path, qs] = location.hash.replace(/^#\/?/, '').split('?');
  const [name, ...rest] = path.split('/');
  return { name: name || 'home', arg: decodeURIComponent(rest.join('/')), params: new URLSearchParams(qs || '') };
}

async function route() {
  const { name, arg, params } = parseHash();
  renderLibList();
  hideCtx();
  document.getElementById('acc-menu')?.remove();
  lists.clear();
  registry.clear(); // solta os itens da tela anterior (a memória não cresce com o tempo)
  view.scrollTop = 0;
  closeFull();
  const fn = routes[name] || renderHome;
  try { await fn(arg, params); view.firstElementChild?.classList.add('fade-in'); } catch (e) { return showError(e); }
  palpite(lists.get(view.querySelector('[data-playall]')?.dataset.playall)?.tracks[0]); // abriu uma lista: a primeira já vai sendo buscada
  naTela();
}
window.addEventListener('hashchange', route);
window.addEventListener('online', () => route());

// ---------- telas ----------
let paraVoce = []; // mixes feitos no PC, só com o histórico (src/paravoce.rs)
/** Atalhos do topo: suas listas. As músicas recentes já têm a fileira delas logo abaixo. */
function tilesHTML() {
  const tile = (href, art, name) => `<a class="tile" href="${href}">${art}<span class="t-name">${esc(name)}</span><span class="t-play">${ICON.play}</span></a>`;
  const pic = (u) => `<img loading="lazy" decoding="async" src="${esc(bigThumb(u, 120))}" alt="">`;
  const out = [tile('#/favorites', `<span class="t-ph fav">${ICON.starFill}</span>`, 'Favoritas'), tile('#/downloads', `<span class="t-ph dl">${ICON.dl}</span>`, 'Baixadas')];
  for (const p of allPlaylists()) out.push(p.src === 'minhas' ? tile(`#/mypl/${esc(p.id)}`, `<span class="t-ph" style="overflow:hidden">${mosaicHTML(p)}</span>`, p.title) : tile(`#/playlist/${esc(p.id)}`, pic(p.thumb), p.title));
  for (const x of saved) out.push(tile(`#/${x.kind}/${esc(x.id)}`, pic(x.thumb), x.title));
  // poucas listas: completa com telas, para não repetir as músicas da fileira de baixo
  if (out.length < 4) out.push(tile('#/radios', `<span class="t-ph rd">${ICON.radio}</span>`, 'Rádios'), tile('#/stats', `<span class="t-ph rp">${ICON.chart}</span>`, 'Replay'));
  return out.slice(0, out.length >= 8 ? 8 : 4).join('');
}
function paraVoceHTML() {
  if (!paraVoce.length) return '';
  const [first, ...rest] = paraVoce;
  const cov = (m) => `<span class="pv-cov">${mosaicHTML({ thumbs: m.thumbs.map((u) => bigThumb(u, 226)) })}</span>`;
  const play = (m) => `<button class="pv-play" data-mix-play="${esc(m.id)}" title="Tocar ${esc(m.title)}">${ICON.play}</button>`;
  return `<section class="pv ${rest.length ? '' : 'solo'}" data-home="paravoce">
    <a class="pv-big" href="#/mix/${esc(first.id)}"><span class="pv-bg" style="background-image:url('${esc(soft(first.thumb))}')"></span>${cov(first)}
      <span class="pv-tx"><b>${esc(first.title)}</b><span>${esc(first.subtitle)}</span><small>${first.tracks.length} músicas</small></span>${play(first)}</a>
    ${rest.length ? `<div class="pv-side n${rest.length}">${rest.map((m) => `<a class="pv-sm" href="#/mix/${esc(m.id)}">${cov(m)}<span class="pv-tx"><b>${esc(m.title)}</b><span>${esc(m.subtitle)}</span></span>${play(m)}</a>`).join('')}</div>` : ''}</section>`;
}
const findMix = (id) => paraVoce.find((m) => m.id === id) || mixes.find((m) => m.id === id);

async function renderHome() {
  loading();
  const [data, recentList, pv] = await Promise.all([api('/home'), api('/history/recent?limit=20').catch(() => []), api('/para-voce').catch(() => [])]);
  paraVoce = pv;
  if (data.offline || !navigator.onLine) {
    await refreshDownloads();
    const local = recentList.filter((t) => onPc(t.id));
    view.innerHTML = `<div><h1 class="page-title">Sem internet</h1><p class="muted">Suas músicas baixadas continuam tocando.</p>
      <div class="actions" style="margin:14px 0"><a class="btn primary" href="#/downloads">${ICON.dl} Abrir as baixadas</a><button class="btn" id="retry">Tentar de novo</button></div>
      ${ytLib.length + myPlaylists.length ? `<h2>Suas playlists</h2><div class="row">${[...myPlaylists.map((p) => ({ ...p, kind: 'mypl' })), ...ytLib.filter((p) => !p.hidden)].map((p) => `<a class="card" href="#/${p.kind === 'mypl' ? 'mypl' : 'playlist'}/${esc(p.id)}"><div class="art">${p.kind === 'mypl' ? mosaicHTML(p) : `<img loading="lazy" src="${esc(bigThumb(p.thumb, 300))}" alt="">`}</div><div class="c-title">${esc(p.title)}</div></a>`).join('')}</div>` : ''}
      ${local.length ? '<h2>Tocadas recentemente (no PC)</h2>' + trackList(local, { context: 'Recentes' }) : ''}</div>`;
    $('#retry').onclick = () => route();
    return;
  }
  const h = new Date().getHours();
  const greet = h < 5 ? 'Boa noite' : h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
  const filter = homeFilter;
  const keep = (it) => filter === 'all' || (filter === 'song' && it.kind === 'song') || it.kind === filter;
  let html = `<div class="home"><h1 class="page-title">${ui.greet ? esc(ui.greet) : greet + (me.exists ? ', ' + esc(me.name.split(' ')[0]) : '')}</h1>`;

  if (ui.homeChips) {
    html += `<div class="chips">${[['all', 'Tudo'], ['playlist', 'Playlists'], ['album', 'Álbuns'], ['song', 'Músicas']]
      .map(([k, l]) => `<button class="chip ${k === filter ? 'active' : ''}" data-home-filter="${k}">${l}</button>`).join('')}</div>`;
  }

  if (filter === 'all') html += `<div class="tiles" data-home="atalhos" id="home-tiles">${tilesHTML()}</div>` + paraVoceHTML();

  const shelf = (title, items, extra = '') => `<div class="shelf-head"><h2>${title}</h2><button data-expand>Mostrar tudo</button></div><div class="row ${extra}">${items}</div>`;
  if (recentList.length && filter !== 'album' && filter !== 'playlist') {
    html += `<section data-home="recentes">${shelf(`<a href="#/stats">Tocadas recentemente</a>`, recentList.map(cardHTML).join(''))}</section>`;
  }
  if (filter === 'all' || filter === 'playlist') html += '<div id="mixes-slot" data-home="mixes"></div>'; // os mixes entram aqui, sem atrasar a tela
  html += '<section data-home="feed">';
  data.sections.forEach((sec, i) => {
    const items = sec.items.filter(keep);
    if (!items.length) return;
    if (i === 0 && filter === 'all') html += `<div class="shelf-head"><h2>${esc(sec.title)}</h2></div><div class="row wide">${items.map(featureHTML).join('')}</div>`;
    else if (items.every((x) => x.kind === 'song') && items.length <= 12 && filter === 'song') html += `<h2>${esc(sec.title)}</h2>` + trackList(items, { context: sec.title, compact: true });
    else html += shelf(esc(sec.title), items.map(cardHTML).join(''));
  });
  html += '</section>';
  if (!data.sections.length) html += '<div class="empty">Nada por aqui ainda. Use a busca!</div>';
  view.innerHTML = html + '</div>';
  fillMixes();
}
let homeFilter = 'all';

const GENRES = [
  ['Sertanejo', '#c2410c', '#f59e0b'], ['Funk', '#7e22ce', '#ec4899'], ['Pagode', '#b45309', '#eab308'],
  ['MPB', '#0f766e', '#34d399'], ['Rock Nacional', '#991b1b', '#f43f5e'], ['Pop', '#db2777', '#a855f7'],
  ['Rap Nacional', '#1f2937', '#6b7280'], ['Gospel', '#1d4ed8', '#60a5fa'], ['Eletrônica', '#4338ca', '#22d3ee'],
  ['Forró', '#a16207', '#f97316'], ['Lo-fi para estudar', '#334155', '#94a3b8'], ['Anos 80', '#be185d', '#facc15'],
];

async function renderSearch(_, params) {
  const q = params.get('q') || '';
  const type = params.get('type') || 'all';
  $('#q').value = q;
  if (q && !/^https?:/i.test(q.trim())) rememberSearch(q);
  if (!q) {
    view.innerHTML = `<div><h1 class="page-title">Explorar</h1><div class="genres">${GENRES.map(([g, a, b]) =>
      `<a class="genre" href="#/search?q=${encodeURIComponent(g)}" style="background:linear-gradient(135deg, ${a}, ${b})">${esc(g)}</a>`).join('')}</div>
      ${recentSearchesHTML()}
      <div class="explore-hint">${ICON.compass}<div>Ou digite uma música, artista ou álbum na busca ao lado.</div></div></div>`;
    return;
  }
  // Colou um link do YouTube / YouTube Music? Abre direto.
  if (/^https?:\/\/\S*(youtube\.com|youtu\.be)\//i.test(q.trim())) {
    loading();
    const r = await api('/resolve?url=' + encodeURIComponent(q.trim()));
    if (!r) throw new Error('Não reconheci esse link.');
    if (r.kind === 'song') { player.playList([r.track], 0, { radio: true, context: 'link colado' }); history.back(); return; }
    location.replace(`#/${r.kind}/${r.id}`);
    return;
  }
  // Link do Spotify: playlist, álbum, música, artista ou perfil.
  if (/^(https?:\/\/open\.spotify\.com\/|spotify:)/i.test(q.trim())) { loading(); await PLS.openLink(q.trim()); return; }
  const types = [['all', 'Tudo'], ['song', 'Músicas'], ['album', 'Álbuns'], ['artist', 'Artistas'], ['playlist', 'Playlists']];
  const seg = `<div class="segmented">${types.map(([k, l]) => `<a class="${k === type ? 'active' : ''}" href="#/search?q=${encodeURIComponent(q)}&type=${k}">${l}</a>`).join('')}</div>`;
  if (type === 'playlist') {
    view.innerHTML = `<div><h1 class="page-title">${esc(q)}</h1>${seg}<div id="pls"></div></div>`;
    await PLS.render($('#pls'), q, params.get('src') || '');
    return;
  }
  loading();
  const data = await api(`/search?q=${encodeURIComponent(q)}&type=${type}`);
  const ctx = `Busca “${q}”`;
  let html = `<div><h1 class="page-title">${esc(q)}</h1>` + seg;
  for (const sec of data.sections) {
    if (sec.top) {
      const t = sec.top;
      const key = reg(t);
      html += `<h2>Melhor resultado</h2><div class="top-result">
        <div class="top-card ${t.kind}" data-key="${esc(key)}"><div class="bg" style="background-image:url('${esc(soft(t.thumb))}')"></div><img src="${esc(bigThumb(t.thumb, 300))}" alt="">
          <div class="tc-title">${esc(t.title)}</div><div class="tc-sub">${esc([kindLabel[t.kind], t.kind === 'song' ? artistNames(t) : t.subtitle].filter(Boolean).join(' de ').replace(/^(Artista|Álbum|Playlist) de /, '$1, '))}</div></div>
        <div>${trackList(sec.items.filter((i) => i.kind === 'song').slice(0, 5), { compact: true, context: ctx })}</div></div>`;
    } else if (type === 'song' || sec.kind === 'song') {
      html += (sec.title ? `<h2>${esc(sec.title)}</h2>` : '') + trackList(sec.items.filter((i) => i.kind === 'song'), { context: ctx });
    } else if (type !== 'all') {
      html += `<div class="grid" style="margin-top:18px">${sec.items.map(cardHTML).join('')}</div>`;
    } else {
      html += sectionHTML(sec);
    }
  }
  if (!data.sections.length) html += '<div class="empty">Nada encontrado.</div>';
  view.innerHTML = html + '</div>';
  palpite(...data.sections.flatMap((s) => [s.top, ...s.items]).filter((i) => i?.kind === 'song').slice(0, 2));
  naTela();
  if (type === 'all') PLS.extra(view.firstElementChild, q);
}

function heroHTML({ kind, d, lk, extraMeta = '', item = null }) {
  return `<div class="hero"><div class="hero-bg" style="background-image:url('${esc(soft(d.thumb, 3.5))}')"></div><img src="${esc(d.thumb)}" alt="">
    <div style="min-width:0"><div class="kind">${esc(kind)}</div><h1>${esc(d.title)}</h1>
      <div class="meta">${((d.artists?.length ? artistLinks(d) + ' · ' : '') + esc(d.subtitle || '') + extraMeta).replace(/^\s*·\s*/, '')}</div>
      ${d.description ? `<div class="desc">${esc(d.description)}</div>` : ''}
      </div></div>
    <div class="action-bar">
      <button class="round-btn big-play" data-playall="${lk}" title="Tocar">${ICON.play}</button>
      <button class="round-btn plain" data-shuffleall="${lk}" title="Aleatório">${ICON.shuffle}</button>
      <button class="round-btn plain" data-dlall="${lk}" title="Baixar tudo">${ICON.dl}</button>
      ${item ? savedBtn(item) : ''}
    </div>`;
}

async function renderCollection(kind, id) {
  loading();
  const d = await api(`/${kind}/${encodeURIComponent(id)}`);
  const lk = nextListKey();
  const listHTML = trackList(d.tracks, { numbered: kind === 'album', context: d.title });
  const total = d.tracks.reduce((s, t) => s + (t.duration || 0), 0);
  const extra = ` · ${d.tracks.length} músicas${total ? ', ' + Math.round(total / 60) + ' min' : ''}`;
  const item = { kind, id, title: d.title, thumb: d.thumb, subtitle: (d.artists?.map((a) => a.name).join(', ')) || d.subtitle || '' };
  view.innerHTML = `<div>${heroHTML({ kind: kind === 'album' ? 'Álbum' : 'Playlist', d, lk, extraMeta: extra, item })}${listHTML}</div>`;
  if (d.saved || !navigator.onLine) {
    await refreshDownloads();
    const n = d.tracks.filter((t) => onPc(t.id)).length;
    view.querySelector('.tracks')?.insertAdjacentHTML('beforebegin', `<p class="off-note">${navigator.onLine ? 'O YouTube não respondeu. Esta é a lista guardada no PC.' : `Sem internet. ${n ? `${n} de ${d.tracks.length} músicas estão no PC e tocam normal.` : 'Nenhuma música desta lista está baixada.'}`}</p>`);
    if (!navigator.onLine) view.querySelectorAll('.track').forEach((r) => r.classList.toggle('off', !onPc(r.dataset.id)));
  }
  const mine = kind === 'playlist' && ytLib.find((p) => p.id === id);
  if (mine) {
    const b = document.createElement('button');
    b.className = 'btn';
    b.textContent = mine.hidden ? 'Mostrar na biblioteca' : 'Ocultar playlist';
    b.onclick = async () => { await setHidden(id, !mine.hidden); route(); };
    view.querySelector('.action-bar')?.appendChild(b);
  }
}

async function renderArtist(id) {
  loading();
  const d = await api(`/artist/${encodeURIComponent(id)}`);
  let html = `<div><div class="artist-hero" style="background-image:url('${esc(d.thumb)}')"><div>
    <h1>${esc(d.title)}</h1>${d.subtitle ? `<div class="meta">${esc(d.subtitle)}</div>` : ''}
    <div class="actions"><button class="round-btn big-play" id="artist-play" title="Tocar">${ICON.play}</button>
      <button class="btn" id="artist-radio">${ICON.radio} Rádio do artista</button>${savedBtn({ kind: 'artist', id, title: d.title, thumb: d.thumb, subtitle: 'Artista' }, 'btn')}</div></div></div>`;
  let firstList = null;
  for (const sec of d.sections) {
    const songs = sec.items.filter((i) => i.kind === 'song');
    if (songs.length && songs.length === sec.items.length) {
      const lk = nextListKey();
      firstList ??= lk;
      html += `<h2>${esc(sec.title)}${ICON.chev}</h2>${trackList(songs.slice(0, 10), { context: d.title })}`;
    } else html += sectionHTML(sec, { context: d.title });
  }
  if (d.description) html += `<h2>Sobre</h2><p class="muted" style="max-width:780px;white-space:pre-wrap">${esc(d.description)}</p>`;
  view.innerHTML = html + '</div>';
  $('#artist-play').onclick = () => { const l = lists.get(firstList); if (l) player.playList(l.tracks, 0, { context: d.title, closed: true }); };
  $('#artist-radio').onclick = () => { const l = lists.get(firstList); if (l?.tracks[0]) player.playList([l.tracks[0]], 0, { radio: true, context: `Rádio de ${d.title}` }); };
}

async function renderFavorites() {
  await loadFavorites();
  const list = [...favorites.values()];
  const lk = nextListKey();
  const cover = list[0]?.thumb || '';
  view.innerHTML = `<div><div class="hero"><div class="hero-bg" style="background:var(--accent-grad)"></div>
    <img src="${esc(cover)}" alt="" style="${cover ? '' : 'visibility:hidden'}">
    <div><div class="kind">Playlist</div><h1>Favoritas</h1><div class="meta">${list.length} músicas · guardadas neste PC</div>
    ${list.length ? `<div class="actions"><button class="btn primary" data-playall="${lk}">${ICON.play} Tocar</button><button class="btn" data-shuffleall="${lk}">${ICON.shuffle} Aleatório</button><button class="round-btn" data-dlall="${lk}" title="Baixar todas">${ICON.dl}</button></div>` : ''}
    </div></div>${list.length ? trackList(list, { context: 'Favoritas' }) : `<div class="empty">${ICON.star}<div>Toque na estrela de qualquer música para guardar aqui.</div></div>`}</div>`;
}

const mosaicHTML = (p) => {
  if (p.cover) return `<img loading="lazy" src="${esc(p.cover)}" alt="" style="width:100%;height:100%;object-fit:cover">`;
  const th = (p.thumbs || []).filter(Boolean);
  if (th.length >= 4) return `<div class="mosaic">${th.slice(0, 4).map((u) => `<img loading="lazy" src="${esc(u)}" alt="">`).join('')}</div>`;
  return th[0] ? `<img loading="lazy" src="${esc(th[0])}" alt="">` : `<div style="display:grid;place-items:center;height:100%;color:var(--faint)">${ICON.music}</div>`;
};

async function renderLibrary() {
  loading();
  const [lib, mine] = await Promise.all([loadYtLib(), api('/my-playlists')]);
  let html = `<div><h1 class="page-title">Playlists</h1>
    <div class="actions" style="margin:0 0 14px"><button class="btn primary" id="lib-new">${ICON.listPlus} Nova playlist</button></div>
    <div class="import-box"><input id="import-url" placeholder="Importar: cole o link de uma playlist ou álbum do YouTube Music"><button class="btn" id="import-go">Importar</button></div>
    `;
  html += '<h2>Da sua conta do YouTube Music</h2>';
  if (!lib.loggedIn) {
    html += `<div class="setting" style="max-width:720px"><h3>Conecte sua conta do YouTube Music</h3>
      <p>Com a conta conectada, aparecem aqui suas playlists, curtidas e recomendações personalizadas.</p>
      <a class="btn primary" href="#/settings">Conectar conta</a></div>`;
  } else {
    if (lib.expired) html += '<p class="off-note">O YouTube recusou seu login. Esta é a lista guardada no PC. <a class="link" href="#/settings?c=conta">Entrar de novo</a></p>';
    const hidden = ytLib.filter((p) => p.hidden).length;
    if (hidden) html += `<div class="actions" style="margin:0 0 12px"><button class="btn" id="yt-hidden">${showHidden ? 'Esconder as ocultas' : `Mostrar ocultas (${hidden})`}</button></div>`;
    html += lib.sections.map((s) => {
      const items = s.items.filter((p) => showHidden || !p.hidden);
      return s.items.length ? `<div class="grid">${items.map(cardHTML).join('')}</div>` : `<p class="muted">${esc(s.title)}</p>`;
    }).join('');
  }
  html += '<h2>Minhas playlists</h2>';
  html += mine.length
    ? `<div class="grid">${mine.map((p) => `<a class="card" href="#/mypl/${esc(p.id)}"><div class="art">${mosaicHTML(p)}</div><div class="c-title">${esc(p.title)}</div><div class="c-sub">${p.count} músicas</div></a>`).join('')}</div>`
    : '<p class="muted">Você ainda não criou nenhuma playlist. Crie uma, importe do YouTube Music ou use o botão “…” em qualquer música.</p>';
  view.innerHTML = html + '</div>';
  $('#lib-new').onclick = () => newPlaylist();
  const yh = $('#yt-hidden'); if (yh) yh.onclick = () => { showHidden = !showHidden; route(); };
  const doImport = async () => {
    const url = $('#import-url').value.trim();
    if (!url) return;
    $('#import-go').textContent = 'Importando…';
    try {
      const p = await api('/my-playlists', { method: 'POST', body: { importUrl: url } });
      toast(`“${p.title}” importada com ${p.count} músicas`);
      await loadMyPlaylists();
      location.hash = '#/mypl/' + p.id;
    } catch (e) { toast(e.message); $('#import-go').textContent = 'Importar'; }
  };
  $('#import-go').onclick = doImport;
  $('#import-url').onkeydown = (e) => { if (e.key === 'Enter') doImport(); };
}

// ---------- playlists da conta do YouTube ----------
let ytLib = [], loginWarned = false;
async function loadYtLib() {
  try { const l = await api('/library'); ytLib = (l.sections || []).flatMap((s) => s.items || []); renderLibList(); if ($('#home-tiles')) $('#home-tiles').innerHTML = tilesHTML(); if (l.expired && !loginWarned) { loginWarned = true; toast('O YouTube recusou seu login. Entre de novo em Configurações, Conta.'); } return l; } catch { return { loggedIn: false, sections: [] }; }
}
const ytEditable = (p) => p.kind === 'playlist';
async function setHidden(id, hidden) {
  await api('/library/hidden', { method: 'POST', body: { id, hidden } });
  await loadYtLib();
  toast(hidden ? 'Playlist ocultada (só neste PC)' : 'Playlist de volta');
}
let showHidden = false;
/** As suas e as da conta do YouTube numa lista só (para fixar, pastas e "manter baixada"). */
const allPlaylists = () => [...myPlaylists.map((p) => ({ ...p, src: 'minhas' })), ...ytLib.filter((p) => !p.hidden).map((p) => ({ ...p, src: 'yt' }))];

// ---------- playlists próprias ----------
let myPlaylists = [];
// Fundo do app e da tela cheia, com o desfoque que a pessoa escolheu.
function paintBackdrops(t = player.current) {
  if (!t?.thumb) return;
  const put = (el, src) => { if (el.dataset.src === src) return; el.dataset.src = src; el.classList.remove('on'); el.onload = () => el.classList.add('on'); el.src = src; };
  put($('#ambient-img'), soft(t.thumb, 0.4 + ui.bgBlur / 55));
  put($('#fp-bg'), ui.fpBlur < 12 ? bigThumb(t.thumb, 544) : soft(t.thumb, ui.fpBlur / 24));
}
onUI(() => paintBackdrops());
// Mede os quadros enquanto a pessoa rola. Três rolagens lentas seguidas: tela simples até rolar liso de novo por um tempo.
{
  let busy = false, slow = 0, fast = 0;
  document.addEventListener('scroll', () => {
    if (busy || !ui.autoPerf || document.hidden) return;
    busy = true;
    const gaps = [];
    let last = performance.now();
    const tick = (t) => {
      gaps.push(t - last); last = t;
      if (gaps.length < 24) return requestAnimationFrame(tick);
      const mid = gaps.slice(2).sort((a, b) => a - b)[11];
      if (mid > 22) { slow++; fast = 0; } else { fast++; slow = 0; }
      if (slow >= 3) document.body.classList.add('leve');
      else if (fast >= 40) document.body.classList.remove('leve');
      setTimeout(() => { busy = false; }, 400);
    };
    requestAnimationFrame(tick);
  }, { capture: true, passive: true });
}
onUI(() => { if (!ui.autoPerf) document.body.classList.remove('leve'); });
let PLS = null, CONTAS = null; // busca-playlists.js, ligado no fim do arquivo
let BIB = null; // biblioteca.js, ligado no fim do arquivo
async function loadMyPlaylists() {
  try { myPlaylists = await api('/my-playlists'); } catch { myPlaylists = []; }
  renderLibList();
  if (BIB) BIB.changed();
}
/** Lista da biblioteca na barra lateral (como no Spotify): Favoritas, Baixadas e suas playlists. */
function renderLibList() {
  const box = $('#my-pls');
  if (!box) return;
  const { name, arg } = parseHash();
  const item = (href, nav, art, title, sub, cls = '', extra = '') => `<a class="lib-item ${cls}" ${extra} href="${href}" ${nav ? `data-nav="${nav}"` : ''} title="${esc(title)}">${art}<span class="li-text"><span class="li-title">${esc(title)}</span><br><span class="li-sub">${esc(sub)}</span></span></a>`;
  const pendingDl = activeDownloads.filter((a) => a.status !== 'erro').length;
  const g = libGroups(allPlaylists());
  const show = (k) => g.filter === 'tudo' || g.filter === k;
  const own = (p) => item(`#/mypl/${esc(p.id)}`, '', `<span class="li-art">${mosaicHTML({ ...p, thumbs: p.thumbs })}</span>`, p.title, `Playlist · ${p.count} músicas`, name === 'mypl' && arg === p.id ? 'active' : '', `data-pl="${esc(p.id)}" draggable="true"`);
  const yt = (p) => item(`#/playlist/${esc(p.id)}`, '', `<span class="li-art"><img loading="lazy" src="${esc(p.thumb || 'cover.svg')}" alt=""></span>`, p.title, p.subtitle || 'Playlist', location.hash === '#/playlist/' + p.id ? 'active' : '', `data-pl="${esc(p.id)}" draggable="true"`);
  const mine = (p) => (!show(p.src) ? '' : p.src === 'yt' ? yt(p) : own(p));
  const sps = CONTAS?.spotify() || [];
  const restYt = g.rest.filter((p) => p.src === 'yt');
  const chips = [['tudo', 'Tudo'], ['minhas', 'Minhas'], ...(ytLib.length ? [['yt', 'YouTube']] : []), ...(sps.length ? [['spotify', 'Spotify']] : []), ...(saved.length ? [['salvos', 'Salvos']] : [])];
  const keep = box.scrollTop;
  box.innerHTML = `<div class="lib-chips">${chips.map(([k, l]) => `<button class="chip ${g.filter === k ? 'active' : ''}" data-lf="${k}">${l}</button>`).join('')}</div>` +
    (g.filter !== 'tudo' ? '' : item('#/favorites', 'favorites', `<span class="li-art fav">${ICON.starFill}</span>`, 'Favoritas', `Playlist · ${favorites.size} músicas`) +
    item('#/downloads', 'downloads', `<span class="li-art dl">${ICON.dl}</span>`, 'Baixadas', pendingDl ? `Baixando ${pendingDl}…` : `${downloaded.size} no PC`)) +
    (g.filter === 'salvos' ? '' : (g.pins.length || g.folders.length || myPlaylists.length ? '<div class="lib-sep"></div>' : '') +
      g.pins.map(mine).join('') +
      g.folders.map((f) => `<button class="lib-item lib-folder ${f.open ? 'open' : ''}" data-folder="${esc(f.id)}" aria-expanded="${!!f.open}" title="${esc(f.name)}"><span class="li-art">${ICON.folder}</span><span class="li-text"><span class="li-title">${esc(f.name)}</span><br><span class="li-sub">Pasta · ${f.list.length} playlists</span></span></button>${f.open ? `<div class="lib-in">${f.list.map(mine).join('')}</div>` : ''}`).join('') +
      g.rest.filter((p) => p.src !== 'yt').map(mine).join('') +
      (restYt.length && show('yt') ? '<div class="lib-sep"></div><div class="lib-sub">Do YouTube</div>' + restYt.map(mine).join('') : '')) +
    (sps.length && show('spotify') ? '<div class="lib-sep"></div><div class="lib-sub">Do Spotify</div>' + sps.map((p) => item(`#/spotify/${esc(p.id)}`, '', `<span class="li-art">${p.thumb ? `<img loading="lazy" decoding="async" src="${esc(p.thumb)}" alt="">` : ICON.music}</span>`, p.title, p.subtitle || 'Spotify', name === 'spotify' && arg === p.id ? 'active' : '')).join('') : '') +
    // o que você salvou do YouTube Music: álbuns, playlists e artistas
    (saved.length && show('salvos') ? '<div class="lib-sep"></div>' : '') +
    (show('salvos') ? saved : []).map((s) => item(`#/${s.kind}/${esc(s.id)}`, '', `<span class="li-art ${s.kind === 'artist' ? 'round' : ''}">${s.thumb ? `<img loading="lazy" decoding="async" src="${esc(bigThumb(s.thumb, 120))}" alt="">` : ICON.music}</span>`, s.title, `${kindLabel[s.kind]}${s.subtitle && s.kind !== 'artist' ? ' · ' + s.subtitle : ''}`, name === s.kind && arg === s.id ? 'active' : '')).join('');
  box.scrollTop = keep;
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === name));
}
async function newPlaylist(tracks = []) {
  const title = prompt('Nome da nova playlist:', 'Minha playlist');
  if (title == null) return null;
  const p = await api('/my-playlists', { method: 'POST', body: { title, tracks } });
  await loadMyPlaylists();
  toast(tracks.length ? `Criada “${p.title}” com ${tracks.length} música(s)` : `Playlist “${p.title}” criada`);
  if (!tracks.length) location.hash = '#/mypl/' + p.id;
  return p;
}
async function addToPlaylist(id, tracks) {
  const r = await api(`/my-playlists/${id}/tracks`, { method: 'POST', body: { tracks } });
  const p = myPlaylists.find((x) => x.id === id);
  toast(r.added ? `Adicionada a “${p?.title || 'playlist'}”` : 'Já estava na playlist');
  loadMyPlaylists();
  if (location.hash === '#/mypl/' + id) route();
}
$('#new-pl').onclick = () => newPlaylist();

async function renderMyPlaylist(id) {
  loading();
  const p = await api('/my-playlists/' + encodeURIComponent(id));
  const lk = nextListKey();
  const total = p.tracks.reduce((s, t) => s + (t.duration || 0), 0);
  const thumbs = p.tracks.slice(0, 4).map((t) => t.thumb);
  view.innerHTML = `<div><div class="hero"><div class="hero-bg" style="background-image:url('${esc(soft(p.cover || thumbs[0] || '', 3.5))}')"></div>
    <div class="mosaic-hero cover-edit" id="pl-cover" title="Trocar a foto da playlist">${mosaicHTML({ thumbs, cover: p.cover })}
      <div class="cover-overlay"><svg viewBox="0 0 24 24"><path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="4"/></svg><span>Trocar foto</span></div></div>
    <div style="min-width:0"><div class="kind">Minha playlist</div><h1>${esc(p.title)}</h1>
      <div class="meta">${p.tracks.length} músicas${total ? ', ' + Math.round(total / 60) + ' min' : ''} · guardada neste PC</div>
      <div class="desc editable" id="pl-desc" title="Clique para editar a descrição">${p.description ? esc(p.description) : '<span class="muted">+ Adicionar descrição</span>'}</div>
      <div class="actions">
        ${p.tracks.length ? `<button class="btn primary" data-playall="${lk}">${ICON.play} Tocar</button><button class="btn" data-shuffleall="${lk}">${ICON.shuffle} Aleatório</button><button class="round-btn" data-dlall="${lk}" title="Baixar tudo">${ICON.dl}</button>` : ''}
        <button class="round-btn" id="pl-rename" title="Renomear">${ICON.pencil}</button>
        <button class="round-btn" id="pl-delete" title="Apagar playlist">${ICON.trash}</button>
      </div></div></div>
    ${p.tracks.length ? trackList(p.tracks, { numbered: true, context: p.title, playlistId: p.id }) : `<div class="empty">${ICON.listPlus}<div>Playlist vazia. Use o botão “…” (ou clique com o botão direito) em qualquer música → Adicionar à playlist.</div></div>`}
    ${p.tracks.length > 1 ? '<p class="muted" style="font-size:12px;margin-top:14px">Dica: arraste as músicas para mudar a ordem.</p>' : ''}</div>`;
  $('#pl-cover').onclick = (e) => { e.stopPropagation(); openCoverMenu(p, e.clientX, e.clientY); };
  $('#pl-desc').onclick = async () => {
    const d = prompt('Descrição da playlist:', p.description || '');
    if (d == null) return;
    await api('/my-playlists/' + id, { method: 'PATCH', body: { description: d } });
    route();
  };
  $('#pl-rename').onclick = async () => {
    const title = prompt('Novo nome:', p.title);
    if (!title) return;
    await api('/my-playlists/' + id, { method: 'PATCH', body: { title } });
    await loadMyPlaylists();
    route();
  };
  $('#pl-delete').onclick = async () => {
    if (!confirm(`Apagar a playlist “${p.title}”? As músicas baixadas não são apagadas.`)) return;
    await api('/my-playlists/' + id, { method: 'DELETE' });
    await loadMyPlaylists();
    toast('Playlist apagada');
    location.hash = '#/library';
  };
  // Arrastar para reordenar.
  const box = view.querySelector('.tracks');
  if (!box) return;
  let dragFrom = null;
  box.querySelectorAll('.track').forEach((row) => {
    row.draggable = true;
    row.addEventListener('dragstart', () => { dragFrom = Number(row.dataset.index); row.classList.add('dragging'); });
    row.addEventListener('dragend', () => row.classList.remove('dragging'));
    row.addEventListener('dragover', (e) => { e.preventDefault(); row.classList.add('drop-before'); });
    row.addEventListener('dragleave', () => row.classList.remove('drop-before'));
    row.addEventListener('drop', async (e) => {
      e.preventDefault();
      row.classList.remove('drop-before');
      const to = Number(row.dataset.index);
      if (dragFrom == null || dragFrom === to) return;
      await api(`/my-playlists/${id}/move`, { method: 'POST', body: { from: dragFrom, to } });
      route();
    });
  });
}

// ---------- resumo / estatísticas ----------
const fmtDur = (sec) => {
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return h ? `${h}h ${m}min` : `${m} min`;
};
async function renderStats(_, params) {
  const days = Number(params.get('days') || 7);
  loading();
  const [s, recentList] = await Promise.all([api('/stats?days=' + days), api('/history/recent?limit=40')]);
  const ranges = [[7, '7 dias'], [30, '30 dias'], [365, '1 ano'], [0, 'Sempre']];
  const max = Math.max(1, ...s.days.map((d) => d.sec));
  const maxH = Math.max(1, ...s.hours);
  const wk = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const peak = s.hours.indexOf(Math.max(...s.hours));
  let html = `<div><h1 class="page-title">Seu resumo</h1>
    <div class="segmented" style="margin-bottom:20px">${ranges.map(([d, l]) => `<a class="${d === days ? 'active' : ''}" href="#/stats?days=${d}">${l}</a>`).join('')}</div>`;
  if (!s.plays) {
    view.innerHTML = html + `<div class="empty">${ICON.chart}<div>Ainda não há o que mostrar. Ouça algumas músicas e volte aqui!</div></div></div>`;
    return;
  }
  html += `<div class="stat-cards">
      <div class="stat-card hl"><div class="v">${fmtDur(s.totalSec)}</div><div class="l">de música ouvida</div></div>
      <div class="stat-card"><div class="v">${s.plays}</div><div class="l">reproduções</div></div>
      <div class="stat-card"><div class="v">${s.tracks}</div><div class="l">músicas diferentes</div></div>
      <div class="stat-card"><div class="v">${s.artists}</div><div class="l">artistas</div></div>
      <div class="stat-card"><div class="v">${s.streak} ${s.streak === 1 ? 'dia' : 'dias'}</div><div class="l">seguidos ouvindo música</div></div>
    </div>
    <h2>Minutos por dia</h2>
    <div class="chart">${s.days.map((d) => {
      const dt = new Date(d.day + 'T12:00');
      const lbl = s.days.length <= 7 ? wk[dt.getDay()] : (dt.getDate() % 5 === 0 || dt.getDate() === 1 ? dt.getDate() + '/' + (dt.getMonth() + 1) : '');
      return `<div class="col" title="${dt.toLocaleDateString('pt-BR')}: ${fmtDur(d.sec)}"><div class="bar-v ${d.sec ? '' : 'zero'}" style="height:${Math.max(2, (d.sec / max) * 100)}%"></div><small>${lbl}</small></div>`;
    }).join('')}</div>
    <h2>Quando você mais ouve</h2>
    <div class="hours">${s.hours.map((v, h) => `<div title="${h}h: ${fmtDur(v)}" style="opacity:${0.08 + (v / maxH) * 0.92}"></div>`).join('')}</div>
    <div class="hours-l"><span>0h</span><span>6h</span><span>12h</span><span>18h</span><span>23h</span></div>
    <p class="muted" style="font-size:13px">Seu horário favorito é por volta das <b style="color:var(--text)">${peak}h</b>.</p>
    <h2>Artistas mais ouvidos</h2>
    <div class="rank">${s.topArtists.map((a, i) => {
      const it = { kind: 'artist', id: a.id || '', title: a.name, thumb: a.thumb, subtitle: '' };
      const key = a.id ? reg(it) : '';
      return `<div class="card artist" ${key ? `data-key="${esc(key)}"` : ''}><div class="art"><img loading="lazy" src="${esc(a.thumb)}" alt=""><span class="rank-n">${i + 1}</span></div>
        <div class="c-title">${esc(a.name)}</div><div class="c-sub"><b>${a.plays}</b> reproduções · ${fmtDur(a.sec)}</div></div>`;
    }).join('')}</div>
    <h2>Músicas mais ouvidas</h2>`;
  html += trackList(s.topTracks.map((x) => x.track), { numbered: true, context: 'Mais ouvidas' });
  html += `<h2>Tocadas recentemente</h2>` + trackList(recentList, { context: 'Tocadas recentemente', compact: true });
  html += `<div class="actions" style="margin-top:26px"><button class="btn" id="clear-hist">${ICON.trash} Apagar histórico</button></div>`;
  view.innerHTML = html + '</div>';
  $('#clear-hist').onclick = async () => {
    if (!confirm('Apagar todo o histórico de reprodução? Isso zera o resumo.')) return;
    await api('/history', { method: 'DELETE' });
    route();
  };
}

const fromDownload = (d) => ({ kind: 'song', id: d.id, title: d.title, artists: d.artists?.length ? d.artists : [{ name: d.artist }], album: d.album, thumb: d.thumb, duration: d.duration });

async function renderDownloads() {
  view.innerHTML = `<div><h1 class="page-title">Baixadas</h1><div id="dl-root"><div class="loading"><div class="spinner"></div></div></div></div>`;
  renderDownloadsInto(await refreshDownloads());
  if (activeDownloads.length) startDlPolling();
}
function renderDownloadsInto(d) {
  const root = $('#dl-root');
  if (!root || !d) return;
  const cfg = window.__cfg || {};
  const lk = nextListKey();
  lists.set(lk, { tracks: d.done.map(fromDownload), context: 'Baixadas' });
  listSeq++;
  let html = `<div class="actions" style="margin:0 0 6px">
    ${d.done.length ? `<button class="btn primary" data-playall="${lk}">${ICON.play} Tocar</button><button class="btn" data-shuffleall="${lk}">${ICON.shuffle} Aleatório</button>` : ''}
    <button class="btn" id="open-folder">${ICON.folder} Abrir pasta</button>
    <span class="muted" style="font-size:13px">Formato: <b>${esc({ original: 'Original (sem perda)', flac: 'FLAC', mp3: 'MP3 320' }[cfg.format] || '')}</b> · tocam offline</span></div>`;
  const bytes = d.done.reduce((n, x) => n + (x.size || 0), 0);
  if (d.done.length) {
    const top = [...d.done].sort((a, b) => (b.size || 0) - (a.size || 0)).slice(0, 5);
    html += `<details class="dl-space"><summary><b>${sizeText(bytes)}</b> usados por ${d.done.length} músicas</summary><p class="muted">As que mais ocupam espaço:</p>${top.map((x) => `<div>${esc(x.title)} <span class="muted">${esc(x.artist)}, ${sizeText(x.size || 0)}</span></div>`).join('')}</details>`;
  }
  const busy = new Set(d.active.map((a) => a.id));
  const gone = (d.missing || []).filter((x) => !busy.has(x.id));
  if (gone.length) html += `<div class="setting dl-gone"><h3>${gone.length} música(s) sumiram da pasta</h3><p>O Sonora lembra delas, mas os arquivos não estão mais no PC. Baixar de novo usa a internet e pode demorar.</p>
    <div class="inline"><button class="btn primary" id="dl-again">${ICON.dl} Baixar todas de novo</button><button class="btn" id="dl-list">Ver a lista</button></div><div id="dl-names" hidden>${gone.map((x) => `<div>${esc(x.title)} <span class="muted">${esc(x.artist || '')}</span></div>`).join('')}</div></div>`;
  if (d.active.length) {
    const failed = d.active.filter((a) => a.status === 'erro').length;
    html += `<div class="shelf-head"><h2>Baixando</h2>${failed ? '<button id="dl-clear-failed">Limpar com erro</button>' : ''}</div>` + d.active.map((a) => `<div class="dl-item"><img src="${esc(bigThumb(a.track.thumb, 120))}" alt="">
      <div style="min-width:0"><div class="q-title">${esc(a.track.title)}</div><div class="q-sub">${esc(artistNames(a.track))}</div></div>
      <div>${a.status === 'erro' ? `<span style="color:#ff8a9e;font-size:13px">Erro: ${esc(a.error)}</span>` : `<div class="bar"><div style="width:${Math.round(a.progress * 100)}%"></div></div><div class="q-sub" style="margin-top:4px">${esc(a.status)}</div>`}</div>
      <span class="dl-btns">${a.status === 'erro' ? `<button class="icon-btn" data-dl-retry="${esc(a.id)}" title="Tentar de novo">${ICON.retry}</button>` : ''}<button class="icon-btn" data-dl-cancel="${esc(a.id)}" title="${a.status === 'erro' ? 'Remover' : 'Cancelar'}">${ICON.x}</button></span></div>`).join('');
  }
  html += d.done.length ? `<h2>No seu PC (${d.done.length})</h2>` + d.done.map((x) => `<div class="dl-item" data-local="${esc(x.id)}"><img loading="lazy" decoding="async" src="${esc(x.thumb || '')}" alt="">
      <div style="min-width:0"><div class="q-title">${esc(x.title)}</div><div class="q-sub">${esc(x.artist)}${x.album?.name ? ' · ' + esc(x.album.name) : ''}</div></div>
      <div><span class="tag">${esc(x.codec)}${x.format === 'opus' || x.format === 'm4a' ? ' ' + x.bitrate + ' kbps' : ''}</span> <span class="tag">.${esc(x.format)}</span></div>
      <button class="icon-btn" data-rmdl="${esc(x.id)}" title="Apagar do PC">${ICON.x}</button></div>`).join('')
    : `<div class="empty">${ICON.dl}<div>Nada baixado ainda. Use o ícone de download ao lado de qualquer música.</div></div>`;
  const openList = root.querySelector('#dl-names')?.hidden === false;
  root.innerHTML = html;
  if ($('#dl-again')) {
    $('#dl-names').hidden = !openList;
    $('#dl-again').onclick = () => download(gone.map(fromDownload));
    $('#dl-list').onclick = () => { $('#dl-names').hidden = !$('#dl-names').hidden; };
  }
}

let accInfo = { loggedIn: false };
async function renderAccount() {
  const el = $('#account');
  try { accInfo = await api('/account'); } catch { accInfo = { loggedIn: false }; }
  const a = accInfo;
  const photo = me.exists && me.avatar ? me.avatar : '';
  const letter = me.exists ? initialsOf(me.name) : a.loggedIn ? (a.name || 'S')[0].toUpperCase() : '';
  el.innerHTML = `<button class="avatar-btn" id="acc-btn" title="${me.exists ? esc(me.name) : 'Conta'}">${photo ? `<img src="${esc(photo)}" alt="">` : letter || ICON.user}</button>`;
  $('#acc-btn').onclick = (e) => {
    e.stopPropagation();
    const open = document.getElementById('acc-menu');
    if (open) return open.remove();
    const m = document.createElement('div');
    m.className = 'acc-menu';
    m.id = 'acc-menu';
    m.innerHTML = `<div class="acc-head"><div class="acc-who"><span class="acc-av">${photo ? `<img src="${esc(photo)}" alt="">` : letter || ICON.user}</span><div><b>${me.exists ? esc(me.name) : 'Sonora'}</b><span>${me.exists ? 'Conta local' : 'Sem conta local'}</span></div></div></div>
      ${me.exists ? `<a href="#/settings?c=perfil">${ICON.user} Meu perfil</a>` : `<button data-wz="create">${ICON.user} Criar conta local</button>`}
      <button data-open-accounts>${ICON.user} Trocar de conta…</button>
      <a href="#/settings?c=conta">${ICON.play2} YouTube Music: ${a.expired ? 'entrar de novo' : a.loggedIn ? 'conectado' : 'conectar'}</a>
      <a href="#/personalizar">${ICON.palette} Personalizar</a>
      <a href="#/settings">${ICON.gear} Ajustes</a>
      <a href="#/stats">${ICON.chart} Replay</a>
      <a href="#/settings?c=creditos">${ICON.info} Créditos</a>
      <a href="/api/backup" download>${ICON.dl} Exportar backup</a>`;
    el.appendChild(m);
  };
}
const initialsOf = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map((s) => s[0]).join('').toUpperCase() || '?';
document.addEventListener('click', (e) => { if (!e.target.closest('#account')) document.getElementById('acc-menu')?.remove(); });

// ====================================================================
// Ajustes e personalização (categorias à esquerda, opções à direita)
// ====================================================================
const SET_CATS = [
  ['perfil', 'Meu perfil', 'user'], ['reproducao', 'Reprodução', 'play2'], ['letras', 'Letras', 'lyrics'],
  ['downloads', 'Downloads', 'dl'], ['conta', 'Contas de música', 'link'],
  ['desempenho', 'Desempenho', 'bolt'], ['dados', 'Dados e backup', 'disk'], ['atalhos', 'Atalhos', 'keys'],
  ['creditos', 'Créditos', 'heart'], ['sobre', 'Sobre', 'info'],
];
const sw = (id, title, sub, on) => `<div class="sw-row"><div class="sw-text"><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</div><label class="switch"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}><span></span></label></div>`;
const sl = (id, title, sub, min, max, step, val, unit = '') => `<div class="sl-row"><div class="sw-text"><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</div><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${val}"><span class="val" id="${id}-v">${val}${unit}</span></div>`;
const seg = (key, opts, cur) => `<div class="seg-inline" data-seg="${key}">${opts.map(([v, l]) => `<button data-v="${v}" class="${String(cur) === String(v) ? 'sel' : ''}">${l}</button>`).join('')}</div>`;
const row = (title, sub, control) => `<div class="sw-row"><div class="sw-text"><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</div>${control}</div>`;

async function renderSettings(_, params) {
  const pers = location.hash.startsWith('#/personalizar') || params?.get('c') === 'aparencia';
  const tab = PERS.tabOf(params);
  const cat = pers ? 'aparencia' : params?.get('c') || 'perfil';
  // mudou uma opção na mesma aba: redesenha sem piscar e sem pular para o topo
  const same = view.querySelector('.settings')?.dataset.tab === cat + tab ? view.scrollTop : -1;
  if (same < 0) loading();
  const here = location.hash;
  // só a aba Contas precisa saber do login: essa resposta vem do YouTube e pode demorar
  const [cfg, acc] = await Promise.all([api('/config'), cat === 'conta' ? api('/account') : null]);
  if (location.hash !== here) return; // a pessoa já foi para outra tela
  window.__cfg = cfg;
  const nav = pers ? PERS.nav(tab) : `<nav class="set-nav">${SET_CATS.map(([k, l, ic]) => `<a href="#/settings?c=${k}" class="${k === cat ? 'active' : ''}">${ICON[ic]}<span>${l}</span></a>`).join('')}</nav>`;
  const hint = '<div class="live-hint">' + ICON.sliders + ' As mudanças aparecem na hora, no app inteiro.</div>';
  let body = '';

  if (cat === 'aparencia') {
    body = PERS.body(tab);
  }

  if (cat === 'reproducao') {
    body = `<div class="setting"><h3>Reprodução</h3>
      ${sw('normalize', 'Normalizar volume', 'Músicas muito altas ficam no mesmo nível das outras', cfg.normalize)}
      ${sw('autoplay', 'Reprodução automática', 'Quando a fila acabar, continua com músicas parecidas', ui.autoplay)}
      ${IN_SHELL ? sw('notifyTrack', 'Avisar quando a música muda', 'Mostra uma notificação do Windows (só quando o Sonora não está em foco)', ui.notifyTrack) : ''}
      ${IN_SHELL ? sw('gameMode', 'Modo jogo', 'Quando o Sonora não está em foco (por exemplo atrás de um jogo), ele quase para de desenhar a tela, para não roubar FPS. A música continua tocando.', cfg.gameMode !== false) + sw('closeToTray', 'Fechar a janela continua tocando', 'O Sonora vai para a bandeja do sistema (perto do relógio) em vez de sair', cfg.closeToTray) : ''}</div>
    <div class="setting"><h3>Som</h3><p>Equalizador, velocidade, crossfade, pular silêncio e timer para dormir ficam nos botões do player.</p>
      <div class="inline"><button class="btn" id="open-fx">${ICON.sliders} Abrir equalizador e efeitos</button></div></div>
    <div class="setting"><h3>Qualidade do áudio</h3><p>As músicas vêm inteiras e sem anúncio. Quando o YouTube pede login, o Sonora busca o som pela sua conta. Ele pega o melhor arquivo que a conta libera: Opus de até 160 kbps, ou até 256 kbps com YouTube Premium. As duas próximas da fila já ficam prontas no PC. Músicas do Spotify tocam nessa mesma qualidade. Com o equalizador desligado, o som passa sem nenhum filtro.</p><a class="btn" href="#/settings?c=conta">Conectar conta</a></div>`;
  }


  if (cat === 'downloads') {
    body = `<div class="setting"><h3>Formato dos downloads</h3>
      <p>“Original” salva exatamente o arquivo do YouTube Music, sem recompressão, então não perde nada.</p>
      ${[['original', 'Original — melhor qualidade, sem recompressão (.opus / .m4a)'], ['flac', 'FLAC — sem perda a partir do original; arquivos maiores'], ['mp3', 'MP3 320 kbps — compatibilidade máxima (recomprime)']]
        .map(([v, l]) => `<label class="opt"><input type="radio" name="format" value="${v}" ${cfg.format === v ? 'checked' : ''}> <span>${l}</span></label>`).join('')}
      ${sw('embedLyrics', 'Gravar a letra dentro do arquivo', '', cfg.embedLyrics)}</div>
    <div class="setting"><h3>Pasta de downloads</h3>
      <div class="inline"><input type="text" id="downloadDir" value="${esc(cfg.downloadDir)}" style="flex:1;min-width:240px"><button class="btn" id="save-dir">Salvar</button><button class="btn" id="open-folder" title="Abrir pasta">${ICON.folder}</button></div>
      <p style="margin:10px 0 0;font-size:13px">As músicas ficam organizadas em Artista \\ Álbum \\ Música.</p></div>
    <div class="setting"><h3>Músicas guardadas</h3>
      <p>A música que toca inteira fica guardada no PC. Da próxima vez ela toca na hora, mesmo sem internet.</p>
      ${sw('keepSongs', 'Guardar o que eu ouço', 'Quando enche, sai a que você não ouve há mais tempo', cfg.keepSongs !== false)}
      <div class="inline" style="margin-top:12px"><label for="keepLimit">Espaço máximo</label><select id="keepLimit">${[1, 2, 5, 10, 20, 50].map((g) => `<option value="${g}" ${Number(cfg.keepLimitGb || 5) === g ? 'selected' : ''}>${g} GB</option>`).join('')}</select><span class="muted" id="keep-size"></span><button class="btn" id="keep-clear">Apagar as guardadas</button></div></div>`;
  }

  if (cat === 'conta') {
    body = CONTAS.youtubeCard(acc) + CONTAS.spotifyCard();
  }

  if (cat === 'dados') {
    body = `<div class="setting"><h3>Backup e restauração</h3><p>Salve suas playlists (com as fotos), favoritas e histórico num arquivo, e restaure em outro PC ou depois de reinstalar.</p>
      <div class="inline"><a class="btn" href="/api/backup" download>${ICON.dl} Exportar backup</a><button class="btn" id="bk-import">${ICON.upload} Importar backup</button></div></div>
    <div class="setting"><h3>Histórico</h3><p>O Sonora guarda, só neste PC, o que você ouviu para montar o Replay e as “Tocadas recentemente”.</p>
      <div class="inline"><a class="btn" href="#/stats">${ICON.chart} Ver Replay</a><button class="btn" id="hist-clear">${ICON.trash} Apagar histórico</button></div></div>`;
  }

  if (cat === 'atalhos') {
    const keys = [['Espaço', 'Tocar / pausar'], ['Ctrl + → / ←', 'Próxima / anterior'], ['→ / ←', 'Avançar / voltar 10 s'], ['↑ / ↓', 'Volume'], ['M', 'Mudo'], ['F', 'Favoritar'], ['S', 'Embaralhar a fila'], ['R', 'Repetir'], ['Q', 'Fila'], ['E', 'Equalizador'], ['P', 'Mini player flutuante'], ['I', 'Informações técnicas'], ['L', 'Repetir um trecho: começo, fim, parar'], ['Ctrl + K', 'Caixa de comandos'], ['Ctrl + F', 'Buscar'], ['Ctrl + L', 'Letra em tela cheia'], ['Esc', 'Fecha a tela de reprodução'], ['Clique direito', 'Menu da música']];
    body = `<div class="setting"><h3>Atalhos de teclado</h3><p>As teclas de mídia do teclado também funcionam.</p>
      ${keys.map(([k, d]) => `<div class="sw-row"><div class="sw-text"><b>${d}</b></div><kbd>${k}</kbd></div>`).join('')}</div>`;
  }

  if (cat === 'sobre') {
    body = `<div class="setting"><div class="about-logo"><img src="icon.svg" alt=""><div><b>Sonora</b><br><span class="muted">Player de YouTube Music para PC</span></div></div>
      <p>Cliente não oficial, sem ligação com o Google, o YouTube ou o BitChord. O visual se inspira no Spotify e no BitChord.</p>
      <p style="margin:0;font-size:13px">Feito com <a class="link" href="https://github.com/LuanRT/YouTube.js" target="_blank">youtubei.js</a> (MIT), letras do <a class="link" href="https://lrclib.net" target="_blank">LRCLIB</a>, conversão com ffmpeg e a fonte Inter (SIL OFL).</p></div>`;
  }

  if (cat === 'perfil') {
    body = me.exists
      ? `<div class="setting"><h3>Minha conta local</h3><p>Sua conta fica só neste PC: não tem senha e nada é enviado para a internet.</p>
          <div class="profile-card">
            <div class="pf-avatar" id="pf-avatar">${me.avatar ? `<img src="${esc(me.avatar)}" alt="">` : esc(initialsOf(me.name))}</div>
            <div class="pf-fields">
              <label for="pf-name">Nome</label>
              <input type="text" id="pf-name" maxlength="40" value="${esc(me.name)}" placeholder="Seu nome">
              <div class="inline" style="margin-top:12px"><button class="btn primary" id="pf-save">Salvar nome</button><button class="btn" id="pf-photo">${ICON.camera} Trocar foto</button>${me.avatar ? `<button class="btn" id="pf-photo-rm">${ICON.trash} Remover foto</button>` : ''}</div>
              <span class="mini-hint" style="display:block;margin-top:10px">Conta criada em ${new Date(me.createdAt).toLocaleDateString('pt-BR')}.</span>
            </div></div></div>
        <div class="setting"><h3>Configuração inicial</h3><p>Refaça o passo a passo: perfil, visual, som e página inicial.</p><button class="btn" id="pf-wizard">${ICON.sliders} Refazer configuração</button></div>
        <div class="setting"><h3>Excluir conta local</h3><p>Apaga só o nome e a foto de perfil. Suas playlists, favoritas, histórico e músicas baixadas continuam.</p><button class="btn" id="pf-delete">${ICON.trash} Excluir conta local</button></div>`
      : `<div class="setting"><h3>Crie sua conta local</h3><p>Escolha um nome e uma foto, e configure o Sonora do seu jeito logo de início. Tudo fica só neste PC.</p><button class="btn primary" id="pf-create">${ICON.user} Criar conta local</button></div>`;
  }

  if (cat === 'letras') {
    const repo = await api('/lyrics-repo').catch(() => ({ items: [], providers: {} }));
    const lp = cfg.lyricsProviders || {};
    body = `<div class="setting"><h3>De onde vêm as letras</h3><p>O app procura em todos os provedores ligados e fica com a melhor letra (tempo por palavra primeiro, depois tempo por linha). Dá para trocar a fonte de uma música na tela cheia.</p>
        ${[['lrcred', 'lrc.red', 'Tempo real de cada palavra, em muitas músicas'], ['lrclib', 'LRCLIB', 'Letras sincronizadas, banco aberto e gratuito'], ['netease', 'NetEase', 'Muitas letras sincronizadas, inclusive de músicas internacionais'], ['youtube', 'YouTube Music', 'Letra simples, direto do YouTube Music'], ['lyricsovh', 'Lyrics.ovh', 'Letra simples, banco aberto']]
          .map(([k, n, d]) => sw('lp-' + k, n, d, lp[k] !== false)).join('')}</div>
      <div class="setting"><h3>Sincronia</h3>
        ${sl('lyricsDelay', 'Adiantar a letra em todas as músicas', 'Número positivo mostra a letra mais cedo, negativo mais tarde. Cada música também tem o seu ajuste na tela da letra.', -1500, 1500, 50, cfg.lyricsDelay || 0, ' ms')}</div>
      <div class="setting"><h3>Repositório de letras</h3><p>${repo.items.length ? `<b>${repo.items.length}</b> letras salvas neste PC (abrem na hora e funcionam sem internet).` : 'Nenhuma letra salva ainda. Elas são guardadas aqui conforme você ouve.'}</p>
        ${sw('saveLrc', 'Gravar um .lrc ao lado de cada música baixada', 'Outros players também mostram a letra sincronizada', cfg.saveLrc !== false)}
        <div class="inline" style="margin-top:10px"><button class="btn" id="lr-export">${ICON.dl} Exportar todas para a pasta de downloads</button><button class="btn" id="lr-clear">${ICON.trash} Limpar repositório</button></div>
        ${repo.items.length ? `<div class="repo-list">${repo.items.slice(0, 12).map((x) => `<div class="repo-item"><b>${esc(x.title || x.id)}</b><span>${esc(x.artist)}</span><em>${esc(repo.providers[x.provider] || (x.provider === 'custom' ? 'Sua letra' : x.provider))}${x.synced ? ' · sincronizada' : ''}</em></div>`).join('')}</div>` : ''}</div>`;
  }

  if (cat === 'desempenho') {
    body = `<div class="setting"><h3>Modo de desempenho</h3><p>Escolha entre o visual mais bonito e o app mais leve. Você ainda pode ajustar cada detalhe em Personalizar.</p>
      <div class="choices">${[['bonito', 'Bonito', 'Vidro líquido, animações e fundo da capa'], ['equilibrado', 'Equilibrado', 'Vidro fosco, menos desfoque'], ['leve', 'Leve', 'Opaco, sem desfoque e sem animações']]
        .map(([k, n, d]) => `<button class="choice" data-perf="${k}"><div class="pv ${k === 'bonito' ? 'liquid' : k === 'equilibrado' ? 'frosted' : 'opaque'}"><i></i></div><b>${n}</b><span>${d}</span></button>`).join('')}</div></div>
      <div class="setting"><h3>Ajustes finos</h3>
        ${sw('autoPerf', 'Desempenho automático', 'Com o PC ocupado (jogo aberto), tira brilho e transparência sozinho', ui.autoPerf)}
        ${sw('reduceBlur', 'Reduzir desfoque', 'Desliga o vidro: é o que mais pesa em PCs fracos', ui.reduceBlur)}
        ${sw('reduceMotion', 'Reduzir animações', '', ui.reduceMotion)}
        ${row('Fundo', 'Fundo "capa da música" usa mais processamento', seg('bg', [['cover', 'Capa'], ['gradient', 'Degradê'], ['solid', 'Sólido'], ['none', 'Preto']], ui.bg))}</div>
      <div class="setting"><h3>Já otimizado por padrão</h3><p style="margin:0">Respostas guardadas em cache, compressão das páginas, capas em tamanho pequeno nas listas, imagens carregadas só quando aparecem e letras salvas no PC.</p></div>`;
  }

  if (cat === 'creditos') body = creditsHTML();
  if (cat === 'sobre') body = MOD.aboutBeta() + body;

  view.innerHTML = `<div><h1 class="page-title">${pers ? 'Personalizar' : cat === 'creditos' ? 'Créditos' : 'Ajustes'}</h1><div class="settings-wrap">${nav}<div class="settings" data-tab="${cat + tab}">${body}</div></div></div>`;
  if (same > 0) view.scrollTop = same;
  wireSettings(cat, cfg);
  wireSettingsExtra(cat, cfg);
  if (MOD.isNewCat(cat)) MOD.renderCat(cat, view.querySelector('.settings'), cfg);
  if (cat === 'sobre') MOD.wireAbout(view.querySelector('.settings'));
  const set = view.querySelector('.settings');
  if (!pers) set?.classList.toggle('cols', set.querySelectorAll(':scope > .setting').length > 2);
}

// ====================================================================
// Créditos
// ====================================================================
function creditsHTML() {
  const people = [
    ['credits/overtakers.webp', 'Team OverTakers', 'Liberou a beta fechada · Development Team', 'logo'],
    ['credits/team77.png', 'Team77 Devs', 'Apoio no desenvolvimento', 'logo'],
    ['credits/cruzx7.jpg', 'Cruzx7', 'Apoio e testes', 'photo'],
  ];
  return `<div class="credits-hero"><div class="about-logo"><img src="icon.svg" alt=""><div><b>Sonora</b><br><span class="muted">Player de YouTube Music para PC</span></div></div>
      <p>Feito com carinho por quem acredita que música boa merece um app bonito.</p>
      <div class="beta-pill">${ICON.spark}<span>${esc(MOD.betaLine)}</span></div></div>
    <div class="credits-grid">
      <div class="credit-card claude"><div class="cr-img spark">${ICON.spark}</div><div><b>Claude</b><span>Programação e design do app, a pedido da equipe</span><em>IA da Anthropic</em></div></div>
      ${people.map(([img, name, role, kind]) => `<div class="credit-card"><div class="cr-img ${kind}"><img src="${img}" alt="${esc(name)}"></div><div><b>${esc(name)}</b><span>${esc(role)}</span></div></div>`).join('')}
    </div>
    <div class="setting"><h3>Agradecimentos</h3><p style="margin:0;font-size:13px">Inspirações de visual: Spotify e BitChord. Tecnologias abertas: <a class="link" href="https://github.com/LuanRT/YouTube.js" target="_blank">youtubei.js</a>, <a class="link" href="https://github.com/yt-dlp/yt-dlp" target="_blank">yt-dlp</a>, letras do <a class="link" href="https://lrclib.net" target="_blank">LRCLIB</a>, ffmpeg e a fonte Inter. O Sonora é um cliente não oficial e não tem ligação com o Google, o YouTube, o Spotify ou o BitChord.</p></div>`;
}

function wireSettingsExtra(cat, cfg) {
  const root = view.querySelector('.settings');
  const reload = () => renderSettings(null, new URLSearchParams(location.hash.split('?')[1] || ''));
  const save = async (patch) => { window.__cfg = await api('/config', { method: 'POST', body: patch }); toast('Salvo'); };

  if (cat === 'perfil') {
    root.querySelector('#pf-create')?.addEventListener('click', () => openWizard());
    root.querySelector('#pf-wizard')?.addEventListener('click', () => openWizard({ edit: true }));
    root.querySelector('#pf-save')?.addEventListener('click', async () => {
      try { me = await api('/profile', { method: 'POST', body: { name: $('#pf-name').value } }); toast('Nome salvo'); renderAccount(); reload(); } catch (e) { toast(e.message); }
    });
    root.querySelector('#pf-photo')?.addEventListener('click', () => pickAvatar(async (dataUrl) => {
      me = await api('/profile/avatar', { method: 'POST', body: { dataUrl } }); toast('Foto atualizada'); renderAccount(); reload();
    }));
    root.querySelector('#pf-photo-rm')?.addEventListener('click', async () => { me = await api('/profile/avatar', { method: 'DELETE' }); toast('Foto removida'); renderAccount(); reload(); });
    root.querySelector('#pf-delete')?.addEventListener('click', async () => {
      if (!confirm('Excluir a conta local? Só o nome e a foto são apagados; playlists, favoritas e downloads continuam.')) return;
      await api('/profile', { method: 'DELETE' }); me = { exists: false }; toast('Conta excluída'); renderAccount(); reload();
    });
  }

  if (cat === 'letras') {
    for (const p of ['lrcred', 'lrclib', 'netease', 'youtube', 'lyricsovh']) {
      root.querySelector('#lp-' + p)?.addEventListener('change', (e) => { const lp = { ...(window.__cfg.lyricsProviders || {}), [p]: e.target.checked }; save({ lyricsProviders: lp }); });
    }
    root.querySelector('#saveLrc')?.addEventListener('change', (e) => save({ saveLrc: e.target.checked }));
    const d = root.querySelector('#lyricsDelay');
    if (d) {
      d.oninput = () => { root.querySelector('#lyricsDelay-v').textContent = d.value + ' ms'; window.__cfg.lyricsDelay = Number(d.value); };
      d.onchange = () => save({ lyricsDelay: Number(d.value) });
    }
    root.querySelector('#lr-export')?.addEventListener('click', async () => { const r = await api('/lyrics-repo/export', { method: 'POST' }); toast(`${r.exported} letras exportadas para ${r.dir}`); });
    root.querySelector('#lr-clear')?.addEventListener('click', async () => {
      if (!confirm('Limpar o repositório de letras? Suas letras importadas e ajustes de tempo são mantidos.')) return;
      const r = await api('/lyrics-repo', { method: 'DELETE' }); toast(`${r.cleared} letras limpas`); lyr.id = null; reload();
    });
  }

  if (cat === 'aparencia') PERS.wire(PERS.tabOf(new URLSearchParams(location.hash.split('?')[1] || '')), root, reload);

  if (cat === 'desempenho') {
    root.querySelectorAll('[data-perf]').forEach((b) => b.onclick = () => {
      const k = b.dataset.perf;
      if (k === 'bonito') setUI({ surface: 'liquid', glass: 60, reduceBlur: false, reduceMotion: false, bg: 'cover' });
      if (k === 'equilibrado') setUI({ surface: 'frosted', glass: 35, grain: false, reduceBlur: false, reduceMotion: false, bg: 'gradient' });
      if (k === 'leve') setUI({ surface: 'opaque', reduceBlur: true, reduceMotion: true, bg: 'solid' });
      toast(`Modo ${k === 'bonito' ? 'bonito' : k === 'leve' ? 'leve' : 'equilibrado'} aplicado`);
      reload();
    });
  }
}

// ====================================================================
// Conta local: foto, assistente de criação e sincronização das preferências
// ====================================================================
let me = { exists: false };
async function loadProfile() { try { me = await api('/profile'); } catch { me = { exists: false }; } return me; }

function pickAvatar(onData) {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = 'image/png,image/jpeg,image/webp,image/gif';
  inp.onchange = async () => {
    const f = inp.files?.[0];
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) return toast('Imagem muito grande');
    try { onData(await squareImage(f, 512)); } catch { toast('Não consegui abrir essa imagem'); }
  };
  inp.click();
}

// guarda as escolhas de aparência na conta (sobrevivem a reinstalar o app)
let uiSyncT;
onUI((u) => { if (!me.exists) return; clearTimeout(uiSyncT); uiSyncT = setTimeout(() => api('/profile', { method: 'POST', body: { ui: u } }).catch(() => {}), 600); });

let wz = null;
function openWizard({ edit = false } = {}) {
  if (document.getElementById('wizard')) return;
  const snapshot = JSON.stringify(ui);
  const draft = { name: me.exists ? me.name : '', avatar: null, removeAvatar: false, normalize: window.__cfg?.normalize ?? true, crossfade: (typeof fx !== 'undefined' ? fx.fade : 3), format: window.__cfg?.format || 'original' };
  const steps = edit ? ['perfil', 'visual', 'som', 'fim'] : ['oi', 'perfil', 'visual', 'som', 'fim'];
  let i = 0;
  const el = document.createElement('div');
  el.id = 'wizard';
  el.className = 'wizard';
  document.body.appendChild(el);

  const avatarHTML = () => {
    const src = draft.avatar || (!draft.removeAvatar && me.exists && me.avatar) || '';
    return src ? `<img src="${esc(src)}" alt="">` : esc(initialsOf(draft.name || '?'));
  };
  const surfaces = [['liquid', 'Vidro líquido'], ['frosted', 'Fosco'], ['opaque', 'Opaco']];
  const render = () => {
    const step = steps[i];
    const dots = steps.map((_, k) => `<i class="${k === i ? 'on' : k < i ? 'done' : ''}"></i>`).join('');
    let inner = '';
    if (step === 'oi') inner = `<div class="wz-hero"><img src="icon.svg" alt=""><h1>Bem-vindo ao Sonora</h1>
        <p>Vamos criar sua conta local e deixar o app com a sua cara. Leva menos de um minuto, e tudo fica só neste PC.</p>
        <div class="wz-credit"><img src="credits/team77.png" alt=""><img src="credits/overtakers.webp" alt=""><img src="credits/cruzx7.jpg" alt=""><span>Feito por Team77 Devs, OverTakers e Cruzx7, com Claude</span></div></div>`;
    if (step === 'perfil') inner = `<h2>Seu perfil</h2><p class="wz-sub">Como você quer aparecer no app?</p>
        <div class="wz-profile"><button class="wz-avatar" id="wz-av" title="Escolher foto">${avatarHTML()}<span class="wz-cam">${ICON.camera}</span></button>
        <div style="flex:1"><label>Nome</label><input id="wz-name" type="text" maxlength="40" placeholder="Como devemos te chamar?" value="${esc(draft.name)}" autofocus>
        <div class="inline" style="margin-top:10px"><button class="btn small" id="wz-photo">${ICON.camera} Escolher foto</button>${(draft.avatar || (me.exists && me.avatar && !draft.removeAvatar)) ? '<button class="btn small" id="wz-photo-rm">Remover</button>' : ''}</div></div></div>`;
    if (step === 'visual') inner = `<h2>Visual</h2><p class="wz-sub">Dá para mudar tudo isso depois, em Ajustes. O fundo já mostra o resultado.</p>
        <h4>Estilo</h4><div class="wz-row">${surfaces.map(([k, n]) => `<button class="wz-chip ${ui.surface === k ? 'sel' : ''}" data-s="${k}">${n}</button>`).join('')}</div>
        <h4>Cor de destaque</h4><div class="swatches">${Object.entries(THEMES).map(([n, c]) => `<button title="${n}" data-a="${n}" class="${ui.accent === n ? 'sel' : ''}" style="background:${c}"></button>`).join('')}
          <button title="Cor da capa" data-a="Cor da capa" class="${ui.accent === 'Cor da capa' ? 'sel' : ''}" style="background:conic-gradient(from 90deg,#ff5f7e,#ffb340,#5fe07f,#4aa3ff,#c084fc,#ff5f7e)"></button></div>
        <h4>Fundo</h4><div class="wz-row">${[['cover', 'Capa da música'], ['gradient', 'Degradê'], ['solid', 'Cor sólida'], ['none', 'Preto']].map(([k, n]) => `<button class="wz-chip ${ui.bg === k ? 'sel' : ''}" data-b="${k}">${n}</button>`).join('')}</div>
        ${ui.bg === 'gradient' ? `<div class="grad-choices" style="grid-template-columns:repeat(4,1fr)">${Object.entries(GRADIENTS).map(([k, [n, g]]) => `<button data-g="${k}" class="${ui.bgGradient === k ? 'sel' : ''}" style="background:${g}">${n}</button>`).join('')}</div>` : ''}
        <h4>Cantos</h4><div class="wz-row">${[['reto', 'Retos'], ['media', 'Médios'], ['redondo', 'Redondos']].map(([k, n]) => `<button class="wz-chip ${ui.round === k ? 'sel' : ''}" data-r="${k}">${n}</button>`).join('')}</div>`;
    if (step === 'som') inner = `<h2>Som e início</h2><p class="wz-sub">Como o app deve tocar e abrir.</p>
        ${sw('wz-norm', 'Normalizar volume', 'Músicas muito altas ficam no mesmo nível das outras', draft.normalize)}
        ${sw('wz-auto', 'Reprodução automática', 'Quando a fila acabar, continua com músicas parecidas', ui.autoplay)}
        ${sl('wz-fade', 'Crossfade', 'Uma música entra enquanto a outra termina (0 desliga)', 0, 12, 1, draft.crossfade, ' s')}
        ${row('Página inicial', '', seg('wz-start', [['home', 'Início'], ['search', 'Explorar'], ['library', 'Biblioteca']], ui.startPage))}
        ${row('Downloads', 'Original não perde qualidade', seg('wz-format', [['original', 'Original'], ['flac', 'FLAC'], ['mp3', 'MP3 320']], draft.format))}`;
    if (step === 'fim') inner = `<div class="wz-hero"><div class="wz-avatar big">${avatarHTML()}</div><h1>Tudo pronto${draft.name ? ', ' + esc(draft.name.split(' ')[0]) : ''}!</h1>
        <p>Sua conta local está configurada. Você pode mudar nome, foto e qualquer preferência quando quiser em <b>Ajustes</b>.</p></div>`;

    el.innerHTML = `<div class="wz-card"><button class="wz-x" id="wz-skip" title="${edit ? 'Fechar' : 'Agora não'}">${ICON.x}</button>
      <div class="wz-body">${inner}</div>
      <div class="wz-foot"><div class="wz-dots">${dots}</div>
        <div class="wz-btns">${i > 0 ? '<button class="btn" id="wz-back">Voltar</button>' : (edit ? '' : '<button class="btn" id="wz-later">Agora não</button>')}
          <button class="btn primary" id="wz-next">${step === 'oi' ? 'Começar' : step === 'fim' ? (edit ? 'Salvar' : 'Começar a ouvir') : 'Continuar'}</button></div></div></div>`;
    wire();
  };

  const finish = async () => {
    const name = draft.name.trim();
    if (!name) { i = steps.indexOf('perfil'); render(); toast('Escolha um nome para a conta'); return; }
    try {
      me = await api('/profile', { method: 'POST', body: { name, ui: { ...ui }, setupDone: true, prefs: { normalize: draft.normalize, crossfade: draft.crossfade, format: draft.format } } });
      if (draft.avatar) me = await api('/profile/avatar', { method: 'POST', body: { dataUrl: draft.avatar } });
      else if (draft.removeAvatar) me = await api('/profile/avatar', { method: 'DELETE' });
      await api('/config', { method: 'POST', body: { normalize: draft.normalize, format: draft.format } });
      window.__cfg = { ...(window.__cfg || {}), normalize: draft.normalize, format: draft.format };
      player.normalize = draft.normalize; player.applyVolume();
      fx.fade = draft.crossfade; saveFx();
      close();
      toast(edit ? 'Configuração salva' : `Conta criada! Bem-vindo, ${name.split(' ')[0]}`);
      renderAccount();
      if (location.hash.startsWith('#/home') || location.hash === '#/' || !location.hash) route();
    } catch (e) { toast(e.message); }
  };
  const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 250); wz = null; };
  const cancel = () => { if (edit) { /* mantém o que já foi mexido */ } else { try { localStorage.setItem('wz-skip', '1'); } catch {} setUI(JSON.parse(snapshot)); } close(); };
  wz = { close };

  function wire() {
    const step = steps[i];
    const q = (s) => el.querySelector(s);
    q('#wz-skip').onclick = cancel;
    q('#wz-later')?.addEventListener('click', cancel);
    q('#wz-back')?.addEventListener('click', () => { i--; render(); });
    q('#wz-next').onclick = () => {
      if (step === 'perfil') { draft.name = q('#wz-name').value.trim(); if (!draft.name) return toast('Escolha um nome para continuar'); }
      if (step === 'fim') return finish();
      i++; render();
    };
    if (step === 'perfil') {
      const nm = q('#wz-name');
      nm.focus();
      nm.oninput = () => { draft.name = nm.value; if (!draft.avatar && !(me.exists && me.avatar && !draft.removeAvatar)) q('#wz-av').firstChild.textContent = initialsOf(draft.name || '?'); };
      nm.onkeydown = (e) => { if (e.key === 'Enter') q('#wz-next').click(); };
      const pick = () => pickAvatar((d) => { draft.avatar = d; draft.removeAvatar = false; draft.name = nm.value; render(); });
      q('#wz-av').onclick = pick; q('#wz-photo').onclick = pick;
      q('#wz-photo-rm')?.addEventListener('click', () => { draft.avatar = null; draft.removeAvatar = true; draft.name = nm.value; render(); });
    }
    if (step === 'visual') {
      el.querySelectorAll('[data-s]').forEach((b) => b.onclick = () => { setUI({ surface: b.dataset.s }); render(); });
      el.querySelectorAll('[data-a]').forEach((b) => b.onclick = () => { setUI({ accent: b.dataset.a }); if (b.dataset.a === 'Cor da capa') applyArtworkColors(player.current); render(); });
      el.querySelectorAll('[data-b]').forEach((b) => b.onclick = () => { setUI({ bg: b.dataset.b }); render(); });
      el.querySelectorAll('[data-g]').forEach((b) => b.onclick = () => { setUI({ bgGradient: b.dataset.g }); render(); });
      el.querySelectorAll('[data-r]').forEach((b) => b.onclick = () => { setUI({ round: b.dataset.r }); render(); });
    }
    if (step === 'som') {
      q('#wz-norm').onchange = (e) => { draft.normalize = e.target.checked; };
      q('#wz-auto').onchange = (e) => setUI({ autoplay: e.target.checked });
      const f = q('#wz-fade');
      f.oninput = () => { draft.crossfade = Number(f.value); q('#wz-fade-v').textContent = f.value + ' s'; };
      el.querySelector('[data-seg="wz-start"]').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; setUI({ startPage: b.dataset.v }); el.querySelectorAll('[data-seg="wz-start"] button').forEach((x) => x.classList.toggle('sel', x === b)); };
      el.querySelector('[data-seg="wz-format"]').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; draft.format = b.dataset.v; el.querySelectorAll('[data-seg="wz-format"] button').forEach((x) => x.classList.toggle('sel', x === b)); };
    }
  }
  render();
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-wz]')) { document.getElementById('acc-menu')?.remove(); openWizard(); } });

function wireSettings(cat, cfg) {
  const root = view.querySelector('.settings');
  const reload = () => renderSettings(null, new URLSearchParams(location.hash.split('?')[1] || ''));
  const save = async (patch) => { window.__cfg = await api('/config', { method: 'POST', body: patch }); player.normalize = window.__cfg.normalize; player.applyVolume(); toast('Salvo'); };
  const toggles = { pulse: 'check', pulseAmt: 'range', glass: 'range', grain: 'check', bgDim: 'range', bgBlur: 'range', cardSize: 'range', lyricsSize: 'range', lyricsAuto: 'check', lyricsBlur: 'check', reduceMotion: 'check', reduceBlur: 'check', homeChips: 'check', homeTiles: 'check', hideRecents: 'check', autoplay: 'check', autoPerf: 'check', notifyTrack: 'check', playerSize: 'range', textSize: 'range', fpBlur: 'range', fpLight: 'range', queueCover: 'check', tint: 'range', panelDark: 'range', roundPx: 'range', lyricsGap: 'range' };

  // controles que mudam uma opção de aparência
  for (const [id, kind] of Object.entries(toggles)) {
    const el = root.querySelector('#' + id);
    if (!el) continue;
    el.oninput = () => {
      const v = kind === 'check' ? el.checked : Number(el.value);
      setUI({ [id]: v });
      const out = root.querySelector('#' + id + '-v');
      if (out) out.textContent = el.value + ({ pulseAmt: '%', glass: '%', bgDim: '%', lyricsSize: '%', bgBlur: ' px', cardSize: ' px', playerSize: ' px', fpBlur: ' px', textSize: '%', fpLight: '%', tint: '%', panelDark: '%', lyricsGap: '%', roundPx: ' px' }[id] || '');
    };
  }
  root.querySelectorAll('[data-seg]').forEach((g) => g.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const key = g.dataset.seg;
    const val = b.dataset.v;
    setUI({ [key]: key === 'round' || key === 'density' || key === 'sidebar' || key === 'player' || key === 'font' || key === 'startPage' ? val : val });
    g.querySelectorAll('button').forEach((x) => x.classList.toggle('sel', x === b));
  });
  root.querySelectorAll('[data-surface]').forEach((b) => b.onclick = () => { setUI({ surface: b.dataset.surface }); reload(); });
  root.querySelectorAll('[data-bg]').forEach((b) => b.onclick = () => { setUI({ bg: b.dataset.bg }); reload(); });
  root.querySelectorAll('[data-grad]').forEach((b) => b.onclick = () => { setUI({ bgGradient: b.dataset.grad }); reload(); });
  root.querySelectorAll('[data-solid]').forEach((b) => b.onclick = () => { setUI({ bgColor: b.dataset.solid }); reload(); });
  root.querySelector('#bg-color')?.addEventListener('input', (e) => setUI({ bgColor: e.target.value }));
  root.querySelectorAll('[data-accent]').forEach((b) => b.onclick = () => {
    setUI({ accent: b.dataset.accent });
    if (b.dataset.accent === 'Cor da capa') applyArtworkColors(player.current);
    root.querySelectorAll('[data-accent], .picker').forEach((x) => x.classList.remove('sel'));
    b.classList.add('sel');
  });
  root.querySelector('#accent-custom')?.addEventListener('input', (e) => {
    setUI({ accent: 'Personalizada', accentCustom: e.target.value });
    root.querySelectorAll('[data-accent]').forEach((x) => x.classList.remove('sel'));
    e.target.parentElement.classList.add('sel');
  });
  root.querySelector('#bg-upload')?.addEventListener('click', () => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/png,image/jpeg,image/webp,image/gif';
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return;
      if (f.size > 20 * 1024 * 1024) return toast('Imagem muito grande (máximo 20 MB)');
      try {
        const dataUrl = f.type === 'image/gif' ? await fileToDataURL(f) : await resizedImage(f, 2560);
        const r = await api('/background', { method: 'POST', body: { dataUrl } });
        setUI({ bg: 'image', bgVersion: r.v });
        toast('Papel de parede aplicado');
        reload();
      } catch (e) { toast(e.message || 'Não consegui usar essa imagem'); }
    };
    inp.click();
  });
  root.querySelector('#bg-remove')?.addEventListener('click', async () => { await api('/background', { method: 'DELETE' }); setUI({ bg: 'cover', bgVersion: Date.now() }); toast('Imagem removida'); reload(); });
  root.querySelector('#ui-reset')?.addEventListener('click', () => { if (confirm('Restaurar toda a aparência ao padrão?')) { resetUI(); toast('Aparência restaurada'); reload(); } });

  // reprodução / downloads
  root.querySelector('#normalize')?.addEventListener('change', (e) => save({ normalize: e.target.checked }));
  root.querySelector('#closeToTray')?.addEventListener('change', (e) => save({ closeToTray: e.target.checked }));
  root.querySelector('#gameMode')?.addEventListener('change', (e) => save({ gameMode: e.target.checked }));
  root.querySelector('#embedLyrics')?.addEventListener('change', (e) => save({ embedLyrics: e.target.checked }));
  root.querySelectorAll('input[name=format]').forEach((r) => r.onchange = () => save({ format: r.value }));
  root.querySelector('#save-dir')?.addEventListener('click', () => save({ downloadDir: $('#downloadDir').value.trim() }));
  root.querySelector('#keepSongs')?.addEventListener('change', (e) => save({ keepSongs: e.target.checked }));
  if (root.querySelector('#keep-size')) {
    const show = (d) => { const el = root.querySelector('#keep-size'); if (d && el) el.textContent = `${d.ids.length} ${d.ids.length === 1 ? 'música' : 'músicas'}, ${d.size < 1e9 ? Math.round(d.size / 1e6) + ' MB' : (d.size / 1e9).toFixed(1).replace('.', ',') + ' GB'}`; };
    refreshSaved().then(show);
    root.querySelector('#keepLimit').onchange = async (e) => { try { await api('/guardadas/limite', { method: 'POST', body: { gb: Number(e.target.value) } }); toast('Salvo'); show(await refreshSaved()); } catch (x) { toast(x.message); } };
    root.querySelector('#keep-clear').onclick = async (e) => {
      const b = e.currentTarget;
      if (!b.dataset.ok) { b.dataset.ok = 1; b.textContent = 'Apagar mesmo?'; setTimeout(() => { delete b.dataset.ok; b.textContent = 'Apagar as guardadas'; }, 4000); return; }
      await api('/guardadas/limpar', { method: 'POST' }).catch((x) => toast(x.message));
      show(await refreshSaved()); toast('Guardadas apagadas. As baixadas continuam.');
    };
  }
  root.querySelector('#open-fx')?.addEventListener('click', () => togglePop('#fx-panel'));

  // conta
  if (cat === 'conta') CONTAS.wire(root);
  root.querySelector('#connect')?.addEventListener('click', async (e) => {
    e.target.disabled = true; e.target.textContent = 'Conectando…';
    try {
      const info = await api('/account/cookie', { method: 'POST', body: { cookie: $('#cookie').value } });
      toast(`Conectado: ${info.name || 'conta'}`);
      renderAccount(); reload();
    } catch (err) { toast(err.message); e.target.disabled = false; e.target.textContent = 'Conectar'; }
  });
  root.querySelector('#google-login')?.addEventListener('click', async (e) => {
    const btn = e.target, box = root.querySelector('#google-box');
    btn.disabled = true; box.textContent = 'Pedindo o código ao Google…';
    try {
      const g = await api('/account/google/start', { method: 'POST' });
      box.innerHTML = `<p>1. Abra <a href="#" id="g-open" class="link">google.com/device</a> (abre no seu navegador).<br>2. Digite este código e entre na sua conta:</p><div style="font-size:28px;font-weight:700;letter-spacing:3px;margin:8px 0">${esc(g.code)}</div><p class="muted" id="g-state">Esperando você confirmar no Google…</p>`;
      box.querySelector('#g-open').onclick = (ev) => { ev.preventDefault(); api('/open-url', { method: 'POST', body: { url: 'https://www.google.com/device' } }).catch(() => {}); };
      api('/open-url', { method: 'POST', body: { url: 'https://www.google.com/device' } }).catch(() => {});
      for (let i = 0; i < 200; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        if (!box.isConnected) return;
        const s = await api('/account/google/status');
        if (s.state === 'ok') { toast(`Conectado: ${s.account?.name || 'conta do Google'}`); renderAccount(); reload(); return; }
        if (s.state === 'error') throw new Error(s.error || 'O Google recusou o login.');
      }
      throw new Error('O código expirou. Tente de novo.');
    } catch (err) { box.textContent = ''; toast(err.message); btn.disabled = false; }
  });
  root.querySelector('#logout')?.addEventListener('click', async () => { await api('/account/logout', { method: 'POST' }); toast('Conta desconectada'); renderAccount(); reload(); });

  // dados
  root.querySelector('#hist-clear')?.addEventListener('click', async () => { if (confirm('Apagar todo o histórico de reprodução?')) { await api('/history', { method: 'DELETE' }); toast('Histórico apagado'); } });
  root.querySelector('#bk-import')?.addEventListener('click', () => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'application/json,.json';
    inp.onchange = async () => {
      try {
        const data = JSON.parse(await inp.files[0].text());
        const r = await api('/backup', { method: 'POST', body: data });
        toast(`Restaurado: ${r.playlists} playlists, ${r.favorites} favoritas, ${r.plays} reproduções`);
        await Promise.all([loadMyPlaylists(), loadFavorites()]);
      } catch (e) { toast(e.message.includes('JSON') ? 'Arquivo inválido' : e.message); }
    };
    inp.click();
  });
}
const fileToDataURL = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
/** Reduz imagens enormes (fotos de 20 MB) para um papel de parede leve. */
function resizedImage(file, maxSide) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.88));
    };
    img.onerror = reject;
    img.src = url;
  });
}

// ---------- sliders finos ----------
function makeSlider(el, { onInput, onChange }) {
  const set = (frac) => (el.querySelector('.fill-bar').style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`);
  const fracAt = (e) => { const r = el.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
  el.addEventListener('pointerdown', (e) => {
    el.setPointerCapture(e.pointerId);
    el.classList.add('drag');
    el.dragging = true;
    set(fracAt(e)); onInput?.(fracAt(e));
  });
  el.addEventListener('pointermove', (e) => { if (el.dragging) { set(fracAt(e)); onInput?.(fracAt(e)); } });
  el.addEventListener('pointerup', (e) => { if (!el.dragging) return; el.dragging = false; el.classList.remove('drag'); onChange?.(fracAt(e)); });
  return { set, get dragging() { return !!el.dragging; } };
}

// ---------- player ----------
const player = {
  queue: [],
  index: -1,
  repeat: 'off',
  normalize: true,
  gain: 1,
  volume: store.get('volume', 0.8),
  context: '',
  loadingRadio: false,
  shuffle: store.get('shuffle', false), // modo aleatório: fica ligado até a pessoa desligar
  base: null, // a lista na ordem original, para quando o aleatório desliga
  noAr: null,   // a música que está no <audio>
  espera: null, // { t, segue, falhou }: o som da próxima está sendo buscado, e a anterior segue tocando
  vez: 0,       // cada troca de música ganha um número: só a mais nova vale
  get daFila() { return this.queue[this.index] || null; },
  /** A música que se ouve. Enquanto o som da próxima não chega, ainda é a anterior. */
  get current() { return this.espera ? this.noAr : this.daFila; },

  playList(tracks, start = 0, { shuffle, radio = false, context = '', closed = false } = {}) {
    // sem internet só entram as que estão no PC
    if (!navigator.onLine) {
      const from = tracks.slice(start || 0).concat(tracks.slice(0, start || 0)).find((t) => onPc(t.id));
      if (!from) return toast('Sem internet, e nenhuma destas músicas está no PC');
      tracks = tracks.filter((t) => onPc(t.id));
      if (start != null) start = tracks.indexOf(from);
    }
    let q = tracks.slice();
    if (shuffle !== undefined) this.setShuffle(shuffle);
    const mix = this.shuffle && !radio && q.length > 2;
    this.base = mix ? q.slice() : null;
    if (mix && start == null) return mixOrder(q).then((all) => {
      const i = all.slice(0, 6).findIndex((t) => pronta(t.id)); // no aleatório qualquer uma pode abrir: abre a que toca na hora
      if (i > 0) all.unshift(...all.splice(i, 1));
      this.begin(all, 0, { radio, context, closed });
    });
    this.begin(q, start || 0, { radio, context, closed });
    if (mix) this.mixAround();
  },
  begin(q, start, { radio, context, closed }) {
    this.queue = q;
    this.index = start;
    this.radioSeed = radio ? q[start]?.id : null;
    this.closed = closed && !radio; // lista fechada: nunca entram músicas de fora (nem rádio, nem reprodução automática)
    this.context = context;
    this.load(true);
    if (radio) this.extendRadio();
  },

  async extendRadio() {
    if (this.loadingRadio || !this.daFila || this.closed) return; // lista fechada: só as músicas dela
    this.loadingRadio = true;
    try {
      const seed = this.queue[this.queue.length - 1]?.id || this.daFila.id;
      const more = await api('/upnext/' + seed);
      const have = new Set(this.queue.map((t) => t.id));
      this.queue.push(...more.filter((t) => !have.has(t.id)));
      renderQueues();
      this.save();
    } catch {} finally { this.loadingRadio = false; }
  },

  addNext(t) {
    if (!this.current) return this.playList([t], 0, { radio: true });
    this.queue.splice(this.index + 1, 0, t);
    renderQueues();
    toast('Vai tocar em seguida');
  },

  /** Troca de música. Se o som da nova ainda não está pronto, a de agora segue tocando até ele chegar.
      `segue`: ninguém escolheu esta música, foi a fila que chegou nela. */
  async load(autoplay, startAt = 0, segue = false) {
    const t = this.daFila;
    if (!t) return;
    const soando = this.noAr && !audio.paused && !audio.error;
    if (!autoplay || !soando || this.noAr.id === t.id || pronta(t.id)) return this.poe(autoplay, startAt, segue);
    const seguido = !!this.espera && !this.espera.falhou;
    const vez = ++this.vez;
    this.busca?.abort();
    const { signal } = this.busca = new AbortController();
    this.espera = { t, segue };
    buscando(t);
    renderQueues();
    this.save();
    try {
      if (seguido) await dorme(350); // vários cliques seguidos: só o último vira pedido
      if (vez !== this.vez) return;
      const de = Date.now();
      await api('/preparar/' + t.id, { method: 'POST', signal });
      const s = (Date.now() - de) / 1000;
      if (s > 1) store.set('esperaSom', store.get('esperaSom', 7) * 0.7 + s * 0.3);
    } catch (e) {
      if (vez !== this.vez) return;
      buscando(null);
      this.espera.falhou = true;
      return semSom(t, 0, e.motivo);
    }
    if (vez !== this.vez) return;
    // a pessoa pausou enquanto esperava? a nova chega em pausa
    this.poe(!audio.paused || audio.ended || !!audio.error, startAt, segue);
  },
  /** Desiste da que estava sendo buscada. */
  larga() {
    this.vez++;
    this.busca?.abort();
    this.busca = this.espera = null;
    buscando(null);
  },
  /** Põe a música no ar, agora. */
  poe(autoplay, startAt = 0, segue = false) {
    this.larga();
    const t = this.noAr = this.daFila, vez = this.vez;
    if (!t) return;
    $('#play').classList.toggle('buffering', !!autoplay);
    this.startAt = startAt;
    this.segue = segue;
    this.gain = 1; this.applyVolume(); // o ajuste de volume é de cada música
    // ao abrir o app, a última música só é buscada depois que a tela ficou pronta (ou no play)
    audio.preload = autoplay || onPc(t.id) ? 'auto' : 'none';
    if (audio.preload === 'none') setTimeout(() => { if (vez === this.vez) audio.preload = 'auto'; }, 4000);
    audio.src = '/api/stream/' + encodeURIComponent(t.id);
    if (startAt) audio.currentTime = startAt;
    this.updateNowPlaying();
    if (autoplay) audio.play().catch(() => {});
    this.save();
    $('#quality').hidden = true;
    $('#fp-quality').textContent = '';
    refreshSaved();
    if (this.queue.length - this.index < 4 && this.radioSeed) this.extendRadio();
    loadLyrics(t);
    renderQueues();
  },
  /** O som chegou: mostra a qualidade e acerta o volume desta música. */
  async qualidade() {
    const t = this.noAr;
    const s = t && await api('/source/' + t.id).catch(() => null);
    if (!s || this.noAr !== t) return;
    prontas.set(t.id, Date.now());
    const label = s.local ? `${s.codec} · no PC` : `${s.codec} ${s.bitrate} kbps`;
    const cls = 'quality ' + (s.local ? 'local' : s.bitrate >= 200 ? 'hi' : '');
    Object.assign($('#quality'), { hidden: false, className: cls, textContent: label });
    Object.assign($('#fp-quality'), { className: 'quality', textContent: label });
    this.gain = s.loudnessDb > 0 ? Math.pow(10, -s.loudnessDb / 20) : 1;
    this.applyVolume();
  },
  /** As que vêm depois da de agora, sem as que o YouTube já disse que não existem. */
  proximas(n = 2) {
    if (this.repeat === 'one') return [];
    const q = this.queue, out = [];
    for (let k = 1; k < q.length && out.length < n; k++) {
      const i = this.index + k, t = q[i] || (this.repeat === 'all' && !this.shuffle ? q[i - q.length] : null);
      if (!t) break;
      if (!naoTem.has(t.id)) out.push(t);
    }
    return out;
  },

  applyVolume() {
    audio.volume = Math.min(1, this.volume * (this.normalize ? this.gain : 1));
    volSliders.forEach((s) => s.set(this.volume));
  },

  updateNowPlaying() {
    const t = this.current;
    const big = bigThumb(t.thumb);
    $('#np-title').textContent = t.title;
    $('#np-artist').textContent = artistNames(t);
    $('#np-cover').src = t.thumb || '';
    $('#fp-title').textContent = t.title;
    $('#fp-artist').innerHTML = artistLinks(t);
    $('#fp-art').src = big;
    paintBackdrops(t);
    $('#fp-context').textContent = this.context ? `Tocando de ${this.context}` : 'Tocando agora';
    document.title = `${t.title} · ${artistNames(t)} — Sonora`;
    refreshFavButtons();
    document.querySelectorAll('.track').forEach((r) => r.classList.toggle('playing', r.dataset.id === t.id));
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title, artist: artistNames(t), album: t.album?.name || '',
        artwork: t.thumb ? [{ src: bigThumb(t.thumb, 544), sizes: '544x544', type: 'image/jpeg' }] : [],
      });
    }
  },

  toggle() {
    if (!this.current) return;
    if (audio.error) return this.load(true, parou()); // a música falhou: play busca o som de novo
    if (audio.paused) audio.play().catch(() => {}); else audio.pause();
  },
  next(auto = false) {
    if (!this.queue.length) return;
    if (auto && this.repeat === 'one') { audio.currentTime = 0; audio.play(); return; }
    if (this.index < this.queue.length - 1) this.index++;
    else if (this.repeat === 'all') {
      // deu a volta no aleatório: mistura de novo, com a que acabou de tocar por último
      if (this.shuffle && this.queue.length > 2) {
        const q = this.queue, n = q.length, cur = this.daFila;
        mixOrder(q.slice(0, -1), cur).then((all) => { if (this.queue !== q || q.length !== n || this.daFila !== cur) return; q.splice(0, n, ...all, cur); this.index = 0; this.load(true, 0, true); });
        return;
      }
      this.index = 0;
    }
    else { if (this.radioSeed) this.extendRadio().then(() => { if (this.index < this.queue.length - 1) { this.index++; this.load(true, 0, true); } }); return; }
    // sem internet, pula as que não estão no PC
    if (!navigator.onLine) {
      const i = this.queue.findIndex((t, k) => k >= this.index && onPc(t.id));
      if (i > 0) this.index = i;
    }
    // as que saíram do YouTube já são conhecidas (a busca das próximas descobre antes): passa por cima
    const pulou = this.daFila;
    while (naoTem.has(this.daFila.id) && this.index < this.queue.length - 1) this.index++;
    if (this.daFila !== pulou) toast(`“${pulou.title}” não está mais no YouTube. Pulei.`);
    this.load(true, 0, true);
  },
  prev() {
    if (this.espera && this.queue[this.index - 1] === this.noAr) { this.index--; this.larga(); renderQueues(); this.save(); return; } // desistiu da nova: fica na de agora
    if ((audio.currentTime > 3 && !this.espera) || this.index === 0) { audio.currentTime = 0; return; }
    this.index--;
    this.load(true);
  },
  jump(i) { this.index = i; this.load(true); },
  remove(i) {
    if (i === this.index) return;
    this.queue.splice(i, 1);
    if (i < this.index) this.index--;
    renderQueues();
    this.save();
  },
  setShuffle(on) {
    this.shuffle = on;
    store.set('shuffle', on);
    updateShuffleBtn();
  },
  /** Mistura a lista inteira em volta da música de agora: as que vinham antes dela também entram. */
  async mixAround() {
    const q = this.queue, n = q.length, cur = this.daFila;
    const rest = await mixOrder(q.filter((_, k) => k !== this.index), cur);
    if (this.queue !== q || q.length !== n || !this.shuffle) return; // a fila mudou enquanto misturava
    const at = rest.indexOf(this.daFila); // trocou de música no meio: a de agora continua na frente
    if (this.daFila !== cur && at >= 0) { rest.splice(at, 1); rest.push(cur); }
    q.splice(0, n, this.daFila, ...rest);
    this.index = 0;
    renderQueues();
    this.save();
  },
  async toggleShuffle() {
    this.setShuffle(!this.shuffle);
    if (this.shuffle) {
      toast('Aleatório ligado: a lista inteira entra');
      if (this.queue.length > 2) { this.base = this.queue.slice(); await this.mixAround(); }
      return;
    }
    toast('Aleatório desligado: volta à ordem da lista');
    if (!this.base || !this.daFila) return;
    // ordem original, sem as que saíram da fila e com as que entraram depois no fim
    const cur = this.daFila, left = new Set(this.queue), was = new Set(this.base);
    this.queue.splice(0, this.queue.length, ...this.base.filter((t) => left.has(t)), ...this.queue.filter((t) => !was.has(t)));
    this.index = this.queue.indexOf(cur);
    this.base = null;
    renderQueues();
    this.save();
  },
  /** Só o ponto da música: é o que roda de 5 em 5 segundos. */
  savePos() { store.set('playerPos', { id: this.current?.id, time: audio.currentTime || 0 }); },
  save() {
    this.savePos();
    const from = Math.max(0, this.index - 100);
    store.set('player', { queue: this.queue.slice(from, from + 700), base: this.shuffle && this.base ? this.base.slice(0, 700).map((t) => t.id) : null, index: this.index - from, radioSeed: this.radioSeed, repeat: this.repeat, context: this.context, closed: !!this.closed });
  },
  restore() {
    const s = store.get('player', null);
    if (!s?.queue?.length) return;
    Object.assign(this, { queue: s.queue, index: s.index, radioSeed: s.radioSeed, repeat: s.repeat || 'off', context: s.context || '', closed: !!s.closed });
    if (s.base) { const byId = new Map(this.queue.map((t) => [t.id, t])); this.base = s.base.map((id) => byId.get(id)).filter(Boolean); }
    updateRepeatBtn();
    const pos = store.get('playerPos', null);
    this.load(false, (pos && pos.id === this.current?.id ? pos.time : s.time) || 0);
  },
};

/** Ordem aleatória feita pelo Rust (aleatorio.rs). Se ele não responder, sorteia aqui mesmo. */
async function mixOrder(list, after) {
  const who = (t) => t?.artists?.[0]?.name || (typeof t?.artist === 'string' ? t.artist : '') || '';
  try {
    const { order } = await api('/aleatorio', { method: 'POST', body: { tracks: list.map((t) => ({ id: t.id || '', artist: who(t) })), after: who(after) } });
    if (order.length === list.length) return order.map((i) => list[i]);
  } catch {}
  return list.map((t) => [Math.random(), t]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}
function updateShuffleBtn() {
  for (const id of ['#shuffle', '#fp-shuffle']) {
    $(id).classList.toggle('on', player.shuffle);
    $(id).setAttribute('aria-pressed', player.shuffle);
    $(id).title = player.shuffle ? 'Aleatório ligado (S)' : 'Aleatório desligado (S)';
  }
}
updateShuffleBtn();
function updateRepeatBtn() {
  for (const id of ['#repeat', '#fp-repeat']) {
    $(id).classList.toggle('on', player.repeat !== 'off');
    $(id).title = { off: 'Repetir: desligado', all: 'Repetir: tudo', one: 'Repetir: esta música' }[player.repeat];
  }
  $('#rep-one').hidden = player.repeat !== 'one';
}

function setPlayIcons(playing) {
  $('#play').innerHTML = (playing ? ICON.pause : ICON.play).replace('<svg', '<svg id="play-icon"');
  $('#fp-play').innerHTML = playing ? ICON.pause : ICON.play;
  $('#fp').classList.toggle('paused', !playing);
  document.body.classList.toggle('playing', !!playing);
}
setPlayIcons(false);

audio.addEventListener('playing', () => { $('#play').classList.remove('buffering'); if (!player.espera) buscando(null); });
audio.addEventListener('waiting', () => { $('#play').classList.add('buffering'); if (!player.espera && player.noAr) buscando(player.noAr, tocou === player.vez); });
audio.addEventListener('loadedmetadata', () => player.qualidade());
audio.addEventListener('play', () => setPlayIcons(true));
audio.addEventListener('pause', () => { setPlayIcons(false); $('#play').classList.remove('buffering'); player.save(); });
audio.addEventListener('ended', () => {
  if (player.espera && !player.espera.falhou) { $('#play').classList.add('buffering'); return; } // a próxima já está a caminho
  player.next(true);
});
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
const prontas = new Map(); // músicas com o som já encontrado, e quando: tocam sem espera
const naoTem = new Set();  // as que o YouTube disse que não existem
const pronta = (id) => onPc(id) || Date.now() - (prontas.get(id) || 0) < 3 * 3600e3;
/** Pílula acima do player: diz qual música está sendo buscada. Só aparece se demorar. */
const pilula = Object.assign(document.createElement('div'), { id: 'buscando', hidden: true });
pilula.setAttribute('role', 'status');
document.body.append(pilula);
function buscando(t, parou = false) {
  clearTimeout(pilula.relogio);
  document.querySelectorAll('.track.buscando').forEach((r) => r.classList.remove('buscando'));
  if (!t) { pilula.hidden = true; document.body.classList.remove('tem-busca'); return; }
  if (!parou) document.querySelectorAll(`.track[data-id="${CSS.escape(t.id)}"]`).forEach((r) => r.classList.add('buscando'));
  pilula.relogio = setTimeout(() => {
    pilula.innerHTML = `${parou ? '' : `<i class="anda" style="animation-duration:${store.get('esperaSom', 7)}s"></i>`}<i class="spinner"></i><span>${parou ? 'Esperando o som voltar' : `Buscando o som de “${esc(t.title)}”`}</span>`;
    pilula.hidden = false;
    document.body.classList.add('tem-busca');
  }, parou ? 1500 : 400);
}
/** As próximas vão para o PC enquanto esta toca: quando a vez delas chega, não tem espera. */
async function adiantar(lista = player.proximas()) {
  if (audio.paused || !navigator.onLine || (player.espera && !player.espera.falhou)) return;
  const ids = lista.map((t) => t.id).filter((id) => !onPc(id));
  if (!ids.length) return;
  const r = await api('/adiantar', { method: 'POST', body: { ids } }).catch(() => null);
  for (const [id, e] of Object.entries(r?.estado || {})) {
    if (e === 'pc') kept.add(id); else if (e === 'pronta') prontas.set(id, Date.now()); else if (e === 'naoexiste') naoTem.add(id);
  }
}
setInterval(adiantar, 10000);
let tocou = 0; // a última troca de música que chegou a fazer som
audio.addEventListener('playing', () => { if (tocou !== player.vez) { tocou = player.vez; palpite(player.proximas(1)[0]); setTimeout(adiantar, 4000); naTela(); } });
/** A música que você deve tocar já: o som dela começa a ser buscado antes do clique. O limite é com o src/palpite.rs. */
function palpite(...ts) {
  const ids = ts.filter((t) => t?.id && !pronta(t.id) && !naoTem.has(t.id)).map((t) => t.id);
  if (ids.length && navigator.onLine) api('/palpite', { method: 'POST', body: { ids } }).catch(() => {});
}
/** As músicas à vista, e as logo abaixo, vão ficando prontas, de cima para baixo, enquanto você olha. Com outro programa na frente, não. */
let olhada = 0;
function naTela() {
  clearTimeout(olhada);
  olhada = setTimeout(() => {
    if (!document.hasFocus() || !navigator.onLine) return;
    const a = view.getBoundingClientRect(), ids = new Set();
    for (const el of view.querySelectorAll('.track, [data-key], [data-play-key]')) {
      const r = el.getBoundingClientRect(), y = r.top + r.height / 2, x = r.left + r.width / 2;
      if (!r.height || y < a.top || y > a.bottom + a.height * 0.7 || x < a.left || x > a.right) continue;
      const t = noPonto(el);
      if (t?.id && !onPc(t.id) && !naoTem.has(t.id)) ids.add(t.id);
      if (ids.size >= 8) break;
    }
    api('/palpite', { method: 'POST', body: { tela: [...ids] } }).catch(() => {});
  }, 500);
}
view.addEventListener('scroll', naTela, { passive: true });
setInterval(naTela, 15000);
/** A música que um clique neste ponto tocaria. */
function noPonto(el) {
  const x = el.closest?.('button, .link, [data-key], .track, [data-qi]'), d = x?.dataset;
  if (!x) return null;
  if (d.playall) return lists.get(d.playall)?.tracks[0];
  if (x.matches('#next, #fp-next')) return player.proximas(1)[0];
  if (d.playKey || d.key) { const it = registry.get(d.playKey || d.key); return it?.kind === 'song' ? it : null; }
  if (x.matches('.track')) return lists.get(x.closest('[data-list]')?.dataset.list)?.tracks[Number(d.index)];
  return d.qi ? player.queue[Number(d.qi)] : null;
}
let sob = null; // a música que está sob o ponteiro
document.addEventListener('pointerover', (e) => {
  if (e.pointerType !== 'mouse') return;
  const t = noPonto(e.target);
  if (t?.id === sob?.id) return;
  sob = t;
  if (t) setTimeout(() => { if (sob === t) palpite(t); }, 150); // passar por cima não conta: só quando para
});
document.addEventListener('pointerdown', (e) => { if (!e.button) palpite(noPonto(e.target)); });
window.addEventListener('focus', () => api('/palpite', { method: 'POST', body: { ids: [] } }).then(naTela, () => {})); // voltou para o Sonora: a busca já fica aberta
// O som parou de chegar sem dar erro nenhum: depois de 15 s, pede de novo do mesmo ponto.
let preso = { t: 0, n: 0 };
setInterval(() => {
  const c = audio.currentTime;
  const mudo = !audio.paused && !audio.ended && !audio.error && audio.readyState < 3 && tocou === player.vez && c === preso.t;
  preso = { t: c, n: mudo ? preso.n + 1 : 0 };
  if (preso.n >= 5) { preso.n = 0; semSom(player.noAr, c, 'rede'); }
}, 3000);
let failsInRow = 0;
let wantPlay = false; // ao abrir o app a última música só é preparada: se falhar aí, não incomoda
audio.addEventListener('play', () => { wantPlay = true; });
audio.addEventListener('playing', () => { failsInRow = 0; });
audio.addEventListener('error', () => {
  $('#play').classList.remove('buffering');
  if (!player.noAr || !audio.src || (player.espera && !player.espera.falhou)) return; // a próxima já está a caminho
  buscando(null);
  if (!wantPlay) return;
  wantPlay = false;
  semSom(player.noAr, parou());
});
const NESTE_PC = ['127.0.0.1', 'localhost'].includes(location.hostname);
const parou = () => audio.currentTime || player.startAt || 0; // a música volta do ponto em que estava
const DE_NOVO = ['Tentar de novo', async () => {
  const t = player.daFila, at = player.espera ? 0 : parou();
  await api('/tentar/' + t.id, { method: 'POST' });
  prontas.set(t.id, Date.now());
  naoTem.delete(t.id);
  if (player.daFila === t) player.load(true, at);
}];
const baixadas = () => { location.hash = '#/downloads'; };
/** As que já estão no PC, baixadas ou guardadas: tocam inteiras e na hora. */
async function doPc() {
  const [d, ouvidas] = await Promise.all([refreshDownloads(), api('/history/recent?limit=300').catch(() => []), refreshSaved()]);
  const todas = new Map((d?.done || []).map((x) => [x.id, fromDownload(x)]));
  for (const t of ouvidas) if (kept.has(t.id) && !todas.has(t.id)) todas.set(t.id, t);
  return [...todas.values()];
}
const frase = (x) => String(x || '').replace(/\.?$/, '.');
let insiste = { id: '', at: 0, n: 0 };
let espiando = null; // relógio que olha se o YouTube voltou a mandar o som
/** O som de `t` não veio. Tenta de novo do mesmo segundo; se não der, a fila segue com as que estão no PC, e a tela conta o que houve. */
async function semSom(t, at, motivo) {
  const vez = player.vez, segue = player.espera ? player.espera.segue : player.segue;
  const [som, pc] = await Promise.all([api('/som?id=' + encodeURIComponent(t.id)).catch(() => ({})), doPc()]);
  if (player.vez !== vez) return;
  const q = player.queue, noPc = (x) => onPc(x.id);
  if (!navigator.onLine) {
    failsInRow = 0;
    const i = q.findIndex((x, k) => k > player.index && noPc(x));
    if (i > 0) { toast('Sem internet. Tocando a próxima que está no PC.'); player.index = i; return player.load(true, 0, true); }
    return showPlayError('Sem internet. As músicas que estão no PC continuam tocando.');
  }
  if (__sala.estado().papel === 'convidado') { // quem insiste é a sala (sala.js)
    await dorme(2500);
    if (player.vez === vez && audio.error) showPlayError(`O som de “${t.title}” não veio neste PC. Quando a sala trocar de música, o Sonora tenta de novo.`, []);
    return;
  }
  const por = motivo || som.motivo || '';
  if (!som.recusando && por !== 'naoexiste' && (at > 0 || por === 'rede' || !por)) {
    if (insiste.id !== t.id || at > insiste.at + 20) insiste = { id: t.id, at, n: 0 };
    if (insiste.n++ < 2) {
      buscando(t, at > 0);
      await dorme(1500 * insiste.n);
      if (player.vez === vez) player.load(true, at, segue);
      return;
    }
  }
  if (por === 'naoexiste') naoTem.add(t.id);
  if (por === 'naoexiste' || (!som.recusando && por !== 'rede')) { // só esta música não veio
    if (++failsInRow >= (por === 'naoexiste' ? 12 : 3)) { failsInRow = 0; return showPlayError(`Várias músicas seguidas não tocaram. ${frase(som.texto)}`); }
    toast(`“${t.title}” não tocou. ${som.texto ? frase(som.texto) + ' ' : ''}Indo para a próxima.`);
    await dorme(1200);
    if (player.vez === vez) player.next(player.repeat !== 'one');
    return;
  }
  const primeira = !espiando;
  if (som.recusando) espiando ??= setInterval(async () => {
    const r = await api('/som').catch(() => null);
    if (!r || r.recusando) return;
    paraDeEspiar();
    document.getElementById('play-error')?.remove();
    toast('O YouTube voltou a mandar o som.');
  }, 20000);
  if (segue && failsInRow++ < 5) {
    let i = q.findIndex((x, k) => k > player.index && noPc(x));
    if (i < 0 && player.repeat === 'all') i = q.findIndex((x, k) => k < player.index && noPc(x));
    if (i < 0 && !player.closed && pc.length) { // acabaram as da fila: continua com as outras do PC
      const tem = new Set(q.map((x) => x.id));
      const mais = await mixOrder(pc.filter((x) => !tem.has(x.id)), t);
      if (player.vez !== vez) return;
      if (mais.length) i = q.push(...mais) - mais.length;
    }
    if (i >= 0) {
      if (primeira) toast(`${frase(som.texto || 'O som não chegou')} Por enquanto a fila segue com as que estão no PC.`);
      player.index = i;
      return player.load(true, 0, true);
    }
  }
  const login = por === 'login' || por === 'semconta', n = pc.length;
  const doPC = n ? [[n > 1 ? `Tocar as ${n} do PC` : 'Tocar a do PC', tocarDoPc]] : [];
  showPlayError(`O som de “${t.title}” não veio. ${frase(som.texto || 'Pode ser a internet')}`, login && NESTE_PC ? [['Entrar na conta', entrarNaConta], ...doPC] : [DE_NOVO, ...doPC],
    login ? (NESTE_PC ? 'Se você entrar, o Sonora busca o som pela sua conta.' : 'Entre na conta pelo Sonora do PC.') : som.recusando ? 'O Sonora avisa quando voltar.' : '');
}
function paraDeEspiar() { clearInterval(espiando); espiando = null; }
audio.addEventListener('playing', () => { if (espiando && player.noAr && !onPc(player.noAr.id)) paraDeEspiar(); });
async function tocarDoPc() {
  const pc = await doPc();
  if (!pc.length) throw new Error('Nenhuma música neste PC ainda');
  player.playList(await mixOrder(pc), 0, { shuffle: false, context: 'No PC', closed: true });
}
async function entrarNaConta() {
  const t = player.daFila;
  await CONTAS.entrar((x) => toast(x));
  if (t && player.daFila === t && (audio.paused || audio.error || player.espera)) player.load(true, player.espera ? 0 : parou());
}
/** Aviso embaixo da tela. Cada botão é [texto, o que faz]; o aviso some quando dá certo. */
function showPlayError(msg, botoes = [DE_NOVO, ['Ver as baixadas', baixadas]], nota = '') {
  document.getElementById('play-error')?.remove();
  const d = document.createElement('div');
  d.id = 'play-error';
  d.setAttribute('role', 'alert');
  d.innerHTML = `<div class="pe-texto">${esc(msg)}${nota ? `<small>${esc(nota)}</small>` : ''}</div>${botoes.map((b, i) => `<button data-r="${i}">${esc(b[0])}</button>`).join('')}<button data-x aria-label="Fechar">${ICON.x}</button>`;
  d.querySelectorAll('[data-r]').forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      try { await botoes[b.dataset.r][1](); d.remove(); } catch (x) { toast(x.message); b.disabled = false; }
    };
  });
  d.querySelector('[data-x]').onclick = () => d.remove();
  addEventListener('hashchange', () => d.remove(), { once: true }); // outra tela: não fica na frente dela
  document.body.append(d);
}
audio.addEventListener('playing', () => document.getElementById('play-error')?.remove());

const seekSliders = [$('#seek'), $('#fp-seek')].map((el) => makeSlider(el, {
  onInput: (f) => { const d = audio.duration || 0; $('#t-cur').textContent = $('#fp-cur').textContent = fmtTime(f * d); },
  onChange: (f) => { const d = audio.duration || 0; if (d) audio.currentTime = f * d; },
}));
const volSliders = [$('#volume'), $('#fp-volume')].map((el) => makeSlider(el, {
  onInput: (f) => { player.volume = f; player.applyVolume(); store.set('volume', f); },
}));

audio.addEventListener('timeupdate', () => {
  const d = audio.duration || player.current?.duration || 0;
  const c = audio.currentTime;
  if (!seekSliders.some((s) => s.dragging)) {
    $('#t-cur').textContent = $('#fp-cur').textContent = fmtTime(c);
    seekSliders.forEach((s) => s.set(d ? c / d : 0));
  }
  $('#t-dur').textContent = fmtTime(d);
  $('#fp-rem').textContent = '-' + fmtTime(d - c);
  if (audio.paused) syncLyrics();
  if ('mediaSession' in navigator && d && isFinite(d)) {
    try { navigator.mediaSession.setPositionState({ duration: d, position: Math.min(c, d), playbackRate: 1 }); } catch {}
  }
});
setInterval(() => { if (!audio.paused) player.savePos(); }, 5000);

$('#play').onclick = $('#fp-play').onclick = () => player.toggle();
$('#next').onclick = $('#fp-next').onclick = () => player.next();
$('#prev').onclick = $('#fp-prev').onclick = () => player.prev();
$('#shuffle').onclick = $('#fp-shuffle').onclick = () => player.toggleShuffle();
$('#repeat').onclick = $('#fp-repeat').onclick = () => { player.repeat = { off: 'all', all: 'one', one: 'off' }[player.repeat]; updateRepeatBtn(); player.save(); };
let lastVol = player.volume;
$('#mute').onclick = () => {
  if (player.volume > 0) { lastVol = player.volume; player.volume = 0; } else player.volume = lastVol || 0.8;
  player.applyVolume();
};
$('#np-fav').onclick = $('#fp-fav').onclick = () => toggleFavorite(player.current);

if ('mediaSession' in navigator) {
  navigator.mediaSession.setActionHandler('play', () => (audio.error ? player.load(true, parou()) : audio.play()));
  navigator.mediaSession.setActionHandler('pause', () => audio.pause());
  navigator.mediaSession.setActionHandler('nexttrack', () => player.next());
  navigator.mediaSession.setActionHandler('previoustrack', () => player.prev());
  try { navigator.mediaSession.setActionHandler('seekto', (d) => { audio.currentTime = d.seekTime; }); } catch {}
}

// ---------- letras (sincronizadas, palavra por palavra) ----------
let lyr = { id: null, synced: null, text: '', source: '', active: -1, offset: 0, available: [], provider: '', timing: '' };

async function loadLyrics(t, { provider, force } = {}) {
  if (lyr.id === t.id && !provider && !force) return;
  lyr = { id: t.id, synced: null, text: '', source: '', active: -1, offset: 0, available: [], provider: '', loading: true, track: t };
  renderLyrics();
  try {
    const p = new URLSearchParams({ title: t.title, artist: artistNames(t), album: t.album?.name || '', duration: t.duration || '' });
    if (provider) p.set('provider', provider);
    const l = await api(`/lyrics/${t.id}?${p}`);
    if (player.current?.id !== t.id) return;
    Object.assign(lyr, {
      synced: l?.synced ? buildWordTimes(l.synced, t.duration || audio.duration) : null,
      text: l?.text || '', provider: l?.provider || '', source: l?.providerName || '',
      offset: l?.offset || 0, offsetBy: l?.offsetBy || '', available: l?.available || [], timing: l?.timing || '', loading: false,
    });
    if (l?.check) checkLyricTime(t);
  } catch { lyr.loading = false; }
  renderLyrics();
}

/** O app ouve a música (no PC) e acerta o tempo da letra. Só na primeira vez de cada música. */
async function checkLyricTime(t) {
  const before = lyr;
  const r = await api(`/lyrics/${t.id}/sync`).catch(() => null);
  if (!r || lyr !== before || player.current?.id !== t.id) return;
  if (r.provider !== lyr.provider) return loadLyrics(t, { force: true });
  Object.assign(lyr, { offset: r.offset || 0, offsetBy: r.offsetBy });
  const b = $('#fp-lyrics [data-lt="resetsync"]');
  if (b) b.textContent = offLabel(lyr.offset);
  syncLyrics();
}

/** Estima as sílabas de uma palavra (serve para repartir o tempo da linha entre as palavras). */
const syllables = (w) => (w.toLowerCase().match(/[aeiouyáàâãäéèêëíìîïóòôõöúùûü]+/g)?.length || 1) + (/[,.;:!?…]$/.test(w) ? 0.45 : 0);

/**
 * Quando a fonte traz o tempo de cada palavra, ele é usado como veio. Quando só há o tempo da
 * linha, dividimos esse tempo entre as palavras pelo número de sílabas (é uma estimativa, e a
 * tela avisa). Pausas longas viram os três pontinhos.
 */
function buildWordTimes(lines, duration) {
  const out = [];
  lines.forEach((l, i) => {
    const next = lines[i + 1]?.t ?? (duration || l.t + 8);
    const gap = Math.max(0.3, next - l.t);
    if (!l.text) { out.push({ t: l.t, text: '', gapEnd: next }); return; }
    let words, end;
    if (l.words?.length) {
      words = l.words.map((w) => ({ w: w.w, start: w.t, dur: Math.max(0.05, w.e - w.t) }));
      end = Math.max(l.e || 0, words.at(-1).start + words.at(-1).dur);
    } else {
      const ws = l.text.split(/\s+/).filter(Boolean);
      const weights = ws.map(syllables);
      const total = weights.reduce((a, b) => a + b, 0);
      const sing = total * 0.3 + 0.7;
      const span = Math.max(0.5, l.e > l.t ? Math.min(l.e - l.t, gap) : gap <= sing + 2 ? gap - 0.06 : sing);
      let acc = 0;
      words = ws.map((w, j) => { const start = l.t + (acc / total) * span; const dur = (weights[j] / total) * span; acc += weights[j]; return { w, start, dur }; });
      end = l.t + span;
    }
    out.push({ t: Math.min(l.t, words[0].start), end, text: l.text, words });
    if (next - end > 5 && lines[i + 1]) out.push({ t: end + 0.4, text: '', gapEnd: next });
  });
  if (out[0]?.t > 5) out.unshift({ t: 0, text: '', gapEnd: out[0].t });
  return out;
}

// Ajuste automático: desconta o atraso real da saída de áudio do PC (Bluetooth, fones, etc.)
const outLatency = () => { try { return ui.lyricsAuto && actx ? Math.min(0.6, (actx.outputLatency || 0) + (actx.baseLatency || 0)) : 0; } catch { return 0; } };
const lyrDelay = () => ((window.__cfg?.lyricsDelay || 0) / 1000) + (lyr.offset || 0) - outLatency();

// depois de pular na música, a letra reencontra o trecho na hora
audio.addEventListener('seeked', () => { clock.at = -1; syncLyrics(); });

let lyrView = null, lyrKey = '';
function renderLyrics() {
  const box = $('#fp-lyrics');
  if (!box) return;
  lyrView?.destroy();
  lyrView = null;
  $('#fp').classList.toggle('no-sync', !lyr.synced);
  $('#fp').dataset.ls = lyr.synced ? lyricStyle(ui.lyricsStyle) : '';
  document.querySelectorAll('[data-lystyle]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.lystyle === lyricStyle(ui.lyricsStyle)));
  if (lyr.loading) { box.innerHTML = '<div class="fp-empty"><div class="spinner"></div></div>'; return; }
  const tools = lyr.synced || lyr.text ? lyricTools() : '';
  if (lyr.synced) {
    box.innerHTML = '<div class="ly-stage"></div>' + tools;
    if ($('#fp').hidden) return; // monta quando a tela abrir
    lyrView = mountLyrics(box.firstChild, {
      lines: lyr.synced, style: ui.lyricsStyle, scale: ui.lyricsSize / 100,
      seek: (t) => { audio.currentTime = Math.max(0, t - lyrDelay()); if (audio.paused) player.toggle(); },
    });
    syncLyrics();
  } else if (lyr.text) {
    box.innerHTML = `<div class="lyrics-scroll"><div class="lyrics-plain">${esc(lyr.text)}</div><div class="lyrics-src">${esc(lyr.source)}. Esta letra não tem tempo, então ela não acompanha a música.</div></div>${tools}`;
  } else {
    box.innerHTML = `<div class="fp-empty"><div>Letra não encontrada para esta música.<br><span class="muted" style="font-size:14px">Você pode importar um arquivo .lrc, .ttml ou .txt seu.</span><br><button class="btn" id="lyr-import" style="margin-top:14px">${ICON.upload} Importar letra</button></div></div>`;
  }
}
onUI(() => {
  const k = [ui.lyricsStyle, ui.lyricsSize, ui.lyricsAlign, ui.lyricsFont, ui.font, ui.reduceMotion].join('|');
  if (k === lyrKey) return;
  lyrKey = k;
  if (!$('#fp').hidden) renderLyrics();
});
$('#fp-styles').innerHTML = Object.entries(LYRIC_STYLES).map(([k, [n, d]]) => `<button data-lystyle="${k}" title="${d}">${n}</button>`).join('') + '<button class="ly-font"></button>';
const nameFont = () => { const n = LYRIC_FONTS[lyricFont(ui.lyricsFont)][0]; $('.ly-font').textContent = n; $('.ly-font').title = `Fonte da letra: ${n}. Clique para trocar`; };
onUI(nameFont);
nameFont();
$('#fp-styles').onclick = (e) => {
  if (e.target.closest('.ly-font')) { const k = Object.keys(LYRIC_FONTS); return setUI({ lyricsFont: k[(k.indexOf(lyricFont(ui.lyricsFont)) + 1) % k.length] }); }
  const b = e.target.closest('[data-lystyle]'); if (b) setUI({ lyricsStyle: b.dataset.lystyle }); };

// ---- bater o tempo: a pessoa aperta quando ouve a linha começar e o app acerta a sincronia ----
function tapSync() {
  const t = player.current;
  const box = $('#fp-lyrics');
  if (!t || !lyr.synced || box.querySelector('.tap-sync')) return;
  const sung = lyr.synced.filter((l) => l.words);
  const hits = [];
  const p = document.createElement('div');
  p.className = 'tap-sync';
  box.append(p);
  let target = null;
  const pick = () => {
    const now = audio.currentTime + lyrDelay();
    target = sung.find((l, i) => l.t > now + 1.2 && (i === 0 || l.t - sung[i - 1].t > 1.4));
    p.innerHTML = target
      ? `<p>Aperte quando ouvir esta linha começar (${hits.length + 1} de 3)</p><b>${esc(target.text)}</b><button class="go">Começou agora</button><button class="no">Cancelar</button>`
      : '<p>Não há mais linhas daqui para a frente. Volte a música um pouco e tente de novo.</p><button class="no">Fechar</button>';
    p.querySelector('.no').onclick = () => p.remove();
    p.querySelector('.go')?.addEventListener('click', hit);
  };
  const hit = async () => {
    // 0,08 s é o atraso normal de quem aperta um botão ao ouvir
    hits.push(target.t - (audio.currentTime - outLatency() + (window.__cfg?.lyricsDelay || 0) / 1000) + 0.08);
    if (hits.length < 3) return pick();
    p.remove();
    await setLyrOffset(t, hits.sort((a, b) => a - b)[1]);
    toast('Pronto, a letra desta música foi acertada');
  };
  if (audio.paused) player.toggle();
  pick();
}
async function setLyrOffset(t, v) {
  v = Math.round(Math.max(-10, Math.min(10, v)) * 100) / 100;
  lyr.offset = v;
  lyr.offsetBy = 'voce';
  await api(`/lyrics/${t.id}/offset`, { method: 'POST', body: { offset: v } });
  const b = $('#fp-lyrics [data-lt="resetsync"]');
  if (b) b.textContent = offLabel(v);
  syncLyrics();
}
const offLabel = (v) => (lyr.offsetBy === 'som' ? 'no tempo' : v ? `${Math.abs(v).toFixed(1).replace('.', ',')} s ${v > 0 ? 'antes' : 'depois'}` : 'no tempo');

/** Barrinha com ajustes da letra (aparece ao passar o mouse). */
function lyricTools() {
  const off = lyr.offset || 0;
  const opts = lyr.available.map((a) => `<option value="${esc(a.id)}" ${a.id === lyr.provider ? 'selected' : ''}>${esc(a.name)}${a.words ? ' (por palavra)' : a.synced ? ' (por linha)' : ''}</option>`).join('');
  const more = ['lrcred', 'lrclib', 'netease', 'youtube', 'lyricsovh'].filter((p) => !lyr.available.some((a) => a.id === p))
    .map((p) => `<option value="${p}">${{ lrcred: 'lrc.red', lrclib: 'LRCLIB', netease: 'NetEase', youtube: 'YouTube Music', lyricsovh: 'Lyrics.ovh' }[p]} (buscar)</option>`).join('');
  return `<div class="lyr-tools">
    <button data-lt="smaller" title="Letra menor">A−</button><button data-lt="bigger" title="Letra maior">A+</button>
    ${lyr.synced ? `<span class="sep"></span><button data-lt="earlier" title="Mostrar a letra 0,1 s mais cedo">Mais cedo</button><button data-lt="resetsync" class="val" title="Voltar ao tempo que o app achou ouvindo a música">${offLabel(off)}</button><button data-lt="later" title="Mostrar a letra 0,1 s mais tarde">Mais tarde</button><button data-lt="tap" title="Aperte no ritmo e o app acerta sozinho">Bater o tempo</button><span class="sep"></span><span class="lyr-badge">${lyr.timing === 'palavra' ? 'Tempo real' : 'Tempo estimado'}</span>` : ''}
    <span class="sep"></span>
    <select data-lt="provider" title="De onde vem a letra">${opts}${more}</select>
    <button data-lt="import" title="Usar um arquivo .lrc ou .txt seu">${ICON.upload}</button>
    <button data-lt="copy" title="Copiar a letra">${ICON.link}</button>
    ${lyr.provider === 'custom' ? '<button data-lt="rmcustom" title="Voltar à letra da internet">✕</button>' : ''}
  </div>`;
}

async function importLyricsFile() {
  const t = player.current;
  if (!t) return;
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.lrc,.ttml,.xml,.txt,text/plain';
  inp.onchange = async () => {
    const f = inp.files?.[0];
    if (!f) return;
    try {
      await api(`/lyrics/${t.id}/custom`, { method: 'POST', body: { text: await f.text(), meta: { title: t.title, artist: artistNames(t) } } });
      toast('Letra importada');
      loadLyrics(t, { provider: 'custom' });
    } catch (e) { toast(e.message); }
  };
  inp.click();
}

document.addEventListener('click', async (e) => {
  const imp = e.target.closest('#lyr-import');
  if (imp) return importLyricsFile();
  const b = e.target.closest('[data-lt]');
  if (!b || b.tagName === 'SELECT') return;
  const t = player.current;
  if (!t) return;
  const a = b.dataset.lt;
  const setOff = (v) => setLyrOffset(t, v);
  if (a === 'smaller') setUI({ lyricsSize: Math.max(60, ui.lyricsSize - 10) });
  else if (a === 'bigger') setUI({ lyricsSize: Math.min(180, ui.lyricsSize + 10) });
  else if (a === 'earlier') setOff((lyr.offset || 0) + 0.1);
  else if (a === 'later') setOff((lyr.offset || 0) - 0.1);
  else if (a === 'tap') tapSync();
  else if (a === 'resetsync') { await api(`/lyrics/${t.id}/offset`, { method: 'POST', body: { auto: true } }); loadLyrics(t, { force: true }); }
  else if (a === 'import') importLyricsFile();
  else if (a === 'copy') navigator.clipboard?.writeText(lyr.text || '').then(() => toast('Letra copiada'));
  else if (a === 'rmcustom') { await api(`/lyrics/${t.id}/custom`, { method: 'DELETE' }); toast('Voltou à letra da internet'); loadLyrics(t, { force: true }); }
});
document.addEventListener('change', (e) => {
  const s = e.target.closest('select[data-lt="provider"]');
  if (s && player.current) loadLyrics(player.current, { provider: s.value });
});

/** Relógio da letra: o tempo do áudio chega aos pulos, então andamos com o relógio do PC e corrigimos aos poucos. */
const clock = { at: -1, wall: 0 };
function lyricClock() {
  const now = performance.now() / 1000, real = audio.currentTime;
  if (audio.paused || clock.at < 0) { clock.at = real; clock.wall = now; return real; }
  const guess = clock.at + (now - clock.wall) * audio.playbackRate;
  const diff = real - guess;
  clock.at = Math.abs(diff) > 0.08 ? real : guess + diff * 0.06;
  clock.wall = now;
  return clock.at;
}
const LEAD = 0.06; // a palavra acende um tiquinho antes: a animação termina junto com a voz
function syncLyrics() {
  if (!lyrView || $('#fp').hidden) return;
  lyrView.draw(lyricClock() + lyrDelay() + LEAD);
}

// Animação suave das palavras: o laço só roda com a tela cheia aberta, tocando e no modo letra.
let lyricRaf = 0;
function lyricLoopTick() {
  lyricRaf = 0;
  if ($('#fp').hidden || audio.paused || fpTab !== 'lyrics') return;
  syncLyrics();
  // atrás de um jogo a letra anda devagar, para deixar a placa livre
  lyricRaf = document.body.classList.contains('idle') ? setTimeout(lyricLoopTick, 150) : requestAnimationFrame(lyricLoopTick);
}
function startLyricLoop() { if (!lyricRaf) lyricRaf = requestAnimationFrame(lyricLoopTick); }
audio.addEventListener('play', startLyricLoop);

// ---------- cores da capa ----------
const colorCache = new Map();
async function artworkColor(url) {
  if (!url) return null;
  if (colorCache.has(url)) return colorCache.get(url);
  const p = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 32;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, 32, 32);
        const d = g.getImageData(0, 0, 32, 32).data;
        // Média ponderada pela saturação: favorece a cor "marcante" da capa.
        let r = 0, gg = 0, b = 0, wsum = 0, ar = 0, ag = 0, ab = 0;
        for (let i = 0; i < d.length; i += 4) {
          const R = d[i], G = d[i + 1], B = d[i + 2];
          const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
          const sat = mx ? (mx - mn) / mx : 0;
          const lum = (mx + mn) / 510;
          const w = sat * sat * (lum > 0.08 && lum < 0.92 ? 1 : 0.1) + 0.01;
          r += R * w; gg += G * w; b += B * w; wsum += w;
          ar += R; ag += G; ab += B;
        }
        const n = d.length / 4;
        resolve({ vivid: [r / wsum, gg / wsum, b / wsum], avg: [ar / n, ag / n, ab / n] });
      } catch { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = '/api/img?u=' + encodeURIComponent(url);
  });
  colorCache.set(url, p);
  return p;
}
function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (mx + mn) / 2;
  if (mx !== mn) {
    const d = mx - mn;
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  return [h * 360, s * 100, l * 100];
}
async function applyArtworkColors(t) {
  const col = await artworkColor(t?.thumb);
  if (!col || player.current?.id !== t.id) return;
  const [h, s] = rgbToHsl(col.vivid);
  const sat = Math.min(s, 70);
  const root = document.documentElement.style;
  $('#fp').style.setProperty('--fp-c1', `hsl(${h} ${sat * 0.85}% 26%)`);
  $('#fp').style.setProperty('--fp-c2', `hsl(${h} ${sat * 0.7}% 9%)`);
  document.documentElement.style.setProperty('--fp-hi', s < 12 ? '#ffe3a3' : `hsl(${h} ${Math.max(70, sat)}% 72%)`); // realce claro da letra
  if (ui.accent === 'Cor da capa') setAccentHSL(h, Math.max(sat, 55), 58);
}

// ---------- tela cheia ----------
let fpTab = store.get('fpMode', 'art'); // art | lyrics | queue | viz
function setFpMode(m) {
  fpTab = m;
  const fp = $('#fp');
  fp.classList.remove('mode-art', 'mode-lyrics', 'mode-queue', 'mode-viz');
  fp.classList.add('mode-' + m);
  document.querySelectorAll('[data-fpmode]').forEach((b) => b.classList.toggle('active', b.dataset.fpmode === m));
  store.set('fpMode', m);
  if (m === 'queue') renderUpNext();
  if (m === 'lyrics') { clock.at = -1; syncLyrics(); startLyricLoop(); }
  if (m === 'viz') startViz();
}
function openFull(mode) {
  if (!player.current) return toast('Escolha uma música primeiro');
  const fp = $('#fp');
  fp.classList.remove('closing');
  fp.hidden = false;
  fp.classList.toggle('paused', audio.paused);
  setFpMode(mode || fpTab);
  renderLyrics();
  renderUpNext();
  updateFpPills();
}
function closeFull() {
  const fp = $('#fp');
  if (fp.hidden) return;
  $('#fp-menu').hidden = true;
  fp.classList.add('closing');
  setTimeout(() => { fp.hidden = true; fp.classList.remove('closing'); }, 300);
}
function renderUpNext() {
  const row = $('#fp-upnext-row');
  if (!row || $('#fp').hidden) return;
  const rest = player.queue.slice(player.index + 1, player.index + 41);
  row.innerHTML = rest.length
    ? rest.map((t, k) => `<div class="un-card" data-qi="${player.index + 1 + k}"><img loading="lazy" decoding="async" src="${esc(bigThumb(t.thumb, 300))}" alt=""><div class="n">${esc(t.title)}</div><div class="a">${esc(artistNames(t))}</div></div>`).join('')
    : `<div class="un-empty">Nada na fila. ${player.radioSeed ? 'Buscando músicas parecidas…' : 'Ligue a reprodução automática (∞) para continuar com músicas parecidas.'}</div>`;
  $('#fp-autoplay').classList.toggle('active', !!player.radioSeed || ui.autoplay);
  $('#fp-repeat').classList.toggle('active', player.repeat !== 'off');
}
// Compatibilidade com o resto do código (fila/letra atualizam a tela cheia).
function renderFpRight() { renderUpNext(); }

// ---- atalhos rápidos no topo da tela cheia ----
function updateFpPills() {
  const f = (typeof fx !== 'undefined' ? fx.speed : 1);
  $('#fp-speed').textContent = (Math.round(f * 100) / 100) + '×';
  $('#fp-speed').classList.toggle('on', f !== 1);
  const s = typeof sleep !== 'undefined' && (sleep.until || sleep.endOfTrack);
  $('#fp-sleep').classList.toggle('on', !!s);
  $('#fp-eq').classList.toggle('on', typeof fx !== 'undefined' && fx.eqOn);
  $('#fp-pip').classList.toggle('on', typeof pipWin !== 'undefined' && !!pipWin);
}
$('#fp-speed').onclick = () => {
  const steps = [0.75, 1, 1.25, 1.5, 2];
  fx.speed = steps[(steps.indexOf(fx.speed) + 1) % steps.length] ?? 1;
  applyFx(); saveFx(); updateFpPills(); toast(`Velocidade ${fx.speed}×`);
};
$('#fp-sleep').onclick = () => {
  const order = ['off', '15', '30', '60', 'track'];
  const cur = sleep.endOfTrack ? 'track' : sleep.until ? String(Math.round((sleep.until - Date.now()) / 60000) > 45 ? 60 : Math.round((sleep.until - Date.now()) / 60000) > 20 ? 30 : 15) : 'off';
  setSleep(order[(order.indexOf(cur) + 1) % order.length]);
  updateFpPills();
};
$('#fp-eq').onclick = () => { closeFull(); setTimeout(() => togglePop('#fx-panel'), 340); };
$('#fp-pip').onclick = () => openPip().then(updateFpPills);

// ---- visualizador de áudio ----
let vizRaf = 0, vizColor = '#fa2d48';
function getAnalyser() {
  ensureAudioGraph();
  if (!nodes) return null;
  if (!analyser) { analyser = actx.createAnalyser(); analyser.fftSize = 1024; analyser.smoothingTimeConstant = 0.78; nodes.out.connect(analyser); }
  return analyser;
}
function startViz() {
  vizColor = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#fa2d48';
  if (!vizRaf) vizRaf = requestAnimationFrame(drawViz);
}
function drawViz(now) {
  vizRaf = 0;
  if ($('#fp').hidden || fpTab !== 'viz') return;
  const cv = $('#fp-viz');
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const W = cv.clientWidth, H = cv.clientHeight;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const an = getAnalyser();
  const N = Math.max(24, Math.min(72, Math.floor(W / 16)));
  const data = new Uint8Array(an ? an.frequencyBinCount : 0);
  if (an) an.getByteFrequencyData(data);
  const gap = 4, bw = Math.max(3, W / N - gap), base = H * 0.96;
  const grad = g.createLinearGradient(0, base, 0, H * 0.25);
  grad.addColorStop(0, vizColor);
  grad.addColorStop(1, 'rgba(255,255,255,.92)');
  g.fillStyle = grad;
  const t = now / 1000;
  for (let i = 0; i < N; i++) {
    // espelha: graves no meio, agudos nas pontas
    const k = Math.abs(i - (N - 1) / 2) / ((N - 1) / 2);
    const bin = data.length ? Math.min(data.length - 1, Math.floor(Math.pow(k, 1.5) * data.length * 0.62)) : 0;
    let v = data.length ? data[bin] / 255 : 0;
    if (audio.paused) v = 0.04 + 0.03 * Math.sin(t * 1.6 + i * 0.5); // respiração quando está pausado
    const h = Math.max(4, Math.pow(v, 1.25) * H * 0.7);
    const x = i * (bw + gap) + (W - N * (bw + gap) + gap) / 2;
    g.beginPath();
    g.roundRect(x, base - h, bw, h, bw / 2);
    g.fill();
    g.globalAlpha = 0.14; // reflexo
    g.fillRect(x, base + 2, bw, Math.min(h * 0.28, H * 0.04));
    g.globalAlpha = 1;
  }
  vizRaf = document.body.classList.contains('idle') ? setTimeout(() => drawViz(performance.now()), 500) : requestAnimationFrame(drawViz);
}

// tela cheia da janela (F11 ou botão): o WebView2 aumenta a janela inteira
function toggleWindowFull() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen().catch(() => {});
}
$('#btn-full').onclick = () => { toggleWindowFull(); if ($('#fp').hidden && player.current) openFull(); };
$('#np-open').onclick = () => openFull();
$('#fp-close').onclick = closeFull;
$('#btn-lyrics').onclick = () => ($('#fp').hidden ? openFull('lyrics') : closeFull());
document.querySelectorAll('[data-fpmode]').forEach((b) => b.onclick = () => setFpMode(fpTab === b.dataset.fpmode ? 'art' : b.dataset.fpmode));
$('#fp-lyrics').addEventListener('click', (e) => {
  const line = e.target.closest('.lyric-line');
  if (line) { audio.currentTime = Math.max(0, Number(line.dataset.t) - lyrDelay()); if (audio.paused) player.toggle(); }
});
$('#fp-autoplay').onclick = () => {
  const on = !ui.autoplay;
  setUI({ autoplay: on });
  if (on) player.closed = false; // pediu reprodução automática: libera músicas parecidas
  if (on && !player.radioSeed && player.current) { player.radioSeed = player.current.id; if (player.queue.length - player.index < 4) player.extendRadio(); }
  if (!on) player.radioSeed = null;
  toast(on ? 'Reprodução automática ligada' : 'Reprodução automática desligada');
  renderUpNext();
};
$('#fp-more').onclick = (e) => { e.stopPropagation(); $('#fp-menu').hidden = !$('#fp-menu').hidden; };
$('#fp-menu').onclick = async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const t = player.current;
  $('#fp-menu').hidden = true;
  if (!t) return;
  switch (b.dataset.act) {
    case 'download': download([t]); break;
    case 'album': if (t.album?.id) location.hash = '#/album/' + t.album.id; else toast('Álbum não disponível'); break;
    case 'artist': { const a = t.artists?.find((x) => x.id); if (a) location.hash = '#/artist/' + a.id; else toast('Artista não disponível'); break; }
    case 'radio': player.playList([t], 0, { radio: true, context: `Rádio de ${t.title}` }); toast('Rádio iniciada'); break;
    case 'copy': navigator.clipboard?.writeText('https://music.youtube.com/watch?v=' + t.id).then(() => toast('Link copiado')); break;
    case 'addpl': { const r = b.getBoundingClientRect(); openCtx(t, r.left - 60, r.top - 200, { onlyPlaylists: true }); break; }
    case 'nerd': toggleNerd(true); break;
    case 'sleep': $('#fp-sleep').click(); break;
    case 'fx': closeFull(); setTimeout(() => togglePop('#fx-panel'), 340); break;
    case 'lrc': importLyricsFile(); break;
  }
};
document.addEventListener('click', (e) => { if (!e.target.closest('.menu-wrap')) $('#fp-menu').hidden = true; });

// ---------- fila ----------
function queueHTML() {
  if (!player.queue.length) return '<div class="empty">A fila está vazia.</div>';
  const cur = player.current, de = player.index + (player.espera ? 0 : 1);
  const item = (t, i) => `<div class="q-item ${t === cur ? 'current' : i === player.index ? 'buscando' : ''}" data-qi="${i}"><img loading="lazy" decoding="async" src="${esc(bigThumb(t.thumb, 120))}" alt="">
    <div style="min-width:0"><div class="q-title">${esc(t.title)}</div><div class="q-sub">${esc(artistNames(t))}</div></div>
    ${t === cur || i === player.index ? '' : `<button class="icon-btn" data-qrm="${i}" title="Tirar da fila">${ICON.x}</button>`}</div>`;
  const rest = player.queue.slice(de);
  return (cur ? `<div class="q-cover"><img src="${esc(bigThumb(cur.thumb, 544))}" alt=""><b>${esc(cur.title)}</b><span>${artistLinks(cur)}</span></div><div class="q-label q-now">Tocando agora</div>${item(cur, player.queue.indexOf(cur))}` : '') +
    `<div class="q-label"><span>A seguir</span><span>${rest.length}</span></div>` + rest.map((t, k) => item(t, de + k)).join('') +
    (player.radioSeed ? `<div class="q-note">${ICON.radio} Rádio automática: músicas parecidas entram sozinhas.</div>` : '');
}
function renderQueues() {
  if (!$('#panel').hidden) { $('#panel-body').innerHTML = queueHTML(); $('#panel-body .q-item.current')?.scrollIntoView({ block: 'nearest' }); }
  if (!$('#fp').hidden && fpTab === 'queue') renderFpRight();
}
$('#btn-queue').onclick = () => {
  const p = $('#panel');
  p.hidden = !p.hidden;
  $('#btn-queue').classList.toggle('on', !p.hidden);
  renderQueues();
};
$('#panel-close').onclick = () => { $('#panel').hidden = true; $('#btn-queue').classList.remove('on'); };

// ---------- cliques (delegação) ----------
document.addEventListener('click', async (e) => {
  const el = (sel) => e.target.closest(sel);
  const listOf = (x) => lists.get(x.closest('[data-list]')?.dataset.list);
  let x;
  if ((x = el('[data-home-filter]'))) { homeFilter = x.dataset.homeFilter; renderHome().then(() => view.firstElementChild?.classList.add('fade-in')); return; }
  if ((x = el('[data-expand]'))) {
    const rowEl = x.closest('.shelf-head')?.nextElementSibling;
    const open = rowEl?.classList.toggle('expanded');
    x.textContent = open ? 'Mostrar menos' : 'Mostrar tudo';
    return;
  }
  if ((x = el('[data-artist]'))) { location.hash = '#/artist/' + x.dataset.artist; return; }
  if ((x = el('[data-album]'))) { location.hash = '#/album/' + x.dataset.album; return; }
  if ((x = el('[data-fav-index]'))) { const t = listOf(x)?.tracks[Number(x.dataset.favIndex)]; if (t) toggleFavorite(t); return; }
  if ((x = el('[data-dl-index]'))) { const t = listOf(x)?.tracks[Number(x.dataset.dlIndex)]; if (t) download([t]); return; }
  if ((x = el('[data-addq]'))) { const t = listOf(x)?.tracks[Number(x.dataset.addq)]; if (t) player.addNext(t); return; }
  if ((x = el('[data-play-key]'))) {
    e.stopPropagation();
    const it = registry.get(x.dataset.playKey);
    if (it.kind === 'song') player.playList([it], 0, { radio: true, context: it.title });
    else if (it.kind === 'spotify') PLS.playId(it.id).catch((er) => toast(er.message));
    else {
      const d = await api(`/${it.kind}/${encodeURIComponent(it.id)}`).catch((er) => toast(er.message));
      if (d?.tracks?.length) player.playList(d.tracks, 0, { context: d.title, closed: true });
    }
    return;
  }
  if ((x = el('[data-key]'))) {
    const it = registry.get(x.dataset.key);
    if (!it) return;
    if (it.kind === 'song') player.playList([it], 0, { radio: true, context: it.title });
    else location.hash = `#/${it.kind}/${it.id}`;
    return;
  }
  if ((x = el('.track'))) {
    if (e.target.closest('button, .link')) return;
    const l = listOf(x);
    if (!l) return;
    const i = Number(x.dataset.index);
    const isCollection = /^#\/(album|playlist|favorites|downloads|mypl|stats|mix)/.test(location.hash);
    if (isCollection) player.playList(l.tracks, i, { context: l.context, closed: true });
    else player.playList([l.tracks[i]], 0, { radio: true, context: l.context });
    return;
  }
  if ((x = el('[data-playall]'))) { const l = lists.get(x.dataset.playall); if (l?.tracks.length) player.playList(l.tracks, 0, { shuffle: false, context: l.context, closed: true }); return; }
  if ((x = el('[data-shuffleall]'))) { const l = lists.get(x.dataset.shuffleall); if (l?.tracks.length) player.playList(l.tracks, null, { shuffle: true, context: l.context, closed: true }); return; }
  if ((x = el('[data-dlall]'))) { const l = lists.get(x.dataset.dlall); if (l?.tracks.length) download(l.tracks); return; }
  if ((x = el('[data-qrm]'))) { e.stopPropagation(); player.remove(Number(x.dataset.qrm)); return; }
  if ((x = el('[data-qi]'))) { player.jump(Number(x.dataset.qi)); return; }
  if ((x = el('[data-rmdl]'))) {
    if (!confirm('Apagar este arquivo do PC?')) return;
    await api('/downloads/' + x.dataset.rmdl + '?file=1', { method: 'DELETE' });
    renderDownloadsInto(await refreshDownloads());
    return;
  }
  if ((x = el('[data-local]'))) {
    const d = (await refreshDownloads())?.done || [];
    const list = d.map(fromDownload);
    player.playList(list, Math.max(0, list.findIndex((t) => t.id === x.dataset.local)), { context: 'Baixadas', closed: true });
    return;
  }
  if (el('#open-folder')) { api('/downloads/open-folder', { method: 'POST' }); return; }
});

// ---------- busca com sugestões ----------
const q = $('#q');
const sug = $('#suggest');
let sugTimer, sugSel = -1;
function goSearch(text) {
  sug.hidden = true;
  if (text.trim()) location.hash = '#/search?q=' + encodeURIComponent(text.trim());
}
q.addEventListener('input', () => {
  clearTimeout(sugTimer);
  const v = q.value.trim();
  if (!v) { sug.hidden = true; return; }
  sugTimer = setTimeout(async () => {
    const list = await api('/suggest?q=' + encodeURIComponent(v)).catch(() => []);
    if (q.value.trim() !== v) return;
    sugSel = -1;
    sug.innerHTML = list.map((s) => `<li>${esc(s)}</li>`).join('');
    sug.hidden = !list.length || document.activeElement !== q;
  }, 180);
});
q.addEventListener('keydown', (e) => {
  const items = [...sug.querySelectorAll('li')];
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!items.length) return;
    e.preventDefault();
    sugSel = (sugSel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items.forEach((li, i) => li.classList.toggle('sel', i === sugSel));
  } else if (e.key === 'Enter') {
    goSearch(sugSel >= 0 && items[sugSel] ? items[sugSel].textContent : q.value);
  } else if (e.key === 'Escape') sug.hidden = true;
});
sug.addEventListener('mousedown', (e) => { const li = e.target.closest('li'); if (li) { e.preventDefault(); q.value = li.textContent; goSearch(li.textContent); } });
q.addEventListener('blur', () => setTimeout(() => (sug.hidden = true), 100));

// ---------- teclado ----------
document.addEventListener('keydown', (e) => {
  const typing = /INPUT|TEXTAREA/.test(document.activeElement?.tagName);
  if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); closeFull(); q.focus(); q.select(); return; }
  if (e.ctrlKey && e.key.toLowerCase() === 'l') { e.preventDefault(); $('#fp').hidden ? openFull('lyrics') : closeFull(); return; }
  if (e.key === 'F11') { e.preventDefault(); toggleWindowFull(); return; }
  if (e.key === 'Escape' && !$('#fp').hidden) { closeFull(); return; }
  if (typing) return;
  if (e.code === 'Space') { e.preventDefault(); player.toggle(); }
  else if (e.ctrlKey && e.key === 'ArrowRight') player.next();
  else if (e.ctrlKey && e.key === 'ArrowLeft') player.prev();
});

// =====================================================================
// Menu de contexto (clique direito ou botão "…")
// =====================================================================
const ctx = $('#ctx');
let ctxState = null;
function hideCtx() { ctx.hidden = true; ctxState = null; }
function openCtx(t, x, y, opts = {}) {
  if (!t?.id) return;
  ctxState = { t, ...opts };
  const isFav = favorites.has(t.id);
  const isDl = downloaded.has(t.id);
  const plItems = `<button data-c="newpl">${ICON.listPlus}<span>Nova playlist…</span></button>` +
    myPlaylists.map((p) => `<button data-c="pl" data-id="${esc(p.id)}">${ICON.music}<span>${esc(p.title)}</span></button>`).join('') +
    ytLib.filter((p) => ytEditable(p) && !p.hidden).map((p) => `<button data-c="ytpl" data-id="${esc(p.id)}">${ICON.link}<span>${esc(p.title)} · YouTube</span></button>`).join('');
  const ytHere = !opts.playlistId && opts.fromList && location.hash.startsWith('#/playlist/') ? ytLib.find((p) => location.hash === '#/playlist/' + encodeURIComponent(p.id) || location.hash === '#/playlist/' + p.id) : null;
  ctxState.ytHere = ytHere?.id;
  ctx.innerHTML = opts.onlyPlaylists
    ? `<div class="ctx-head"><img src="${esc(t.thumb || '')}" alt=""><div style="min-width:0"><div class="q-title">Adicionar à playlist</div><div class="q-sub">${esc(t.title)}</div></div></div><div class="sub" style="padding:0">${plItems.replaceAll('class="sub"', '')}</div>`
    : `<div class="ctx-head"><img src="${esc(t.thumb || '')}" alt=""><div style="min-width:0"><div class="q-title">${esc(t.title)}</div><div class="q-sub">${esc(artistNames(t))}</div></div></div>
    <button data-c="play">${ICON.play}<span>Tocar agora</span></button>
    <button data-c="next">${ICON.next}<span>Tocar a seguir</span></button>
    <button data-c="end">${ICON.queueEnd}<span>Adicionar ao fim da fila</span></button>
    <button data-c="radio">${ICON.radio}<span>Iniciar rádio</span></button>
    <hr>
    <button data-c="plmenu">${ICON.listPlus}<span>Adicionar à playlist</span><span style="margin-left:auto;opacity:.5">›</span></button>
    <div class="sub" id="ctx-sub" hidden>${plItems}</div>
    <button data-c="fav">${isFav ? ICON.starFill : ICON.star}<span>${isFav ? 'Remover das Favoritas' : 'Favoritar'}</span></button>
    <button data-c="dl">${isDl ? ICON.check : ICON.dl}<span>${isDl ? 'Já baixada' : 'Baixar'}</span></button>
    <hr>
    ${t.album?.id ? `<button data-c="album">${ICON.album}<span>Ir para o álbum</span></button>` : ''}
    ${t.artists?.some((a) => a.id) ? `<button data-c="artist">${ICON.user}<span>Ir para o artista</span></button>` : ''}
    <button data-c="copy">${ICON.link}<span>Copiar link</span></button>
    ${opts.playlistId ? `<hr><button data-c="rmpl" class="danger">${ICON.trash}<span>Remover desta playlist</span></button>` : ''}
    ${ytHere ? `<hr><button data-c="rmyt" class="danger">${ICON.trash}<span>Remover desta playlist do YouTube</span></button>` : ''}
    ${opts.queueIndex != null && opts.queueIndex !== player.index ? `<hr><button data-c="rmq" class="danger">${ICON.x}<span>Tirar da fila</span></button>` : ''}`;
  ctx.hidden = false;
  const r = ctx.getBoundingClientRect();
  ctx.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  ctx.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
}
ctx.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-c]');
  if (!b || !ctxState) return;
  e.stopPropagation();
  const { t } = ctxState;
  const c = b.dataset.c;
  if (c === 'plmenu') { $('#ctx-sub').hidden = !$('#ctx-sub').hidden; b.classList.toggle('open'); const r = ctx.getBoundingClientRect(); if (r.bottom > innerHeight - 8) ctx.style.top = Math.max(8, innerHeight - r.height - 8) + 'px'; return; }
  const state = ctxState;
  hideCtx();
  switch (c) {
    case 'play': player.playList([t], 0, { radio: true, context: t.title }); break;
    case 'next': player.addNext(t); break;
    case 'end': player.queue.push(t); if (!player.current) player.jump(0); renderQueues(); player.save(); toast('Adicionada ao fim da fila'); break;
    case 'radio': player.playList([t], 0, { radio: true, context: `Rádio de ${t.title}` }); toast('Rádio iniciada'); break;
    case 'newpl': newPlaylist([t]); break;
    case 'pl': addToPlaylist(b.dataset.id, [t]); break;
    case 'fav': toggleFavorite(t); break;
    case 'dl': download([t]); break;
    case 'album': location.hash = '#/album/' + t.album.id; break;
    case 'artist': location.hash = '#/artist/' + t.artists.find((a) => a.id).id; break;
    case 'copy': navigator.clipboard?.writeText('https://music.youtube.com/watch?v=' + t.id).then(() => toast('Link copiado')); break;
    case 'rmpl': await api(`/my-playlists/${state.playlistId}/tracks/${t.id}`, { method: 'DELETE' }); toast('Removida da playlist'); loadMyPlaylists(); route(); break;
    case 'rmq': player.remove(state.queueIndex); break;
    case 'ytpl': try { await api(`/yt-playlist/${b.dataset.id}/tracks/${t.id}`, { method: 'POST' }); toast('Adicionada na playlist do YouTube'); } catch (err) { toast(err.message); } break;
    case 'rmyt':
      if (!confirm(`Tirar “${t.title}” da playlist no YouTube?`)) break;
      try { await api(`/yt-playlist/${state.ytHere}/tracks/${t.id}`, { method: 'DELETE' }); toast('Removida da playlist do YouTube'); route(); } catch (err) { toast(err.message); }
      break;
  }
});
document.addEventListener('click', (e) => { if (!ctx.hidden && !e.target.closest('#ctx')) hideCtx(); }, true);
document.addEventListener('scroll', hideCtx, true);
window.addEventListener('blur', hideCtx);

// Botão "…" nas faixas (roda antes do clique da linha).
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-more]');
  if (!b) return;
  e.stopPropagation();
  const l = lists.get(b.closest('[data-list]')?.dataset.list);
  const t = l?.tracks[Number(b.dataset.more)];
  const r = b.getBoundingClientRect();
  if (t) setTimeout(() => openCtx(t, r.right - 230, r.bottom + 4, { playlistId: l.playlistId, fromList: true }), 0);
}, true);

document.addEventListener('contextmenu', (e) => {
  if (e.target.closest('input, textarea')) return;
  const row = e.target.closest('.track');
  const card = e.target.closest('.card[data-key]');
  const q = e.target.closest('[data-qi]');
  let t = null, opts = {};
  if (row) { const l = lists.get(row.closest('[data-list]')?.dataset.list); t = l?.tracks[Number(row.dataset.index)]; opts.playlistId = l?.playlistId; opts.fromList = true; }
  else if (card) { const it = registry.get(card.dataset.key); if (it?.kind === 'song') t = it; }
  else if (q) { opts.queueIndex = Number(q.dataset.qi); t = player.queue[opts.queueIndex]; }
  else if (e.target.closest('#np-open, .fp-art, .fp-meta')) t = player.current;
  e.preventDefault(); // sem o menu padrão do navegador
  if (t) openCtx(t, e.clientX, e.clientY, opts);
  else hideCtx();
});

// =====================================================================
// Áudio: equalizador, reforço de grave, velocidade e transições suaves
// =====================================================================
const EQ_FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const EQ_PRESETS = {
  Plano: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Graves+': [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  'Agudos+': [0, 0, 0, 0, 0, 1, 2, 4, 5, 6],
  Vocal: [-2, -2, -1, 1, 3, 4, 3, 1, 0, -1],
  Rock: [4, 3, 2, 0, -1, -1, 1, 2, 3, 4],
  Pop: [-1, 1, 3, 4, 3, 0, -1, -1, 1, 2],
  Eletrônica: [5, 4, 2, 0, -2, 1, 0, 2, 4, 5],
  Funk: [6, 5, 3, 1, 0, -1, 0, 1, 2, 3],
  Acústico: [3, 2, 1, 1, 2, 2, 3, 3, 2, 1],
  Noite: [-3, -2, -1, 0, 1, 1, 0, -2, -4, -6],
};
const fx = Object.assign({ eqOn: false, preset: 'Plano', gains: [...EQ_PRESETS.Plano], speed: 1, keepPitch: true, bass: 0, fade: 3 }, store.get('fx', {}));
const saveFx = () => store.set('fx', fx);
let actx = null, nodes = null;

function ensureAudioGraph() {
  if (actx) { if (actx.state === 'suspended') actx.resume(); return; }
  try {
    // 'playback': memória maior, para não picotar com um jogo aberto
    actx = new AudioContext({ latencyHint: 'playback' });
    const src = actx.createMediaElementSource(audio);
    const bass = actx.createBiquadFilter();
    bass.type = 'lowshelf'; bass.frequency.value = 90;
    const bands = EQ_FREQS.map((f, i) => {
      const b = actx.createBiquadFilter();
      b.type = i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
      b.frequency.value = f; b.Q.value = 1.1;
      return b;
    });
    const fade = actx.createGain();
    // Limitador suave para o equalizador não distorcer quando aumenta muito.
    const limiter = actx.createDynamicsCompressor();
    limiter.threshold.value = -1; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.003; limiter.release.value = 0.1;
    let n = src;
    const input = actx.createGain(), out = actx.createGain();
    src.connect(input);
    n = bass;
    for (const x of [...bands, limiter]) { n.connect(x); n = x; }
    out.connect(fade);
    fade.connect(actx.destination);
    nodes = { input, bass, bands, limiter, out, fade, dirty: null };
    applyFx();
  } catch (e) { console.warn('Web Audio indisponível', e); }
}
function applyFx() {
  audio.defaultPlaybackRate = audio.playbackRate = fx.speed;
  audio.preservesPitch = fx.keepPitch;
  if (!nodes) return;
  nodes.bands.forEach((b, i) => (b.gain.value = fx.eqOn ? fx.gains[i] : 0));
  nodes.bass.gain.value = fx.bass;
  // sem ajuste nenhum, o som vai direto: filtros e limitador mudam o som mesmo zerados
  const dirty = fx.bass !== 0 || (fx.eqOn && fx.gains.some((x) => x !== 0));
  if (dirty === nodes.dirty) return;
  nodes.dirty = dirty;
  nodes.input.disconnect();
  nodes.limiter.disconnect();
  if (dirty) { nodes.input.connect(nodes.bass); nodes.limiter.connect(nodes.out); } else nodes.input.connect(nodes.out);
}
function rampFade(to, secs) {
  if (!nodes) return;
  const g = nodes.fade.gain;
  const now = actx.currentTime;
  g.cancelScheduledValues(now);
  g.setValueAtTime(g.value, now);
  g.linearRampToValueAtTime(to, now + Math.max(0.01, secs));
}
audio.addEventListener('play', ensureAudioGraph);

// Pausa/retoma com um fade curtinho (sem "clique" no som).
const rawToggle = player.toggle.bind(player);
player.toggle = function () {
  if (!this.current) return;
  if (!nodes || audio.error) return rawToggle(); // a música falhou: play busca o som de novo
  if (audio.paused) { nodes.fade.gain.value = 0; audio.play().catch(() => {}); rampFade(1, 0.25); }
  else { rampFade(0, 0.2); setTimeout(() => audio.pause(), 210); }
};

// Fade-in no começo e fade-out no fim de cada faixa.
let fadeInNext = false, fadingOut = false, crossIn = 0;

/**
 * Crossfade de verdade (as duas músicas tocam juntas por alguns segundos):
 * um player "fantasma" continua o fim da música atual, baixando o volume,
 * enquanto o player principal já começa a próxima, subindo o volume.
 */
function startCrossfade(left) {
  let done = false;
  const ghost = new Audio();
  ghost.preload = 'auto';
  ghost.src = audio.currentSrc || audio.src;
  ghost.playbackRate = audio.playbackRate;
  ghost.preservesPitch = audio.preservesPitch;
  let g;
  try {
    const src = actx.createMediaElementSource(ghost);
    g = actx.createGain();
    g.gain.value = 0;
    src.connect(g);
    g.connect(nodes.input); // passa pelo mesmo equalizador
  } catch { rampFade(0, left); return; }
  const fallback = () => { if (done) return; done = true; ghost.pause(); ghost.src = ''; rampFade(0, Math.max(0.3, (audio.duration - audio.currentTime) / (audio.playbackRate || 1))); };
  ghost.addEventListener('playing', () => {
    if (done) return;
    done = true;
    const now = actx.currentTime;
    const rem = Math.max(0.6, (ghost.duration - ghost.currentTime) / (ghost.playbackRate || 1));
    g.gain.setValueAtTime(1, now);
    g.gain.linearRampToValueAtTime(0, now + rem);
    crossIn = rem;
    player.next(true); // o player principal já vai para a próxima, com fade-in
    setTimeout(() => { ghost.pause(); ghost.removeAttribute('src'); ghost.load(); try { g.disconnect(); } catch {} }, rem * 1000 + 400);
  }, { once: true });
  ghost.currentTime = audio.currentTime + 0.12;
  ghost.play().catch(fallback);
  setTimeout(fallback, 1800); // se o fantasma demorar, cai para o fade simples
}
const rawPoe = player.poe.bind(player);
player.poe = function (autoplay, startAt, segue) {
  flushListen(true);
  fadeInNext = autoplay && fx.fade > 0;
  fadingOut = false;
  if (nodes) nodes.fade.gain.value = fadeInNext ? 0 : 1;
  const r = rawPoe(autoplay, startAt, segue);
  applyFx();
  updateNerd();
  pipUpdate();
  return r;
};
audio.addEventListener('playing', () => {
  if (fadeInNext) { fadeInNext = false; rampFade(1, crossIn || Math.min(fx.fade, 3)); crossIn = 0; }
  else if (nodes && !fadingOut && nodes.fade.gain.value < 0.01) rampFade(1, 0.2);
});
audio.addEventListener('timeupdate', () => {
  const left = (audio.duration - audio.currentTime) / (audio.playbackRate || 1);
  const hasNext = player.repeat !== 'off' || player.index < player.queue.length - 1 || player.radioSeed;
  // sem a próxima pronta não mistura: esta toca até o fim
  if (fx.fade > 0 && nodes && !fadingOut && !player.espera && pronta(player.proximas(1)[0]?.id) && hasNext && player.repeat !== 'one' && !sleep.endOfTrack && left > 0.6 && left <= fx.fade && !audio.paused && !audio.seeking) {
    fadingOut = true;
    startCrossfade(left);
  }
});
audio.addEventListener('seeking', () => { if (fadingOut) { fadingOut = false; rampFade(1, 0.15); } });

// Painel de efeitos
function renderFx() {
  $('#eq-on').checked = fx.eqOn;
  $('#eq').classList.toggle('off', !fx.eqOn);
  $('#eq-presets').innerHTML = Object.keys(EQ_PRESETS).map((p) => `<button data-preset="${p}" class="${fx.preset === p ? 'sel' : ''}">${p}</button>`).join('');
  $('#eq').innerHTML = EQ_FREQS.map((f, i) => `<div class="band"><b>${fx.gains[i] > 0 ? '+' : ''}${fx.gains[i]}</b><input type="range" min="-12" max="12" step="1" value="${fx.gains[i]}" data-band="${i}"><span>${f >= 1000 ? f / 1000 + 'k' : f}</span></div>`).join('');
  $('#speed').value = fx.speed; $('#speed-val').textContent = fx.speed.toFixed(2).replace('.', ',') + '×';
  $('#keep-pitch').checked = fx.keepPitch;
  $('#bass').value = fx.bass; $('#bass-val').textContent = fx.bass + ' dB';
  $('#fade').value = fx.fade; $('#fade-val').textContent = fx.fade ? fx.fade + ' s' : 'desl.';
  $('#skip-silence').checked = !!fx.skipSilence;
  $('#btn-fx').classList.toggle('on', fx.eqOn || fx.speed !== 1 || fx.bass > 0);
  renderUserPresets();
}
const togglePop = (id) => {
  const p = $(id);
  const open = p.hidden;
  document.querySelectorAll('.popover').forEach((x) => (x.hidden = true));
  p.hidden = !open;
  if (open && id === '#fx-panel') renderFx();
  if (open && id === '#sleep-menu') renderSleep();
};
$('#btn-fx').onclick = (e) => { e.stopPropagation(); togglePop('#fx-panel'); };
$('#btn-sleep').onclick = (e) => { e.stopPropagation(); togglePop('#sleep-menu'); };
document.addEventListener('click', (e) => { if (!e.target.closest('.pop-wrap')) document.querySelectorAll('.popover').forEach((x) => (x.hidden = true)); });
$('#fx-panel').addEventListener('input', (e) => {
  const t = e.target;
  if (t.dataset.band != null) { fx.gains[Number(t.dataset.band)] = Number(t.value); fx.preset = ''; fx.eqOn = true; }
  else if (t.id === 'eq-on') fx.eqOn = t.checked;
  else if (t.id === 'speed') fx.speed = Number(t.value);
  else if (t.id === 'keep-pitch') fx.keepPitch = t.checked;
  else if (t.id === 'bass') fx.bass = Number(t.value);
  else if (t.id === 'fade') fx.fade = Number(t.value);
  else if (t.id === 'skip-silence') fx.skipSilence = t.checked;
  ensureAudioGraph(); applyFx(); saveFx();
  if (t.dataset.band != null) {
    t.parentElement.querySelector('b').textContent = (fx.gains[t.dataset.band] > 0 ? '+' : '') + fx.gains[t.dataset.band];
    $('#eq-on').checked = true; $('#eq').classList.remove('off');
    $('#eq-presets').querySelectorAll('button').forEach((b) => b.classList.remove('sel'));
  } else renderFx();
});
$('#fx-panel').addEventListener('click', (e) => {
  e.stopPropagation();
  const p = e.target.closest('[data-preset]');
  if (p) { fx.preset = p.dataset.preset; fx.gains = [...EQ_PRESETS[fx.preset]]; fx.eqOn = fx.preset !== 'Plano'; ensureAudioGraph(); applyFx(); saveFx(); renderFx(); }
  if (e.target.id === 'fx-reset') { Object.assign(fx, { eqOn: false, preset: 'Plano', gains: [...EQ_PRESETS.Plano], speed: 1, keepPitch: true, bass: 0, fade: 3 }); applyFx(); saveFx(); renderFx(); toast('Efeitos restaurados'); }
});

// =====================================================================
// Timer para dormir
// =====================================================================
let sleep = { until: 0, endOfTrack: false, timer: null };
function renderSleep() {
  const on = sleep.until || sleep.endOfTrack;
  $('#sleep-status').textContent = sleep.endOfTrack ? 'Vai parar no fim desta música.'
    : sleep.until ? `Vai parar em ${fmtTime((sleep.until - Date.now()) / 1000)}.` : 'A música para sozinha depois do tempo escolhido.';
  $('#btn-sleep').classList.toggle('on', !!on);
  const left = $('#sleep-left');
  left.hidden = !on;
  left.textContent = sleep.endOfTrack ? '♪' : Math.ceil((sleep.until - Date.now()) / 60000) + 'm';
}
function setSleep(v) {
  clearInterval(sleep.timer);
  sleep = { until: 0, endOfTrack: false, timer: null };
  if (v === 'track') sleep.endOfTrack = true;
  else if (v !== 'off') {
    sleep.until = Date.now() + Number(v) * 60000;
    sleep.timer = setInterval(() => {
      const left = sleep.until - Date.now();
      if (left <= 0) {
        clearInterval(sleep.timer);
        // Abaixa o volume aos poucos em 8 s e pausa.
        ensureAudioGraph(); rampFade(0, 8);
        setTimeout(() => { audio.pause(); setSleep('off'); toast('Timer para dormir: música pausada. Boa noite!'); }, 8000);
        sleep.until = 0;
      }
      renderSleep();
    }, 1000);
  }
  renderSleep();
  toast(v === 'off' ? 'Timer desligado' : v === 'track' ? 'Vai parar no fim desta música' : `Timer: ${v} minutos`);
}
$('#sleep-menu').addEventListener('click', (e) => {
  e.stopPropagation();
  const b = e.target.closest('[data-sleep]');
  if (b) { setSleep(b.dataset.sleep); $('#sleep-menu').hidden = true; }
});
const rawNext = player.next.bind(player);
player.next = function (auto = false) {
  if (auto && sleep.endOfTrack) { setSleep('off'); audio.pause(); audio.currentTime = 0; toast('Timer para dormir: fim da música. Boa noite!'); return; }
  return rawNext(auto);
};

// =====================================================================
// Histórico: conta quanto de cada música foi ouvido (para o Resumo)
// =====================================================================
let listen = { track: null, acc: 0, last: 0 };
function flushListen(close) {
  const l = listen;
  if (l.track && l.acc >= 1) api('/history', { method: 'POST', body: { track: l.track, seconds: Math.round(l.acc) } }).catch(() => {});
  if (close && l.track) api('/history', { method: 'POST', body: { close: l.track.id } }).catch(() => {});
  listen = { track: close ? null : l.track, acc: 0, last: audio.currentTime };
}
audio.addEventListener('timeupdate', () => {
  const t = player.current;
  if (!t || audio.paused) return;
  if (listen.track?.id !== t.id) { listen = { track: t, acc: 0, last: audio.currentTime }; return; }
  const d = audio.currentTime - listen.last;
  listen.last = audio.currentTime;
  if (d > 0 && d < 2) listen.acc += d;
  if (listen.acc >= 30) flushListen(false);
});
audio.addEventListener('seeked', () => (listen.last = audio.currentTime));
audio.addEventListener('pause', () => flushListen(false));
window.addEventListener('beforeunload', () => flushListen(true));

// =====================================================================
// Informações técnicas ("stats for nerds")
// =====================================================================
let nerdSrc = null, nerdTimer = null;
function toggleNerd(show) {
  $('#nerd').hidden = !show;
  clearInterval(nerdTimer);
  if (show) { updateNerd(); nerdTimer = setInterval(renderNerd, 500); }
}
$('#nerd-close').onclick = () => toggleNerd(false);
async function updateNerd() {
  const t = player.current;
  if (!t || $('#nerd').hidden) return;
  nerdSrc = null;
  try { nerdSrc = await api('/source/' + t.id); } catch {}
  renderNerd();
}
function renderNerd() {
  const t = player.current;
  if (!t || $('#nerd').hidden) return;
  const s = nerdSrc || {};
  let buf = 0;
  for (let i = 0; i < audio.buffered.length; i++) if (audio.buffered.start(i) <= audio.currentTime && audio.buffered.end(i) >= audio.currentTime) buf = audio.buffered.end(i) - audio.currentTime;
  const rows = [
    ['ID do vídeo', t.id],
    ['Origem', s.local ? 'arquivo no PC' : `streaming (cliente ${s.client || '?'})`],
    ['Codec', `${s.codec || '?'}${s.itag ? ' · itag ' + s.itag : ''}`],
    ['Bitrate', s.bitrate ? s.bitrate + ' kbps' : '?'],
    ['Amostragem', s.sampleRate ? `${(s.sampleRate / 1000).toFixed(1)} kHz · ${s.channels === 1 ? 'mono' : 'estéreo'}` : actx ? `${actx.sampleRate / 1000} kHz (saída)` : '?'],
    ['Tamanho', s.size ? (s.size / 1048576).toFixed(2) + ' MB' : '?'],
    ['Volume original', s.loudnessDb != null ? `${s.loudnessDb > 0 ? '+' : ''}${Number(s.loudnessDb).toFixed(1)} dB` : '—'],
    ['Normalização', player.normalize ? `${(20 * Math.log10(player.gain || 1)).toFixed(1)} dB aplicado` : 'desligada'],
    ['Buffer', buf.toFixed(1) + ' s'],
    ['Velocidade', fx.speed.toFixed(2) + '×' + (fx.speed !== 1 ? (fx.keepPitch ? ' (tom mantido)' : ' (tom alterado)') : '')],
    ['Equalizador', fx.eqOn ? fx.preset || 'personalizado' : 'desligado'],
    ['Saída de áudio', actx ? `Web Audio ${actx.sampleRate / 1000} kHz · latência ${Math.round((actx.baseLatency || 0) * 1000)} ms` : 'direta'],
  ];
  if (s.file) rows.push(['Arquivo', s.file]);
  $('#nerd-body').innerHTML = rows.map(([k, v]) => `<div class="nerd-row"><span>${esc(k)}</span><span>${esc(v)}</span></div>`).join('');
}

// =====================================================================
// Mini player flutuante (fica por cima de todas as janelas)
// =====================================================================
let pipWin = null;
const PIP_CSS = `body{margin:0;font:13px "Segoe UI Variable Text","Segoe UI",system-ui;background:#111;color:#fff;overflow:hidden;user-select:none}
.w{position:relative;display:flex;align-items:center;gap:12px;height:100vh;padding:0 14px;box-sizing:border-box}
.bg{position:absolute;inset:-30%;background-size:cover;background-position:center;filter:blur(30px) saturate(1.6) brightness(.55)}
img{position:relative;width:72px;height:72px;border-radius:8px;object-fit:cover;box-shadow:0 6px 18px rgba(0,0,0,.5);flex:none}
.t{position:relative;flex:1;min-width:0}.n{font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:14px}
.a{opacity:.7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.c{display:flex;gap:4px;margin-top:8px}button{background:none;border:0;color:#fff;cursor:pointer;width:34px;height:34px;border-radius:50%;display:grid;place-items:center}
button:hover{background:rgba(255,255,255,.15)}svg{width:22px;height:22px;fill:currentColor}
.p{position:absolute;left:0;bottom:0;height:3px;background:#fff;opacity:.8}`;
async function openPip() {
  if (!('documentPictureInPicture' in window)) return toast('Este navegador não suporta o mini player flutuante.');
  if (pipWin) { pipWin.close(); return; }
  if (!player.current) return toast('Escolha uma música primeiro');
  pipWin = await documentPictureInPicture.requestWindow({ width: 380, height: 112 });
  const d = pipWin.document;
  d.head.innerHTML = `<style>${PIP_CSS}</style><title>Sonora</title>`;
  d.body.innerHTML = `<div class="w"><div class="bg" id="bg"></div><img id="img" alt=""><div class="t"><div class="n" id="n"></div><div class="a" id="a"></div>
    <div class="c"><button id="pv" title="Anterior"><svg viewBox="0 0 24 24"><path d="M11 6v12L2.5 12zM21.5 6v12L13 12z"/></svg></button><button id="pp" title="Tocar/Pausar"></button><button id="nx" title="Próxima"><svg viewBox="0 0 24 24"><path d="M13 6v12l8.5-6zM2.5 6v12L11 12z"/></svg></button><button id="fv" title="Favoritar"></button></div></div></div><div class="p" id="p"></div>`;
  d.getElementById('pv').onclick = () => player.prev();
  d.getElementById('pp').onclick = () => player.toggle();
  d.getElementById('nx').onclick = () => player.next();
  d.getElementById('fv').onclick = () => toggleFavorite(player.current).then(pipUpdate);
  pipWin.addEventListener('pagehide', () => { pipWin = null; $('#btn-pip').classList.remove('on'); });
  $('#btn-pip').classList.add('on');
  pipUpdate();
}
function pipUpdate() {
  if (!pipWin) return;
  const d = pipWin.document, t = player.current;
  if (!t) return;
  d.getElementById('img').src = t.thumb || '';
  d.getElementById('bg').style.backgroundImage = `url('${t.thumb || ''}')`;
  d.getElementById('n').textContent = t.title;
  d.getElementById('a').textContent = artistNames(t);
  d.getElementById('pp').innerHTML = audio.paused ? '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l12.5-7.5z"/></svg>' : '<svg viewBox="0 0 24 24"><rect x="5.5" y="4.5" width="4.5" height="15" rx="1.2"/><rect x="14" y="4.5" width="4.5" height="15" rx="1.2"/></svg>';
  d.getElementById('fv').innerHTML = favorites.has(t.id) ? '<svg viewBox="0 0 24 24" style="fill:#fa2d48"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg>' : '<svg viewBox="0 0 24 24" style="fill:none;stroke:#fff;stroke-width:2"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg>';
}
audio.addEventListener('play', pipUpdate);
audio.addEventListener('pause', pipUpdate);
audio.addEventListener('timeupdate', () => { if (pipWin && audio.duration) pipWin.document.getElementById('p').style.width = (audio.currentTime / audio.duration) * 100 + '%'; });
$('#btn-pip').onclick = openPip;

// Mais atalhos de teclado.
document.addEventListener('keydown', (e) => {
  if (/INPUT|TEXTAREA/.test(document.activeElement?.tagName) || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (e.key === 'ArrowUp') { e.preventDefault(); player.volume = Math.min(1, player.volume + 0.05); player.applyVolume(); store.set('volume', player.volume); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); player.volume = Math.max(0, player.volume - 0.05); player.applyVolume(); store.set('volume', player.volume); }
  else if (e.key === 'ArrowRight' && player.current) audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 10);
  else if (e.key === 'ArrowLeft' && player.current) audio.currentTime = Math.max(0, audio.currentTime - 10);
  else if (k === 'm') $('#mute').click();
  else if (k === 's') player.toggleShuffle();
  else if (k === 'r') $('#repeat').click();
  else if (k === 'f' && player.current) toggleFavorite(player.current);
  else if (k === 'q') $('#btn-queue').click();
  else if (k === 'p') openPip();
  else if (k === 'e') togglePop('#fx-panel');
  else if (k === 'i' && player.current) { if ($('#fp').hidden) openFull(); toggleNerd($('#nerd').hidden); }
});

// =====================================================================
// Foto da playlist: enviar do PC, usar a capa de uma música ou remover
// =====================================================================
function openCoverMenu(p, x, y) {
  const covers = [...new Map(p.tracks.filter((t) => t.thumb).map((t) => [bigThumb(t.thumb, 544), t])).entries()].slice(0, 24);
  ctxState = { t: null };
  ctx.innerHTML = `<div class="ctx-head"><div style="min-width:0"><div class="q-title">Foto da playlist</div><div class="q-sub">${esc(p.title)}</div></div></div>
    <button data-cv="upload"><svg viewBox="0 0 24 24"><path d="M12 16V4m0 0-4 4m4-4 4 4M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg><span>Escolher imagem do PC…</span></button>
    ${covers.length ? `<button data-cv="pick"><svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/></svg><span>Usar a capa de uma música</span></button>
      <div class="cover-grid" id="cover-grid" hidden>${covers.map(([u]) => `<img src="${esc(u)}" data-url="${esc(u)}" alt="">`).join('')}</div>` : ''}
    ${p.cover ? `<hr><button data-cv="remove" class="danger">${ICON.trash}<span>Remover foto (volta ao mosaico)</span></button>` : ''}`;
  ctx.hidden = false;
  const r = ctx.getBoundingClientRect();
  ctx.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  ctx.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
  ctx.onclick = async (e) => {
    e.stopPropagation();
    const b = e.target.closest('[data-cv]');
    const img = e.target.closest('[data-url]');
    const save = async (body, msg) => {
      try { await api(`/my-playlists/${p.id}/cover`, { method: 'POST', body }); toast(msg); hideCtx(); ctx.onclick = null; await loadMyPlaylists(); route(); }
      catch (err) { toast(err.message); }
    };
    if (img) return save({ url: img.dataset.url }, 'Foto da playlist trocada');
    if (!b) return;
    if (b.dataset.cv === 'pick') { $('#cover-grid').hidden = !$('#cover-grid').hidden; const rr = ctx.getBoundingClientRect(); if (rr.bottom > innerHeight - 8) ctx.style.top = Math.max(8, innerHeight - rr.height - 8) + 'px'; return; }
    if (b.dataset.cv === 'remove') return save({ remove: true }, 'Foto removida');
    if (b.dataset.cv === 'upload') {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = 'image/png,image/jpeg,image/webp,image/gif';
      inp.onchange = async () => {
        const f = inp.files?.[0];
        if (!f) return;
        if (f.size > 8 * 1024 * 1024) return toast('Imagem muito grande (máximo 8 MB)');
        // Corta no centro e reduz para 1000×1000, para ficar quadrada e leve.
        const dataUrl = await squareImage(f, 1000).catch(() => null);
        if (!dataUrl) return toast('Não consegui abrir essa imagem');
        save({ dataUrl }, 'Foto da playlist trocada');
      };
      inp.click();
    }
  };
}
// O menu de contexto normal usa outro handler; ao abrir o normal, removemos o da capa.
const rawOpenCtx = openCtx;
openCtx = function (...a) { ctx.onclick = null; return rawOpenCtx(...a); };
function squareImage(file, size) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(img.width, img.height);
      const c = document.createElement('canvas');
      c.width = c.height = Math.min(size, s);
      c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.9));
    };
    img.onerror = reject;
    img.src = url;
  });
}

// =====================================================================
// Reprodução automática, cores da capa e pular silêncio
// =====================================================================
const rawNextAuto = player.next.bind(player);
player.next = function (auto = false) {
  if (this.daFila && this.index >= this.queue.length - 1 && this.repeat === 'off' && !this.radioSeed && !this.closed && ui.autoplay) {
    this.radioSeed = this.daFila.id;
  }
  return rawNextAuto(auto);
};
const rawUpdateNP = player.updateNowPlaying.bind(player);
player.updateNowPlaying = function () {
  rawUpdateNP();
  $('#fp-art').src = bigThumb(this.current?.thumb, 1200);
  applyArtworkColors(this.current);
  renderUpNext();
};

let analyser = null, silentFor = 0, skipping = false;
setInterval(() => {
  if (!fx.skipSilence || !nodes || audio.paused || audio.seeking || fadingOut) { if (skipping) { skipping = false; applyFx(); } return; }
  const an = getAnalyser();
  if (!an) return;
  const buf = new Float32Array(an.fftSize);
  an.getFloatTimeDomainData(buf);
  let sum = 0;
  for (const v of buf) sum += v * v;
  const rms = Math.sqrt(sum / buf.length);
  if (rms < 0.004) silentFor += 0.1; else silentFor = 0;
  if (silentFor >= 0.5 && !skipping && audio.currentTime > 0.3) { skipping = true; audio.playbackRate = 4; }
  else if (silentFor === 0 && skipping) { skipping = false; applyFx(); }
}, 100);

// =====================================================================
// Biblioteca com abas (como no BitChord): Playlists, Músicas, Álbuns, Artistas
// =====================================================================
const rawLibrary = routes.library;
routes.library = async (_, params) => {
  const tab = params?.get('tab') || 'playlists';
  const tabs = [['playlists', 'Playlists'], ['songs', 'Músicas'], ['albums', 'Álbuns'], ['artists', 'Artistas']];
  const seg = `<div class="segmented" style="margin-bottom:22px">${tabs.map(([k, l]) => `<a class="${k === tab ? 'active' : ''}" href="#/library?tab=${k}">${l}</a>`).join('')}</div>`;
  if (tab === 'playlists') {
    await rawLibrary();
    view.querySelector('.page-title')?.insertAdjacentHTML('afterend', seg);
    view.querySelector('.page-title').textContent = 'Biblioteca';
    return;
  }
  loading();
  const known = await api('/library/known');
  let html = `<div><h1 class="page-title">Biblioteca</h1>${seg}`;
  if (!known.length) {
    view.innerHTML = html + `<div class="empty">${ICON.music}<div>Sua biblioteca se monta sozinha com o que você ouve, favorita e baixa.</div></div></div>`;
    return;
  }
  if (tab === 'songs') {
    const sorted = known.sort((a, b) => (b.favorite - a.favorite) || (b.plays - a.plays) || a.title.localeCompare(b.title));
    const lk = nextListKey();
    html += `<div class="actions" style="margin:0 0 12px"><button class="btn primary" data-playall="${lk}">${ICON.play} Tocar</button><button class="btn" data-shuffleall="${lk}">${ICON.shuffle} Aleatório</button>
      <input class="filter" id="lib-filter" placeholder="Filtrar músicas…"></div>` + trackList(sorted, { context: 'Biblioteca' });
    view.innerHTML = html + '</div>';
    $('#lib-filter').oninput = (e) => {
      const q = e.target.value.toLowerCase();
      view.querySelectorAll('.track').forEach((r) => (r.style.display = r.textContent.toLowerCase().includes(q) ? '' : 'none'));
    };
    return;
  }
  const groups = new Map();
  for (const t of known) {
    if (tab === 'albums') {
      if (!t.album?.id) continue;
      const g = groups.get(t.album.id) || { kind: 'album', id: t.album.id, title: t.album.name, thumb: t.thumb, subtitle: artistNames(t), n: 0 };
      g.n += 1 + t.plays; groups.set(t.album.id, g);
    } else {
      const a = t.artists?.find((x) => x.id);
      if (!a) continue;
      const g = groups.get(a.id) || { kind: 'artist', id: a.id, title: a.name, thumb: t.thumb, subtitle: '', n: 0, songs: 0 };
      g.n += 1 + t.plays; g.songs++; g.subtitle = `${g.songs} música${g.songs > 1 ? 's' : ''}`; groups.set(a.id, g);
    }
  }
  const items = [...groups.values()].sort((a, b) => b.n - a.n);
  html += items.length ? `<div class="grid">${items.map(cardHTML).join('')}</div>` : '<div class="empty">Nada aqui ainda.</div>';
  view.innerHTML = html + '</div>';
};

// =====================================================================
// Replay (estatísticas) no estilo do BitChord
// =====================================================================
const rawStats = routes.stats;
routes.stats = async (arg, params) => {
  await rawStats(arg, params);
  const days = Number(params.get('days') || 7);
  const s = await api('/stats?days=' + days).catch(() => null);
  const title = view.querySelector('.page-title');
  if (title) title.innerHTML = 'Replay <span class="muted" style="font-weight:600;font-size:20px">· sua música em números</span>';
  if (!s?.plays) return;
  const tt = s.topTracks[0], ta = s.topArtists[0], tal = s.topAlbums?.[0];
  const card = (cls, kind, img, label, big, sub, key) => `<div class="replay-card ${cls}" ${key ? `data-key="${esc(key)}"` : ''}>
    ${img ? `<div class="rc-bg" style="background-image:url('${esc(soft(img))}')"></div><img src="${esc(img)}" alt="" class="${kind === 'artist' ? 'round' : ''}">` : ''}
    <div class="rc-text"><div class="rc-label">${label}</div><div class="rc-big">${esc(big)}</div><div class="rc-sub">${esc(sub)}</div></div></div>`;
  const keyOf = (it) => (it?.id ? reg(it) : '');
  const html = `<div class="replay">
    ${card('minutes', '', '', 'Minutos ouvidos', Math.round(s.totalSec / 60).toLocaleString('pt-BR'), `${s.plays} reproduções · ${s.tracks} músicas`)}
    ${tt ? card('', 'song', bigThumb(tt.track.thumb, 544), 'Música mais ouvida', tt.track.title, `${artistNames(tt.track)} · ${tt.plays} reproduções`, keyOf(tt.track)) : ''}
    ${ta ? card('', 'artist', bigThumb(ta.thumb, 544), 'Artista mais ouvido', ta.name, `${Math.round(ta.sec / 60)} min · ${ta.plays} reproduções`, keyOf({ kind: 'artist', id: ta.id, title: ta.name })) : ''}
    ${tal ? card('', 'album', bigThumb(tal.thumb, 544), 'Álbum mais ouvido', tal.name, `${tal.artist} · ${Math.round(tal.sec / 60)} min`, keyOf({ kind: 'album', id: tal.id, title: tal.name })) : ''}
  </div>`;
  view.querySelector('.stat-cards')?.insertAdjacentHTML('beforebegin', html);
  if (s.topAlbums?.length > 1) {
    const h = [...view.querySelectorAll('h2')].find((x) => x.textContent.startsWith('Músicas mais ouvidas'));
    h?.insertAdjacentHTML('beforebegin', `<h2>Álbuns mais ouvidos</h2><div class="row">${s.topAlbums.map((a) => cardHTML({ kind: 'album', id: a.id, title: a.name, thumb: a.thumb, subtitle: `${a.artist} · ${Math.round(a.sec / 60)} min` })).join('')}</div>`);
  }
};

// =====================================================================
// Biblioteca salva (álbuns, playlists e artistas), mixes, buscas recentes,
// ferramentas da fila, presets do equalizador e integração com a barra de tarefas
// =====================================================================
const isSaved = (kind, id) => saved.some((s) => s.kind === kind && s.id === id);
function savedBtn(it, cls = 'round-btn plain') {
  const key = reg(it);
  const on = isSaved(it.kind, it.id);
  const label = it.kind === 'artist' ? (on ? 'Seguindo' : 'Seguir') : (on ? 'Salvo na biblioteca' : 'Salvar na biblioteca');
  const body = cls.includes('btn') && !cls.includes('round') ? `${on ? ICON.check : ICON.plus} ${on ? (it.kind === 'artist' ? 'Seguindo' : 'Salvo') : (it.kind === 'artist' ? 'Seguir' : 'Salvar')}` : (on ? ICON.check : ICON.plus);
  return `<button class="${cls} ${on ? 'on' : ''}" data-save-key="${esc(key)}" title="${label}">${body}</button>`;
}
async function toggleSaved(it) {
  if (!it) return;
  const r = await api('/saved', { method: 'POST', body: { item: it } });
  if (r.saved) saved.unshift({ kind: it.kind, id: it.id, title: it.title, thumb: it.thumb, subtitle: it.subtitle || '' });
  else saved = saved.filter((s) => !(s.kind === it.kind && s.id === it.id));
  toast(r.saved ? (it.kind === 'artist' ? `Você segue ${it.title}` : 'Salvo na sua biblioteca') : (it.kind === 'artist' ? 'Deixou de seguir' : 'Removido da biblioteca'));
  document.querySelectorAll(`[data-save-key="${CSS.escape(it.kind + ':' + it.id)}"]`).forEach((b) => {
    const on = r.saved;
    b.classList.toggle('on', on);
    b.title = it.kind === 'artist' ? (on ? 'Seguindo' : 'Seguir') : (on ? 'Salvo na biblioteca' : 'Salvar na biblioteca');
    const textual = b.classList.contains('btn');
    b.innerHTML = textual ? `${on ? ICON.check : ICON.plus} ${on ? (it.kind === 'artist' ? 'Seguindo' : 'Salvo') : (it.kind === 'artist' ? 'Seguir' : 'Salvar')}` : (on ? ICON.check : ICON.plus);
  });
  renderLibList();
}

// ---- mixes feitos com o que você mais ouve ----
let mixes = [];
async function fillMixes() {
  const slot = $('#mixes-slot');
  if (!slot) return;
  try { mixes = await api('/mixes'); } catch { mixes = []; }
  const s2 = $('#mixes-slot');
  if (!s2 || !mixes.length) return;
  s2.innerHTML = `<div class="shelf-head"><h2>Mixes para você</h2></div><div class="row">${mixes.map((m) => `
    <a class="card" href="#/mix/${esc(m.id)}"><div class="art"><img loading="lazy" decoding="async" src="${esc(bigThumb(m.thumb, 300))}" alt="">
      <button class="hover-play" data-mix-play="${esc(m.id)}" title="Tocar">${ICON.play}</button></div>
      <div class="c-title">${esc(m.title)}</div><div class="c-sub">${esc(m.subtitle)}</div></a>`).join('')}</div>`;
}
routes.mix = async (id) => {
  loading();
  if (id.startsWith('pv-')) { if (!findMix(id)) paraVoce = await api('/para-voce').catch(() => []); }
  else if (!mixes.length) mixes = await api('/mixes').catch(() => []);
  const m = findMix(id);
  if (!m) { view.innerHTML = '<div class="empty">Esse mix não está mais disponível. Ouça mais músicas e volte ao Início.</div>'; return; }
  const lk = nextListKey();
  const list = trackList(m.tracks, { context: m.title });
  view.innerHTML = `<div>${heroHTML({ kind: 'Mix', d: { title: m.title, thumb: m.thumb, subtitle: m.subtitle }, lk, extraMeta: ` · ${m.tracks.length} músicas` })}${list}</div>`;
};

// ---- buscas recentes ----
const recents = () => store.get('recentSearches', []);
function rememberSearch(q) {
  q = q.trim();
  if (!q) return;
  store.set('recentSearches', [q, ...recents().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 10));
}
function recentSearchesHTML() {
  const r = recents();
  if (!r.length) return '';
  return `<div class="shelf-head" style="margin-top:6px"><h2>Buscas recentes</h2><button id="clear-recents">Limpar</button></div>
    <div class="chips">${r.map((x) => `<a class="chip" href="#/search?q=${encodeURIComponent(x)}">${esc(x)}</a>`).join('')}</div>`;
}

// ---- ferramentas da fila ----
(function queueTools() {
  const head = $('#panel .panel-head');
  if (!head) return;
  const wrap = document.createElement('span');
  wrap.className = 'q-tools';
  wrap.innerHTML = `<button class="icon-btn sm" id="q-save" title="Salvar a fila como playlist">${ICON.listPlus}</button><button class="icon-btn sm" id="q-clear" title="Limpar a fila (mantém a música atual)">${ICON.trash}</button>`;
  head.insertBefore(wrap, $('#panel-close'));
  $('#q-save').onclick = async () => {
    if (!player.queue.length) return toast('A fila está vazia');
    const p = await newPlaylist(player.queue.slice());
    if (p) toast(`Fila salva como “${p.title}”`);
  };
  $('#q-clear').onclick = () => {
    if (player.queue.length <= 1) return toast('A fila já está vazia');
    player.queue = player.daFila ? [player.daFila] : [];
    player.index = player.daFila ? 0 : -1;
    player.radioSeed = null;
    renderQueues(); player.save();
    toast('Fila limpa');
  };
})();
function moveInQueue(from, to) {
  if (from === to || from < 0 || to < 0 || from >= player.queue.length || to >= player.queue.length) return;
  const cur = player.daFila;
  const [t] = player.queue.splice(from, 1);
  player.queue.splice(to, 0, t);
  player.index = player.queue.indexOf(cur);
  renderQueues(); player.save();
}
// arrastar para reordenar (usa o painel "Fila")
let qDrag = null;
document.addEventListener('dragstart', (e) => { const el = e.target.closest?.('#panel-body .q-item[data-qi]'); if (el) { qDrag = Number(el.dataset.qi); e.dataTransfer.effectAllowed = 'move'; } });
document.addEventListener('dragover', (e) => { if (qDrag != null && e.target.closest?.('#panel-body .q-item')) e.preventDefault(); });
document.addEventListener('drop', (e) => { const el = e.target.closest?.('#panel-body .q-item[data-qi]'); if (qDrag != null && el) { e.preventDefault(); moveInQueue(qDrag, Number(el.dataset.qi)); } qDrag = null; });
document.addEventListener('dragend', () => { qDrag = null; });
new MutationObserver(() => document.querySelectorAll('#panel-body .q-item[data-qi]').forEach((el) => { el.draggable = true; })).observe($('#panel-body'), { childList: true });

// ---- presets do equalizador (os seus) ----
const userEq = () => store.get('eqUser', {});
function renderUserPresets() {
  const box = $('#eq-presets');
  if (!box) return;
  box.querySelectorAll('.u').forEach((x) => x.remove());
  for (const name of Object.keys(userEq())) {
    const b = document.createElement('button');
    b.className = 'u' + (fx.preset === 'u:' + name ? ' sel' : '');
    b.dataset.upreset = name;
    b.innerHTML = `${esc(name)} <i data-udel="${esc(name)}" title="Apagar este preset">×</i>`;
    box.appendChild(b);
  }
  const add = document.createElement('button');
  add.className = 'u add';
  add.dataset.usave = '1';
  add.textContent = '+ Salvar atual';
  box.appendChild(add);
}
document.addEventListener('click', (e) => {
  const fxp = e.target.closest('#fx-panel');
  if (!fxp) return;
  const del = e.target.closest('[data-udel]');
  const up = e.target.closest('[data-upreset]');
  if (e.target.closest('[data-usave]')) {
    const name = (prompt('Nome do preset do equalizador:', 'Meu som') || '').trim().slice(0, 24);
    if (!name) return;
    store.set('eqUser', { ...userEq(), [name]: [...fx.gains] });
    fx.preset = 'u:' + name; fx.eqOn = true; applyFx(); saveFx(); renderFx(); toast('Preset salvo');
  } else if (del) {
    e.stopPropagation();
    const all = userEq(); delete all[del.dataset.udel]; store.set('eqUser', all);
    if (fx.preset === 'u:' + del.dataset.udel) fx.preset = '';
    renderFx(); toast('Preset apagado');
  } else if (up) {
    const g = userEq()[up.dataset.upreset];
    if (!g) return;
    fx.gains = [...g]; fx.preset = 'u:' + up.dataset.upreset; fx.eqOn = true;
    ensureAudioGraph(); applyFx(); saveFx(); renderFx();
  }
}, true);

// ---- barra de tarefas e notificações (só na janela própria) ----
if (IN_SHELL) {
  const glyph = (draw) => { const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d'); g.fillStyle = '#fff'; draw(g); return c.toDataURL('image/png'); };
  const tri = (g, x, dir) => { g.beginPath(); g.moveTo(x, 8); g.lineTo(x + dir * 14, 16); g.lineTo(x, 24); g.closePath(); g.fill(); };
  window.sonoraShell.setIcons({
    prev: glyph((g) => { g.fillRect(6, 8, 3, 16); g.beginPath(); g.moveTo(26, 8); g.lineTo(11, 16); g.lineTo(26, 24); g.closePath(); g.fill(); }),
    next: glyph((g) => { g.fillRect(23, 8, 3, 16); g.beginPath(); g.moveTo(6, 8); g.lineTo(21, 16); g.lineTo(6, 24); g.closePath(); g.fill(); }),
    play: glyph((g) => { tri(g, 9, 1); g.beginPath(); g.moveTo(9, 6); g.lineTo(25, 16); g.lineTo(9, 26); g.closePath(); g.fill(); }),
    pause: glyph((g) => { g.fillRect(8, 7, 6, 18); g.fillRect(18, 7, 6, 18); }),
  });
  const sh = window.sonoraShell;
  audio.addEventListener('play', () => sh.setPlaying(true));
  audio.addEventListener('pause', () => sh.setPlaying(false));
  let lastProg = 0;
  audio.addEventListener('timeupdate', () => {
    const now = performance.now();
    if (now - lastProg < 900) return;
    lastProg = now;
    const d = audio.duration;
    sh.setProgress(d && isFinite(d) ? audio.currentTime / d : -1);
  });
  // aviso na área de notificações do Windows quando a música muda e o app não está em foco
  let lastNotified = null;
  const rawNP = player.updateNowPlaying.bind(player);
  player.updateNowPlaying = function () {
    rawNP();
    const t = this.current;
    if (!t || !ui.notifyTrack || t.id === lastNotified || document.hasFocus()) { lastNotified = t?.id ?? lastNotified; return; }
    lastNotified = t.id;
    sh.notify({ title: t.title, body: artistNames(t) + (t.album?.name ? ' · ' + t.album.name : ''), cover: bigThumb(t.thumb, 300) });
  };
}

// cliques novos
document.addEventListener('click', async (e) => {
  let x;
  if ((x = e.target.closest('[data-save-key]'))) { e.preventDefault(); e.stopPropagation(); toggleSaved(registry.get(x.dataset.saveKey)); return; }
  if ((x = e.target.closest('[data-mix-play]'))) {
    e.preventDefault(); e.stopPropagation();
    const m = findMix(x.dataset.mixPlay);
    if (m) player.playList(m.tracks, 0, { context: m.title });
    return;
  }
  if ((x = e.target.closest('[data-dl-cancel]'))) { e.stopPropagation(); await api(`/downloads/${encodeURIComponent(x.dataset.dlCancel)}/cancel`, { method: 'POST' }); renderDownloadsInto(await refreshDownloads()); return; }
  if ((x = e.target.closest('[data-dl-retry]'))) { e.stopPropagation(); await api(`/downloads/${encodeURIComponent(x.dataset.dlRetry)}/retry`, { method: 'POST' }); startDlPolling(); renderDownloadsInto(await refreshDownloads()); return; }
  if (e.target.closest('#dl-clear-failed')) { await api('/downloads-clear-failed', { method: 'POST' }); renderDownloadsInto(await refreshDownloads()); return; }
  if (e.target.closest('#clear-recents')) { store.set('recentSearches', []); route(); return; }
}, true);

// =====================================================================
// "Oi" para o servidor
// =====================================================================
// Fora da janela própria (versão com navegador), o servidor só fecha quando para de receber este sinal.
if (!IN_SHELL) setInterval(() => fetch('/api/ping').catch(() => {}), 10000);
// ---------- módulos da beta (rádios, inteligentes, Spotify, compartilhar, temas, contas, atualização, registro) ----------
const MOD = initModules({
  api, view, $, esc, ICON, toast, store, ui, setUI, resetUI, onUI, routes, trackList, nextListKey, player, loading, heroHTML, mosaicHTML,
  loadMyPlaylists, audio, getAnalyser, SET_CATS, sw, sl, row, route, applyArtworkColors,
});
initComunidade({ api, view, $, esc, ICON, toast, store, routes, player, loading, loadMyPlaylists });
const PERS = initPersonalizar({ $, esc, ICON, toast, sw, sl, seg, row, presets: MOD.presets, player, applyArtworkColors });
BIB = initBiblioteca({ api, $, esc, ICON, toast, routes, route, view, presets: MOD.presets, renderLibList, getPlaylists: allPlaylists, state: () => ({ downloaded, active: activeDownloads }), startDlPolling, refreshDownloads });
CONTAS = initContas({ api, $, esc, ICON, toast, view, routes, cardHTML, renderLibList, onAccount: () => { loginWarned = false; naoTem.clear(); renderAccount(); loadYtLib(); route(); } });
PLS = initBuscaPlaylists({ soft, api, view, $, esc, ICON, toast, routes, cardHTML, loading, player, renderQueues, fmtTime, loadMyPlaylists, mixOrder });
initNovidades({ routes, view, esc, store, lyricDemo: PERS.lyricDemo, $ });
const EXTRAS = initExtras({
  api, $, esc, ICON, toast, routes, view, player, audio, fmtTime, fmtDur, artistNames, bigThumb, getPlaylists: allPlaylists, SET_CATS,
  act: { fav: () => (player.current ? toggleFavorite(player.current) : toast('Toque uma música primeiro')), full: openFull, pip: openPip, sleep: setSleep, luck: () => PERS.luck(), undo: () => { if (undoUI()) { if (ui.accent === 'Cor da capa') applyArtworkColors(player.current); if (location.hash.startsWith('#/personalizar')) route(); } else toast('Nada para desfazer'); } },
  PERS_TABS: TABS,
});
window.__extras = EXTRAS;
window.__sala = initSala({ api, $, esc, ICON, toast, routes, view, player, audio, store });
// arrastar a borda da barra lateral muda a largura dela
{
  const g = document.createElement('div');
  g.className = 'side-grip';
  const grip = (e) => Math.round((ui.sidePos === 'direita' ? innerWidth - e.clientX : e.clientX) / (ui.textSize / 100));
  g.title = 'Arraste para mudar a largura. Clique duas vezes para voltar ao normal.';
  document.querySelector('.side').append(g);
  g.onpointerdown = (e) => { g.setPointerCapture(e.pointerId); g.classList.add('on'); };
  g.onpointermove = (e) => {
    if (!g.classList.contains('on')) return;
    const w = grip(e);
    document.documentElement.style.setProperty('--side-full', Math.max(200, Math.min(460, w)) + 'px');
  };
  g.onpointerup = (e) => { if (!g.classList.contains('on')) return; g.classList.remove('on'); setUI({ sideWidth: Math.max(200, Math.min(460, grip(e))) }); };
  g.ondblclick = () => setUI({ sideWidth: DEFAULTS.sideWidth });
}
// ---------- início ----------
(async () => {
  try { window.__cfg = await api('/config'); player.normalize = window.__cfg.normalize; } catch {}
  await Promise.all([refreshDownloads(), loadFavorites(), loadMyPlaylists(), loadProfile(), api('/saved').then((s) => { saved = s; }).catch(() => {})]);
  renderLibList();
  loadYtLib();
  // Reinstalou ou abriu em outro navegador? Traz de volta o visual guardado na conta.
  if (me.exists && me.ui && !hadSavedUI) setUI(me.ui);
  applyFx();
  renderAccount();
  player.applyVolume();
  player.restore();
  refreshFavButtons();
  if (!location.hash) location.hash = '#/' + (ui.startPage || 'home');
  else route();
  // Primeira vez: oferece criar a conta local (dá para pular).
  let skipped = false;
  try { skipped = !!localStorage.getItem('wz-skip'); } catch {}
  if (!me.exists && !skipped) setTimeout(() => openWizard(), 700);
  else if (me.exists && me.setupDone === false && !skipped) setTimeout(() => openWizard({ edit: true }), 700); // conta nova criada em "Contas no PC"
  MOD.maybeTerms();
})();
