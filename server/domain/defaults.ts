// Elenchi iniziali dei due settori nuovi, presi dalle specifiche. Si caricano solo se le tabelle sono vuote:
// dopo, li gestisce l'amministratore (parco macchine §3.1, §6.1, §7.3; registro DDT §2.1, §4).

/** Parco macchine §3.1: categorie di mezzo */
export const VEHICLE_CATEGORIES: [string, 'MZ' | 'AT'][] = [
  ['Trattore', 'MZ'], ['Muletto', 'MZ'], ['Auto', 'MZ'], ['Furgone', 'MZ'], ['Camion', 'MZ'], ['Macchina operatrice', 'MZ'],
  ['Miscelatrice', 'AT'], ['Invasatrice', 'AT'], ['Irroratrice', 'AT'], ['Rimorchio', 'AT'], ['Altro', 'AT'],
];

/** §7.3: categorie di spesa (`code` serve al software: carburante per i consumi) */
export const EXPENSE_CATEGORIES: [string, string][] = [
  ['Carburante', 'carburante'], ['Manutenzione ordinaria', 'manutenzione'], ['Riparazione', 'riparazione'], ['Pneumatici', 'pneumatici'],
  ['Ricambi', 'ricambi'], ['Assicurazione', 'assicurazione'], ['Bollo', 'bollo'], ['Revisione e verifiche', 'revisione'],
  ['Rata leasing o noleggio', 'leasing'], ['Lavaggio', 'lavaggio'], ['Altro', 'altro'],
];

/** Commercialista §4.2: categorie generali dell'archivio delle fatture ricevute (si modificano dall'amministratore) */
export const GENERAL_EXPENSE_CATEGORIES: [string, string][] = [
  ['Piante e talee', 'piante'], ['Vasi e materiali di coltivazione', 'materiali_coltivazione'], ['Imballaggi', 'imballaggi'], ['Prodotti fitosanitari', 'fitosanitari'],
  ['Concimi', 'concimi'], ['Trasporti', 'trasporti'], ['Utenze', 'utenze'], ['Servizi e consulenze', 'servizi'], ['Visite mediche e sicurezza', 'sicurezza'], ['Altro (generale)', 'altro_generale'],
];

/** §6.1: tipi di scadenza con la periodicità proposta (null = una volta o impostabile per mezzo) */
export const DEADLINE_TYPES: [string, number | null, string][] = [
  ['Assicurazione', 12, 'Compagnia, numero polizza, periodo di copertura, premio'],
  ['Bollo (tassa di possesso)', 12, 'Solo mezzi per cui è dovuto'],
  ['Revisione', null, 'Per i mezzi targati che la richiedono: periodicità impostabile per mezzo'],
  ['Verifica periodica', null, 'Es. mezzi o attrezzature di sollevamento'],
  ['Fine leasing o noleggio', null, 'Dalla scheda mezzo'],
  ['Fine garanzia', null, 'Facoltativa'],
];

/** Registro DDT §2.1: causali */
export const DDT_CAUSALI: { name: string; direction: 'uscita' | 'ingresso'; kind: string; creates_lots?: boolean; transfer?: boolean }[] = [
  { name: 'Vendita', direction: 'uscita', kind: 'vendita' },
  { name: 'Trasferimento tra sedi', direction: 'uscita', kind: 'trasferimento', transfer: true },
  { name: 'Reso a fornitore', direction: 'uscita', kind: 'reso_fornitore' },
  { name: 'Conto visione o omaggio', direction: 'uscita', kind: 'visione' },
  { name: 'Acquisto', direction: 'ingresso', kind: 'acquisto', creates_lots: true },
  { name: 'Reso da cliente', direction: 'ingresso', kind: 'reso_cliente' },
];

