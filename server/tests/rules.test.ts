// Casi di prova §8.5 (T1–T16) e regole R1–R27 di docs/specifiche/specifiche-magazzino.md
import { describe, it, expect, beforeEach } from 'vitest';
import { openDb, DB, one, insert } from '../db.js';
import { seedBase } from '../seed.js';
import { loadUser, hashPassword } from '../services/auth.js';
import * as ops from '../services/ops.js';
import { issueSale, cancelSale } from '../services/sales.js';
import { saveVariety, saveArticle } from '../services/master.js';
import { saveMaterial, addPurchase } from '../services/materials.js';
import { addIndirectCost, runAllocation } from '../services/indirect.js';
import { stockOf, costOf, stockAt, nowIso } from '../services/core.js';
import { childLotCode, childSuffixChar, articleCode, LOT_CODE_RE, ARTICLE_CODE_RE, suggestVarietyCode } from '../domain/codes.js';
import { pieceDays, allocate } from '../domain/costs.js';
import { User } from '../domain/permissions.js';

let db: DB;
let admin: User;
const loc = (site: string, code: string) => one(db, 'SELECT id FROM locations WHERE site_code = ? AND code = ?', site, code).id as number;

function setup() {
  db = openDb(':memory:');
  seedBase(db);
  admin = loadUser(db, 1)!;
  saveVariety(db, admin, { code: 'FICBEN', botanical_name: 'Ficus benjamina', name_it: 'Ficus benjamina', family: 'Verdi' }, true);
  for (const d of [9, 14, 19]) saveArticle(db, admin, { variety_code: 'FICBEN', container: 'V', diameter: d });
}
const receive = (date: string, qty: number, price = 0, article = 'V09-FICBEN', area = 'S3', site = 'IT-001', pot: number | null = null) =>
  ops.receivePurchase(db, admin, {
    date, site_code: site, supplier: 'Fornitore', document: 'DDT 1',
    rows: [{ article_code: article, qty, unit_price: price, pot_material_id: pot, allocations: [{ location_id: loc(site, area), qty }] }],
  }).lots[0];

beforeEach(setup);

describe('Codici (R1–R8)', () => {
  it('T1 – primo carico di luglio 2026 in IT-001 → IT-001-2607-001 (R1, R2)', () => {
    const l = receive('2026-07-03', 100);
    expect(l.code).toBe('IT-001-2607-001');
    expect(LOT_CODE_RE.test(l.code)).toBe(true);
    // contatore unico per azienda, non per sede
    expect(receive('2026-07-04', 10, 0, 'V09-FICBEN', 'S1', 'IT-002').code).toBe('IT-002-2607-002');
    // riparte ogni mese
    expect(receive('2026-08-01', 10).code).toBe('IT-001-2608-001');
  });
  it('T2/T3/T4 – suffissi alternati lettera/numero (R4)', () => {
    expect(childLotCode('IT-001-2607-034', 0)).toBe('IT-001-2607-034-A');
    expect(childLotCode('IT-001-2607-034', 1)).toBe('IT-001-2607-034-B');
    expect(childLotCode('IT-001-2607-034-A', 0)).toBe('IT-001-2607-034-A1');
    expect(childLotCode('IT-001-2607-034-A1', 1)).toBe('IT-001-2607-034-A1B');
  });
  it('T5 – nono figlio a lettera: J (la I è saltata)', () => {
    expect(childSuffixChar('', 7)).toBe('H');
    expect(childSuffixChar('', 8)).toBe('J');
    expect(childSuffixChar('', 13)).toBe('P'); // niente O
  });
  it('T6 – trasferimento di IT-001-2607-034-A in IT-002 → IT-002-2607-034-A1 (R5)', () => {
    expect(childLotCode('IT-001-2607-034-A', 0, 'IT-002')).toBe('IT-002-2607-034-A1');
  });
  it('R8 – codice articolo', () => {
    expect(articleCode('V', 14, 'FICBEN')).toBe('V14-FICBEN');
    expect(articleCode('V', 5.5, 'FICBEN')).toBe('V05V5-FICBEN');
    expect(articleCode('C', 20, 'FICBEN')).toBe('C20-FICBEN');
    expect(articleCode('V', 14, 'FICBEN', 'AL')).toBe('V14-FICBEN-AL');
    expect(ARTICLE_CODE_RE.test('V14-FICBEN')).toBe(true);
    expect(suggestVarietyCode('Ficus benjamina')).toBe('FICBEN');
  });
  it('R8 – codice varietà doppio rifiutato', () => {
    expect(() => saveVariety(db, admin, { code: 'FICBEN', botanical_name: 'X y', name_it: 'X', family: 'F' }, true)).toThrow(/esiste già/);
  });
});

