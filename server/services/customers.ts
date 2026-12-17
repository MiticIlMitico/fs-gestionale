// Clienti: elenco, scheda, storico, riepilogo, unione, collegamento dei nomi già scritti, export
// (docs/specifiche/specifiche-clienti.md §3–§5, §8, CL-R2, CL-R4, CL-R5, CL-R10–R12).
// Lo storico non ha una tabella sua: si legge dai documenti che ci sono già (principio 2).
import writeExcelFile from 'write-excel-file/node';
import { DB, all, one, run, tx } from '../db.js';
import { User, requirePerm, requireAny, can, fail, Permission } from '../domain/permissions.js';
import { normName, docName } from '../domain/parties.js';
import { toCsv, csvDate } from '../domain/csv.js';
import { today, logChange } from './core.js';
import { getParty, ROLES, Role, ROLE_LABEL, findParties, saveParty, mainValues, PARTY_EDIT } from './parties.js';
import { valuesOf, listLegends, legendField } from './partyLegends.js';
import { DDT_VIEW } from './ddt.js';

/** CL-R10: le fatture ricevute si vedono solo con i permessi delle spese (o del commercialista) */
const EXPENSES_VIEW: Permission[] = ['spese_documenti', 'spese_senza_documento', 'mezzi_costi', 'commercialista'];
const canAny = (u: User, ps: Permission[]) => ps.some((p) => can(u, p));
const addMonths = (iso: string, m: number) => { const d = new Date(`${iso}T12:00:00`); d.setMonth(d.getMonth() + m); return d.toISOString().slice(0, 10); };

/** Ultima interazione di ogni soggetto: la più recente tra i documenti (esclusi gli annullati, CL-R12) */
function lastInteractions(db: DB) {
  const rows = all(db, `
    SELECT party_id, date, label FROM (
      SELECT party_id, date, doc_type || '|' || number AS label FROM sales_docs WHERE party_id IS NOT NULL AND status = 'emesso'
      UNION ALL SELECT party_id, date, 'DDT|' || number FROM ddts WHERE party_id IS NOT NULL AND status <> 'annullato'
      UNION ALL SELECT party_id, substr(created_at, 1, 10), 'Prenotazione' FROM reservations WHERE party_id IS NOT NULL AND status <> 'annullata'
      UNION ALL SELECT party_id, coalesce(actual_departure, planned_departure, substr(created_at, 1, 10)), 'Spedizione ' || code FROM shipments WHERE party_id IS NOT NULL AND status <> 'annullato'
      UNION ALL SELECT supplier_id, date, 'Fattura|' || number FROM expense_docs
    ) ORDER BY date DESC`);
  const m = new Map<number, { date: string; label: string }>();
  for (const r of rows) if (!m.has(r.party_id)) { const [t, n] = String(r.label).split('|'); m.set(r.party_id, { date: r.date, label: n == null ? t : docName(t, n) }); }
  return m;
}
/** Pezzi venduti da una data in poi, per soggetto (vendite emesse) */
const soldSince = (db: DB, from: string, partyId?: number) =>
  all(db, `SELECT d.party_id, sum(l.qty) AS qty FROM sales_docs d JOIN sales_lines l ON l.doc_id = d.id
           WHERE d.status = 'emesso' AND d.party_id IS NOT NULL AND d.date >= ? ${partyId ? 'AND d.party_id = ?' : ''} GROUP BY d.party_id`, from, ...(partyId ? [partyId] : []));

export type CustomerFilters = { q?: string; role?: string; items?: string; activity?: string; archived?: string; sort?: string };

