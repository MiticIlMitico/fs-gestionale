// Movimenti sui lotti: carichi, spostamenti, scarti, rettifiche, trasformazioni, storni (§4–§5)
import { EVENT_KINDS } from '../domain/fieldEvents.js';
import { DB, all, one, run, insert, tx } from '../db.js';
import { User, requirePerm, requireAdmin, fail, can } from '../domain/permissions.js';
import { costOut, allocate, round2 } from '../domain/costs.js';
import { resolveCustomer } from './customers.js';
import { closureWarnings } from './phyto.js';
import {
  getLot, stockOf, stockAt, costOf, reservedOf, ensureOperable, refreshClosed, refreshClosedMany, nextRootCode, nextChildCode,
  ensureDestination, takeFrom, createOp, addMove, addCost, logChange, createLot, checkDate, posInt, nowIso,
  lastPrice, getLocation, locationCode, resolvePot, checkPot, lotPotProblem, today,
} from './core.js';

export const SCRAP_REASONS = ['moria', 'malattia', 'qualita'] as const;
const checkReason = (r: any) => {
  if (!SCRAP_REASONS.includes(r)) fail('Causale di scarto obbligatoria: moria, malattia o qualità');
  return r as string;
};

const varietyOf = (db: DB, article: string) => one(db, 'SELECT variety_code FROM articles WHERE code = ?', article)?.variety_code;

// ---------------------------------------------------------------- Carichi

export interface ReceiveRow {
  article_code: string;
  qty: number;
  unit_price?: number | null;
  pot_material_id?: number | null;
  mode?: 'single' | 'split';
  allocations: { location_id: number; qty: number }[];
}

/** Ricevimento merce da acquisto (§4.6): un lotto per riga oppure diviso in più lotti */
export function receivePurchase(
  db: DB,
  user: User,
  inp: { date: string; site_code: string; supplier: string; document: string; notes?: string; rows: ReceiveRow[] },
) {
  requirePerm(user, 'carico');
  const date = checkDate(inp.date);
  if (!inp.supplier?.trim()) fail('Indicare il fornitore');
  if (!inp.document?.trim()) fail('Indicare il DDT del fornitore');
  if (!inp.rows?.length) fail('Inserire almeno una riga');
  return tx(db, () => {
    const opId = createOp(db, user, { type: 'carico_acquisto', date, document: inp.document, notes: inp.notes });
    const created: { id: number; code: string }[] = [];
    inp.rows.forEach((row, i) => {
      const qty = posInt(row.qty, `Riga ${i + 1}, quantità arrivata`);
      const allocs = (row.allocations ?? []).filter((a) => Number(a.qty) > 0);
      if (!allocs.length) fail(`Riga ${i + 1}: indicare la serra o terrazza di destinazione`);
      const sum = allocs.reduce((s, a) => s + posInt(a.qty, `Riga ${i + 1}, quantità`), 0);
      if (sum !== qty) fail(`Riga ${i + 1}: la somma delle quantità (${sum}) deve essere uguale a quella arrivata (${qty})`);
      allocs.forEach((a) => ensureDestination(db, a.location_id, inp.site_code));
      const price = row.unit_price ? Number(row.unit_price) : 0;
      if (price < 0) fail('Prezzo non valido');
      // R27: il vaso deve coincidere con l'articolo; se manca e c'è un solo vaso compatibile si usa quello
      const potId = resolvePot(db, row.article_code, row.pot_material_id, inp.rows.length > 1 ? `Riga ${i + 1}: ` : '');
      const groups = row.mode === 'split' ? allocs.map((a) => [a]) : [allocs];
      for (const g of groups) {
        const gQty = g.reduce((s, a) => s + Number(a.qty), 0);
        const code = nextRootCode(db, inp.site_code, date);
        const id = createLot(db, user, {
          code, article_code: row.article_code, site_code: inp.site_code, origin: 'acquisto', birth_date: date,
          pot_material_id: potId, supplier: inp.supplier, purchase_doc: inp.document, initial_qty: gQty, op_id: opId,
        });
        for (const a of g) addMove(db, user, opId, { lot_id: id, location_id: Number(a.location_id), qty: Number(a.qty), kind: 'carico', causale: 'acquisto', date });
        addCost(db, id, opId, date, 'acquisto', gQty * price, `${gQty} pz × ${price.toFixed(2)} €`);
        created.push({ id, code });
      }
    });
    return { op_id: opId, lots: created };
  });
}

