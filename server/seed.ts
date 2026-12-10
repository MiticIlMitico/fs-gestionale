// Dati iniziali (sedi, aree, magazzini, amministratore) + dati dimostrativi.
// I dati demo passano dalle stesse funzioni dell'applicazione, quindi rispettano tutte le regole.
// R27: ogni lotto demo ha il vaso del suo articolo e ogni articolo ha un vaso compatibile (verificato in tests/pots.test.ts).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DB, one, insert, openDb, all, tx } from './db.js';
import { hashPassword, loadUser } from './services/auth.js';
import { DEFAULT_WAREHOUSES, saveMaterial, addPurchase, distributePurchase } from './services/materials.js';
import { saveVariety, saveArticle } from './services/master.js';
import * as ops from './services/ops.js';
import { issueSale } from './services/sales.js';
import { addIndirectCost, runAllocation, setSetting } from './services/indirect.js';
import { nowIso, stockAt, stockByLocation } from './services/core.js';
import { User, ALL_PERMISSIONS } from './domain/permissions.js';

export const DEMO_PASSWORDS = { admin: 'admin123', others: 'demo123' };

export function seedBase(db: DB) {
  if (one(db, 'SELECT 1 FROM users LIMIT 1')) return;
  const adminProfile = insert(db, 'profiles', { name: 'Amministratore', is_admin: 1 });
  insert(db, 'users', { username: 'admin', full_name: 'Amministratore', password_hash: hashPassword(DEMO_PASSWORDS.admin), profile_id: adminProfile, active: 1, created_at: nowIso() });
  insert(db, 'sites', { code: 'IT-001', name: 'Sede 1' });
  insert(db, 'sites', { code: 'IT-002', name: 'Sede 2' });
  // IT-001: 12 serre. IT-002: 2 serre e 13 terrazze (§4.3)
  for (let i = 1; i <= 12; i++) insert(db, 'locations', { site_code: 'IT-001', level: 'area', code: `S${i}`, type: 'serra', sqm: 800 });
  for (let i = 1; i <= 2; i++) insert(db, 'locations', { site_code: 'IT-002', level: 'area', code: `S${i}`, type: 'serra', sqm: 900 });
  for (let i = 1; i <= 13; i++) insert(db, 'locations', { site_code: 'IT-002', level: 'area', code: `T${i}`, type: 'terrazza', sqm: 400 });
  for (const w of DEFAULT_WAREHOUSES) insert(db, 'material_warehouses', { ...w, system: 1 });
  setSetting(db, 'indirect_method', 'pezzi_giorno');
}

// ------------------------------------------------------------------ Demo

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

export function seedDemo(db: DB) {
  if (one(db, 'SELECT 1 FROM varieties LIMIT 1')) return;
  tx(db, () => seedDemoInner(db));
}

