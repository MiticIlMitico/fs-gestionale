import { DB, all, one, run, insert } from '../db.js';
import { rootLotCode, yymmOf, childLotCode, naturalCompare } from '../domain/codes.js';
import { User, fail, AppError } from '../domain/permissions.js';
import { round2 } from '../domain/costs.js';
import { potMismatch, articleContainer, POT_WAREHOUSE } from '../domain/pots.js';

export const nowIso = () => new Date().toISOString();
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function checkDate(d: any, label = 'data'): string {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d) || isNaN(Date.parse(d))) fail(`${label} non valida`);
  return d;
}
export function posInt(v: any, label: string, allowZero = false): number {
  const n = Number(v);
  if (!Number.isInteger(n) || (allowZero ? n < 0 : n <= 0)) fail(`${label}: inserire un numero intero ${allowZero ? '≥ 0' : 'maggiore di 0'}`);
  return n;
}

// ---------------- Lotti ----------------

export function getLot(db: DB, id: number) {
  const l = one(db, 'SELECT * FROM lots WHERE id = ?', id);
  if (!l) throw new AppError(404, 'Lotto non trovato');
  return l;
}

export const stockOf = (db: DB, lotId: number): number =>
  Number(one(db, 'SELECT COALESCE(SUM(qty),0) s FROM movements WHERE lot_id = ?', lotId).s);

export const stockByLocation = (db: DB, lotId: number): { location_id: number; qty: number }[] =>
  all(db, 'SELECT location_id, SUM(qty) qty FROM movements WHERE lot_id = ? GROUP BY location_id HAVING SUM(qty) <> 0', lotId);

export const stockAt = (db: DB, lotId: number, locationId: number): number =>
  Number(one(db, 'SELECT COALESCE(SUM(qty),0) s FROM movements WHERE lot_id = ? AND location_id = ?', lotId, locationId).s);

export const costOf = (db: DB, lotId: number): number =>
  round2(Number(one(db, 'SELECT COALESCE(SUM(amount),0) s FROM lot_costs WHERE lot_id = ?', lotId).s));

export const reservedOf = (db: DB, lotId: number): number =>
  Number(one(db, "SELECT COALESCE(SUM(qty),0) s FROM reservations WHERE lot_id = ? AND status = 'attiva'", lotId).s);

export function lotStatus(l: any): 'aperto' | 'chiuso' | 'bloccato' | 'annullato' {
  if (l.cancelled) return 'annullato';
  if (l.blocked) return 'bloccato';
  return l.closed ? 'chiuso' : 'aperto';
}

/** Controlli prima di ogni movimento non di storno (R13, R15) */
export function ensureOperable(l: any, action: string) {
  if (l.cancelled) fail(`Il lotto ${l.code} è stato annullato`);
  if (l.blocked) fail(`Il lotto ${l.code} è bloccato: non si può ${action} (R15)`);
  if (l.closed) fail(`Il lotto ${l.code} è chiuso: non riceve altri movimenti (R13)`);
}

/** Chiusura automatica a giacenza 0 (R13). Restituisce true se è stata proprio questa chiamata a chiudere il lotto (MAG-2). */
export function refreshClosed(db: DB, lotId: number): boolean {
  const s = stockOf(db, lotId);
  if (s < 0) fail('Giacenza negativa non ammessa (R11)');
  const was = Number(one(db, 'SELECT closed FROM lots WHERE id = ?', lotId)?.closed ?? 0);
  run(db, 'UPDATE lots SET closed = ? WHERE id = ?', s === 0 ? 1 : 0, lotId);
  return !was && s === 0;
}

/** Aggiorna lo stato dei lotti e restituisce quelli appena chiusi, da segnalare nella conferma dell'operazione (MAG-2) */
export function refreshClosedMany(db: DB, lotIds: Iterable<number>): { id: number; code: string }[] {
  const closed: { id: number; code: string }[] = [];
  for (const id of new Set(lotIds)) if (refreshClosed(db, id)) closed.push({ id, code: one(db, 'SELECT code FROM lots WHERE id = ?', id).code });
  return closed;
}

/** Progressivo mensile unico per tutta l'azienda (R2): chiamare dentro una transazione */
export function nextRootCode(db: DB, site: string, date: string): string {
  const yymm = yymmOf(date);
  const row = one(db, 'SELECT last FROM lot_counters WHERE yymm = ?', yymm);
  const next = (row?.last ?? 0) + 1;
  if (row) run(db, 'UPDATE lot_counters SET last = ? WHERE yymm = ?', next, yymm);
  else run(db, 'INSERT INTO lot_counters (yymm, last) VALUES (?, ?)', yymm, next);
  return rootLotCode(site, date, next);
}

