// Magazzini materiali (§5.5)
import { DB, all, one, run, insert, tx } from '../db.js';
import { User, can, requirePerm, requireAdmin, fail } from '../domain/permissions.js';
import { round2 } from '../domain/costs.js';
import { checkDate, nowIso, lastPrice, materialStock, logChange } from './core.js';
import { warehouseConfig, normalizeMaterialFields } from '../domain/materialFields.js';

const parseAttrs = (m: any) => ({ ...m, attrs: JSON.parse(m.attrs || '{}') });

/**
 * FITO-1 (Fase 4): il magazzino dei prodotti fitosanitari vive nella sezione Fitosanitario.
 * Lì si gestisce con il permesso «fitosanitario» e ha giacenza vera per sede (scarico automatico a ogni trattamento).
 */
export const isPhytoWarehouse = (w: { section?: string | null } | null | undefined) => w?.section === 'fitosanitario';
const permFor = (w: { section?: string | null }) => (isPhytoWarehouse(w) ? 'fitosanitario' : 'materiali');
/** Giacenza contata per sede: magazzini a pezzo e prodotti fitosanitari */
export const tracksStock = (w: { mode: string; section?: string | null }) => w.mode === 'pezzo' || isPhytoWarehouse(w);
const warehouseOfMaterial = (db: DB, materialId: number) =>
  one(db, 'SELECT w.* FROM materials m JOIN material_warehouses w ON w.code = m.warehouse_code WHERE m.id = ?', materialId);

export const DEFAULT_WAREHOUSES = [
  { code: 'vasi', name: 'Vasi', mode: 'pezzo', sort: 1, is_pot: 1 },
  { code: 'ciotole', name: 'Ciotole', mode: 'pezzo', sort: 2, is_pot: 1 },
  { code: 'vassoi', name: 'Vassoi', mode: 'pezzo', sort: 3, is_pot: 0 },
  { code: 'etichette', name: 'Etichette', mode: 'pezzo', sort: 4, is_pot: 0 },
  { code: 'terriccio', name: 'Terriccio', mode: 'registro', sort: 5, is_pot: 0 },
  { code: 'concimi', name: 'Concimi', mode: 'registro', sort: 6, is_pot: 0 },
  { code: 'fitosanitari', name: 'Prodotti fitosanitari', mode: 'registro', sort: 7, is_pot: 0, section: 'fitosanitario' },
  { code: 'altro', name: 'Altro', mode: 'registro', sort: 8, is_pot: 0 },
];

export function listWarehouses(db: DB) {
  return all(db, 'SELECT * FROM material_warehouses ORDER BY sort, name').map((w) => ({
    ...w,
    materials: Number(one(db, 'SELECT COUNT(*) c FROM materials WHERE warehouse_code = ? AND archived = 0', w.code).c),
    spend_year: round2(
      Number(
        one(
          db,
          "SELECT COALESCE(SUM(p.total),0) s FROM material_purchases p JOIN materials m ON m.id = p.material_id WHERE m.warehouse_code = ? AND p.date >= date('now','-1 year')",
          w.code,
        ).s,
      ),
    ),
  }));
}

