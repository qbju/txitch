// CPU estimate of one sandboxed request in Node (same QuickJS-ng wasm and sandbox code as the Worker).
import { readFileSync, writeFileSync } from 'node:fs';
const root = new URL('..', import.meta.url).pathname;
let src = readFileSync(root + 'src/sandbox.js', 'utf8')
  .replace(/import wasmModule from .*\n/, `import { readFileSync as __r } from 'node:fs';\nconst wasmModule = new WebAssembly.Module(__r(${JSON.stringify(root + 'src/vendor/quickjs-ng.wasm')}));\n`)
  .replace("'./generated.js'", JSON.stringify(root + 'src/generated.js'));
writeFileSync(root + 'test/.sandbox-node.mjs', src);
process.chdir(root);
const { runUser, getQuickJS } = await import(root + 'test/.sandbox-node.mjs');
const { TPL } = await import(root + 'src/templates.js');
const te = new TextEncoder();
const files = () => new Map(Object.entries(TPL.hello.files).map(([p, c]) => [p, te.encode(c)]));
const input = { entry: 'server.js', url: 'https://x/', method: 'GET', headers: { accept: '*/*' }, ip: '1.2.3.4' };
const lim = { memMB: 48, ops: 3000, file: 1 << 20, project: 4 << 20 };
let t = performance.now(); await getQuickJS(); console.log('module init (instantiate wasm)', (performance.now() - t).toFixed(2), 'ms');
const times = [];
for (let i = 0; i < 60; i++) { t = performance.now(); const r = await runUser({ files: files(), input, lim }); times.push(performance.now() - t); if (i === 0) console.log('first run', times[0].toFixed(2), 'ms', r.result && r.result.status, r.error || ''); }
times.sort((a, b) => a - b); console.log('runUser p50', times[30].toFixed(2), 'ms  p90', times[54].toFixed(2), 'ms  min', times[0].toFixed(2));
// breakdown: bare runtime+context create/dispose
const Q = await getQuickJS(); const bt = [];
for (let i = 0; i < 60; i++) { t = performance.now(); const rt = Q.newRuntime(); const vm = rt.newContext(); vm.dispose(); rt.dispose(); bt.push(performance.now() - t); }
bt.sort((a, b) => a - b); console.log('bare newRuntime+newContext+dispose p50', bt[30].toFixed(2), 'ms');
const et = []; const BOOT = (await import(root + 'src/generated.js')).BOOT;
for (let i = 0; i < 60; i++) { const rt = Q.newRuntime(); const vm = rt.newContext(); t = performance.now(); const r = vm.evalCode('(()=>{' + BOOT.length + '})()'); r.value?.dispose(); const c = vm.evalCode('function f(){}' + '/*' + 'x'.repeat(10) + '*/'); c.value?.dispose(); et.push(performance.now() - t); vm.dispose(); rt.dispose(); }
