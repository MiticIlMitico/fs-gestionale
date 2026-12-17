// Quaderno di campagna: etichette e controlli, sementi, agronomo, carenza in vendita, concimazioni, irrigazioni e operazioni
import { describe, it, expect, beforeEach } from 'vitest';
import { openDb, DB, one, all, insert } from '../db.js';
import { seedBase } from '../seed.js';
import { loadUser, hashPassword } from '../services/auth.js';
import * as ops from '../services/ops.js';
import { saveVariety, saveArticle } from '../services/master.js';
import { saveMaterial, addPurchase } from '../services/materials.js';
import { registerTreatment, completeTreatment, listTreatments, lotTreatments, previewTreatment } from '../services/phyto.js';
import { saveLabelUse, labelUses, waitingUntil, addDays } from '../services/phytoLabel.js';
import { registerEvent, reverseEvent, listEvents, lotEvents } from '../services/fieldEvents.js';
import { registerCsv, registerJson, registerPdf, registerXlsx } from '../services/phytoRegister.js';
import { saveOperator, listOperators } from '../services/phytoMaster.js';
import { availableLots, issueSale } from '../services/sales.js';
import { operationsLog } from '../services/queries.js';
import { checkLabel, parseDose, qtyFromDose, targetMatches, LabelUse } from '../domain/phytoLabel.js';
import { shareText } from '../domain/fieldEvents.js';
import { materialStock, nowIso, today } from '../services/core.js';
import { User, Permission } from '../domain/permissions.js';

let db: DB;
let admin: User;
const ago = (d: number) => addDays(today(), -d);
const loc = (code: string, site = 'IT-001') => one(db, 'SELECT id FROM locations WHERE site_code = ? AND code = ? AND parent_id IS NULL', site, code).id as number;
const userWith = (perms: Permission[], name: string) => {
  const pid = insert(db, 'profiles', { name: `P-${name}`, is_admin: 0 });
  perms.forEach((p) => insert(db, 'profile_permissions', { profile_id: pid, perm: p }));
  return loadUser(db, insert(db, 'users', { username: name, full_name: name, password_hash: hashPassword('xxxxxx'), profile_id: pid, active: 1, created_at: nowIso() }))!;
};
const receive = (area = 'S3', date = ago(60), article = 'V09-FICBEN', site = 'IT-001') =>
  ops.receivePurchase(db, admin, { date, site_code: site, supplier: 'F', document: 'D', rows: [{ article_code: article, qty: 500, unit_price: 1, allocations: [{ location_id: loc(area, site), qty: 500 }] }] }).lots[0];
const product = () => {
  const id = saveMaterial(db, admin, { warehouse_code: 'fitosanitari', description: 'Prodotto A', active_ingredient: 'rame', registration_no: '12345', unit: 'L' }) as number;
  addPurchase(db, admin, { date: ago(90), material_id: id, qty: 10, unit_price: 20, site_code: 'IT-001' });
  return id;
};
const treat = (lot: number, p: number, extra: Record<string, any> = {}) => registerTreatment(db, admin, { date: today(), lot_ids: [lot], products: [{ material_id: p, qty: '0,2' }], target: 'Afidi', ...extra } as any);

beforeEach(() => {
  db = openDb(':memory:');
  seedBase(db);
  admin = loadUser(db, 1)!;
  for (const [code, botanical_name] of [['FICBEN', 'Ficus benjamina'], ['OLEEUR', 'Olea europaea']]) {
    saveVariety(db, admin, { code, botanical_name, name_it: code, family: 'Verdi' }, true);
    saveArticle(db, admin, { variety_code: code, container: 'V', diameter: 9 });
  }
});

