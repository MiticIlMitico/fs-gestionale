// Registro DDT e spedizioni estero: un test per ogni prova DDT-T1…DDT-T19 di docs/specifiche/specifiche-registro-ddt.md §11
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { openDb, DB, one, all, insert, run } from '../db.js';
import { seedBase } from '../seed.js';
import { loadUser, hashPassword } from '../services/auth.js';
import { nowIso, stockOf } from '../services/core.js';
import { User, Permission } from '../domain/permissions.js';
import * as ops from '../services/ops.js';
import { saveVariety, saveArticle, updateSite } from '../services/master.js';
import { issueSale, cancelSale } from '../services/sales.js';
import * as ddt from '../services/ddt.js';
import * as sh from '../services/shipments.js';
import { invoiceAlert, pickRule, docDueDate } from '../domain/ddt.js';

let db: DB;
let admin: User;
const PDF = '/uploads/ddt-scansione.pdf';
const setNow = (iso: string) => vi.setSystemTime(new Date(`${iso}T12:00:00`));
const loc = (site: string, code: string) => one(db, 'SELECT id FROM locations WHERE site_code = ? AND code = ? AND parent_id IS NULL', site, code).id as number;
const causale = (kind: string) => one(db, 'SELECT id FROM ddt_causali WHERE kind = ?', kind).id as number;
function userWith(perms: Permission[], name = 'op') {
  const pid = insert(db, 'profiles', { name: `P-${name}`, is_admin: 0 });
  perms.forEach((p) => insert(db, 'profile_permissions', { profile_id: pid, perm: p }));
  const uid = insert(db, 'users', { username: name, full_name: name, password_hash: hashPassword('xxxxxx'), profile_id: pid, active: 1, created_at: nowIso() });
  return loadUser(db, uid)!;
}
const receive = (qty = 500, site = 'IT-001', area = 'S3', date = '2027-02-01') =>
  ops.receivePurchase(db, admin, { date, site_code: site, supplier: 'Vivai Verdi', document: 'DDT 9', rows: [{ article_code: 'V14-FICBEN', qty, unit_price: 2, allocations: [{ location_id: loc(site, area), qty }] }] }).lots[0];

/** DDT di vendita (Esempio A): 4 carrelli di V14-FICBEN dal lotto, verso un cliente in Italia o all'estero */
function saleDdt(lotId: number, inp: Partial<{ number: string; date: string; country: string; customer: string; qty: number; pdf: string | null }> = {}) {
  return ddt.registerDdt(db, admin, {
    direction: 'uscita', causale_id: causale('vendita'), number: inp.number ?? '245', date: inp.date ?? '2027-03-03', site_code: 'IT-001',
    party: { name: inp.customer ?? (inp.country && inp.country !== 'IT' ? 'Tuinen BV' : 'Garden Center Rossi'), country: inp.country ?? 'IT' },
    dest_country: inp.country ?? 'IT', transport_by: 'vettore', carrier_name: 'Trasporti Neri', packages: '4 carrelli CC',
    pdf_url: inp.pdf === undefined ? PDF : inp.pdf, lines: [{ article_code: 'V14-FICBEN', qty: inp.qty ?? 200, passport_code: 'IT-PT-0001-A', lots: [{ lot_id: lotId, location_id: loc('IT-001', 'S3') }] }],
  } as any);
}
const incoming = (number: string, supplier: string) =>
  ddt.registerDdt(db, admin, {
    direction: 'ingresso', causale_id: causale('acquisto'), number, date: '2027-03-10', site_code: 'IT-002', party: { name: supplier },
    transport_by: 'mittente', pdf_url: PDF, lines: [{ description: 'Vasi ø5 neri', qty: 1000 }],
  });
