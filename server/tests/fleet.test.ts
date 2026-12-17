// Parco macchine: un test per ogni prova PM-T1…PM-T19 di docs/specifiche/specifiche-parco-macchine.md §12
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { openDb, DB, one, all, insert } from '../db.js';
import { seedBase } from '../seed.js';
import { loadUser, hashPassword } from '../services/auth.js';
import { nowIso } from '../services/core.js';
import { User, Permission } from '../domain/permissions.js';
import * as fleet from '../services/fleet.js';
import * as exp from '../services/expenses.js';
import * as fc from '../services/fleetCosts.js';
import { quarterShares, usageInPeriod, normPlate, plateInText } from '../domain/fleet.js';
import { parseFatturaPA } from '../domain/fatturapa.js';
import { settleIndirectCost } from '../services/indirect.js';

let db: DB;
let admin: User;
const cat = (name: string) => one(db, 'SELECT id FROM vehicle_categories WHERE name = ?', name).id as number;
const ecat = (code: string) => one(db, 'SELECT id FROM expense_categories WHERE code = ?', code).id as number;
const setNow = (iso: string) => vi.setSystemTime(new Date(`${iso}T12:00:00`));
function vehicle(inp: Partial<{ type: 'MZ' | 'AT'; cat: string; unit: 'km' | 'ore'; plate: string; site: string; date: string; value: number; description: string }> = {}) {
  return fleet.createVehicle(db, admin, {
    type: inp.type ?? 'MZ', description: inp.description ?? 'Mezzo di prova', category_id: cat(inp.cat ?? (inp.type === 'AT' ? 'Altro' : 'Trattore')),
    site_code: inp.site ?? 'IT-001', unit: inp.unit ?? 'ore', reading_date: inp.date ?? '2027-01-15', reading_value: inp.value ?? 0, plate: inp.plate,
  });
}
function userWith(perms: Permission[], name = 'op') {
  const pid = insert(db, 'profiles', { name: `P-${name}`, is_admin: 0 });
  perms.forEach((p) => insert(db, 'profile_permissions', { profile_id: pid, perm: p }));
  const uid = insert(db, 'users', { username: name, full_name: name, password_hash: hashPassword('xxxxxx'), profile_id: pid, active: 1, created_at: nowIso() });
  return loadUser(db, uid)!;
}
/** Documento di spesa a mano con le sue righe */
const doc = (number: string, date: string, lines: { description: string; amount: number; qty?: number; unit?: string }[], doc_type = 'fattura') =>
  exp.createExpenseDoc(db, admin, { supplier_name: 'Officina Rossi', doc_type, number, date, taxable: lines.reduce((s, l) => s + l.amount, 0), lines });
const lineOf = (docId: number, n = 1) => one(db, 'SELECT * FROM expense_doc_lines WHERE doc_id = ? AND line_no = ?', docId, n);

