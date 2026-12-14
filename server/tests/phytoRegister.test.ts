// Quaderno di campagna: dati del registro, catalogo dei prodotti ammessi (elenco del Ministero), export Excel e PDF
import { describe, it, expect, beforeEach } from 'vitest';
import zlib from 'node:zlib';
import fs from 'node:fs';
import { openDb, DB, one, all, insert, run } from '../db.js';
import { seedBase } from '../seed.js';
import { loadUser, hashPassword } from '../services/auth.js';
import * as ops from '../services/ops.js';
import { saveVariety, saveArticle } from '../services/master.js';
import { saveMaterial, addPurchase } from '../services/materials.js';
import { registerTreatment, reverseTreatment, listTreatments, completeTreatment, listProducts } from '../services/phyto.js';
import { loadCatalog, searchCatalog, editCatalogEntry, importCatalogFile, refreshCatalog, ensureCatalog } from '../services/phytoCatalog.js';
import { registerXlsx, registerPdf } from '../services/phytoRegister.js';
import { catalogState, doseRate, missingRegisterData, normRegistration, parseMinistryCsv } from '../domain/phytoRegister.js';
import { materialStock, nowIso, today } from '../services/core.js';
import { User, Permission } from '../domain/permissions.js';

let db: DB;
let admin: User;
const loc = (site: string, code: string) => one(db, 'SELECT id FROM locations WHERE site_code = ? AND code = ? AND parent_id IS NULL', site, code).id as number;
const userWith = (perms: Permission[], name: string) => {
  const pid = insert(db, 'profiles', { name: `P-${name}`, is_admin: 0 });
  perms.forEach((p) => insert(db, 'profile_permissions', { profile_id: pid, perm: p }));
  return loadUser(db, insert(db, 'users', { username: name, full_name: name, password_hash: hashPassword('xxxxxx'), profile_id: pid, active: 1, created_at: nowIso() }))!;
};
const receive = (area = 'S3', site = 'IT-001') =>
  ops.receivePurchase(db, admin, { date: '2026-06-01', site_code: site, supplier: 'F', document: 'D', rows: [{ article_code: 'V09-FICBEN', qty: 500, unit_price: 1, allocations: [{ location_id: loc(site, area), qty: 500 }] }] }).lots[0];
const product = (registration_no = '12345', site = 'IT-001', description = 'Prodotto A') => {
  const id = saveMaterial(db, admin, { warehouse_code: 'fitosanitari', description, registration_no, unit: 'L' }) as number;
  addPurchase(db, admin, { date: '2026-05-01', material_id: id, qty: 10, unit_price: 20, site_code: site });
  return id;
};

const HEAD = 'num_registrazione;denominazione_prodotto;ragione_sociale;data_registrazione;data_scadenza_autorizzazione;attivita;sostanze_attive;contenuto_per_100g_di_prodotto;stato_amministrativo;motivo_della revoca;data_decorrenza_revoca';
const csv = (...rows: string[]) => [HEAD, ...rows].join('\n') + '\n';
const A = '012345;PRODOTTO A;DITTA SRL;01/01/2010;31/12/2030;FUNGICIDA;RAME|ZOLFO;10.0 g|5.0 g;Autorizzato;-;-';
const B = '000777;PRODOTTO B;DITTA SRL;01/01/2010;31/12/2030;INSETTICIDA;OLIO;80 g;Revocato;Rinuncia;01/07/2026';
const load = (text: string, date = '2026-12-01') => { const p = parseMinistryCsv(text); if ('error' in p) throw new Error(p.error); return loadCatalog(db, p.rows, date); };

beforeEach(() => {
  db = openDb(':memory:');
  seedBase(db);
  admin = loadUser(db, 1)!;
  saveVariety(db, admin, { code: 'FICBEN', botanical_name: 'Ficus benjamina', name_it: 'Ficus', family: 'Verdi' }, true);
  saveArticle(db, admin, { variety_code: 'FICBEN', container: 'V', diameter: 9 });
});

