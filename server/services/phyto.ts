// Quaderno di campagna: trattamenti fitosanitari (Fase 4 §6.1). Negli identificativi interni resta «phyto»/«fitosanitario».
// - Un trattamento vale per l'intero lotto (D2): per trattarne una parte prima si divide il lotto.
// - I prodotti sono i materiali del magazzino «fitosanitari» (sezione 'fitosanitario'): giacenza vera per sede,
//   ogni trattamento la scarica con un movimento materiali; lo storno la ripristina con il movimento opposto.
// - I trattamenti NON entrano nel costo del lotto e i lotti figli NON li ereditano (si leggono risalendo la genealogia).
// - Dati del registro europeo (n. registrazione, ora, superficie, fase BBCH, codice EPPO): facoltativi, ma ogni trattamento
//   dice quali mancano (`missing`) e si possono completare dopo: ogni modifica resta in change_log.
import { DB, all, one, run, insert, tx } from '../db.js';
import { User, requirePerm, fail } from '../domain/permissions.js';
import { round2 } from '../domain/costs.js';
import { shortLotCode, naturalCompare } from '../domain/codes.js';
import { TREATED_UNITS, TIME_RE, catalogState, doseRate, missingRegisterData, normRegistration } from '../domain/phytoRegister.js';
import { logChange, checkDate, nowIso, today, createOp, stockOf, stockByLocation, lotStatus, materialStock, lastPrice } from './core.js';

export const PHYTO_WAREHOUSE = 'fitosanitari';
export const PHYTO_SECTION = 'fitosanitario';
export { TREATED_UNITS };

const num = (v: any) => (v == null || v === '' ? null : Number(String(v).replace(',', '.')));
const text = (v: any) => (v == null ? '' : String(v).trim());

function areaOf(db: DB, locationId: number) {
  const l = one(db, 'SELECT id, parent_id, site_code, code FROM locations WHERE id = ?', locationId);
  if (!l) return null;
  return l.parent_id ? one(db, 'SELECT id, parent_id, site_code, code FROM locations WHERE id = ?', l.parent_id) : l;
}

/** Aree (serre/terrazze) in cui si trova oggi un lotto */
function lotAreas(db: DB, lotId: number) {
  const ids = new Map<number, any>();
  for (const p of stockByLocation(db, lotId)) {
    if (p.qty <= 0) continue;
    const a = areaOf(db, p.location_id);
    if (a) ids.set(a.id, a);
  }
  return [...ids.values()];
}

function phytoProduct(db: DB, materialId: number) {
  const m = one(db, 'SELECT m.*, w.section FROM materials m JOIN material_warehouses w ON w.code = m.warehouse_code WHERE m.id = ?', materialId);
  if (!m || m.section !== PHYTO_SECTION) fail('Prodotto fitosanitario non trovato');
  return m;
}

/** Dati e stato di un prodotto nel catalogo del Ministero, cercato per numero di registrazione. null se non c'è. */
export function catalogInfo(db: DB, registrationNo: unknown, at = today()) {
  const reg = normRegistration(registrationNo);
  const c = reg && one(db, 'SELECT * FROM phyto_catalog WHERE registration_no = ?', reg);
  return c ? { registration_no: c.registration_no, name: c.name, expires_on: c.expires_on, revoked_on: c.revoked_on, state: catalogState(c as any, at, today()) } : null;
}

// ------------------------------------------------------------------ Lotti trattabili

/** Lotti aperti (anche bloccati: un lotto fermo per malattia si deve poter trattare) con le serre in cui si trovano */
export function treatableLots(db: DB, user: User) {
  requirePerm(user, 'fitosanitario');
  const lots = all(
    db,
    `SELECT l.id, l.code, l.article_code, l.site_code, l.blocked, l.closed, l.cancelled, a.description article_desc, v.name_it variety_name
       FROM lots l JOIN articles a ON a.code = l.article_code JOIN varieties v ON v.code = a.variety_code
      WHERE l.closed = 0 AND l.cancelled = 0`,
  );
  return lots
    .map((l) => ({
      id: l.id, code: l.code, short_code: shortLotCode(l.code), article_code: l.article_code, article_desc: l.article_desc, variety_name: l.variety_name,
      site_code: l.site_code, status: lotStatus(l), stock: stockOf(db, l.id),
      areas: lotAreas(db, l.id).map((a) => ({ id: a.id, code: a.code })),
    }))
    .filter((l) => l.stock > 0)
    .sort((a, b) => naturalCompare(b.code, a.code));
}

