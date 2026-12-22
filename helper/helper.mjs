// Helper do Sonora: roda ao lado do app em Rust e cuida do que a biblioteca Rust não alcança
// (links de áudio atuais do YouTube e login com o Google). Escuta só em 127.0.0.1.
import http from 'node:http';
import * as yt from './yt.js';

const PORT = Number(process.env.SONORA_HELPER_PORT || 47900);
const PARENT = Number(process.env.SONORA_PARENT_PID || 0);
if (PARENT) setInterval(() => { try { process.kill(PARENT, 0); } catch { process.exit(0); } }, 4000).unref?.();

const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
const body = (req) => new Promise((ok) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { try { ok(JSON.parse(b || '{}')); } catch { ok({}); } }); });

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  try {
    let m;
    if (u.pathname === '/ping') return send(res, 200, { ok: true });
    if ((m = /^\/source\/([\w-]{6,20})$/.exec(u.pathname))) {
      const s = await yt.audioSource(m[1], { probe: u.searchParams.get('probe') === '1' });
      return send(res, 200, s);
    }
    if ((m = /^\/forget\/([\w-]+)$/.exec(u.pathname))) { yt.forgetSource(m[1]); return send(res, 200, { ok: true }); }
    if (u.pathname === '/account') return send(res, 200, await yt.accountInfo());
    if ((m = /^\/playlist\/([\w-]+)$/.exec(u.pathname))) return send(res, 200, await yt.accountPlaylist(m[1]));
    if ((m = /^\/playlist\/([\w-]+)\/(add|remove)\/([\w-]+)$/.exec(u.pathname)) && req.method === 'POST') return send(res, 200, await yt.editPlaylist(m[1], m[3], m[2] === 'remove'));
    if (u.pathname === '/library') return send(res, 200, await yt.library());
    if (u.pathname === '/home') return send(res, 200, await yt.home());
    if (u.pathname === '/auth/google/start') return send(res, 200, await yt.googleStart());
    if (u.pathname === '/auth/google/status') return send(res, 200, yt.googleStatus());
    if (u.pathname === '/auth/cookie') {
      const { cookie } = await body(req);
      await yt.setCookie(String(cookie || ''));
      return send(res, 200, await yt.accountInfo());
    }
    if (u.pathname === '/auth/logout') { await yt.logout(); return send(res, 200, { ok: true }); }
    send(res, 404, { error: 'rota desconhecida' });
  } catch (e) {
    console.error(u.pathname, e.message);
    send(res, 500, { error: e.message || String(e) });
  }
}).listen(PORT, '127.0.0.1', () => console.log('helper no ar', PORT));