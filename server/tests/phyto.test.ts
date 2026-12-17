// Reparto Fitosanitario (Fase 4 §6.1): scarico automatico, storno, permessi, scheda lotto e figli, migrazione, programmazione
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { openDb, DB, one, all, insert } from '../db.js';
import { seedBase, seedDemo } from '../seed.js';
import { loadUser, hashPassword, login } from '../services/auth.js';
import * as ops from '../services/ops.js';
import { saveVariety, saveArticle } from '../services/master.js';
import { saveMaterial, addPurchase, adjustMaterial, listWarehouses } from '../services/materials.js';
import {
  registerTreatment, reverseTreatment, listTreatments, lotTreatments, saveRecipe, listRecipes, savePlan, listPlans, planPrefill,
  cancelPlan, listProducts, treatableLots, addDays,
} from '../services/phyto.js';
import { dashboard, operationsLog } from '../services/queries.js';
import { materialStock, costOf, stockOf, nowIso, today } from '../services/core.js';
import { createApp } from '../app.js';
import { User, Permission } from '../domain/permissions.js';

let db: DB;
let admin: User;
const loc = (site: string, code: string) => one(db, 'SELECT id FROM locations WHERE site_code = ? AND code = ? AND parent_id IS NULL', site, code).id as number;

function userWith(perms: Permission[], name: string) {
  const pid = insert(db, 'profiles', { name: `P-${name}`, is_admin: 0 });
  perms.forEach((p) => insert(db, 'profile_permissions', { profile_id: pid, perm: p }));
  const uid = insert(db, 'users', { username: name, full_name: name, password_hash: hashPassword('xxxxxx'), profile_id: pid, active: 1, created_at: nowIso() });
  return loadUser(db, uid)!;
}
const pot9 = () => {
  const id = saveMaterial(db, admin, { warehouse_code: 'vasi', description: 'Vaso ø9', diameter: 9, color: 'nero' }) as number;
  addPurchase(db, admin, { date: '2026-01-01', material_id: id, qty: 5000, unit_price: 0.1, site_code: 'IT-001' });
  return id;
};
const receive = (qty: number, area = 'S3', site = 'IT-001', price = 1) =>
  ops.receivePurchase(db, admin, {
    date: '2026-06-01', site_code: site, supplier: 'Fornitore', document: 'DDT 1',
    rows: [{ article_code: 'V09-FICBEN', qty, unit_price: price, allocations: [{ location_id: loc(site, area), qty }] }],
  }).lots[0];
const product = (name = 'Fungicida', unit = 'L', stock = 5, site = 'IT-001') => {
  const id = saveMaterial(db, admin, { warehouse_code: 'fitosanitari', description: name, package: 'flacone 1 L', active_ingredient: 'rame', registration_no: '123', unit }) as number;
  if (stock) addPurchase(db, admin, { date: '2026-05-01', material_id: id, qty: stock, unit_price: 20, site_code: site });
  return id;
};

beforeEach(() => {
  db = openDb(':memory:');
  seedBase(db);
  admin = loadUser(db, 1)!;
  saveVariety(db, admin, { code: 'FICBEN', botanical_name: 'Ficus benjamina', name_it: 'Ficus benjamina', family: 'Verdi' }, true);
  for (const d of [9, 14]) saveArticle(db, admin, { variety_code: 'FICBEN', container: 'V', diameter: d });
});

