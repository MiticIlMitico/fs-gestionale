// Regole pure delle modifiche al Quaderno dopo l'incontro con l'agronomo
// (docs/analisi/modifiche-quaderno-agronomo.md, QA-R1–R10). Nessun database: le usano server e interfaccia.

/** §5: motivo del trattamento */
export const TREATMENT_REASONS = { preventivo: 'Preventivo', curativo: 'Curativo' } as const;
export type TreatmentReason = keyof typeof TREATMENT_REASONS;

/** §5: gruppi di avversità di partenza (categorie generali; l'amministratore li modifica) */
export const ADVERSITY_GROUPS = [
  'Insetti fitomizi (succhiatori)', 'Insetti masticatori', 'Acari', 'Funghi', 'Batteri', 'Virus', 'Nematodi', 'Infestanti', 'Lumache', 'Altro',
] as const;

/** §7.1: come si distribuisce la miscela */
export const DISTRIBUTIONS = ['Pompa a spalla', 'Lancia o doccia', 'Barra o atomizzatore', 'Nebulizzatore', 'Impianto di irrigazione', 'Altro'] as const;
/** §7.1: dose strutturata: numero, unità e riferimento */
export const DOSE_UNITS = ['g', 'kg', 'ml', 'L'] as const;
export const DOSE_REFS = { hl: 'per 100 L (hl)', ha: 'per ettaro', m1000: 'per 1.000 m²', pianta: 'per pianta' } as const;
export type DoseRef = keyof typeof DOSE_REFS;

/** QA-R8: trattamenti e attività non si cancellano né si archiviano prima di questi anni (3, da confermare con il consulente) */
export const REGISTER_KEEP_YEARS = 3;
export function canDiscard(date: string, today: string) {
  const limit = `${Number(today.slice(0, 4)) - REGISTER_KEEP_YEARS}${today.slice(4)}`;
  return date < limit;
}
/** «Ultimi 3 anni» per l'export del registro */
export function lastYearsPeriod(today: string, years = REGISTER_KEEP_YEARS) {
  return { from: `${Number(today.slice(0, 4)) - years}${today.slice(4)}`, to: today };
}

/** Avversità come si scrive nel registro: «Insetti fitomizi – afidi» */
export function adversityText(group?: string | null, adversity?: string | null) {
  const g = (group ?? '').trim().replace(/\s*\(.*\)$/, '');
  const a = (adversity ?? '').trim();
  return g && a ? `${g} – ${a}` : g || a;
}

// ------------------------------------------------------------------ Rientro in serra (§3, QA-R1, QA-R2)

const pad = (n: number) => String(n).padStart(2, '0');
/** Data e ora locali in forma ISO breve (AAAA-MM-GGTHH:MM): il rientro si legge sull'orologio della serra */
export function localIso(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
/** Inizio della chiusura: data e ora del trattamento; senza ora, la fine della giornata (e manca l'ora tra i dati) */
export function treatmentStart(date: string, startTime?: string | null) {
  return startTime ? `${date}T${startTime}` : `${date}T23:59`;
}
/** QA-R2: fino a quando la serra resta chiusa */
export function reentryUntil(date: string, startTime: string | null | undefined, hours: number | null | undefined) {
  if (hours == null || !(hours > 0)) return null;
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = startTime ? startTime.split(':').map(Number) : [24, 0];
  return localIso(new Date(y, m - 1, d, hh, mm + Math.round(hours * 60)));
}
/** «08:00 del 18/12»: come si scrive il rientro in un messaggio */
export function reentryLabel(until: string) {
  return `${until.slice(11, 16)} del ${until.slice(8, 10)}/${until.slice(5, 7)}`;
}
/** QA-R1: il rientro scritto non può essere più breve di quello in etichetta senza un motivo */
export function reentryProblem(label: number | null, given: number | null) {
  if (given == null || label == null || given >= label) return null;
  return `Rientro di ${given} ore, ma l'etichetta ne indica ${label}`;
}

// ------------------------------------------------------------------ Dosi e miscela (§7, QA-R6, QA-R7)

const FACTOR: Record<string, [string, number]> = { g: ['mass', 1], kg: ['mass', 1000], ml: ['vol', 1], L: ['vol', 1000], l: ['vol', 1000] };
/** Converte tra g e kg o tra ml e L; null se le unità non sono confrontabili */
export function convert(qty: number, from: string, to: string) {
  const a = FACTOR[from], b = FACTOR[to];
  if (!a || !b || a[0] !== b[0]) return null;
  return (qty * a[1]) / b[1];
}
/** Quantità di prodotto attesa con dose per 100 L e volume della miscela, nell'unità della dose */
export const expectedFromMix = (doseValue: number, mixLitres: number) => (doseValue * mixLitres) / 100;

/** QA-R6: avviso se la quantità scaricata differisce di oltre il 10% da quella attesa */
export function mixCheck(p: { name: string; qty: number | null; unit: string; dose_value?: number | null; dose_unit?: string | null; dose_ref?: string | null }, mixLitres: number | null) {
  if (!mixLitres || p.dose_ref !== 'hl' || !p.dose_value || !p.dose_unit || p.qty == null) return null;
  const expected = expectedFromMix(p.dose_value, mixLitres);
  const used = convert(p.qty, p.unit, p.dose_unit);
  if (used == null) return null;
  if (Math.abs(used - expected) <= expected * 0.1 + 1e-9) return null;
  const it = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',');
  return `«${p.name}»: con ${it(p.dose_value)} ${p.dose_unit}/hl in ${it(mixLitres)} L ne servono ${it(expected)} ${p.dose_unit}, ne hai scaricati ${it(used)} ${p.dose_unit}`;
}

