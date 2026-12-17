// Letture: elenchi, scheda lotto, albero genealogico, ricerca, cruscotto
import { EVENT_KINDS } from '../domain/fieldEvents.js';
import { DB, all, one } from '../db.js';
import { User, can, fail, requireAdmin } from '../domain/permissions.js';
import { round2 } from '../domain/costs.js';
import { shortLotCode, naturalCompare } from '../domain/codes.js';
import {
  getLot, stockOf, costOf, reservedOf, lotStatus, stockByLocation, getLocation, locationCode, previewRootCode, nextChildCode,
  lotPotProblem, compatiblePots,
} from './core.js';
import { duePlans } from './phyto.js';
import { fleetHomeCounter } from './fleet.js';
import { ddtHomeCounter } from './shipments.js';

const daysBetween = (a: string, b: string) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 86400000));
const todayIso = () => new Date().toISOString().slice(0, 10);

function locCodes(db: DB) {
  const locs = all(db, 'SELECT * FROM locations');
  const byId = new Map(locs.map((l) => [l.id, l]));
  const code = (id: number) => {
    const l = byId.get(id);
    if (!l) return '?';
    return l.parent_id ? `${l.site_code}-${byId.get(l.parent_id)?.code}-${l.code}` : `${l.site_code}-${l.code}`;
  };
  return { byId, code };
}

/** Stringa di ricerca: codice completo, ultime cifre ("034-A"), articolo o varietà */
function matchesQuery(l: any, q: string) {
  const s = q.trim().toUpperCase();
  if (!s) return true;
  return (
    l.code.toUpperCase().includes(s) ||
    l.article_code.toUpperCase().includes(s) ||
    (l.variety_name ?? '').toUpperCase().includes(s) ||
    (l.botanical_name ?? '').toUpperCase().includes(s)
  );
}

const LOT_SELECT = `SELECT l.*, a.description article_desc, a.variety_code, v.name_it variety_name, v.botanical_name,
  m.description pot_desc, m.color pot_color
  FROM lots l JOIN articles a ON a.code = l.article_code JOIN varieties v ON v.code = a.variety_code
  LEFT JOIN materials m ON m.id = l.pot_material_id`;

/** Giorni in cui un lotto chiuso resta visibile nella cartella con «Mostra lotti chiusi» (MAG-2) */
export const RECENT_CLOSED_DAYS = 30;

/**
 * Lotti chiusi di recente: data di chiusura (ultimo movimento) e posizioni da cui sono usciti gli ultimi pezzi.
 * Servono a farli ritrovare nella serra dove stavano (MAG-2).
 */
function recentlyClosed(db: DB, lotIds: number[], days: number): Map<number, { closed_at: string; locations: Set<number> }> {
  const out = new Map<number, { closed_at: string; locations: Set<number> }>();
  if (!lotIds.length) return out;
  const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  for (const l of all(db, `SELECT id FROM lots WHERE closed = 1 AND cancelled = 0 AND id IN (${lotIds.map(() => '?').join(',')})`, ...lotIds)) {
    const last = one(db, 'SELECT op_id, date FROM movements WHERE lot_id = ? ORDER BY id DESC LIMIT 1', l.id);
    if (!last || last.date < since) continue;
    const locs = all(db, 'SELECT DISTINCT location_id FROM movements WHERE lot_id = ? AND op_id = ? AND qty < 0', l.id, last.op_id).map((r) => r.location_id);
    out.set(l.id, { closed_at: last.date, locations: new Set(locs) });
  }
  return out;
}

/**
 * Lotti contenuti in una cartella del magazzino (sede, area o settore), una riga per posizione.
 * Con showClosed compaiono anche i lotti chiusi negli ultimi 30 giorni, nella posizione da cui sono usciti.
 */
