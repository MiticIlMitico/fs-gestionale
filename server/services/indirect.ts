// Costi indiretti trimestrali per sede (§5.4, R24)
import { DB, all, one, insert, tx, run } from '../db.js';
import { User, requirePerm, fail } from '../domain/permissions.js';
import { quarterRange, pieceDays, sqmDays, allocate, round2 } from '../domain/costs.js';
import { nowIso, addCost, createOp } from './core.js';

export const INDIRECT_VOCI = ['luce', 'acqua', 'manodopera', 'altro'];

export function getSetting(db: DB, key: string, def: string) {
  return one(db, 'SELECT value FROM settings WHERE key = ?', key)?.value ?? def;
}
export function setSetting(db: DB, key: string, value: string) {
  run(db, 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
}

export function addIndirectCost(db: DB, user: User, inp: { site_code: string; quarter: string; voce: string; amount: number; notes?: string }) {
  requirePerm(user, 'costi_indiretti');
  quarterRange(inp.quarter);
  if (!INDIRECT_VOCI.includes(inp.voce)) fail('Voce non valida');
  const amount = Number(inp.amount);
  if (!Number.isFinite(amount)) fail('Importo non valido');
  if (!one(db, 'SELECT 1 FROM sites WHERE code = ?', inp.site_code)) fail('Sede inesistente');
  return insert(db, 'indirect_costs', { ...inp, amount: round2(amount), notes: inp.notes || null, created_by: user.id, created_at: nowIso() });
}

/** Pezzi-giorno di ogni lotto della sede nel trimestre */
export function computePieceDays(db: DB, site: string, quarter: string) {
  const { start, end } = quarterRange(quarter);
  const lots = all(
    db,
    'SELECT DISTINCT l.id, l.code FROM lots l JOIN movements m ON m.lot_id = l.id WHERE l.site_code = ? AND m.date <= ? AND l.cancelled = 0',
    site, end,
  );
  return lots
    .map((l) => ({ lot_id: l.id, code: l.code, piece_days: pieceDays(all(db, 'SELECT date, qty FROM movements WHERE lot_id = ?', l.id), start, end) }))
    .filter((r) => r.piece_days > 0);
}

/**
 * Pesi per il criterio "metro quadro occupato": m² × giorni, divisi tra i lotti di ogni area in base ai pezzi.
 * Tutte le aree che hanno ospitato piante nel trimestre devono avere i metri quadri.
 */
export function computeSqmDays(db: DB, site: string, quarter: string) {
  const { start, end } = quarterRange(quarter);
  const events = all(
    db,
    `SELECT m.date, m.lot_id, COALESCE(loc.parent_id, loc.id) area_id, m.qty
       FROM movements m JOIN locations loc ON loc.id = m.location_id JOIN lots l ON l.id = m.lot_id
      WHERE loc.site_code = ? AND m.date <= ? AND l.cancelled = 0`,
    site, end,
  );
  const areas = all(db, "SELECT id, code, sqm FROM locations WHERE site_code = ? AND level = 'area'", site);
  const used = new Set(events.map((e) => e.area_id));
  const missing = areas.filter((a) => used.has(a.id) && !(Number(a.sqm) > 0)).map((a) => a.code);
  if (missing.length) fail(`Per ripartire a metro quadro servono i metri quadri di tutte le aree usate. Mancano: ${missing.join(', ')} (li inserisci in Sedi e serre).`);
  const w = sqmDays(events, new Map(areas.map((a) => [a.id, Number(a.sqm) || 0])), start, end);
  const codes = new Map(all(db, 'SELECT id, code FROM lots WHERE site_code = ?', site).map((l) => [l.id, l.code]));
  return [...w.entries()].filter(([, v]) => v > 0).map(([lot_id, v]) => ({ lot_id, code: codes.get(lot_id), piece_days: Math.round(v * 100) / 100 }));
}

/**
 * Ripartizione: quota del lotto = totale sede × pezzi-giorno del lotto ÷ pezzi-giorno della sede.
 * Se la ripartizione era già stata fatta, registra solo le differenze.
 */
export function runAllocation(db: DB, user: User, site: string, quarter: string) {
  requirePerm(user, 'costi_indiretti');
  const method = getSetting(db, 'indirect_method', 'pezzi_giorno');
  if (method !== 'pezzi_giorno' && method !== 'mq') fail('Criterio di ripartizione non valido');
  const { end } = quarterRange(quarter);
  return tx(db, () => {
    const total = round2(Number(one(db, 'SELECT COALESCE(SUM(amount),0) s FROM indirect_costs WHERE site_code = ? AND quarter = ?', site, quarter).s));
    const rows = method === 'mq' ? computeSqmDays(db, site, quarter) : computePieceDays(db, site, quarter);
    const amounts = allocate(total, rows.map((r) => r.piece_days));
    const prev = new Map<number, number>(
      all(db, 'SELECT lot_id, amount FROM indirect_allocations WHERE site_code = ? AND quarter = ? AND run_at = (SELECT MAX(run_at) FROM indirect_allocations WHERE site_code = ? AND quarter = ?)', site, quarter, site, quarter).map((r) => [r.lot_id, r.amount]),
    );
    const runAt = nowIso();
    const opId = createOp(db, user, { type: 'costi_indiretti', date: end, notes: `Ripartizione ${site} ${quarter}: ${total.toFixed(2)} €` });
    const touched = new Set<number>();
    rows.forEach((r, i) => {
      insert(db, 'indirect_allocations', { site_code: site, quarter, lot_id: r.lot_id, piece_days: r.piece_days, amount: amounts[i], method, run_at: runAt, user_id: user.id });
      const delta = round2(amounts[i] - (prev.get(r.lot_id) ?? 0));
      addCost(db, r.lot_id, opId, end, 'indiretti', delta, `Costi indiretti ${site} ${quarter}${prev.size ? ' (ricalcolo)' : ''}`);
      touched.add(r.lot_id);
    });
    for (const [lotId, amount] of prev) if (!touched.has(lotId)) addCost(db, lotId, opId, end, 'indiretti', -amount, `Costi indiretti ${site} ${quarter} (ricalcolo)`);
    return { total, lots: rows.length, op_id: opId };
  });
}

export function indirectOverview(db: DB, quarter?: string) {
  const costs = all(
    db,
    `SELECT c.*, u.full_name user_name FROM indirect_costs c LEFT JOIN users u ON u.id = c.created_by ${quarter ? 'WHERE quarter = ?' : ''} ORDER BY quarter DESC, site_code, voce`,
    ...(quarter ? [quarter] : []),
  );
  const runs = all(
    db,
    'SELECT site_code, quarter, MAX(run_at) run_at, method FROM indirect_allocations GROUP BY site_code, quarter ORDER BY quarter DESC, site_code',
  ).map((r) => ({
    ...r,
    lots: all(
      db,
      'SELECT a.lot_id, l.code, l.article_code, a.piece_days, a.amount FROM indirect_allocations a JOIN lots l ON l.id = a.lot_id WHERE a.site_code = ? AND a.quarter = ? AND a.run_at = ? ORDER BY a.amount DESC',
      r.site_code, r.quarter, r.run_at,
    ),
  }));
  return { costs, runs, method: getSetting(db, 'indirect_method', 'pezzi_giorno') };
}
