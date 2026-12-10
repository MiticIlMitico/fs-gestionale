// Regola del vaso (R27): il vaso o la ciotola del lotto coincidono con il codice articolo
import { describe, it, expect, beforeEach } from 'vitest';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { openDb, DB, one, all, run, insert } from '../db.js';
import { seedBase, seedDemo } from '../seed.js';
import { loadUser, hashPassword, login } from '../services/auth.js';
import * as ops from '../services/ops.js';
import { saveVariety, saveArticle } from '../services/master.js';
import { saveMaterial, addPurchase } from '../services/materials.js';
import { incoherentPotLots } from '../services/queries.js';
import { stockOf, costOf, nowIso } from '../services/core.js';
import { potMismatch, potMatchesArticle, articleContainer } from '../domain/pots.js';
import { createApp } from '../app.js';
import { User, Permission } from '../domain/permissions.js';

let db: DB;
let admin: User;
const loc = (site: string, code: string) => one(db, 'SELECT id FROM locations WHERE site_code = ? AND code = ? AND parent_id IS NULL', site, code).id as number;
const lot = (id: number) => one(db, 'SELECT * FROM lots WHERE id = ?', id);
const mat = (warehouse_code: string, d: number, color = 'grigio') =>
  saveMaterial(db, admin, { warehouse_code, description: `${warehouse_code === 'ciotole' ? 'Ciotola' : 'Vaso'} ø${d} ${color}`, diameter: d, color }) as number;
const receive = (article: string, pot: number | null, qty = 100) =>
  ops.receivePurchase(db, admin, {
    date: '2026-07-01', site_code: 'IT-001', supplier: 'F', document: 'DDT 1',
    rows: [{ article_code: article, qty, unit_price: 1, pot_material_id: pot, allocations: [{ location_id: loc('IT-001', 'S3'), qty }] }],
  }).lots[0];
function userWith(perms: Permission[], name = 'op') {
  const pid = insert(db, 'profiles', { name: `P-${name}`, is_admin: 0 });
  perms.forEach((p) => insert(db, 'profile_permissions', { profile_id: pid, perm: p }));
  const uid = insert(db, 'users', { username: name, full_name: name, password_hash: hashPassword('xxxxxx'), profile_id: pid, active: 1, created_at: nowIso() });
  return loadUser(db, uid)!;
}

beforeEach(() => {
  db = openDb(':memory:');
  seedBase(db);
  admin = loadUser(db, 1)!;
  saveVariety(db, admin, { code: 'OLEEUR', botanical_name: 'Olea europaea', name_it: 'Olivo', family: 'Mediterranee' }, true);
  saveVariety(db, admin, { code: 'LAVANG', botanical_name: 'Lavandula angustifolia', name_it: 'Lavanda', family: 'Aromatiche' }, true);
  for (const d of [5.5, 14, 19, 24]) saveArticle(db, admin, { variety_code: 'OLEEUR', container: 'V', diameter: d });
  saveArticle(db, admin, { variety_code: 'OLEEUR', container: 'V', diameter: 24, form_suffix: 'AL', plant_form: 'alberello' });
  saveArticle(db, admin, { variety_code: 'LAVANG', container: 'C', diameter: 20 });
  saveArticle(db, admin, { variety_code: 'LAVANG', container: 'V', diameter: 20 });
});

