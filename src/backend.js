// Picks the storage backend from env: a Durable Object namespace bound as STORE (Cloudflare, preferred),
// or a D1 database bound as DB (fallback, e.g. on Arkor where managed D1 is available to fetch handlers).
import { OPS, SCHEMA } from './ops.js';

let d1Ready = null;
export function backend(env) {
  const ns = env.STORE || env.TX_STORE;
  if (ns && typeof ns.idFromName === 'function') {
    const stub = ns.get(ns.idFromName('main'));
    return { kind: 'durable-object', call: (name, ...a) => stub.op(name, ...a) };
  }
  const d1 = env.DB || env.TX_DB;
  if (d1 && typeof d1.prepare === 'function') {
    const db = { all: async (q, ...p) => (await d1.prepare(q).bind(...p.map(v => v === undefined ? null : v)).all()).results || [] };
    return {
      kind: 'd1',
      call: async (name, ...a) => {
        d1Ready ||= d1.batch(SCHEMA.map(s => d1.prepare(s))).catch(e => { d1Ready = null; throw e; });
        await d1Ready;
        return OPS[name](db, ...structuredClone(a));
      },
    };
  }
  return null;
}
