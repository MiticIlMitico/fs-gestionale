// Quaderno di campagna: anagrafica dell'azienda e degli operatori (patentino). Una sola azienda per installazione.
import { DB, all, one, run, insert, tx } from '../db.js';
import { User, requireAdmin, requirePerm, fail } from '../domain/permissions.js';
import { checkDate, logChange, nowIso, today } from './core.js';
import { getSetting, setSetting } from './indirect.js';

const text = (v: unknown) => String(v ?? '').trim();

// ------------------------------------------------------------------ Azienda

export const COMPANY_FIELDS = { name: 'Ragione sociale', cuaa: 'CUAA', address: 'Sede', owner: 'Titolare o legale rappresentante', caa: 'CAA di riferimento' } as const;
export type Company = Record<keyof typeof COMPANY_FIELDS, string>;

export function readCompany(db: DB): Company {
  const c = JSON.parse(getSetting(db, 'company', '{}'));
  return Object.fromEntries(Object.keys(COMPANY_FIELDS).map((k) => [k, text(c[k])])) as Company;
}

/** Il CUAA è il codice fiscale dell'azienda: 11 cifre (società) o 16 caratteri (persona fisica) */
function taxCode(v: unknown, label: string) {
  const s = text(v).toUpperCase().replace(/\s/g, '');
  if (s && !/^(\d{11}|[A-Z0-9]{16})$/.test(s)) fail(`${label}: 11 cifre oppure 16 lettere e numeri`);
  return s;
}

export function saveCompany(db: DB, user: User, inp: Record<string, unknown>) {
  requireAdmin(user);
  const before = readCompany(db);
  const after: Company = { name: text(inp.name), cuaa: taxCode(inp.cuaa, 'CUAA'), address: text(inp.address), owner: text(inp.owner), caa: text(inp.caa) };
  if (!after.name) fail('Scrivi la ragione sociale');
  tx(db, () => {
    setSetting(db, 'company', JSON.stringify(after));
    for (const k of Object.keys(after) as (keyof Company)[]) if (before[k] !== after[k]) logChange(db, user, 'settings', 'company', k, before[k] || null, after[k] || null);
  });
  return after;
}

// ------------------------------------------------------------------ Operatori

export const OPERATOR_ROLES = ['titolare', 'dipendente', 'familiare', 'contoterzista', 'agronomo'] as const;

export function listOperators(db: DB) {
  const t = today();
  return all(db, 'SELECT * FROM phyto_operators ORDER BY archived, name').map((o) => ({
    ...o,
    license: !o.license_no ? (o.role === 'agronomo' ? 'non serve' : 'mancante') : o.license_expires && o.license_expires < t ? 'scaduto' : o.license_expires && o.license_expires <= plusDays(t, 60) ? 'in scadenza' : 'valido',
  }));
}
const plusDays = (d: string, n: number) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);

/** Un operatore non si cancella: si archivia, e i trattamenti già registrati tengono il patentino di quel giorno */
export function saveOperator(db: DB, user: User, inp: Record<string, any>) {
  requirePerm(user, 'fitosanitario');
  const row: Record<string, any> = {
    name: text(inp.name), tax_code: taxCode(inp.tax_code, 'Codice fiscale') || null, role: text(inp.role) || 'dipendente',
    license_no: text(inp.license_no) || null, license_expires: text(inp.license_expires) ? checkDate(inp.license_expires, 'Scadenza del patentino') : null, archived: inp.archived ? 1 : 0,
  };
  if (!row.name) fail('Scrivi nome e cognome dell\'operatore');
  if (!(OPERATOR_ROLES as readonly string[]).includes(row.role)) fail('Ruolo non valido');
  if (row.license_no && !row.license_expires) fail('Scrivi anche la scadenza del patentino');
  return tx(db, () => {
    const id = Number(inp.id) || 0;
    if (one(db, 'SELECT 1 FROM phyto_operators WHERE lower(name) = lower(?) AND id <> ?', row.name, id)) fail('Esiste già un operatore con questo nome');
    if (!id) return insert(db, 'phyto_operators', { ...row, created_at: nowIso() });
    const before = one(db, 'SELECT * FROM phyto_operators WHERE id = ?', id);
    if (!before) fail('Operatore non trovato', 404);
    for (const k of Object.keys(row)) {
      if (String(before[k] ?? '') === String(row[k] ?? '')) continue;
      run(db, `UPDATE phyto_operators SET ${k} = ? WHERE id = ?`, row[k], id);
      logChange(db, user, 'phyto_operators', id, k, before[k], row[k]);
    }
    return id;
  });
}