/** Nuovo lotto da talea (§4.6): costo iniziale 0 (R23) */
export function newCuttingLot(
  db: DB,
  user: User,
  inp: { article_code: string; qty: number; date: string; site_code: string; location_id: number; pot_material_id?: number | null; notes?: string },
) {
  requirePerm(user, 'carico');
  const date = checkDate(inp.date, 'Data di messa a radicare');
  const qty = posInt(inp.qty, 'Quantità messa a radicare');
  ensureDestination(db, inp.location_id, inp.site_code);
  return tx(db, () => {
    const potId = resolvePot(db, inp.article_code, inp.pot_material_id); // R27
    const opId = createOp(db, user, { type: 'carico_talea', date, notes: inp.notes });
    const code = nextRootCode(db, inp.site_code, date);
    const id = createLot(db, user, {
      code, article_code: inp.article_code, site_code: inp.site_code, origin: 'talea', birth_date: date,
      pot_material_id: potId, initial_qty: qty, op_id: opId,
    });
    addMove(db, user, opId, { lot_id: id, location_id: Number(inp.location_id), qty, kind: 'carico', causale: 'talea', date });
    if (inp.notes?.trim()) insert(db, 'lot_notes', { lot_id: id, text: inp.notes.trim(), created_at: nowIso(), user_id: user.id });
    return { op_id: opId, lots: [{ id, code }] };
  });
}

const INCOHERENT_POT = (code: string) =>
  `Il vaso registrato sul lotto ${code} non coincide con l'articolo (R27): l'amministratore può correggerlo dalla Home, in «Lotti con vaso incoerente»`;

/**
 * Correzione del vaso registrato su un lotto (F1.4): dato anagrafico, non un movimento.
 * Solo l'amministratore; resta nello storico con valore precedente, data e utente (R19).
 */
export function correctLotPot(db: DB, user: User, lotId: number, inp: { pot_material_id: number; note?: string }) {
  requireAdmin(user);
  return tx(db, () => {
    const lot = getLot(db, lotId);
    if (!inp.pot_material_id) fail('Scegli il vaso giusto');
    checkPot(db, lot.article_code, Number(inp.pot_material_id));
    if (Number(lot.pot_material_id) === Number(inp.pot_material_id)) return { changed: false };
    run(db, 'UPDATE lots SET pot_material_id = ? WHERE id = ?', Number(inp.pot_material_id), lot.id);
    logChange(db, user, 'lots', lot.code, 'tipo_vaso', lot.pot_material_id, Number(inp.pot_material_id), inp.note?.trim() || 'Correzione del vaso incoerente con l\'articolo (R27)');
    return { changed: true };
  });
}

// ---------------------------------------------------------------- Movimenti semplici

export interface MoveInput {
  lot_id: number;
  from_location_id: number;
  to_location_id: number;
  qty: number;
  scrap_qty?: number;
  scrap_reason?: string;
}

/** Spostamento nella stessa sede (§4.5), con eventuale scarto separato collegato */
export function moveLots(db: DB, user: User, inp: { moves: MoveInput[]; date: string; operator?: string; notes?: string }) {
  requirePerm(user, 'sposta');
  const date = checkDate(inp.date);
  if (!inp.moves?.length) fail('Nessun lotto da spostare');
  return tx(db, () => {
    // Agronomo QA-R2: partenza o arrivo in una serra chiusa per trattamento avvisa, non blocca; resta nelle note
    const closure = date === today() ? closureWarnings(db, inp.moves.flatMap((m) => [Number(m.from_location_id), Number(m.to_location_id)]).filter(Boolean)) : [];
    const notes = [inp.notes, closure.length && `Confermato in serra chiusa: ${closure.join('; ')}`].filter(Boolean).join('\n') || undefined;
    const opId = createOp(db, user, { type: 'spostamento', date, operator: inp.operator, notes });
    let scrapOp: number | null = null;
    const closed: { id: number; code: string }[] = [];
    for (const m of inp.moves) {
      const lot = getLot(db, Number(m.lot_id));
      ensureOperable(lot, 'spostare');
      const qty = posInt(m.qty ?? 0, `Quantità da spostare (${lot.code})`, true);
      const scrap = posInt(m.scrap_qty ?? 0, 'Piante morte o scartate', true);
      if (qty + scrap === 0) fail(`Quantità da spostare mancante per ${lot.code}`);
      const from = getLocation(db, Number(m.from_location_id));
      const to = ensureDestination(db, m.to_location_id);
      if (from.site_code !== lot.site_code) fail(`Il lotto ${lot.code} non è nella posizione di partenza indicata`);
      if (to.site_code !== lot.site_code) fail(`Spostamento verso un'altra sede: usa il trasferimento tra sedi (${lot.code})`);
      if (qty > 0 && from.id === to.id) fail('Posizione di partenza e di arrivo coincidono');
      const here = stockAt(db, lot.id, from.id);
      if (qty + scrap > here) fail(`In ${locationCode(db, from)} il lotto ${lot.code} ha ${here} pz: non si possono spostare/scartare ${qty + scrap} pz (R11)`);
      if (qty > 0) {
        addMove(db, user, opId, { lot_id: lot.id, location_id: from.id, qty: -qty, kind: 'spostamento', causale: 'spostamento', date });
        addMove(db, user, opId, { lot_id: lot.id, location_id: to.id, qty, kind: 'spostamento', causale: 'spostamento', date });
      }
      if (scrap > 0) {
        requirePerm(user, 'scarta');
        const reason = checkReason(m.scrap_reason);
        scrapOp ??= createOp(db, user, { type: 'scarto', date, operator: inp.operator, notes: 'Scarto durante lo spostamento', linked_op: opId });
        addMove(db, user, scrapOp, { lot_id: lot.id, location_id: from.id, qty: -scrap, kind: 'scarico', causale: 'scarto', reason, date });
      }
      closed.push(...refreshClosedMany(db, [lot.id]));
    }
    return { op_id: opId, scrap_op_id: scrapOp, closed_lots: closed, warnings: closure };
  });
}

