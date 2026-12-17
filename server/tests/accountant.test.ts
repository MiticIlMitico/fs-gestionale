// Commercialista: un test per ogni prova CM-T1…CM-T9 di docs/analisi/modifiche-commercialista.md §10
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { openDb, DB, one, all, insert } from '../db.js';
import { seedBase } from '../seed.js';
import { loadUser, hashPassword } from '../services/auth.js';
import { nowIso } from '../services/core.js';
import { User } from '../domain/permissions.js';
import * as ops from '../services/ops.js';
import { saveVariety, saveArticle } from '../services/master.js';
import { issueSale } from '../services/sales.js';
import * as ddt from '../services/ddt.js';
import * as sh from '../services/shipments.js';
import * as exp from '../services/expenses.js';
import * as acc from '../services/accountant.js';
import * as invoicing from '../services/invoicing/index.js';
import { saveParty } from '../services/parties.js';
import { readZip, parseFatturaPA } from '../domain/fatturapa.js';
import { writeFatturaPA, DEFAULT_VAT_CASES, InvoiceToWrite } from '../domain/fatturapaWrite.js';

let db: DB;
let admin: User;
let uploads: string;
const PDF = '/uploads/ddt-scansione.pdf';
const setNow = (iso: string) => vi.setSystemTime(new Date(`${iso}T12:00:00`));
const loc = (site: string, code: string) => one(db, 'SELECT id FROM locations WHERE site_code = ? AND code = ? AND parent_id IS NULL', site, code).id as number;
const causale = (kind: string) => one(db, 'SELECT id FROM ddt_causali WHERE kind = ?', kind).id as number;
let acct: User | null = null;
const accountant = () => {
  if (acct) return acct;
  const pid = one(db, "SELECT id FROM profiles WHERE name = 'Commercialista'").id;
  const uid = insert(db, 'users', { username: 'studio', full_name: 'Studio', password_hash: hashPassword('xxxxxx'), profile_id: pid, active: 1, created_at: nowIso() });
  return (acct = loadUser(db, uid)!);
};
const receive = (qty = 500) =>
  ops.receivePurchase(db, admin, { date: '2027-01-05', site_code: 'IT-001', supplier: 'Vivai Verdi', document: 'DDT 9', rows: [{ article_code: 'V14-FICBEN', qty, unit_price: 2, allocations: [{ location_id: loc('IT-001', 'S3'), qty }] }] }).lots[0];
const sale = (lotId: number, number: string, date: string, customer = 'Garden Center Rossi', party_id?: number) =>
  issueSale(db, admin, { doc_type: 'DDT', number, date, customer, party_id, lines: [{ article_code: 'V14-FICBEN', qty: 10, allocations: [{ lot_id: lotId, location_id: loc('IT-001', 'S3'), qty: 10 }] }] }).doc_id as number;
const upload = (name: string, data: string | Buffer) => {
  fs.writeFileSync(path.join(uploads, name), data);
  return `/uploads/${name}`;
};
const SELLER: InvoiceToWrite['seller'] = { name: 'Vivaio di prova', vat: '01234567897', address: 'Via dei Vivai 1', zip: '51100', city: 'Pistoia', province: 'PT' };
const xmlFor = (number: string, date: string, buyer: string, buyerVat: string | null, country = 'IT', total = 100) =>
  writeFatturaPA({
    progressive: '00001', seller: SELLER, number, date, vat_case: country === 'IT' ? DEFAULT_VAT_CASES[0] : DEFAULT_VAT_CASES[1],
    buyer: { name: buyer, vat: buyerVat, country, address: 'Via 1', zip: '50100', city: 'Firenze' }, lines: [{ description: 'V14-FICBEN', qty: 10, unit_price: total / 10 }],
  });
const nlDdt = (lotId: number, number = '300') =>
  ddt.registerDdt(db, admin, {
    direction: 'uscita', causale_id: causale('vendita'), number, date: '2027-03-03', site_code: 'IT-001', party: { name: 'Tuinen BV', country: 'NL', vat: 'NL123456789B01' },
    dest_country: 'NL', transport_by: 'vettore', carrier_name: 'Trasporti Neri', packages: '4 carrelli CC', gross_weight: 820,
    pdf_url: PDF, lines: [{ article_code: 'V14-FICBEN', qty: 200, passport_code: 'IT-PT-0001-A', lots: [{ lot_id: lotId, location_id: loc('IT-001', 'S3') }] }],
  } as any);
