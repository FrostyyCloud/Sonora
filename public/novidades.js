// Sonora — aba Novidades: o que mudou em cada versão, com botão para experimentar.
import { LYRIC_STYLES } from './lyric-styles.js';

const VERSION = '5.6';
const NEW = [
  ['Letra mais forte', 'O estilo Padrão voltou e é o de fábrica, junto de Maré e Palavra viva. A fonte agora é bem mais robusta, e dá para trocar entre cinco.', 'Escolher a letra', '#/personalizar?t=letra'],
  ['Letra no tempo certo', 'O Sonora agora ouve a música no seu PC, acha onde a voz começa e acerta a letra sozinho. Acontece na primeira vez de cada música.', '', ''],
  ['Playlists sem internet', 'As playlists da sua conta ficam guardadas no PC. Sem internet elas abrem do mesmo jeito e tocam as músicas baixadas.', 'Abrir as playlists', '#/library'],
  ['Player do YouTube como plano B', 'Quando o YouTube não manda o som para o app, a música toca pelo player oficial dele, dentro do Sonora.', '', ''],
  ['Cor prata', 'Nova cor de destaque para botões, ícones e barras do app inteiro.', 'Escolher a cor', '#/personalizar?t=cores'],
  ['Letra por palavra', 'Quando a fonte traz o tempo de cada palavra, ela acende na hora em que é cantada. Quando não traz, a tela avisa que o tempo é estimado.', 'Ver os estilos', '#/personalizar?t=letra'],
  ['Página Personalizar', 'Temas, cores, letra, barra do player, formas, ordem do Início e o que aparece na tela. Dá para salvar seus temas e mandar para alguém.', 'Personalizar', '#/personalizar'],
  ['Busca de playlists muito maior', 'Agora aparecem as playlists da comunidade, as do YouTube e as do Spotify, com botão para mostrar mais.', 'Buscar playlists', '#/search?q=pagode&type=playlist'],
  ['Som mais limpo', 'O Sonora escolhe o melhor arquivo de cada música e, com o equalizador desligado, não mexe em nada. Com YouTube Premium, toca em 256 kbps.', '', ''],
  ['Contas mais fáceis', 'Entre no YouTube Music por uma janela de login e conecte seu perfil do Spotify colando o link.', 'Conectar', '#/settings?c=conta'],
  ['Atualiza sozinho', 'O Sonora baixa a versão nova por trás e instala quando você fecha ou abre o app.', 'Ver atualizações', '#/settings?c=atualizacoes'],
  ['Bem mais leve', 'Rolar e mexer ficou muito mais liso, também com jogo aberto. As capas borradas agora saem prontas do Rust.', '', ''],
  ['Trazer playlist do Spotify pelo link', 'Cole o link de uma playlist pública. Não precisa de conta nem de Premium.', 'Abrir as playlists', '#/library'],
  ['Playlists com pasta e ordem', 'Pastas, fixar no topo, procurar, ordenar, tirar repetidas e um tema para cada playlist. Clique com o botão direito em uma playlist ao lado.', 'Abrir as playlists', '#/library'],
  ['Manter baixada', 'Ligue em uma playlist e as músicas novas dela baixam sozinhas. A tela Baixadas mostra o espaço usado e o que sumiu do PC.', 'Ver as baixadas', '#/downloads'],
  ['Tela cheia nova', 'A capa vira o cenário, a letra fica grande e os botões ficam mais fáceis de achar.', '', ''],
];
const FIXES = ['5.6.1: a barra do player não quebra mais com um círculo branco gigante enquanto a música carrega', '5.6.1: playlists da conta ficam guardadas mesmo com o login vencido, com aviso para entrar de novo', '5.6.1: a atualização não roda mais duas vezes ao mesmo tempo', 'Página de cantor que às vezes dava erro', 'Mixes do YouTube que não abriam', 'Barra do player que ficava quebrada quando a janela perdia o foco', 'Acerto de tempo feito em uma letra não passa mais para a letra de outra fonte', 'Botão “Bater o tempo” para acertar a letra de uma música apertando no ritmo', 'Aviso claro quando o YouTube recusa tocar, em vez de pular a fila inteira', 'Músicas baixadas que sumiram da pasta continuam na lista, para baixar de novo'];
const OLD = [
  ['5.0', ['Sonora reescrito em Rust: abre bem mais rápido e usa menos memória', 'Entrar com o Google e ver as playlists da conta', 'Criar, ocultar e mudar playlists do YouTube Music', 'Funciona sem internet com as músicas baixadas']],
  ['4.16', ['Rádios e rádio personalizada', 'Playlists inteligentes', 'Importar arquivos do Spotify e compartilhar por código', 'Temas prontos e fundo que pulsa', 'Várias contas no mesmo PC']],
];

export function initNovidades({ routes, view, esc, store, lyricDemo, $ }) {
  const dot = $('#new-dot');
  dot.hidden = store.get('seenNews', '') === VERSION;
  routes.novidades = async () => {
    store.set('seenNews', VERSION);
    dot.hidden = true;
    const names = Object.keys(LYRIC_STYLES);
    view.innerHTML = `<div class="news"><h1 class="page-title">Novidades</h1><p class="muted">Sonora ${VERSION}, dezembro de 2026</p>
      <section class="news-hero"><div class="ly-stage" id="news-demo"></div></section>
      <div class="chips news-chips">${names.map((k, i) => `<button class="chip ${i ? '' : 'active'}" data-nl="${k}">${LYRIC_STYLES[k][0]}</button>`).join('')}</div>
      <div class="news-list">${NEW.map(([t, d, b, h]) => `<article><h2>${esc(t)}</h2><p>${esc(d)}</p>${b ? `<a class="btn" href="${h}">${esc(b)}</a>` : ''}</article>`).join('')}</div>
      <h2>Também mudou</h2><ul class="news-fix">${FIXES.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      <h2>Versões anteriores</h2>${OLD.map(([v, l]) => `<details><summary>Sonora ${v}</summary><ul class="news-fix">${l.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>`).join('')}</div>`;
    let stop = lyricDemo($('#news-demo'), names[0]);
    view.querySelectorAll('[data-nl]').forEach((b) => b.onclick = () => {
      stop();
      view.querySelectorAll('[data-nl]').forEach((x) => x.classList.toggle('active', x === b));
      stop = lyricDemo($('#news-demo'), b.dataset.nl);
    });
  };
}