/** Scarico non di vendita: scarto (moria, malattia, qualità) o campione/omaggio */
export function unload(
  db: DB,
  user: User,
  inp: { lot_id: number; location_id?: number | null; qty: number; causale?: 'scarto' | 'campione'; reason?: string; date: string; operator?: string; notes?: string },
) {
  requirePerm(user, 'scarta');
  const date = checkDate(inp.date);
  const causale = inp.causale === 'campione' ? 'campione' : 'scarto';
  const reason = causale === 'scarto' ? checkReason(inp.reason) : null;
  return tx(db, () => {
    const lot = getLot(db, Number(inp.lot_id));
    ensureOperable(lot, 'scaricare');
    const qty = posInt(inp.qty, 'Pezzi');
    const stock = stockOf(db, lot.id);
    const cost = costOf(db, lot.id);
    const parts = takeFrom(db, lot, qty, inp.location_id);
    const opId = createOp(db, user, { type: causale, date, operator: inp.operator, notes: inp.notes });
    for (const p of parts) addMove(db, user, opId, { lot_id: lot.id, location_id: p.location_id, qty: -p.qty, kind: 'scarico', causale, reason, date });
    // Lo scarto non porta via costo: resta sulle piante sopravvissute (§5.4). Il campione esce al costo unitario.
    if (causale === 'campione') addCost(db, lot.id, opId, date, 'uscita', -costOut(cost, stock, qty), `Campione/omaggio ${qty} pz`);
    return { op_id: opId, closed_lots: refreshClosedMany(db, [lot.id]) };
  });
}

/** Rettifica d'inventario (R16, T15): registra la differenza rispetto alla giacenza attesa */
export function inventoryAdjust(
  db: DB,
  user: User,
  inp: { lot_id: number; location_id: number; counted: number; date: string; article_code?: string; notes?: string },
) {
  requirePerm(user, 'rettifiche');
  const date = checkDate(inp.date);
  const counted = posInt(inp.counted, 'Pezzi contati', true);
  return tx(db, () => {
    const lot = getLot(db, Number(inp.lot_id));
    if (lot.cancelled) fail('Lotto annullato');
    if (inp.article_code && inp.article_code !== lot.article_code)
      fail(`Il lotto ${lot.code} è dell'articolo ${lot.article_code}, non ${inp.article_code}`);
    const loc = getLocation(db, Number(inp.location_id));
    if (loc.site_code !== lot.site_code) fail('La posizione non è nella sede del lotto');
    const expected = stockAt(db, lot.id, loc.id);
    const diff = counted - expected;
    if (lot.closed && diff > 0) fail(`Il lotto ${lot.code} è chiuso: non riceve altri movimenti (R13)`);
    let opId: number | null = null;
    let closed: { id: number; code: string }[] = [];
    if (diff !== 0) {
      opId = createOp(db, user, { type: 'rettifica', date, notes: inp.notes || `Inventario: attesi ${expected}, contati ${counted}` });
      addMove(db, user, opId, {
        lot_id: lot.id, location_id: loc.id, qty: diff, kind: diff > 0 ? 'carico' : 'scarico',
        causale: diff > 0 ? 'rettifica_positiva' : 'rettifica_negativa', reason: 'inventario', date,
      });
      closed = refreshClosedMany(db, [lot.id]);
    }
    insert(db, 'inventory_counts', { date, lot_id: lot.id, location_id: loc.id, counted, expected, diff, op_id: opId, user_id: user.id, created_at: nowIso() });
    return { op_id: opId, expected, counted, diff, closed_lots: closed };
  });
}

// ---------------------------------------------------------------- Prenotazioni nelle trasformazioni

type ResTarget = 'parent' | number; // indice del figlio
function moveReservations(
  db: DB, user: User, opId: number, parents: { lot: any; fullyTaken: boolean }[], childIds: number[], choices: { id: number; target: ResTarget }[] = [],
) {
  for (const p of parents) {
    const res = all(db, "SELECT * FROM reservations WHERE lot_id = ? AND status = 'attiva'", p.lot.id);
    for (const r of res) {
      const choice = choices.find((c) => Number(c.id) === r.id);
      // Totale: passano al figlio (R18). Parziale: sceglie l'utente, di default restano sul padre.
      let target: ResTarget = p.fullyTaken ? 0 : 'parent';
      if (choice) target = choice.target === 'parent' && p.fullyTaken ? 0 : choice.target;
      if (target === 'parent') continue;
      const childId = childIds[Number(target)] ?? childIds[0];
      run(db, 'UPDATE reservations SET lot_id = ? WHERE id = ?', childId, r.id);
      logChange(db, user, 'reservations', r.id, 'lot_id', p.lot.id, childId, `op:${opId}`);
    }
  }
}

