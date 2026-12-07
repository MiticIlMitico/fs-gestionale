// Calcoli dei costi: R20–R24 (docs/specifiche-magazzino.md §5.4)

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
