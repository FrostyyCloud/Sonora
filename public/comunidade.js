// Sonora — Comunidade: contas por @, feed de posts, playlists compartilhadas, denúncias e painel de administração.
// Conversa direto com o servidor da Comunidade (pasta comunidade\). O endereço dele também serve de canal de
// atualizações pela nuvem. A conta da Comunidade é separada da conta local do Sonora e é opcional.

export function initComunidade(c) {
  const { api, view, $, esc, ICON, toast, store, routes, player, loading, loadMyPlaylists } = c;
  const log = (m, d) => window.sonoraLog?.action('comunidade', m, d);
  const ago = (t) => {
    const s = Math.max(1, Math.round((Date.now() - t) / 1000));
    if (s < 60) return 'agora'; if (s < 3600) return Math.floor(s / 60) + ' min'; if (s < 86400) return Math.floor(s / 3600) + ' h';
    if (s < 86400 * 30) return Math.floor(s / 86400) + ' d'; return new Date(t).toLocaleDateString('pt-BR');
  };
  const hue = (s) => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };

  // ---------- estado e chamadas ----------
  const st = { tab: 'feed', sort: 'new', q: '', user: null, feed: [], next: null, pls: [], adminTab: 'reports' };
  const url = () => (store.get('comUrl', '') || window.__info?.communityUrl || '').replace(/\/+$/, '');
  const token = () => store.get('comToken', '');
  async function cf(path, { method = 'GET', body } = {}) {
    const base = url();
    if (!base) throw new Error('Conecte-se a um servidor da Comunidade primeiro.');
    let r;
    try {
      r = await fetch(base + '/api' + path, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token() ? { Authorization: 'Bearer ' + token() } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
    } catch { throw new Error('Não consegui falar com o servidor da Comunidade. Confira o endereço e a internet.'); }
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && token()) { store.set('comToken', ''); st.user = null; }
    if (!r.ok) throw new Error(j.error || `Erro ${r.status}`);
    return j;
  }
  async function loadUser() {
    st.user = null;
    if (!token() || !url()) return;
    try { st.user = await cf('/me'); } catch {}
  }
  const avatar = (u, size = 38) => u?.avatar
    ? `<img class="cm-av" style="width:${size}px;height:${size}px" src="${esc(u.avatar)}" alt="">`
    : `<span class="cm-av" style="width:${size}px;height:${size}px;font-size:${Math.round(size * .42)}px;background:hsl(${hue(u?.handle)} 55% 42%)">${esc((u?.name || u?.handle || '?').trim().charAt(0).toUpperCase())}</span>`;
  const who = (u) => `<a class="cm-who" href="#/comunidade?u=${encodeURIComponent(u.handle)}">${avatar(u)}<span><b>${esc(u.name)}${u.role === 'admin' ? ' <i class="cm-adm">ADMIN</i>' : ''}</b><small>@${esc(u.handle)}</small></span></a>`;

  // ---------- janela ----------
  function modal(title, body, wide = false) {
    document.getElementById('cm-modal')?.remove();
    const m = document.createElement('div');
    m.id = 'cm-modal'; m.className = 'modal-bg';
    m.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog"><div class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn" data-close>${ICON.x}</button></div><div class="modal-body">${body}</div></div>`;
    const close = () => { m.remove(); document.removeEventListener('keydown', onKey, true); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    m.addEventListener('mousedown', (e) => { if (e.target === m) close(); });
    m.querySelector('[data-close]').onclick = close;
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(m);
    m.close = close;
    return m;
  }

  // =====================================================================
  // Página
  // =====================================================================
  routes.comunidade = async (arg) => {
    loading();
    const params = new URLSearchParams(String(location.hash.split('?')[1] || ''));
    if (!window.__info) { try { window.__info = await api('/info'); } catch {} }
    await loadUser();
    if (!url()) return drawConnect();
    if (params.get('u')) return drawProfile(params.get('u'));
    if (!st.user) return drawGuest();
    return drawHome();
  };

  // ----- sem servidor -----
  function drawConnect() {
    view.innerHTML = `<div class="cm"><div class="cm-soon">
      <div class="cm-soon-ic">${ICON.radio}</div><span class="cm-soon-tag">EM BREVE · VERSÃO 6</span>
      <h1>A Comunidade chega na v6</h1>
      <p>Perfis com seu <b>@</b>, posts, playlists compartilhadas para todo mundo ouvir e muito mais. Estamos preparando tudo com carinho — por enquanto você já pode compartilhar playlists por código ou arquivo.</p>
      <div class="inline" style="justify-content:center"><a class="btn primary" href="#/library">${ICON.upload} Compartilhar uma playlist</a><a class="btn" href="#/home">Voltar ao início</a></div></div></div>`;
  }
  async function connect(v) {
    v = String(v || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(v)) return toast('O endereço precisa começar com http:// ou https://');
    try {
      const r = await fetch(v + '/api/health', { signal: AbortSignal.timeout(10000) });
      const j = await r.json();
      if (j?.name !== 'Sonora Comunidade') throw 0;
    } catch { return toast('Esse endereço não parece ser um servidor da Comunidade do Sonora.'); }
    store.set('comUrl', v); store.set('comToken', '');
    // o mesmo servidor passa a ser o canal de atualizações (pode ser trocado em Configurações → Atualizações)
    try { window.__cfg = await api('/config', { method: 'POST', body: { updateUrl: v + '/atualizacao.json', autoUpdate: true } }); } catch {}
    log('Conectou ao servidor da Comunidade');
    toast('Conectado! Atualizações pela nuvem ativadas.');
    routes.comunidade();
  }

  // ----- visitante: entrar / criar conta -----
  function drawGuest() {
    view.innerHTML = `<div class="cm"><h1 class="page-title">Comunidade</h1>
      <div class="cm-split"><div class="setting" id="cm-auth"></div><div class="cm-side" id="cm-peek"></div></div>
      <p class="muted" style="font-size:12px">Servidor: ${esc(url())} · <a href="#" id="cm-change">trocar</a></p></div>`;
    $('#cm-change').onclick = (e) => { e.preventDefault(); store.set('comUrl', ''); store.set('comToken', ''); routes.comunidade(); };
    let mode = 'login';
    const draw = () => {
      $('#cm-auth').innerHTML = `<div class="cm-tabs"><button class="${mode === 'login' ? 'on' : ''}" data-m="login">Entrar</button><button class="${mode === 'reg' ? 'on' : ''}" data-m="reg">Criar conta</button></div>
        <label class="cm-f"><span>Seu @</span><div class="cm-at"><i>@</i><input id="a-handle" maxlength="20" autocomplete="username" placeholder="${mode === 'reg' ? 'no mínimo 4 caracteres' : 'seu @'}"></div></label>
        ${mode === 'reg' ? '<label class="cm-f"><span>Nome para mostrar</span><input id="a-name" maxlength="40" placeholder="Como você quer aparecer"></label>' : ''}
        <label class="cm-f"><span>Senha</span><input id="a-pw" type="password" autocomplete="${mode === 'reg' ? 'new-password' : 'current-password'}" placeholder="${mode === 'reg' ? 'no mínimo 8 caracteres' : 'sua senha'}"></label>
        ${mode === 'reg' ? '<details class="cm-key"><summary>Sou da equipe (chave de administração)</summary><input id="a-key" type="password" placeholder="Chave do servidor — só para contas admin"></details>' : ''}
        <div class="inline" style="margin-top:12px"><button class="btn primary" id="a-go">${mode === 'reg' ? 'Criar conta' : 'Entrar'}</button></div>
        ${mode === 'reg' ? '<p class="muted" style="font-size:12px">Letras minúsculas, números, _ e ponto. Contas comuns têm @ de 4 a 20 caracteres; @ mais curtos são reservados à equipe.</p>' : ''}`;
      $('#cm-auth').querySelectorAll('[data-m]').forEach((b) => (b.onclick = () => { mode = b.dataset.m; draw(); }));
      const go = async () => {
        const body = { handle: $('#a-handle').value, password: $('#a-pw').value };
        if (mode === 'reg') { body.name = $('#a-name').value; const k = $('#a-key')?.value.trim(); if (k) body.adminKey = k; }
        const b = $('#a-go'); b.disabled = true;
        try {
          const r = await cf(mode === 'reg' ? '/register' : '/login', { method: 'POST', body });
          store.set('comToken', r.token); log(mode === 'reg' ? 'Criou conta' : 'Entrou');
          toast(`Olá, @${r.user.handle}!`); routes.comunidade();
        } catch (e) { toast(e.message); b.disabled = false; }
      };
      $('#a-go').onclick = go;
      $('#cm-auth').querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); }));
    };
    draw();
    // espiada: mostra as playlists mais curtidas mesmo sem entrar
    cf('/playlists?sort=top').then((l) => { $('#cm-peek').innerHTML = `<h3 style="margin:0 0 10px">Em alta na Comunidade</h3>${l.length ? l.slice(0, 5).map(plRow).join('') : '<p class="muted">Ainda não há playlists. Seja o primeiro a publicar!</p>'}`; wirePl($('#cm-peek')); }).catch(() => {});
  }

  // ----- tela principal -----
  function header() {
    const u = st.user;
    return `<div class="cm-head">${avatar(u, 54)}<div class="cm-hmeta"><b>${esc(u.name)}${u.role === 'admin' ? ' <i class="cm-adm">ADMIN</i>' : ''}</b><span>@${esc(u.handle)}</span></div>
      <div class="inline"><button class="btn" id="cm-edit">${ICON.pencil} Perfil</button><button class="btn" id="cm-out">Sair</button></div></div>`;
  }
  async function drawHome() {
    const tabs = [['feed', 'Feed'], ['pls', 'Playlists'], ...(st.user.role === 'admin' ? [['admin', 'Administração']] : [])];
    view.innerHTML = `<div class="cm"><h1 class="page-title">Comunidade</h1>${header()}
      <div class="cm-tabs big">${tabs.map(([k, n]) => `<button class="${st.tab === k ? 'on' : ''}" data-t="${k}">${n}</button>`).join('')}</div><div id="cm-body"></div></div>`;
    view.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => { st.tab = b.dataset.t; drawHome(); }));
    $('#cm-out').onclick = async () => { try { await cf('/logout', { method: 'POST' }); } catch {} store.set('comToken', ''); toast('Você saiu da Comunidade'); routes.comunidade(); };
    $('#cm-edit').onclick = editProfile;
    if (st.tab === 'feed') await drawFeed(); else if (st.tab === 'pls') await drawPls(); else await drawAdmin();
  }

  // ----- feed -----
  const postHTML = (p) => `<article class="cm-post" data-id="${esc(p.id)}">
    <div class="cm-ph">${who(p.author)}<span class="muted">${ago(p.at)}</span></div>
    ${p.text ? `<p class="cm-text">${esc(p.text)}</p>` : ''}
    ${p.playlist ? plRow(p.playlist) : ''}
    <div class="cm-act"><button data-like class="${p.liked ? 'on' : ''}">${p.liked ? '♥' : '♡'} <span>${p.likes}</span></button><button data-cm>💬 <span>${p.comments}</span></button>
      ${p.author.handle !== st.user?.handle ? '<button data-rep title="Denunciar">⚑</button>' : ''}${p.author.handle === st.user?.handle || st.user?.role === 'admin' ? `<button data-del title="Apagar">${ICON.trash}</button>` : ''}</div>
    <div class="cm-cms" hidden></div></article>`;
  async function drawFeed() {
    const body = $('#cm-body');
    body.innerHTML = `<div class="cm-comp"><textarea id="cp-text" maxlength="500" placeholder="Compartilhe uma música, uma ideia… (até 500 caracteres)"></textarea>
      <div class="inline"><select id="cp-pl"><option value="">Anexar uma playlist sua (opcional)</option></select><span class="grow"></span><button class="btn primary" id="cp-go">Publicar</button></div></div><div id="cm-feed"><div class="spinner"></div></div><div class="inline" style="justify-content:center"><button class="btn" id="cm-more" hidden>Ver mais</button></div>`;
    try {
      const mine = await api('/my-playlists');
      $('#cp-pl').insertAdjacentHTML('beforeend', mine.filter((p) => p.count).map((p) => `<option value="${esc(p.id)}">${esc(p.title)} (${p.count})</option>`).join(''));
    } catch {}
    $('#cp-go').onclick = async () => {
      const text = $('#cp-text').value.trim(), pid = $('#cp-pl').value;
      if (!text && !pid) return toast('Escreva algo ou anexe uma playlist');
      const b = $('#cp-go'); b.disabled = true;
      try {
        let playlistId;
        if (pid) { toast('Publicando a playlist…'); playlistId = (await publishLocalPlaylist(pid)).id; }
        await cf('/posts', { method: 'POST', body: { text, playlistId } });
        log('Publicou um post'); drawFeed();
      } catch (e) { toast(e.message); b.disabled = false; }
    };
    const load = async (reset) => {
      const r = await cf('/feed?limit=15' + (!reset && st.next ? '&before=' + st.next : ''));
      if (reset) st.feed = [];
      st.feed.push(...r.items); st.next = r.next;
      $('#cm-feed').innerHTML = st.feed.length ? st.feed.map(postHTML).join('') : '<div class="empty"><div>Nada por aqui ainda. Faça o primeiro post!</div></div>';
      $('#cm-more').hidden = !st.next;
      wireFeed($('#cm-feed'));
    };
    $('#cm-more').onclick = () => load(false).catch((e) => toast(e.message));
    load(true).catch((e) => { $('#cm-feed').innerHTML = `<div class="empty"><div>${esc(e.message)}</div></div>`; });
  }
  function wireFeed(root) {
    wirePl(root);
    root.querySelectorAll('.cm-post').forEach((el) => {
      const id = el.dataset.id;
      el.querySelector('[data-like]').onclick = async (e) => {
        const b = e.currentTarget;
        try { const r = await cf(`/posts/${id}/like`, { method: 'POST' }); b.classList.toggle('on', r.liked); b.innerHTML = `${r.liked ? '♥' : '♡'} <span>${r.likes}</span>`; } catch (er) { toast(er.message); }
      };
      el.querySelector('[data-cm]').onclick = () => toggleComments(el, id);
      el.querySelector('[data-rep]')?.addEventListener('click', () => report('post', id));
      el.querySelector('[data-del]')?.addEventListener('click', async () => {
        if (!confirm('Apagar este post?')) return;
        try { await cf('/posts/' + id, { method: 'DELETE' }); el.remove(); toast('Post apagado'); } catch (er) { toast(er.message); }
      });
    });
  }
  async function toggleComments(el, id) {
    const box = el.querySelector('.cm-cms');
    if (!box.hidden) { box.hidden = true; return; }
    box.hidden = false; box.innerHTML = '<div class="spinner"></div>';
    const draw = async () => {
      const list = await cf(`/posts/${id}/comments`);
      box.innerHTML = `${list.map((c) => `<div class="cm-c" data-cid="${esc(c.id)}">${avatar(c.author, 26)}<div><b>${esc(c.author.name)}</b> <small>@${esc(c.author.handle)} · ${ago(c.at)}</small><p>${esc(c.text)}</p></div>${c.author.handle === st.user.handle || st.user.role === 'admin' ? `<button class="icon-btn" data-dc title="Apagar">${ICON.x}</button>` : ''}</div>`).join('')}
        <div class="inline"><input maxlength="300" placeholder="Escreva um comentário…" style="flex:1"><button class="btn">Enviar</button></div>`;
      box.querySelectorAll('[data-dc]').forEach((b) => (b.onclick = async () => { try { await cf('/comments/' + b.closest('.cm-c').dataset.cid, { method: 'DELETE' }); await draw(); } catch (e) { toast(e.message); } }));
      const send = async () => { const i = box.querySelector('input'); if (!i.value.trim()) return; try { await cf(`/posts/${id}/comments`, { method: 'POST', body: { text: i.value } }); await draw(); const n = el.querySelector('[data-cm] span'); n.textContent = Number(n.textContent) + 1; } catch (e) { toast(e.message); } };
      box.querySelector('button.btn').onclick = send;
      box.querySelector('input').onkeydown = (e) => { if (e.key === 'Enter') send(); };
    };
    draw().catch((e) => { box.innerHTML = esc(e.message); });
  }
  async function report(type, id) {
    const reason = prompt('Por que você está denunciando? (opcional)') ?? null;
    if (reason === null) return;
    try { await cf('/reports', { method: 'POST', body: { type, id, reason } }); toast('Denúncia enviada para a equipe. Obrigado!'); } catch (e) { toast(e.message); }
  }

  // ----- playlists -----
  const plRow = (p) => `<div class="cm-pl" data-plid="${esc(p.id)}"><div class="cm-mos">${p.thumbs.length ? p.thumbs.slice(0, 4).map((t) => `<img loading="lazy" src="${esc(t)}" alt="">`).join('') : ICON.music}</div>
    <div class="cm-plm"><b>${esc(p.title)}</b><small>${p.count} músicas · por @${esc(p.author.handle)}${p.imports ? ' · ' + p.imports + ' adicionadas' : ''}</small>${p.description ? `<small class="d">${esc(p.description)}</small>` : ''}</div>
    <div class="cm-pla"><button class="btn" data-play title="Ouvir">${ICON.play}</button><button class="btn primary" data-add title="Adicionar à sua biblioteca">${ICON.listPlus} Adicionar</button>${st.user ? `<button class="btn ${p.liked ? 'on' : ''}" data-plike>${p.liked ? '♥' : '♡'} <span>${p.likes}</span></button>` : ''}${st.user && p.author.handle === st.user.handle || st.user?.role === 'admin' ? `<button class="icon-btn" data-pdel title="Apagar">${ICON.trash}</button>` : ''}</div></div>`;
  function wirePl(root) {
    root.querySelectorAll('.cm-pl').forEach((el) => {
      const id = el.dataset.plid;
      el.querySelector('[data-play]').onclick = async () => {
        try { const p = await cf('/playlists/' + id); player.playList(p.tracks, 0, { context: p.title }); } catch (e) { toast(e.message); }
      };
      el.querySelector('[data-add]').onclick = async () => {
        try {
          const p = await cf('/playlists/' + id);
          const r = await api('/my-playlists-import', { method: 'POST', body: { data: { app: 'Sonora', type: 'playlist', version: 1, title: p.title, description: p.description, tracks: p.tracks } } });
          cf(`/playlists/${id}/imported`, { method: 'POST' }).catch(() => {});
          await loadMyPlaylists(); toast(`“${r.title}” adicionada com ${r.imported} músicas`); log('Adicionou uma playlist da Comunidade');
        } catch (e) { toast(e.message); }
      };
      el.querySelector('[data-plike]')?.addEventListener('click', async (e) => {
        const b = e.currentTarget;
        try { const r = await cf(`/playlists/${id}/like`, { method: 'POST' }); b.classList.toggle('on', r.liked); b.innerHTML = `${r.liked ? '♥' : '♡'} <span>${r.likes}</span>`; } catch (er) { toast(er.message); }
      });
      el.querySelector('[data-pdel]')?.addEventListener('click', async () => {
        if (!confirm('Apagar esta playlist da Comunidade?')) return;
        try { await cf('/playlists/' + id, { method: 'DELETE' }); el.remove(); toast('Playlist apagada'); } catch (e) { toast(e.message); }
      });
    });
  }
  async function publishLocalPlaylist(localId, description) {
    const obj = await api(`/my-playlists/${encodeURIComponent(localId)}/share`);
    return cf('/playlists', { method: 'POST', body: { title: obj.title, description: description ?? obj.description ?? '', tracks: obj.tracks } });
  }
  async function drawPls() {
    const body = $('#cm-body');
    body.innerHTML = `<div class="inline" style="margin-bottom:12px"><input id="pl-q" placeholder="Buscar playlists…" style="flex:1;min-width:200px" value="${esc(st.q)}"><select id="pl-sort"><option value="new">Mais recentes</option><option value="top">Mais curtidas</option></select><button class="btn primary" id="pl-pub">${ICON.upload} Publicar uma playlist minha</button></div><div id="pl-list"><div class="spinner"></div></div>`;
    $('#pl-sort').value = st.sort;
    const load = async () => {
      const l = await cf(`/playlists?sort=${st.sort}&q=${encodeURIComponent(st.q)}`);
      $('#pl-list').innerHTML = l.length ? l.map(plRow).join('') : '<div class="empty"><div>Nenhuma playlist encontrada.</div></div>';
      wirePl($('#pl-list'));
    };
    $('#pl-sort').onchange = (e) => { st.sort = e.target.value; load().catch((er) => toast(er.message)); };
    let tm; $('#pl-q').oninput = (e) => { clearTimeout(tm); tm = setTimeout(() => { st.q = e.target.value.trim(); load().catch(() => {}); }, 350); };
    $('#pl-pub').onclick = async () => {
      const mine = (await api('/my-playlists')).filter((p) => p.count);
      if (!mine.length) return toast('Você ainda não tem playlists com músicas.');
      const m = modal('Publicar uma playlist', `<p class="muted" style="margin-top:0">Fica pública para todos da Comunidade (só os dados das músicas).</p>
        <label class="cm-f"><span>Playlist</span><select id="pp-id">${mine.map((p) => `<option value="${esc(p.id)}">${esc(p.title)} (${p.count})</option>`).join('')}</select></label>
        <label class="cm-f"><span>Descrição (opcional)</span><input id="pp-d" maxlength="300"></label>
        <div class="modal-actions"><button class="btn" data-x>Cancelar</button><button class="btn primary" id="pp-go">Publicar</button></div>`);
      m.querySelector('[data-x]').onclick = m.close;
      m.querySelector('#pp-go').onclick = async () => {
        try { await publishLocalPlaylist(m.querySelector('#pp-id').value, m.querySelector('#pp-d').value); m.close(); toast('Playlist publicada!'); log('Publicou uma playlist'); load(); } catch (e) { toast(e.message); }
      };
    };
    load().catch((e) => { $('#pl-list').innerHTML = `<div class="empty"><div>${esc(e.message)}</div></div>`; });
  }

  // ----- perfil -----
  async function drawProfile(handle) {
    try {
      const u = await cf('/users/' + encodeURIComponent(handle));
      const [feed, pls] = await Promise.all([cf('/feed?limit=20&by=' + encodeURIComponent(u.handle)), cf('/playlists?by=' + encodeURIComponent(u.handle))]);
      view.innerHTML = `<div class="cm"><a class="link" href="#/comunidade">← Voltar</a>
        <div class="cm-head">${avatar(u, 72)}<div class="cm-hmeta"><b style="font-size:22px">${esc(u.name)}${u.role === 'admin' ? ' <i class="cm-adm">ADMIN</i>' : ''}</b><span>@${esc(u.handle)} · desde ${new Date(u.createdAt).toLocaleDateString('pt-BR')}</span>${u.bio ? `<p style="margin:6px 0 0">${esc(u.bio)}</p>` : ''}</div>
        ${st.user && st.user.handle !== u.handle ? '<button class="btn" id="pf-rep">⚑ Denunciar</button>' : ''}</div>
        <h2>Playlists (${pls.length})</h2>${pls.map(plRow).join('') || '<p class="muted">Nenhuma ainda.</p>'}
        <h2>Posts (${feed.items.length})</h2>${feed.items.map(postHTML).join('') || '<p class="muted">Nenhum ainda.</p>'}</div>`;
      st.user ? wireFeed(view) : wirePl(view);
      $('#pf-rep')?.addEventListener('click', () => report('user', u.handle));
    } catch (e) { view.innerHTML = `<div class="cm"><a class="link" href="#/comunidade">← Voltar</a><div class="empty"><div>${esc(e.message)}</div></div></div>`; }
  }
  function editProfile() {
    const u = st.user;
    const m = modal('Seu perfil na Comunidade', `<div class="inline" style="align-items:center;margin-bottom:10px"><div id="ep-av">${avatar(u, 64)}</div><button class="btn" id="ep-pick">${ICON.upload} Trocar foto</button><button class="btn" id="ep-rm">Remover</button></div>
      <label class="cm-f"><span>Nome</span><input id="ep-name" maxlength="40" value="${esc(u.name)}"></label>
      <label class="cm-f"><span>Sobre você</span><input id="ep-bio" maxlength="200" value="${esc(u.bio)}"></label>
      <label class="cm-f"><span>Nova senha (deixe vazio para manter)</span><input id="ep-pw" type="password" autocomplete="new-password"></label>
      <div class="modal-actions"><button class="btn" data-x>Cancelar</button><button class="btn primary" id="ep-go">Salvar</button></div>`);
    let av = u.avatar;
    m.querySelector('[data-x]').onclick = m.close;
    m.querySelector('#ep-rm').onclick = () => { av = ''; m.querySelector('#ep-av').innerHTML = avatar({ ...u, avatar: '' }, 64); };
    m.querySelector('#ep-pick').onclick = () => {
      const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*';
      i.onchange = () => {
        const f = i.files[0]; if (!f) return;
        const img = new Image();
        img.onload = () => {
          const cv = document.createElement('canvas'), s = 160, k = Math.max(s / img.width, s / img.height);
          cv.width = cv.height = s;
          const g = cv.getContext('2d'); g.drawImage(img, (s - img.width * k) / 2, (s - img.height * k) / 2, img.width * k, img.height * k);
          av = cv.toDataURL('image/jpeg', 0.8); URL.revokeObjectURL(img.src);
          m.querySelector('#ep-av').innerHTML = avatar({ ...u, avatar: av }, 64);
        };
        img.src = URL.createObjectURL(f);
      };
      i.click();
    };
    m.querySelector('#ep-go').onclick = async () => {
      const body = { name: m.querySelector('#ep-name').value, bio: m.querySelector('#ep-bio').value, avatar: av };
      const pw = m.querySelector('#ep-pw').value; if (pw) body.password = pw;
      try { await cf('/me', { method: 'PATCH', body }); if (pw) { store.set('comToken', ''); toast('Senha trocada. Entre de novo.'); } else toast('Perfil salvo'); m.close(); routes.comunidade(); } catch (e) { toast(e.message); }
    };
  }

  // ----- administração -----
  async function drawAdmin() {
    const body = $('#cm-body');
    const tabs = [['reports', 'Denúncias'], ['users', 'Contas'], ['updates', 'Atualizações']];
    body.innerHTML = `<div class="cm-tabs">${tabs.map(([k, n]) => `<button class="${st.adminTab === k ? 'on' : ''}" data-at="${k}">${n}</button>`).join('')}</div><div id="ad-body"><div class="spinner"></div></div>`;
    body.querySelectorAll('[data-at]').forEach((b) => (b.onclick = () => { st.adminTab = b.dataset.at; drawAdmin(); }));
    const box = $('#ad-body');
    try {
      if (st.adminTab === 'reports') {
        const l = await cf('/admin/reports');
        box.innerHTML = l.length ? l.map((r) => `<div class="cm-rep" data-rid="${esc(r.id)}"><div><b>${esc({ post: 'Post', comment: 'Comentário', playlist: 'Playlist', user: 'Conta' }[r.type])}</b> · denunciado por @${esc(r.by)} · ${ago(r.at)}<p class="cm-text">${esc(r.preview)}</p><small class="muted">Motivo: ${esc(r.reason)}</small></div>
          <div class="inline"><button class="btn" data-ok>Ignorar</button>${r.type !== 'user' ? '<button class="btn danger" data-rm>Apagar conteúdo</button>' : '<button class="btn danger" data-ban>Suspender conta</button>'}</div></div>`).join('') : '<div class="empty"><div>Nenhuma denúncia pendente. 🎉</div></div>';
        box.querySelectorAll('.cm-rep').forEach((el, i) => {
          const r = l[i];
          el.querySelector('[data-ok]').onclick = async () => { await cf(`/admin/reports/${r.id}/resolve`, { method: 'POST' }); el.remove(); };
          el.querySelector('[data-rm]')?.addEventListener('click', async () => {
            const path = { post: '/posts/', comment: '/comments/', playlist: '/playlists/' }[r.type] + r.target;
            try { await cf(path, { method: 'DELETE' }); } catch {}
            await cf(`/admin/reports/${r.id}/resolve`, { method: 'POST' }); el.remove(); toast('Conteúdo apagado');
          });
          el.querySelector('[data-ban]')?.addEventListener('click', async () => {
            try { await cf('/admin/ban', { method: 'POST', body: { handle: r.target, reason: r.reason } }); await cf(`/admin/reports/${r.id}/resolve`, { method: 'POST' }); el.remove(); toast('Conta suspensa'); } catch (e) { toast(e.message); }
          });
        });
      } else if (st.adminTab === 'users') {
        const l = await cf('/admin/users');
        box.innerHTML = `<div class="setting"><h3>Criar conta de administrador</h3><p>Administradores podem ter @ de 1, 2, 3 caracteres… quantos quiser.</p>
          <div class="inline"><input id="ac-h" placeholder="@" maxlength="20" style="width:120px"><input id="ac-n" placeholder="Nome" maxlength="40"><input id="ac-p" type="password" placeholder="Senha (mín. 8)"><button class="btn primary" id="ac-go">Criar admin</button></div></div>
          ${l.map((u) => `<div class="cm-urow" data-h="${esc(u.handle)}">${who(u)}<span class="muted">${u.banned ? 'suspensa' : ''}</span><span class="grow"></span>${u.role === 'admin' ? (u.owner ? '<small class="muted">principal</small>' : (st.user.owner ? '<button class="btn" data-demote>Tirar admin</button>' : '')) : `<button class="btn" data-promote>Tornar admin</button>${u.banned ? '<button class="btn" data-unban>Reativar</button>' : '<button class="btn danger" data-ban>Suspender</button>'}`}</div>`).join('')}`;
        $('#ac-go').onclick = async () => { try { await cf('/admin/create', { method: 'POST', body: { handle: $('#ac-h').value, name: $('#ac-n').value, password: $('#ac-p').value } }); toast('Admin criado'); drawAdmin(); } catch (e) { toast(e.message); } };
        const act = (sel, path, extra) => box.querySelectorAll(sel).forEach((b) => (b.onclick = async () => { try { await cf(path, { method: 'POST', body: { handle: b.closest('.cm-urow').dataset.h, ...(extra || {}) } }); drawAdmin(); } catch (e) { toast(e.message); } }));
        act('[data-promote]', '/admin/promote'); act('[data-demote]', '/admin/demote'); act('[data-unban]', '/admin/unban'); act('[data-ban]', '/admin/ban', { reason: 'Suspensa por um administrador' });
      } else {
        const rel = await cf('/update/releases').catch(() => []);
        box.innerHTML = `<div class="setting"><h3>Versões publicadas na nuvem</h3>
          ${rel.length ? rel.map((r) => `<div class="cm-urow"><b>${esc(r.version)}</b><span class="muted">${esc(r.date || '')} · ${(r.size / 1048576).toFixed(0)} MB</span><span class="grow"></span><small class="muted">${esc((r.notes || '').split('\n')[0].slice(0, 60))}</small></div>`).join('') : '<p class="muted">Nenhuma versão publicada ainda.</p>'}
          <p style="margin-top:14px">Para lançar uma atualização: gere o instalador (<code>installer\\build.ps1</code>) e rode <code>node comunidade\\publicar.mjs</code>. Quem tem o Sonora instalado recebe o aviso e baixa direto da nuvem, com conferência SHA-256.</p></div>`;
      }
    } catch (e) { box.innerHTML = `<div class="empty"><div>${esc(e.message)}</div></div>`; }
  }

  return { url, connect };
}