export function lotsInFolder(db: DB, user: User, inp: { site?: string; location_id?: number; showClosed?: boolean }) {
  const { byId, code } = locCodes(db);
  let locIds: number[];
  if (inp.location_id) {
    const ids = [Number(inp.location_id)];
    for (const l of byId.values()) if (l.parent_id === Number(inp.location_id)) ids.push(l.id);
    locIds = ids;
  } else if (inp.site) locIds = [...byId.values()].filter((l) => l.site_code === inp.site).map((l) => l.id);
  else locIds = [...byId.keys()];
  if (!locIds.length) return [];
  const ph = locIds.map(() => '?').join(',');
  const rows = all(
    db,
    `SELECT m.lot_id, m.location_id, SUM(m.qty) pcs, MAX(CASE WHEN m.qty > 0 AND m.reversal_of IS NULL AND NOT EXISTS (SELECT 1 FROM movements r WHERE r.reversal_of = m.id) THEN m.date END) last_in
     FROM movements m WHERE m.location_id IN (${ph}) GROUP BY m.lot_id, m.location_id ${inp.showClosed ? '' : 'HAVING SUM(m.qty) > 0'}`,
    ...locIds,
  );
  const lotIds = [...new Set(rows.map((r) => r.lot_id))];
  if (!lotIds.length) return [];
  const lots = new Map(all(db, `${LOT_SELECT} WHERE l.id IN (${lotIds.map(() => '?').join(',')})`, ...lotIds).map((l) => [l.id, l]));
  const closedRecent = inp.showClosed ? recentlyClosed(db, rows.filter((r) => r.pcs <= 0).map((r) => r.lot_id), RECENT_CLOSED_DAYS) : new Map();
  const t = todayIso();
  const showCost = can(user, 'vedi_costi');
  return rows
    .filter((r) => r.pcs > 0 || closedRecent.get(r.lot_id)?.locations.has(r.location_id))
    .map((r) => {
      const l = lots.get(r.lot_id);
      const stock = stockOf(db, l.id);
      const reserved = reservedOf(db, l.id);
      const cost = showCost ? costOf(db, l.id) : null;
      return {
        lot_id: l.id, code: l.code, short_code: shortLotCode(l.code), article_code: l.article_code, article_desc: l.article_desc,
        variety_name: l.variety_name, pot_desc: l.pot_desc, origin: l.origin, birth_date: l.birth_date, location_id: r.location_id,
        location_code: code(r.location_id), pcs: r.pcs, stock, reserved, available: stock - reserved,
        days_here: r.last_in ? daysBetween(r.last_in, t) : null, status: lotStatus(l), site_code: l.site_code,
        unit_cost: cost != null && stock > 0 ? round2(cost / stock) : null,
        closed_at: closedRecent.get(l.id)?.closed_at ?? null,
      };
    })
    .filter((r) => r.status !== 'annullato')
    .sort((a, b) => a.code.localeCompare(b.code));
}

/** Elenco lotti con filtri (vista "Lotti") */
export function listLots(db: DB, user: User, f: { q?: string; site?: string; article?: string; status?: string; origin?: string }) {
  const { code } = locCodes(db);
  const showCost = can(user, 'vedi_costi');
  const where: string[] = [];
  const params: any[] = [];
  if (f.site) (where.push('l.site_code = ?'), params.push(f.site));
  if (f.article) (where.push('l.article_code = ?'), params.push(f.article));
  if (f.origin) (where.push('l.origin = ?'), params.push(f.origin));
  if (!f.status || f.status === 'aperti') where.push('l.closed = 0 AND l.cancelled = 0');
  else if (f.status === 'bloccati') where.push('l.blocked = 1');
  else if (f.status === 'chiusi') where.push('l.closed = 1');
  const rows = all(db, `${LOT_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY l.code`, ...params).filter((l) => matchesQuery(l, f.q ?? ''));
  return rows.slice(0, 1000).map((l) => {
    const stock = stockOf(db, l.id);
    const reserved = reservedOf(db, l.id);
    const cost = showCost ? costOf(db, l.id) : null;
    return {
      id: l.id, code: l.code, short_code: shortLotCode(l.code), article_code: l.article_code, article_desc: l.article_desc, variety_name: l.variety_name,
      origin: l.origin, birth_date: l.birth_date, site_code: l.site_code, pot_desc: l.pot_desc, status: lotStatus(l), stock, reserved, available: stock - reserved,
      initial_qty: l.initial_qty, positions: stockByLocation(db, l.id).map((p) => ({ location_id: p.location_id, code: code(p.location_id), qty: p.qty })),
      cost, unit_cost: cost != null && stock > 0 ? round2(cost / stock) : null,
    };
  });
}

