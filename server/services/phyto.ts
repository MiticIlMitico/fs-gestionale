// Quaderno di campagna: trattamenti fitosanitari (Fase 4 §6.1). Negli identificativi interni resta «phyto»/«fitosanitario».
// - Un trattamento vale per l'intero lotto (D2): per trattarne una parte prima si divide il lotto.
// - I prodotti sono i materiali del magazzino «fitosanitari» (sezione 'fitosanitario'): giacenza vera per sede,
//   ogni trattamento la scarica con un movimento materiali; lo storno la ripristina con il movimento opposto.
// - I trattamenti NON entrano nel costo del lotto e i lotti figli NON li ereditano (si leggono risalendo la genealogia).
// - Dati del registro europeo (n. registrazione, ora, superficie, fase BBCH, codice EPPO): facoltativi, ma ogni trattamento
//   dice quali mancano (`missing`) e si possono completare dopo: ogni modifica resta in change_log.
import { DB, all, one, run, insert, tx } from '../db.js';
import { User, requirePerm, fail, can } from '../domain/permissions.js';
import { round2 } from '../domain/costs.js';
import { shortLotCode, naturalCompare } from '../domain/codes.js';
import { SEED_UNITS, SUBJECTS, Subject, TREATED_UNITS, TIME_RE, REGISTER_DAYS, daysBetween, doseRate, missingRegisterData, normRegistration, ratePerSqm } from '../domain/phytoRegister.js';
import { addDays, catalogInfo, evaluate, labelUses, lineage, waitingUntil } from './phytoLabel.js';
import { logChange, checkDate, nowIso, today, createOp, stockOf, stockByLocation, lotStatus, materialStock, lastPrice } from './core.js';
import {
  TREATMENT_REASONS, DISTRIBUTIONS, DOSE_UNITS, DOSE_REFS, adversityText, reentryUntil, reentryProblem, mixCheck, localIso, treatmentStart,
  ingredients, parseConcentration, equivalentDose, parseTreatmentMessage,
} from '../domain/agronomy.js';

export const PHYTO_WAREHOUSE = 'fitosanitari';
export const PHYTO_SECTION = 'fitosanitario';
export { TREATED_UNITS, addDays, catalogInfo };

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
    label_uses: labelUses(db, m.id).length,
    stock: Object.fromEntries(sites.map((s) => [s.code, round2(materialStock(db, m.id, s.code))])),
    last_price: lastPrice(db, m.id),
    last_purchase: one(db, 'SELECT date FROM material_purchases WHERE material_id = ? ORDER BY date DESC LIMIT 1', m.id)?.date ?? null,
    used_12m: round2(-Number(one(db, "SELECT COALESCE(SUM(qty),0) s FROM material_movements WHERE material_id = ? AND causale IN ('trattamento','storno_trattamento') AND date >= date('now','-12 months')", m.id).s)),
    treatments: Number(one(db, 'SELECT COUNT(*) c FROM phyto_treatment_products tp JOIN phyto_treatments t ON t.id = tp.treatment_id JOIN operations o ON o.id = t.op_id WHERE tp.material_id = ? AND o.reversed_by IS NULL', m.id).c),
    derogations: all(db, 'SELECT * FROM phyto_derogations WHERE material_id = ? AND archived = 0 ORDER BY valid_from DESC', m.id),
  })).map((m) => ({ ...m, ...minStockOf(db, m.id, m.stock), monthly_use: round2(m.used_12m / 12) }));
}

// ------------------------------------------------------------------ Scorta minima (§8.2)

/** Scorta minima per sede e sedi sotto la scorta («Da riordinare») */
export function minStockOf(db: DB, materialId: number, stock: Record<string, number>) {
  const min = Object.fromEntries(all(db, 'SELECT site_code, qty FROM material_min_stock WHERE material_id = ?', materialId).map((r) => [r.site_code, r.qty]));
  return { min_stock: min, reorder: Object.keys(min).filter((site) => (stock[site] ?? 0) < min[site]) };
}
/** Imposta la scorta minima di un prodotto o di un concime in una sede (vuota la toglie) */
export function setMinStock(db: DB, user: User, inp: { material_id: number; site_code: string; qty?: number | string | null }) {
  const m = one(db, 'SELECT * FROM materials WHERE id = ?', Number(inp.material_id));
  if (!m || !['fitosanitari', 'concimi'].includes(m.warehouse_code)) fail('La scorta minima si imposta per i prodotti fitosanitari e i concimi');
  if (m.warehouse_code === 'fitosanitari' || !can(user, 'materiali')) requirePerm(user, 'fitosanitario');
  if (!one(db, 'SELECT 1 FROM sites WHERE code = ?', inp.site_code)) fail('Sede non trovata');
  const q = num(inp.qty);
  if (q != null && !(Number.isFinite(q) && q >= 0)) fail('Scorta minima: un numero, 0 o più');
  return tx(db, () => {
    const before = one(db, 'SELECT qty FROM material_min_stock WHERE material_id = ? AND site_code = ?', m.id, inp.site_code)?.qty ?? null;
    if (q == null || q === 0) run(db, 'DELETE FROM material_min_stock WHERE material_id = ? AND site_code = ?', m.id, inp.site_code);
    else run(db, 'INSERT INTO material_min_stock (material_id, site_code, qty) VALUES (?, ?, ?) ON CONFLICT (material_id, site_code) DO UPDATE SET qty = excluded.qty', m.id, inp.site_code, q);
    if (before !== (q || null)) logChange(db, user, 'materials', m.id, `min_stock:${inp.site_code}`, before, q || null);
  });
}
/** Prodotti e concimi sotto la scorta minima, per il cruscotto */
export function belowMinStock(db: DB) {
  return all(db, `SELECT s.material_id, s.site_code, s.qty min, m.description, m.unit, m.warehouse_code FROM material_min_stock s JOIN materials m ON m.id = s.material_id WHERE m.archived = 0`)
    .map((r) => ({ ...r, stock: round2(materialStock(db, r.material_id, r.site_code)) })).filter((r) => r.stock < r.min);
}

