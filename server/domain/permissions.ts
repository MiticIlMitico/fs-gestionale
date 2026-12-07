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
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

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
