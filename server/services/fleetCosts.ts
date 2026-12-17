// Parco macchine §8: costi per mezzo, costi mese per mese, chiusura trimestrale e voce «mezzi» dei costi indiretti della sede
import writeExcelFile from 'write-excel-file/node';
import PDFDocument from 'pdfkit';
import { DB, all, one, run, insert, tx } from '../db.js';
import { User, requirePerm, requireAny, fail } from '../domain/permissions.js';
import { round2, quarterOf, quarterMonths } from '../domain/costs.js';
import { quarterSegments, monthSegments, sharesBySite, splitByDays, usageInPeriod, unionDays, addDays, addMonthsToDate } from '../domain/fleet.js';
import { nowIso, today, checkDate, logChange } from './core.js';
import { getVehicle, vehicleReadings, itDate, fleetAgenda, isClosed } from './fleet.js';
import { confirmedQuarters } from './expenses.js';

type CostRow = { id: number; vehicle_id: number; category_id: number; amount: number; date: string; accrual_from: string; accrual_to: string; litres: number | null; created_at: string; reversal_of: number | null };

const sitesOf = (db: DB, vehicleId: number) => all(db, 'SELECT site_code, from_date, to_date FROM vehicle_sites WHERE vehicle_id = ? ORDER BY from_date', vehicleId);
/** Righe di spesa che toccano il periodo (per competenza o per data documento) */
const costsTouching = (db: DB, from: string, to: string, vehicleIds?: number[]): CostRow[] =>
  all(db, `SELECT * FROM fleet_costs WHERE ((accrual_to >= ? AND accrual_from <= ?) OR (date >= ? AND date <= ?))${vehicleIds ? ` AND vehicle_id IN (${vehicleIds.map(() => '?').join(',') || 'NULL'})` : ''}`, from, to, from, to, ...(vehicleIds ?? []));

/**
 * Quote di competenza (PM-R23, PM-R24, PM-R29) di una riga, per periodo e sede assegnata alla data di ogni quota.
 * Le quote si calcolano sull'intera competenza e poi si leggono solo quelle del periodo richiesto: il totale torna sempre.
 */
function shares(db: DB, c: CostRow, kind: 'month' | 'quarter', sitesCache: Map<number, any[]>) {
  if (!sitesCache.has(c.vehicle_id)) sitesCache.set(c.vehicle_id, sitesOf(db, c.vehicle_id));
  const segs = kind === 'month' ? monthSegments(c.accrual_from, c.accrual_to) : quarterSegments(c.accrual_from, c.accrual_to);
  const sites = sitesCache.get(c.vehicle_id)!;
  // Prima dell'assegnazione più vecchia (mezzo inserito dopo la spesa) il costo va comunque alla prima sede
  const first = sites[0];
  const ext = first && c.accrual_from < first.from_date ? [{ ...first, from_date: c.accrual_from }, ...sites.slice(1)] : sites;
  return sharesBySite(c.amount, c.accrual_from, c.accrual_to, segs, ext);
}

// ------------------------------------------------------------------ Costo per mezzo (§8.1, PM-R27)

