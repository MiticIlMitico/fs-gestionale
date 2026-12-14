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
    ],
  },
];

/** Azioni riservate al profilo amministratore (non assegnabili) */
export const ADMIN_ONLY = ['blocco lotti', 'utenti e profili', 'impostazioni', 'nuovi magazzini materiali'];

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
export function requireAdmin(u: User) {
  if (!u.is_admin) throw new AppError(403, 'Operazione riservata all\'amministratore');
}
export const fail = (msg: string, status = 400): never => {
  throw new AppError(status, msg);
};
