// Collegamento con vendite e fatturazione (§5.6, R17)
import { DB, all, one, run, insert, tx } from '../db.js';
import { User, requirePerm, fail } from '../domain/permissions.js';
import { costOut } from '../domain/costs.js';
import { saleLineMismatch, invoiceLinkProblem, docLabel, LinkDoc } from '../domain/sales.js';
import { toCsv, csvDate } from '../domain/csv.js';
import { resolveCustomer } from './customers.js';
import {
  getLot, stockOf, stockAt, costOf, reservedOf, ensureOperable, refreshClosedMany, createOp, addMove, addCost,
  checkDate, posInt, nowIso, locationCode, getLocation, stockByLocation, logChange,
} from './core.js';
import { reverseOp } from './ops.js';
import { waitingUntil } from './phytoLabel.js';
import { markInvoicedBySale, releaseSale } from './ddt.js';

/** Funzione 1 per il settore vendite: lotti disponibili per articolo */
export function availableLots(db: DB, articleCode: string) {
  const lots = all(db, 'SELECT * FROM lots WHERE article_code = ? AND closed = 0 AND cancelled = 0 ORDER BY birth_date, code', articleCode);
  return lots.map((l) => {
    const stock = stockOf(db, l.id);
    const reserved = reservedOf(db, l.id);
    return {
      id: l.id, code: l.code, site_code: l.site_code, blocked: !!l.blocked, birth_date: l.birth_date,
      stock, reserved, available: stock - reserved,
      // Tempo di carenza in corso oggi: la pagina lo confronta con la data del documento
      waiting: waitingUntil(db, l.id),
      reservations: all(db, "SELECT id, customer, qty, delivery_date FROM reservations WHERE lot_id = ? AND status = 'attiva'", l.id),
      positions: stockByLocation(db, l.id).map((p) => ({ ...p, code: locationCode(db, getLocation(db, p.location_id)) })),
    };
  });
}

export interface SaleLine {
  article_code: string;
  qty: number;
  allocations: { lot_id: number; location_id: number; qty: number }[];
}

/** Funzione 2: scarica per vendita all'emissione del documento */
export function issueSale(
  db: DB,
  user: User,
  inp: { doc_type: 'DDT' | 'Fattura'; number: string; date: string; customer: string; party_id?: number | null; lines: SaleLine[]; ddt_ids?: number[] },
) {
  requirePerm(user, 'vendite');
  const date = checkDate(inp.date);
  if (!inp.number?.trim()) fail('Numero documento obbligatorio');
  if (!inp.customer?.trim()) fail('Cliente obbligatorio');
  if (!inp.lines?.length) fail('Inserire almeno una riga');
  return tx(db, () => {
    // Clienti §5.1: la controparte punta alla scheda; il nome resta come scritto sul documento (CL-R4)
    const party = resolveCustomer(db, user, { party_id: inp.party_id, customer: inp.customer });
    const docId = insert(db, 'sales_docs', {
      doc_type: inp.doc_type === 'Fattura' ? 'Fattura' : 'DDT', number: inp.number.trim(), date, customer: inp.customer.trim(),
      status: 'emesso', created_by: user.id, created_at: nowIso(), party_id: party.id,
    });
    // In carenza si avvisa e resta scritto nell'operazione, ma non si blocca: per le piante in vaso va confermato se il limite vale
    const waiting = [...new Set(inp.lines.flatMap((l) => (l.allocations ?? []).filter((a) => Number(a.qty) > 0).map((a) => Number(a.lot_id))))]
      .map((id) => ({ lot: getLot(db, id), w: waitingUntil(db, id, date) })).filter((x) => x.w)
      .map((x) => `Lotto ${x.lot.code} in carenza fino al ${csvDate(x.w!.until)} (${x.w!.product})`);
    const opId = createOp(db, user, { type: 'vendita', date, notes: waiting.join('; ') || undefined, document: `${inp.doc_type} ${inp.number}`, customer: inp.customer.trim(), sale_doc_id: docId });
    run(db, 'UPDATE sales_docs SET op_id = ? WHERE id = ?', opId, docId);
    const lotsTouched = new Set<number>();
    inp.lines.forEach((line, i) => {
      const art = one(db, 'SELECT code FROM articles WHERE code = ?', line.article_code);
      if (!art) fail(`Riga ${i + 1}: articolo ${line.article_code} inesistente`);
      const qty = posInt(line.qty, `Riga ${i + 1}, quantità`);
      const allocs = (line.allocations ?? []).filter((a) => Number(a.qty) > 0);
      const sum = allocs.reduce((s, a) => s + posInt(a.qty, 'Quantità dal lotto'), 0);
      const mismatch = saleLineMismatch(i + 1, qty, sum);
      if (mismatch) fail(mismatch);
      const lineId = insert(db, 'sales_lines', { doc_id: docId, article_code: line.article_code, qty });
      for (const a of allocs) {
        const lot = getLot(db, Number(a.lot_id));
        if (lot.article_code !== line.article_code) fail(`Il lotto ${lot.code} non è dell'articolo ${line.article_code}`);
        ensureOperable(lot, 'vendere');
        const here = stockAt(db, lot.id, Number(a.location_id));
        if (Number(a.qty) > here) fail(`Il lotto ${lot.code} ha ${here} pz nella posizione scelta (R11)`);
        const stock = stockOf(db, lot.id);
        const cost = costOf(db, lot.id);
        addMove(db, user, opId, { lot_id: lot.id, location_id: Number(a.location_id), qty: -Number(a.qty), kind: 'scarico', causale: 'vendita', date });
        addCost(db, lot.id, opId, date, 'uscita', -costOut(cost, stock, Number(a.qty)), `Vendita ${inp.doc_type} ${inp.number}`);
        insert(db, 'sales_allocations', { line_id: lineId, lot_id: lot.id, location_id: Number(a.location_id), qty: Number(a.qty) });
        // Se il lotto aveva una prenotazione di quel cliente, si chiude
        run(
          db,
          "UPDATE reservations SET status = 'evasa', closed_op_id = ? WHERE lot_id = ? AND status = 'attiva' AND (lower(trim(customer)) = lower(trim(?)) OR (party_id IS NOT NULL AND party_id = ?))",
          opId, lot.id, inp.customer, party.id,
        );
        lotsTouched.add(lot.id);
      }
    });
    // Fatturazione dei DDT del registro: passano a «fatturato» (Registro DDT §2.3)
    if (inp.ddt_ids?.length) markInvoicedBySale(db, user, inp.ddt_ids.map(Number), { id: docId, doc_type: inp.doc_type === 'Fattura' ? 'Fattura' : 'DDT', number: inp.number.trim(), date });
    return { doc_id: docId, op_id: opId, warnings: waiting, closed_lots: refreshClosedMany(db, lotsTouched) };
  });
}