/** Ricerca globale: dove si trova il lotto (§4.5) */
export function searchLots(db: DB, q: string, limit = 30) {
  if (!q?.trim()) return [];
  const { code } = locCodes(db);
  return all(db, `${LOT_SELECT} WHERE l.cancelled = 0 ORDER BY l.closed, l.code DESC`)
    .filter((l) => matchesQuery(l, q))
    .slice(0, limit)
    .map((l) => ({
      id: l.id, code: l.code, short_code: shortLotCode(l.code), article_code: l.article_code, article_desc: l.article_desc, status: lotStatus(l), site_code: l.site_code,
      stock: stockOf(db, l.id), positions: stockByLocation(db, l.id).map((p) => ({ location_id: p.location_id, code: code(p.location_id), qty: p.qty })),
    }));
}

function rootOf(db: DB, lot: any): any {
  let cur = lot;
  const seen = new Set<number>();
  while (cur.derived_from && !seen.has(cur.id)) {
    seen.add(cur.id);
    cur = getLot(db, cur.derived_from);
  }
  return cur;
}

/** Fornitore e documento: ereditati in lettura dai discendenti (§4.1) */
function purchaseOrigin(db: DB, lot: any): any {
  let cur = lot;
  const seen = new Set<number>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    if (cur.origin === 'acquisto') return { supplier: cur.supplier, document: cur.purchase_doc, lot_code: cur.code, date: cur.birth_date };
    if (cur.origin === 'talea') return { talea: true, lot_code: cur.code, date: cur.birth_date };
    if (!cur.derived_from) return null;
    cur = getLot(db, cur.derived_from);
  }
  return null;
}

const CHANGE_LABEL: Record<string, string> = { tipo_vaso: 'Tipo vaso', articolo: 'Articolo', costo_unitario: 'Costo unitario' };
function changeValue(db: DB, field: string, v: any) {
  if (v == null || v === '') return '–';
  if (field === 'tipo_vaso') return one(db, 'SELECT description FROM materials WHERE id = ?', Number(v))?.description ?? String(v);
  if (field === 'costo_unitario') return `${Number(v).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 4, useGrouping: 'always' } as any)} €`;
  return String(v);
}

