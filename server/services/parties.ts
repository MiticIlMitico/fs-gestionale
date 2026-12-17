// Anagrafica comune: fornitori (parco macchine §7.1), clienti, vettori e spedizionieri (registro DDT §2.2, §10.3).
// Un soggetto, più ruoli. La riuserà la contabilità generale.
import { DB, all, one, insert, run, tx } from '../db.js';
import { User, requireAny, fail } from '../domain/permissions.js';
import { nowIso, logChange } from './core.js';

export const ROLES = { supplier: 'is_supplier', customer: 'is_customer', carrier: 'is_carrier', broker: 'is_broker' } as const;
export type Role = keyof typeof ROLES;
export const ROLE_LABEL: Record<Role, string> = { supplier: 'Fornitore', customer: 'Cliente', carrier: 'Vettore', broker: 'Spedizioniere doganale' };

const normVat = (v?: string | null) => (v ?? '').toUpperCase().replace(/[\s.-]/g, '') || null;
const COUNTRY_RE = /^[A-Z]{2}$/;

export function listParties(db: DB, q: { role?: string; q?: string; archived?: string } = {}) {
  const where: string[] = [];
  const p: any[] = [];
  if (q.role && q.role in ROLES) where.push(`${ROLES[q.role as Role]} = 1`);
  if (q.archived !== '1') where.push('archived = 0');
  if (q.q) {
    where.push('(lower(name) LIKE ? OR vat LIKE ?)');
    p.push(`%${q.q.toLowerCase()}%`, `%${q.q.toUpperCase()}%`);
  }
  return all(db, `SELECT * FROM parties ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY name COLLATE NOCASE`, ...p).map(shape);
}
export const shape = (r: any) => r && ({ ...r, roles: (Object.keys(ROLES) as Role[]).filter((k) => r[ROLES[k]]) });
export const getParty = (db: DB, id: number) => {
  const r = one(db, 'SELECT * FROM parties WHERE id = ?', id);
  if (!r) fail('Soggetto non trovato in anagrafica', 404);
  return shape(r);
};

/** Crea o modifica un soggetto. Chi registra DDT o spese può aggiungere un soggetto nuovo; correggerlo serve «vettori». */
export function saveParty(db: DB, user: User, inp: any, internal = false) {
  if (!internal) requireAny(user, inp.id ? ['vettori'] : ['vettori', 'ddt', 'fascicoli', 'spese_documenti', 'mezzi_anagrafica']);
  const name = String(inp.name ?? '').trim();
  if (!name) fail('Indica la ragione sociale');
  const vat = normVat(inp.vat);
  const country = String(inp.country || 'IT').toUpperCase();
  if (!COUNTRY_RE.test(country)) fail('Paese non valido: usa la sigla di due lettere (IT, NL, GB…)');
  const roles = Array.isArray(inp.roles) ? (inp.roles as string[]).filter((r) => r in ROLES) : [];
  const row: Record<string, any> = {
    name, vat, tax_code: String(inp.tax_code ?? '').trim().toUpperCase() || null, address: String(inp.address ?? '').trim() || null,
    country, contacts: String(inp.contacts ?? '').trim() || null,
  };
  for (const k of Object.keys(ROLES) as Role[]) row[ROLES[k]] = roles.includes(k) ? 1 : 0;
  return tx(db, () => {
    if (vat) {
      const dup = one(db, 'SELECT id, name FROM parties WHERE vat = ? AND id <> ?', vat, inp.id ?? 0);
      if (dup) fail(`La partita IVA ${vat} è già di ${dup.name}`);
    }
    if (inp.id) {
      const before = getParty(db, Number(inp.id));
      // I ruoli si aggiungono, non si tolgono di nascosto: un fornitore resta fornitore anche se ora è anche vettore
      for (const k of Object.keys(ROLES) as Role[]) if (before[ROLES[k]] && !row[ROLES[k]] && !inp.remove_roles) row[ROLES[k]] = 1;
      for (const [k, v] of Object.entries(row)) if ((before[k] ?? null) !== (v ?? null)) logChange(db, user, 'parties', before.id, k, before[k], v);
      if (inp.archived !== undefined && !!before.archived !== !!inp.archived) {
        row.archived = inp.archived ? 1 : 0;
        logChange(db, user, 'parties', before.id, 'archived', before.archived, row.archived);
      }
      const keys = Object.keys(row);
      run(db, `UPDATE parties SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => row[k]), before.id);
      return before.id as number;
    }
    return insert(db, 'parties', { ...row, created_at: nowIso(), created_by: user.id });
  });
}

/** Trova per partita IVA o per nome; se non c'è lo crea con il ruolo chiesto (import XML, DDT, ricevimento) */
export function ensureParty(db: DB, user: User, inp: { id?: number | null; name?: string | null; vat?: string | null; tax_code?: string | null; address?: string | null; country?: string | null }, role: Role): number {
  if (inp.id) {
    const p = getParty(db, Number(inp.id));
    if (!p[ROLES[role]]) run(db, `UPDATE parties SET ${ROLES[role]} = 1 WHERE id = ?`, p.id);
    return p.id;
  }
  const vat = normVat(inp.vat);
  const name = String(inp.name ?? '').trim();
  let p = vat ? one(db, 'SELECT * FROM parties WHERE vat = ?', vat) : null;
  if (!p && name) p = one(db, 'SELECT * FROM parties WHERE lower(trim(name)) = lower(?) AND (vat IS NULL OR vat = ?)', name, vat ?? '');
  if (p) {
    if (!p[ROLES[role]]) run(db, `UPDATE parties SET ${ROLES[role]} = 1 WHERE id = ?`, p.id);
    return p.id;
  }
  if (!name) fail(`Indica il ${ROLE_LABEL[role].toLowerCase()}`);
  return saveParty(db, user, { name, vat, tax_code: inp.tax_code, address: inp.address, country: inp.country || 'IT', roles: [role] }, true);
}

export const partyName = (db: DB, id?: number | null) => (id ? one(db, 'SELECT name FROM parties WHERE id = ?', id)?.name ?? null : null);
