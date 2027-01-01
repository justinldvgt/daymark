import { fileURLToPath } from 'node:url';
import { createApp } from './server.js';
import { Store } from './store.js';

const host = process.env.DAYMARK_HOST || '127.0.0.1';
const port = Number(process.env.DAYMARK_PORT || 4700);
const password = process.env.DAYMARK_PASSWORD || '';
const path = process.env.DAYMARK_DB || fileURLToPath(new URL('../data/daymark.db', import.meta.url));

if (!password && !['127.0.0.1', 'localhost', '::1'].includes(host)) {
  console.error('Set DAYMARK_PASSWORD before making Daymark reachable from other computers.');
  process.exit(1);
}

const store = new Store(path);
const server = createApp(store, { password });
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Set DAYMARK_PORT to another one.` : e.message); process.exit(1); });
server.listen(port, host, () => console.log(`Daymark is running at http://${host === '127.0.0.1' ? 'localhost' : host}:${port}`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { server.close(); server.closeAllConnections(); store.close(); process.exit(0); });