export function vehicleReport(db: DB, user: User, vehicleId: number, q: { from?: string; to?: string }) {
  requirePerm(user, 'mezzi_costi');
  const v = getVehicle(db, vehicleId);
  const to = checkDate(q.to || today(), 'Data finale');
  const from = checkDate(q.from || `${to.slice(0, 4)}-01-01`, 'Data iniziale');
  if (from > to) fail('La data iniziale è dopo quella finale');
  const cats = new Map(all(db, 'SELECT id, name, code FROM expense_categories').map((c) => [c.id, c]));
  const rows = costsTouching(db, from, to, [v.id]);
  const byCat = new Map<number, number>();
  let total = 0;
  let fuel = 0;
  let litres = 0;
  for (const c of rows) {
    const inPeriod = splitByDays(c.amount, c.accrual_from, c.accrual_to, [{ key: 'p', start: from, end: to }])[0]?.amount ?? 0;
    if (inPeriod) {
      byCat.set(c.category_id, round2((byCat.get(c.category_id) ?? 0) + inPeriod));
      total = round2(total + inPeriod);
      if (cats.get(c.category_id)?.code === 'carburante') fuel = round2(fuel + inPeriod);
    }
    // Litri: del rifornimento, nel giorno della spesa (gli storni li tolgono)
    if (c.litres && c.date >= from && c.date <= to) litres += (c.amount < 0 ? -1 : 1) * c.litres;
  }
  const usage = usageInPeriod(vehicleReadings(db, v.id), from, to);
  const down = [
    ...all(db, 'SELECT down_from "from", down_to "to" FROM fleet_jobs WHERE vehicle_id = ? AND down_from IS NOT NULL', v.id),
    ...all(db, "SELECT from_date \"from\", COALESCE(to_date, ?) \"to\" FROM vehicle_states WHERE vehicle_id = ? AND status = 'fermo'", today(), v.id),
  ];
  return {
    vehicle: { id: v.id, code: v.code, description: v.description, internal_name: v.internal_name, unit: v.unit, category_id: v.category_id },
    from, to, total, usage,
    by_category: [...byCat.entries()].map(([id, amount]) => ({ id, name: cats.get(id)?.name, amount })).sort((a, b) => b.amount - a.amount),
    per_unit: usage > 0 ? round2((total / usage) * 1000) / 1000 : null, // PM-R27: con uso zero non si mostra
    fuel, fuel_per_unit: usage > 0 && fuel ? Math.round((fuel / usage) * 1000) / 1000 : null,
    litres: round2(litres),
    consumption: usage > 0 && litres > 0 ? (v.unit === 'km' ? Math.round((litres / usage) * 100 * 100) / 100 : Math.round((litres / usage) * 100) / 100) : null,
    consumption_unit: v.unit === 'km' ? 'l/100 km' : 'l/ora',
    down_days: unionDays(down.filter((d) => d.from && d.to), from, to),
  };
}

/** Confronto tra mezzi (stessa categoria, sede, anno) */
export function fleetComparison(db: DB, user: User, q: { from?: string; to?: string; site?: string; category_id?: string }) {
  requirePerm(user, 'mezzi_costi');
  let vs = all(db, 'SELECT id, category_id FROM vehicles ORDER BY type DESC, seq');
  if (q.category_id) vs = vs.filter((v) => String(v.category_id) === String(q.category_id));
  const out = vs.map((v) => vehicleReport(db, user, v.id, q));
  return q.site ? out.filter((r) => one(db, 'SELECT 1 FROM vehicle_sites WHERE vehicle_id = ? AND site_code = ? AND from_date <= ? AND (to_date IS NULL OR to_date >= ?)', r.vehicle.id, q.site, r.to, r.from)) : out;
}

// ------------------------------------------------------------------ Costi mensili (§8.1, PM-R29)

export interface MonthlyQuery { from?: string; to?: string; mode?: string; site?: string; category_id?: string; vehicle_id?: string; expense_category_id?: string }

