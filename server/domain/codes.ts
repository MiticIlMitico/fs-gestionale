// Regole sui codici: R1–R8 (docs/specifiche/specifiche-magazzino.md §2, §3, §8.4)

export const LOT_CODE_RE = /^IT-\d{3}-\d{4}-\d{3,4}(-[A-HJ-NP-Z1-9]+)?$/; // R1
export const ARTICLE_CODE_RE = /^[VC]\d{2}(V\d)?-[A-Z]{6}(-[A-Z]{2})?$/; // R8
export const VARIETY_CODE_RE = /^[A-Z]{6}$/;
export const SITE_CODE_RE = /^IT-\d{3}$/;

/** 24 lettere: senza I e O (R4) */
export const SUFFIX_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export const SUFFIX_DIGITS = '123456789';

export interface ParsedLotCode {
  site: string; // IT-001
  yymm: string; // 2607
  seq: string; // 034
  root: string; // 2607-034 (senza sede)
  suffix: string; // A1
}

export function parseLotCode(code: string): ParsedLotCode {
  if (!LOT_CODE_RE.test(code)) throw new Error(`Codice lotto non valido: ${code}`);
  const parts = code.split('-');
  return {
    site: `${parts[0]}-${parts[1]}`,
    yymm: parts[2],
    seq: parts[3],
    root: `${parts[2]}-${parts[3]}`,
    suffix: parts[4] ?? '',
  };
}

/** Codice radice: IT-SSS-AAMM-NNN. NNN su 3 cifre, 4 oltre 999 (§2). */
export function rootLotCode(site: string, date: string, seq: number): string {
  if (!SITE_CODE_RE.test(site)) throw new Error(`Sede non valida: ${site}`);
  if (seq < 1 || seq > 9999) throw new Error('Progressivo fuori intervallo');
  return `${site}-${yymmOf(date)}-${String(seq).padStart(3, '0')}`;
}

/** AAMM dalla data ISO (YYYY-MM-DD) */
export function yymmOf(date: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(date);
  if (!m) throw new Error(`Data non valida: ${date}`);
  return m[1].slice(2) + m[2];
}

/**
 * Carattere del figlio n-esimo (0-based) di un padre con il suffisso dato (R4).
 * Le generazioni alternano: suffisso di lunghezza pari → lettera, dispari → numero.
 */
export function childSuffixChar(parentSuffix: string, childIndex: number): string {
  const useLetter = parentSuffix.length % 2 === 0;
  const alphabet = useLetter ? SUFFIX_LETTERS : SUFFIX_DIGITS;
  if (childIndex < 0 || childIndex >= alphabet.length) {
    throw new Error(
      `Troppi lotti figli dallo stesso padre: massimo ${alphabet.length} per una generazione ${useLetter ? 'a lettera' : 'a numero'}`,
    );
  }
  return alphabet[childIndex];
}

/** Codice del figlio derivato (rinvaso o trasferimento tra sedi): R4, R5. */
export function childLotCode(parentCode: string, childIndex: number, childSite?: string): string {
  const p = parseLotCode(parentCode);
  const site = childSite ?? p.site;
  return `${site}-${p.root}-${p.suffix}${childSuffixChar(p.suffix, childIndex)}`;
}

/** Generazione di un lotto: 0 = radice, 1 = primo rinvaso... */
export const generationOf = (code: string) => parseLotCode(code).suffix.length;

/** Codice senza prefisso sede, per brevità (es. 2607-034-A). */
export const shortLotCode = (code: string) => code.replace(/^IT-\d{3}-/, '');

// ---------- Articoli ----------

/** Diametro nel codice: interi su 2 cifre, decimali con V al posto della virgola (§3.2) */
export function diameterCode(diameter: number): string {
  if (!(diameter > 0 && diameter < 100)) throw new Error('Diametro non valido (0–99 cm)');
  const int = Math.floor(diameter);
  const dec = Math.round((diameter - int) * 10);
  if (dec === 10) return diameterCode(int + 1);
  if (Math.abs(diameter * 10 - Math.round(diameter * 10)) > 1e-9) throw new Error('Il diametro ammette al massimo un decimale');
  return String(int).padStart(2, '0') + (dec ? `V${dec}` : '');
}

export function articleCode(container: 'V' | 'C', diameter: number, variety: string, formSuffix?: string | null): string {
  const code = `${container}${diameterCode(diameter)}-${variety}${formSuffix ? `-${formSuffix}` : ''}`;
  if (!ARTICLE_CODE_RE.test(code)) throw new Error(`Codice articolo non valido: ${code}`);
  return code;
}

export const containerLabel = (c: string) => (c === 'C' ? 'ciotola' : 'vaso');

export function formatDiameter(d: number): string {
  return String(d).replace('.', ',');
}

/** Descrizione proposta: "Ficus benjamina vaso ø14" */
export function articleDescription(varietyName: string, container: 'V' | 'C', diameter: number, formLabel?: string | null) {
  return `${varietyName} ${containerLabel(container)} ø${formatDiameter(diameter)}${formLabel ? ` ${formLabel}` : ''}`;
}

/** Codice varietà proposto: 3 lettere del genere + 3 della specie (§3.1) */
export function suggestVarietyCode(botanicalName: string): string {
  const words = botanicalName
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z ]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => !/^(x|var|subsp|spp|sp)$/i.test(w));
  const g = (words[0] ?? '').toUpperCase().padEnd(3, 'X').slice(0, 3);
  const s = (words[1] ?? '').toUpperCase().padEnd(3, 'X').slice(0, 3);
  return g + s;
}

/** Ordinamento naturale delle aree: S2 prima di S10 (§4.3) */
export function naturalCompare(a: string, b: string) {
  return a.localeCompare(b, 'it', { numeric: true, sensitivity: 'base' });
}