export function lotDetail(db: DB, user: User, id: number) {
  const lot = one(db, `${LOT_SELECT} WHERE l.id = ?`, id);
  if (!lot) fail('Lotto non trovato', 404);
  const { code } = locCodes(db);
  const showCost = can(user, 'vedi_costi');
  const stock = stockOf(db, id);
  const reserved = reservedOf(db, id);
  const cost = costOf(db, id);
  const article = one(db, 'SELECT * FROM articles WHERE code = ?', lot.article_code);
  const movements = all(
    db,
    `SELECT m.*, o.type op_type, o.operator, o.document, o.customer, o.notes op_notes, o.reversed_by, o.reversal_of op_reversal_of, o.recorded_at, o.sale_doc_id, u.full_name user_name
     FROM movements m JOIN operations o ON o.id = m.op_id JOIN users u ON u.id = m.user_id WHERE m.lot_id = ? ORDER BY m.date, m.id`,
    id,
  ).map((m) => ({ ...m, location_code: code(m.location_id) }));
  // Giacenza progressiva
  let running = 0;
  for (const m of movements) m.balance = running += m.qty;
  const root = rootOf(db, lot);
  const parents = all(db, 'SELECT g.qty, g.op_id, l.id, l.code, l.article_code FROM genealogy g JOIN lots l ON l.id = g.parent_id WHERE g.child_id = ?', id);
  const children = all(db, 'SELECT g.qty, g.op_id, l.id, l.code, l.article_code, l.origin, l.birth_date, l.cancelled FROM genealogy g JOIN lots l ON l.id = g.child_id WHERE g.parent_id = ?', id);
  return {
    ...lot,
    short_code: shortLotCode(lot.code),
    status: lotStatus(lot),
    article,
    stock, reserved, available: stock - reserved,
    cost: showCost ? cost : null,
    unit_cost: showCost && stock > 0 ? cost / stock : null,
    cost_ledger: showCost ? all(db, 'SELECT * FROM lot_costs WHERE lot_id = ? ORDER BY date, id', id) : null,
    positions: stockByLocation(db, id).map((p) => {
      const lastIn = one(db, 'SELECT MAX(m.date) d FROM movements m WHERE m.lot_id = ? AND m.location_id = ? AND m.qty > 0 AND m.reversal_of IS NULL AND NOT EXISTS (SELECT 1 FROM movements r WHERE r.reversal_of = m.id)', id, p.location_id)?.d;
      return { ...p, code: code(p.location_id), type: getLocation(db, p.location_id).type, days_here: lastIn ? daysBetween(lastIn, todayIso()) : null };
    }),
    movements,
    root_code: root.code,
    purchase_origin: purchaseOrigin(db, lot),
    parents, children,
    notes: all(db, 'SELECT n.*, u.full_name user_name, p.code inherited_code FROM lot_notes n LEFT JOIN users u ON u.id = n.user_id LEFT JOIN lots p ON p.id = n.inherited_from WHERE n.lot_id = ? ORDER BY n.created_at DESC', id),
    reservations: all(db, 'SELECT r.*, u.full_name user_name FROM reservations r LEFT JOIN users u ON u.id = r.created_by WHERE r.lot_id = ? ORDER BY r.status, r.delivery_date', id),
    forecasts: all(db, 'SELECT f.*, u.full_name user_name FROM forecasts f LEFT JOIN users u ON u.id = f.created_by WHERE f.lot_id = ? AND f.archived = 0 ORDER BY f.period_from', id).map((f) => ({
      ...f,
      sold: Number(
        one(db, "SELECT COALESCE(-SUM(qty),0) s FROM movements WHERE lot_id = ? AND causale = 'vendita' AND substr(date,1,7) >= ? AND substr(date,1,7) <= ?", id, f.period_from, f.period_to ?? f.period_from).s,
      ),
    })),
    blocks: all(db, 'SELECT b.*, u.full_name user_name, u2.full_name unblock_user_name FROM lot_blocks b LEFT JOIN users u ON u.id = b.user_id LEFT JOIN users u2 ON u2.id = b.unblock_user_id WHERE b.lot_id = ? ORDER BY b.blocked_at DESC', id),
    changes: all(db, "SELECT c.*, u.full_name user_name FROM change_log c LEFT JOIN users u ON u.id = c.user_id WHERE (table_name = 'lots' AND record_id = ?) ORDER BY at DESC", lot.code)
      .filter((c) => showCost || c.field !== 'costo_unitario')
      .map((c) => ({ ...c, field_label: CHANGE_LABEL[c.field] ?? c.field, before: changeValue(db, c.field, c.before), after: changeValue(db, c.field, c.after) })),
    inventory: all(db, 'SELECT i.*, u.full_name user_name FROM inventory_counts i LEFT JOIN users u ON u.id = i.user_id WHERE i.lot_id = ? ORDER BY i.date DESC', id).map((i) => ({ ...i, location_code: code(i.location_id) })),
    stats: {
      sold: Number(one(db, "SELECT COALESCE(-SUM(qty),0) s FROM movements WHERE lot_id = ? AND causale = 'vendita'", id).s),
      scrapped: Number(one(db, "SELECT COALESCE(-SUM(qty),0) s FROM movements WHERE lot_id = ? AND causale IN ('scarto', 'storno_scarto')", id).s),
    },
    next_child_code: (() => {
      try {
        return nextChildCode(db, lot);
      } catch {
        return null;
      }
    })(),
  };
}