// ------------------------------------------------------------------ Prodotti

export function listProducts(db: DB, user: User) {
  requirePerm(user, 'fitosanitario');
  const sites = all(db, 'SELECT code FROM sites WHERE archived = 0 ORDER BY code');
  return all(db, 'SELECT * FROM materials WHERE warehouse_code = ? ORDER BY archived, description', PHYTO_WAREHOUSE).map((m) => ({
    ...m,
    attrs: JSON.parse(m.attrs || '{}'),
    catalog: catalogInfo(db, JSON.parse(m.attrs || '{}').registration_no),
    stock: Object.fromEntries(sites.map((s) => [s.code, round2(materialStock(db, m.id, s.code))])),
    last_price: lastPrice(db, m.id),
    last_purchase: one(db, 'SELECT date FROM material_purchases WHERE material_id = ? ORDER BY date DESC LIMIT 1', m.id)?.date ?? null,
    used_12m: round2(-Number(one(db, "SELECT COALESCE(SUM(qty),0) s FROM material_movements WHERE material_id = ? AND causale IN ('trattamento','storno_trattamento') AND date >= date('now','-12 months')", m.id).s)),
    treatments: Number(one(db, 'SELECT COUNT(*) c FROM phyto_treatment_products tp JOIN phyto_treatments t ON t.id = tp.treatment_id JOIN operations o ON o.id = t.op_id WHERE tp.material_id = ? AND o.reversed_by IS NULL', m.id).c),
  }));
}

// ------------------------------------------------------------------ Ricette

type ItemIn = { material_id: number; dose?: string; qty?: number | string | null };

function normItems(db: DB, items: ItemIn[] | undefined, qtyRequired: boolean) {
  const rows = (items ?? []).filter((i) => i && i.material_id);
  if (!rows.length) fail('Indica almeno un prodotto');
  const seen = new Set<number>();
  return rows.map((i) => {
    const m = phytoProduct(db, Number(i.material_id));
    if (seen.has(m.id)) fail(`Il prodotto «${m.description}» è indicato due volte`);
    seen.add(m.id);
    const q = num(i.qty);
    if (q == null && qtyRequired) fail(`Scrivi la quantità usata di «${m.description}» (in ${m.unit})`);
    if (q != null && !(Number.isFinite(q) && q > 0)) fail(`Quantità di «${m.description}»: scrivi un numero maggiore di zero`);
    return { material_id: m.id, description: m.description, unit: m.unit, archived: m.archived, registration_no: JSON.parse(m.attrs || '{}').registration_no, dose: text(i.dose) || null, qty: q };
  });
}

export function listRecipes(db: DB, user: User) {
  requirePerm(user, 'fitosanitario');
  return all(db, 'SELECT r.*, u.full_name user_name FROM phyto_recipes r LEFT JOIN users u ON u.id = r.created_by ORDER BY r.archived, r.name').map((r) => ({
    ...r,
    items: all(db, 'SELECT i.*, m.description, m.unit FROM phyto_recipe_items i JOIN materials m ON m.id = i.material_id WHERE i.recipe_id = ? ORDER BY i.id', r.id),
    used: Number(one(db, 'SELECT COUNT(*) c FROM phyto_treatments t JOIN operations o ON o.id = t.op_id WHERE t.recipe_id = ? AND o.reversed_by IS NULL', r.id).c),
    last_used: one(db, 'SELECT MAX(t.date) d FROM phyto_treatments t JOIN operations o ON o.id = t.op_id WHERE t.recipe_id = ? AND o.reversed_by IS NULL', r.id)?.d ?? null,
  }));
}