const docOf = (shipmentId: number, code: string) =>
  one(db, 'SELECT sd.* FROM shipment_docs sd JOIN doc_types t ON t.id = sd.doc_type_id WHERE sd.shipment_id = ? AND t.code = ?', shipmentId, code);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  setNow('2027-04-10');
  uploads = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-acc-'));
  process.env.SECRET_KEY_FILE = path.join(uploads, 'secret.key');
  acct = null;
  db = openDb(':memory:');
  seedBase(db);
  admin = loadUser(db, 1)!;
  saveVariety(db, admin, { code: 'FICBEN', botanical_name: 'Ficus benjamina', name_it: 'Ficus benjamina', family: 'Verdi' }, true);
  saveArticle(db, admin, { variety_code: 'FICBEN', container: 'V', diameter: 14 });
});
afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(uploads, { recursive: true, force: true });
});

describe('Pagina e zip del commercialista (§4.1)', () => {
  it('CM-T1: il profilo Commercialista scarica lo zip e il download resta registrato; vendere o annullare un DDT dà 403 (CM-R1)', async () => {
    const lot = receive();
    const u = accountant();
    const z = await acc.accountantZip(db, u, { from: '2027-01-01', to: '2027-01-31' }, uploads);
    expect(z.file.subarray(0, 2).toString()).toBe('PK');
    expect(one(db, 'SELECT * FROM accountant_downloads')).toMatchObject({ user_id: u.id, period_from: '2027-01-01', period_to: '2027-01-31' });
    const status = (f: () => unknown) => { try { f(); } catch (e: any) { return e.status; } return 200; };
    expect(status(() => issueSale(db, u, { doc_type: 'DDT', number: '1', date: '2027-01-10', customer: 'X', lines: [{ article_code: 'V14-FICBEN', qty: 1, allocations: [{ lot_id: lot.id, location_id: loc('IT-001', 'S3'), qty: 1 }] }] }))).toBe(403);
    const d = nlDdt(lot.id);
    expect(status(() => ddt.cancelDdt(db, u, d.id, 'prova'))).toBe(403);
    expect(acc.setAccounting).toBeDefined();
  });

  it('CM-T2: lo zip del mese ha fatture emesse e ricevute con il nome AAAA-MM-GG_numero_controparte e elenco.csv con una riga per file', async () => {
    const lot = receive();
    const s = sale(lot.id, '12', '2027-01-15');
    const url = upload('f1.xml', xmlFor('FV-3', '2027-01-20', 'Garden Center Rossi', null));
    acc.attachSaleInvoice(db, admin, { doc_ids: [s], url, xml: fs.readFileSync(path.join(uploads, 'f1.xml'), 'utf8') });
    const pdf = upload('r1.pdf', '%PDF-1.4 prova');
    exp.createExpenseDoc(db, admin, { supplier_name: 'Imballaggi Toscana', doc_type: 'fattura', number: 'A/77', date: '2027-01-22', taxable: 100, vat: 22, total: 122, pdf_url: pdf, lines: [{ description: 'Scatole', amount: 100, vat_rate: 22 }] } as any);
    const z = await acc.accountantZip(db, accountant(), { from: '2027-01-01', to: '2027-01-31' }, uploads);
    const files = readZip(z.file);
    // readZip toglie le cartelle: i percorsi completi si leggono nell'indice dello zip (nomi non compressi)
    const raw = z.file.toString('utf8');
    expect(raw).toContain('emesse/2027-01-20_FV-3_Garden_Center_Rossi.xml');
    expect(raw).toContain('ricevute/2027-01-22_A_77_Imballaggi_Toscana.pdf');
    const names = files.map((f) => f.name);
    const csv = files.find((f) => f.name === 'elenco.csv')!.data.toString('utf8');
    expect(csv.trim().split('\n')).toHaveLength(1 + 2);
    expect(names).toContain('elenco.xlsx');
  });
});

