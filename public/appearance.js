// Sonora — sistema de personalização visual.
// Guarda as escolhas no navegador do app (localStorage) e as aplica como
// atributos/variáveis CSS no <body>. A folha de estilos (style.css) reage a elas.

const KEY = 'ui-v2';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const save = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch {} };

export const DEFAULTS = {
  surface: 'liquid',     // liquid | frosted | opaque
  glass: 60,             // 0–100: força do desfoque do vidro
  grain: true,           // textura de granulado no modo fosco
  bg: 'cover',           // cover | gradient | image | solid | none
  bgColor: '#0f0f14',
  bgGradient: 'aurora',
  bgDim: 55,             // 0–90: escurece o fundo
  bgBlur: 70,            // 0–140 px: desfoca o fundo
  bgVersion: 0,
  accent: 'Vermelho',    // nome do tema, 'Personalizada' ou 'Cor da capa'
  accentCustom: '#fa2d48',
  round: 'media',        // reto | media | redondo
  density: 'normal',     // compacto | normal | confortavel
  cardSize: 170,         // 130–240 px
  sidebar: 'full',       // full | compact
  player: 'docked',      // docked | floating
  lyricsStyle: 'padrao', // padrao | mare | viva
  lyricsFont: 'robusta', // robusta | larga | reta | cartaz | leve
  lyricsAlign: 'esquerda', // esquerda | centro (Padrão e Maré)
  lyricsSize: 100,       // 70–150 %
  lyricsBlur: true,
  lyricsAuto: true,      // ajusta tamanho e sincronia da letra sozinho
  font: 'padrao',        // padrao | pesada | estreita | serifa | sistema
  textSize: 100,         // 85–125 %
  seekStyle: 'linha',    // linha | grossa | onda | pontos
  playStyle: 'branco',   // branco | cor | vidro
  npCover: 'quadrada',   // quadrada | redonda | disco
  playerSize: 84,        // px
  fpCover: 'normal',     // normal | disco
  fpBlur: 64,            // px
  fpLight: 60,           // %
  queueCover: true,
  cardStyle: 'solto',    // solto | cartao
  sideWidth: 300,        // px
  hidden: [],            // partes escondidas (ver PARTS)
  homeOrder: [],         // ordem do Início (ver HOME_PARTS)
  homeHidden: [],
  gradColors: '#3b82f6,#a855f7,#14b8a6', // as três cores do degradê da pessoa
  tint: 0,               // 0–60 %: cor de destaque misturada nos painéis
  panelDark: 0,          // 0–80 %: escurece os painéis
  roundPx: 12,           // 0–28 px, com round = 'livre'
  fontName: '',          // fonte instalada no PC, com font = 'minha'
  rowStyle: 'lisa',      // lisa | zebra | risco
  hover: 'padrao',       // padrao | zoom | nada
  sidePos: 'esquerda',   // esquerda | direita
  seekPos: 'meio',       // meio | topo
  lyricsColor: 'branca', // branca | capa | destaque
  lyricsGap: 100,        // 60–200 %
  lyricsCase: 'normal',  // normal | maiuscula
  greet: '',             // frase no topo do Início
  autoTheme: { on: false, day: '', night: '', from: 7, to: 18 },
  css: '',               // CSS da própria pessoa
  savedThemes: [],
  lib: {},               // pastas, fixadas, "manter baixada" e tema por playlist
  reduceMotion: false,
  reduceBlur: false,
  startPage: 'home',
  homeChips: true,
  homeTiles: true,
  hideRecents: false,
  autoplay: true,
  autoPerf: true,
  pulse: false,          // fundo que pulsa com o grave da música
  pulseAmt: 50,          // 10–100 %
  notifyTrack: false,   // avisa no Windows quando a música muda (janela própria)        // sugere o modo leve se o app engasgar
};

export const ui = { ...DEFAULTS, ...load() };
// quem tinha desligado estes itens na versão anterior continua com eles desligados
if (ui.homeTiles === false && !ui.homeHidden.includes('atalhos')) ui.homeHidden = [...ui.homeHidden, 'atalhos'];
if (ui.hideRecents && !ui.homeHidden.includes('recentes')) ui.homeHidden = [...ui.homeHidden, 'recentes'];
ui.homeTiles = true; ui.hideRecents = false;
// 5.6: o estilo Padrão voltou e é o de fábrica. Quem escolheu Palavra viva fica com ela
if (!ui.lyricsV) { if (ui.lyricsStyle !== 'viva') ui.lyricsStyle = 'padrao'; ui.lyricsV = 1; save(ui); }