export function createWarehouse(db: DB, user: User, inp: { code: string; name: string; mode: string }) {
  requireAdmin(user);
  const code = (inp.code ?? '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (!code || !inp.name?.trim()) fail('Codice e nome obbligatori');
  if (!['pezzo', 'registro'].includes(inp.mode)) fail('Gestione: a pezzo o solo registro');
  if (one(db, 'SELECT 1 FROM material_warehouses WHERE code = ?', code)) fail('Magazzino già esistente');
  insert(db, 'material_warehouses', { code, name: inp.name.trim(), mode: inp.mode, sort: 50, is_pot: 0, system: 0 });
}

export function listMaterials(db: DB, warehouse?: string) {
  const sites = all(db, 'SELECT code FROM sites WHERE archived = 0 ORDER BY code');
  const rows = warehouse
    ? all(db, 'SELECT m.*, w.mode, w.is_pot, w.section, w.name warehouse_name FROM materials m JOIN material_warehouses w ON w.code = m.warehouse_code WHERE m.warehouse_code = ? ORDER BY m.archived, m.diameter, m.description', warehouse)
    : all(db, 'SELECT m.*, w.mode, w.is_pot, w.section, w.name warehouse_name FROM materials m JOIN material_warehouses w ON w.code = m.warehouse_code ORDER BY w.sort, m.diameter, m.description');
  return rows.map(parseAttrs).map((m) => ({
    ...m,
    last_price: round2(lastPrice(db, m.id) * 1000) / 1000,
    stock: Object.fromEntries(sites.map((s) => [s.code, materialStock(db, m.id, s.code)])),
    undistributed: undistributed(db, m.id),
    last_purchase: one(db, 'SELECT date FROM material_purchases WHERE material_id = ? ORDER BY date DESC LIMIT 1', m.id)?.date ?? null,
  }));
}

/** Pezzi acquistati e non ancora distribuiti alle sedi */
function undistributed(db: DB, materialId: number): number {
  const bought = Number(one(db, 'SELECT COALESCE(SUM(qty),0) s FROM material_purchases WHERE material_id = ? AND site_code IS NULL', materialId).s);
  const dist = Number(
    one(db, "SELECT COALESCE(SUM(mm.qty),0) s FROM material_movements mm JOIN material_purchases p ON p.id = mm.purchase_id WHERE mm.material_id = ? AND mm.causale = 'distribuzione' AND p.site_code IS NULL", materialId).s,
  );
  return bought - dist;
}

const withNoAi = (attrs: Record<string, any>, warehouse: string, noAi: boolean) => {
  if (warehouse !== 'fitosanitari') return attrs;
  const { no_active_ingredient: _x, ...rest } = attrs;
  return noAi ? { ...rest, no_active_ingredient: 1 } : rest;
};

export function saveMaterial(db: DB, user: User, inp: any) {
  const w = one(db, 'SELECT * FROM material_warehouses WHERE code = ?', inp.warehouse_code);
  if (!w) requirePerm(user, 'materiali');
  if (!w) fail('Magazzino inesistente');
  // I concimi si creano e correggono anche dal quaderno di campagna
  if (!(w.code === 'concimi' && can(user, 'fitosanitario'))) requirePerm(user, permFor(w));
  if (!inp.description?.trim()) fail('Nome del materiale obbligatorio');
  // MAT-1: i campi dipendono dal magazzino (configurazione unica in domain/materialFields)
  const cfg = warehouseConfig(w);
  const norm = normalizeMaterialFields(cfg, inp);
  if ('error' in norm) return fail(norm.error!);
  // QA-R3: un prodotto fitosanitario ha il principio attivo, salvo la casella «senza principio attivo» (corroboranti, bagnanti)
  let noAi = false;
  if (w.code === 'fitosanitari') {
    const prev = inp.id ? JSON.parse(one(db, 'SELECT attrs FROM materials WHERE id = ?', inp.id)?.attrs || '{}') : {};
    noAi = !!(inp.no_active_ingredient ?? inp.attrs?.no_active_ingredient ?? prev.no_active_ingredient);
    if (!norm.attrs.active_ingredient && !noAi) fail('Scrivi il principio attivo, oppure spunta «senza principio attivo» (corroboranti, bagnanti)');
    if (noAi && norm.attrs.active_ingredient) noAi = false;
  }
  if (inp.id) {
    const before = one(db, 'SELECT * FROM materials WHERE id = ?', inp.id);
    if (!before) fail('Materiale non trovato', 404);
    if (before.warehouse_code !== w.code) fail('Un materiale non cambia magazzino: creane uno nuovo');
    // D4: l'unità di misura si fissa alla creazione
    if (inp.unit != null && String(inp.unit).trim() !== '' && String(inp.unit).trim() !== before.unit)
      fail(`L'unità di misura (${before.unit}) si sceglie alla creazione e non si cambia: per una confezione diversa crea un altro materiale`);
    // Gli attributi non previsti dal magazzino (dati vecchi) restano com'erano
    const kept = Object.fromEntries(Object.entries(JSON.parse(before.attrs || '{}')).filter(([k]) => !cfg.fields.some((f) => f.key === k)));
    const row: Record<string, any> = {
      description: inp.description.trim(), diameter: before.diameter, color: before.color, ...norm.columns,
      attrs: JSON.stringify(withNoAi({ ...kept, ...norm.attrs }, w.code, noAi)),
      notes: inp.notes?.trim() || null, archived: inp.archived ? 1 : 0,
    };
    tx(db, () => {
      run(db, `UPDATE materials SET ${Object.keys(row).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...Object.values(row), inp.id);
      for (const k of ['description', 'diameter', 'color', 'attrs', 'archived'])
        if (String(before[k] ?? '') !== String(row[k] ?? '')) logChange(db, user, 'materials', inp.id, k, before[k], row[k]);
    });
    return inp.id;
  }
  return insert(db, 'materials', {
    warehouse_code: w.code, description: inp.description.trim(), diameter: null, color: null, ...norm.columns,
    attrs: JSON.stringify(withNoAi(norm.attrs, w.code, noAi)), unit: (cfg.unit && inp.unit?.trim()) || (w.mode === 'pezzo' ? 'pz' : 'unità'),
    notes: inp.notes?.trim() || null, created_at: nowIso(),
  });
}

/** Acquisto di materiale (registro acquisti). Per i materiali a pezzo con sede indicata la giacenza sale subito. */
export function addPurchase(
  db: DB,
  user: User,
  inp: { date: string; supplier?: string; material_id: number; qty?: number; unit?: string; pallets?: number; pcs_per_pallet?: number; unit_price?: number; total?: number; document?: string; site_code?: string | null },
) {
  const m = one(db, 'SELECT m.*, w.mode, w.section FROM materials m JOIN material_warehouses w ON w.code = m.warehouse_code WHERE m.id = ?', inp.material_id);
  requirePerm(user, m ? permFor(m) : 'materiali');
  const date = checkDate(inp.date);
  if (!m) fail('Materiale non trovato');
  let qty = Number(inp.qty);
  const pallets = inp.pallets ? Number(inp.pallets) : null;
  const ppp = inp.pcs_per_pallet ? Number(inp.pcs_per_pallet) : null;
  if (pallets && ppp) qty = pallets * ppp;
  if (!(qty > 0)) fail('Quantità non valida');
  let unitPrice = inp.unit_price != null && (inp.unit_price as any) !== '' ? Number(inp.unit_price) : null;
  let total = inp.total != null && (inp.total as any) !== '' ? Number(inp.total) : null;
  if (unitPrice == null && total == null) fail('Indicare il prezzo unitario o il totale');
  if (total == null) total = round2(qty * (unitPrice as number));
  if (unitPrice == null) unitPrice = total / qty;
  if (total < 0 || unitPrice < 0) fail('Prezzo non valido');
  const site = inp.site_code || null;
  if (site && !one(db, 'SELECT 1 FROM sites WHERE code = ?', site)) fail('Sede inesistente');
  if (!site && isPhytoWarehouse(m)) fail('Indica la sede in cui arriva il prodotto: la giacenza si conta per sede');
  return tx(db, () => {
    const id = insert(db, 'material_purchases', {
      date, supplier: inp.supplier?.trim() || null, material_id: m.id, qty, unit: m.unit /* D4: sempre l'unità del materiale */, pallets, pcs_per_pallet: ppp,
      unit_price: unitPrice, total, document: inp.document?.trim() || null, site_code: site, created_by: user.id, created_at: nowIso(),
    });
    if (tracksStock(m) && site)
      insert(db, 'material_movements', { material_id: m.id, site_code: site, qty, causale: 'acquisto', purchase_id: id, date, user_id: user.id });
    return id;
  });
}

/** "Distribuisci alle sedi": bancali di un acquisto assegnati a IT-001 / IT-002 */
export function distributePurchase(db: DB, user: User, purchaseId: number, inp: { date?: string; allocations: { site_code: string; pallets?: number; qty?: number }[] }) {
  const p0 = one(db, 'SELECT material_id FROM material_purchases WHERE id = ?', purchaseId);
  requirePerm(user, p0 ? permFor(warehouseOfMaterial(db, p0.material_id) ?? {}) : 'materiali');
  return tx(db, () => {
    const p = one(db, 'SELECT * FROM material_purchases WHERE id = ?', purchaseId);
    if (!p) fail('Acquisto non trovato', 404);
    if (p.site_code) fail('Questo acquisto è già assegnato a una sede');
    const already = Number(one(db, "SELECT COALESCE(SUM(qty),0) s FROM material_movements WHERE purchase_id = ? AND causale = 'distribuzione'", p.id).s);
    let total = 0;
    const rows = inp.allocations
      .map((a) => {
        const q = a.pallets && p.pcs_per_pallet ? Number(a.pallets) * p.pcs_per_pallet : Number(a.qty ?? 0);
        if (q < 0 || !Number.isFinite(q)) fail('Quantità non valida');
        total += q;
        return { site: a.site_code, q };
      })
      .filter((r) => r.q > 0);
    if (!rows.length) fail('Indicare almeno una sede');
    if (already + total > p.qty) fail(`Si possono distribuire al massimo ${(p.qty - already).toLocaleString('it-IT', { useGrouping: 'always' } as any)} pz di questo acquisto`);
    const date = inp.date ? checkDate(inp.date) : new Date().toISOString().slice(0, 10);
    for (const r of rows) {
      if (!one(db, 'SELECT 1 FROM sites WHERE code = ?', r.site)) fail('Sede inesistente');
      insert(db, 'material_movements', { material_id: p.material_id, site_code: r.site, qty: r.q, causale: 'distribuzione', purchase_id: p.id, date, user_id: user.id });
    }
  });
}

export function adjustMaterial(db: DB, user: User, materialId: number, inp: { site_code: string; counted: number; date?: string; notes?: string }) {
  const w = warehouseOfMaterial(db, materialId);
  requirePerm(user, w ? permFor(w) : 'materiali');
  if (!w) fail('Materiale non trovato', 404);
  if (!tracksStock(w)) fail('Questo materiale è solo a registro: non ha una giacenza da correggere');
  if (!one(db, 'SELECT 1 FROM sites WHERE code = ?', inp.site_code)) fail('Sede inesistente');
  const counted = Number(inp.counted);
  if (!Number.isFinite(counted) || counted < 0) fail('Quantità contata non valida');
  const current = materialStock(db, materialId, inp.site_code);
  const diff = round2(counted - current);
  if (diff === 0) return { diff };
  insert(db, 'material_movements', {
    material_id: materialId, site_code: inp.site_code, qty: diff, causale: 'rettifica', date: inp.date ? checkDate(inp.date) : new Date().toISOString().slice(0, 10),
    user_id: user.id, notes: inp.notes || null,
  });
  return { diff };
}

/** Scheda materiale: storico acquisti, frequenza di riacquisto, spesa per mese e anno, andamento prezzo */
export function materialDetail(db: DB, id: number) {
  const m = one(db, 'SELECT m.*, w.mode, w.is_pot, w.section, w.name warehouse_name FROM materials m JOIN material_warehouses w ON w.code = m.warehouse_code WHERE m.id = ?', id);
  if (!m) fail('Materiale non trovato', 404);
  const purchases = all(db, 'SELECT * FROM material_purchases WHERE material_id = ? ORDER BY date DESC, id DESC', id).map((p) => ({
    ...p,
    distributed: Number(one(db, "SELECT COALESCE(SUM(qty),0) s FROM material_movements WHERE purchase_id = ? AND causale = 'distribuzione'", p.id).s),
  }));
  const dates = [...new Set(purchases.map((p) => p.date))].sort();
  let avgDays: number | null = null;
  if (dates.length > 1) {
    const span = (Date.parse(dates[dates.length - 1]) - Date.parse(dates[0])) / 86400000;
    avgDays = Math.round(span / (dates.length - 1));
  }
  const byMonth = all(db, "SELECT substr(date,1,7) period, SUM(qty) qty, SUM(total) spend FROM material_purchases WHERE material_id = ? GROUP BY period ORDER BY period", id);
  const byYear = all(db, "SELECT substr(date,1,4) period, SUM(qty) qty, SUM(total) spend FROM material_purchases WHERE material_id = ? GROUP BY period ORDER BY period", id);
  const priceTrend = purchases
    .slice()
    .reverse()
    .map((p) => ({ date: p.date, unit_price: p.unit_price ?? p.total / p.qty }));
  const sites = all(db, 'SELECT code FROM sites WHERE archived = 0 ORDER BY code');
  const movements = all(
    db,
    'SELECT mm.*, l.code lot_code, u.full_name user_name FROM material_movements mm LEFT JOIN lots l ON l.id = mm.lot_id LEFT JOIN users u ON u.id = mm.user_id WHERE mm.material_id = ? ORDER BY mm.date DESC, mm.id DESC LIMIT 200',
    id,
  );
  return {
    ...parseAttrs(m),
    last_price: lastPrice(db, id),
    stock: Object.fromEntries(sites.map((s) => [s.code, materialStock(db, id, s.code)])),
    undistributed: undistributed(db, id),
    purchases, avg_repurchase_days: avgDays, by_month: byMonth, by_year: byYear, price_trend: priceTrend, movements,
  };
}

export function listPotMaterials(db: DB) {
  return all(
    db,
    "SELECT m.id, m.description, m.diameter, m.color, m.warehouse_code FROM materials m JOIN material_warehouses w ON w.code = m.warehouse_code WHERE w.is_pot = 1 AND m.archived = 0 ORDER BY m.warehouse_code DESC, m.diameter, m.color",
  ).map((m) => ({ ...m, last_price: lastPrice(db, m.id) }));
}