// ------------------------------------------------------------------ Deroghe (§8.3, QA-R9)

/** Autorizzazione in deroga inserita a mano: periodo, colture (nomi botanici o codici, separati da virgola), decreto */
export function saveDerogation(db: DB, user: User, inp: { id?: number; material_id: number; valid_from: string; valid_to: string; crops: string; decree?: string; attachment_url?: string | null; notes?: string; archived?: boolean }) {
  requirePerm(user, 'fitosanitario');
  if (inp.id) {
    const d = one(db, 'SELECT * FROM phyto_derogations WHERE id = ?', inp.id) ?? fail('Deroga non trovata', 404);
    if (inp.archived !== undefined) { run(db, 'UPDATE phyto_derogations SET archived = ? WHERE id = ?', inp.archived ? 1 : 0, d.id); logChange(db, user, 'phyto_derogations', d.id, 'archived', d.archived, inp.archived ? 1 : 0); }
    return d.id;
  }
  phytoProduct(db, Number(inp.material_id));
  const from = checkDate(inp.valid_from, 'Deroga valida dal');
  const to = checkDate(inp.valid_to, 'Deroga valida fino al');
  if (to < from) fail('La fine della deroga è prima dell\'inizio');
  const crops = text(inp.crops);
  if (!crops) fail('Scrivi per quali colture vale la deroga');
  return insert(db, 'phyto_derogations', { material_id: Number(inp.material_id), valid_from: from, valid_to: to, crops, decree: text(inp.decree) || null, attachment_url: inp.attachment_url || null, notes: text(inp.notes) || null, created_at: nowIso(), created_by: user.id });
}

// ------------------------------------------------------------------ Ricette

type ItemIn = { material_id: number; dose?: string; qty?: number | string | null; dose_value?: number | string | null; dose_unit?: string | null; dose_ref?: string | null };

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
    return { material_id: m.id, description: m.description, unit: m.unit, archived: m.archived, attrs: JSON.parse(m.attrs || '{}'), dose: text(i.dose) || null, qty: q, ...structuredDose(i, m.description) };
  });
}

/** §7.1: dose strutturata (numero, unità, riferimento). Facoltativa: il campo `dose` di testo resta per i trattamenti vecchi */
function structuredDose(i: ItemIn, name: string) {
  const v = num(i.dose_value);
  if (v == null) return { dose_value: null, dose_unit: null, dose_ref: null };
  if (!(Number.isFinite(v) && v > 0)) fail(`Dose di «${name}»: scrivi un numero maggiore di zero`);
  const unit = text(i.dose_unit) || 'g';
  if (!(DOSE_UNITS as readonly string[]).includes(unit)) fail(`Dose di «${name}»: unità non valida`);
  const ref = text(i.dose_ref) || 'hl';
  if (!Object.hasOwn(DOSE_REFS, ref)) fail(`Dose di «${name}»: riferimento non valido`);
  return { dose_value: v, dose_unit: unit, dose_ref: ref };
}
const doseLabel = (p: { dose_value?: number | null; dose_unit?: string | null; dose_ref?: string | null; dose?: string | null }) =>
  p.dose_value ? `${String(p.dose_value).replace('.', ',')} ${p.dose_unit} ${DOSE_REFS[p.dose_ref as keyof typeof DOSE_REFS] ?? ''}`.trim() : p.dose ?? null;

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
  /** Superficie trattata in ogni serra: il totale è la somma */
  areas_sqm?: { location_id: number; sqm: number | string }[];
  /** Operatore dell'anagrafica (con patentino); in alternativa `operator` come testo */
  operator_id?: number | string | null;
  /** Cosa si tratta; per le sementi servono coltura e sede al posto dei lotti */
  subject?: string;
  variety_code?: string | null;
  site_code?: string | null;
  /** Chi ha indicato il trattamento (agronomo) */
  advisor?: string | null;
  /** Obbligatorio se un prodotto non è ammesso quel giorno o la coltura non è in etichetta */
  override_reason?: string | null;
  plan_id?: number | null;
  /** QA-R4: motivo e gruppo di avversità; `target` resta la descrizione completa */
  reason?: string | null;
  adversity_group?: string | null;
  adversity?: string | null;
  /** §7.1: miscela e modo di distribuzione */
  mix_volume_l?: number | string | null;
  distribution?: string | null;
  /** QA-R1: rientro scritto a mano; più breve dell'etichetta solo con `reentry_reason` */
  reentry_hours?: number | string | null;
  reentry_reason?: string | null;
  /** §8.4: testo del messaggio da cui è nata la bozza */
  source_text?: string | null;
}

const FIELD_LABELS: Record<string, string> = {
  reason: 'Motivo', adversity_group: 'Gruppo di avversità', adversity: 'Avversità', mix_volume_l: 'Volume della miscela', distribution: 'Distribuzione', reentry_hours: 'Rientro in serra', reentry_until: 'Serra chiusa fino a',
  preharvest_days: 'Tempo di carenza', treated_amount: 'Quanto trattato', treated_unit: 'Unità', start_time: 'Ora di inizio', growth_stage: 'Fase BBCH', operator_id: 'Operatore', advisor: 'Indicato da',
};

function operatorFields(db: DB, id: unknown) {
  const o = one(db, 'SELECT * FROM phyto_operators WHERE id = ?', Number(id));
  if (!o) fail('Operatore non trovato nell\'anagrafica');
  return { name: o.name as string, row: { operator_id: o.id, operator_license: o.license_no, operator_license_expires: o.license_expires } };
}

