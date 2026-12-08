// Storage operations, written once against a tiny SQL interface { all(sql, ...params) -> rows[] }.
// They run inside the TxStore Durable Object (SQLite, single instance 'main') or, as a fallback,
// directly against a D1 database. Every op returns plain structured-cloneable data.
export const LIM = { file: 1 << 20, project: 4 << 20, files: 300, projects: 100, body: 1 << 20, logs: 300 };

export const SCHEMA = [
  `create table if not exists tx_meta (name text primary key, data text not null)`,
  `create table if not exists tx_files (project text not null, path text not null, data blob, size integer not null, mtime integer not null, primary key (project, path))`,
  `create table if not exists tx_logs (id integer primary key autoincrement, project text not null, t integer not null, kind text not null, line text not null)`,
  `create index if not exists tx_logs_p on tx_logs (project, id)`,
];

export const u8 = v => v == null ? null : v instanceof Uint8Array ? v : v instanceof ArrayBuffer ? new Uint8Array(v) : Array.isArray(v) ? Uint8Array.from(v) : ArrayBuffer.isView(v) ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : new TextEncoder().encode(String(v));
const ab = v => { const u = u8(v); return u.byteOffset === 0 && u.byteLength === u.buffer.byteLength ? u.buffer : u.slice().buffer; };
const esc = p => p.replace(/[%_\\]/g, '\\$&');
const fail = (error, status = 400) => ({ error, status });

async function metaGet(db, name) { const r = await db.all('select data from tx_meta where name = ?', name); return r.length ? JSON.parse(r[0].data) : null; }
async function metaPut(db, m) { await db.all('insert into tx_meta (name, data) values (?, ?) on conflict (name) do update set data = excluded.data', m.name, JSON.stringify(m)); }
async function sizeOf(db, name) { const r = await db.all('select count(*) as c, coalesce(sum(size), 0) as b from tx_files where project = ?', name); return { count: r[0].c, bytes: r[0].b }; }
async function addLogs(db, name, lines) {
  const now = Date.now();
  for (const [kind, text] of lines) for (const line of String(text).split('\n')) if (line.trim()) await db.all('insert into tx_logs (project, t, kind, line) values (?, ?, ?, ?)', name, now, kind, line.slice(0, 2000));
  await db.all('delete from tx_logs where project = ? and id <= (select id from tx_logs where project = ? order by id desc limit 1 offset ?)', name, name, LIM.logs);
}

