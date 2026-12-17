// Anagrafica comune: fornitori (parco macchine §7.1), clienti, vettori e spedizionieri (registro DDT §2.2, §10.3).
// Un soggetto, più ruoli. La riuserà la contabilità generale.
import { DB, all, one, insert, run, tx } from '../db.js';
import { User, Permission, requireAny, fail } from '../domain/permissions.js';
import { normName, normVat, vatCheckIT, taxCodeOk, emailOk, sdiOk, NOTE_MAX } from '../domain/parties.js';
import { nowIso, logChange } from './core.js';

export const ROLES = { supplier: 'is_supplier', customer: 'is_customer', carrier: 'is_carrier', broker: 'is_broker' } as const;
export type Role = keyof typeof ROLES;
export const ROLE_LABEL: Record<Role, string> = { supplier: 'Fornitore', customer: 'Cliente', carrier: 'Vettore', broker: 'Spedizioniere doganale' };

const COUNTRY_RE = /^[A-Z]{2}$/;
/** Campi della scheda (specifiche-clienti §2), oltre a nome, partita IVA e ruoli */
const TEXT_FIELDS = ['tax_code', 'address', 'zip', 'city', 'province', 'contact_person', 'phone', 'mobile', 'email', 'pec', 'sdi_code', 'contacts'] as const;
/** Correggere clienti e fornitori: chi ha `clienti_modifica` oppure, come prima, `vettori` (§9) */
export const PARTY_EDIT: Permission[] = ['vettori', 'clienti_modifica'];

export function listParties(db: DB, q: { role?: string; q?: string; archived?: string } = {}) {
  const where: string[] = [];
  const p: any[] = [];
  if (q.role && q.role in ROLES) where.push(`${ROLES[q.role as Role]} = 1`);
  if (q.archived !== '1') where.push('archived = 0');
  if (q.q) {
    where.push('(lower(name) LIKE ? OR vat LIKE ? OR lower(coalesce(city,\'\')) LIKE ? OR coalesce(phone,\'\') LIKE ?)');
    p.push(`%${q.q.toLowerCase()}%`, `%${q.q.toUpperCase()}%`, `%${q.q.toLowerCase()}%`, `%${q.q}%`);
  }
  const rows = all(db, `SELECT * FROM parties ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY name COLLATE NOCASE`, ...p).map(shape);
  // Voce della legenda principale (CL-R7): il colore che si vede nei menu di scelta
  const main = mainValues(db);
  return rows.map((r) => ({ ...r, main_item: main.get(r.id) ?? null }));
}
/** Voce della legenda principale per ogni soggetto */
export function mainValues(db: DB) {
  return new Map<number, any>(
    all(db, `SELECT v.party_id, i.id, i.name, i.color, i.archived FROM party_legend_values v JOIN party_legends l ON l.id = v.legend_id AND l.is_main = 1
             JOIN party_legend_items i ON i.id = v.item_id`).map((r) => [r.party_id, { id: r.id, name: r.name, color: r.color, archived: !!r.archived }]),
  );
}
/** La nota come avviso (CL-R9): compare quando si sceglie il soggetto, non blocca mai */
export const shape = (r: any) => r && ({ ...r, roles: (Object.keys(ROLES) as Role[]).filter((k) => r[ROLES[k]]), alert: r.note_alert && r.note ? r.note : null });
export const getParty = (db: DB, id: number) => {
  const r = one(db, 'SELECT * FROM parties WHERE id = ?', id);
  if (!r) fail('Soggetto non trovato in anagrafica', 404);
  return shape(r);
};

