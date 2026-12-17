// Registro DDT e spedizioni estero: regole pure (docs/specifiche/specifiche-registro-ddt.md §4, §6 · DDT-R7, R10…R17)
import { addDays, addMonthsToDate, daysBetween } from './fleet.js';

/** Paesi dell'Unione europea (sigla ISO a due lettere; la Grecia nel VIES è EL) */
export const EU = ['AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'EL', 'HR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK'];
export const COUNTRY_NAMES: Record<string, string> = {
  IT: 'Italia', NL: 'Olanda', GB: 'Regno Unito', DE: 'Germania', FR: 'Francia', BE: 'Belgio', AT: 'Austria', ES: 'Spagna', CH: 'Svizzera', DK: 'Danimarca', PL: 'Polonia', UE: 'Paesi UE',
};
export const countryName = (c?: string | null) => (c ? COUNTRY_NAMES[c] ?? c : '');
export const isEU = (c: string) => EU.includes(c.toUpperCase());

export interface CountryRule { id: number; country: string; valid_from: string; valid_to: string | null; draft?: number }

/** Le regole che valgono per un paese: quelle del paese stesso, altrimenti quelle del gruppo (UE) */
const appliesTo = (r: CountryRule, country: string) => r.country === country || (r.country === 'UE' && isEU(country) && country !== 'IT');
const inPeriod = (r: CountryRule, d: string) => r.valid_from <= d && (!r.valid_to || r.valid_to >= d);

/** DDT-R10: la regola valida alla data; quella del paese vince su quella del gruppo */
export function pickRule<T extends CountryRule>(rules: T[], country: string, date: string): T | null {
  const c = country.toUpperCase();
  const own = rules.filter((r) => r.country === c && inPeriod(r, date));
  if (own.length) return own[0];
  return rules.find((r) => appliesTo(r, c) && inPeriod(r, date)) ?? null;
}

/** DDT-R11: per uno stesso paese due regole non hanno periodi comuni */
export function overlappingRule<T extends CountryRule>(rules: T[], r: { id?: number | null; country: string; valid_from: string; valid_to: string | null }): T | null {
  return rules.find((x) => x.id !== r.id && x.country === r.country && x.valid_from <= (r.valid_to ?? '9999-12-31') && r.valid_from <= (x.valid_to ?? '9999-12-31')) ?? null;
}

export interface RuleDoc { base?: string | null; days?: number | null; next_month_day?: number | null; warn_days?: number | null; moment?: string }

/**
 * DDT-R15: scadenza dalla regola: giorni dalla partenza, dall'arrivo o dalla data del documento,
 * oppure un giorno del mese successivo alla partenza. Senza la base la scadenza resta vuota.
 */
export function docDueDate(rd: RuleDoc, s: { actual_departure?: string | null; arrival_date?: string | null; doc_date?: string | null }): string | null {
  if (!rd.base) return null;
  if (rd.base === 'fine_mese') {
    const d = s.actual_departure;
    if (!d) return null;
    const next = addMonthsToDate(`${d.slice(0, 7)}-01`, 1);
    return `${next.slice(0, 8)}${String(rd.next_month_day ?? 15).padStart(2, '0')}`;
  }
  const base = rd.base === 'partenza' ? s.actual_departure : rd.base === 'arrivo' ? s.arrival_date : s.doc_date;
  return base ? addDays(base, Number(rd.days ?? 0)) : null;
}

export type Alert = 'ok' | 'avviso' | 'scaduto';
/** Stato di una scadenza: avviso da N giorni prima (o dal giorno stesso), scaduto il giorno dopo */
export function alertState(due: string | null, warnDays: number, today: string): Alert {
  if (!due) return 'ok';
  if (today > due) return 'scaduto';
  return today >= addDays(due, -warnDays) ? 'avviso' : 'ok';
}

/** DDT-R7: DDT di vendita non fatturato: avviso dal 1° del mese dopo l'inizio del trasporto, scaduto dopo il 15 */
export function invoiceAlert(transportStart: string, today: string): { state: Alert; from: string; due: string } {
  const from = addMonthsToDate(`${transportStart.slice(0, 7)}-01`, 1);
  const due = `${from.slice(0, 8)}15`;
  return { from, due, state: today > due ? 'scaduto' : today >= from ? 'avviso' : 'ok' };
}

/** Documento «prima della partenza» mancante: avviso N giorni prima della partenza prevista (interna, di default 2) */
export function beforeDepartureAlert(planned: string | null, warnDays: number, today: string): Alert {
  if (!planned) return 'ok';
  if (today > planned) return 'scaduto';
  return today >= addDays(planned, -warnDays) ? 'avviso' : 'ok';
}

/** DDT-R16: il certificato fitosanitario non deve avere più di 14 giorni alla partenza effettiva */
export const PHYTO_CERT_DAYS = 14;
export function phytoCertTooOld(certDate: string | null, departure: string | null): number | null {
  if (!certDate || !departure) return null;
  const d = daysBetween(certDate, departure);
  return d > PHYTO_CERT_DAYS ? d : null;
}
/** DDT-R17: il controllo VIES non può essere successivo alla partenza */
export const viesAfterDeparture = (viesDate: string | null, departure: string | null) => !!(viesDate && departure && viesDate > departure);

export interface FileDoc { mandatory: number | boolean; moment: string; status: string }
/** DDT-R12: si parte solo se i documenti obbligatori «prima della partenza» sono ricevuti o non necessari */
export const missingBeforeDeparture = <T extends FileDoc>(docs: T[]) => docs.filter((d) => d.mandatory && d.moment === 'prima' && d.status === 'mancante');
/** DDT-R13: completo quando gli obbligatori sono ricevuti o non necessari e c'è la data di arrivo */
export const isComplete = (docs: FileDoc[], arrival: string | null) => !!arrival && docs.every((d) => !d.mandatory || d.status !== 'mancante');

/** Stato del fascicolo dalle date e dai documenti (§3.3) */
export function shipmentStatus(s: { status: string; actual_departure: string | null; arrival_date: string | null }, docs: FileDoc[]): string {
  if (s.status === 'annullato') return 'annullato';
  if (isComplete(docs, s.arrival_date)) return 'completo';
  if (s.arrival_date) return 'consegnato';
  if (s.actual_departure) return 'in_viaggio';
  return 'in_preparazione';
}

/** DDT-R20: 10 anni dalla data del documento */
export const RETENTION_YEARS = 10;
export const retainedUntil = (date: string) => addMonthsToDate(date, RETENTION_YEARS * 12);

/** §6.2: nomi automatici degli allegati */
export const ddtFileName = (direction: string, date: string, number: string, ext: string, n = 0) =>
  `DDT-${direction}-${date.slice(0, 4)}-${number.replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '')}${n ? `-${n + 1}` : ''}.${ext}`;
export const shipmentFileName = (code: string, docType: string, ext: string, n = 0) =>
  `${code}-${docType.replace(/[^\w-]+/g, '-')}${n ? `-${n + 1}` : ''}.${ext}`;
