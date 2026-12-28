// Sonora — aba Novidades: o que mudou em cada versão, com botão para experimentar.
import { LYRIC_STYLES } from './lyric-styles.js';

const VERSION = '5.10';
const NEW = [
  ['Ouvir junto', 'Crie uma sala e mande o convite: seus amigos ouvem a mesma música que você, no mesmo segundo. Seu PC segura a ligação, e nada passa por outro servidor.', 'Criar uma sala', '#/junto'],
  ['O som vem pela sua conta', 'Música inteira, sem anúncio e sem vídeo do YouTube na tela. Entre na sua conta uma vez, e o Sonora busca o som por ela. O Sonora não é um app oficial: o YouTube pode limitar por um tempo uma conta usada assim. Se preferir, use uma conta só para a música.', 'Entrar na conta', '#/settings?c=conta'],
  ['Entre uma vez só', 'O login fica salvo no PC assim que você entra, cifrado pelo Windows. Se o YouTube encerrar ele, o Sonora entra de novo sozinho, sem mostrar nada. Se o Google pedir a senha, ele avisa. Desconectar apaga tudo.', 'Ver a conta', '#/settings?c=conta'],
  ['O som chega antes', 'A busca agora começa antes do clique: a música sob o mouse, a próxima da fila e as que estão na tela. Com sorte, ela toca na hora. Quando não dá para adivinhar, uma barra mostra quanto falta.', '', ''],
  ['Sem silêncio entre as músicas', 'As duas próximas da fila já ficam prontas no PC, e a troca é na hora. Escolheu outra? A de agora toca até a nova chegar. Se o som parar no meio, ele continua do mesmo segundo.', '', ''],
  ['Mixes do seu histórico', 'O Início agora monta listas com o que você já ouviu: a da hora do dia, as que você mais repetiu, as que você largou, descobertas e favoritas esquecidas. Funciona sem internet.', 'Ver no Início', '#/home'],
  ['Muito mais para personalizar', 'Seu próprio degradê, tom de cor nos painéis, cor tirada da sua imagem, qualquer fonte do PC, menu na direita, barra de tempo no topo, cor da letra, tema de dia e de noite, 6 temas novos e visual surpresa. Errou? Desfazer.', 'Personalizar', '#/personalizar'],
  ['Caixa de comandos', 'Aperte Ctrl + K em qualquer tela. Digite uma música, uma playlist, uma tela ou uma ação e aperte Enter.', '', ''],
  ['Repetir um trecho', 'Aperte L no começo do trecho e L de novo no fim: ele repete até você apertar L outra vez. Também está no painel do equalizador.', '', ''],
  ['Replay maior', 'Calendário de 6 meses, dia da semana, comparação com o período anterior e os cantores novos para você. Dá para salvar tudo como imagem.', 'Abrir o Replay', '#/stats?days=30'],
  ['Busca melhor', 'As músicas agora aparecem com o cantor e a duração, e o melhor resultado vem em destaque.', '', ''],
  ['Aleatório da lista inteira', 'Ligue o aleatório e todas as músicas da playlist entram, também as que vêm antes da que você escolheu. O que tocou há pouco vai mais para o fim, e o mesmo cantor não toca duas vezes seguidas quando dá para evitar. Desligue e a ordem da playlist volta.', '', ''],
  ['Muito mais leve', 'Com imagem de fundo e fundo que pulsa, a tela travava. Agora o vidro sai pronto do Rust. Atrás de um jogo, o Sonora quase não desenha.', '', ''],
  ['Músicas guardadas', 'A música que toca inteira fica guardada no PC e toca de novo na hora, mesmo sem internet. Um ponto colorido na lista mostra quais são. Você escolhe o espaço máximo.', 'Ver o espaço usado', '#/settings?c=downloads'],
  ['Letra mais forte', 'O estilo Padrão voltou e é o de fábrica, junto de Maré e Palavra viva. A fonte agora é bem mais robusta, e dá para trocar entre cinco.', 'Escolher a letra', '#/personalizar?t=letra'],
  ['Letra no tempo certo', 'O Sonora agora ouve a música no seu PC, acha onde a voz começa e acerta a letra sozinho. Acontece na primeira vez de cada música.', '', ''],
  ['Playlists sem internet', 'As playlists da sua conta ficam guardadas no PC. Sem internet elas abrem do mesmo jeito e tocam as músicas baixadas.', 'Abrir as playlists', '#/library'],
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
const FIXES = ['5.7.1: o som voltou à ordem das versões 4 e 5.0. Quando o YouTube recusa, a música ainda toca o começo, perto de 1 minuto', '5.7: o Sonora pede menos coisas ao YouTube, para ser recusado menos vezes', '5.7: downloads agora vão um de cada vez, com uma pausa entre eles', '5.7: o ajuste de volume de uma música não passa mais para a seguinte', '5.7: o botão de tocar volta a funcionar depois de uma falha', '5.6.1: a barra do player não quebra mais com um círculo branco gigante enquanto a música carrega', '5.6.1: playlists da conta ficam guardadas mesmo com o login vencido, com aviso para entrar de novo', '5.6.1: a atualização não roda mais duas vezes ao mesmo tempo', 'Página de cantor que às vezes dava erro', 'Mixes do YouTube que não abriam', 'Barra do player que ficava quebrada quando a janela perdia o foco', 'Acerto de tempo feito em uma letra não passa mais para a letra de outra fonte', 'Botão “Bater o tempo” para acertar a letra de uma música apertando no ritmo', 'Aviso claro quando o YouTube recusa tocar, em vez de pular a fila inteira', 'Músicas baixadas que sumiram da pasta continuam na lista, para baixar de novo'];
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