describe('Regole di etichetta', () => {
  const use = (x: Partial<LabelUse> = {}): LabelUse => ({ variety_code: null, target: null, dose_min: null, dose_max: null, dose_unit: null, max_treatments: null, min_interval_days: null, preharvest_days: null, reentry_hours: null, ...x });
  const check = (uses: LabelUse[], x: Record<string, any> = {}) => checkLabel({ name: 'P', uses, crops: [{ code: 'A', name: 'Pianta A' }], target: 'afidi', doses: [], history: [], ...x });
  it('legge le dosi scritte a mano', () => {
    expect(['2 ml/L', '1,5 l/ha', '200 ml/hL', '3 g/mq', 'una tazza', '5'].map(parseDose)).toEqual([{ value: 2, unit: 'ml/L' }, { value: 1.5, unit: 'L/ha' }, { value: 200, unit: 'ml/hl' }, { value: 3, unit: 'g/m²' }, null, null]);
  });
  it('quantità dalla dose: solo se le unità si combinano', () => {
    expect(qtyFromDose('2 L/ha', 300, 'm²', 'L')).toBe(0.06);
    expect(qtyFromDose('200 ml/hl', 150, 'L', 'L')).toBe(0.3);
    expect(qtyFromDose('3 g/m²', 100, 'm²', 'kg')).toBe(0.3);
    expect([qtyFromDose('2 L/ha', 300, 'L', 'L'), qtyFromDose('2 L/ha', 300, 'm²', 'kg'), qtyFromDose('2 L/ha', 0, 'm²', 'L')]).toEqual([null, null, null]);
  });
  it('avversità: singolare, plurale e accenti non contano; le sigle sì', () => {
    expect(targetMatches('Afide verde', 'afidi, aleurodidi')).toBe(true);
    expect(targetMatches('attacco di ragnetto rosso', 'Ragnetto rosso')).toBe(true);
    expect(targetMatches('TSV', 'TSV, CMV')).toBe(true);
    expect(targetMatches('oidio', 'afidi')).toBe(false);
    expect(targetMatches('qualsiasi', null)).toBe(true);
  });
  it('senza usi non controlla; coltura fuori etichetta blocca; avversità avvisa', () => {
    expect(check([])).toMatchObject({ unknown: true, blocking: [], warnings: [] });
    expect(check([use({ variety_code: 'B' })]).blocking).toHaveLength(1);
    expect(check([use({ target: 'oidio' })]).warnings[0]).toMatch(/non è tra le avversità/);
  });
  it('dose: confronta unità diverse della stessa grandezza e ignora le altre', () => {
    const uses = [use({ dose_min: 100, dose_max: 200, dose_unit: 'ml/hl' })];
    expect(check(uses, { doses: [{ value: 2, unit: 'ml/L' }] }).warnings).toEqual([]);
    expect(check(uses, { doses: [{ value: 3, unit: 'ml/L' }] }).warnings[0]).toMatch(/sopra il massimo/);
    expect(check(uses, { doses: [{ value: 0.5, unit: 'ml/L' }] }).warnings[0]).toMatch(/sotto il minimo/);
    expect(check(uses, { doses: [{ value: 99, unit: 'L/ha' }] }).warnings).toEqual([]);
  });
  it('interventi e intervallo', () => {
    const r = check([use({ max_treatments: 2, min_interval_days: 10 })], { history: [{ lot: 'L1', count: 2, last_days_ago: 4 }, { lot: 'L2', count: 1, last_days_ago: 10 }] });
    expect(r.warnings).toHaveLength(2);
    expect(r.warnings.join()).toMatch(/3° intervento.*usato 4 giorni prima/);
  });
});

