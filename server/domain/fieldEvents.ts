// Attività del quaderno di campagna oltre ai trattamenti: concimazioni, irrigazioni, operazioni colturali. Elenchi e testi, senza database.

// Agronomo §6: la fertirrigazione (acqua e concime insieme) è un tipo a sé; la concimazione resta per granulare, fogliare e a mano
export const EVENT_KINDS = { fertirrigazione: 'Fertirrigazione', concimazione: 'Concimazione', irrigazione: 'Irrigazione', operazione: 'Operazione colturale' } as const;
export type EventKind = keyof typeof EVENT_KINDS;

/** QA-R5: «Fertirrigazione» non si sceglie più qui, ma le concimazioni vecchie con questa modalità restano come sono */
export const FERT_METHODS = ['Granulare vaso per vaso', 'Fogliare', 'A mano sul vaso', 'A lenta cessione nel terriccio'] as const;
export const LEGACY_FERT_METHODS = ['Fertirrigazione'] as const;
export const FERTIGATION_METHODS = ['A goccia', 'Aspersione', 'Flusso e riflusso'] as const;
/** Irrigazione: normale o lavaggio dei sali accumulati nel substrato, con acqua pulita o acidificata */
export const WATER_PURPOSES = { normale: 'Normale', lavaggio: 'Lavaggio dei sali' } as const;
export const FERT_UNITS = ['kg', 'g', 'L', 'ml'] as const;
export const WATER_METHODS = ['A goccia', 'Aspersione', 'Flusso e riflusso', 'A mano'] as const;
export const WATER_SOURCES = ['Pozzo', 'Acquedotto', 'Consorzio irriguo', 'Acqua piovana', 'Acqua di recupero'] as const;
export const WATER_UNITS = ['L', 'm³'] as const;
export const FIELD_JOBS = ['Semina', 'Cimatura', 'Potatura', 'Distanziamento', 'Tutoraggio', 'Diserbo a mano', 'Pulizia della serra', 'Disinfezione di banchi e attrezzi', 'Altro'] as const;

const it = (v: number) => String(Math.round(v * 1000) / 1000).replace('.', ',');

/** Cosa si è fatto, in poche parole: usato in elenco, export e messaggi */
export function eventDetails(e: { kind: string; data: Record<string, any>; products: { name: string; npk?: string | null; qty: number; unit: string }[] }): string {
  const d = e.data;
  const conc = (v: number) => `${it(v)} g/L`;
  const parts = e.kind === 'fertirrigazione' || (e.kind === 'concimazione' && d.method === 'Fertirrigazione')
    ? [...e.products.map((p) => `${p.name}${p.npk ? ` (${p.npk})` : ''} ${it(p.qty)} ${p.unit}`), d.water && `in ${it(d.water)} L d'acqua`, d.concentration && conc(d.concentration),
      d.ec && `EC ${it(d.ec)}`, d.ph && `pH ${it(d.ph)}`, d.minutes && `${it(d.minutes)} minuti`, e.kind === 'fertirrigazione' && d.method && String(d.method).toLowerCase()]
    : e.kind === 'concimazione'
    ? [...e.products.map((p) => `${p.name}${p.npk ? ` (${p.npk})` : ''} ${it(p.qty)} ${p.unit}`), d.water && `in ${it(d.water)} L d'acqua`, d.method && String(d.method).toLowerCase()]
    : e.kind === 'irrigazione'
      ? [d.purpose === 'lavaggio' && `lavaggio dei sali con acqua ${d.acid ? 'acidificata' : 'pulita'}${d.acid_product ? ` (${d.acid_product}${d.acid_qty ? ` ${it(d.acid_qty)} ${d.acid_unit ?? ''}` : ''})` : ''}`, d.volume && `${it(d.volume)} ${d.volume_unit}`, d.minutes && `${it(d.minutes)} minuti`, d.method && String(d.method).toLowerCase(), d.source && `acqua: ${String(d.source).toLowerCase()}`]
      : [d.job];
  return parts.filter(Boolean).join(' · ');
}

/** Dati utili che mancano: si salva lo stesso */
export function missingEventData(e: { kind: string; data: Record<string, any> }): string[] {
  if (e.kind === 'fertirrigazione') return e.data.water ? [] : ['litri d\'acqua'];
  if (e.kind === 'concimazione') return e.data.method ? [] : ['modalità'];
  if (e.kind === 'irrigazione') return [!e.data.volume && !e.data.minutes && 'volume o durata', !e.data.source && 'provenienza dell\'acqua', e.data.purpose === 'lavaggio' && e.data.acid == null && 'tipo d\'acqua del lavaggio'].filter(Boolean) as string[];
  return [];
}

/** Testo da mandare nella chat del gruppo */
export function shareText(events: { kind: string; date: string; start_time?: string | null; site_code: string; places: string; details: string; operator: string | null; advisor?: string | null; notes?: string | null }[]): string {
  const day = (d: string) => d.split('-').reverse().join('/');
  return events.map((e) => [
    `*${EVENT_KINDS[e.kind as EventKind] ?? e.kind}* · ${day(e.date)}${e.start_time ? ` ore ${e.start_time}` : ''}`,
    `Dove: ${e.site_code}${e.places ? ` ${e.places}` : ''}`, e.details, e.operator && `Fatto da: ${e.operator}`, e.advisor && `Indicato da: ${e.advisor}`, e.notes && `Note: ${e.notes}`,
  ].filter(Boolean).join('\n')).join('\n\n');
}