export function previewRootCode(db: DB, site: string, date: string, offset = 0): string {
  const yymm = yymmOf(date);
  const row = one(db, 'SELECT last FROM lot_counters WHERE yymm = ?', yymm);
  return rootLotCode(site, date, (row?.last ?? 0) + 1 + offset);
}

/** Codice del prossimo figlio derivato di un padre (R4, R5) */
export function nextChildCode(db: DB, parent: any, site?: string, offset = 0): string {
  const n = Number(one(db, 'SELECT COUNT(*) c FROM lots WHERE derived_from = ?', parent.id).c);
  return childLotCode(parent.code, n + offset, site ?? parent.site_code);
}

// ---------------- Posizioni ----------------

export function getLocation(db: DB, id: number) {
  const l = one(db, 'SELECT * FROM locations WHERE id = ?', id);
  if (!l) throw new AppError(404, 'Posizione non trovata');
  return l;
}

export function locationCode(db: DB, loc: any): string {
  if (loc.level === 'settore') {
    const area = getLocation(db, loc.parent_id);
    return `${loc.site_code}-${area.code}-${loc.code}`;
  }
  return `${loc.site_code}-${loc.code}`;
}

/** Posizione che può ricevere piante: area senza settori attivi, oppure settore */
export function ensureDestination(db: DB, locationId: number, site?: string) {
  const loc = getLocation(db, Number(locationId));
  if (loc.archived) fail(`La posizione ${locationCode(db, loc)} è archiviata`);
  if (site && loc.site_code !== site) fail(`La posizione ${locationCode(db, loc)} non è nella sede ${site}`);
  if (loc.level === 'area') {
    const sectors = Number(one(db, 'SELECT COUNT(*) c FROM locations WHERE parent_id = ? AND archived = 0', loc.id).c);
    if (sectors > 0) fail(`L'area ${locationCode(db, loc)} è divisa in settori: scegli il settore`);
  }
  return loc;
}

/**
 * Da quali posizioni prelevare `qty` pezzi. Con `from` indicato controlla quella posizione;
 * altrimenti preleva dalle posizioni più piene. Mai sotto zero (R11).
 */
export function takeFrom(db: DB, lot: any, qty: number, from?: number | null): { location_id: number; qty: number }[] {
  const total = stockOf(db, lot.id);
  if (qty > total) fail(`Il lotto ${lot.code} ha ${total} pz: impossibile prelevarne ${qty} (R11)`);
  if (from) {
    const here = stockAt(db, lot.id, Number(from));
    if (qty > here) fail(`Nella posizione indicata il lotto ${lot.code} ha ${here} pz: impossibile prelevarne ${qty} (R11)`);
    return [{ location_id: Number(from), qty }];
  }
  const out: { location_id: number; qty: number }[] = [];
  let left = qty;
  for (const p of stockByLocation(db, lot.id).sort((a, b) => b.qty - a.qty)) {
    if (left <= 0) break;
    const q = Math.min(left, p.qty);
    if (q > 0) out.push({ location_id: p.location_id, qty: q });
    left -= q;
  }
  return out;
}

// ---------------- Operazioni e movimenti ----------------

export interface OpInput {
  type: string;
  date: string;
  operator?: string | null;
  document?: string | null;
  customer?: string | null;
  notes?: string | null;
  linked_op?: number | null;
  reversal_of?: number | null;
  sale_doc_id?: number | null;
}

export function createOp(db: DB, user: User, o: OpInput): number {
  return insert(db, 'operations', {
    type: o.type,
    date: checkDate(o.date),
    recorded_at: nowIso(),
    user_id: user.id,
    operator: o.operator || user.full_name,
    document: o.document || null,
    customer: o.customer || null,
    notes: o.notes || null,
    linked_op: o.linked_op ?? null,
    reversal_of: o.reversal_of ?? null,
    sale_doc_id: o.sale_doc_id ?? null,
  });
}

export function addMove(
  db: DB,
  user: User,
  opId: number,
  m: { lot_id: number; location_id: number; qty: number; kind: string; causale: string; reason?: string | null; date: string; reversal_of?: number },
) {
  if (m.qty === 0) return 0;
  return insert(db, 'movements', { ...m, op_id: opId, user_id: user.id, reason: m.reason ?? null });
}

export function addCost(db: DB, lotId: number, opId: number | null, date: string, kind: string, amount: number, note?: string) {
  const a = round2(amount);
  if (a === 0) return;
  insert(db, 'lot_costs', { lot_id: lotId, op_id: opId, date, kind, amount: a, note: note ?? null });
}