/** Principi attivi di un formulato: separati da «+» come nel catalogo del Ministero */
export const ingredients = (s?: string | null) => String(s ?? '').split('+').map((x) => x.trim().toLowerCase()).filter(Boolean);
/** Concentrazione di ogni principio attivo: «9», «9%», «100 g/L», «9+2» */
export function parseConcentration(s?: string | null): { value: number; unit: '%' | 'g/L' }[] {
  return String(s ?? '').split('+').map((x) => x.trim()).filter(Boolean).map((x) => {
    const n = Number((/[\d.,]+/.exec(x)?.[0] ?? '').replace(',', '.'));
    return { value: n, unit: /g\s*\/\s*l/i.test(x) ? 'g/L' as const : '%' as const };
  }).filter((c) => Number.isFinite(c.value) && c.value > 0);
}
/** QA-R7: dose equivalente tra due formulati dello stesso principio attivo (solo indicazione): dose × conc_A / conc_B */
export function equivalentDose(dose: number, concA: number, concB: number) {
  return concB > 0 ? Math.round(((dose * concA) / concB) * 100) / 100 : null;
}

// ------------------------------------------------------------------ Fertirrigazione (§6)

/** g/L di concime nella soluzione: kg e g sui litri d'acqua (null se mancano i litri o le unità non sono di peso) */
export function fertConcentration(products: { qty: number; unit: string }[], waterLitres?: number | null) {
  if (!waterLitres || !(waterLitres > 0) || !products.length) return null;
  let grams = 0;
  for (const p of products) {
    const g = convert(p.qty, p.unit, 'g');
    if (g == null) return null;
    grams += g;
  }
  return Math.round((grams / waterLitres) * 1000) / 1000;
}

// ------------------------------------------------------------------ Bozza da messaggio (§8.4, QA-R10)

const GROUP_WORDS: [RegExp, string][] = [
  [/afid|aleurod|cocciniglie|tripid|psill|fitomiz|mosca bianca/i, 'Insetti fitomizi (succhiatori)'],
  [/bruc|nottu|larv|masticat|oziorrinc|maggiolin/i, 'Insetti masticatori'],
  [/acar|ragnetto/i, 'Acari'],
  [/oidio|peronospor|botrit|muff|ruggin|fung|alternari|fusari|pythium|ticchiol/i, 'Funghi'],
  [/batter/i, 'Batteri'],
  [/virus/i, 'Virus'],
  [/nematod/i, 'Nematodi'],
  [/infestant|erbacce|diserb/i, 'Infestanti'],
  [/lumac|limacc/i, 'Lumache'],
];
/**
 * Legge un messaggio (es. WhatsApp dell'agronomo) e ne estrae quello che riconosce. Nessun servizio esterno:
 * regole semplici, poi una persona controlla tutto nel modulo. Quello che non si riconosce resta vuoto.
 */