describe('Prodotti: giacenza per sede e scarico automatico', () => {
  it('l\'acquisto carica la sede, il trattamento scarica in automatico; nessun costo e nessun movimento sul lotto', () => {
    const p = product('Fungicida', 'L', 5);
    expect(materialStock(db, p, 'IT-001')).toBe(5);
    const lot = receive(500);
    const costBefore = costOf(db, lot.id);
    const r = registerTreatment(db, admin, { date: '2026-06-10', lot_ids: [lot.id], products: [{ material_id: p, dose: '2 ml/L', qty: '0,6' }], target: 'Oidio', preharvest_days: 7 });
    expect(materialStock(db, p, 'IT-001')).toBeCloseTo(4.4, 6);
    expect(one(db, 'SELECT causale, qty, op_id FROM material_movements WHERE op_id = ?', r.op_id)).toMatchObject({ causale: 'trattamento', qty: -0.6 });
    expect(r.warnings.filter((w) => !/giorni dopo il trattamento/.test(w))).toEqual([]); // la data fissa del test è oltre i 30 giorni
    // I trattamenti non entrano nel costo del lotto e non muovono le piante
    expect(costOf(db, lot.id)).toBe(costBefore);
    expect(stockOf(db, lot.id)).toBe(500);
    expect(Number(one(db, 'SELECT COUNT(*) c FROM movements WHERE op_id = ?', r.op_id).c)).toBe(0);
    // Registro: lotto con i pezzi del momento e la serra, prodotto con dose
    const [t] = listTreatments(db, admin, {});
    expect(t).toMatchObject({ status: 'eseguito', target: 'Oidio', site_code: 'IT-001', preharvest_days: 7 });
    expect(t.lots[0]).toMatchObject({ lot_id: lot.id, pcs: 500, areas: 'S3' });
    expect(t.products[0]).toMatchObject({ material_id: p, dose: '2 ml/L', qty: 0.6, registration_no: '123' });
    expect(listProducts(db, admin).find((x) => x.id === p)).toMatchObject({ stock: { 'IT-001': 4.4, 'IT-002': 0 }, treatments: 1 });
  });
  it('giacenza sotto zero: il trattamento si registra comunque, con un avviso (come i vasi nel rinvaso)', () => {
    const p = product('Insetticida', 'L', 0.2);
    const lot = receive(100);
    const r = registerTreatment(db, admin, { date: '2026-06-10', lot_ids: [lot.id], products: [{ material_id: p, qty: 0.5 }], target: 'Afidi' });
    expect(r.warnings[0]).toMatch(/sotto zero/);
    expect(materialStock(db, p, 'IT-001')).toBeCloseTo(-0.3, 6);
    adjustMaterial(db, admin, p, { site_code: 'IT-001', counted: 1 });
    expect(materialStock(db, p, 'IT-001')).toBe(1);
  });
  it('controlli: lotti aperti della stessa sede, avversità, prodotti fitosanitari, data non futura, sede dell\'acquisto', () => {
    const p = product();
    const a = receive(100, 'S3', 'IT-001');
    const b = receive(100, 'S1', 'IT-002');
    const base = { date: '2026-06-10', products: [{ material_id: p, qty: 0.1 }], target: 'Oidio' };
    expect(() => registerTreatment(db, admin, { ...base, lot_ids: [a.id, b.id] })).toThrow(/stessa sede/);
    expect(() => registerTreatment(db, admin, { ...base, lot_ids: [] })).toThrow(/almeno un lotto/);
    expect(() => registerTreatment(db, admin, { ...base, lot_ids: [a.id], target: ' ' })).toThrow(/avversità/);
    expect(() => registerTreatment(db, admin, { ...base, lot_ids: [a.id], products: [] })).toThrow(/almeno un prodotto/);
    expect(() => registerTreatment(db, admin, { ...base, lot_ids: [a.id], products: [{ material_id: p }] })).toThrow(/quantità usata/);
    expect(() => registerTreatment(db, admin, { ...base, lot_ids: [a.id], date: addDays(today(), 2) })).toThrow(/Programmazione/);
    const vaso = pot9();
    expect(() => registerTreatment(db, admin, { ...base, lot_ids: [a.id], products: [{ material_id: vaso, qty: 1 }] })).toThrow(/fitosanitario non trovato/);
    ops.unload(db, admin, { lot_id: a.id, qty: 100, reason: 'moria', date: '2026-06-05', causale: 'scarto' });
    expect(() => registerTreatment(db, admin, { ...base, lot_ids: [a.id] })).toThrow(/chiuso/);
    expect(treatableLots(db, admin).map((l) => l.id)).toEqual([b.id]);
    // Un lotto bloccato (es. per malattia) si può trattare
    ops.blockLot(db, admin, b.id, 'Cocciniglia');
    const p2 = product('Olio', 'L', 3, 'IT-002');
    expect(registerTreatment(db, admin, { ...base, products: [{ material_id: p2, qty: 1 }], lot_ids: [b.id] }).id).toBeGreaterThan(0);
    expect(() => addPurchase(db, admin, { date: '2026-05-01', material_id: p, qty: 1, unit_price: 2 })).toThrow(/sede/);
  });
});

