import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, one } from './db.js';
import { createApp } from './app.js';
import { seedBase, seedDemo } from './seed.js';
import { ensureCatalog } from './services/phytoCatalog.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbFile = process.env.DB_FILE ?? path.join(root, 'data/gestionale.db');
const db = openDb(dbFile);
const fresh = !one(db, 'SELECT 1 FROM users LIMIT 1');
seedBase(db);
if (fresh && process.env.NO_DEMO !== '1') {
  seedDemo(db);
  console.log('Creati i dati dimostrativi');
}
if (ensureCatalog(db)) console.log('Caricato l\'elenco dei prodotti fitosanitari');

const app = createApp(db, {
  uploadsDir: path.join(root, 'data/uploads'),
  staticDir: process.env.NODE_ENV === 'production' ? path.join(root, 'dist') : undefined,
});
const port = Number(process.env.API_PORT ?? (process.env.NODE_ENV === 'production' ? process.env.PORT ?? 3180 : 3180));
const host = process.env.HOST ?? '0.0.0.0';
app.listen(port, host, () => console.log(`API in ascolto su http://localhost:${port}`));