describe('Trasformazioni e genealogia', () => {
  it('Rinvaso reale: primo, secondo figlio e nipote', () => {
    const p = receive('2026-07-01', 1000);
    const a = ops.repot(db, admin, { parents: [{ lot_id: p.id, qty: 400 }], children: [{ article_code: 'V14-FICBEN', qty: 390, location_id: loc('IT-001', 'S3') }], scrap_qty: 10, scrap_reason: 'moria', date: '2026-08-01' }).lots[0];
    expect(a.code).toBe('IT-001-2607-001-A');
    expect(stockOf(db, p.id)).toBe(600); // rinvaso parziale: il padre resta aperto
    const b = ops.repot(db, admin, { parents: [{ lot_id: p.id, qty: 600 }], children: [{ article_code: 'V14-FICBEN', qty: 600, location_id: loc('IT-001', 'S3') }], date: '2026-09-01' }).lots[0];
    expect(b.code).toBe('IT-001-2607-001-B');
    expect(one(db, 'SELECT closed FROM lots WHERE id = ?', p.id).closed).toBe(1); // R13
    const a1 = ops.repot(db, admin, { parents: [{ lot_id: a.id, qty: 390 }], children: [{ article_code: 'V19-FICBEN', qty: 385, location_id: loc('IT-001', 'S3') }], scrap_qty: 5, scrap_reason: 'qualita', date: '2026-10-01' }).lots[0];
    expect(a1.code).toBe('IT-001-2607-001-A1');
  });
  it('T6 reale – trasferimento tra sedi crea un figlio con il prefisso nuovo', () => {
    const p = receive('2026-07-01', 100, 2);
    const a = ops.repot(db, admin, { parents: [{ lot_id: p.id, qty: 100 }], children: [{ article_code: 'V14-FICBEN', qty: 100, location_id: loc('IT-001', 'S3') }], date: '2026-08-01' }).lots[0];
    const t = ops.transferLot(db, admin, { lot_id: a.id, qty: 60, to_location_id: loc('IT-002', 'T1'), date: '2026-09-01' }).lots[0];
    expect(t.code).toBe('IT-002-2607-001-A1');
    expect(stockOf(db, a.id)).toBe(40);
    expect(costOf(db, t.id)).toBe(120); // R23: il trasferimento non aggiunge costi
  });
  it('T7 – unione: nuovo codice radice e due righe di genealogia (R6)', () => {
    for (let i = 0; i < 2; i++) receive('2027-11-02', 10, 0, 'V14-FICBEN');
    const x = receive('2027-11-03', 60, 0, 'V14-FICBEN');
    const y = receive('2027-11-04', 40, 0, 'V14-FICBEN');
    const u = ops.mergeLots(db, admin, { parents: [{ lot_id: x.id, qty: 60 }, { lot_id: y.id, qty: 40 }], location_id: loc('IT-001', 'S3'), date: '2027-11-20' }).lots[0];
    expect(u.code).toBe('IT-001-2711-005');
    expect(one(db, 'SELECT COUNT(*) c FROM genealogy WHERE child_id = ?', u.id).c).toBe(2);
    expect(stockOf(db, u.id)).toBe(100);
  });
  it('T8 – unione di articoli diversi rifiutata', () => {
    const x = receive('2027-11-03', 60, 0, 'V14-FICBEN');
    const y = receive('2027-11-04', 40, 0, 'V19-FICBEN');
    expect(() => ops.mergeLots(db, admin, { parents: [{ lot_id: x.id, qty: 60 }, { lot_id: y.id, qty: 40 }], location_id: loc('IT-001', 'S3'), date: '2027-11-20' })).toThrow(/stesso articolo/);
  });
  it('R7 – rinvaso con più padri: nuovo codice radice', () => {
    const x = receive('2026-07-03', 50);
    const y = receive('2026-07-04', 30);
    const c = ops.repot(db, admin, { parents: [{ lot_id: x.id, qty: 50 }, { lot_id: y.id, qty: 30 }], children: [{ article_code: 'V14-FICBEN', qty: 80, location_id: loc('IT-001', 'S3') }], date: '2026-09-10' }).lots[0];
    expect(c.code).toBe('IT-001-2609-001');
  });
});