/** Una ricetta è un modello: si può modificare o archiviare, i trattamenti già registrati restano come erano */
export function saveRecipe(db: DB, user: User, inp: { id?: number; name: string; target?: string; notes?: string; archived?: boolean; items: ItemIn[] }) {
  requirePerm(user, 'fitosanitario');
  const name = text(inp.name);
  if (!name) fail('Dai un nome alla ricetta');
  return tx(db, () => {
    const items = normItems(db, inp.items, false);
    const dup = one(db, 'SELECT id FROM phyto_recipes WHERE lower(name) = lower(?) AND id <> ?', name, inp.id ?? 0);
    if (dup) fail('Esiste già una ricetta con questo nome');
    let id = inp.id ? Number(inp.id) : 0;
    if (id) {
      if (!one(db, 'SELECT 1 FROM phyto_recipes WHERE id = ?', id)) fail('Ricetta non trovata', 404);
      run(db, 'UPDATE phyto_recipes SET name = ?, target = ?, notes = ?, archived = ? WHERE id = ?', name, text(inp.target) || null, text(inp.notes) || null, inp.archived ? 1 : 0, id);
      run(db, 'DELETE FROM phyto_recipe_items WHERE recipe_id = ?', id); // righe del modello, non movimenti
    } else {
      id = insert(db, 'phyto_recipes', { name, target: text(inp.target) || null, notes: text(inp.notes) || null, archived: 0, created_by: user.id, created_at: nowIso() });
    }
    for (const i of items) insert(db, 'phyto_recipe_items', { recipe_id: id, material_id: i.material_id, dose: i.dose, qty: i.qty });
    return id;
  });
}

// ------------------------------------------------------------------ Trattamenti

export interface TreatmentIn {
  date: string;
  lot_ids: number[];
  products: ItemIn[];
  target: string;
  operator?: string;
  notes?: string;
  recipe_id?: number | null;
  preharvest_days?: number | string | null;
  treated_amount?: number | string | null;
  treated_unit?: string | null;
  start_time?: string | null;
  growth_stage?: string | null;
  plan_id?: number | null;
}

type RegisterIn = Pick<TreatmentIn, 'preharvest_days' | 'treated_amount' | 'treated_unit' | 'start_time' | 'growth_stage'>;

/** Controlla i dati del registro (tutti facoltativi) */
function registerData(inp: RegisterIn) {
  const preharvest = num(inp.preharvest_days);
  if (preharvest != null && !(Number.isInteger(preharvest) && preharvest >= 0)) fail('Tempo di carenza: scrivi un numero intero di giorni (0 o più)');
  const treated = num(inp.treated_amount);
  if (treated != null && !(Number.isFinite(treated) && treated > 0)) fail('Superficie o volume trattato: scrivi un numero maggiore di zero');
  const unit = treated != null ? text(inp.treated_unit) || 'm²' : null;
  if (unit && !(TREATED_UNITS as readonly string[]).includes(unit)) fail('Unità della superficie o del volume non valida');
  const time = text(inp.start_time) || null;
  if (time && !TIME_RE.test(time)) fail('Ora di inizio: scrivi ore e minuti, es. 07:30');
  const stage = text(inp.growth_stage) || null;
  if (stage && !/^\d{1,2}$/.test(stage)) fail('Fase di sviluppo BBCH: un numero da 0 a 99');
  return { preharvest_days: preharvest, treated_amount: treated, treated_unit: unit, start_time: time, growth_stage: stage };
}

