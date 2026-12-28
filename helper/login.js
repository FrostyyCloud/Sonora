// O login nas idas ao YouTube, como um navegador faz: manda o de agora e fica com os pedaços que voltam renovados.
// Quem grava no cofre do Windows é o src/motor.rs.
import { state } from './config.js';
import { nodeFetch } from './nodefetch.js';

const dono = (c) => /(?:^|; )SAPISID=([^;]*)/.exec(c)?.[1];
/** Os pedaços novos de uma resposta. Os que o site mandou apagar ficam de fora. */
function novosDe(linhas) {
  const m = new Map();
  for (const l of linhas) {
    const [, k, v] = /^\s*([^=;\s]+)=([^;]+)/.exec(l) ?? [], ate = Date.parse(/;\s*expires=([^;]+)/i.exec(l)?.[1] ?? '');
    if (k && k !== 'PREF' && !(ate < Date.now()) && !/;\s*max-age=0\b/i.test(l)) m.set(k, v);
  }
  return m;
}
export async function comLogin(req, init) {
  const foi = init?.headers?.has?.('Cookie') ? state.cookie : '';
  if (foi) init.headers.set('Cookie', foi);
  const r = await nodeFetch(req, init);
  if (foi && dono(foi) === dono(state.cookie)) { // saiu ou trocou de conta no meio: não mexe
    const novos = novosDe(r.headers.getSetCookie?.() ?? []);
    if (novos.size) state.cookie = state.cookie.split('; ').map((x) => { const k = x.slice(0, x.indexOf('=')); return novos.has(k) ? `${k}=${novos.get(k)}` : x; }).join('; ');
  }
  return r;
}
