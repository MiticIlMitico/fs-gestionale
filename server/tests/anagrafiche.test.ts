// Fase 2 (parte 2): articoli, materiali, utenti e profili (ART-1, MAT-1, UTE-1, UTE-2)
import { describe, it, expect, beforeEach } from 'vitest';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb, DB, one, all, insert } from '../db.js';
import { seedBase, seedDemo } from '../seed.js';
import { loadUser, hashPassword, login, saveUser, saveProfile, setProfileArchived, listUsers } from '../services/auth.js';
import { saveVariety, saveArticle, suggestCode, listVarieties } from '../services/master.js';
import { saveMaterial, addPurchase, materialDetail, listMaterials, createWarehouse, DEFAULT_WAREHOUSES } from '../services/materials.js';
import { nowIso } from '../services/core.js';
import { createApp } from '../app.js';
import { User, Permission, ALL_PERMISSIONS, PERMISSION_GROUPS } from '../domain/permissions.js';
import { WAREHOUSE_FIELDS, warehouseConfig, GENERIC_FIELDS, normalizeMaterialFields } from '../domain/materialFields.js';

let db: DB;
let admin: User;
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
});

describe('ART-1: nuova varietà dal modulo articolo', () => {
  it('con il permesso articoli: varietà creata con i soli dati obbligatori e subito usabile per l\'articolo', () => {
    const u = userWith(['articoli'], 'anagrafe');
    const sug = suggestCode(db, 'Callistemon citrinus');
    expect(sug).toEqual({ code: 'CALCIT', taken: false });
    const code = saveVariety(db, u, { code: sug.code, botanical_name: 'Callistemon citrinus', name_it: 'Callistemon', family: 'Arbusti' }, true);
    expect(listVarieties(db).map((v) => v.code)).toContain('CALCIT');
    // L'articolo si salva con la varietà appena creata, senza i campi facoltativi (D3)
    expect(saveArticle(db, u, { variety_code: code, container: 'V', diameter: 18 })).toBe('V18-CALCIT');
  });
  it('senza permesso o senza i campi obbligatori la varietà è rifiutata', () => {
    const op = userWith(['carico'], 'op');
    expect(() => saveVariety(db, op, { code: 'CALCIT', botanical_name: 'Callistemon citrinus', name_it: 'Callistemon', family: 'Arbusti' }, true)).toThrow(/varietà e articoli/);
    expect(() => saveVariety(db, admin, { code: 'CALCIT', botanical_name: 'Callistemon citrinus', name_it: 'Callistemon', family: '' }, true)).toThrow(/Famiglia/);
    expect(() => saveVariety(db, admin, { code: 'CALCIT', botanical_name: 'Callistemon citrinus', name_it: '', family: 'Arbusti' }, true)).toThrow(/Nome commerciale/);
  });
});