/** §3: elenco con voce principale, ultima interazione, pezzi degli ultimi 12 mesi e nota */
export function listCustomers(db: DB, user: User, f: CustomerFilters = {}) {
  requirePerm(user, 'clienti');
  const role = f.role === 'all' ? null : (f.role && f.role in ROLES ? f.role : 'customer') as Role | null;
  const where: string[] = ['merged_into IS NULL'];
  const p: any[] = [];
  if (role) where.push(`${ROLES[role]} = 1`);
  if (f.archived !== '1') where.push('archived = 0');
  if (f.q?.trim()) {
    const q = `%${f.q.trim().toLowerCase()}%`;
    where.push(`(lower(name) LIKE ? OR lower(coalesce(vat,'')) LIKE ? OR lower(coalesce(city,'')) LIKE ? OR coalesce(phone,'') LIKE ? OR coalesce(mobile,'') LIKE ? OR lower(coalesce(email,'')) LIKE ?)`);
    p.push(q, q, q, `%${f.q.trim()}%`, `%${f.q.trim()}%`, q);
  }
  // Voci delle legende: per ogni legenda scelta il soggetto deve avere una delle voci scelte
  const itemIds = String(f.items ?? '').split(',').map(Number).filter(Boolean);
  if (itemIds.length) {
    const byLegend = new Map<number, number[]>();
    for (const r of all(db, `SELECT id, legend_id FROM party_legend_items WHERE id IN (${itemIds.map(() => '?').join(',')})`, ...itemIds))
      byLegend.set(r.legend_id, [...(byLegend.get(r.legend_id) ?? []), r.id]);
    for (const ids of byLegend.values()) {
      where.push(`id IN (SELECT party_id FROM party_legend_values WHERE item_id IN (${ids.map(() => '?').join(',')}))`);
      p.push(...ids);
    }
  }
  const rows = all(db, `SELECT * FROM parties WHERE ${where.join(' AND ')}`, ...p);
  const last = lastInteractions(db);
  const main = mainValues(db);
  const sold = new Map(soldSince(db, addMonths(today(), -12)).map((r) => [r.party_id, r.qty]));
  const values = all(db, `SELECT v.party_id, v.legend_id, i.name FROM party_legend_values v JOIN party_legend_items i ON i.id = v.item_id`);
  let out = rows.map((r) => ({
    id: r.id, name: r.name, city: r.city, province: r.province, country: r.country, phone: r.phone || r.mobile, vat: r.vat, email: r.email,
    roles: (Object.keys(ROLES) as Role[]).filter((k) => r[ROLES[k]]), archived: !!r.archived, note: r.note, note_alert: !!r.note_alert,
    main_item: main.get(r.id) ?? null, last: last.get(r.id) ?? null, pieces_12m: sold.get(r.id) ?? 0,
    legend_values: Object.fromEntries(values.filter((v) => v.party_id === r.id).map((v) => [v.legend_id, v.name])),
  }));
  const t = today();
  if (f.activity && f.activity !== 'all') {
    if (f.activity === 'stale') out = out.filter((r) => !r.last || r.last.date < addMonths(t, -12));
    else { const from = addMonths(t, -Number(f.activity)); out = out.filter((r) => r.last && r.last.date >= from); }
  }
  out.sort(f.sort === 'name'
    ? (a, b) => a.name.localeCompare(b.name, 'it')
    : (a, b) => (b.last?.date ?? '').localeCompare(a.last?.date ?? '') || a.name.localeCompare(b.name, 'it'));
  return { rows: out, unlinked: can(user, 'clienti_modifica') || can(user, 'vettori') ? unlinkedCount(db) : 0 };
}

/** §4: scheda completa. Ogni tab si riempie solo con i permessi della sezione da cui viene (CL-R10) */
export function customerCard(db: DB, user: User, id: number) {
  requirePerm(user, 'clienti');
  const p = getParty(db, id);
  if (p.merged_into) return { redirect: p.merged_into };
  const seeDdt = canAny(user, DDT_VIEW);
  const seeExp = canAny(user, EXPENSES_VIEW);
  const sales = all(db, `SELECT d.id, d.doc_type, d.number, d.date, d.customer, d.status, d.invoice_ref, d.invoice_date,
      (SELECT sum(qty) FROM sales_lines WHERE doc_id = d.id) AS pieces, (SELECT count(*) FROM sales_lines WHERE doc_id = d.id) AS lines
      FROM sales_docs d WHERE d.party_id = ? ORDER BY d.date DESC, d.id DESC`, id);
  const reservations = all(db, `SELECT r.*, l.code AS lot_code, l.article_code FROM reservations r JOIN lots l ON l.id = r.lot_id WHERE r.party_id = ? ORDER BY r.created_at DESC`, id);
  const ddts = seeDdt ? all(db, `SELECT d.id, d.direction, d.number, d.date, d.status, d.packages, d.invoice_number, d.invoice_amount, c.name AS causale
      FROM ddts d JOIN ddt_causali c ON c.id = d.causale_id WHERE d.party_id = ? ORDER BY d.date DESC, d.id DESC`, id) : null;
  const shipments = seeDdt ? all(db, 'SELECT id, code, country, status, planned_departure, actual_departure FROM shipments WHERE party_id = ? ORDER BY created_at DESC', id) : null;
  const expenses = seeExp && p.is_supplier ? all(db, 'SELECT id, doc_type, number, date, total, accounting_status FROM expense_docs WHERE supplier_id = ? ORDER BY date DESC', id) : null;
  const changes = all(db, `SELECT c.*, u.full_name AS user_name FROM change_log c LEFT JOIN users u ON u.id = c.user_id
      WHERE c.table_name = 'parties' AND c.record_id = ? ORDER BY c.at DESC, c.id DESC LIMIT 200`, String(id));
  return {
    party: p, values: valuesOf(db, id), legends: listLegends(db).legends.filter((l) => !l.archived || valuesOf(db, id).some((v) => v.legend_id === l.id)),
    summary: summary(db, id), sales, reservations, ddts, shipments, expenses, changes: changes.map((c) => describeChange(db, c)),
    can_edit: canAny(user, PARTY_EDIT),
  };
}