describe('Helper di dominio (F1.1)', () => {
  it('legge contenitore e diametro dal codice articolo, anche con decimali', () => {
    expect(articleContainer('V14-FICBEN')).toEqual({ container: 'V', diameter: 14 });
    expect(articleContainer('V05V5-FICBEN')).toEqual({ container: 'V', diameter: 5.5 });
    expect(articleContainer('C20-LAVANG')).toEqual({ container: 'C', diameter: 20 });
    expect(articleContainer('V24-OLEEUR-AL')).toEqual({ container: 'V', diameter: 24 });
    expect(() => articleContainer('V5,5-FICBEN')).toThrow(/non valido/);
  });
  it('compatibile solo con stesso diametro e stesso tipo', () => {
    expect(potMatchesArticle('V14-FICBEN', { warehouse_code: 'vasi', diameter: 14 })).toBe(true);
    expect(potMatchesArticle('V05V5-FICBEN', { warehouse_code: 'vasi', diameter: 5.5 })).toBe(true);
    expect(potMatchesArticle('V05V5-FICBEN', { warehouse_code: 'vasi', diameter: 5 })).toBe(false);
    expect(potMatchesArticle('V05-FICBEN', { warehouse_code: 'vasi', diameter: 5.5 })).toBe(false);
    expect(potMatchesArticle('C20-LAVANG', { warehouse_code: 'ciotole', diameter: 20 })).toBe(true);
    expect(potMatchesArticle('C20-LAVANG', { warehouse_code: 'vasi', diameter: 20 })).toBe(false);
    expect(potMatchesArticle('V20-LAVANG', { warehouse_code: 'ciotole', diameter: 20 })).toBe(false);
    expect(potMatchesArticle('V14-FICBEN', { warehouse_code: 'vasi', diameter: null })).toBe(false);
    expect(potMatchesArticle('V14-FICBEN', { warehouse_code: 'vassoi', diameter: 14 })).toBe(false);
  });
  it('messaggi chiari', () => {
    expect(potMismatch('V24-OLEEUR', { warehouse_code: 'vasi', diameter: 19 })).toBe("Il vaso scelto è ø19 ma l'articolo V24-OLEEUR richiede un vaso ø24");
    expect(potMismatch('V05V5-FICBEN', { warehouse_code: 'vasi', diameter: 9 })).toBe("Il vaso scelto è ø9 ma l'articolo V05V5-FICBEN richiede un vaso ø5,5");
    expect(potMismatch('C20-LAVANG', { warehouse_code: 'vasi', diameter: 20 })).toBe("Il vaso scelto è un vaso ø20 ma l'articolo C20-LAVANG richiede una ciotola ø20");
    expect(potMismatch('V20-LAVANG', { warehouse_code: 'ciotole', diameter: 20 })).toBe("La ciotola scelta è una ciotola ø20 ma l'articolo V20-LAVANG richiede un vaso ø20");
  });
});