/** Fascicolo con un DDT già collegato */
function shipment(country: string, planned: string, lotId: number, number = '300') {
  const d = saleDdt(lotId, { number, country, date: planned < '2027-03-03' ? planned : '2027-03-03' });
  return { ...sh.createShipment(db, admin, { country, planned_departure: planned, ddt_ids: [d.id] }), ddt_id: d.id };
}
const docOf = (shipmentId: number, code: string) =>
  one(db, 'SELECT sd.* FROM shipment_docs sd JOIN doc_types t ON t.id = sd.doc_type_id WHERE sd.shipment_id = ? AND t.code = ?', shipmentId, code);
const docCodes = (shipmentId: number) =>
  all(db, "SELECT t.code FROM shipment_docs sd JOIN doc_types t ON t.id = sd.doc_type_id WHERE sd.shipment_id = ? AND sd.status <> 'non_necessario' ORDER BY t.code", shipmentId).map((x) => x.code);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  setNow('2028-04-10');
  db = openDb(':memory:');
  seedBase(db);
  admin = loadUser(db, 1)!;
  saveVariety(db, admin, { code: 'FICBEN', botanical_name: 'Ficus benjamina', name_it: 'Ficus benjamina', family: 'Verdi' }, true);
  saveArticle(db, admin, { variety_code: 'FICBEN', container: 'V', diameter: 14 });
});
afterEach(() => vi.useRealTimers());

