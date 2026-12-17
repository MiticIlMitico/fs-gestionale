// Parco macchine: anagrafica, stati e sedi, contatori, manutenzioni, scadenze (docs/specifiche/specifiche-parco-macchine.md §2–§6)
import { DB, all, one, run, insert, tx } from '../db.js';
import { User, Permission, requirePerm, requireAny, can, fail, AppError } from '../domain/permissions.js';
import {
  VehicleType, vehicleCode, normPlate, Reading, absoluteSeries, absoluteOf, readingProblem, readingJump, planDue, dueState, dateState,
  addDays, addMonthsToDate, DueState,
} from '../domain/fleet.js';
import { checkDate, nowIso, today, logChange } from './core.js';
import { getSetting, setSetting } from './indirect.js';
import { ensureParty, partyName } from './parties.js';

export const FLEET_PERMS: Permission[] = [
  'mezzi_vedi', 'mezzi_anagrafica', 'mezzi_chiusura', 'mezzi_letture', 'mezzi_guasti', 'mezzi_interventi', 'mezzi_piani',
  'mezzi_scadenze', 'spese_documenti', 'spese_senza_documento', 'mezzi_storni', 'mezzi_costi', 'mezzi_trimestre', 'mezzi_impostazioni',
];
export const requireFleetView = (u: User) => requireAny(u, FLEET_PERMS);

export const CLOSED_STATES = ['venduto', 'rottamato', 'restituito'];
export const STATUS_LABEL: Record<string, string> = { attivo: 'Attivo', fermo: 'Fermo', venduto: 'Venduto', rottamato: 'Rottamato', restituito: 'Restituito' };
export const JOB_TYPES = { ordinaria: 'Manutenzione ordinaria', riparazione: 'Riparazione', pneumatici: 'Pneumatici', revisione: 'Revisione o verifica', altro: 'Altro' } as const;
export const FUELS = ['gasolio', 'benzina', 'elettrico', 'GPL', 'metano', 'nessuna'];
export const OWNERSHIP = { proprieta: 'Proprietà', leasing: 'Leasing', noleggio: 'Noleggio' } as const;

// ------------------------------------------------------------------ Impostazioni (§4, §6.3)

export function fleetSettings(db: DB) {
  return {
    no_reading_days: Number(getSetting(db, 'fleet_no_reading_days', '30')),
    jump_km_day: Number(getSetting(db, 'fleet_jump_km_day', '1000')),
    jump_hours_day: Number(getSetting(db, 'fleet_jump_hours_day', '24')),
  };
}
export function saveFleetSettings(db: DB, user: User, inp: Partial<ReturnType<typeof fleetSettings>>) {
  requirePerm(user, 'mezzi_impostazioni');
  const before = fleetSettings(db);
  tx(db, () => {
    for (const k of ['no_reading_days', 'jump_km_day', 'jump_hours_day'] as const) {
      if (inp[k] === undefined) continue;
      const v = Number(inp[k]);
      if (!(v > 0)) fail('Le soglie devono essere numeri maggiori di zero');
      if (v !== before[k]) {
        setSetting(db, `fleet_${k}`, String(v));
        logChange(db, user, 'settings', `fleet_${k}`, 'value', before[k], v);
      }
    }
  });
  return fleetSettings(db);
}

export const listCategories = (db: DB) => all(db, 'SELECT c.*, (SELECT COUNT(*) FROM vehicles v WHERE v.category_id = c.id) vehicles FROM vehicle_categories c ORDER BY c.type DESC, c.name');
export function saveCategory(db: DB, user: User, inp: { id?: number; name: string; type: string; active?: boolean }) {
  requirePerm(user, 'mezzi_impostazioni');
  const name = String(inp.name ?? '').trim();
  if (!name) fail('Indica il nome della categoria');
  if (inp.type !== 'MZ' && inp.type !== 'AT') fail('Tipo non valido: MZ (mezzo) o AT (attrezzatura)');
  return tx(db, () => {
    if (inp.id) {
      const c = one(db, 'SELECT * FROM vehicle_categories WHERE id = ?', inp.id);
      if (!c) fail('Categoria non trovata', 404);
      if (c.type !== inp.type && one(db, 'SELECT 1 FROM vehicles WHERE category_id = ?', c.id)) fail('La categoria ha già dei mezzi: il tipo non si cambia');
      run(db, 'UPDATE vehicle_categories SET name = ?, type = ?, active = ? WHERE id = ?', name, inp.type, inp.active === false ? 0 : 1, c.id);
      if (c.name !== name) logChange(db, user, 'vehicle_categories', c.id, 'name', c.name, name);
      return c.id as number;
    }
    return insert(db, 'vehicle_categories', { name, type: inp.type });
  });
}
/** Categorie dei costi dei mezzi; quelle «generali» (Commercialista §4.2) servono solo all'archivio delle fatture ricevute */
export const listExpenseCategories = (db: DB, scope: 'mezzi' | 'generale' = 'mezzi') => all(db, 'SELECT * FROM expense_categories WHERE scope = ? ORDER BY id', scope);
export function saveExpenseCategory(db: DB, user: User, inp: { id?: number; name: string; active?: boolean }) {
  requirePerm(user, 'mezzi_impostazioni');
  const name = String(inp.name ?? '').trim();
  if (!name) fail('Indica il nome della categoria di spesa');
  return tx(db, () => {
    if (inp.id) {
      const c = one(db, 'SELECT * FROM expense_categories WHERE id = ?', inp.id);
      if (!c) fail('Categoria non trovata', 404);
      run(db, 'UPDATE expense_categories SET name = ?, active = ? WHERE id = ?', name, inp.active === false ? 0 : 1, c.id);
      if (c.name !== name) logChange(db, user, 'expense_categories', c.id, 'name', c.name, name);
      return c.id as number;
    }
    return insert(db, 'expense_categories', { name });
  });
}
export const listDeadlineTypes = (db: DB) => all(db, 'SELECT * FROM deadline_types ORDER BY id');
/** PM-R15: periodicità e preavvisi sono dati, non regole di legge */
export function saveDeadlineType(db: DB, user: User, inp: { id?: number; name: string; months?: number | null; lead_days?: number; notes?: string; active?: boolean }) {
  requirePerm(user, 'mezzi_impostazioni');
  const name = String(inp.name ?? '').trim();
  if (!name) fail('Indica il nome del tipo di scadenza');
  const months = inp.months == null || (inp.months as any) === '' ? null : Number(inp.months);
  if (months != null && !(months > 0 && Number.isInteger(months))) fail('Periodicità in mesi non valida');
  const lead = inp.lead_days == null || (inp.lead_days as any) === '' ? 30 : Number(inp.lead_days);
  if (!(lead >= 0)) fail('Preavviso non valido');
  return tx(db, () => {
    const row = { name, months, lead_days: lead, notes: inp.notes?.trim() || null, active: inp.active === false ? 0 : 1 };
    if (inp.id) {
      const t = one(db, 'SELECT * FROM deadline_types WHERE id = ?', inp.id);
      if (!t) fail('Tipo non trovato', 404);
      for (const [k, v] of Object.entries(row)) if ((t[k] ?? null) !== (v ?? null)) logChange(db, user, 'deadline_types', t.id, k, t[k], v);
      run(db, 'UPDATE deadline_types SET name = ?, months = ?, lead_days = ?, notes = ?, active = ? WHERE id = ?', row.name, row.months, row.lead_days, row.notes, row.active, t.id);
      return t.id as number;
    }
    return insert(db, 'deadline_types', row);
  });
}