/** Albero genealogico completo dalla radice: antenati e discendenti (§4.2) */
export function lotTree(db: DB, id: number) {
  getLot(db, id);
  const info = (lotId: number) => {
    const l = one(db, `${LOT_SELECT} WHERE l.id = ?`, lotId);
    return {
      id: l.id, code: l.code, short_code: shortLotCode(l.code), article_code: l.article_code, origin: l.origin, birth_date: l.birth_date, site_code: l.site_code,
      initial_qty: l.initial_qty, stock: stockOf(db, l.id), status: lotStatus(l), supplier: l.supplier,
      sold: Number(one(db, "SELECT COALESCE(-SUM(qty),0) s FROM movements WHERE lot_id = ? AND causale = 'vendita'", l.id).s),
      scrapped: Number(one(db, "SELECT COALESCE(-SUM(qty),0) s FROM movements WHERE lot_id = ? AND causale IN ('scarto', 'storno_scarto')", l.id).s),
    };
  };
  const parentsOf = (x: number) => all(db, 'SELECT parent_id, qty FROM genealogy WHERE child_id = ?', x);
  const childrenOf = (x: number) => all(db, 'SELECT child_id, qty FROM genealogy WHERE parent_id = ? ORDER BY child_id', x);
  // Risale a tutti gli antenati
  const ancestors = new Set<number>();
  const stack = [id];
  while (stack.length) {
    const x = stack.pop()!;
    for (const p of parentsOf(x)) if (!ancestors.has(p.parent_id)) (ancestors.add(p.parent_id), stack.push(p.parent_id));
  }
  const roots = [...ancestors, id].filter((x) => parentsOf(x).length === 0);
  const visited = new Set<number>();
  const build = (x: number, qtyFromParent: number | null, viaParent: number | null): any => {
    const node: any = { ...info(x), qty_from_parent: qtyFromParent, focus: x === id, in_line: x === id || ancestors.has(x) };
    const ps = parentsOf(x);
    if (ps.length > 1) node.other_parents = ps.filter((p) => p.parent_id !== viaParent).map((p) => ({ ...info(p.parent_id), qty: p.qty }));
    if (visited.has(x)) return { ...node, ref: true, children: [] };
    visited.add(x);
    node.children = childrenOf(x).map((c) => build(c.child_id, c.qty, x));
    return node;
  };
  return { focus_id: id, roots: roots.map((r) => build(r, null, null)) };
}

export function operationsLog(db: DB, user: User, f: { type?: string; lot?: string; limit?: number; from?: string; to?: string }) {
  const { code } = locCodes(db);
  const where: string[] = [];
  const params: any[] = [];
  if (f.type) (where.push('o.type = ?'), params.push(f.type));
  if (f.from) (where.push('o.date >= ?'), params.push(f.from));
  if (f.to) (where.push('o.date <= ?'), params.push(f.to));
  if (f.lot) (where.push('EXISTS (SELECT 1 FROM movements m JOIN lots l ON l.id = m.lot_id WHERE m.op_id = o.id AND l.code LIKE ?)'), params.push(`%${f.lot.toUpperCase()}%`));
  const ops = all(
    db,
    `SELECT o.*, u.full_name user_name FROM operations o JOIN users u ON u.id = o.user_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY o.date DESC, o.id DESC LIMIT ?`,
    ...params, Math.min(Number(f.limit) || 200, 1000),
  );
  return ops.map((o) => ({
    ...o,
    can_reverse: can(user, 'rettifiche') && !o.reversed_by && !o.reversal_of && !o.sale_doc_id && !['costi_indiretti', 'trattamento', ...Object.keys(EVENT_KINDS)].includes(o.type),
    movements: all(db, 'SELECT m.*, l.code lot_code FROM movements m JOIN lots l ON l.id = m.lot_id WHERE m.op_id = ? ORDER BY m.id', o.id).map((m) => ({ ...m, location_code: code(m.location_id) })),
  }));
}

