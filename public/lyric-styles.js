// Sonora — os 3 estilos de letra. Sempre palavra inteira, nunca letra por letra.
// mountLyrics() monta um estilo dentro de um elemento e devolve draw(tempo): quem chama decide o relógio.
// Linhas: { t, end, text, words: [{ w, start, dur }] } ou pausas { t, text: '', gapEnd }.

export const LYRIC_STYLES = {
  padrao: ['Padrão', 'As linhas sobem e cada palavra acende na hora em que é cantada'],
  mare: ['Maré', 'A letra sobe como onda e a palavra cantada se ergue'],
  viva: ['Palavra viva', 'Uma linha por vez, cada palavra nasce quando é cantada'],
};
/** Fontes da letra: todas já vêm no Windows 10 e 11, então nada é baixado. O CSS fica em lyrics.css. */
export const LYRIC_FONTS = {
  robusta: ['Robusta', 'Cheia e redonda'],
  larga: ['Larga', 'Bem grossa e aberta'],
  reta: ['Reta', 'Traço de placa de estrada'],
  cartaz: ['Cartaz', 'Alta e apertada'],
  leve: ['Leve', 'A fonte do resto do app'],
};
export const lyricFont = (id) => (LYRIC_FONTS[id] ? id : 'robusta');
export const lyricStyle = (id) => (LYRIC_STYLES[id] ? id : 'padrao');

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
const setClass = (e, c) => { if (e.className !== c) e.className = c; };
/** Último item que já começou no tempo t (busca binária; -1 = nenhum). */
function lastStarted(list, t, key) {
  let lo = 0, hi = list.length - 1, r = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (list[m][key] <= t) { r = m; lo = m + 1; } else hi = m - 1; }
  return r;
}
/** Marca as palavras de uma linha: 's' já cantada, 'c' cantando agora. */
function mark(spans, words, t) {
  for (let j = 0; j < spans.length; j++) {
    const w = words[j];
    setClass(spans[j], t < w.start ? 'w' : t < w.start + Math.max(w.dur, 0.12) ? 'w c' : 'w s');
  }
}
/** Escreve as palavras com espaço de verdade entre elas (copiar e leitor de tela funcionam). */
function writeWords(box, words, after) {
  return words.map((w, j) => {
    if (j) box.append(' ');
    const s = el('span', 'w', w.w);
    s.style.setProperty('--wd', `${Math.max(0.12, w.dur).toFixed(2)}s`);
    after?.(s, j);
    box.append(s);
    return s;
  });
}
/** Diminui a letra até o bloco caber na altura. */
function shrink(box, size, maxH, maxW, min = 16) {
  for (let k = 0; k < 14; k++) {
    box.style.fontSize = `${size}px`;
    if ((box.scrollHeight <= maxH && box.scrollWidth <= maxW + 1) || size <= min) break;
    size *= 0.9;
  }
}

/** Coluna de linhas que sobe com a música. Padrão e Maré usam a mesma; o CSS dá a cara de cada um. */
function column({ stage, lines, H, scale, seek }, size, wave) {
  const col = el('div', 'col');
  stage.style.setProperty('--fs', `${size * scale}px`);
  const items = lines.map((l) => {
    const d = el('div', 'l' + (l.words ? '' : ' gap'));
    const spans = l.words ? writeWords(d, l.words) : [0, 1, 2].map(() => { const i = el('i'); d.append(i); return i; });
    d.onclick = () => seek?.(l.t);
    col.append(d);
    return { d, spans, l };
  });
  stage.append(col);
  const mid = items.map(({ d }) => d.offsetTop + d.offsetHeight / 2);
  const anchor = H * 0.4;
  let cur = -9, free = 0, timer = 0;
  const place = (jump) => {
    const i = Math.max(0, cur);
    items.forEach(({ d }, j) => {
      const n = Math.abs(j - i);
      d.style.transitionDelay = jump || !wave || n > 6 ? '0s' : `${Math.max(0, Math.min(6, j - i + 1)) * 0.035}s`;
      d.style.setProperty('--y', `${anchor - mid[i] - free}px`);
      d.style.setProperty('--d', Math.min(5, n));
      setClass(d, `l${items[j].l.words ? '' : ' gap'}${j === cur ? ' a' : j < cur ? ' p' : ''}${n > 7 && !free ? ' far' : ''}`);
    });
  };
  stage.onwheel = (e) => {
    const min = mid[0] - mid[Math.max(0, cur)], max = mid[mid.length - 1] - mid[Math.max(0, cur)];
    free = Math.max(min, Math.min(max, free + e.deltaY)) || 0.01;
    stage.classList.add('free');
    place(true);
    clearTimeout(timer);
    timer = setTimeout(() => { free = 0; stage.classList.remove('free'); place(); }, 3200);
  };
  return (t) => {
    const i = lastStarted(lines, t, 't');
    if (i !== cur) {
      if (items[cur]?.l.words) items[cur].spans.forEach((s) => setClass(s, 'w'));
      const jump = Math.abs(i - cur) > 2;
      cur = i;
      stage.classList.toggle('jump', jump);
      place(jump);
    }
    const it = items[i];
    if (!it) return;
    if (it.l.words) mark(it.spans, it.l.words, t);
    else {
      const p = (t - it.l.t) / Math.max(0.5, it.l.gapEnd - it.l.t);
      it.spans.forEach((s, n) => { s.style.opacity = (0.25 + 0.75 * Math.min(1, Math.max(0, p * 3.1 - n))).toFixed(2); });
    }
  };
}

