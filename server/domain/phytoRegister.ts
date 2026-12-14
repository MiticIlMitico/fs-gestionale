// Quaderno di campagna: regole pure (elenco del Ministero, stato dei prodotti, dose per superficie, dati mancanti).
// I dati richiesti sono quelli dell'allegato del Reg. (UE) 2023/564. Qui si segnalano, non si impongono:
// l'obbligatorietà va decisa dopo la conferma del consulente.

export const CATALOG_STATES = ['ammesso', 'scaduto', 'revocato', 'sospeso'] as const;
export type CatalogState = (typeof CATALOG_STATES)[number];

export interface CatalogRow {
  registration_no: string;
  name: string;
  holder: string | null;
  category: string | null;
  formulation: string | null;
  active_substances: string | null;
  content: string | null;
  parallel_import: number;
  status: string;
  registered_on: string | null;
  expires_on: string | null;
  revoked_on: string | null;
  revoke_reason: string | null;
}

/** Il Ministero scrive i numeri a 6 cifre («012345»); in azienda spesso si scrivono senza gli zeri davanti */
export function normRegistration(v: unknown): string | null {
  const s = String(v ?? '').trim().replace(/^(n\.?|reg\.?)\s*/i, '').replace(/[.\s]/g, '');
  return /^\d{1,6}$/.test(s) ? s.padStart(6, '0') : null;
}

/** L'elenco del Ministero chiama le sostanze quasi sempre in inglese: nomi italiani più comuni → testo da cercare */
const SUBSTANCE_IT: Record<string, string> = {
  RAME: 'COPPER', OSSICLORURO: 'OXYCHLORIDE', IDROSSIDO: 'HYDROXIDE', SOLFATO: 'SULFATE', ZOLFO: 'SULPHUR', OLIO: 'OIL', MINERALE: 'PARAFFIN', BIANCO: 'PARAFFIN',
  PIRETRO: 'PYRETHRIN', PIRETRINE: 'PYRETHRIN', PIRETRINA: 'PYRETHRIN', NEEM: 'AZADIRACHTIN', AZADIRACTINA: 'AZADIRACHTIN', ACIDO: 'ACID', GIBBERELLICO: 'GIBBERELLIC', PELARGONICO: 'PELARGONIC',
  FERRICO: 'FERRIC', FERRO: 'FERRIC', FOSFATO: 'PHOSPHATE', FOSFONATO: 'PHOSPHONATE', POTASSIO: 'POTASSIUM', BICARBONATO: 'HYDROGEN CARBONATE', CAOLINO: 'KAOLIN', ARANCIO: 'ORANGE',
  GLIFOSATE: 'GLYPHOSATE', GLIFOSATO: 'GLYPHOSATE', ABAMECTINA: 'ABAMECTIN', DELTAMETRINA: 'DELTAMETHRIN', CIPERMETRINA: 'CYPERMETHRIN', CIALOTRINA: 'CYHALOTHRIN',
};
/** Testi da cercare per una parola: quella scritta e, se la si conosce, la sua versione inglese */
export const searchTerms = (word: string): string[] => {
  const w = word.toUpperCase();
  return SUBSTANCE_IT[w] ? [w, SUBSTANCE_IT[w]] : [w];
};

/** Legge un CSV con «;», virgolette e a capo dentro i campi */
export function parseCsv(text: string, sep = ';'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let quoted = false;
  const t = text.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) {
      if (c !== '"') cur += c;
      else if (t[i + 1] === '"') (cur += '"', i++);
      else quoted = false;
    } else if (c === '"' && cur === '') quoted = true;
    else if (c === sep) (row.push(cur), (cur = ''));
    else if (c === '\n') (row.push(cur.replace(/\r$/, '')), rows.push(row), (row = []), (cur = ''));
    else cur += c;
  }
  if (cur || row.length) (row.push(cur.replace(/\r$/, '')), rows.push(row));
  return rows.filter((r) => r.length > 1 || r[0]);
}