describe('Trattamenti', () => {
  it('etichetta: si crea, si modifica con storico, si archivia; dati sbagliati rifiutati', () => {
    const p = product();
    const id = saveLabelUse(db, admin, { material_id: p, variety_code: 'FICBEN', target: 'afidi', dose_max: '2,5', dose_unit: 'L/ha', preharvest_days: '0' });
    expect(labelUses(db, p)[0]).toMatchObject({ dose_max: 2.5, preharvest_days: 0, botanical_name: 'Ficus benjamina' });
    saveLabelUse(db, admin, { ...labelUses(db, p)[0], id, material_id: p, preharvest_days: 7 });
    expect(one(db, "SELECT before, after FROM change_log WHERE table_name = 'phyto_label_uses'")).toMatchObject({ before: '0', after: '7' });
    saveLabelUse(db, admin, { ...labelUses(db, p)[0], id, material_id: p, archived: true });
    expect(labelUses(db, p)).toEqual([]);
    expect(() => saveLabelUse(db, admin, { material_id: p, dose_max: 2 })).toThrow(/unità della dose/);
    expect(() => saveLabelUse(db, admin, { material_id: p, dose_min: 3, dose_max: 2, dose_unit: 'L/ha' })).toThrow(/più alta/);
    expect(() => saveLabelUse(db, userWith(['vendite'], 'v'), { material_id: p })).toThrow();
  });
  it('coltura fuori etichetta: serve il motivo, che resta nelle segnalazioni; l\'anteprima dice le stesse cose', () => {
    const p = product();
    const lot = receive();
    saveLabelUse(db, admin, { material_id: p, variety_code: 'OLEEUR' });
    const pre = previewTreatment(db, admin, { date: today(), lot_ids: [lot.id], products: [{ material_id: p }], target: 'Afidi' });
    expect(pre.blocking[0]).toMatch(/non è autorizzato su Ficus benjamina/);
    expect(() => treat(lot.id, p)).toThrow(/non è autorizzato/);
    expect(materialStock(db, p, 'IT-001')).toBe(10);
    treat(lot.id, p, { override_reason: 'Uso eccezionale autorizzato' });
    expect(listTreatments(db, admin, {})[0].alerts.join()).toMatch(/non è autorizzato.*Uso eccezionale/);
  });
  it('carenza e rientro vengono dall\'etichetta; una carenza più corta si segnala', () => {
    const p = product();
    const lot = receive();
    saveLabelUse(db, admin, { material_id: p, preharvest_days: 14, reentry_hours: 48 });
    expect(treat(lot.id, p)).toMatchObject({ reentry_hours: 48, preharvest_until: addDays(today(), 14), warnings: [] });
    expect(treat(lot.id, p, { preharvest_days: 3 }).warnings.join()).toMatch(/Carenza di 3 giorni/);
  });
  it('gli interventi sul lotto padre contano sul figlio, anche per la carenza', () => {
    const p = product();
    const parent = receive();
    saveLabelUse(db, admin, { material_id: p, max_treatments: 1, preharvest_days: 60 });
    treat(parent.id, p, { date: ago(30) });
    const pot = saveMaterial(db, admin, { warehouse_code: 'vasi', description: 'Vaso 9', diameter: 9 }) as number;
    addPurchase(db, admin, { date: ago(50), material_id: pot, qty: 1000, unit_price: 0.1, site_code: 'IT-001' });
    const child = ops.repot(db, admin, { parents: [{ lot_id: parent.id, qty: 100 }], children: [{ article_code: 'V09-FICBEN', qty: 100, pot_material_id: pot, pots_used: 0, location_id: loc('S4') }], date: ago(10) }).lots[0].id;
    expect(waitingUntil(db, child)?.until).toBe(addDays(ago(30), 60));
    expect(lotTreatments(db, child)).toMatchObject({ own: [], preharvest_until: addDays(ago(30), 60) });
    const year = ago(30).slice(0, 4) === today().slice(0, 4);
    expect(/2° intervento/.test(treat(child, p).warnings.join())).toBe(year);
  });
  it('superficie corretta dopo: i controlli di etichetta si rifanno', () => {
    const p = product();
    const lot = receive();
    saveLabelUse(db, admin, { material_id: p, dose_max: 5, dose_unit: 'L/ha' });
    const { id } = treat(lot.id, p);
    expect(listTreatments(db, admin, {})[0].alerts).toEqual([]);
    expect(completeTreatment(db, admin, id, { treated_amount: 100, treated_unit: 'm²' }).warnings.join()).toMatch(/sopra il massimo/);
    expect(listTreatments(db, admin, {})[0].alerts.join()).toMatch(/sopra il massimo/);
  });
  it('sementi: niente lotti, servono pianta e sede; il prodotto esce da quella sede', async () => {
    const p = product();
    const seeds = { subject: 'sementi', lot_ids: [], variety_code: 'OLEEUR', site_code: 'IT-001', treated_amount: 5 };
    expect(() => treat(0, p, { ...seeds, variety_code: '' })).toThrow(/quale pianta/);
    expect(() => treat(0, p, { ...seeds, site_code: 'XX' })).toThrow(/sede/);
    expect(() => treat(0, p, { ...seeds, treated_unit: 'm²' })).toThrow(/Unità/);
    treat(0, p, seeds);
    expect(materialStock(db, p, 'IT-001')).toBe(9.8);
    const t = listTreatments(db, admin, {})[0];
    expect(t).toMatchObject({ subject: 'sementi', treated_unit: 'kg', lots: [], crop: { botanical_name: 'Olea europaea' } });
    expect(t.missing).toContain('codice EPPO');
    expect(t.missing).not.toContain('superficie trattata');
    const text = registerCsv(db, admin, { variety: 'OLEEUR' }).file.toString();
    expect(text).toMatch(/Sementi/);
    expect(text).toMatch(/Olea europaea/);
    expect((await registerPdf(db, admin, {})).file.subarray(0, 4).toString()).toBe('%PDF');
  });
  it('agronomo: non gli serve il patentino; il consiglio resta nel registro e si corregge con un motivo', () => {
    saveOperator(db, admin, { name: 'Dott. Esempio', role: 'agronomo' });
    expect(listOperators(db)[0].license).toBe('non serve');
    const { id } = treat(receive().id, product(), { advisor: 'Dott. Esempio', subject: 'pronte' });
    expect(listTreatments(db, admin, {})[0]).toMatchObject({ advisor: 'Dott. Esempio', subject: 'pronte' });
    completeTreatment(db, admin, id, { treated_amount: 10 }); // senza il campo, resta com'era
    expect(listTreatments(db, admin, {})[0].advisor).toBe('Dott. Esempio');
    expect(() => completeTreatment(db, admin, id, { treated_amount: 10, treated_unit: 'm²', advisor: 'Altro' })).toThrow(/motivo/);
  });
});

