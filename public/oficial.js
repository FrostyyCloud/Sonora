// Plano B: quando o YouTube recusa mandar o som para o app, a música toca pelo player oficial dele.
// O resto do Sonora continua falando com o mesmo <audio>: aqui a gente só troca quem responde.
const HOST = 'https://www.youtube.com';
const STATE = { fim: 0, tocando: 1, pausado: 2, carregando: 3 };

export function initOficial(audio) {
  let card = null, frame = null, info = null, timer = 0, pending = null, leaving = 0, placing = 0;
  const real = {};
  for (const k of ['currentTime', 'duration', 'paused', 'ended', 'volume', 'playbackRate', 'src']) real[k] = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, k);
  const rawPlay = audio.play.bind(audio), rawPause = audio.pause.bind(audio);
  const fire = (n) => audio.dispatchEvent(new Event(n));
  const say = (func, ...args) => frame?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), HOST);
  const now = () => (info.state === STATE.tocando ? info.time + ((performance.now() - info.at) / 1000) * info.rate : info.time);

  function stop() {
    if (!info) return;
    clearInterval(timer);
    pending?.(new Error('cancelado'));
    pending = info = null;
    audio.oficial = false;
    say('stopVideo');
    // espera um pouco: se a próxima também vier por aqui, o quadro é o mesmo e nada pisca
    leaving = setTimeout(close, 6000);
  }
  /** O vídeo nunca fica por cima do app: na tela cheia ocupa o lugar da capa e, fora dela, um espaço só dele na barra lateral. */
  function place() {
    if (!card) return;
    const q = (x) => document.querySelector(x), b = document.body.classList;
    const z = Number(getComputedStyle(document.documentElement).getPropertyValue('--z')) || 1;
    const fp = q('#fp'), art = q('#fp-art'), side = q('.side');
    let r = fp && !fp.hidden && art ? art.getBoundingClientRect() : null;
    const capa = !!r && r.width >= 200;
    b.toggle('oficial-capa', capa);
    const s = side?.getBoundingClientRect(), lado = !!s && s.width / z >= 199;
    if (lado) {
      let slot = q('#yo-lugar');
      if (!slot) { slot = document.createElement('div'); slot.id = 'yo-lugar'; side.append(slot); }
      slot.style.height = Math.max(200, (s.width / z) * 9 / 16) + 'px';
      if (!capa) r = null;
    }
    b.toggle('oficial-lado', lado);
    b.toggle('oficial-apertado', lado && s.height / z < 860);
    if (!capa && lado) r = q('#yo-lugar').getBoundingClientRect();
    if (!capa && !lado) { if (card.style.length) card.removeAttribute('style'); return; }
    const w = Math.max(200, r.width / z), h = Math.max(200, w * 9 / 16);
    const css = `left:${r.left / z}px;right:auto;bottom:auto;top:${r.top / z + (capa ? Math.max(0, r.height / z - h) / 2 : 0)}px;width:${w}px;--yo-h:${h}px;animation:none`;
    if (card.dataset.css !== css || !card.style.length) { card.dataset.css = css; card.style.cssText = css; }
  }
  function close() {
    clearInterval(placing);
    document.body.classList.remove('oficial-capa', 'oficial-lado', 'oficial-apertado');
    clearTimeout(leaving);
    card?.remove();
    card = frame = null;
    document.body.classList.remove('oficial');
  }
  function define(k, get, set) {
    Object.defineProperty(audio, k, { configurable: true, get: () => (info ? get() : real[k].get.call(audio)), set: real[k].set && ((v) => (info && set ? set(v) : real[k].set.call(audio, v))) });
  }
  define('currentTime', now, (v) => { if (info.state === STATE.fim) info.state = STATE.carregando; info.time = v; info.at = performance.now(); say('seekTo', v, true); fire('seeked'); fire('timeupdate'); });
  define('duration', () => info.duration || NaN);
  define('paused', () => info.state !== STATE.tocando && info.state !== STATE.carregando);
  define('ended', () => info.state === STATE.fim);
  define('volume', () => real.volume.get.call(audio), (v) => { real.volume.set.call(audio, v); say('setVolume', Math.round(v * 100)); });
  define('playbackRate', () => info.rate, (v) => { info.rate = v; say('setPlaybackRate', v); });
  // outra música: o player oficial sai de cena sozinho
  define('src', () => real.src.get.call(audio), (v) => { stop(); real.src.set.call(audio, v); });
  audio.play = () => (info ? (say('playVideo'), Promise.resolve()) : rawPlay());
  audio.pause = () => (info ? say('pauseVideo') : rawPause());

  addEventListener('message', (e) => {
    if (!info || e.origin !== HOST || e.source !== frame?.contentWindow) return;
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.event === 'onError') { const p = pending; pending = null; const code = Number(m.info); stop(); close(); return p?.(Object.assign(new Error('recusado'), { blocked: code === 101 || code === 150 })); }
    if (m.event === 'onReady') { say('setVolume', Math.round(audio.volume * 100)); say('playVideo'); }
    const d = m.info;
    if (!d || typeof d !== 'object') return;
    if (typeof d.currentTime === 'number') { info.time = d.currentTime; info.at = performance.now(); }
    if (d.duration > 0 && d.duration !== info.duration) { info.duration = d.duration; fire('durationchange'); }
    if (typeof d.playerState === 'number' && d.playerState !== info.state && (info.began || d.playerState !== STATE.fim)) {
      info.state = d.playerState;
      if (info.state === STATE.tocando) { pending?.(); pending = null; info.began = true; if (!info.on) { info.on = true; fire('play'); } fire('playing'); }
      else if (info.state === STATE.pausado) { info.on = false; fire('pause'); }
      else if (info.state === STATE.carregando) fire('waiting');
      else if (info.state === STATE.fim) { info.on = false; fire('pause'); fire('ended'); }
    }
  });

  /** Toca pelo player oficial. Falha se o dono do vídeo não deixa tocar fora do YouTube. */
  audio.tocarOficial = (id, at = 0) => new Promise((ok, no) => {
    stop();
    clearTimeout(leaving);
    rawPause();
    info = { state: -1, time: at, at: performance.now(), duration: 0, rate: 1, began: false, on: false };
    audio.oficial = true;
    document.body.classList.add('oficial');
    const limit = setTimeout(() => { if (pending) { pending = null; stop(); close(); no(new Error('demorou')); } }, 15000);
    pending = (err) => { clearTimeout(limit); err ? no(err) : ok(); };
    timer = setInterval(() => { if (info?.state === STATE.tocando) fire('timeupdate'); }, 250);
    if (frame) { say('loadVideoById', id, at); return; }
    card = document.createElement('div');
    card.id = 'yt-oficial';
    card.innerHTML = '<button type="button" title="Mudar de lado" aria-label="Mudar o vídeo de lado">⇄</button>';
    card.classList.toggle('esq', localStorage.getItem('oficial-lado') === 'esq');
    card.querySelector('button').onclick = () => localStorage.setItem('oficial-lado', card.classList.toggle('esq') ? 'esq' : 'dir');
    frame = document.createElement('iframe');
    frame.title = 'Player do YouTube';
    frame.allow = 'autoplay; encrypted-media';
    frame.referrerPolicy = 'strict-origin-when-cross-origin'; // sem isso o YouTube recusa o player
    frame.src = `${HOST}/embed/${encodeURIComponent(id)}?enablejsapi=1&autoplay=1&playsinline=1&rel=0&start=${Math.floor(at)}&origin=${encodeURIComponent(location.origin)}`;
    card.append(frame);
    document.body.append(card);
    place();
    clearInterval(placing);
    placing = setInterval(place, 200);
    frame.onload = () => { const hi = () => info && frame && !info.began && (frame.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 1 }), HOST), setTimeout(hi, 400)); hi(); };
  });
}