// ---------------------------------------------------------------- Trasformazioni

interface ParentIn { lot_id: number; qty: number; from_location_id?: number | null }

/** Preleva dai padri: movimenti di trasformazione + scarto, restituisce i costi in uscita */
function drawParents(db: DB, user: User, opId: number, date: string, parents: { lot: any; qty: number; from?: number | null; scrap: number }[], causale: string) {
  let costTotal = 0;
  const info: { lot: any; fullyTaken: boolean; taken: number }[] = [];
  for (const p of parents) {
    const stock = stockOf(db, p.lot.id);
    const cost = costOf(db, p.lot.id);
    const parts = takeFrom(db, p.lot, p.qty, p.from);
    const out = costOut(cost, stock, p.qty); // R21: unitario × prelevati, scarti compresi
    costTotal += out;
    let scrapLeft = p.scrap;
    for (const part of parts) {
      const s = Math.min(scrapLeft, part.qty);
      scrapLeft -= s;
      if (part.qty - s > 0)
        addMove(db, user, opId, { lot_id: p.lot.id, location_id: part.location_id, qty: -(part.qty - s), kind: 'trasformazione', causale, date });
      if (s > 0)
        addMove(db, user, opId, { lot_id: p.lot.id, location_id: part.location_id, qty: -s, kind: 'scarico', causale: 'scarto', reason: (p as any).reason, date });
    }
    addCost(db, p.lot.id, opId, date, 'trasformazione', -out, `Uscita per ${causale}: ${p.qty} pz`);
    info.push({ lot: p.lot, fullyTaken: p.qty === stock, taken: p.qty });
  }
  return { costTotal: round2(costTotal), info };
}

function splitInt(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!sum) return weights.map(() => 0);
  const out = weights.map((w) => Math.floor((total * w) / sum));
  let rest = total - out.reduce((a, b) => a + b, 0);
  for (let i = 0; rest > 0; i = (i + 1) % out.length, rest--) out[i]++;
  return out;
}

export interface RepotChild {
  article_code: string;
  qty: number;
  pot_material_id?: number | null;
  pots_used?: number | null;
  location_id: number;
}

/**
 * Rinvaso (§4.5, §5.1): uno o più padri della stessa varietà → uno o più figli.
 * Con un padre i figli prendono il suffisso (R4); con più padri nasce un codice radice nuovo (R7).
 */