/** Annullamento del documento: storno degli scarichi */
export function cancelSale(db: DB, user: User, docId: number, reason: string) {
  requirePerm(user, 'vendite');
  return tx(db, () => {
    const doc = one(db, 'SELECT * FROM sales_docs WHERE id = ?', docId);
    if (!doc) fail('Documento non trovato', 404);
    if (doc.status === 'annullato') fail('Documento già annullato');
    if (doc.invoice_ref) fail(`${docLabel(doc)} è collegato alla fattura ${doc.invoice_ref}: scollegalo prima di annullarlo (Documenti di vendita)`);
    const r = reverseOp(db, user, doc.op_id, reason || `Annullamento ${doc.doc_type} ${doc.number}`, true);
    run(db, "UPDATE sales_docs SET status = 'annullato', cancel_op_id = ? WHERE id = ?", r.op_id, docId);
    releaseSale(db, user, docId);
    return r;
  });
}

export function listSales(db: DB) {
  const docs = all(db, 'SELECT * FROM sales_docs ORDER BY date DESC, id DESC LIMIT 300');
  return docs.map((d) => ({
    ...d,
    lines: all(db, 'SELECT * FROM sales_lines WHERE doc_id = ?', d.id).map((l) => ({
      ...l,
      allocations: all(
        db,
        'SELECT sa.*, l.code lot_code FROM sales_allocations sa JOIN lots l ON l.id = sa.lot_id WHERE sa.line_id = ?',
        l.id,
      ).map((a) => ({ ...a, location_code: locationCode(db, getLocation(db, a.location_id)) })),
    })),
  }));
}

// ---------------------------------------------------------------- Documenti di vendita (Fase 4 §6.2)

export interface DocFilters {
  from?: string;
  to?: string;
  customer?: string;
  type?: string;
  /** 'da_fatturare': solo DDT emessi non ancora collegati a una fattura; 'collegati': solo DDT collegati */
  invoice?: string;
}

