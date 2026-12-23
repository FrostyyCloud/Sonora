// Sonora — contas ligadas: YouTube Music (janela de login) e perfil do Spotify.
// Login, cookies e perfil ficam no Rust (src/contas.rs); aqui é só a tela.
export function initContas({ api, $, esc, ICON, toast, view, routes, cardHTML, renderLibList, onAccount }) {
  let sp = { connected: false, items: [] };
  const setSp = (v) => { sp = { items: [], ...v }; renderLibList(); };
  const load = () => api('/account/spotify').then(setSp).catch(() => {});

  // ---------------------------------------------------------------- telas
  const youtubeCard = (acc) => `<div class="setting"><h3>YouTube Music</h3>
    ${acc.loggedIn ? `${acc.expired ? '<p>O YouTube recusou seu login. Ele pode ter vencido. Entre de novo para ver suas playlists novas e as curtidas.</p><button class="btn primary" id="yt-open">Entrar de novo</button> ' : `<p>Conectado como <b>${esc(acc.name || 'sua conta')}</b>.</p>`}
      ${acc.mode === 'codigo' && !acc.expired ? `<p>Esta conta entrou pelo código. Entre pela janela para ter também o Início com recomendações suas e, se você tem Premium, o som de 256 kbps.</p><button class="btn primary" id="yt-open">Entrar pela janela</button> ` : ''}
      <button class="btn" id="logout">Desconectar</button>`
    : `<p>Traz suas playlists, curtidas e recomendações. Com YouTube Premium, toca em 256 kbps.</p>
      <button class="btn primary" id="yt-open">Entrar no YouTube Music</button>
      <details class="more-ways"><summary>Outros jeitos de entrar</summary>
        <p>Se o Google não aceitar a janela, entre com um código no seu navegador.</p>
        <button class="btn" id="google-login">Entrar com um código</button><div id="google-box" style="margin:12px 0"></div>
        <p>Ou cole o cookie de <code>music.youtube.com</code> (F12, aba Rede, item <code>browse</code>, cabeçalho <code>cookie</code>).</p>
        <textarea id="cookie" aria-label="Cookie" placeholder="Contém SAPISID=…"></textarea><button class="btn" id="connect">Conectar com o cookie</button></details>`}
    <p class="muted" id="yt-state" role="status"></p>
    <p class="muted">O login fica só neste PC, cifrado pelo Windows. A senha você digita na página do Google.</p></div>`;

  const spotifyCard = () => `<div class="setting" id="sp-card"><h3>Spotify</h3>${sp.connected
    ? `<div class="sp-me">${sp.photo ? `<img src="${esc(sp.photo)}" alt="">` : ''}<div><b>${esc(sp.name)}</b><p class="muted">${sp.items.length} playlists no Sonora${sp.total > sp.public ? `. Seu perfil tem ${sp.total}, mas o Spotify só mostra ${sp.public} em público. Junte as outras por link.` : '.'}</p></div></div>
      <form class="inline" id="sp-addf"><input type="text" id="sp-add" aria-label="Link de uma playlist do Spotify" placeholder="Link de outra playlist" style="flex:1;min-width:220px"><button class="btn">Juntar playlist</button></form>
      <div class="inline" style="margin-top:12px"><a class="btn" href="#/spotify-perfil">Ver playlists</a><button class="btn" id="sp-sync">Atualizar</button><button class="btn" id="sp-off">Desconectar</button></div>`
    : `<p>Cole o link do seu perfil. Suas playlists públicas aparecem na biblioteca. Não precisa de senha nem de Premium.</p>
      <form class="inline" id="sp-setf"><input type="text" id="sp-url2" aria-label="Link do seu perfil do Spotify" placeholder="https://open.spotify.com/user/…" style="flex:1;min-width:220px"><button class="btn primary">Conectar</button></form>
      <p class="muted">No Spotify: abra seu perfil, toque em ⋯, depois em Compartilhar e Copiar link do perfil.</p>`}
    <p class="muted" style="margin-top:14px">O som vem do YouTube Music: o Spotify não deixa outros apps tocarem as músicas dele sem Premium. Para playlists privadas e curtidas, use <a class="link" href="#/library">Importar do Spotify</a> na Biblioteca.</p></div>`;

  // --------------------------------------------------------------- botões
  async function openYoutube(btn, root) {
    const say = (t) => { const el = root.querySelector('#yt-state'); if (el) el.textContent = t; };
    btn.disabled = true;
    try {
      await api('/account/youtube/open', { method: 'POST' });
      say('Entre na sua conta na janela que abriu.');
      for (;;) {
        await new Promise((r) => setTimeout(r, 1000));
        const s = await api('/account/youtube/status');
        if (s.state === 'checking') say('Login feito. Trazendo sua conta…');
        if (s.state === 'ok') { toast(`Conectado: ${s.account?.name || 'YouTube Music'}`); onAccount(); return; }
        if (s.state === 'closed') { say('A janela foi fechada antes de terminar.'); break; }
        if (s.state === 'error') throw new Error(s.error);
      }
    } catch (e) { say(e.message); }
    btn.disabled = false;
  }
  function wire(root) {
    root.querySelector('#yt-open')?.addEventListener('click', (e) => openYoutube(e.currentTarget, root));
    wireSpotify(root);
  }
  function wireSpotify(root) {
    const card = root.querySelector('#sp-card');
    if (!card) return;
    const redraw = () => { card.outerHTML = spotifyCard(); wireSpotify(root); };
    const run = (btn, fn, ok) => async (e) => {
      e?.preventDefault();
      btn.disabled = true;
      try { setSp(await fn()); toast(ok()); redraw(); } catch (er) { toast(er.message); btn.disabled = false; }
    };
    const on = (sel, ev, fn, ok) => { const el = card.querySelector(sel); if (el) el.addEventListener(ev, run(ev === 'submit' ? el.querySelector('button') : el, fn, ok)); };
    on('#sp-setf', 'submit', () => api('/account/spotify', { method: 'POST', body: { url: $('#sp-url2').value } }), () => `Spotify conectado: ${sp.name}`);
    on('#sp-addf', 'submit', () => api('/account/spotify/playlists', { method: 'POST', body: { url: $('#sp-add').value } }), () => 'Playlist juntada');
    on('#sp-sync', 'click', () => api('/account/spotify', { method: 'POST', body: {} }), () => 'Playlists atualizadas');
    on('#sp-off', 'click', async () => { await api('/account/spotify', { method: 'DELETE' }); return { connected: false }; }, () => 'Spotify desconectado');
  }

  routes['spotify-perfil'] = async () => {
    await load();
    if (!sp.connected) { location.replace('#/settings?c=conta'); return; }
    view.innerHTML = `<div><h1 class="page-title">${esc(sp.name)}</h1><p class="muted">Playlists do Spotify. O som vem do YouTube Music.</p>
      ${sp.items.length ? `<div class="grid" style="margin-top:18px">${sp.items.map(cardHTML).join('')}</div>` : '<div class="empty">Seu perfil não tem playlist pública. No Spotify, abra a playlist, toque em ⋯ e em Adicionar ao perfil.</div>'}</div>`;
  };

  load();
  return { youtubeCard, spotifyCard, wire, spotify: () => sp.items };
}