describe('Registro (§2)', () => {
  it('DDT-T1: DDT in uscita senza PDF rifiutato (DDT-R1)', () => {
    const lot = receive();
    expect(() => saleDdt(lot.id, { pdf: null })).toThrow(/PDF.*DDT-R1/);
    expect(saleDdt(lot.id).id).toBeGreaterThan(0);
  });

  it('DDT-T2: il DDT 245/2027 in uscita registrato due volte: il secondo è rifiutato (DDT-R2)', () => {
    const lot = receive();
    saleDdt(lot.id);
    expect(() => saleDdt(lot.id, { customer: 'Altro cliente' })).toThrow(/245\/2027.*DDT-R2/);
    // L'anno dopo lo stesso numero è libero
    expect(saleDdt(lot.id, { date: '2028-01-10' }).id).toBeGreaterThan(0);
  });

  it('DDT-T3: lo stesso numero 1188/2027 da due fornitori diversi: entrambi accettati (DDT-R2)', () => {
    incoming('1188', 'Vivai Bianchi');
    incoming('1188', 'Vasi Italia srl');
    expect(() => incoming('1188', 'Vivai Bianchi')).toThrow(/DDT-R2/);
    expect(all(db, "SELECT id FROM ddts WHERE number = '1188'")).toHaveLength(2);
  });

  it('DDT-T4: DDT di vendita con lotto indicato: giacenza invariata finché non si fattura (DDT-R3) · Esempio A', () => {
    const lot = receive();
    const d = saleDdt(lot.id);
    expect(stockOf(db, lot.id)).toBe(500);
    expect(ddt.lotTraceability(db, lot.id).outgoing_unbilled).toBe(200);
    // La fatturazione (Vendite) parte dal DDT con lotti e posizioni già scelti
    const pre = ddt.salePrefill(db, admin, [d.id]);
    expect(pre.lines[0].allocations[0]).toMatchObject({ lot_id: lot.id, location_id: loc('IT-001', 'S3'), qty: 200 });
    const sale = issueSale(db, admin, { doc_type: 'Fattura', number: 'F-88', date: '2027-03-31', customer: pre.customer!, lines: pre.lines as any, ddt_ids: pre.ddt_ids });
    expect(stockOf(db, lot.id)).toBe(300);
    expect(one(db, 'SELECT status, invoice_number, sale_doc_id FROM ddts WHERE id = ?', d.id)).toEqual({ status: 'fatturato', invoice_number: 'Fattura F-88', sale_doc_id: sale.doc_id });
    expect(ddt.lotTraceability(db, lot.id).outgoing_unbilled).toBe(0);
    // Annullata la fattura, il DDT torna da fatturare
    cancelSale(db, admin, sale.doc_id, 'Errore');
    expect(one(db, 'SELECT status FROM ddts WHERE id = ?', d.id).status).toBe('registrato');
  });

  it('DDT-T5: annullo senza motivo rifiutato; con motivo resta nel registro come Annullato (DDT-R5)', () => {
    const d = saleDdt(receive().id);
    expect(() => ddt.cancelDdt(db, admin, d.id, '')).toThrow(/DDT-R5/);
    ddt.cancelDdt(db, admin, d.id, 'Emesso per errore');
    expect(ddt.listDdts(db, admin, { status: 'annullato' })).toHaveLength(1);
    expect(one(db, 'SELECT status, cancel_reason FROM ddts WHERE id = ?', d.id)).toEqual({ status: 'annullato', cancel_reason: 'Emesso per errore' });
    // Il numero di un DDT annullato si può registrare di nuovo
    expect(saleDdt(receive().id).id).toBeGreaterThan(d.id);
  });

  it('DDT-T6: utente normale modifica la quantità di un DDT fatturato: rifiutato (DDT-R6)', () => {
    const lot = receive();
    const d = saleDdt(lot.id);
    ddt.invoiceDdt(db, admin, d.id, { invoice_number: 'F-12', invoice_date: '2027-03-31' });
    const office = userWith(['ddt'], 'ufficio');
    const lines = [{ article_code: 'V14-FICBEN', qty: 150, lots: [{ lot_id: lot.id }] }];
    expect(() => ddt.updateDdt(db, office, d.id, { lines } as any)).toThrow(/DDT-R6/);
    // Note e allegati sì
    expect(ddt.updateDdt(db, office, d.id, { notes: 'Consegnato al magazzino B' }).changed).toEqual(['notes']);
    ddt.addDdtAttachment(db, office, d.id, { url: '/uploads/firma.jpg' });
    // L'amministratore, con il motivo, e resta nello storico (DDT-R21)
    expect(() => ddt.updateDdt(db, admin, d.id, { lines } as any)).toThrow(/motivo/);
    ddt.updateDdt(db, admin, d.id, { lines, reason: 'Quantità sbagliata in registrazione' } as any);
    expect(one(db, 'SELECT qty FROM ddt_lines WHERE ddt_id = ?', d.id).qty).toBe(150);
    expect(one(db, "SELECT note FROM change_log WHERE table_name = 'ddts' AND field = 'righe'").note).toBe('Quantità sbagliata in registrazione');
    expect(all(db, "SELECT name FROM attachments WHERE object_type = 'ddt' AND object_id = ? ORDER BY id", d.id).map((a) => a.name)).toEqual(['DDT-uscita-2027-245.pdf', 'DDT-uscita-2027-245-2.jpg']);
  });

  it('DDT-T7: DDT di vendita del 3 marzo non fatturato: avviso il 1° aprile, scaduto il 16 (DDT-R7)', () => {
    expect(invoiceAlert('2027-03-03', '2027-03-31').state).toBe('ok');
    expect(invoiceAlert('2027-03-03', '2027-04-01').state).toBe('avviso');
    expect(invoiceAlert('2027-03-03', '2027-04-15').state).toBe('avviso');
    expect(invoiceAlert('2027-03-03', '2027-04-16').state).toBe('scaduto');
    saleDdt(receive().id);
    expect(sh.ddtDeadlines(db, admin, {}, '2027-04-01').items[0]).toMatchObject({ kind: 'fattura', state: 'avviso', due: '2027-04-15' });
    expect(sh.ddtDeadlines(db, admin, {}, '2027-04-16').items[0]).toMatchObject({ kind: 'fattura', state: 'scaduto' });
  });

  it('DDT-T8: DDT con consegna in NL senza fascicolo: fatturarlo è rifiutato (DDT-R8)', () => {
    const lot = receive();
    const d = saleDdt(lot.id, { country: 'NL' });
    expect(() => ddt.invoiceDdt(db, admin, d.id, { invoice_number: 'F-1' })).toThrow(/fascicolo.*DDT-R8/);
    expect(() => ddt.salePrefill(db, admin, [d.id])).toThrow(/DDT-R8/);
    const s = sh.createShipment(db, admin, { country: 'NL', planned_departure: '2027-03-05', ddt_ids: [d.id] });
    expect(s.code).toBe('SP-2027-001');
    ddt.invoiceDdt(db, admin, d.id, { invoice_number: 'F-1', invoice_date: '2027-03-31' });
    // Un DDT sta in un solo fascicolo
    const s2 = sh.createShipment(db, admin, { country: 'NL', planned_departure: '2027-03-06', party_name: 'Tuinen BV' });
    expect(() => sh.linkDdts(db, admin, s2.id, [d.id])).toThrow(/un solo fascicolo/);
  });
});

