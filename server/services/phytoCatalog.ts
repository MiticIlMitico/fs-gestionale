// Catalogo dei prodotti fitosanitari ammessi in Italia: elenco aperto del Ministero della Salute (licenza IODL 2.0).
// È un elenco da consultare: le giacenze stanno nei materiali del magazzino «fitosanitari», collegati per n. di registrazione.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { DB, all, one, run, tx } from '../db.js';
import { User, requirePerm, fail } from '../domain/permissions.js';
import { CATALOG_STATES, CatalogRow, catalogState, normRegistration, parseMinistryCsv, searchTerms } from '../domain/phytoRegister.js';
import { checkDate, logChange, today } from './core.js';
import { getSetting, setSetting } from './indirect.js';

const HOST = 'https://www.dati.salute.gov.it';
export const CATALOG_PAGE = `${HOST}/it/dataset/fitosanitari/`;
/** Data dell'elenco incluso nel programma (server/assets) */
const BUNDLED_DATE = '2026-12-14';
const DATE_KEY = 'phyto_catalog_date';

const FIELDS = ['name', 'holder', 'category', 'formulation', 'active_substances', 'content', 'parallel_import', 'status', 'registered_on', 'expires_on', 'revoked_on', 'revoke_reason'] as const;
/** Campi che si possono correggere a mano */
const EDITABLE = ['name', 'active_substances', 'status', 'expires_on', 'revoked_on', 'notes'] as const;

/** Inserisce o aggiorna l'elenco. I campi corretti a mano (`edited`) restano come li ha scritti l'utente. */
export function loadCatalog(db: DB, rows: CatalogRow[], date: string) {
  return tx(db, () => {
    const edited = new Map(all(db, "SELECT registration_no, edited FROM phyto_catalog WHERE edited <> '[]'").map((r) => [r.registration_no as string, JSON.parse(r.edited) as string[]]));
    const before = Number(one(db, 'SELECT COUNT(*) c FROM phyto_catalog').c);
    const upsert = db.prepare(`INSERT INTO phyto_catalog (registration_no, ${FIELDS.join(', ')}) VALUES (?, ${FIELDS.map(() => '?').join(', ')})
      ON CONFLICT(registration_no) DO UPDATE SET ${FIELDS.map((f) => `${f} = excluded.${f}`).join(', ')}`);
    for (const r of rows) {
      const keep = edited.get(r.registration_no);
      if (!keep) upsert.run(r.registration_no, ...FIELDS.map((f) => r[f]));
      else {
        const set = FIELDS.filter((f) => !keep.includes(f));
        run(db, `UPDATE phyto_catalog SET ${set.map((f) => `${f} = ?`).join(', ')} WHERE registration_no = ?`, ...set.map((f) => r[f]), r.registration_no);
      }
    }
    setSetting(db, DATE_KEY, date);
    const total = Number(one(db, 'SELECT COUNT(*) c FROM phyto_catalog').c);
    return { total, added: total - before, date };
  });
}

/** Al primo avvio riempie il catalogo con l'elenco incluso. Restituisce true se l'ha caricato. */
export function ensureCatalog(db: DB) {
  if (one(db, 'SELECT 1 FROM phyto_catalog LIMIT 1')) return false;
  const parsed = parseMinistryCsv(zlib.gunzipSync(fs.readFileSync(new URL('../assets/prodotti-fitosanitari.csv.gz', import.meta.url))).toString('utf8'));
  if ('error' in parsed) throw new Error(parsed.error);
  loadCatalog(db, parsed.rows, BUNDLED_DATE);
  return true;
}

export function searchCatalog(db: DB, user: User, f: { q?: string; state?: string; category?: string; limit?: string | number }) {
  requirePerm(user, 'fitosanitario');
  const t = today();
  const words = String(f.q ?? '').trim().split(/\s+/).filter(Boolean);
  const where: string[] = [];
  const p: any[] = [];
  for (const w of words) {
    const terms = searchTerms(w);
    where.push(`(${terms.map(() => "instr(upper(registration_no || ' ' || name || ' ' || COALESCE(active_substances,'') || ' ' || COALESCE(holder,'')), ?) > 0").join(' OR ')})`);
    p.push(...terms);
  }
  if (f.category) (where.push('category = ?'), p.push(f.category));
  const rows = all(db, `SELECT * FROM phyto_catalog ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY name, registration_no`, ...p)
    .map((r) => ({ ...r, state: catalogState(r as any, t), edited: JSON.parse(r.edited) as string[] }) as any);
  const counts = Object.fromEntries(CATALOG_STATES.map((s) => [s, 0])) as Record<string, number>;
  for (const r of rows) counts[r.state]++;
  const shown = (CATALOG_STATES as readonly string[]).includes(f.state ?? '') ? rows.filter((r) => r.state === f.state) : rows;
  const limit = Math.min(Math.max(Number(f.limit) || 50, 1), 500);
  // Prodotti già nel magazzino dell'azienda
  const mine = new Map<string, { id: number; description: string }>();
  for (const m of all(db, "SELECT id, description, attrs FROM materials WHERE warehouse_code = 'fitosanitari' AND archived = 0")) {
    const reg = normRegistration(JSON.parse(m.attrs || '{}').registration_no);
    if (reg && !mine.has(reg)) mine.set(reg, { id: m.id, description: m.description });
  }
  return {
    date: getSetting(db, DATE_KEY, ''), page: CATALOG_PAGE, counts, found: shown.length,
    categories: all(db, 'SELECT category, COUNT(*) c FROM phyto_catalog WHERE category IS NOT NULL GROUP BY category ORDER BY c DESC').map((c) => c.category as string),
    rows: shown.slice(0, limit).map((r) => ({ ...r, material: mine.get(r.registration_no) ?? null })),
  };
}