/** Controlli dei campi (§2). Restituisce la riga pulita; una partita IVA italiana sbagliata chiede conferma (CL-R3) */
function cleanRow(inp: any, confirmVat: boolean) {
  const name = String(inp.name ?? '').trim();
  if (!name) fail('Indica la ragione sociale');
  const country = String(inp.country || 'IT').toUpperCase();
  if (!COUNTRY_RE.test(country)) fail('Paese non valido: usa la sigla di due lettere (IT, NL, GB…)');
  const row: Record<string, any> = { name, vat: normVat(inp.vat), country };
  for (const k of TEXT_FIELDS) if (inp[k] !== undefined) row[k] = String(inp[k] ?? '').trim() || null;
  for (const k of ['tax_code', 'province', 'sdi_code'] as const) if (row[k]) row[k] = row[k].toUpperCase();
  if (row.tax_code && !taxCodeOk(row.tax_code)) fail('Codice fiscale non valido: 16 caratteri per una persona, 11 cifre per una società');
  if (row.province && !/^[A-Z]{2}$/.test(row.province)) fail('Provincia: la sigla di 2 lettere (es. CT)');
  if (row.email && !emailOk(row.email)) fail('Email non valida');
  if (row.pec && !emailOk(row.pec)) fail('PEC non valida');
  if (row.sdi_code && !sdiOk(row.sdi_code)) fail('Codice destinatario SDI: 7 caratteri, lettere e numeri');
  let vatWarning: string | null = null;
  if (row.vat && country === 'IT') {
    if (/^IT/.test(row.vat)) row.vat = row.vat.slice(2);
    if (!vatCheckIT(row.vat)) {
      vatWarning = `La partita IVA ${row.vat} non supera il controllo (11 cifre e cifra di controllo)`;
      if (!confirmVat) fail(`${vatWarning}. Controllala o conferma per salvarla comunque.`, 409);
    }
  }
  return { row, vatWarning };
}

