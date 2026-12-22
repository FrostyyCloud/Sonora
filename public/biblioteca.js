// Sonora — biblioteca: pastas, fixadas, ordenar, repetidas, "manter baixada" e tema por playlist.
// Tudo fica em ui.lib, que já é salvo junto com o perfil.
import { ui, setUI, setOverlay } from './appearance.js';

const EMPTY = { folders: [], pins: [], offline: [], themes: {}, filter: 'tudo' };
export const lib = () => ({ ...EMPTY, ...ui.lib });
const save = (patch) => setUI({ lib: { ...lib(), ...patch } });
const toggle = (list, id, on) => (on ? [...list.filter((x) => x !== id), id] : list.filter((x) => x !== id));

/** Suas playlists na ordem da barra lateral: fixadas, pastas e o resto. */
export function libGroups(playlists) {
  const l = lib();
  const by = new Map(playlists.map((p) => [p.id, p]));
  const pins = l.pins.map((id) => by.get(id)).filter(Boolean);
  const folders = l.folders.map((f) => ({ ...f, list: f.items.map((id) => by.get(id)).filter((p) => p && !l.pins.includes(p.id)) }));
  const used = new Set([...l.pins, ...l.folders.flatMap((f) => f.items)]);
  return { pins, folders, rest: playlists.filter((p) => !used.has(p.id)), filter: l.filter };
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
/** Repetidas: mesmo título e mesmo artista. A primeira fica. */
export function duplicates(tracks) {
  const seen = new Set(), out = [];
  for (const t of tracks) {
    const k = `${norm(t.title)}|${norm(t.artists?.[0]?.name)}`;
    if (seen.has(k)) out.push(t); else seen.add(k);
  }
  return out;
}
const SORTS = {
  titulo: ['Título', (a, b) => a.title.localeCompare(b.title, 'pt')],
  artista: ['Artista', (a, b) => (a.artists?.[0]?.name || '').localeCompare(b.artists?.[0]?.name || '', 'pt') || a.title.localeCompare(b.title, 'pt')],
  album: ['Álbum', (a, b) => (a.album?.name || '').localeCompare(b.album?.name || '', 'pt')],
  curtas: ['Mais curtas primeiro', (a, b) => (a.duration || 0) - (b.duration || 0)],
  longas: ['Mais longas primeiro', (a, b) => (b.duration || 0) - (a.duration || 0)],
};

export function initBiblioteca({ api, $, esc, ICON, toast, routes, route, view, presets, renderLibList, getPlaylists, state, startDlPolling, refreshDownloads }) {
  // ------------------------------------------------------------ menu flutuante
  let pop = null;
  const close = () => { pop?.remove(); pop = null; };
  function menu(x, y, title, items) {
    close();
    pop = document.createElement('div');
    pop.className = 'ctx';
    pop.setAttribute('role', 'menu');
    pop.innerHTML = `<div class="ctx-head"><div class="q-title">${esc(title)}</div></div><div class="pop-list">${items.map((it, i) => (it ? `<button data-i="${i}" class="${it.danger ? 'danger' : ''}">${ICON[it.icon] || ''}<span>${esc(it.label)}</span>${it.on ? ICON.check : ''}</button>` : '<hr>')).join('')}</div>`;
    document.body.append(pop);
    const z = Number(document.body.style.zoom) || 1;
    pop.style.left = `${Math.max(8, Math.min(x / z, innerWidth / z - pop.offsetWidth - 8))}px`;
    pop.style.top = `${Math.max(8, Math.min(y / z, innerHeight / z - pop.offsetHeight - 8))}px`;
    pop.onclick = (e) => { const b = e.target.closest('[data-i]'); if (!b) return; e.stopPropagation(); const it = items[b.dataset.i]; close(); it.run(); };
  }
  document.addEventListener('pointerdown', (e) => { if (pop && !pop.contains(e.target)) close(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  addEventListener('hashchange', close);

  // ------------------------------------------------------------------- pastas
  const newFolder = (withId) => {
    const name = prompt('Nome da pasta:', 'Nova pasta')?.trim();
    if (!name) return;
    save({ folders: [...lib().folders.map((f) => ({ ...f, items: f.items.filter((x) => x !== withId) })), { id: 'f' + Date.now(), name: name.slice(0, 60), open: true, items: withId ? [withId] : [] }] });
    renderLibList();
  };
  const moveTo = (id, folder) => {
    save({ folders: lib().folders.map((f) => ({ ...f, items: toggle(f.items, id, f.id === folder) })) });
    renderLibList();
  };
  function playlistMenu(id, x, y) {
    const p = getPlaylists().find((q) => q.id === id);
    if (!p) return;
    const l = lib(), pinned = l.pins.includes(id), off = l.offline.includes(id), inF = l.folders.find((f) => f.items.includes(id));
    menu(x, y, p.title, [
      { icon: 'star', label: pinned ? 'Desafixar do topo' : 'Fixar no topo', run: () => { save({ pins: toggle(l.pins, id, !pinned) }); renderLibList(); } },
      { icon: 'dl', label: 'Manter baixada', on: off, run: () => setOffline(id, !off) },
      { icon: 'palette', label: 'Tema desta playlist…', on: !!l.themes[id], run: () => themeMenu(id, x, y) },
      null,
      ...l.folders.filter((f) => f !== inF).map((f) => ({ icon: 'folder', label: `Mover para “${f.name}”`, run: () => moveTo(id, f.id) })),
      ...(inF ? [{ icon: 'x', label: `Tirar de “${inF.name}”`, run: () => moveTo(id, null) }] : []),
      { icon: 'folder', label: 'Mover para pasta nova…', run: () => newFolder(id) },
    ]);
  }
  function folderMenu(id, x, y) {
    const f = lib().folders.find((q) => q.id === id);
    if (!f) return;
    menu(x, y, f.name, [
      { icon: 'pencil', label: 'Renomear pasta', run: () => { const n = prompt('Novo nome da pasta:', f.name)?.trim(); if (n) { save({ folders: lib().folders.map((q) => (q.id === id ? { ...q, name: n.slice(0, 60) } : q)) }); renderLibList(); } } },
      { icon: 'trash', label: 'Desfazer pasta (as playlists ficam)', run: () => { save({ folders: lib().folders.filter((q) => q.id !== id) }); renderLibList(); } },
    ]);
  }

  const side = $('#my-pls');
  side.addEventListener('contextmenu', (e) => {
    const p = e.target.closest('[data-pl]'), f = e.target.closest('[data-folder]');
    if (!p && !f) return;
    e.preventDefault();
    if (p) playlistMenu(p.dataset.pl, e.clientX, e.clientY); else folderMenu(f.dataset.folder, e.clientX, e.clientY);
  });
  side.addEventListener('click', (e) => {
    const c = e.target.closest('[data-lf]'), f = e.target.closest('[data-folder]');
    if (c) { e.preventDefault(); save({ filter: c.dataset.lf }); renderLibList(); }
    else if (f) { e.preventDefault(); save({ folders: lib().folders.map((q) => (q.id === f.dataset.folder ? { ...q, open: !q.open } : q)) }); renderLibList(); }
  });
  // arrastar uma playlist para dentro de uma pasta
  let drag = null;
  side.addEventListener('dragstart', (e) => { const p = e.target.closest?.('[data-pl]'); drag = p?.dataset.pl || null; });
  side.addEventListener('dragover', (e) => { const f = drag && e.target.closest('[data-folder]'); side.querySelectorAll('.drop').forEach((x) => x.classList.toggle('drop', x === f)); if (f) { e.preventDefault(); f.classList.add('drop'); } });
  side.addEventListener('drop', (e) => { const f = drag && e.target.closest('[data-folder]'); if (f) { e.preventDefault(); moveTo(drag, f.dataset.folder); } });
  side.addEventListener('dragend', () => { drag = null; side.querySelectorAll('.drop').forEach((x) => x.classList.remove('drop')); });

  $('#new-folder').onclick = () => newFolder();

  // ---------------------------------------------------------- manter baixada
  const tried = new Set(); // não insiste na mesma música sem parar
  async function syncOffline() {
    if (!navigator.onLine) return 0;
    const ids = lib().offline.filter((id) => getPlaylists().some((p) => p.id === id));
    let n = 0;
    for (const id of ids) {
      const yt = getPlaylists().find((q) => q.id === id).src === 'yt';
      const p = await api((yt ? '/playlist/' : '/my-playlists/') + encodeURIComponent(id)).catch(() => null);
      const { downloaded, active } = state();
      const busy = new Set(active.map((a) => a.id));
      const tracks = (p?.tracks || []).filter((t) => t.id && !downloaded.has(t.id) && !busy.has(t.id) && !tried.has(t.id));
      if (!tracks.length) continue;
      tracks.forEach((t) => tried.add(t.id));
      await api('/downloads', { method: 'POST', body: { tracks } });
      n += tracks.length;
    }
    if (n) { await refreshDownloads(); startDlPolling(); }
    return n;
  }
  async function setOffline(id, on) {
    save({ offline: toggle(lib().offline, id, on) });
    renderLibList();
    if (!on) return toast('Músicas novas não baixam mais sozinhas. As que já estão no PC ficam.');
    const n = await syncOffline().catch(() => 0);
    toast(n ? `Baixando ${n} música(s). As próximas que entrarem baixam sozinhas.` : 'Pronto. As músicas novas desta playlist baixam sozinhas.');
  }
  let later = 0;
  const changed = () => { clearTimeout(later); later = setTimeout(() => syncOffline().catch(() => {}), 4000); };

  // ------------------------------------------------------- tema por playlist
  const allThemes = () => [...presets, ...(ui.savedThemes || []).map((t, i) => ({ id: 'meu' + i, ...t }))];
  function themeMenu(id, x, y) {
    const cur = lib().themes[id];
    const set = (v) => { const t = { ...lib().themes }; if (v) t[id] = v; else delete t[id]; save({ themes: t }); overlay(); };
    menu(x, y, 'Tema desta playlist', [
      { icon: 'x', label: 'Usar o visual normal', on: !cur, run: () => set(null) },
      ...allThemes().map((t) => ({ icon: 'palette', label: t.name, on: cur?.name === t.name, run: () => set({ name: t.name, patch: t.patch }) })),
    ]);
  }
  function overlay() {
    const id = decodeURIComponent(/^#\/(?:mypl|playlist)\/([^?]+)/.exec(location.hash)?.[1] || '');
    setOverlay(lib().themes[id]?.patch || null);
  }
  addEventListener('hashchange', overlay);

  // ------------------------------------------------------- página da playlist
  const findIn = (box, tracks) => {
    $('#pl-find').oninput = (e) => {
      const q = norm(e.target.value);
      box.querySelectorAll('.track').forEach((r) => { const t = tracks(Number(r.dataset.index)); r.hidden = !!q && !norm(t).includes(q); });
    };
  };
  const FIND = '<input type="search" id="pl-find" placeholder="Procurar nesta playlist" aria-label="Procurar nesta playlist">';
  const keepHTML = (on) => `<label class="keep"><span class="switch"><input type="checkbox" id="pl-keep" ${on ? 'checked' : ''}><span></span></span> Manter baixada</label>`;

  // playlists do YouTube: procurar, manter baixada e o menu. A ordem e as músicas são da conta, não mexemos nelas aqui.
  const rawYt = routes.playlist;
  routes.playlist = async (id, ...rest) => {
    await rawYt(id, ...rest);
    overlay();
    const box = view.querySelector('.tracks');
    if (!box) return;
    const inLib = getPlaylists().some((p) => p.id === id);
    box.insertAdjacentHTML('beforebegin', `<div class="pl-tools">${FIND}${inLib ? `<button class="btn" id="pl-more">Fixar, pasta ou tema…</button>${keepHTML(lib().offline.includes(id))}` : ''}</div>`);
    const text = [...box.querySelectorAll('.track')].map((r) => `${r.querySelector('.t-title')?.textContent} ${r.querySelector('.t-artist')?.textContent} ${r.querySelector('.t-album')?.textContent}`);
    findIn(box, (i) => text[i]);
    if (!inLib) return;
    $('#pl-more').onclick = (e) => { e.stopPropagation(); playlistMenu(id, e.clientX, e.clientY); };
    $('#pl-keep').onchange = (e) => setOffline(id, e.target.checked);
  };

  const rawMypl = routes.mypl;
  routes.mypl = async (id, ...rest) => {
    await rawMypl(id, ...rest);
    overlay();
    const tracksBox = view.querySelector('.tracks'), actions = view.querySelector('.hero .actions');
    if (!actions) return;
    actions.insertAdjacentHTML('beforeend', `<button class="round-btn" id="pl-more" title="Mais opções">${ICON.more}</button>`);
    $('#pl-more').onclick = (e) => { e.stopPropagation(); playlistMenu(id, e.clientX, e.clientY); };
    if (!tracksBox) return;
    const p = await api('/my-playlists/' + encodeURIComponent(id));
    if (!tracksBox.isConnected) return;
    const dup = duplicates(p.tracks), off = lib().offline.includes(id);
    tracksBox.insertAdjacentHTML('beforebegin', `<div class="pl-tools">
      ${FIND}
      <select id="pl-sort" aria-label="Ordenar"><option value="">Ordenar por…</option>${Object.entries(SORTS).map(([k, [n]]) => `<option value="${k}">${n}</option>`).join('')}</select>
      <button class="btn" id="pl-dup">${dup.length ? `Tirar repetidas (${dup.length})` : 'Sem repetidas'}</button>
      ${keepHTML(off)}</div>`);
    $('#pl-dup').disabled = !dup.length;
    findIn(tracksBox, (i) => { const t = p.tracks[i]; return `${t?.title} ${t?.artists?.map((a) => a.name).join(' ')} ${t?.album?.name || ''}`; });
    $('#pl-sort').onchange = async (e) => {
      const s = SORTS[e.target.value];
      if (!s) return;
      await api('/my-playlists/' + encodeURIComponent(id), { method: 'PATCH', body: { order: [...p.tracks].sort(s[1]).map((t) => t.id) } });
      toast(`Ordenada por ${s[0].toLowerCase()}`);
      route();
    };
    $('#pl-dup').onclick = async () => {
      if (!confirm(`Tirar ${dup.length} música(s) repetida(s)?\n\n${dup.slice(0, 12).map((t) => t.title).join('\n')}${dup.length > 12 ? '\n…' : ''}`)) return;
      for (const t of dup) await api(`/my-playlists/${encodeURIComponent(id)}/tracks/${encodeURIComponent(t.id)}`, { method: 'DELETE' });
      toast('Repetidas tiradas');
      route();
    };
    $('#pl-keep').onchange = (e) => setOffline(id, e.target.checked);
  };

  setTimeout(() => syncOffline().catch(() => {}), 15000);
  addEventListener('online', changed);
  overlay();
  return { changed };
}

export const sizeText = (b) => (b > 1e9 ? `${(b / 1e9).toFixed(1).replace('.', ',')} GB` : `${Math.round(b / 1e6)} MB`);
