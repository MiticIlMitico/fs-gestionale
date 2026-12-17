// Una prova per ogni funzionalità di docs/specifiche/specifiche-magazzino.md non già coperta da rules.test.ts
import { describe, it, expect, beforeEach } from 'vitest';
import { openDb, DB, one, all, insert } from '../db.js';
import { seedBase } from '../seed.js';
import { loadUser, hashPassword, login, saveUser, saveProfile } from '../services/auth.js';
import * as ops from '../services/ops.js';
import { issueSale, cancelSale, availableLots } from '../services/sales.js';
import { saveVariety, saveArticle, suggestCode, previewArticle, createLocation, updateLocation, createSite } from '../services/master.js';
import { saveMaterial, addPurchase, distributePurchase, adjustMaterial, materialDetail, createWarehouse } from '../services/materials.js';
import { addIndirectCost, runAllocation, setSetting, computeSqmDays } from '../services/indirect.js';
import { searchLots, lotTree, lotsInFolder, dashboard, lotDetail } from '../services/queries.js';
import { stockOf, costOf, stockAt, nowIso, materialStock } from '../services/core.js';
import { sqmDays } from '../domain/costs.js';
import { User, Permission } from '../domain/permissions.js';
import { proposeSaleAllocation, saleLineMismatch, sellableFor } from '../domain/sales.js';

let db: DB;
let admin: User;
const loc = (site: string, code: string) => one(db, 'SELECT id FROM locations WHERE site_code = ? AND code = ? AND parent_id IS NULL', site, code).id as number;
const lot = (id: number) => one(db, 'SELECT * FROM lots WHERE id = ?', id);

function setup() {
  db = openDb(':memory:');
  seedBase(db);
  admin = loadUser(db, 1)!;
  saveVariety(db, admin, { code: 'FICBEN', botanical_name: 'Ficus benjamina', name_it: 'Ficus benjamina', family: 'Verdi' }, true);
  saveVariety(db, admin, { code: 'OLEEUR', botanical_name: 'Olea europaea', name_it: 'Olivo', family: 'Mediterranee' }, true);
  for (const d of [9, 14, 19]) saveArticle(db, admin, { variety_code: 'FICBEN', container: 'V', diameter: d });
  saveArticle(db, admin, { variety_code: 'OLEEUR', container: 'V', diameter: 18 });
}
const receive = (date: string, qty: number, price = 0, article = 'V09-FICBEN', area = 'S3', site = 'IT-001', pot: number | null = null) =>
  ops.receivePurchase(db, admin, {
    date, site_code: site, supplier: 'Fornitore', document: 'DDT 1',
    rows: [{ article_code: article, qty, unit_price: price, pot_material_id: pot, allocations: [{ location_id: loc(site, area), qty }] }],
  }).lots[0];
function userWith(perms: Permission[], name = 'op') {
  const pid = insert(db, 'profiles', { name: `P-${name}`, is_admin: 0 });
  perms.forEach((p) => insert(db, 'profile_permissions', { profile_id: pid, perm: p }));
  const uid = insert(db, 'users', { username: name, full_name: name, password_hash: hashPassword('xxxxxx'), profile_id: pid, active: 1, created_at: nowIso() });
  return loadUser(db, uid)!;
}
const pot = (d = 14, price = 0.5, qty = 1000) => {
  const id = saveMaterial(db, admin, { warehouse_code: 'vasi', description: `Vaso ø${d}`, diameter: d, color: 'nero' }) as number;
  addPurchase(db, admin, { date: '2026-06-01', material_id: id, qty, unit_price: price, site_code: 'IT-001' });
  return id;
};

beforeEach(setup);

describe('Carico (§4.6)', () => {
  it('ricevimento diviso in più lotti: un lotto per destinazione, costo ripartito', () => {
    const r = ops.receivePurchase(db, admin, {
      date: '2026-07-02', site_code: 'IT-001', supplier: 'Vivai Rossi', document: 'DDT 77',
      rows: [{ article_code: 'V09-FICBEN', qty: 500, unit_price: 2, mode: 'split', allocations: [{ location_id: loc('IT-001', 'S1'), qty: 300 }, { location_id: loc('IT-001', 'S2'), qty: 200 }] }],
    });
    expect(r.lots.map((l) => l.code)).toEqual(['IT-001-2607-001', 'IT-001-2607-002']);
    expect(costOf(db, r.lots[0].id)).toBe(600);
    expect(costOf(db, r.lots[1].id)).toBe(400);
    expect(lot(r.lots[0].id)).toMatchObject({ supplier: 'Vivai Rossi', purchase_doc: 'DDT 77', origin: 'acquisto', initial_qty: 300 });
  });
  it('un solo lotto distribuito su più serre', () => {
    const r = ops.receivePurchase(db, admin, {
      date: '2026-07-02', site_code: 'IT-001', supplier: 'F', document: 'D',
      rows: [{ article_code: 'V09-FICBEN', qty: 500, allocations: [{ location_id: loc('IT-001', 'S1'), qty: 300 }, { location_id: loc('IT-001', 'S2'), qty: 200 }] }],
    });
    expect(r.lots).toHaveLength(1);
    expect(stockAt(db, r.lots[0].id, loc('IT-001', 'S1'))).toBe(300);
    expect(stockAt(db, r.lots[0].id, loc('IT-001', 'S2'))).toBe(200);
  });
  it('la somma delle destinazioni deve quadrare con la quantità arrivata', () => {
    expect(() =>
      ops.receivePurchase(db, admin, { date: '2026-07-02', site_code: 'IT-001', supplier: 'F', document: 'D', rows: [{ article_code: 'V09-FICBEN', qty: 500, allocations: [{ location_id: loc('IT-001', 'S1'), qty: 300 }] }] }),
    ).toThrow(/somma/);
    expect(() =>
      ops.receivePurchase(db, admin, { date: '2026-07-02', site_code: 'IT-001', supplier: '', document: 'D', rows: [{ article_code: 'V09-FICBEN', qty: 5, allocations: [{ location_id: loc('IT-001', 'S1'), qty: 5 }] }] }),
    ).toThrow(/fornitore/);
  });
  it('nuove talee: costo 0, mese del codice = mese di messa a radicare (R23)', () => {
    const r = ops.newCuttingLot(db, admin, { article_code: 'V09-FICBEN', qty: 2000, date: '2026-03-15', site_code: 'IT-001', location_id: loc('IT-001', 'S5'), notes: 'Talee apicali' });
    expect(r.lots[0].code).toBe('IT-001-2603-001');
    expect(costOf(db, r.lots[0].id)).toBe(0);
    expect(lot(r.lots[0].id).origin).toBe('talea');
    expect(one(db, 'SELECT text FROM lot_notes WHERE lot_id = ?', r.lots[0].id).text).toBe('Talee apicali');
  });
  it('destinazione in un\'altra sede rifiutata', () => {
    expect(() => receive('2026-07-01', 10, 0, 'V09-FICBEN', 'T1', 'IT-002')).not.toThrow();
    expect(() =>
      ops.receivePurchase(db, admin, { date: '2026-07-02', site_code: 'IT-001', supplier: 'F', document: 'D', rows: [{ article_code: 'V09-FICBEN', qty: 5, allocations: [{ location_id: loc('IT-002', 'T1'), qty: 5 }] }] }),
    ).toThrow(/non è nella sede/);
  });
});