export function monthlyGrid(db: DB, user: User, q: MonthlyQuery) {
  requirePerm(user, 'mezzi_costi');
  const t = today();
  const toM = /^\d{4}-\d{2}$/.test(q.to ?? '') ? q.to! : t.slice(0, 7);
  const fromM = /^\d{4}-\d{2}$/.test(q.from ?? '') ? q.from! : addMonthsToDate(`${toM}-01`, -11).slice(0, 7);
  if (fromM > toM) fail('Il mese iniziale è dopo quello finale');
  const months = monthSegments(`${fromM}-01`, `${toM}-01`).map((s) => s.key);
  if (months.length > 36) fail('Scegli al massimo 36 mesi');
  const from = `${fromM}-01`;
  const to = addDays(addMonthsToDate(`${toM}-01`, 1), -1);
  const mode = q.mode === 'documento' ? 'documento' : 'competenza';
  let vehicles = all(db, 'SELECT v.*, c.name category_name FROM vehicles v JOIN vehicle_categories c ON c.id = v.category_id ORDER BY v.type DESC, v.seq');
  if (q.category_id) vehicles = vehicles.filter((v) => String(v.category_id) === String(q.category_id));
  if (q.vehicle_id) vehicles = vehicles.filter((v) => String(v.id) === String(q.vehicle_id));
  let costs = costsTouching(db, from, to, vehicles.map((v) => v.id));
  if (q.expense_category_id) costs = costs.filter((c) => String(c.category_id) === String(q.expense_category_id));
  const cache = new Map<number, any[]>();
  const cells = new Map<string, number>(); // vehicle|month
  for (const c of costs) {
    if (mode === 'documento') {
      const m = c.date.slice(0, 7);
      if (!months.includes(m)) continue;
      if (q.site && siteAt(db, c.vehicle_id, c.date, cache) !== q.site) continue;
      cells.set(`${c.vehicle_id}|${m}`, round2((cells.get(`${c.vehicle_id}|${m}`) ?? 0) + c.amount));
    } else
      for (const s of shares(db, c, 'month', cache)) {
        if (!months.includes(s.period) || (q.site && s.site !== q.site)) continue;
        cells.set(`${c.vehicle_id}|${s.period}`, round2((cells.get(`${c.vehicle_id}|${s.period}`) ?? 0) + s.amount));
      }
  }
  const single = vehicles.length === 1 && !!q.vehicle_id;
  const rows = vehicles
    .map((v) => {
      const values = months.map((m) => cells.get(`${v.id}|${m}`) ?? 0);
      const readings = single ? vehicleReadings(db, v.id) : [];
      const usage = single ? months.map((m) => usageInPeriod(readings, `${m}-01`, addDays(addMonthsToDate(`${m}-01`, 1), -1))) : null;
      return {
        id: v.id, code: v.code, label: v.internal_name || v.description, category_name: v.category_name, unit: v.unit, closed: isClosed(v),
        values, total: round2(values.reduce((s, x) => s + x, 0)),
        usage, per_unit: usage ? usage.map((u, i) => (u > 0 ? Math.round((values[i] / u) * 1000) / 1000 : null)) : null,
      };
    })
    .filter((r) => r.total !== 0 || r.values.some((x) => x !== 0) || single || (!q.site && !r.closed && q.vehicle_id));
  const totals = months.map((_, i) => round2(rows.reduce((s, r) => s + r.values[i], 0)));
  return { months, mode, from: fromM, to: toM, current_month: t.slice(0, 7), rows, totals, total: round2(totals.reduce((s, x) => s + x, 0)), single };
}
function siteAt(db: DB, vehicleId: number, date: string, cache: Map<number, any[]>) {
  if (!cache.has(vehicleId)) cache.set(vehicleId, sitesOf(db, vehicleId));
  const s = cache.get(vehicleId)!;
  return (s.find((x) => x.from_date <= date && (!x.to_date || x.to_date >= date)) ?? s[0])?.site_code ?? null;
}

/** Il clic su una cella: le righe di spesa di quel mezzo in quel mese, con la quota del mese */
export function monthlyCell(db: DB, user: User, q: { vehicle_id: string; month: string; mode?: string; site?: string; expense_category_id?: string }) {
  requirePerm(user, 'mezzi_costi');
  const v = getVehicle(db, Number(q.vehicle_id));
  if (!/^\d{4}-\d{2}$/.test(q.month)) fail('Mese non valido');
  const from = `${q.month}-01`;
  const to = addDays(addMonthsToDate(from, 1), -1);
  const cache = new Map<number, any[]>();
  let rows = costsTouching(db, from, to, [v.id]);
  if (q.expense_category_id) rows = rows.filter((c) => String(c.category_id) === String(q.expense_category_id));
  return rows
    .map((c) => {
      const share = q.mode === 'documento'
        ? (c.date.slice(0, 7) === q.month && (!q.site || siteAt(db, v.id, c.date, cache) === q.site) ? c.amount : 0)
        : round2(shares(db, c, 'month', cache).filter((s) => s.period === q.month && (!q.site || s.site === q.site)).reduce((a, s) => a + s.amount, 0));
      const full = one(db, `SELECT c.*, ec.name category_name, d.number doc_number, d.doc_type, p.name supplier_name, l.description line_description
                              FROM fleet_costs c JOIN expense_categories ec ON ec.id = c.category_id LEFT JOIN expense_doc_lines l ON l.id = c.doc_line_id
                              LEFT JOIN expense_docs d ON d.id = l.doc_id LEFT JOIN parties p ON p.id = d.supplier_id WHERE c.id = ?`, c.id);
      return { ...full, share };
    })
    .filter((r) => r.share !== 0);
}