describe('Regole del registro', () => {
  it('numero di registrazione: con o senza zeri davanti; i codici inventati non si abbinano', () => {
    expect([normRegistration('12345'), normRegistration('012345'), normRegistration('n. 777')]).toEqual(['012345', '012345', '000777']);
    expect([normRegistration('DEMO-0001'), normRegistration(''), normRegistration(null)]).toEqual([null, null, null]);
  });
  it('dose per ettaro e per m³ da quantità e superficie', () => {
    expect(doseRate(0.6, 'L', 300, 'm²')).toEqual({ value: 20, unit: 'L/ha' });
    expect(doseRate(250, 'g', 1000, 'm²')).toEqual({ value: 2.5, unit: 'kg/ha' });
    expect(doseRate(0.5, 'L', 1000, 'm³')).toEqual({ value: 0.5, unit: 'ml/m³' });
    expect([doseRate(1, 'L', 100, 'L'), doseRate(1, 'flaconi', 100, 'm²'), doseRate(1, 'L', null, null)]).toEqual([null, null, null]);
  });
  it('stato del prodotto: conta il giorno del trattamento', () => {
    const p = { status: 'Revocato', expires_on: '2030-12-31', revoked_on: '2026-07-01' };
    expect(catalogState(p, '2026-12-14')).toBe('revocato');
    expect(catalogState(p, '2026-06-30', '2026-12-14')).toBe('ammesso');
    expect(catalogState({ status: 'Scaduto', expires_on: '2026-05-31', revoked_on: null }, '2026-05-01', '2026-12-14')).toBe('ammesso');
    expect(catalogState({ status: 'Autorizzato', expires_on: '2026-05-31', revoked_on: null }, '2026-06-01')).toBe('scaduto');
    expect(catalogState({ status: 'Revocato', expires_on: null, revoked_on: null }, '2020-01-01', '2026-12-14')).toBe('revocato'); // data di revoca ignota: si resta prudenti
    expect(catalogState({ status: 'Sospeso', expires_on: '2030-01-01', revoked_on: null }, '2026-12-14')).toBe('sospeso');
  });
  it('dati mancanti: i litri di miscela non valgono come superficie', () => {
    expect(missingRegisterData({ treated_amount: 100, treated_unit: 'L', products: [{ registration_no: '1' }], lots: [{ eppo_code: 'ABCDE' }] })).toEqual(['superficie trattata']);
    expect(missingRegisterData({ treated_amount: 100, treated_unit: 'm²', products: [{ registration_no: '1' }], lots: [{ eppo_code: 'ABCDE' }] })).toEqual([]);
  });
});

describe('Trattamenti: dati del registro', () => {
  it('si salva anche senza, poi si completa; ogni modifica resta nel registro e le giacenze non cambiano', () => {
    const p = product();
    const { id } = registerTreatment(db, admin, { date: '2026-06-10', lot_ids: [receive().id], products: [{ material_id: p, qty: 1 }], target: 'Oidio' });
    expect(listTreatments(db, admin, {})[0].missing).toEqual(['superficie trattata', 'codice EPPO']);
    completeTreatment(db, admin, id, { treated_amount: '800', treated_unit: 'm²', start_time: '07:30', growth_stage: '15', preharvest_days: 3 });
    saveVariety(db, admin, { code: 'FICBEN', botanical_name: 'Ficus benjamina', name_it: 'Ficus', family: 'Verdi', eppo_code: 'abcde' }, false);
    const t = listTreatments(db, admin, {})[0];
    expect(t).toMatchObject({ missing: [], treated_amount: 800, start_time: '07:30', growth_stage: '15', preharvest_days: 3 });
    expect(t.products[0].rate).toEqual({ value: 12.5, unit: 'L/ha' });
    expect(all(db, "SELECT field FROM change_log WHERE table_name = 'phyto_treatments'").map((x) => x.field).sort()).toEqual(['growth_stage', 'preharvest_days', 'start_time', 'treated_amount', 'treated_unit']);
    expect(materialStock(db, p, 'IT-001')).toBe(9);
    // Salvare di nuovo senza cambiare niente non sporca il registro
    completeTreatment(db, admin, id, { treated_amount: 800, treated_unit: 'm²', start_time: '07:30', growth_stage: '15', preharvest_days: 3 });
    expect(all(db, "SELECT 1 FROM change_log WHERE table_name = 'phyto_treatments'")).toHaveLength(5);
  });
  it('rifiuta valori sbagliati, trattamenti stornati e chi non ha il permesso', () => {
    const { id } = registerTreatment(db, admin, { date: '2026-06-10', lot_ids: [receive().id], products: [{ material_id: product(), qty: 1 }], target: 'Oidio' });
    expect(() => completeTreatment(db, admin, id, { start_time: '25:00' })).toThrow(/Ora di inizio/);
    expect(() => completeTreatment(db, admin, id, { growth_stage: '120' })).toThrow(/BBCH/);
    expect(() => completeTreatment(db, admin, id, { treated_amount: -1 })).toThrow(/maggiore di zero/);
    expect(() => completeTreatment(db, userWith(['vendite'], 'ven'), id, {})).toThrow();
    expect(() => saveVariety(db, admin, { code: 'FICBEN', botanical_name: 'F', name_it: 'F', family: 'V', eppo_code: 'X!' }, false)).toThrow(/EPPO/);
    reverseTreatment(db, admin, id, 'errore');
    expect(() => completeTreatment(db, admin, id, { treated_amount: 5 })).toThrow(/stornato/);
  });
});

