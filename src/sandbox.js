// Runs a project's server.js inside QuickJS-ng compiled to wasm, inside this Worker.
// The wasm module is compiled once per isolate (imported as a WebAssembly.Module, so wrangler bundles it);
// every request gets a fresh QuickJS runtime + context with a memory limit and an op budget.
import { newQuickJSWASMModuleFromVariant, newVariant } from 'quickjs-emscripten-core';
import baseVariant from '@jitl/quickjs-ng-wasmfile-release-sync';
import wasmModule from './vendor/quickjs-ng.wasm'; // copied from @jitl/quickjs-ng-wasmfile-release-sync by scripts/embed.mjs
import { BOOT } from './generated.js';

let qjsP = null;
export const getQuickJS = () => (qjsP ||= newQuickJSWASMModuleFromVariant(newVariant(baseVariant, { wasmModule })).catch(e => { qjsP = null; throw e; }));

const te = new TextEncoder(), td = new TextDecoder();
const normalize = (base, req) => {
  if (!req.startsWith('/') && !req.startsWith('./') && !req.startsWith('../')) throw new Error(`モジュール "${req}" は使えません（プロジェクト内のファイルだけ import できます）`);
  const dir = req.startsWith('/') ? '' : (base.startsWith('/app/') ? base : '/app/').replace(/[^/]*$/, '');
  const s = []; for (const x of (dir + req).split('/')) { if (!x || x === '.') continue; if (x === '..') { s.pop(); continue; } s.push(x); }
  if (s[0] !== 'app') throw new Error('/app の外は import できません');
  return '/' + s.join('/');
};

/**
 * @param {object} o
 * @param {Map<string,Uint8Array>} o.files  project files (path -> bytes); mutated by user writes
 * @param {object} o.input  { entry, url, method, headers, bodyText?, body?, ip }
 * @param {object} o.lim  { memMB, ops, file, project }
 * @returns {{ result: object|null, logs: string[], writes: Map<string, Uint8Array|null>, timedOut: boolean, oom: boolean, error?: string, stats: object }}
 */
export async function runUser({ files, input, lim }) {
  const QuickJS = await getQuickJS();
  const logs = [], writes = new Map();
  let result = null, timedOut = false, ticks = 0, logBytes = 0;
  const total = () => { let t = 0; for (const v of files.values()) t += v.length; return t; };
  const rt = QuickJS.newRuntime();
  rt.setMemoryLimit(lim.memMB * 1024 * 1024);
  rt.setMaxStackSize(1024 * 1024);
  // Date.now() does not advance during CPU work inside a Worker, so the deadline is an op budget:
  // QuickJS calls this every ~10k bytecode ops.
  rt.setInterruptHandler(() => { if (++ticks > lim.ops) { timedOut = true; return true; } return false; });
  rt.setModuleLoader(name => {
    const p = name.replace(/^\/app\//, ''); const d = files.get(p);
    if (!d) return { error: new Error('モジュールが見つかりません: ' + name) };
    return td.decode(d);
  }, (base, req) => normalize(base, req));
  const vm = rt.newContext();
  let error;
  try {
    const host = vm.newObject();
    const fn = (name, f) => { const h = vm.newFunction(name, f); vm.setProp(host, name, h); h.dispose(); };
    fn('read', p => { const d = files.get(vm.getString(p)); return d ? vm.newString(td.decode(d)) : vm.undefined; });
    fn('write', (p, s) => {
      const path = vm.getString(p), data = te.encode(vm.getString(s));
      const old = files.get(path);
      if (data.length > lim.file || total() - (old ? old.length : 0) + data.length > lim.project * 2) { logs.push(['sys', `⚠ ${path} は大きすぎるので保存しませんでした`]); return vm.false; }
      files.set(path, data); writes.set(path, data); return vm.true;
    });
    fn('remove', p => { const path = vm.getString(p); for (const k of [...files.keys()]) if (k === path || k.startsWith(path + '/')) { files.delete(k); writes.set(k, null); } return vm.undefined; });
    fn('rename', (a, b) => { const x = vm.getString(a), y = vm.getString(b); const d = files.get(x); if (d) { files.delete(x); writes.set(x, null); files.set(y, d); writes.set(y, d); } return vm.undefined; });
    fn('list', () => vm.newString(JSON.stringify([...files].map(([p, d]) => [p, d.length]))));
    fn('log', s => { const t = vm.getString(s); logBytes += t.length; if (logBytes < 64 * 1024) logs.push(['out', t]); return vm.undefined; });
    fn('done', s => { try { result = JSON.parse(vm.getString(s)); } catch { result = null; } return vm.undefined; });
    vm.setProp(vm.global, '__host', host); host.dispose();
    const inp = vm.newString(JSON.stringify(input)); vm.setProp(vm.global, '__inp', inp); inp.dispose();

    const r = vm.evalCode(BOOT, 'boot.js');
    if (r.error) { error = fmtErr(vm, r.error); r.error.dispose(); } else r.value.dispose();
    // Event loop: drain microtasks, then fire the earliest (virtual) timer, until done.
    for (let guard = 0; !error && !result && guard < 10000; guard++) {
      const j = rt.executePendingJobs(-1);
      if (j.error) { error = fmtErr(vm, j.error); j.error.dispose(); break; }
      if (result || timedOut) break;
      const t = vm.evalCode('__tick()');
      if (t.error) { error = fmtErr(vm, t.error); t.error.dispose(); break; }
      const more = vm.dump(t.value); t.value.dispose();
      if (!more && !rt.hasPendingJob()) break;
    }
  } catch (e) {
    error = String(e && e.message || e);
  } finally {
    try { vm.dispose(); } catch { }
    try { rt.dispose(); } catch { }
  }
  const oom = /out of memory|memory/i.test(error || '');
  return { result, logs, writes, timedOut, oom, error, stats: { ticks } };
}
function fmtErr(vm, h) {
  try { const e = vm.dump(h); return e && typeof e === 'object' ? (e.message || e.name || JSON.stringify(e)) + (e.stack ? '\n' + e.stack : '') : String(e); } catch { return 'error'; }
}
// Instantiate the wasm during isolate startup (global scope), not inside the first request's CPU budget.
getQuickJS().catch(() => { });