describe('Storno', () => {
  it('stornando un trattamento il prodotto torna in giacenza; resta nello storico come stornato', () => {
    const p = product('Fungicida', 'L', 5);
    const o = product('Olio', 'L', 10);
    const lot = receive(300);
    const r = registerTreatment(db, admin, { date: '2026-06-10', lot_ids: [lot.id], products: [{ material_id: p, qty: 0.5 }, { material_id: o, qty: 2 }], target: 'Cocciniglia' });
    expect(materialStock(db, o, 'IT-001')).toBe(8);
    expect(() => reverseTreatment(db, admin, r.id, ' ')).toThrow(/motivo/);
    // Il generico «Storna operazione» rimanda al Quaderno di campagna
    expect(() => ops.reverseOp(db, admin, r.op_id, 'x')).toThrow(/Quaderno di campagna/);
    expect(operationsLog(db, admin, {}).find((x) => x.id === r.op_id)!.can_reverse).toBe(false);
    reverseTreatment(db, admin, r.id, 'Lotto sbagliato');
    expect(materialStock(db, p, 'IT-001')).toBe(5);
    expect(materialStock(db, o, 'IT-001')).toBe(10);
    // Mai UPDATE o DELETE sui movimenti: quelli originali restano, si aggiungono gli opposti
    expect(all(db, 'SELECT causale, qty FROM material_movements WHERE material_id = ? ORDER BY id', p).map((m) => [m.causale, m.qty])).toEqual([['acquisto', 5], ['trattamento', -0.5], ['storno_trattamento', 0.5]]);
    const t = listTreatments(db, admin, {}).find((x) => x.id === r.id)!;
    expect(t).toMatchObject({ status: 'stornato', reversed_reason: 'Lotto sbagliato' });
    expect(() => reverseTreatment(db, admin, r.id, 'ancora')).toThrow(/già stornato/);
    expect(listProducts(db, admin).find((x) => x.id === p)!.used_12m).toBe(0);
  });
});