// Esempio B: fattura carburante di marzo con tre righe
const XML_B = `<?xml version="1.0" encoding="UTF-8"?>
<p:FatturaElettronica versione="FPR12" xmlns:p="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2">
  <FatturaElettronicaHeader>
    <CedentePrestatore><DatiAnagrafici><IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>01234567890</IdCodice></IdFiscaleIVA>
      <Anagrafica><Denominazione>Carburanti Toscana srl</Denominazione></Anagrafica></DatiAnagrafici>
      <Sede><Indirizzo>Via Roma 1</Indirizzo><CAP>51100</CAP><Comune>Pistoia</Comune><Provincia>PT</Provincia><Nazione>IT</Nazione></Sede></CedentePrestatore>
  </FatturaElettronicaHeader>
  <FatturaElettronicaBody>
    <DatiGenerali><DatiGeneraliDocumento><TipoDocumento>TD01</TipoDocumento><Divisa>EUR</Divisa><Data>2027-03-31</Data><Numero>F-310</Numero>
      <ImportoTotaleDocumento>469.70</ImportoTotaleDocumento></DatiGeneraliDocumento></DatiGenerali>
    <DatiBeniServizi>
      <DettaglioLinee><NumeroLinea>1</NumeroLinea><Descrizione>Gasolio targa AB123CD</Descrizione><Quantita>120.00</Quantita><UnitaMisura>LT</UnitaMisura><PrezzoUnitario>1.75</PrezzoUnitario><PrezzoTotale>210.00</PrezzoTotale><AliquotaIVA>22.00</AliquotaIVA></DettaglioLinee>
      <DettaglioLinee><NumeroLinea>2</NumeroLinea><Descrizione>Gasolio targa EF456GH</Descrizione><Quantita>80.00</Quantita><UnitaMisura>LT</UnitaMisura><PrezzoUnitario>1.75</PrezzoUnitario><PrezzoTotale>140.00</PrezzoTotale><AliquotaIVA>22.00</AliquotaIVA></DettaglioLinee>
      <DettaglioLinee><NumeroLinea>3</NumeroLinea><Descrizione>Benzina</Descrizione><Quantita>20.00</Quantita><UnitaMisura>LT</UnitaMisura><PrezzoUnitario>1.75</PrezzoUnitario><PrezzoTotale>35.00</PrezzoTotale><AliquotaIVA>22.00</AliquotaIVA></DettaglioLinee>
      <DatiRiepilogo><AliquotaIVA>22.00</AliquotaIVA><ImponibileImporto>385.00</ImponibileImporto><Imposta>84.70</Imposta></DatiRiepilogo>
    </DatiBeniServizi>
    <DatiPagamento><DettaglioPagamento><DataScadenzaPagamento>2027-04-30</DataScadenzaPagamento></DettaglioPagamento></DatiPagamento>
  </FatturaElettronicaBody>
</p:FatturaElettronica>`;
const importB = () => exp.importInvoices(db, admin, [{ name: 'IT01234567890_00310.xml', data: Buffer.from(XML_B) }]);

/** I cinque mezzi degli esempi: MZ-002 furgone a km con targa AB123CD, MZ-005 con targa EF456GH, AT-002 senza targa */
function fleetOfExamples() {
  vehicle({ description: 'Trattore storico' });
  const mz2 = vehicle({ cat: 'Furgone', unit: 'km', plate: 'AB 123 CD', date: '2027-02-28', value: 45000 });
  vehicle({ cat: 'Muletto' });
  vehicle({ cat: 'Auto', unit: 'km', value: 10 });
  const mz5 = vehicle({ cat: 'Auto', unit: 'km', plate: 'EF456GH', site: 'IT-002', date: '2027-02-01', value: 1000 });
  vehicle({ type: 'AT' });
  const at2 = vehicle({ type: 'AT', cat: 'Irroratrice' });
  return { mz2, mz5, at2 };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  setNow('2028-04-10');
  db = openDb(':memory:');
  seedBase(db);
  admin = loadUser(db, 1)!;
});
afterEach(() => vi.useRealTimers());

describe('Anagrafica (§2, §3)', () => {
  it('PM-T1: codici MZ e AT progressivi per tipo; un codice chiuso non si riusa (PM-R1)', () => {
    expect(vehicle().code).toBe('MZ-001');
    expect(vehicle({ type: 'AT' }).code).toBe('AT-001');
    vehicle();
    const mz3 = vehicle();
    expect(mz3.code).toBe('MZ-003');
    fleet.setVehicleStatus(db, admin, mz3.id, { status: 'rottamato', date: '2027-06-01' });
    expect(vehicle().code).toBe('MZ-004');
    expect(vehicle({ type: 'AT' }).code).toBe('AT-002');
  });

  it('PM-T2: trattore storico senza prezzo, fornitore e anno si salva (PM-R2)', () => {
    const v = vehicle({ description: 'Trattore Fiat storico', value: 4250 });
    expect(one(db, 'SELECT purchase_price, supplier_id, year FROM vehicles WHERE id = ?', v.id)).toEqual({ purchase_price: null, supplier_id: null, year: null });
    // Mancano i campi davvero obbligatori: rifiutato
    expect(() => fleet.createVehicle(db, admin, { type: 'MZ', description: 'x', category_id: cat('Trattore'), site_code: 'IT-001', unit: 'ore', reading_date: '2027-01-15' })).toThrow(/lettura iniziale/);
  });

  it('PM-T3: targa già usata da un mezzo attivo, scritta in un altro modo, è rifiutata (PM-R3)', () => {
    vehicle({ cat: 'Furgone', unit: 'km', plate: 'AB123CD' });
    expect(() => vehicle({ cat: 'Furgone', unit: 'km', plate: 'AB 123 CD' })).toThrow(/PM-R3/);
    expect(normPlate('ab-123 cd')).toBe('AB123CD');
  });

  it('PM-T4: nessuna spesa con data dopo la vendita del mezzo (PM-R4)', () => {
    const v = vehicle();
    fleet.setVehicleStatus(db, admin, v.id, { status: 'venduto', date: '2027-06-30', buyer: 'Az. Agricola Bianchi' });
    expect(() => exp.addCostLine(db, admin, { vehicle_id: v.id, category_id: ecat('altro'), amount: 50, date: '2027-07-01', reason: 'Lavaggio' })).toThrow(/PM-R4|venduto/);
    // Il giorno della vendita si accetta ancora
    expect(exp.addCostLine(db, admin, { vehicle_id: v.id, category_id: ecat('altro'), amount: 50, date: '2027-06-30', reason: 'Lavaggio' }).id).toBeGreaterThan(0);
  });
});