/** Registra un trattamento eseguito: scarica in automatico i prodotti dalla sede dei lotti. Nessun costo sul lotto. */
export function registerTreatment(db: DB, user: User, inp: TreatmentIn) {
  requirePerm(user, 'fitosanitario');
  const date = checkDate(inp.date, 'Data del trattamento');
  if (date > today()) fail('La data è nel futuro: per un trattamento da fare usa «Programmazione»');
  const target = text(inp.target);
  if (!target) fail('Scrivi l\'avversità o il motivo del trattamento');
  const ids = [...new Set((inp.lot_ids ?? []).map(Number).filter(Boolean))];
  if (!ids.length) fail('Scegli almeno un lotto');
  const reg = registerData(inp);

  return tx(db, () => {
    const lots = ids.map((id) => {
      const l = one(db, 'SELECT * FROM lots WHERE id = ?', id);
      if (!l) fail('Lotto non trovato', 404);
      if (l.cancelled) fail(`Il lotto ${l.code} è annullato`);
      const pcs = stockOf(db, l.id);
      if (l.closed || pcs <= 0) fail(`Il lotto ${l.code} è chiuso: si trattano solo i lotti aperti`);
      return { ...l, pcs };
    });
    const site = lots[0].site_code;
    if (lots.some((l) => l.site_code !== site)) fail('I lotti di un trattamento devono essere nella stessa sede: il prodotto esce dal magazzino di quella sede. Registra un trattamento per sede.');
    const products = normItems(db, inp.products, true);
    for (const p of products) if (p.archived) fail(`Il prodotto «${p.description}» è archiviato`);
    let recipeId: number | null = null;
    if (inp.recipe_id) {
      if (!one(db, 'SELECT 1 FROM phyto_recipes WHERE id = ?', inp.recipe_id)) fail('Ricetta non trovata');
      recipeId = Number(inp.recipe_id);
    }
    let plan: any = null;
    if (inp.plan_id) {
      plan = one(db, 'SELECT * FROM phyto_plans WHERE id = ?', inp.plan_id);
      if (!plan) fail('Trattamento programmato non trovato', 404);
      if (plan.status !== 'programmato') fail('Questo trattamento programmato è già stato eseguito o annullato');
    }
    const opId = createOp(db, user, { type: 'trattamento', date, operator: text(inp.operator) || user.full_name, notes: target });
    const id = insert(db, 'phyto_treatments', {
      op_id: opId, date, site_code: site, target, recipe_id: recipeId, plan_id: plan?.id ?? null,
      ...reg, notes: text(inp.notes) || null,
      created_by: user.id, created_at: nowIso(),
    });
    const areas = new Map<number, string>();
    for (const l of lots) {
      const la = lotAreas(db, l.id);
      la.forEach((a) => areas.set(a.id, a.code));
      insert(db, 'phyto_treatment_lots', { treatment_id: id, lot_id: l.id, pcs: l.pcs, areas: la.map((a) => a.code).join(', ') || null });
    }
    for (const [aid] of areas) insert(db, 'phyto_treatment_areas', { treatment_id: id, location_id: aid });
    const warnings: string[] = [];
    for (const p of products) {
      insert(db, 'phyto_treatment_products', { treatment_id: id, material_id: p.material_id, dose: p.dose, qty: p.qty });
      // Scarico automatico dalla sede dei lotti (come i vasi nel rinvaso)
      insert(db, 'material_movements', { material_id: p.material_id, site_code: site, qty: -(p.qty as number), causale: 'trattamento', op_id: opId, date, user_id: user.id, notes: target });
      const left = round2(materialStock(db, p.material_id, site));
      if (left < 0) warnings.push(`«${p.description}» a ${site} è sotto zero (${String(left).replace('.', ',')} ${p.unit}): registra l'acquisto mancante o correggi la giacenza.`);
      // Non si blocca: dopo una revoca può esserci un periodo per finire le scorte
      const cat = catalogInfo(db, p.registration_no, date);
      if (cat && cat.state !== 'ammesso') warnings.push(`«${p.description}» (reg. ${cat.registration_no}) risulta ${cat.state} nell'elenco del Ministero: controlla se puoi ancora usarlo.`);
    }
    if (plan) run(db, "UPDATE phyto_plans SET status = 'eseguito', treatment_id = ? WHERE id = ?", id, plan.id);
    return { id, op_id: opId, warnings };
  });
}