// ------------------------------------------------------------------ Mezzi (§2, §3)

export function getVehicle(db: DB, idOrCode: number | string) {
  const v = typeof idOrCode === 'number' || /^\d+$/.test(String(idOrCode))
    ? one(db, 'SELECT * FROM vehicles WHERE id = ?', Number(idOrCode))
    : one(db, 'SELECT * FROM vehicles WHERE code = ?', String(idOrCode).toUpperCase());
  if (!v) fail('Mezzo non trovato', 404);
  return v;
}
export const isClosed = (v: any) => CLOSED_STATES.includes(v.status);
/** PM-R4: dopo la data di chiusura non si registra niente */
export function ensureOpenOn(v: any, date: string, what: string) {
  if (isClosed(v) && v.closed_on && date > v.closed_on)
    fail(`${v.code} è ${v.status} dal ${itDate(v.closed_on)}: non si registrano ${what} con data successiva (PM-R4)`);
}
export const siteOn = (db: DB, vehicleId: number, date: string): string | null =>
  one(db, 'SELECT site_code FROM vehicle_sites WHERE vehicle_id = ? AND from_date <= ? AND (to_date IS NULL OR to_date >= ?) ORDER BY from_date DESC LIMIT 1', vehicleId, date, date)?.site_code ?? null;
export const currentSite = (db: DB, vehicleId: number) => one(db, 'SELECT site_code FROM vehicle_sites WHERE vehicle_id = ? AND to_date IS NULL', vehicleId)?.site_code ?? null;

const VEHICLE_FIELDS = [
  'description', 'internal_name', 'plated', 'plate', 'chassis', 'brand', 'model', 'year', 'registration_date', 'fuel', 'power_kw', 'capacity_kg',
  'mass_kg', 'tank_l', 'tyres', 'tech_notes', 'entry_date', 'ownership', 'supplier_id', 'purchase_price', 'purchase_doc', 'lease_company',
  'lease_installment', 'lease_period', 'lease_end', 'category_id',
] as const;
const NUMERIC = new Set(['year', 'power_kw', 'capacity_kg', 'mass_kg', 'tank_l', 'purchase_price', 'lease_installment', 'supplier_id', 'category_id']);
const DATES = new Set(['registration_date', 'entry_date', 'lease_end']);

function cleanFields(db: DB, user: User, inp: any, type: string) {
  const out: Record<string, any> = {};
  for (const k of VEHICLE_FIELDS) {
    if (!(k in inp)) continue;
    let v = inp[k];
    if (typeof v === 'string') v = v.trim();
    if (v === '' || v === undefined) v = null;
    if (k === 'plated') v = v ? 1 : 0;
    else if (NUMERIC.has(k) && v != null) {
      v = Number(v);
      if (!Number.isFinite(v) || v < 0) fail(`Valore non valido: ${FIELD_LABEL[k] ?? k}`);
    } else if (DATES.has(k) && v != null) v = checkDate(v, FIELD_LABEL[k]);
    out[k] = v;
  }
  if (out.fuel && !FUELS.includes(out.fuel)) fail('Alimentazione non valida');
  if (out.ownership && !(out.ownership in OWNERSHIP)) fail('Possesso non valido: proprietà, leasing o noleggio');
  if ('category_id' in out) {
    const c = one(db, 'SELECT * FROM vehicle_categories WHERE id = ?', out.category_id);
    if (!c) fail('Scegli la categoria');
    if (c.type !== type) fail(`La categoria «${c.name}» è per ${c.type === 'MZ' ? 'i mezzi' : 'le attrezzature'}`);
  }
  if (inp.supplier_name && !out.supplier_id) out.supplier_id = ensureParty(db, user, { name: inp.supplier_name }, 'supplier');
  if ('plate' in out) out.plate = out.plate ? String(out.plate).toUpperCase() : null;
  return out;
}

/** PM-R3: targa unica tra i mezzi non chiusi */
function checkPlate(db: DB, plate: string | null, exceptId = 0) {
  const pn = normPlate(plate);
  if (!pn) return null;
  const dup = all(db, "SELECT code, plate_norm FROM vehicles WHERE id <> ? AND status NOT IN ('venduto','rottamato','restituito')", exceptId).find((v) => v.plate_norm === pn);
  if (dup) fail(`La targa ${plate} è già di ${dup.code}, che non è chiuso (PM-R3)`);
  return pn;
}

/** PM-R1, PM-R2: codice progressivo per tipo, mai riusato; pochi campi obbligatori */
export function createVehicle(db: DB, user: User, inp: any) {
  requirePerm(user, 'mezzi_anagrafica');
  const type = inp.type as VehicleType;
  if (type !== 'MZ' && type !== 'AT') fail('Scegli il tipo: mezzo (MZ) o attrezzatura (AT)');
  if (!String(inp.description ?? '').trim()) fail('Scrivi la descrizione: marca e modello, o un testo libero');
  if (!inp.category_id) fail('Scegli la categoria');
  if (!one(db, 'SELECT 1 FROM sites WHERE code = ? AND archived = 0', inp.site_code)) fail('Scegli la sede assegnata');
  if (inp.unit !== 'km' && inp.unit !== 'ore') fail('Scegli l\'unità del contatore: km oppure ore');
  const rDate = checkDate(inp.reading_date, 'Data della lettura iniziale');
  if (rDate > today()) fail('La lettura iniziale non può avere una data futura');
  const rVal = Number(inp.reading_value);
  if (inp.reading_value === '' || inp.reading_value == null || !(rVal >= 0)) fail('Indica la lettura iniziale (km o ore), anche 0');
  return tx(db, () => {
    const f = cleanFields(db, user, inp, type);
    const plate_norm = checkPlate(db, f.plate ?? null);
    const seq = Number(one(db, 'SELECT COALESCE(MAX(seq), 0) m FROM vehicles WHERE type = ?', type).m) + 1;
    if (seq > 999) fail(`Numerazione ${type} esaurita`);
    const code = vehicleCode(type, seq);
    const id = insert(db, 'vehicles', { ...f, code, type, seq, unit: inp.unit, plate_norm, status: 'attivo', created_at: nowIso(), created_by: user.id });
    const from = f.entry_date && f.entry_date < rDate ? f.entry_date : rDate;
    insert(db, 'vehicle_sites', { vehicle_id: id, site_code: inp.site_code, from_date: from, user_id: user.id, at: nowIso() });
    insert(db, 'vehicle_states', { vehicle_id: id, status: 'attivo', from_date: from, user_id: user.id, at: nowIso() });
    insert(db, 'vehicle_readings', { vehicle_id: id, date: rDate, value: rVal, origin: 'iniziale', user_id: user.id, at: nowIso() });
    if (inp.template_id) applyTemplateInner(db, id, Number(inp.template_id));
    return { id, code };
  });
}