/** §4.2: pezzi dell'anno e dell'anno prima, documenti negli ultimi 12 mesi, ultima vendita, articoli più venduti (CL-R12) */
export function summary(db: DB, id: number) {
  const t = today();
  const y = Number(t.slice(0, 4));
  const pcs = (from: string, to: string) => one(db, `SELECT coalesce(sum(l.qty), 0) AS q FROM sales_docs d JOIN sales_lines l ON l.doc_id = d.id
      WHERE d.party_id = ? AND d.status = 'emesso' AND d.date BETWEEN ? AND ?`, id, from, to).q as number;
  const from12 = addMonths(t, -12);
  const docs = (one(db, "SELECT count(*) AS n FROM sales_docs WHERE party_id = ? AND status = 'emesso' AND date >= ?", id, from12).n as number)
    + (one(db, "SELECT count(*) AS n FROM ddts WHERE party_id = ? AND status <> 'annullato' AND date >= ? AND sale_doc_id IS NULL", id, from12).n as number);
  const lastSale = one(db, "SELECT id, doc_type, number, date FROM sales_docs WHERE party_id = ? AND status = 'emesso' ORDER BY date DESC, id DESC LIMIT 1", id);
  const top = all(db, `SELECT l.article_code, a.description, sum(l.qty) AS qty FROM sales_docs d JOIN sales_lines l ON l.doc_id = d.id
      LEFT JOIN articles a ON a.code = l.article_code WHERE d.party_id = ? AND d.status = 'emesso' AND d.date >= ? GROUP BY l.article_code ORDER BY qty DESC LIMIT 5`, id, from12);
  return { pieces_year: pcs(`${y}-01-01`, `${y}-12-31`), pieces_prev_year: pcs(`${y - 1}-01-01`, `${y - 1}-12-31`), year: y, docs_12m: docs, last_sale: lastSale ?? null, top };
}

const FIELD_LABEL: Record<string, string> = {
  name: 'Ragione sociale', vat: 'Partita IVA', tax_code: 'Codice fiscale', address: 'Indirizzo', zip: 'CAP', city: 'Città', province: 'Provincia', country: 'Paese',
  contact_person: 'Referente', phone: 'Telefono', mobile: 'Cellulare', email: 'Email', pec: 'PEC', sdi_code: 'Codice SDI', contacts: 'Altri recapiti',
  note: 'Nota', note_alert: 'Nota come avviso', archived: 'Archiviata', merged_into: 'Unita in', is_customer: 'Cliente', is_supplier: 'Fornitore', is_carrier: 'Vettore', is_broker: 'Spedizioniere',
};
/** Una riga di change_log in parole: le voci di legenda con i loro nomi */
function describeChange(db: DB, c: any) {
  const m = /^legend:(\d+)$/.exec(c.field);
  if (m) {
    const legend = one(db, 'SELECT name FROM party_legends WHERE id = ?', Number(m[1]))?.name ?? 'Legenda';
    const item = (v: string | null) => (v ? one(db, 'SELECT name FROM party_legend_items WHERE id = ?', Number(v))?.name ?? '—' : 'nessuna');
    return { ...c, label: legend, before_text: item(c.before), after_text: item(c.after) };
  }
  return { ...c, label: FIELD_LABEL[c.field] ?? c.field, before_text: c.before, after_text: c.after };
}

