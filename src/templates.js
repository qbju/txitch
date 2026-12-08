// Project templates (verbatim from txitch/server.js)
export const TPL = {
  hello: {
    label: 'Hello tjs', files: {
      'server.js': `// tjs serve と同じ形：fetch(request) で Response を返す\nexport default {\n  async fetch(request) {\n    const url = new URL(request.url);\n    if (url.pathname === '/api/time') {\n      return Response.json({ now: new Date().toISOString() });\n    }\n    console.log('アクセス', url.pathname);\n    return new Response('こんにちは、txiki.js! 🐟\\nパス: ' + url.pathname + '\\n');\n  },\n};\n`,
      'README.md': '# Hello tjs\n\nserver.js を編集すると右のプレビューが自動で更新されます。\n\n- public/ のファイルはそのまま配信されます\n- .env に書いた値は process.env で読めます（リミックスではコピーされません）\n- 外部ネットワークは使えません（サンドボックス）\n',
      '.env': '# SECRET=ここに秘密の値\n',
    },
  },
  site: {
    label: '静的サイト', files: {
      'index.html': '<!doctype html>\n<html lang="ja">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>My site</title>\n  <link rel="stylesheet" href="style.css">\n</head>\n<body>\n  <h1>やあ 👋</h1>\n  <p>index.html を書き換えてみてください。</p>\n  <button id="b">押す</button>\n  <script src="script.js"></script>\n</body>\n</html>\n',
      'style.css': 'body { font-family: system-ui, sans-serif; max-width: 40rem; margin: 3rem auto; padding: 0 1rem; }\nh1 { color: #e6007e; }\n',
      'script.js': "let n = 0;\ndocument.getElementById('b').onclick = e => { e.target.textContent = `押した: ${++n}`; };\n",
    },
  },
  api: {
    label: 'JSON API + ファイル保存', files: {
      'server.js': `// 小さなメモAPI。.data/notes.json に保存（自分のフォルダ内だけ書けます）\nconst FILE = '/app/.data/notes.json';\nconst load = () => { try { const f = std.open(FILE, 'r'); const s = f.readAsString(); f.close(); return JSON.parse(s); } catch { return []; } };\nconst save = d => { os.mkdir('/app/.data'); const f = std.open(FILE, 'w'); f.puts(JSON.stringify(d)); f.close(); };\n\nexport default {\n  async fetch(req) {\n    const { pathname } = new URL(req.url);\n    if (pathname === '/notes' && req.method === 'POST') {\n      const notes = load();\n      notes.push({ text: (await req.text()).slice(0, 280), at: Date.now() });\n      save(notes);\n      return Response.json({ ok: true, count: notes.length });\n    }\n    if (pathname === '/notes') return Response.json(load());\n    return new Response('POST /notes で追加、GET /notes で一覧');\n  },\n};\n`,
      'public/index.html': '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>notes</title>\n<form id=f><input id=t placeholder="メモ"><button>追加</button></form><ul id=l></ul>\n<script>\nconst B = location.pathname.replace(/[^/]*$/, "");\nconst load = async () => { const d = await (await fetch(B + "notes")).json(); l.innerHTML = d.map(n => `<li>${n.text.replace(/</g,"&lt;")}</li>`).join(""); };\nf.onsubmit = async e => { e.preventDefault(); await fetch(B + "notes", { method: "POST", body: t.value }); t.value = ""; load(); };\nload();\n</script>\n',
    },
  },
};
