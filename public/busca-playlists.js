// Sonora — busca de playlists (YouTube Music, comunidade, YouTube e Spotify) e a tela de uma playlist do Spotify.
// A procura em si é toda feita no Rust (src/playlists.rs); aqui é só a tela.
const SOURCES = [
  ['comunidade', 'Comunidade', 'Feitas por quem usa o YouTube Music'],
  ['ytm', 'YouTube Music', 'Feitas pelo YouTube Music'],
  ['spotify', 'Spotify', 'Dos artistas que aparecem nesta busca'],
  ['youtube', 'YouTube', 'De canais do YouTube'],
];

export function initBuscaPlaylists({ soft, api, view, $, esc, ICON, toast, routes, cardHTML, loading, player, renderQueues, fmtTime, loadMyPlaylists, mixOrder }) {
  const ask = (q, src, next = '') => api(`/playlists/search?q=${encodeURIComponent(q)}&src=${src}${next ? '&next=' + next : ''}`);
  const alive = (el) => document.body.contains(el);
  const url = (q, src) => `#/search?q=${encodeURIComponent(q)}&type=playlist${src ? '&src=' + src : ''}`;
  const note = (src) => (src === 'spotify'
    ? 'Nenhum artista desta busca tem playlist na página pública do Spotify. Busque pelo nome de um artista ou cole o link da playlist aqui em cima.'
    : 'Nada encontrado aqui.');

  // Enche uma seção em fila (várias fontes na mesma tela). Sem resultado, some.
  async function fillRow(box, q, src, name, hint, skip) {
    box.innerHTML = `<h2>${esc(name)}</h2><p class="muted pls-wait">Procurando…</p>`;
    try {
      const d = await ask(q, src);
      if (!alive(box)) return 0;
      const items = d.items.filter((i) => !skip.has(i.id));
      items.forEach((i) => skip.add(i.id));
      if (!items.length) { box.remove(); return 0; }
      box.innerHTML = `<div class="pls-head"><div><h2>${esc(name)}</h2><p class="muted">${esc(hint)}</p></div><a class="btn" href="${url(q, src)}">Ver todas</a></div>
        <div class="row">${items.slice(0, 24).map(cardHTML).join('')}</div>`;
      return items.length;
    } catch (e) {
      if (alive(box)) box.innerHTML = `<h2>${esc(name)}</h2><p class="muted">Não deu para buscar aqui: ${esc(e.message)}</p>`;
      return 0;
    }
  }

  // Aba Playlists da busca.
  async function render(box, q, src) {
    const chips = [['', 'Todas'], ...SOURCES].map(([k, l]) => `<a class="chip ${k === src ? 'active' : ''}" href="${url(q, k)}">${l}</a>`).join('');
    box.innerHTML = `<div class="chips pls-chips">${chips}</div><div class="pls-body"></div>`;
    const body = box.querySelector('.pls-body');
    if (!src) {
      const skip = new Set();
      const n = await Promise.all(SOURCES.map(([k, l, h]) => { const s = document.createElement('section'); body.append(s); return fillRow(s, q, k, l, h, skip); }));
      if (alive(body) && !n.some(Boolean) && !body.children.length) body.innerHTML = '<div class="empty">Nada encontrado.</div>';
      return;
    }
    body.innerHTML = '<p class="muted">Procurando…</p>';
    const seen = new Set();
    let next = '';
    const more = async (btn) => {
      if (btn) { btn.disabled = true; btn.textContent = 'Procurando…'; }
      const d = await ask(q, src, next);
      if (!alive(body)) return;
      if (!seen.size) body.innerHTML = `<div class="grid"></div><div class="pls-more"></div>`;
      const items = d.items.filter((i) => !seen.has(i.id) && seen.add(i.id));
      body.querySelector('.grid').insertAdjacentHTML('beforeend', items.map(cardHTML).join(''));
      next = d.next || '';
      if (!seen.size) { body.innerHTML = `<div class="empty">${note(src)}</div>`; return; }
      const foot = body.querySelector('.pls-more');
      foot.innerHTML = next ? '<button class="btn">Mostrar mais</button>' : `<p class="muted">Fim: ${seen.size} playlists</p>`;
      foot.querySelector('button')?.addEventListener('click', (e) => more(e.currentTarget).catch((er) => { toast(er.message); e.target.disabled = false; e.target.textContent = 'Mostrar mais'; }));
    };
    await more();
  }

  // Aba Tudo: comunidade e Spotify entram depois, sem atrasar o resto.
  function extra(box, q) {
    const skip = new Set([...box.querySelectorAll('.card.playlist')].map((c) => (c.dataset.key || '').split(':')[1]));
    for (const [k, l, h] of SOURCES.filter(([k]) => k === 'comunidade' || k === 'spotify')) {
      const s = document.createElement('section');
      box.append(s);
      fillRow(s, q, k, k === 'comunidade' ? 'Playlists da comunidade' : 'Playlists do Spotify', h, skip);
    }
  }

  // Link do Spotify colado na busca.
  async function openLink(raw) {
    const r = await api('/spotify-resolve?url=' + encodeURIComponent(raw));
    if (r.id) { location.replace(`#/spotify/${r.kind === 'playlist' ? '' : r.kind + '-'}${r.id}`); return; }
    view.innerHTML = `<div><h1 class="page-title">Playlists do Spotify</h1><p class="muted">${r.kind === 'user' ? 'Playlists que este perfil deixa públicas' : 'Playlists na página deste artista'}</p>
      ${r.items.length ? `<div class="grid" style="margin-top:18px">${r.items.map(cardHTML).join('')}</div>` : '<div class="empty">Nenhuma playlist pública nesta página.</div>'}</div>`;
  }

  // ---------- tocar uma lista do Spotify: acha cada música no YouTube Music, sempre um pouco à frente ----------
  let run = 0;
  const find = (t) => api('/spotify-find', { method: 'POST', body: t }).catch(() => null);
  async function play(d, start = 0, shuffle = false) {
    const my = ++run;
    let list = d.tracks.slice(start);
    if (shuffle) player.setShuffle(true);
    // aleatório: a playlist inteira entra, com a escolhida na frente
    if (shuffle) list = await mixOrder(d.tracks);
    else if (player.shuffle) list = [d.tracks[start], ...await mixOrder(d.tracks.filter((_, k) => k !== start), d.tracks[start])];
    if (my !== run) return;
    toast('Procurando as músicas…');
    let i = 0, first = null;
    while (i < list.length && !first && my === run) first = await find(list[i++]);
    if (my !== run) return;
    if (!first) return toast('Não achei essas músicas no YouTube Music');
    player.playList([first], 0, { context: d.name, closed: true });
    const queue = player.queue;
    while (i < list.length) {
      if (my !== run || player.queue !== queue) return; // tocou outra coisa
      if (queue.length - player.index > 12) { await new Promise((r) => setTimeout(r, 2500)); continue; }
      const got = await Promise.all(list.slice(i, i + 3).map(find));
      i += 3;
      if (my !== run || player.queue !== queue) return;
      queue.push(...got.filter((t) => t && !queue.some((x) => x.id === t.id)));
      renderQueues();
    }
  }
  async function playId(id) { return play(await api('/spotify/' + encodeURIComponent(id))); }

  routes.spotify = async (id) => {
    loading();
    const d = await api('/spotify/' + encodeURIComponent(id));
    const min = Math.round(d.tracks.reduce((s, t) => s + (t.durationMs || 0), 0) / 60000);
    view.innerHTML = `<div><div class="hero"><div class="hero-bg" style="background-image:url('${esc(soft(d.thumb, 3.5))}')"></div>${d.thumb ? `<img src="${esc(d.thumb)}" alt="">` : ''}
        <div style="min-width:0"><div class="kind">Do Spotify</div><h1>${esc(d.name)}</h1><div class="meta">${esc([d.owner, `${d.tracks.length} músicas`, min ? min + ' min' : ''].filter(Boolean).join(' · '))}</div>
        <div class="desc">O som vem do YouTube Music. O Sonora acha cada música pelo nome e artista.${d.tracks.length >= 100 ? ' A página pública do Spotify mostra só as 100 primeiras.' : ''}</div></div></div>
      <div class="action-bar"><button class="round-btn big-play" id="sp-play" title="Tocar">${ICON.play}</button>
        <button class="round-btn plain" id="sp-shuf" title="Aleatório">${ICON.shuffle}</button>
        <button class="btn" id="sp-save">Guardar no Sonora</button></div>
      <div class="sp-list">${d.tracks.map((t, i) => `<button class="sp-row" data-i="${i}"><span class="n">${i + 1}</span><span class="tt"><b>${esc(t.title)}</b><i>${esc(t.artist)}</i></span><span class="du">${t.durationMs ? fmtTime(t.durationMs / 1000) : ''}</span></button>`).join('')}</div></div>`;
    const go = (...a) => play(d, ...a).catch((e) => toast(e.message));
    $('#sp-play').onclick = () => { player.setShuffle(false); go(); };
    $('#sp-shuf').onclick = () => go(0, true);
    view.querySelector('.sp-list').onclick = (e) => { const b = e.target.closest('.sp-row'); if (b) go(Number(b.dataset.i)); };
    $('#sp-save').onclick = async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try {
        const job = await api('/import/spotify', { method: 'POST', body: { lists: [{ name: d.name, tracks: d.tracks }] } });
        for (;;) {
          const s = await api('/import/' + job.id);
          if (s.status === 'rodando') { b.textContent = `Guardando ${s.done} de ${s.total}`; await new Promise((r) => setTimeout(r, 900)); continue; }
          const r = s.results?.[0];
          await loadMyPlaylists();
          b.textContent = r ? `Guardada: ${r.matched} de ${r.total} músicas` : 'Não deu para guardar';
          if (r?.playlistId) toast(`“${d.name}” está nas suas playlists`);
          return;
        }
      } catch (er) { toast(er.message); b.disabled = false; b.textContent = 'Guardar no Sonora'; }
    };
  };

  return { render, extra, openLink, playId };
}