export function repot(
  db: DB,
  user: User,
  inp: {
    parents: ParentIn[];
    children: RepotChild[];
    scrap_qty?: number;
    scrap_reason?: string;
    date: string;
    operator?: string;
    notes?: string;
    reservations?: { id: number; target: ResTarget }[];
  },
) {
  requirePerm(user, 'rinvasa');
  const date = checkDate(inp.date);
  if (!inp.parents?.length) fail('Indicare il lotto da rinvasare');
  if (!inp.children?.length) fail('Indicare il lotto figlio');
  if (inp.parents.length > 1 && inp.children.length > 1) fail('Con più lotti padre si crea un solo figlio (R7)');
  const scrap = posInt(inp.scrap_qty ?? 0, 'Scarti', true);
  const reason = scrap > 0 ? checkReason(inp.scrap_reason) : null;

  return tx(db, () => {
    const parents = inp.parents.map((p) => ({ lot: getLot(db, Number(p.lot_id)), qty: posInt(p.qty, 'Pezzi prelevati'), from: p.from_location_id }));
    const ids = new Set(parents.map((p) => p.lot.id));
    if (ids.size !== parents.length) fail('Lo stesso lotto è indicato due volte');
    for (const p of parents) ensureOperable(p.lot, 'trasformare');
    const site = parents[0].lot.site_code;
    if (parents.some((p) => p.lot.site_code !== site)) fail('I lotti padre devono essere nella stessa sede');
    const variety = varietyOf(db, parents[0].lot.article_code);
    if (parents.some((p) => varietyOf(db, p.lot.article_code) !== variety)) fail('Si possono rinvasare insieme solo lotti della stessa varietà');

    const children = inp.children.map((c, i) => {
      const qty = posInt(c.qty, `Pezzi rinvasati (figlio ${i + 1})`);
      if (varietyOf(db, c.article_code) !== variety) fail(`L'articolo ${c.article_code} non è della varietà ${variety}`);
      ensureDestination(db, c.location_id, site);
      const pots = c.pots_used == null || (c.pots_used as any) === '' ? qty : posInt(c.pots_used, 'Vasi usati', true);
      // R27: il vaso del figlio coincide con l'articolo di destinazione
      const pot_material_id = resolvePot(db, c.article_code, c.pot_material_id, inp.children.length > 1 ? `Figlio ${i + 1}: ` : '');
      return { ...c, qty, pots, pot_material_id };
    });
    const taken = parents.reduce((s, p) => s + p.qty, 0);
    const placed = children.reduce((s, c) => s + c.qty, 0);
    // R12: prelevati = caricati nei figli + scarti
    if (taken !== placed + scrap) fail(`La trasformazione non quadra: prelevati ${taken}, figli ${placed} + scarti ${scrap} = ${placed + scrap} (R12)`);

    // Lo scarto si attribuisce ai padri in ordine
    let scrapLeft = scrap;
    const withScrap = parents.map((p) => {
      const s = Math.min(scrapLeft, p.qty);
      scrapLeft -= s;
      return { ...p, scrap: s, reason };
    });

    const opId = createOp(db, user, { type: 'rinvaso', date, operator: inp.operator, notes: inp.notes });
    const { costTotal, info } = drawParents(db, user, opId, date, withScrap, 'rinvaso');
    const inherited = allocate(costTotal, children.map((c) => c.qty));

    const single = parents.length === 1;
    const created: { id: number; code: string }[] = [];
    children.forEach((c, i) => {
      const code = single ? nextChildCode(db, parents[0].lot, site, 0) : nextRootCode(db, site, date);
      const id = createLot(db, user, {
        code, article_code: c.article_code, site_code: site, origin: 'rinvaso', birth_date: date,
        pot_material_id: c.pot_material_id, initial_qty: c.qty, derived_from: single ? parents[0].lot.id : null, op_id: opId,
        supplier: single ? parents[0].lot.supplier : null, purchase_doc: single ? parents[0].lot.purchase_doc : null,
      });
      addMove(db, user, opId, { lot_id: id, location_id: Number(c.location_id), qty: c.qty, kind: 'trasformazione', causale: 'rinvaso', date });
      addCost(db, id, opId, date, 'ereditato', inherited[i], 'Costo ereditato dai padri (R21)');
      if (c.pot_material_id && c.pots > 0) {
        const price = lastPrice(db, Number(c.pot_material_id));
        addCost(db, id, opId, date, 'vasi', c.pots * price, `${c.pots} vasi × ${price.toFixed(3)} € (ultimo prezzo)`);
        insert(db, 'material_movements', {
          material_id: Number(c.pot_material_id), site_code: site, qty: -c.pots, causale: 'rinvaso', lot_id: id, op_id: opId, date, user_id: user.id,
        });
      }
      created.push({ id, code });
    });
    // Genealogia padre → figlio → quantità (§4.2)
    if (single) {
      const shares = splitInt(scrap, children.map((c) => c.qty));
      created.forEach((c, i) => insert(db, 'genealogy', { parent_id: parents[0].lot.id, child_id: c.id, qty: children[i].qty + shares[i], op_id: opId }));
    } else {
      parents.forEach((p) => insert(db, 'genealogy', { parent_id: p.lot.id, child_id: created[0].id, qty: p.qty, op_id: opId }));
    }
    moveReservations(db, user, opId, info, created.map((c) => c.id), inp.reservations);
    return { op_id: opId, lots: created, closed_lots: refreshClosedMany(db, parents.map((p) => p.lot.id)) };
  });
}

/** Unione (§2, R6): stessi articolo e tipo vaso → nuovo lotto radice */
export function mergeLots(
  db: DB,
  user: User,
  inp: { parents: ParentIn[]; location_id: number; date: string; operator?: string; notes?: string; reservations?: { id: number; target: ResTarget }[] },
) {
  requirePerm(user, 'rinvasa');
  const date = checkDate(inp.date);
  if (!inp.parents || inp.parents.length < 2) fail('Per unire servono almeno due lotti');
  return tx(db, () => {
    const parents = inp.parents.map((p) => ({ lot: getLot(db, Number(p.lot_id)), qty: posInt(p.qty, 'Pezzi'), from: p.from_location_id, scrap: 0 }));
    if (new Set(parents.map((p) => p.lot.id)).size !== parents.length) fail('Lo stesso lotto è indicato due volte');
    parents.forEach((p) => ensureOperable(p.lot, 'unire'));
    const first = parents[0].lot;
    if (parents.some((p) => p.lot.article_code !== first.article_code)) fail('Si possono unire solo lotti dello stesso articolo (R6)');
    if (parents.some((p) => (p.lot.pot_material_id ?? null) !== (first.pot_material_id ?? null)))
      fail('I lotti hanno tipi di vaso diversi: usa il rinvaso con più padri (R6, R7)');
    if (parents.some((p) => p.lot.site_code !== first.site_code)) fail('I lotti devono essere nella stessa sede');
    if (lotPotProblem(db, first)) fail(INCOHERENT_POT(first.code));
    ensureDestination(db, inp.location_id, first.site_code);
    const qty = parents.reduce((s, p) => s + p.qty, 0);
    const opId = createOp(db, user, { type: 'unione', date, operator: inp.operator, notes: inp.notes });
    const { costTotal, info } = drawParents(db, user, opId, date, parents, 'unione');
    const code = nextRootCode(db, first.site_code, date);
    const id = createLot(db, user, {
      code, article_code: first.article_code, site_code: first.site_code, origin: 'unione', birth_date: date,
      pot_material_id: first.pot_material_id, initial_qty: qty, op_id: opId,
    });
    addMove(db, user, opId, { lot_id: id, location_id: Number(inp.location_id), qty, kind: 'trasformazione', causale: 'unione', date });
    addCost(db, id, opId, date, 'ereditato', costTotal, 'Somma dei costi conferiti dai padri');
    parents.forEach((p) => insert(db, 'genealogy', { parent_id: p.lot.id, child_id: id, qty: p.qty, op_id: opId }));
    moveReservations(db, user, opId, info, [id], inp.reservations);
    return { op_id: opId, lots: [{ id, code }], closed_lots: refreshClosedMany(db, parents.map((p) => p.lot.id)) };
  });
}

