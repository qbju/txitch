// Txitch for Cloudflare Workers (and Arkor): a tiny Glitch. Port of txitch/server.js (txiki.js).
// Routes, API shapes and UI are the same; storage is a Durable Object (env.STORE) or D1 (env.DB);
// each project's server.js runs per request in QuickJS-ng (wasm) inside this Worker.
import { UI } from './generated.js';
import { TPL } from './templates.js';
import { backend } from './backend.js';
import { LIM } from './ops.js';
import { runUser } from './sandbox.js';

const te = new TextEncoder();
const NAME = /^[a-z0-9](?:[a-z0-9-]{1,30})[a-z0-9]$/;
const json = (d, s = 200, h = {}) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...h } });
const err = (m, s = 400) => json({ error: m }, s);
const MIME = { html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json; charset=utf-8', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon', wasm: 'application/wasm', mp3: 'audio/mpeg', mp4: 'video/mp4', woff2: 'font/woff2' };
const mime = p => MIME[p.split('.').pop().toLowerCase()] || 'application/octet-stream';
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const sha = async s => hex(await crypto.subtle.digest('SHA-256', te.encode(s)));
const rand = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const WORDS = 'amber birch cobalt delta ember fjord grove harbor indigo juniper kite lumen maple nova orbit pine quartz ripple sierra tide umber vale willow zephyr mochi neko sakura yuzu'.split(' ');
const randName = () => `${WORDS[Math.random() * WORDS.length | 0]}-${WORDS[Math.random() * WORDS.length | 0]}-${100 + (Math.random() * 900 | 0)}`;
const cfg = env => ({ projects: +(env.MAX_PROJECTS || LIM.projects), memMB: +(env.SANDBOX_MEMORY_MB || 32), ops: +(env.SANDBOX_OPS || 1000) });

