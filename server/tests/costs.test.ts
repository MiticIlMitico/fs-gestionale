// Fase 3 — Costi indiretti mese per mese: ripartizione mensile, spese pluri-mese, previste, storni, migrazione dai trimestri
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb, DB, one, all, insert } from '../db.js';
import { seedBase, seedDemo } from '../seed.js';
import { loadUser, hashPassword } from '../services/auth.js';
import * as ops from '../services/ops.js';
import { saveVariety, saveArticle, updateLocation } from '../services/master.js';
import {
  addIndirectCost, runAllocation, settleIndirectCost, reverseIndirectCost, monthTotal, previewAllocation, costsOverview,
  setMethod, cleanNote, costLabel,
} from '../services/indirect.js';
import { costOf, nowIso } from '../services/core.js';
import { spreadOverMonths, monthsBetween } from '../domain/costs.js';
import { User, Permission } from '../domain/permissions.js';

let db: DB;
let admin: User;
const loc = (site: string, code: string) => one(db, 'SELECT id FROM locations WHERE site_code = ? AND code = ? AND parent_id IS NULL', site, code).id as number;
const receive = (date: string, qty: number, area = 'S3', site = 'IT-001') =>
  ops.receivePurchase(db, admin, {
    date, site_code: site, supplier: 'F', document: 'DDT 1',
    rows: [{ article_code: 'V09-FICBEN', qty, unit_price: 0, allocations: [{ location_id: loc(site, area), qty }] }],
  }).lots[0];
const indirect = (lotId: number) => all(db, "SELECT amount FROM lot_costs WHERE lot_id = ? AND kind = 'indiretti' ORDER BY id", lotId).map((r) => r.amount);
function userWith(perms: Permission[], name: string) {
  const pid = insert(db, 'profiles', { name: `P-${name}`, is_admin: 0 });
  perms.forEach((p) => insert(db, 'profile_permissions', { profile_id: pid, perm: p }));
  const uid = insert(db, 'users', { username: name, full_name: name, password_hash: hashPassword('xxxxxx'), profile_id: pid, active: 1, created_at: nowIso() });
  return loadUser(db, uid)!;
}

beforeEach(() => {
  db = openDb(':memory:');
  seedBase(db);
  admin = loadUser(db, 1)!;
  saveVariety(db, admin, { code: 'FICBEN', botanical_name: 'Ficus benjamina', name_it: 'Ficus benjamina', family: 'Verdi' }, true);
  saveArticle(db, admin, { variety_code: 'FICBEN', container: 'V', diameter: 9 });
});