describe('Contatore (§4)', () => {
  it('PM-T5: lettura più bassa con data successiva rifiutata (PM-R7)', () => {
    const v = vehicle({ value: 4000, date: '2027-01-01' });
    fleet.addReading(db, admin, v.id, { date: '2027-03-01', value: 4250 });
    expect(() => fleet.addReading(db, admin, v.id, { date: '2027-03-10', value: 4200 })).toThrow(/PM-R7/);
    // E una lettura più alta con data precedente
    expect(() => fleet.addReading(db, admin, v.id, { date: '2027-02-01', value: 4300 })).toThrow(/PM-R7/);
  });

  it('PM-T6: sostituzione del contaore (vecchio 9.950, nuovo 0) e lettura 100 h: uso +150 h dalla lettura a 9.900 h (PM-R7, PM-R9)', () => {
    const v = vehicle({ value: 9800, date: '2027-01-01' });
    fleet.addReading(db, admin, v.id, { date: '2027-02-01', value: 9900 });
    fleet.replaceCounter(db, admin, v.id, { date: '2027-02-10', old_final: 9950, new_start: 0 });
    fleet.addReading(db, admin, v.id, { date: '2027-03-01', value: 100 });
    const rs = fleet.vehicleReadings(db, v.id);
    expect(usageInPeriod(rs, '2027-02-02', '2027-03-01')).toBe(150);
    expect(fleet.currentReading(db, v.id)).toMatchObject({ value: 100, abs: 10050 });
    // Dopo la sostituzione 50 h è valida (non «più bassa di 9.950»)
    expect(() => fleet.addReading(db, admin, v.id, { date: '2027-03-02', value: 50 })).toThrow(/PM-R7/);
  });

  it('salto anomalo: chiede conferma (PM-R8)', () => {
    const v = vehicle({ value: 1000, date: '2027-01-01' });
    expect(() => fleet.addReading(db, admin, v.id, { date: '2027-01-02', value: 1100 })).toThrow(/PM-R8/);
    expect(fleet.addReading(db, admin, v.id, { date: '2027-01-02', value: 1100, confirm: true }).id).toBeGreaterThan(0);
  });
});