const isoDate = (v: string) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v.trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};
/** Nell'elenco alcuni nomi hanno gli accenti codificati due volte («COÃ–PERATIEF»): li si rimette a posto */
const fixText = (v: string) => {
  const s = v.trim();
  if (!s || s === '-') return null;
  if (!/Ã[\u0080-¿]/.test(s)) return s;
  const r = Buffer.from(s, 'latin1').toString('utf8');
  return r.includes('�') ? s : r;
};

const REQUIRED_HEADERS = ['num_registrazione', 'denominazione_prodotto', 'stato_amministrativo', 'data_scadenza_autorizzazione', 'sostanze_attive'];

/** Elenco «Fitosanitari» del Ministero della Salute → righe del catalogo. Errore leggibile se il file non è quello. */
export function parseMinistryCsv(text: string): { rows: CatalogRow[] } | { error: string } {
  const all = parseCsv(text);
  const head = (all.shift() ?? []).map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  const missing = REQUIRED_HEADERS.filter((h) => !head.includes(h));
  if (missing.length) return { error: 'Questo non sembra l\'elenco «Fitosanitari» del Ministero della Salute in formato CSV' };
  const col = (n: string) => head.indexOf(n);
  const idx = {
    reg: col('num_registrazione'), name: col('denominazione_prodotto'), holder: col('ragione_sociale'), cat: col('attivita'),
    form: col('descrizione_formulazione'), act: col('sostanze_attive'), cont: col('contenuto_per_100g_di_prodotto'), par: col('importazione_parallela'),
    status: col('stato_amministrativo'), from: col('data_registrazione'), to: col('data_scadenza_autorizzazione'), rev: col('data_decorrenza_revoca'), why: col('motivo_della_revoca'),
  };
  const rows = new Map<string, CatalogRow>();
  for (const r of all) {
    const g = (i: number) => (i >= 0 ? r[i] ?? '' : '');
    const reg = normRegistration(g(idx.reg));
    const name = fixText(g(idx.name));
    if (!reg || !name) continue;
    rows.set(reg, {
      registration_no: reg, name, holder: fixText(g(idx.holder)), category: fixText(g(idx.cat)), formulation: fixText(g(idx.form)),
      active_substances: fixText(g(idx.act))?.split('|').map((x) => x.trim()).join(' + ') ?? null,
      content: fixText(g(idx.cont))?.split('|').map((x) => x.trim()).join(' + ') ?? null,
      parallel_import: /^s/i.test(g(idx.par).trim()) ? 1 : 0, status: fixText(g(idx.status)) ?? 'Autorizzato',
      registered_on: isoDate(g(idx.from)), expires_on: isoDate(g(idx.to)), revoked_on: isoDate(g(idx.rev)), revoke_reason: fixText(g(idx.why)),
    });
  }
  return { rows: [...rows.values()] };
}

/**
 * Stato di un prodotto a una certa data. Per un trattamento registrato in ritardo conta il giorno del trattamento:
 * un prodotto revocato o scaduto dopo, quel giorno era ancora ammesso.
 */
export function catalogState(p: Pick<CatalogRow, 'status' | 'expires_on' | 'revoked_on'>, at: string, today = at): CatalogState {
  const past = at < today;
  const revoked = /^revocat/i.test(p.status);
  if (p.revoked_on ? p.revoked_on <= at : revoked) return 'revocato';
  if (p.expires_on && p.expires_on < at) return 'scaduto';
  if (revoked && !past) return 'revocato';
  if (/^scadut/i.test(p.status) && !(past && p.expires_on)) return 'scaduto';
  if (/^sospes/i.test(p.status)) return 'sospeso';
  return 'ammesso';
}

// ------------------------------------------------------------------ Dati del registro

/** Unità per quanto si è trattato: superficie, volume del locale (nebulizzazioni) o litri di miscela */
export const TREATED_UNITS = ['m²', 'm³', 'L'] as const;
/** Per le sementi: peso o numero di semi */
export const SEED_UNITS = ['kg', 'semi'] as const;
export const SUBJECTS = { piante: 'Piante in coltivazione', pronte: 'Piante pronte per la vendita', sementi: 'Sementi' } as const;
export type Subject = keyof typeof SUBJECTS;

