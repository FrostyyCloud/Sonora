// Sonora — página Personalizar: temas, cores, letra, player, partes da tela, Início e avançado.
import { ui, setUI, THEMES, GRADIENTS, SOLIDS, DEFAULTS, THEME_KEYS, PARTS, HOME_PARTS, homeOrder, applyTheme, cleanTheme } from './appearance.js';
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
    return p.bg === 'gradient' ? (GRADIENTS[p.bgGradient] || GRADIENTS.aurora)[1] : `linear-gradient(135deg, ${a}, ${p.bg === 'solid' ? p.bgColor : '#0f0b10'})`;
  };

  const pages = {
    temas: () => `
      <div class="setting"><h3>Seus temas</h3><p>Deixe o app do seu jeito, dê um nome e volte para ele quando quiser. O arquivo serve para mandar a um amigo.</p>
        <div class="inline"><input type="text" id="th-name" maxlength="40" placeholder="Nome do tema" aria-label="Nome do tema" style="flex:1;min-width:180px"><button class="btn primary" id="th-save">Salvar o visual atual</button><button class="btn" id="th-import">${ICON.upload} Abrir arquivo</button></div>
        ${saved().length ? `<div class="theme-grid" style="margin-top:16px">${saved().map((t, i) => themeCard('meu:' + i, t.name, 'Seu tema', previewOf({ ...DEFAULTS, ...t.patch }), `<div class="th-acts"><button class="icon-btn mini" data-texp="${i}" title="Salvar em arquivo">${ICON.dl}</button><button class="icon-btn mini" data-trm="${i}" title="Apagar tema">${ICON.trash}</button></div>`)).join('')}</div>` : ''}</div>
      <div class="setting"><h3>Temas prontos</h3><p>Mudam cores, fundo e formas. Suas playlists, partes escondidas e estilo da letra ficam como estão.</p>
        <div class="theme-grid">${presets.map((t) => themeCard(t.id, t.name, t.desc, t.preview)).join('')}</div></div>`,

    cores: () => {
      const surf = [['liquid', 'Vidro líquido', 'Translúcido, com brilho nas bordas'], ['frosted', 'Fosco', 'Desfocado, com granulado'], ['opaque', 'Opaco', 'Sólido, sem transparência']];
      const bgs = [['cover', 'Capa da música', 'Muda a cada faixa'], ['gradient', 'Degradê', 'Cores suaves'], ['image', 'Sua imagem', 'Papel de parede'], ['solid', 'Cor sólida', 'Uma cor só'], ['none', 'Preto', 'Sem fundo']];
      const pv = { cover: 'background:linear-gradient(135deg,#b45309,#7c2d12 60%,#1c1917)', gradient: `background:${(GRADIENTS[ui.bgGradient] || GRADIENTS.aurora)[1]}`, image: ui.bg === 'image' ? `background:url('/api/background?v=${Number(ui.bgVersion) || 0}') center/cover, #222` : 'background:linear-gradient(135deg,#334155,#1e293b)', solid: `background:${esc(ui.bgColor)}`, none: 'background:#000' };
      return `
      <div class="setting"><h3>Cor de destaque</h3><p>Botões, ícones e barras. A bolinha colorida segue a capa da música.</p>
        <div class="swatches">${Object.entries(THEMES).map(([n, c]) => `<button title="${n}" aria-label="${n}" data-accent="${n}" class="${ui.accent === n ? 'sel' : ''}" style="background:${c}"></button>`).join('')}
          <label class="picker ${ui.accent === 'Personalizada' ? 'sel' : ''}" title="Escolher outra cor"><input type="color" id="accent-custom" value="${esc(ui.accentCustom)}"></label>
          <button title="Cor da capa" aria-label="Cor da capa" data-accent="Cor da capa" class="${ui.accent === 'Cor da capa' ? 'sel' : ''}" style="background:conic-gradient(from 90deg,#ff5f7e,#ffb340,#5fe07f,#4aa3ff,#c084fc,#ff5f7e)"></button></div></div>
      <div class="setting"><h3>Fundo</h3>
        <div class="choices">${bgs.map(([k, l, s]) => `<button class="choice ${ui.bg === k ? 'sel' : ''}" data-bg="${k}"><div class="sw" style="${pv[k]}"></div><b>${l}</b><span>${s}</span></button>`).join('')}</div>
        ${ui.bg === 'gradient' ? `<div class="grad-choices">${Object.entries(GRADIENTS).map(([k, [n, g]]) => `<button data-grad="${k}" class="${ui.bgGradient === k ? 'sel' : ''}" style="background:${g}">${n}</button>`).join('')}</div>` : ''}
        ${ui.bg === 'solid' ? `<div class="swatches">${SOLIDS.map((c) => `<button data-solid="${c}" aria-label="${c}" class="${ui.bgColor.toLowerCase() === c ? 'sel' : ''}" style="background:${c}"></button>`).join('')}<label class="picker ${SOLIDS.includes(ui.bgColor.toLowerCase()) ? '' : 'sel'}" title="Outra cor"><input type="color" id="bg-color" value="${esc(ui.bgColor)}"></label></div>` : ''}
        ${ui.bg === 'image' ? `<div class="bg-actions"><button class="btn primary" id="bg-upload">${ICON.upload} Escolher imagem</button><button class="btn" id="bg-remove">${ICON.trash} Remover imagem</button><span class="muted" style="font-size:12.5px">JPG, PNG, WEBP ou GIF, até 20 MB</span></div>` : ''}
        ${ui.bg !== 'none' && ui.bg !== 'solid' ? sl('bgDim', 'Escurecer o fundo', 'Mais escuro deixa o texto mais legível', 0, 90, 1, ui.bgDim, '%') + (ui.bg !== 'gradient' ? sl('bgBlur', 'Desfoque do fundo', '', 0, 140, 1, ui.bgBlur, ' px') : '') : ''}
        ${sw('pulse', 'Fundo que pulsa', 'Respira no ritmo do grave da música', ui.pulse)}
        ${sl('pulseAmt', 'Força da batida', '', 10, 100, 5, ui.pulseAmt ?? 50, '%')}</div>
      <div class="setting"><h3>Painéis</h3>
        <div class="choices">${surf.map(([k, l, s]) => `<button class="choice ${ui.surface === k ? 'sel' : ''}" data-surface="${k}"><div class="pv ${k}"><i></i></div><b>${l}</b><span>${s}</span></button>`).join('')}</div>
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
        ${row('Alinhamento', 'Nos estilos Padrão e Maré', seg('lyricsAlign', [['esquerda', 'Esquerda'], ['centro', 'Centro']], ui.lyricsAlign))}
        ${sw('lyricsBlur', 'Desfocar as outras linhas', 'Nos estilos Padrão e Maré, só a linha cantada fica nítida', ui.lyricsBlur)}
        ${sw('lyricsAuto', 'Compensar o atraso do fone', 'Desconta sozinho o atraso de fone Bluetooth e caixa de som', ui.lyricsAuto)}</div>`,

    player: () => `
      <div class="setting"><h3>Barra do player</h3><p>Olhe para a barra lá embaixo: ela muda na hora.</p>
        ${row('Posição', '', seg('player', [['docked', 'Fixa'], ['floating', 'Flutuante']], ui.player))}
        ${row('Barra de tempo', '', seg('seekStyle', [['linha', 'Linha'], ['grossa', 'Grossa'], ['onda', 'Onda'], ['pontos', 'Pontos']], ui.seekStyle))}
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
        ${row('Cantos', 'Painéis, capas e botões', seg('round', [['reto', 'Retos'], ['media', 'Médios'], ['redondo', 'Redondos']], ui.round))}
        ${row('Altura das linhas', 'Nas listas de música', seg('density', [['compacto', 'Compacta'], ['normal', 'Normal'], ['confortavel', 'Folgada']], ui.density))}
        ${sl('cardSize', 'Tamanho das capas', 'Álbuns e playlists', 130, 240, 5, ui.cardSize, ' px')}
        ${row('Cartões', '', seg('cardStyle', [['solto', 'Só a capa'], ['cartao', 'Com moldura']], ui.cardStyle))}
        ${row('Barra lateral', 'Arraste a borda dela para mudar a largura', seg('sidebar', [['full', 'Completa'], ['compact', 'Só ícones']], ui.sidebar))}</div>
      <div class="setting"><h3>Texto e movimento</h3>
        ${row('Fonte', '', seg('font', [['padrao', 'Padrão'], ['pesada', 'Pesada'], ['estreita', 'Estreita'], ['serifa', 'Com serifa'], ['sistema', 'Do Windows']], ui.font))}
        ${sl('textSize', 'Tamanho do texto', 'No app inteiro', 85, 125, 5, ui.textSize, '%')}
        ${sw('reduceMotion', 'Reduzir animações', '', ui.reduceMotion)}
        ${sw('reduceBlur', 'Reduzir desfoque', 'Deixa o app mais leve em PCs fracos', ui.reduceBlur)}</div>`,

    partes: () => ['Menu', 'Player', 'Listas'].map((g) => `<div class="setting"><h3>${g}</h3>${PARTS.filter((p) => p[1] === g).map(([k, , n]) => `<div class="sw-row"><div class="sw-text"><b>${n}</b></div><label class="switch"><input type="checkbox" data-part="${k}" aria-label="${n}" ${ui.hidden.includes(k) ? '' : 'checked'}><span></span></label></div>`).join('')}</div>`).join(''),

    inicio: () => {
      const names = Object.fromEntries(HOME_PARTS);
      const order = homeOrder();
      return `<div class="setting"><h3>Ordem do Início</h3><p>Use as setas para mudar a posição. Desligue o que não quer ver.</p>
        ${order.map((k, i) => `<div class="sw-row"><div class="sw-text"><b>${names[k]}</b></div><div class="ord"><button class="icon-btn mini" data-up="${k}" title="Subir" ${i ? '' : 'disabled'}>${ICON.chev}</button><button class="icon-btn mini dn" data-down="${k}" title="Descer" ${i < order.length - 1 ? '' : 'disabled'}>${ICON.chev}</button><label class="switch"><input type="checkbox" data-hpart="${k}" aria-label="${names[k]}" ${ui.homeHidden.includes(k) ? '' : 'checked'}><span></span></label></div></div>`).join('')}</div>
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
  const nav = (tab) => `<nav class="set-nav">${TABS.map(([k, l, ic]) => `<a href="#/personalizar?t=${k}" class="${k === tab ? 'active' : ''}">${ICON[ic]}<span>${l}</span></a>`).join('')}</nav>`;

  // --------------------------------------------------------------- ligações
  function wire(tab, root, reload) {
    stopDemo?.(); stopDemo = null;
    const on = (sel, ev, fn) => root.querySelector(sel)?.addEventListener(ev, fn);
    root.querySelectorAll('[data-pt]').forEach((b) => b.onclick = () => {
      const id = b.dataset.pt;
      const t = id.startsWith('meu:') ? saved()[Number(id.slice(4))] : presets.find((x) => x.id === id);
      if (!t) return;
      applyTheme(t.patch);
      if (ui.accent === 'Cor da capa') applyArtworkColors(player.current);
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
    if (tab === 'letra') stopDemo = lyricDemo(root.querySelector('#ly-demo'));
  }

  /** Prévia viva: letra inventada, no estilo e tamanho escolhidos. Para sozinha ao sair da página. */
  function lyricDemo(stage, fixed) {
    const { lines, duration } = demoLines();
    const t0 = performance.now();
    let key = '', v = null, raf = 0;
    const tick = () => {
      if (!stage.isConnected) { v?.destroy(); return; }
      const k = [fixed || ui.lyricsStyle, ui.lyricsSize, ui.lyricsFont, ui.font].join();
      if (k !== key) { key = k; v?.destroy(); v = mountLyrics(stage, { lines, style: fixed || ui.lyricsStyle, scale: ui.lyricsSize / 100 }); }
      v.draw(((performance.now() - t0) / 1000) % duration);
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => { cancelAnimationFrame(raf); v?.destroy(); };
  }

  return { nav, tabOf, body: (tab) => pages[tab](), wire, lyricDemo };
}