/**
 * Trasferimento tra sedi (§2, §4.5, R5): nasce un figlio nella sede di arrivo.
 * I dati correggibili vengono registrati nello storico con il valore precedente (R19).
 */
export function transferLot(
  db: DB,
  user: User,
  inp: {
    lot_id: number;
    qty: number;
    from_location_id?: number | null;
    to_location_id: number;
    date: string;
    operator?: string;
    notes?: string;
    scrap_qty?: number;
    scrap_reason?: string;
    corrections?: { article_code?: string; pot_material_id?: number | null; unit_cost?: number | null; note?: string };
    reservations?: { id: number; target: ResTarget }[];
  },
) {
  requirePerm(user, 'trasferisci');
  const date = checkDate(inp.date);
  return tx(db, () => {
    const lot = getLot(db, Number(inp.lot_id));
    ensureOperable(lot, 'trasferire');
    const qty = posInt(inp.qty, 'Pezzi trasferiti');
    const scrap = posInt(inp.scrap_qty ?? 0, 'Piante morte o scartate', true);
    const to = ensureDestination(db, inp.to_location_id);
    if (to.site_code === lot.site_code) fail('La destinazione è nella stessa sede: usa lo spostamento');
    const corr = inp.corrections ?? {};
    const article = corr.article_code || lot.article_code;
    if (varietyOf(db, article) !== varietyOf(db, lot.article_code)) fail('L\'articolo corretto deve essere della stessa varietà');
    let pot = corr.pot_material_id === undefined ? lot.pot_material_id : corr.pot_material_id || null;
    if (corr.pot_material_id === undefined && lotPotProblem(db, { article_code: article, pot_material_id: pot })) {
      // Articolo corretto senza indicare il vaso: si propone quello compatibile (R27)
      if (article !== lot.article_code) pot = resolvePot(db, article, null);
      else fail(INCOHERENT_POT(lot.code) + ', oppure indica il vaso giusto tra le correzioni');
    }

    const opId = createOp(db, user, { type: 'trasferimento', date, operator: inp.operator, notes: inp.notes });
    const { costTotal, info } = drawParents(
      db, user, opId, date,
      [{ lot, qty: qty + scrap, from: inp.from_location_id, scrap, ...(scrap ? { reason: checkReason(inp.scrap_reason) } : {}) } as any],
      'trasferimento',
    );
    const code = nextChildCode(db, lot, to.site_code);
    const id = createLot(db, user, {
      code, article_code: article, site_code: to.site_code, origin: 'trasferimento', birth_date: date, pot_material_id: pot,
      supplier: lot.supplier, purchase_doc: lot.purchase_doc, initial_qty: qty, derived_from: lot.id, op_id: opId,
    });
    addMove(db, user, opId, { lot_id: id, location_id: to.id, qty, kind: 'trasformazione', causale: 'trasferimento', date });
    // Il trasferimento non aggiunge costi (R23)
    let childCost = costTotal;
    if (corr.unit_cost != null && (corr.unit_cost as any) !== '') {
      const uc = Number(corr.unit_cost);
      if (!(uc >= 0)) fail('Costo unitario non valido');
      const before = qty ? costTotal / qty : 0;
      if (Math.abs(uc - before) > 0.0001) {
        requirePerm(user, 'vedi_costi');
        childCost = round2(uc * qty);
        logChange(db, user, 'lots', code, 'costo_unitario', before.toFixed(4), uc.toFixed(4), corr.note || 'Correzione al trasferimento tra sedi');
      }
    }
    addCost(db, id, opId, date, 'ereditato', childCost, `Ereditato da ${lot.code} (trasferimento)`);
    if (article !== lot.article_code) logChange(db, user, 'lots', code, 'articolo', lot.article_code, article, corr.note || 'Correzione al trasferimento tra sedi');
    if ((pot ?? null) !== (lot.pot_material_id ?? null)) logChange(db, user, 'lots', code, 'tipo_vaso', lot.pot_material_id, pot, corr.note || 'Correzione al trasferimento tra sedi');
    insert(db, 'genealogy', { parent_id: lot.id, child_id: id, qty: qty + scrap, op_id: opId });
    // Il figlio eredita le note
    for (const n of all(db, 'SELECT * FROM lot_notes WHERE lot_id = ? ORDER BY id', lot.id))
      insert(db, 'lot_notes', { lot_id: id, text: n.text, photo: n.photo, created_at: n.created_at, user_id: n.user_id, inherited_from: lot.id });
    if (inp.notes?.trim()) insert(db, 'lot_notes', { lot_id: id, text: `Trasferimento: ${inp.notes.trim()}`, created_at: nowIso(), user_id: user.id });
    moveReservations(db, user, opId, info, [id], inp.reservations);
    return { op_id: opId, lots: [{ id, code }], closed_lots: refreshClosedMany(db, [lot.id]) };
  });
}