/** Dose per ettaro (o per m³), calcolata da quantità usata e superficie. null se le unità non lo permettono. */
export function doseRate(qty: number, unit: string, amount: number | null, amountUnit: string | null): { value: number; unit: string } | null {
  if (!amount || amount <= 0 || !(qty > 0)) return null;
  const u = unit.trim().toLowerCase().replace(/\.$/, '');
  const f: Record<string, [number, 'L' | 'kg']> = { l: [1, 'L'], lt: [1, 'L'], litri: [1, 'L'], ml: [0.001, 'L'], kg: [1, 'kg'], g: [0.001, 'kg'], gr: [0.001, 'kg'] };
  const k = f[u];
  if (!k) return null;
  const base = qty * k[0];
  if (amountUnit === 'm²') return { value: Math.round((base / amount) * 1e4 * 1000) / 1000, unit: `${k[1]}/ha` };
  if (amountUnit === 'm³') return { value: Math.round((base / amount) * 1000 * 1000) / 1000, unit: k[1] === 'L' ? 'ml/m³' : 'g/m³' };
  return null;
}

/** La stessa dose per m²: per le serre permanenti il registro europeo usa i m², non gli ettari */
export const ratePerSqm = (r: { value: number; unit: string } | null) =>
  r && r.unit.endsWith('/ha') ? { value: Math.round(r.value * 100) / 1000, unit: r.unit.startsWith('L') ? 'ml/m²' : 'g/m²' } : null;

/** Giorni entro cui un trattamento va scritto nel registro */
export const REGISTER_DAYS = 30;
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / 864e5);

/** Codici EPPO controllati uno per uno su gd.eppo.int: si propongono, l'utente conferma */
const KNOWN_EPPO: Record<string, string> = {
  'ficus benjamina': 'FIUBE', 'ficus elastica': 'FIUEL', 'olea europaea': 'OLVEU', 'laurus nobilis': 'LURNO', 'rosmarinus officinalis': 'RMSOF', 'salvia rosmarinus': 'RMSOF',
  'lavandula angustifolia': 'LAVAN', 'citrus limon': 'CIDLI', 'bougainvillea glabra': 'BOUGL', 'trachelospermum jasminoides': 'TCHJA', 'hedera helix': 'HEEHE',
  'myrtus communis': 'MYVCO', 'salvia officinalis': 'SALOF',
};
export const suggestEppo = (botanical: string): string | null => KNOWN_EPPO[botanical.trim().toLowerCase().split(/\s+/).slice(0, 2).join(' ')] ?? null;

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Codice EPPO della coltura: 5 o 6 lettere maiuscole o cifre (es. quelli delle specie ne hanno 5) */
export const EPPO_RE = /^[0-9A-Z]{5,6}$/;

/** Dati richiesti dal registro europeo che a questo trattamento mancano. Ora e fase BBCH servono solo in certi casi: non si contano. */
export function missingRegisterData(t: {
  treated_amount: number | null; treated_unit: string | null;
  products: { registration_no?: string | null }[];
  lots: { eppo_code?: string | null }[];
  areas: { sqm?: number | null }[];
  operator_license?: string | null;
  subject?: string;
}): string[] {
  const out: string[] = [];
  if (t.products.some((p) => !normRegistration(p.registration_no))) out.push('n. di registrazione');
  if (t.subject === 'sementi') { if (t.treated_amount == null) out.push('quantità di semi'); }
  else if (t.treated_amount == null || t.treated_unit === 'L') out.push('superficie trattata');
  else if (t.treated_unit === 'm²' && t.areas.length > 1 && t.areas.some((a) => a.sqm == null)) out.push('superficie per serra');
  if (t.lots.some((l) => !l.eppo_code)) out.push('codice EPPO');
  if (!t.operator_license) out.push('patentino');
  return out;
}