// ------------------------------------------------------------------ Chiusura trimestrale (§8.3, PM-R24…R26)

/** PM-R24: totale del trimestre di una sede, con il dettaglio per mezzo */
export function quarterTotal(db: DB, site: string, quarter: string, upTo?: string) {
  const { from, to } = quarterMonths(quarter);
  const start = `${from}-01`;
  const end = addDays(addMonthsToDate(`${to}-01`, 1), -1);
  const cache = new Map<number, any[]>();
  const byVehicle = new Map<number, number>();
  const lines: { id: number; vehicle_id: number; amount: number; created_at: string }[] = [];
  for (const c of all(db, 'SELECT * FROM fleet_costs WHERE accrual_to >= ? AND accrual_from <= ?', start, end) as CostRow[]) {
    if (upTo && c.created_at > upTo) continue;
    const a = round2(shares(db, c, 'quarter', cache).filter((s) => s.period === quarter && s.site === site).reduce((x, s) => x + s.amount, 0));
    if (!a) continue;
    byVehicle.set(c.vehicle_id, round2((byVehicle.get(c.vehicle_id) ?? 0) + a));
    lines.push({ id: c.id, vehicle_id: c.vehicle_id, amount: a, created_at: c.created_at });
  }
  return {
    total: round2([...byVehicle.values()].reduce((s, x) => s + x, 0)),
    vehicles: [...byVehicle.entries()].map(([id, amount]) => ({ ...one(db, 'SELECT id, code, description, internal_name FROM vehicles WHERE id = ?', id), amount })).sort((a, b) => a.code.localeCompare(b.code)),
    lines,
  };
}

const quarterLabel = (q: string) => q.replace(/^(\d{4})-Q(\d)$/, 'T$2 $1');
const lastClose = (db: DB, site: string, quarter: string) => one(db, 'SELECT c.*, u.full_name user_name FROM fleet_quarter_closes c LEFT JOIN users u ON u.id = c.confirmed_by WHERE site_code = ? AND quarter = ? ORDER BY id DESC LIMIT 1', site, quarter);

export function quarterOverview(db: DB, user: User, q: { year?: string }) {
  requireAny(user, ['mezzi_costi', 'mezzi_trimestre']);
  const t = today();
  const y = Number(q.year) || Number(t.slice(0, 4));
  const sites = all(db, 'SELECT code, name FROM sites WHERE archived = 0 ORDER BY code');
  const quarters = [1, 2, 3, 4].map((n) => `${y}-Q${n}`);
  const curQ = quarterOf(t);
  const rows = sites.flatMap((s) => quarters.map((qq) => {
    const calc = quarterTotal(db, s.code, qq);
    const close = lastClose(db, s.code, qq);
    const confirmed = close && !close.reopened_at ? close : null;
    // PM-R26: spese arrivate dopo la conferma
    const late = confirmed ? calc.lines.filter((l) => l.created_at > confirmed.confirmed_at).map((l) => ({ ...one(db, 'SELECT c.*, v.code vehicle_code, ec.name category_name FROM fleet_costs c JOIN vehicles v ON v.id = c.vehicle_id JOIN expense_categories ec ON ec.id = c.category_id WHERE c.id = ?', l.id), share: l.amount })) : [];
    return {
      site: s.code, quarter: qq, label: quarterLabel(qq), total: calc.total, vehicles: calc.vehicles,
      closed: qq < curQ, current: qq === curQ, confirmed: confirmed ? { total: confirmed.total, at: confirmed.confirmed_at, by: confirmed.user_name, id: confirmed.id } : null,
      reopened: close?.reopened_at ? { at: close.reopened_at, reason: close.reopen_reason } : null,
      late, diff: confirmed ? round2(calc.total - confirmed.total) : null,
    };
  }));
  return { year: y, current_quarter: curQ, rows, years: [...new Set([y - 1, y, Number(t.slice(0, 4))])].sort() };
}