/** Correzione a mano di una voce: resta anche dopo gli aggiornamenti dell'elenco. */
export function editCatalogEntry(db: DB, user: User, registrationNo: string, inp: Record<string, any>) {
  requirePerm(user, 'fitosanitario');
  return tx(db, () => {
    const r = one(db, 'SELECT * FROM phyto_catalog WHERE registration_no = ?', registrationNo);
    if (!r) fail('Prodotto non trovato nell\'elenco', 404);
    const edited = new Set<string>(JSON.parse(r.edited));
    for (const k of EDITABLE) {
      if (inp[k] === undefined) continue;
      let v: string | null = String(inp[k] ?? '').trim() || null;
      if (!v && (k === 'name' || k === 'status')) fail(k === 'name' ? 'Il nome non può essere vuoto' : 'Lo stato non può essere vuoto');
      if (v && k.endsWith('_on')) v = checkDate(v, k === 'expires_on' ? 'Scadenza' : 'Data di revoca');
      if ((r[k] ?? null) === v) continue;
      run(db, `UPDATE phyto_catalog SET ${k} = ? WHERE registration_no = ?`, v, registrationNo);
      logChange(db, user, 'phyto_catalog', registrationNo, k, r[k], v);
      if (k !== 'notes') edited.add(k);
    }
    run(db, 'UPDATE phyto_catalog SET edited = ? WHERE registration_no = ?', JSON.stringify([...edited]), registrationNo);
    return { registration_no: registrationNo };
  });
}

/** Un elenco troncato o sbagliato non deve sostituire quello buono */
function applyCsv(db: DB, user: User, text: string, date: string) {
  const parsed = parseMinistryCsv(text);
  if ('error' in parsed) return fail(parsed.error);
  const have = Number(one(db, 'SELECT COUNT(*) c FROM phyto_catalog').c);
  if (!parsed.rows.length || parsed.rows.length < have * 0.8) fail(`Il file contiene solo ${parsed.rows.length} prodotti, meno di quelli già presenti (${have}): sembra incompleto, non l'ho caricato`);
  const prev = getSetting(db, DATE_KEY, '');
  if (prev && date < prev) fail(`Questo elenco è del ${date.split('-').reverse().join('/')}, più vecchio di quello già caricato`);
  const out = loadCatalog(db, parsed.rows, date);
  logChange(db, user, 'phyto_catalog', 'elenco', 'data', prev, date, `${out.total} prodotti`);
  return out;
}

const dateFromName = (name: string) => {
  const m = /(\d{4})(\d{2})(\d{2})\.csv$/i.exec(name);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
};

/** Scarica l'ultimo elenco dal sito del Ministero. L'indirizzo del file cambia a ogni aggiornamento: si legge dalla pagina. */
export async function refreshCatalog(db: DB, user: User, get: typeof fetch = fetch) {
  requirePerm(user, 'fitosanitario');
  const manual = 'Riprova più tardi oppure scarica il CSV dal sito del Ministero e caricalo con «Carica un file».';
  const load = async (url: string) => {
    const r = await get(url, { signal: AbortSignal.timeout(60_000) });
    if (!r.ok) throw new Error(String(r.status));
    return r.text();
  };
  let path: string | undefined;
  let text = '';
  try {
    // Solo file del dataset «Fitosanitari» (n. 6) sullo stesso sito
    path = /\/sites\/default\/files\/opendata\/PROD_FTS_6_\d{8}\.csv/.exec(await load(CATALOG_PAGE))?.[0];
    if (path) text = await load(HOST + path);
  } catch {
    fail(`Il sito del Ministero non risponde. ${manual}`);
  }
  if (!path) fail(`Non trovo il file sul sito del Ministero. ${manual}`);
  return applyCsv(db, user, text, dateFromName(path!)!);
}

export function importCatalogFile(db: DB, user: User, inp: { name?: string; text?: string }) {
  requirePerm(user, 'fitosanitario');
  if (!inp.text) fail('Scegli il file CSV da caricare');
  return applyCsv(db, user, String(inp.text), dateFromName(String(inp.name ?? '')) ?? today());
}
