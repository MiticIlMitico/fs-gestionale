// Clienti: un test per ogni prova CL-T1…CL-T14 di docs/specifiche/specifiche-clienti.md §15
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { openDb, DB, one, all, insert } from '../db.js';
import { seedBase } from '../seed.js';
import { loadUser, hashPassword } from '../services/auth.js';
import { nowIso } from '../services/core.js';
import { User, Permission } from '../domain/permissions.js';
import * as ops from '../services/ops.js';
import { saveVariety, saveArticle } from '../services/master.js';
import { issueSale, cancelSale } from '../services/sales.js';
import * as parties from '../services/parties.js';
import * as legends from '../services/partyLegends.js';
import * as cust from '../services/customers.js';
import * as exp from '../services/expenses.js';
import * as ddt from '../services/ddt.js';
import { normName, vatCheckIT, textOn, colorDistance } from '../domain/parties.js';

let db: DB;
let admin: User;
let lotId: number;
const setNow = (iso: string) => vi.setSystemTime(new Date(`${iso}T12:00:00`));
const loc = (site: string, code: string) => one(db, 'SELECT id FROM locations WHERE site_code = ? AND code = ? AND parent_id IS NULL', site, code).id as number;
function userWith(perms: Permission[], name = 'op') {
  const pid = insert(db, 'profiles', { name: `P-${name}`, is_admin: 0 });
  perms.forEach((p) => insert(db, 'profile_permissions', { profile_id: pid, perm: p }));
  const uid = insert(db, 'users', { username: name, full_name: name, password_hash: hashPassword('xxxxxx'), profile_id: pid, active: 1, created_at: nowIso() });
  return loadUser(db, uid)!;
}
const sell = (customer: string, qty = 10, number = String(Math.floor(Math.random() * 1e6)), party_id?: number, date = '2028-03-01') =>
  issueSale(db, admin, { doc_type: 'DDT', number, date, customer, party_id, lines: [{ article_code: 'V09-FICBEN', qty, allocations: [{ lot_id: lotId, location_id: loc('IT-001', 'S3'), qty }] }] }).doc_id;
const customer = (name: string, extra: any = {}) => parties.saveParty(db, admin, { name, roles: ['customer'], ...extra });
/** Vendita registrata prima della funzione: solo il nome, nessuna scheda */
const legacySale = (customer: string, number: string) =>
  insert(db, 'sales_docs', { doc_type: 'DDT', number, date: '2027-05-01', customer, status: 'emesso', created_at: nowIso() });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  setNow('2028-04-10');
  db = openDb(':memory:');
  seedBase(db);
  admin = loadUser(db, 1)!;
  saveVariety(db, admin, { code: 'FICBEN', botanical_name: 'Ficus benjamina', name_it: 'Ficus benjamina', family: 'Verdi' }, true);
  saveArticle(db, admin, { variety_code: 'FICBEN', container: 'V', diameter: 9 });
  lotId = ops.receivePurchase(db, admin, {
    date: '2027-01-10', site_code: 'IT-001', supplier: 'F', document: 'DDT 1',
    rows: [{ article_code: 'V09-FICBEN', qty: 5000, unit_price: 1, allocations: [{ location_id: loc('IT-001', 'S3'), qty: 5000 }] }],
  }).lots[0].id;
});
afterEach(() => vi.useRealTimers());

describe('Regole pure', () => {
  it('normalizza nomi e forme societarie, controlla la partita IVA, sceglie il testo sopra il colore', () => {
    expect(normName('Verdi Garden S.r.l.')).toBe('verdi garden srl');
    expect(normName('  verdi   garden  S R L ')).toBe('verdi garden srl');
    expect(normName('Rossi & figli s.n.c.')).toBe('rossi figli snc');
    expect(vatCheckIT('01234567897')).toBe(true);
    expect(vatCheckIT('01234567890')).toBe(false);
    expect(textOn('#f2c94c')).toBe('#000000');
    expect(textOn('#1f2933')).toBe('#ffffff');
    expect(colorDistance('#d64545', '#d64546')).toBeLessThan(1);
  });
});

