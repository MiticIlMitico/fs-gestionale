// Modifiche al Quaderno dopo l'incontro con l'agronomo: un test per ogni prova QA-T1…QA-T9
// di docs/analisi/modifiche-quaderno-agronomo.md §12, più deroghe (QA-R9) e scorta minima (§8.2)
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { openDb, DB, one, all, insert } from '../db.js';
import { seedBase } from '../seed.js';
import { loadUser } from '../services/auth.js';
import * as ops from '../services/ops.js';
import { saveVariety, saveArticle } from '../services/master.js';
import { saveMaterial, addPurchase } from '../services/materials.js';
import {
  registerTreatment, completeTreatment, listTreatments, closedAreas, closureWarnings, equivalents, draftFromMessage, listProducts, setMinStock, belowMinStock, saveDerogation, previewTreatment,
} from '../services/phyto.js';
import { saveLabelUse } from '../services/phytoLabel.js';
import { registerEvent } from '../services/fieldEvents.js';
import { registerXlsx, registerJson } from '../services/phytoRegister.js';
import { readZip } from '../domain/fatturapa.js';
import { reentryUntil, mixCheck, equivalentDose, parseTreatmentMessage, canDiscard, treatmentShareText } from '../domain/agronomy.js';
import { User } from '../domain/permissions.js';

let db: DB;
let admin: User;
const setNow = (iso: string) => vi.setSystemTime(new Date(iso));
const loc = (code: string, site = 'IT-001') => one(db, 'SELECT id FROM locations WHERE site_code = ? AND code = ? AND parent_id IS NULL', site, code).id as number;
const receive = (area = 'S3', date = '2028-03-01') =>
  ops.receivePurchase(db, admin, { date, site_code: 'IT-001', supplier: 'F', document: 'D', rows: [{ article_code: 'V09-FICBEN', qty: 500, unit_price: 1, allocations: [{ location_id: loc(area), qty: 500 }] }] }).lots[0];
const product = (description: string, attrs: Record<string, any> = {}, unit = 'L', stock = 10) => {
  const id = saveMaterial(db, admin, { warehouse_code: 'fitosanitari', description, active_ingredient: 'lambda-cialotrina', registration_no: '12345', unit, ...attrs }) as number;
  if (stock) addPurchase(db, admin, { date: '2028-01-10', material_id: id, qty: stock, unit_price: 20, site_code: 'IT-001' });
  return id;
};
const fert = () => saveMaterial(db, admin, { warehouse_code: 'concimi', description: 'Concime idrosolubile', npk: '20-20-20', unit: 'kg' }) as number;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  setNow('2028-04-10T12:00:00');
  db = openDb(':memory:');
  seedBase(db);
  admin = loadUser(db, 1)!;
  saveVariety(db, admin, { code: 'FICBEN', botanical_name: 'Ficus benjamina', name_it: 'Ficus', family: 'Verdi' }, true);
  saveArticle(db, admin, { variety_code: 'FICBEN', container: 'V', diameter: 9 });
});
afterEach(() => vi.useRealTimers());

