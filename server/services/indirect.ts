// Costi indiretti per sede, mese per mese (§5.4, R24 — Fase 3)
// Una spesa ha un periodo di competenza (uno o più mesi), uno stato (prevista o sostenuta) e una nota facoltativa.
// Si ripartiscono sui lotti solo le spese sostenute, a mese chiuso. Le correzioni sono righe nuove (storno, sostituzione).
import { DB, all, one, insert, tx, run } from '../db.js';
import { User, requirePerm, requireAdmin, fail } from '../domain/permissions.js';
import {
  periodRange, monthRange, pieceDays, sqmDays, allocate, round2, MONTH_RE, monthsBetween, quarterMonths, spreadOverMonths,
  quarterOf, monthLabelIt, periodLabelIt, addMonths, monthOf,
} from '../domain/costs.js';
import { nowIso, addCost, createOp, today } from './core.js';

export const INDIRECT_VOCI = ['luce', 'acqua', 'manodopera', 'altro'];
export const VOCE_LABEL: Record<string, string> = { luce: 'Luce', acqua: 'Acqua', manodopera: 'Manodopera', altro: 'Altro', mezzi: 'Mezzi' };
/** La voce «mezzi» nasce solo dalla conferma trimestrale del parco macchine (PM-R25): non si inserisce né si storna da qui */
const FLEET_VOCE = 'mezzi';
const MAX_MONTHS = 12;