/** Crea o modifica un soggetto. Chi registra DDT, spese, vendite o prenotazioni può aggiungerne uno nuovo; correggerlo serve `clienti_modifica` o `vettori`. */
export function saveParty(db: DB, user: User, inp: any, internal = false) {
  if (!internal) requireAny(user, inp.id ? PARTY_EDIT : [...PARTY_EDIT, 'ddt', 'fascicoli', 'spese_documenti', 'mezzi_anagrafica', 'vendite', 'prenotazioni']);
  const { row, vatWarning } = cleanRow(inp, !!inp.confirm_vat || internal);
  const roles = Array.isArray(inp.roles) ? (inp.roles as string[]).filter((r) => r in ROLES) : [];
  for (const k of Object.keys(ROLES) as Role[]) row[ROLES[k]] = roles.includes(k) ? 1 : 0;
  return tx(db, () => {
    if (row.vat) {
      const dup = one(db, 'SELECT id, name FROM parties WHERE vat = ? AND id <> ?', row.vat, inp.id ?? 0);
      if (dup) fail(`La partita IVA ${row.vat} è già di ${dup.name}`);
    }
    if (inp.id) {
      const before = getParty(db, Number(inp.id));
      if (before.merged_into) fail('Questa scheda è stata unita a un\'altra: modifica quella', 409);
      // I ruoli si aggiungono, non si tolgono di nascosto: un fornitore resta fornitore anche se ora è anche vettore
      for (const k of Object.keys(ROLES) as Role[]) if (before[ROLES[k]] && !row[ROLES[k]] && !inp.remove_roles) row[ROLES[k]] = 1;
      if (!(Object.keys(ROLES) as Role[]).some((k) => row[ROLES[k]])) fail('Indica almeno un ruolo');
      for (const [k, v] of Object.entries(row)) if ((before[k] ?? null) !== (v ?? null)) logChange(db, user, 'parties', before.id, k, before[k], v, k === 'vat' && vatWarning ? 'Partita IVA confermata nonostante il controllo' : undefined);
      if (inp.archived !== undefined && !!before.archived !== !!inp.archived) {
        row.archived = inp.archived ? 1 : 0;
        logChange(db, user, 'parties', before.id, 'archived', before.archived, row.archived);
      }
      const keys = Object.keys(row);
      run(db, `UPDATE parties SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => row[k]), before.id);
      return before.id as number;
    }
    if (!(Object.keys(ROLES) as Role[]).some((k) => row[ROLES[k]])) fail('Indica almeno un ruolo');
    const id = insert(db, 'parties', { ...row, created_at: nowIso(), created_by: user.id });
    if (vatWarning) logChange(db, user, 'parties', id, 'vat', null, row.vat, 'Partita IVA confermata nonostante il controllo');
    return id;
  });
}

/** Nota sul cliente (§7, CL-R9): al massimo 2.000 caratteri, con gli a capo; ogni modifica in change_log */
export function saveNote(db: DB, user: User, id: number, inp: { note?: string | null; note_alert?: boolean }) {
  requireAny(user, PARTY_EDIT);
  const note = String(inp.note ?? '').replace(/\r\n/g, '\n').trim() || null;
  if (note && note.length > NOTE_MAX) fail(`La nota è troppo lunga: al massimo ${NOTE_MAX} caratteri (ora ${note.length})`);
  const alert = inp.note_alert ? 1 : 0;
  return tx(db, () => {
    const p = getParty(db, id);
    if ((p.note ?? null) !== note) logChange(db, user, 'parties', id, 'note', p.note, note);
    if (inp.note_alert !== undefined && p.note_alert !== alert) logChange(db, user, 'parties', id, 'note_alert', p.note_alert, alert);
    run(db, 'UPDATE parties SET note = ?, note_alert = ? WHERE id = ?', note, inp.note_alert === undefined ? p.note_alert : alert, id);
    return getParty(db, id);
  });
}

/** Archivia o riattiva (§8): sparisce da elenchi e menu, lo storico resta */
export function setArchived(db: DB, user: User, id: number, archived: boolean) {
  requireAny(user, PARTY_EDIT);
  return tx(db, () => {
    const p = getParty(db, id);
    if (!archived && p.merged_into) fail('La scheda è stata unita a un\'altra e non si riattiva');
    if (!!p.archived === archived) return;
    run(db, 'UPDATE parties SET archived = ? WHERE id = ?', archived ? 1 : 0, id);
    logChange(db, user, 'parties', id, 'archived', p.archived, archived ? 1 : 0);
  });
}

/**
 * CL-R2: la scheda di una controparte si cerca per partita IVA, poi codice fiscale, poi nome normalizzato.
 * Restituisce le schede trovate al primo criterio che ne trova (una scheda unita porta a quella giusta).
 */
export function findParties(db: DB, inp: { name?: string | null; vat?: string | null; tax_code?: string | null }): any[] {
  const follow = (r: any) => { let p = r; for (let i = 0; p?.merged_into && i < 10; i++) p = one(db, 'SELECT * FROM parties WHERE id = ?', p.merged_into); return p; };
  const uniq = (rows: any[]) => [...new Map(rows.map(follow).filter(Boolean).map((r) => [r.id, r])).values()];
  const vat = normVat(inp.vat);
  if (vat) {
    const r = uniq(all(db, 'SELECT * FROM parties WHERE vat = ? OR vat = ?', vat, vat.replace(/^IT/, '')));
    if (r.length) return r;
  }
  const cf = String(inp.tax_code ?? '').trim().toUpperCase();
  if (cf) {
    const r = uniq(all(db, 'SELECT * FROM parties WHERE upper(tax_code) = ?', cf));
    if (r.length) return r;
  }
  const n = normName(inp.name);
  if (!n) return [];
  return all(db, 'SELECT * FROM parties WHERE archived = 0').filter((r) => normName(r.name) === n);
}

/** Trova la scheda (CL-R2); se non c'è la crea con il ruolo chiesto (import XML, DDT, ricevimento, vendite) */
export function ensureParty(db: DB, user: User, inp: { id?: number | null; name?: string | null; vat?: string | null; tax_code?: string | null; address?: string | null; country?: string | null; sdi_code?: string | null; zip?: string | null; city?: string | null; province?: string | null }, role: Role): number {
  const addRole = (p: any) => { if (!p[ROLES[role]]) run(db, `UPDATE parties SET ${ROLES[role]} = 1 WHERE id = ?`, p.id); return p.id as number; };
  if (inp.id) return addRole(getParty(db, Number(inp.id)));
  const found = findParties(db, inp);
  if (found.length === 1) return addRole(found[0]);
  const name = String(inp.name ?? '').trim();
  if (found.length > 1) fail(`Ci sono ${found.length} schede «${name}» in anagrafica: scegli quella giusta dall'elenco`, 409);
  if (!name) fail(`Indica il ${ROLE_LABEL[role].toLowerCase()}`);
  return saveParty(db, user, { name, vat: inp.vat, tax_code: inp.tax_code, address: inp.address, country: inp.country || 'IT', sdi_code: inp.sdi_code, zip: inp.zip, city: inp.city, province: inp.province, roles: [role] }, true);
}

export const partyName = (db: DB, id?: number | null) => (id ? one(db, 'SELECT name FROM parties WHERE id = ?', id)?.name ?? null : null);