describe('Fascicoli e regole per paese (§3, §4)', () => {
  it('DDT-T9: fascicolo GB con partenza 20/04/2027: regola §4.3, 10 documenti (DDT-R10)', () => {
    const s = shipment('GB', '2027-04-20', receive().id);
    const detail = sh.shipmentDetail(db, admin, s.id);
    expect(detail.rule.name).toBe('Regno Unito (Gran Bretagna)');
    expect(detail.docs).toHaveLength(10);
    expect(docOf(s.id, 'ddt').status).toBe('ricevuto'); // il DDT collegato
    expect(detail.code).toMatch(/^SP-2027-\d{3}$/);
    expect(pickRule(all(db, 'SELECT * FROM country_rules'), 'NL', '2027-04-20')!.country).toBe('UE');
  });

  it('DDT-T10: partenza prevista spostata dal 25/02/2028 al 03/03/2028: nuova regola, documenti nuovi, ricevuti tenuti, avviso (DDT-R10)', () => {
    const s = shipment('GB', '2028-02-25', receive().id);
    sh.receiveDoc(db, admin, docOf(s.id, 'mrn').id, { number: '27IT000000001', date: '2028-02-20' });
    const r = sh.updateShipment(db, admin, s.id, { planned_departure: '2028-03-03' });
    expect(r.warning).toMatch(/dal 1° marzo 2028|Regno Unito dal/);
    const d = sh.shipmentDetail(db, admin, s.id);
    expect(d.rule.valid_from).toBe('2028-03-01');
    expect(docOf(s.id, 'mrn').status).toBe('ricevuto');
    expect(docOf(s.id, 'packing_list').status).toBe('mancante');
    expect(docOf(s.id, 'cert_fito')).toMatchObject({ status: 'non_necessario' });
    expect(docOf(s.id, 'cert_fito').reason).toMatch(/Non richiesto dalla regola/);
    expect(docCodes(s.id)).toEqual(['cmr', 'ddt', 'fattura_commerciale', 'fattura_vettore', 'mrn', 'notifica_alto_rischio', 'packing_list', 'passaporto', 'uscita_conclusa']);
  });

  it('DDT-T11: due regole GB con periodi sovrapposti: rifiutato (DDT-R11)', () => {
    expect(() => sh.saveRule(db, admin, { country: 'GB', name: 'GB nuova', valid_from: '2028-01-01', docs: [] })).toThrow(/DDT-R11/);
    expect(sh.saveRule(db, admin, { country: 'CH', name: 'Svizzera', valid_from: '2027-01-01', docs: [{ type_code: 'ddt', moment: 'prima' }] })).toBeGreaterThan(0);
  });

  it('DDT-T12: fascicolo GB senza certificato fitosanitario non parte; con forzatura e motivo sì (DDT-R12)', () => {
    const s = shipment('GB', '2027-04-20', receive().id);
    expect(() => sh.departShipment(db, admin, s.id, { date: '2027-04-20' })).toThrow(/Certificato fitosanitario.*DDT-R12/);
    expect(one(db, 'SELECT actual_departure FROM shipments WHERE id = ?', s.id).actual_departure).toBeNull();
    const office = userWith(['fascicoli'], 'uff');
    expect(() => sh.departShipment(db, office, s.id, { date: '2027-04-20', force_reason: 'Certificato in arrivo via PEC' })).toThrow(/permesso/i);
    const r = sh.departShipment(db, admin, s.id, { date: '2027-04-20', force_reason: 'Certificato in arrivo via PEC' });
    expect(r.forced).toBe(true);
    expect(one(db, 'SELECT status, force_reason FROM shipments WHERE id = ?', s.id)).toEqual({ status: 'in_viaggio', force_reason: 'Certificato in arrivo via PEC' });
  });

  it('DDT-T13: certificato del 01/04 e partenza effettiva 20/04: avviso validità (DDT-R16)', () => {
    const s = shipment('GB', '2027-04-20', receive().id);
    for (const code of ['fattura_packing', 'ipaffs', 'mrn']) sh.receiveDoc(db, admin, docOf(s.id, code).id, { number: 'x', date: '2027-04-15' });
    sh.receiveDoc(db, admin, docOf(s.id, 'cert_fito').id, { number: 'PT-2027-55', date: '2027-04-01', url: '/uploads/cert.pdf' });
    sh.departShipment(db, admin, s.id, { date: '2027-04-20' });
    const cert = sh.shipmentDetail(db, admin, s.id).docs.find((d: any) => d.type_code === 'cert_fito');
    expect(cert.alerts[0].text).toMatch(/19 giorni.*DDT-R16/);
    expect(one(db, "SELECT name FROM attachments WHERE object_type = 'shipment_doc'").name).toBe(`${s.code}-cert_fito.pdf`);
  });

  it('DDT-T14: fascicolo NL con VIES datato il giorno dopo la partenza: documento non valido (DDT-R17)', () => {
    const s = shipment('NL', '2027-03-10', receive().id);
    sh.receiveDoc(db, admin, docOf(s.id, 'vies').id, { date: '2027-03-11' });
    sh.receiveDoc(db, admin, docOf(s.id, 'passaporto').id, { number: 'IT-PT-0001-A' });
    sh.departShipment(db, admin, s.id, { date: '2027-03-10' });
    const vies = sh.shipmentDetail(db, admin, s.id).docs.find((d: any) => d.type_code === 'vies');
    expect(vies.alerts[0]).toMatchObject({ kind: 'vies', state: 'scaduto' });
    expect(vies.alerts[0].text).toMatch(/non valido.*DDT-R17/);
  });

  it('DDT-T15: partenza 10/03, CMR assente il 09/04: avviso CMR a 30 giorni (DDT-R15)', () => {
    const s = shipment('NL', '2027-03-10', receive().id);
    for (const code of ['vies', 'passaporto']) sh.receiveDoc(db, admin, docOf(s.id, code).id, { date: '2027-03-09' });
    sh.departShipment(db, admin, s.id, { date: '2027-03-10' });
    expect(docDueDate({ base: 'partenza', days: 30 }, { actual_departure: '2027-03-10' })).toBe('2027-04-09');
    const cmr = sh.ddtDeadlines(db, admin, {}, '2027-04-09').items.find((i) => i.title.includes('CMR'));
    expect(cmr).toMatchObject({ state: 'avviso', due: '2027-04-09', shipment_id: s.id });
    expect(sh.ddtDeadlines(db, admin, {}, '2027-04-10').items.find((i) => i.title.includes('CMR'))!.state).toBe('scaduto');
    // Fattura intracomunitaria e Intrastat dal mese dopo
    expect(sh.ddtDeadlines(db, admin, { country: 'NL' }, '2027-04-09').items.some((i) => i.title.includes('Intrastat'))).toBe(false);
    expect(sh.ddtDeadlines(db, admin, { country: 'NL' }, '2027-04-20').items.find((i) => i.title.includes('Intrastat'))).toMatchObject({ state: 'avviso', due: '2027-04-25' });
  });

  it('DDT-T16: tutti i documenti ricevuti ma senza data di arrivo: non Completo (DDT-R13)', () => {
    const s = shipment('NL', '2027-03-10', receive().id);
    for (const code of ['vies', 'passaporto']) sh.receiveDoc(db, admin, docOf(s.id, code).id, { date: '2027-03-09' });
    sh.departShipment(db, admin, s.id, { date: '2027-03-10' });
    ddt.invoiceDdt(db, admin, s.ddt_id, { invoice_number: 'F-IC-4', invoice_date: '2027-03-31' }); // fattura intracomunitaria dai DDT
    for (const code of ['cmr', 'fattura_vettore', 'intrastat']) sh.receiveDoc(db, admin, docOf(s.id, code).id, { date: '2027-04-05' });
    expect(all(db, "SELECT 1 FROM shipment_docs WHERE shipment_id = ? AND status = 'mancante' AND mandatory = 1", s.id)).toHaveLength(0); // resta solo la prova del pagamento, facoltativa
    expect(one(db, 'SELECT status FROM shipments WHERE id = ?', s.id).status).toBe('in_viaggio');
    expect(sh.arriveShipment(db, admin, s.id, { date: '2027-03-12' }).status).toBe('completo');
  });
});