function seedDemoInner(db: DB) {
  const admin = loadUser(db, 1)!;
  const rnd = rng(42);
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];

  // Profili e utenti
  const prof = (name: string, perms: string[]) => {
    const id = insert(db, 'profiles', { name, is_admin: 0 });
    perms.forEach((p) => insert(db, 'profile_permissions', { profile_id: id, perm: p }));
    return id;
  };
  const capo = prof('Capo serra', ['carico', 'sposta', 'rinvasa', 'scarta', 'trasferisci', 'rettifiche', 'materiali', 'prenotazioni']);
  const operatore = prof('Operatore serra', ['carico', 'sposta', 'scarta']);
  const commerciale = prof('Ufficio commerciale', ['prenotazioni', 'vendite', 'vedi_costi']);
  const contabile = prof('Amministrazione costi', ['costi_indiretti', 'vedi_costi', 'materiali']);
  const users = [
    ['marco', 'Marco Rinaldi', capo],
    ['luca', 'Luca Ferri', operatore],
    ['giulia', 'Giulia Conti', commerciale],
    ['sara', 'Sara Bellini', contabile],
  ] as const;
  for (const [u, n, p] of users) insert(db, 'users', { username: u, full_name: n, password_hash: hashPassword(DEMO_PASSWORDS.others), profile_id: p, active: 1, created_at: nowIso() });
  void ALL_PERMISSIONS;

  const loc = (site: string, code: string) => one(db, 'SELECT id FROM locations WHERE site_code = ? AND code = ? AND parent_id IS NULL', site, code).id as number;

  // Materiali (MAT-1: i campi dipendono dal magazzino; MAT-2: nomi generici, chiaramente di esempio)
  const m = (warehouse_code: string, description: string, fields: Record<string, any> = {}, unit?: string) =>
    saveMaterial(db, admin, { warehouse_code, description, ...fields, unit }) as number;
  const pot55 = m('vasi', 'Vaso ø5,5 nero', { diameter: 5.5, color: 'nero', material: 'plastica' });
  const pot9 = m('vasi', 'Vaso ø9 nero', { diameter: 9, color: 'nero', material: 'plastica' });
  const pot14g = m('vasi', 'Vaso ø14 grigio', { diameter: 14, color: 'grigio', material: 'plastica' });
  const pot14r = m('vasi', 'Vaso ø14 rosso', { diameter: 14, color: 'rosso', material: 'plastica' });
  const pot19 = m('vasi', 'Vaso ø19 grigio', { diameter: 19, color: 'grigio', material: 'plastica' });
  const pot24 = m('vasi', 'Vaso ø24 terracotta', { diameter: 24, color: 'terracotta', material: 'plastica' });
  const bowl20 = m('ciotole', 'Ciotola ø20 terracotta', { diameter: 20, color: 'terracotta', material: 'plastica' });
  m('ciotole', 'Ciotola ø25 grigia', { diameter: 25, color: 'grigio', material: 'plastica' });
  const tray9 = m('vassoi', 'Vassoio 12 fori per ø9', { holes: 12, pot_diameter: 9 });
  m('vassoi', 'Vassoio 6 fori per ø14', { holes: 6, pot_diameter: 14 });
  const label = m('etichette', 'Etichetta lotto 10×5 cm', { format: '10×5 cm' });
  const soil = m('terriccio', 'Terriccio di esempio (demo)', { package: 'sacco 70 L' }, 'sacchi 70 L');
  const fert = m('concimi', 'Concime di esempio (demo)', { package: 'sacco 25 kg' }, 'sacchi 25 kg');
  const phyto = m('fitosanitari', 'Prodotto fitosanitario di esempio (demo)', { package: 'flacone 1 L', active_ingredient: 'esempio' }, 'flaconi 1 L');

  const buyPallets = (date: string, material: number, pallets: number, ppp: number, price: number, split: [number, number], supplier: string) => {
    const id = addPurchase(db, admin, { date, supplier, material_id: material, pallets, pcs_per_pallet: ppp, unit_price: price, document: `DDT ${supplier.slice(0, 3).toUpperCase()}-${Math.floor(rnd() * 900 + 100)}` }) as number;
    distributePurchase(db, admin, id, { date, allocations: [{ site_code: 'IT-001', pallets: split[0] }, { site_code: 'IT-002', pallets: split[1] }] });
  };
  buyPallets('2026-02-10', pot9, 4, 3000, 0.07, [3, 1], 'Plastica Veneta srl');
  buyPallets('2026-02-10', pot14g, 5, 1600, 0.16, [3, 2], 'Plastica Veneta srl');
  buyPallets('2026-06-15', pot14g, 3, 1600, 0.17, [2, 1], 'Plastica Veneta srl');
  buyPallets('2026-02-10', pot14r, 2, 1600, 0.19, [1, 1], 'Plastica Veneta srl');
  buyPallets('2026-04-02', pot19, 3, 900, 0.31, [2, 1], 'Vasi Nord spa');
  buyPallets('2026-04-02', pot24, 2, 500, 0.58, [1, 1], 'Vasi Nord spa');
  buyPallets('2026-03-20', bowl20, 2, 600, 0.42, [1, 1], 'Vasi Nord spa');
  buyPallets('2026-03-01', pot55, 2, 5000, 0.04, [2, 0], 'Plastica Veneta srl');
  buyPallets('2026-03-01', tray9, 2, 400, 0.6, [1, 1], 'Plastica Veneta srl');
  addPurchase(db, admin, { date: '2026-01-15', supplier: 'Tipografia Rossi', material_id: label, qty: 5000, unit_price: 0.03, site_code: 'IT-001', document: 'FT 112' });
  // Terriccio circa ogni 6 settimane, prezzo in salita
  let d = Date.parse('2026-01-12');
  let price = 6.4;
  while (d < Date.parse('2026-12-01')) {
    addPurchase(db, admin, { date: new Date(d).toISOString().slice(0, 10), supplier: 'Torbe del Nord', material_id: soil, qty: 20 + Math.floor(rnd() * 3) * 5, unit: 'sacchi 70 L', unit_price: Math.round(price * 100) / 100, site_code: 'IT-001', document: `DDT TN-${Math.floor(rnd() * 900 + 100)}` });
    d += (38 + Math.floor(rnd() * 12)) * 86400000;
    price += 0.12 + rnd() * 0.15;
  }
  for (const dt of ['2026-02-20', '2026-05-08', '2026-08-28', '2026-11-14'])
    addPurchase(db, admin, { date: dt, supplier: 'AgroForniture', material_id: fert, qty: 12, unit: 'sacchi 25 kg', unit_price: 38 + rnd() * 4, site_code: 'IT-001' });
  for (const dt of ['2026-04-10', '2026-09-02'])
    addPurchase(db, admin, { date: dt, supplier: 'AgroForniture', material_id: phyto, qty: 6, unit: 'flaconi 1 L', unit_price: 21.5, site_code: 'IT-001' });

  // Varietà e articoli
  const V = (code: string, botanical_name: string, name_it: string, family: string, en: string, extra: any = {}) =>
    saveVariety(db, admin, { code, botanical_name, name_it, family, names: { en, de: extra.de ?? '' }, usual_origin: extra.origin ?? 'entrambe', min_temp: extra.min ?? null, exposure: extra.exp ?? 'sole', environment: extra.env ?? 'serra', notes: extra.notes ?? null }, true);
  V('FICBEN', 'Ficus benjamina', 'Ficus benjamina', 'Piante verdi da interno', 'Weeping fig', { min: 12, exp: 'mezz\'ombra', env: 'serra', origin: 'acquisto', de: 'Birkenfeige' });
  V('FICELA', 'Ficus elastica', 'Ficus elastica', 'Piante verdi da interno', 'Rubber plant', { min: 12, exp: 'mezz\'ombra', origin: 'acquisto' });
  V('OLEEUR', 'Olea europaea', 'Olivo', 'Mediterranee', 'Olive tree', { min: -5, env: 'esterno', de: 'Olivenbaum' });
  V('LAUNOB', 'Laurus nobilis', 'Alloro', 'Mediterranee', 'Bay laurel', { min: -8, env: 'esterno', origin: 'talea' });
  V('ROSOFF', 'Rosmarinus officinalis', 'Rosmarino', 'Aromatiche', 'Rosemary', { min: -8, env: 'esterno', origin: 'talea', de: 'Rosmarin' });
  V('LAVANG', 'Lavandula angustifolia', 'Lavanda', 'Aromatiche', 'English lavender', { min: -10, env: 'esterno', origin: 'talea' });
  V('CITLIM', 'Citrus limon', 'Limone', 'Agrumi', 'Lemon tree', { min: 3, env: 'serra', origin: 'acquisto', de: 'Zitronenbaum' });
  V('BOUGLA', 'Bougainvillea glabra', 'Bouganville', 'Rampicanti', 'Bougainvillea', { min: 5, env: 'serra' });
  V('TRAJAS', 'Trachelospermum jasminoides', 'Falso gelsomino', 'Rampicanti', 'Star jasmine', { min: -10, env: 'esterno', origin: 'talea' });
  V('HEDHEL', 'Hedera helix', 'Edera', 'Rampicanti', 'Common ivy', { min: -15, exp: 'ombra', env: 'esterno', origin: 'talea' });
  V('MYRCOM', 'Myrtus communis', 'Mirto', 'Mediterranee', 'Common myrtle', { min: -5, env: 'esterno', origin: 'talea' });

  const A = (variety_code: string, container: 'V' | 'C', diameter: number, x: any = {}) =>
    saveArticle(db, admin, { variety_code, container, diameter, form_suffix: x.form, height_min: x.h?.[0], height_max: x.h?.[1], pcs_tray: x.tray, pcs_no_tray: x.notray, pcs_cc: x.cc, plants_per_pot: x.ppp ?? 1, pot_shape: x.shape ?? 'tondo', volume_l: x.vol, plant_form: x.pf ?? 'cespuglio', weight_g: x.w, descriptions: { en: x.en } });
  const art: Record<string, string> = {};
  const defs: [string, 'V' | 'C', number, any][] = [
    ['FICBEN', 'V', 5.5, { h: [10, 15], tray: 160, notray: 200, cc: 1200, vol: 0.1, w: 90 }],
    ['FICBEN', 'V', 9, { h: [20, 30], tray: 72, notray: 90, cc: 540, vol: 0.4, w: 300 }],
    ['FICBEN', 'V', 14, { h: [50, 70], tray: 24, notray: 30, cc: 150, vol: 1.6, w: 1100 }],
    ['FICBEN', 'V', 19, { h: [90, 110], notray: 12, cc: 48, vol: 3.5, w: 2600 }],
    ['FICBEN', 'V', 19, { form: 'AL', h: [100, 120], notray: 10, cc: 40, vol: 3.5, pf: 'alberello', w: 2700 }],
    ['FICELA', 'V', 9, { h: [25, 35], tray: 72, notray: 90, cc: 540, vol: 0.4 }],
    ['FICELA', 'V', 14, { h: [50, 60], tray: 24, notray: 30, cc: 150, vol: 1.6 }],
    ['OLEEUR', 'V', 9, { h: [25, 35], tray: 72, notray: 90, cc: 540, vol: 0.4 }],
    ['OLEEUR', 'V', 14, { h: [50, 70], tray: 24, notray: 30, cc: 150, vol: 1.6 }],
    ['OLEEUR', 'V', 19, { h: [80, 100], notray: 12, cc: 48, vol: 3.5 }],
    ['OLEEUR', 'V', 24, { form: 'AL', h: [120, 150], notray: 6, cc: 24, vol: 7, pf: 'alberello' }],
    ['LAUNOB', 'V', 9, { h: [15, 25], tray: 72, notray: 90, cc: 540 }],
    ['LAUNOB', 'V', 14, { h: [40, 50], tray: 24, notray: 30, cc: 150 }],
    ['ROSOFF', 'V', 9, { h: [15, 20], tray: 72, notray: 90, cc: 540 }],
    ['ROSOFF', 'V', 14, { h: [30, 40], tray: 24, notray: 30, cc: 150 }],
    ['LAVANG', 'V', 9, { h: [15, 20], tray: 72, notray: 90, cc: 540 }],
    ['LAVANG', 'V', 14, { h: [30, 40], tray: 24, notray: 30, cc: 150 }],
    ['LAVANG', 'C', 20, { h: [30, 40], notray: 20, cc: 100, ppp: 3 }],
    ['CITLIM', 'V', 14, { h: [40, 60], tray: 24, notray: 30, cc: 150 }],
    ['CITLIM', 'V', 19, { h: [70, 90], notray: 12, cc: 48 }],
    ['BOUGLA', 'V', 14, { h: [50, 60], tray: 24, notray: 30, cc: 150, pf: 'ricadente' }],
    ['TRAJAS', 'V', 9, { h: [20, 30], tray: 72, notray: 90, cc: 540, pf: 'ricadente' }],
    ['TRAJAS', 'V', 14, { h: [50, 70], tray: 24, notray: 30, cc: 150, pf: 'ricadente' }],
    ['HEDHEL', 'V', 9, { h: [15, 20], tray: 72, notray: 90, cc: 540, pf: 'ricadente' }],
    ['MYRCOM', 'V', 9, { h: [15, 20], tray: 72, notray: 90, cc: 540 }],
    ['MYRCOM', 'V', 14, { h: [35, 45], tray: 24, notray: 30, cc: 150 }],
  ];
  for (const [v, c, dd, x] of defs) {
    const code = A(v, c, dd, x);
    art[code] = code;
  }
  // Ciclo tipico (§3.2): proponi il rinvaso
  const cycle: [string, string][] = [
    ['V05V5-FICBEN', 'V09-FICBEN'], ['V09-FICBEN', 'V14-FICBEN'], ['V14-FICBEN', 'V19-FICBEN'], ['V09-FICELA', 'V14-FICELA'],
    ['V09-OLEEUR', 'V14-OLEEUR'], ['V14-OLEEUR', 'V19-OLEEUR'], ['V19-OLEEUR', 'V24-OLEEUR-AL'], ['V09-LAUNOB', 'V14-LAUNOB'],
    ['V09-ROSOFF', 'V14-ROSOFF'], ['V09-LAVANG', 'V14-LAVANG'], ['V14-CITLIM', 'V19-CITLIM'], ['V09-TRAJAS', 'V14-TRAJAS'], ['V09-MYRCOM', 'V14-MYRCOM'],
  ];
  for (const [a, b] of cycle) {
    const cur = one(db, 'SELECT * FROM articles WHERE code = ?', a);
    saveArticle(db, admin, { ...cur, descriptions: JSON.parse(cur.descriptions_json), photos: [], next_article: b }, a);
    const nx = one(db, 'SELECT * FROM articles WHERE code = ?', b);
    saveArticle(db, admin, { ...nx, descriptions: JSON.parse(nx.descriptions_json), photos: [], prev_article: a }, b);
  }
  // Foto dimostrative generate (SVG) per qualche articolo
  const uploads = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/uploads');
  fs.mkdirSync(uploads, { recursive: true });
  const photo = (name: string, hue: number, top: boolean) => {
    const file = `demo-${name}-${top ? 'top' : 'front'}.svg`;
    const leaves = Array.from({ length: 14 }, (_, i) => {
      const a = (i / 14) * Math.PI * 2;
      const r = top ? 70 + (i % 3) * 14 : 50;
      const x = 160 + Math.cos(a) * r * (top ? 1 : 1.2);
      const y = top ? 150 + Math.sin(a) * r : 120 + Math.sin(a) * r * 0.7;
      return `<ellipse cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" rx="${top ? 34 : 30}" ry="${top ? 18 : 16}" transform="rotate(${((a * 180) / Math.PI).toFixed(0)} ${x.toFixed(0)} ${y.toFixed(0)})" fill="hsl(${hue + (i % 4) * 6} 42% ${30 + (i % 3) * 7}%)"/>`;
    }).join('');
    const body = top
      ? `<circle cx="160" cy="150" r="118" fill="#7a4a32"/><circle cx="160" cy="150" r="104" fill="#3e2a1e"/>${leaves}`
      : `<path d="M110 210 L210 210 L198 290 L122 290 Z" fill="#8a8f8c"/><rect x="104" y="200" width="112" height="14" rx="3" fill="#9da29f"/><rect x="156" y="150" width="8" height="60" fill="#5b4330"/>${leaves}`;
    fs.writeFileSync(path.join(uploads, file), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 300"><rect width="320" height="300" fill="#efece4"/>${body}</svg>`);
    return `/uploads/${file}`;
  };
  for (const [code, hue] of [['V14-FICBEN', 105], ['V19-FICBEN-AL', 100], ['V14-OLEEUR', 80], ['V14-LAVANG', 260], ['V14-CITLIM', 95], ['V09-FICBEN', 110]] as [string, number][]) {
    const cur = one(db, 'SELECT * FROM articles WHERE code = ?', code);
    saveArticle(db, admin, { ...cur, descriptions: JSON.parse(cur.descriptions_json), photos: [], photo_top: photo(code, hue, true), photo_front: photo(code, hue, false) }, code);
  }

  // ---------------- Storia dei lotti, in ordine cronologico
  const marco = loadUser(db, 2)!;
  const luca = loadUser(db, 3)!;
  const giulia = loadUser(db, 4)!;
  const sara = loadUser(db, 5)!;
  const lotId = (code: string) => one(db, 'SELECT id FROM lots WHERE code = ?', code).id as number;
  const suppliers = ['Vivai Toscani srl', 'Hortus Olanda BV', 'Piante Sud sas', 'Green Plant Export'];
  const receive = (date: string, site: string, article: string, qty: number, price: number, area: string, pot: number | null, split?: [string, number][]) =>
    ops.receivePurchase(db, marco, {
      date, site_code: site, supplier: pick(suppliers), document: `DDT ${Math.floor(rnd() * 9000 + 1000)}/${date.slice(2, 4)}`,
      rows: [{ article_code: article, qty, unit_price: price, pot_material_id: pot, mode: split ? 'split' : 'single', allocations: split ? split.map(([a, q]) => ({ location_id: loc(site, a), qty: q })) : [{ location_id: loc(site, area), qty }] }],
    }).lots;
  const cutting = (date: string, site: string, article: string, qty: number, area: string, pot: number) =>
    ops.newCuttingLot(db, luca, { date, site_code: site, article_code: article, qty, location_id: loc(site, area), pot_material_id: pot }).lots[0];
  const scrap = (lot: number, qty: number, reason: string, date: string, user: User = luca) => ops.unload(db, user, { lot_id: lot, qty, reason, date, causale: 'scarto' });
  const sell = (date: string, customer: string, number: string, lines: [string, [number, number][]][]) => {
    issueSale(db, giulia, {
      doc_type: 'DDT', number, date, customer,
      lines: lines.map(([article, allocs]) => ({
        article_code: article, qty: allocs.reduce((s, a) => s + a[1], 0),
        allocations: allocs.map(([lot, q]) => ({ lot_id: lot, location_id: [...stockByLocation(db, lot)].sort((a, b) => b.qty - a.qty)[0].location_id, qty: q })),
      })),
    });
  };
  const move = (lot: number, fromSite: string, from: string, to: string, qty: number, date: string, scrapQty = 0) =>
    ops.moveLots(db, luca, { date, moves: [{ lot_id: lot, from_location_id: loc(fromSite, from), to_location_id: loc(fromSite, to), qty, scrap_qty: scrapQty, scrap_reason: scrapQty ? 'moria' : undefined }] });

  // Marzo – maggio 2026
  const [ole1] = receive('2026-03-04', 'IT-001', 'V09-OLEEUR', 800, 0.95, 'S1', pot9);
  const [fic55] = receive('2026-03-11', 'IT-001', 'V05V5-FICBEN', 3000, 0.38, 'S2', pot55);
  const lavCut = cutting('2026-03-16', 'IT-001', 'V09-LAVANG', 1200, 'S4', pot9);
  const rosCut = cutting('2026-03-16', 'IT-001', 'V09-ROSOFF', 900, 'S4', pot9);
  const lauCut = cutting('2026-03-23', 'IT-001', 'V09-LAUNOB', 600, 'S5', pot9);
  const [cit1] = receive('2026-04-08', 'IT-001', 'V14-CITLIM', 240, 3.9, 'S6', pot14g);
  const traCut = cutting('2026-04-14', 'IT-002', 'V09-TRAJAS', 700, 'S1', pot9);
  const hedCut = cutting('2026-04-14', 'IT-002', 'V09-HEDHEL', 500, 'S2', pot9);
  const [ole2] = receive('2026-04-21', 'IT-001', 'V14-OLEEUR', 180, 2.6, 'S7', pot14g);
  const [boug] = receive('2026-05-06', 'IT-001', 'V14-BOUGLA', 300, 2.1, 'S8', pot14r);
  const myrCut = cutting('2026-05-12', 'IT-002', 'V09-MYRCOM', 450, 'T2', pot9);
  const [fela] = receive('2026-05-19', 'IT-001', 'V09-FICELA', 540, 1.05, 'S3', pot9);
  scrap(lavCut.id, 85, 'moria', '2026-04-20');
  scrap(rosCut.id, 40, 'moria', '2026-04-22');
  scrap(lauCut.id, 72, 'moria', '2026-05-02');
  scrap(traCut.id, 38, 'moria', '2026-05-15');
  move(fic55.id, 'IT-001', 'S2', 'S3', 1200, '2026-05-20');
  move(lavCut.id, 'IT-001', 'S4', 'S9', 1103, '2026-05-25', 12);
  sell('2026-05-28', 'Garden Center Verde', 'DDT 101', [['V14-CITLIM', [[cit1.id, 60]]]]);
  ops.addReservation(db, giulia, ole2.id, { customer: 'Vivaio Sole di Puglia', qty: 60, delivery_date: '2026-12-18' });

  // Q2 2026: costi indiretti
  for (const [site, voce, amt] of [['IT-001', 'luce', 420], ['IT-001', 'acqua', 290], ['IT-001', 'manodopera', 3700], ['IT-002', 'luce', 164], ['IT-002', 'acqua', 180], ['IT-002', 'manodopera', 1440]] as const)
    addIndirectCost(db, sara, { site_code: site, quarter: '2026-Q2', voce, amount: amt });
  runAllocation(db, sara, 'IT-001', '2026-Q2');
  runAllocation(db, sara, 'IT-002', '2026-Q2');

  // Luglio – settembre 2026: Esempio A del documento
  const exA = receive('2026-07-07', 'IT-001', 'V09-FICBEN', 1000, 1.2, 'S3', pot9)[0];
  receive('2026-07-09', 'IT-001', 'V09-OLEEUR', 3000, 0.9, '', pot9, [['S1', 600], ['S2', 600], ['S10', 600], ['S11', 600], ['S12', 600]]);
  const lav2 = cutting('2026-07-15', 'IT-001', 'V09-LAVANG', 800, 'S4', pot9);
  // Rinvaso del ø5,5 in ø9 (generazione 1, -A) con due tipi di vaso? Qui tutto nero
  ops.repot(db, marco, {
    parents: [{ lot_id: fic55.id, qty: 1800, from_location_id: loc('IT-001', 'S2') }],
    children: [{ article_code: 'V09-FICBEN', qty: 1765, pot_material_id: pot9, location_id: loc('IT-001', 'S5') }],
    scrap_qty: 35, scrap_reason: 'qualita', date: '2026-07-22',
  });
  // Rinvaso parziale dell'olivo ø9 → ø14, due figli con vasi diversi (grigio e rosso)
  ops.repot(db, marco, {
    parents: [{ lot_id: ole1.id, qty: 500 }],
    children: [
      { article_code: 'V14-OLEEUR', qty: 340, pot_material_id: pot14g, location_id: loc('IT-001', 'S7') },
      { article_code: 'V14-OLEEUR', qty: 150, pot_material_id: pot14r, location_id: loc('IT-001', 'S7') },
    ],
    scrap_qty: 10, scrap_reason: 'qualita', date: '2026-08-04', notes: 'Rinvaso estivo, metà in vaso rosso su richiesta cliente',
  });
  move(rosCut.id, 'IT-001', 'S4', 'S11', 860, '2026-08-10');
  sell('2026-08-25', 'Flora Export GmbH', 'DDT 188', [['V09-LAVANG', [[lavCut.id, 600]]], ['V09-ROSOFF', [[rosCut.id, 300]]]]);
  sell('2026-09-12', 'Garden Center Verde', 'DDT 214', [['V09-FICBEN', [[exA.id, 350]]]]); // Esempio A: vendita 350
  scrap(boug.id, 18, 'malattia', '2026-09-03', marco);
  // Trasferimento tra sedi: parte della lavanda va in IT-002
  ops.transferLot(db, marco, { lot_id: lav2.id, qty: 300, to_location_id: loc('IT-002', 'T5'), date: '2026-09-18', notes: 'Spostate in terrazza per l\'indurimento' });
  ops.addReservation(db, giulia, exA.id, { customer: 'Vivaio Sole di Puglia', qty: 200, delivery_date: '2027-03-15' });
  ops.addForecast(db, giulia, exA.id, { qty: 400, period_from: '2027-03', period_to: '2027-05', customer_market: 'Mercato Germania' });

  // Q3 2026
  for (const [site, voce, amt] of [['IT-001', 'luce', 520], ['IT-001', 'acqua', 460], ['IT-001', 'manodopera', 3960], ['IT-002', 'luce', 190], ['IT-002', 'acqua', 260], ['IT-002', 'manodopera', 1520]] as const)
    addIndirectCost(db, sara, { site_code: site, quarter: '2026-Q3', voce, amount: amt });
  runAllocation(db, sara, 'IT-001', '2026-Q3');
  runAllocation(db, sara, 'IT-002', '2026-Q3');

  // Ottobre – dicembre 2026
  const children = all(db, 'SELECT * FROM lots WHERE derived_from = ? ORDER BY id', ole1.id);
  // Rinvaso totale del resto di ole1 → -C
  ops.repot(db, marco, {
    parents: [{ lot_id: ole1.id, qty: 300 }],
    children: [{ article_code: 'V14-OLEEUR', qty: 296, pot_material_id: pot14g, location_id: loc('IT-001', 'S7') }],
    scrap_qty: 4, scrap_reason: 'moria', date: '2026-10-06',
  });
  // Seconda generazione: -A (ø14) → -A1 (ø19)
  ops.repot(db, marco, {
    parents: [{ lot_id: children[0].id, qty: 120 }],
    children: [{ article_code: 'V19-OLEEUR', qty: 118, pot_material_id: pot19, location_id: loc('IT-001', 'S8') }],
    scrap_qty: 2, scrap_reason: 'qualita', date: '2026-10-20',
  });
  // Unione: -C (grigio) e il lotto di aprile ole2 (grigio), stesso articolo
  const oleC = one(db, 'SELECT * FROM lots WHERE derived_from = ? AND code LIKE ?', ole1.id, '%-C');
  ops.mergeLots(db, marco, { parents: [{ lot_id: oleC.id, qty: 96 }, { lot_id: ole2.id, qty: 40 }], location_id: loc('IT-001', 'S7'), date: '2026-11-03', notes: 'Rimanenze sullo stesso bancale' });
  move(cit1.id, 'IT-001', 'S6', 'S12', 100, '2026-10-12');
  const lauCode = lotId(lauCut.code);
  ops.repot(db, marco, {
    parents: [{ lot_id: lauCode, qty: 528 }],
    children: [{ article_code: 'V14-LAUNOB', qty: 520, pot_material_id: pot14g, location_id: loc('IT-001', 'S5') }],
    scrap_qty: 8, scrap_reason: 'moria', date: '2026-10-28',
  });
  const lavC20 = cutting('2026-10-05', 'IT-001', 'V09-LAVANG', 900, 'S9', pot9);
  void lavC20;
  receive('2026-11-10', 'IT-002', 'V14-FICELA', 360, 2.4, 'S1', pot14g);
  receive('2026-11-17', 'IT-001', 'V19-FICBEN-AL', 120, 8.5, 'S12', pot19);
  cutting('2026-11-24', 'IT-001', 'V09-MYRCOM', 650, 'S10', pot9);
  receive('2026-12-01', 'IT-001', 'V05V5-FICBEN', 3000, 0.4, '', pot55, [['S2', 600], ['S2', 600], ['S3', 600], ['S3', 600], ['S6', 600]]);
  sell('2026-10-30', 'Flora Export GmbH', 'DDT 266', [['V14-OLEEUR', [[children[1].id, 80]]]]);
  sell('2026-11-21', 'Il Giardino di Anna', 'DDT 301', [['V09-TRAJAS', [[traCut.id, 250]]], ['V09-HEDHEL', [[hedCut.id, 180]]]]);
  scrap(myrCut.id, 31, 'malattia', '2026-10-09', luca);
  scrap(fela.id, 25, 'qualita', '2026-11-05', luca);
  // Inventario di novembre: una differenza in S3
  ops.inventoryAdjust(db, marco, { lot_id: exA.id, location_id: loc('IT-001', 'S3'), counted: stockAt(db, exA.id, loc('IT-001', 'S3')) - 10, date: '2026-11-28' });
  // Blocco per malattia
  ops.blockLot(db, admin, boug.id, 'Sospetto attacco di cocciniglia: in attesa di verifica del tecnico');
  ops.addNote(db, marco, boug.id, 'Trattato con olio bianco il 2/12. Ricontrollare tra 10 giorni.');
  ops.addNote(db, luca, exA.id, 'Piante molto uniformi, ottime per il cliente tedesco.');
  ops.addReservation(db, giulia, children[1].id, { customer: 'Flora Export GmbH', qty: 50, delivery_date: '2027-02-10' });
  ops.addReservation(db, giulia, lotId(lavCut.code), { customer: 'Il Giardino di Anna', qty: 200, delivery_date: '2027-03-01' });
  ops.addForecast(db, giulia, lotId(lavCut.code), { qty: 500, period_from: '2027-03', period_to: '2027-04', customer_market: 'Italia – garden center' });

  // Q4 2026 in corso: costi inseriti, ripartizione da fare a fine trimestre
  for (const [site, voce, amt] of [['IT-001', 'luce', 380], ['IT-001', 'manodopera', 2640], ['IT-002', 'manodopera', 1020]] as const)
    addIndirectCost(db, sara, { site_code: site, quarter: '2026-Q4', voce, amount: amt });
  void hedCut; void giulia;
}

// Esecuzione da riga di comando: npm run seed (ricrea il database demo)
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/gestionale.db');
  if (process.argv.includes('--reset')) {
    for (const f of [file, file + '-wal', file + '-shm']) if (fs.existsSync(f)) fs.renameSync(f, f + '.bak');
    console.log('Database precedente salvato come .bak');
  }
  const db = openDb(file);
  seedBase(db);
  if (!process.argv.includes('--empty')) seedDemo(db);
  console.log('Database pronto:', file);
}