describe('Movimenti (§4.5)', () => {
  it('spostamento con scarto collegato; lo storno annulla entrambi', () => {
    const l = receive('2026-07-01', 100, 1);
    const r = ops.moveLots(db, admin, { date: '2026-07-10', moves: [{ lot_id: l.id, from_location_id: loc('IT-001', 'S3'), to_location_id: loc('IT-001', 'S4'), qty: 50, scrap_qty: 3, scrap_reason: 'moria' }] });
    expect(r.scrap_op_id).toBeTruthy();
    expect(one(db, 'SELECT linked_op FROM operations WHERE id = ?', r.scrap_op_id).linked_op).toBe(r.op_id);
    expect(stockOf(db, l.id)).toBe(97);
    expect(costOf(db, l.id)).toBe(100); // lo scarto lascia il costo sulle sopravvissute (§5.4)
    ops.reverseOp(db, admin, r.op_id, 'Annulla spostamento');
    expect(stockAt(db, l.id, loc('IT-001', 'S3'))).toBe(100);
    expect(stockAt(db, l.id, loc('IT-001', 'S4'))).toBe(0);
    expect(one(db, 'SELECT reversed_by FROM operations WHERE id = ?', r.scrap_op_id).reversed_by).toBeTruthy();
    expect(() => ops.reverseOp(db, admin, r.op_id, 'ancora')).toThrow(/già stornata/);
  });
  it('lo scarto richiede il motivo e non si sposta oltre la giacenza (R11)', () => {
    const l = receive('2026-07-01', 100);
    expect(() => ops.unload(db, admin, { lot_id: l.id, qty: 5, date: '2026-07-02' })).toThrow();
    expect(() => ops.moveLots(db, admin, { date: '2026-07-10', moves: [{ lot_id: l.id, from_location_id: loc('IT-001', 'S3'), to_location_id: loc('IT-001', 'S4'), qty: 101 }] })).toThrow(/R11/);
    expect(() => ops.moveLots(db, admin, { date: '2026-07-10', moves: [{ lot_id: l.id, from_location_id: loc('IT-001', 'S3'), to_location_id: loc('IT-002', 'T1'), qty: 10 }] })).toThrow(/trasferimento/);
  });
  it('spostamento di più lotti in una sola operazione', () => {
    const a = receive('2026-07-01', 100);
    const b = receive('2026-07-01', 50, 0, 'V14-FICBEN');
    const r = ops.moveLots(db, admin, { date: '2026-07-10', moves: [a, b].map((l) => ({ lot_id: l.id, from_location_id: loc('IT-001', 'S3'), to_location_id: loc('IT-001', 'S7'), qty: stockOf(db, l.id) })) });
    expect(one(db, 'SELECT COUNT(*) c FROM movements WHERE op_id = ?', r.op_id).c).toBe(4);
    expect(stockAt(db, b.id, loc('IT-001', 'S7'))).toBe(50);
  });
  it('scarico come campione/omaggio: esce al costo unitario', () => {
    const l = receive('2026-07-01', 100, 2);
    ops.unload(db, admin, { lot_id: l.id, qty: 10, causale: 'campione', date: '2026-07-05' });
    expect(stockOf(db, l.id)).toBe(90);
    expect(costOf(db, l.id)).toBe(180);
    ops.unload(db, admin, { lot_id: l.id, qty: 10, causale: 'scarto', reason: 'malattia', date: '2026-07-06' });
    expect(costOf(db, l.id)).toBe(180);
  });
  it('inventario: conteggio uguale non crea movimenti, conteggio maggiore li crea positivi', () => {
    const l = receive('2026-07-01', 100);
    const same = ops.inventoryAdjust(db, admin, { lot_id: l.id, location_id: loc('IT-001', 'S3'), counted: 100, date: '2026-07-10' });
    expect(same.op_id).toBeNull();
    const more = ops.inventoryAdjust(db, admin, { lot_id: l.id, location_id: loc('IT-001', 'S3'), counted: 104, date: '2026-07-11' });
    expect(more.diff).toBe(4);
    expect(one(db, 'SELECT COUNT(*) c FROM inventory_counts').c).toBe(2);
    expect(() => ops.inventoryAdjust(db, admin, { lot_id: l.id, location_id: loc('IT-001', 'S3'), counted: 1, article_code: 'V14-FICBEN', date: '2026-07-11' })).toThrow(/articolo/);
  });
  it('chiusura automatica a giacenza zero (R13) e niente movimenti sui lotti chiusi', () => {
    const l = receive('2026-07-01', 10);
    ops.unload(db, admin, { lot_id: l.id, qty: 10, causale: 'scarto', reason: 'moria', date: '2026-07-02' });
    expect(lot(l.id).closed).toBe(1);
    expect(() => ops.moveLots(db, admin, { date: '2026-07-03', moves: [{ lot_id: l.id, from_location_id: loc('IT-001', 'S3'), to_location_id: loc('IT-001', 'S4'), qty: 1 }] })).toThrow();
    expect(() => ops.addReservation(db, admin, l.id, { customer: 'C', qty: 1 })).toThrow(/chiuso/);
    expect(() => ops.inventoryAdjust(db, admin, { lot_id: l.id, location_id: loc('IT-001', 'S3'), counted: 2, date: '2026-07-04' })).toThrow(/R13/);
  });
});

