// Sonora 5.9 — caixa de comandos, repetir trecho, imagem do Replay e os números novos do Replay.
// As contas vêm prontas do Rust (src/paravoce.rs); aqui é só tela.
const svg = (d) => `<svg viewBox="0 0 24 24">${d}</svg>`;
const RADIO_ICONS = {
  alvo: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  folha: '<path d="M5 19C4 10 10 4 20 4c0 10-6 16-15 15zM5 19l8-8"/>',
  lua: '<path d="M20 14.500A8 8 0 0 1 9.500 4a8 8 0 1 0 10.500 10.500z"/>',
  sol: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.500 1.500M17.500 17.500 19 19M5 19l1.500-1.500M17.500 6.500 19 5"/>',
  coracao: '<path d="M12 20s-8-5-8-11a4.500 4.500 0 0 1 8-2.800A4.500 4.500 0 0 1 20 9c0 6-8 11-8 11z"/>',
  partido: '<path d="M12 20s-8-5-8-11a4.500 4.500 0 0 1 8-2.800A4.500 4.500 0 0 1 20 9c0 6-8 11-8 11zM12 6l-2 4 4 2-2 4"/>',
  raio: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  peso: '<path d="M6 7v10M3 9.500v5M18 7v10M21 9.500v5M6 12h12"/>',
  estrada: '<path d="M8 3 4 21M16 3l4 18M12 4v3M12 11v3M12 18v3"/>',
  livro: '<path d="M12 6c-2-1.500-5-2-9-2v14c4 0 7 .5 9 2 2-1.500 5-2 9-2V4c-4 0-7 .5-9 2zM12 6v14"/>',
  festa: '<path d="m4 20 5-13 8 8zM14 4v2M19 5l-2 2M20 10h-2"/>',
  fogo: '<path d="M12 3c1 4 6 6 6 11a6 6 0 0 1-12 0c0-3 2-4 2-6 2 1 3 2 3 4 1-2 2-5 1-9z"/>',
  controle: '<path d="M7 8h10a5 5 0 0 1 4 8c-1 1.500-3 1-4-1H7c-1 2-3 2.500-4 1a5 5 0 0 1 4-8zM8 10.500v3M6.500 12h3M16 12h.01M18 11h.01"/>',
  panela: '<path d="M4 10h16v6a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4zM2 12h2M20 12h2M9 3v3M15 3v3"/>',
  microfone: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  fone: '<path d="M4 15v-3a8 8 0 0 1 16 0v3M4 14h3v6H5a1 1 0 0 1-1-1zM20 14h-3v6h2a1 1 0 0 0 1-1z"/>',
  violao: '<path d="m13 11 7-7M18 3l3 3M13.500 10.500c1.500 1.500.5 3-.5 4 0 4-4 7-7 5s-2-6 2-7c1-1.500 3.500-3.500 5.500-2z"/><circle cx="9.500" cy="14.500" r="1.200"/>',
  tambor: '<ellipse cx="12" cy="8" rx="8" ry="3"/><path d="M4 8v8c0 1.700 3.600 3 8 3s8-1.300 8-3V8M8 11v7.500M16 11v7.500"/>',
  piano: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 19v-6M15 19v-6M8 5v8h2V5M14 5v8h2V5"/>',
  estrela: '<path d="m12 3 2.700 5.600 6.100.9-4.400 4.300 1 6.100L12 17l-5.400 2.900 1-6.100L3.200 9.500l6.100-.9z"/>',
};
const RADIO_OF = {
  foco: 'alvo', relax: 'folha', dormir: 'lua', feliz: 'sol', sofrencia: 'partido', romantico: 'coracao', motivacao: 'raio', madrugada: 'lua', treino: 'peso', estrada: 'estrada', estudo: 'livro', festa: 'festa',
  churrasco: 'fogo', faxina: 'raio', gamer: 'controle', cozinha: 'panela', sertanejo: 'violao', funk: 'fone', pagode: 'tambor', mpb: 'violao', rocknac: 'violao', rockclassico: 'violao', rapnac: 'microfone', trap: 'microfone',
  eletronica: 'fone', hardstyle: 'raio', jazz: 'piano', classica: 'piano', reggae: 'folha', kpop: 'estrela', pop: 'estrela', acustico: 'violao', gospel: 'microfone', forro: 'tambor', indie: 'violao', metal: 'fogo', blues: 'piano',
};
/** Ícone de cada rádio. As de época mostram a década. */
export function radioIcon(id) {
  const y = /^anos(\d+)$/.exec(id);
  if (y) return `<em class="rt-ano">${y[1].slice(-2)}</em>`;
  return svg(RADIO_ICONS[RADIO_OF[id]] || RADIO_ICONS.fone);
}