export type HistoryType = 'vendita' | 'annullata' | 'ddt' | 'spedizione' | 'prenotazione' | 'fattura_ricevuta' | 'fattura_collegata' | 'nota' | 'legenda';

/** §4.4: la linea del tempo, dalla più recente. CL-R10 per tipo, CL-R12 per gli annullati */
export function history(db: DB, user: User, id: number, f: { types?: string; from?: string; to?: string; limit?: string | number; offset?: string | number } = {}) {
  requirePerm(user, 'clienti');
  getParty(db, id);
  const ev: { date: string; type: HistoryType; ref: string; text: string; link: string | null; at?: string }[] = [];
  for (const d of all(db, `SELECT d.*, (SELECT count(*) FROM sales_lines WHERE doc_id = d.id) AS n, (SELECT coalesce(sum(qty),0) FROM sales_lines WHERE doc_id = d.id) AS q
      FROM sales_docs d WHERE d.party_id = ?`, id)) {
    const ref = docName(d.doc_type, d.number);
    ev.push({ date: d.date, type: 'vendita', ref, text: `${ref} · ${d.n} ${d.n === 1 ? 'articolo' : 'articoli'} · ${d.q} pezzi${d.status === 'annullato' ? ' (poi annullata)' : ''}`, link: '/documenti-vendita' });
    if (d.status === 'annullato') ev.push({ date: one(db, 'SELECT date FROM operations WHERE id = ?', d.cancel_op_id)?.date ?? d.date, type: 'annullata', ref, text: `Annullata: ${ref}`, link: '/documenti-vendita' });
    if (d.invoice_ref) ev.push({ date: d.invoice_date ?? d.date, type: 'fattura_collegata', ref, text: `${ref} → fattura ${d.invoice_ref}`, link: '/documenti-vendita' });
  }
  for (const r of all(db, 'SELECT r.*, l.code FROM reservations r JOIN lots l ON l.id = r.lot_id WHERE r.party_id = ?', id))
    ev.push({ date: r.created_at.slice(0, 10), type: 'prenotazione', ref: r.code, text: `Prenotati ${r.qty} pz dal lotto ${r.code}${r.delivery_date ? `, consegna ${csvDate(r.delivery_date)}` : ''} · ${r.status}`, link: `/lotti/${r.lot_id}` });
  if (canAny(user, DDT_VIEW)) {
    for (const d of all(db, 'SELECT d.*, c.name AS causale FROM ddts d JOIN ddt_causali c ON c.id = d.causale_id WHERE d.party_id = ?', id)) {
      ev.push({ date: d.date, type: 'ddt', ref: docName('DDT', d.number), text: `${docName('DDT', d.number)} ${d.direction === 'uscita' ? 'in uscita' : 'in ingresso'} · ${d.causale}${d.packages ? ` · ${d.packages}` : ''} · ${d.status}`, link: `/ddt/${d.id}` });
      if (d.invoice_number && !d.sale_doc_id) ev.push({ date: d.invoice_date ?? d.date, type: 'fattura_collegata', ref: `DDT ${d.number}`, text: `DDT ${d.number} → fattura ${d.invoice_number}`, link: `/ddt/${d.id}` });
    }
    for (const s of all(db, 'SELECT * FROM shipments WHERE party_id = ?', id))
      ev.push({ date: s.actual_departure ?? s.planned_departure ?? s.created_at.slice(0, 10), type: 'spedizione', ref: s.code, text: `Spedizione ${s.code} · ${s.country} · ${s.status.replace('_', ' ')}`, link: `/spedizioni/${s.id}` });
  }
  if (canAny(user, EXPENSES_VIEW))
    for (const e of all(db, 'SELECT * FROM expense_docs WHERE supplier_id = ?', id))
      ev.push({ date: e.date, type: 'fattura_ricevuta', ref: `${e.doc_type} ${e.number}`, text: `${e.doc_type} ${e.number} del ${csvDate(e.date)} · ${Number(e.total).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' })}`, link: '/spese' });
  for (const c of all(db, `SELECT c.*, u.full_name FROM change_log c LEFT JOIN users u ON u.id = c.user_id WHERE c.table_name = 'parties' AND c.record_id = ? AND (c.field = 'note' OR c.field LIKE 'legend:%')`, String(id))) {
    const d = describeChange(db, c);
    if (c.field === 'note') ev.push({ date: c.at.slice(0, 10), at: `${c.at}#${String(c.id).padStart(9, '0')}`, type: 'nota', ref: 'Nota', text: `Nota ${c.after ? 'aggiornata' : 'cancellata'}${c.full_name ? ` da ${c.full_name}` : ''}`, link: null });
    else ev.push({ date: c.at.slice(0, 10), at: `${c.at}#${String(c.id).padStart(9, '0')}`, type: 'legenda', ref: d.label, text: `${d.label}: da ${d.before_text} a ${d.after_text}`, link: null });
  }
  const types = String(f.types ?? '').split(',').filter(Boolean);
  let out = ev.filter((e) => (!types.length || types.includes(e.type)) && (!f.from || e.date >= f.from) && (!f.to || e.date <= f.to));
  out.sort((a, b) => (b.at ?? b.date).localeCompare(a.at ?? a.date));
  out = out.map(({ at: _at, ...e }) => e);
  const limit = Math.min(Number(f.limit) || 50, 500);
  const offset = Number(f.offset) || 0;
  return { total: out.length, rows: out.slice(offset, offset + limit) };
}