describe('Collegamento dei documenti (§5, CL-R2, CL-R4)', () => {
  it('CL-T1: «Verdi Garden S.r.l.» si collega a «verdi garden srl»; con due «Rossi» il documento resta da collegare', () => {
    const verdi = customer('verdi garden srl');
    const a = sell('Verdi Garden S.r.l.');
    expect(one(db, 'SELECT party_id FROM sales_docs WHERE id = ?', a).party_id).toBe(verdi);
    customer('Rossi', { city: 'Catania' });
    customer('ROSSI', { city: 'Pistoia' });
    const b = sell('Rossi');
    expect(one(db, 'SELECT party_id FROM sales_docs WHERE id = ?', b).party_id).toBeNull();
    const u = cust.unlinked(db, admin);
    expect(u).toHaveLength(1);
    expect(u[0].candidates).toHaveLength(2);
  });

  it('CL-T2: una fattura XML ricevuta con partita IVA già presente si collega alla scheda esistente anche con il nome diverso', () => {
    const id = parties.saveParty(db, admin, { name: 'Imballaggi Sud', vat: '01234567897', roles: ['customer'] });
    const xml = `<?xml version="1.0" encoding="UTF-8"?><p:FatturaElettronica versione="FPR12" xmlns:p="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2">
      <FatturaElettronicaHeader><CedentePrestatore><DatiAnagrafici><IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>01234567897</IdCodice></IdFiscaleIVA>
      <Anagrafica><Denominazione>IMBALLAGGI DEL SUD S.R.L.</Denominazione></Anagrafica></DatiAnagrafici><Sede><Indirizzo>Via 1</Indirizzo><Nazione>IT</Nazione></Sede></CedentePrestatore></FatturaElettronicaHeader>
      <FatturaElettronicaBody><DatiGenerali><DatiGeneraliDocumento><TipoDocumento>TD01</TipoDocumento><Divisa>EUR</Divisa><Data>2028-03-31</Data><Numero>77</Numero><ImportoTotaleDocumento>122.00</ImportoTotaleDocumento></DatiGeneraliDocumento></DatiGenerali>
      <DatiBeniServizi><DettaglioLinee><NumeroLinea>1</NumeroLinea><Descrizione>Scatole</Descrizione><PrezzoTotale>100.00</PrezzoTotale><AliquotaIVA>22.00</AliquotaIVA></DettaglioLinee>
      <DatiRiepilogo><AliquotaIVA>22.00</AliquotaIVA><ImponibileImporto>100.00</ImponibileImporto><Imposta>22.00</Imposta></DatiRiepilogo></DatiBeniServizi></FatturaElettronicaBody></p:FatturaElettronica>`;
    const [r] = exp.importInvoices(db, admin, [{ name: 'f.xml', data: Buffer.from(xml) }]);
    expect(r.ok).toBe(true);
    expect(one(db, 'SELECT supplier_id FROM expense_docs WHERE id = ?', r.doc_id).supplier_id).toBe(id);
    const p = parties.getParty(db, id);
    expect(p.name).toBe('Imballaggi Sud');
    expect(p.is_supplier).toBe(1);
  });

  it('CL-T4: dopo il collegamento il nome scritto sul documento è identico, cambia solo party_id', () => {
    const doc = legacySale('Garden  Centro  s.r.l.', '1');
    const before = one(db, 'SELECT * FROM sales_docs WHERE id = ?', doc);
    const p = customer('Garden Centro SRL');
    cust.linkLegacyNames(db, admin);
    const after = one(db, 'SELECT * FROM sales_docs WHERE id = ?', doc);
    expect(after.customer).toBe(before.customer);
    expect(after.party_id).toBe(p);
    expect({ ...after, party_id: null }).toEqual({ ...before, party_id: null });
  });

  it('CL-T13: ripetere il collegamento dei dati vecchi non crea schede né collegamenti doppi', () => {
    legacySale('Bianchi Piante', '1');
    legacySale('bianchi piante', '2');
    customer('Neri'); customer('NERI');
    legacySale('Neri', '3');
    const first = cust.linkLegacyNames(db, admin);
    expect(first).toEqual({ linked: 2, created: 1, pending: 1 });
    const n = one(db, 'SELECT count(*) AS n FROM parties').n;
    const logs = one(db, "SELECT count(*) AS n FROM change_log WHERE table_name = 'sales_docs' AND field = 'party_id'").n;
    expect(cust.linkLegacyNames(db, admin)).toEqual({ linked: 0, created: 0, pending: 1 });
    expect(one(db, 'SELECT count(*) AS n FROM parties').n).toBe(n);
    expect(one(db, "SELECT count(*) AS n FROM change_log WHERE table_name = 'sales_docs' AND field = 'party_id'").n).toBe(logs);
    expect(all(db, "SELECT DISTINCT party_id FROM sales_docs WHERE customer LIKE 'bianchi%' COLLATE NOCASE")).toHaveLength(1);
  });
});

