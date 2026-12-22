// Registro do lado da tela: manda para o servidor os erros do app e o que o usuário faz.
// (Fica só no PC: o servidor grava num arquivo em %APPDATA%\Sonora\registro.)
// Carregado antes de todo o resto, para pegar até os erros do começo.
(function () {
  var queue = [];
  var timer = null;
  var recent = {}; // evita repetir a mesma mensagem 50 vezes

  function flush(useBeacon) {
    timer = null;
    if (!queue.length) return;
    var entries = queue.splice(0, 100);
    var body = JSON.stringify({ entries: entries });
    try {
      if (useBeacon && navigator.sendBeacon) { navigator.sendBeacon('/api/log', new Blob([body], { type: 'application/json' })); return; }
      fetch('/api/log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true }).catch(function () {});
    } catch (e) {}
    if (queue.length) timer = setTimeout(flush, 500);
  }

  function push(lvl, cat, msg, data, stack) {
    msg = String(msg == null ? '' : msg).slice(0, 300);
    var key = lvl + cat + msg;
    var now = Date.now();
    if (recent[key] && now - recent[key] < 4000) return; // mesma coisa em menos de 4 s: ignora
    recent[key] = now;
    queue.push({ lvl: lvl, cat: cat, msg: msg, data: data, stack: stack });
    if (queue.length > 300) queue.shift();
    if (!timer) timer = setTimeout(flush, 1500);
  }

  window.sonoraLog = {
    action: function (cat, msg, data) { push('acao', cat, msg, data); },
    info: function (cat, msg, data) { push('info', cat, msg, data); },
    warn: function (cat, msg, data) { push('aviso', cat, msg, data); },
    error: function (cat, msg, data, stack) { push('erro', cat, msg, data, stack); },
    flush: function () { flush(false); },
  };

  // ---- erros ----
  window.addEventListener('error', function (e) {
    if (e.target && e.target !== window) return; // erro de imagem/arquivo: o app já tem plano B
    push('erro', 'tela', e.message || 'Erro de JavaScript', { arquivo: String(e.filename || '').split('/').pop(), linha: e.lineno, coluna: e.colno }, e.error && e.error.stack);
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;
    push('erro', 'tela', 'Promessa rejeitada: ' + (r && r.message ? r.message : String(r)), undefined, r && r.stack);
  });
  var origErr = console.error;
  console.error = function () {
    try { push('erro', 'console', Array.prototype.slice.call(arguments).map(function (a) { return a && a.message ? a.message : typeof a === 'object' ? JSON.stringify(a) : String(a); }).join(' ')); } catch (e) {}
    return origErr.apply(console, arguments);
  };
  var origWarn = console.warn;
  console.warn = function () {
    try { push('aviso', 'console', Array.prototype.slice.call(arguments).map(String).join(' ')); } catch (e) {}
    return origWarn.apply(console, arguments);
  };

  // ---- falhas de rede nas chamadas do app ----
  var origFetch = window.fetch;
  window.fetch = function (input) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    var p = origFetch.apply(this, arguments);
    if (url.indexOf('/api/') === 0 && url.indexOf('/api/log') !== 0 && url.indexOf('/api/ping') !== 0) {
      p.catch(function (err) { push('aviso', 'rede', 'Falha de rede em ' + url.split('?')[0] + ': ' + (err && err.message)); });
    }
    return p;
  };

  // ---- ações do usuário ----
  function label(el) {
    var t = el.getAttribute('title') || el.getAttribute('aria-label') || '';
    if (!t) t = (el.innerText || el.textContent || '').trim().split('\n')[0];
    var id = el.id ? '#' + el.id : '';
    return (t || id || el.tagName.toLowerCase()).slice(0, 60) + (t && id ? ' (' + id + ')' : '');
  }
  document.addEventListener('click', function (e) {
    var el = e.target.closest && e.target.closest('button, a, [data-key], [data-qi], .track, .card, .tile, .chip, .choice, .genre, [role=button]');
    if (!el) return;
    if (el.closest('input, textarea')) return;
    var kind = el.matches('.track') ? 'música' : el.matches('.card, .tile, [data-key]') ? 'item' : el.matches('a') ? 'link' : 'botão';
    push('acao', 'clique', kind + ': ' + label(el));
  }, true);
  document.addEventListener('keydown', function (e) {
    var tag = (e.target && e.target.tagName) || '';
    if (/INPUT|TEXTAREA|SELECT/.test(tag)) return; // nunca registra o que você digita
    if (e.key.length === 1 && !e.ctrlKey && !e.altKey) return;
    var combo = (e.ctrlKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + (e.key === ' ' ? 'Espaço' : e.key);
    push('acao', 'teclado', 'Atalho: ' + combo);
  }, true);
  window.addEventListener('hashchange', function () { push('acao', 'navegação', 'Foi para ' + decodeURIComponent(location.hash).slice(0, 120)); });
  document.addEventListener('visibilitychange', function () { push('info', 'janela', document.hidden ? 'Janela escondida' : 'Janela visível'); });
  window.addEventListener('pagehide', function () { flush(true); });
  push('info', 'tela', 'Tela carregada', { url: location.hash || '#/', tamanho: innerWidth + 'x' + innerHeight, escala: devicePixelRatio });
})();