describe('Manutenzione (§5) · Esempio A', () => {
  const exampleA = () => {
    const v = vehicle({ description: 'Trattore già in azienda', value: 4250, date: '2027-01-15' });
    const item = fleet.savePlanItem(db, admin, { vehicle_id: v.id, description: 'Tagliando', interval_units: 250, interval_months: 12, lead_units: 25, lead_days: 30 });
    return { v, item };
  };

  it('PM-T7: lettura iniziale 4.250 h il 15/01/2027, voce 250 h o 12 mesi: scade a 4.500 h o il 15/01/2028 (PM-R10)', () => {
    setNow('2027-06-01');
    const { v } = exampleA();
    const [p] = fleet.planStatus(db, v.id);
    expect(p).toMatchObject({ due_value: 4500, due_date: '2028-01-15', warn_value: 4475, warn_date: '2027-12-16', state: 'ok' });
  });

  it('PM-T8: lettura 4.480 h crea un intervento da fare; a 4.490 h non se ne crea un altro (PM-R11)', () => {
    setNow('2027-06-01');
    const { v } = exampleA();
    expect(fleet.addReading(db, admin, v.id, { date: '2027-05-20', value: 4480 }).created_todos).toBe(1);
    expect(fleet.addReading(db, admin, v.id, { date: '2027-05-25', value: 4490 }).created_todos).toBe(0);
    expect(all(db, "SELECT * FROM fleet_todos WHERE vehicle_id = ? AND status = 'aperto'", v.id)).toHaveLength(1);
  });

  it('PM-T9: intervento a 4.510 h il 10/12/2027: prossima scadenza 4.760 h o 10/12/2028, intervento da fare chiuso (PM-R12)', () => {
    setNow('2027-12-20');
    const { v, item } = exampleA();
    fleet.addReading(db, admin, v.id, { date: '2027-11-30', value: 4480 });
    const todo = one(db, "SELECT id FROM fleet_todos WHERE vehicle_id = ? AND status = 'aperto'", v.id);
    expect(todo).toBeTruthy();
    // PM-R13: senza lettura non si salva
    expect(() => fleet.addJob(db, admin, { vehicle_id: v.id, date: '2027-12-10', type: 'ordinaria', plan_item_ids: [item] })).toThrow(/PM-R13/);
    const r = fleet.addJob(db, admin, { vehicle_id: v.id, date: '2027-12-10', reading: 4510, type: 'ordinaria', plan_item_ids: [item] });
    expect(r.closed_todos).toBe(1);
    const [p] = fleet.planStatus(db, v.id);
    expect(p).toMatchObject({ due_value: 4760, due_date: '2028-12-10', state: 'ok' });
    expect(one(db, 'SELECT status, closed_by_job_id FROM fleet_todos WHERE id = ?', todo.id)).toEqual({ status: 'chiuso', closed_by_job_id: r.id });
  });

  it('scadenza rinnovata: chiusa e la successiva parte dalla precedente + periodicità (PM-R14)', () => {
    const v = vehicle();
    const type = one(db, "SELECT id FROM deadline_types WHERE name = 'Assicurazione'").id;
    const d = fleet.addDeadline(db, admin, { vehicle_id: v.id, type_id: type, due_date: '2028-03-01', amount: 1200 });
    const r = fleet.renewDeadline(db, admin, d, {});
    expect(one(db, 'SELECT status FROM fleet_deadlines WHERE id = ?', d).status).toBe('rinnovata');
    expect(one(db, 'SELECT due_date FROM fleet_deadlines WHERE id = ?', r.id).due_date).toBe('2029-03-01');
  });
});