describe('Spese mese per mese', () => {
  it('una spesa su più mesi si divide in parti uguali al centesimo', () => {
    expect(spreadOverMonths(100, '2026-01', '2026-03').map((p) => p.amount)).toEqual([33.34, 33.33, 33.33]);
    expect(spreadOverMonths(-100, '2026-01', '2026-03').map((p) => p.amount)).toEqual([-33.34, -33.33, -33.33]);
    expect(monthsBetween('2026-11', '2027-02')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
    addIndirectCost(db, admin, { site_code: 'IT-001', voce: 'luce', period_from: '2026-03', period_to: '2026-04', amount: 300, notes: 'Bolletta Enel mar–apr' });
    expect(monthTotal(db, 'IT-001', '2026-03')).toBe(150);
    expect(monthTotal(db, 'IT-001', '2026-04')).toBe(150);
    expect(monthTotal(db, 'IT-001', '2026-05')).toBe(0);
  });

  it('controlli: mese, periodo al contrario, importo, voce; il trimestre resta accettato come 3 mesi', () => {
    const base = { site_code: 'IT-001', voce: 'acqua', amount: 10 };
    expect(() => addIndirectCost(db, admin, { ...base, month: '2026-13' })).toThrow(/mese/);
    expect(() => addIndirectCost(db, admin, { ...base, period_from: '2026-05', period_to: '2026-03' })).toThrow(/prima/);
    expect(() => addIndirectCost(db, admin, { ...base, month: '2026-05', amount: 0 })).toThrow(/maggiore di zero/);
    expect(() => addIndirectCost(db, admin, { ...base, month: '2026-05', voce: 'gas' })).toThrow(/Voce/);
    const id = addIndirectCost(db, admin, { ...base, quarter: '2026-Q2' });
    expect(one(db, 'SELECT period_from, period_to, status FROM indirect_costs WHERE id = ?', id)).toEqual({ period_from: '2026-04', period_to: '2026-06', status: 'sostenuta' });
  });

  it('nota pulita: facoltativa e senza ripetere la voce (punto 6)', () => {
    expect(cleanNote('luce', 'bolletta luce')).toBeNull();
    expect(cleanNote('luce', '(bolletta luce)')).toBeNull();
    expect(cleanNote('luce', 'Luce: bolletta Enel nov')).toBe('bolletta Enel nov');
    expect(costLabel('luce', 'Bolletta Enel nov')).toBe('Luce — Bolletta Enel nov');
    expect(costLabel('luce', 'bolletta luce')).toBe('Luce');
    expect(costLabel('acqua', null)).toBe('Acqua');
  });
});

describe('Ripartizione mensile (R24)', () => {
  it('ogni mese si ripartisce sulle piante di quel mese; un intervallo di mesi crea una sola operazione', () => {
    const a = receive('2026-03-01', 1000);
    const b = receive('2026-04-16', 1000, 'S4'); // in aprile c'è 15 giorni su 30
    addIndirectCost(db, admin, { site_code: 'IT-001', voce: 'manodopera', month: '2026-03', amount: 900 });
    addIndirectCost(db, admin, { site_code: 'IT-001', voce: 'manodopera', month: '2026-04', amount: 900 });
    const r = runAllocation(db, admin, 'IT-001', '2026-03', '2026-04');
    expect(r.months.map((m) => [m.month, m.total, m.lots])).toEqual([['2026-03', 900, 1], ['2026-04', 900, 2]]);
    // marzo: tutto ad A. Aprile: A 30.000 pezzi-giorno, B 15.000 → 600 e 300
    expect(costOf(db, a.id)).toBe(1500);
    expect(costOf(db, b.id)).toBe(300);
    expect(one(db, "SELECT COUNT(*) c FROM operations WHERE type = 'costi_indiretti'").c).toBe(1);
    expect(one(db, 'SELECT note FROM lot_costs WHERE lot_id = ? ORDER BY id LIMIT 1', a.id).note).toBe('Costi indiretti IT-001 mar 2026');
  });

  it('spesa pluri-mese: una bolletta bimestrale pesa su ogni mese per metà, con le piante di quel mese', () => {
    const a = receive('2026-03-01', 1000);
    const b = receive('2026-04-01', 1000, 'S4');
    addIndirectCost(db, admin, { site_code: 'IT-001', voce: 'luce', period_from: '2026-03', period_to: '2026-04', amount: 600, notes: 'Bolletta Enel mar–apr' });
    runAllocation(db, admin, 'IT-001', '2026-03', '2026-04');
    // marzo 300 € tutti ad A; aprile 300 € metà e metà
    expect(costOf(db, a.id)).toBe(450);
    expect(costOf(db, b.id)).toBe(150);
  });

  it('le spese previste non entrano nella ripartizione; «Segna come sostenuta» con l\'importo effettivo sì', () => {
    const a = receive('2026-03-01', 500);
    const prev = addIndirectCost(db, admin, { site_code: 'IT-001', voce: 'acqua', month: '2026-03', amount: 1000, status: 'prevista', due_date: '2026-04-15' }) as number;
    expect(monthTotal(db, 'IT-001', '2026-03')).toBe(0);
    expect(() => runAllocation(db, admin, 'IT-001', '2026-03')).toThrow(/Nessuna spesa sostenuta/);
    expect(costOf(db, a.id)).toBe(0);
    const ov = costsOverview(db, 2026);
    expect(ov.costs.find((c: any) => c.id === prev)).toMatchObject({ state: 'prevista', due: '2026-04-15' });
    expect(ov.monthly.find((m) => m.month === '2026-03')).toMatchObject({ sostenuta: 0, prevista: 1000 });

    const real = settleIndirectCost(db, admin, prev, { amount: 1080 }) as number;
    expect(() => settleIndirectCost(db, admin, prev, { amount: 1080 })).toThrow(/già/);
    expect(one(db, 'SELECT amount, status, replaces_id FROM indirect_costs WHERE id = ?', real)).toEqual({ amount: 1080, status: 'sostenuta', replaces_id: prev });
    // la prevista resta com'era: nessuna riga modificata
    expect(one(db, 'SELECT amount, status FROM indirect_costs WHERE id = ?', prev)).toEqual({ amount: 1000, status: 'prevista' });
    runAllocation(db, admin, 'IT-001', '2026-03');
    expect(costOf(db, a.id)).toBe(1080);
    expect(costsOverview(db, 2026).costs.find((c: any) => c.id === prev).state).toBe('sostituita');
  });

  it('storno di una spesa già ripartita: il mese risulta da ricalcolare e il ricalcolo registra solo la differenza', () => {
    const a = receive('2026-03-01', 500);
    addIndirectCost(db, admin, { site_code: 'IT-001', voce: 'manodopera', month: '2026-03', amount: 800 });
    const wrong = addIndirectCost(db, admin, { site_code: 'IT-001', voce: 'luce', month: '2026-03', amount: 200 }) as number;
    runAllocation(db, admin, 'IT-001', '2026-03');
    expect(costOf(db, a.id)).toBe(1000);
    expect(costsOverview(db, 2026).pending).toEqual([]);
    reverseIndirectCost(db, admin, wrong, 'importo doppio');
    expect(() => reverseIndirectCost(db, admin, wrong)).toThrow(/già stornata/);
    expect(costsOverview(db, 2026).pending).toMatchObject([{ site: 'IT-001', month: '2026-03', total: 800, allocated: 1000, diff: -200 }]);
    const p = previewAllocation(db, 'IT-001', '2026-03');
    expect(p.months[0]).toMatchObject({ total: 800, allocated: 1000, changes: 1 });
    expect(p.months[0].lots[0]).toMatchObject({ amount: 800, before: 1000, delta: -200 });
    runAllocation(db, admin, 'IT-001', '2026-03');
    expect(indirect(a.id)).toEqual([1000, -200]);
    expect(costsOverview(db, 2026).pending).toEqual([]);
  });

  it('si ripartisce solo a mese chiuso; il mese senza piante non lascia avvisi', () => {
    const next = new Date();
    next.setMonth(next.getMonth() + 1);
    const ym = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
    addIndirectCost(db, admin, { site_code: 'IT-001', voce: 'luce', month: ym, amount: 10 });
    expect(() => runAllocation(db, admin, 'IT-001', ym)).toThrow(/mese chiuso/);
    addIndirectCost(db, admin, { site_code: 'IT-002', voce: 'luce', month: '2026-01', amount: 50 });
    const r = runAllocation(db, admin, 'IT-002', '2026-01');
    expect(r.months[0]).toMatchObject({ total: 50, lots: 0 });
    expect(costsOverview(db, 2026).pending.filter((x) => x.site === 'IT-002')).toEqual([]);
  });

  it('permessi: chi vede i costi non può inserire, segnare come sostenuta, stornare o ripartire', () => {
    const viewer = userWith(['vedi_costi'], 'vista');
    const id = addIndirectCost(db, admin, { site_code: 'IT-001', voce: 'luce', month: '2026-03', amount: 10, status: 'prevista' }) as number;
    expect(() => addIndirectCost(db, viewer, { site_code: 'IT-001', voce: 'luce', month: '2026-03', amount: 10 })).toThrow(/permess/);
    expect(() => settleIndirectCost(db, viewer, id, {})).toThrow(/permess/);
    expect(() => reverseIndirectCost(db, viewer, id)).toThrow(/permess/);
    expect(() => runAllocation(db, viewer, 'IT-001', '2026-03')).toThrow(/permess/);
    expect(() => setMethod(db, viewer, 'mq')).toThrow(/amministratore/);
  });

  it('criterio m²: si attiva solo se tutte le serre usate hanno la superficie (punto 7)', () => {
    const d = new Date();
    const recent = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
    receive(recent, 100, 'T2', 'IT-002');
    updateLocation(db, admin, loc('IT-002', 'T2'), { sqm: null });
    expect(costsOverview(db).sqm_missing.map((a: any) => `${a.site_code} ${a.code}`)).toEqual(['IT-002 T2']);
    expect(() => setMethod(db, admin, 'mq')).toThrow(/Mancano: IT-002 T2/);
    updateLocation(db, admin, loc('IT-002', 'T2'), { sqm: 400 });
    setMethod(db, admin, 'mq');
    expect(one(db, "SELECT value FROM settings WHERE key = 'indirect_method'").value).toBe('mq');
  });
});

describe('Migrazione dai trimestri', () => {
  it('un database con costi e ripartizioni trimestrali si apre: il trimestre diventa un periodo di 3 mesi e la ripartizione 3 mensili', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fs-costi-')), 'vecchio.db');
    // 1. database "vecchio": tabelle dei costi come prima della Fase 3
    const old = new DatabaseSync(file);
    old.exec(`
      CREATE TABLE indirect_costs (id INTEGER PRIMARY KEY, site_code TEXT NOT NULL, quarter TEXT NOT NULL, voce TEXT NOT NULL, amount REAL NOT NULL, notes TEXT, created_by INTEGER, created_at TEXT NOT NULL);
      CREATE TABLE indirect_allocations (id INTEGER PRIMARY KEY, site_code TEXT NOT NULL, quarter TEXT NOT NULL, lot_id INTEGER NOT NULL, piece_days REAL NOT NULL, amount REAL NOT NULL, method TEXT NOT NULL, run_at TEXT NOT NULL, user_id INTEGER);
    `);
    old.close();
    // 2. lo riempiamo come faceva la versione trimestrale (un lotto, 900 € nel 2° trimestre già ripartiti)
    db = openDb(file);
    seedBase(db);
    admin = loadUser(db, 1)!;
    saveVariety(db, admin, { code: 'FICBEN', botanical_name: 'Ficus benjamina', name_it: 'Ficus benjamina', family: 'Verdi' }, true);
    saveArticle(db, admin, { variety_code: 'FICBEN', container: 'V', diameter: 9 });
    const a = receive('2026-04-01', 1000);
    const b = receive('2026-04-01', 1000, 'S4');
    insert(db, 'indirect_costs', { site_code: 'IT-001', quarter: '2026-Q2', voce: 'luce', amount: 600, notes: 'bolletta luce', created_at: nowIso(), period_from: null, period_to: null });
    insert(db, 'indirect_costs', { site_code: 'IT-001', quarter: '2026-Q2', voce: 'manodopera', amount: 300, created_at: nowIso(), period_from: null, period_to: null });
    const op = insert(db, 'operations', { type: 'costi_indiretti', date: '2026-06-30', recorded_at: nowIso(), user_id: 1 });
    for (const [lot, amt] of [[a.id, 450], [b.id, 450]]) {
      insert(db, 'indirect_allocations', { site_code: 'IT-001', quarter: '2026-Q2', lot_id: lot, piece_days: 91000, amount: amt, method: 'pezzi_giorno', run_at: '2026-07-01T08:00:00.000Z', user_id: 1 });
      insert(db, 'lot_costs', { lot_id: lot, op_id: op, date: '2026-06-30', kind: 'indiretti', amount: amt, note: 'Costi indiretti IT-001 2026-Q2' });
    }
    db.close();

    // 3. riapertura: migrazione
    db = openDb(file);
    admin = loadUser(db, 1)!;
    expect(all(db, 'SELECT quarter, period_from, period_to, status, amount FROM indirect_costs ORDER BY id')).toEqual([
      { quarter: '2026-Q2', period_from: '2026-04', period_to: '2026-06', status: 'sostenuta', amount: 600 },
      { quarter: '2026-Q2', period_from: '2026-04', period_to: '2026-06', status: 'sostenuta', amount: 300 },
    ]);
    expect(monthTotal(db, 'IT-001', '2026-04')).toBe(300);
    const runs = all(db, 'SELECT month, total, lots, legacy FROM indirect_runs ORDER BY month');
    expect(runs).toEqual([
      { month: '2026-04', total: 300, lots: 2, legacy: 1 },
      { month: '2026-05', total: 300, lots: 2, legacy: 1 },
      { month: '2026-06', total: 300, lots: 2, legacy: 1 },
    ]);
    // nessun mese risulta da ripartire, e la riapertura non duplica nulla
    expect(costsOverview(db, 2026).pending).toEqual([]);
    db.close();
    db = openDb(file);
    admin = loadUser(db, 1)!;
    expect(one(db, 'SELECT COUNT(*) c FROM indirect_runs').c).toBe(3);
    // il costo dei lotti non cambia con la migrazione; un ricalcolo mensile registra solo le differenze (qui nessuna)
    expect(costOf(db, a.id)).toBe(450);
    runAllocation(db, admin, 'IT-001', '2026-04', '2026-06');
    expect(costOf(db, a.id)).toBe(450);
    expect(costOf(db, b.id)).toBe(450);
    expect(indirect(a.id)).toEqual([450]);
    db.close();
  });
});

