// Calcoli dei costi: R20–R24 (docs/specifiche/specifiche-magazzino.md §5.4)

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Costo unitario = costo accumulato ÷ giacenza (R20) */
export const unitCost = (cost: number, stock: number) => (stock > 0 ? cost / stock : 0);

/**
 * Costo che esce da un lotto quando si prelevano `qty` pezzi su `stock`.
 * Se si preleva tutto, esce l'intero costo (niente residui di arrotondamento).
 */
export function costOut(cost: number, stock: number, qty: number): number {
  if (qty >= stock) return round2(cost);
  return round2(unitCost(cost, stock) * qty);
}

export function quarterRange(quarter: string): { start: string; end: string; days: number } {
  const m = /^(\d{4})-Q([1-4])$/.exec(quarter);
  if (!m) throw new Error(`Trimestre non valido: ${quarter} (formato AAAA-Qn)`);
  const y = Number(m[1]);
  const q = Number(m[2]);
  const start = new Date(Date.UTC(y, (q - 1) * 3, 1));
  const end = new Date(Date.UTC(y, q * 3, 0));
  const days = Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
  return { start: iso(start), end: iso(end), days };
}

export function quarterOf(date: string): string {
  const [y, mo] = date.split('-').map(Number);
  return `${y}-Q${Math.floor((mo - 1) / 3) + 1}`;
}

// ---- Mesi di competenza (Fase 3: i costi indiretti si ragionano mese per mese)

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONTHS_IT = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
/** "2026-11" → "nov 2026" */
export const monthLabelIt = (ym: string) => `${MONTHS_IT[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
/** "2026-03".."2026-04" → "mar–apr 2026"; stesso mese → "mar 2026" */
export function periodLabelIt(from: string, to: string) {
  if (from === to) return monthLabelIt(from);
  if (from.slice(0, 4) === to.slice(0, 4)) return `${MONTHS_IT[Number(from.slice(5, 7)) - 1]}–${monthLabelIt(to)}`;
  return `${monthLabelIt(from)} – ${monthLabelIt(to)}`;
}

export function monthRange(ym: string): { start: string; end: string; days: number } {
  if (!MONTH_RE.test(ym)) throw new Error(`Mese non valido: ${ym} (formato AAAA-MM)`);
  const [y, m] = ym.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1));
  const end = new Date(Date.UTC(y, m, 0));
  return { start: iso(start), end: iso(end), days: end.getUTCDate() };
}

/** Periodo generico per i calcoli: mese (AAAA-MM) o, per compatibilità, trimestre (AAAA-Qn) */
export const periodRange = (p: string) => (MONTH_RE.test(p) ? monthRange(p) : quarterRange(p));

export const addMonths = (ym: string, k: number) => {
  const [y, m] = ym.split('-').map(Number);
  const t = y * 12 + (m - 1) + k;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};

/** Mesi da `from` a `to` compresi */
export function monthsBetween(from: string, to: string): string[] {
  if (!MONTH_RE.test(from) || !MONTH_RE.test(to)) throw new Error('Mese non valido (formato AAAA-MM)');
  const out: string[] = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}

/** Il trimestre "2026-Q2" come periodo di 3 mesi: 2026-04 … 2026-06 */
export function quarterMonths(quarter: string): { from: string; to: string } {
  const { start, end } = quarterRange(quarter);
  return { from: start.slice(0, 7), to: end.slice(0, 7) };
}

export const monthOf = (date: string) => date.slice(0, 7);

/**
 * Una spesa su più mesi si divide in parti uguali sui mesi (al centesimo; il primo mese assorbe il resto).
 * Il segno non cambia le parti: lo storno di una spesa annulla esattamente ogni mese.
 */
export function spreadOverMonths(amount: number, from: string, to: string): { month: string; amount: number }[] {
  const months = monthsBetween(from, to);
  const parts = allocate(Math.abs(amount), months.map(() => 1));
  const sign = amount < 0 ? -1 : 1;
  return months.map((month, i) => ({ month, amount: sign * parts[i] }));
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const dayNum = (s: string) => Math.round(Date.parse(s + 'T00:00:00Z') / 86400000);

/**
 * Pezzi-giorno di un lotto in un periodo (R24): somma, giorno per giorno,
 * della giacenza a fine giornata. events = movimenti (data, ±qty) del lotto in quella sede.
 */
export function pieceDays(events: { date: string; qty: number }[], start: string, end: string): number {
  const s = dayNum(start);
  const e = dayNum(end);
  let stock = 0;
  const byDay = new Map<number, number>();
  for (const ev of events) {
    const d = dayNum(ev.date.slice(0, 10));
    if (d < s) stock += ev.qty;
    else if (d <= e) byDay.set(d, (byDay.get(d) ?? 0) + ev.qty);
  }
  let total = 0;
  for (let d = s; d <= e; d++) {
    stock += byDay.get(d) ?? 0;
    if (stock > 0) total += stock;
  }
  return total;
}

/**
 * Ripartisce `total` in proporzione ai pesi, arrotondando ai centesimi;
 * l'ultimo assorbe il resto così la somma torna esatta.
 */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return weights.map(() => 0);
  const out = weights.map((w) => round2((total * w) / sum));
  const diff = round2(total - out.reduce((a, b) => a + b, 0));
  if (diff !== 0) {
    let iMax = 0;
    weights.forEach((w, i) => (w > weights[iMax] ? (iMax = i) : null));
    out[iMax] = round2(out[iMax] + diff);
  }
  return out;
}

/**
 * Metri quadri-giorno occupati da ogni lotto (criterio alternativo di R24, "per metro quadro").
 * Ogni giorno la superficie di un'area si divide tra i lotti presenti a fine giornata,
 * in proporzione ai loro pezzi; il peso del lotto è la somma su aree e giorni.
 * events: movimenti dei lotti con l'area (i settori vanno già ricondotti all'area).
 */
export function sqmDays(
  events: { date: string; lot_id: number; area_id: number; qty: number }[],
  sqm: Map<number, number>,
  start: string,
  end: string,
): Map<number, number> {
  const s = dayNum(start);
  const e = dayNum(end);
  const stock = new Map<string, number>(); // `${area}:${lot}` -> pezzi
  const byDay = new Map<number, typeof events>();
  const k = (a: number, l: number) => `${a}:${l}`;
  for (const ev of events) {
    const d = dayNum(ev.date.slice(0, 10));
    if (d < s) stock.set(k(ev.area_id, ev.lot_id), (stock.get(k(ev.area_id, ev.lot_id)) ?? 0) + ev.qty);
    else if (d <= e) byDay.set(d, [...(byDay.get(d) ?? []), ev]);
  }
  const out = new Map<number, number>();
  for (let d = s; d <= e; d++) {
    for (const ev of byDay.get(d) ?? []) stock.set(k(ev.area_id, ev.lot_id), (stock.get(k(ev.area_id, ev.lot_id)) ?? 0) + ev.qty);
    const areaTot = new Map<number, number>();
    for (const [key, q] of stock) if (q > 0) { const a = Number(key.split(':')[0]); areaTot.set(a, (areaTot.get(a) ?? 0) + q); }
    for (const [key, q] of stock) {
      if (q <= 0) continue;
      const [a, l] = key.split(':').map(Number);
      const share = ((sqm.get(a) ?? 0) * q) / (areaTot.get(a) ?? 1);
      out.set(l, (out.get(l) ?? 0) + share);
    }
  }
  return out;
}
