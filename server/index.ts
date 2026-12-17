import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, one } from './db.js';
import { createApp } from './app.js';
import { seedBase, seedDemo } from './seed.js';
import { ensureCatalog } from './services/phytoCatalog.js';
import { seedFleetDdtDemo } from './seedFleetDdt.js';
import { linkLegacyNames } from './services/customers.js';
import { loadUser } from './services/auth.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbFile = process.env.DB_FILE ?? path.join(root, 'data/gestionale.db');
const db = openDb(dbFile);
const fresh = !one(db, 'SELECT 1 FROM users LIMIT 1');
seedBase(db);
if (fresh && process.env.NO_DEMO !== '1') {
  seedDemo(db);
  console.log('Creati i dati dimostrativi');
}
// Demo di parco macchine e registro DDT: solo su un database demo che non li ha ancora
if (process.env.NO_DEMO !== '1' && seedFleetDdtDemo(db, path.join(root, 'data/uploads'))) console.log('Creati i dati dimostrativi di parco macchine e DDT');
// Clienti §5.3: vendite e prenotazioni con il solo nome si collegano alle schede (ripetibile, tocca solo i non collegati)
{
  const adminId = one(db, 'SELECT u.id FROM users u JOIN profiles p ON p.id = u.profile_id WHERE p.is_admin = 1 ORDER BY u.id LIMIT 1')?.id;
  const sys = adminId ? loadUser(db, adminId) : null;
  if (sys) {
    const r = linkLegacyNames(db, sys);
    if (r.linked) console.log(`Clienti: collegati ${r.linked} documenti alle schede (${r.created} schede nuove, ${r.pending} da collegare)`);
  }
}
if (ensureCatalog(db)) console.log('Caricato l\'elenco dei prodotti fitosanitari');

const app = createApp(db, {
  uploadsDir: path.join(root, 'data/uploads'),
  staticDir: process.env.NODE_ENV === 'production' ? path.join(root, 'dist') : undefined,
});
const port = Number(process.env.API_PORT ?? (process.env.NODE_ENV === 'production' ? process.env.PORT ?? 3180 : 3180));
const host = process.env.HOST ?? '0.0.0.0';
app.listen(port, host, () => console.log(`API in ascolto su http://localhost:${port}`));
