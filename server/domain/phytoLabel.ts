// Regole pure dell'etichetta: usi autorizzati (coltura, avversità, dose, interventi, carenza, rientro) e dosi scritte a mano.
// L'elenco del Ministero non contiene questi dati: si copiano dall'etichetta, prodotto per prodotto.

export interface LabelUse {
  variety_code: string | null; // null = tutte le colture
  target: string | null; // avversità separate da virgola; null = tutte
  dose_min: number | null;
  dose_max: number | null;
  dose_unit: string | null;
  max_treatments: number | null; // per anno solare, sullo stesso lotto
  min_interval_days: number | null;
  preharvest_days: number | null;
  reentry_hours: number | null;
}

/** Unità di dose → grandezza confrontabile. `per`: m² di superficie, m³ di locale, L di miscela; `of`: ml (liquidi) o g (solidi). */
const UNITS: Record<string, { per: 'm²' | 'm³' | 'L'; of: 'ml' | 'g'; f: number }> = {
  'L/ha': { per: 'm²', of: 'ml', f: 0.1 }, 'ml/ha': { per: 'm²', of: 'ml', f: 0.0001 }, 'ml/m²': { per: 'm²', of: 'ml', f: 1 },
  'kg/ha': { per: 'm²', of: 'g', f: 0.1 }, 'g/ha': { per: 'm²', of: 'g', f: 0.0001 }, 'g/m²': { per: 'm²', of: 'g', f: 1 },
  'ml/m³': { per: 'm³', of: 'ml', f: 1 }, 'g/m³': { per: 'm³', of: 'g', f: 1 },
  'ml/L': { per: 'L', of: 'ml', f: 1 }, 'ml/hl': { per: 'L', of: 'ml', f: 0.01 }, 'L/hl': { per: 'L', of: 'ml', f: 10 },
  'g/L': { per: 'L', of: 'g', f: 1 }, 'g/hl': { per: 'L', of: 'g', f: 0.01 }, 'kg/hl': { per: 'L', of: 'g', f: 10 },
};
export const DOSE_UNITS = ['L/ha', 'kg/ha', 'g/ha', 'ml/hl', 'g/hl', 'ml/L', 'g/L', 'ml/m²', 'g/m²', 'ml/m³', 'g/m³'] as const;
const UNIT_BY_KEY = new Map(Object.keys(UNITS).map((u) => [u.toLowerCase(), u]));

export type Dose = { value: number; unit: string };
const base = (d: Dose) => { const u = UNITS[d.unit]; return u ? { key: `${u.of}/${u.per}`, value: d.value * u.f } : null; };

/** «2 ml/L», «1,5 L/ha», «200 ml/hL» → numero e unità. null se non si capisce. */
export function parseDose(text: string | null | undefined): Dose | null {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*([a-z]+)\s*\/\s*([a-z]+[23²³]?)\s*$/i.exec(text ?? '');
  if (!m) return null;
  const top = m[2].toLowerCase().replace(/^(lt|litri)$/, 'l').replace(/^gr$/, 'g');
  const bottom = m[3].toLowerCase().replace('2', '²').replace('3', '³').replace(/^(lt|litro)$/, 'l').replace(/^mq$/, 'm²').replace(/^mc$/, 'm³');
  const unit = UNIT_BY_KEY.get(`${top}/${bottom}`);
  const value = Number(m[1].replace(',', '.'));
  return unit && value > 0 ? { value, unit } : null;
}

/**
 * Quantità di prodotto da usare, dalla dose e da quanto si tratta (o dai litri di miscela preparati).
 * null se dose, superficie e unità del prodotto non si possono combinare.
 */
export function qtyFromDose(doseText: string, amount: number, amountUnit: string, productUnit: string): number | null {
  const d = parseDose(doseText);
  const u = d && UNITS[d.unit];
  if (!d || !u || !(amount > 0) || u.per !== amountUnit) return null;
  const p = productUnit.trim().toLowerCase().replace(/\.$/, '');
  const k = u.of === 'ml' ? { l: 0.001, lt: 0.001, litri: 0.001, ml: 1 }[p] : { kg: 0.001, g: 1, gr: 1 }[p];
  return k ? Math.round(d.value * u.f * amount * k * 1e4) / 1e4 : null;
}

const words = (s: string) => {
  const list = s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const long = list.filter((w) => w.length > 3).map((w) => w.slice(0, -1)); // senza l'ultima lettera: «afide» = «afidi»
  return long.length ? long : list; // sigle come «TSV»
};
/** L'avversità scritta corrisponde a una di quelle in etichetta? Confronto largo, sulle parole */
export function targetMatches(written: string, label: string | null): boolean {
  if (!label?.trim()) return true;
  const w = new Set(words(written));
  return label.split(/[,;/\n]/).some((t) => { const k = words(t); return k.length > 0 && k.every((x) => w.has(x)); });
}

