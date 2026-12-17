// MAT-1: campi di ogni magazzino materiali, in un unico punto (usato dal server e dall'interfaccia).
// «diameter» e «color» sono colonne della tabella materials (il diametro serve alla regola del vaso, R27);
// tutti gli altri campi finiscono nella colonna JSON «attrs». Per aggiungere un campo basta una riga qui.
// Nota: i fitosanitari si gestiscono nel Quaderno di campagna; la loro configurazione resta qui.

export interface MaterialField {
  key: string;
  label: string;
  type: 'text' | 'number';
  required?: boolean;
  hint?: string;
  placeholder?: string;
  /** Intestazione breve per la colonna della tabella; se manca il campo non va in tabella */
  column?: string;
  /** Unità mostrata accanto al valore in tabella (es. «cm») */
  suffix?: string;
  /** Campo lungo: occupa tutta la riga del modulo */
  wide?: boolean;
}

export interface WarehouseConfig {
  fields: MaterialField[];
  /** L'unità di misura si sceglie (solo alla creazione, D4). Nei magazzini a pezzo è sempre «pz». */
  unit: boolean;
  unitHint?: string;
  /** Esempio nel campo unità (default «es. sacchi 70 L») */
  unitPlaceholder?: string;
}

/** Colonne vere della tabella materials; il resto va in attrs */
export const MATERIAL_COLUMNS = ['diameter', 'color'] as const;

const POT_FIELDS: MaterialField[] = [
  { key: 'diameter', label: 'Diametro (cm)', type: 'number', required: true, hint: 'Es. 14 o 5,5', column: 'ø', suffix: 'cm' },
  { key: 'color', label: 'Colore', type: 'text', placeholder: 'es. grigio', column: 'Colore' },
  { key: 'material', label: 'Materiale', type: 'text', placeholder: 'es. plastica, terracotta', column: 'Materiale' },
];
const PACKAGE: MaterialField = { key: 'package', label: 'Confezione', type: 'text', placeholder: 'es. sacco 70 L', column: 'Confezione' };
const UNIT_HINT = 'Come lo compri: sacchi, flaconi, litri… Non si cambia dopo: per una confezione diversa crea un altro materiale.';

export const WAREHOUSE_FIELDS: Record<string, WarehouseConfig> = {
  vasi: { fields: POT_FIELDS, unit: false },
  ciotole: { fields: POT_FIELDS, unit: false },
  vassoi: {
    unit: false,
    fields: [
      { key: 'holes', label: 'Numero di fori', type: 'number', placeholder: 'es. 12', column: 'Fori' },
      { key: 'pot_diameter', label: 'Per vasi da ø (cm)', type: 'number', placeholder: 'es. 9', column: 'Per vasi ø', suffix: 'cm' },
    ],
  },
  etichette: {
    unit: false,
    fields: [
      { key: 'format', label: 'Formato', type: 'text', placeholder: 'es. 3×8 cm', column: 'Formato' },
      { key: 'per_roll', label: 'Pezzi per rotolo', type: 'number', placeholder: 'es. 3000', column: 'Pz per rotolo' },
    ],
  },
  terriccio: { unit: true, unitHint: UNIT_HINT, fields: [PACKAGE] },
  concimi: { unit: true, unitHint: UNIT_HINT, fields: [{ ...PACKAGE, placeholder: 'es. sacco 25 kg' }, { key: 'npk', label: 'Titolo NPK', type: 'text', placeholder: 'es. 20-20-20', column: 'NPK' }] },
  fitosanitari: {
    unit: true,
    // Le dosi dei trattamenti scalano la giacenza in questa unità: serve L, kg, ml o g, non la confezione
    unitHint: 'L\'unità in cui misuri dosi e giacenza: L, kg, ml o g. La confezione va nel campo sopra. Non si cambia dopo.',
    unitPlaceholder: 'es. L o kg',
    fields: [
      { ...PACKAGE, placeholder: 'es. flacone 1 L' },
      { key: 'active_ingredient', label: 'Principio attivo', type: 'text', column: 'Principio attivo', hint: 'Se sono più di uno, separali con «+» come nel catalogo del Ministero' },
      { key: 'concentration', label: 'Concentrazione', type: 'text', placeholder: 'es. 9% o 100 g/L', hint: 'Di ogni principio attivo, nello stesso ordine, separate da «+»', column: 'Conc.' },
      { key: 'registration_no', label: 'N. registrazione', type: 'text', hint: 'Numero di registrazione del Ministero della Salute', column: 'N. reg.' },
    ],
  },
  altro: { unit: true, unitHint: UNIT_HINT, fields: [{ key: 'details', label: 'Descrizione libera', type: 'text', wide: true, column: 'Descrizione' }] },
};

/** Set generico per i magazzini creati dall'amministratore */
export const GENERIC_FIELDS: MaterialField[] = [
  { key: 'package', label: 'Confezione o formato', type: 'text', column: 'Confezione' },
  { key: 'details', label: 'Descrizione libera', type: 'text', wide: true, column: 'Descrizione' },
];

export function warehouseConfig(w: { code: string; mode: string }): WarehouseConfig {
  return WAREHOUSE_FIELDS[w.code] ?? { fields: GENERIC_FIELDS, unit: w.mode !== 'pezzo', unitHint: UNIT_HINT };
}

export const isColumnField = (key: string) => (MATERIAL_COLUMNS as readonly string[]).includes(key);

/** Valore letto da un materiale (colonna o attrs) */
export function materialValue(m: { attrs?: Record<string, any> | null; [k: string]: any }, key: string) {
  return isColumnField(key) ? m[key] : m.attrs?.[key];
}

/**
 * Normalizza i valori in ingresso secondo la configurazione: tiene solo i campi previsti,
 * converte i numeri, segnala il primo errore. Pura: la usa il server prima di salvare.
 */
export function normalizeMaterialFields(cfg: WarehouseConfig, inp: Record<string, any>) {
  const columns: Record<string, any> = {}; // solo le colonne previste dal magazzino: le altre restano come sono
  const attrs: Record<string, string | number> = {};
  for (const f of cfg.fields) {
    const raw = inp[f.key] ?? inp.attrs?.[f.key];
    const s = raw == null ? '' : String(raw).trim();
    let v: string | number | null = s === '' ? null : s;
    if (v != null && f.type === 'number') {
      const num = Number(String(v).replace(',', '.'));
      if (!Number.isFinite(num) || num <= 0) return { error: `${f.label}: scrivi un numero maggiore di zero` };
      v = num;
    }
    if (v == null && f.required) return { error: `Manca un campo obbligatorio: ${f.label.charAt(0).toLowerCase()}${f.label.slice(1)}` };
    if (isColumnField(f.key)) columns[f.key] = v;
    else if (v != null) attrs[f.key] = v;
  }
  return { columns, attrs };
}