export const OPS = {
  metaGet,
  async metaAll(db) { return (await db.all('select data from tx_meta')).map(r => JSON.parse(r.data)); },
  async metaMany(db, names) { const o = []; for (const n of names) { const m = await metaGet(db, n); if (m) o.push(m); } return o; },
  async metaPatch(db, name, patch) { const m = await metaGet(db, name); if (!m) return null; Object.assign(m, patch, { updated: Date.now() }); await metaPut(db, m); return m; },
  async createProject(db, m, files, maxProjects) {
    const c = (await db.all('select count(*) as c from tx_meta'))[0].c;
    if (c >= (maxProjects || LIM.projects)) return fail('サーバーのプロジェクト数が上限です', 507);
    if (await metaGet(db, m.name)) return fail('taken', 409);
    const now = Date.now();
    for (const [p, d] of files) { const u = u8(d); await db.all('insert into tx_files (project, path, data, size, mtime) values (?, ?, ?, ?, ?)', m.name, p, ab(u), u.length, now); }
    await metaPut(db, m);
    return { ok: true };
  },
  async listFiles(db, name) { return (await db.all('select path, size, mtime from tx_files where project = ? order by path', name)).map(r => ({ path: r.path, size: r.size, mtime: r.mtime })); },
  async getFile(db, name, path) { const r = await db.all('select data from tx_files where project = ? and path = ?', name, path); return r.length ? ab(r[0].data ?? new Uint8Array(0)) : null; },
  async hasFile(db, name, path) { return (await db.all('select 1 as x from tx_files where project = ? and path = ?', name, path)).length > 0; },
  async allFiles(db, name) { return (await db.all('select path, data from tx_files where project = ?', name)).map(r => [r.path, ab(r.data ?? new Uint8Array(0))]); },
  async putFile(db, name, path, data) {
    const u = u8(data); if (u.length > LIM.file) return fail('1ファイル1MBまでです', 413);
    const s = await sizeOf(db, name);
    const old = await db.all('select size from tx_files where project = ? and path = ?', name, path);
    const prefix = await db.all("select 1 as x from tx_files where project = ? and path like ? escape '\\' limit 1", name, esc(path) + '/%');
    if (prefix.length) return fail('同名のフォルダがあります', 409);
    if (!old.length && s.count >= LIM.files) return fail('ファイル数の上限です', 413);
    if (s.bytes - (old.length ? old[0].size : 0) + u.length > LIM.project) return fail('プロジェクト容量(4MB)の上限です', 413);
    await db.all('insert into tx_files (project, path, data, size, mtime) values (?, ?, ?, ?, ?) on conflict (project, path) do update set data = excluded.data, size = excluded.size, mtime = excluded.mtime', name, path, ab(u), u.length, Date.now());
    await OPS.metaPatch(db, name, {});
    return { ok: true, size: u.length };
  },
  async delFile(db, name, path) { await db.all("delete from tx_files where project = ? and (path = ? or path like ? escape '\\')", name, path, esc(path) + '/%'); await OPS.metaPatch(db, name, {}); return { ok: true }; },
  async renameFile(db, name, from, to) {
    if ((await db.all("select 1 as x from tx_files where project = ? and (path = ? or path like ? escape '\\') limit 1", name, to, esc(to) + '/%')).length) return fail('同名のファイルがあります', 409);
    const rows = await db.all("select path from tx_files where project = ? and (path = ? or path like ? escape '\\')", name, from, esc(from) + '/%');
    if (!rows.length) return fail('ファイルがありません', 404);
    for (const r of rows) await db.all('update tx_files set path = ?, mtime = ? where project = ? and path = ?', to + r.path.slice(from.length), Date.now(), name, r.path);
    await OPS.metaPatch(db, name, {});
    return { ok: true };
  },
  async delProject(db, name) { await db.all('delete from tx_files where project = ?', name); await db.all('delete from tx_logs where project = ?', name); await db.all('delete from tx_meta where name = ?', name); return { ok: true }; },
  async renameProject(db, name, to) {
    if (await metaGet(db, to)) return fail('その名前は使われています', 409);
    const m = await metaGet(db, name); if (!m) return fail('プロジェクトがありません', 404);
    await db.all('update tx_files set project = ? where project = ?', to, name);
    await db.all('delete from tx_logs where project = ?', name);
    await db.all('delete from tx_meta where name = ?', name);
    m.name = to; m.updated = Date.now(); await metaPut(db, m);
    return { ok: true, meta: m };
  },
  // One round trip for /~name/...: meta, a static file if one matches, and (when the sandbox must run) every file.
  async appLookup(db, name, rel, isGet) {
    const m = await metaGet(db, name); if (!m) return { missing: true };
    const hasServer = await OPS.hasFile(db, name, 'server.js');
    if (rel && isGet) {
      let f = await OPS.getFile(db, name, 'public/' + rel);
      if (f) return { file: f, path: 'public/' + rel };
      if (!hasServer && rel !== 'server.js') { f = await OPS.getFile(db, name, rel); if (f) return { file: f, path: rel }; }
    }
    if (!hasServer) return { none: true };
    return { files: await OPS.allFiles(db, name) };
  },
  // After a sandbox run: persist the files user code wrote (limits like the original syncBack) and its log lines.
  async commitRun(db, name, writes, lines) {
    if (!(await metaGet(db, name))) return { ok: false };
    for (const [p, d] of writes) {
      if (d == null) { await db.all('delete from tx_files where project = ? and path = ?', name, p); continue; }
      const u = u8(d);
      if (u.length > LIM.file || (await sizeOf(db, name)).bytes > LIM.project * 2) { lines.push(['sys', `⚠ ${p} は大きすぎるので保存しませんでした`]); continue; }
      await db.all('insert into tx_files (project, path, data, size, mtime) values (?, ?, ?, ?, ?) on conflict (project, path) do update set data = excluded.data, size = excluded.size, mtime = excluded.mtime', name, p, ab(u), u.length, Date.now());
    }
    if (lines.length) await addLogs(db, name, lines);
    return { ok: true };
  },
  addLogs,
  async getLogs(db, name, since) { return (await db.all('select id, t, kind, line from tx_logs where project = ? and id > ? order by id', name, since || 0)).map(r => ({ id: r.id, t: r.t, kind: r.kind, line: r.line })); },
};