export function dashboard(db: DB, user: User) {
  const sites = all(db, 'SELECT code, name FROM sites WHERE archived = 0 ORDER BY code').map((s) => {
    const r = one(
      db,
      `SELECT COUNT(DISTINCT l.id) lots, COALESCE(SUM(m.qty),0) pcs FROM lots l JOIN movements m ON m.lot_id = l.id WHERE l.site_code = ? AND l.closed = 0 AND l.cancelled = 0`,
      s.code,
    );
    return { ...s, lots: r.lots, pcs: r.pcs };
  });
  const year = new Date().getFullYear();
  const scrapsByReason = all(db, "SELECT reason, -SUM(qty) qty FROM movements WHERE causale = 'scarto' AND date >= ? GROUP BY reason ORDER BY qty DESC", `${year - 1}-01-01`);
  const monthly = all(
    db,
    `SELECT substr(date,1,7) month,
      SUM(CASE WHEN causale IN ('acquisto','talea') THEN qty ELSE 0 END) carichi,
      -SUM(CASE WHEN causale = 'vendita' THEN qty ELSE 0 END) vendite,
      -SUM(CASE WHEN causale = 'scarto' THEN qty ELSE 0 END) scarti
     FROM movements WHERE date >= date('now','start of month','-11 months') AND reversal_of IS NULL GROUP BY month ORDER BY month`,
  );
  // Ultimi 12 mesi, anche quelli senza movimenti; e piante in vivaio a fine di ogni mese
  const months = Array.from({ length: 12 }, (_, i) => one(db, "SELECT strftime('%Y-%m', date('now','start of month', ?)) m", `-${11 - i} months`).m as string);
  const monthlyFull = months.map((m) => monthly.find((r) => r.month === m) ?? { month: m, carichi: 0, vendite: 0, scarti: 0 });
  const trend = months.map((m) => ({
    month: m,
    pcs: Number(one(db, "SELECT COALESCE(SUM(m.qty),0) s FROM movements m JOIN lots l ON l.id = m.lot_id WHERE l.cancelled = 0 AND m.date <= date(? || '-01','+1 month','-1 day')", m).s),
  }));
  const blocked = all(db, `${LOT_SELECT} WHERE l.blocked = 1 AND l.cancelled = 0`).map((l) => ({ id: l.id, code: l.code, article_code: l.article_code, reason: one(db, 'SELECT reason FROM lot_blocks WHERE lot_id = ? AND unblocked_at IS NULL', l.id)?.reason }));
  const reservations = all(
    db,
    "SELECT r.*, l.code lot_code, l.article_code FROM reservations r JOIN lots l ON l.id = r.lot_id WHERE r.status = 'attiva' ORDER BY r.delivery_date LIMIT 12",
  );
  // Proposte di rinvaso: lotti aperti da più di 150 giorni con articolo successivo tipico
  const repot = all(
    db,
    `${LOT_SELECT} WHERE l.closed = 0 AND l.cancelled = 0 AND l.blocked = 0 AND a.next_article IS NOT NULL AND l.birth_date <= date('now','-150 days') ORDER BY l.birth_date LIMIT 10`,
  ).map((l) => ({ id: l.id, code: l.code, article_code: l.article_code, next_article: one(db, 'SELECT next_article FROM articles WHERE code = ?', l.article_code).next_article, birth_date: l.birth_date, stock: stockOf(db, l.id) }));
  const recent = operationsLog(db, user, { limit: 12 });
  const showCost = can(user, 'vedi_costi');
  const value = showCost ? round2(Number(one(db, 'SELECT COALESCE(SUM(c.amount),0) s FROM lot_costs c JOIN lots l ON l.id = c.lot_id WHERE l.closed = 0 AND l.cancelled = 0').s)) : null;
  // Occupazione delle aree (serre e terrazze): pezzi e lotti presenti, sommando i settori all'area
  const areaRows = all(
    db,
    `SELECT COALESCE(loc.parent_id, loc.id) area_id, m.lot_id, SUM(m.qty) pcs
       FROM movements m JOIN locations loc ON loc.id = m.location_id JOIN lots l ON l.id = m.lot_id
      WHERE l.closed = 0 AND l.cancelled = 0
      GROUP BY area_id, m.lot_id HAVING pcs > 0`,
  );
  const areas = all(db, "SELECT id, site_code, code, type, sqm FROM locations WHERE level = 'area' AND archived = 0").map((a) => {
    const rows = areaRows.filter((r) => r.area_id === a.id);
    return { ...a, pcs: rows.reduce((t, r) => t + Number(r.pcs), 0), lots: rows.length };
  }).sort((a, b) => a.site_code.localeCompare(b.site_code) || naturalCompare(a.code, b.code));
  const week = one(
    db,
    `SELECT COUNT(*) ops,
       SUM(CASE WHEN type IN ('rinvaso','unione','trasferimento') THEN 1 ELSE 0 END) transforms,
       SUM(CASE WHEN type = 'spostamento' THEN 1 ELSE 0 END) moves
     FROM operations WHERE date >= date('now','-7 days') AND reversal_of IS NULL`,
  );
  return {
    areas, week,
    // Fase 4: trattamenti programmati scaduti o entro 7 giorni (solo per chi ha il permesso)
    phyto_due: can(user, 'fitosanitario') ? duePlans(db) : null,
    // Parco macchine (PM §6) e registro DDT (§6.1): contatori per la home, solo per chi li vede
    fleet: fleetHomeCounter(db, user),
    ddt: ddtHomeCounter(db, user),
    sites, scraps_by_reason: scrapsByReason, monthly: monthlyFull, trend, blocked, reservations, repot, recent, stock_value: value,
    totals: {
      open_lots: Number(one(db, 'SELECT COUNT(*) c FROM lots WHERE closed = 0 AND cancelled = 0').c),
      reserved: Number(one(db, "SELECT COALESCE(SUM(qty),0) s FROM reservations WHERE status = 'attiva'").s),
      articles: Number(one(db, "SELECT COUNT(*) c FROM articles WHERE status = 'attivo'").c),
      varieties: Number(one(db, 'SELECT COUNT(*) c FROM varieties').c),
    },
  };
}

