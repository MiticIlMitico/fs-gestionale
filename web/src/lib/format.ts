// useGrouping 'always': il punto anche sulle migliaia a 4 cifre (3.000, non 3000)
const nf = new Intl.NumberFormat('it-IT', { useGrouping: 'always' } as any);
const ef = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', useGrouping: 'always' } as any);
const ef3 = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 3, useGrouping: 'always' } as any);

export const n = (v: number | null | undefined) => (v == null ? '–' : nf.format(v));
/** Numero con il nome al singolare o al plurale: «1 lotto», «3 lotti», «1.200 piante» */
export const plural = (v: number, one: string, many: string) => `${n(v)} ${v === 1 ? one : many}`;
/** Riepilogo di una serra o di una sede: «3 lotti · 590 piante» (MAG-1) */
export const lotsPlants = (lots: number, plants: number) => `${plural(lots, 'lotto', 'lotti')} · ${plural(plants, 'pianta', 'piante')}`;
export const eur = (v: number | null | undefined) => (v == null ? '–' : ef.format(v));
export const eur3 = (v: number | null | undefined) => (v == null ? '–' : ef3.format(v));

export function date(d?: string | null) {
  if (!d) return '–';
  const [y, m, dd] = d.slice(0, 10).split('-');
  return `${dd}/${m}/${y}`;
}
export function dateTime(d?: string | null) {
  if (!d) return '–';
  const x = new Date(d);
  return x.toLocaleString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
export const monthYear = (d?: string | null) => (d ? `${d.slice(5, 7)}/${d.slice(0, 4)}` : '–');
const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
/** "2027-03" → "mar 2027" */
export const monthLabel = (ym?: string | null) => (ym && /^\d{4}-\d{2}/.test(ym) ? `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}` : '–');
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const shortCode = (code: string) => code.replace(/^IT-\d{3}-/, '');
export const sitePrefix = (code: string) => /^IT-\d{3}/.exec(code)?.[0] ?? '';

export const ORIGIN_LABEL: Record<string, string> = {
  acquisto: 'Acquisto', talea: 'Talea propria', rinvaso: 'Rinvaso', unione: 'Unione', trasferimento: 'Trasferimento tra sedi',
};
export const REASON_LABEL: Record<string, string> = { moria: 'Moria', malattia: 'Malattia', qualita: 'Qualità', inventario: 'Inventario' };
export const CAUSALE_LABEL: Record<string, string> = {
  acquisto: 'Arrivo da acquisto', talea: 'Messa a radicare', spostamento: 'Spostamento', scarto: 'Scarto', campione: 'Campione/omaggio',
  vendita: 'Vendita', rinvaso: 'Rinvaso', unione: 'Unione', trasferimento: 'Trasferimento tra sedi',
  rettifica_positiva: 'Rettifica inventario +', rettifica_negativa: 'Rettifica inventario −',
};
export const causale = (c: string) => (c.startsWith('storno_') ? `Storno · ${CAUSALE_LABEL[c.slice(7)] ?? c.slice(7)}` : CAUSALE_LABEL[c] ?? c);
export const OP_LABEL: Record<string, string> = {
  carico_acquisto: 'Ricevimento acquisto', carico_talea: 'Nuovo lotto da talea', spostamento: 'Spostamento', scarto: 'Scarto', campione: 'Campione/omaggio',
  rettifica: 'Rettifica inventario', rinvaso: 'Rinvaso', unione: 'Unione', trasferimento: 'Trasferimento tra sedi', vendita: 'Vendita',
  storno: 'Storno', costi_indiretti: 'Ripartizione costi indiretti', trattamento: 'Trattamento fitosanitario', concimazione: 'Concimazione', irrigazione: 'Irrigazione', operazione: 'Operazione colturale',
};
export const KIND_LABEL: Record<string, string> = { carico: 'Carico', scarico: 'Scarico', trasformazione: 'Trasformazione', spostamento: 'Spostamento' };
export const COST_KIND: Record<string, string> = {
  acquisto: 'Acquisto', vasi: 'Vasi', ereditato: 'Ereditato', indiretti: 'Costi indiretti', uscita: 'Uscita (vendita/campione)', trasformazione: 'Uscita per trasformazione', storno: 'Storno',
};