describe('Spese (§7) · Esempio B', () => {
  it('PM-T10: lo stesso XML importato due volte: il secondo è rifiutato (PM-R16)', () => {
    fleetOfExamples();
    expect(importB()[0]).toMatchObject({ ok: true, lines: 3 });
    const again = importB();
    expect(again[0].ok).toBe(false);
    expect(again[0].error).toMatch(/già registrato.*PM-R16/);
    expect(one(db, 'SELECT COUNT(*) n FROM expense_docs').n).toBe(1);
  });

  it('PM-T11: righe 1 e 2 con mezzo proposto, riga 3 senza proposta (PM-R18)', () => {
    const { mz2, mz5 } = fleetOfExamples();
    const [r] = importB();
    const lines = all(db, 'SELECT line_no, proposed_vehicle_id, proposed_litres FROM expense_doc_lines WHERE doc_id = ? ORDER BY line_no', r.doc_id!);
    expect(lines).toEqual([
      { line_no: 1, proposed_vehicle_id: mz2.id, proposed_litres: 120 },
      { line_no: 2, proposed_vehicle_id: mz5.id, proposed_litres: 80 },
      { line_no: 3, proposed_vehicle_id: null, proposed_litres: null },
    ]);
    const parsed = parseFatturaPA(XML_B);
    expect(parsed.supplier).toMatchObject({ name: 'Carburanti Toscana srl', vat: '01234567890' });
    expect(parsed.docs[0]).toMatchObject({ number: 'F-310', date: '2027-03-31', taxable: 385, vat: 84.7 });
    expect(plateInText('Gasolio targa ab 123 cd', [{ plate_norm: 'AB123CD' }])).toBeTruthy();
  });

  it('PM-T12: riga da 300 € divisa in 200 + 90 non si salva; 200 + 100 sì (PM-R19, PM-R20)', () => {
    const a = vehicle();
    const b = vehicle();
    const d = doc('77', '2027-03-15', [{ description: 'Pneumatici', amount: 300 }]);
    const l = lineOf(d);
    const parts = (x: number) => [{ vehicle_id: a.id, category_id: ecat('pneumatici'), amount: 200 }, { vehicle_id: b.id, category_id: ecat('pneumatici'), amount: x }];
    expect(() => exp.assignDocLine(db, admin, l.id, { parts: parts(90) })).toThrow(/PM-R19/);
    expect(exp.expenseDocDetail(db, admin, d).balanced).toBe(false);
    exp.assignDocLine(db, admin, l.id, { parts: parts(100) });
    expect(exp.expenseDocDetail(db, admin, d).balanced).toBe(true);
    expect(exp.listExpenseDocs(db, admin, { state: 'da_completare' })).toHaveLength(0);
  });

  it('PM-T13: storno di una riga da 480 €: riga −480 € collegata, totale del mezzo come prima (PM-R22) · Esempio C', () => {
    setNow('2027-04-01');
    const v = vehicle({ cat: 'Muletto', value: 1800, date: '2027-01-10' });
    fleet.addFault(db, admin, { vehicle_id: v.id, description: 'Perdita idraulica', priority: 'urgente', date: '2027-03-03', set_fermo: true });
    const job = fleet.addJob(db, admin, { vehicle_id: v.id, date: '2027-03-10', reading: 1820, type: 'riparazione', workshop_kind: 'esterna', supplier_name: 'Officina Rossi', down_from: '2027-03-03', reactivate: true });
    expect(one(db, 'SELECT status FROM vehicles WHERE id = ?', v.id).status).toBe('attivo');
    const before = fc.vehicleReport(db, admin, v.id, { from: '2027-01-01', to: '2027-12-31' }).total;
    const d = doc('480', '2027-03-25', [{ description: 'Riparazione impianto idraulico', amount: 480 }]);
    const [cid] = exp.assignDocLine(db, admin, lineOf(d).id, { parts: [{ vehicle_id: v.id, category_id: ecat('riparazione'), amount: 480, job_id: job.id }] }).ids;
    expect(fc.vehicleReport(db, admin, v.id, { from: '2027-01-01', to: '2027-12-31' }).total).toBe(before + 480);
    const r = exp.reverseCostLine(db, admin, cid, 'Imputata al mezzo sbagliato');
    expect(one(db, 'SELECT amount, reversal_of FROM fleet_costs WHERE id = ?', r.id)).toEqual({ amount: -480, reversal_of: cid });
    expect(fc.vehicleReport(db, admin, v.id, { from: '2027-01-01', to: '2027-12-31' })).toMatchObject({ total: before, down_days: 8 });
    expect(() => exp.reverseCostLine(db, admin, cid, 'ancora')).toThrow(/già stornata/);
  });

  it('spesa senza documento: serve il permesso dedicato e la causale (PM-R21)', () => {
    const v = vehicle();
    const office = userWith(['spese_documenti'], 'ufficio');
    expect(() => exp.addCostLine(db, office, { vehicle_id: v.id, category_id: ecat('lavaggio'), amount: 20, date: '2027-03-01', reason: 'Lavaggio' })).toThrow(/permesso/i);
    expect(() => exp.addCostLine(db, admin, { vehicle_id: v.id, category_id: ecat('lavaggio'), amount: 20, date: '2027-03-01' })).toThrow(/PM-R21/);
  });
});

