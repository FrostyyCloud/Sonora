// Sonora — módulos da versão 1.3 (beta fechada):
// rádios, playlists inteligentes, importar do Spotify, compartilhar playlist, temas prontos,
// fundo que pulsa, várias contas no PC, atualização automática e Registro.
// O app.js entrega os ajudantes dele em initModules(ctx) e este arquivo cuida do resto.

import { radioIcon } from './extras.js';
export function initModules(c) {
  const { api, view, $, esc, ICON, toast, store, ui, setUI, resetUI, routes, trackList, nextListKey, player, loading, heroHTML, mosaicHTML, loadMyPlaylists, audio, getAnalyser, SET_CATS, sw, sl, row, getMe, openWizard } = c;
  const log = (cat, msg, data) => window.sonoraLog?.action(cat, msg, data);
  const fmtDate = (t) => { try { return new Date(t).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' }); } catch { return String(t); } };
  const fmtBytes = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  const download = (name, text, type = 'text/plain') => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + text], { type: type + ';charset=utf-8' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } };
  const pickFiles = (accept, multiple = false) => new Promise((res) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = accept; inp.multiple = multiple;
    inp.onchange = () => res([...inp.files]);
    inp.click();
  });
  const hue = (s) => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };

  // ---------- janela (modal) ----------
  function modal({ title, body, wide = false, onClose }) {
    document.getElementById('sn-modal')?.remove();
    const m = document.createElement('div');
    m.id = 'sn-modal';
    m.className = 'modal-bg';
    m.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-label="${esc(title)}"><div class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn" data-close title="Fechar">${ICON.x}</button></div><div class="modal-body">${body}</div></div>`;
    const close = () => { m.remove(); document.removeEventListener('keydown', onKey, true); onClose?.(); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    m.addEventListener('mousedown', (e) => { if (e.target === m) close(); });
    m.querySelector('[data-close]').onclick = close;
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(m);
    m.close = close;
    return m;
  }

  // =====================================================================
  // Rádios
  // =====================================================================
  let radioCat = null;
  const getRadios = async () => (radioCat ||= await api('/radios'));
  const radioTile = (r) => `<button class="radio-tile" data-radio="${esc(r.id)}" style="--a:${r.a};--b:${r.b}" title="${esc(r.desc)}"><span class="rt-ic">${radioIcon(r.id)}</span><b>${esc(r.name)}</b><span>${esc(r.desc)}</span><i class="rt-play">${ICON.play}</i></button>`;
  async function playRadio(id, name) {
    toast(`Montando a rádio “${name}”…`);
    log('rádio', `Tocar rádio: ${name}`);
    const r = await api('/radio/' + encodeURIComponent(id));
    if (!r.tracks?.length) throw new Error('Não consegui montar essa rádio agora.');
    player.playList(r.tracks, 0, { radio: true, context: `Rádio ${r.name}` });
  }
  routes.radios = async () => {
    loading();
    const cat = await getRadios();
    const groups = [...new Set(cat.map((r) => r.group))];
    view.innerHTML = `<div><h1 class="page-title">Rádios</h1>
      <p class="muted" style="margin:-4px 0 16px">Estações que se montam na hora, com músicas misturadas e sem repetir artista em seguida. Quando acabam, continuam com músicas parecidas.</p>
      <div class="import-box"><input id="rc-q" placeholder="Crie a sua: digite um artista, um estilo ou um clima (ex.: samba de raiz, chuva e café)"><button class="btn primary" id="rc-go">${ICON.radio} Criar rádio</button></div>
      ${groups.map((g) => `<h2>${esc(g)}</h2><div class="radio-grid">${cat.filter((r) => r.group === g).map(radioTile).join('')}</div>`).join('')}</div>`;
    const go = async () => {
      const q = $('#rc-q').value.trim();
      if (!q) return;
      const b = $('#rc-go'); b.disabled = true;
      try {
        toast(`Montando a rádio “${q}”…`);
        const r = await api('/radio-custom?q=' + encodeURIComponent(q));
        if (!r.tracks?.length) throw new Error('Não achei músicas para isso. Tente outras palavras.');
        player.playList(r.tracks, 0, { radio: true, context: `Rádio ${r.name}` });
      } catch (e) { toast(e.message); } finally { b.disabled = false; }
    };
    $('#rc-go').onclick = go;
    $('#rc-q').onkeydown = (e) => { if (e.key === 'Enter') go(); };
  };
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-radio]');
    if (!t) return;
    e.preventDefault(); e.stopPropagation();
    t.classList.add('busy');
    try { await playRadio(t.dataset.radio, t.querySelector('b').textContent); } catch (err) { toast(err.message); } finally { t.classList.remove('busy'); }
  }, true);

  // prateleira de rádios no Início
  const rawHome = routes.home;
  routes.home = async (...a) => {
    await rawHome(...a);
    try {
      const cat = await getRadios();
      const box = view.firstElementChild;
      if (!box || location.hash.replace('#/', '').split('?')[0] !== 'home' && location.hash !== '' && location.hash !== '#/') return;
      if (box.querySelector('#home-radios')) return;
      const pick = cat.slice().sort(() => Math.random() - 0.5).slice(0, 8);
      box.insertAdjacentHTML('beforeend', `<div id="home-radios" data-home="radios"><div class="shelf-head"><h2>Rádios</h2><a class="link" href="#/radios">Ver todas</a></div><div class="radio-grid short">${pick.map(radioTile).join('')}</div></div>`);
    } catch {}
  };

  // =====================================================================
  // Playlists inteligentes
  // =====================================================================
  let smartMeta = null;
  const smartGrad = (id) => { const h = hue(id); return `linear-gradient(135deg, hsl(${h} 70% 38%), hsl(${(h + 50) % 360} 75% 52%))`; };
  const smartCard = (s) => `<a class="card" href="#/smart/${esc(s.id)}"><div class="art smart-art" style="background:${smartGrad(s.id)}"><span>${ICON.bolt}</span></div><div class="c-title">${esc(s.name)}</div><div class="c-sub">${s.count} músicas${s.builtin ? '' : ' · sua'}</div></a>`;
  async function smartSection() {
    const d = await api('/smart');
    smartMeta = d;
    return `<div class="shelf-head"><h2>Playlists inteligentes</h2><button class="btn" id="smart-new">${ICON.plus} Nova</button></div>
      <p class="muted" style="margin:-4px 0 10px">Se montam sozinhas a partir do que você ouve, favorita e baixa. Atualizam toda vez que você abre.</p>
      <div class="grid">${d.items.map(smartCard).join('')}</div>`;
  }
  routes.smart = async (id) => {
    loading();
    if (!id) {
      view.innerHTML = `<div><h1 class="page-title">Inteligentes</h1>${await smartSection()}</div>`;
      $('#smart-new').onclick = () => smartBuilder();
      return;
    }
    const s = await api('/smart/' + encodeURIComponent(id));
    const lk = nextListKey();
    const list = trackList(s.tracks, { context: s.name });
    const grad = smartGrad(s.id);
    view.innerHTML = `<div><div class="hero"><div class="hero-bg" style="background:${grad}"></div><div class="smart-hero-art" style="background:${grad}">${ICON.bolt}</div>
        <div style="min-width:0"><div class="kind">Playlist inteligente</div><h1>${esc(s.name)}</h1><div class="meta">${s.tracks.length} músicas · se atualiza sozinha</div><div class="desc">${esc(s.desc || '')}</div>
        <div class="smart-rule">${ruleText(s.rule)}</div></div></div>
      <div class="action-bar">
        ${s.tracks.length ? `<button class="round-btn big-play" data-playall="${lk}" title="Tocar">${ICON.play}</button><button class="round-btn plain" data-shuffleall="${lk}" title="Aleatório">${ICON.shuffle}</button><button class="round-btn plain" data-dlall="${lk}" title="Baixar tudo">${ICON.dl}</button>` : ''}
        <button class="btn" id="sm-save">${ICON.listPlus} Salvar como playlist</button>
        ${s.builtin ? `<button class="btn" id="sm-copy">${ICON.pencil} Copiar e editar</button>` : `<button class="btn" id="sm-edit">${ICON.pencil} Editar regras</button><button class="round-btn plain" id="sm-del" title="Apagar">${ICON.trash}</button>`}
      </div>
      ${s.tracks.length ? list : `<div class="empty">${ICON.bolt}<div>Nenhuma música combina com essas regras ainda. Ouça mais músicas e volte aqui.</div></div>`}</div>`;
    $('#sm-save').onclick = async () => {
      if (!s.tracks.length) return toast('Não há músicas para salvar');
      const p = await api('/my-playlists', { method: 'POST', body: { title: s.name, tracks: s.tracks } });
      await loadMyPlaylists();
      toast(`Salva como “${p.title}”`);
    };
    $('#sm-copy')?.addEventListener('click', () => smartBuilder({ name: s.name + ' (cópia)', rule: s.rule }));
    $('#sm-edit')?.addEventListener('click', () => smartBuilder({ id: s.id, name: s.name, rule: s.rule }));
    $('#sm-del')?.addEventListener('click', async () => {
      if (!confirm(`Apagar a playlist inteligente “${s.name}”? As músicas não são apagadas.`)) return;
      await api('/smart/' + s.id, { method: 'DELETE' });
      toast('Playlist inteligente apagada');
      location.hash = '#/library';
    });
  };
  function ruleText(rule) {
    const F = smartMeta?.fields || {}, S = smartMeta?.sorts || {};
    const conds = (rule.conds || []).map((x) => `<span class="chip-rule">${esc(F[x.f]?.label || x.f)} ${F[x.f]?.type === 'bool' ? (x.v === true || x.v === 'true' ? 'sim' : 'não') : esc(x.op) + ' ' + esc(x.v)}</span>`).join(rule.match === 'any' ? ' <em>ou</em> ' : ' <em>e</em> ');
    return `${conds || '<span class="chip-rule">Todas as músicas conhecidas</span>'} <em>· ordem:</em> <span class="chip-rule">${esc(S[rule.sort] || 'Aleatório')}</span> <em>· até</em> <span class="chip-rule">${rule.limit}</span>`;
  }
  const OPS = { text: ['contém', 'não contém', 'é'], number: ['>=', '<=', '='], bool: ['é'] };
  async function smartBuilder(init = {}) {
    if (!smartMeta) smartMeta = await api('/smart');
    const { fields, sorts } = smartMeta;
    const rule = JSON.parse(JSON.stringify(init.rule || { match: 'all', conds: [{ f: 'ouvidas', op: '>=', v: 1 }], sort: 'ouvidas', limit: 50 }));
    const m = modal({ title: init.id ? 'Editar playlist inteligente' : 'Nova playlist inteligente', wide: true, body: `
      <label class="fld">Nome<input id="sb-name" maxlength="80" value="${esc(init.name || '')}" placeholder="Ex.: Para treinar"></label>
      <div class="fld">Incluir músicas que combinam com
        <div class="seg-inline" id="sb-match"><button data-v="all" class="${rule.match !== 'any' ? 'sel' : ''}">todas as regras</button><button data-v="any" class="${rule.match === 'any' ? 'sel' : ''}">qualquer regra</button></div></div>
      <div id="sb-conds"></div>
      <button class="btn" id="sb-add">${ICON.plus} Adicionar regra</button>
      <div class="sb-row"><label class="fld">Ordenar por<select id="sb-sort">${Object.entries(sorts).map(([k, l]) => `<option value="${k}" ${rule.sort === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label class="fld">Limite<input id="sb-limit" type="number" min="1" max="500" value="${rule.limit || 50}"></label></div>
      <div class="sb-preview" id="sb-prev">Calculando…</div>
      <div class="modal-actions"><button class="btn" data-close2>Cancelar</button><button class="btn primary" id="sb-save">Salvar</button></div>` });
    const condsBox = m.querySelector('#sb-conds');
    const drawConds = () => {
      condsBox.innerHTML = rule.conds.map((x, i) => {
        const def = fields[x.f] || fields.ouvidas;
        const ops = OPS[def.type];
        if (!ops.includes(x.op)) x.op = ops[0];
        const val = def.type === 'bool'
          ? `<select data-k="v"><option value="true" ${x.v === true || x.v === 'true' ? 'selected' : ''}>sim</option><option value="false" ${x.v === false || x.v === 'false' ? 'selected' : ''}>não</option></select>`
          : `<input data-k="v" ${def.type === 'number' ? 'type="number" step="any"' : ''} value="${esc(x.v ?? '')}" placeholder="valor">`;
        return `<div class="cond" data-i="${i}"><select data-k="f">${Object.entries(fields).map(([k, d]) => `<option value="${k}" ${x.f === k ? 'selected' : ''}>${esc(d.label)}</option>`).join('')}</select>
          <select data-k="op" ${ops.length === 1 ? 'hidden' : ''}>${ops.map((o) => `<option ${o === x.op ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>${val}
          <button class="icon-btn" data-rm title="Remover regra">${ICON.x}</button></div>`;
      }).join('') || '<p class="muted">Sem regras: entram todas as músicas conhecidas.</p>';
    };
    let prevT;
    const preview = () => {
      clearTimeout(prevT);
      prevT = setTimeout(async () => {
        rule.sort = m.querySelector('#sb-sort').value;
        rule.limit = Number(m.querySelector('#sb-limit').value) || 50;
        try {
          const r = await api('/smart/preview', { method: 'POST', body: { rule } });
          const p = m.querySelector('#sb-prev');
          if (p) p.innerHTML = r.tracks.length ? `<b>${r.tracks.length}</b> músicas combinam. Exemplos: ${r.tracks.slice(0, 3).map((t) => esc(t.title)).join(', ')}${r.tracks.length > 3 ? '…' : ''}` : 'Nenhuma música combina com essas regras (ainda).';
        } catch (e) { const p = m.querySelector('#sb-prev'); if (p) p.textContent = e.message; }
      }, 250);
    };
    drawConds(); preview();
    condsBox.addEventListener('input', (e) => {
      const el = e.target, i = Number(el.closest('.cond')?.dataset.i);
      if (!el.dataset.k || isNaN(i)) return;
      const x = rule.conds[i];
      if (el.dataset.k === 'v' && el.tagName === 'SELECT') x.v = el.value === 'true'; else x[el.dataset.k] = el.value;
      if (el.dataset.k === 'f') { const t = fields[el.value].type; x.op = OPS[t][0]; x.v = t === 'bool' ? true : ''; drawConds(); }
      preview();
    });
    condsBox.addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) { rule.conds.splice(Number(b.closest('.cond').dataset.i), 1); drawConds(); preview(); } });
    m.querySelector('#sb-add').onclick = () => { if (rule.conds.length >= 8) return toast('No máximo 8 regras'); rule.conds.push({ f: 'ouvidas', op: '>=', v: 1 }); drawConds(); preview(); };
    m.querySelector('#sb-match').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; rule.match = b.dataset.v; m.querySelectorAll('#sb-match button').forEach((x) => x.classList.toggle('sel', x === b)); preview(); };
    m.querySelector('#sb-sort').onchange = preview; m.querySelector('#sb-limit').oninput = preview;
    m.querySelector('[data-close2]').onclick = m.close;
    m.querySelector('#sb-save').onclick = async () => {
      const name = m.querySelector('#sb-name').value.trim();
      if (!name) return toast('Dê um nome para a playlist');
      rule.sort = m.querySelector('#sb-sort').value; rule.limit = Number(m.querySelector('#sb-limit').value) || 50;
      try {
        const s = init.id ? await api('/smart/' + init.id, { method: 'PUT', body: { name, rule } }) : await api('/smart', { method: 'POST', body: { name, rule } });
        m.close(); toast('Playlist inteligente salva'); location.hash = '#/smart/' + s.id; if (location.hash === '#/smart/' + s.id) c.route();
      } catch (e) { toast(e.message); }
    };
  }

  // =====================================================================
  // Biblioteca: inteligentes + importar do Spotify + código/arquivo compartilhado
  // =====================================================================
  const rawLibrary = routes.library;
  routes.library = async (...a) => {
    await rawLibrary(...a);
    try {
      const box = view.firstElementChild;
      const actions = box.querySelector('.actions');
      actions?.insertAdjacentHTML('beforeend', `<button class="btn" id="lib-spotify">${ICON.upload} Importar do Spotify</button><button class="btn" id="lib-code">${ICON.link} Abrir playlist compartilhada</button>`);
      $('#lib-spotify')?.addEventListener('click', openSpotifyImport);
      $('#lib-code')?.addEventListener('click', openShareImport);
      const html = await smartSection();
      box.insertAdjacentHTML('beforeend', html);
      $('#smart-new')?.addEventListener('click', () => smartBuilder());
    } catch {}
  };

  // ---------- importar do Spotify ----------
  function parseCSV(text) {
    const rows = []; let cur = [], f = '', q = false;
    text = text.replace(/^﻿/, '');
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',') { cur.push(f); f = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; cur.push(f); f = ''; if (cur.length > 1 || cur[0]) rows.push(cur); cur = []; }
      else f += ch;
    }
    if (f || cur.length) { cur.push(f); rows.push(cur); }
    return rows;
  }
  const baseName = (n) => String(n || '').replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
  /** Lê qualquer um dos formatos que o Spotify/Exportify entregam e devolve listas {name, tracks}. */
  function parseSpotifyFile(name, text) {
    const out = [];
    const t = text.trim();
    if (t.startsWith('{') || t.startsWith('[')) {
      let j; try { j = JSON.parse(t); } catch { return out; }
      if (Array.isArray(j.playlists)) { // Playlist1.json
        for (const p of j.playlists) {
          const tr = (p.items || []).map((it) => it.track && { title: it.track.trackName, artist: it.track.artistName, album: it.track.albumName }).filter((x) => x?.title);
          if (tr.length) out.push({ name: p.name || 'Playlist', tracks: tr });
        }
      } else if (Array.isArray(j.tracks)) { // YourLibrary.json
        const tr = j.tracks.map((x) => ({ title: x.track, artist: x.artist, album: x.album })).filter((x) => x.title);
        if (tr.length) out.push({ name: 'Músicas curtidas (Spotify)', tracks: tr });
      } else if (Array.isArray(j)) { // lista simples de objetos
        const tr = j.map((x) => ({ title: x.title || x.track || x.trackName || x.name, artist: x.artist || x.artistName || '', album: x.album || '' })).filter((x) => x.title);
        if (tr.length) out.push({ name: baseName(name) || 'Importada', tracks: tr });
      }
      return out;
    }
    const rows = parseCSV(text);
    const head = rows[0]?.map((x) => x.toLowerCase().trim()) || [];
    const iT = head.findIndex((h) => /^(track name|track|title|nome da faixa|música|musica)$/.test(h));
    const iA = head.findIndex((h) => /^(artist name\(s\)|artist name|artist|artists|artista|artistas)$/.test(h));
    if (iT >= 0) {
      const iB = head.findIndex((h) => /^(album name|album|álbum)$/.test(h));
      const iD = head.findIndex((h) => /duration/.test(h));
      const tr = rows.slice(1).map((r) => ({ title: r[iT], artist: String(r[iA] || '').split(/[;,]/)[0], album: iB >= 0 ? r[iB] : '', durationMs: iD >= 0 ? Number(r[iD]) || 0 : 0 })).filter((x) => x.title);
      if (tr.length) out.push({ name: baseName(name) || 'Importada do Spotify', tracks: tr });
      return out;
    }
    // texto livre: "Artista - Título" por linha
    const tr = t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
      const k = l.search(/\s[-–—]\s/);
      return k > 0 ? { artist: l.slice(0, k).trim(), title: l.slice(k).replace(/^\s[-–—]\s/, '').trim() } : { artist: '', title: l };
    }).filter((x) => x.title);
    if (tr.length) out.push({ name: baseName(name) || 'Lista colada', tracks: tr });
    return out;
  }
  function openSpotifyImport() {
    let found = [];
    const m = modal({ title: 'Importar do Spotify', wide: true, body: `
      <p class="muted" style="margin-top:0">Cole o link de uma playlist, álbum ou música do Spotify. A playlist precisa ser pública. Não precisa de conta nem de Premium.</p>
      <div class="inline"><input type="text" id="sp-url" placeholder="https://open.spotify.com/playlist/…" aria-label="Link do Spotify" style="flex:1;min-width:240px"><button class="btn primary" id="sp-link">Buscar</button></div>
      <p class="muted">O Spotify mostra só as primeiras músicas de playlists muito grandes por link (cerca de 100). Para trazer todas, use um arquivo:</p>
      <ol class="how">
        <li>No site <b>exportify.net</b> (grátis), entre com o Spotify e baixe os <b>.csv</b> das playlists; <i>ou</i></li>
        <li>No Spotify: <b>Conta → Privacidade → Baixar seus dados</b>. Do ZIP use <code>YourLibrary.json</code> e <code>Playlist1.json</code>.</li>
      </ol>
      <div class="inline"><button class="btn" id="sp-files">${ICON.upload} Escolher arquivos…</button></div>
      <textarea id="sp-text" placeholder="Ou cole aqui uma lista (Artista - Título)"></textarea>
      <div id="sp-found"></div><div id="sp-run"></div>
      <div class="modal-actions"><button class="btn" data-close2>Fechar</button><button class="btn primary" id="sp-go" disabled>Importar</button></div>` });
    const draw = () => {
      m.querySelector('#sp-found').innerHTML = found.length ? `<h3>Encontrei ${found.length} lista(s)</h3>${found.map((l, i) => `<label class="opt"><input type="checkbox" data-i="${i}" checked> <span><b>${esc(l.name)}</b> · ${l.tracks.length} músicas</span></label>`).join('')}` : '';
      m.querySelector('#sp-go').disabled = !found.length;
    };
    const byLink = async () => {
      const inp = m.querySelector('#sp-url'), b = m.querySelector('#sp-link');
      if (!inp.value.trim()) return inp.focus();
      b.disabled = true; b.textContent = 'Buscando…';
      try { found.push(await api('/spotify-link?url=' + encodeURIComponent(inp.value.trim()))); inp.value = ''; draw(); } catch (e) { toast(e.message); }
      b.disabled = false; b.textContent = 'Buscar';
    };
    m.querySelector('#sp-link').onclick = byLink;
    m.querySelector('#sp-url').onkeydown = (e) => { if (e.key === 'Enter') byLink(); };
    m.querySelector('#sp-files').onclick = async () => {
      const files = await pickFiles('.csv,.json,.txt,text/csv,application/json,text/plain', true);
      for (const f of files) { try { found.push(...parseSpotifyFile(f.name, await f.text())); } catch {} }
      if (files.length && !found.length) toast('Não reconheci nada nesses arquivos');
      draw();
    };
    m.querySelector('#sp-text').oninput = (e) => {
      found = found.filter((l) => l.name !== 'Lista colada');
      if (e.target.value.trim()) found.push(...parseSpotifyFile('Lista colada', e.target.value));
      draw();
    };
    m.querySelector('[data-close2]').onclick = m.close;
    m.querySelector('#sp-go').onclick = async () => {
      const chosen = [...m.querySelectorAll('#sp-found input:checked')].map((i) => found[Number(i.dataset.i)]);
      if (!chosen.length) return toast('Escolha ao menos uma lista');
      const go = m.querySelector('#sp-go'); go.disabled = true;
      try {
        const job = await api('/import/spotify', { method: 'POST', body: { lists: chosen } });
        const run = m.querySelector('#sp-run');
        const tick = async () => {
          if (!document.body.contains(m)) return;
          const s = await api('/import/' + job.id);
          const pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
          if (s.status === 'rodando') {
            run.innerHTML = `<div class="progress-bar"><i style="width:${pct}%"></i></div><p class="muted">${s.done} de ${s.total} · ${s.matched} encontradas · ${esc(s.current || '')}</p>`;
            setTimeout(tick, 900);
          } else if (s.status === 'erro') { run.innerHTML = `<p class="err">Deu erro: ${esc(s.error)}</p>`; go.disabled = false; }
          else {
            await loadMyPlaylists();
            run.innerHTML = `<h3>Pronto!</h3>${s.results.map((r) => `<div class="imp-res"><b>${r.playlistId ? `<a class="link" href="#/mypl/${esc(r.playlistId)}" data-close-modal>${esc(r.name)}</a>` : esc(r.name)}</b> <span>${r.matched} de ${r.total} músicas encontradas</span>
              ${r.missing.length ? `<details><summary>${r.missing.length} não encontradas</summary><div class="missing">${r.missing.map((x) => `${esc(x.artist)} — ${esc(x.title)}`).join('<br>')}</div></details>` : ''}</div>`).join('')}`;
            run.querySelectorAll('[data-close-modal]').forEach((a) => a.addEventListener('click', m.close));
            toast('Importação concluída');
          }
        };
        tick();
      } catch (e) { toast(e.message); go.disabled = false; }
    };
  }

  // ---------- compartilhar playlist ----------
  async function openShare(id, title) {
    const m = modal({ title: `Compartilhar “${title}”`, body: `
      <p class="muted" style="margin-top:0">Quem receber abre no Sonora e a playlist aparece inteira (só os dados das músicas, sem arquivos de áudio).</p>
      <div class="setting"><h3>Código</h3><p>Copie e mande por mensagem. É longo, mas funciona em qualquer lugar.</p>
        <textarea id="sh-code" readonly placeholder="Gerando…"></textarea>
        <div class="inline"><button class="btn primary" id="sh-copy">${ICON.link} Copiar código</button></div></div>
      <div class="setting"><h3>Arquivo .sonora</h3><p>Salve e envie o arquivo. Para abrir: Playlists → “Abrir playlist compartilhada”.</p>
        <a class="btn" id="sh-file" href="/api/my-playlists/${encodeURIComponent(id)}/share" download>${ICON.dl} Salvar arquivo</a></div>` });
    try {
      const r = await api(`/my-playlists/${encodeURIComponent(id)}/share?format=code`);
      m.querySelector('#sh-code').value = r.code;
      m.querySelector('#sh-copy').onclick = async () => toast((await copy(r.code)) ? 'Código copiado' : 'Selecione o texto e copie com Ctrl+C');
    } catch (e) { m.querySelector('#sh-code').value = e.message; }
  }
  function openShareImport() {
    const m = modal({ title: 'Abrir playlist compartilhada', body: `
      <p class="muted" style="margin-top:0">Cole o código que recebeu ou escolha um arquivo <code>.sonora</code>.</p>
      <textarea id="si-code" placeholder="SONORA1:…"></textarea>
      <div class="inline"><button class="btn" id="si-file">${ICON.upload} Escolher arquivo…</button></div>
      <div class="modal-actions"><button class="btn" data-close2>Cancelar</button><button class="btn primary" id="si-go">Adicionar à biblioteca</button></div>` });
    const done = async (r) => { await loadMyPlaylists(); m.close(); toast(`“${r.title}” adicionada com ${r.imported} músicas`); location.hash = '#/mypl/' + r.id; };
    m.querySelector('[data-close2]').onclick = m.close;
    m.querySelector('#si-go').onclick = async () => {
      const code = m.querySelector('#si-code').value.trim();
      if (!code) return toast('Cole um código primeiro');
      try { await done(await api('/my-playlists-import', { method: 'POST', body: { code } })); } catch (e) { toast(e.message); }
    };
    m.querySelector('#si-file').onclick = async () => {
      const [f] = await pickFiles('.sonora,.json,application/json');
      if (!f) return;
      try { await done(await api('/my-playlists-import', { method: 'POST', body: { data: JSON.parse(await f.text()) } })); } catch (e) { toast(e instanceof SyntaxError ? 'Esse arquivo não é uma playlist do Sonora' : e.message); }
    };
  }
  const rawMypl = routes.mypl;
  routes.mypl = async (id, ...rest) => {
    await rawMypl(id, ...rest);
    const actions = view.querySelector('.hero .actions');
    if (!actions || actions.querySelector('#pl-share')) return;
    const title = view.querySelector('.hero h1')?.textContent || 'playlist';
    actions.insertAdjacentHTML('beforeend', `<button class="round-btn" id="pl-share" title="Compartilhar">${ICON.upload}</button>`);
    $('#pl-share').onclick = () => openShare(id, title);
  };

  // =====================================================================
  // Temas prontos
  // =====================================================================
  const THEME_PRESETS = [
    { id: 'padrao', name: 'Sonora', desc: 'O visual original', preview: 'linear-gradient(135deg,#7a1d2b,#0a0a12)', patch: { surface: 'liquid', glass: 60, grain: true, bg: 'cover', bgDim: 55, bgBlur: 70, accent: 'Vermelho', round: 'media', font: 'padrao', pulse: false } },
    { id: 'meia-noite', name: 'Meia-noite', desc: 'Azul profundo, vidro suave', preview: 'linear-gradient(135deg,#1d4ed8,#050b14)', patch: { surface: 'liquid', glass: 55, bg: 'gradient', bgGradient: 'ocean', bgDim: 45, accent: 'Azul', round: 'media', font: 'padrao', pulse: false } },
    { id: 'aurora', name: 'Aurora', desc: 'Degradê vivo que pulsa', preview: 'linear-gradient(135deg,#3b82f6,#a855f7 55%,#14b8a6)', patch: { surface: 'liquid', glass: 65, bg: 'gradient', bgGradient: 'aurora', bgDim: 40, accent: 'Roxo', round: 'redondo', font: 'padrao', pulse: true, pulseAmt: 60 } },
    { id: 'por-do-sol', name: 'Pôr do sol', desc: 'Laranja e rosa quentes', preview: 'linear-gradient(135deg,#ff7a18,#ff2d87 55%,#7c3aed)', patch: { surface: 'liquid', glass: 55, bg: 'gradient', bgGradient: 'sunset', bgDim: 40, accent: 'Laranja', round: 'redondo', font: 'padrao', pulse: false } },
    { id: 'floresta', name: 'Floresta', desc: 'Verdes calmos, fosco', preview: 'linear-gradient(135deg,#22c55e,#050c08)', patch: { surface: 'frosted', glass: 45, grain: true, bg: 'gradient', bgGradient: 'forest', bgDim: 45, accent: 'Verde', round: 'media', font: 'padrao', pulse: false } },
    { id: 'neon', name: 'Neon', desc: 'Cores elétricas, pulsando', preview: 'linear-gradient(135deg,#f0abfc,#22d3ee 55%,#a3e635)', patch: { surface: 'liquid', glass: 70, bg: 'gradient', bgGradient: 'neon', bgDim: 35, accent: 'Ciano', round: 'redondo', font: 'padrao', pulse: true, pulseAmt: 80 } },
    { id: 'rose', name: 'Rosé', desc: 'Rosa suave e elegante', preview: 'linear-gradient(135deg,#fb7185,#c084fc)', patch: { surface: 'frosted', glass: 50, grain: false, bg: 'gradient', bgGradient: 'rose', bgDim: 45, accent: 'Rosa', round: 'redondo', font: 'padrao', pulse: false } },
    { id: 'grafite', name: 'Grafite', desc: 'Sóbrio, sem distração', preview: 'linear-gradient(135deg,#52525b,#09090b)', patch: { surface: 'opaque', bg: 'gradient', bgGradient: 'graphite', bgDim: 50, accent: 'Dourado', round: 'reto', font: 'padrao', pulse: false } },
    { id: 'brasa', name: 'Brasa', desc: 'Vermelho e dourado intensos', preview: 'linear-gradient(135deg,#ef4444,#f59e0b 60%,#7f1d1d)', patch: { surface: 'liquid', glass: 50, bg: 'gradient', bgGradient: 'ember', bgDim: 40, accent: 'Dourado', round: 'media', font: 'pesada', pulse: true, pulseAmt: 70 } },
    { id: 'capa', name: 'Cinema', desc: 'Fundo e cor seguem a capa', preview: 'linear-gradient(135deg,#b45309,#7c2d12 60%,#1c1917)', patch: { surface: 'liquid', glass: 70, bg: 'cover', bgDim: 50, bgBlur: 90, accent: 'Cor da capa', round: 'media', font: 'padrao', pulse: true, pulseAmt: 50 } },
    { id: 'retro', name: 'Retrô', desc: 'Cantos retos, fonte pesada', preview: 'linear-gradient(135deg,#be185d,#facc15)', patch: { surface: 'opaque', bg: 'solid', bgColor: '#1a1033', accent: 'Rosa', round: 'reto', font: 'pesada', pulse: false } },
    { id: 'vinil', name: 'Vinil', desc: 'Disco girando, tom de vinho', preview: 'linear-gradient(135deg,#b3264a,#1c1210)', patch: { surface: 'frosted', glass: 50, bg: 'cover', bgDim: 60, bgBlur: 90, accent: 'Vinho', tint: 14, round: 'media', npCover: 'disco', seekStyle: 'onda' } },
    { id: 'cafe', name: 'Café', desc: 'Marrom quente, com serifa', preview: 'linear-gradient(135deg,#cdb38b,#4a2c1a 60%,#17100c)', patch: { surface: 'frosted', glass: 40, bg: 'gradient', bgGradient: 'meu', gradColors: '#7c4a21,#a16207,#451a03', bgDim: 55, accent: 'Areia', tint: 10, round: 'media', font: 'serifa' } },
    { id: 'menta', name: 'Menta', desc: 'Verde fresco, bem redondo', preview: 'linear-gradient(135deg,#3ddbb0,#0b3b3a)', patch: { surface: 'liquid', glass: 60, bg: 'gradient', bgGradient: 'meu', gradColors: '#0f766e,#3ddbb0,#155e75', bgDim: 60, accent: 'Menta', round: 'livre', roundPx: 22, hover: 'zoom' } },
    { id: 'uva', name: 'Uva', desc: 'Índigo e roxo, barra no topo', preview: 'linear-gradient(135deg,#6366f1,#7e22ce 60%,#1e1033)', patch: { surface: 'frosted', glass: 55, bg: 'gradient', bgGradient: 'meu', gradColors: '#4338ca,#7e22ce,#be185d', bgDim: 55, accent: 'Índigo', tint: 12, round: 'redondo', seekPos: 'topo' } },
    { id: 'terminal', name: 'Terminal', desc: 'Preto, lima e letra de código', preview: 'linear-gradient(135deg,#a3d936,#000 45%)', patch: { surface: 'opaque', bg: 'none', accent: 'Lima', round: 'reto', font: 'codigo', rowStyle: 'zebra', seekStyle: 'pontos', hover: 'nada' } },
    { id: 'gelo', name: 'Gelo', desc: 'Prata limpo, linhas com risco', preview: 'linear-gradient(135deg,#e2e8f0,#64748b 55%,#0f172a)', patch: { surface: 'frosted', glass: 70, bg: 'gradient', bgGradient: 'meu', gradColors: '#64748b,#94a3b8,#1e293b', bgDim: 65, accent: 'Prata', round: 'media', rowStyle: 'risco' } },
    { id: 'leve', name: 'Leve', desc: 'Para PCs fracos: sem desfoque', preview: 'linear-gradient(135deg,#3f3f46,#111827)', patch: { surface: 'opaque', reduceBlur: true, reduceMotion: true, bg: 'solid', bgColor: '#111827', accent: 'Azul', round: 'media', font: 'sistema', pulse: false } },
  ];

  // =====================================================================
  // Fundo que pulsa
  // =====================================================================
  // Um brilho só, por cima dos painéis: mexer no fundo obrigava a placa a borrar a tela inteira a cada quadro.
  let glow = null, pulseT = 0, pulseBuf = null, env = 0, avg = 0, shownK = 0;
  const showPulse = (k) => { if (Math.abs(k - shownK) < 0.012 && k) return; shownK = k; if (glow) glow.style.opacity = k.toFixed(3); };
  function pulseTick() {
    pulseT = 0;
    if (!ui.pulse || ui.reduceMotion || document.hidden || audio.paused) { resetPulse(); return; }
    // atrás de um jogo, com a tela cheia aberta ou com o PC ocupado: não desenha
    const cl = document.body.classList;
    if (cl.contains('idle') || cl.contains('leve') || !document.querySelector('#fp').hidden) { resetPulse(); pulseT = setTimeout(pulseTick, 500); return; }
    const an = getAnalyser();
    if (an) {
      pulseBuf ||= new Uint8Array(an.frequencyBinCount);
      an.getByteFrequencyData(pulseBuf);
      let s = 0; for (let i = 1; i < 7; i++) s += pulseBuf[i]; // graves (≈ 40–300 Hz)
      const e = s / 6 / 255;
      avg += (e - avg) * 0.08;                    // média lenta: o "nível normal" da música
      const kick = Math.max(0, e - avg);          // só o que passa do normal vira batida
      env = Math.max(kick * 3.2, env * 0.78);     // sobe rápido, desce devagar
      if (!glow) { glow = document.createElement('div'); glow.className = 'bg-pulse'; document.body.appendChild(glow); }
      showPulse(Math.min(1, env) * ((ui.pulseAmt ?? 50) / 100) * 0.6);
    }
    pulseT = setTimeout(pulseTick, 33); // 30 vezes por segundo bastam
  }
  function resetPulse() { env = 0; if (shownK) showPulse(0); }
  const pulseWatch = () => { if (ui.pulse && !ui.reduceMotion && !audio.paused && !document.hidden && !pulseT) pulseTick(); };
  audio.addEventListener('play', pulseWatch);
  document.addEventListener('visibilitychange', pulseWatch);
  c.onUI(() => { if (!ui.pulse) resetPulse(); pulseWatch(); });
  pulseWatch();

  // =====================================================================
  // Várias contas neste PC
  // =====================================================================
  const initial = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map((s) => s[0]).join('').toUpperCase();
  const accAvatar = (a) => `<span class="acc-av big">${a.avatar ? `<img src="${esc(a.avatar)}" alt="">` : esc(initial(a.name))}</span>`;
  async function switchAccount(a) {
    if (!confirm(`Trocar para a conta “${a.name}”?\n\nO Sonora vai reiniciar. A música para por alguns segundos.`)) return;
    log('contas', `Trocar para ${a.name}`);
    try {
      const r = await api('/accounts/switch', { method: 'POST', body: { id: a.id } });
      document.getElementById('sn-modal')?.remove();
      view.innerHTML = `<div class="loading" style="flex-direction:column;gap:14px"><div class="spinner"></div><div>${r.restart ? 'Reiniciando na conta “' + esc(a.name) + '”…' : 'Conta trocada. Feche e abra o Sonora para entrar em “' + esc(a.name) + '”.'}</div></div>`;
    } catch (e) { toast(e.message); }
  }
  async function accountsBody(root, refresh) {
    const d = await api('/accounts');
    root.innerHTML = `<div class="acc-list">${d.accounts.map((a) => `<div class="acc-row ${a.id === d.active ? 'cur' : ''}">${accAvatar(a)}<div class="acc-info"><b>${esc(a.name)}</b><span>${a.id === d.active ? 'Em uso agora' : a.id === 'principal' ? 'Conta principal' : 'Criada em ' + new Date(a.createdAt).toLocaleDateString('pt-BR')}</span></div>
        ${a.id === d.active ? '<span class="pill-on">Ativa</span>' : `<button class="btn" data-sw="${esc(a.id)}">Entrar</button>${a.id !== 'principal' ? `<button class="icon-btn" data-rm="${esc(a.id)}" title="Apagar conta">${ICON.trash}</button>` : ''}`}</div>`).join('')}</div>
      <div class="inline" style="margin-top:14px"><input id="ac-name" maxlength="40" placeholder="Nome da nova conta" style="flex:1;min-width:180px"><button class="btn primary" id="ac-add">${ICON.plus} Adicionar conta</button></div>
      <p class="mini-hint" style="margin-top:10px">Cada conta tem as suas playlists, favoritas, histórico, letras, visual e conexão com o YouTube Music. Nada é misturado.</p>`;
    root.querySelectorAll('[data-sw]').forEach((b) => b.onclick = () => switchAccount(d.accounts.find((x) => x.id === b.dataset.sw)));
    root.querySelectorAll('[data-rm]').forEach((b) => b.onclick = async () => {
      const a = d.accounts.find((x) => x.id === b.dataset.rm);
      if (!confirm(`Apagar a conta “${a.name}”?\n\nAs playlists, favoritas, histórico e configurações dela serão apagados deste PC. Isso não dá para desfazer.`)) return;
      try { await api('/accounts/' + a.id, { method: 'DELETE' }); toast('Conta apagada'); refresh(); } catch (e) { toast(e.message); }
    });
    const add = async () => {
      const name = root.querySelector('#ac-name').value.trim();
      if (!name) return toast('Escolha um nome');
      try { const a = await api('/accounts', { method: 'POST', body: { name } }); toast(`Conta “${a.name}” criada`); await refresh(); if (confirm(`Entrar agora na conta “${a.name}”?`)) switchAccount(a); } catch (e) { toast(e.message); }
    };
    root.querySelector('#ac-add').onclick = add;
    root.querySelector('#ac-name').onkeydown = (e) => { if (e.key === 'Enter') add(); };
  }
  function openAccounts() {
    const m = modal({ title: 'Contas neste PC', body: '<div id="acc-box"></div>' });
    const box = m.querySelector('#acc-box');
    const refresh = () => accountsBody(box, refresh);
    refresh();
  }
  document.addEventListener('click', (e) => {
    if (!e.target.closest('[data-open-accounts]')) return;
    e.preventDefault();
    document.getElementById('acc-menu')?.remove();
    openAccounts();
  });

  // =====================================================================
  // Atualização automática
  // =====================================================================
  let updPoll = null;
  const updLabel = { ocioso: 'Ainda não verificado', 'sem-canal': 'Nenhum canal configurado', verificando: 'Verificando…', disponivel: 'Atualização disponível', atualizado: 'Você está na versão mais recente', baixando: 'Baixando…', pronto: 'Pronta para instalar', instalando: 'Instalando…', erro: 'Erro' };
  function updateBody(u) {
    const a = u.available;
    return `<div class="setting"><h3>Versão</h3>
        <div class="sw-row"><div class="sw-text"><b>Sonora ${esc(u.current)}</b><span>${esc(updLabel[u.status] || u.status)}${u.checkedAt ? ' · verificado ' + fmtDate(u.checkedAt) : ''}</span></div>
        <div class="inline"><button class="btn" id="up-check" ${u.status === 'verificando' || u.status === 'baixando' ? 'disabled' : ''}>${ICON.retry} Verificar agora</button></div></div>
        ${u.error ? `<p class="err">${esc(u.error)}</p>` : ''}
        ${a ? `<div class="upd-card"><b>Versão ${esc(a.version)} ${a.date ? '· ' + esc(a.date) : ''} ${a.size ? '· ' + fmtBytes(a.size) : ''}</b><div class="upd-notes">${esc(a.notes || 'Sem notas.').replace(/\n/g, '<br>')}</div>
          ${u.status === 'baixando' ? `<div class="progress-bar"><i style="width:${Math.round((u.progress || 0) * 100)}%"></i></div>`
            : u.status === 'pronto' ? `<button class="btn primary" id="up-install" ${u.canInstall ? '' : 'disabled'}>Instalar e reiniciar</button>${u.canInstall ? '' : '<p class="mini-hint">A instalação automática só funciona no app instalado (Sonora.exe).</p>'}`
            : u.status === 'instalando' ? '<p>Instalando… o Sonora vai reabrir sozinho.</p>'
            : `<button class="btn primary" id="up-download">${ICON.dl} Baixar atualização</button>`}</div>` : ''}</div>
      <div class="setting"><h3>Atualização automática</h3>
        ${sw('autoUpdate', 'Manter o Sonora atualizado', 'Baixa a versão nova por trás e instala quando você fecha ou abre o app. Suas playlists, contas e ajustes ficam.', u.autoUpdate)}
        <p class="mini-hint">As versões vêm do GitHub do Sonora. Cada arquivo é conferido antes de instalar.</p></div>`;
  }
  async function renderUpdates(root) {
    const draw = async () => {
      let u; try { u = await api('/update'); } catch (e) { root.innerHTML = `<div class="error-box">${esc(e.message)}</div>`; return; }
      root.innerHTML = updateBody(u);
      root.querySelector('#up-check')?.addEventListener('click', async () => { root.querySelector('#up-check').disabled = true; await api('/update/check', { method: 'POST' }); draw(); });
      root.querySelector('#up-download')?.addEventListener('click', async () => { api('/update/download', { method: 'POST' }); setTimeout(draw, 400); });
      root.querySelector('#up-install')?.addEventListener('click', async () => { if (confirm('Instalar agora? O Sonora fecha e abre de novo na versão nova.')) { try { await api('/update/install', { method: 'POST' }); toast('Instalando…'); draw(); } catch (e) { toast(e.message); } } });
      root.querySelector('#autoUpdate')?.addEventListener('change', async (e) => { window.__cfg = await api('/config', { method: 'POST', body: { autoUpdate: e.target.checked } }); toast('Salvo'); });
      clearTimeout(updPoll);
      if (['baixando', 'verificando', 'instalando'].includes(u.status) && document.body.contains(root)) updPoll = setTimeout(draw, 900);
    };
    draw();
  }
  // aviso discreto quando há versão nova
  async function checkUpdateBanner() {
    try {
      const u = await api('/update');
      if (u.status !== 'pronto' && (u.autoUpdate || u.status !== 'disponivel')) return;
      if (document.getElementById('upd-banner') || store.get('updDismiss', '') === u.available?.version) return;
      const b = document.createElement('div');
      b.id = 'upd-banner'; b.className = 'upd-banner';
      b.innerHTML = `<b>Atualização ${esc(u.available.version)} ${u.status === 'pronto' ? 'pronta' : 'disponível'}</b><span>${esc((u.available.notes || '').split('\n')[0].slice(0, 90))}</span><div class="inline"><a class="btn primary" href="#/settings?c=atualizacoes">Ver</a><button class="btn" data-x>Depois</button></div>`;
      b.querySelector('[data-x]').onclick = () => { store.set('updDismiss', u.available.version); b.remove(); };
      b.querySelector('a').onclick = () => b.remove();
      document.body.appendChild(b);
    } catch {}
  }
  setTimeout(checkUpdateBanner, 14000);
  setInterval(checkUpdateBanner, 5 * 60000);

  // =====================================================================
  // Registro (erros e ações)
  // =====================================================================
  const LV = { erro: ['Erros', 'err'], aviso: ['Avisos', 'warn'], acao: ['Ações', 'act'], info: ['Info', 'info'], api: ['Chamadas', 'api'], sistema: ['Sistema', 'sys'] };
  const regState = { lvls: new Set(['erro', 'aviso', 'acao']), q: '', auto: false, only: false };
  let regTimer = null;
  function entryHTML(e) {
    const [, cls] = LV[e.lvl] || ['', 'info'];
    const time = String(e.t || '').slice(11, 19);
    const day = String(e.t || '').slice(5, 10).split('-').reverse().join('/');
    return `<div class="reg-e ${cls}"><div class="reg-l"><span class="lv">${esc(LV[e.lvl]?.[0] || e.lvl)}</span><time>${esc(day)} ${esc(time)}</time></div>
      <div class="reg-m"><b>${esc(e.cat || '')}</b> ${esc(e.msg || '')}
      ${e.data ? `<code>${esc(JSON.stringify(e.data)).slice(0, 400)}</code>` : ''}
      ${e.ctx?.length ? `<details><summary>O que você fez antes (${e.ctx.length})</summary><div class="reg-ctx">${e.ctx.map((x) => `<div><time>${esc(String(x.t || '').slice(11, 19))}</time> ${esc(x.cat || '')}: ${esc(x.msg || '')}</div>`).join('')}</div></details>` : ''}
      ${e.stack ? `<details><summary>Detalhes técnicos</summary><pre>${esc(String(e.stack).slice(0, 2500))}</pre></details>` : ''}</div></div>`;
  }
  async function renderRegistro(root, cfg) {
    root.innerHTML = `<div class="setting"><h3>Registro</h3>
        <p>O Sonora anota, <b>só neste PC</b>, os erros e o que você faz no app (telas abertas, músicas tocadas, botões usados). Senhas, cookies e o que você digita nunca entram. Se algo der errado na beta, exporte o relatório e envie ao Team OverTakers.</p>
        <div id="reg-sum" class="reg-sum"></div>
        <div class="inline" style="margin-top:12px"><a class="btn primary" href="/api/registro/relatorio" download>${ICON.dl} Exportar relatório</a><button class="btn" id="rg-copy">${ICON.link} Copiar resumo</button><button class="btn" id="rg-folder">${ICON.folder} Abrir pasta</button><button class="btn" id="rg-test">${ICON.bolt} Gerar erro de teste</button><button class="btn" id="rg-clear">${ICON.trash} Apagar registro</button></div></div>
      <div class="setting"><h3>Opções</h3>
        ${sw('logActions', 'Anotar o que eu faço', 'Cliques, telas e músicas tocadas (ajuda a achar a causa dos erros)', cfg.logActions !== false)}
        ${sw('logDetail', 'Registro detalhado', 'Inclui também as chamadas internas do app. Cresce mais rápido.', !!cfg.logDetail)}
        <p class="mini-hint">Os arquivos ficam em <code>%APPDATA%\\Sonora\\registro</code> e são apagados sozinhos depois de 14 dias.</p></div>
      <div class="setting"><div class="reg-bar">
        <div class="chips">${Object.entries(LV).map(([k, [l]]) => `<button class="chip ${regState.lvls.has(k) ? 'active' : ''}" data-lv="${k}">${l}</button>`).join('')}</div>
        <input id="rg-q" type="search" placeholder="Buscar no registro…" value="${esc(regState.q)}">
        <label class="mini-check"><input type="checkbox" id="rg-auto" ${regState.auto ? 'checked' : ''}> Atualizar sozinho</label></div>
        <div id="reg-list" class="reg-list"><div class="loading"><div class="spinner"></div></div></div></div>`;
    root.querySelector('#logActions').onchange = async (e) => { window.__cfg = await api('/config', { method: 'POST', body: { logActions: e.target.checked } }); toast('Salvo'); };
    root.querySelector('#logDetail').onchange = async (e) => { window.__cfg = await api('/config', { method: 'POST', body: { logDetail: e.target.checked } }); toast('Salvo'); };
    let last = null;
    const load = async () => {
      if (!document.body.contains(root)) return;
      window.sonoraLog?.flush();
      const qs = new URLSearchParams({ lvls: [...regState.lvls].join(','), q: regState.q, limit: '300' });
      const d = await api('/registro?' + qs);
      last = d;
      const n = d.counts;
      root.querySelector('#reg-sum').innerHTML = `<span class="rs err"><b>${n.erro || 0}</b> erros</span><span class="rs warn"><b>${n.aviso || 0}</b> avisos</span><span class="rs act"><b>${n.acao || 0}</b> ações</span><span class="rs">nas últimas 24 h · sessão <code>${esc(d.session)}</code></span>`;
      root.querySelector('#reg-list').innerHTML = d.entries.length ? d.entries.map(entryHTML).join('') : '<div class="empty" style="padding:24px">Nada com esses filtros.</div>';
    };
    const schedule = () => { clearInterval(regTimer); if (regState.auto) regTimer = setInterval(() => { if (!document.body.contains(root)) clearInterval(regTimer); else load(); }, 3000); };
    root.querySelectorAll('[data-lv]').forEach((b) => b.onclick = () => { const k = b.dataset.lv; regState.lvls.has(k) ? regState.lvls.delete(k) : regState.lvls.add(k); b.classList.toggle('active'); load(); });
    let qT; root.querySelector('#rg-q').oninput = (e) => { regState.q = e.target.value; clearTimeout(qT); qT = setTimeout(load, 250); };
    root.querySelector('#rg-auto').onchange = (e) => { regState.auto = e.target.checked; schedule(); };
    root.querySelector('#rg-folder').onclick = () => api('/registro/pasta', { method: 'POST' }).catch((e) => toast(e.message));
    root.querySelector('#rg-test').onclick = async () => { window.sonoraLog?.error('teste', 'Erro de teste gerado pelo usuário', { dica: 'só para conferir o Registro' }); setTimeout(() => { window.sonoraLog?.flush(); setTimeout(load, 600); }, 100); toast('Erro de teste registrado'); };
    root.querySelector('#rg-clear').onclick = async () => { if (!confirm('Apagar todo o registro deste PC?')) return; const r = await api('/registro', { method: 'DELETE' }); toast(`${r.removed} arquivo(s) apagado(s)`); load(); };
    root.querySelector('#rg-copy').onclick = async () => {
      if (!last) return;
      const text = `Sonora ${window.__info?.version || ''} (${window.__info?.channel || 'beta'})\n` + last.entries.slice(0, 40).map((e) => `[${String(e.t).slice(0, 19)}] ${e.lvl} ${e.cat}: ${e.msg}`).join('\n');
      toast((await copy(text)) ? 'Resumo copiado' : 'Não consegui copiar');
    };
    load(); schedule();
  }

  // =====================================================================
  // Beta fechada: selo, termos, sobre
  // =====================================================================
  const BETA = { channel: 'Beta fechada', by: 'Team OverTakers', with: ['Team77 Devs', 'Cruzx7'] };
  const betaLine = `Beta fechada para testes, liberada pelo ${BETA.by} com apoio do ${BETA.with[0]} e do ${BETA.with[1]}.`;
  api('/info').then((i) => { window.__info = i; const v = document.getElementById('beta-ver'); if (v) v.textContent = 'v' + i.version; document.title = 'Sonora'; }).catch(() => {});
  (function badge() {
    const brand = document.querySelector('.brand');
    if (!brand || document.getElementById('beta-badge')) return;
    brand.insertAdjacentHTML('beforeend', '<a href="#/settings?c=sobre" class="beta-badge" id="beta-badge" title="Beta fechada para testes"><i>BETA</i><span id="beta-ver"></span></a>');
  })();
  function termsModal() {
    const m = modal({ title: 'Beta fechada do Sonora', onClose: () => {}, body: `
      <div class="beta-hero"><img src="icon.svg" alt=""><div><b>Obrigado por testar!</b><span>${esc(betaLine)}</span></div></div>
      <p>Esta versão ainda está em teste e pode ter falhas. Para a equipe conseguir consertar o que quebrar:</p>
      <ul class="how"><li>O Sonora grava um <b>Registro</b> com erros e com o que você faz no app (telas, músicas, botões). Fica <b>só neste PC</b>: nada é enviado sozinho.</li>
        <li>Senhas, cookies e o que você digita <b>nunca</b> entram no registro.</li>
        <li>Se encontrar um problema, vá em <b>Ajustes → Registro → Exportar relatório</b> e mande o arquivo para o Team OverTakers.</li>
        <li>Esta beta é fechada: não redistribua o instalador sem autorização da equipe.</li></ul>
      <p class="mini-hint">O Sonora é um cliente não oficial, sem ligação com o Google, o YouTube ou o Spotify.</p>
      <div class="modal-actions"><a class="btn" href="#/settings?c=registro" data-ok>Ver o Registro</a><button class="btn primary" id="bt-ok">Entendi, vamos lá</button></div>` });
    const ok = () => { store.set('betaTerms', window.__info?.version || '1'); m.close(); };
    m.querySelector('#bt-ok').onclick = ok;
    m.querySelector('[data-ok]').onclick = ok;
  }
  const termsSeen = () => store.get('betaTerms', null);
  function aboutBeta() {
    const i = window.__info || {};
    return `<div class="setting beta-card"><div class="beta-hero"><img src="icon.svg" alt=""><div><b>Sonora ${esc(i.version || '')} · ${esc(BETA.channel)}</b><span>${esc(betaLine)}</span></div></div>
      <p style="margin:12px 0 0;font-size:13px">${esc(i.notice || 'Versão de testes: podem existir falhas. Use o Registro para relatar problemas.')}</p>
      <p style="margin:8px 0 0;font-size:13px;opacity:.75">Começou a ser criado em 14 de dezembro de 2025.</p>
      <div class="inline" style="margin-top:12px"><a class="btn" href="#/settings?c=registro">${ICON.info} Registro e relatórios</a><a class="btn" href="#/settings?c=atualizacoes">${ICON.retry} Atualizações</a><button class="btn" id="bt-terms">Ler os termos da beta</button></div></div>`;
  }

  // =====================================================================
  // Categorias novas em Ajustes
  // =====================================================================
  const NEW_CATS = [['contas', 'Contas no PC', 'user'], ['atualizacoes', 'Atualizações', 'retry'], ['registro', 'Registro', 'chart']];
  const at = SET_CATS.findIndex((x) => x[0] === 'dados');
  SET_CATS.splice(at >= 0 ? at : SET_CATS.length, 0, ...NEW_CATS.filter(([k]) => !SET_CATS.some((x) => x[0] === k)));
  const catRender = {
    contas: (root) => { root.innerHTML = '<div class="setting"><h3>Contas neste PC</h3><p>Crie várias contas locais, cada uma com suas playlists, favoritas, histórico e visual. É como ter um Sonora para cada pessoa da casa.</p><div id="acc-box"></div></div>'; const box = root.querySelector('#acc-box'); const refresh = () => accountsBody(box, refresh); refresh(); },
    atualizacoes: (root) => renderUpdates(root),
    registro: (root, cfg) => renderRegistro(root, cfg),
  };

  return {
    isNewCat: (cat) => !!catRender[cat],
    renderCat: (cat, root, cfg) => catRender[cat](root, cfg),
    aboutBeta, wireAbout: (root) => root.querySelector('#bt-terms')?.addEventListener('click', termsModal),
    betaLine, presets: THEME_PRESETS,
    maybeTerms: () => { if (!termsSeen()) setTimeout(termsModal, 1200); },
    openAccounts, termsModal,
  };
}