// ------------------------------------------------------------------ Collegamento dei nomi (§5)

const LINKED = [
  { table: 'sales_docs', label: 'Vendita', name: 'customer', desc: (r: any) => `${r.doc_type} ${r.number} del ${csvDate(r.date)}` },
  { table: 'reservations', label: 'Prenotazione', name: 'customer', desc: (r: any) => `Prenotazione di ${r.qty} pz del ${csvDate(r.created_at.slice(0, 10))}` },
] as const;

/**
 * §5.3: collega le vendite e le prenotazioni che hanno solo il nome. Con una scheda si collega, con nessuna la crea,
 * con più schede resta «da collegare». Si può ripetere: tocca solo i documenti senza `party_id` (CL-T13).
 * Il nome scritto sul documento non cambia mai (CL-R4).
 */
export function linkLegacyNames(db: DB, user: User) {
  return tx(db, () => {
    let linked = 0, created = 0, pending = 0;
    for (const t of LINKED) {
      for (const r of all(db, `SELECT id, ${t.name} AS name FROM ${t.table} WHERE party_id IS NULL ORDER BY id`)) {
        const found = findParties(db, { name: r.name });
        let pid: number | null = null;
        if (found.length === 1) pid = found[0].id;
        else if (found.length === 0 && normName(r.name)) { pid = saveParty(db, user, { name: String(r.name).trim(), roles: ['customer'] }, true); created++; }
        if (!pid) { pending++; continue; }
        if (found.length === 1 && !found[0].is_customer) run(db, 'UPDATE parties SET is_customer = 1 WHERE id = ?', pid);
        run(db, `UPDATE ${t.table} SET party_id = ? WHERE id = ?`, pid, r.id);
        logChange(db, user, t.table, r.id, 'party_id', null, pid, 'Collegamento automatico del nome scritto sul documento');
        linked++;
      }
    }
    return { linked, created, pending };
  });
}
const unlinkedCount = (db: DB) => LINKED.reduce((s, t) => s + (one(db, `SELECT count(*) AS n FROM ${t.table} WHERE party_id IS NULL`).n as number), 0);

/** Pagina «Da collegare»: i documenti senza scheda, con le schede candidate */
export function unlinked(db: DB, user: User) {
  requireAny(user, PARTY_EDIT);
  return LINKED.flatMap((t) => all(db, `SELECT * FROM ${t.table} WHERE party_id IS NULL ORDER BY id DESC`).map((r) => ({
    table: t.table, id: r.id, type: t.label, name: r[t.name], description: t.desc(r),
    candidates: findParties(db, { name: r[t.name] }).map((p) => ({ id: p.id, name: p.name, city: p.city, vat: p.vat })),
  })));
}
/** Collega a mano un documento a una scheda (cambia solo `party_id`, CL-R4) */
export function linkDocument(db: DB, user: User, inp: { table: string; id: number; party_id: number }) {
  requireAny(user, PARTY_EDIT);
  const t = LINKED.find((x) => x.table === inp.table) ?? fail('Tipo di documento non valido');
  return tx(db, () => {
    const r = one(db, `SELECT * FROM ${t.table} WHERE id = ?`, inp.id) ?? fail('Documento non trovato', 404);
    const p = getParty(db, Number(inp.party_id));
    if (p.merged_into || p.archived) fail('Scegli una scheda attiva');
    if (r.party_id === p.id) return;
    run(db, `UPDATE ${t.table} SET party_id = ? WHERE id = ?`, p.id, r.id);
    if (!p.is_customer) run(db, 'UPDATE parties SET is_customer = 1 WHERE id = ?', p.id);
    logChange(db, user, t.table, r.id, 'party_id', r.party_id, p.id, 'Collegamento a mano');
  });
}

