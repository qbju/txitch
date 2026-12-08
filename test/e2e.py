#!/usr/bin/env python3
"""End-to-end check against a running Txitch (BASE env, default http://127.0.0.1:8787). Deletes its projects at the end."""
import os, sys, json, time, requests
B = os.environ.get('BASE', 'http://127.0.0.1:8787').rstrip('/')
S = requests.Session(); S.trust_env = 'workers.dev' in B
ok_all = True
def chk(label, cond, extra=''):
    global ok_all; ok_all &= bool(cond); print(('PASS ' if cond else 'FAIL ') + label, extra)
r = S.get(B + '/'); chk('GET / 200', r.status_code == 200 and 'Txitch' in r.text)
r = S.get(B + '/dashboard'); chk('GET /dashboard 200', r.status_code == 200)
r = S.get(B + '/new', allow_redirects=False); chk('/new 302', r.status_code == 302 and r.headers.get('location') == '/dashboard/new')
r = S.get(B + '/assets/glitch.css?v=3'); chk('assets ?v=3', r.status_code == 200 and 'css' in r.headers['content-type'])
r = S.get(B + '/favicon.svg?v=3'); chk('favicon', r.status_code == 200)
r = S.get(B + '/edit/foo-bar'); chk('/edit/:name', r.status_code == 200)
r = S.get(B + '/api/templates'); chk('templates', r.status_code == 200 and len(r.json()) == 3, r.text[:120])
made = []
r = S.post(B + '/api/new', json={'template': 'hello'}); d = r.json(); chk('create hello', r.status_code == 200 and d.get('key'), r.text[:200])
name, key = d['name'], d['key']; made.append((name, key)); H = {'x-key': key}
r = S.get(B + f'/~{name}/'); chk('run server.js', r.status_code == 200 and 'こんにちは' in r.text, repr(r.text[:80]))
chk('app CSP header', 'sandbox' in r.headers.get('content-security-policy', '') and r.headers.get('x-content-type-options') == 'nosniff')
r = S.get(B + f'/~{name}/api/time'); chk('json route', r.status_code == 200 and 'now' in r.json())
r = S.get(B + f'/~{name}', allow_redirects=False); chk('/~name 301', r.status_code == 301)
srv = '''import { add } from './lib.js';
export default { async fetch(req) {
  const u = new URL(req.url);
  if (u.pathname === '/net') { try { await fetch('https://example.com'); return new Response('NET-OPEN'); } catch (e) { return new Response('blocked: ' + e.message); } }
  if (u.pathname === '/env') return Response.json({ s: process.env.SECRET });
  if (u.pathname === '/loop') { while (true) {} }
  if (u.pathname === '/mem') { const a = []; while (true) a.push('x'.repeat(1e5) + a.length); }
  if (u.pathname === '/write') { const f = std.open('/app/.data/c.txt', 'w'); f.puts('hits=' + add(40, 2)); f.close(); return new Response('wrote'); }
  if (u.pathname === '/read') return new Response(std.loadFile('/app/.data/c.txt') || 'none');
  if (u.pathname === '/escape') return new Response(String(std.loadFile('/etc/passwd')) + ' ' + String(std.loadFile('/app/../../etc/passwd')));
  if (u.pathname === '/timer') { await new Promise(r => setTimeout(r, 50)); return new Response('timer ok'); }
  if (req.method === 'POST') return new Response('echo:' + await req.text());
  console.log('hello-log', u.pathname);
  return new Response('v2 ' + add(1, 2));
} };'''
r = S.put(B + f'/api/p/{name}/file?path=server.js', data=srv.encode(), headers=H); chk('edit with key', r.status_code == 200, r.text)
r = S.put(B + f'/api/p/{name}/file?path=lib.js', data=b'export const add = (a, b) => a + b;', headers=H); chk('add lib.js', r.status_code == 200)
r = S.put(B + f'/api/p/{name}/file?path=.env', data=b'SECRET=sekrit\n', headers=H); chk('put .env', r.status_code == 200)
r = S.put(B + f'/api/p/{name}/file?path=server.js', data=b'x', headers={'x-key': 'wrong'}); chk('wrong key 403', r.status_code == 403)
r = S.put(B + f'/api/p/{name}/file?path=server.js', data=b'x'); chk('no key 403', r.status_code == 403)
r = S.get(B + f'/~{name}/'); chk('edited server + import', r.text == 'v2 3', repr(r.text))
r = S.get(B + f'/~{name}/net'); chk('fetch blocked', r.text.startswith('blocked'), r.text)
r = S.get(B + f'/~{name}/env'); chk('.env -> process.env', r.json().get('s') == 'sekrit')
r = S.post(B + f'/~{name}/x', data='hi'); chk('POST body', r.text == 'echo:hi', r.text)
r = S.get(B + f'/~{name}/timer'); chk('setTimeout', r.text == 'timer ok', r.text)
r = S.get(B + f'/~{name}/write'); chk('write', r.text == 'wrote', r.text)
r = S.get(B + f'/~{name}/read'); chk('persisted write', r.text == 'hits=42', r.text)
r = S.get(B + f'/~{name}/escape'); chk('no escape from /app', r.text == 'null null', r.text)
r = S.get(B + f'/~{name}/loop'); chk('infinite loop stopped', r.status_code in (504,) , f'{r.status_code} {r.text[:80]}')
r = S.get(B + f'/~{name}/mem'); chk('memory limit', r.status_code in (500, 502, 504) and 'memory' in r.text, f'{r.status_code} {r.text[:80]}')
r = S.get(B + f'/~{name}/'); chk('still works after loop/mem', r.text == 'v2 3', repr(r.text))
time.sleep(1.5)
r = S.get(B + f'/api/p/{name}/logs?since=0', headers=H); L = r.json() if r.ok else []
chk('logs captured', any('hello-log' in l['line'] for l in L) and any(l['kind'] == 'req' for l in L), str([l['line'] for l in L][-6:]))
r = S.get(B + f'/api/p/{name}/logs', headers={'x-key': 'bad'}); chk('logs need key', r.status_code == 403)
r = S.get(B + f'/api/p/{name}'); d = r.json(); chk('public project view hides .env', not any(f['path'] == '.env' for f in d['files']) and d['canEdit'] is False)
r = S.get(B + f'/api/p/{name}/file?path=.env'); chk('.env 403 without key', r.status_code == 403)
r = S.post(B + f'/api/p/{name}/remix'); d = r.json(); chk('remix', r.status_code == 200 and d.get('remixOf') == name, r.text[:200])
if d.get('name'):
    made.append((d['name'], d['key'])); r2 = S.get(B + f"/api/p/{d['name']}", headers={'x-key': d['key']}); fs = [f['path'] for f in r2.json()['files']]
    chk('remix drops .env/.data', '.env' not in fs and not any(p.startswith('.data/') for p in fs) and 'lib.js' in fs, str(fs))
    r = S.get(B + f"/~{d['name']}/"); chk('remix runs', r.text == 'v2 3', r.text)