/** Superficie di ogni serra: controlla che siano serre di questo trattamento. Un'area sola prende il totale. */
function areaSplit(db: DB, areaIds: number[], inp: Pick<TreatmentIn, 'areas_sqm'>, reg: { treated_amount: number | null; treated_unit: string | null }) {
  const split = new Map<number, number>();
  const warnings: string[] = [];
  const given = (inp.areas_sqm ?? []).filter((a) => a && a.sqm !== '' && a.sqm != null);
  for (const a of given) {
    const v = num(a.sqm);
    if (!areaIds.includes(Number(a.location_id))) fail('Una delle serre indicate non fa parte di questo trattamento');
    if (v == null || !Number.isFinite(v) || v <= 0) fail('Superficie trattata: scrivi un numero maggiore di zero');
    split.set(Number(a.location_id), v!);
  }
  if (given.length) (reg.treated_amount = round2([...split.values()].reduce((s, v) => s + v, 0)), (reg.treated_unit = 'm²'));
  else if (areaIds.length === 1 && reg.treated_unit === 'm²' && reg.treated_amount != null) split.set(areaIds[0], reg.treated_amount);
  for (const [id, v] of split) {
    const l = one(db, 'SELECT site_code, code, sqm FROM locations WHERE id = ?', id);
    if (l?.sqm && v > l.sqm) warnings.push(`${l.site_code}-${l.code} è di ${l.sqm} m², ma ne hai scritti ${String(v).replace('.', ',')}: controlla.`);
  }
  return { split, warnings };
}

type RegisterIn = Pick<TreatmentIn, 'advisor' | 'preharvest_days' | 'treated_amount' | 'treated_unit' | 'start_time' | 'growth_stage' | 'reason' | 'adversity_group' | 'adversity' | 'mix_volume_l' | 'distribution'>;

/** Controlla i dati del registro (tutti facoltativi) */
function registerData(inp: RegisterIn, seeds = false, motive: unknown = inp.reason) {
  const preharvest = num(inp.preharvest_days);
  if (preharvest != null && !(Number.isInteger(preharvest) && preharvest >= 0)) fail('Tempo di carenza: scrivi un numero intero di giorni (0 o più)');
  const treated = num(inp.treated_amount);
  if (treated != null && !(Number.isFinite(treated) && treated > 0)) fail('Superficie o volume trattato: scrivi un numero maggiore di zero');
  const unit = treated != null ? text(inp.treated_unit) || (seeds ? 'kg' : 'm²') : null;
  if (unit && !((seeds ? SEED_UNITS : TREATED_UNITS) as readonly string[]).includes(unit)) fail('Unità della superficie o del volume non valida');
  const time = text(inp.start_time) || null;
  if (time && !TIME_RE.test(time)) fail('Ora di inizio: scrivi ore e minuti, es. 07:30');
  const stage = text(inp.growth_stage) || null;
  if (stage && !/^\d{1,2}$/.test(stage)) fail('Fase di sviluppo BBCH: un numero da 0 a 99');
  const reason = text(motive) || null;
  if (reason && !Object.hasOwn(TREATMENT_REASONS, reason)) fail('Motivo: preventivo o curativo');
  const mix = num(inp.mix_volume_l);
  if (mix != null && !(Number.isFinite(mix) && mix > 0)) fail('Volume della miscela: scrivi i litri, un numero maggiore di zero');
  const distribution = text(inp.distribution) || null;
  if (distribution && !(DISTRIBUTIONS as readonly string[]).includes(distribution)) fail('Distribuzione: scelta non valida');
  return {
    preharvest_days: preharvest, treated_amount: treated, treated_unit: unit, start_time: time, growth_stage: stage, advisor: text(inp.advisor) || null,
    reason, adversity_group: text(inp.adversity_group) || null, adversity: text(inp.adversity) || null, mix_volume_l: mix, distribution,
  };
}

/** Gruppi di avversità dell'elenco (§5; l'amministratore li modifica) */
export const adversityGroups = (db: DB, archived = false) => all(db, `SELECT * FROM adversity_groups ${archived ? '' : 'WHERE archived = 0'} ORDER BY sort, name`);
function checkGroup(db: DB, g: string | null) {
  if (g && !one(db, 'SELECT 1 FROM adversity_groups WHERE name = ?', g)) fail(`Gruppo di avversità «${g}» non in elenco`);
}

/**
 * QA-R1: il rientro è il più lungo in etichetta; si può scrivere più lungo, più breve solo con un motivo.
 * Restituisce le ore da salvare, il motivo e la riga per change_log.
 */
function reentryOf(labelHours: number | null, inp: Pick<TreatmentIn, 'reentry_hours' | 'reentry_reason'>) {
  const given = num(inp.reentry_hours);
  if (given != null && !(Number.isFinite(given) && given >= 0)) fail('Rientro in serra: scrivi le ore (0 o più)');
  const problem = reentryProblem(labelHours, given);
  const reason = text(inp.reentry_reason) || null;
  if (problem && !reason) fail(`${problem}: un rientro più breve dell'etichetta vuole un motivo (es. serra aperta d'estate)`);
  return { hours: given ?? labelHours, label: labelHours, given, reason: problem ? reason : null };
}

// ------------------------------------------------------------------ Serre chiuse (§3, QA-R2)

