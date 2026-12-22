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
  lyricsSize: 100,       // 70–150 %
  lyricsBlur: true,
  lyricsAuto: true,      // ajusta tamanho e sincronia da letra sozinho
  font: 'padrao',        // padrao | pesada | sistema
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

export const THEMES = {
  Vermelho: '#fa2d48', Rosa: '#ff2d87', Roxo: '#a855f7', Azul: '#0a84ff',
  Ciano: '#14c8d8', Verde: '#30d158', Laranja: '#ff9f0a', Dourado: '#d4a72c',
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
  r.setProperty('--accent', `hsl(${h} ${s}% ${l}%)`);
  r.setProperty('--accent-grad', `linear-gradient(180deg, hsl(${h} ${s}% ${Math.min(l + 8, 80)}%), hsl(${h} ${s}% ${Math.max(l - 6, 25)}%))`);
  r.setProperty('--accent-soft', `hsl(${h} ${s}% ${l}% / .16)`);
}
export function setAccentHex(hex) {
  const [h, s, l] = hexToHsl(hex);
  setAccentHSL(h, Math.max(s, 40), Math.min(Math.max(l, 42), 62));
}

export function applyAccent() {
  if (ui.accent === 'Cor da capa') return; // o player cuida disso a cada música
  setAccentHex(ui.accent === 'Personalizada' ? ui.accentCustom : THEMES[ui.accent] || THEMES.Vermelho);
}

export function applyUI() {
  const b = document.body;
  const r = document.documentElement.style;
  b.dataset.surface = ui.surface;
  b.dataset.bg = ui.bg;
  b.dataset.round = ui.round;
  b.dataset.density = ui.density;
  b.dataset.sidebar = ui.sidebar;
  b.dataset.player = ui.player;
  b.classList.toggle('grain', !!ui.grain);
  b.classList.toggle('font-legacy', ui.font === 'pesada');
  b.classList.toggle('font-system', ui.font === 'sistema');
  b.classList.toggle('reduce-motion', !!ui.reduceMotion);
  b.classList.toggle('reduce-blur', !!ui.reduceBlur);
  b.classList.toggle('lyrics-sharp', !ui.lyricsBlur);
  r.setProperty('--glass-blur', `${Math.round(4 + ui.glass * 0.52)}px`);
  r.setProperty('--bg-dim', String(ui.bgDim / 100));
  r.setProperty('--bg-blur', `${ui.bgBlur}px`);
  r.setProperty('--bg-color', ui.bgColor);
  r.setProperty('--bg-grad', (GRADIENTS[ui.bgGradient] || GRADIENTS.aurora)[1]);
  // Só pede a imagem ao servidor quando ela é o fundo escolhido (evita erro 404 à toa).
  r.setProperty('--bg-img', ui.bg === 'image' ? `url("/api/background?v=${ui.bgVersion}")` : 'none');
  r.setProperty('--card-w', `${ui.cardSize}px`);
  r.setProperty('--lyrics-scale', String(ui.lyricsSize / 100));
  applyAccent();
}

const listeners = [];
/** Avisa quando qualquer opção de aparência muda (usado para guardar na conta local). */
export const onUI = (fn) => listeners.push(fn);
/** Verdadeiro se já havia escolhas salvas neste navegador antes de abrir o app. */
export const hadSavedUI = (() => { try { return !!localStorage.getItem(KEY); } catch { return false; } })();

export function setUI(patch) {
  Object.assign(ui, patch);
  save(ui);
  applyUI();
  listeners.forEach((fn) => fn(ui));
}

export function resetUI() {
  for (const k of Object.keys(ui)) delete ui[k];
  Object.assign(ui, DEFAULTS);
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