/** Storno: il trattamento resta nello storico come annullato, i prodotti tornano in giacenza con movimenti opposti */
export function reverseTreatment(db: DB, user: User, treatmentId: number, reason: string) {
  requirePerm(user, 'fitosanitario');
  if (!text(reason)) fail('Scrivi il motivo dello storno');
  return tx(db, () => {
    const t = one(db, 'SELECT t.*, o.reversed_by FROM phyto_treatments t JOIN operations o ON o.id = t.op_id WHERE t.id = ?', treatmentId);
    if (!t) fail('Trattamento non trovato', 404);
    if (t.reversed_by) fail('Trattamento già stornato');
    const date = today();
    const rev = createOp(db, user, { type: 'storno', date, notes: text(reason), reversal_of: t.op_id });
    for (const mm of all(db, 'SELECT * FROM material_movements WHERE op_id = ?', t.op_id))
      insert(db, 'material_movements', { material_id: mm.material_id, site_code: mm.site_code, qty: -mm.qty, causale: 'storno_trattamento', op_id: rev, date, user_id: user.id, notes: text(reason) });
    run(db, 'UPDATE operations SET reversed_by = ? WHERE id = ?', rev, t.op_id);
    // Se veniva da un trattamento programmato, quello torna da fare
    run(db, "UPDATE phyto_plans SET status = 'programmato', treatment_id = NULL WHERE treatment_id = ?", t.id);
    return { op_id: rev };
  });
}

/**
 * Completa o corregge i soli dati del registro di un trattamento già registrato (superficie, ora, fase, carenza).
 * Lotti, prodotti e quantità non si toccano: per quelli c'è lo storno. Ogni modifica resta in change_log.
 */
export function completeTreatment(db: DB, user: User, id: number, inp: RegisterIn) {
  requirePerm(user, 'fitosanitario');
  const reg: Record<string, any> = registerData(inp);
  return tx(db, () => {
    const t = one(db, 'SELECT t.*, o.reversed_by FROM phyto_treatments t JOIN operations o ON o.id = t.op_id WHERE t.id = ?', id);
    if (!t) fail('Trattamento non trovato', 404);
    if (t.reversed_by) fail('Il trattamento è stornato: i suoi dati non si cambiano più');
    for (const k of Object.keys(reg)) {
      if (String(t[k] ?? '') === String(reg[k] ?? '')) continue;
      run(db, `UPDATE phyto_treatments SET ${k} = ? WHERE id = ?`, reg[k], id);
      logChange(db, user, 'phyto_treatments', id, k, t[k], reg[k], 'Dati del registro');
    }
    return { id };
  });
}

const TREATMENT_SELECT = `SELECT t.*, o.operator, o.reversed_by, o.recorded_at, u.full_name user_name, r.name recipe_name,
    ro.date reversed_date, ro.notes reversed_reason, ru.full_name reversed_user
  FROM phyto_treatments t JOIN operations o ON o.id = t.op_id LEFT JOIN users u ON u.id = t.created_by
  LEFT JOIN phyto_recipes r ON r.id = t.recipe_id
  LEFT JOIN operations ro ON ro.id = o.reversed_by LEFT JOIN users ru ON ru.id = ro.user_id`;

function decorate(db: DB, t: any) {
  const lots: any[] = all(
    db,
    `SELECT tl.lot_id, tl.pcs, tl.areas, l.code, l.article_code, v.botanical_name, v.eppo_code
       FROM phyto_treatment_lots tl JOIN lots l ON l.id = tl.lot_id JOIN articles a ON a.code = l.article_code JOIN varieties v ON v.code = a.variety_code
      WHERE tl.treatment_id = ? ORDER BY l.code`,
    t.id,
  ).map((l) => ({ ...l, short_code: shortLotCode(l.code) }));
  const products: any[] = all(db, 'SELECT tp.*, m.description, m.unit, m.attrs FROM phyto_treatment_products tp JOIN materials m ON m.id = tp.material_id WHERE tp.treatment_id = ? ORDER BY tp.id', t.id)
    .map(({ attrs, ...p }) => {
      const a = JSON.parse(attrs || '{}');
      return { ...p, registration_no: a.registration_no ?? null, active_ingredient: a.active_ingredient ?? null, rate: doseRate(p.qty, p.unit, t.treated_amount, t.treated_unit) };
    });
  return {
    ...t,
    status: t.reversed_by ? 'stornato' : 'eseguito',
    lots,
    products,
    areas: all(db, 'SELECT l.id, l.code FROM phyto_treatment_areas ta JOIN locations l ON l.id = ta.location_id WHERE ta.treatment_id = ? ORDER BY l.code', t.id),
    missing: t.reversed_by ? [] : missingRegisterData({ treated_amount: t.treated_amount, treated_unit: t.treated_unit, products, lots }),
  };
}