export function getSetting(db: DB, key: string, def: string) {
  return one(db, 'SELECT value FROM settings WHERE key = ?', key)?.value ?? def;
}
export function setSetting(db: DB, key: string, value: string) {
  run(db, 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
}

/**
 * Nota pulita (punto 6): facoltativa e senza ripetere la voce.
 * «bolletta luce» sulla voce luce non aggiunge nulla e sparisce; «Luce: bolletta Enel nov» diventa «bolletta Enel nov».
 */
export function cleanNote(voce: string, notes?: string | null): string | null {
  let t = String(notes ?? '').trim().replace(/\s+/g, ' ');
  if (!t) return null;
  const v = voce.toLowerCase();
  const re = new RegExp(`^(${v})\\s*[:\\-–—(]\\s*`, 'i');
  t = t.replace(re, '').trim();
  const bare = t.toLowerCase().replace(/[()]/g, '').trim();
  if (!bare || bare === v || bare === `bolletta ${v}` || bare === `bolletta della ${v}` || bare === `bolletta dell'${v}` || bare === `spesa ${v}`) return null;
  return t;
}
/** «Luce — Bolletta Enel nov» oppure solo «Luce» */
export const costLabel = (voce: string, notes?: string | null) => {
  const nt = cleanNote(voce, notes);
  return nt ? `${VOCE_LABEL[voce] ?? voce} — ${nt.charAt(0).toUpperCase()}${nt.slice(1)}` : VOCE_LABEL[voce] ?? voce;
};

type CostInput = {
  site_code: string; voce: string; amount: number | string; notes?: string | null;
  month?: string; period_from?: string; period_to?: string | null; quarter?: string;
  status?: 'prevista' | 'sostenuta'; due_date?: string | null;
};

function resolvePeriod(inp: CostInput) {
  if (inp.quarter && !inp.period_from && !inp.month) {
    if (!/^\d{4}-Q[1-4]$/.test(inp.quarter)) fail('Trimestre non valido (formato AAAA-Qn)');
    return quarterMonths(inp.quarter);
  }
  const from = inp.period_from || inp.month;
  if (!from || !MONTH_RE.test(from)) fail('Indica il mese di competenza (formato AAAA-MM)');
  const to = inp.period_to || from!;
  if (!MONTH_RE.test(to)) fail('Mese finale non valido (formato AAAA-MM)');
  if (to < from!) fail('Il mese finale viene prima di quello iniziale');
  if (monthsBetween(from!, to).length > MAX_MONTHS) fail(`Un periodo può coprire al massimo ${MAX_MONTHS} mesi`);
  return { from: from!, to };
}

export function addIndirectCost(db: DB, user: User, inp: CostInput) {
  requirePerm(user, 'costi_indiretti');
  if (!INDIRECT_VOCI.includes(inp.voce)) fail('Voce non valida');
  const { from, to } = resolvePeriod(inp);
  const amount = Number(inp.amount);
  if (inp.amount === '' || inp.amount == null || !Number.isFinite(amount) || amount <= 0) fail("Inserisci un importo maggiore di zero (per correggere una spesa usa «Storna»)");
  const status = inp.status ?? 'sostenuta';
  if (status !== 'prevista' && status !== 'sostenuta') fail('Stato non valido');
  if (inp.due_date && !/^\d{4}-\d{2}-\d{2}$/.test(inp.due_date)) fail('Data di scadenza non valida');
  if (!one(db, 'SELECT 1 FROM sites WHERE code = ?', inp.site_code)) fail('Sede inesistente');
  return tx(db, () => insert(db, 'indirect_costs', {
    site_code: inp.site_code, quarter: quarterOf(`${from}-01`), period_from: from, period_to: to, voce: inp.voce,
    amount: round2(amount), notes: cleanNote(inp.voce, inp.notes), status, due_date: inp.due_date || null,
    created_by: user.id, created_at: nowIso(),
  }));
}

const costRow = (db: DB, id: number) => {
  const c = one(db, 'SELECT * FROM indirect_costs WHERE id = ?', id);
  if (!c) fail('Spesa inesistente', 404);
  return c;
};
const isReversed = (db: DB, id: number) => !!one(db, 'SELECT 1 FROM indirect_costs WHERE reversal_of = ?', id);
const replacedBy = (db: DB, id: number) => one(db, 'SELECT id FROM indirect_costs WHERE replaces_id = ?', id)?.id as number | undefined;

/**
 * «Segna come sostenuta» (punto 4): la prevista resta com'era e nasce una spesa sostenuta collegata,
 * con l'importo effettivo della bolletta (si può correggere rispetto alla stima).
 */
export function settleIndirectCost(db: DB, user: User, id: number, inp: { amount?: number | string; notes?: string | null }) {
  requirePerm(user, 'costi_indiretti');
  return tx(db, () => {
    const c = costRow(db, id);
    if (c.voce === FLEET_VOCE) fail('La voce «Mezzi» arriva dal parco macchine: si cambia da lì');
    if (c.status !== 'prevista' || c.reversal_of) fail('Solo una spesa prevista si può segnare come sostenuta');
    if (isReversed(db, id)) fail('Questa spesa prevista è stata stornata');
    if (replacedBy(db, id)) fail('Questa spesa prevista è già stata segnata come sostenuta');
    const amount = inp.amount === undefined || inp.amount === '' ? c.amount : Number(inp.amount);
    if (!Number.isFinite(amount) || amount <= 0) fail('Inserisci l\'importo effettivo, maggiore di zero');
    return insert(db, 'indirect_costs', {
      site_code: c.site_code, quarter: c.quarter, period_from: c.period_from, period_to: c.period_to, voce: c.voce,
      amount: round2(amount), notes: inp.notes === undefined ? c.notes : cleanNote(c.voce, inp.notes), status: 'sostenuta',
      replaces_id: id, created_by: user.id, created_at: nowIso(),
    });
  });
}

/** Storno di una spesa sbagliata: riga uguale con importo opposto. Se era già ripartita, il mese va ricalcolato. */
export function reverseIndirectCost(db: DB, user: User, id: number, reason?: string) {
  requirePerm(user, 'costi_indiretti');
  return tx(db, () => {
    const c = costRow(db, id);
    if (c.voce === FLEET_VOCE) fail('La voce «Mezzi» arriva dalla conferma trimestrale del parco macchine: per cambiarla riapri il trimestre da Parco macchine › Costi');
    if (c.reversal_of) fail('Uno storno non si storna');
    if (isReversed(db, id)) fail('Spesa già stornata');
    if (replacedBy(db, id)) fail('Questa prevista è già diventata una spesa sostenuta: storna quella');
    const why = String(reason ?? '').trim();
    return insert(db, 'indirect_costs', {
      site_code: c.site_code, quarter: c.quarter, period_from: c.period_from, period_to: c.period_to, voce: c.voce,
      amount: -c.amount, notes: why ? `Storno: ${why}` : 'Storno', status: c.status, reversal_of: id,
      created_by: user.id, created_at: nowIso(),
    });
  });
}

/** Totale delle spese SOSTENUTE della sede nel mese (le previste non entrano mai nella ripartizione) */
export function monthTotal(db: DB, site: string, month: string): number {
  const rows = all(
    db,
    "SELECT amount, period_from, period_to FROM indirect_costs WHERE site_code = ? AND status = 'sostenuta' AND period_from <= ? AND period_to >= ?",
    site, month, month,
  );
  return round2(rows.reduce((s, r) => s + (spreadOverMonths(r.amount, r.period_from, r.period_to).find((p) => p.month === month)?.amount ?? 0), 0));
}

/** Pezzi-giorno di ogni lotto della sede nel periodo (mese AAAA-MM; AAAA-Qn per compatibilità) */
export function computePieceDays(db: DB, site: string, period: string) {
  const { start, end } = periodRange(period);
  const lots = all(
    db,
    'SELECT DISTINCT l.id, l.code, l.article_code FROM lots l JOIN movements m ON m.lot_id = l.id WHERE l.site_code = ? AND m.date <= ? AND l.cancelled = 0',
    site, end,
  );
  return lots
    .map((l) => ({ lot_id: l.id as number, code: l.code as string, article_code: l.article_code as string, piece_days: pieceDays(all(db, 'SELECT date, qty FROM movements WHERE lot_id = ?', l.id), start, end) }))
    .filter((r) => r.piece_days > 0);
}

/** Serre e terrazze della sede usate nel periodo (o con piante oggi) che non hanno i metri quadri */
export function areasWithoutSqm(db: DB, site?: string, since?: string) {
  return all(
    db,
    `SELECT DISTINCT a.id, a.site_code, a.code, a.type, a.name FROM locations a
      WHERE a.level = 'area' AND a.archived = 0 AND NOT (COALESCE(a.sqm, 0) > 0) ${site ? 'AND a.site_code = ?' : ''}
        AND EXISTS (SELECT 1 FROM movements m JOIN locations x ON x.id = m.location_id JOIN lots l ON l.id = m.lot_id
                     WHERE COALESCE(x.parent_id, x.id) = a.id AND l.cancelled = 0 AND m.date >= ?)
      ORDER BY a.site_code, a.id`,
    ...(site ? [site] : []), since ?? '0000-00-00',
  );
}

/**
 * Pesi per il criterio "metro quadro occupato": m² × giorni, divisi tra i lotti di ogni area in base ai pezzi.
 * Tutte le aree che hanno ospitato piante nel periodo devono avere i metri quadri.
 */
export function computeSqmDays(db: DB, site: string, period: string) {
  const { start, end } = periodRange(period);
  const events = all(
    db,
    `SELECT m.date, m.lot_id, COALESCE(loc.parent_id, loc.id) area_id, m.qty
       FROM movements m JOIN locations loc ON loc.id = m.location_id JOIN lots l ON l.id = m.lot_id
      WHERE loc.site_code = ? AND m.date <= ? AND l.cancelled = 0`,
    site, end,
  );
  const areas = all(db, "SELECT id, code, sqm FROM locations WHERE site_code = ? AND level = 'area'", site);
  const inPeriod = pieceDaysByArea(events, start, end);
  const missing = areas.filter((a) => (inPeriod.get(a.id) ?? 0) > 0 && !(Number(a.sqm) > 0)).map((a) => a.code);
  if (missing.length) fail(`Per ripartire a metro quadro servono i metri quadri di tutte le serre usate. Mancano: ${missing.join(', ')} (li inserisci in Sedi e serre).`);
  const w = sqmDays(events, new Map(areas.map((a) => [a.id, Number(a.sqm) || 0])), start, end);
  const codes = new Map(all(db, 'SELECT id, code, article_code FROM lots WHERE site_code = ?', site).map((l) => [l.id, l]));
  return [...w.entries()].filter(([, v]) => v > 0).map(([lot_id, v]) => ({ lot_id, code: codes.get(lot_id)?.code as string, article_code: codes.get(lot_id)?.article_code as string, piece_days: Math.round(v * 100) / 100 }));
}

/** Pezzi-giorno per area nel periodo: serve a sapere quali aree hanno davvero ospitato piante */
function pieceDaysByArea(events: { date: string; lot_id: number; area_id: number; qty: number }[], start: string, end: string) {
  const byArea = new Map<number, { date: string; qty: number }[]>();
  for (const e of events) byArea.set(e.area_id, [...(byArea.get(e.area_id) ?? []), { date: e.date, qty: e.qty }]);
  return new Map([...byArea].map(([a, ev]) => [a, pieceDays(ev, start, end)]));
}

const weightsFor = (db: DB, method: string, site: string, month: string) =>
  method === 'mq' ? computeSqmDays(db, site, month) : computePieceDays(db, site, month);

/** Righe di una ripartizione: collegate con run_id (o, per sicurezza, con sede, mese e ora se run_id manca) */
const RUN_ROWS = 'run_id = ? OR (run_id IS NULL AND site_code = ? AND month = ? AND run_at = ?)';

const latestRun = (db: DB, site: string, month: string) =>
  one(db, 'SELECT * FROM indirect_runs WHERE site_code = ? AND month = ? ORDER BY run_at DESC, id DESC LIMIT 1', site, month);

function prevAmounts(db: DB, site: string, month: string): Map<number, number> {
  const r = latestRun(db, site, month);
  if (!r) return new Map();
  return new Map(all(db, `SELECT lot_id, amount FROM indirect_allocations WHERE ${RUN_ROWS}`, r.id, r.site_code, r.month, r.run_at).map((x) => [x.lot_id, x.amount]));
}

function checkMonths(from: string, to?: string | null) {
  if (!from || !MONTH_RE.test(from)) fail('Indica il mese da ripartire (formato AAAA-MM)');
  const end = to || from;
  if (!MONTH_RE.test(end)) fail('Mese finale non valido (formato AAAA-MM)');
  if (end < from) fail('Il mese finale viene prima di quello iniziale');
  const months = monthsBetween(from, end);
  if (months.length > 24) fail('Si possono ripartire al massimo 24 mesi alla volta');
  return months;
}
const isClosed = (month: string, t = today()) => monthRange(month).end < t;

/** Anteprima (punto 5): per ogni mese quota di ogni lotto, quanto ha già ricevuto e la differenza che verrebbe registrata */
export function previewAllocation(db: DB, site: string, from: string, to?: string) {
  if (!one(db, 'SELECT 1 FROM sites WHERE code = ?', site)) fail('Sede inesistente');
  const method = getSetting(db, 'indirect_method', 'pezzi_giorno');
  return {
    method,
    months: checkMonths(from, to).map((month) => {
      const total = monthTotal(db, site, month);
      const { days } = monthRange(month);
      const pd = computePieceDays(db, site, month);
      const totalPd = pd.reduce((s, r) => s + r.piece_days, 0);
      let rows: any[] = [];
      let error: string | null = null;
      try {
        rows = weightsFor(db, method, site, month);
      } catch (e: any) {
        error = e.message;
      }
      const amounts = allocate(total, rows.map((r) => r.piece_days));
      const prev = prevAmounts(db, site, month);
      const seen = new Set<number>();
      const lots = rows.map((r, i) => {
        seen.add(r.lot_id);
        const before = prev.get(r.lot_id) ?? 0;
        return { ...r, amount: amounts[i], before, delta: round2(amounts[i] - before) };
      });
      // lotti che avevano una quota e ora no (es. lotto annullato): la differenza la riporta a zero
      for (const [lot_id, before] of prev) if (!seen.has(lot_id)) {
        const l = one(db, 'SELECT code, article_code FROM lots WHERE id = ?', lot_id);
        lots.push({ lot_id, code: l?.code, article_code: l?.article_code, piece_days: 0, amount: 0, before, delta: -before });
      }
      lots.sort((a, b) => b.amount - a.amount);
      const run = latestRun(db, site, month);
      return {
        month, label: monthLabelIt(month), closed: isClosed(month), total, days, error,
        piece_days: totalPd, avg_plants: Math.round(totalPd / days), allocated: run ? run.total : null, run_at: run?.run_at ?? null,
        lots, changes: lots.filter((l) => l.delta !== 0).length,
      };
    }),
  };
}

/**
 * Ripartizione (R24, mese per mese): quota del lotto = spese sostenute della sede nel mese × peso del lotto ÷ peso della sede.
 * Solo mesi chiusi. Se il mese era già stato ripartito, nei lotti si registrano solo le differenze (righe lot_costs nuove).
 */
export function runAllocation(db: DB, user: User, site: string, from: string, to?: string) {
  requirePerm(user, 'costi_indiretti');
  const method = getSetting(db, 'indirect_method', 'pezzi_giorno');
  if (method !== 'pezzi_giorno' && method !== 'mq') fail('Criterio di ripartizione non valido');
  if (!one(db, 'SELECT 1 FROM sites WHERE code = ?', site)) fail('Sede inesistente');
  // compatibilità: un trimestre AAAA-Qn diventa i suoi 3 mesi
  if (/^\d{4}-Q[1-4]$/.test(from) && !to) ({ from, to } = quarterMonths(from));
  const months = checkMonths(from, to);
  const open = months.filter((m) => !isClosed(m));
  if (open.length) fail(`Si ripartisce a mese chiuso: ${monthLabelIt(open[0])} non è ancora finito.`);
  return tx(db, () => {
    // prima si calcola tutto, poi si scrive: una sola operazione con il totale nella nota
    const plan = months.flatMap((month) => {
      const total = monthTotal(db, site, month);
      const had = latestRun(db, site, month);
      if (total === 0 && !had) return []; // niente da ripartire e niente da correggere
      const rows = weightsFor(db, method, site, month);
      return [{ month, total, had, rows, amounts: allocate(total, rows.map((r) => r.piece_days)), prev: prevAmounts(db, site, month) }];
    });
    if (!plan.length) fail('Nessuna spesa sostenuta da ripartire nel periodo scelto');
    const total = round2(plan.reduce((s, p) => s + p.total, 0));
    const label = months.length > 1 ? periodLabelIt(months[0], months[months.length - 1]) : monthLabelIt(months[0]);
    const opId = createOp(db, user, { type: 'costi_indiretti', date: monthRange(months[months.length - 1]).end, notes: `Ripartizione ${site} ${label}: ${total.toFixed(2)} €` });
    const lotIds = new Set<number>();
    const out = plan.map(({ month, total, had, rows, amounts, prev }) => {
      const runAt = nowIso();
      const end = monthRange(month).end;
      const note = `Costi indiretti ${site} ${monthLabelIt(month)}${had ? ' (ricalcolo)' : ''}`;
      const touched = new Set<number>();
      let changes = 0;
      const runId = insert(db, 'indirect_runs', { site_code: site, month, run_at: runAt, total, lots: rows.length, method, op_id: opId, user_id: user.id });
      rows.forEach((r, i) => {
        insert(db, 'indirect_allocations', { run_id: runId, site_code: site, quarter: quarterOf(`${month}-01`), month, lot_id: r.lot_id, piece_days: r.piece_days, amount: amounts[i], method, run_at: runAt, user_id: user.id });
        const delta = round2(amounts[i] - (prev.get(r.lot_id) ?? 0));
        if (delta !== 0) changes++;
        addCost(db, r.lot_id, opId, end, 'indiretti', delta, note);
        touched.add(r.lot_id);
        lotIds.add(r.lot_id);
      });
      for (const [lotId, amount] of prev) if (!touched.has(lotId) && amount !== 0) {
        changes++;
        addCost(db, lotId, opId, end, 'indiretti', -amount, note);
      }
      return { month, total, lots: rows.length, changes };
    });
    return { total, lots: lotIds.size, months: out, op_id: opId };
  });
}

/** Cambio di criterio (solo amministratore). Il criterio m² si attiva solo se tutte le serre usate hanno la superficie (punto 7). */
export function setMethod(db: DB, user: User, method: string) {
  requireAdmin(user);
  if (method !== 'mq' && method !== 'pezzi_giorno') fail('Criterio non valido');
  if (method === 'mq') {
    const miss = areasWithoutSqm(db, undefined, `${addMonths(monthOf(today()), -12)}-01`);
    if (miss.length) fail(`Per il criterio a metro quadro servono le superfici di tutte le serre usate. Mancano: ${miss.map((a) => `${a.site_code} ${a.code}`).join(', ')} (le inserisci in Sedi e serre).`);
  }
  setSetting(db, 'indirect_method', method);
}

/** Tutte le spese, con lo stato derivato dalle righe collegate (nessuna riga viene modificata) */
function listCosts(db: DB) {
  const rows = all(
    db,
    `SELECT c.*, u.full_name user_name,
            (SELECT r.id FROM indirect_costs r WHERE r.reversal_of = c.id) reversed_by,
            (SELECT r.id FROM indirect_costs r WHERE r.replaces_id = c.id) replaced_by,
            (SELECT r.amount FROM indirect_costs r WHERE r.replaces_id = c.id) replaced_amount
       FROM indirect_costs c LEFT JOIN users u ON u.id = c.created_by
      ORDER BY c.period_from DESC, c.site_code, c.id DESC`,
  );
  return rows.map((c) => {
    const months = monthsBetween(c.period_from, c.period_to).length;
    const state = c.reversal_of ? 'storno' : c.reversed_by ? 'stornata' : c.status === 'prevista' ? (c.replaced_by ? 'sostituita' : 'prevista') : 'sostenuta';
    const due = c.due_date || monthRange(c.period_to).end;
    return {
      ...c, months, state, label: costLabel(c.voce, c.notes), period_label: periodLabelIt(c.period_from, c.period_to),
      per_month: months > 1 ? round2(c.amount / months) : null, due,
    };
  });
}

/**
 * Panoramica della sezione Costi (punti 2–5, 7): spese, totali per mese/sede/voce, piante medie, avvisi.
 * Tutto calcolato al momento dai dati: niente viene salvato.
 */
export function costsOverview(db: DB, year?: number) {
  const t = today();
  const curMonth = monthOf(t);
  const y = Number(year) || Number(t.slice(0, 4));
  const sites = all(db, 'SELECT code, name FROM sites WHERE archived = 0 ORDER BY code');
  const costs = listCosts(db);

  // Totali per sede × mese × voce (sostenute e previste ancora aperte)
  const cells = new Map<string, { site: string; month: string; voce: string; sostenuta: number; prevista: number }>();
  const cell = (site: string, month: string, voce: string) => {
    const k = `${site}|${month}|${voce}`;
    if (!cells.has(k)) cells.set(k, { site, month, voce, sostenuta: 0, prevista: 0 });
    return cells.get(k)!;
  };
  for (const c of costs) {
    const isSost = c.status === 'sostenuta';
    const isOpenPrev = c.state === 'prevista';
    if (!isSost && !isOpenPrev) continue;
    for (const p of spreadOverMonths(c.amount, c.period_from, c.period_to)) {
      const x = cell(c.site_code, p.month, c.voce);
      if (isSost) x.sostenuta = round2(x.sostenuta + p.amount);
      else x.prevista = round2(x.prevista + p.amount);
    }
  }
  const monthly = [...cells.values()].filter((x) => x.sostenuta !== 0 || x.prevista !== 0);
  const years = [...new Set([...monthly.map((x) => Number(x.month.slice(0, 4))), Number(t.slice(0, 4))])].sort();

  // Piante medie presenti per sede e mese (pezzi × giorni ÷ giorni), solo mesi chiusi dell'anno scelto e di quello in corso
  const plants: { site: string; month: string; avg_plants: number; piece_days: number; days: number }[] = [];
  const plantYears = [...new Set([y, Number(t.slice(0, 4))])];
  for (const s of sites) for (const month of plantYears.flatMap((yy) => monthsBetween(`${yy}-01`, `${yy}-12`))) {
    if (!isClosed(month, t)) continue;
    const pd = computePieceDays(db, s.code, month).reduce((a, r) => a + r.piece_days, 0);
    const { days } = monthRange(month);
    if (pd > 0) plants.push({ site: s.code, month, piece_days: pd, days, avg_plants: pd / days });
  }

  // Incidenza dei costi indiretti sui lotti aperti (sui costi entrati: acquisto, vasi, ereditato, indiretti)
  const incidence = sites.map((s) => {
    const r = one(
      db,
      `SELECT COALESCE(SUM(CASE WHEN c.kind = 'indiretti' THEN c.amount END), 0) ind,
              COALESCE(SUM(CASE WHEN c.kind IN ('acquisto','vasi','ereditato','indiretti') THEN c.amount END), 0) tot
         FROM lot_costs c JOIN lots l ON l.id = c.lot_id WHERE l.closed = 0 AND l.cancelled = 0 AND l.site_code = ?`,
      s.code,
    );
    return { site: s.code, indirect: round2(r.ind), total: round2(r.tot) };
  });

  // Mesi chiusi con spese sostenute non (del tutto) ripartite: avviso (punto 5)
  const pending: any[] = [];
  const monthsWithData = new Set(monthly.filter((x) => x.sostenuta !== 0).map((x) => `${x.site}|${x.month}`));
  for (const r of all(db, 'SELECT DISTINCT site_code, month FROM indirect_runs')) monthsWithData.add(`${r.site_code}|${r.month}`);
  for (const k of monthsWithData) {
    const [site, month] = k.split('|');
    if (!isClosed(month, t)) continue;
    const total = monthTotal(db, site, month);
    const run = latestRun(db, site, month);
    const allocated = run ? run.total : 0;
    if (Math.abs(total - allocated) >= 0.005) pending.push({ site, month, label: monthLabelIt(month), total, allocated, diff: round2(total - allocated), never: !run });
  }
  pending.sort((a, b) => a.month.localeCompare(b.month) || a.site.localeCompare(b.site));

  // Ripartizioni dell'anno: l'ultima per sede e mese, con il dettaglio dei lotti
  const runs = all(
    db,
    `SELECT r.*, u.full_name user_name FROM indirect_runs r LEFT JOIN users u ON u.id = r.user_id
      WHERE r.id = (SELECT r2.id FROM indirect_runs r2 WHERE r2.site_code = r.site_code AND r2.month = r.month ORDER BY r2.run_at DESC, r2.id DESC LIMIT 1)
        AND substr(r.month, 1, 4) = ?
      ORDER BY r.month DESC, r.site_code`,
    String(y),
  ).map((r) => ({
    ...r, label: monthLabelIt(r.month),
    lots: all(
      db,
      'SELECT a.lot_id, l.code, l.article_code, a.piece_days, a.amount FROM indirect_allocations a JOIN lots l ON l.id = a.lot_id WHERE a.run_id = ? OR (a.run_id IS NULL AND a.site_code = ? AND a.month = ? AND a.run_at = ?) ORDER BY a.amount DESC',
      r.id, r.site_code, r.month, r.run_at,
    ),
  }));

  return {
    today: t, current_month: curMonth, year: y, years, sites, voci: INDIRECT_VOCI, method: getSetting(db, 'indirect_method', 'pezzi_giorno'),
    costs, monthly, plants, incidence, pending, runs,
    sqm_missing: areasWithoutSqm(db, undefined, `${addMonths(curMonth, -12)}-01`),
  };
}