describe('Scheda (§2, CL-R3, CL-R9, CL-R11)', () => {
  it('CL-T3: partita IVA con cifra di controllo errata chiede conferma; una già usata da un\'altra scheda attiva è rifiutata', () => {
    expect(() => customer('A', { vat: '01234567890' })).toThrow(/non supera il controllo/);
    try { customer('A', { vat: '01234567890' }); } catch (e: any) { expect(e.status).toBe(409); }
    const a = customer('A', { vat: '01234567890', confirm_vat: true });
    expect(one(db, "SELECT note FROM change_log WHERE table_name = 'parties' AND record_id = ? AND field = 'vat'", String(a)).note).toMatch(/confermata/);
    customer('B', { vat: '01234567897' });
    expect(() => customer('C', { vat: '01234567897' })).toThrow(/è già di B/);
  });

  it('CL-T9: nota oltre 2.000 caratteri rifiutata; con l\'avviso il cliente scelto in vendita lo mostra e la vendita si emette', () => {
    const id = customer('Flora Export');
    expect(() => parties.saveNote(db, admin, id, { note: 'x'.repeat(2001) })).toThrow(/2000/);
    parties.saveNote(db, admin, id, { note: 'Vuole un doppio giro di film sul carrello', note_alert: true });
    expect(parties.getParty(db, id).alert).toBe('Vuole un doppio giro di film sul carrello');
    expect(parties.listParties(db, { role: 'customer' }).find((p: any) => p.id === id).alert).toMatch(/doppio giro/);
    const doc = sell('Flora Export', 5, '9', id);
    expect(one(db, 'SELECT status, party_id FROM sales_docs WHERE id = ?', doc)).toEqual({ status: 'emesso', party_id: id });
  });

  it('CL-T12: cambiare telefono e nota scrive due righe in change_log con prima e dopo', () => {
    const id = customer('Vivaio Blu', { phone: '095 111' });
    parties.saveParty(db, admin, { id, name: 'Vivaio Blu', roles: ['customer'], phone: '095 222' });
    parties.saveNote(db, admin, id, { note: 'Solo la mattina' });
    const rows = all(db, "SELECT field, before, after FROM change_log WHERE table_name = 'parties' AND record_id = ? ORDER BY id", String(id));
    expect(rows).toEqual([{ field: 'phone', before: '095 111', after: '095 222' }, { field: 'note', before: null, after: 'Solo la mattina' }]);
  });
});

describe('Unione (§8, CL-R5)', () => {
  it('CL-T5: unendo B in A passano DDT, vendite e prenotazioni, la nota va in coda, B è archiviata; un non admin riceve 403', () => {
    const a = customer('Garden A', { note: undefined });
    const b = customer('Garden A bis');
    parties.saveNote(db, admin, a, { note: 'Nota di A' });
    parties.saveNote(db, admin, b, { note: 'Nota di B' });
    sell('Garden A bis', 10, '1', b);
    ops.addReservation(db, admin, lotId, { customer: 'Garden A bis', party_id: b, qty: 5 });
    const causale = one(db, "SELECT id FROM ddt_causali WHERE kind = 'vendita'").id;
    ddt.registerDdt(db, admin, { direction: 'uscita', causale_id: causale, number: '50', date: '2028-03-02', site_code: 'IT-001', party_id: b, dest_country: 'IT', transport_by: 'mittente', pdf_url: '/uploads/x.pdf', lines: [{ article_code: 'V09-FICBEN', qty: 3, lots: [{ lot_id: lotId, location_id: loc('IT-001', 'S3') }] }] } as any);
    const op = userWith(['clienti', 'clienti_modifica']);
    expect(() => cust.mergeParties(db, op, { from_id: b, into_id: a })).toThrow(/amministratore/);
    cust.mergeParties(db, admin, { from_id: b, into_id: a });
    for (const t of ['sales_docs', 'reservations', 'ddts']) expect(one(db, `SELECT count(*) AS n FROM ${t} WHERE party_id = ?`, a).n).toBe(1);
    const pa = parties.getParty(db, a), pb = parties.getParty(db, b);
    expect(pa.note).toMatch(/^Nota di A[\s\S]*Nota di B$/);
    expect(pb.archived).toBe(1);
    expect(pb.merged_into).toBe(a);
    expect(cust.customerCard(db, admin, b)).toEqual({ redirect: a });
  });
});