/** Elenco dei documenti generati dalle vendite, con righe e pezzi. Nessun importo (non ancora previsto). */
export function listDocuments(db: DB, user: User, f: DocFilters = {}) {
  requirePerm(user, 'vendite');
  const where: string[] = [];
  const p: any[] = [];
  if (f.from) (where.push('d.date >= ?'), p.push(checkDate(f.from, 'Data «dal»')));
  if (f.to) (where.push('d.date <= ?'), p.push(checkDate(f.to, 'Data «al»')));
  if (f.customer?.trim()) (where.push("lower(d.customer) LIKE '%' || lower(?) || '%'"), p.push(f.customer.trim()));
  if (f.type) {
    if (f.type !== 'DDT' && f.type !== 'Fattura') fail('Tipo di documento non valido');
    where.push('d.doc_type = ?'), p.push(f.type);
  }
  if (f.invoice === 'da_fatturare') where.push("d.doc_type = 'DDT' AND d.status = 'emesso' AND d.invoice_ref IS NULL");
  else if (f.invoice === 'collegati') where.push('d.invoice_ref IS NOT NULL');
  const docs = all(
    db,
    `SELECT d.id, d.doc_type, d.number, d.date, d.customer, d.status, d.invoice_ref, d.invoice_date,
            (SELECT COUNT(*) FROM sales_lines l WHERE l.doc_id = d.id) lines,
            (SELECT COALESCE(SUM(qty), 0) FROM sales_lines l WHERE l.doc_id = d.id) pieces,
            (SELECT o.date FROM operations o WHERE o.id = d.cancel_op_id) cancelled_on
       FROM sales_docs d ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY d.date DESC, d.id DESC`,
    ...p,
  );
  // Modifiche al collegamento con la fattura (collega / scollega), dal registro delle modifiche
  const history = new Map<string, any[]>();
  if (docs.length)
    for (const h of all(
      db,
      `SELECT c.record_id, c.before, c.after, c.at, c.note, u.full_name user_name FROM change_log c LEFT JOIN users u ON u.id = c.user_id
        WHERE c.table_name = 'sales_docs' AND c.field = 'invoice_ref' ORDER BY c.at, c.id`,
    )) history.set(h.record_id, [...(history.get(h.record_id) ?? []), h]);
  return docs.map((d) => ({ ...d, label: docLabel(d), invoice_history: history.get(String(d.id)) ?? [] }));
}

/** Export CSV dei documenti con gli stessi filtri dell'elenco (separatore «;», BOM UTF-8 per Excel) */
export function documentsCsv(db: DB, user: User, f: DocFilters = {}) {
  const rows = listDocuments(db, user, f);
  return toCsv(
    ['Tipo', 'Numero', 'Data', 'Cliente', 'Righe', 'Pezzi', 'Stato', 'Fattura differita', 'Data fattura'],
    rows.map((d) => [d.doc_type, d.number, csvDate(d.date), d.customer, d.lines, d.pieces, d.status, d.invoice_ref ?? '', csvDate(d.invoice_date)]),
  );
}

/**
 * Collega uno o più DDT dello stesso cliente a una fattura differita (anche fatta con un altro programma).
 * È un dato anagrafico del documento: righe, quantità, movimenti e costi non cambiano.
 * Ogni collegamento resta nel registro delle modifiche (change_log).
 */
export function linkInvoice(db: DB, user: User, inp: { doc_ids: number[]; invoice_ref: string; invoice_date: string; note?: string }) {
  requirePerm(user, 'vendite');
  const ref = String(inp.invoice_ref ?? '').trim();
  const date = checkDate(inp.invoice_date, 'Data della fattura');
  const ids = [...new Set((inp.doc_ids ?? []).map(Number))];
  return tx(db, () => {
    const docs = ids.map((id) => {
      const d = one(db, 'SELECT * FROM sales_docs WHERE id = ?', id) as LinkDoc | undefined;
      if (!d) fail('Documento non trovato', 404);
      return d!;
    });
    const sameRef = ref
      ? (all(db, "SELECT * FROM sales_docs WHERE lower(trim(invoice_ref)) = lower(?) AND substr(invoice_date, 1, 4) = ?", ref, date.slice(0, 4)) as LinkDoc[])
      : [];
    const problem = invoiceLinkProblem(docs, { ref, date }, sameRef);
    if (problem) fail(problem);
    for (const d of docs) {
      run(db, 'UPDATE sales_docs SET invoice_ref = ?, invoice_date = ? WHERE id = ?', ref, date, d.id);
      logChange(db, user, 'sales_docs', d.id, 'invoice_ref', null, `${ref} del ${csvDate(date)}`, inp.note?.trim() || `Collegato alla fattura ${ref}`);
    }
    return { linked: docs.length, invoice_ref: ref, invoice_date: date };
  });
}

/** Scollega un DDT dalla sua fattura (es. numero sbagliato). Il motivo resta nel registro delle modifiche. */
export function unlinkInvoice(db: DB, user: User, docId: number, reason: string) {
  requirePerm(user, 'vendite');
  if (!reason?.trim()) fail('Scrivi il motivo: resta nella storia del documento');
  return tx(db, () => {
    const d = one(db, 'SELECT * FROM sales_docs WHERE id = ?', docId);
    if (!d) fail('Documento non trovato', 404);
    if (!d.invoice_ref) fail(`${docLabel(d)} non è collegato a nessuna fattura`);
    run(db, 'UPDATE sales_docs SET invoice_ref = NULL, invoice_date = NULL WHERE id = ?', docId);
    logChange(db, user, 'sales_docs', docId, 'invoice_ref', `${d.invoice_ref} del ${csvDate(d.invoice_date)}`, null, reason.trim());
    return { ok: true };
  });
}
