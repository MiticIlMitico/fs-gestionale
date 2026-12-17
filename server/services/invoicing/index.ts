// Commercialista fase 2 (§4.5, CM-R5, CM-R6): collegamento a un programma di fatturazione.
// Il gestionale crea solo BOZZE: numerazione, firma e invio allo SDI restano nel programma. Nessun invio da qui.
// L'adattatore reale (es. Fatture in Cloud) si aggiunge dopo aver verificato API e costi con Francesco: oggi c'è quello di prova.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DB, all, one, run, insert, tx } from '../../db.js';
import { User, requirePerm, fail } from '../../domain/permissions.js';
import { nowIso, logChange } from '../core.js';

export interface DraftInput { customer: { name: string; vat: string | null; country: string | null }; date: string; lines: { description: string; qty: number }[]; ddt_refs: string[] }
export interface InvoicingAdapter {
  readonly id: string;
  readonly label: string;
  /** Controlla le credenziali; restituisce il nome dell'account. Non deve mai restituire il segreto */
  verify(secret: string): Promise<{ account: string }> | { account: string };
  /** Crea una bozza nel programma. Nessun metodo di invio: l'interfaccia non lo prevede (CM-R5) */
  createDraft(secret: string, draft: DraftInput): Promise<{ external_id: string }> | { external_id: string };
}

/** Adattatore di prova: tiene le bozze in memoria. Serve ai test e a provare l'interfaccia senza un account vero */
export const fakeAdapter: InvoicingAdapter & { drafts: DraftInput[] } = {
  id: 'prova', label: 'Programma di prova (nessun invio)', drafts: [],
  verify: (secret) => { if (secret.length < 8) fail('Chiave non valida'); return { account: 'Account di prova' }; },
  createDraft(_secret, draft) { this.drafts.push(draft); return { external_id: `PROVA-${this.drafts.length}` }; },
};
const adapters = new Map<string, InvoicingAdapter>([[fakeAdapter.id, fakeAdapter]]);
export const registerAdapter = (a: InvoicingAdapter) => adapters.set(a.id, a);

// ------------------------------------------------------------------ Segreti cifrati (CM-R6)

/** Chiave AES-256 fuori dal database: variabile SECRET_KEY (base64) o file data/secret.key creato al primo uso */
function key(): Buffer {
  if (process.env.SECRET_KEY) return Buffer.from(process.env.SECRET_KEY, 'base64');
  const file = process.env.SECRET_KEY_FILE ?? path.resolve('data/secret.key');
  if (!fs.existsSync(file)) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, crypto.randomBytes(32).toString('base64'), { mode: 0o600 }); }
  return Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
}
export function encryptSecret(plain: string) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}
export function decryptSecret(enc: string) {
  const [iv, tag, data] = enc.split('.').map((s) => Buffer.from(s, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString('utf8');
}

// ------------------------------------------------------------------ Operazioni

/** Stato del collegamento: mai il segreto, solo «presente (mascherata)» */
export function status(db: DB, user: User) {
  requirePerm(user, 'vendite');
  const c = all(db, 'SELECT provider, account, connected_at FROM invoicing_connections');
  return {
    adapters: [...adapters.values()].map((a) => ({ id: a.id, label: a.label })),
    connections: c.map((x) => ({ ...x, secret: 'presente (mascherata)' })),
    drafts: all(db, 'SELECT d.*, s.number sale_number FROM invoicing_drafts d LEFT JOIN sales_docs s ON s.id = d.sale_doc_id ORDER BY d.id DESC LIMIT 50'),
  };
}

export async function connect(db: DB, user: User, inp: { provider: string; secret?: string; disconnect?: boolean }) {
  if (!user.is_admin) fail('Solo l\'amministratore collega il programma di fatturazione', 403);
  const a = adapters.get(String(inp.provider)) ?? fail('Programma non disponibile');
  if (inp.disconnect) {
    tx(db, () => { run(db, 'DELETE FROM invoicing_connections WHERE provider = ?', a.id); logChange(db, user, 'invoicing_connections', a.id, 'collegamento', 'collegato', null); });
    return { provider: a.id, connected: false };
  }
  const secret = String(inp.secret ?? '').trim();
  if (!secret) fail('Incolla la chiave del programma di fatturazione');
  const { account } = await a.verify(secret);
  tx(db, () => {
    run(db, 'DELETE FROM invoicing_connections WHERE provider = ?', a.id);
    insert(db, 'invoicing_connections', { provider: a.id, secret_enc: encryptSecret(secret), account, connected_at: nowIso(), connected_by: user.id });
    // Nel registro delle modifiche il segreto non compare
    logChange(db, user, 'invoicing_connections', a.id, 'collegamento', null, `collegato (${account})`);
  });
  return { provider: a.id, connected: true, account, secret: 'presente (mascherata)' };
}

/** Bozza di fattura dai DDT di un documento di vendita. Il gestionale non numera e non invia (CM-R5) */
export async function createDraft(db: DB, user: User, inp: { provider: string; sale_doc_id: number }) {
  requirePerm(user, 'vendite');
  const a = adapters.get(String(inp.provider)) ?? fail('Programma non disponibile');
  const conn = one(db, 'SELECT * FROM invoicing_connections WHERE provider = ?', a.id) ?? fail('Il programma di fatturazione non è collegato: allega la fattura a mano');
  const doc = one(db, 'SELECT d.*, p.vat, p.country FROM sales_docs d LEFT JOIN parties p ON p.id = d.party_id WHERE d.id = ?', Number(inp.sale_doc_id)) ?? fail('Documento non trovato', 404);
  if (doc.status !== 'emesso') fail('Il documento è annullato');
  const draft: DraftInput = {
    customer: { name: doc.customer, vat: doc.vat ?? null, country: doc.country ?? null }, date: doc.date,
    lines: all(db, 'SELECT article_code, qty FROM sales_lines WHERE doc_id = ? ORDER BY id', doc.id).map((l) => ({ description: l.article_code, qty: l.qty })),
    ddt_refs: [`${doc.doc_type} ${doc.number}`],
  };
  const r = await a.createDraft(decryptSecret(conn.secret_enc), draft);
  const id = insert(db, 'invoicing_drafts', { provider: a.id, external_id: r.external_id, sale_doc_id: doc.id, ddt_ids: JSON.stringify([doc.id]), status: 'bozza', created_at: nowIso(), created_by: user.id });
  logChange(db, user, 'sales_docs', doc.id, 'invoice_draft', null, `${a.label}: bozza ${r.external_id}`);
  return { id, external_id: r.external_id, status: 'bozza' };
}