// A safe relative path: no dot-dot, no absolute, no empty segments.
function cleanRel(p) {
  p = String(p || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const s = p.split('/');
  if (!p || p.length > 200 || s.some(x => !x || x === '.' || x === '..' || /[\0-\x1f]/.test(x))) return null;
  return s.join('/');
}
const pub = m => m && ({ name: m.name, desc: m.desc || '', created: m.created, updated: m.updated, remixOf: m.remixOf || null, template: m.template || null });
async function authed(req, m) { const k = req.headers.get('x-key'); return !!(k && m && (await sha(k)) === m.keyHash); }

// ---------- sandbox ----------
const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const utf8 = new TextDecoder('utf-8', { fatal: true });
async function runSandbox(B, C, name, list, req, url, rest, ip, ctx) {
  const body = req.method === 'GET' || req.method === 'HEAD' ? null : new Uint8Array(await req.arrayBuffer());
  if (body && body.length > LIM.body) return new Response('Payload too large', { status: 413 });
  const headers = {}; req.headers.forEach((v, k) => { if (!/^(cookie|x-key|authorization|cf-.*|x-real-ip|x-forwarded-.*)$/i.test(k)) headers[k] = v; });
  const input = { entry: 'server.js', url: url.origin + rest + url.search, method: req.method, headers, ip };
  if (body && body.length) { try { input.bodyText = utf8.decode(body); } catch { input.body = b64(body); } }
  const files = new Map(list.map(([p, d]) => [p, new Uint8Array(d)]));
  const t0 = Date.now();
  const r = await runUser({ files, input, lim: { memMB: C.memMB, ops: C.ops, file: LIM.file, project: LIM.project } });
  const lines = r.logs.slice();
  const finish = res => {
    const ms = Date.now() - t0; // wall clock only advances across I/O inside Workers
    lines.push(['req', `${req.method} ${rest} → ${res.status}` + (ms > 0 ? ` (${ms}ms)` : '')]);
    const writes = [...r.writes].map(([p, d]) => [p, d && d.slice().buffer]);
    ctx.waitUntil(B.call('commitRun', name, writes, lines).catch(e => console.error('commit', e)));
    return res;
  };
  if (r.timedOut) { lines.push(['sys', '✖ 実行時間の上限を超えたので停止しました']); return finish(new Response('Sandbox timeout', { status: 504 })); }
  if (!r.result) {
    if (r.error) lines.push(['sys', (r.oom ? '✖ メモリ上限を超えました: ' : '✖ ') + r.error.split('\n')[0]]);
    else lines.push(['sys', '✖ server.js が応答を返しませんでした']);
    return finish(new Response(r.oom ? 'Sandbox out of memory' : 'Bad sandbox response', { status: 502 }));
  }
  const o = r.result;
  if (o.error) return finish(new Response('server.js でエラー: ' + o.error, { status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' } }));
  const h = new Headers();
  for (const [k, v] of Object.entries(o.headers || {})) if (!/^(content-length|transfer-encoding|connection|content-security-policy|set-cookie)$/i.test(k)) { try { h.set(k, v); } catch { } }
  const status = o.status >= 200 && o.status <= 599 ? o.status : 200;
  const nobody = req.method === 'HEAD' || [204, 205, 304].includes(status);
  return finish(new Response(nobody ? null : o.text != null ? o.text : unb64(o.body || ''), { status, headers: h }));
}

// ---------- user apps: /~name/... ----------
// Served with CSP sandbox so a project's pages get an opaque origin and can't touch the editor's keys.
const APP_CSP = 'sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads allow-popups-to-escape-sandbox';
async function serveApp(B, C, req, url, ip, ctx, onSub = false) {
  const m = /^\/~([a-z0-9-]+)(\/.*)?$/.exec(url.pathname);
  if (!m) return new Response('Not found', { status: 404 });
  const name = m[1], rest = m[2];
  if (!rest) return new Response(null, { status: 301, headers: { location: '/~' + name + '/' + url.search } });
  let rel; try { rel = cleanRel(decodeURIComponent(rest).replace(/\/$/, '/index.html')); } catch { rel = null; }
  const hidden = rel && rel.split('/').some(s => s.startsWith('.'));
  const isGet = req.method === 'GET' || req.method === 'HEAD';
  const look = await B.call('appLookup', name, rel && !hidden ? rel : null, isGet);
  // on its own subdomain the app already has its own origin
  void onSub;
  if (look.missing) return new Response('プロジェクトがありません', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  let res;
  if (look.file) res = new Response(req.method === 'HEAD' ? null : look.file, { headers: { 'content-type': mime(look.path), 'cache-control': 'no-cache' } });
  else if (look.files) res = await runSandbox(B, C, name, look.files, req, url, rest, ip, ctx);
  else res = new Response('Not found', { status: 404 });
  const h = new Headers(res.headers); h.set('content-security-policy', APP_CSP); h.set('x-content-type-options', 'nosniff'); h.set('x-sandbox', 'quickjs-wasm');
  return new Response(res.body, { status: res.status, headers: h });
}

// ---------- API ----------
const created = new Map(); // ip -> [timestamps] (per isolate, best effort)
function rateOk(ip) { const now = Date.now(); const a = (created.get(ip) || []).filter(t => now - t < 3600e3); if (a.length >= 20) return false; a.push(now); created.set(ip, a); if (created.size > 5000) created.clear(); return true; }
async function newProject(B, C, ip, files, extra) {
  if (!rateOk(ip)) return err('作りすぎです。少し待ってください', 429);
  let name = extra.name ? String(extra.name).toLowerCase() : randName();
  if (!NAME.test(name)) return err('名前は英小文字・数字・ハイフン 3〜32文字');
  const key = rand(16);
  const entries = Object.entries(files).map(([p, c]) => [p, typeof c === 'string' ? te.encode(c).buffer : c]);
  for (let i = 0; i < 5; i++) {
    const m = { name, keyHash: await sha(key), created: Date.now(), updated: Date.now(), desc: extra.desc || '', remixOf: extra.remixOf || null, template: extra.template || null };
    const r = await B.call('createProject', m, entries, C.projects);
    if (r.ok) return json({ ...pub(m), key });
    if (r.status !== 409) return err(r.error, r.status);
    if (extra.name) return err('その名前は使われています', 409);
    name = randName();
  }
  return err('名前が見つかりませんでした', 409);
}

async function api(B, C, req, url, ip, env = {}) {
  const seg = url.pathname.split('/').filter(Boolean).slice(1); // after 'api'
  const body = async () => { try { return await req.json(); } catch { return {}; } };
  if (seg[0] === 'templates') return json(Object.entries(TPL).map(([id, t]) => ({ id, label: t.label, files: Object.keys(t.files) })));
  if (req.method === 'POST' && (seg[0] === 'new' || seg[2] === 'remix') && !pwOk(req, env)) return err('作成パスワードが必要です', 401);
  if (seg[0] === 'new' && req.method === 'POST') { const b = await body(); const t = TPL[b.template] || TPL.hello; return newProject(B, C, ip, t.files, { name: b.name, template: b.template in TPL ? b.template : 'hello' }); }
  if (seg[0] === 'projects') { const names = (url.searchParams.get('names') || '').split(',').filter(n => NAME.test(n)).slice(0, 100); return json((await B.call('metaMany', names)).map(pub)); }
  if (seg[0] === 'recent') { const a = (await B.call('metaAll')).sort((x, y) => y.updated - x.updated).slice(0, 24).map(pub); return json(a); }
  if (seg[0] !== 'p' || !NAME.test(seg[1] || '')) return err('not found', 404);
  const name = seg[1], m = await B.call('metaGet', name); if (!m) return err('プロジェクトがありません', 404);
  const op = seg[2] || '';
  const ok = await authed(req, m);
  const need = () => ok ? null : err('編集キーがありません（リミックスすると編集できます）', 403);
  const res = r => r && r.error ? err(r.error, r.status) : json(r);
  if (op === '' && req.method === 'GET') { const files = (await B.call('listFiles', name)).filter(f => ok || !/^\.env$/.test(f.path)); return json({ ...pub(m), canEdit: ok, files }); }
  if (op === '' && req.method === 'DELETE') { const n = need(); if (n) return n; return res(await B.call('delProject', name)); }
  if (op === 'meta' && req.method === 'PATCH') { const n = need(); if (n) return n; const b = await body(); const p = {}; if (typeof b.desc === 'string') p.desc = b.desc.slice(0, 200); return json(pub(await B.call('metaPatch', name, p))); }
  if (op === 'rename-project' && req.method === 'POST') {
    const n = need(); if (n) return n; const b = await body(); const to = String(b.to || '').toLowerCase();
    if (!NAME.test(to)) return err('名前は英小文字・数字・ハイフン 3〜32文字');
    const r = await B.call('renameProject', name, to); return r.error ? err(r.error, r.status) : json(pub(r.meta));
  }
  if (op === 'remix' && req.method === 'POST') {
    const files = {}; for (const [p, d] of await B.call('allFiles', name)) if (!/^(\.env|\.data\/.*)$/.test(p)) files[p] = d;
    return newProject(B, C, ip, files, { remixOf: name, desc: m.desc, template: m.template });
  }
  if (op === 'logs') { const n = need(); if (n) return n; const since = +(url.searchParams.get('since') || 0); return json(await B.call('getLogs', name, since)); }
  if (op === 'file') {
    const rel = cleanRel(url.searchParams.get('path')); if (!rel) return err('パスが不正です');
    if (req.method === 'GET') {
      if (rel === '.env' && !ok) return err('.env は編集者だけ見られます', 403);
      const d = await B.call('getFile', name, rel); if (!d) return err('ファイルがありません', 404);
      return new Response(d, { headers: { 'content-type': mime(rel).startsWith('text') || /\.(js|json|md|env|svg)$/.test(rel) || !rel.includes('.') ? 'text/plain; charset=utf-8' : mime(rel), 'cache-control': 'no-store' } });
    }
    const n = need(); if (n) return n;
    if (req.method === 'PUT') { const data = await req.arrayBuffer(); if (data.byteLength > LIM.file) return err('1ファイル1MBまでです', 413); return res(await B.call('putFile', name, rel, data)); }
    if (req.method === 'DELETE') return res(await B.call('delFile', name, rel));
    if (req.method === 'POST') { const to = cleanRel((await body()).to); if (!to) return err('パスが不正です'); return res(await B.call('renameFile', name, rel, to)); }
  }
  return err('not found', 404);
}

// ---------- main ----------
const SEC = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'x-frame-options': 'SAMEORIGIN' };
const txScript = env => `<script>window.TX={wild:${JSON.stringify(wildOf(env))},needPw:${!!env.CREATE_PASSWORD}};TX.app=n=>TX.wild?location.protocol+'//'+n+'.'+TX.wild+'/':'/~'+n+'/';TX.post=async(u,o={})=>{for(let i=0;i<3;i++){const h=new Headers(o.headers||{}),pw=localStorage.getItem('tx.cpw');if(pw)h.set('x-create-password',pw);const r=await fetch(u,{...o,headers:h});if(r.status!==401)return r;const p=prompt(pw?'パスワードが違います':'作成パスワード');if(!p)return r;localStorage.setItem('tx.cpw',p)}return fetch(u,o)};</script>`;
const page = (file, env = {}) => { let f = UI[file]; if (!f) return new Response('Not found', { status: 404 }); if (file.endsWith('.html')) f = String(f).replace('<head>', '<head>' + txScript(env)); return new Response(f, { headers: { 'content-type': mime(file), 'cache-control': 'no-cache', ...SEC } }); };
const wildOf = env => String(env.WILDCARD_DOMAIN || '').trim().toLowerCase().replace(/^\*\./, '').replace(/^\.+|\/+$/g, '');
function pwOk(req, env) { return gateOk(req, env.CREATE_PASSWORD); }

// ---- password gate (CREATE_PASSWORD) ----
function sha256hex(s) {
  const K = [], H = [], isP = n => { for (let f = 2; f * f <= n; f++) if (n % f === 0) return false; return true; };
  for (let n = 2, i = 0; i < 64; n++) if (isP(n)) { if (i < 8) H[i] = (Math.pow(n, 1 / 2) * 2 ** 32) | 0; K[i++] = (Math.pow(n, 1 / 3) * 2 ** 32) | 0; }
  const b = new TextEncoder().encode(s), l = b.length, w = new Uint8Array(((l + 9 + 63) >> 6) << 6); w.set(b); w[l] = 0x80;
  const dv = new DataView(w.buffer); dv.setUint32(w.length - 4, l * 8); dv.setUint32(w.length - 8, Math.floor(l / 2 ** 29));
  const r = (x, n) => (x >>> n) | (x << (32 - n)), W = new Array(64);
  for (let o = 0; o < w.length; o += 64) {
    for (let t = 0; t < 16; t++) W[t] = dv.getUint32(o + t * 4);
    for (let t = 16; t < 64; t++) { const a = W[t - 15], c = W[t - 2]; W[t] = (W[t - 16] + (r(a, 7) ^ r(a, 18) ^ (a >>> 3)) + W[t - 7] + (r(c, 17) ^ r(c, 19) ^ (c >>> 10))) | 0; }
    let [a, b2, c, d, e, f, g, h] = H;
    for (let t = 0; t < 64; t++) { const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[t] + W[t]) | 0, t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b2) ^ (a & c) ^ (b2 & c))) | 0; h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b2; b2 = a; a = (t1 + t2) | 0; }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b2) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0; H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }
  return H.map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
}
const tsEq = (a, b) => { if (a.length !== b.length) return false; let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0; };
const pwToken = pw => sha256hex('txitch-gate:' + pw);
const cookieOf = (req, k) => { const m = (req.headers.get('cookie') || '').match(new RegExp('(?:^|;\\s*)' + k + '=([^;]*)')); return m ? m[1] : ''; };
function gateOk(req, pw) { if (!pw) return true; const h = req.headers.get('x-create-password'); if (h && tsEq(h, pw)) return true; return tsEq(cookieOf(req, 'tx_gate'), pwToken(pw)); }
const LOCK_HTML = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>🔒</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f8f8f8;font:16px system-ui,sans-serif}form{display:flex;gap:8px}input{padding:10px 12px;border:1px solid #c3c3c3;border-radius:4px;font:inherit;width:200px}button{padding:10px 16px;border:0;border-radius:4px;background:#f0c;color:#fff;font:inherit;font-weight:700;cursor:pointer}.bad input{border-color:#e00}</style></head><body><form id="f"><input id="p" type="password" placeholder="パスワード" autofocus autocomplete="current-password"><button>→</button></form><script>f.onsubmit=async e=>{e.preventDefault();const r=await fetch('/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:p.value})});if(r.ok){localStorage.setItem('tx.cpw',p.value);location.reload()}else{f.className='bad';p.select()}}</script></body></html>`;
function lockPage() { return new Response(LOCK_HTML, { status: 401, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' } }); }
async function loginRes(req, pw) {
  let b = {}; try { b = await req.json(); } catch {}
  if (!pw || typeof b.password !== 'string' || !tsEq(b.password, pw)) return new Response(JSON.stringify({ error: 'パスワードが違います' }), { status: 401, headers: { 'content-type': 'application/json' } });
  return new Response('{"ok":true}', { headers: { 'content-type': 'application/json', 'set-cookie': `tx_gate=${pwToken(pw)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000` } });
}
// ---- end gate ----

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const ip = req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for')?.split(',')[0].trim() || '?';
    try {
      const wild = wildOf(env), host = url.hostname.toLowerCase();
      if (wild && host.endsWith('.' + wild)) {
        const sub = host.slice(0, -wild.length - 1);
        if (!NAME.test(sub)) return new Response('Not found', { status: 404 });
        const B = backend(env); if (!B) return err('ストレージ未設定', 503);
        const u2 = new URL(url); u2.pathname = '/~' + sub + url.pathname;
        return await serveApp(B, cfg(env), req, u2, ip, ctx, true);
      }
      if (url.pathname === '/healthz') return new Response('ok');
      if (env.CREATE_PASSWORD) {
        if (url.pathname === '/api/login' && req.method === 'POST') return await loginRes(req, env.CREATE_PASSWORD);
        const gated = url.pathname === '/' || url.pathname.startsWith('/dashboard') || url.pathname.startsWith('/edit/');
        if (gated && !gateOk(req, env.CREATE_PASSWORD)) return lockPage();
        if (url.pathname.startsWith('/api/') && !gateOk(req, env.CREATE_PASSWORD)) return err('パスワードが必要です', 401);
      }
      if (url.pathname === '/') return page('index.html', env);
      if (url.pathname === '/new') return new Response(null, { status: 302, headers: { location: '/dashboard/new' } });
      if (url.pathname === '/dashboard' || url.pathname === '/dashboard/' || url.pathname === '/dashboard/new') return page('dash.html', env);
      if (/^\/edit\/[a-z0-9-]+$/.test(url.pathname)) return page('editor.html', env);
      const rel = cleanRel(url.pathname.slice(1));
      if (rel && /^(assets\/[\w.-]+|favicon\.svg)$/.test(rel)) return page(rel);
      if (!url.pathname.startsWith('/~') && !url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
      const B = backend(env);
      if (!B) return err('ストレージ未設定: Durable Object を STORE（または D1 を DB）としてバインドしてください', 503);
      const C = cfg(env);
      if (url.pathname.startsWith('/~')) return await serveApp(B, C, req, url, ip, ctx);
      return await api(B, C, req, url, ip, env);
    } catch (e) {
      console.error(e);
      return err('サーバーエラー: ' + (e && e.message || e), 500);
    }
  },
};
