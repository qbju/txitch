// Entry for `wrangler deploy` to your own Cloudflare account: the app plus the Durable Object class.
// (On Arkor the entry is src/index.js and TxStore is registered from src/store.js on the Bindings page.)
export { default } from './index.js';
export { TxStore } from './store.js';