// ---------------------------------------------------------------- Storni

/** Storno (R14): crea i movimenti opposti collegati all'originale. Solo con permesso rettifiche. */
export function reverseOp(db: DB, user: User, opId: number, reason: string, _skipPerm = false) {
  if (!_skipPerm) requirePerm(user, 'rettifiche');
  if (!reason?.trim()) fail('Indicare il motivo dello storno');
  return tx(db, () => {
    const op = one(db, 'SELECT * FROM operations WHERE id = ?', opId);
    if (!op) fail('Operazione non trovata', 404);
    if (op.reversal_of) fail('Uno storno non si storna: registra una nuova operazione');
    if (op.reversed_by) fail('Operazione già stornata');
    if (op.sale_doc_id && !_skipPerm) fail('Questa è una vendita: annulla il documento dalla pagina Vendite');
    if (op.type === 'trattamento') fail('Questo è un trattamento fitosanitario: stornalo da Quaderno di campagna › Cronologia');
    if (Object.hasOwn(EVENT_KINDS, op.type)) fail('Questa attività si storna da Quaderno di campagna › Attività');
    const date = new Date().toISOString().slice(0, 10);
    const rev = createOp(db, user, { type: 'storno', date, notes: reason.trim(), reversal_of: op.id, sale_doc_id: op.sale_doc_id });

    // Lotti nati con questa operazione: devono essere ancora intatti
    const born = all(db, 'SELECT * FROM lots WHERE op_id = ?', op.id);
    for (const l of born) {
      const other = one(db, 'SELECT COUNT(*) c FROM movements WHERE lot_id = ? AND op_id <> ?', l.id, op.id).c;
      if (Number(other) > 0) fail(`Il lotto ${l.code} nato da questa operazione ha già altri movimenti: storna prima quelli`);
      const kids = one(db, 'SELECT COUNT(*) c FROM genealogy WHERE parent_id = ?', l.id).c;
      if (Number(kids) > 0) fail(`Il lotto ${l.code} ha già lotti figli`);
    }
    const moves = all(db, 'SELECT * FROM movements WHERE op_id = ?', op.id);
    const touched = new Set<number>();
    for (const m of moves) {
      addMove(db, user, rev, { lot_id: m.lot_id, location_id: m.location_id, qty: -m.qty, kind: m.kind, causale: `storno_${m.causale}`, reason: m.reason, date, reversal_of: m.id });
      touched.add(m.lot_id);
    }
    for (const c of all(db, 'SELECT * FROM lot_costs WHERE op_id = ?', op.id)) addCost(db, c.lot_id, rev, date, 'storno', -c.amount, `Storno: ${c.note ?? c.kind}`);
    for (const mm of all(db, 'SELECT * FROM material_movements WHERE op_id = ?', op.id))
      insert(db, 'material_movements', { material_id: mm.material_id, site_code: mm.site_code, qty: -mm.qty, causale: 'storno', lot_id: mm.lot_id, op_id: rev, date, user_id: user.id });
    for (const ch of all(db, "SELECT * FROM change_log WHERE table_name = 'reservations' AND field = 'lot_id' AND note = ?", `op:${op.id}`)) {
      run(db, 'UPDATE reservations SET lot_id = ? WHERE id = ?', Number(ch.before), Number(ch.record_id));
      logChange(db, user, 'reservations', ch.record_id, 'lot_id', ch.after, ch.before, `storno op:${op.id}`);
    }
    run(db, "UPDATE reservations SET status = 'attiva', closed_op_id = NULL WHERE closed_op_id = ?", op.id);
    for (const id of touched) {
      for (const p of all(db, 'SELECT location_id, SUM(qty) q FROM movements WHERE lot_id = ? GROUP BY location_id', id))
        if (p.q < 0) fail('Lo storno porterebbe una posizione sotto zero: le piante sono già state spostate o vendute (R11)');
      refreshClosed(db, id);
    }
    for (const l of born) {
      run(db, 'UPDATE lots SET cancelled = 1, closed = 1 WHERE id = ?', l.id);
      run(db, "UPDATE reservations SET status = 'annullata' WHERE lot_id = ? AND status = 'attiva'", l.id);
    }
    run(db, 'UPDATE operations SET reversed_by = ? WHERE id = ?', rev, op.id);
    // Lo scarto collegato a uno spostamento si storna insieme
    for (const linked of all(db, 'SELECT id FROM operations WHERE linked_op = ? AND reversed_by IS NULL', op.id)) reverseOp(db, user, linked.id, reason, true);
    return { op_id: rev };
  });
}

