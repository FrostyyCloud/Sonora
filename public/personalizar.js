// Sonora — página Personalizar: temas, cores, letra, player, partes da tela, Início e avançado.
import { ui, setUI, onUI, undoUI, canUndo, gradientOf, myGradient, cleanFont, THEMES, GRADIENTS, SOLIDS, DEFAULTS, THEME_KEYS, PARTS, HOME_PARTS, homeOrder, applyTheme, cleanTheme } from './appearance.js';
import { LYRIC_STYLES, LYRIC_FONTS, lyricStyle, lyricFont, mountLyrics, demoLines } from './lyric-styles.js';

export const TABS = [
  ['temas', 'Temas', 'palette'], ['cores', 'Cores e fundo', 'image'], ['letra', 'Letra', 'lyrics'], ['player', 'Player', 'play2'],
  ['formas', 'Formas e texto', 'sliders'], ['partes', 'Mostrar e esconder', 'check'], ['inicio', 'Início', 'home'], ['avancado', 'Avançado', 'gear'],
];

export function initPersonalizar({ $, esc, ICON, toast, sw, sl, seg, row, presets, player, applyArtworkColors }) {
  let stopDemo = null;

  // ---------------------------------------------------------------- telas
  const saved = () => ui.savedThemes || [];
  const themeCard = (id, name, desc, preview, extra = '') => `<div class="theme-wrap"><button class="theme-card" data-pt="${esc(id)}"><span class="th-pv" style="background:${preview}"></span><b>${esc(name)}</b><span>${esc(desc)}</span></button>${extra}</div>`;
  const previewOf = (p) => {
    const a = p.accent === 'Personalizada' ? p.accentCustom : THEMES[p.accent] || '#8b5cf6';
    return p.bg === 'gradient' ? gradientOf(p) : `linear-gradient(135deg, ${a}, ${p.bg === 'solid' ? p.bgColor : '#0f0b10'})`;
  };

  const allThemes = () => [...saved().map((t) => ['meu:' + t.name, t.name + ' (seu)', t]), ...presets.map((t) => [t.id, t.name, t])];
  const themeOptions = (cur) => '<option value="">Escolher tema</option>' + allThemes().map(([id, n]) => `<option value="${esc(id)}" ${id === cur ? 'selected' : ''}>${esc(n)}</option>`).join('');
  const useTheme = (t) => { applyTheme(t.patch); if (ui.accent === 'Cor da capa') applyArtworkColors(player.current); };

  const pages = {
    temas: () => `
      <div class="setting pz-top"><div class="sw-text"><h3>Não sabe o que escolher?</h3><p>O Sonora sorteia cores, fundo e formas que combinam. Não gostou, é só desfazer.</p></div><button class="btn primary" id="pz-luck">${ICON.spark} Visual surpresa</button></div>
      <div class="setting"><h3>Seus temas</h3><p>Deixe o app do seu jeito, dê um nome e volte para ele quando quiser. O arquivo serve para mandar a um amigo.</p>
        <div class="inline"><input type="text" id="th-name" maxlength="40" placeholder="Nome do tema" aria-label="Nome do tema" style="flex:1;min-width:180px"><button class="btn primary" id="th-save">Salvar o visual atual</button><button class="btn" id="th-import">${ICON.upload} Abrir arquivo</button></div>
        ${saved().length ? `<div class="theme-grid" style="margin-top:16px">${saved().map((t, i) => themeCard('meu:' + i, t.name, 'Seu tema', previewOf({ ...DEFAULTS, ...t.patch }), `<div class="th-acts"><button class="icon-btn mini" data-texp="${i}" title="Salvar em arquivo">${ICON.dl}</button><button class="icon-btn mini" data-trm="${i}" title="Apagar tema">${ICON.trash}</button></div>`)).join('')}</div>` : ''}</div>
      <div class="setting"><h3>Temas prontos</h3><p>Mudam cores, fundo e formas. Suas playlists, partes escondidas e estilo da letra ficam como estão.</p>
        <div class="theme-grid">${presets.map((t) => themeCard(t.id, t.name, t.desc, t.preview)).join('')}</div></div>
      <div class="setting"><h3>Um tema de dia, outro de noite</h3><p>O app troca sozinho no horário que você marcar.</p>
        <div class="sw-row"><div class="sw-text"><b>Trocar sozinho</b></div><label class="switch"><input type="checkbox" id="at-on" aria-label="Trocar sozinho" ${ui.autoTheme.on ? 'checked' : ''}><span></span></label></div>
        ${[['day', 'from', 'De dia, a partir das'], ['night', 'to', 'De noite, a partir das']].map(([t, h, l]) => row(l, '', `<div class="inline"><select id="at-${h}" aria-label="${l}">${Array.from({ length: 24 }, (_, i) => `<option value="${i}" ${ui.autoTheme[h] === i ? 'selected' : ''}>${i}h</option>`).join('')}</select><select id="at-${t}" aria-label="Tema">${themeOptions(ui.autoTheme[t])}</select></div>`)).join('')}</div>`,

    cores: () => {
      const surf = [['liquid', 'Vidro líquido', 'Translúcido, com brilho nas bordas'], ['frosted', 'Fosco', 'Desfocado, com granulado'], ['opaque', 'Opaco', 'Sólido, sem transparência']];
      const bgs = [['cover', 'Capa da música', 'Muda a cada faixa'], ['gradient', 'Degradê', 'Cores suaves'], ['image', 'Sua imagem', 'Papel de parede'], ['solid', 'Cor sólida', 'Uma cor só'], ['none', 'Preto', 'Sem fundo']];
      const pv = { cover: 'background:linear-gradient(135deg,#b45309,#7c2d12 60%,#1c1917)', gradient: `background:${gradientOf(ui)}`, image: ui.bg === 'image' ? `background:url('/api/background?v=${Number(ui.bgVersion) || 0}') center/cover, #222` : 'background:linear-gradient(135deg,#334155,#1e293b)', solid: `background:${esc(ui.bgColor)}`, none: 'background:#000' };
      return `
      <div class="setting"><h3>Cor de destaque</h3><p>Botões, ícones e barras. A bolinha colorida segue a capa da música.</p>
        <div class="swatches">${Object.entries(THEMES).map(([n, c]) => `<button title="${n}" aria-label="${n}" data-accent="${n}" class="${ui.accent === n ? 'sel' : ''}" style="background:${c}"></button>`).join('')}
          <label class="picker ${ui.accent === 'Personalizada' ? 'sel' : ''}" title="Escolher outra cor"><input type="color" id="accent-custom" value="${esc(ui.accentCustom)}"></label>
          <button title="Cor da capa" aria-label="Cor da capa" data-accent="Cor da capa" class="${ui.accent === 'Cor da capa' ? 'sel' : ''}" style="background:conic-gradient(from 90deg,#ff5f7e,#ffb340,#5fe07f,#4aa3ff,#c084fc,#ff5f7e)"></button></div></div>
      <div class="setting"><h3>Fundo</h3>
        <div class="choices">${bgs.map(([k, l, s]) => `<button class="choice ${ui.bg === k ? 'sel' : ''}" data-bg="${k}"><div class="sw" style="${pv[k]}"></div><b>${l}</b><span>${s}</span></button>`).join('')}</div>
        ${ui.bg === 'gradient' ? `<div class="grad-choices">${Object.entries(GRADIENTS).map(([k, [n, g]]) => `<button data-grad="${k}" class="${ui.bgGradient === k ? 'sel' : ''}" style="background:${g}">${n}</button>`).join('')}<button data-grad="meu" class="${ui.bgGradient === 'meu' ? 'sel' : ''}" style="background:${myGradient(ui.gradColors)}">O seu</button></div>
          ${ui.bgGradient === 'meu' ? row('As três cores', 'Em cima à esquerda, em cima à direita e embaixo', `<div class="swatches gc">${ui.gradColors.split(',').map((c, i) => `<label class="picker solid" style="background:${esc(c)}"><input type="color" data-gc="${i}" value="${esc(c)}" aria-label="Cor ${i + 1}"></label>`).join('')}</div>`) : ''}` : ''}
        ${ui.bg === 'solid' ? `<div class="swatches">${SOLIDS.map((c) => `<button data-solid="${c}" aria-label="${c}" class="${ui.bgColor.toLowerCase() === c ? 'sel' : ''}" style="background:${c}"></button>`).join('')}<label class="picker ${SOLIDS.includes(ui.bgColor.toLowerCase()) ? '' : 'sel'}" title="Outra cor"><input type="color" id="bg-color" value="${esc(ui.bgColor)}"></label></div>` : ''}
        ${ui.bg === 'image' ? `<div class="bg-actions"><button class="btn primary" id="bg-upload">${ICON.upload} Escolher imagem</button><button class="btn" id="bg-accent">${ICON.palette} Usar a cor da imagem</button><button class="btn" id="bg-remove">${ICON.trash} Remover imagem</button><span class="muted" style="font-size:12.5px">JPG, PNG, WEBP ou GIF, até 20 MB</span></div>` : ''}
        ${ui.bg !== 'none' && ui.bg !== 'solid' ? sl('bgDim', 'Escurecer o fundo', 'Mais escuro deixa o texto mais legível', 0, 90, 1, ui.bgDim, '%') + (ui.bg !== 'gradient' ? sl('bgBlur', 'Desfoque do fundo', '', 0, 140, 1, ui.bgBlur, ' px') : '') : ''}
        ${sw('pulse', 'Fundo que pulsa', 'Respira no ritmo do grave da música', ui.pulse)}
        ${sl('pulseAmt', 'Força da batida', '', 10, 100, 5, ui.pulseAmt ?? 50, '%')}</div>
      <div class="setting"><h3>Painéis</h3>
        <div class="choices">${surf.map(([k, l, s]) => `<button class="choice ${ui.surface === k ? 'sel' : ''}" data-surface="${k}"><div class="pv ${k}"><i></i></div><b>${l}</b><span>${s}</span></button>`).join('')}</div>
        ${sl('tint', 'Tom de cor nos painéis', 'Mistura a cor de destaque no vidro', 0, 60, 2, ui.tint, '%')}
        ${sl('panelDark', 'Escurecer os painéis', 'Ajuda a ler com um fundo claro', 0, 80, 2, ui.panelDark, '%')}
        ${sl('glass', 'Desfoque do vidro', 'Quanto o painel borra o que está atrás', 0, 100, 1, ui.glass, '%')}
        ${sw('grain', 'Granulado no modo fosco', 'Textura sutil, como vidro jateado', ui.grain)}
        ${sw('autoPerf', 'Aliviar quando o PC estiver ocupado', 'Com um jogo aberto, tira brilho e transparência para rolar liso', ui.autoPerf)}</div>`;
    },

    letra: () => `
      <div class="setting ly-lab"><div class="ly-demo"><div class="ly-stage" id="ly-demo"></div></div>
        <div class="choices ly-choices">${Object.entries(LYRIC_STYLES).map(([k, [n, d]]) => `<button class="choice ${lyricStyle(ui.lyricsStyle) === k ? 'sel' : ''}" data-lystyle2="${k}"><b>${n}</b><span>${d}</span></button>`).join('')}</div></div>
      <div class="setting"><h3>Fonte da letra</h3>
        <div class="choices ly-choices ly-fonts">${Object.entries(LYRIC_FONTS).map(([k, [n, d]]) => `<button class="choice ${lyricFont(ui.lyricsFont) === k ? 'sel' : ''}" data-lyf="${k}"><b>${n}</b><span>${d}</span></button>`).join('')}</div></div>
      <div class="setting"><h3>Ajustes da letra</h3>
        ${sl('lyricsSize', 'Tamanho', '', 70, 150, 5, ui.lyricsSize, '%')}
        ${sl('lyricsGap', 'Espaço entre as linhas', 'Nos estilos Padrão e Maré', 60, 200, 10, ui.lyricsGap, '%')}
        ${row('Cor', '"Da capa" usa um tom claro tirado da música', seg('lyricsColor', [['branca', 'Branca'], ['capa', 'Da capa'], ['destaque', 'De destaque']], ui.lyricsColor))}
        ${row('Letras', '', seg('lyricsCase', [['normal', 'Normais'], ['maiuscula', 'MAIÚSCULAS']], ui.lyricsCase))}
        ${row('Alinhamento', 'Nos estilos Padrão e Maré', seg('lyricsAlign', [['esquerda', 'Esquerda'], ['centro', 'Centro']], ui.lyricsAlign))}
        ${sw('lyricsBlur', 'Desfocar as outras linhas', 'Nos estilos Padrão e Maré, só a linha cantada fica nítida', ui.lyricsBlur)}
        ${sw('lyricsAuto', 'Compensar o atraso do fone', 'Desconta sozinho o atraso de fone Bluetooth e caixa de som', ui.lyricsAuto)}</div>`,

    player: () => `
      <div class="setting"><h3>Barra do player</h3><p>Olhe para a barra lá embaixo: ela muda na hora.</p>
        ${row('Posição', '', seg('player', [['docked', 'Fixa'], ['floating', 'Flutuante']], ui.player))}
        ${row('Barra de tempo', '', seg('seekStyle', [['linha', 'Linha'], ['grossa', 'Grossa'], ['onda', 'Onda'], ['pontos', 'Pontos']], ui.seekStyle))}
        ${row('Lugar da barra de tempo', '', seg('seekPos', [['meio', 'Embaixo dos botões'], ['topo', 'No topo, de ponta a ponta']], ui.seekPos))}
        ${row('Botão de tocar', '', seg('playStyle', [['branco', 'Branco'], ['cor', 'Cor de destaque'], ['vidro', 'Vidro']], ui.playStyle))}
        ${row('Capa na barra', 'O disco gira enquanto a música toca', seg('npCover', [['quadrada', 'Quadrada'], ['redonda', 'Redonda'], ['disco', 'Disco']], ui.npCover))}
        ${sl('playerSize', 'Altura', '', 72, 112, 2, ui.playerSize, ' px')}</div>
      <div class="setting"><h3>Tela cheia</h3>
        ${row('Capa', '', seg('fpCover', [['normal', 'Normal'], ['disco', 'Disco']], ui.fpCover))}
        ${sl('fpBlur', 'Desfoque do cenário', 'O fundo da tela cheia é a própria capa', 0, 100, 4, ui.fpBlur, ' px')}
        ${sl('fpLight', 'Luz do cenário', '', 25, 100, 5, ui.fpLight, '%')}</div>
      <div class="setting"><h3>Painel da fila</h3>
        ${sw('queueCover', 'Mostrar a capa grande no painel', 'A música que está tocando aparece no topo da fila', ui.queueCover)}</div>`,

    formas: () => `
      <div class="setting"><h3>Formas</h3>
        ${row('Cantos', 'Painéis, capas e botões', seg('round', [['reto', 'Retos'], ['media', 'Médios'], ['redondo', 'Redondos'], ['livre', 'Do seu jeito']], ui.round))}
        <div id="rp-row" ${ui.round === 'livre' ? '' : 'hidden'}>${sl('roundPx', 'Quanto arredondar', '', 0, 28, 1, ui.roundPx, ' px')}</div>
        ${row('Altura das linhas', 'Nas listas de música', seg('density', [['compacto', 'Compacta'], ['normal', 'Normal'], ['confortavel', 'Folgada']], ui.density))}
        ${row('Linhas das listas', '', seg('rowStyle', [['lisa', 'Lisas'], ['zebra', 'Listradas'], ['risco', 'Com risco']], ui.rowStyle))}
        ${sl('cardSize', 'Tamanho das capas', 'Álbuns e playlists', 130, 240, 5, ui.cardSize, ' px')}
        ${row('Cartões', '', seg('cardStyle', [['solto', 'Só a capa'], ['cartao', 'Com moldura']], ui.cardStyle))}
        ${row('Mouse em cima da capa', '', seg('hover', [['padrao', 'Sombra'], ['zoom', 'Aproxima'], ['nada', 'Nada']], ui.hover))}
        ${row('Lado do menu', '', seg('sidePos', [['esquerda', 'Esquerda'], ['direita', 'Direita']], ui.sidePos))}
        ${row('Barra lateral', 'Arraste a borda dela para mudar a largura', seg('sidebar', [['full', 'Completa'], ['compact', 'Só ícones']], ui.sidebar))}</div>
      <div class="setting"><h3>Texto e movimento</h3>
        ${row('Fonte', '', seg('font', [['padrao', 'Padrão'], ['pesada', 'Pesada'], ['estreita', 'Estreita'], ['serifa', 'Com serifa'], ['sistema', 'Do Windows'], ['codigo', 'De código'], ['minha', 'Outra do PC']], ui.font))}
        <div id="fn-row" ${ui.font === 'minha' ? '' : 'hidden'}>${row('Nome da fonte', 'Qualquer uma instalada no Windows, como Georgia ou Comic Sans MS', `<input type="text" id="font-name" maxlength="39" value="${esc(ui.fontName)}" placeholder="Georgia" aria-label="Nome da fonte" style="width:230px">`)}</div>
        ${sl('textSize', 'Tamanho do texto', 'No app inteiro', 85, 125, 5, ui.textSize, '%')}
        ${sw('reduceMotion', 'Reduzir animações', '', ui.reduceMotion)}
        ${sw('reduceBlur', 'Reduzir desfoque', 'Deixa o app mais leve em PCs fracos', ui.reduceBlur)}</div>`,

    partes: () => ['Menu', 'Player', 'Listas'].map((g) => `<div class="setting"><h3>${g}</h3>${PARTS.filter((p) => p[1] === g).map(([k, , n]) => `<div class="sw-row"><div class="sw-text"><b>${n}</b></div><label class="switch"><input type="checkbox" data-part="${k}" aria-label="${n}" ${ui.hidden.includes(k) ? '' : 'checked'}><span></span></label></div>`).join('')}</div>`).join(''),

    inicio: () => {
      const names = Object.fromEntries(HOME_PARTS);
      const order = homeOrder();
      return `<div class="setting"><h3>Ordem do Início</h3><p>Use as setas para mudar a posição. Desligue o que não quer ver.</p>
        ${order.map((k, i) => `<div class="sw-row"><div class="sw-text"><b>${names[k]}</b></div><div class="ord"><button class="icon-btn mini" data-up="${k}" title="Subir" ${i ? '' : 'disabled'}>${ICON.chev}</button><button class="icon-btn mini dn" data-down="${k}" title="Descer" ${i < order.length - 1 ? '' : 'disabled'}>${ICON.chev}</button><label class="switch"><input type="checkbox" data-hpart="${k}" aria-label="${names[k]}" ${ui.homeHidden.includes(k) ? '' : 'checked'}><span></span></label></div></div>`).join('')}</div>
      <div class="setting"><h3>Frase do topo</h3><p>No lugar de "Boa noite". Deixe vazio para voltar ao normal.</p><input type="text" id="greet" maxlength="60" value="${esc(ui.greet)}" placeholder="Bora ouvir o quê?" aria-label="Frase do topo"></div>
      <div class="setting"><h3>Ao abrir</h3>
        ${row('Primeira tela', '', seg('startPage', [['home', 'Início'], ['search', 'Explorar'], ['library', 'Playlists'], ['favorites', 'Favoritas'], ['downloads', 'Baixadas']], ui.startPage))}
        ${sw('homeChips', 'Filtros no topo do Início', 'Tudo, Playlists, Álbuns e Músicas', ui.homeChips)}</div>`;
    },

    avancado: () => `
      <div class="setting"><h3>CSS próprio</h3><p>Para quem sabe CSS: o que você escrever aqui vale no app inteiro. Se algo sumir da tela, aperte <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>0</kbd> para desligar.</p>
        <textarea id="css-own" spellcheck="false" aria-label="CSS próprio" placeholder=".page-title { letter-spacing: 0; }">${esc(ui.css)}</textarea>
        <div class="inline" style="margin-top:10px"><button class="btn primary" id="css-save">Aplicar</button><button class="btn" id="css-off">Desligar</button></div></div>
      <div class="setting"><h3>Voltar ao original</h3><p>Desfaz todas as escolhas desta página. Seus temas salvos, pastas e playlists continuam.</p><button class="btn" id="ui-reset">Restaurar a aparência</button></div>`,
  };

  const tabOf = (params) => { const t = params?.get('t'); return pages[t] ? t : 'temas'; };
  const nav = (tab) => `<nav class="set-nav">${TABS.map(([k, l, ic]) => `<a href="#/personalizar?t=${k}" class="${k === tab ? 'active' : ''}">${ICON[ic]}<span>${l}</span></a>`).join('')}<button class="btn small pz-undo" id="pz-undo" ${canUndo() ? '' : 'disabled'}>${ICON.retry} Desfazer</button></nav>`;

  // --------------------------------------------------------------- ligações
  function wire(tab, root, reload) {
    stopDemo?.(); stopDemo = null;
    const on = (sel, ev, fn) => root.querySelector(sel)?.addEventListener(ev, fn);
    root.querySelectorAll('[data-pt]').forEach((b) => b.onclick = () => {
      const id = b.dataset.pt;
      const t = id.startsWith('meu:') ? saved()[Number(id.slice(4))] : presets.find((x) => x.id === id);
      if (!t) return;
      useTheme(t);
      toast(`Tema “${t.name}” aplicado`);
    });
    on('#th-save', 'click', () => {
      const name = $('#th-name').value.trim();
      if (!name) { $('#th-name').focus(); return toast('Escreva um nome para o tema'); }
      const patch = Object.fromEntries(THEME_KEYS.map((k) => [k, ui[k]]));
      setUI({ savedThemes: [{ name, patch }, ...saved().filter((t) => t.name !== name)].slice(0, 40) });
      toast(`Tema “${name}” salvo`); reload();
    });
    root.querySelectorAll('[data-trm]').forEach((b) => b.onclick = () => {
      const t = saved()[Number(b.dataset.trm)];
      if (!confirm(`Apagar o tema “${t.name}”?`)) return;
      setUI({ savedThemes: saved().filter((x) => x !== t) }); reload();
    });
    root.querySelectorAll('[data-texp]').forEach((b) => b.onclick = () => {
      const t = saved()[Number(b.dataset.texp)];
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify({ sonora: 'tema', name: t.name, patch: t.patch }, null, 2)], { type: 'application/json' }));
      a.download = `${t.name.replace(/[^\p{L}\d _-]/gu, '')}.tema.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    });
    on('#th-import', 'click', () => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = '.json,application/json';
      inp.onchange = async () => {
        try {
          const j = JSON.parse(await inp.files[0].text());
          if (j.sonora !== 'tema') throw 0;
          const name = String(j.name || 'Tema').slice(0, 40), patch = cleanTheme(j.patch);
          setUI({ savedThemes: [{ name, patch }, ...saved().filter((t) => t.name !== name)].slice(0, 40) });
          applyTheme(patch);
          toast(`Tema “${name}” adicionado`); reload();
        } catch { toast('Esse arquivo não é um tema do Sonora'); }
      };
      inp.click();
    });
    root.querySelectorAll('[data-part]').forEach((i) => i.onchange = () => setUI({ hidden: i.checked ? ui.hidden.filter((x) => x !== i.dataset.part) : [...ui.hidden, i.dataset.part] }));
    root.querySelectorAll('[data-hpart]').forEach((i) => i.onchange = () => setUI({ homeHidden: i.checked ? ui.homeHidden.filter((x) => x !== i.dataset.hpart) : [...ui.homeHidden, i.dataset.hpart] }));
    const move = (k, d) => { const o = homeOrder(); const i = o.indexOf(k); [o[i], o[i + d]] = [o[i + d], o[i]]; setUI({ homeOrder: o }); reload(); };
    root.querySelectorAll('[data-up]').forEach((b) => b.onclick = () => move(b.dataset.up, -1));
    root.querySelectorAll('[data-down]').forEach((b) => b.onclick = () => move(b.dataset.down, 1));
    on('#css-save', 'click', () => { setUI({ css: $('#css-own').value.slice(0, 20000) }); toast('CSS aplicado'); });
    on('#css-off', 'click', () => { setUI({ css: '' }); $('#css-own').value = ''; toast('CSS desligado'); });
    root.querySelectorAll('[data-lystyle2]').forEach((b) => b.onclick = () => {
      setUI({ lyricsStyle: b.dataset.lystyle2 });
      root.querySelectorAll('[data-lystyle2]').forEach((x) => x.classList.toggle('sel', x === b));
    });
    root.querySelectorAll('[data-lyf]').forEach((b) => b.onclick = () => {
      setUI({ lyricsFont: b.dataset.lyf });
      root.querySelectorAll('[data-lyf]').forEach((x) => x.classList.toggle('sel', x === b));
    });
    // desfazer fica no menu, fora da área que se redesenha
    const undo = $('#pz-undo');
    if (undo) undo.onclick = () => { if (undoUI()) { if (ui.accent === 'Cor da capa') applyArtworkColors(player.current); reload(); } };
    on('#pz-luck', 'click', () => { luck(); reload(); });
    root.querySelectorAll('[data-gc]').forEach((i) => i.oninput = () => {
      const c = ui.gradColors.split(','); c[Number(i.dataset.gc)] = i.value;
      i.parentElement.style.background = i.value;
      setUI({ gradColors: c.join() });
    });
    on('#bg-accent', 'click', () => imageColor().then((c) => { setUI({ accent: 'Personalizada', accentCustom: c }); toast('Cor tirada da sua imagem'); reload(); }).catch(() => toast('Essa imagem não tem uma cor forte para usar')));
    on('#greet', 'input', (e) => setUI({ greet: e.target.value }));
    on('#font-name', 'input', (e) => setUI({ fontName: cleanFont(e.target.value) }));
    root.querySelector('[data-seg="round"]')?.addEventListener('click', () => { $('#rp-row').hidden = ui.round !== 'livre'; });
    root.querySelector('[data-seg="font"]')?.addEventListener('click', () => { $('#fn-row').hidden = ui.font !== 'minha'; });
    const at = (patch) => { setUI({ autoTheme: { ...ui.autoTheme, ...patch, last: '' } }); autoTheme(); };
    on('#at-on', 'change', (e) => { at({ on: e.target.checked }); if (e.target.checked && !(ui.autoTheme.day && ui.autoTheme.night)) toast('Escolha os dois temas'); });
    for (const k of ['day', 'night']) on('#at-' + k, 'change', (e) => at({ [k]: e.target.value }));
    for (const k of ['from', 'to']) on('#at-' + k, 'change', (e) => at({ [k]: Number(e.target.value) }));
    if (tab === 'letra') stopDemo = lyricDemo(root.querySelector('#ly-demo'));
  }

  /** Prévia viva: letra inventada, no estilo e tamanho escolhidos. Para sozinha ao sair da página. */
  function lyricDemo(stage, fixed) {
    const { lines, duration } = demoLines();
    const t0 = performance.now();
    let key = '', v = null, raf = 0;
    const tick = () => {
      if (!stage.isConnected) { v?.destroy(); return; }
      const k = [fixed || ui.lyricsStyle, ui.lyricsSize, ui.lyricsFont, ui.font, ui.lyricsGap, ui.lyricsCase].join();
      if (k !== key) { key = k; v?.destroy(); v = mountLyrics(stage, { lines, style: fixed || ui.lyricsStyle, scale: ui.lyricsSize / 100 }); }
      v.draw(((performance.now() - t0) / 1000) % duration);
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => { cancelAnimationFrame(raf); v?.destroy(); };
  }

  /** Sorteia um visual com cores vizinhas ou opostas, para sempre combinar. */
  function luck() {
    const pick = (a) => a[Math.floor(Math.random() * a.length)];
    const hex = (h, s, l) => { const f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); }; return `#${f(0)}${f(8)}${f(4)}`; };
    const h = Math.floor(Math.random() * 360), d = pick([28, 45, 150, 180]);
    applyTheme({
      accent: 'Personalizada', accentCustom: hex(h, .85, .6), bg: 'gradient', bgGradient: 'meu', gradColors: [hex(h, .7, .42), hex((h + d) % 360, .65, .4), hex((h + d / 2) % 360, .6, .3)].join(), bgDim: pick([45, 55, 65]),
      surface: pick(['liquid', 'frosted', 'frosted', 'opaque']), glass: pick([40, 55, 70]), tint: pick([0, 8, 14]), round: pick(['reto', 'media', 'redondo']), seekStyle: pick(['linha', 'grossa', 'onda', 'pontos']), seekPos: pick(['meio', 'meio', 'topo']),
      playStyle: pick(['branco', 'cor', 'vidro']), npCover: pick(['quadrada', 'redonda', 'disco']), cardStyle: pick(['solto', 'cartao']), rowStyle: pick(['lisa', 'zebra', 'risco']), hover: pick(['padrao', 'zoom']),
    });
    toast('Visual novo. Para voltar: Desfazer, ou Ctrl + K e "desfazer"');
  }
  /** A cor viva que mais aparece na imagem de fundo. */
  async function imageColor() {
    const im = new Image();
    im.src = '/api/background?v=' + ui.bgVersion;
    await im.decode();
    const c = document.createElement('canvas'); c.width = c.height = 48;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(im, 0, 0, 48, 48);
    const px = g.getImageData(0, 0, 48, 48).data, bins = Array.from({ length: 24 }, () => [0, 0, 0, 0]);
    for (let i = 0; i < px.length; i += 4) {
      const [r, gg, b] = [px[i], px[i + 1], px[i + 2]], mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), s = mx - mn;
      if (s < 36) continue;
      const h = (mx === r ? (gg - b) / s + 6 : mx === gg ? (b - r) / s + 2 : (r - gg) / s + 4) % 6;
      const x = bins[Math.floor(h * 4) % 24]; x[0] += s; x[1] += r * s; x[2] += gg * s; x[3] += b * s;
    }
    const t = bins.sort((a, b) => b[0] - a[0])[0];
    if (t[0] < 2500) throw new Error('sem cor');
    return '#' + t.slice(1).map((v) => Math.round(v / t[0]).toString(16).padStart(2, '0')).join('');
  }
  /** Tema por horário: só troca na virada, então dá para mexer no visual durante o dia. */
  function autoTheme() {
    const a = ui.autoTheme;
    if (!a.on || a.from === a.to) return;
    const h = new Date().getHours(), slot = (a.from < a.to ? h >= a.from && h < a.to : h >= a.from || h < a.to) ? 'day' : 'night';
    const t = allThemes().find((x) => x[0] === a[slot]);
    if (a.last === slot || !t) return;
    setUI({ autoTheme: { ...a, last: slot } });
    useTheme(t[2]);
  }
  onUI(() => { const u = $('#pz-undo'); if (u) u.disabled = !canUndo(); });
  setTimeout(autoTheme, 1500);
  setInterval(autoTheme, 60000);

  return { luck, autoTheme, nav, tabOf, body: (tab) => pages[tab](), wire, lyricDemo };
}