export function updateVehicle(db: DB, user: User, id: number, inp: any) {
  requirePerm(user, 'mezzi_anagrafica');
  return tx(db, () => {
    const v = getVehicle(db, id);
    const f = cleanFields(db, user, inp, v.type);
    if ('description' in f && !f.description) fail('La descrizione è obbligatoria');
    if ('category_id' in f && !f.category_id) fail('Scegli la categoria');
    if ('plate' in f) f.plate_norm = isClosed(v) ? normPlate(f.plate) || null : checkPlate(db, f.plate, v.id);
    // PM-R6: unità del contatore
    if (inp.unit && inp.unit !== v.unit) {
      if (inp.unit !== 'km' && inp.unit !== 'ore') fail('Unità non valida');
      const others = one(db, "SELECT COUNT(*) n FROM vehicle_readings WHERE vehicle_id = ? AND origin <> 'iniziale' AND reversed_at IS NULL", v.id).n;
      if (others > 0) {
        if (!user.is_admin) fail('Ci sono già letture oltre quella iniziale: l\'unità del contatore la cambia solo l\'amministratore, con una causale (PM-R6)');
        if (!String(inp.reason ?? '').trim()) fail('Scrivi la causale del cambio di unità (PM-R6)');
      }
      f.unit = inp.unit;
    }
    const changed = Object.entries(f).filter(([k, val]) => (v[k] ?? null) !== (val ?? null));
    for (const [k, val] of changed) if (k !== 'plate_norm') logChange(db, user, 'vehicles', v.code, k, v[k], val, inp.reason?.trim() || undefined);
    if (changed.length) run(db, `UPDATE vehicles SET ${changed.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, ...changed.map(([, val]) => val), v.id);
    return { id: v.id, changed: changed.map(([k]) => k).filter((k) => k !== 'plate_norm') };
  });
}

/** §3.3: fermo, ritorno attivo, chiusura (venduto, rottamato, restituito) */
export function setVehicleStatus(db: DB, user: User, id: number, inp: { status: string; date: string; reason?: string; expected_end?: string; buyer?: string; price?: number; document?: string }) {
  const date = checkDate(inp.date);
  if (CLOSED_STATES.includes(inp.status)) requirePerm(user, 'mezzi_chiusura');
  else requireAny(user, ['mezzi_chiusura', 'mezzi_guasti', 'mezzi_anagrafica', 'mezzi_interventi']);
  if (!['attivo', 'fermo', ...CLOSED_STATES].includes(inp.status)) fail('Stato non valido');
  return tx(db, () => {
    const v = getVehicle(db, id);
    if (isClosed(v)) fail(`${v.code} è già ${v.status}: un mezzo chiuso non cambia stato`);
    if (v.status === inp.status) fail(`${v.code} è già ${v.status}`);
    if (date > today()) fail('La data non può essere futura');
    const cur = one(db, 'SELECT * FROM vehicle_states WHERE vehicle_id = ? AND to_date IS NULL ORDER BY id DESC LIMIT 1', v.id);
    if (cur && date < cur.from_date) fail(`La data viene prima dell'ultimo cambio di stato (${itDate(cur.from_date)})`);
    const data: Record<string, any> = {};
    if (inp.status === 'fermo') {
      if (!inp.reason?.trim()) fail('Scrivi il motivo del fermo');
      if (inp.expected_end) data.expected_end = checkDate(inp.expected_end, 'Fine prevista');
    }
    if (inp.status === 'venduto') {
      if (!inp.buyer?.trim()) fail('Indica l\'acquirente');
      data.buyer = inp.buyer!.trim();
      if (inp.price != null && (inp.price as any) !== '') data.price = Number(inp.price);
    }
    if (inp.status === 'rottamato' && inp.document?.trim()) data.document = inp.document.trim();
    if (CLOSED_STATES.includes(inp.status)) {
      // Nessuna registrazione dopo la chiusura (PM-R4)
      const after = one(
        db,
        `SELECT (SELECT COUNT(*) FROM vehicle_readings WHERE vehicle_id = ? AND date > ? AND reversed_at IS NULL)
              + (SELECT COUNT(*) FROM fleet_jobs WHERE vehicle_id = ? AND date > ?)
              + (SELECT COUNT(*) FROM fleet_costs WHERE vehicle_id = ? AND date > ?) n`,
        v.id, date, v.id, date, v.id, date,
      ).n;
      if (after) fail(`Ci sono letture, interventi o spese con data dopo il ${itDate(date)}: la chiusura deve venire dopo l'ultima registrazione`);
    }
    if (cur) run(db, 'UPDATE vehicle_states SET to_date = ? WHERE id = ?', addDays(date, -1) < cur.from_date ? cur.from_date : addDays(date, -1), cur.id);
    insert(db, 'vehicle_states', { vehicle_id: v.id, status: inp.status, from_date: date, expected_end: data.expected_end ?? null, reason: inp.reason?.trim() || null, data: JSON.stringify(data), user_id: user.id, at: nowIso() });
    run(db, 'UPDATE vehicles SET status = ?, closed_on = ? WHERE id = ?', inp.status, CLOSED_STATES.includes(inp.status) ? date : null, v.id);
    logChange(db, user, 'vehicles', v.code, 'status', v.status, inp.status, inp.reason?.trim() || undefined);
    let cancelled = 0;
    if (CLOSED_STATES.includes(inp.status)) {
      // PM-R4: le scadenze aperte si annullano
      cancelled = Number(run(db, "UPDATE fleet_deadlines SET status = 'annullata', cancel_reason = ?, closed_at = ? WHERE vehicle_id = ? AND status = 'aperta'", `Mezzo ${inp.status}`, nowIso(), v.id).changes);
      run(db, 'UPDATE vehicle_sites SET to_date = ? WHERE vehicle_id = ? AND to_date IS NULL', date, v.id);
    }
    return { status: inp.status, cancelled_deadlines: cancelled };
  });
}

/** PM-R5: una sola sede aperta; la precedente si chiude il giorno prima */
export function changeSite(db: DB, user: User, id: number, inp: { site_code: string; from_date: string }) {
  requirePerm(user, 'mezzi_chiusura');
  const from = checkDate(inp.from_date, 'Data del cambio di sede');
  return tx(db, () => {
    const v = getVehicle(db, id);
    if (isClosed(v)) fail(`${v.code} è ${v.status}: la sede non si cambia`);
    if (!one(db, 'SELECT 1 FROM sites WHERE code = ? AND archived = 0', inp.site_code)) fail('Sede inesistente');
    const cur = one(db, 'SELECT * FROM vehicle_sites WHERE vehicle_id = ? AND to_date IS NULL', v.id);
    if (cur?.site_code === inp.site_code) fail(`${v.code} è già assegnato a ${inp.site_code}`);
    if (cur && from <= cur.from_date) fail(`La nuova assegnazione deve partire dopo il ${itDate(cur.from_date)}, inizio di quella attuale`);
    if (cur) run(db, 'UPDATE vehicle_sites SET to_date = ? WHERE id = ?', addDays(from, -1), cur.id);
    insert(db, 'vehicle_sites', { vehicle_id: v.id, site_code: inp.site_code, from_date: from, user_id: user.id, at: nowIso() });
    logChange(db, user, 'vehicles', v.code, 'sede', cur?.site_code, inp.site_code, `Dal ${itDate(from)}`);
    return { site_code: inp.site_code, from_date: from };
  });
}

// ------------------------------------------------------------------ Letture (§4)

export const vehicleReadings = (db: DB, vehicleId: number): (Reading & { id: number })[] =>
  all(db, 'SELECT * FROM vehicle_readings WHERE vehicle_id = ? AND reversed_at IS NULL ORDER BY date, id', vehicleId);

/** Valore attuale del contatore = ultima lettura (§4), sulla scala del contatore montato */
export function currentReading(db: DB, vehicleId: number) {
  const rs = vehicleReadings(db, vehicleId);
  if (!rs.length) return null;
  const s = absoluteSeries(rs);
  const last = s[s.length - 1];
  return { date: last.date, value: last.r.origin === 'sostituzione' ? Number(last.r.new_value) : last.r.value, abs: last.abs };
}

function insertReading(db: DB, user: User, v: any, inp: { date: string; value: number; origin: string; new_value?: number | null; notes?: string; confirm?: boolean }) {
  const date = checkDate(inp.date, 'Data della lettura');
  ensureOpenOn(v, date, 'letture');
  const value = Number(inp.value);
  const rs = vehicleReadings(db, v.id);
  const problem = readingProblem(rs, date, value, today(), v.unit);
  if (problem) fail(problem);
  if (inp.origin === 'sostituzione') {
    const nv = Number(inp.new_value);
    if (inp.new_value == null || (inp.new_value as any) === '' || !(nv >= 0)) fail('Indica il valore iniziale del nuovo contatore');
    // Dopo una sostituzione le letture successive già registrate devono restare coerenti
    const later = rs.filter((r) => r.date > date);
    if (later.length) fail('Ci sono letture con data successiva: la sostituzione va registrata prima di quelle');
  } else if (!inp.confirm) {
    const s = fleetSettings(db);
    const jump = readingJump(rs, date, value, v.unit === 'km' ? s.jump_km_day : s.jump_hours_day);
    if (jump) throw new AppError(409, `Salto anomalo: +${fmt(jump.delta)} ${v.unit} in ${jump.days === 1 ? '1 giorno' : `${jump.days} giorni`}, oltre la soglia di ${fmt(v.unit === 'km' ? s.jump_km_day : s.jump_hours_day)} ${v.unit} al giorno. Controlla il valore e conferma (PM-R8)`);
  }
  return insert(db, 'vehicle_readings', {
    vehicle_id: v.id, date, value, origin: inp.origin, new_value: inp.origin === 'sostituzione' ? Number(inp.new_value) : null,
    notes: inp.notes?.trim() || null, user_id: user.id, at: nowIso(),
  });
}

export function addReading(db: DB, user: User, vehicleId: number, inp: { date: string; value: number; origin?: string; notes?: string; confirm?: boolean }) {
  requirePerm(user, 'mezzi_letture');
  const origin = inp.origin === 'rifornimento' ? 'rifornimento' : 'manuale';
  return tx(db, () => {
    const v = getVehicle(db, vehicleId);
    const id = insertReading(db, user, v, { ...inp, origin });
    const todos = syncPlanTodos(db, v.id);
    return { id, created_todos: todos };
  });
}

/** §4: sostituzione o azzeramento del contatore: valore finale del vecchio e iniziale del nuovo (PM-R7, PM-R9) */
export function replaceCounter(db: DB, user: User, vehicleId: number, inp: { date: string; old_final: number; new_start: number; notes?: string }) {
  requirePerm(user, 'mezzi_letture');
  return tx(db, () => {
    const v = getVehicle(db, vehicleId);
    const id = insertReading(db, user, v, { date: inp.date, value: inp.old_final, origin: 'sostituzione', new_value: inp.new_start, notes: inp.notes || 'Sostituzione del contatore' });
    logChange(db, user, 'vehicles', v.code, 'contatore', inp.old_final, inp.new_start, `Sostituzione del contatore il ${itDate(inp.date)}`);
    return { id };
  });
}

/** Una lettura sbagliata si storna (resta visibile come stornata), mai si modifica */
export function reverseReading(db: DB, user: User, readingId: number, reason: string) {
  requirePerm(user, 'mezzi_letture');
  if (!String(reason ?? '').trim()) fail('Scrivi il motivo dello storno');
  return tx(db, () => {
    const r = one(db, 'SELECT * FROM vehicle_readings WHERE id = ?', readingId);
    if (!r) fail('Lettura non trovata', 404);
    if (r.reversed_at) fail('Lettura già stornata');
    if (r.origin === 'iniziale') fail('La lettura iniziale non si storna: correggi il mezzo con l\'amministratore');
    if (one(db, 'SELECT 1 FROM fleet_jobs WHERE reading_id = ?', r.id)) fail('Questa lettura è di un intervento: si corregge con l\'intervento');
    run(db, 'UPDATE vehicle_readings SET reversed_at = ?, reversed_by = ?, reversed_reason = ? WHERE id = ?', nowIso(), user.id, reason.trim(), r.id);
    logChange(db, user, 'vehicle_readings', r.id, 'stornata', null, `${r.value}`, reason.trim());
    return { ok: true };
  });
}

// ------------------------------------------------------------------ Piano di manutenzione (§5.1)

function cleanPlanItem(inp: any) {
  const n = (v: any) => (v === '' || v == null ? null : Number(v));
  const item = {
    description: String(inp.description ?? '').trim(),
    interval_units: n(inp.interval_units), interval_months: n(inp.interval_months), lead_units: n(inp.lead_units), lead_days: n(inp.lead_days),
  };
  if (!item.description) fail('Scrivi la descrizione della voce');
  if (item.interval_units == null && item.interval_months == null) fail('Indica un intervallo nell\'unità del contatore, in mesi o tutti e due');
  for (const [k, v] of Object.entries(item)) if (k !== 'description' && v != null && !(Number(v) >= 0)) fail('Intervalli e preavvisi devono essere numeri, zero o più');
  if (item.interval_units === 0 || item.interval_months === 0) fail('L\'intervallo deve essere maggiore di zero');
  if (item.interval_months != null && !Number.isInteger(item.interval_months)) fail('I mesi devono essere un numero intero');
  return item;
}
export function savePlanItem(db: DB, user: User, inp: any) {
  requirePerm(user, 'mezzi_piani');
  return tx(db, () => {
    const item = cleanPlanItem(inp);
    if (inp.id) {
      const p = one(db, 'SELECT * FROM plan_items WHERE id = ?', inp.id);
      if (!p) fail('Voce non trovata', 404);
      for (const [k, v] of Object.entries(item)) if ((p[k] ?? null) !== (v ?? null)) logChange(db, user, 'plan_items', p.id, k, p[k], v);
      run(db, 'UPDATE plan_items SET description = ?, interval_units = ?, interval_months = ?, lead_units = ?, lead_days = ?, active = ? WHERE id = ?',
        item.description, item.interval_units, item.interval_months, item.lead_units, item.lead_days, inp.active === false ? 0 : 1, p.id);
      syncPlanTodos(db, p.vehicle_id);
      return p.id as number;
    }
    const v = getVehicle(db, Number(inp.vehicle_id));
    if (isClosed(v)) fail(`${v.code} è ${v.status}`);
    const id = insert(db, 'plan_items', { vehicle_id: v.id, ...item });
    syncPlanTodos(db, v.id);
    return id;
  });
}

export function listTemplates(db: DB) {
  return all(db, 'SELECT t.*, c.name category_name FROM plan_templates t LEFT JOIN vehicle_categories c ON c.id = t.category_id WHERE t.archived = 0 ORDER BY t.name')
    .map((t) => ({ ...t, items: all(db, 'SELECT * FROM plan_template_items WHERE template_id = ? ORDER BY id', t.id) }));
}
export function saveTemplate(db: DB, user: User, inp: { id?: number; name: string; category_id?: number | null; items: any[]; archived?: boolean }) {
  requirePerm(user, 'mezzi_piani');
  const name = String(inp.name ?? '').trim();
  if (!name) fail('Dai un nome al modello');
  const items = (inp.items ?? []).map(cleanPlanItem);
  if (!items.length && !inp.archived) fail('Aggiungi almeno una voce al modello');
  return tx(db, () => {
    let id = inp.id;
    if (id) {
      if (!one(db, 'SELECT 1 FROM plan_templates WHERE id = ?', id)) fail('Modello non trovato', 404);
      run(db, 'UPDATE plan_templates SET name = ?, category_id = ?, archived = ? WHERE id = ?', name, inp.category_id || null, inp.archived ? 1 : 0, id);
      run(db, 'DELETE FROM plan_template_items WHERE template_id = ?', id); // le voci del modello non sono registrazioni: i piani dei mezzi restano com'erano
      logChange(db, user, 'plan_templates', id, 'voci', null, items.map((i: any) => i.description).join(', '));
    } else id = insert(db, 'plan_templates', { name, category_id: inp.category_id || null });
    for (const it of items) insert(db, 'plan_template_items', { template_id: id, ...it });
    return id!;
  });
}
function applyTemplateInner(db: DB, vehicleId: number, templateId: number) {
  const items = all(db, 'SELECT * FROM plan_template_items WHERE template_id = ?', templateId);
  if (!items.length) fail('Modello non trovato o senza voci');
  for (const it of items)
    insert(db, 'plan_items', { vehicle_id: vehicleId, description: it.description, interval_units: it.interval_units, interval_months: it.interval_months, lead_units: it.lead_units, lead_days: it.lead_days, template_id: templateId });
  return items.length;
}
/** §5.1: il modello si copia nel piano del mezzo; dopo, il piano si modifica da solo */
export function applyTemplate(db: DB, user: User, inp: { template_id: number; vehicle_ids: number[] }) {
  requirePerm(user, 'mezzi_piani');
  return tx(db, () => {
    let n = 0;
    for (const vid of inp.vehicle_ids ?? []) {
      const v = getVehicle(db, Number(vid));
      if (isClosed(v)) fail(`${v.code} è ${v.status}`);
      n += applyTemplateInner(db, v.id, Number(inp.template_id));
      syncPlanTodos(db, v.id);
    }
    return { items: n };
  });
}

/** Base della voce: ultimo intervento fatto su quella voce, altrimenti la lettura iniziale (PM-R10) */
function itemBase(db: DB, item: any, readings: Reading[]) {
  const job = one(db, 'SELECT j.date, j.reading, j.reading_id FROM fleet_job_items ji JOIN fleet_jobs j ON j.id = ji.job_id WHERE ji.plan_item_id = ? ORDER BY j.date DESC, j.id DESC LIMIT 1', item.id);
  if (job) {
    const abs = job.reading != null ? absoluteOf(readings.filter((r: any) => r.id !== job.reading_id), job.date, Number(job.reading)) : null;
    return { date: job.date, abs: abs ?? absoluteOf(readings, job.date, 0), value: job.reading, from: 'intervento' as const };
  }
  const init = readings.find((r) => r.origin === 'iniziale') ?? readings[0];
  return init ? { date: init.date, abs: init.value, value: init.value, from: 'iniziale' as const } : { date: today(), abs: 0, value: 0, from: 'iniziale' as const };
}

/** Stato del piano di un mezzo: per ogni voce scadenza a contatore e a data, e se è in preavviso o scaduta */
export function planStatus(db: DB, vehicleId: number, t = today()) {
  const readings = vehicleReadings(db, vehicleId);
  const s = absoluteSeries(readings);
  const cur = s.length ? s[s.length - 1] : null;
  const offset = cur ? cur.abs - (cur.r.origin === 'sostituzione' ? Number(cur.r.new_value) : cur.r.value) : 0;
  return all(db, 'SELECT * FROM plan_items WHERE vehicle_id = ? ORDER BY active DESC, id', vehicleId).map((it) => {
    const base = itemBase(db, it, readings);
    const due = planDue(it, base);
    const state: DueState = it.active ? dueState(due, cur?.abs ?? null, t) : 'ok';
    return {
      ...it, base_date: base.date, base_value: base.value, base_from: base.from, due_date: due.due_date, warn_date: due.warn_date,
      due_value: due.due_abs != null ? due.due_abs - offset : null, warn_value: due.warn_abs != null ? due.warn_abs - offset : null,
      left_units: due.due_abs != null && cur ? Math.round((due.due_abs - cur.abs) * 100) / 100 : null, state,
    };
  });
}

/** PM-R11: una voce in preavviso crea un intervento da fare, uno solo finché è aperto */
export function syncPlanTodos(db: DB, vehicleId: number, t = today()): number {
  const v = one(db, 'SELECT * FROM vehicles WHERE id = ?', vehicleId);
  if (!v || isClosed(v)) return 0;
  let n = 0;
  for (const it of planStatus(db, vehicleId, t)) {
    if (!it.active || it.state === 'ok') continue;
    if (one(db, "SELECT 1 FROM fleet_todos WHERE plan_item_id = ? AND status IN ('aperto','programmato')", it.id)) continue;
    // Se un intervento da fare per questa voce è già stato chiuso dopo l'ultima base, non se ne crea un altro uguale
    insert(db, 'fleet_todos', { vehicle_id: vehicleId, origin: 'piano', plan_item_id: it.id, description: it.description, priority: it.state === 'scaduto' ? 'urgente' : 'normale', status: 'aperto', created_at: nowIso() });
    n++;
  }
  return n;
}

// ------------------------------------------------------------------ Interventi da fare (§5.2)

export const PRIORITIES = ['bassa', 'normale', 'urgente'];
export function addFault(db: DB, user: User, inp: { vehicle_id: number; description: string; priority?: string; date?: string; set_fermo?: boolean; expected_end?: string }) {
  requirePerm(user, 'mezzi_guasti');
  const desc = String(inp.description ?? '').trim();
  if (!desc) fail('Descrivi il guasto o l\'anomalia');
  const priority = inp.priority ?? 'normale';
  if (!PRIORITIES.includes(priority)) fail('Priorità non valida');
  const date = checkDate(inp.date || today());
  return tx(db, () => {
    const v = getVehicle(db, Number(inp.vehicle_id));
    ensureOpenOn(v, date, 'guasti');
    if (isClosed(v)) fail(`${v.code} è ${v.status}`);
    const id = insert(db, 'fleet_todos', { vehicle_id: v.id, origin: 'guasto', description: desc, priority, status: 'aperto', created_at: nowIso(), created_by: user.id });
    if (inp.set_fermo && v.status === 'attivo') setVehicleStatus(db, { ...user, permissions: [...user.permissions, 'mezzi_guasti'] }, v.id, { status: 'fermo', date, reason: desc, expected_end: inp.expected_end });
    return id;
  });
}
export function updateTodo(db: DB, user: User, id: number, inp: { status?: string; scheduled_date?: string | null; workshop?: string | null; priority?: string; reason?: string }) {
  requirePerm(user, 'mezzi_guasti');
  return tx(db, () => {
    const t = one(db, 'SELECT * FROM fleet_todos WHERE id = ?', id);
    if (!t) fail('Intervento da fare non trovato', 404);
    if (t.status === 'chiuso' || t.status === 'annullato') fail(`Intervento già ${t.status}`);
    if (inp.status === 'annullato') {
      if (!inp.reason?.trim()) fail('Scrivi perché non serve più');
      run(db, "UPDATE fleet_todos SET status = 'annullato', cancel_reason = ? WHERE id = ?", inp.reason!.trim(), id);
      logChange(db, user, 'fleet_todos', id, 'status', t.status, 'annullato', inp.reason!.trim());
      return { status: 'annullato' };
    }
    const sched = inp.scheduled_date ? checkDate(inp.scheduled_date, 'Data programmata') : inp.scheduled_date === null ? null : t.scheduled_date;
    const status = sched ? 'programmato' : 'aperto';
    const priority = inp.priority && PRIORITIES.includes(inp.priority) ? inp.priority : t.priority;
    const workshop = inp.workshop === undefined ? t.workshop : inp.workshop?.trim() || null;
    for (const [k, v] of Object.entries({ status, scheduled_date: sched, workshop, priority })) if ((t[k] ?? null) !== (v ?? null)) logChange(db, user, 'fleet_todos', id, k, t[k], v);
    run(db, 'UPDATE fleet_todos SET status = ?, scheduled_date = ?, workshop = ?, priority = ? WHERE id = ?', status, sched, workshop, priority, id);
    return { status };
  });
}

// ------------------------------------------------------------------ Interventi fatti (§5.3)

export function addJob(db: DB, user: User, inp: {
  vehicle_id: number; date: string; reading?: number | null; type: string; workshop_kind?: string; supplier_id?: number | null; supplier_name?: string;
  description?: string; parts?: string; labour_hours?: number | null; down_from?: string | null; down_to?: string | null;
  plan_item_ids?: number[]; todo_ids?: number[]; reactivate?: boolean; confirm?: boolean;
}) {
  requirePerm(user, 'mezzi_interventi');
  const date = checkDate(inp.date, 'Data dell\'intervento');
  if (date > today()) fail('Un intervento fatto non può avere una data futura');
  if (!(inp.type in JOB_TYPES)) fail('Scegli il tipo di intervento');
  return tx(db, () => {
    const v = getVehicle(db, Number(inp.vehicle_id));
    ensureOpenOn(v, date, 'interventi');
    const items = (inp.plan_item_ids ?? []).map(Number);
    for (const pid of items) if (!one(db, 'SELECT 1 FROM plan_items WHERE id = ? AND vehicle_id = ?', pid, v.id)) fail('Voce del piano non di questo mezzo');
    // PM-R13: lettura obbligatoria se il piano ha voci a km o ore
    const needsReading = !!one(db, 'SELECT 1 FROM plan_items WHERE vehicle_id = ? AND active = 1 AND interval_units IS NOT NULL', v.id);
    const hasReading = inp.reading != null && (inp.reading as any) !== '';
    if (needsReading && !hasReading) fail(`Indica la lettura del contatore (${v.unit}): il piano di ${v.code} ha voci a ${v.unit} (PM-R13)`);
    let readingId: number | null = null;
    if (hasReading) {
      const same = vehicleReadings(db, v.id).find((r) => r.date === date && Number(r.value) === Number(inp.reading) && r.origin !== 'sostituzione');
      readingId = same ? same.id : insertReading(db, user, v, { date, value: Number(inp.reading), origin: 'intervento', confirm: inp.confirm });
    }
    const kind = inp.workshop_kind === 'esterna' ? 'esterna' : 'interna';
    const supplierId = kind === 'esterna' && (inp.supplier_id || inp.supplier_name?.trim()) ? ensureParty(db, user, { id: inp.supplier_id, name: inp.supplier_name }, 'supplier') : null;
    let downFrom = inp.down_from ? checkDate(inp.down_from, 'Fermo dal') : null;
    let downTo = inp.down_to ? checkDate(inp.down_to, 'Fermo al') : null;
    if (downFrom && !downTo) downTo = date;
    if (downTo && !downFrom) downFrom = date;
    if (downFrom && downTo && downTo < downFrom) fail('Il fermo finisce prima di iniziare');
    const id = insert(db, 'fleet_jobs', {
      vehicle_id: v.id, date, reading: hasReading ? Number(inp.reading) : null, reading_id: readingId, type: inp.type, workshop_kind: kind, supplier_id: supplierId,
      description: inp.description?.trim() || null, parts: inp.parts?.trim() || null, labour_hours: inp.labour_hours == null || (inp.labour_hours as any) === '' ? null : Number(inp.labour_hours),
      down_from: downFrom, down_to: downTo, created_at: nowIso(), created_by: user.id,
    });
    for (const pid of items) insert(db, 'fleet_job_items', { job_id: id, plan_item_id: pid });
    // PM-R12: chiude gli interventi da fare delle voci eseguite e quelli scelti
    const todoIds = new Set((inp.todo_ids ?? []).map(Number));
    for (const t of all(db, `SELECT id FROM fleet_todos WHERE vehicle_id = ? AND status IN ('aperto','programmato') AND plan_item_id IN (${items.map(() => '?').join(',') || 'NULL'})`, v.id, ...items)) todoIds.add(t.id);
    let closed = 0;
    for (const tid of todoIds) {
      const t = one(db, "SELECT * FROM fleet_todos WHERE id = ? AND vehicle_id = ? AND status IN ('aperto','programmato')", tid, v.id);
      if (!t) continue;
      run(db, "UPDATE fleet_todos SET status = 'chiuso', closed_by_job_id = ? WHERE id = ?", id, tid);
      closed++;
    }
    if (inp.reactivate && v.status === 'fermo') setVehicleStatus(db, { ...user, permissions: [...user.permissions, 'mezzi_interventi'] }, v.id, { status: 'attivo', date: downTo && downTo > date ? downTo : date });
    syncPlanTodos(db, v.id);
    return { id, closed_todos: closed };
  });
}

// ------------------------------------------------------------------ Scadenze (§6)

export function addDeadline(db: DB, user: User, inp: { vehicle_id: number; type_id: number; due_date: string; amount?: number | null; details?: any; document_id?: number | null }) {
  requirePerm(user, 'mezzi_scadenze');
  const due = checkDate(inp.due_date, 'Data di scadenza');
  return tx(db, () => {
    const v = getVehicle(db, Number(inp.vehicle_id));
    if (isClosed(v)) fail(`${v.code} è ${v.status}: non si aggiungono scadenze`);
    const t = one(db, 'SELECT * FROM deadline_types WHERE id = ?', inp.type_id);
    if (!t) fail('Scegli il tipo di scadenza');
    return insert(db, 'fleet_deadlines', {
      vehicle_id: v.id, type_id: t.id, due_date: due, amount: inp.amount == null || (inp.amount as any) === '' ? null : Number(inp.amount),
      document_id: inp.document_id || null, details: inp.details ? JSON.stringify(inp.details) : null, status: 'aperta', created_at: nowIso(), created_by: user.id,
    });
  });
}
/** PM-R14: rinnovo → «rinnovata» e nuova scadenza a data + periodicità (modificabile) */
export function renewDeadline(db: DB, user: User, id: number, inp: { next_due_date?: string; amount?: number | null; details?: any }) {
  requirePerm(user, 'mezzi_scadenze');
  return tx(db, () => {
    const d = one(db, 'SELECT d.*, t.months FROM fleet_deadlines d JOIN deadline_types t ON t.id = d.type_id WHERE d.id = ?', id);
    if (!d) fail('Scadenza non trovata', 404);
    if (d.status !== 'aperta') fail(`La scadenza è già ${d.status}`);
    const proposed = d.months ? addMonthsToDate(d.due_date, d.months) : null;
    const next = inp.next_due_date ? checkDate(inp.next_due_date, 'Nuova scadenza') : proposed;
    if (!next) fail('Questo tipo di scadenza non ha una periodicità: indica la nuova data');
    if (next! <= d.due_date) fail('La nuova scadenza deve venire dopo quella rinnovata');
    run(db, "UPDATE fleet_deadlines SET status = 'rinnovata', closed_at = ? WHERE id = ?", nowIso(), id);
    const nid = insert(db, 'fleet_deadlines', {
      vehicle_id: d.vehicle_id, type_id: d.type_id, due_date: next, amount: inp.amount == null || (inp.amount as any) === '' ? d.amount : Number(inp.amount),
      details: inp.details ? JSON.stringify(inp.details) : d.details, status: 'aperta', renewed_from: id, created_at: nowIso(), created_by: user.id,
    });
    logChange(db, user, 'fleet_deadlines', id, 'status', 'aperta', 'rinnovata', `Nuova scadenza ${itDate(next!)}`);
    return { id: nid, due_date: next, proposed };
  });
}
export function cancelDeadline(db: DB, user: User, id: number, reason: string) {
  requirePerm(user, 'mezzi_scadenze');
  if (!String(reason ?? '').trim()) fail('Scrivi il motivo');
  return tx(db, () => {
    const d = one(db, 'SELECT * FROM fleet_deadlines WHERE id = ?', id);
    if (!d) fail('Scadenza non trovata', 404);
    if (d.status !== 'aperta') fail(`La scadenza è già ${d.status}`);
    run(db, "UPDATE fleet_deadlines SET status = 'annullata', cancel_reason = ?, closed_at = ? WHERE id = ?", reason.trim(), nowIso(), id);
    logChange(db, user, 'fleet_deadlines', id, 'status', 'aperta', 'annullata', reason.trim());
    return { ok: true };
  });
}

// ------------------------------------------------------------------ Letture: elenchi e scheda

const vehicleRow = (db: DB, v: any, t = today()) => {
  const cur = currentReading(db, v.id);
  const cat = one(db, 'SELECT name FROM vehicle_categories WHERE id = ?', v.category_id);
  return {
    ...v, category_name: cat?.name ?? null, site_code: currentSite(db, v.id) ?? one(db, 'SELECT site_code FROM vehicle_sites WHERE vehicle_id = ? ORDER BY from_date DESC LIMIT 1', v.id)?.site_code,
    current: cur, supplier_name: partyName(db, v.supplier_id),
    no_reading_days: cur ? Math.round((Date.parse(t) - Date.parse(cur.date)) / 86400000) : null,
  };
};

export function listVehicles(db: DB, user: User, q: { site?: string; category_id?: string; status?: string; q?: string; closed?: string } = {}) {
  requireFleetView(user);
  let rows = all(db, 'SELECT * FROM vehicles ORDER BY type DESC, seq').map((v) => vehicleRow(db, v));
  if (q.closed !== '1') rows = rows.filter((v) => !isClosed(v));
  if (q.site) rows = rows.filter((v) => v.site_code === q.site);
  if (q.category_id) rows = rows.filter((v) => String(v.category_id) === String(q.category_id));
  if (q.status) rows = rows.filter((v) => v.status === q.status);
  if (q.q) {
    const s = q.q.toLowerCase();
    const pn = normPlate(q.q);
    rows = rows.filter((v) => [v.code, v.description, v.internal_name, v.brand, v.model, v.chassis].some((x) => x && String(x).toLowerCase().includes(s)) || (pn && v.plate_norm?.includes(pn)));
  }
  return rows.map((v) => {
    const plan = planStatus(db, v.id);
    const deadlines = all(db, "SELECT d.due_date, t.lead_days FROM fleet_deadlines d JOIN deadline_types t ON t.id = d.type_id WHERE d.vehicle_id = ? AND d.status = 'aperta'", v.id);
    const states = [...plan.filter((p) => p.active).map((p) => p.state), ...deadlines.map((d) => dateState(d.due_date, d.lead_days, today()))];
    return {
      ...v,
      alerts: { scadute: states.filter((s) => s === 'scaduto').length, preavviso: states.filter((s) => s === 'preavviso').length, todos: one(db, "SELECT COUNT(*) n FROM fleet_todos WHERE vehicle_id = ? AND status IN ('aperto','programmato')", v.id).n },
    };
  });
}

export function vehicleDetail(db: DB, user: User, idOrCode: number | string) {
  requireFleetView(user);
  const v0 = getVehicle(db, idOrCode);
  tx(db, () => syncPlanTodos(db, v0.id));
  const v = vehicleRow(db, v0);
  const seeCosts = can(user, 'mezzi_costi') || can(user, 'spese_documenti');
  return {
    vehicle: v,
    sites: all(db, 'SELECT * FROM vehicle_sites WHERE vehicle_id = ? ORDER BY from_date DESC', v.id),
    states: all(db, 'SELECT s.*, u.full_name user_name FROM vehicle_states s LEFT JOIN users u ON u.id = s.user_id WHERE s.vehicle_id = ? ORDER BY s.from_date DESC, s.id DESC', v.id).map((s) => ({ ...s, data: s.data ? JSON.parse(s.data) : {} })),
    readings: all(db, 'SELECT r.*, u.full_name user_name FROM vehicle_readings r LEFT JOIN users u ON u.id = r.user_id WHERE r.vehicle_id = ? ORDER BY r.date DESC, r.id DESC', v.id),
    plan: planStatus(db, v.id),
    todos: all(db, 'SELECT t.*, u.full_name user_name FROM fleet_todos t LEFT JOIN users u ON u.id = t.created_by WHERE t.vehicle_id = ? ORDER BY CASE t.status WHEN \'aperto\' THEN 0 WHEN \'programmato\' THEN 0 ELSE 1 END, CASE t.priority WHEN \'urgente\' THEN 0 WHEN \'normale\' THEN 1 ELSE 2 END, t.id DESC', v.id),
    jobs: all(db, 'SELECT j.*, p.name supplier_name, u.full_name user_name FROM fleet_jobs j LEFT JOIN parties p ON p.id = j.supplier_id LEFT JOIN users u ON u.id = j.created_by WHERE j.vehicle_id = ? ORDER BY j.date DESC, j.id DESC', v.id).map((j) => ({
      ...j,
      items: all(db, 'SELECT p.id, p.description FROM fleet_job_items ji JOIN plan_items p ON p.id = ji.plan_item_id WHERE ji.job_id = ?', j.id),
      closed_todos: all(db, 'SELECT id, description FROM fleet_todos WHERE closed_by_job_id = ?', j.id),
      cost: seeCosts ? Math.round(Number(one(db, 'SELECT COALESCE(SUM(amount), 0) s FROM fleet_costs WHERE job_id = ?', j.id).s) * 100) / 100 : null,
    })),
    deadlines: all(db, 'SELECT d.*, t.name type_name, t.months, t.lead_days FROM fleet_deadlines d JOIN deadline_types t ON t.id = d.type_id WHERE d.vehicle_id = ? ORDER BY d.status = \'aperta\' DESC, d.due_date DESC', v.id).map((d) => ({
      ...d, details: d.details ? JSON.parse(d.details) : null, state: d.status === 'aperta' ? dateState(d.due_date, d.lead_days, today()) : null,
    })),
    attachments: all(db, "SELECT a.*, u.full_name user_name FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by WHERE a.object_type = 'vehicle' AND a.object_id = ? ORDER BY a.id DESC", v.id),
    changes: all(db, "SELECT c.*, u.full_name user_name FROM change_log c LEFT JOIN users u ON u.id = c.user_id WHERE c.table_name = 'vehicles' AND c.record_id = ? ORDER BY c.id DESC LIMIT 100", v.code),
    can_see_costs: seeCosts,
  };
}

export function addVehicleAttachment(db: DB, user: User, vehicleId: number, inp: { url: string; kind?: string; name?: string; doc_date?: string }) {
  requirePerm(user, 'mezzi_anagrafica');
  if (!/^\/uploads\/[\w.-]+$/.test(String(inp.url ?? ''))) fail('Allega prima il file');
  return tx(db, () => {
    const v = getVehicle(db, vehicleId);
    const kind = String(inp.kind ?? 'altro').trim() || 'altro';
    const ext = inp.url.split('.').pop();
    const n = one(db, "SELECT COUNT(*) n FROM attachments WHERE object_type = 'vehicle' AND object_id = ? AND kind = ?", v.id, kind).n;
    return insert(db, 'attachments', {
      object_type: 'vehicle', object_id: v.id, kind, url: inp.url, name: `${v.code}-${kind.replace(/[^\w]+/g, '-')}${n ? `-${n + 1}` : ''}.${ext}`,
      doc_date: inp.doc_date ? checkDate(inp.doc_date) : null, uploaded_by: user.id, uploaded_at: nowIso(),
    });
  });
}

// ------------------------------------------------------------------ Pagina «Scadenze e manutenzioni» (§6.3)

export function fleetAgenda(db: DB, user: User, q: { site?: string; category_id?: string; vehicle_id?: string } = {}, t = today()) {
  requireFleetView(user);
  const settings = fleetSettings(db);
  let vehicles = all(db, "SELECT * FROM vehicles WHERE status NOT IN ('venduto','rottamato','restituito') ORDER BY type DESC, seq");
  tx(db, () => vehicles.forEach((v) => syncPlanTodos(db, v.id, t)));
  vehicles = vehicles.map((v) => vehicleRow(db, v, t));
  if (q.site) vehicles = vehicles.filter((v) => v.site_code === q.site);
  if (q.category_id) vehicles = vehicles.filter((v) => String(v.category_id) === String(q.category_id));
  if (q.vehicle_id) vehicles = vehicles.filter((v) => String(v.id) === String(q.vehicle_id));
  const label = (v: any) => `${v.code} ${v.internal_name || v.description}`;
  const items: any[] = [];
  for (const v of vehicles) {
    for (const p of planStatus(db, v.id, t))
      if (p.active && p.state !== 'ok')
        items.push({ kind: 'manutenzione', vehicle_id: v.id, code: v.code, vehicle: label(v), site_code: v.site_code, unit: v.unit, title: p.description, state: p.state, due_date: p.due_date, due_value: p.due_value, current: v.current?.value ?? null, left_units: p.left_units, plan_item_id: p.id });
    for (const d of all(db, "SELECT d.*, t.name type_name, t.lead_days FROM fleet_deadlines d JOIN deadline_types t ON t.id = d.type_id WHERE d.vehicle_id = ? AND d.status = 'aperta'", v.id)) {
      const state = dateState(d.due_date, d.lead_days, t);
      items.push({ kind: 'scadenza', vehicle_id: v.id, code: v.code, vehicle: label(v), site_code: v.site_code, title: d.type_name, state, due_date: d.due_date, deadline_id: d.id, amount: d.amount });
    }
  }
  const order: Record<string, number> = { scaduto: 0, preavviso: 1, ok: 2 };
  items.sort((a, b) => order[a.state] - order[b.state] || (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') || a.code.localeCompare(b.code));
  const ids = vehicles.map((v) => v.id);
  const todos = ids.length
    ? all(db, `SELECT t.*, v.code, v.description, v.internal_name FROM fleet_todos t JOIN vehicles v ON v.id = t.vehicle_id WHERE t.status IN ('aperto','programmato') AND t.vehicle_id IN (${ids.map(() => '?').join(',')})
         ORDER BY CASE t.priority WHEN 'urgente' THEN 0 WHEN 'normale' THEN 1 ELSE 2 END, COALESCE(t.scheduled_date, '9999'), t.id`, ...ids)
    : [];
  const stopped = vehicles.filter((v) => v.status === 'fermo').map((v) => ({ ...v, state: one(db, "SELECT * FROM vehicle_states WHERE vehicle_id = ? AND status = 'fermo' AND to_date IS NULL", v.id) }));
  const noReadings = vehicles.filter((v) => v.status === 'attivo' && (v.no_reading_days == null || v.no_reading_days > settings.no_reading_days));
  return {
    today: t, settings, items, todos, stopped, no_readings: noReadings,
    counts: { scadute: items.filter((i) => i.state === 'scaduto').length, preavviso: items.filter((i) => i.state === 'preavviso').length, todos: todos.length, urgenti: todos.filter((x) => x.priority === 'urgente').length, fermi: stopped.length, senza_letture: noReadings.length },
  };
}

/** Contatore per la home: quante voci sono scadute o in preavviso (§6.3) */
export function fleetHomeCounter(db: DB, user: User) {
  if (!FLEET_PERMS.some((p) => can(user, p))) return null;
  const a = fleetAgenda(db, user);
  return a.counts;
}

const FIELD_LABEL: Record<string, string> = {
  registration_date: 'data di immatricolazione', entry_date: 'data di entrata in azienda', lease_end: 'fine del contratto', year: 'anno', power_kw: 'potenza',
  capacity_kg: 'portata', mass_kg: 'massa', tank_l: 'serbatoio', purchase_price: 'prezzo d\'acquisto', lease_installment: 'rata',
};
const fmt = (v: number) => v.toLocaleString('it-IT', { maximumFractionDigits: 2 });
export const itDate = (d?: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