describe('Legende (§6, CL-R6–R8)', () => {
  const pay = () => {
    const id = legends.createPaymentsLegend(db, admin);
    const items = Object.fromEntries(all(db, 'SELECT id, name FROM party_legend_items WHERE legend_id = ?', id).map((r) => [r.name, r.id]));
    return { id, items };
  };

  it('CL-T6: assegnare «In ritardo» a un cliente «Puntuale» sostituisce la voce e scrive il passaggio', () => {
    const { id, items } = pay();
    const c = customer('Cliente 1');
    legends.setValue(db, admin, c, id, items['Puntuale']);
    legends.setValue(db, admin, c, id, items['In ritardo']);
    expect(all(db, 'SELECT item_id FROM party_legend_values WHERE party_id = ?', c)).toEqual([{ item_id: items['In ritardo'] }]);
    const h = cust.history(db, admin, c, { types: 'legenda' }).rows;
    expect(h[0].text).toBe('Pagamenti: da Puntuale a In ritardo');
  });

  it('CL-T7: impostare «Settore» come principale toglie il ruolo a «Pagamenti»', () => {
    const { id } = pay();
    expect(one(db, 'SELECT is_main FROM party_legends WHERE id = ?', id).is_main).toBe(1);
    const s = legends.saveLegend(db, admin, { name: 'Settore', is_main: true });
    expect(all(db, 'SELECT id FROM party_legends WHERE is_main = 1')).toEqual([{ id: s }]);
  });

  it('CL-T8: una voce archiviata resta sul cliente ma non si assegna ad altri; si cancella solo una voce mai usata', () => {
    const { id, items } = pay();
    const c1 = customer('Cliente 1'), c2 = customer('Cliente 2');
    legends.setValue(db, admin, c1, id, items['Da verificare']);
    legends.saveItem(db, admin, { id: items['Da verificare'], archived: true });
    expect(legends.valuesOf(db, c1)[0]).toMatchObject({ name: 'Da verificare', archived: 1 });
    expect(() => legends.setValue(db, admin, c2, id, items['Da verificare'])).toThrow(/archiviata/);
    expect(() => legends.deleteItem(db, admin, items['Da verificare'])).toThrow(/assegnata/);
    legends.deleteItem(db, admin, items['In ritardo']);
    expect(one(db, 'SELECT 1 AS x FROM party_legend_items WHERE id = ?', items['In ritardo'])).toBeUndefined();
    // Assegnata e poi tolta: resta «usata»
    legends.setValue(db, admin, c2, id, items['Puntuale']);
    legends.setValue(db, admin, c2, id, null);
    expect(() => legends.deleteItem(db, admin, items['Puntuale'])).toThrow(/assegnata/);
  });

  it('due colori quasi uguali nella stessa legenda avvisano senza bloccare', () => {
    const { id } = pay();
    const r = legends.saveItem(db, admin, { legend_id: id, name: 'Quasi rosso', color: '#d84747' });
    expect(r.id).toBeGreaterThan(0);
    expect(r.warnings[0]).toMatch(/In ritardo/);
  });
});

describe('Storico e riepilogo (§4, CL-R10, CL-R12)', () => {
  it('CL-T10: con «clienti» ma senza i permessi delle spese le fatture ricevute non compaiono nello storico', () => {
    const id = customer('Fornitore e cliente', { roles: ['customer', 'supplier'] });
    exp.createExpenseDoc(db, admin, { supplier_id: id, doc_type: 'fattura', number: '12', date: '2028-02-01', taxable: 100, vat: 22 });
    sell('Fornitore e cliente', 5, '1', id);
    expect(cust.history(db, admin, id).rows.map((r) => r.type)).toContain('fattura_ricevuta');
    const viewer = userWith(['clienti']);
    const h = cust.history(db, viewer, id).rows.map((r) => r.type);
    expect(h).toContain('vendita');
    expect(h).not.toContain('fattura_ricevuta');
    expect(cust.customerCard(db, viewer, id).expenses).toBeNull();
  });

  it('CL-T11: una vendita annullata non conta nei pezzi ma compare nello storico come «Annullata»', () => {
    const id = customer('Garden Sud');
    sell('Garden Sud', 100, '1', id);
    const d2 = sell('Garden Sud', 40, '2', id);
    cancelSale(db, admin, d2, 'Errore');
    expect(cust.summary(db, id).pieces_year).toBe(100);
    const h = cust.history(db, admin, id).rows;
    expect(h.some((r) => r.type === 'annullata' && r.text === 'Annullata: DDT 2')).toBe(true);
    const list = cust.listCustomers(db, admin, {}).rows.find((r) => r.id === id)!;
    expect(list.pieces_12m).toBe(100);
    expect(list.last?.label).toBe('DDT 1');
  });
});

describe('Permessi (§9)', () => {
  it('CL-T14: senza «clienti» le API rispondono 403; senza «clienti_legende» non si crea una legenda', () => {
    const op = userWith(['vendite']);
    expect(() => cust.listCustomers(db, op, {})).toThrow(/Operazione non permessa/);
    expect(() => cust.history(db, op, customer('X'), {})).toThrow(/Operazione non permessa/);
    const editor = userWith(['clienti', 'clienti_modifica'], 'ed');
    expect(() => legends.saveLegend(db, editor, { name: 'Settore' })).toThrow(/legende/);
    // Chi vende può creare una scheda con il solo nome dal modulo
    expect(parties.saveParty(db, op, { name: 'Nuovo dal banco', roles: ['customer'] })).toBeGreaterThan(0);
  });
});