describe('Fatture ricevute (§4.2)', () => {
  it('CM-T3: la stessa fattura XML caricata dalle spese generali e dal parco macchine è rifiutata la seconda volta (CM-R2)', () => {
    const xml = writeFatturaPA({ progressive: '1', seller: { ...SELLER, name: 'Officina Rossi', vat: '01234567897' }, buyer: { name: 'Vivaio', vat: '07643520567', country: 'IT', address: 'Via 2', zip: '51100', city: 'Pistoia' }, number: 'OF-5', date: '2027-02-01', vat_case: DEFAULT_VAT_CASES[0], lines: [{ description: 'Tagliando', qty: 1, unit_price: 200 }] });
    const imballaggi = one(db, "SELECT id FROM expense_categories WHERE code = 'imballaggi'").id;
    const first = exp.importInvoices(db, admin, [{ name: 'a.xml', data: Buffer.from(xml) }], undefined, { category_id: imballaggi });
    expect(first).toMatchObject([{ ok: true }]);
    expect(one(db, 'SELECT category_id FROM expense_docs').category_id).toBe(imballaggi);
    const second = exp.importInvoices(db, admin, [{ name: 'b.xml', data: Buffer.from(xml) }]);
    expect(second).toMatchObject([{ ok: false, error: expect.stringMatching(/già registrato/) }]);
  });

  it('CM-T4: una fattura di imballaggi entra nell\'archivio con la categoria e non va nei costi dei mezzi', () => {
    const cat = one(db, "SELECT id FROM expense_categories WHERE code = 'imballaggi'").id;
    const id = exp.createExpenseDoc(db, admin, { supplier_name: 'Imballaggi Toscana', doc_type: 'fattura', number: 'A/78', date: '2027-02-03', taxable: 50, vat: 11, total: 61, category_id: cat, lines: [{ description: 'Scatole', amount: 50, vat_rate: 22 }] } as any);
    const list = exp.listExpenseDocs(db, accountant(), { category_id: String(cat) });
    expect(list.map((d: any) => d.id)).toEqual([id]);
    expect(list[0].category_name).toBe('Imballaggi');
    expect(all(db, 'SELECT * FROM fleet_costs')).toHaveLength(0);
    expect(all(db, 'SELECT not_fleet FROM expense_doc_lines WHERE doc_id = ?', id).every((l) => l.not_fleet === 1)).toBe(true);
    acc.setAccounting(db, accountant(), id, true);
    expect(one(db, 'SELECT accounting_status FROM expense_docs WHERE id = ?', id).accounting_status).toBe('registrata');
    expect(one(db, "SELECT * FROM change_log WHERE table_name = 'expense_docs' AND field = 'accounting_status'")).toBeTruthy();
  });
});

describe('Fattura allegata, CMR e fascicolo UE (§4.3, §4.4)', () => {
  it('CM-T5: con l\'XML allegato a un DDT di vendita numero e data si leggono dal file; un cliente diverso dà un avviso', () => {
    const lot = receive();
    const s = sale(lot.id, '20', '2027-02-10');
    const xml = xmlFor('FV-9', '2027-02-28', 'Floricoltura Bianchi', null);
    const r = acc.attachSaleInvoice(db, admin, { doc_ids: [s], url: upload('f9.xml', xml), xml });
    expect(r).toMatchObject({ invoice_ref: 'FV-9', invoice_date: '2027-02-28', total: 110 });
    expect(r.warnings.join()).toMatch(/Floricoltura Bianchi/);
    expect(one(db, 'SELECT invoice_ref, invoice_date FROM sales_docs WHERE id = ?', s)).toEqual({ invoice_ref: 'FV-9', invoice_date: '2027-02-28' });
    const ok = sale(lot.id, '21', '2027-02-11');
    const xml2 = xmlFor('FV-10', '2027-02-28', 'Garden Center Rossi', null);
    expect(acc.attachSaleInvoice(db, admin, { doc_ids: [ok], url: upload('f10.xml', xml2), xml: xml2 }).warnings).toEqual([]);
  });

  it('CM-T6: il PDF del CMR di un DDT verso l\'Olanda ha mittente, destinatario, vettore, colli e numero del DDT', async () => {
    const lot = receive();
    const d = nlDdt(lot.id, '301');
    const data = acc.cmrData(db, admin, d.id);
    expect(data.number).toBe('CMR-2027-001');
    expect(data).toMatchObject({ consignee: expect.stringContaining('Tuinen BV'), carrier: expect.stringContaining('Trasporti Neri'), packages: '4 carrelli CC' });
    expect(data.documents).toMatch(/DDT 301/);
    expect(data.documents).toMatch(/IT-PT-0001-A/);
    const pdf = await acc.cmrPdf(db, admin, d.id);
    const raw = pdf.file.toString('latin1');
    expect(raw.startsWith('%PDF')).toBe(true);
    // Il numero resta lo stesso alle stampe successive
    expect(acc.cmrData(db, admin, d.id).number).toBe('CMR-2027-001');
  });

  it('CM-T7: un fascicolo UE senza CMR firmato non è completo; con CMR e documenti obbligatori sì; la prova del pagamento è facoltativa (CM-R7)', () => {
    const lot = receive();
    const d = nlDdt(lot.id, '302');
    const s = sh.createShipment(db, admin, { country: 'NL', planned_departure: '2027-03-10', ddt_ids: [d.id] });
    const bon = docOf(s.id, 'bonifico');
    expect(bon).toMatchObject({ mandatory: 0, status: 'mancante' });
    for (const code of ['vies', 'passaporto']) sh.receiveDoc(db, admin, docOf(s.id, code).id, { date: '2027-03-09' });
    sh.departShipment(db, admin, s.id, { date: '2027-03-10' });
    ddt.invoiceDdt(db, admin, d.id, { invoice_number: 'F-IC-4', invoice_date: '2027-03-31' });
    for (const code of ['fattura_vettore', 'intrastat']) sh.receiveDoc(db, admin, docOf(s.id, code).id, { date: '2027-04-05' });
    expect(sh.arriveShipment(db, admin, s.id, { date: '2027-03-12' }).status).not.toBe('completo');
    const o = acc.overview(db, admin, { from: '2027-03-01', to: '2027-03-31' });
    expect(o.missing.map((m) => m.text).join()).toMatch(/manca CMR firmato/);
    sh.receiveDoc(db, admin, docOf(s.id, 'cmr').id, { date: '2027-04-06' });
    expect(one(db, 'SELECT status FROM shipments WHERE id = ?', s.id).status).toBe('completo');
  });
});