/** Serre chiuse in un momento (data e ora locali): trattamenti non stornati con il rientro non ancora passato */
export function closedAreas(db: DB, at = localIso()) {
  const rows = all(db, `SELECT t.id, t.date, t.start_time, t.reentry_until, t.reentry_hours, t.site_code, t.target, l.id location_id, l.code, l.site_code loc_site,
      (SELECT group_concat(coalesce(tp.product_name, m.description), ', ') FROM phyto_treatment_products tp JOIN materials m ON m.id = tp.material_id WHERE tp.treatment_id = t.id) products
    FROM phyto_treatments t JOIN operations o ON o.id = t.op_id JOIN phyto_treatment_areas ta ON ta.treatment_id = t.id JOIN locations l ON l.id = ta.location_id
    WHERE o.reversed_by IS NULL AND t.reentry_until IS NOT NULL AND t.reentry_until > ? ORDER BY t.reentry_until DESC`, at)
    .filter((r) => treatmentStart(r.date, r.start_time) <= at || (!r.start_time && r.date <= at.slice(0, 10)));
  // Una serra con più trattamenti: vale il rientro che finisce più tardi
  const byArea = new Map<number, any>();
  for (const r of rows) if (!byArea.has(r.location_id)) byArea.set(r.location_id, r);
  const now = new Date(`${at}:00`);
  return [...byArea.values()].map((r) => ({
    location_id: r.location_id, site_code: r.loc_site, code: r.code, treatment_id: r.id, products: r.products, target: r.target, until: r.reentry_until as string,
    hours_left: Math.max(0, Math.round(((new Date(`${r.reentry_until}:00`).getTime() - now.getTime()) / 36e5) * 10) / 10),
  })).sort((a, b) => a.site_code.localeCompare(b.site_code) || naturalCompare(a.code, b.code));
}
/** QA-R2: avvisi per le serre chiuse tra quelle indicate (non bloccano mai) */
export function closureWarnings(db: DB, locationIds: number[], at = localIso()) {
  if (!locationIds.length) return [];
  const areas = new Set(locationIds.map((id) => areaOf(db, id)?.id).filter(Boolean));
  return closedAreas(db, at).filter((c) => areas.has(c.location_id))
    .map((c) => `Serra ${c.site_code}-${c.code} chiusa per trattamento fino alle ${c.until.slice(11, 16)} del ${c.until.slice(8, 10)}/${c.until.slice(5, 7)}`);
}

// ------------------------------------------------------------------ Prodotti equivalenti (§7.2, QA-R7)

/** Prodotti in giacenza con lo stesso principio attivo e la dose equivalente (solo indicazione: vale l'etichetta del prodotto usato) */
export function equivalents(db: DB, user: User, materialId: number, dose?: number | string | null) {
  requirePerm(user, 'fitosanitario');
  const base = phytoProduct(db, materialId);
  const a = JSON.parse(base.attrs || '{}');
  const ai = ingredients(a.active_ingredient);
  if (!ai.length) return { product: base.description, active_ingredient: null, rows: [] };
  const concA = parseConcentration(a.concentration)[0] ?? null;
  const d = num(dose);
  const sites = all(db, 'SELECT code FROM sites WHERE archived = 0').map((x) => x.code);
  const rows = all(db, 'SELECT * FROM materials WHERE warehouse_code = ? AND archived = 0 AND id <> ?', PHYTO_WAREHOUSE, materialId).flatMap((m) => {
    const b = JSON.parse(m.attrs || '{}');
    const bi = ingredients(b.active_ingredient);
    if (bi.length !== ai.length || !bi.every((x) => ai.includes(x))) return [];
    const stock = round2(sites.reduce((s, site) => s + materialStock(db, m.id, site), 0));
    const concB = parseConcentration(b.concentration)[0] ?? null;
    const sameUnit = concA && concB && concA.unit === concB.unit;
    return [{ id: m.id, description: m.description, unit: m.unit, active_ingredient: b.active_ingredient, concentration: b.concentration ?? null, stock,
      equivalent_dose: d != null && sameUnit ? equivalentDose(d, concA!.value, concB!.value) : null }];
  });
  return { product: base.description, active_ingredient: a.active_ingredient, concentration: a.concentration ?? null, rows: rows.sort((x, y) => y.stock - x.stock) };
}

// ------------------------------------------------------------------ Bozza da messaggio (§8.4, QA-R10)

/** Prepara una bozza del modulo da un messaggio. Non salva niente: una persona controlla e registra con tutti i controlli */
export function draftFromMessage(db: DB, user: User, inp: { text: string; site_code?: string | null }) {
  requirePerm(user, 'fitosanitario');
  const msg = text(inp.text);
  if (!msg) fail('Incolla il testo del messaggio');
  if (msg.length > 5000) fail('Messaggio troppo lungo: al massimo 5.000 caratteri');
  const p = parseTreatmentMessage(msg, today());
  const site = text(inp.site_code) || null;
  const locs = p.areas.flatMap((code) => all(db, `SELECT id, site_code, code FROM locations WHERE parent_id IS NULL AND upper(code) = ? ${site ? 'AND site_code = ?' : ''}`, code, ...(site ? [site] : [])));
  const lots = locs.length ? treatableLots(db, user).filter((l) => l.areas.some((a) => locs.some((x) => x.id === a.id))).map((l) => ({ id: l.id, code: l.code, site_code: l.site_code })) : [];
  const products = all(db, 'SELECT id, description, unit, attrs FROM materials WHERE warehouse_code = ? AND archived = 0', PHYTO_WAREHOUSE);
  const found: any[] = [];
  const lower = msg.toLowerCase();
  for (const m of products) {
    const a = JSON.parse(m.attrs || '{}');
    const names = [m.description, ...ingredients(a.active_ingredient)].map((x: string) => x.toLowerCase()).filter((x: string) => x.length >= 4);
    if (!names.some((n: string) => lower.includes(n))) continue;
    const dose = p.doses.find((d) => names.some((n: string) => d.name.toLowerCase().includes(n) || n.includes(d.name.toLowerCase())));
    found.push({ material_id: m.id, description: m.description, unit: m.unit, active_ingredient: a.active_ingredient ?? null, dose_value: dose?.value ?? null, dose_unit: dose?.unit ?? null, dose_ref: dose?.ref ?? null });
  }
  const fields = { date: p.date ?? null, start_time: p.start_time ?? null, reason: p.reason ?? null, adversity_group: p.adversity_group ?? null, adversity: p.adversity ?? null, mix_volume_l: p.mix_volume_l ?? null, advisor: p.advisor ?? null };
  return {
    draft: { ...fields, lot_ids: lots.map((l) => l.id), products: found, notes: `Dal messaggio: ${msg}`, source_text: msg },
    lots, areas: locs.map((l) => `${l.site_code}-${l.code}`),
    unrecognized: [...Object.entries(fields).filter(([, v]) => v == null).map(([k]) => FIELD_LABELS[k] ?? k), !found.length && 'prodotti', !lots.length && 'lotti o serre'].filter(Boolean) as string[],
  };
}

