// Parco macchine: calcoli puri (docs/specifiche/specifiche-parco-macchine.md §4, §5, §8 · PM-R7…R10, PM-R18, PM-R23…R29)
import { round2 } from './costs.js';

export const dayNum = (s: string) => Math.round(Date.parse(s.slice(0, 10) + 'T00:00:00Z') / 86400000);
export const dayIso = (n: number) => new Date(n * 86400000).toISOString().slice(0, 10);
export const addDays = (d: string, k: number) => dayIso(dayNum(d) + k);
export const daysBetween = (a: string, b: string) => dayNum(b) - dayNum(a);

/** Data + mesi, restando nel mese giusto (31 gen + 1 mese = 28/29 feb) */
export function addMonthsToDate(d: string, k: number): string {
  const [y, m, day] = d.slice(0, 10).split('-').map(Number);
  const t = y * 12 + (m - 1) + k;
  const yy = Math.floor(t / 12);
  const mm = (t % 12) + 1;
  const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  return `${yy}-${String(mm).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

// ------------------------------------------------------------------ Codice e targa

export const VEHICLE_TYPES = { MZ: 'Mezzo semovente', AT: 'Attrezzatura' } as const;
export type VehicleType = keyof typeof VEHICLE_TYPES;
/** PM-R1: MZ-001, AT-014 */
export const vehicleCode = (type: VehicleType, n: number) => `${type}-${String(n).padStart(3, '0')}`;
/** PM-R3, PM-R18: la targa si confronta senza spazi né trattini e senza distinguere le maiuscole */
export const normPlate = (p?: string | null) => (p ?? '').toUpperCase().replace(/[\s\-.]/g, '');

/** PM-R18: il mezzo (non chiuso) la cui targa compare nel testo della riga */
export function plateInText<T extends { plate_norm?: string | null }>(text: string, vehicles: T[]): T | null {
  const t = normPlate(text);
  const hits = vehicles.filter((v) => v.plate_norm && v.plate_norm.length >= 5 && t.includes(v.plate_norm));
  return hits.length === 1 ? hits[0] : null;
}

// ------------------------------------------------------------------ Contatori (§4)

export interface Reading { id?: number; date: string; value: number; origin: string; new_value?: number | null }

/**
 * Le letture su una scala continua: dopo una sostituzione del contatore il nuovo valore riparte,
 * ma il totale percorso prosegue (PM-R7, PM-R9). Ordine: data, poi inserimento.
 */
export function absoluteSeries(readings: Reading[]): { date: string; abs: number; r: Reading }[] {
  let offset = 0;
  const out: { date: string; abs: number; r: Reading }[] = [];
  for (const r of readings) {
    out.push({ date: r.date, abs: r.value + offset, r });
    if (r.origin === 'sostituzione') offset += r.value - Number(r.new_value ?? 0);
  }
  return out;
}

/** Il valore assoluto di una nuova lettura `value` nel giorno `date`, dato lo storico */
export function absoluteOf(readings: Reading[], date: string, value: number): number {
  let offset = 0;
  for (const r of readings) if (r.date <= date && r.origin === 'sostituzione') offset += r.value - Number(r.new_value ?? 0);
  return value + offset;
}

/**
 * PM-R7: una lettura non è minore di una con data precedente né maggiore di una con data successiva, e non è nel futuro.
 * Per la sostituzione `value` è il valore finale del vecchio contatore. Restituisce l'errore o null.
 */
export function readingProblem(readings: Reading[], date: string, value: number, today: string, unit: string): string | null {
  if (date > today) return 'La lettura non può avere una data futura';
  if (!(value >= 0)) return 'Il valore deve essere un numero, zero o più';
  const abs = absoluteOf(readings, date, value);
  const series = absoluteSeries(readings);
  const before = series.filter((x) => x.date <= date);
  const after = series.filter((x) => x.date > date);
  const prev = before.reduce<typeof series[number] | null>((m, x) => (!m || x.abs > m.abs ? x : m), null);
  const next = after.reduce<typeof series[number] | null>((m, x) => (!m || x.abs < m.abs ? x : m), null);
  const shown = (x: { r: Reading; abs: number; date: string }) => `${fmtNum(x.r.origin === 'sostituzione' ? Number(x.r.new_value) : x.r.value)} ${unit} del ${itDate(x.date)}`;
  if (prev && abs < prev.abs) return `La lettura è più bassa di quella di ${shown(prev)} (PM-R7). Se il contatore è stato sostituito usa «Sostituzione del contatore»`;
  if (next && abs > next.abs) return `La lettura è più alta di quella successiva di ${shown(next)} (PM-R7)`;
  return null;
}

/** PM-R8: salto oltre la soglia giornaliera rispetto alla lettura precedente → chiedere conferma */
export function readingJump(readings: Reading[], date: string, value: number, perDay: number): { delta: number; days: number } | null {
  const abs = absoluteOf(readings, date, value);
  const prev = absoluteSeries(readings).filter((x) => x.date <= date).pop();
  if (!prev || !(perDay > 0)) return null;
  const days = Math.max(1, daysBetween(prev.date, date));
  const delta = abs - prev.abs;
  return delta > perDay * days ? { delta, days } : null;
}

/** Valore del contatore assoluto alla fine del giorno `d`, interpolato tra le due letture più vicine */
function absAt(series: { date: string; abs: number }[], d: string, edge: 'start' | 'end'): number | null {
  if (!series.length) return null;
  const t = dayNum(d) + (edge === 'end' ? 1 : 0); // inizio del giorno di partenza, fine del giorno di arrivo
  const pts = series.map((x) => ({ t: dayNum(x.date) + 1, abs: x.abs })); // una lettura vale a fine giornata
  if (t <= pts[0].t) return pts[0].abs;
  if (t >= pts[pts.length - 1].t) return pts[pts.length - 1].abs;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (t <= b.t) return b.t === a.t ? b.abs : a.abs + ((b.abs - a.abs) * (t - a.t)) / (b.t - a.t);
  }
  return pts[pts.length - 1].abs;
}

/** PM-R9: km o ore usati da `from` a `to` compresi, interpolati ai bordi; le sostituzioni non contano come uso */
export function usageInPeriod(readings: Reading[], from: string, to: string): number {
  const s = absoluteSeries(readings).map((x) => ({ date: x.date, abs: x.abs }));
  // Una lettura e la sostituzione dello stesso giorno: vale la più alta (fine giornata)
  const merged: { date: string; abs: number }[] = [];
  for (const x of s) {
    const last = merged[merged.length - 1];
    if (last && last.date === x.date) last.abs = Math.max(last.abs, x.abs);
    else merged.push({ ...x });
  }
  // Le letture valgono a fine giornata: il periodo va dalla fine del giorno prima di `from` alla fine di `to`
  const a = absAt(merged, addDays(from, -1), 'end');
  const b = absAt(merged, to, 'end');
  if (a == null || b == null) return 0;
  return Math.round(Math.max(0, b - a) * 100) / 100;
}

// ------------------------------------------------------------------ Manutenzioni (§5)

export interface PlanItem { interval_units?: number | null; interval_months?: number | null; lead_units?: number | null; lead_days?: number | null }
export interface PlanDue { due_abs: number | null; due_date: string | null; warn_abs: number | null; warn_date: string | null }

/** PM-R10: scade alla prima soglia tra contatore e mesi, contando dalla base (ultimo intervento o lettura iniziale) */
export function planDue(item: PlanItem, base: { date: string; abs: number }): PlanDue {
  const due_abs = item.interval_units ? base.abs + Number(item.interval_units) : null;
  const due_date = item.interval_months ? addMonthsToDate(base.date, Number(item.interval_months)) : null;
  return {
    due_abs,
    due_date,
    warn_abs: due_abs != null ? due_abs - Number(item.lead_units ?? 0) : null,
    warn_date: due_date ? addDays(due_date, -Number(item.lead_days ?? 0)) : null,
  };
}

export type DueState = 'ok' | 'preavviso' | 'scaduto';
export function dueState(d: PlanDue, currentAbs: number | null, today: string): DueState {
  const over = (d.due_abs != null && currentAbs != null && currentAbs >= d.due_abs) || (d.due_date != null && today >= d.due_date);
  if (over) return 'scaduto';
  const warn = (d.warn_abs != null && currentAbs != null && currentAbs >= d.warn_abs) || (d.warn_date != null && today >= d.warn_date);
  return warn ? 'preavviso' : 'ok';
}

/** Stato di una scadenza a data (assicurazione, bollo…): preavviso N giorni prima */
export function dateState(due: string, leadDays: number, today: string): DueState {
  if (today > due) return 'scaduto';
  return today >= addDays(due, -leadDays) ? 'preavviso' : 'ok';
}

// ------------------------------------------------------------------ Competenza (§8.2, PM-R23, PM-R29)

export interface Segment<K> { key: K; start: string; end: string }

/**
 * Divide un importo per giorni di calendario tra i segmenti dati (che stanno dentro dal…al),
 * arrotondando al centesimo; la differenza va sull'ultima quota (PM-R23).
 * I giorni fuori dai segmenti non ricevono nulla: le quote sommano all'importo solo se i segmenti coprono il periodo.
 */
export function splitByDays<K>(amount: number, from: string, to: string, segments: Segment<K>[]): { key: K; days: number; amount: number }[] {
  const total = daysBetween(from, to) + 1;
  if (total <= 0) return [];
  const parts = segments
    .map((s) => {
      const a = Math.max(dayNum(s.start), dayNum(from));
      const b = Math.min(dayNum(s.end), dayNum(to));
      return { key: s.key, days: b >= a ? b - a + 1 : 0 };
    })
    .filter((p) => p.days > 0);
  const covered = parts.reduce((s, p) => s + p.days, 0);
  const coveredAmount = covered === total ? amount : round2((amount * covered) / total);
  let used = 0;
  return parts.map((p, i) => {
    const v = i === parts.length - 1 ? round2(coveredAmount - used) : round2((amount * p.days) / total);
    used = round2(used + v);
    return { ...p, amount: v };
  });
}

/** Trimestri e mesi come segmenti di calendario */
export function quarterSegments(from: string, to: string): Segment<string>[] {
  const out: Segment<string>[] = [];
  let [y, q] = [Number(from.slice(0, 4)), Math.floor((Number(from.slice(5, 7)) - 1) / 3) + 1];
  for (;;) {
    const start = `${y}-${String((q - 1) * 3 + 1).padStart(2, '0')}-01`;
    if (start > to) break;
    const end = addDays(addMonthsToDate(start, 3), -1);
    out.push({ key: `${y}-Q${q}`, start, end });
    q++;
    if (q > 4) { q = 1; y++; }
  }
  return out;
}
export function monthSegments(from: string, to: string): Segment<string>[] {
  const out: Segment<string>[] = [];
  for (let start = `${from.slice(0, 7)}-01`; start <= to; start = addMonthsToDate(start, 1)) out.push({ key: start.slice(0, 7), start, end: addDays(addMonthsToDate(start, 1), -1) });
  return out;
}

/** PM-R23: quote trimestrali di una spesa con competenza dal…al (Esempio D) */
export const quarterShares = (amount: number, from: string, to: string) => splitByDays(amount, from, to, quarterSegments(from, to));
/** PM-R29: quote mensili */
export const monthShares = (amount: number, from: string, to: string) => splitByDays(amount, from, to, monthSegments(from, to));

/**
 * PM-R24: quote per (periodo, sede), con lo storico delle assegnazioni del mezzo.
 * `periods` = trimestri o mesi; `sites` = assegnazioni (dal, al o aperta).
 */
export function sharesBySite(amount: number, from: string, to: string, periods: Segment<string>[], sites: { site_code: string; from_date: string; to_date: string | null }[]) {
  const segs: Segment<{ period: string; site: string }>[] = [];
  for (const p of periods)
    for (const s of sites) {
      const start = s.from_date > p.start ? s.from_date : p.start;
      const end = s.to_date && s.to_date < p.end ? s.to_date : p.end;
      if (start <= end) segs.push({ key: { period: p.key, site: s.site_code }, start, end });
    }
  segs.sort((a, b) => a.start.localeCompare(b.start));
  return splitByDays(amount, from, to, segs).map((x) => ({ period: x.key.period, site: x.key.site, days: x.days, amount: x.amount }));
}

/** Giorni di un intervallo dentro un periodo (per i giorni di fermo) */
export function overlapDays(aFrom: string, aTo: string, from: string, to: string): number {
  const a = Math.max(dayNum(aFrom), dayNum(from));
  const b = Math.min(dayNum(aTo), dayNum(to));
  return b >= a ? b - a + 1 : 0;
}
/** Giorni coperti dall'unione di più intervalli dentro un periodo */
export function unionDays(ranges: { from: string; to: string }[], from: string, to: string): number {
  const days = new Set<number>();
  for (const r of ranges) for (let d = Math.max(dayNum(r.from), dayNum(from)); d <= Math.min(dayNum(r.to), dayNum(to)); d++) days.add(d);
  return days.size;
}

const fmtNum = (v: number) => v.toLocaleString('it-IT', { maximumFractionDigits: 2 });
const itDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