/** §10.3: tipi di documento dei fascicoli */
export const DOC_TYPES: [string, string, string][] = [
  ['ddt', 'DDT', 'Documento di trasporto'],
  ['fattura', 'Fattura (riferimento)', 'Fattura differita: numero e data'],
  ['passaporto', 'Passaporto delle piante', 'Sull\'unità di vendita'],
  ['vies', 'Controllo VIES', 'Stampa del controllo della partita IVA del cliente'],
  ['cmr', 'CMR firmato', 'Lettera di vettura firmata dal destinatario'],
  ['fattura_vettore', 'Fattura del vettore', 'Il trasporto fatturato all\'azienda'],
  ['fattura_ic', 'Fattura di cessione intracomunitaria', 'Senza IVA, con partita IVA del cliente'],
  ['intrastat', 'Intrastat cessioni', 'Riferimento e ricevuta dell\'invio'],
  ['fattura_packing', 'Fattura commerciale e packing list', ''],
  ['fattura_commerciale', 'Fattura commerciale', ''],
  ['packing_list', 'Packing list', ''],
  ['cert_fito', 'Certificato fitosanitario', 'Del Servizio fitosanitario regionale, dopo ispezione'],
  ['ipaffs', 'Pre-notifica IPAFFS (CHED-PP)', 'Numero comunicato dall\'importatore inglese'],
  ['apha', 'Certificato originale all\'APHA', 'Solo se il certificato è cartaceo'],
  ['mrn', 'Dichiarazione di esportazione (MRN)', 'Dello spedizioniere doganale'],
  ['uscita_conclusa', 'Prova di uscita «uscita conclusa»', 'Si verifica con l\'MRN sul sito delle Dogane'],
  ['origine', 'Dichiarazione di origine', 'In fattura, da verificare con lo spedizioniere'],
  ['notifica_alto_rischio', 'Notifica piante ad alto rischio', 'Da definire'],
  // Commercialista §4.4: prova del pagamento della cessione intracomunitaria
  ['bonifico', 'Prova del pagamento (bonifico)', 'Contabile del bonifico del cliente'],
];
/** Commercialista §4.4: il documento si aggiunge alla regola UE. Facoltativo finché il commercialista non decide (§8 domanda 4) */
export const UE_PAYMENT_DOC = { type: 'bonifico', mandatory: false, moment: 'dopo' as const, base: 'data_documento' as const, days: 60, internal: true, notes: 'Da decidere con il commercialista se obbligatoria' };