describe('Trasformazioni (§5.1)', () => {
  it('rinvaso parziale: le prenotazioni restano sul padre o vanno al figlio a scelta', () => {
    const l = receive('2026-07-01', 100, 1);
    const r1 = ops.addReservation(db, admin, l.id, { customer: 'A', qty: 20 }) as number;
    const r2 = ops.addReservation(db, admin, l.id, { customer: 'B', qty: 10 }) as number;
    const r = ops.repot(db, admin, {
      parents: [{ lot_id: l.id, qty: 60 }], children: [{ article_code: 'V14-FICBEN', qty: 60, location_id: loc('IT-001', 'S4') }],
      date: '2026-08-01', reservations: [{ id: r1, target: 0 }],
    });
    const child = r.lots[0];
    expect(child.code).toBe('IT-001-2607-001-A');
    expect(one(db, 'SELECT lot_id FROM reservations WHERE id = ?', r1).lot_id).toBe(child.id);
    expect(one(db, 'SELECT lot_id FROM reservations WHERE id = ?', r2).lot_id).toBe(l.id);
    expect(stockOf(db, l.id)).toBe(40);
    expect(costOf(db, l.id) + costOf(db, child.id)).toBe(100);
    // lo storno riporta la prenotazione sul padre
    ops.reverseOp(db, admin, r.op_id, 'errore');
    expect(one(db, 'SELECT lot_id FROM reservations WHERE id = ?', r1).lot_id).toBe(l.id);
  });
  it('rinvaso in più figli con vasi diversi: suffissi A/B, vasi scalati dal magazzino all\'ultimo prezzo', () => {
    const v14 = pot(14, 0.5);
    const v19 = pot(19, 0.9, 500);
    const l = receive('2026-07-01', 300, 1);
    const r = ops.repot(db, admin, {
      parents: [{ lot_id: l.id, qty: 300 }],
      children: [
        { article_code: 'V14-FICBEN', qty: 200, pot_material_id: v14, location_id: loc('IT-001', 'S4') },
        { article_code: 'V19-FICBEN', qty: 95, pot_material_id: v19, pots_used: 100, location_id: loc('IT-001', 'S5') },
      ],
      scrap_qty: 5, scrap_reason: 'qualita', date: '2026-08-01',
    });
    expect(r.lots.map((x) => x.code)).toEqual(['IT-001-2607-001-A', 'IT-001-2607-001-B']);
    expect(materialStock(db, v14, 'IT-001')).toBe(800);
    expect(materialStock(db, v19, 'IT-001')).toBe(400);
    // 300 € ereditati in proporzione ai pezzi + vasi
    expect(costOf(db, r.lots[0].id) + costOf(db, r.lots[1].id)).toBeCloseTo(300 + 200 * 0.5 + 100 * 0.9, 2);
    expect(lot(l.id).closed).toBe(1);
    expect(all(db, 'SELECT qty FROM genealogy WHERE parent_id = ? ORDER BY child_id', l.id).map((g) => g.qty).reduce((a, b) => a + b, 0)).toBe(300);
  });
  it('rinvaso con varietà diversa rifiutato; con più padri nasce un codice radice nuovo (R7)', () => {
    const a = receive('2026-07-01', 100, 1);
    const b = receive('2026-07-02', 100, 2, 'V14-FICBEN');
    expect(() => ops.repot(db, admin, { parents: [{ lot_id: a.id, qty: 10 }], children: [{ article_code: 'V18-OLEEUR', qty: 10, location_id: loc('IT-001', 'S4') }], date: '2026-08-01' })).toThrow(/varietà/);
    const r = ops.repot(db, admin, { parents: [{ lot_id: a.id, qty: 100 }, { lot_id: b.id, qty: 100 }], children: [{ article_code: 'V19-FICBEN', qty: 200, location_id: loc('IT-001', 'S4') }], date: '2026-08-01' });
    expect(r.lots[0].code).toBe('IT-001-2608-001');
    expect(costOf(db, r.lots[0].id)).toBe(300);
    expect(all(db, 'SELECT parent_id FROM genealogy WHERE child_id = ?', r.lots[0].id)).toHaveLength(2);
  });
  it('unione: stesso articolo e vaso, costo = somma dei conferiti (R6)', () => {
    const a = receive('2026-07-01', 100, 1);
    const b = receive('2026-07-05', 50, 3, 'V09-FICBEN', 'S4');
    const r = ops.mergeLots(db, admin, { parents: [{ lot_id: a.id, qty: 40 }, { lot_id: b.id, qty: 50 }], location_id: loc('IT-001', 'S6'), date: '2026-08-01' });
    expect(costOf(db, r.lots[0].id)).toBe(40 + 150);
    expect(stockOf(db, r.lots[0].id)).toBe(90);
    expect(lot(b.id).closed).toBe(1);
    const c = receive('2026-07-05', 50, 3, 'V14-FICBEN');
    expect(() => ops.mergeLots(db, admin, { parents: [{ lot_id: a.id, qty: 10 }, { lot_id: c.id, qty: 10 }], location_id: loc('IT-001', 'S6'), date: '2026-08-01' })).toThrow(/R6/);
  });
  it('trasferimento tra sedi: correzioni nello storico, note e prenotazioni ereditate, nessun costo aggiunto', () => {
    const l = receive('2026-07-01', 100, 2);
    ops.addNote(db, admin, l.id, 'Foglie un po\' gialle');
    const res = ops.addReservation(db, admin, l.id, { customer: 'C', qty: 30 }) as number;
    const r = ops.transferLot(db, admin, {
      lot_id: l.id, qty: 100, to_location_id: loc('IT-002', 'T3'), date: '2026-08-01',
      corrections: { article_code: 'V14-FICBEN', note: 'Era già in vaso 14' },
    });
    const child = r.lots[0];
    expect(child.code).toBe('IT-002-2607-001-A');
    expect(lot(child.id)).toMatchObject({ site_code: 'IT-002', article_code: 'V14-FICBEN', supplier: 'Fornitore' });
    expect(costOf(db, child.id)).toBe(200);
    expect(one(db, "SELECT before, after FROM change_log WHERE field = 'articolo'")).toMatchObject({ before: 'V09-FICBEN', after: 'V14-FICBEN' });
    expect(one(db, 'SELECT text, inherited_from FROM lot_notes WHERE lot_id = ?', child.id)).toMatchObject({ inherited_from: l.id });
    expect(one(db, 'SELECT lot_id FROM reservations WHERE id = ?', res).lot_id).toBe(child.id);
    expect(() => ops.transferLot(db, admin, { lot_id: child.id, qty: 1, to_location_id: loc('IT-002', 'T4'), date: '2026-08-02' })).toThrow(/stessa sede/);
  });
  it('trasferimento con costo unitario corretto: serve il permesso di vedere i costi', () => {
    const l = receive('2026-07-01', 100, 2);
    const capo = userWith(['trasferisci'], 'capo');
    expect(() => ops.transferLot(db, capo, { lot_id: l.id, qty: 50, to_location_id: loc('IT-002', 'T3'), date: '2026-08-01', corrections: { unit_cost: 3 } })).toThrow(/costi/);
    const r = ops.transferLot(db, admin, { lot_id: l.id, qty: 50, to_location_id: loc('IT-002', 'T3'), date: '2026-08-01', corrections: { unit_cost: 3 } });
    expect(costOf(db, r.lots[0].id)).toBe(150);
    expect(one(db, "SELECT before, after FROM change_log WHERE field = 'costo_unitario'")).toMatchObject({ before: '2.0000', after: '3.0000' });
  });
  it('i costi indiretti seguono la sede: prima del trasferimento IT-001, dopo IT-002 (R24)', () => {
    const l = receive('2026-07-01', 100);
    const r = ops.transferLot(db, admin, { lot_id: l.id, qty: 100, to_location_id: loc('IT-002', 'T3'), date: '2026-08-16' });
    // agosto: 15 giorni in IT-001, 16 in IT-002; ogni sede ha un solo lotto nel mese
    addIndirectCost(db, admin, { site_code: 'IT-001', month: '2026-08', voce: 'luce', amount: 460 });
    addIndirectCost(db, admin, { site_code: 'IT-002', month: '2026-08', voce: 'luce', amount: 470 });
    runAllocation(db, admin, 'IT-001', '2026-08');
    runAllocation(db, admin, 'IT-002', '2026-08');
    expect(costOf(db, l.id)).toBe(460);
    expect(costOf(db, r.lots[0].id)).toBe(470);
  });
});