describe('Catalogo dei prodotti ammessi', () => {
  it('cerca per nome, numero, sostanza e stato; dice quali sono già in magazzino', () => {
    load(csv(A, B));
    const id = product('12345');
    const r = searchCatalog(db, admin, { q: 'zolfo' });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ registration_no: '012345', state: 'ammesso', active_substances: 'RAME + ZOLFO', material: { id } });
    expect(searchCatalog(db, admin, { q: '777' }).rows[0].name).toBe('PRODOTTO B');
    expect(searchCatalog(db, admin, { state: 'ammesso' }).found).toBe(1);
    expect(searchCatalog(db, admin, {}).counts).toMatchObject({ ammesso: 1, revocato: 1 });
    expect(() => searchCatalog(db, userWith(['vendite'], 'ven'), {})).toThrow();
  });
  it('un aggiornamento non sovrascrive le correzioni fatte a mano', () => {
    load(csv(A, B));
    editCatalogEntry(db, admin, '012345', { name: 'Nome mio', notes: 'Vedi etichetta' });
    load(csv(A.replace('PRODOTTO A', 'NUOVO NOME').replace('31/12/2030', '31/12/2031'), B));
    expect(one(db, "SELECT * FROM phyto_catalog WHERE registration_no = '012345'")).toMatchObject({ name: 'Nome mio', notes: 'Vedi etichetta', expires_on: '2031-12-31' });
    expect(one(db, "SELECT before, after FROM change_log WHERE table_name = 'phyto_catalog' AND field = 'name'")).toMatchObject({ before: 'PRODOTTO A', after: 'Nome mio' });
  });
  it('rifiuta file sbagliati, troncati o più vecchi, e lascia l\'elenco com\'era', () => {
    load(csv(A, B));
    expect(() => importCatalogFile(db, admin, { name: 'x.csv', text: 'a;b\n1;2\n' })).toThrow(/non sembra l'elenco/);
    expect(() => importCatalogFile(db, admin, { name: 'PROD_FTS_6_20261214.csv', text: csv(A) })).toThrow(/incompleto/);
    expect(() => importCatalogFile(db, admin, { name: 'PROD_FTS_6_20250101.csv', text: csv(A, B) })).toThrow(/più vecchio/);
    expect(searchCatalog(db, admin, {})).toMatchObject({ found: 2, date: '2026-12-01' });
    expect(importCatalogFile(db, admin, { name: 'PROD_FTS_6_20261214.csv', text: csv(A, B) })).toMatchObject({ total: 2, added: 0, date: '2026-12-14' });
  });
  it('aggiornamento dal sito: trova il file nella pagina; se il sito non risponde lo dice e non cambia niente', async () => {
    load(csv(A, B));
    const C = A.replace('012345', '019999').replace('PRODOTTO A', 'PRODOTTO C');
    const seen: string[] = [];
    const ok = (async (u: string) => (seen.push(u), new Response(u.endsWith('.csv') ? csv(A, B, C) : '<a href="/sites/default/files/opendata/PROD_FTS_6_20261221.csv">CSV</a>'))) as any;
    expect(await refreshCatalog(db, admin, ok)).toMatchObject({ total: 3, added: 1, date: '2026-12-21' });
    expect(seen[1]).toBe('https://www.dati.salute.gov.it/sites/default/files/opendata/PROD_FTS_6_20261221.csv');
    await expect(refreshCatalog(db, admin, (async () => new Response('', { status: 503 })) as any)).rejects.toThrow(/non risponde/);
    await expect(refreshCatalog(db, admin, (async () => new Response('<html></html>')) as any)).rejects.toThrow(/Non trovo il file/);
    expect(searchCatalog(db, admin, {}).found).toBe(3);
  });
  it('prodotto revocato: avvisa ma registra; se quel giorno era ancora ammesso non avvisa', () => {
    load(csv(A, B));
    const p = product('777');
    const lot = receive().id;
    expect(listProducts(db, admin)[0].catalog).toMatchObject({ state: 'revocato' });
    const t = (date: string) => registerTreatment(db, admin, { date, lot_ids: [lot], products: [{ material_id: p, qty: 1 }], target: 'x' }).warnings;
    expect(t('2026-08-01')[0]).toMatch(/revocato/);
    expect(t('2026-06-15')).toEqual([]);
  });
  it('elenco incluso nel programma: si carica una volta sola ed è completo', () => {
    expect(ensureCatalog(db)).toBe(true);
    expect(ensureCatalog(db)).toBe(false);
    // Le sostanze sono scritte in inglese: si trovano anche con il nome italiano
    for (const q of ['olio minerale', 'olio bianco', 'ossicloruro rame', 'solfato rame', 'piretro', 'neem', 'fosfato ferrico', 'bicarbonato potassio', 'glifosate', 'abamectina', 'deltametrina', 'cipermetrina', 'cialotrina', 'acido pelargonico'])
      expect([q, searchCatalog(db, admin, { q, state: 'ammesso' }).found > 0]).toEqual([q, true]);
    const r = searchCatalog(db, admin, { limit: 1 });
    expect(r.found).toBe(17763);
    expect(r.counts.ammesso).toBeGreaterThan(3000);
    expect(one(db, "SELECT COUNT(*) c FROM phyto_catalog WHERE holder LIKE '%Ã%'").c).toBe(0);
  });
});

