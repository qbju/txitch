// TxStore: the Durable Object that holds every project (meta, files, logs) in its SQLite storage.
// One instance, idFromName('main'). Called over Workers RPC: stub.op(name, ...args).
import { DurableObject } from 'cloudflare:workers';
import { OPS, SCHEMA } from './ops.js';

export class TxStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    for (const s of SCHEMA) sql.exec(s);
    this.db = { all: (q, ...p) => sql.exec(q, ...p).toArray() };
  }
  async op(name, ...args) {
    const f = OPS[name]; if (!f) throw new Error('unknown op ' + name);
    // Ops only await synchronous SQLite calls, so each one runs atomically inside this object.
    return await f(this.db, ...args);
  }
}