/** Nome de fonte sem nada que possa escapar do CSS. */
export const cleanFont = (n) => String(n || '').replace(/[^\p{L}\d ._-]/gu, '').trim().slice(0, 39);
/** O degradê com as três cores da pessoa. */
export const myGradient = (c) => { const [a, b, d] = (/^#[\da-f]{6}(,#[\da-f]{6}){2}$/i.test(c) ? c : DEFAULTS.gradColors).split(','); return `radial-gradient(65% 60% at 12% 5%, ${a}cc, transparent 70%), radial-gradient(60% 60% at 90% 25%, ${b}cc, transparent 70%), radial-gradient(75% 60% at 50% 108%, ${d}cc, transparent 70%), #0a0a10`; };
export const gradientOf = (v) => (v.bgGradient === 'meu' ? myGradient(v.gradColors) : (GRADIENTS[v.bgGradient] || GRADIENTS.aurora)[1]);

/** O que um tema muda. O resto (playlists, partes escondidas, letra) é da pessoa e não troca junto. */
export const THEME_KEYS = ['surface', 'glass', 'grain', 'bg', 'bgColor', 'bgGradient', 'bgDim', 'bgBlur', 'accent', 'accentCustom', 'round', 'font', 'pulse', 'pulseAmt', 'reduceBlur', 'reduceMotion', 'seekStyle', 'playStyle', 'npCover', 'cardStyle', 'gradColors', 'tint', 'panelDark', 'roundPx', 'fontName', 'rowStyle', 'hover', 'seekPos'];
/** Só deixa passar chaves conhecidas e do tipo certo (um tema pode vir de outra pessoa). */
export function cleanTheme(p) {
  const out = {};
  for (const k of THEME_KEYS) if (typeof p?.[k] === typeof DEFAULTS[k] && String(p[k]).length < 40) out[k] = p[k];
  for (const k of ['bgColor', 'accentCustom']) if (out[k] && !/^#[\da-f]{6}$/i.test(out[k])) delete out[k];
  if (out.gradColors && !/^#[\da-f]{6}(,#[\da-f]{6}){2}$/i.test(out.gradColors)) delete out.gradColors;
  if (out.fontName) out.fontName = cleanFont(out.fontName);
  if (out.bg === 'image') delete out.bg; // a imagem fica no PC de quem criou
  return out;
}
export function applyTheme(patch) {
  const p = {};
  for (const k of THEME_KEYS) p[k] = patch[k] ?? DEFAULTS[k];
  setUI(p);
}

/** Partes que dá para esconder: [chave, grupo, nome, seletor]. */
export const PARTS = [
  ['explorar', 'Menu', 'Explorar', '.nav-panel [data-nav=search]'], ['comunidade', 'Menu', 'Comunidade', '.nav-panel [data-nav=comunidade]'], ['junto', 'Menu', 'Ouvir junto', '.nav-panel [data-nav=junto]'],
  ['radios', 'Menu', 'Rádios', '.nav-panel [data-nav=radios]'], ['replay', 'Menu', 'Replay', '.nav-panel [data-nav=stats]'], ['novidades', 'Menu', 'Novidades', '.nav-panel [data-nav=novidades]'],
  ['setas', 'Menu', 'Setas de voltar e avançar', '.tb-left > *'],
  ['qualidade', 'Player', 'Qualidade do áudio', '#quality, #fp-quality'], ['timer', 'Player', 'Timer para dormir', '#btn-sleep'], ['eq', 'Player', 'Equalizador', '#btn-fx'],
  ['mini', 'Player', 'Mini player', '#btn-pip'], ['letra', 'Player', 'Botão da letra', '#btn-lyrics'], ['fila', 'Player', 'Botão da fila', '#btn-queue'],
  ['cheia', 'Player', 'Botão de tela cheia', '#btn-full'], ['volume', 'Player', 'Volume', '#mute, #volume'], ['embaralhar', 'Player', 'Embaralhar', '#shuffle'], ['repetir', 'Player', 'Repetir', '#repeat'],
  ['ctrlk', 'Menu', 'Botão Ctrl K na busca', '#cmd-open'], ['beta', 'Menu', 'Selo Beta', '.beta-badge'], ['filtros', 'Menu', 'Filtros da biblioteca', '.lib-chips'],
  ['album', 'Listas', 'Nome do álbum', '.track .t-album, .track-head span:nth-child(4)'], ['duracao', 'Listas', 'Duração', '.track .t-dur, .track-head span:nth-child(5)'],
  ['capas', 'Listas', 'Capa de cada música', '.track img'], ['numero', 'Listas', 'Número da faixa', '.track .t-n'],
];
export const HOME_PARTS = [['atalhos', 'Atalhos'], ['paravoce', 'Mixes do seu histórico'], ['recentes', 'Tocadas recentemente'], ['mixes', 'Mixes para você'], ['feed', 'Recomendações do YouTube Music'], ['radios', 'Rádios']];
export function homeOrder() {
  const all = HOME_PARTS.map((x) => x[0]);
  const o = ui.homeOrder.filter((k) => all.includes(k));
  // parte nova entra logo depois da que vem antes dela na ordem de fábrica
  for (const k of all) if (!o.includes(k)) o.splice(o.indexOf(all[all.indexOf(k) - 1]) + 1, 0, k);
  return o;
}
/** Tema temporário (o da playlist aberta): aparece por cima, sem mudar as escolhas da pessoa. */
let overlay = null;
export function setOverlay(patch) {
  if (JSON.stringify(patch) === JSON.stringify(overlay)) return;
  overlay = patch;
  applyUI();
}
export const shown = () => (overlay ? { ...ui, ...overlay } : ui);

export const THEMES = {
  Vermelho: '#fa2d48', Rosa: '#ff2d87', Roxo: '#a855f7', Azul: '#0a84ff',
  Ciano: '#14c8d8', Verde: '#30d158', Laranja: '#ff9f0a', Dourado: '#d4a72c', Prata: '#c3c8d1',
  Coral: '#ff6b5e', Lima: '#a3d936', Menta: '#3ddbb0', Índigo: '#6366f1', Vinho: '#b3264a', Areia: '#cdb38b',
};

export const GRADIENTS = {
  aurora: ['Aurora', 'radial-gradient(60% 55% at 15% 10%, #3b82f6cc, transparent 70%), radial-gradient(50% 50% at 85% 15%, #a855f7cc, transparent 70%), radial-gradient(70% 60% at 50% 105%, #14b8a6cc, transparent 70%), #0a0a12'],
  sunset: ['Pôr do sol', 'radial-gradient(70% 60% at 80% 0%, #ff7a18dd, transparent 70%), radial-gradient(60% 60% at 10% 30%, #ff2d87cc, transparent 70%), radial-gradient(70% 60% at 60% 110%, #7c3aedcc, transparent 70%), #0d0810'],
  ocean: ['Oceano', 'radial-gradient(70% 60% at 20% 0%, #0ea5e9cc, transparent 70%), radial-gradient(60% 60% at 90% 40%, #1d4ed8cc, transparent 70%), radial-gradient(70% 60% at 40% 110%, #06b6d4aa, transparent 70%), #050b14'],
  forest: ['Floresta', 'radial-gradient(70% 60% at 15% 5%, #22c55ecc, transparent 70%), radial-gradient(60% 60% at 90% 30%, #15803dcc, transparent 70%), radial-gradient(70% 60% at 50% 110%, #84cc16aa, transparent 70%), #050c08'],
  neon: ['Neon', 'radial-gradient(60% 60% at 10% 10%, #f0abfccc, transparent 65%), radial-gradient(60% 60% at 90% 20%, #22d3eecc, transparent 65%), radial-gradient(70% 60% at 50% 110%, #a3e635aa, transparent 65%), #08060f'],
  rose: ['Rosé', 'radial-gradient(70% 60% at 20% 0%, #fb7185cc, transparent 70%), radial-gradient(60% 60% at 90% 30%, #f9a8d4aa, transparent 70%), radial-gradient(70% 60% at 50% 110%, #c084fcaa, transparent 70%), #12080d'],
  graphite: ['Grafite', 'radial-gradient(70% 60% at 20% 0%, #52525b99, transparent 70%), radial-gradient(60% 60% at 90% 40%, #3f3f46aa, transparent 70%), #09090b'],
  ember: ['Brasa', 'radial-gradient(70% 60% at 10% 0%, #ef4444cc, transparent 70%), radial-gradient(60% 60% at 95% 35%, #f59e0bbb, transparent 70%), radial-gradient(70% 60% at 50% 110%, #7f1d1daa, transparent 70%), #0e0707'],
};

export const SOLIDS = ['#0f0f14', '#000000', '#111827', '#1a1033', '#0b1d1a', '#1f1410', '#1b1b1f', '#14213d'];

function hexToHsl(hex) {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex) || [0, 'fa', '2d', '48'];
  let [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x, 16) / 255);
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

/** Define a cor de destaque a partir de uma matiz/saturação (usado também pela "cor da capa"). */
export function setAccentHSL(h, s, l = 55) {
  const r = document.documentElement.style;
  r.setProperty('--on-accent', l > 64 ? '#17181c' : '#fff'); // texto em cima da cor: escuro na prata
  r.setProperty('--accent', `hsl(${h} ${s}% ${l}%)`);
  r.setProperty('--accent-grad', `linear-gradient(180deg, hsl(${h} ${s}% ${Math.min(l + 8, 92)}%), hsl(${h} ${s}% ${Math.max(l - 6, 25)}%))`);
  r.setProperty('--accent-soft', `hsl(${h} ${s}% ${l}% / .16)`);
}
export function setAccentHex(hex) {
  const [h, s, l] = hexToHsl(hex);
  if (s < 16) return setAccentHSL(h, s, Math.min(Math.max(l, 50), 84)); // prata e cinza ficam sem cor de verdade
  setAccentHSL(h, Math.max(s, 40), Math.min(Math.max(l, 42), 62));
}

export function applyAccent() {
  const v = shown();
  if (v.accent === 'Cor da capa') return; // o player cuida disso a cada música
  setAccentHex(v.accent === 'Personalizada' ? v.accentCustom : THEMES[v.accent] || THEMES.Vermelho);
}

const styleTag = (id) => document.getElementById(id) || document.head.appendChild(Object.assign(document.createElement('style'), { id }));
export function applyUI() {
  const v = shown();
  const b = document.body;
  const r = document.documentElement.style;
  Object.assign(b.dataset, { surface: v.surface, bg: v.bg, round: v.round, density: v.density, sidebar: v.sidebar, player: v.player, lyalign: v.lyricsAlign, lyfont: v.lyricsFont, seek: v.seekStyle, play: v.playStyle, npcover: v.npCover, fpcover: v.fpCover, cards: v.cardStyle, font: v.font, rows: v.rowStyle, hover: v.hover, side: v.sidePos, seekpos: v.seekPos, lycolor: v.lyricsColor, lycase: v.lyricsCase });
  b.classList.toggle('grain', !!v.grain);
  b.classList.toggle('font-legacy', v.font === 'pesada');
  b.classList.toggle('font-system', v.font === 'sistema');
  b.classList.toggle('reduce-motion', !!v.reduceMotion);
  b.classList.toggle('reduce-blur', !!v.reduceBlur);
  b.classList.toggle('lyrics-sharp', !v.lyricsBlur);
  b.classList.toggle('queue-cover', !!v.queueCover);
  r.setProperty('--glass-blur', `${Math.round(4 + v.glass * 0.52)}px`);
  r.setProperty('--bg-dim', String(v.bgDim / 100));
  r.setProperty('--bg-blur', `${v.bgBlur}px`);
  r.setProperty('--bg-color', v.bgColor);
  r.setProperty('--bg-grad', gradientOf(v));
  r.setProperty('--tint', `${v.tint}%`);
  r.setProperty('--panel-dark', String(v.panelDark / 100));
  r.setProperty('--ly-gap', String(v.lyricsGap / 100));
  for (const [k, n] of [['--r', v.roundPx], ['--r-lg', Math.round(v.roundPx * 1.6)]]) v.round === 'livre' ? b.style.setProperty(k, `${n}px`) : b.style.removeProperty(k);
  const mine = v.font === 'minha' && cleanFont(v.fontName);
  mine ? b.style.setProperty('--font', `"${mine}", "Segoe UI", sans-serif`) : b.style.removeProperty('--font');
  // Só pede a imagem ao servidor quando ela é o fundo escolhido (evita erro 404 à toa).
  r.setProperty('--bg-img', v.bg === 'image' ? `url("${v.bgBlur < 8 ? '/api/background?v=' + v.bgVersion : `/api/blur?w=640&s=1&b=${(v.bgBlur * .06).toFixed(1)}&u=${encodeURIComponent('/api/background?v=' + v.bgVersion)}`}")` : 'none');
  // O vidro dos painéis é uma cópia mais borrada do fundo, pronta do Rust. Borrar ao vivo derrubava os quadros.
  r.setProperty('--bg-soft', v.bg === 'image' ? `url("/api/blur?w=160&s=1.05&b=${(Math.hypot(v.bgBlur * .18, 4 + v.glass * .52) / 12).toFixed(1)}&u=${encodeURIComponent('/api/background?v=' + v.bgVersion)}")` : 'none');
  r.setProperty('--card-w', `${v.cardSize}px`);
  r.setProperty('--lyrics-scale', String(v.lyricsSize / 100));
  r.setProperty('--fp-blur', `${v.fpBlur}px`);
  r.setProperty('--fp-light', String(v.fpLight / 100));
  r.setProperty('--side-full', `${v.sideWidth}px`);
  b.style.setProperty('--player-h', `${v.playerSize}px`);
  b.style.zoom = v.textSize === 100 ? '' : String(v.textSize / 100);
  r.setProperty('--z', String(v.textSize / 100));
  const off = PARTS.filter((p) => v.hidden.includes(p[0])).map((p) => p[3]);
  const home = homeOrder().map((k, i) => `.home [data-home="${k}"]{order:${i + 1}}`).join('');
  const homeOff = v.homeHidden.map((k) => `.home [data-home="${k}"]`).filter((x) => /^[\w .[\]="-]+$/.test(x));
  styleTag('ui-parts').textContent = home + (off.length + homeOff.length ? `${[...off, ...homeOff].join(',')}{display:none!important}` : '');
  const own = styleTag('ui-css');
  if (own.textContent !== v.css) own.textContent = v.css;
  applyAccent();
}
// saída de emergência: se o CSS próprio esconder a tela, este atalho desliga
addEventListener('keydown', (e) => { if (e.ctrlKey && e.shiftKey && (e.code === 'Digit0' || e.code === 'Numpad0')) { e.preventDefault(); setUI({ css: '' }); } });

const listeners = [];
/** Avisa quando qualquer opção de aparência muda (usado para guardar na conta local). */
export const onUI = (fn) => listeners.push(fn);
/** Verdadeiro se já havia escolhas salvas neste navegador antes de abrir o app. */
export const hadSavedUI = (() => { try { return !!localStorage.getItem(KEY); } catch { return false; } })();

// ---------- desfazer: guarda como o app estava antes de cada mudança de visual ----------
const NOT_LOOK = new Set(['savedThemes', 'lib', 'autoplay', 'lyricsV', 'autoTheme', 'bgVersion']);
const past = [];
let lastKey = '', lastAt = 0;
function remember(patch) {
  const keys = Object.keys(patch).filter((k) => k in DEFAULTS && !NOT_LOOK.has(k) && JSON.stringify(patch[k]) !== JSON.stringify(ui[k]));
  if (!keys.length) return;
  const key = keys.join(), now = Date.now();
  // arrastar um controle conta como uma mudança só
  if (key !== lastKey || now - lastAt > 900) { past.push(Object.fromEntries(keys.map((k) => [k, ui[k]]))); if (past.length > 40) past.shift(); }
  lastKey = key; lastAt = now;
}
export const canUndo = () => past.length > 0;
export function undoUI() {
  const p = past.pop();
  if (!p) return false;
  lastKey = '';
  Object.assign(ui, p); save(ui); applyUI(); listeners.forEach((fn) => fn(ui));
  return true;
}

export function setUI(patch) {
  remember(patch);
  Object.assign(ui, patch);
  save(ui);
  applyUI();
  listeners.forEach((fn) => fn(ui));
}

/** Volta a aparência ao original. O que é da pessoa (temas salvos, pastas, playlists) fica. */
export function resetUI() {
  remember(DEFAULTS);
  const keep = { lib: ui.lib, savedThemes: ui.savedThemes };
  for (const k of Object.keys(ui)) delete ui[k];
  Object.assign(ui, DEFAULTS, keep);
  save(ui);
  applyUI();
  listeners.forEach((fn) => fn(ui));
}

applyUI();

// economia: pausa animações quando a janela está escondida/minimizada
// pausa animações quando a janela está escondida OU sem foco (modo jogo)
const markIdle = () => document.body.classList.toggle('idle', document.hidden || (window.__cfg?.gameMode !== false && !document.hasFocus()));
document.addEventListener('visibilitychange', markIdle);
window.addEventListener('blur', markIdle);
window.addEventListener('focus', markIdle);
