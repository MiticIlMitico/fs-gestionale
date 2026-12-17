// Regole pure dell'anagrafica clienti (docs/specifiche/specifiche-clienti.md §2, §5.3, §6.2)

/** §5.3: nome normalizzato per il confronto (minuscole, niente punteggiatura, forme societarie uniformate) */
export function normName(s?: string | null): string {
  let t = ` ${String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')} `;
  // Forme societarie: s.r.l. / srl / s r l → srl, e lo stesso per snc, sas, spa, ss
  for (const f of ['srl', 'snc', 'sas', 'spa', 'ss']) {
    const letters = f.split('').join('[\\s.]*');
    t = t.replace(new RegExp(`(^|[^a-z0-9])${letters}\\.?(?=[^a-z0-9]|$)`, 'g'), `$1${f}`);
  }
  return t.replace(/[^a-z0-9]+/g, ' ').trim();
}

export const normVat = (v?: string | null) => (v ?? '').toUpperCase().replace(/[\s.-]/g, '') || null;

/** CL-R3: partita IVA italiana, 11 cifre con cifra di controllo (algoritmo di Luhn modificato) */
export function vatCheckIT(vat: string): boolean {
  const v = vat.replace(/^IT/, '');
  if (!/^\d{11}$/.test(v)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    let d = Number(v[i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return (10 - (sum % 10)) % 10 === Number(v[10]);
}

/** Codice fiscale: 16 caratteri (persona) o 11 cifre (società). Solo la forma, non il carattere di controllo */
export const taxCodeOk = (c: string) => /^[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]\d{3}[A-Z]$/.test(c) || /^\d{11}$/.test(c);
export const emailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
export const sdiOk = (c: string) => /^[A-Z0-9]{7}$/.test(c);
export const NOTE_MAX = 2000;

// ------------------------------------------------------------------ Colori (§6.2)

/** I 10 colori pronti delle voci di legenda */
export const LEGEND_COLORS = ['#f2c94c', '#d64545', '#9aa0a6', '#3f8a55', '#3a6fb5', '#9b6bc0', '#e07b39', '#2d9cdb', '#8a5a3c', '#1f2933'];
export const HEX_RE = /^#[0-9a-f]{6}$/i;

const lin = (c: number) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (hex: string) => { const [r, g, b] = rgb(hex).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };

/** Testo nero o bianco sopra il colore, quello con più contrasto */
export function textOn(hex: string): '#000000' | '#ffffff' {
  const L = luminance(hex);
  return (L + 0.05) / 0.05 >= 1.05 / (L + 0.05) ? '#000000' : '#ffffff';
}

/** Distanza percettiva (OKLab × 100) tra due colori */
export function colorDistance(a: string, b: string): number {
  const ok = (hex: string) => {
    const [r, g, bl] = rgb(hex).map(lin);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * bl);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * bl);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * bl);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  };
  const [x, y] = [ok(a), ok(b)];
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}
/** Sotto questa distanza due voci della stessa legenda si confondono: si avvisa senza bloccare */
export const COLOR_TOO_CLOSE = 12;

/** «DDT 214» e non «DDT DDT 214» quando il numero del documento contiene già il tipo */
export const docName = (type: string, number: string) => (String(number).toLowerCase().startsWith(type.toLowerCase()) ? String(number) : `${type} ${number}`);
