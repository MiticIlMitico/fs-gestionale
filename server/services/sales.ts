// Collegamento con vendite e fatturazione (§5.6, R17)
import { DB, all, one, run, insert, tx } from '../db.js';
import { User, requirePerm, fail } from '../domain/permissions.js';
import { costOut } from '../domain/costs.js';
import { saleLineMismatch } from '../domain/sales.js';
import {
  getLot, stockOf, stockAt, costOf, reservedOf, ensureOperable, refreshClosedMany, createOp, addMove, addCost,
  checkDate, posInt, nowIso, locationCode, getLocation, stockByLocation,
} from './core.js';
import { reverseOp } from './ops.js';

/** Funzione 1 per il settore vendite: lotti disponibili per articolo */
export function availableLots(db: DB, articleCode: string) {
  const lots = all(db, 'SELECT * FROM lots WHERE article_code = ? AND closed = 0 AND cancelled = 0 ORDER BY birth_date, code', articleCode);
  return lots.map((l) => {
    const stock = stockOf(db, l.id);
    const reserved = reservedOf(db, l.id);
    return {
      id: l.id, code: l.code, site_code: l.site_code, blocked: !!l.blocked, birth_date: l.birth_date,
      stock, reserved, available: stock - reserved,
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
  inp: { doc_type: 'DDT' | 'Fattura'; number: string; date: string; customer: string; lines: SaleLine[] },
) {
  requirePerm(user, 'vendite');
  const date = checkDate(inp.date);
  if (!inp.number?.trim()) fail('Numero documento obbligatorio');
  if (!inp.customer?.trim()) fail('Cliente obbligatorio');
  if (!inp.lines?.length) fail('Inserire almeno una riga');
  return tx(db, () => {
    const docId = insert(db, 'sales_docs', {
      doc_type: inp.doc_type === 'Fattura' ? 'Fattura' : 'DDT', number: inp.number.trim(), date, customer: inp.customer.trim(),
      status: 'emesso', created_by: user.id, created_at: nowIso(),
    });
    const opId = createOp(db, user, { type: 'vendita', date, document: `${inp.doc_type} ${inp.number}`, customer: inp.customer.trim(), sale_doc_id: docId });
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
          "UPDATE reservations SET status = 'evasa', closed_op_id = ? WHERE lot_id = ? AND status = 'attiva' AND lower(trim(customer)) = lower(trim(?))",
          opId, lot.id, inp.customer,
        );
        lotsTouched.add(lot.id);
      }
    });
    return { doc_id: docId, op_id: opId, closed_lots: refreshClosedMany(db, lotsTouched) };
  });
}

/** Annullamento del documento: storno degli scarichi */
export function cancelSale(db: DB, user: User, docId: number, reason: string) {
  requirePerm(user, 'vendite');
  return tx(db, () => {
    const doc = one(db, 'SELECT * FROM sales_docs WHERE id = ?', docId);
    if (!doc) fail('Documento non trovato', 404);
    if (doc.status === 'annullato') fail('Documento già annullato');
    const r = reverseOp(db, user, doc.op_id, reason || `Annullamento ${doc.doc_type} ${doc.number}`, true);
    run(db, "UPDATE sales_docs SET status = 'annullato', cancel_op_id = ? WHERE id = ?", r.op_id, docId);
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