describe('Competenza e chiusura trimestrale (§8) · Esempi D ed E', () => {
  it('PM-T14: polizza da 1.200 € dal 01/03/2027 al 28/02/2028: quote per trimestre (PM-R23)', () => {
    const q = quarterShares(1200, '2027-03-01', '2028-02-28');
    expect(q.map((x) => [x.key, x.days, x.amount])).toEqual([
      ['2027-Q1', 31, 101.92], ['2027-Q2', 91, 299.18], ['2027-Q3', 92, 302.47], ['2027-Q4', 92, 302.47], ['2028-Q1', 59, 193.96],
    ]);
    expect(Math.round(q.reduce((s, x) => s + x.amount, 0) * 100) / 100).toBe(1200);
  });

  it('PM-T15: mezzo da IT-001 a IT-002 il 15/02 con polizza su tutto il trimestre: quote divise per sede (PM-R24, PM-R5)', () => {
    const v = vehicle({ date: '2027-01-01' });
    fleet.changeSite(db, admin, v.id, { site_code: 'IT-002', from_date: '2027-02-15' });
    expect(one(db, 'SELECT to_date FROM vehicle_sites WHERE vehicle_id = ? AND site_code = ?', v.id, 'IT-001').to_date).toBe('2027-02-14');
    exp.addCostLine(db, admin, { vehicle_id: v.id, category_id: ecat('assicurazione'), amount: 900, date: '2027-01-01', accrual_from: '2027-01-01', accrual_to: '2027-03-31', reason: 'Polizza' });
    expect(fc.quarterTotal(db, 'IT-001', '2027-Q1').total).toBe(450); // 45 giorni, 1/1–14/2
    expect(fc.quarterTotal(db, 'IT-002', '2027-Q1').total).toBe(450); // 45 giorni, 15/2–31/3
  });

  it('PM-T16: conferma del T1 2027 di IT-002: voce «mezzi» nei costi indiretti, importo uguale al totale (PM-R25)', () => {
    const { mz5 } = fleetOfExamples();
    exp.addCostLine(db, admin, { vehicle_id: mz5.id, category_id: ecat('assicurazione'), amount: 1200, date: '2027-03-01', accrual_from: '2027-03-01', accrual_to: '2028-02-28', reason: 'Polizza' });
    const r = fc.confirmQuarter(db, admin, { site_code: 'IT-002', quarter: '2027-Q1' });
    expect(r.total).toBe(101.92);
    expect(one(db, 'SELECT site_code, voce, period_from, period_to, amount, status FROM indirect_costs WHERE id = ?', r.indirect_cost_id)).toEqual({
      site_code: 'IT-002', voce: 'mezzi', period_from: '2027-01', period_to: '2027-03', amount: 101.92, status: 'sostenuta',
    });
    // Il trimestre in corso non si conferma; la voce «mezzi» non si tocca dai Costi
    expect(() => fc.confirmQuarter(db, admin, { site_code: 'IT-002', quarter: '2028-Q2' })).toThrow(/non è ancora finito/);
    expect(() => settleIndirectCost(db, admin, r.indirect_cost_id!, {} as any)).toThrow(/Parco macchine/i);
  });

  it('PM-T17: fattura di competenza T1 arrivata dopo la conferma: segnalata, il totale confermato non cambia (PM-R26)', () => {
    const v = vehicle({ site: 'IT-002', date: '2027-01-01' });
    exp.addCostLine(db, admin, { vehicle_id: v.id, category_id: ecat('bollo'), amount: 100, date: '2027-02-01', reason: 'Bollo' });
    fc.confirmQuarter(db, admin, { site_code: 'IT-002', quarter: '2027-Q1' });
    setNow('2028-04-20');
    const d = doc('9', '2027-03-20', [{ description: 'Tagliando marzo', amount: 250 }]);
    const res = exp.assignDocLine(db, admin, lineOf(d).id, { parts: [{ vehicle_id: v.id, category_id: ecat('manutenzione'), amount: 250 }] });
    expect(res.late).toEqual(['IT-002 2027 T1']);
    const row = fc.quarterOverview(db, admin, { year: '2027' }).rows.find((x) => x.site === 'IT-002' && x.quarter === '2027-Q1')!;
    expect(row.confirmed!.total).toBe(100);
    expect(row.late).toHaveLength(1);
    expect(row.diff).toBe(250);
    expect(one(db, "SELECT SUM(amount) s FROM indirect_costs WHERE voce = 'mezzi'").s).toBe(100);
    // Scelta dell'amministratore: riaprire e confermare di nuovo
    fc.reopenQuarter(db, admin, { site_code: 'IT-002', quarter: '2027-Q1', reason: 'Fattura officina arrivata tardi' });
    expect(fc.confirmQuarter(db, admin, { site_code: 'IT-002', quarter: '2027-Q1' }).total).toBe(350);
    expect(one(db, "SELECT SUM(amount) s FROM indirect_costs WHERE voce = 'mezzi'").s).toBe(350);
  });

  it('PM-T18: Esempio B, MZ-002: 0,14 €/km di carburante e 8,0 l/100 km (PM-R27)', () => {
    const { mz2, mz5, at2 } = fleetOfExamples();
    fleet.addReading(db, admin, mz2.id, { date: '2027-03-31', value: 46500, confirm: true });
    const [r] = importB();
    const lines = all(db, 'SELECT * FROM expense_doc_lines WHERE doc_id = ? ORDER BY line_no', r.doc_id!);
    exp.assignDocLine(db, admin, lines[0].id, { parts: [{ vehicle_id: mz2.id, category_id: ecat('carburante'), amount: 210, litres: 120 }] });
    exp.assignDocLine(db, admin, lines[1].id, { parts: [{ vehicle_id: mz5.id, category_id: ecat('carburante'), amount: 140, litres: 80 }] });
    exp.assignDocLine(db, admin, lines[2].id, { parts: [{ vehicle_id: at2.id, category_id: ecat('carburante'), amount: 35, litres: 20 }] });
    expect(exp.expenseDocDetail(db, admin, r.doc_id!).balanced).toBe(true);
    const rep = fc.vehicleReport(db, admin, mz2.id, { from: '2027-03-01', to: '2027-03-31' });
    expect(rep).toMatchObject({ usage: 1500, fuel: 210, fuel_per_unit: 0.14, litres: 120, consumption: 8, consumption_unit: 'l/100 km' });
  });

  it('PM-T19: Esempio D, costi mensili di MZ-005 per marzo e aprile 2027 (PM-R29)', () => {
    const { mz5 } = fleetOfExamples();
    const d = doc('POL-1', '2027-03-05', [{ description: 'Polizza RCA MZ-005', amount: 1200 }]);
    exp.assignDocLine(db, admin, lineOf(d).id, { parts: [{ vehicle_id: mz5.id, category_id: ecat('assicurazione'), amount: 1200, accrual_from: '2027-03-01', accrual_to: '2028-02-28' }] });
    const comp = fc.monthlyGrid(db, admin, { from: '2027-03', to: '2027-04', vehicle_id: String(mz5.id) });
    expect(comp.rows[0].values).toEqual([101.92, 98.63]);
    const docMode = fc.monthlyGrid(db, admin, { from: '2027-03', to: '2027-04', vehicle_id: String(mz5.id), mode: 'documento' });
    expect(docMode.rows[0].values).toEqual([1200, 0]);
    // Il totale di tutti i mesi della competenza torna 1.200,00 €
    expect(fc.monthlyGrid(db, admin, { from: '2027-03', to: '2028-02', vehicle_id: String(mz5.id) }).total).toBe(1200);
    expect(fc.monthlyCell(db, admin, { vehicle_id: String(mz5.id), month: '2027-04' })[0].share).toBe(98.63);
  });
});