const STYLES = {
  // -------------------------------------------------------------- 1. Padrão
  padrao: (o) => column(o, Math.max(15, Math.min(44, o.W * 0.05, o.H * 0.075)), false),

  // ---------------------------------------------------------------- 2. Maré
  mare: (o) => column(o, Math.max(15, Math.min(66, o.W * 0.066, o.H * 0.1)), true),

  // -------------------------------------------------------- 3. Palavra viva
  viva({ stage, sung, W, H, scale }) {
    let cur = -1, box = null, spans = [];
    const leave = () => { if (!box) return; const b = box; box = null; b.classList.add('bye'); setTimeout(() => b.remove(), 480); };
    return (t) => {
      let i = lastStarted(sung, t, 't');
      const l = sung[i];
      if (l && t > l.end + 1.4 && (sung[i + 1]?.t ?? 1e9) - t > 0.5) i = -1; // pausa longa: palco vazio
      if (i !== cur) {
        cur = i;
        leave();
        if (i >= 0) {
          box = el('div', 'line');
          spans = writeWords(box, l.words, (s, j) => { if (l.words[j].dur > 0.75) s.dataset.long = ''; });
          stage.append(box);
          shrink(box, Math.min(W * 0.105, H * 0.24, 150) * scale, H * 0.78, W * 0.92);
        }
      }
      if (box) mark(spans, sung[cur].words, t);
    };
  },
};

export function mountLyrics(stage, { lines, style, scale = 1, seek = null }) {
  const id = lyricStyle(style);
  const sung = lines.filter((l) => l.words?.length);
  let drawFn = null, last = 0;
  const build = () => {
    stage.replaceChildren();
    stage.onwheel = null;
    stage.removeAttribute('style');
    stage.className = `ly-stage ls-${id}`;
    const W = stage.clientWidth, H = stage.clientHeight;
    drawFn = null;
    if (!W || !H || !sung.length) return;
    drawFn = STYLES[id]({ stage, lines, sung, W, H, scale, seek });
    drawFn(last);
  };
  let rz = 0, size = '';
  const ro = new ResizeObserver(() => {
    const s = `${stage.clientWidth}x${stage.clientHeight}`;
    if (s === size) return;
    size = s;
    clearTimeout(rz);
    rz = setTimeout(build, drawFn ? 140 : 0);
  });
  build();
  size = `${stage.clientWidth}x${stage.clientHeight}`;
  ro.observe(stage);
  return {
    draw(t) { last = t; drawFn?.(t); },
    destroy() { ro.disconnect(); clearTimeout(rz); drawFn = null; stage.replaceChildren(); },
  };
}

/** Letra inventada para as prévias (Personalizar e Novidades). */
export function demoLines() {
  let t = 0.6;
  const lines = ['Deixa a janela aberta', 'que o mar quer entrar', 'traz o sal na conversa', 'e a noite devagar', 'cada onda que volta', 'sabe o teu lugar'].map((text) => {
    const l = { t, text, words: text.split(' ').map((w, j, all) => { const o = { w, start: t, dur: 0.2 + w.length * 0.06 + (j === all.length - 1 ? 0.5 : 0) }; t += o.dur; return o; }) };
    l.end = t; t += 0.3;
    return l;
  });
  return { lines, duration: t + 0.8 };
}