describe('Controlli sui movimenti', () => {
  it('T9 – scarico di 700 da un lotto di 650 rifiutato (R11)', () => {
    const l = receive('2026-07-01', 650);
    expect(() => ops.unload(db, admin, { lot_id: l.id, qty: 700, reason: 'moria', date: '2026-07-10' })).toThrow(/R11/);
  });
  it('T10 – rinvaso che non quadra rifiutato (R12)', () => {
    const l = receive('2026-07-01', 650);
    expect(() =>
      ops.repot(db, admin, { parents: [{ lot_id: l.id, qty: 400 }], children: [{ article_code: 'V14-FICBEN', qty: 390, location_id: loc('IT-001', 'S3') }], scrap_qty: 5, scrap_reason: 'moria', date: '2026-08-01' }),
    ).toThrow(/R12/);
  });
  it('T11 – vendita da un lotto bloccato rifiutata (R15)', () => {
    const l = receive('2026-07-01', 100);
    ops.blockLot(db, admin, l.id, 'Malattia');
    expect(() => issueSale(db, admin, { doc_type: 'DDT', number: '1', date: '2026-07-05', customer: 'C', lines: [{ article_code: 'V09-FICBEN', qty: 10, allocations: [{ lot_id: l.id, location_id: loc('IT-001', 'S3'), qty: 10 }] }] })).toThrow(/bloccato/);
    expect(() => ops.moveLots(db, admin, { date: '2026-07-05', moves: [{ lot_id: l.id, from_location_id: loc('IT-001', 'S3'), to_location_id: loc('IT-001', 'S4'), qty: 10 }] })).toThrow(/bloccato/);
    ops.unblockLot(db, admin, l.id, 'Verificato');
    expect(one(db, 'SELECT COUNT(*) c FROM lot_blocks WHERE lot_id = ? AND unblocked_at IS NOT NULL', l.id).c).toBe(1);
  });
  it('T12 – utente senza permesso "rettifiche": rifiutato dal server (R26)', () => {
    const pid = insert(db, 'profiles', { name: 'Operatore', is_admin: 0 });
    insert(db, 'profile_permissions', { profile_id: pid, perm: 'sposta' });
    const uid = insert(db, 'users', { username: 'op', full_name: 'Op', password_hash: hashPassword('xxxxxx'), profile_id: pid, active: 1, created_at: nowIso() });
    const op = loadUser(db, uid)!;
    const l = receive('2026-07-01', 100);
    expect(() => ops.inventoryAdjust(db, op, { lot_id: l.id, location_id: loc('IT-001', 'S3'), counted: 90, date: '2026-07-10' })).toThrow(/non permessa/);
    expect(() => ops.blockLot(db, op, l.id, 'x')).toThrow(/amministratore/);
  });
  it('T15 – inventario: attesi 650, contati 640 → rettifica −10 (R16)', () => {
    const l = receive('2026-07-01', 650);
    const r = ops.inventoryAdjust(db, admin, { lot_id: l.id, location_id: loc('IT-001', 'S3'), counted: 640, date: '2026-11-28' });
    expect(r.diff).toBe(-10);
    expect(one(db, "SELECT reason, causale FROM movements WHERE op_id = ?", r.op_id)).toMatchObject({ reason: 'inventario', causale: 'rettifica_negativa' });
    expect(stockOf(db, l.id)).toBe(640);
  });
  it('Spostamento parziale: giacenza per posizione, totale invariato', () => {
    const l = receive('2026-07-01', 650);
    ops.moveLots(db, admin, { date: '2026-07-10', moves: [{ lot_id: l.id, from_location_id: loc('IT-001', 'S3'), to_location_id: loc('IT-001', 'S1'), qty: 300, scrap_qty: 5, scrap_reason: 'moria' }] });
    expect(stockAt(db, l.id, loc('IT-001', 'S3'))).toBe(345);
    expect(stockAt(db, l.id, loc('IT-001', 'S1'))).toBe(300);
    expect(stockOf(db, l.id)).toBe(645);
  });
  it('R14/R17 – annullo del documento di vendita: storno degli scarichi', () => {
    const l = receive('2026-07-01', 100, 1);
    ops.addReservation(db, admin, l.id, { customer: 'Cliente', qty: 30 });
    const s = issueSale(db, admin, { doc_type: 'DDT', number: '5', date: '2026-07-05', customer: 'cliente', lines: [{ article_code: 'V09-FICBEN', qty: 30, allocations: [{ lot_id: l.id, location_id: loc('IT-001', 'S3'), qty: 30 }] }] });
    expect(stockOf(db, l.id)).toBe(70);
    expect(one(db, 'SELECT status FROM reservations WHERE lot_id = ?', l.id).status).toBe('evasa');
    cancelSale(db, admin, s.doc_id, 'Errore');
    expect(stockOf(db, l.id)).toBe(100);
    expect(costOf(db, l.id)).toBe(100);
    expect(one(db, 'SELECT status FROM reservations WHERE lot_id = ?', l.id).status).toBe('attiva');
    expect(one(db, 'SELECT COUNT(*) c FROM movements WHERE lot_id = ?', l.id).c).toBe(3); // niente si cancella
  });
  it('R18 – rinvaso totale: le prenotazioni passano al figlio', () => {
    const l = receive('2026-07-01', 100);
    ops.addReservation(db, admin, l.id, { customer: 'C', qty: 40 });
    const c = ops.repot(db, admin, { parents: [{ lot_id: l.id, qty: 100 }], children: [{ article_code: 'V14-FICBEN', qty: 100, location_id: loc('IT-001', 'S3') }], date: '2026-08-01' }).lots[0];
    expect(one(db, 'SELECT lot_id FROM reservations').lot_id).toBe(c.id);
  });
  it('Storno di un rinvaso: padre riaperto, figlio annullato', () => {
    const l = receive('2026-07-01', 100, 1);
    const r = ops.repot(db, admin, { parents: [{ lot_id: l.id, qty: 100 }], children: [{ article_code: 'V14-FICBEN', qty: 100, location_id: loc('IT-001', 'S3') }], date: '2026-08-01' });
    ops.reverseOp(db, admin, r.op_id, 'Errore di registrazione');
    expect(stockOf(db, l.id)).toBe(100);
    expect(costOf(db, l.id)).toBe(100);
    expect(one(db, 'SELECT closed FROM lots WHERE id = ?', l.id).closed).toBe(0);
    expect(one(db, 'SELECT cancelled FROM lots WHERE id = ?', r.lots[0].id).cancelled).toBe(1);
  });
});

