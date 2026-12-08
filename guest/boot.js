// Runs INSIDE the sandbox: a fresh QuickJS-ng context (compiled to wasm, running inside the Worker).
// Port of txitch/sandbox/boot.js. Host bridge: globalThis.__host (installed by src/sandbox.js):
//   read(rel) -> string|undefined   write(rel, str) -> bool   remove(rel)   rename(a, b)
//   list() -> JSON [[path,size]]    log(line)                 done(json)
// Only the project's own files are visible (as /app/...). No network.
(() => {
const H = globalThis.__host; delete globalThis.__host;
const B = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const b64e = u => { let s = '', i = 0; for (; i + 2 < u.length; i += 3) { const n = u[i] << 16 | u[i + 1] << 8 | u[i + 2]; s += B[n >> 18] + B[n >> 12 & 63] + B[n >> 6 & 63] + B[n & 63]; } const r = u.length - i; if (r) { const n = u[i] << 16 | (r > 1 ? u[i + 1] << 8 : 0); s += B[n >> 18] + B[n >> 12 & 63] + (r > 1 ? B[n >> 6 & 63] : '=') + '='; } return s; };
const b64d = s => { s = s.replace(/[^A-Za-z0-9+/]/g, ''); const o = new Uint8Array(s.length * 3 >> 2); let j = 0; for (let i = 0; i < s.length; i += 4) { const n = B.indexOf(s[i]) << 18 | B.indexOf(s[i + 1]) << 12 | (B.indexOf(s[i + 2]) & 63) << 6 | (B.indexOf(s[i + 3]) & 63); o[j++] = n >> 16; if (j < o.length) o[j++] = n >> 8 & 255; if (j < o.length) o[j++] = n & 255; } return o; };
const utf8e = s => { const b = unescape(encodeURIComponent(String(s))); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
const utf8d = u => { u = u instanceof ArrayBuffer ? new Uint8Array(u) : u; let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); try { return decodeURIComponent(escape(s)); } catch { return s; } };
if (!globalThis.TextEncoder) globalThis.TextEncoder = class { get encoding() { return 'utf-8'; } encode(s = '') { return utf8e(s); } };
if (!globalThis.TextDecoder) globalThis.TextDecoder = class { decode(u) { return u ? utf8d(u) : ''; } };
globalThis.btoa = s => b64e(Uint8Array.from(String(s), c => c.charCodeAt(0) & 255));
globalThis.atob = s => String.fromCharCode(...b64d(s));
if (!globalThis.queueMicrotask) globalThis.queueMicrotask = f => { Promise.resolve().then(f); };

// Timers: virtual clock. The host runs the earliest timer whenever the job queue is empty.
const T = []; let tid = 0, vnow = 0;
globalThis.setTimeout = (f, ms, ...a) => { const id = ++tid; T.push({ id, at: vnow + Math.max(0, +ms || 0), f, a }); return id; };
globalThis.setInterval = (f, ms, ...a) => { const id = ++tid; const iv = Math.max(1, +ms || 0); const run = () => { T.push({ id, at: vnow + iv, f: () => { run(); f(...a); }, a: [] }); }; run(); return id; };
globalThis.clearTimeout = globalThis.clearInterval = id => { for (let i = T.length - 1; i >= 0; i--) if (T[i].id === id) T.splice(i, 1); };
globalThis.__tick = () => { if (!T.length) return false; let k = 0; for (let i = 1; i < T.length; i++) if (T[i].at < T[k].at) k = i; const t = T.splice(k, 1)[0]; vnow = Math.max(vnow, t.at); t.f(...t.a); return true; };

const fmt = v => typeof v === 'string' ? v : v instanceof Error ? String(v) : (() => { try { return JSON.stringify(v); } catch { return String(v); } })();
const out = lv => (...a) => H.log((lv ? lv + ' ' : '') + a.map(fmt).join(' '));
globalThis.console = { log: out(''), info: out(''), debug: out(''), warn: out('⚠'), error: out('✖'), trace: out('') };

class URLSearchParams {
  constructor(init = '') {
    this._l = [];
    if (typeof init === 'string') { for (const p of init.replace(/^\?/, '').split('&')) if (p) { const i = p.indexOf('='); const d = x => decodeURIComponent(x.replace(/\+/g, ' ')); this._l.push(i < 0 ? [d(p), ''] : [d(p.slice(0, i)), d(p.slice(i + 1))]); } }
    else if (init) for (const [k, v] of (Array.isArray(init) ? init : init instanceof URLSearchParams ? init._l : Object.entries(init))) this._l.push([String(k), String(v)]);
  }
  get size() { return this._l.length; }
  get(k) { const e = this._l.find(x => x[0] === k); return e ? e[1] : null; }
  getAll(k) { return this._l.filter(x => x[0] === k).map(x => x[1]); }
  has(k) { return this._l.some(x => x[0] === k); }
  set(k, v) { this.delete(k); this._l.push([k, String(v)]); }
  append(k, v) { this._l.push([k, String(v)]); }
  delete(k) { this._l = this._l.filter(x => x[0] !== k); }
  forEach(f) { this._l.forEach(([k, v]) => f(v, k, this)); }
  entries() { return this._l[Symbol.iterator](); } [Symbol.iterator]() { return this.entries(); }
  keys() { return this._l.map(x => x[0])[Symbol.iterator](); } values() { return this._l.map(x => x[1])[Symbol.iterator](); }
  toString() { return this._l.map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&'); }
}
class URL {
  constructor(u, base) {
    u = String(u);
    if (base !== undefined && !/^[a-z][a-z0-9+.-]*:/i.test(u)) {
      const b = new URL(base);
      if (u.startsWith('//')) u = b.protocol + u;
      else if (u.startsWith('/')) u = b.origin + u;
      else if (u.startsWith('?')) u = b.origin + b.pathname + u;
      else if (u.startsWith('#')) u = b.origin + b.pathname + b.search + u;
      else u = b.origin + b.pathname.replace(/[^/]*$/, '') + u;
    }
    const m = /^([a-z][a-z0-9+.-]*:)\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(u);
    if (!m) throw new TypeError('Invalid URL: ' + u);
    this.protocol = m[1].toLowerCase(); this.host = m[2]; this.hash = m[5] || '';
    const segs = []; for (const s of (m[3] || '/').split('/').slice(1)) { if (s === '..') segs.pop(); else if (s !== '.') segs.push(s); }
    this.pathname = '/' + segs.join('/');
    this.searchParams = new URLSearchParams(m[4] || '');
  }
  get hostname() { return this.host.replace(/:\d+$/, ''); }
  get port() { const m = /:(\d+)$/.exec(this.host); return m ? m[1] : ''; }
  get origin() { return this.protocol + '//' + this.host; }
  get search() { const s = this.searchParams.toString(); return s ? '?' + s : ''; }
  set search(v) { this.searchParams = new URLSearchParams(v); }
  get href() { return this.origin + this.pathname + this.search + this.hash; }
  toString() { return this.href; } toJSON() { return this.href; }
}
globalThis.URL = URL; globalThis.URLSearchParams = URLSearchParams;

class Headers {
  constructor(h) { this._m = {}; if (h) for (const [k, v] of (h instanceof Headers ? h.entries() : Array.isArray(h) ? h : Object.entries(h))) this.append(k, v); }
  get(k) { return this._m[String(k).toLowerCase()] ?? null; }
  set(k, v) { this._m[String(k).toLowerCase()] = String(v); }
  append(k, v) { k = String(k).toLowerCase(); this._m[k] = k in this._m ? this._m[k] + ', ' + v : String(v); }
  has(k) { return String(k).toLowerCase() in this._m; }
  delete(k) { delete this._m[String(k).toLowerCase()]; }
  forEach(f) { for (const k in this._m) f(this._m[k], k, this); }
  entries() { return Object.entries(this._m)[Symbol.iterator](); } [Symbol.iterator]() { return this.entries(); }
  keys() { return Object.keys(this._m)[Symbol.iterator](); } values() { return Object.values(this._m)[Symbol.iterator](); }
}
const toBytes = b => b == null ? new Uint8Array(0) : b instanceof Uint8Array ? b : b instanceof ArrayBuffer ? new Uint8Array(b) : ArrayBuffer.isView(b) ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : utf8e(b instanceof URLSearchParams ? b.toString() : b);
// Body keeps a string as a string (cheap to hand back to the host) and only encodes to bytes on demand.
class Body {
  _set(b) { if (typeof b === 'string' || b instanceof URLSearchParams) { this._s = String(b); this._u = null; } else { this._s = null; this._u = toBytes(b); } }
  get _b() { if (!this._u) this._u = utf8e(this._s); return this._u; }
  get bodyUsed() { return false; }
  async arrayBuffer() { const u = this._b; return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength); }
  async bytes() { return this._b; }
  async text() { return this._s != null ? this._s : utf8d(this._b); }
  async json() { return JSON.parse(await this.text()); }
  async formData() { return new URLSearchParams(await this.text()); }
}
class Request extends Body {
  constructor(u, o = {}) { super(); this.url = String(u); this.method = (o.method || 'GET').toUpperCase(); this.headers = new Headers(o.headers); this._set(o.body); }
}
class Response extends Body {
  constructor(b, o = {}) {
    super(); this._set(b); this.status = o.status || 200; this.statusText = o.statusText || ''; this.headers = new Headers(o.headers);
    if (typeof b === 'string' && !this.headers.has('content-type')) this.headers.set('content-type', 'text/plain; charset=utf-8');
  }
  get ok() { return this.status >= 200 && this.status < 300; }
  static json(d, o = {}) { const r = new Response(JSON.stringify(d), o); r.headers.set('content-type', 'application/json; charset=utf-8'); return r; }
  static redirect(u, s = 302) { return new Response(null, { status: s, headers: { location: String(u) } }); }
}
globalThis.Headers = Headers; globalThis.Request = Request; globalThis.Response = Response;
globalThis.fetch = async () => { throw new Error('このサンドボックスでは外部ネットワークは使えません'); };

// ---- QuickJS std/os compatible subset over the project's files (/app) ----
const rel = p => { p = String(p); if (!p.startsWith('/')) p = '/app/' + p; const s = []; for (const x of p.split('/')) { if (!x || x === '.') continue; if (x === '..') { s.pop(); continue; } s.push(x); } return s[0] === 'app' ? s.slice(1).join('/') : null; };
const OPEN = new Set();
const sink = f => ({ puts: s => f(String(s)), printf: (...a) => f(a.join('')), flush() { }, close() { return 0; } });
const std = {
  open(path, mode = 'r') {
    const r = rel(path); if (!r) return null;
    if (mode[0] === 'r' && !mode.includes('+')) {
      const s = H.read(r); if (s === undefined) return null; let pos = 0;
      return { readAsString(max) { const o = max ? s.slice(pos, pos + max) : s.slice(pos); pos += o.length; return o; }, getline() { if (pos >= s.length) return null; let i = s.indexOf('\n', pos); if (i < 0) i = s.length; const l = s.slice(pos, i); pos = i + 1; return l; }, getByte() { return pos < s.length ? s.charCodeAt(pos++) : -1; }, eof() { return pos >= s.length; }, tell() { return pos; }, seek(o) { pos = o; return 0; }, close() { return 0; }, flush() { }, puts() { }, printf() { }, error() { return false; } };
    }
    let buf = mode[0] === 'a' || mode.includes('+') ? (H.read(r) ?? '') : '';
    const fl = () => H.write(r, buf);
    if (!fl()) return null;
    const f = { puts(s) { buf += String(s); }, printf(...a) { buf += a.join(''); }, write(b, pos = 0, len) { const u = toBytes(b); buf += utf8d(u.subarray(pos, len == null ? u.length : pos + len)); return len ?? u.length; }, putByte(c) { buf += String.fromCharCode(c); }, flush() { fl(); }, close() { OPEN.delete(f); fl(); return 0; }, readAsString() { return ''; }, getline() { return null; }, eof() { return true; }, tell() { return buf.length; }, error() { return false; } };
    OPEN.add(f); return f;
  },
  loadFile(path) { const r = rel(path); return r ? (H.read(r) ?? null) : null; },
  writeFile(path, data) { const r = rel(path); if (!r) throw new Error('/app の外には書けません'); H.write(r, typeof data === 'string' ? data : utf8d(toBytes(data))); },
  exists(path) { const r = rel(path); return r != null && (r === '' || H.read(r) !== undefined || JSON.parse(H.list()).some(([p]) => p.startsWith(r + '/'))); },
  getenv(k) { return env[k]; },
  strerror(e) { return 'error ' + e; },
  parseExtJSON: s => JSON.parse(s),
  err: sink(s => H.log(s.replace(/\n$/, ''))), out: sink(s => H.log(s.replace(/\n$/, ''))),
  in: { readAsString: () => '', getline: () => null, eof: () => true },
  exit() { throw new Error('exit() は使えません'); },
  gc() { },
  SEEK_SET: 0, SEEK_CUR: 1, SEEK_END: 2,
};
const S_IFMT = 0o170000, S_IFDIR = 0o040000, S_IFREG = 0o100000;
const os = {
  S_IFMT, S_IFDIR, S_IFREG,
  mkdir() { return 0; },
  readdir(path) { const r = rel(path); if (r == null) return [[], -2]; const pre = r ? r + '/' : ''; const n = new Set(); for (const [p] of JSON.parse(H.list())) if (p.startsWith(pre)) n.add(p.slice(pre.length).split('/')[0]); return [['.', '..', ...n], 0]; },
  stat(path) { const r = rel(path); if (r == null) return [null, -2]; if (r === '') return [{ mode: S_IFDIR | 0o755, size: 0, mtime: Date.now() }, 0]; for (const [p, size] of JSON.parse(H.list())) { if (p === r) return [{ mode: S_IFREG | 0o644, size, mtime: Date.now() }, 0]; if (p.startsWith(r + '/')) return [{ mode: S_IFDIR | 0o755, size: 0, mtime: Date.now() }, 0]; } return [null, -2]; },
  remove(path) { const r = rel(path); if (!r) return -1; H.remove(r); return 0; },
  rename(a, b) { const x = rel(a), y = rel(b); if (!x || !y) return -1; H.rename(x, y); return 0; },
  getcwd() { return ['/app', 0]; }, realpath(p) { const r = rel(p); return r == null ? ['', -2] : ['/app' + (r ? '/' + r : ''), 0]; },
  setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: t => clearTimeout(t),
  now: () => Date.now() * 1000, sleep() { }, platform: 'quickjs-wasm',
};
os.lstat = os.stat;
globalThis.std = std; globalThis.os = os;

// .env → process.env (like Glitch)
const env = {};
try { const s = H.read('.env'); if (s) for (const l of s.split('\n')) { const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(l); if (m) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2'); } } catch { }
globalThis.process = { env, platform: 'quickjs', version: 'quickjs-ng' };

const inp = JSON.parse(globalThis.__inp); delete globalThis.__inp;
const send = r => { for (const f of [...OPEN]) f.close(); H.done(JSON.stringify(r)); };
(async () => {
  try {
    const mod = await import('/app/' + inp.entry);
    const h = mod.default;
    const fn = typeof h === 'function' ? h : h && typeof h.fetch === 'function' ? h.fetch.bind(h) : null;
    if (!fn) throw new Error(inp.entry + ' は export default { fetch(request) { ... } } を書いてください');
    const req = new Request(inp.url, { method: inp.method, headers: inp.headers, body: inp.bodyText != null ? inp.bodyText : inp.body ? b64d(inp.body) : null });
    let r = await fn(req, { env, remoteAddress: inp.ip });
    if (!(r instanceof Response)) r = r == null ? new Response('', { status: 204 }) : new Response(typeof r === 'string' ? r : JSON.stringify(r));
    send(r._s != null ? { status: r.status, headers: r.headers._m, text: r._s } : { status: r.status, headers: r.headers._m, body: b64e(r._u) });
  } catch (e) {
    H.log('✖ ' + (e && e.stack ? e + '\n' + e.stack : String(e)));
    send({ status: 500, error: String(e && e.message || e) });
  }
})();
})();