/** La controparte di un documento nuovo (vendita, prenotazione): dalla scelta, oppure dal nome (CL-R2). Più schede: resta da collegare */
export function resolveCustomer(db: DB, user: User, inp: { party_id?: number | null; customer?: string | null }) {
  if (inp.party_id) {
    const p = getParty(db, Number(inp.party_id));
    if (!p.is_customer) run(db, 'UPDATE parties SET is_customer = 1 WHERE id = ?', p.id);
    return { id: p.id as number, name: p.name as string };
  }
  const name = String(inp.customer ?? '').trim();
  const found = findParties(db, { name });
  if (found.length === 1) { if (!found[0].is_customer) run(db, 'UPDATE parties SET is_customer = 1 WHERE id = ?', found[0].id); return { id: found[0].id as number, name }; }
  if (found.length === 0 && name) return { id: saveParty(db, user, { name, roles: ['customer'] }, true), name };
  return { id: null, name };
}

// ------------------------------------------------------------------ Unione (§8, CL-R5)

const REFS: [string, string][] = [
  ['sales_docs', 'party_id'], ['reservations', 'party_id'], ['ddts', 'party_id'], ['ddts', 'carrier_id'], ['shipments', 'party_id'], ['shipments', 'carrier_id'],
  ['shipments', 'broker_id'], ['expense_docs', 'supplier_id'], ['vehicles', 'supplier_id'], ['fleet_jobs', 'supplier_id'],
];
const existingRefs = (db: DB) => REFS.filter(([t, c]) => all(db, `PRAGMA table_info(${t})`).some((x: any) => x.name === c));

export function mergePreview(db: DB, user: User, fromId: number, intoId: number) {
  if (!user.is_admin) fail('Solo l\'amministratore può unire due schede', 403);
  if (fromId === intoId) fail('Scegli due schede diverse');
  const from = getParty(db, fromId), into = getParty(db, intoId);
  if (from.merged_into || into.merged_into) fail('Una delle due schede è già stata unita');
  const counts = existingRefs(db).map(([t, c]) => ({ table: t, column: c, n: one(db, `SELECT count(*) AS n FROM ${t} WHERE ${c} = ?`, fromId).n as number })).filter((x) => x.n);
  const vf = valuesOf(db, fromId), vi = valuesOf(db, intoId);
  const conflicts = vf.flatMap((a) => {
    const b = vi.find((x) => x.legend_id === a.legend_id);
    return b && b.item_id !== a.item_id ? [{ legend_id: a.legend_id, legend: a.legend, from: { id: a.item_id, name: a.name }, into: { id: b.item_id, name: b.name } }] : [];
  });
  return { from, into, counts, values_from: vf, conflicts, note_from: from.note };
}