describe('Controllo sul server (F1.2)', () => {
  it('ricevimento: vaso incompatibile rifiutato, nessun lotto creato', () => {
    const v19 = mat('vasi', 19);
    expect(() => receive('V24-OLEEUR-AL', v19)).toThrow("Il vaso scelto è ø19 ma l'articolo V24-OLEEUR-AL richiede un vaso ø24 (R27)");
    expect(one(db, 'SELECT COUNT(*) c FROM lots').c).toBe(0);
    expect(one(db, 'SELECT COUNT(*) c FROM operations').c).toBe(0);
  });
  it('ricevimento con più righe: l\'errore indica la riga', () => {
    const v14 = mat('vasi', 14);
    expect(() =>
      ops.receivePurchase(db, admin, {
        date: '2026-07-01', site_code: 'IT-001', supplier: 'F', document: 'D',
        rows: [
          { article_code: 'V14-OLEEUR', qty: 5, pot_material_id: v14, allocations: [{ location_id: loc('IT-001', 'S3'), qty: 5 }] },
          { article_code: 'V19-OLEEUR', qty: 5, pot_material_id: v14, allocations: [{ location_id: loc('IT-001', 'S3'), qty: 5 }] },
        ],
      }),
    ).toThrow(/^Riga 2: il vaso scelto è ø14/);
  });
  it('vaso non indicato: resta facoltativo; con un solo vaso compatibile si usa quello', () => {
    expect(lot(receive('V14-OLEEUR', null).id).pot_material_id).toBeNull(); // nessun vaso ø14
    const v14 = mat('vasi', 14);
    mat('vasi', 19);
    mat('ciotole', 14); // una ciotola ø14 non conta per un articolo V
    expect(lot(receive('V14-OLEEUR', null).id).pot_material_id).toBe(v14);
    mat('vasi', 14, 'rosso'); // due vasi ø14: si sceglie a mano
    expect(lot(receive('V14-OLEEUR', null).id).pot_material_id).toBeNull();
    // un vaso archiviato non viene proposto
    const v24 = mat('vasi', 24);
    run(db, 'UPDATE materials SET archived = 1 WHERE id = ?', v24);
    expect(lot(receive('V24-OLEEUR', null).id).pot_material_id).toBeNull();
  });
  it('decimali: V05V5 accetta solo il vaso ø5,5', () => {
    const v55 = mat('vasi', 5.5);
    const v5 = mat('vasi', 5);
    expect(() => receive('V05V5-OLEEUR', v5)).toThrow(/ø5 ma l'articolo V05V5-OLEEUR richiede un vaso ø5,5/);
    expect(lot(receive('V05V5-OLEEUR', v55).id).pot_material_id).toBe(v55);
  });
  it('talea: ciotola per articolo C, vaso rifiutato', () => {
    const bowl = mat('ciotole', 20, 'terracotta');
    const pot20 = mat('vasi', 20);
    const base = { article_code: 'C20-LAVANG', qty: 100, date: '2026-03-01', site_code: 'IT-001', location_id: loc('IT-001', 'S4') };
    expect(() => ops.newCuttingLot(db, admin, { ...base, pot_material_id: pot20 })).toThrow(/richiede una ciotola ø20/);
    expect(lot(ops.newCuttingLot(db, admin, { ...base, pot_material_id: bowl }).lots[0].id).pot_material_id).toBe(bowl);
    expect(lot(ops.newCuttingLot(db, admin, { ...base }).lots[0].id).pot_material_id).toBe(bowl); // unica ciotola ø20
  });
  it('rinvaso: controllo per ogni figlio, vasi scaricati solo se compatibili', () => {
    const v14 = mat('vasi', 14);
    const v19 = mat('vasi', 19);
    addPurchase(db, admin, { date: '2026-06-01', material_id: v19, qty: 500, unit_price: 1, site_code: 'IT-001' });
    const p = receive('V14-OLEEUR', v14);
    const S4 = loc('IT-001', 'S4');
    expect(() =>
      ops.repot(db, admin, {
        parents: [{ lot_id: p.id, qty: 100 }],
        children: [
          { article_code: 'V19-OLEEUR', qty: 50, pot_material_id: v19, location_id: S4 },
          { article_code: 'V19-OLEEUR', qty: 50, pot_material_id: v14, location_id: S4 },
        ],
        date: '2026-08-01',
      }),
    ).toThrow(/^Figlio 2: il vaso scelto è ø14 ma l'articolo V19-OLEEUR richiede un vaso ø19/);
    expect(stockOf(db, p.id)).toBe(100);
    // vaso non indicato: l'unico ø19 viene usato e scaricato
    const r = ops.repot(db, admin, { parents: [{ lot_id: p.id, qty: 100 }], children: [{ article_code: 'V19-OLEEUR', qty: 100, location_id: S4 }], date: '2026-08-01' });
    expect(lot(r.lots[0].id).pot_material_id).toBe(v19);
    expect(costOf(db, r.lots[0].id)).toBe(200); // 100 ereditati + 100 vasi × 1 €
  });
  it('trasferimento: articolo corretto → vaso compatibile; vaso sbagliato rifiutato', () => {
    const v14 = mat('vasi', 14);
    const v19 = mat('vasi', 19);
    const l = receive('V14-OLEEUR', v14);
    const T1 = loc('IT-002', 'T1');
    expect(() => ops.transferLot(db, admin, { lot_id: l.id, qty: 10, to_location_id: T1, date: '2026-08-01', corrections: { pot_material_id: v19 } })).toThrow(/richiede un vaso ø14/);
    const r = ops.transferLot(db, admin, { lot_id: l.id, qty: 10, to_location_id: T1, date: '2026-08-01', corrections: { article_code: 'V19-OLEEUR' } });
    expect(lot(r.lots[0].id)).toMatchObject({ article_code: 'V19-OLEEUR', pot_material_id: v19 });
  });
  it('acceptance: da API non si registra un V24 con un vaso diverso da ø24', async () => {
    const v19 = mat('vasi', 19);
    const app = createApp(db, { uploadsDir: path.join(os.tmpdir(), 'fs-gestionale-test-uploads') });
    const server = app.listen(0);
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
      const { token } = login(db, 'admin', 'admin123');
      const res = await fetch(`${base}/ops/receive`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({
          date: '2026-07-01', site_code: 'IT-001', supplier: 'F', document: 'D',
          rows: [{ article_code: 'V24-OLEEUR', qty: 1000, pot_material_id: v19, allocations: [{ location_id: loc('IT-001', 'S3'), qty: 1000 }] }],
        }),
      });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch("Il vaso scelto è ø19 ma l'articolo V24-OLEEUR richiede un vaso ø24");
      expect(one(db, 'SELECT COUNT(*) c FROM lots').c).toBe(0);
    } finally {
      server.close();
    }
  });
});

