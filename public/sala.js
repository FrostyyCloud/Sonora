// Ouvir junto: a tela da sala e o que mantém todo mundo no mesmo segundo.
// A rede fica no Rust (src/sala.rs). Aqui, o dono conta onde a música está e o convidado corre atrás desse ponto.

export function initSala({ api, $, esc, ICON, toast, routes, view, player, audio, store }) {
  let st = { papel: '' }, ouvindo = false, vistoSeq = null;
  // caminho só da sala: os pedidos lentos do YouTube não seguram a fila dela
  let base = '';
  async function chamar(p, body) {
    const r = await fetch(base + '/api/sala' + p, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || `Erro ${r.status}`), { status: r.status });
    return j;
  }
  const post = (p, body = {}) => chamar(p, body);
  const dono = () => st.papel === 'dono', convidado = () => st.papel === 'convidado';
  const naTela = () => /^#\/junto/.test(location.hash);

  // ---------- notícias da sala ----------
  async function ouvir() {
    if (ouvindo) return;
    ouvindo = true;
    let v = 0;
    while (st.papel) {
      try { const j = await chamar('?desde=' + v); v = j.v; aplicar(j); } catch { await new Promise((r) => setTimeout(r, 2000)); }
    }
    ouvindo = false;
  }
  function aplicar(j) {
    const antes = st;
    st = j;
    if (antes.papel === 'convidado' && !convidado()) devolver();
    if (convidado() && antes.papel !== 'convidado') guardar();
    if (dono() && antes.papel !== 'dono') { vistoSeq = j.seq; contar(); }
    if (antes.papel && !j.papel && j.aviso) toast(j.aviso);
    if (dono()) {
      const nomes = (x) => (x.gente || []).map((p) => p.nome);
      if (antes.papel === 'dono') {
        const a = nomes(antes), b = nomes(j);
        if (b.length > a.length) { toast(`${b.find((n) => !a.includes(n)) || 'Alguém'} entrou na sala`); contar(); }
        else if (b.length < a.length) toast(`${a.find((n) => !b.includes(n)) || 'Alguém'} saiu da sala`);
      }
      for (const p of j.pedidos) if (p.seq > vistoSeq) { vistoSeq = p.seq; executar(p); }
    }
    if (convidado()) acertar(true);
    const n = $('#junto-n'), total = dono() ? j.gente.length + 1 : convidado() ? j.gente.length + 1 : 0;
    if (n) { n.hidden = !total; n.textContent = total; }
    if (naTela()) (antes.papel === j.papel ? atualizar : desenhar)();
  }

  // ---------- dono: conta onde a música está ----------
  function contar() {
    if (!dono()) return;
    const c = player.current;
    post('/ponto', { track: c, prox: player.espera && !player.espera.falhou ? player.daFila : player.queue[player.index + 1], t: audio.currentTime || 0, tocando: !audio.paused && !audio.ended, vel: audio.playbackRate || 1 }).catch(() => {});
  }
  for (const e of ['play', 'pause', 'playing', 'seeked']) audio.addEventListener(e, () => dono() && contar());
  const FEZ = { tocar: 'deu play', pausar: 'pausou', tempo: 'mudou o ponto da música', proxima: 'passou para a próxima', anterior: 'voltou uma música' };
  function executar(p) {
    const t = p.track;
    if (p.acao === 'fila') { player.addNext(t); toast(`${p.nome} pediu “${t.title}”`); return; }
    if (p.acao === 'musica') {
      if (player.current) { player.queue.splice(player.index + 1, 0, t); player.jump(player.index + 1); } else player.playList([t], 0, { radio: true });
      toast(`${p.nome} colocou “${t.title}”`);
      return;
    }
    if (p.acao === 'tocar' && audio.paused) player.toggle();
    else if (p.acao === 'pausar' && !audio.paused) player.toggle();
    else if (p.acao === 'tempo') audio.currentTime = p.t;
    else if (p.acao === 'proxima') player.next();
    else if (p.acao === 'anterior') player.prev();
    toast(`${p.nome} ${FEZ[p.acao]}`);
  }

  // ---------- convidado: corre atrás do ponto do dono ----------
  let minha = null;      // a fila que a pessoa tinha antes de entrar
  let tocandoId = '';    // a música da sala que está carregada aqui
  let sozinho = false;   // pausou só para si
  let calado = 0;        // até quando os avisos do <audio> são obra nossa, e não da pessoa
  let esperando = false; // o som que a sala pôs aqui ainda não chegou: nenhum aviso do <audio> é vontade da pessoa
  let folga = 0;         // até quando não corrigir (pedido a caminho, busca de ponto em andamento)
  let avanco = 0.25;     // quanto o player leva para começar depois de pular: ele aprende sozinho
  let pulou = null, atraso = 0;
  let semSom = 0;        // o som desta música não veio aqui: até quando não insistir
  let olhou = 0;         // quando voltou a insistir antes da hora, porque o YouTube parou de recusar
  let adiantou = '';     // a próxima da sala, que já foi pedida
  const bruto = { load: player.load.bind(player), poe: player.poe.bind(player), save: player.save.bind(player), savePos: player.savePos.bind(player), toggle: player.toggle.bind(player), next: player.next.bind(player), prev: player.prev.bind(player), addNext: player.addNext.bind(player), extendRadio: player.extendRadio.bind(player) };
  const alvo = () => { const e = st.estado; return e.tocando ? e.t + ((Date.now() - e.em) / 1000) * (e.vel || 1) : e.t; };

  function guardar() {
    bruto.save();
    minha = { queue: player.queue, index: player.index, radioSeed: player.radioSeed, repeat: player.repeat, context: player.context, closed: player.closed, base: player.base, t: player.espera ? 0 : audio.currentTime || 0 };
    player.larga();
    tocandoId = ''; sozinho = false; pulou = null;
  }
  function devolver() {
    const m = minha;
    minha = null; tocandoId = ''; esperando = false;
    audio.playbackRate = 1;
    if (!m) return;
    const { t, ...resto } = m;
    Object.assign(player, resto);
    if (player.daFila) bruto.poe(false, t); else { audio.pause(); }
  }
  function filaDaSala() {
    const e = st.estado;
    Object.assign(player, { queue: e?.track ? [e.track] : [], index: e?.track ? 0 : -1, radioSeed: null, repeat: 'off', closed: true, base: null, context: `sala de ${st.dono}` });
  }
  function carregar() {
    const e = st.estado;
    tocandoId = e.track.id;
    calado = Date.now() + 3000;
    folga = Date.now() + 2500;
    pulou = null;
    semSom = 0;
    filaDaSala();
    busca(e.tocando && !sozinho, Math.max(0, alvo() + (e.tocando ? 0.1 : 0)));
  }
  function busca(toca, t) { esperando = true; bruto.poe(toca, t); }
  /** O som começou a sair: acerta o ponto na hora, em vez de ir chegando aos poucos. */
  function chegou() {
    const e = st.estado;
    esperando = false;
    if (!e?.tocando || e.track?.id !== tocandoId) return;
    const d = audio.currentTime - alvo(), longe = Math.abs(d) > 1;
    if (Math.abs(d) < 0.1) return;
    pular(alvo() + (longe ? avanco : 0.04));
    if (longe) pulou = Date.now() + 2000;
  }
  function pular(t) { calado = Date.now() + 1500; folga = Date.now() + 2500; audio.currentTime = Math.max(0, t); }
  function acertar(novo = false) {
    const e = st.estado;
    if (!convidado() || !e) return;
    if (!e.track) { if (tocandoId && !audio.paused) { calado = Date.now() + 1000; audio.pause(); } tocandoId = ''; return; }
    if (e.track.id !== tocandoId) return carregar();
    // a próxima da sala já vem para este PC enquanto esta toca
    if (e.prox && e.prox.id !== adiantou && !audio.paused && audio.readyState > 2) { adiantou = e.prox.id; api('/adiantar', { method: 'POST', body: { ids: [e.prox.id] } }).catch(() => {}); }
    if (sozinho) return;
    if (!e.tocando) {
      if (!audio.paused) { calado = Date.now() + 1000; audio.pause(); }
      if (Math.abs(audio.currentTime - e.t) > 0.3 && Date.now() > folga) pular(e.t);
      atraso = 0;
      return;
    }
    const onde = alvo(), dur = audio.duration || e.track.duration || 0;
    if (audio.error) {
      if (Date.now() >= semSom) { semSom = Date.now() + 60000; return busca(true, onde); }
      // pergunta só ao próprio Sonora: falhou por recusa e o YouTube parou de recusar? Então não espera o minuto acabar
      if (conta % 3 === 0 && Date.now() > olhou + 15000) api('/som?id=' + encodeURIComponent(e.track.id)).then((r) => {
        if (!r.recusando && ['semconta', 'recusa', 'login'].includes(r.motivo)) { olhou = Date.now(); semSom = 0; }
      }).catch(() => {});
      return;
    }
    if (dur && onde > dur - 0.6) return; // acabou aqui também: a próxima vem do dono
    if (audio.paused) {
      if (Date.now() < folga && !novo) return;
      calado = Date.now() + 1500;
      if (Math.abs(audio.currentTime - onde) > 0.3) pular(onde + avanco);
      audio.play()?.catch?.(() => {});
      return;
    }
    if (audio.seeking || audio.readyState < 3) return;
    const d = audio.currentTime - onde;
    // depois de pular, o que sobrou de erro ensina quanto o player demora
    if (pulou && Date.now() > pulou) { avanco = Math.max(0, Math.min(3, avanco - d * 0.7)); pulou = null; }
    atraso = Math.round(d * 1000);
    const base = e.vel || 1;
    if (Date.now() < folga && !(novo && Math.abs(d) > 1.5)) return;
    if (Math.abs(d) > 1) { audio.playbackRate = base; pular(onde + avanco); pulou = Date.now() + 2000; return; }
    // a diferença some sem corte: a música anda um tiquinho mais rápido ou devagar
    const r = Math.abs(d) < 0.03 ? base : base * (1 - Math.max(-0.05, Math.min(0.05, d * 0.3)));
    if (Math.abs(audio.playbackRate - r) > 0.001) audio.playbackRate = r;
  }
  let conta = 0;
  setInterval(() => {
    if (dono()) contar();
    else if (convidado()) {
      acertar();
      if (++conta % 4 === 0) post('/ponto', { atraso }).catch(() => {});
      if (naTela()) atualizar();
    }
  }, 1000);

  const pedir = (acao, mais = {}) => { folga = Date.now() + 1500; return post('/pedir', { acao, ...mais }).then(() => true, (e) => { toast(e.message); return false; }); };
  const soDono = () => toast(`Só ${st.dono} escolhe a música nesta sala`);
  player.load = function (auto, at, segue) {
    if (!convidado()) return bruto.load(auto, at, segue);
    // a pessoa escolheu uma música dela: vira um pedido para a sala
    const t = player.daFila;
    filaDaSala();
    if (!t || t.id === tocandoId) return;
    if (st.livre) pedir('musica', { track: t }); else soDono();
  };
  player.toggle = function () {
    if (!convidado()) return bruto.toggle();
    if (sozinho) { sozinho = false; return acertar(true); }
    if (st.livre) return void pedir(st.estado?.tocando ? 'pausar' : 'tocar');
    if (st.estado?.tocando) { sozinho = true; calado = Date.now() + 1000; audio.pause(); toast('Pausado só para você. Dê play para voltar à sala.'); } else soDono();
  };
  player.next = function (auto = false) { if (!convidado()) return bruto.next(auto); if (!auto) st.livre ? pedir('proxima') : soDono(); };
  player.prev = function () { if (!convidado()) return bruto.prev(); st.livre ? pedir('anterior') : soDono(); };
  player.addNext = function (t) { if (!convidado()) return bruto.addNext(t); if (!st.livre) return soDono(); pedir('fila', { track: t }).then((ok) => ok && toast('Pedido enviado para a sala')); };
  player.extendRadio = async function () { if (!convidado()) return bruto.extendRadio(); };
  player.save = function () { if (!convidado()) bruto.save(); };
  player.savePos = function () { if (!convidado()) bruto.savePos(); };
  audio.addEventListener('playing', () => { if (convidado()) { if (esperando) chegou(); calado = Math.max(calado, Date.now() + 600); sozinho = false; } });
  audio.addEventListener('canplay', () => { if (convidado() && esperando && audio.paused) { esperando = false; calado = Math.max(calado, Date.now() + 600); } });
  audio.addEventListener('pause', () => {
    // teclado ou timer pausaram aqui: vale só para esta pessoa. Som que falhou também avisa "pause", e não conta
    if (convidado() && !esperando && !audio.error && Date.now() > calado && st.estado?.tocando && !audio.ended && (audio.duration || 1e9) - audio.currentTime > 2) sozinho = true;
  });
  audio.addEventListener('seeked', () => {
    if (!convidado() || esperando || Date.now() < calado || sozinho) return;
    if (st.livre) pedir('tempo', { t: audio.currentTime }); else { folga = 0; soDono(); }
  });

  // ---------- tela ----------
  const chave = (id, titulo, sub, on) => `<div class="sw-row"><div class="sw-text"><b>${titulo}</b><span>${sub}</span></div><label class="switch"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}><span></span></label></div>`;
  const cara = (n, extra = '') => `<li><i>${esc((n || '?').trim()[0]?.toUpperCase() || '?')}</i><b>${esc(n)}</b><span>${extra}</span></li>`;
  const tempo = (ms) => (ms == null ? 'entrando' : Math.abs(ms) <= 350 ? 'no mesmo tempo' : Math.abs(ms) < 60000 ? `${(Math.abs(ms) / 1000).toFixed(1).replace('.', ',')} s ${ms > 0 ? 'na frente' : 'atrás'}` : 'acertando');
  function listaHTML() {
    if (dono()) return cara(st.nome, 'abriu a sala') + st.gente.map((p) => cara(p.nome, p.longe ? 'sem sinal' : tempo(p.atraso))).join('');
    return cara(st.dono, 'abriu a sala') + st.gente.map((n) => cara(n)).join('');
  }
  function agoraHTML() {
    const t = dono() ? player.current : st.estado?.track;
    if (!t) return `<p class="muted">${dono() ? 'Toque qualquer música: ela começa para todo mundo.' : `Esperando ${esc(st.dono)} tocar uma música.`}</p>`;
    const como = dono() ? '' : st.voltando ? 'Procurando a sala de novo' : sozinho ? 'Pausado só para você' : !st.estado.tocando ? 'Em pausa' : `Você está ${tempo(atraso)}`;
    return `<img src="${esc(t.thumb || '')}" alt=""><div><b>${esc(t.title)}</b><span>${esc((t.artists || []).map((a) => a.name).join(', '))}</span>${como ? `<em>${como}</em>` : ''}</div>`;
  }
  function atualizar() {
    const l = $('#ju-gente'), a = $('#ju-agora');
    if (!l || !a) return desenhar();
    const x = listaHTML(), y = agoraHTML();
    if (l._x !== x) { l._x = x; l.innerHTML = x; }
    if (a._x !== y) { a._x = y; a.innerHTML = y; }
    const c = $('#ju-livre'); if (c) c.checked = st.livre;
    const m = $('#ju-regra'); if (m) m.textContent = regra();
  }
  const regra = () => (st.livre ? 'Você pode pausar, pular e pedir músicas. Vale para todo mundo.' : `Só ${st.dono} escolhe a música.`);
  function desenhar() {
    if (!st.papel) {
      view.innerHTML = `<div class="junto"><h1 class="page-title">Ouvir junto</h1><p class="muted">Você e seus amigos ouvem a mesma música, no mesmo segundo. O PC de quem cria a sala segura a ligação, então o Sonora dessa pessoa precisa ficar aberto.</p>
        <div class="ju-duas"><section class="ju-caixa"><h2>Criar uma sala</h2>
          ${chave('ju-livre', 'Todos podem mexer', 'Seus amigos também pausam, pulam e pedem músicas.', store.get('juntoLivre', true))}
          ${chave('ju-fora', 'Amigo em outra casa', 'Abre uma porta no seu roteador enquanto a sala existir. Só entra quem tem o convite, e o convite mostra seu endereço de internet.', false)}
          <button class="btn primary" id="ju-criar">Criar sala</button><p class="muted ju-nota">Se o Windows perguntar, deixe o Sonora usar a rede.</p></section>
        <section class="ju-caixa"><h2>Entrar em uma sala</h2><p class="muted">Cole o convite que seu amigo mandou.</p>
          <textarea id="ju-convite" rows="3" spellcheck="false" placeholder="SNR-" aria-label="Convite"></textarea><button class="btn primary" id="ju-entrar">Entrar</button></section></div><p class="ju-erro" id="ju-erro" role="alert"></p></div>`;
      const ir = (bt, texto, fazer) => { $(bt).onclick = async () => {
        const b = $(bt), era = b.textContent;
        b.disabled = true; b.textContent = texto; $('#ju-erro').textContent = '';
        try { const j = await fazer(); aplicar(j); ouvir(); } catch (e) { if ($(bt)) { b.disabled = false; b.textContent = era; $('#ju-erro').textContent = e.message; } }
      }; };
      ir('#ju-criar', 'Criando a sala', () => { store.set('juntoLivre', $('#ju-livre').checked); return post('/criar', { livre: $('#ju-livre').checked, internet: $('#ju-fora').checked }); });
      ir('#ju-entrar', 'Procurando a sala', () => post('/entrar', { convite: $('#ju-convite').value }));
      return;
    }
    const topo = dono()
      ? `<section class="ju-caixa"><h2>Convite</h2><p class="muted">Mande para seus amigos. Eles colam em Ouvir junto, no Sonora deles.</p><code id="ju-codigo">${esc(st.convite)}</code>
          ${st.internet && st.internet !== 'ok' ? `<p class="ju-erro">Por enquanto só entra quem está na sua rede. ${esc(st.internet)}</p>` : `<p class="muted ju-nota">${st.internet === 'ok' ? 'Funciona também para quem está em outra casa.' : 'Funciona na sua rede de casa e em redes privadas, como Tailscale e Radmin VPN.'}</p>`}
          <button class="btn primary" id="ju-copiar">${ICON.link} Copiar convite</button>${chave('ju-livre', 'Todos podem mexer', 'Seus amigos também pausam, pulam e pedem músicas.', st.livre)}</section>`
      : `<section class="ju-caixa"><h2>Regra da sala</h2><p class="muted" id="ju-regra">${esc(regra())}</p></section>`;
    view.innerHTML = `<div class="junto"><h1 class="page-title">${dono() ? 'Sua sala' : `Sala de ${esc(st.dono)}`}</h1><div class="ju-agora" id="ju-agora"></div>
      <div class="ju-duas">${topo}<section class="ju-caixa"><h2>Quem está aqui</h2><ul class="ju-gente" id="ju-gente"></ul></section></div><button class="btn" id="ju-sair">${dono() ? 'Fechar a sala' : 'Sair da sala'}</button></div>`;
    atualizar();
    if (dono()) {
      $('#ju-copiar').onclick = async () => { try { await navigator.clipboard.writeText(st.convite); toast('Convite copiado'); } catch { getSelection().selectAllChildren($('#ju-codigo')); toast('Aperte Ctrl + C para copiar'); } };
      $('#ju-livre').onchange = (e) => { store.set('juntoLivre', e.target.checked); post('/ajustar', { livre: e.target.checked }).catch((x) => toast(x.message)); };
    }
    $('#ju-sair').onclick = async (e) => { e.currentTarget.disabled = true; const era = dono(); await post('/sair').catch(() => {}); aplicar({ papel: '', v: 0 }); toast(era ? 'Sala fechada' : 'Você saiu da sala'); };
  }
  routes.junto = async () => desenhar();
  audio.addEventListener('playing', () => { if (dono() && naTela()) atualizar(); });

  // a tela recarregou no meio de uma sala? continua nela. No celular isso é recusado, e o item some do menu
  (async () => {
    if (location.hostname === '127.0.0.1') { base = `http://127.0.0.2:${location.port}`; await chamar('?desde=0').catch(() => { base = ''; }); }
    try { const j = await chamar('?desde=0'); if (j.papel) { aplicar(j); ouvir(); } } catch (e) { if (e.status === 403) document.querySelector('[data-nav=junto]')?.remove(); }
  })();
  return { estado: () => ({ ...st, atraso, sozinho, avanco, base }) };
}