describe('Export del registro', () => {
  /** Testo dei fogli dentro il file .xlsx (zip) */
  const unzip = (b: Buffer) => {
    const out: Record<string, string> = {};
    let eocd = b.length - 22;
    while (b.readUInt32LE(eocd) !== 0x06054b50) eocd--;
    let p = b.readUInt32LE(eocd + 16);
    for (let i = b.readUInt16LE(eocd + 10); i > 0; i--) {
      const [method, size, nl, xl, cl, off] = [b.readUInt16LE(p + 10), b.readUInt32LE(p + 20), b.readUInt16LE(p + 28), b.readUInt16LE(p + 30), b.readUInt16LE(p + 32), b.readUInt32LE(p + 42)];
      const name = b.toString('utf8', p + 46, p + 46 + nl);
      const start = off + 30 + b.readUInt16LE(off + 26) + b.readUInt16LE(off + 28);
      const raw = b.subarray(start, start + size);
      out[name] = (method === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8');
      p += 46 + nl + xl + cl;
    }
    return out;
  };
  const rowsOf = (xml: string) => (xml.match(/<row /g) ?? []).length;

  it('solo la sede e il periodo scelti; stornati esclusi se non richiesti; totali giusti con più lotti', async () => {
    const a = receive('S3').id, b = receive('S4').id, c = receive('S1', 'IT-002').id;
    const p = product();
    const p2 = product('777', 'IT-002', 'Prodotto B');
    const t = (date: string, lot_ids: number[], m = p) => registerTreatment(db, admin, { date, lot_ids, products: [{ material_id: m, qty: 1.5 }], target: 'Oidio' }).id;
    t('2026-06-10', [a, b]);
    t('2026-07-10', [a]);
    t('2026-06-11', [c], p2);
    reverseTreatment(db, admin, t('2026-06-12', [a]), 'errore');
    const x = await registerXlsx(db, admin, { site: 'IT-001', from: '2026-06-01', to: '2026-06-30' });
    expect(x.name).toBe('quaderno-di-campagna_IT-001_dal_2026-06-01_al_2026-06-30');
    const f = unzip(x.file);
    const sheets = Object.keys(f).filter((k) => /worksheets\/sheet\d/.test(k)).sort();
    expect(sheets).toHaveLength(2);
    expect(rowsOf(f[sheets[0]])).toBe(3); // intestazione + 2 lotti
    const strings = f['xl/sharedStrings.xml'] ?? '';
    expect(strings).toContain('Prodotto A');
    expect(strings).not.toContain('Prodotto B');
    // Nel foglio dei totali la quantità si conta una volta per trattamento, non per lotto
    expect(f[sheets[1]]).toMatch(/r="F7"[^>]*><v>1\.5<\/v>/);
    const withRev = unzip((await registerXlsx(db, admin, { site: 'IT-001', from: '2026-06-01', to: '2026-06-30', reversed: '1' })).file);
    expect(rowsOf(withRev[sheets[0]])).toBe(4);
  });
  it('senza date: da inizio anno a oggi; periodo vuoto o al contrario e permessi danno un messaggio', async () => {
    registerTreatment(db, admin, { date: today(), lot_ids: [receive().id], products: [{ material_id: product(), qty: 1 }], target: 'x' });
    expect((await registerXlsx(db, admin, {})).name).toBe(`quaderno-di-campagna_tutte-le-sedi_dal_${today().slice(0, 4)}-01-01_al_${today()}`);
    await expect(registerPdf(db, admin, { from: '2020-01-01', to: '2020-12-31' })).rejects.toThrow(/Nessun trattamento/);
    await expect(registerPdf(db, admin, { from: '2026-12-31', to: '2026-01-01' })).rejects.toThrow(/dopo quella finale/);
    await expect(registerPdf(db, userWith(['vendite'], 'ven'), {})).rejects.toThrow();
  });
  it('PDF valido anche con molte righe e con un trattamento su moltissimi lotti', async () => {
    const p = product();
    const lots = Array.from({ length: 70 }, () => receive().id);
    registerTreatment(db, admin, { date: '2026-06-10', lot_ids: lots, products: [{ material_id: p, qty: 1 }], target: 'Afidi ≥ soglia' });
    for (let i = 0; i < 40; i++) registerTreatment(db, admin, { date: '2026-06-11', lot_ids: [lots[0]], products: [{ material_id: p, qty: 0.1 }], target: 'Oidio' });
    const { file } = await registerPdf(db, admin, { from: '2026-01-01', to: '2026-12-31' });
    expect(file.subarray(0, 5).toString()).toBe('%PDF-');
    const pages = (file.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? []).length;
    expect(pages).toBeGreaterThan(3);
    expect(pages).toBeLessThan(15);
    if (process.env.PDF_OUT) fs.writeFileSync(process.env.PDF_OUT, file);
  });
});

it('un database di prima si apre e conserva i trattamenti', () => {
  run(db, 'DROP TABLE phyto_catalog');
  run(db, 'ALTER TABLE phyto_treatments DROP COLUMN start_time');
  run(db, 'ALTER TABLE varieties DROP COLUMN eppo_code');
  const f = `${process.env.TMPDIR ?? '/tmp'}/fs-old-${process.pid}.db`;
  fs.rmSync(f, { force: true });
  db.exec(`VACUUM INTO '${f}'`);
  const re = openDb(f);
  expect(one(re, 'SELECT eppo_code FROM varieties LIMIT 1')).toMatchObject({ eppo_code: null });
  expect(one(re, 'SELECT COUNT(*) c FROM phyto_catalog').c).toBe(0);
  re.close();
  for (const x of ['', '-wal', '-shm']) fs.rmSync(f + x, { force: true });
});