describe('Rientro in serra (§3, QA-R1, QA-R2)', () => {
  it('QA-T1: con 24 h e 48 h vale 48 h; 12 h senza motivo è rifiutato, con motivo è salvato e il motivo va in change_log', () => {
    const lot = receive();
    const a = product('Prodotto 24'), b = product('Prodotto 48');
    saveLabelUse(db, admin, { material_id: a, reentry_hours: 24 });
    saveLabelUse(db, admin, { material_id: b, reentry_hours: 48 });
    const base = { date: '2028-04-10', start_time: '08:00', lot_ids: [lot.id], products: [{ material_id: a, qty: 0.1 }, { material_id: b, qty: 0.1 }], target: 'Afidi', reason: 'curativo', adversity_group: 'Insetti fitomizi (succhiatori)' };
    expect(registerTreatment(db, admin, base)).toMatchObject({ reentry_hours: 48, reentry_until: '2028-04-12T08:00' });
    expect(() => registerTreatment(db, admin, { ...base, reentry_hours: 12 })).toThrow(/vuole un motivo/);
    const r = registerTreatment(db, admin, { ...base, reentry_hours: 12, reentry_reason: 'Serra aperta, estate' });
    expect(one(db, 'SELECT reentry_hours, reentry_until FROM phyto_treatments WHERE id = ?', r.id)).toEqual({ reentry_hours: 12, reentry_until: '2028-04-10T20:00' });
    expect(one(db, "SELECT before, after, note FROM change_log WHERE table_name = 'phyto_treatments' AND record_id = ? AND field = 'reentry_hours'", String(r.id)))
      .toEqual({ before: '48', after: '12', note: 'Serra aperta, estate' });
  });

  it('QA-T2: trattamento alle 10:00 con 24 h in S3: chiusa alle 09:00 del giorno dopo, aperta alle 10:01; un\'irrigazione alle 15:00 avvisa e si salva', () => {
    const lot = receive();
    const p = product('Prodotto 24');
    saveLabelUse(db, admin, { material_id: p, reentry_hours: 24 });
    registerTreatment(db, admin, { date: '2028-04-10', start_time: '10:00', lot_ids: [lot.id], products: [{ material_id: p, qty: 0.1 }], target: 'Afidi' });
    expect(closedAreas(db, '2028-04-11T09:00').map((c) => c.code)).toEqual(['S3']);
    expect(closedAreas(db, '2028-04-11T10:01')).toEqual([]);
    expect(closedAreas(db, '2028-04-10T09:00')).toEqual([]); // prima del trattamento la serra è aperta
    const ev = registerEvent(db, admin, { kind: 'irrigazione', date: '2028-04-10', start_time: '15:00', location_ids: [loc('S3')], volume: 200, source: 'Pozzo' });
    expect(ev.warnings).toEqual(['Serra IT-001-S3 chiusa per trattamento fino alle 10:00 del 11/04']);
    expect(ev.event.notes).toMatch(/Confermato in serra chiusa/);
    expect(closureWarnings(db, [loc('S4')], '2028-04-10T15:00')).toEqual([]);
  });

  it('senza ora di inizio il conteggio parte dalla fine della giornata; il messaggio per la chat dice da quando si rientra', () => {
    expect(reentryUntil('2028-12-17', null, 8)).toBe('2028-12-18T08:00');
    expect(reentryUntil('2028-12-17', '22:30', 12)).toBe('2028-12-18T10:30');
    const text = treatmentShareText({ date: '2028-12-17', site_code: 'IT-001', areas: [{ code: 'S3' }], products: [{ description: 'Prodotto', active_ingredient: 'rame' }], reentry_until: '2028-12-18T08:00' });
    expect(text).toMatch(/Rientro in serra dalle 08:00 del 18\/12/);
  });
});

describe('Prodotti e motivo (§4, §5, QA-R3, QA-R4)', () => {
  it('QA-T3: un prodotto fitosanitario senza principio attivo e senza la casella è rifiutato', () => {
    expect(() => saveMaterial(db, admin, { warehouse_code: 'fitosanitari', description: 'Senza', unit: 'L' })).toThrow(/principio attivo/);
    const id = saveMaterial(db, admin, { warehouse_code: 'fitosanitari', description: 'Bagnante', unit: 'L', no_active_ingredient: true }) as number;
    expect(JSON.parse(one(db, 'SELECT attrs FROM materials WHERE id = ?', id).attrs)).toMatchObject({ no_active_ingredient: 1 });
  });

  it('QA-T4: un trattamento senza motivo si salva con «motivo» tra i mancanti; con completeTreatment non c\'è più', () => {
    const lot = receive();
    const { id } = registerTreatment(db, admin, { date: '2028-04-10', lot_ids: [lot.id], products: [{ material_id: product('P'), qty: 0.1 }], adversity_group: 'Funghi', adversity: 'oidio' } as any);
    const [t] = listTreatments(db, admin, {});
    expect(t.missing).toContain('motivo');
    expect(t.missing).not.toContain('gruppo di avversità');
    expect(t.target).toBe('Funghi – oidio');
    completeTreatment(db, admin, id, { treatment_reason: 'preventivo' });
    expect(listTreatments(db, admin, {})[0].missing).not.toContain('motivo');
    expect(() => registerTreatment(db, admin, { date: '2028-04-10', lot_ids: [lot.id], products: [{ material_id: product('Q'), qty: 0.1 }], target: 'x', adversity_group: 'Inventato' })).toThrow(/non in elenco/);
  });

  it('i trattamenti registrati prima della modifica non diventano incompleti', () => {
    const lot = receive();
    const { id } = registerTreatment(db, admin, { date: '2028-04-10', lot_ids: [lot.id], products: [{ material_id: product('P'), qty: 0.1 }], target: 'Oidio' });
    db.prepare("UPDATE settings SET value = ? WHERE key = 'reason_required_after'").run(String(id));
    expect(listTreatments(db, admin, {})[0].missing).not.toContain('motivo');
  });
});