/** Controlli su un trattamento non ancora salvato: li usa il modulo mentre si compila */
export function previewTreatment(db: DB, user: User, inp: Partial<TreatmentIn>) {
  requirePerm(user, 'fitosanitario');
  const products = (inp.products ?? []).filter((p) => p.material_id).map((p) => {
    const m = phytoProduct(db, Number(p.material_id));
    const q = num(p.qty);
    let sd: ReturnType<typeof structuredDose> = { dose_value: null, dose_unit: null, dose_ref: null };
    try { sd = structuredDose(p, m.description); } catch { /* nell'anteprima un dato a metà non è un errore */ }
    return { material_id: m.id, description: m.description, unit: m.unit, attrs: JSON.parse(m.attrs || '{}'), dose: text(p.dose) || null, qty: q != null && q > 0 ? q : null, ...sd };
  });
  const split = (inp.areas_sqm ?? []).map((a) => num(a.sqm)).filter((v): v is number => v != null && v > 0);
  const seeds = inp.subject === 'sementi';
  const date = checkDate(inp.date || today());
  const out = evaluate(db, {
    date, target: text(inp.target) || adversityText(inp.adversity_group, inp.adversity), lot_ids: seeds ? [] : (inp.lot_ids ?? []).map(Number), variety_code: seeds ? inp.variety_code : null, products,
    treated_amount: split.length ? split.reduce((s, v) => s + v, 0) : num(inp.treated_amount) || null, treated_unit: split.length ? 'm²' : text(inp.treated_unit) || null,
    given_preharvest: num(inp.preharvest_days),
  });
  const mix = num(inp.mix_volume_l);
  const mixWarnings = products.map((p) => mixCheck({ name: p.description, qty: p.qty, unit: p.unit, dose_value: p.dose_value, dose_unit: p.dose_unit, dose_ref: p.dose_ref }, mix)).filter(Boolean) as string[];
  const given = num(inp.reentry_hours);
  const hours = given ?? out.reentry_hours;
  return {
    ...out, warnings: [...out.warnings, ...mixWarnings],
    reentry_problem: reentryProblem(out.reentry_hours, given), reentry_until: seeds ? null : reentryUntil(date, text(inp.start_time) || null, hours),
  };
}