describe('Costi (R20–R24)', () => {
  it('T13 – Esempio A: figlio 630 pz, costo 1.420 €, unitario 2,25 €', () => {
    const vaso = saveMaterial(db, admin, { warehouse_code: 'vasi', description: 'Vaso ø14 grigio', diameter: 14, color: 'grigio' }) as number;
    addPurchase(db, admin, { date: '2026-06-01', material_id: vaso, qty: 1000, unit_price: 0.5, site_code: 'IT-001' });
    const l = receive('2026-07-01', 1000, 1.2);
    expect(costOf(db, l.id)).toBe(1200);
    issueSale(db, admin, { doc_type: 'DDT', number: '1', date: '2026-09-10', customer: 'C', lines: [{ article_code: 'V09-FICBEN', qty: 350, allocations: [{ lot_id: l.id, location_id: loc('IT-001', 'S3'), qty: 350 }] }] });
    expect(costOf(db, l.id)).toBe(780);
    // quota indiretti 325 € (inserita come costo del lotto)
    db.prepare("INSERT INTO lot_costs (lot_id, date, kind, amount) VALUES (?, '2027-06-30', 'indiretti', 325)").run(l.id);
    expect(costOf(db, l.id) / stockOf(db, l.id)).toBeCloseTo(1.7, 5);
    const c = ops.repot(db, admin, { parents: [{ lot_id: l.id, qty: 650 }], children: [{ article_code: 'V14-FICBEN', qty: 630, pot_material_id: vaso, location_id: loc('IT-001', 'S3') }], scrap_qty: 20, scrap_reason: 'moria', date: '2027-07-05' }).lots[0];
    expect(stockOf(db, l.id)).toBe(0);
    expect(one(db, 'SELECT closed FROM lots WHERE id = ?', l.id).closed).toBe(1);
    expect(stockOf(db, c.id)).toBe(630);
    expect(costOf(db, c.id)).toBe(1420);
    expect(costOf(db, c.id) / 630).toBeCloseTo(2.25, 2);
    // i vasi escono dal magazzino della sede (R22)
    expect(one(db, 'SELECT SUM(qty) s FROM material_movements WHERE material_id = ? AND site_code = ?', vaso, 'IT-001').s).toBe(370);
  });
  it('T14 – ripartizione costi indiretti per pezzi-giorno', () => {
    expect(pieceDays([{ date: '2026-01-01', qty: 1000 }], '2026-01-01', '2026-03-31')).toBe(90000);
    expect(pieceDays([{ date: '2026-02-15', qty: 500 }], '2026-01-01', '2026-03-31')).toBe(500 * 45);
    expect(allocate(9000, [90000, 22500])).toEqual([7200, 1800]);
    // nel database, mese per mese (Fase 3): gennaio 3.900 €, X 1.000 pz tutto il mese, Y 500 pz dal 16 (16 giorni)
    const x = receive('2026-01-01', 1000);
    const y = receive('2026-01-16', 500);
    addIndirectCost(db, admin, { site_code: 'IT-001', month: '2026-01', voce: 'manodopera', amount: 3900 });
    runAllocation(db, admin, 'IT-001', '2026-01');
    expect(costOf(db, x.id)).toBe(3100); // 31.000 pezzi-giorno
    expect(costOf(db, y.id)).toBe(800); // 8.000 pezzi-giorno
    // ricalcolo idempotente
    runAllocation(db, admin, 'IT-001', '2026-01');
    expect(costOf(db, x.id)).toBe(3100);
  });
  it('R23 – lotto da talea parte da costo 0', () => {
    const t = ops.newCuttingLot(db, admin, { article_code: 'V09-FICBEN', qty: 500, date: '2026-03-10', site_code: 'IT-001', location_id: loc('IT-001', 'S4') }).lots[0];
    expect(t.code).toBe('IT-001-2603-001');
    expect(costOf(db, t.id)).toBe(0);
  });
});