describe('Fatturazione: bozze e XML (§4.5, §4.6)', () => {
  it('CM-T8: l\'XML di una cessione art. 41 si rilegge con stessi totali, partita IVA del cliente e nessuna IVA', () => {
    const xml = xmlFor('FV-IC-1', '2027-03-31', 'Tuinen BV', 'NL123456789B01', 'NL', 1840);
    const p = parseFatturaPA(xml);
    expect(p.buyer).toMatchObject({ name: 'Tuinen BV', vat: 'NL123456789B01', country: 'NL' });
    expect(p.docs[0]).toMatchObject({ number: 'FV-IC-1', date: '2027-03-31', taxable: 1840, vat: 0, total: 1840 });
    expect(p.docs[0].lines[0].vat_rate).toBe(0);
    expect(xml).toMatch(/<Natura>N3\.2<\/Natura>/);
    // Senza partita IVA del cliente non si genera
    expect(() => xmlFor('X', '2027-03-31', 'Tuinen BV', null, 'NL')).toThrow(/partita IVA del cliente/);
  });

  it('CM-T9: con l\'adattatore di prova si crea solo una bozza; il collegamento non restituisce mai la chiave (CM-R5, CM-R6)', async () => {
    const lot = receive();
    const pid = saveParty(db, admin, { name: 'Tuinen BV', country: 'NL', vat: 'NL123456789B01', roles: ['customer'] } as any);
    const s = sale(lot.id, '40', '2027-03-01', 'Tuinen BV', typeof pid === 'number' ? pid : (pid as any).id);
    const token = 'segreto-di-prova-123456';
    const c = await invoicing.connect(db, admin, { provider: 'prova', secret: token });
    expect(JSON.stringify(c)).not.toContain(token);
    expect(JSON.stringify(invoicing.status(db, admin))).not.toContain(token);
    expect(one(db, 'SELECT secret_enc FROM invoicing_connections').secret_enc).not.toContain(token);
    expect(JSON.stringify(all(db, 'SELECT * FROM change_log'))).not.toContain(token);
    const before = invoicing.fakeAdapter.drafts.length;
    const r = await invoicing.createDraft(db, admin, { provider: 'prova', sale_doc_id: s });
    expect(r.status).toBe('bozza');
    expect(invoicing.fakeAdapter.drafts.length).toBe(before + 1);
    expect(Object.keys(invoicing.fakeAdapter)).not.toContain('send');
    expect(one(db, 'SELECT * FROM invoicing_drafts')).toMatchObject({ status: 'bozza', sdi_status: null, number: null });
  });
});