// ---------------------------------------------------------------- Blocco, note, prenotazioni, previsioni

export function blockLot(db: DB, user: User, lotId: number, reason: string) {
  requireAdmin(user);
  if (!reason?.trim()) fail('Il motivo del blocco è obbligatorio');
  return tx(db, () => {
    const lot = getLot(db, lotId);
    if (lot.blocked) fail('Il lotto è già bloccato');
    run(db, 'UPDATE lots SET blocked = 1 WHERE id = ?', lotId);
    insert(db, 'lot_blocks', { lot_id: lotId, blocked_at: nowIso(), reason: reason.trim(), user_id: user.id });
  });
}
export function unblockLot(db: DB, user: User, lotId: number, reason: string) {
  requireAdmin(user);
  if (!reason?.trim()) fail('Il motivo dello sblocco è obbligatorio');
  return tx(db, () => {
    const lot = getLot(db, lotId);
    if (!lot.blocked) fail('Il lotto non è bloccato');
    run(db, 'UPDATE lots SET blocked = 0 WHERE id = ?', lotId);
    run(db, 'UPDATE lot_blocks SET unblocked_at = ?, unblock_reason = ?, unblock_user_id = ? WHERE lot_id = ? AND unblocked_at IS NULL', nowIso(), reason.trim(), user.id, lotId);
  });
}

export function addNote(db: DB, user: User, lotId: number, text: string, photo?: string | null) {
  getLot(db, lotId);
  if (!text?.trim() && !photo) fail('Nota vuota');
  insert(db, 'lot_notes', { lot_id: lotId, text: (text ?? '').trim(), photo: photo || null, created_at: nowIso(), user_id: user.id });
}

export function addReservation(db: DB, user: User, lotId: number, inp: { customer: string; party_id?: number | null; qty: number; delivery_date?: string }) {
  requirePerm(user, 'prenotazioni');
  return tx(db, () => {
    const lot = getLot(db, lotId);
    if (lot.cancelled || lot.closed) fail('Il lotto è chiuso');
    if (!inp.customer?.trim()) fail('Indicare il cliente');
    const qty = posInt(inp.qty, 'Quantità');
    const avail = stockOf(db, lotId) - reservedOf(db, lotId);
    if (qty > avail) fail(`Disponibile insufficiente: ${avail} pz (giacenza meno prenotazioni attive)`);
    if (inp.delivery_date) checkDate(inp.delivery_date, 'Data di consegna');
    const party = resolveCustomer(db, user, { party_id: inp.party_id, customer: inp.customer });
    return insert(db, 'reservations', {
      lot_id: lotId, customer: inp.customer.trim(), party_id: party.id, qty, delivery_date: inp.delivery_date || null, status: 'attiva', created_at: nowIso(), created_by: user.id,
    });
  });
}
export function setReservationStatus(db: DB, user: User, id: number, status: string) {
  requirePerm(user, 'prenotazioni');
  if (!['attiva', 'evasa', 'annullata'].includes(status)) fail('Stato non valido');
  const r = one(db, 'SELECT * FROM reservations WHERE id = ?', id);
  if (!r) fail('Prenotazione non trovata', 404);
  run(db, 'UPDATE reservations SET status = ? WHERE id = ?', status, id);
  logChange(db, user, 'reservations', id, 'status', r.status, status);
}
export function addForecast(db: DB, user: User, lotId: number, inp: { qty: number; period_from: string; period_to?: string; customer_market?: string }) {
  requirePerm(user, 'prenotazioni');
  getLot(db, lotId);
  const qty = posInt(inp.qty, 'Quantità');
  if (!/^\d{4}-\d{2}$/.test(inp.period_from ?? '')) fail('Periodo previsto: indicare il mese (AAAA-MM)');
  if (inp.period_to && !/^\d{4}-\d{2}$/.test(inp.period_to)) fail('Periodo "fino a" non valido');
  return insert(db, 'forecasts', {
    lot_id: lotId, qty, period_from: inp.period_from, period_to: inp.period_to || null, customer_market: inp.customer_market || null, created_at: nowIso(), created_by: user.id,
  });
}
export function archiveForecast(db: DB, user: User, id: number) {
  requirePerm(user, 'prenotazioni');
  run(db, 'UPDATE forecasts SET archived = 1 WHERE id = ?', id);
}

export { can };