type TreatmentFilter = { lot?: string; material_id?: string | number; location_id?: string | number; from?: string; to?: string; site?: string; limit?: number };

/** Cronologia con filtri: lotto (anche ultime cifre), prodotto, serra, periodo, sede */
export function listTreatments(db: DB, user: User, f: TreatmentFilter) {
  requirePerm(user, 'fitosanitario');
  const where: string[] = [];
  const p: any[] = [];
  if (f.from) (where.push('t.date >= ?'), p.push(f.from));
  if (f.to) (where.push('t.date <= ?'), p.push(f.to));
  if (f.site) (where.push('t.site_code = ?'), p.push(f.site));
  if (f.material_id) (where.push('EXISTS (SELECT 1 FROM phyto_treatment_products x WHERE x.treatment_id = t.id AND x.material_id = ?)'), p.push(Number(f.material_id)));
  if (f.location_id) (where.push('EXISTS (SELECT 1 FROM phyto_treatment_areas x WHERE x.treatment_id = t.id AND x.location_id = ?)'), p.push(Number(f.location_id)));
  if (f.lot?.trim()) (where.push('EXISTS (SELECT 1 FROM phyto_treatment_lots x JOIN lots l ON l.id = x.lot_id WHERE x.treatment_id = t.id AND upper(l.code) LIKE ?)'), p.push(`%${f.lot.trim().toUpperCase()}%`));
  const rows = all(db, `${TREATMENT_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY t.date DESC, t.id DESC LIMIT ?`, ...p, Math.min(Number(f.limit) || 300, 2000));
  return rows.map((t) => decorate(db, t));
}

/** Tutti i trattamenti di una sede in un periodo, dal più vecchio: per l'export, quindi senza limite di righe */
export function treatmentsForRegister(db: DB, f: { from: string; to: string; site?: string | null; reversed?: boolean }) {
  return all(
    db,
    `${TREATMENT_SELECT} WHERE t.date >= ? AND t.date <= ? ${f.site ? 'AND t.site_code = ?' : ''} ${f.reversed ? '' : 'AND o.reversed_by IS NULL'} ORDER BY t.date, t.start_time, t.id`,
    f.from, f.to, ...(f.site ? [f.site] : []),
  ).map((t) => decorate(db, t));
}

/**
 * Trattamenti di un lotto (scheda lotto). Visibili a chiunque veda il lotto, in sola lettura:
 * chi vende deve sapere se un lotto è stato trattato da poco (tempo di carenza).
 * I figli non ereditano: i trattamenti dei lotti di origine si leggono risalendo la genealogia.
 */
export function lotTreatments(db: DB, lotId: number) {
  if (!one(db, 'SELECT 1 FROM lots WHERE id = ?', lotId)) fail('Lotto non trovato', 404);
  const forLot = (id: number) => all(db, `${TREATMENT_SELECT} WHERE t.id IN (SELECT treatment_id FROM phyto_treatment_lots WHERE lot_id = ?) ORDER BY t.date DESC, t.id DESC`, id).map((t) => decorate(db, t));
  const own = forLot(lotId);
  // Antenati in ordine di vicinanza (padre, nonno…). Di ognuno contano solo i trattamenti fatti fino alla nascita
  // del lotto derivato: quelli fatti sul padre dopo la divisione non hanno toccato queste piante.
  const ancestors: { id: number; code: string; short_code: string; article_code: string; generation: number; until: string; treatments: any[] }[] = [];
  const birth = (id: number) => one(db, 'SELECT birth_date FROM lots WHERE id = ?', id).birth_date as string;
  const seen = new Set<number>([lotId]);
  let level = [{ id: lotId, until: '9999-12-31' }];
  let gen = 0;
  while (level.length && gen < 50) {
    gen++;
    const next: { id: number; until: string }[] = [];
    for (const x of level) {
      const until = [x.until, birth(x.id)].sort()[0];
      for (const g of all(db, 'SELECT g.parent_id, l.code, l.article_code FROM genealogy g JOIN lots l ON l.id = g.parent_id WHERE g.child_id = ? ORDER BY g.parent_id', x.id)) {
        if (seen.has(g.parent_id)) continue;
        seen.add(g.parent_id);
        next.push({ id: g.parent_id, until });
        ancestors.push({ id: g.parent_id, code: g.code, short_code: shortLotCode(g.code), article_code: g.article_code, generation: gen, until, treatments: forLot(g.parent_id).filter((t) => t.date <= until) });
      }
    }
    level = next;
  }
  // Ultimo trattamento valido con tempo di carenza: data fino a cui vale
  const lastWithWait = own.filter((t) => t.status === 'eseguito' && t.preharvest_days != null).map((t) => ({ date: t.date, until: addDays(t.date, t.preharvest_days) })).sort((a, b) => b.until.localeCompare(a.until))[0] ?? null;
  return { own, ancestors: ancestors.filter((a) => a.treatments.length), preharvest_until: lastWithWait && lastWithWait.until >= today() ? lastWithWait.until : null };
}