describe('Attività (§6, QA-R5)', () => {
  it('QA-T5: una concimazione vecchia con modalità «Fertirrigazione» compare tra le fertirrigazioni nell\'export Excel', async () => {
    receive();
    const f = fert();
    const r = registerEvent(db, admin, { kind: 'concimazione', date: '2028-04-01', location_ids: [loc('S3')], products: [{ material_id: f, qty: 1, unit: 'kg' }], method: 'A mano sul vaso' });
    // Così era registrata prima della modifica: la modalità non si cambia nei dati
    db.prepare('UPDATE field_events SET data = ? WHERE id = ?').run(JSON.stringify({ method: 'Fertirrigazione', water: 500 }), r.id);
    const { file } = await registerXlsx(db, admin, { from: '2028-04-01', to: '2028-04-10' });
    const names = readZip(file).map((f) => f.data.toString('utf8')).join('\n');
    expect(names).toMatch(/Fertirrigazioni/);
    expect(names).not.toMatch(/Concimazioni/);
    const json = JSON.parse(registerJson(db, admin, { from: '2028-04-01', to: '2028-04-10' }).file.toString());
    expect(json.attivita.map((a: any) => a.tipo)).toEqual(['fertirrigazione']);
    expect(one(db, 'SELECT kind FROM field_events WHERE id = ?', r.id).kind).toBe('concimazione');
  });

  it('QA-T9: fertirrigazione con 2 kg in 1.000 L ha 2 g/L; senza litri d\'acqua è incompleta. Il lavaggio vuole il tipo d\'acqua', () => {
    receive();
    const f = fert();
    const a = registerEvent(db, admin, { kind: 'fertirrigazione', date: '2028-04-01', location_ids: [loc('S3')], products: [{ material_id: f, qty: 2, unit: 'kg' }], water: 1000, method: 'A goccia', ec: '1,8', ph: '6,2' });
    expect(a.event.data.concentration).toBe(2);
    expect(a.event.details).toMatch(/2 g\/L/);
    expect(a.event.missing).toEqual([]);
    const b = registerEvent(db, admin, { kind: 'fertirrigazione', date: '2028-04-01', location_ids: [loc('S3')], products: [{ material_id: f, qty: 2, unit: 'kg' }] });
    expect(b.event.missing).toEqual(['litri d\'acqua']);
    const c = registerEvent(db, admin, { kind: 'irrigazione', date: '2028-04-01', location_ids: [loc('S3')], volume: 500, source: 'Pozzo', purpose: 'lavaggio' });
    expect(c.event.missing).toEqual(['tipo d\'acqua del lavaggio']);
    const d = registerEvent(db, admin, { kind: 'irrigazione', date: '2028-04-01', location_ids: [loc('S3')], volume: 500, source: 'Pozzo', purpose: 'lavaggio', acid: true, acid_product: 'Acido nitrico', acid_qty: 0.5, acid_unit: 'L' });
    expect(d.event.details).toMatch(/lavaggio dei sali con acqua acidificata \(Acido nitrico 0,5 L\)/);
    expect(() => registerEvent(db, admin, { kind: 'concimazione', date: '2028-04-01', location_ids: [loc('S3')], products: [{ material_id: f, qty: 2, unit: 'kg' }], method: 'Fertirrigazione' })).toThrow(/scelta non valida/);
  });
});