describe('Permessi', () => {
  it('senza il permesso «fitosanitario» niente sezione: 403 su servizi e API; la scheda lotto resta leggibile', async () => {
    const p = product();
    const lot = receive(100);
    const t = registerTreatment(db, admin, { date: '2026-06-10', lot_ids: [lot.id], products: [{ material_id: p, qty: 0.1 }], target: 'Oidio' });
    const comm = userWith(['prenotazioni', 'vendite', 'vedi_costi', 'materiali'], 'giulia');
    const status403 = (fn: () => any) => {
      try {
        fn();
      } catch (e: any) {
        return e.status;
      }
      return 200;
    };
    expect(status403(() => registerTreatment(db, comm, { date: '2026-06-10', lot_ids: [lot.id], products: [{ material_id: p, qty: 0.1 }], target: 'x' }))).toBe(403);
    expect(status403(() => reverseTreatment(db, comm, t.id, 'x'))).toBe(403);
    expect(status403(() => listTreatments(db, comm, {}))).toBe(403);
    expect(status403(() => listProducts(db, comm))).toBe(403);
    expect(status403(() => saveRecipe(db, comm, { name: 'R', items: [{ material_id: p }] }))).toBe(403);
    expect(status403(() => savePlan(db, comm, { due_date: '2026-12-31', lot_ids: [lot.id], target: 'x' }))).toBe(403);
    // Con «materiali» non si gestiscono i fitosanitari: sono passati al Fitosanitario
    expect(status403(() => addPurchase(db, comm, { date: '2026-05-01', material_id: p, qty: 1, unit_price: 2, site_code: 'IT-001' }))).toBe(403);
    expect(status403(() => saveMaterial(db, comm, { warehouse_code: 'fitosanitari', description: 'X', unit: 'L' }))).toBe(403);
    expect(status403(() => adjustMaterial(db, comm, p, { site_code: 'IT-001', counted: 3 }))).toBe(403);
    // …e chi ha solo «fitosanitario» li gestisce senza toccare gli altri materiali
    const fito = userWith(['fitosanitario'], 'luca');
    expect(addPurchase(db, fito, { date: '2026-05-02', material_id: p, qty: 1, unit_price: 2, site_code: 'IT-001' })).toBeGreaterThan(0);
    expect(status403(() => saveMaterial(db, fito, { warehouse_code: 'vasi', description: 'Vaso', diameter: 9 }))).toBe(403);
    expect(dashboard(db, comm).phyto_due).toBeNull();
    expect(dashboard(db, fito).phyto_due).toEqual([]);

    const app = createApp(db, { uploadsDir: path.join(os.tmpdir(), 'fs-gestionale-test-uploads') });
    const server = app.listen(0);
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
      const get = (token: string, url: string) => fetch(`${base}${url}`, { headers: { authorization: `Bearer ${token}` } });
      const { token: tg } = login(db, 'giulia', 'xxxxxx');
      const { token: tl } = login(db, 'luca', 'xxxxxx');
      for (const url of ['/phyto/treatments', '/phyto/products', '/phyto/recipes', '/phyto/plans', '/phyto/lots']) {
        expect((await get(tg, url)).status).toBe(403);
        expect((await get(tl, url)).status).toBe(200);
      }
      const post = await fetch(`${base}/phyto/treatments`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tg}` }, body: JSON.stringify({ date: '2026-06-10', lot_ids: [lot.id], products: [{ material_id: p, qty: 0.1 }], target: 'x' }) });
      expect(post.status).toBe(403);
      const lotView = await get(tg, `/lots/${lot.id}/treatments`);
      expect(lotView.status).toBe(200);
      expect((await lotView.json()).own).toHaveLength(1);
    } finally {
      server.close();
    }
  });
});

describe('Scheda lotto e lotti derivati', () => {
  it('il lotto vede i suoi trattamenti; i figli non li ereditano ma li vedono come «lotti di origine», anche dai nonni', () => {
    const v9 = pot9();
    const v14 = saveMaterial(db, admin, { warehouse_code: 'vasi', description: 'Vaso ø14', diameter: 14, color: 'nero' }) as number;
    addPurchase(db, admin, { date: '2026-01-01', material_id: v14, qty: 1000, unit_price: 0.2, site_code: 'IT-001' });
    const p = product();
    const parent = ops.receivePurchase(db, admin, { date: '2026-06-01', site_code: 'IT-001', supplier: 'F', document: 'D', rows: [{ article_code: 'V09-FICBEN', qty: 1000, unit_price: 1, pot_material_id: v9, allocations: [{ location_id: loc('IT-001', 'S3'), qty: 1000 }] }] }).lots[0];
    const t1 = registerTreatment(db, admin, { date: '2026-06-10', lot_ids: [parent.id], products: [{ material_id: p, qty: 0.4 }], target: 'Oidio', preharvest_days: 3 });
    // D2: per trattarne solo una parte si divide prima il lotto (rinvaso nello stesso articolo, senza vasi nuovi)
    const split = ops.repot(db, admin, { parents: [{ lot_id: parent.id, qty: 400 }], children: [{ article_code: 'V09-FICBEN', qty: 400, pot_material_id: v9, pots_used: 0, location_id: loc('IT-001', 'S4') }], date: '2026-06-20' });
    const child = split.lots[0];
    const t2 = registerTreatment(db, admin, { date: '2026-06-21', lot_ids: [child.id], products: [{ material_id: p, qty: 0.2 }], target: 'Afidi' });
    // Trattamento sul padre dopo la divisione: riguarda solo le piante rimaste nel padre
    const t3 = registerTreatment(db, admin, { date: '2026-06-25', lot_ids: [parent.id], products: [{ material_id: p, qty: 0.1 }], target: 'Dopo la divisione' });
    const grand = ops.repot(db, admin, { parents: [{ lot_id: child.id, qty: 100 }], children: [{ article_code: 'V14-FICBEN', qty: 100, pot_material_id: v14, location_id: loc('IT-001', 'S5') }], date: '2026-07-01' }).lots[0];

    const ofParent = lotTreatments(db, parent.id);
    expect(ofParent.own.map((t) => t.id)).toEqual([t3.id, t1.id]); // il trattamento del figlio non risale al padre
    expect(ofParent.ancestors).toEqual([]);
    const ofChild = lotTreatments(db, child.id);
    expect(ofChild.own.map((t) => t.id)).toEqual([t2.id]); // non eredita t1
    expect(ofChild.ancestors.map((a) => [a.code, a.generation, a.treatments.map((t: any) => t.id)])).toEqual([[parent.code, 1, [t1.id]]]);
    const ofGrand = lotTreatments(db, grand.id);
    expect(ofGrand.own).toEqual([]);
    expect(ofGrand.ancestors.map((a) => [a.code, a.generation])).toEqual([[child.code, 1], [parent.code, 2]]);
    // Filtro della cronologia per lotto (anche solo le ultime cifre) e per serra
    expect(listTreatments(db, admin, { lot: child.code.slice(-5) }).map((t) => t.id)).toEqual([t2.id]);
    expect(listTreatments(db, admin, { location_id: loc('IT-001', 'S4') }).map((t) => t.id)).toEqual([t2.id]);
    expect(listTreatments(db, admin, { material_id: p, from: '2026-06-15', to: '2026-06-22' }).map((t) => t.id)).toEqual([t2.id]);
  });
});

describe('Ricette e programmazione', () => {
  it('ricetta riusabile; un programmato su una serra si trasforma in eseguito e compare in Home se vicino', () => {
    const p = product('Fungicida', 'L', 5);
    const o = product('Olio', 'L', 5);
    const rec = saveRecipe(db, admin, { name: 'Prevenzione', target: 'Oidio', items: [{ material_id: p, dose: '2 ml/L', qty: 0.5 }, { material_id: o, dose: '10 ml/L' }] }) as number;
    expect(() => saveRecipe(db, admin, { name: 'prevenzione', items: [{ material_id: p }] })).toThrow(/già una ricetta/);
    expect(() => saveRecipe(db, admin, { name: 'Doppia', items: [{ material_id: p }, { material_id: p }] })).toThrow(/due volte/);
    expect(listRecipes(db, admin)[0].items.map((i: any) => [i.description, i.dose, i.qty])).toEqual([['Fungicida', '2 ml/L', 0.5], ['Olio', '10 ml/L', null]]);
    const a = receive(200, 'S7');
    const b = receive(300, 'S7');
    receive(50, 'S8');
    const plan = savePlan(db, admin, { due_date: addDays(today(), 2), location_id: loc('IT-001', 'S7'), recipe_id: rec }) as number;
    const later = savePlan(db, admin, { due_date: addDays(today(), 30), lot_ids: [a.id], target: 'Controllo' }) as number;
    expect(() => savePlan(db, admin, { due_date: '2026-12-01', target: 'x' })).toThrow(/lotti oppure una serra/);
    expect(dashboard(db, admin).phyto_due!.map((x: any) => x.id)).toEqual([plan]);
    const pre = planPrefill(db, admin, plan);
    expect(pre.lot_ids.sort()).toEqual([a.id, b.id].sort());
    expect(pre).toMatchObject({ recipe_id: rec, target: 'Oidio' });
    const r = registerTreatment(db, admin, { date: today(), lot_ids: pre.lot_ids, products: pre.products.map((x: any) => ({ ...x, qty: x.qty ?? 0.3 })), target: pre.target, recipe_id: rec, plan_id: plan });
    expect(listPlans(db, admin, {}).find((x) => x.id === plan)).toMatchObject({ status: 'eseguito', treatment_id: r.id });
    expect(dashboard(db, admin).phyto_due).toEqual([]);
    expect(() => registerTreatment(db, admin, { date: today(), lot_ids: [a.id], products: [{ material_id: p, qty: 0.1 }], target: 'x', plan_id: plan })).toThrow(/già stato eseguito/);
    // Stornando il trattamento il programmato torna da fare
    reverseTreatment(db, admin, r.id, 'errore');
    expect(listPlans(db, admin, {}).find((x) => x.id === plan)!.status).toBe('programmato');
    cancelPlan(db, admin, later);
    expect(listPlans(db, admin, { status: 'annullato' }).map((x) => x.id)).toEqual([later]);
  });
});

describe('Migrazione e dati demo', () => {
  it('i fitosanitari esistenti passano al Fitosanitario: gli acquisti con sede diventano giacenza, una volta sola', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fs-fito-')), 'vecchio.db');
    // Database com'era prima della Fase 4: magazzino fitosanitari «solo registro», acquisti senza movimenti
    const d1 = openDb(file);
    seedBase(d1);
    d1.exec("UPDATE material_warehouses SET section = NULL WHERE code = 'fitosanitari'");
    const mid = insert(d1, 'materials', { warehouse_code: 'fitosanitari', description: 'Prodotto vecchio', unit: 'flaconi 1 L', attrs: '{}', created_at: nowIso() });
    insert(d1, 'material_purchases', { date: '2026-04-10', material_id: mid, qty: 6, unit: 'flaconi 1 L', total: 120, unit_price: 20, site_code: 'IT-001', created_at: nowIso() });
    insert(d1, 'material_purchases', { date: '2026-09-02', material_id: mid, qty: 4, unit: 'flaconi 1 L', total: 80, unit_price: 20, site_code: 'IT-002', created_at: nowIso() });
    insert(d1, 'material_purchases', { date: '2026-09-03', material_id: mid, qty: 2, unit: 'flaconi 1 L', total: 40, unit_price: 20, site_code: null, created_at: nowIso() });
    expect(materialStock(d1, mid, 'IT-001')).toBe(0);
    d1.close();

    const d2 = openDb(file);
    expect(one(d2, "SELECT section FROM material_warehouses WHERE code = 'fitosanitari'").section).toBe('fitosanitario');
    expect(materialStock(d2, mid, 'IT-001')).toBe(6);
    expect(materialStock(d2, mid, 'IT-002')).toBe(4);
    expect(one(d2, 'SELECT description, unit FROM materials WHERE id = ?', mid)).toMatchObject({ description: 'Prodotto vecchio', unit: 'flaconi 1 L' });
    expect(Number(one(d2, 'SELECT COUNT(*) c FROM material_purchases WHERE material_id = ?', mid).c)).toBe(3);
    expect(listWarehouses(d2).find((w) => w.code === 'fitosanitari')).toMatchObject({ section: 'fitosanitario', materials: 1 });
    d2.close();
    const d3 = openDb(file); // seconda apertura: niente doppioni
    expect(materialStock(d3, mid, 'IT-001')).toBe(6);
    expect(Number(one(d3, "SELECT COUNT(*) c FROM material_movements WHERE material_id = ?", mid).c)).toBe(2);
    d3.close();
  });
  it('dati demo: prodotti con giacenza, 2 ricette, trattamenti (uno stornato), 2 programmati di cui uno in scadenza', () => {
    db = openDb(':memory:'); // seedDemo parte solo da un database vuoto
    seedBase(db);
    seedDemo(db);
    const products = listProducts(db, admin);
    expect(products.length).toBeGreaterThanOrEqual(3);
    expect(products.every((p) => /\(demo\)/.test(p.description))).toBe(true);
    expect(products.every((p) => Object.values(p.stock).every((s: any) => s >= 0))).toBe(true);
    expect(listRecipes(db, admin)).toHaveLength(2);
    const ts = listTreatments(db, admin, {});
    expect(ts.filter((t) => t.status === 'eseguito').length).toBeGreaterThanOrEqual(4);
    expect(ts.filter((t) => t.status === 'stornato')).toHaveLength(1);
    const plans = listPlans(db, admin, { status: 'programmato' });
    expect(plans).toHaveLength(2);
    expect(dashboard(db, admin).phyto_due).toHaveLength(1);
    // Profili demo: il commerciale non ha il permesso
    const perms = (name: string) => all(db, 'SELECT perm FROM profile_permissions pp JOIN profiles p ON p.id = pp.profile_id WHERE p.name = ?', name).map((x) => x.perm);
    expect(perms('Capo serra')).toContain('fitosanitario');
    expect(perms('Ufficio commerciale')).not.toContain('fitosanitario');
    // Il figlio del ficus trattato vede il trattamento del lotto di origine
    const fic = ts.find((t) => t.target === 'Afidi sulle punte')!;
    const child = one(db, 'SELECT child_id FROM genealogy WHERE parent_id = ?', fic.lots[0].lot_id).child_id;
    expect(lotTreatments(db, child).ancestors[0].treatments[0].id).toBe(fic.id);
  });
});