export function parseTreatmentMessage(text: string, today: string) {
  const t = text.replace(/\s+/g, ' ').trim();
  const out: { date?: string; start_time?: string; areas: string[]; reason?: TreatmentReason; adversity_group?: string; adversity?: string; mix_volume_l?: number; doses: { name: string; value: number; unit: string; ref: DoseRef | null }[]; advisor?: string } = { areas: [], doses: [] };
  const dm = /(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?/.exec(t);
  if (dm) {
    const y = dm[3] ? (dm[3].length === 2 ? `20${dm[3]}` : dm[3]) : today.slice(0, 4);
    out.date = `${y}-${pad(Number(dm[2]))}-${pad(Number(dm[1]))}`;
  } else if (/\boggi\b/i.test(t)) out.date = today;
  else if (/\bieri\b/i.test(t)) { const d = new Date(`${today}T12:00:00`); d.setDate(d.getDate() - 1); out.date = localIso(d).slice(0, 10); }
  const tm = /(?:ore|alle)\s*(\d{1,2})[:.](\d{2})/i.exec(t) ?? /\b(\d{1,2}):(\d{2})\b/.exec(t);
  if (tm) out.start_time = `${pad(Number(tm[1]))}:${tm[2]}`;
  for (const m of t.matchAll(/\b(?:serra|serre)\s+((?:\d+[\s,e]*)+)/gi)) for (const n of m[1].match(/\d+/g) ?? []) out.areas.push(`S${Number(n)}`);
  for (const m of t.matchAll(/\b([ST])\s?(\d{1,2})\b/g)) out.areas.push(`${m[1]}${Number(m[2])}`);
  out.areas = [...new Set(out.areas)];
  if (/preventiv/i.test(t)) out.reason = 'preventivo';
  else if (/curativ|in corso|attacco|infestazione/i.test(t)) out.reason = 'curativo';
  const g = GROUP_WORDS.find(([re]) => re.test(t));
  if (g) {
    out.adversity_group = g[1];
    out.adversity = (new RegExp(`\\b(\\w*(?:${g[0].source})\\w*)`, 'i').exec(t)?.[1] ?? '').toLowerCase() || undefined;
  }
  const mix = /(?<!per\s*)(?<![\d.,])(\d+(?:[.,]\d+)?)\s*(?:l|litri)\b(?!\s*\/)/i.exec(t);
  if (mix) out.mix_volume_l = Number(mix[1].replace(',', '.'));
  for (const m of t.matchAll(/([A-Za-zÀ-ÿ][\w\s'-]{1,40}?)\s+(\d+(?:[.,]\d+)?)\s*(g|gr|kg|ml|cc|l)\s*(?:\/\s*|per\s+)?(hl|100\s*l|ettaro|ha|pianta)?/gi)) {
    const unit = { gr: 'g', cc: 'ml', l: 'L' }[m[3].toLowerCase()] ?? m[3].toLowerCase();
    const r = (m[4] ?? '').toLowerCase().replace(/\s/g, '');
    const ref: DoseRef | null = r === 'hl' || r === '100l' ? 'hl' : r === 'ettaro' || r === 'ha' ? 'ha' : r === 'pianta' ? 'pianta' : null;
    if (!ref && /^(serra|serre|ore|alle)$/i.test(m[1].trim())) continue;
    out.doses.push({ name: m[1].trim().split(' ').slice(-3).join(' '), value: Number(m[2].replace(',', '.')), unit, ref });
  }
  const adv = /(?:[Dd]ott\.?|[Dd]ott\.ssa|[Aa]gronom[oa]|[Cc]onsigliat[oa] da|[Ii]ndicat[oa] da)\s+([A-ZÀ-Ý][\wà-ÿ'.]+(?:\s+[A-ZÀ-Ý][\wà-ÿ']+)?)/.exec(t);
  if (adv) out.advisor = adv[1].trim();
  return out;
}

/** Testo del trattamento da mandare nella chat del gruppo, con il rientro in serra (§3.2) */
export function treatmentShareText(t: {
  date: string; start_time?: string | null; site_code: string; areas: { code: string }[]; products: { description: string; active_ingredient?: string | null; dose?: string | null; qty?: number | null; unit?: string }[];
  reason?: string | null; adversity_label?: string | null; target?: string | null; reentry_until?: string | null; operator?: string | null; advisor?: string | null;
}) {
  const day = (d: string) => d.split('-').reverse().join('/');
  return [
    `*Trattamento* · ${day(t.date)}${t.start_time ? ` ore ${t.start_time}` : ''}`,
    `Dove: ${t.site_code}${t.areas.length ? ` ${t.areas.map((a) => a.code).join(', ')}` : ''}`,
    ...t.products.map((p) => `${p.description}${p.active_ingredient ? ` (${p.active_ingredient})` : ''}${p.dose ? ` · ${p.dose}` : ''}`),
    [t.reason && TREATMENT_REASONS[t.reason as TreatmentReason], t.adversity_label || t.target].filter(Boolean).join(' · '),
    t.reentry_until && `⚠️ Rientro in serra dalle ${reentryLabel(t.reentry_until)}`,
    t.operator && `Fatto da: ${t.operator}`, t.advisor && `Indicato da: ${t.advisor}`,
  ].filter(Boolean).join('\n');
}
