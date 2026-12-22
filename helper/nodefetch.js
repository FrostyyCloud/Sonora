// "fetch" feito sobre o módulo https do Node, com limite de cabeçalho bem maior.
// O YouTube responde com cabeçalhos (cookies) maiores que o limite do fetch padrão
// de algumas versões do Node/Electron, o que dava "Headers Overflow Error".
import https from 'node:https';
import http from 'node:http';
import zlib from 'node:zlib';

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

export async function nodeFetch(input, init = {}, hops = 0) {
  const isReq = typeof Request !== 'undefined' && input instanceof Request;
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  const method = (init.method || (isReq ? input.method : 'GET')).toUpperCase();
  const headers = new Headers(init.headers || (isReq ? input.headers : {}));
  let body = init.body;
  if (body == null && isReq && !['GET', 'HEAD'].includes(method)) body = Buffer.from(await input.arrayBuffer());
  if (body instanceof ArrayBuffer) body = Buffer.from(body);
  else if (ArrayBuffer.isView(body)) body = Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  else if (body && typeof body === 'object' && typeof body.getReader === 'function') body = Buffer.from(await new Response(body).arrayBuffer());
  else if (body && typeof body === 'object' && !(body instanceof Buffer)) body = Buffer.from(await new Response(body).arrayBuffer());
  if (!headers.has('accept-encoding')) headers.set('accept-encoding', 'gzip, deflate, br');
  if (body != null && !headers.has('content-length')) headers.set('content-length', String(Buffer.byteLength(body)));

  const lib = url.protocol === 'http:' ? http : https;
  return new Promise((resolve, reject) => {
    const req = lib.request(url, { method, headers: Object.fromEntries(headers), maxHeaderSize: 1024 * 1024, signal: init.signal }, (res) => {
      if (REDIRECTS.has(res.statusCode) && res.headers.location && init.redirect !== 'manual' && hops < 6) {
        res.resume();
        const to = new URL(res.headers.location, url).href;
        const see = res.statusCode === 303 || ((res.statusCode === 301 || res.statusCode === 302) && method === 'POST');
        return resolve(nodeFetch(to, { ...init, method: see ? 'GET' : method, body: see ? undefined : body }, hops + 1));
      }
      let stream = res;
      const enc = String(res.headers['content-encoding'] || '').toLowerCase();
      if (enc === 'gzip') stream = res.pipe(zlib.createGunzip());
      else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress());
      else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
      const chunks = [];
      stream.on('data', (c) => chunks.push(c));
      stream.on('error', reject);
      stream.on('end', () => {
        const h = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          try { if (Array.isArray(v)) v.forEach((x) => h.append(k, x)); else if (v != null) h.set(k, v); } catch {}
        }
        h.delete('content-encoding'); h.delete('content-length');
        const empty = [101, 204, 205, 304].includes(res.statusCode) || method === 'HEAD';
        const r = new Response(empty ? null : Buffer.concat(chunks), { status: res.statusCode, statusText: res.statusMessage, headers: h });
        try { Object.defineProperty(r, 'url', { value: url.href }); } catch {}
        resolve(r);
      });
    });
    req.on('error', reject);
    if (body != null) req.write(body);
    req.end();
  });
}