describe('Vaso (R27)', () => {
  it('T16 – lotto V24 con vaso ø19 rifiutato, con vaso ø24 accettato (R27)', () => {
    saveVariety(db, admin, { code: 'OLEEUR', botanical_name: 'Olea europaea', name_it: 'Olivo', family: 'Mediterranee' }, true);
    saveArticle(db, admin, { variety_code: 'OLEEUR', container: 'V', diameter: 24 });
    const v19 = saveMaterial(db, admin, { warehouse_code: 'vasi', description: 'Vaso ø19 grigio', diameter: 19, color: 'grigio' }) as number;
    expect(() => receive('2026-07-01', 1000, 0, 'V24-OLEEUR', 'S3', 'IT-001', v19)).toThrow("Il vaso scelto è ø19 ma l'articolo V24-OLEEUR richiede un vaso ø24");
    expect(one(db, 'SELECT COUNT(*) c FROM lots').c).toBe(0);
    const v24 = saveMaterial(db, admin, { warehouse_code: 'vasi', description: 'Vaso ø24 grigio', diameter: 24, color: 'grigio' }) as number;
    const l = receive('2026-07-01', 1000, 0, 'V24-OLEEUR', 'S3', 'IT-001', v24);
    expect(one(db, 'SELECT pot_material_id FROM lots WHERE id = ?', l.id).pot_material_id).toBe(v24);
  });
});