const it = (v: number) => String(Math.round(v * 1000) / 1000).replace('.', ',');

export interface LabelCheckInput {
  name: string;
  uses: LabelUse[];
  crops: { code: string; name: string }[];
  target: string;
  /** Dosi note di questo trattamento: quella calcolata dalla superficie e quella scritta */
  doses: (Dose | null)[];
  /** Interventi già fatti quest'anno con lo stesso prodotto, lotto per lotto */
  history: { lot: string; count: number; last_days_ago: number | null }[];
}

/**
 * Confronta un prodotto con la sua etichetta. Coltura non autorizzata: blocca (si va avanti con un motivo).
 * Dose, avversità, numero di interventi e intervallo: avvisa. `unknown` se l'etichetta non è stata inserita.
 */
export function checkLabel(p: LabelCheckInput): { blocking: string[]; warnings: string[]; unknown: boolean; preharvest_days: number | null; reentry_hours: number | null } {
  const out = { blocking: [] as string[], warnings: [] as string[], unknown: !p.uses.length, preharvest_days: null as number | null, reentry_hours: null as number | null };
  if (out.unknown) return out;
  const used = new Set<LabelUse>();
  for (const crop of p.crops) {
    const forCrop = p.uses.filter((u) => !u.variety_code || u.variety_code === crop.code);
    if (!forCrop.length) { out.blocking.push(`«${p.name}» non è autorizzato su ${crop.name} secondo l'etichetta inserita`); continue; }
    const exact = forCrop.filter((u) => targetMatches(p.target, u.target));
    if (!exact.length) out.warnings.push(`«${p.name}»: «${p.target}» non è tra le avversità in etichetta per ${crop.name} (${[...new Set(forCrop.map((u) => u.target))].join(', ')})`);
    (exact.length ? exact : forCrop).forEach((u) => used.add(u));
  }
  const uses = [...used];
  const max = (k: 'preharvest_days' | 'reentry_hours') => { const v = uses.map((u) => u[k]).filter((x): x is number => x != null); return v.length ? Math.max(...v) : null; };
  out.preharvest_days = max('preharvest_days');
  out.reentry_hours = max('reentry_hours');
  for (const d of p.doses) {
    const b = d && base(d);
    if (!d || !b) continue;
    const same = uses.filter((u) => u.dose_unit && (u.dose_max != null || u.dose_min != null)).map((u) => ({ u, max: u.dose_max != null ? base({ value: u.dose_max, unit: u.dose_unit! }) : null, min: u.dose_min != null ? base({ value: u.dose_min, unit: u.dose_unit! }) : null })).filter((x) => (x.max ?? x.min)?.key === b.key);
    if (!same.length) continue;
    const top = same.filter((x) => x.max).sort((a, c) => c.max!.value - a.max!.value)[0];
    const low = same.filter((x) => x.min).sort((a, c) => a.min!.value - c.min!.value)[0];
    if (top && same.every((x) => x.max) && b.value > top.max!.value * 1.001) out.warnings.push(`«${p.name}»: dose ${it(d.value)} ${d.unit}, sopra il massimo in etichetta (${it(top.u.dose_max!)} ${top.u.dose_unit})`);
    else if (low && same.every((x) => x.min) && b.value < low.min!.value * 0.999) out.warnings.push(`«${p.name}»: dose ${it(d.value)} ${d.unit}, sotto il minimo in etichetta (${it(low.u.dose_min!)} ${low.u.dose_unit})`);
  }
  const times = uses.map((u) => u.max_treatments).filter((x): x is number => x != null);
  const gaps = uses.map((u) => u.min_interval_days).filter((x): x is number => x != null);
  for (const h of p.history) {
    if (times.length && h.count + 1 > Math.min(...times)) out.warnings.push(`«${p.name}» sul lotto ${h.lot}: è il ${h.count + 1}° intervento dell'anno, l'etichetta ne ammette ${Math.min(...times)}`);
    if (gaps.length && h.last_days_ago != null && h.last_days_ago < Math.max(...gaps)) out.warnings.push(`«${p.name}» sul lotto ${h.lot}: usato ${h.last_days_ago === 0 ? 'lo stesso giorno' : `${h.last_days_ago} giorni prima`}, l'etichetta chiede ${Math.max(...gaps)} giorni di intervallo`);
  }
  return out;
}