/** Registra un trattamento eseguito: scarica in automatico i prodotti dalla sede dei lotti. Nessun costo sul lotto. */
export function registerTreatment(db: DB, user: User, inp: TreatmentIn) {
  requirePerm(user, 'fitosanitario');
  const date = checkDate(inp.date, 'Data del trattamento');
  if (date > today()) fail('La data è nel futuro: per un trattamento da fare usa «Programmazione»');
  // §5: il gruppo (e l'avversità specifica) bastano; `target` resta la descrizione completa
  const target = text(inp.target) || adversityText(inp.adversity_group, inp.adversity);
  if (!target) fail('Scrivi l\'avversità o il motivo del trattamento');
  const subject = (text(inp.subject) || 'piante') as Subject;
  if (!Object.hasOwn(SUBJECTS, subject)) fail('Cosa hai trattato: scelta non valida');
  const seeds = subject === 'sementi';
  const ids = seeds ? [] : [...new Set((inp.lot_ids ?? []).map(Number).filter(Boolean))];
  if (!seeds && !ids.length) fail('Scegli almeno un lotto');
  const variety = seeds ? one(db, 'SELECT code FROM varieties WHERE code = ?', text(inp.variety_code)) : null;
  if (seeds && !variety) fail('Scegli di quale pianta sono i semi');
  if (seeds && !one(db, 'SELECT 1 FROM sites WHERE code = ?', text(inp.site_code))) fail('Scegli la sede in cui hai trattato i semi');
  const reg = registerData(inp, seeds);
  checkGroup(db, reg.adversity_group);

  return tx(db, () => {
    const lots = ids.map((id) => {
      const l = one(db, 'SELECT * FROM lots WHERE id = ?', id);
      if (!l) fail('Lotto non trovato', 404);
      if (l.cancelled) fail(`Il lotto ${l.code} è annullato`);
      const pcs = stockOf(db, l.id);
      if (l.closed || pcs <= 0) fail(`Il lotto ${l.code} è chiuso: si trattano solo i lotti aperti`);
      return { ...l, pcs };
    });
    const site: string = seeds ? text(inp.site_code) : lots[0].site_code;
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
    const op = inp.operator_id ? operatorFields(db, inp.operator_id) : null;
    const areas = new Map<number, string>();
    for (const l of lots) lotAreas(db, l.id).forEach((a) => areas.set(a.id, a.code));
    const { split, warnings } = areaSplit(db, [...areas.keys()], inp, reg);
    const check = evaluate(db, { date, target, lot_ids: ids, variety_code: variety?.code, products, treated_amount: reg.treated_amount, treated_unit: reg.treated_unit, given_preharvest: reg.preharvest_days });
    // Né l'elenco del Ministero né l'etichetta inserita dicono tutto (es. le proroghe per finire le scorte): si blocca, ma si va avanti con un motivo
    const override = check.blocking.length ? text(inp.override_reason) || null : null;
    if (check.blocking.length && !override) fail(`${check.blocking.join('; ')}. Se puoi farlo lo stesso, per esempio per finire le scorte, scrivi il motivo.`);
    reg.preharvest_days ??= check.preharvest_days;
    warnings.push(...check.warnings);
    const reentry = reentryOf(check.reentry_hours, inp);
    // QA-R6: con dose per 100 L e volume della miscela si confronta la quantità scaricata (avviso)
    const mixWarnings = products.map((p) => mixCheck({ name: p.description, qty: p.qty, unit: p.unit, dose_value: p.dose_value, dose_unit: p.dose_unit, dose_ref: p.dose_ref }, reg.mix_volume_l)).filter(Boolean) as string[];
    warnings.push(...mixWarnings);
    const opId = createOp(db, user, { type: 'trattamento', date, operator: op?.name ?? (text(inp.operator) || user.full_name), notes: target });
    const id = insert(db, 'phyto_treatments', {
      op_id: opId, date, site_code: site, target, recipe_id: recipeId, plan_id: plan?.id ?? null,
      ...reg, ...op?.row, override_reason: override, subject, variety_code: variety?.code ?? null, reentry_hours: reentry.hours,
      reentry_until: seeds ? null : reentryUntil(date, reg.start_time, reentry.hours), source_text: text(inp.source_text) || null,
      checks: JSON.stringify([...check.blocking, ...check.warnings, ...mixWarnings]), notes: text(inp.notes) || null,
      created_by: user.id, created_at: nowIso(),
    });
    for (const l of lots) {
      const la = lotAreas(db, l.id);
      insert(db, 'phyto_treatment_lots', { treatment_id: id, lot_id: l.id, pcs: l.pcs, areas: la.map((a) => a.code).join(', ') || null });
    }
    for (const [aid] of areas) insert(db, 'phyto_treatment_areas', { treatment_id: id, location_id: aid, sqm: split.get(aid) ?? null });
    for (const p of products) {
      insert(db, 'phyto_treatment_products', {
        treatment_id: id, material_id: p.material_id, dose: p.dose ?? doseLabel(p), qty: p.qty, dose_value: p.dose_value, dose_unit: p.dose_unit, dose_ref: p.dose_ref,
        product_name: p.description, registration_no: p.attrs.registration_no || null, active_ingredient: p.attrs.active_ingredient || null,
      });
      // Scarico automatico dalla sede dei lotti (come i vasi nel rinvaso)
      insert(db, 'material_movements', { material_id: p.material_id, site_code: site, qty: -(p.qty as number), causale: 'trattamento', op_id: opId, date, user_id: user.id, notes: target });
      const left = round2(materialStock(db, p.material_id, site));
      if (left < 0) warnings.push(`«${p.description}» a ${site} è sotto zero (${String(left).replace('.', ',')} ${p.unit}): registra l'acquisto mancante o correggi la giacenza.`);
    }
    const late = daysBetween(date, today());
    if (late > REGISTER_DAYS) warnings.push(`Registrato ${late} giorni dopo il trattamento: il termine è di ${REGISTER_DAYS}. Resta segnalato nel registro.`);
    if (op?.row.operator_license_expires && op.row.operator_license_expires < date) warnings.push(`Il patentino di ${op.name} era scaduto il ${op.row.operator_license_expires.split('-').reverse().join('/')}.`);
    if (plan) run(db, "UPDATE phyto_plans SET status = 'eseguito', treatment_id = ? WHERE id = ?", id, plan.id);
    if (reentry.given != null && reentry.given !== reentry.label)
      logChange(db, user, 'phyto_treatments', id, 'reentry_hours', reentry.label, reentry.given, reentry.reason ?? 'Rientro più lungo di quello in etichetta');
    return { id, op_id: opId, warnings, reentry_hours: reentry.hours, reentry_until: reentryUntil(date, reg.start_time, reentry.hours), preharvest_until: reg.preharvest_days ? addDays(date, reg.preharvest_days) : null };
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
 * Completa o corregge i soli dati del registro di un trattamento già fatto. Lotti, prodotti e quantità non si toccano: per quelli c'è lo storno.
 * Aggiungere un dato che manca è libero; cambiarne uno già scritto è una rettifica e vuole un motivo. Tutto resta in change_log.
 */
export function completeTreatment(
  db: DB, user: User, id: number,
  inp: RegisterIn & Pick<TreatmentIn, 'areas_sqm' | 'operator_id'> & { products?: { id: number; registration_no?: string }[]; reason?: string; /** QA-R4: il motivo del trattamento (qui `reason` è il motivo della rettifica) */ treatment_reason?: string | null },
) {
  requirePerm(user, 'fitosanitario');
  return tx(db, () => {
    const raw = one(db, `${TREATMENT_SELECT} WHERE t.id = ?`, id);
    if (!raw) fail('Trattamento non trovato', 404);
    if (raw.reversed_by) fail('Il trattamento è stornato: i suoi dati non si cambiano più');
    const t = decorate(db, raw);
    const reg = registerData(inp, t.subject === 'sementi', inp.treatment_reason ?? null);
    if (inp.treatment_reason === undefined) reg.reason = t.reason ?? null;
    for (const k of ['advisor', 'adversity_group', 'adversity', 'mix_volume_l', 'distribution'] as const) if ((inp as any)[k] === undefined) (reg as any)[k] = t[k] ?? null;
    checkGroup(db, reg.adversity_group);
    const { split, warnings } = areaSplit(db, t.areas.map((a: any) => a.id), inp, reg);
    const changes: { field: string; before: any; after: any; apply: () => void }[] = [];
    const add = (field: string, before: any, after: any, apply: () => void) => { if (String(before ?? '') !== String(after ?? '')) changes.push({ field, before, after, apply }); };
    for (const [k, v] of Object.entries(reg)) add(k, t[k], v, () => run(db, `UPDATE phyto_treatments SET ${k} = ? WHERE id = ?`, v, id));
    for (const a of t.areas) {
      // Senza dettaglio per serra si tiene quello che c'è, se il totale non è cambiato
      const keep = !split.size && reg.treated_unit === t.treated_unit && reg.treated_amount === t.treated_amount;
      const v = keep ? a.sqm : split.get(a.id) ?? null;
      add(`area:${a.code}`, a.sqm, v, () => run(db, 'UPDATE phyto_treatment_areas SET sqm = ? WHERE treatment_id = ? AND location_id = ?', v, id, a.id));
    }
    if (inp.operator_id && Number(inp.operator_id) !== t.operator_id) {
      const op = operatorFields(db, inp.operator_id);
      add('operator_id', t.operator, op.name, () => {});
      const same = t.operator === op.name;
      const apply = () => run(db, 'UPDATE phyto_treatments SET operator_id = ?, operator_license = ?, operator_license_expires = ? WHERE id = ?', ...Object.values(op.row), id);
      // Stessa persona: si collega solo il patentino, non è una rettifica
      if (same) changes.push({ field: 'operator_id', before: null, after: `${op.name}${op.row.operator_license ? ` (patentino ${op.row.operator_license})` : ''}`, apply });
      else changes[changes.length - 1].apply = apply;
    }
    for (const p of inp.products ?? []) {
      const row = t.products.find((x: any) => x.id === Number(p.id));
      if (!row || p.registration_no == null || !text(p.registration_no)) continue;
      const v = normRegistration(p.registration_no);
      if (!v) return fail(`N. di registrazione di «${row.description}»: solo cifre, al massimo 6`);
      if (v !== normRegistration(row.registration_no)) add(`reg:${row.description}`, row.registration_no, v, () => run(db, 'UPDATE phyto_treatment_products SET registration_no = ? WHERE id = ?', v, row.id));
    }
    const reason = text(inp.reason);
    const isFix = (c: { field: string; before: any }) => c.before != null && c.before !== '';
    if (changes.some(isFix) && !reason) fail('Stai cambiando un dato già scritto: scrivi il motivo della rettifica');
    for (const c of changes) {
      c.apply();
      logChange(db, user, 'phyto_treatments', id, c.field, c.before, c.after, isFix(c) ? reason : 'Dato aggiunto');
    }
    // L'ora di inizio sposta la fine della chiusura della serra (§3.3)
    if (changes.some((c) => c.field === 'start_time') && t.reentry_hours != null && t.subject !== 'sementi') {
      const until = reentryUntil(t.date, reg.start_time, t.reentry_hours);
      if (until !== t.reentry_until) { run(db, 'UPDATE phyto_treatments SET reentry_until = ? WHERE id = ?', until, id); logChange(db, user, 'phyto_treatments', id, 'reentry_until', t.reentry_until, until, 'Ricalcolato dall\'ora di inizio'); }
    }
    // Superficie, carenza o n. di registrazione diversi: si rifanno i controlli di etichetta
    if (changes.some((c) => /^(treated_|preharvest|area:|reg:)/.test(c.field))) {
      const products = decorate(db, one(db, `${TREATMENT_SELECT} WHERE t.id = ?`, id)).products.map((p: any) => ({ ...p, attrs: { registration_no: p.registration_no } }));
      const check = evaluate(db, {
        date: t.date, target: t.target, lot_ids: t.lots.map((l: any) => l.lot_id), variety_code: t.variety_code, products,
        treated_amount: reg.treated_amount, treated_unit: reg.treated_unit, given_preharvest: reg.preharvest_days, exclude: id,
      });
      run(db, 'UPDATE phyto_treatments SET checks = ? WHERE id = ?', JSON.stringify([...check.blocking, ...check.warnings]), id);
      warnings.push(...check.blocking, ...check.warnings);
    }
    return { id, warnings };
  });
}

/** Storia dei dati del registro di un trattamento: chi, quando, valore prima e dopo, motivo */
export function treatmentChanges(db: DB, id: number) {
  return all(db, "SELECT c.field, c.before, c.after, c.at, c.note, u.full_name user_name FROM change_log c LEFT JOIN users u ON u.id = c.user_id WHERE c.table_name = 'phyto_treatments' AND c.record_id = ? ORDER BY c.id", String(id))
    .map((c) => {
      const [k, rest] = String(c.field).split(/:(.*)/s);
      return { ...c, label: k === 'area' ? `Superficie ${rest}` : k === 'reg' ? `N. di registrazione di ${rest}` : FIELD_LABELS[k] ?? k } as any;
    });
}

const TREATMENT_SELECT = `SELECT t.*, o.operator, o.reversed_by, sv.botanical_name seed_name, sv.eppo_code seed_eppo, o.recorded_at, u.full_name user_name, r.name recipe_name,
    po.name operator_name, po.license_no op_license_now, po.license_expires op_expires_now,
    ro.date reversed_date, ro.notes reversed_reason, ru.full_name reversed_user
  FROM phyto_treatments t JOIN operations o ON o.id = t.op_id LEFT JOIN users u ON u.id = t.created_by
  LEFT JOIN phyto_recipes r ON r.id = t.recipe_id
  LEFT JOIN varieties sv ON sv.code = t.variety_code
  LEFT JOIN phyto_operators po ON po.id = t.operator_id
  LEFT JOIN operations ro ON ro.id = o.reversed_by LEFT JOIN users ru ON ru.id = ro.user_id`;

const reasonFrom = (db: DB) => Number(one(db, "SELECT value FROM settings WHERE key = 'reason_required_after'")?.value ?? 0);

function decorate(db: DB, { operator_name, op_license_now, op_expires_now, seed_name, seed_eppo, checks, ...row }: any) {
  // Il patentino di quel giorno; se allora mancava in anagrafica, quello aggiunto dopo
  const t = { ...row, operator: operator_name ?? row.operator, operator_license: row.operator_license ?? op_license_now ?? null, operator_license_expires: row.operator_license ? row.operator_license_expires : op_expires_now ?? null };
  const lots: any[] = all(
    db,
    `SELECT tl.lot_id, tl.pcs, tl.areas, l.code, l.article_code, v.botanical_name, v.eppo_code
       FROM phyto_treatment_lots tl JOIN lots l ON l.id = tl.lot_id JOIN articles a ON a.code = l.article_code JOIN varieties v ON v.code = a.variety_code
      WHERE tl.treatment_id = ? ORDER BY l.code`,
    t.id,
  ).map((l) => ({ ...l, short_code: shortLotCode(l.code) }));
  const crop = t.variety_code ? { code: t.variety_code, botanical_name: seed_name, eppo_code: seed_eppo } : null;
  const products: any[] = all(db, 'SELECT tp.*, m.description, m.unit, m.attrs FROM phyto_treatment_products tp JOIN materials m ON m.id = tp.material_id WHERE tp.treatment_id = ? ORDER BY tp.id', t.id)
    .map(({ attrs, ...p }) => {
      const a = JSON.parse(attrs || '{}');
      const rate = doseRate(p.qty, p.unit, t.treated_amount, t.treated_unit);
      return {
        ...p, description: p.product_name ?? p.description, registration_no: p.registration_no || a.registration_no || null, active_ingredient: p.active_ingredient || a.active_ingredient || null,
        dose: p.dose ?? doseLabel(p), concentration: a.concentration ?? null,
        rate, rate_sqm: ratePerSqm(rate),
      };
    });
  const areas: any[] = all(db, 'SELECT l.id, l.code, l.type, l.sqm total_sqm, l.cadastral_ref, l.pcg_ref, ta.sqm FROM phyto_treatment_areas ta JOIN locations l ON l.id = ta.location_id WHERE ta.treatment_id = ?', t.id)
    .sort((a, b) => naturalCompare(a.code, b.code));
  const late = daysBetween(t.date, t.recorded_at);
  return {
    ...t,
    status: t.reversed_by ? 'stornato' : 'eseguito',
    lots,
    /** Solo per le sementi: la pianta, al posto dei lotti */
    crop,
    products,
    areas,
    changes: Number(one(db, "SELECT COUNT(*) c FROM change_log WHERE table_name = 'phyto_treatments' AND record_id = ?", String(t.id)).c),
    // Segnalazioni che restano nel registro
    alerts: [
      late > REGISTER_DAYS && `registrato dopo ${late} giorni`,
      t.operator_license_expires && t.operator_license_expires < t.date && 'patentino scaduto quel giorno',
      ...(JSON.parse(checks || '[]') as string[]),
      t.override_reason && `motivo scritto: ${t.override_reason}`,
    ].filter(Boolean) as string[],
    missing: t.reversed_by ? [] : [
      ...missingRegisterData({ treated_amount: t.treated_amount, treated_unit: t.treated_unit, products, lots: crop ? [crop] : lots, areas, operator_license: t.operator_license, subject: t.subject }),
      // QA-R4: solo per i trattamenti registrati dopo l'introduzione di motivo e gruppo
      ...(t.id > reasonFrom(db) ? [!t.reason && 'motivo', !t.adversity_group && 'gruppo di avversità'].filter(Boolean) as string[] : []),
    ],
    reason_label: t.reason ? TREATMENT_REASONS[t.reason as keyof typeof TREATMENT_REASONS] : null,
    adversity_label: adversityText(t.adversity_group, t.adversity) || t.target,
    closed: !t.reversed_by && t.reentry_until && t.reentry_until > localIso() ? t.reentry_until : null,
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
export function treatmentsForRegister(db: DB, f: { from: string; to: string; site?: string | null; location_id?: number | null; variety?: string | null; reversed?: boolean }) {
  return all(
    db,
    `${TREATMENT_SELECT} WHERE t.date >= ? AND t.date <= ? ${f.site ? 'AND t.site_code = ?' : ''} ${f.reversed ? '' : 'AND o.reversed_by IS NULL'}
      ${f.location_id ? 'AND EXISTS (SELECT 1 FROM phyto_treatment_areas x WHERE x.treatment_id = t.id AND x.location_id = ?)' : ''}
      ${f.variety ? 'AND (t.variety_code = ? OR EXISTS (SELECT 1 FROM phyto_treatment_lots x JOIN lots l ON l.id = x.lot_id JOIN articles a ON a.code = l.article_code WHERE x.treatment_id = t.id AND a.variety_code = ?))' : ''}
      ORDER BY t.date, t.start_time, t.id`,
    f.from, f.to, ...(f.site ? [f.site] : []), ...(f.location_id ? [f.location_id] : []), ...(f.variety ? [f.variety, f.variety] : []),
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
  const ancestors = lineage(db, lotId).slice(1).map((x) => {
    const l = one(db, 'SELECT code, article_code FROM lots WHERE id = ?', x.id);
    return { id: x.id, code: l.code as string, short_code: shortLotCode(l.code), article_code: l.article_code as string, generation: x.generation, until: x.until, treatments: forLot(x.id).filter((t) => t.date <= x.until) };
  });
  return { own, ancestors: ancestors.filter((a) => a.treatments.length), preharvest_until: waitingUntil(db, lotId)?.until ?? null };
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