type RuleDoc = { type: string; mandatory?: boolean; moment: 'prima' | 'dopo'; base?: 'partenza' | 'arrivo' | 'fine_mese' | 'data_documento'; days?: number; next_month_day?: number; internal?: boolean; warn_days?: number; who?: string; notes?: string };
/** §4: regole iniziali, verificate dal cliente il 14/12/2026 */
export const COUNTRY_RULES: { country: string; name: string; valid_from: string; valid_to: string | null; draft?: boolean; notes: string; docs: RuleDoc[] }[] = [
  {
    country: 'IT', name: 'Italia', valid_from: '2000-01-01', valid_to: null, notes: 'Le spedizioni in Italia non hanno fascicolo: basta il DDT (§4.1).',
    docs: [
      { type: 'ddt', moment: 'prima', notes: 'Conservazione 10 anni' },
      { type: 'fattura', moment: 'dopo', base: 'fine_mese', next_month_day: 15, warn_days: 14, notes: 'Per le vendite: fattura differita entro il 15 del mese successivo alla consegna' },
      { type: 'passaporto', mandatory: false, moment: 'prima', notes: 'Se il cliente è un operatore professionale. Registrazioni conservate almeno 3 anni' },
    ],
  },
  {
    country: 'UE', name: 'Paesi UE (oggi: Olanda)', valid_from: '2000-01-01', valid_to: null,
    notes: 'Trasporto organizzato dall\'azienda con un vettore che le fattura il servizio. Prova dell\'arrivo: CMR firmato e fattura del vettore (art. 45-bis Reg. UE 282/2011).',
    docs: [
      { type: 'ddt', moment: 'prima', warn_days: 2 },
      { type: 'vies', moment: 'prima', warn_days: 2, notes: 'Data del controllo non successiva alla partenza' },
      { type: 'passaporto', moment: 'prima', warn_days: 2, notes: 'Sull\'unità di vendita, 3 anni' },
      { type: 'cmr', moment: 'dopo', base: 'partenza', days: 30, internal: true },
      { type: 'fattura_vettore', moment: 'dopo', base: 'partenza', days: 60, internal: true },
      { type: 'fattura_ic', moment: 'dopo', base: 'fine_mese', next_month_day: 15, warn_days: 14 },
      { type: 'intrastat', moment: 'dopo', base: 'fine_mese', next_month_day: 25, warn_days: 5, who: 'Chi tiene la contabilità', notes: 'Mensile se in uno dei 4 trimestri precedenti le cessioni UE superano 50.000 €, altrimenti trimestrale' },
    ],
  },
  {
    country: 'GB', name: 'Regno Unito (Gran Bretagna)', valid_from: '2000-01-01', valid_to: '2028-02-29',
    notes: 'Piante ad alto rischio: certificato fitosanitario e pre-notifica per ogni spedizione. Dogana in uscita dall\'UE e in entrata nel Regno Unito. L\'Irlanda del Nord ha regole diverse e non è coperta.',
    docs: [
      { type: 'ddt', moment: 'prima', warn_days: 2, who: 'Azienda' },
      { type: 'fattura_packing', moment: 'prima', warn_days: 2, who: 'Azienda' },
      { type: 'cert_fito', moment: 'prima', warn_days: 2, who: 'Servizio fitosanitario regionale', notes: 'Data del certificato entro 14 giorni prima della partenza (verificare la procedura della propria regione)' },
      { type: 'ipaffs', moment: 'prima', warn_days: 2, who: 'Importatore inglese', notes: 'Almeno 4 ore lavorative prima dell\'arrivo per camion su traghetto, 1 giorno lavorativo per altri trasporti' },
      { type: 'apha', mandatory: false, moment: 'dopo', base: 'arrivo', days: 3, who: 'Importatore o vettore', notes: 'Solo se il certificato è cartaceo' },
      { type: 'mrn', moment: 'prima', warn_days: 2, who: 'Spedizioniere doganale' },
      { type: 'uscita_conclusa', moment: 'dopo', base: 'partenza', days: 30, internal: true, who: 'Dogana' },
      { type: 'cmr', moment: 'dopo', base: 'partenza', days: 30, internal: true, who: 'Vettore' },
      { type: 'fattura_vettore', moment: 'dopo', base: 'partenza', days: 60, internal: true, who: 'Vettore' },
      { type: 'origine', mandatory: false, moment: 'dopo', who: 'Azienda', notes: 'Da confermare con lo spedizioniere (eventuale numero REX)' },
    ],
  },
  {
    country: 'GB', name: 'Regno Unito dal 1° marzo 2028 (bozza)', valid_from: '2028-03-01', valid_to: null, draft: true,
    notes: 'Accordo SPS UE–Regno Unito: niente certificato fitosanitario, le piante viaggiano con il passaporto UE. Restano le formalità doganali. Da completare quando il governo inglese pubblica i dettagli (primavera 2027).',
    docs: [
      { type: 'ddt', moment: 'prima', warn_days: 2 },
      { type: 'fattura_commerciale', moment: 'prima', warn_days: 2 },
      { type: 'packing_list', moment: 'prima', warn_days: 2 },
      { type: 'passaporto', moment: 'prima', warn_days: 2 },
      { type: 'mrn', moment: 'prima', warn_days: 2 },
      { type: 'uscita_conclusa', moment: 'dopo', base: 'partenza', days: 30, internal: true },
      { type: 'cmr', moment: 'dopo', base: 'partenza', days: 30, internal: true },
      { type: 'fattura_vettore', moment: 'dopo', base: 'partenza', days: 60, internal: true },
      { type: 'notifica_alto_rischio', mandatory: false, moment: 'prima', notes: 'Eventuale, da definire' },
    ],
  },
];