describe('MAT-1: campi diversi per ogni magazzino', () => {
  it('ogni magazzino predefinito ha la sua configurazione; quelli nuovi usano il set generico', () => {
    for (const w of DEFAULT_WAREHOUSES) expect(WAREHOUSE_FIELDS[w.code], w.code).toBeDefined();
    expect(warehouseConfig({ code: 'vasi', mode: 'pezzo' }).fields.map((f) => f.key)).toEqual(['diameter', 'color', 'material']);
    expect(warehouseConfig({ code: 'fitosanitari', mode: 'registro' }).fields.map((f) => f.key)).not.toContain('color');
    expect(warehouseConfig({ code: 'sacchi', mode: 'registro' })).toMatchObject({ fields: GENERIC_FIELDS, unit: true });
    expect(warehouseConfig({ code: 'cassette', mode: 'pezzo' }).unit).toBe(false);
    expect(normalizeMaterialFields(warehouseConfig({ code: 'vassoi', mode: 'pezzo' }), { holes: 'tanti' })).toEqual({ error: 'Numero di fori: scrivi un numero maggiore di zero' });
  });
  it('si salvano solo i campi del magazzino: colonne vere per diametro e colore, il resto in attrs', () => {
    const pot = saveMaterial(db, admin, { warehouse_code: 'vasi', description: 'Vaso ø14 grigio', diameter: '14', color: 'grigio', material: 'plastica' }) as number;
    expect(materialDetail(db, pot)).toMatchObject({ diameter: 14, color: 'grigio', attrs: { material: 'plastica' }, unit: 'pz' });
    expect(() => saveMaterial(db, admin, { warehouse_code: 'ciotole', description: 'Ciotola' })).toThrow(/diametro/);
    // Il colore non esiste per i fitosanitari: non viene salvato
    const f = saveMaterial(db, admin, { warehouse_code: 'fitosanitari', description: 'Prodotto A', color: 'blu', package: 'flacone 1 L', active_ingredient: 'rame', registration_no: '12345', unit: 'flaconi 1 L' }) as number;
    expect(materialDetail(db, f)).toMatchObject({ color: null, diameter: null, unit: 'flaconi 1 L', attrs: { package: 'flacone 1 L', active_ingredient: 'rame', registration_no: '12345' } });
    const t = saveMaterial(db, admin, { warehouse_code: 'vassoi', description: 'Vassoio 12 fori', holes: 12, pot_diameter: '9' }) as number;
    expect(listMaterials(db, 'vassoi').find((m) => m.id === t)!.attrs).toEqual({ holes: 12, pot_diameter: 9 });
    // Magazzino creato dall'amministratore: set generico
    createWarehouse(db, admin, { code: 'sacchi', name: 'Sacchi', mode: 'registro' });
    const s = saveMaterial(db, admin, { warehouse_code: 'sacchi', description: 'Sacco 50 L', package: 'pacco da 100', unit: 'pacchi' }) as number;
    expect(materialDetail(db, s)).toMatchObject({ attrs: { package: 'pacco da 100' }, unit: 'pacchi' });
  });
  it('modifica: i campi si aggiornano, i dati non previsti restano, l\'unità non cambia (D4)', () => {
    const f = saveMaterial(db, admin, { warehouse_code: 'concimi', description: 'Concime', package: 'sacco 25 kg', unit: 'sacchi 25 kg' }) as number;
    db.prepare("UPDATE materials SET attrs = json_set(attrs, '$.vecchio', 'x') WHERE id = ?").run(f); // dato di una versione precedente
    saveMaterial(db, admin, { id: f, warehouse_code: 'concimi', description: 'Concime granulare', package: 'sacco 20 kg', unit: 'sacchi 25 kg' });
    expect(materialDetail(db, f)).toMatchObject({ description: 'Concime granulare', unit: 'sacchi 25 kg', attrs: { package: 'sacco 20 kg', vecchio: 'x' } });
    expect(one(db, "SELECT before, after FROM change_log WHERE table_name = 'materials' AND field = 'description'")).toMatchObject({ before: 'Concime', after: 'Concime granulare' });
    expect(() => saveMaterial(db, admin, { id: f, warehouse_code: 'concimi', description: 'Concime', unit: 'sacchi 20 kg' })).toThrow(/si sceglie alla creazione/);
    // L'acquisto usa sempre l'unità del materiale
    const p = addPurchase(db, admin, { date: '2026-03-01', material_id: f, qty: 10, unit: 'kg', unit_price: 30, site_code: 'IT-001' });
    expect(one(db, 'SELECT unit FROM material_purchases WHERE id = ?', p).unit).toBe('sacchi 25 kg');
  });
  it('migrazione compatibile: un database senza le colonne nuove si apre e le riceve', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fs-migr-')), 'vecchio.db');
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE profiles (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, is_admin INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE material_warehouses (code TEXT PRIMARY KEY, name TEXT NOT NULL, mode TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 100, is_pot INTEGER NOT NULL DEFAULT 0, system INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE materials (id INTEGER PRIMARY KEY, warehouse_code TEXT NOT NULL, description TEXT NOT NULL, diameter REAL, color TEXT, unit TEXT NOT NULL DEFAULT 'pz', notes TEXT, archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
      INSERT INTO profiles (name) VALUES ('Capo serra');
      INSERT INTO material_warehouses (code, name, mode) VALUES ('vasi', 'Vasi', 'pezzo');
      INSERT INTO materials (warehouse_code, description, diameter, created_at) VALUES ('vasi', 'Vaso ø14', 14, '2026-01-01');`);
    old.close();
    const db2 = openDb(file);
    expect(one(db2, 'SELECT attrs FROM materials').attrs).toBe('{}');
    expect(one(db2, 'SELECT archived FROM profiles').archived).toBe(0);
    db2.close();
    const db3 = openDb(file); // una seconda apertura non rifà nulla
    expect(all(db3, 'PRAGMA table_info(materials)').filter((c) => c.name === 'attrs')).toHaveLength(1);
    db3.close();
  });
  it('MAT-2: i dati demo usano nomi chiaramente dimostrativi e i campi del loro magazzino', () => {
    seedDemo(db);
    const names = all(db, 'SELECT description FROM materials').map((m) => m.description);
    expect(names).not.toContain('Fungicida rameico');
    expect(names.some((x) => x.startsWith('Concime a lenta cessione'))).toBe(false);
    expect(all(db, "SELECT m.description FROM materials m WHERE warehouse_code IN ('terriccio','concimi','fitosanitari')").every((m) => /\(demo\)/.test(m.description))).toBe(true);
    expect(all(db, "SELECT color FROM materials WHERE warehouse_code = 'fitosanitari'").every((m) => m.color == null)).toBe(true);
  });
});

describe('UTE-1 e UTE-2: profili', () => {
  it('ogni permesso compare in una sola area, con la sua spiegazione', () => {
    const keys = PERMISSION_GROUPS.flatMap((g) => g.perms.map((p) => p.key));
    expect([...keys].sort()).toEqual([...ALL_PERMISSIONS].sort());
    for (const g of PERMISSION_GROUPS) {
      expect(g.text.length).toBeGreaterThan(10);
      for (const p of g.perms) expect(p.hint.length).toBeGreaterThan(5);
    }
  });
  it('duplica: un profilo nuovo con gli stessi permessi; nomi doppi rifiutati', () => {
    const a = saveProfile(db, admin, { name: 'Capo serra', permissions: ['carico', 'sposta', 'inventato'] });
    const b = saveProfile(db, admin, { name: 'Copia di Capo serra', permissions: ['carico', 'sposta'] });
    expect(b).not.toBe(a);
    const perms = (id: number) => all(db, 'SELECT perm FROM profile_permissions WHERE profile_id = ? ORDER BY perm', id).map((r) => r.perm);
    expect(perms(b)).toEqual(perms(a));
    expect(perms(a)).toEqual(['carico', 'sposta']);
    expect(() => saveProfile(db, admin, { name: 'Capo serra', permissions: [] })).toThrow(/Esiste già/);
    expect(() => saveProfile(db, admin, { id: b, name: 'Capo serra', permissions: [] })).toThrow(/Esiste già/);
  });
  it('archiviazione: rifiutata se usato da utenti attivi (con i nomi), poi archiviato e non più assegnabile', () => {
    const pid = saveProfile(db, admin, { name: 'Stagionale', permissions: ['sposta'] }) as number;
    const u1 = saveUser(db, admin, { username: 'anna', full_name: 'Anna Neri', password: 'segreta1', profile_id: pid }) as number;
    saveUser(db, admin, { username: 'bruno', full_name: 'Bruno Blu', password: 'segreta1', profile_id: pid });
    expect(() => setProfileArchived(db, admin, pid, true)).toThrow('Il profilo «Stagionale» è usato da 2 utenti attivi: Anna Neri, Bruno Blu. Assegna loro un altro profilo (o disattivali), poi archivialo.');
    // Bruno passa a un altro profilo, Anna viene disattivata
    const other = saveProfile(db, admin, { name: 'Operatore', permissions: ['sposta'] }) as number;
    saveUser(db, admin, { id: 3, username: 'bruno', full_name: 'Bruno Blu', profile_id: other });
    saveUser(db, admin, { id: u1, username: 'anna', full_name: 'Anna Neri', profile_id: pid, active: false });
    expect(setProfileArchived(db, admin, pid, true)).toEqual({ changed: true });
    expect(listUsers(db, admin).profiles.find((p) => p.id === pid)).toMatchObject({ archived: true, users: [{ full_name: 'Anna Neri', active: 0 }] });
    // Non assegnabile a utenti attivi, né nuovi né riattivati
    expect(() => saveUser(db, admin, { username: 'carla', full_name: 'Carla', password: 'segreta1', profile_id: pid })).toThrow(/archiviato/);
    expect(() => saveUser(db, admin, { id: u1, username: 'anna', full_name: 'Anna Neri', profile_id: pid, active: true })).toThrow(/archiviato/);
    // Lo stesso nome non si riusa finché è archiviato; si può ripristinare
    expect(() => saveProfile(db, admin, { name: 'Stagionale', permissions: [] })).toThrow(/archiviato/);
    expect(setProfileArchived(db, admin, pid, false)).toEqual({ changed: true });
    expect(saveUser(db, admin, { id: u1, username: 'anna', full_name: 'Anna Neri', profile_id: pid, active: true })).toBe(u1);
    expect(all(db, "SELECT after FROM change_log WHERE table_name = 'profiles' AND field = 'archived' ORDER BY id").map((r) => r.after)).toEqual(['1', '0']);
  });
  it('solo l\'amministratore archivia, e il profilo amministratore non si archivia', async () => {
    const op = userWith(['articoli'], 'op');
    const pid = saveProfile(db, admin, { name: 'Vuoto', permissions: [] }) as number;
    expect(() => setProfileArchived(db, op, pid, true)).toThrow(/amministratore/);
    expect(() => setProfileArchived(db, admin, 1, true)).toThrow(/non si archivia/);
    // Anche via API
    const app = createApp(db, { uploadsDir: path.join(os.tmpdir(), 'fs-gestionale-test-uploads') });
    const server = app.listen(0);
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
      const call = async (user: string, pw: string) => {
        const { token } = login(db, user, pw);
        return fetch(`${base}/profiles/${pid}/archive`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ archived: true }) });
      };
      expect((await call('op', 'xxxxxx')).status).toBe(403);
      const ok = await call('admin', 'admin123');
      expect(ok.status).toBe(200);
      expect(one(db, 'SELECT archived FROM profiles WHERE id = ?', pid).archived).toBe(1);
    } finally {
      server.close();
    }
  });
});