describe('Blocco, note, prenotazioni, previsioni (§4.4, R15, R18)', () => {
  it('blocco e sblocco con storico e motivi', () => {
    const l = receive('2026-07-01', 100);
    expect(() => ops.blockLot(db, admin, l.id, '')).toThrow(/motivo/);
    ops.blockLot(db, admin, l.id, 'Cocciniglia');
    expect(() => ops.blockLot(db, admin, l.id, 'di nuovo')).toThrow(/già bloccato/);
    ops.unblockLot(db, admin, l.id, 'Trattato');
    ops.blockLot(db, admin, l.id, 'Ricaduta');
    const hist = all(db, 'SELECT reason, unblock_reason FROM lot_blocks WHERE lot_id = ? ORDER BY id', l.id);
    expect(hist).toEqual([{ reason: 'Cocciniglia', unblock_reason: 'Trattato' }, { reason: 'Ricaduta', unblock_reason: null }]);
    expect(lotDetail(db, admin, l.id).status).toBe('bloccato');
  });
  it('note con foto e previsioni di vendita', () => {
    const l = receive('2026-07-01', 100);
    ops.addNote(db, admin, l.id, '', 'data:image/png;base64,AAAA');
    expect(() => ops.addNote(db, admin, l.id, '  ')).toThrow(/vuota/);
    const f = ops.addForecast(db, admin, l.id, { qty: 80, period_from: '2027-03', period_to: '2027-04', customer_market: 'GDO Nord' }) as number;
    expect(() => ops.addForecast(db, admin, l.id, { qty: 80, period_from: 'marzo' })).toThrow(/AAAA-MM/);
    ops.archiveForecast(db, admin, f);
    expect(one(db, 'SELECT archived FROM forecasts WHERE id = ?', f).archived).toBe(1);
  });
  it('disponibile = giacenza − prenotazioni attive; non si prenota oltre (R18)', () => {
    const l = receive('2026-07-01', 100);
    const r = ops.addReservation(db, admin, l.id, { customer: 'A', qty: 70, delivery_date: '2026-09-01' }) as number;
    expect(() => ops.addReservation(db, admin, l.id, { customer: 'B', qty: 31 })).toThrow(/Disponibile insufficiente: 30/);
    expect(availableLots(db, 'V09-FICBEN')[0]).toMatchObject({ stock: 100, reserved: 70, available: 30 });
    ops.setReservationStatus(db, admin, r, 'annullata');
    expect(availableLots(db, 'V09-FICBEN')[0].available).toBe(100);
  });
});