describe('Dati demo', () => {
  it('il seed ha costi mensili sostenuti e ripartiti, previste future e un mese chiuso da ripartire', () => {
    const d = openDb(':memory:');
    seedBase(d);
    seedDemo(d);
    const ov = costsOverview(d, 2026);
    expect(ov.costs.some((c: any) => c.state === 'prevista' && c.period_from === '2027-01' && c.voce === 'acqua' && c.site_code === 'IT-002' && c.amount === 1000)).toBe(true);
    expect(ov.costs.some((c: any) => c.state === 'sostituita')).toBe(true);
    expect(ov.runs.length).toBeGreaterThan(10);
    expect(ov.pending.some((p) => p.month === '2026-11')).toBe(true);
    // ogni ripartizione torna al centesimo con quanto finito nei lotti
    const inLots = d.prepare("SELECT ROUND(SUM(amount), 2) s FROM lot_costs WHERE kind = 'indiretti'").get() as any;
    const runs = d.prepare('SELECT ROUND(SUM(total), 2) s FROM indirect_runs r WHERE r.id = (SELECT MAX(id) FROM indirect_runs x WHERE x.site_code = r.site_code AND x.month = r.month) AND r.lots > 0').get() as any;
    expect(inLots.s).toBe(runs.s);
    d.close();
  });
});