r = S.post(B + '/api/new', json={'template': 'site'}); d = r.json(); made.append((d['name'], d['key']))
r = S.get(B + f"/~{d['name']}/"); chk('static site index.html', r.status_code == 200 and 'My site' in r.text)
r = S.get(B + f"/~{d['name']}/style.css"); chk('static css', 'css' in r.headers.get('content-type', ''))
r = S.post(B + '/api/new', json={'template': 'api'}); d = r.json(); made.append((d['name'], d['key']))
r = S.post(B + f"/~{d['name']}/notes", data='memo1'); chk('api template POST (std/os)', r.ok and r.json().get('count') == 1, r.text[:200])
r = S.get(B + f"/~{d['name']}/notes"); chk('api template GET', r.ok and r.json()[0]['text'] == 'memo1', r.text[:200])
r = S.get(B + f"/~{d['name']}/"); chk('api template public/index.html', 'notes' in r.text)
r = S.get(B + '/api/recent'); chk('recent', r.ok and any(x['name'] == name for x in r.json()))
r = S.get(B + f'/api/projects?names={name},nope-zz'); chk('projects?names', r.ok and len(r.json()) == 1)
r = S.patch(B + f'/api/p/{name}/meta', json={'desc': 'hello'}, headers=H); chk('meta patch', r.ok and r.json()['desc'] == 'hello')
r = S.post(B + f'/api/p/{name}/file?path=lib.js', json={'to': 'lib2.js'}, headers=H); chk('rename file', r.ok, r.text)
r = S.delete(B + f'/api/p/{name}/file?path=lib2.js', headers=H); chk('delete file', r.ok)
if os.environ.get('KEEP') != '1':
    for n, k in made:
        r = S.delete(B + f'/api/p/{n}', headers={'x-key': k}); chk('cleanup ' + n, r.ok)
    r = S.get(B + f'/api/p/{name}'); chk('deleted', r.status_code == 404)
else:
    print('KEPT', json.dumps(made))
print('ALL OK' if ok_all else 'SOME FAILED'); sys.exit(0 if ok_all else 1)