/** PM-R25: la conferma scrive la voce «mezzi» nei costi indiretti della sede, per i tre mesi del trimestre */
export function confirmQuarter(db: DB, user: User, inp: { site_code: string; quarter: string }) {
  requirePerm(user, 'mezzi_trimestre');
  if (!/^\d{4}-Q[1-4]$/.test(inp.quarter)) fail('Trimestre non valido');
  if (inp.quarter >= quarterOf(today())) fail('Il trimestre non è ancora finito: si conferma a fine trimestre');
  return tx(db, () => {
    if (!one(db, 'SELECT 1 FROM sites WHERE code = ?', inp.site_code)) fail('Sede inesistente');
    const close = lastClose(db, inp.site_code, inp.quarter);
    if (close && !close.reopened_at) fail(`${quarterLabel(inp.quarter)} di ${inp.site_code} è già confermato: per cambiarlo va riaperto`);
    const { total } = quarterTotal(db, inp.site_code, inp.quarter);
    const { from, to } = quarterMonths(inp.quarter);
    const indirect = total > 0
      ? insert(db, 'indirect_costs', {
        site_code: inp.site_code, quarter: inp.quarter, period_from: from, period_to: to, voce: 'mezzi', amount: total, status: 'sostenuta',
        notes: `Parco macchine ${quarterLabel(inp.quarter)}`, created_by: user.id, created_at: nowIso(),
      })
      : null;
    const id = insert(db, 'fleet_quarter_closes', { site_code: inp.site_code, quarter: inp.quarter, total, indirect_cost_id: indirect, confirmed_at: nowIso(), confirmed_by: user.id });
    logChange(db, user, 'fleet_quarter_closes', id, 'confermato', null, total, `${inp.site_code} ${quarterLabel(inp.quarter)}`);
    return { id, total, indirect_cost_id: indirect };
  });
}

/** PM-R26: riaprire storna la voce «mezzi» confermata; poi si conferma di nuovo col totale ricalcolato */
export function reopenQuarter(db: DB, user: User, inp: { site_code: string; quarter: string; reason: string }) {
  requirePerm(user, 'mezzi_trimestre');
  if (!String(inp.reason ?? '').trim()) fail('Scrivi perché si riapre il trimestre');
  return tx(db, () => {
    const close = lastClose(db, inp.site_code, inp.quarter);
    if (!close || close.reopened_at) fail('Il trimestre non è confermato');
    if (close.indirect_cost_id) {
      const c = one(db, 'SELECT * FROM indirect_costs WHERE id = ?', close.indirect_cost_id);
      insert(db, 'indirect_costs', {
        site_code: c.site_code, quarter: c.quarter, period_from: c.period_from, period_to: c.period_to, voce: 'mezzi', amount: -c.amount, status: 'sostenuta',
        notes: `Storno: riapertura parco macchine — ${inp.reason.trim()}`, reversal_of: c.id, created_by: user.id, created_at: nowIso(),
      });
    }
    run(db, 'UPDATE fleet_quarter_closes SET reopened_at = ?, reopened_by = ?, reopen_reason = ? WHERE id = ?', nowIso(), user.id, inp.reason.trim(), close.id);
    logChange(db, user, 'fleet_quarter_closes', close.id, 'riaperto', close.total, null, inp.reason.trim());
    return { ok: true };
  });
}

export const isQuarterConfirmed = (db: DB, site: string, quarter: string) => confirmedQuarters(db).has(`${site}|${quarter}`);

// ------------------------------------------------------------------ Esportazioni (§8.1, §6.3)