/** CL-R5: sposta i riferimenti, accoda la nota, archivia la scheda doppia con `merged_into`. Tutto in una transazione, solo admin */
export function mergeParties(db: DB, user: User, inp: { from_id: number; into_id: number; keep?: Record<string, number> }) {
  const fromId = Number(inp.from_id), intoId = Number(inp.into_id);
  return tx(db, () => {
    const pv = mergePreview(db, user, fromId, intoId);
    for (const { table, column } of pv.counts) {
      for (const r of all(db, `SELECT id FROM ${table} WHERE ${column} = ?`, fromId)) logChange(db, user, table, r.id, column, fromId, intoId, `Unione della scheda ${pv.from.name}`);
      run(db, `UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`, intoId, fromId);
    }
    // Voci di legenda: quelle che mancano passano; in caso di conflitto l'admin sceglie (`keep[legend_id]`)
    for (const v of pv.values_from) {
      const cur = one(db, 'SELECT item_id FROM party_legend_values WHERE party_id = ? AND legend_id = ?', intoId, v.legend_id);
      const want = cur ? Number(inp.keep?.[v.legend_id] ?? cur.item_id) : v.item_id;
      if (want !== (cur?.item_id ?? null)) {
        run(db, `INSERT INTO party_legend_values (party_id, legend_id, item_id, set_at, set_by) VALUES (?, ?, ?, datetime('now'), ?)
                 ON CONFLICT (party_id, legend_id) DO UPDATE SET item_id = excluded.item_id`, intoId, v.legend_id, want, user.id);
        logChange(db, user, 'parties', intoId, legendField(v.legend_id), cur?.item_id ?? null, want, `Unione della scheda ${pv.from.name}`);
      }
    }
    run(db, 'DELETE FROM party_legend_values WHERE party_id = ?', fromId);
    // Ruoli: la scheda che resta prende anche quelli della doppia
    for (const k of Object.values(ROLES)) if (pv.from[k] && !pv.into[k]) { run(db, `UPDATE parties SET ${k} = 1 WHERE id = ?`, intoId); logChange(db, user, 'parties', intoId, k, 0, 1); }
    if (pv.from.note) {
      const note = [pv.into.note, `— Da ${pv.from.name}: ${pv.from.note}`].filter(Boolean).join('\n\n');
      run(db, 'UPDATE parties SET note = ? WHERE id = ?', note, intoId);
      logChange(db, user, 'parties', intoId, 'note', pv.into.note, note, `Unione della scheda ${pv.from.name}`);
    }
    // La partita IVA della doppia si libera (indice unico), ma resta scritta in change_log
    run(db, 'UPDATE parties SET archived = 1, merged_into = ?, vat = NULL WHERE id = ?', intoId, fromId);
    logChange(db, user, 'parties', fromId, 'merged_into', null, intoId);
    if (pv.from.vat) logChange(db, user, 'parties', fromId, 'vat', pv.from.vat, null, 'Unione');
    logChange(db, user, 'parties', fromId, 'archived', pv.from.archived, 1);
    return { into_id: intoId, moved: pv.counts.reduce((s, c) => s + c.n, 0) };
  });
}

// ------------------------------------------------------------------ Export (§3.3)

function exportRows(db: DB, user: User, f: CustomerFilters) {
  const { rows } = listCustomers(db, user, f);
  const legends = listLegends(db).legends.filter((l) => !l.archived);
  const full = new Map(all(db, 'SELECT * FROM parties').map((r) => [r.id, r]));
  const headers = ['Ragione sociale', 'Ruoli', 'Partita IVA', 'Codice fiscale', 'Indirizzo', 'CAP', 'Città', 'Provincia', 'Paese', 'Referente', 'Telefono', 'Cellulare', 'Email', 'PEC', 'Codice SDI',
    ...legends.map((l) => l.name), 'Ultima interazione', 'Pezzi ultimi 12 mesi', 'Nota'];
  const data = rows.map((r) => {
    const p = full.get(r.id);
    return [p.name, r.roles.map((x) => ROLE_LABEL[x]).join(', '), p.vat, p.tax_code, p.address, p.zip, p.city, p.province, p.country, p.contact_person, p.phone, p.mobile, p.email, p.pec, p.sdi_code,
      ...legends.map((l) => r.legend_values[l.id] ?? null), r.last ? `${csvDate(r.last.date)} · ${r.last.label}` : null, r.pieces_12m, p.note];
  });
  return { headers, data };
}
export function customersCsv(db: DB, user: User, f: CustomerFilters) {
  const { headers, data } = exportRows(db, user, f);
  return toCsv(headers, data);
}
export async function customersXlsx(db: DB, user: User, f: CustomerFilters) {
  const { headers, data } = exportRows(db, user, f);
  const sheet = [
    headers.map((value) => ({ value, fontWeight: 'bold' as const, backgroundColor: '#e9efe4' })),
    ...data.map((r) => r.map((v) => (v == null || v === '' ? null : typeof v === 'number' ? { type: Number, value: v } : { type: String, value: String(v) }))),
  ];
  return writeExcelFile([{ sheet: 'Clienti', data: sheet as any, columns: headers.map((h) => ({ width: h === 'Nota' ? 50 : 18 })), stickyRowsCount: 1 }] as any).toBuffer();
}