export function logChange(db: DB, user: User, table: string, recordId: string | number, field: string, before: any, after: any, note?: string) {
  insert(db, 'change_log', {
    table_name: table,
    record_id: String(recordId),
    field,
    before: before == null ? null : String(before),
    after: after == null ? null : String(after),
    at: nowIso(),
    user_id: user.id,
    note: note ?? null,
  });
}

export function createLot(
  db: DB,
  user: User,
  f: {
    code: string;
    article_code: string;
    site_code: string;
    origin: string;
    birth_date: string;
    pot_material_id?: number | null;
    supplier?: string | null;
    purchase_doc?: string | null;
    initial_qty: number;
    derived_from?: number | null;
    op_id: number;
  },
): number {
  const art = one(db, 'SELECT * FROM articles WHERE code = ?', f.article_code);
  if (!art) fail(`Articolo ${f.article_code} inesistente`);
  if (art.status !== 'attivo') fail(`L'articolo ${f.article_code} è fuori produzione`);
  if (f.pot_material_id) checkPot(db, f.article_code, f.pot_material_id);
  const root = f.code.replace(/^IT-\d{3}-/, '').split('-').slice(0, 2).join('-');
  return insert(db, 'lots', {
    ...f,
    root_code: root,
    pot_material_id: f.pot_material_id || null,
    supplier: f.supplier || null,
    purchase_doc: f.purchase_doc || null,
    derived_from: f.derived_from ?? null,
    created_by: user.id,
    created_at: nowIso(),
  });
}

// ---------------- Vaso del lotto (R27) ----------------

/** Il vaso indicato deve essere un vaso o una ciotola con tipo e diametro dell'articolo (R27) */
export function checkPot(db: DB, articleCode: string, potId: number, prefix = '') {
  const m = one(
    db,
    'SELECT m.*, w.is_pot FROM materials m JOIN material_warehouses w ON w.code = m.warehouse_code WHERE m.id = ?',
    Number(potId),
  );
  if (!m || !m.is_pot) fail(`${prefix}il tipo vaso deve essere un materiale dei magazzini vasi o ciotole`.replace(/^./, (c) => c.toUpperCase()));
  const why = potMismatch(articleCode, m);
  if (why) fail(prefix ? `${prefix}${why[0].toLowerCase()}${why.slice(1)} (R27)` : `${why} (R27)`);
  return m;
}

/** Vasi o ciotole non archiviati compatibili con l'articolo (R27) */
export function compatiblePots(db: DB, articleCode: string): any[] {
  const { container, diameter } = articleContainer(articleCode);
  return all(
    db,
    'SELECT * FROM materials WHERE warehouse_code = ? AND archived = 0 AND ABS(diameter - ?) < 1e-9 ORDER BY color, description, id',
    POT_WAREHOUSE[container],
    diameter,
  );
}

/**
 * Vaso da registrare sul lotto: quello indicato, se compatibile; se manca e c'è un solo vaso
 * compatibile, quello (F1.2). Il vaso resta facoltativo.
 */
export function resolvePot(db: DB, articleCode: string, potId: any, prefix = ''): number | null {
  if (potId != null && potId !== '' && Number(potId)) {
    checkPot(db, articleCode, Number(potId), prefix);
    return Number(potId);
  }
  if (!one(db, 'SELECT 1 FROM articles WHERE code = ?', articleCode)) return null; // l'errore lo dà createLot
  const c = compatiblePots(db, articleCode);
  return c.length === 1 ? Number(c[0].id) : null;
}

/** Motivo per cui il vaso registrato sul lotto non coincide con l'articolo (R27), o null */
export function lotPotProblem(db: DB, lot: { article_code: string; pot_material_id?: number | null }): string | null {
  if (!lot.pot_material_id) return null;
  const m = one(db, 'SELECT warehouse_code, diameter FROM materials WHERE id = ?', lot.pot_material_id);
  if (!m) return 'Il vaso registrato non esiste più';
  return potMismatch(lot.article_code, m, 'registrat');
}

export const sortByCode = <T extends { code: string }>(rows: T[]) => rows.sort((a, b) => naturalCompare(a.code, b.code));

/** Ultimo prezzo d'acquisto di un materiale (deciso: ultimo prezzo, §7) */
export function lastPrice(db: DB, materialId: number): number {
  const r = one(
    db,
    'SELECT unit_price, total, qty FROM material_purchases WHERE material_id = ? ORDER BY date DESC, id DESC LIMIT 1',
    materialId,
  );
  if (!r) return 0;
  return r.unit_price ?? (r.qty ? r.total / r.qty : 0);
}

export const materialStock = (db: DB, materialId: number, site: string): number =>
  Number(one(db, 'SELECT COALESCE(SUM(qty),0) s FROM material_movements WHERE material_id = ? AND site_code = ?', materialId, site).s);