export function initExtras({ api, $, esc, ICON, toast, routes, view, player, audio, fmtTime, fmtDur, artistNames, bigThumb, getPlaylists, act, SET_CATS, PERS_TABS }) {
  // =====================================================================
  // Repetir um trecho (A → B)
  // =====================================================================
  const ab = { a: null, b: null, id: null };
  function drawAB() {
    const d = audio.duration || player.current?.duration || 0;
    for (const el of [$('#seek'), $('#fp-seek')]) {
      let m = el.querySelector('.ab-mark');
      if (ab.a == null || !d) { m?.remove(); continue; }
      if (!m) { m = document.createElement('i'); m.className = 'ab-mark'; el.append(m); }
      m.style.left = (ab.a / d) * 100 + '%';
      m.style.width = Math.max(0.4, (((ab.b ?? ab.a) - ab.a) / d) * 100) + '%';
      m.classList.toggle('open', ab.b == null);
    }
    const s = $('#ab-state');
    if (s) s.textContent = ab.a == null ? 'Desligado' : ab.b == null ? `De ${fmtTime(ab.a)} até…` : `${fmtTime(ab.a)} – ${fmtTime(ab.b)}`;
    const b = $('#ab-btn');
    if (b) b.textContent = ab.a == null ? 'Marcar o começo' : ab.b == null ? 'Marcar o fim' : 'Parar de repetir';
  }
  function clearAB() { ab.a = ab.b = ab.id = null; drawAB(); }
  function stepAB() {
    if (!player.current) { toast('Toque uma música primeiro'); return; }
    const c = audio.currentTime;
    if (ab.a == null) { ab.a = c; ab.id = player.current.id; toast(`Começo marcado em ${fmtTime(c)}. Aperte L no fim do trecho.`); }
    else if (ab.b == null) {
      if (c - ab.a < 1) { toast('O fim precisa vir depois do começo'); return; }
      ab.b = c; audio.currentTime = ab.a; toast('Repetindo o trecho. Aperte L para parar.');
    } else { clearAB(); toast('Trecho desligado'); return; }
    drawAB();
  }
  audio.addEventListener('timeupdate', () => {
    if (ab.a == null) return;
    if (player.current?.id !== ab.id) { clearAB(); return; }
    // passou do fim: volta. Quem pulou para bem longe do trecho quis sair dele.
    if (ab.b != null && audio.currentTime >= ab.b) { if (audio.currentTime - ab.b < 2) audio.currentTime = ab.a; else clearAB(); }
  });
  $('#fx-reset')?.insertAdjacentHTML('beforebegin', '<div class="fx-row ab-row"><span>Repetir um trecho</span><b id="ab-state">Desligado</b><button class="btn small" id="ab-btn">Marcar o começo</button></div>');
  $('#ab-btn')?.addEventListener('click', (e) => { e.stopPropagation(); stepAB(); });

  // =====================================================================
  // Caixa de comandos (Ctrl+K)
  // =====================================================================
  const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const go = (h) => () => { location.hash = h; };
  const pages = [['Início', 'home', 'home'], ['Explorar', 'search', 'compass'], ['Rádios', 'radios', 'radio'], ['Replay', 'stats', 'chart'], ['Sua biblioteca', 'library', 'music'], ['Favoritas', 'favorites', 'starFill'], ['Baixadas', 'downloads', 'dl'], ['Comunidade', 'comunidade', 'user'], ['Ouvir junto', 'junto', 'user'], ['Personalizar', 'personalizar', 'palette'], ['Novidades', 'novidades', 'spark']];
  const commands = () => [
    ['Tocar ou pausar', 'play', 'Espaço', () => player.toggle()],
    ['Próxima música', 'play2', 'Ctrl →', () => player.next()],
    ['Música anterior', 'play2', 'Ctrl ←', () => player.prev()],
    [player.shuffle ? 'Desligar o aleatório' : 'Ligar o aleatório', 'shuffle', 'S', () => player.toggleShuffle()],
    ['Favoritar a música que toca', 'star', 'F', () => act.fav()],
    ['Abrir a letra', 'lyrics', 'Ctrl L', () => act.full('lyrics')],
    ['Tela cheia do player', 'image', '', () => act.full()],
    ['Ver a fila', 'next', 'Q', () => $('#btn-queue').click()],
    ['Mini player flutuante', 'image', 'P', () => act.pip()],
    ['Repetir um trecho', 'retry', 'L', stepAB],
    ['Parar em 15 minutos', 'clock', '', () => act.sleep('15')],
    ['Parar em 30 minutos', 'clock', '', () => act.sleep('30')],
    ['Parar em 1 hora', 'clock', '', () => act.sleep('60')],
    ['Parar no fim desta música', 'clock', '', () => act.sleep('track')],
    ['Desligar o timer', 'clock', '', () => act.sleep('off')],
    ['Visual surpresa', 'spark', '', () => act.luck()],
    ['Desfazer a última mudança de visual', 'retry', '', () => act.undo()],
    ['Salvar a imagem do Replay', 'camera', '', () => replayImage(30)],
  ].map(([name, icon, key, run]) => ({ name, icon, key, run, kind: 'Ação' }));
  let known = null;
  let box = null;
  function closeCmd() { box?.remove(); box = null; }
  function openCmd() {
    if (box) return closeCmd();
    const back = document.activeElement;
    box = document.createElement('div');
    box.className = 'cmd-bg';
    box.innerHTML = `<div class="cmd" role="dialog" aria-label="Comandos"><div class="cmd-in">${ICON.bolt}<input id="cmd-q" type="text" placeholder="Música, playlist, tela ou ação" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="cmd-list"><kbd>Esc</kbd></div><div class="cmd-list" id="cmd-list" role="listbox"></div></div>`;
    document.body.append(box);
    const input = box.querySelector('input'), list = box.querySelector('.cmd-list');
    let items = [], sel = 0;
    const base = [
      ...commands(),
      ...pages.map(([name, h, icon]) => ({ name, icon, kind: 'Tela', run: go('#/' + h) })),
      ...SET_CATS.map(([k, name, icon]) => ({ name, icon, kind: 'Ajustes', run: go('#/settings?c=' + k) })),
      ...PERS_TABS.map(([k, name, icon]) => ({ name, icon, kind: 'Personalizar', run: go('#/personalizar?t=' + k) })),
      ...getPlaylists().map((p) => ({ name: p.title, icon: 'music', img: p.cover || p.thumb || p.thumbs?.[0], kind: 'Playlist', run: go(`#/${p.src === 'minhas' ? 'mypl' : 'playlist'}/${encodeURIComponent(p.id)}`) })),
    ];
    const score = (name, q) => { const n = plain(name); return n.startsWith(q) ? 3 : n.includes(' ' + q) ? 2 : n.includes(q) ? 1 : 0; };
    function draw() {
      const raw = input.value.trim(), q = plain(raw);
      if (!q) items = base.slice(0, 26);
      else {
        const songs = (known || []).map((t) => ({ t, s: Math.max(score(t.title, q), score(artistNames(t), q) * 0.9) })).filter((x) => x.s)
          .sort((a, b) => b.s - a.s || (b.t.plays || 0) - (a.t.plays || 0)).slice(0, 6)
          .map(({ t }) => ({ name: t.title, sub: artistNames(t), img: t.thumb, kind: 'Música', run: () => player.playList([{ ...t, kind: 'song' }], 0, { radio: true, context: t.title }) }));
        const rest = base.map((x) => ({ x, s: score(x.name, q) })).filter((y) => y.s).sort((a, b) => b.s - a.s).slice(0, 8).map((y) => y.x);
        items = [...rest, ...songs, { name: `Buscar “${raw}”`, icon: 'compass', kind: 'Busca', run: go('#/search?q=' + encodeURIComponent(raw)) }];
      }
      sel = 0;
      list.innerHTML = items.map((x, i) => `<button class="cmd-i ${i ? '' : 'sel'}" role="option" data-i="${i}" aria-selected="${!i}"><span class="cmd-ic">${x.img ? `<img src="${esc(bigThumb(x.img, 60))}" alt="">` : ICON[x.icon] || ICON.music}</span><span class="cmd-n"><b>${esc(x.name)}</b>${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</span>${x.key ? `<kbd>${esc(x.key)}</kbd>` : `<em>${x.kind}</em>`}</button>`).join('');
      list.scrollTop = 0;
    }
    const move = (d) => {
      const all = list.children;
      all[sel]?.classList.remove('sel'); all[sel]?.setAttribute('aria-selected', 'false');
      sel = (sel + d + items.length) % items.length;
      all[sel].classList.add('sel'); all[sel].setAttribute('aria-selected', 'true');
      all[sel].scrollIntoView({ block: 'nearest' });
    };
    const run = async (i) => { const x = items[i]; closeCmd(); try { await x?.run(); } catch (e) { toast(e.message); } };
    input.oninput = draw;
    input.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
      else if (e.key === 'Enter') { e.preventDefault(); run(sel); }
      else if (e.key === 'Escape' || (e.ctrlKey && e.key.toLowerCase() === 'k')) { e.preventDefault(); closeCmd(); back?.focus?.(); }
    };
    list.onclick = (e) => { const b = e.target.closest('[data-i]'); if (b) run(Number(b.dataset.i)); };
    box.onmousedown = (e) => { if (e.target === box) closeCmd(); };
    draw();
    input.focus();
    api('/library/known').then((k) => { known = k; if (box && input.value) draw(); }).catch(() => {});
  }
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); openCmd(); return; }
    if (e.key.toLowerCase() === 'l' && !e.ctrlKey && !e.altKey && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) stepAB();
  });
  $('#suggest')?.insertAdjacentHTML('beforebegin', '<button class="cmd-open" id="cmd-open" title="Abrir a caixa de comandos">Ctrl K</button>');
  $('#cmd-open')?.addEventListener('click', openCmd);

  // =====================================================================
  // Replay: comparação, cantores novos, calendário e dia da semana
  // =====================================================================
  const WK = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const br = (k, o) => new Date(k + 'T12:00').toLocaleDateString('pt-BR', o);
  function calendar(days) {
    const max = Math.max(1, ...days.map((d) => d[1]));
    const pad = new Date(days[0][0] + 'T12:00').getDay();
    const cells = days.map(([k, v]) => `<i class="cal-d" style="--v:${v ? (0.25 + 0.75 * Math.sqrt(v / max)).toFixed(2) : 0}" title="${br(k)}: ${v ? fmtDur(v) : 'nada'}"></i>`).join('');
    let last = '';
    const months = [];
    for (let i = 0; i < days.length; i += 7) { const m = br(days[i][0], { month: 'short' }).replace('.', ''); months.push(`<span>${m !== last ? m : ''}</span>`); last = m; }
    return `<div class="cal"><div class="cal-m">${months.join('')}</div><div class="cal-g">${'<i class="cal-p"></i>'.repeat(pad)}${cells}</div></div>`;
  }
  const raw = routes.stats;
  routes.stats = async (arg, params) => {
    await raw(arg, params);
    const days = Number(params.get('days') || 7);
    const cards = view.querySelector('.stat-cards');
    if (!cards) return;
    const r = await api('/replay?days=' + days).catch(() => null);
    if (!r || !cards.isConnected) return;
    const total = r.week.reduce((a, b) => a + b, 0);
    if (r.prevSec > 0) {
      const p = Math.round((total / r.prevSec - 1) * 100);
      const sub = view.querySelector('.replay-card.minutes .rc-sub');
      sub?.insertAdjacentHTML('beforebegin', `<div class="rc-cmp">${p === 0 ? 'Igual ao período anterior' : `${Math.abs(p).toLocaleString('pt-BR')}% ${p > 0 ? 'a mais' : 'a menos'} que no período anterior`}</div>`);
    }
    if (r.best?.sec) cards.insertAdjacentHTML('beforeend', `<div class="stat-card"><div class="v">${fmtDur(r.best.sec)}</div><div class="l">no dia em que você mais ouviu, ${br(r.best.day, { day: 'numeric', month: 'long' })}</div></div>`);
    if (days && r.newArtists) cards.insertAdjacentHTML('beforeend', `<div class="stat-card"><div class="v">${r.newArtists}</div><div class="l">cantores que você ouviu pela primeira vez</div></div>`);
    const mw = Math.max(1, ...r.week);
    const h2 = [...view.querySelectorAll('h2')].find((x) => x.textContent.startsWith('Quando você mais ouve'));
    h2?.insertAdjacentHTML('beforebegin', `<div class="rp-two"><section><h2>Seus últimos 6 meses</h2>${calendar(r.calendar)}</section>
      <section><h2>Dia da semana</h2><div class="wk">${r.week.map((v, i) => `<div title="${fmtDur(v)}"><span>${WK[i]}</span><i><b style="width:${(v / mw) * 100}%"></b></i><em>${v ? fmtDur(v) : ''}</em></div>`).join('')}</div></section></div>`);
    if (days && r.newTop.length > 2) {
      const at = [...view.querySelectorAll('h2')].find((x) => x.textContent.startsWith('Artistas mais ouvidos'));
      at?.insertAdjacentHTML('beforebegin', `<h2>Novos para você</h2><div class="nv">${r.newTop.map((a) => `<${a.id ? `a href="#/artist/${esc(a.id)}"` : 'div'} class="nv-i"><img loading="lazy" src="${esc(bigThumb(a.thumb, 120))}" alt=""><span><b>${esc(a.name)}</b><small>${fmtDur(a.sec)}</small></span></${a.id ? 'a' : 'div'}>`).join('')}</div>`);
    }
    view.querySelector('.segmented')?.insertAdjacentHTML('afterend', `<button class="btn rp-img" id="rp-img">${ICON.camera} Salvar como imagem</button>`);
    $('#rp-img')?.addEventListener('click', () => replayImage(days).catch((e) => toast(e.message)));
  };

  // ---------- imagem do Replay (1080 × 1920) ----------
  const load = (u) => new Promise((ok) => { if (!u) return ok(null); const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = '/api/img?u=' + encodeURIComponent(bigThumb(u, 544)); });
  async function replayImage(days) {
    toast('Montando a imagem…');
    const s = await api('/stats?days=' + days);
    if (!s.plays) { toast('Ainda não há música para mostrar'); return; }
    const top = s.topTracks.slice(0, 5), arts = s.topArtists.slice(0, 5);
    const imgs = await Promise.all(top.map((x) => load(x.track.thumb)));
    await document.fonts.ready;
    const c = document.createElement('canvas'); c.width = 1080; c.height = 1920;
    const g = c.getContext('2d');
    const font = getComputedStyle(document.body).fontFamily;
    const css = getComputedStyle(document.documentElement);
    const accent = css.getPropertyValue('--accent').trim() || '#fa2d48';
    g.fillStyle = '#121218'; g.fillRect(0, 0, 1080, 1920);
    if (imgs[0]) { g.save(); g.filter = 'blur(90px) saturate(1.5) brightness(.55)'; g.drawImage(imgs[0], -200, -200, 1480, 1480); g.restore(); }
    const shade = g.createLinearGradient(0, 300, 0, 1300); shade.addColorStop(0, 'rgb(18 18 24 / .1)'); shade.addColorStop(1, 'rgb(18 18 24 / 1)');
    g.fillStyle = shade; g.fillRect(0, 0, 1080, 1920);
    const text = (t, x, y, size, weight, color, max) => {
      g.font = `${weight} ${size}px ${font}`; g.fillStyle = color; t = String(t);
      if (max && g.measureText(t).width > max) { while (t && g.measureText(t + '…').width > max) t = t.slice(0, -1); t = t.trimEnd() + '…'; }
      g.fillText(t, x, y);
    };
    const cover = (im, x, y, w, r) => { g.save(); g.beginPath(); g.roundRect(x, y, w, w, r); g.clip(); if (im) { const m = Math.min(im.width, im.height); g.drawImage(im, (im.width - m) / 2, (im.height - m) / 2, m, m, x, y, w, w); } else { g.fillStyle = '#2a2a34'; g.fillRect(x, y, w, w); } g.restore(); };
    const when = { 7: 'nos últimos 7 dias', 30: 'nos últimos 30 dias', 365: 'no último ano', 0: 'desde o começo' }[days];
    text('Meu Replay', 80, 150, 64, 800, '#fff'); text(when, 80, 205, 34, 600, 'rgb(255 255 255 / .75)');
    cover(imgs[0], 80, 270, 560, 32);
    text(Math.round(s.totalSec / 60).toLocaleString('pt-BR'), 80, 990, 150, 800, '#fff', 920);
    text('minutos de música', 80, 1045, 38, 600, 'rgb(255 255 255 / .75)');
    text('Músicas', 80, 1160, 40, 800, accent); text('Cantores', 640, 1160, 40, 800, accent);
    top.forEach((x, i) => { const y = 1200 + i * 116; cover(imgs[i], 80, y, 88, 12); text(x.track.title, 190, y + 38, 32, 700, '#fff', 400); text(artistNames(x.track), 190, y + 76, 26, 500, 'rgb(255 255 255 / .65)', 400); });
    arts.forEach((a, i) => { const y = 1200 + i * 116; text(a.name, 640, y + 38, 34, 700, '#fff', 360); text(`${a.plays} ${a.plays === 1 ? 'vez' : 'vezes'}`, 640, y + 76, 26, 500, 'rgb(255 255 255 / .65)', 360); });
    text('Sonora', 80, 1850, 34, 800, 'rgb(255 255 255 / .8)');
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    if (!blob) throw new Error('Não consegui montar a imagem.');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `Sonora Replay ${new Date().toLocaleDateString('sv')}.png`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 20000);
    toast('Imagem salva na pasta Downloads');
    return blob.size;
  }
  return { openCmd, stepAB, ab, replayImage };
}