export function codePreview(db: DB, inp: { kind: string; site?: string; date?: string; parent_id?: number; count?: number }) {
  const date = inp.date || todayIso();
  if (inp.kind === 'root') {
    const n = Math.max(1, Math.min(Number(inp.count) || 1, 50));
    return Array.from({ length: n }, (_, i) => previewRootCode(db, inp.site || 'IT-001', date, i));
  }
  const parent = getLot(db, Number(inp.parent_id));
  const n = Math.max(1, Math.min(Number(inp.count) || 1, 10));
  return Array.from({ length: n }, (_, i) => nextChildCode(db, parent, inp.site || parent.site_code, i));
}

/** Lotti aperti con il vaso registrato diverso da quello del codice articolo (R27, F1.4). Solo amministratore. */
export function incoherentPotLots(db: DB, user: User) {
  requireAdmin(user);
  const rows = all(
    db,
    `${LOT_SELECT} WHERE l.closed = 0 AND l.cancelled = 0 AND l.pot_material_id IS NOT NULL ORDER BY l.code`,
  );
  return rows
    .map((l) => ({ l, problem: lotPotProblem(db, l) }))
    .filter((x) => x.problem)
    .map(({ l, problem }) => ({
      id: l.id, code: l.code, article_code: l.article_code, article_desc: l.article_desc, site_code: l.site_code,
      pot_material_id: l.pot_material_id, pot_desc: l.pot_desc, stock: stockOf(db, l.id), problem,
      compatible: compatiblePots(db, l.article_code).map((m) => ({ id: m.id, description: m.description, diameter: m.diameter, color: m.color, warehouse_code: m.warehouse_code })),
    }));
}