describe('Permessi (§1)', () => {
  it('chi non ha i permessi del parco macchine non vede i mezzi', () => {
    vehicle();
    const seller = userWith(['vendite'], 'vend');
    expect(() => fleet.listVehicles(db, seller)).toThrow(/permesso/i);
    const viewer = userWith(['mezzi_vedi'], 'vedi');
    expect(fleet.listVehicles(db, viewer)).toHaveLength(1);
    expect(() => fleet.addReading(db, viewer, 1, { date: '2027-03-01', value: 10 })).toThrow(/permesso/i);
  });
});

describe('Dati dimostrativi', () => {
  it('la demo di parco macchine e DDT si carica con le funzioni dell\'applicazione, una volta sola', async () => {
    vi.useRealTimers();
    const { seedDemo } = await import('../seed.js');
    const { seedFleetDdtDemo } = await import('../seedFleetDdt.js');
    const os = await import('node:os');
    const fs = await import('node:fs');
    const path = await import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-demo-'));
    const d = openDb(':memory:');
    seedBase(d);
    expect(seedFleetDdtDemo(d, dir)).toBe(false); // database senza demo: niente
    seedDemo(d);
    expect(seedFleetDdtDemo(d, dir)).toBe(true);
    expect(seedFleetDdtDemo(d, dir)).toBe(false);
    expect(one(d, 'SELECT COUNT(*) n FROM vehicles').n).toBe(7);
    expect(one(d, 'SELECT COUNT(*) n FROM ddts').n).toBeGreaterThanOrEqual(4);
    expect(one(d, 'SELECT COUNT(*) n FROM shipments').n).toBe(2);
    expect(one(d, "SELECT COUNT(*) n FROM indirect_costs WHERE voce = 'mezzi'").n).toBe(2);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
