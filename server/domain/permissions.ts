// Permessi (§5.7, R26). L'amministratore li ha tutti.
export const PERMISSIONS = {
  articoli: 'Creare e modificare varietà e articoli',
  posizioni: 'Gestire sedi, serre, terrazze e settori',
  carico: 'Caricare lotti (acquisto e talea)',
  sposta: 'Spostare lotti nella stessa sede',
  rinvasa: 'Rinvasare e unire lotti',
  scarta: 'Registrare scarti',
  trasferisci: 'Trasferire lotti tra sedi',
  rettifiche: 'Rettifiche d\'inventario e storni',
  prenotazioni: 'Gestire prenotazioni e previsioni di vendita',
  vendite: 'Scaricare per vendita (DDT e fatture)',
  costi_indiretti: 'Inserire e ripartire i costi indiretti',
  vedi_costi: 'Vedere i costi',
  materiali: 'Gestire i magazzini materiali',
  fitosanitario: 'Quaderno di campagna: registrare i trattamenti e gestire i prodotti',
  // Parco macchine (docs/specifiche/specifiche-parco-macchine.md §9, PM-R28)
  mezzi_vedi: 'Vedere il parco macchine',
  mezzi_anagrafica: 'Creare e modificare mezzi',
  mezzi_chiusura: 'Chiudere un mezzo e cambiare la sede assegnata',
  mezzi_letture: 'Registrare letture del contatore',
  mezzi_guasti: 'Registrare guasti e interventi da fare',
  mezzi_interventi: 'Registrare interventi fatti',
  mezzi_piani: 'Gestire piani e modelli di manutenzione',
  mezzi_scadenze: 'Gestire le scadenze dei mezzi',
  spese_documenti: 'Caricare documenti di spesa e importare le fatture XML',
  spese_senza_documento: 'Registrare spese senza documento',
  mezzi_storni: 'Stornare le spese dei mezzi',
  mezzi_costi: 'Vedere i costi dei mezzi',
  mezzi_trimestre: 'Confermare i costi trimestrali dei mezzi per sede',
  mezzi_impostazioni: 'Gestire categorie, tipi di scadenza e soglie del parco macchine',
  // Registro DDT e spedizioni estero (docs/specifiche/specifiche-registro-ddt.md §7)
  ddt: 'Registrare e modificare i DDT (finché non sono fatturati)',
  ddt_annulla: 'Annullare un DDT',
  fascicoli: 'Aprire e modificare i fascicoli delle spedizioni estero',
  fascicoli_non_necessario: 'Segnare un documento del fascicolo come «non necessario»',
  fascicoli_forza: 'Forzare la partenza di un fascicolo con documenti mancanti',
  vettori: 'Modificare le anagrafiche di clienti, fornitori, vettori e spedizionieri',
  ddt_export: 'Esportare gli elenchi di DDT e spedizioni',
  // Clienti (docs/specifiche/specifiche-clienti.md §9)
  clienti: 'Vedere i clienti: elenco, scheda, storico ed export',
  clienti_modifica: 'Modificare le schede dei clienti, la nota e le voci delle legende',
  clienti_legende: 'Gestire le legende a colori dei clienti',
  // Commercialista (docs/analisi/modifiche-commercialista.md §4.1)
  commercialista: 'Vedere e scaricare fatture e documenti per il commercialista',
  commercialista_registra: 'Segnare una fattura ricevuta come registrata',
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

/** UTE-1: permessi raggruppati per area, con una riga di spiegazione (usati dal modulo profilo) */
export const PERMISSION_GROUPS: { area: string; text: string; perms: { key: Permission; hint: string }[] }[] = [
  {
    area: 'Magazzino', text: 'Il lavoro di tutti i giorni in serra: lotti che arrivano, si spostano, si rinvasano o si perdono.',
    perms: [
      { key: 'carico', hint: 'Arrivo merce da fornitore e nuove talee' },
      { key: 'sposta', hint: 'Cambiare serra o terrazza nella stessa sede' },
      { key: 'rinvasa', hint: 'Rinvaso in un vaso nuovo e unione di lotti' },
      { key: 'scarta', hint: 'Piante morte, malate o di scarsa qualità' },
      { key: 'trasferisci', hint: 'Portare piante nell\'altra sede' },
      { key: 'rettifiche', hint: 'Conteggi d\'inventario e annullo di operazioni sbagliate' },
      { key: 'fitosanitario', hint: 'Trattamenti, prodotti, ricette, programmazione ed export del registro' },
    ],
  },
  {
    area: 'Vendite', text: 'Clienti, prenotazioni e documenti che scaricano il magazzino.',
    perms: [
      { key: 'prenotazioni', hint: 'Prenotare piante per un cliente e indicare le previsioni' },
      { key: 'vendite', hint: 'Emettere DDT e fatture che scaricano le piante' },
    ],
  },
  {
    area: 'Clienti', text: 'Schede dei clienti e dei fornitori, storico, legende a colori e nota.',
    perms: [
      { key: 'clienti', hint: 'Vedere elenco, scheda e storico dei clienti, ed esportarli' },
      { key: 'clienti_modifica', hint: 'Correggere recapiti, scrivere la nota, assegnare le voci delle legende, archiviare' },
      { key: 'clienti_legende', hint: 'Creare legende e voci a colori (es. Pagamenti: Puntuale, In ritardo)' },
    ],
  },
  {
    area: 'Commercialista', text: 'Accesso in lettura a fatture emesse e ricevute, DDT e documenti, con lo zip del periodo.',
    perms: [
      { key: 'commercialista', hint: 'Pagina «Per il commercialista»: elenchi, documenti mancanti e zip del periodo' },
      { key: 'commercialista_registra', hint: 'Segnare una fattura ricevuta come «registrata» in contabilità' },
    ],
  },
  {
    area: 'Costi', text: 'Quanto costa produrre una pianta. Chi non ha questi permessi non vede nessun importo.',
    perms: [
      { key: 'vedi_costi', hint: 'Vedere il costo dei lotti e delle piante' },
      { key: 'costi_indiretti', hint: 'Inserire luce, acqua e manodopera e ripartirle sui lotti' },
    ],
  },
  {
    area: 'Anagrafiche', text: 'I dati di base: piante, articoli, serre e materiali.',
    perms: [
      { key: 'articoli', hint: 'Creare e modificare varietà e articoli' },
      { key: 'posizioni', hint: 'Creare e modificare sedi, serre, terrazze e settori' },
      { key: 'materiali', hint: 'Vasi, vassoi, terriccio: acquisti, distribuzione e rettifiche' },
      { key: 'vettori', hint: 'Clienti, fornitori, vettori e spedizionieri: ragione sociale, partita IVA, paese' },
    ],
  },
  {
    area: 'Parco macchine', text: 'Mezzi e attrezzature: contatori, manutenzioni, scadenze, spese e costi. Lavora l\'ufficio, da computer.',
    perms: [
      { key: 'mezzi_vedi', hint: 'Vedere mezzi, scadenze e manutenzioni (serve per tutto il resto)' },
      { key: 'mezzi_anagrafica', hint: 'Inserire un mezzo e correggerne i dati' },
      { key: 'mezzi_chiusura', hint: 'Vendita, rottamazione, restituzione, fermo e cambio di sede' },
      { key: 'mezzi_letture', hint: 'Km o ore del contatore, anche la sostituzione' },
      { key: 'mezzi_guasti', hint: 'Segnalare un guasto e programmare gli interventi da fare' },
      { key: 'mezzi_interventi', hint: 'Registrare un intervento fatto, con lettura e officina' },
      { key: 'mezzi_piani', hint: 'Voci del piano di manutenzione e modelli per categoria' },
      { key: 'mezzi_scadenze', hint: 'Assicurazione, bollo, revisione, verifiche, contratti' },
      { key: 'spese_documenti', hint: 'Fatture e ricevute dei fornitori, import dei file XML' },
      { key: 'spese_senza_documento', hint: 'Una spesa senza fattura, con la causale' },
      { key: 'mezzi_storni', hint: 'Annullare una riga di spesa sbagliata con una riga opposta' },
      { key: 'mezzi_costi', hint: 'Report per mezzo, costi mensili, €/km e €/ora' },
      { key: 'mezzi_trimestre', hint: 'Passare il totale del trimestre ai costi della sede (di solito solo l\'amministratore)' },
      { key: 'mezzi_impostazioni', hint: 'Categorie di mezzi e di spesa, tipi di scadenza, soglie' },
    ],
  },
  {
    area: 'DDT e spedizioni', text: 'Il registro dei DDT in ingresso e in uscita e i fascicoli delle spedizioni all\'estero. Le regole per paese le cambia solo l\'amministratore.',
    perms: [
      { key: 'ddt', hint: 'Registrare un DDT e correggerlo finché non è fatturato' },
      { key: 'ddt_annulla', hint: 'Annullare un DDT sbagliato, con il motivo' },
      { key: 'fascicoli', hint: 'Aprire un fascicolo, allegare i documenti, segnare partenza e arrivo' },
      { key: 'fascicoli_non_necessario', hint: 'Dire che un documento richiesto non serve, con il motivo' },
      { key: 'fascicoli_forza', hint: 'Far partire una spedizione anche se manca un documento, con il motivo' },
      { key: 'ddt_export', hint: 'Scaricare gli elenchi in Excel e CSV, anche per il commercialista' },
    ],
  },
];

/** Azioni riservate al profilo amministratore (non assegnabili) */
export const ADMIN_ONLY = ['unire due schede cliente', 'blocco lotti', 'utenti e profili', 'impostazioni', 'nuovi magazzini materiali', 'regole per paese delle spedizioni', 'causali dei DDT'];

export interface User {
  id: number;
  username: string;
  full_name: string;
  is_admin: boolean;
  profile: string;
  permissions: Permission[];
}

export class AppError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export const can = (u: User, p: Permission) => u.is_admin || u.permissions.includes(p);

export function requirePerm(u: User, p: Permission) {
  if (!can(u, p)) throw new AppError(403, `Operazione non permessa: serve il permesso "${PERMISSIONS[p]}"`);
}
/** Basta uno dei permessi (es. vedere il registro DDT: chi lo compila, chi apre i fascicoli o chi esporta) */
export function requireAny(u: User, ps: Permission[]) {
  if (!ps.some((p) => can(u, p))) throw new AppError(403, `Operazione non permessa: serve il permesso "${PERMISSIONS[ps[0]]}"`);
}
export function requireAdmin(u: User) {
  if (!u.is_admin) throw new AppError(403, 'Operazione riservata all\'amministratore');
}
export const fail = (msg: string, status = 400): never => {
  throw new AppError(status, msg);
};