export function addDays(d: string, days: number) {
  const x = new Date(d + 'T00:00:00Z');
  x.setUTCDate(x.getUTCDate() + Number(days));
  return x.toISOString().slice(0, 10);
}

// ------------------------------------------------------------------ Programmazione

/** Lotti a cui si applica un trattamento programmato: quelli scelti (se ancora aperti) o quelli presenti oggi nella serra */
function planLots(db: DB, plan: any) {
  if (plan.location_id) {
    return all(
      db,
      `SELECT DISTINCT l.id, l.code FROM lots l JOIN movements m ON m.lot_id = l.id JOIN locations loc ON loc.id = m.location_id
        WHERE l.closed = 0 AND l.cancelled = 0 AND (loc.id = ? OR loc.parent_id = ?)
        GROUP BY l.id, m.location_id HAVING SUM(m.qty) > 0`,
      plan.location_id, plan.location_id,
    );
  }
  return all(db, 'SELECT l.id, l.code, l.closed, l.cancelled FROM phyto_plan_lots pl JOIN lots l ON l.id = pl.lot_id WHERE pl.plan_id = ? ORDER BY l.code', plan.id);
}

export function listPlans(db: DB, user: User, f: { status?: string } = {}) {
  requirePerm(user, 'fitosanitario');
  const st = f.status && ['programmato', 'eseguito', 'annullato'].includes(f.status) ? f.status : null;
  const rows = all(
    db,
    `SELECT p.*, r.name recipe_name, loc.code location_code, u.full_name user_name, t.date done_date
       FROM phyto_plans p LEFT JOIN phyto_recipes r ON r.id = p.recipe_id LEFT JOIN locations loc ON loc.id = p.location_id
       LEFT JOIN users u ON u.id = p.created_by LEFT JOIN phyto_treatments t ON t.id = p.treatment_id
      ${st ? 'WHERE p.status = ?' : ''} ORDER BY CASE p.status WHEN 'programmato' THEN 0 ELSE 1 END, p.due_date ${st === 'programmato' || !st ? 'ASC' : 'DESC'}, p.id`,
    ...(st ? [st] : []),
  );
  const t = today();
  return rows.map((p) => {
    const lots = planLots(db, p);
    return {
      ...p,
      lots: lots.map((l: any) => ({ id: l.id, code: l.code, short_code: shortLotCode(l.code), open: !l.closed && !l.cancelled })),
      overdue: p.status === 'programmato' && p.due_date < t,
      due_soon: p.status === 'programmato' && p.due_date <= addDays(t, 7),
    };
  });
}