describe('Vendite (§5.6, R17)', () => {
  it('una riga scalata da più lotti e posizioni, costo in uscita, prenotazione evasa solo per lo stesso cliente', () => {
    const a = receive('2026-07-01', 100, 1);
    const b = receive('2026-07-02', 100, 2, 'V09-FICBEN', 'S4');
    ops.addReservation(db, admin, a.id, { customer: 'Garden Rossi', qty: 10 });
    const rb = ops.addReservation(db, admin, b.id, { customer: 'Altro cliente', qty: 10 }) as number;
    const s = issueSale(db, admin, {
      doc_type: 'Fattura', number: '12/2026', date: '2026-07-20', customer: 'garden rossi ',
      lines: [{ article_code: 'V09-FICBEN', qty: 150, allocations: [{ lot_id: a.id, location_id: loc('IT-001', 'S3'), qty: 100 }, { lot_id: b.id, location_id: loc('IT-001', 'S4'), qty: 50 }] }],
    });
    expect(lot(a.id).closed).toBe(1);
    expect(costOf(db, b.id)).toBe(100);
    expect(one(db, 'SELECT status FROM reservations WHERE lot_id = ?', a.id).status).toBe('evasa');
    expect(one(db, 'SELECT status FROM reservations WHERE id = ?', rb).status).toBe('attiva');
    expect(() => ops.reverseOp(db, admin, s.op_id, 'x')).toThrow(/Vendite/);
    cancelSale(db, admin, s.doc_id, 'Reso');
    expect(lot(a.id).closed).toBe(0);
    expect(() => cancelSale(db, admin, s.doc_id, 'Reso')).toThrow(/già annullato/);
  });
  it('le righe devono essere coperte da lotti dello stesso articolo', () => {
    const a = receive('2026-07-01', 100, 1);
    expect(() => issueSale(db, admin, { doc_type: 'DDT', number: '1', date: '2026-07-20', customer: 'C', lines: [{ article_code: 'V09-FICBEN', qty: 50, allocations: [{ lot_id: a.id, location_id: loc('IT-001', 'S3'), qty: 40 }] }] })).toThrow(/assegnati 40/);
    expect(() => issueSale(db, admin, { doc_type: 'DDT', number: '1', date: '2026-07-20', customer: 'C', lines: [{ article_code: 'V14-FICBEN', qty: 5, allocations: [{ lot_id: a.id, location_id: loc('IT-001', 'S3'), qty: 5 }] }] })).toThrow(/non è dell'articolo/);
  });
});

describe('Materiali (§5.5)', () => {
  it('acquisto a bancali da distribuire, rettifica e scheda con statistiche', () => {
    const v = saveMaterial(db, admin, { warehouse_code: 'vasi', description: 'Vaso ø14 nero', diameter: 14 }) as number;
    const p1 = addPurchase(db, admin, { date: '2026-01-10', material_id: v, pallets: 4, pcs_per_pallet: 1000, unit_price: 0.1, supplier: 'Plastica Srl' }) as number;
    expect(materialDetail(db, v).undistributed).toBe(4000);
    // Messaggio leggibile, con il separatore delle migliaia (verifica finale)
    expect(() => distributePurchase(db, admin, p1, { allocations: [{ site_code: 'IT-001', pallets: 3 }, { site_code: 'IT-002', pallets: 2 }] })).toThrow(/al massimo 4\.000 pz/);
    distributePurchase(db, admin, p1, { date: '2026-01-11', allocations: [{ site_code: 'IT-001', pallets: 3 }, { site_code: 'IT-002', pallets: 1 }] });
    expect(materialStock(db, v, 'IT-001')).toBe(3000);
    expect(materialStock(db, v, 'IT-002')).toBe(1000);
    expect(() => distributePurchase(db, admin, p1, { allocations: [{ site_code: 'IT-001', qty: 1 }] })).toThrow(/al massimo 0/);
    addPurchase(db, admin, { date: '2026-03-11', material_id: v, qty: 500, total: 60, site_code: 'IT-001' });
    adjustMaterial(db, admin, v, { site_code: 'IT-001', counted: 3450, date: '2026-04-01' });
    const d = materialDetail(db, v);
    expect(d.stock['IT-001']).toBe(3450);
    expect(d.last_price).toBeCloseTo(0.12, 4);
    expect(d.avg_repurchase_days).toBe(60);
    expect(d.by_year[0]).toMatchObject({ period: '2026', qty: 4500, spend: 460 });
    expect(d.price_trend.map((p: any) => p.unit_price)).toEqual([0.1, 0.12]);
  });
  it('vasi senza diametro rifiutati; i nuovi magazzini solo dall\'amministratore', () => {
    expect(() => saveMaterial(db, admin, { warehouse_code: 'vasi', description: 'Vaso' })).toThrow(/diametro/);
    const m = userWith(['materiali'], 'mag');
    expect(() => createWarehouse(db, m, { code: 'sacchi', name: 'Sacchi', mode: 'pezzo' })).toThrow(/amministratore/);
    createWarehouse(db, admin, { code: 'sacchi', name: 'Sacchi', mode: 'registro' });
    const t = saveMaterial(db, m, { warehouse_code: 'sacchi', description: 'Sacco 50 L' }) as number;
    addPurchase(db, m, { date: '2026-02-01', material_id: t, qty: 20, unit_price: 4, site_code: 'IT-001' });
    expect(materialStock(db, t, 'IT-001')).toBe(0); // a registro: niente giacenza
  });
});

describe('Costi indiretti (R24)', () => {
  it('metro quadro: la superficie di un\'area si divide tra i lotti presenti in proporzione ai pezzi', () => {
    const w = sqmDays(
      [
        { date: '2026-07-01', lot_id: 1, area_id: 10, qty: 300 },
        { date: '2026-07-01', lot_id: 2, area_id: 10, qty: 100 },
        { date: '2026-07-01', lot_id: 3, area_id: 20, qty: 1 },
      ],
      new Map([[10, 800], [20, 400]]), '2026-07-01', '2026-07-10',
    );
    expect(w.get(1)).toBe(600 * 10);
    expect(w.get(2)).toBe(200 * 10);
    expect(w.get(3)).toBe(400 * 10); // da solo occupa tutta l'area
  });
  it('ripartizione a mq: errore se un\'area usata non ha i metri quadri; il ricalcolo registra solo le differenze', () => {
    const a = receive('2026-07-01', 1000, 0, 'V09-FICBEN', 'S1');
    const b = receive('2026-07-01', 10, 0, 'V09-FICBEN', 'S2');
    setSetting(db, 'indirect_method', 'mq');
    updateLocation(db, admin, loc('IT-001', 'S2'), { sqm: null });
    addIndirectCost(db, admin, { site_code: 'IT-001', month: '2026-07', voce: 'acqua', amount: 1000 });
    expect(() => runAllocation(db, admin, 'IT-001', '2026-07')).toThrow(/Mancano: S2/);
    updateLocation(db, admin, loc('IT-001', 'S2'), { sqm: 800 });
    runAllocation(db, admin, 'IT-001', '2026-07');
    // stessa superficie, stessi giorni: metà ciascuno anche se i pezzi sono 1000 contro 10
    expect(costOf(db, a.id)).toBe(500);
    expect(costOf(db, b.id)).toBe(500);
    addIndirectCost(db, admin, { site_code: 'IT-001', month: '2026-07', voce: 'manodopera', amount: 200 });
    runAllocation(db, admin, 'IT-001', '2026-07');
    expect(costOf(db, a.id)).toBe(600);
    const lines = all(db, "SELECT amount FROM lot_costs WHERE lot_id = ? AND kind = 'indiretti' ORDER BY id", a.id).map((r) => r.amount);
    expect(lines).toEqual([500, 100]);
    expect(computeSqmDays(db, 'IT-001', '2026-07')).toHaveLength(2);
  });
  it('a pezzi-giorno lo stesso caso premia il lotto più numeroso', () => {
    const a = receive('2026-07-01', 1000, 0, 'V09-FICBEN', 'S1');
    const b = receive('2026-07-01', 10, 0, 'V09-FICBEN', 'S2');
    addIndirectCost(db, admin, { site_code: 'IT-001', month: '2026-07', voce: 'luce', amount: 1010 });
    runAllocation(db, admin, 'IT-001', '2026-07');
    expect(costOf(db, a.id)).toBe(1000);
    expect(costOf(db, b.id)).toBe(10);
  });
});

describe('Anagrafiche (§3, §4.3)', () => {
  it('settori: un\'area piena non si divide; con settori serve scegliere il settore; archiviazione solo se vuota', () => {
    const l = receive('2026-07-01', 100, 0, 'V09-FICBEN', 'S8');
    expect(() => createLocation(db, admin, { site_code: 'IT-001', parent_id: loc('IT-001', 'S8'), code: 'B1' })).toThrow(/contiene ancora 100/);
    const s9 = loc('IT-001', 'S9');
    const b1 = createLocation(db, admin, { site_code: 'IT-001', parent_id: s9, code: 'b1' }) as number;
    expect(one(db, 'SELECT level, type, code FROM locations WHERE id = ?', b1)).toEqual({ level: 'settore', type: 'serra', code: 'B1' });
    expect(() => ops.moveLots(db, admin, { date: '2026-07-02', moves: [{ lot_id: l.id, from_location_id: loc('IT-001', 'S8'), to_location_id: s9, qty: 10 }] })).toThrow(/settore/);
    ops.moveLots(db, admin, { date: '2026-07-02', moves: [{ lot_id: l.id, from_location_id: loc('IT-001', 'S8'), to_location_id: b1, qty: 10 }] });
    expect(() => updateLocation(db, admin, s9, { archived: true })).toThrow(/contiene ancora 10/);
    expect(lotsInFolder(db, admin, { location_id: s9 }).length).toBe(1);
    updateLocation(db, admin, loc('IT-001', 'S12'), { archived: true });
    expect(() => receive('2026-07-03', 1, 0, 'V09-FICBEN', 'S12')).toThrow(/archiviata/);
    expect(() => createLocation(db, admin, { site_code: 'IT-001', code: 'S1', type: 'serra' })).toThrow(/già usato/);
    createSite(db, admin, { code: 'IT-003', name: 'Sede 3' });
    expect(() => createSite(db, admin, { code: 'SEDE3', name: 'x' })).toThrow(/IT-001/);
  });
  it('varietà: codice proposto, conflitto segnalato', () => {
    expect(suggestCode(db, 'Ficus benjamina')).toEqual({ code: 'FICBEN', taken: true });
    expect(suggestCode(db, 'Ficus elastica')).toEqual({ code: 'FICELA', taken: false });
    expect(() => saveVariety(db, admin, { code: 'FICBEN', botanical_name: 'Ficus bengalensis', name_it: 'x', family: 'y' }, true)).toThrow(/esiste già/);
    expect(() => saveVariety(db, admin, { code: 'FIC', botanical_name: 'x', name_it: 'x', family: 'y' }, true)).toThrow(/6 lettere/);
  });
  it('articoli: diametro decimale con V, suffisso di forma, duplicati e EAN', () => {
    expect(previewArticle(db, { container: 'C', diameter: 10.5, variety_code: 'OLEEUR', form_suffix: 'AL' })).toMatchObject({ code: 'C10V5-OLEEUR-AL', description: 'Olivo ciotola ø10,5 alberello', exists: false });
    expect(saveArticle(db, admin, { variety_code: 'OLEEUR', container: 'V', diameter: 24, form_suffix: 'al', ean: '8001234567890' })).toBe('V24-OLEEUR-AL');
    expect(() => saveArticle(db, admin, { variety_code: 'OLEEUR', container: 'V', diameter: 24, form_suffix: 'AL' })).toThrow(/esiste già/);
    expect(() => saveArticle(db, admin, { variety_code: 'OLEEUR', container: 'V', diameter: 26, ean: '123' })).toThrow(/EAN/);
    expect(() => saveArticle(db, admin, { variety_code: 'OLEEUR', container: 'V', diameter: 10.55 })).toThrow(/decimale/);
    saveArticle(db, admin, { description: 'Olivo in vaso 24, alberello', height_min: 120, height_max: 140 }, 'V24-OLEEUR-AL');
    expect(one(db, "SELECT COUNT(*) c FROM change_log WHERE table_name = 'articles'").c).toBeGreaterThan(0);
  });
});

describe('Utenti e permessi (§5.7, R26)', () => {
  it('ogni operazione rifiutata senza il permesso giusto', () => {
    const l = receive('2026-07-01', 100);
    const nobody = userWith([], 'nessuno');
    const S3 = loc('IT-001', 'S3');
    const tries: [string, () => unknown][] = [
      ['carico', () => ops.receivePurchase(db, nobody, { date: '2026-07-01', site_code: 'IT-001', supplier: 'F', document: 'D', rows: [{ article_code: 'V09-FICBEN', qty: 1, allocations: [{ location_id: S3, qty: 1 }] }] })],
      ['talea', () => ops.newCuttingLot(db, nobody, { article_code: 'V09-FICBEN', qty: 1, date: '2026-07-01', site_code: 'IT-001', location_id: S3 })],
      ['sposta', () => ops.moveLots(db, nobody, { date: '2026-07-02', moves: [{ lot_id: l.id, from_location_id: S3, to_location_id: loc('IT-001', 'S4'), qty: 1 }] })],
      ['scarta', () => ops.unload(db, nobody, { lot_id: l.id, qty: 1, reason: 'moria', date: '2026-07-02' })],
      ['rinvasa', () => ops.repot(db, nobody, { parents: [{ lot_id: l.id, qty: 1 }], children: [{ article_code: 'V14-FICBEN', qty: 1, location_id: S3 }], date: '2026-07-02' })],
      ['trasferisci', () => ops.transferLot(db, nobody, { lot_id: l.id, qty: 1, to_location_id: loc('IT-002', 'T1'), date: '2026-07-02' })],
      ['prenotazioni', () => ops.addReservation(db, nobody, l.id, { customer: 'C', qty: 1 })],
      ['vendite', () => issueSale(db, nobody, { doc_type: 'DDT', number: '1', date: '2026-07-02', customer: 'C', lines: [] })],
      ['storni', () => ops.reverseOp(db, nobody, 1, 'x')],
      ['articoli', () => saveArticle(db, nobody, { variety_code: 'FICBEN', container: 'V', diameter: 22 })],
      ['posizioni', () => createLocation(db, nobody, { site_code: 'IT-001', code: 'S99', type: 'serra' })],
      ['materiali', () => saveMaterial(db, nobody, { warehouse_code: 'vasi', description: 'x', diameter: 9 })],
      ['costi', () => addIndirectCost(db, nobody, { site_code: 'IT-001', month: '2026-07', voce: 'luce', amount: 1 })],
      ['utenti', () => saveUser(db, nobody, { username: 'x', full_name: 'x', password: 'xxxxxx', profile_id: 1 })],
      ['profili', () => saveProfile(db, nobody, { name: 'x', permissions: [] })],
    ];
    for (const [name, fn] of tries) expect(fn, name).toThrow(/permess|amministratore/);
    // senza "vedi costi" la scheda lotto non mostra i costi
    const view = lotDetail(db, userWith(['sposta'], 'vista'), l.id);
    expect(view).toMatchObject({ cost: null, unit_cost: null, cost_ledger: null });
  });
  it('login, profili e utenti disattivati', () => {
    const pid = saveProfile(db, admin, { name: 'Venditore', permissions: ['vendite', 'prenotazioni'] }) as number;
    const uid = saveUser(db, admin, { username: 'sara', full_name: 'Sara', password: 'segreta1', profile_id: pid }) as number;
    expect(() => login(db, 'sara', 'sbagliata')).toThrow();
    expect(login(db, 'sara', 'segreta1').user!.permissions).toEqual(expect.arrayContaining(['vendite', 'prenotazioni']));
    saveUser(db, admin, { id: uid, username: 'sara', full_name: 'Sara', profile_id: pid, active: false });
    expect(() => login(db, 'sara', 'segreta1')).toThrow();
  });
});

describe('Consultazione (§4.2, §4.5)', () => {
  it('ricerca per ultime cifre, albero genealogico, giorni in posizione dopo uno storno', () => {
    const l = receive('2026-07-01', 100, 1);
    const r = ops.repot(db, admin, { parents: [{ lot_id: l.id, qty: 60 }], children: [{ article_code: 'V14-FICBEN', qty: 60, location_id: loc('IT-001', 'S4') }], date: '2026-08-01' });
    const g = ops.repot(db, admin, { parents: [{ lot_id: r.lots[0].id, qty: 60 }], children: [{ article_code: 'V19-FICBEN', qty: 60, location_id: loc('IT-001', 'S4') }], date: '2026-09-01' });
    expect(g.lots[0].code).toBe('IT-001-2607-001-A1');
    expect(searchLots(db, '001-A1').map((x) => x.code)).toEqual(['IT-001-2607-001-A1']);
    expect(searchLots(db, 'benjamina').length).toBe(3);
    const t = lotTree(db, g.lots[0].id);
    expect(t.roots[0].code).toBe('IT-001-2607-001');
    expect(t.roots[0].children[0].children[0]).toMatchObject({ code: 'IT-001-2607-001-A1', focus: true, qty_from_parent: 60 });
    const mv = ops.moveLots(db, admin, { date: '2026-10-01', moves: [{ lot_id: l.id, from_location_id: loc('IT-001', 'S3'), to_location_id: loc('IT-001', 'S5'), qty: 40 }] });
    ops.reverseOp(db, admin, mv.op_id, 'errore');
    const rows = lotsInFolder(db, admin, { location_id: loc('IT-001', 'S3') });
    const days = Math.round((Date.parse(new Date().toISOString().slice(0, 10)) - Date.parse('2026-07-01')) / 86400000);
    expect(rows.find((x: any) => x.lot_id === l.id)?.days_here).toBe(days);
    expect(dashboard(db, admin).areas.length).toBeGreaterThan(0);
  });
});

describe('Fase 2: magazzino e vendite più chiari (MAG-2, VEN-1, VEN-2)', () => {
  const todayIso = () => new Date().toISOString().slice(0, 10);
  it('MAG-2: le operazioni dicono quali lotti hanno chiuso; la serra mostra i chiusi degli ultimi 30 giorni', () => {
    const d = todayIso();
    const a = receive(d, 100, 1);
    const b = receive(d, 50, 1, 'V09-FICBEN', 'S3');
    const part = ops.unload(db, admin, { lot_id: a.id, qty: 40, reason: 'moria', date: d });
    expect(part.closed_lots).toEqual([]);
    const all = ops.unload(db, admin, { lot_id: a.id, qty: 60, reason: 'moria', date: d });
    expect(all.closed_lots).toEqual([{ id: a.id, code: a.code }]);
    // Lo storno dello scarto riapre il lotto e non conta più tra gli scarti
    expect(lotDetail(db, admin, a.id).stats.scrapped).toBe(100);
    ops.reverseOp(db, admin, all.op_id, 'errore');
    expect(lot(a.id).closed).toBe(0);
    expect(lotDetail(db, admin, a.id).stats.scrapped).toBe(40);
    ops.unload(db, admin, { lot_id: a.id, qty: 60, reason: 'moria', date: d });
    // Uno spostamento totale non chiude il lotto; la vendita che lo svuota sì
    const mv = ops.moveLots(db, admin, { date: d, moves: [{ lot_id: b.id, from_location_id: loc('IT-001', 'S3'), to_location_id: loc('IT-001', 'S4'), qty: 50 }] });
    expect(mv.closed_lots).toEqual([]);
    const s = issueSale(db, admin, { doc_type: 'DDT', number: '9', date: d, customer: 'C', lines: [{ article_code: 'V09-FICBEN', qty: 50, allocations: [{ lot_id: b.id, location_id: loc('IT-001', 'S4'), qty: 50 }] }] });
    expect(s.closed_lots.map((x) => x.code)).toEqual([b.code]);
    // Nella serra: senza interruttore niente chiusi; con l'interruttore il lotto chiuso compare solo dove stava alla chiusura
    const s3 = (closed: boolean) => lotsInFolder(db, admin, { location_id: loc('IT-001', 'S3'), showClosed: closed }).map((r: any) => r.code);
    const s4 = (closed: boolean) => lotsInFolder(db, admin, { location_id: loc('IT-001', 'S4'), showClosed: closed }).map((r: any) => r.code);
    expect(s3(false)).toEqual([]);
    expect(s3(true)).toEqual([a.code]);
    expect(s4(true)).toEqual([b.code]);
    expect(lotsInFolder(db, admin, { location_id: loc('IT-001', 'S3'), showClosed: true })[0]).toMatchObject({ status: 'chiuso', closed_at: d, pcs: 0 });
    // Chiusi più di 30 giorni fa: non compaiono più
    const old = receive('2026-07-01', 10, 1, 'V09-FICBEN', 'S5');
    ops.unload(db, admin, { lot_id: old.id, qty: 10, reason: 'qualita', date: '2026-07-02' });
    expect(lotsInFolder(db, admin, { location_id: loc('IT-001', 'S5'), showClosed: true })).toEqual([]);
  });

  const L = (id: number, birth: string, stock: number, extra: any = {}) => ({ id, code: `L${id}`, birth_date: birth, stock, reservations: [], positions: [{ location_id: 1, qty: stock }], ...extra });
  it('VEN-1: proposta dal lotto più vecchio, salta i bloccati, rispetta le prenotazioni di altri clienti', () => {
    const lots = [
      L(3, '2026-05-01', 300),
      L(1, '2026-01-10', 200, { reservations: [{ customer: 'Altro', qty: 50 }] }),
      L(2, '2026-02-01', 400, { blocked: true }),
      L(4, '2026-03-01', 100, { reservations: [{ customer: 'Garden Rossi', qty: 100 }] }),
    ];
    const p = proposeSaleAllocation(500, lots, ' garden rossi');
    // L1 (più vecchio) dà 150 perché 50 sono di un altro cliente; L2 bloccato; L4 è prenotato proprio da questo cliente
    expect(p.allocations).toEqual([
      { lot_id: 1, location_id: 1, qty: 150 },
      { lot_id: 4, location_id: 1, qty: 100 },
      { lot_id: 3, location_id: 1, qty: 250 },
    ]);
    expect(p).toMatchObject({ assigned: 500, missing: 0 });
    // Per un cliente diverso la prenotazione di Garden Rossi resta intatta
    expect(sellableFor(lots[3], 'Altro')).toBe(0);
    expect(proposeSaleAllocation(900, lots, 'Nuovo').missing).toBe(900 - (150 + 300));
    expect(proposeSaleAllocation(0, lots).allocations).toEqual([]);
  });
  it('VEN-1: dentro un lotto prende prima la posizione più piena', () => {
    const p = proposeSaleAllocation(120, [L(1, '2026-01-01', 150, { positions: [{ location_id: 7, qty: 50 }, { location_id: 8, qty: 100 }] })]);
    expect(p.allocations).toEqual([{ lot_id: 1, location_id: 8, qty: 100 }, { lot_id: 1, location_id: 7, qty: 20 }]);
  });
  it('VEN-1: la proposta sui lotti disponibili del server si emette senza errori', () => {
    const a = receive('2026-07-01', 100, 1);
    const b = receive('2026-07-02', 100, 2, 'V09-FICBEN', 'S4');
    ops.addReservation(db, admin, a.id, { customer: 'Altro', qty: 30 });
    const lots = availableLots(db, 'V09-FICBEN');
    expect(lots.map((l) => l.id)).toEqual([a.id, b.id]);
    const p = proposeSaleAllocation(150, lots, 'Cliente');
    expect(p.allocations.map((x) => [x.lot_id, x.qty])).toEqual([[a.id, 70], [b.id, 80]]);
    issueSale(db, admin, { doc_type: 'DDT', number: '5', date: '2026-07-20', customer: 'Cliente', lines: [{ article_code: 'V09-FICBEN', qty: 150, allocations: p.allocations }] });
    expect(stockOf(db, a.id)).toBe(30);
  });
  it('VEN-2: messaggio chiaro con i numeri, uguale sul server e nell\'interfaccia', () => {
    expect(saleLineMismatch(1, 900, 1000)).toBe('Riga 1: la riga chiede 900 pezzi ma ne hai assegnati 1.000 ai lotti');
    expect(saleLineMismatch(2, 500, 300)).toBe('Riga 2: la riga chiede 500 pezzi ma ne hai assegnati 300 ai lotti');
    expect(saleLineMismatch(1, 1, 0)).toBe('Riga 1: la riga chiede 1 pezzo ma non ne hai assegnato nessuno ai lotti');
    expect(saleLineMismatch(1, 10, 10)).toBeNull();
    const a = receive('2026-07-01', 1000, 1);
    expect(() => issueSale(db, admin, { doc_type: 'DDT', number: '1', date: '2026-07-20', customer: 'C', lines: [{ article_code: 'V09-FICBEN', qty: 900, allocations: [{ lot_id: a.id, location_id: loc('IT-001', 'S3'), qty: 1000 }] }] }))
      .toThrow('Riga 1: la riga chiede 900 pezzi ma ne hai assegnati 1.000 ai lotti');
  });
});