describe('Vendita in carenza', () => {
  it('avvisa e lo annota, senza bloccare; a carenza finita non dice nulla', () => {
    const lot = receive();
    treat(lot.id, product(), { preharvest_days: 10 });
    expect(availableLots(db, 'V09-FICBEN')[0].waiting).toMatchObject({ until: addDays(today(), 10), product: 'Prodotto A' });
    const sell = (number: string, date: string) => issueSale(db, admin, { doc_type: 'DDT', number, date, customer: 'C', lines: [{ article_code: 'V09-FICBEN', qty: 5, allocations: [{ lot_id: lot.id, location_id: loc('S3'), qty: 5 }] }] });
    const r = sell('1', today());
    expect(r.warnings[0]).toMatch(/in carenza fino al/);
    expect(one(db, 'SELECT notes FROM operations WHERE id = ?', r.op_id).notes).toMatch(/carenza/);
    expect(sell('2', ago(1)).warnings).toEqual([]); // prima del trattamento
  });
});

describe('Attività', () => {
  const fert = () => saveMaterial(db, admin, { warehouse_code: 'concimi', description: 'Concime B', npk: '20-20-20', unit: 'sacco' }) as number;
  it('concimazione di una serra: prende i lotti presenti quel giorno, non tocca piante né costi', () => {
    const a = receive('S3', ago(20));
    receive('S3', ago(2));
    const before = all(db, 'SELECT * FROM movements').length;
    const r = registerEvent(db, admin, { kind: 'concimazione', date: ago(10), location_ids: [loc('S3')], products: [{ material_id: fert(), qty: '2,5', unit: 'kg' }], method: 'A mano sul vaso', water: 500, advisor: 'Dott. Esempio' });
    expect(r.event).toMatchObject({ places: 'S3', site_code: 'IT-001', details: 'Concime B (20-20-20) 2,5 kg · in 500 L d\'acqua · a mano sul vaso', missing: [] });
    expect(r.event.lots.map((l: any) => l.lot_id)).toEqual([a.id]);
    expect(lotEvents(db, a.id)).toHaveLength(1);
    expect(all(db, 'SELECT * FROM movements').length).toBe(before);
    expect(all(db, 'SELECT * FROM material_movements')).toEqual([]);
    expect(shareText([r.event])).toMatch(/^\*Concimazione\* · .*\nDove: IT-001 S3\nConcime B/);
  });
  it('irrigazione senza quantità: si salva e dice cosa manca; operazione «Altro» vuole una nota', () => {
    expect(registerEvent(db, admin, { kind: 'irrigazione', date: today(), location_ids: [loc('S3')] }).event.missing).toEqual(['volume o durata', 'provenienza dell\'acqua']);
    expect(() => registerEvent(db, admin, { kind: 'operazione', date: today(), location_ids: [loc('S3')], job: 'Altro' })).toThrow(/note/);
  });
  it('rifiuta dati incoerenti', () => {
    const base = { kind: 'irrigazione', date: today(), location_ids: [loc('S3')] };
    expect(() => registerEvent(db, admin, { ...base, location_ids: [] })).toThrow(/serra o un lotto/);
    expect(() => registerEvent(db, admin, { ...base, date: addDays(today(), 1) })).toThrow(/futuro/);
    expect(() => registerEvent(db, admin, { ...base, volume: -3 })).toThrow(/maggiore di zero/);
    expect(() => registerEvent(db, admin, { ...base, source: 'Mare' })).toThrow(/non valida/);
    expect(() => registerEvent(db, admin, { ...base, kind: 'concimazione' })).toThrow(/concime/);
    expect(() => registerEvent(db, admin, { ...base, location_ids: [], lot_ids: [receive('S3', ago(5)).id], date: ago(9) })).toThrow(/non aveva piante/);
    expect(() => registerEvent(db, userWith(['vendite'], 'v'), base)).toThrow();
  });
  it('storno dal quaderno, non dallo storico generale; i concimi si creano anche senza il permesso materiali', () => {
    const r = registerEvent(db, admin, { kind: 'irrigazione', date: today(), location_ids: [loc('S3')], minutes: 20 });
    expect(operationsLog(db, admin, {}).find((o: any) => o.id === r.op_id)!.can_reverse).toBe(false);
    expect(() => ops.reverseOp(db, admin, r.op_id, 'x')).toThrow(/Attività/);
    reverseEvent(db, admin, r.id, 'Serra sbagliata');
    expect(listEvents(db, admin, {})[0]).toMatchObject({ status: 'stornato', reversed_reason: 'Serra sbagliata' });
    expect(() => reverseEvent(db, admin, r.id, 'x')).toThrow(/già stornata/);
    const op = userWith(['fitosanitario'], 'op');
    expect(saveMaterial(db, op, { warehouse_code: 'concimi', description: 'Nuovo' })).toBeTruthy();
    expect(() => saveMaterial(db, op, { warehouse_code: 'terriccio', description: 'Nuovo' })).toThrow();
  });
  it('export: le attività ci sono anche senza trattamenti, tranne nel CSV; gli storni solo a richiesta', async () => {
    receive();
    const r = registerEvent(db, admin, { kind: 'irrigazione', date: today(), location_ids: [loc('S3')], minutes: 20 });
    registerEvent(db, admin, { kind: 'operazione', date: today(), location_ids: [loc('S3')], job: 'Potatura' });
    reverseEvent(db, admin, r.id, 'Errore');
    const json = (q = {}) => JSON.parse(registerJson(db, admin, q).file.toString()).attivita;
    expect(json().map((e: any) => e.tipo)).toEqual(['operazione']);
    expect(json({ reversed: '1' }).map((e: any) => [e.tipo, e.stato])).toEqual([['irrigazione', 'stornato'], ['operazione', 'eseguito']]);
    expect((await registerXlsx(db, admin, {})).file.length).toBeGreaterThan(1000);
    expect((await registerPdf(db, admin, { reversed: '1' })).file.length).toBeGreaterThan(1000);
    expect(() => registerCsv(db, admin, {})).toThrow(/Nessun trattamento/);
  });
});
