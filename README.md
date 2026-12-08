# Txitch

ブラウザでコードを書いて、そのまま `/~<name>/` で公開できる小さな Glitch。Cloudflare Workers で動きます。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/qbju/txitch)

## 特徴

- エディタ・プレビュー・ログ・リミックス
- アカウント不要（編集キーはブラウザに保存）
- ユーザーの `server.js` は Worker 内の QuickJS（wasm）サンドボックスで実行。ネット接続なし、自分のファイルだけ
- 保存先は Durable Object（`STORE`）。D1（`DB`）でも動きます

## 設定

| 変数 | 内容 |
|---|---|
| `CREATE_PASSWORD` | 設定するとプロジェクト作成・リミックスにパスワードが必要 |
| `WILDCARD_DOMAIN` | 例 `tx.example.com`。`<name>.tx.example.com` で各プロジェクトを配信（`*.tx.example.com` のルートが必要） |
| `SANDBOX_MEMORY_MB` | サンドボックスのメモリ上限（既定 32） |
| `SANDBOX_OPS` | 1リクエストの実行量上限（既定 1000） |
| `MAX_PROJECTS` | プロジェクト数の上限（既定 100） |

## 開発

```sh
npm install
npm run build   # ui/ と guest/ を埋め込む
npx wrangler dev
npx wrangler deploy
```

## Arkor

エントリは `src/index.js`。Bindings で Durable Object（Name `STORE`、Module path `src/store.js`、Class `TxStore`）か D1（`DB`）を追加してください。

## License

LICENSE を参照。