export function savePlan(db: DB, user: User, inp: { due_date: string; lot_ids?: number[]; location_id?: number | null; recipe_id?: number | null; target?: string; notes?: string }) {
  requirePerm(user, 'fitosanitario');
  const due = checkDate(inp.due_date, 'Data prevista');
  const ids = [...new Set((inp.lot_ids ?? []).map(Number).filter(Boolean))];
  const locId = inp.location_id ? Number(inp.location_id) : null;
  if (!ids.length && !locId) fail('Scegli i lotti oppure una serra');
  if (ids.length && locId) fail('Scegli i lotti oppure una serra, non tutti e due');
  if (!inp.recipe_id && !text(inp.target)) fail('Scegli una ricetta o scrivi il motivo del trattamento');
  return tx(db, () => {
    let site: string;
    if (locId) {
      const l = one(db, 'SELECT * FROM locations WHERE id = ?', locId);
      if (!l || l.level !== 'area') fail('Serra o terrazza non trovata');
      site = l.site_code;
    } else {
      const lots = ids.map((id) => one(db, 'SELECT * FROM lots WHERE id = ?', id));
      if (lots.some((l) => !l)) fail('Lotto non trovato', 404);
      if (lots.some((l) => l.closed || l.cancelled)) fail('Si programmano solo trattamenti su lotti aperti');
      site = lots[0].site_code;
      if (lots.some((l) => l.site_code !== site)) fail('I lotti devono essere nella stessa sede');
    }
    if (inp.recipe_id && !one(db, 'SELECT 1 FROM phyto_recipes WHERE id = ?', inp.recipe_id)) fail('Ricetta non trovata');
    const id = insert(db, 'phyto_plans', {
      due_date: due, site_code: site, location_id: locId, recipe_id: inp.recipe_id ? Number(inp.recipe_id) : null,
      target: text(inp.target) || null, notes: text(inp.notes) || null, status: 'programmato', created_by: user.id, created_at: nowIso(),
    });
    for (const l of ids) insert(db, 'phyto_plan_lots', { plan_id: id, lot_id: l });
    return id;
  });
}

export function cancelPlan(db: DB, user: User, id: number) {
  requirePerm(user, 'fitosanitario');
  const p = one(db, 'SELECT * FROM phyto_plans WHERE id = ?', id);
  if (!p) fail('Trattamento programmato non trovato', 404);
  if (p.status !== 'programmato') fail('Si annulla solo un trattamento ancora da fare');
  run(db, "UPDATE phyto_plans SET status = 'annullato' WHERE id = ?", id);
}

/** Dati per trasformare un programmato in eseguito: lotti aperti di oggi, prodotti e dosi della ricetta */
export function planPrefill(db: DB, user: User, id: number) {
  requirePerm(user, 'fitosanitario');
  const p = one(db, 'SELECT * FROM phyto_plans WHERE id = ?', id);
  if (!p) fail('Trattamento programmato non trovato', 404);
  const recipe = p.recipe_id ? one(db, 'SELECT * FROM phyto_recipes WHERE id = ?', p.recipe_id) : null;
  return {
    plan_id: p.id, status: p.status,
    lot_ids: planLots(db, p).filter((l: any) => !l.closed && !l.cancelled).map((l: any) => l.id),
    recipe_id: p.recipe_id,
    target: p.target ?? recipe?.target ?? recipe?.name ?? '',
    notes: p.notes ?? '',
    products: recipe ? all(db, 'SELECT material_id, dose, qty FROM phyto_recipe_items WHERE recipe_id = ? ORDER BY id', recipe.id) : [],
  };
}

/** Per la Home: trattamenti programmati scaduti o entro 7 giorni */
export function duePlans(db: DB) {
  const t = today();
  return all(
    db,
    `SELECT p.id, p.due_date, p.site_code, p.target, r.name recipe_name, loc.code location_code
       FROM phyto_plans p LEFT JOIN phyto_recipes r ON r.id = p.recipe_id LEFT JOIN locations loc ON loc.id = p.location_id
      WHERE p.status = 'programmato' AND p.due_date <= ? ORDER BY p.due_date, p.id LIMIT 10`,
    addDays(t, 7),
  ).map((p) => ({ ...p, overdue: p.due_date < t, lots: p.location_code ? null : all(db, 'SELECT l.code FROM phyto_plan_lots pl JOIN lots l ON l.id = pl.lot_id WHERE pl.plan_id = ?', p.id).map((l) => shortLotCode(l.code)) }));
}