const eur = (v: number) => v.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MONTHS_IT = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const mLabel = (m: string) => `${MONTHS_IT[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;

function gridName(g: ReturnType<typeof monthlyGrid>, q: MonthlyQuery) {
  return `costi-mensili-mezzi_${q.site || 'tutte-le-sedi'}_${g.from}_${g.to}${g.mode === 'documento' ? '_data-documento' : ''}`.replace(/[^\w.-]/g, '-');
}

export async function monthlyXlsx(db: DB, user: User, q: MonthlyQuery) {
  const g = monthlyGrid(db, user, q);
  const head = (labels: string[]) => labels.map((value) => ({ value, fontWeight: 'bold' as const, backgroundColor: '#e9efe4', wrap: true }));
  const money = (v: number) => ({ type: Number, value: v, format: '#,##0.00' });
  const data: any[] = [
    [{ value: `Costi mensili dei mezzi · ${g.mode === 'documento' ? 'per data del documento' : 'per competenza'}`, fontWeight: 'bold', fontSize: 14 }],
    [{ type: String, value: `Dal ${mLabel(g.from)} al ${mLabel(g.to)}${q.site ? ` · sede ${q.site}` : ''}` }],
    [],
    head(['Mezzo', 'Descrizione', 'Categoria', ...g.months.map(mLabel), 'Totale']),
    ...g.rows.map((r) => [{ type: String, value: r.code }, { type: String, value: r.label }, { type: String, value: r.category_name }, ...r.values.map(money), { ...money(r.total), fontWeight: 'bold' }]),
    [{ type: String, value: 'Totale mese', fontWeight: 'bold' }, null, null, ...g.totals.map((v) => ({ ...money(v), fontWeight: 'bold' })), { ...money(g.total), fontWeight: 'bold' }],
  ];
  if (g.single && g.rows[0]?.usage) {
    const r = g.rows[0];
    data.push([], [{ type: String, value: `Uso (${r.unit})` }, null, null, ...r.usage!.map((u) => ({ type: Number, value: u, format: '#,##0.##' }))]);
    data.push([{ type: String, value: `€ per ${r.unit === 'km' ? 'km' : 'ora'}` }, null, null, ...r.per_unit!.map((u) => (u == null ? null : { type: Number, value: u, format: '0.000' }))]);
  }
  const file = await writeExcelFile([{ sheet: 'Costi mensili', data, columns: [{ width: 10 }, { width: 28 }, { width: 16 }, ...g.months.map(() => ({ width: 11 })), { width: 13 }], stickyRowsCount: 4, orientation: 'landscape' }] as any).toBuffer();
  return { file, name: gridName(g, q) };
}

export async function monthlyPdf(db: DB, user: User, q: MonthlyQuery) {
  const g = monthlyGrid(db, user, q);
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 28 });
  const chunks: Buffer[] = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise<Buffer>((r) => doc.on('end', () => r(Buffer.concat(chunks))));
  doc.font('Helvetica-Bold').fontSize(14).text(`Costi mensili dei mezzi`);
  doc.font('Helvetica').fontSize(9).fillColor('#555').text(`${g.mode === 'documento' ? 'Per data del documento' : 'Per competenza (quote divise per giorni)'} · dal ${mLabel(g.from)} al ${mLabel(g.to)}${q.site ? ` · sede ${q.site}` : ''} · stampato il ${itDate(today())}`);
  doc.moveDown(0.6).fillColor('#000');
  const months = g.months;
  const left = 28;
  const firstW = 150;
  const w = Math.min(54, (doc.page.width - 56 - firstW - 64) / Math.max(1, months.length));
  const totW = 64;
  const row = (cells: string[], bold = false, shade = false) => {
    if (doc.y > doc.page.height - 50) doc.addPage();
    const y = doc.y;
    if (shade) doc.rect(left, y - 2, firstW + w * months.length + totW, 14).fill('#eef2ea').fillColor('#000');
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.5);
    doc.text(cells[0], left, y, { width: firstW - 4, lineBreak: false, ellipsis: true });
    cells.slice(1, -1).forEach((c, i) => doc.text(c, left + firstW + i * w, y, { width: w - 3, align: 'right', lineBreak: false }));
    doc.text(cells[cells.length - 1], left + firstW + months.length * w, y, { width: totW - 2, align: 'right', lineBreak: false });
    doc.y = y + 14;
  };
  row(['Mezzo', ...months.map(mLabel), 'Totale'], true, true);
  for (const r of g.rows) row([`${r.code} ${r.label}`, ...r.values.map((v) => (v ? eur(v) : '–')), eur(r.total)]);
  row(['Totale mese', ...g.totals.map((v) => (v ? eur(v) : '–')), eur(g.total)], true, true);
  if (g.single && g.rows[0]?.usage) {
    const r = g.rows[0];
    row([`Uso (${r.unit})`, ...r.usage!.map((u) => (u ? u.toLocaleString('it-IT') : '–')), '']);
    row([`€ per ${r.unit === 'km' ? 'km' : 'ora'}`, ...r.per_unit!.map((u) => (u == null ? '–' : u.toLocaleString('it-IT', { maximumFractionDigits: 3 }))), '']);
  }
  doc.end();
  return { file: await done, name: gridName(g, q) };
}

/** §6.3: la pagina «Scadenze e manutenzioni» stampabile, per comunicarla al titolare */
export async function agendaPdf(db: DB, user: User, q: { site?: string; category_id?: string }) {
  const a = fleetAgenda(db, user, q);
  const doc = new PDFDocument({ size: 'A4', margin: 36 });
  const chunks: Buffer[] = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise<Buffer>((r) => doc.on('end', () => r(Buffer.concat(chunks))));
  doc.font('Helvetica-Bold').fontSize(15).text('Scadenze e manutenzioni dei mezzi');
  doc.font('Helvetica').fontSize(9).fillColor('#555').text(`Al ${itDate(a.today)}${q.site ? ` · sede ${q.site}` : ' · tutte le sedi'} · ${a.counts.scadute} scadute, ${a.counts.preavviso} in preavviso, ${a.counts.todos} interventi da fare`);
  doc.fillColor('#000').moveDown(0.8);
  const section = (title: string) => {
    if (doc.y > doc.page.height - 90) doc.addPage();
    doc.moveDown(0.4).font('Helvetica-Bold').fontSize(11).text(title).moveDown(0.2);
  };
  const line = (txt: string, color = '#000') => {
    if (doc.y > doc.page.height - 50) doc.addPage();
    doc.font('Helvetica').fontSize(9).fillColor(color).text(txt, { indent: 6 }).fillColor('#000');
  };
  section('Scadute');
  const over = a.items.filter((i) => i.state === 'scaduto');
  if (!over.length) line('Nessuna', '#555');
  for (const i of over) line(`${i.code} · ${i.title} — ${i.due_date ? `scadenza ${itDate(i.due_date)}` : ''}${i.due_value != null ? `${i.due_date ? ' o ' : ''}a ${i.due_value.toLocaleString('it-IT')} ${i.unit} (ora ${i.current?.toLocaleString('it-IT') ?? '–'})` : ''} · ${i.site_code}`, '#a12b1f');
  section('In preavviso');
  const warn = a.items.filter((i) => i.state === 'preavviso');
  if (!warn.length) line('Nessuna', '#555');
  for (const i of warn) line(`${i.code} · ${i.title} — ${i.due_date ? `scadenza ${itDate(i.due_date)}` : ''}${i.due_value != null ? `${i.due_date ? ' o ' : ''}a ${i.due_value.toLocaleString('it-IT')} ${i.unit} (ora ${i.current?.toLocaleString('it-IT') ?? '–'})` : ''} · ${i.site_code}`, '#9a5b00');
  section('Interventi da fare');
  if (!a.todos.length) line('Nessuno', '#555');
  for (const t of a.todos) line(`${t.code} · ${t.description} — priorità ${t.priority}${t.scheduled_date ? `, programmato il ${itDate(t.scheduled_date)}${t.workshop ? ` (${t.workshop})` : ''}` : ''}`);
  section('Mezzi fermi');
  if (!a.stopped.length) line('Nessuno', '#555');
  for (const v of a.stopped) line(`${v.code} ${v.internal_name || v.description} — ${v.state?.reason ?? ''}${v.state?.from_date ? ` dal ${itDate(v.state.from_date)}` : ''}${v.state?.expected_end ? `, fine prevista ${itDate(v.state.expected_end)}` : ''}`);
  section(`Mezzi senza letture da più di ${a.settings.no_reading_days} giorni`);
  if (!a.no_readings.length) line('Nessuno', '#555');
  for (const v of a.no_readings) line(`${v.code} ${v.internal_name || v.description} — ultima lettura ${v.current ? `${itDate(v.current.date)} (${v.current.value.toLocaleString('it-IT')} ${v.unit})` : 'mai'}`);
  doc.end();
  return { file: await done, name: `scadenze-e-manutenzioni_${a.today}${q.site ? `_${q.site}` : ''}` };
}