describe('Miscela e prodotti equivalenti (§7, QA-R6, QA-R7)', () => {
  it('QA-T6: 20 g/hl in 350 L: con 100 g avvisa (attesi 70 g), con 72 g no', () => {
    expect(mixCheck({ name: 'A', qty: 100, unit: 'g', dose_value: 20, dose_unit: 'g', dose_ref: 'hl' }, 350)).toMatch(/ne servono 70 g/);
    expect(mixCheck({ name: 'A', qty: 72, unit: 'g', dose_value: 20, dose_unit: 'g', dose_ref: 'hl' }, 350)).toBeNull();
    expect(mixCheck({ name: 'A', qty: 0.1, unit: 'kg', dose_value: 20, dose_unit: 'g', dose_ref: 'hl' }, 350)).toMatch(/70 g/);
    const lot = receive();
    const p = product('Polvere', {}, 'kg', 5);
    const r = registerTreatment(db, admin, { date: '2028-04-10', lot_ids: [lot.id], products: [{ material_id: p, qty: 0.1, dose_value: 20, dose_unit: 'g', dose_ref: 'hl' }], target: 'Afidi', mix_volume_l: 350, distribution: 'Lancia o doccia' });
    expect(r.warnings.join()).toMatch(/ne servono 70 g/);
    expect(listTreatments(db, admin, {})[0].products[0].dose).toBe('20 g per 100 L (hl)');
  });

  it('QA-T7: formulato A al 9% a 20 g/hl e B al 2%: dose equivalente 90 g/hl; il trattamento con B si controlla con l\'etichetta di B', () => {
    expect(equivalentDose(20, 9, 2)).toBe(90);
    const a = product('Formulato A', { concentration: '9%' }, 'kg');
    const b = product('Formulato B', { concentration: '2%' }, 'kg');
    product('Altro principio', { active_ingredient: 'rame' }, 'kg');
    const eq = equivalents(db, admin, a, 20);
    expect(eq.rows).toEqual([expect.objectContaining({ id: b, equivalent_dose: 90 })]);
    // Il controllo di etichetta resta quello del prodotto usato: B è fuori etichetta per la coltura, A no
    saveVariety(db, admin, { code: 'OLEEUR', botanical_name: 'Olea europaea', name_it: 'Olivo', family: 'Verdi' }, true);
    saveLabelUse(db, admin, { material_id: a, variety_code: 'FICBEN' });
    saveLabelUse(db, admin, { material_id: b, variety_code: 'OLEEUR' });
    const lot = receive();
    const check = previewTreatment(db, admin, { date: '2028-04-10', lot_ids: [lot.id], products: [{ material_id: b, qty: 0.2 }], target: 'Afidi' });
    expect(check.blocking.join()).toMatch(/Formulato B/);
  });
});

describe('Storico, scorte, deroghe e messaggi (§8)', () => {
  it('QA-R8: prima di 3 anni non si scarta nulla', () => {
    expect(canDiscard('2026-01-01', '2028-04-10')).toBe(false);
    expect(canDiscard('2025-04-09', '2028-04-10')).toBe(true);
  });

  it('§8.2: sotto la scorta minima il prodotto è «da riordinare» e compare nel cruscotto', () => {
    const p = product('Prodotto', {}, 'L', 3);
    setMinStock(db, admin, { material_id: p, site_code: 'IT-001', qty: 5 });
    expect(listProducts(db, admin).find((x) => x.id === p)).toMatchObject({ min_stock: { 'IT-001': 5 }, reorder: ['IT-001'] });
    expect(belowMinStock(db)).toEqual([expect.objectContaining({ material_id: p, stock: 3, min: 5 })]);
    setMinStock(db, admin, { material_id: p, site_code: 'IT-001', qty: 2 });
    expect(belowMinStock(db)).toEqual([]);
  });

  it('QA-R9: un prodotto revocato con deroga valida per la coltura non blocca, avvisa e cita la deroga', () => {
    insert(db, 'phyto_catalog', { registration_no: '012345', name: 'Prodotto R', status: 'Revocato', revoked_on: '2028-01-01' });
    const p = product('Prodotto R');
    const lot = receive();
    const t = () => registerTreatment(db, admin, { date: '2028-04-10', lot_ids: [lot.id], products: [{ material_id: p, qty: 0.1 }], target: 'Afidi' });
    expect(t).toThrow(/risulta revocato/);
    saveDerogation(db, admin, { material_id: p, valid_from: '2028-03-01', valid_to: '2028-06-30', crops: 'Ficus', decree: 'Decreto di esempio' });
    expect(t().warnings.join()).toMatch(/autorizzato in deroga dal 01\/03\/2028 al 30\/06\/2028 per Ficus \(Decreto di esempio\)/);
  });

  it('QA-T8: l\'endpoint «da messaggio» restituisce una bozza e non crea trattamenti', () => {
    const lot = receive('S3');
    const p = product('Karate Zeon');
    const msg = 'Domani 11/04 alle 7:30 serra 3: Karate Zeon 20 g/hl in 350 litri, preventivo per afidi. Dott. Rossi';
    const r = draftFromMessage(db, admin, { text: msg });
    expect(r.draft).toMatchObject({ date: '2028-04-11', start_time: '07:30', reason: 'preventivo', adversity_group: 'Insetti fitomizi (succhiatori)', adversity: 'afidi', mix_volume_l: 350, advisor: 'Rossi', lot_ids: [lot.id] });
    expect(r.draft.products).toEqual([expect.objectContaining({ material_id: p, dose_value: 20, dose_unit: 'g', dose_ref: 'hl' })]);
    expect(all(db, 'SELECT id FROM phyto_treatments')).toEqual([]);
    expect(parseTreatmentMessage('nessun dato utile', '2028-04-10')).toMatchObject({ areas: [], doses: [] });
  });
});