describe('Controllo dei dati esistenti (F1.4)', () => {
  // Simula un lotto registrato prima della regola: V24 nel vaso ø19
  const legacy = () => {
    const v19 = mat('vasi', 19);
    const v24 = mat('vasi', 24, 'terracotta');
    const l = receive('V24-OLEEUR-AL', v24, 1000);
    run(db, 'UPDATE lots SET pot_material_id = ? WHERE id = ?', v19, l.id);
    return { l, v19, v24 };
  };
  it('elenca i lotti aperti incoerenti, con i vasi giusti proposti', () => {
    const { l, v24 } = legacy();
    mat('vasi', 14);
    receive('V14-OLEEUR', null); // coerente (vaso proposto)
    const rows = incoherentPotLots(db, admin);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: l.id, code: l.code, article_code: 'V24-OLEEUR-AL', stock: 1000 });
    expect(rows[0].problem).toBe("Il vaso registrato è ø19 ma l'articolo V24-OLEEUR-AL richiede un vaso ø24");
    expect(rows[0].compatible.map((c: any) => c.id)).toEqual([v24]);
  });
  it('correzione: dato anagrafico nello storico, nessun movimento né costo; solo amministratore', () => {
    const { l, v19, v24 } = legacy();
    const capo = userWith(['carico', 'rinvasa', 'rettifiche', 'materiali'], 'capo');
    expect(() => incoherentPotLots(db, capo)).toThrow(/amministratore/);
    expect(() => ops.correctLotPot(db, capo, l.id, { pot_material_id: v24 })).toThrow(/amministratore/);
    expect(() => ops.correctLotPot(db, admin, l.id, { pot_material_id: mat('vasi', 14) })).toThrow(/richiede un vaso ø24/);
    const moves = one(db, 'SELECT COUNT(*) c FROM movements').c;
    const costs = all(db, 'SELECT * FROM lot_costs');
    expect(ops.correctLotPot(db, admin, l.id, { pot_material_id: v24 })).toEqual({ changed: true });
    expect(lot(l.id).pot_material_id).toBe(v24);
    expect(one(db, "SELECT * FROM change_log WHERE table_name = 'lots' AND field = 'tipo_vaso'")).toMatchObject({ record_id: l.code, before: String(v19), after: String(v24), user_id: admin.id });
    expect(one(db, 'SELECT COUNT(*) c FROM movements').c).toBe(moves);
    expect(all(db, 'SELECT * FROM lot_costs')).toEqual(costs);
    expect(incoherentPotLots(db, admin)).toHaveLength(0);
  });
  it('un lotto incoerente non si unisce né si trasferisce senza correggere il vaso', () => {
    const { l, v24 } = legacy();
    const b = receive('V24-OLEEUR-AL', null, 10);
    run(db, 'UPDATE lots SET pot_material_id = ? WHERE id = ?', lot(l.id).pot_material_id, b.id);
    expect(() => ops.mergeLots(db, admin, { parents: [{ lot_id: l.id, qty: 10 }, { lot_id: b.id, qty: 10 }], location_id: loc('IT-001', 'S4'), date: '2026-08-01' })).toThrow(/correggerlo/);
    expect(() => ops.transferLot(db, admin, { lot_id: l.id, qty: 10, to_location_id: loc('IT-002', 'T1'), date: '2026-08-01' })).toThrow(/correggerlo/);
    const r = ops.transferLot(db, admin, { lot_id: l.id, qty: 10, to_location_id: loc('IT-002', 'T1'), date: '2026-08-01', corrections: { pot_material_id: v24 } });
    expect(lot(r.lots[0].id).pot_material_id).toBe(v24);
  });
});

describe('Dati dimostrativi (F1.5)', () => {
  it('tutti i lotti del seed hanno il vaso dell\'articolo', () => {
    const d = openDb(':memory:');
    seedBase(d);
    seedDemo(d);
    const a = loadUser(d, 1)!;
    const rows = all(
      d,
      `SELECT l.code, l.article_code, m.warehouse_code, m.diameter FROM lots l LEFT JOIN materials m ON m.id = l.pot_material_id`,
    );
    expect(rows.length).toBeGreaterThan(20);
    for (const r of rows) {
      expect(r.warehouse_code, `${r.code} senza vaso`).not.toBeNull();
      expect(potMismatch(r.article_code, r), r.code).toBeNull();
    }
    expect(incoherentPotLots(d, a)).toHaveLength(0);
    // ogni articolo demo ha almeno un vaso o una ciotola compatibile
    for (const art of all(d, 'SELECT code FROM articles')) {
      const ok = all(d, "SELECT warehouse_code, diameter FROM materials WHERE warehouse_code IN ('vasi','ciotole') AND archived = 0").some((m) => !potMismatch(art.code, m));
      expect(ok, `${art.code} senza vaso compatibile`).toBe(true);
    }
  });
});