describe('Trasferimenti, conservazione, permessi', () => {
  it('DDT-T17: trasferimento tra sedi di province diverse senza passaporto rifiutato; stessa provincia accettato (DDT-R18, DDT-R4)', () => {
    const lot = receive();
    updateSite(db, admin, 'IT-001', { province: 'PT' });
    updateSite(db, admin, 'IT-002', { province: 'PO' });
    const transfer = (number: string, passport?: string) => ddt.registerDdt(db, admin, {
      direction: 'uscita', causale_id: causale('trasferimento'), number, date: '2027-03-15', site_code: 'IT-001', dest_site_code: 'IT-002',
      transport_by: 'mittente', pdf_url: PDF, lines: [{ article_code: 'V14-FICBEN', qty: 100, passport_code: passport, lots: [{ lot_id: lot.id, location_id: loc('IT-001', 'S3') }], to_location_id: loc('IT-002', 'T1') }],
    });
    expect(() => transfer('T-1')).toThrow(/passaporto.*DDT-R18/);
    updateSite(db, admin, 'IT-002', { province: 'PT' });
    const r = transfer('T-1');
    expect(stockOf(db, lot.id)).toBe(400);
    const child = one(db, "SELECT x.lot_id FROM ddt_line_lots x JOIN ddt_lines l ON l.id = x.line_id WHERE l.ddt_id = ? AND x.role = 'arrivo'", r.id);
    expect(one(db, 'SELECT site_code, derived_from FROM lots WHERE id = ?', child.lot_id)).toEqual({ site_code: 'IT-002', derived_from: lot.id });
    expect(stockOf(db, child.lot_id)).toBe(100);
    // DDT-R19: il figlio mostra anche i DDT del lotto di origine; annullare il DDT storna il trasferimento
    expect(ddt.lotTraceability(db, child.lot_id).rows.length).toBeGreaterThanOrEqual(1);
    ddt.cancelDdt(db, admin, r.id, 'Trasferimento non partito');
    expect(stockOf(db, lot.id)).toBe(500);
  });

  it('DDT-T18: eliminare da amministratore un DDT di 4 anni fa: rifiutato (DDT-R20)', () => {
    const d = incoming('77', 'Vivai Bianchi');
    run(db, "UPDATE ddts SET date = '2024-04-01', year = 2024 WHERE id = ?", d.id);
    expect(() => ddt.deleteDdt(db, admin, d.id)).toThrow(/10 anni.*DDT-R20/);
    run(db, "UPDATE ddts SET date = '2018-01-10', year = 2018 WHERE id = ?", d.id);
    expect(ddt.deleteDdt(db, admin, d.id).ok).toBe(true);
  });

  it('DDT-T19: utente non amministratore modifica una regola paese: rifiutato (DDT-R21)', () => {
    const office = userWith(['ddt', 'fascicoli', 'fascicoli_non_necessario', 'fascicoli_forza'], 'uff');
    const gb = one(db, "SELECT id FROM country_rules WHERE country = 'GB' AND valid_to IS NOT NULL").id;
    expect(() => sh.saveRule(db, office, { id: gb, country: 'GB', name: 'x', valid_from: '2000-01-01', valid_to: '2028-02-29' })).toThrow(/amministratore/i);
    sh.saveRule(db, admin, { id: gb, country: 'GB', name: 'Regno Unito', valid_from: '2000-01-01', valid_to: '2028-02-29' });
    expect(one(db, "SELECT COUNT(*) n FROM change_log WHERE table_name = 'country_rules'").n).toBe(1);
  });

  it('Esempio D: arrivo merce con il DDT: lotti creati, DDT in ingresso, contestato e poi fatturato (§2.3, §2.4)', () => {
    const r = ddt.receiveWithDdt(db, admin, {
      date: '2027-03-10', site_code: 'IT-002', supplier: 'Vivai Bianchi', document: '1188', rows: [
        { article_code: 'V14-FICBEN', qty: 300, allocations: [{ location_id: loc('IT-002', 'S1'), qty: 300 }], passport_code: 'IT-PT-0099-B' },
        { article_code: 'V14-FICBEN', qty: 200, allocations: [{ location_id: loc('IT-002', 'S2'), qty: 200 }] },
      ], ddt: { pdf_url: PDF },
    });
    expect(r.lots).toHaveLength(2);
    const d = ddt.ddtDetail(db, admin, r.ddt_id);
    expect(d).toMatchObject({ direction: 'ingresso', number: '1188', status: 'registrato', causale_name: 'Acquisto' });
    expect(d.lines.map((l: any) => [l.qty, l.passport_code, l.lots.length])).toEqual([[300, 'IT-PT-0099-B', 1], [200, null, 1]]);
    expect(ddt.lotTraceability(db, r.lots[0].id).rows[0]).toMatchObject({ direction: 'ingresso', number: '1188', passport_code: 'IT-PT-0099-B' });
    ddt.contestDdt(db, admin, r.ddt_id, { note: '20 piante rotte' });
    expect(one(db, 'SELECT status FROM ddts WHERE id = ?', r.ddt_id).status).toBe('contestato');
    ddt.invoiceDdt(db, admin, r.ddt_id, { invoice_number: 'FV-501', invoice_date: '2027-03-31' });
    expect(one(db, 'SELECT status FROM ddts WHERE id = ?', r.ddt_id).status).toBe('fatturato');
    // Senza PDF il ricevimento con DDT non parte e non crea lotti
    expect(() => ddt.receiveWithDdt(db, admin, { date: '2027-03-11', site_code: 'IT-002', supplier: 'Vivai Bianchi', document: '1189', rows: [{ article_code: 'V14-FICBEN', qty: 10, allocations: [{ location_id: loc('IT-002', 'S1'), qty: 10 }] }], ddt: { pdf_url: '' } })).toThrow(/PDF/);
    expect(one(db, 'SELECT COUNT(*) n FROM lots').n).toBe(2);
  });

  it('export per il commercialista ed elenco in CSV', async () => {
    const s = shipment('NL', '2027-03-10', receive().id);
    ddt.invoiceDdt(db, admin, s.ddt_id, { invoice_number: 'F-IC-4', invoice_date: '2027-03-31', invoice_amount: 1850 });
    const rows = ddt.accountantRows(db, admin, { from: '2027-03-01', to: '2027-03-31' });
    expect(rows[0]).toMatchObject({ kind: 'Cessione intracomunitaria', country: 'NL', invoices: 'F-IC-4', value: 1850, proofs_ok: false });
    expect(ddt.ddtCsv(db, admin, {}).file.toString()).toContain('Fattura');
    expect((await ddt.ddtXlsx(db, admin, {})).file.length).toBeGreaterThan(1000);
    const seller = userWith(['vendite'], 'vend');
    expect(() => ddt.ddtCsv(db, seller, {})).toThrow(/permesso/i);
  });
});
