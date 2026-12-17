// Registro delle attività del quaderno di campagna: concimazioni, irrigazioni, operazioni colturali.
// Non muovono piante né costi; il concime resta nel registro acquisti, senza giacenza. Ogni attività è un'operazione: si corregge con lo storno.
import { DB, all, one, run, insert, tx } from '../db.js';
import { User, requirePerm, fail } from '../domain/permissions.js';
import { shortLotCode, naturalCompare } from '../domain/codes.js';
import { TIME_RE } from '../domain/phytoRegister.js';
import { EVENT_KINDS, EventKind, FERT_METHODS, FERT_UNITS, FIELD_JOBS, WATER_METHODS, WATER_SOURCES, WATER_UNITS, FERTIGATION_METHODS, WATER_PURPOSES, eventDetails, missingEventData } from '../domain/fieldEvents.js';
import { fertConcentration, localIso } from '../domain/agronomy.js';
import { closureWarnings } from './phyto.js';
import { checkDate, createOp, nowIso, today } from './core.js';

const text = (v: unknown) => String(v ?? '').trim();
const positive = (v: unknown, label: string) => {
  const s = text(v).replace(',', '.');
  if (!s) return null;
  const x = Number(s);
  if (!Number.isFinite(x) || x <= 0) fail(`${label}: scrivi un numero maggiore di zero`);
  return x;
};
const choice = (v: unknown, list: readonly string[], label: string) => {
  const s = text(v);
  if (s && !list.includes(s)) fail(`${label}: scelta non valida`);
  return s || null;
};

export interface EventIn {
  kind: string; date: string; start_time?: string;
  location_ids?: number[]; lot_ids?: number[];
  operator?: string; operator_id?: number | string | null; advisor?: string; notes?: string;
  products?: { material_id: number; qty: number | string; unit: string }[];
  method?: string; water?: number | string;
  /** Fertirrigazione: EC e pH della soluzione (facoltativi) */
  ec?: number | string; ph?: number | string;
  /** Irrigazione: scopo (normale o lavaggio dei sali) e, per il lavaggio, acqua acidificata o pulita */
  purpose?: string; acid?: boolean | string | null; acid_product?: string; acid_qty?: number | string; acid_unit?: string;
  /** QA-R2: conferma di entrare in una serra chiusa (resta nelle note) */
  confirm_closed?: boolean;
  volume?: number | string; volume_unit?: string; minutes?: number | string; source?: string;
  job?: string;
}

/** Piante per lotto e serra in un certo giorno: un'attività scritta dopo prende i lotti che c'erano allora */
function plantsAt(db: DB, date: string, where: string, ids: number[]) {
  return all(db, `SELECT m.lot_id, l.site_code, l.code, COALESCE(loc.parent_id, loc.id) area_id, SUM(m.qty) pcs
    FROM movements m JOIN lots l ON l.id = m.lot_id JOIN locations loc ON loc.id = m.location_id
    WHERE l.cancelled = 0 AND m.date <= ? AND ${where} IN (${ids.map(() => '?').join(',')}) GROUP BY m.lot_id, m.location_id HAVING SUM(m.qty) > 0`, date, ...ids);
}

export function registerEvent(db: DB, user: User, inp: EventIn) {
  requirePerm(user, 'fitosanitario');
  const kind = text(inp.kind) as EventKind;
  if (!Object.hasOwn(EVENT_KINDS, kind)) fail('Scegli cosa hai fatto: fertirrigazione, concimazione, irrigazione o operazione');
  const date = checkDate(inp.date, 'Data');
  if (date > today()) fail('La data è nel futuro: qui si segna quello che è già stato fatto');
  const time = text(inp.start_time) || null;
  if (time && !TIME_RE.test(time)) fail('Ora: scrivi ore e minuti, es. 07:30');
  const ids = (v?: number[]) => [...new Set((v ?? []).map(Number).filter(Boolean))];
  const areaIds = ids(inp.location_ids);
  const lotIds = ids(inp.lot_ids);
  if (!areaIds.length && !lotIds.length) fail('Scegli almeno una serra o un lotto');
  const data: Record<string, any> = {};
  if (kind === 'fertirrigazione') {
    data.method = choice(inp.method, FERTIGATION_METHODS, 'Modalità');
    data.water = positive(inp.water, 'Litri d\'acqua');
    data.ec = positive(inp.ec, 'EC');
    data.ph = positive(inp.ph, 'pH');
    if (data.ph && data.ph > 14) fail('pH: un numero da 0 a 14');
    data.minutes = positive(inp.minutes, 'Durata');
  } else if (kind === 'concimazione') {
    data.method = choice(inp.method, FERT_METHODS, 'Modalità');
    data.water = positive(inp.water, 'Litri d\'acqua');
  } else if (kind === 'irrigazione') {
    data.purpose = choice(inp.purpose, Object.keys(WATER_PURPOSES), 'Scopo') ?? 'normale';
    if (data.purpose === 'lavaggio') {
      data.acid = inp.acid == null || inp.acid === '' ? null : inp.acid === true || inp.acid === 'true' || inp.acid === '1' || inp.acid === 'acidificata';
      if (data.acid) {
        data.acid_product = text(inp.acid_product) || null;
        data.acid_qty = positive(inp.acid_qty, 'Quantità dell\'acido');
        if (data.acid_qty) data.acid_unit = choice(inp.acid_unit, FERT_UNITS, 'Unità dell\'acido') ?? 'L';
      }
    }
    data.method = choice(inp.method, WATER_METHODS, 'Sistema');
    data.source = choice(inp.source, WATER_SOURCES, 'Provenienza dell\'acqua');
    data.volume = positive(inp.volume, 'Volume d\'acqua');
    if (data.volume) data.volume_unit = choice(inp.volume_unit, WATER_UNITS, 'Unità del volume') ?? 'L';
    data.minutes = positive(inp.minutes, 'Durata');
  } else {
    data.job = choice(inp.job, FIELD_JOBS, 'Operazione');
    if (!data.job) fail('Scegli quale operazione hai fatto');
    if (data.job === 'Altro' && !text(inp.notes)) fail('Scrivi nelle note cosa hai fatto');
  }
  for (const k of Object.keys(data)) if (data[k] == null) delete data[k];
  return tx(db, () => {
    const sites = new Set<string>();
    const areas = new Set<number>();
    const lots = new Map<number, number>();
    for (const id of areaIds) {
      const a = one(db, "SELECT id, site_code FROM locations WHERE id = ? AND level = 'area'", id);
      if (!a) fail('Serra non trovata', 404);
      sites.add(a.site_code);
      areas.add(a.id);
    }
    if (areaIds.length) for (const p of plantsAt(db, date, 'COALESCE(loc.parent_id, loc.id)', areaIds)) lots.set(p.lot_id, (lots.get(p.lot_id) ?? 0) + p.pcs);
    const chosen = lotIds.length ? plantsAt(db, date, 'm.lot_id', lotIds) : [];
    for (const id of lotIds) {
      const rows = chosen.filter((p) => p.lot_id === id);
      if (!rows.length) fail(`Il lotto ${one(db, 'SELECT code FROM lots WHERE id = ?', id)?.code ?? ''} quel giorno non aveva piante`);
      lots.set(id, rows.reduce((s, r) => s + r.pcs, 0));
      rows.forEach((r) => (sites.add(r.site_code), areas.add(r.area_id)));
    }
    if (sites.size > 1) fail('Serre e lotti devono essere nella stessa sede: registra un\'attività per sede');
    const products = kind === 'concimazione' || kind === 'fertirrigazione' ? (inp.products ?? []).filter((p) => p?.material_id).map((p) => {
      const m = one(db, "SELECT * FROM materials WHERE id = ? AND warehouse_code = 'concimi'", Number(p.material_id));
      if (!m) fail('Concime non trovato');
      const qty = positive(p.qty, `Quantità di «${m.description}»`);
      if (!qty) fail(`Scrivi la quantità usata di «${m.description}»`);
      return { material_id: m.id, name: m.description, npk: JSON.parse(m.attrs || '{}').npk ?? null, qty, unit: choice(p.unit, FERT_UNITS, 'Unità del concime') ?? 'kg' };
    }) : [];
    if ((kind === 'concimazione' || kind === 'fertirrigazione') && !products.length) fail('Scegli il concime usato');
    // §6.4: con litri d'acqua e concime in peso la concentrazione si calcola da sola
    if (kind === 'fertirrigazione') { const c = fertConcentration(products as { qty: number; unit: string }[], data.water); if (c != null) data.concentration = c; }
    // QA-R2: entrare in una serra chiusa per trattamento avvisa e non blocca; la conferma resta nelle note
    const warnings = closureWarnings(db, [...areas], `${date}T${time ?? (date === today() ? localIso().slice(11, 16) : '12:00')}`);
    const registered = inp.operator_id ? one(db, 'SELECT name FROM phyto_operators WHERE id = ?', Number(inp.operator_id)) : null;
    const notes = [text(inp.notes), warnings.length && `Confermato in serra chiusa: ${warnings.join('; ')}`].filter(Boolean).join('\n') || null;
    const opId = createOp(db, user, { type: kind, date, operator: registered?.name ?? (text(inp.operator) || user.full_name), notes: eventDetails({ kind, data, products: products as any }) || notes || undefined });
    // La tabella ha un vincolo sui tipi che una migrazione compatibile non può cambiare: la fertirrigazione si salva
    // come concimazione con `subkind` e si legge sempre come fertirrigazione (`storedKind` e `readKind` qui sotto)
    if (kind === 'fertirrigazione') data.subkind = 'fertirrigazione';
    const id = insert(db, 'field_events', { op_id: opId, kind: storedKind(kind), date, start_time: time, site_code: [...sites][0], advisor: text(inp.advisor) || null, data: JSON.stringify(data), notes, created_by: user.id, created_at: nowIso() });
    for (const a of areas) insert(db, 'field_event_areas', { event_id: id, location_id: a });
    for (const [lot_id, pcs] of lots) insert(db, 'field_event_lots', { event_id: id, lot_id, pcs });
    for (const p of products) insert(db, 'field_event_products', { event_id: id, ...p });
    return { id, op_id: opId, warnings, event: getEvents(db, 'e.id = ?', [id])[0] };
  });
}

export function reverseEvent(db: DB, user: User, id: number, reason: string) {
  requirePerm(user, 'fitosanitario');
  if (!text(reason)) fail('Scrivi il motivo dello storno');
  return tx(db, () => {
    const e = one(db, 'SELECT e.op_id, o.reversed_by FROM field_events e JOIN operations o ON o.id = e.op_id WHERE e.id = ?', id);
    if (!e) fail('Attività non trovata', 404);
    if (e.reversed_by) fail('Attività già stornata');
    const rev = createOp(db, user, { type: 'storno', date: today(), notes: text(reason), reversal_of: e.op_id });
    run(db, 'UPDATE operations SET reversed_by = ? WHERE id = ?', rev, e.op_id);
    return { op_id: rev };
  });
}

/** Fertirrigazioni nei dati: le nuove (`subkind`) e le concimazioni vecchie con modalità «Fertirrigazione» (QA-R5) */
const FERTIGATION_SQL = "(coalesce(json_extract(e.data, '$.subkind'), '') = 'fertirrigazione' OR coalesce(json_extract(e.data, '$.method'), '') = 'Fertirrigazione')";
const storedKind = (k: EventKind) => (k === 'fertirrigazione' ? 'concimazione' : k);
/** Il tipo come si legge: la fertirrigazione nuova è salvata come concimazione con `subkind` */
const readKind = (k: string, data: Record<string, any>) => (data.subkind === 'fertirrigazione' || (k === 'concimazione' && data.method === 'Fertirrigazione') ? 'fertirrigazione' : k);

function getEvents(db: DB, where: string, params: any[], limit = -1) {
  return all(db, `SELECT e.*, o.operator, o.reversed_by, o.recorded_at, ro.notes reversed_reason, u.full_name user_name
    FROM field_events e JOIN operations o ON o.id = e.op_id LEFT JOIN operations ro ON ro.id = o.reversed_by LEFT JOIN users u ON u.id = e.created_by
    WHERE ${where} ORDER BY e.date DESC, e.start_time DESC, e.id DESC LIMIT ?`, ...params, limit).map((e) => {
    const areas = all(db, 'SELECT l.id, l.code FROM field_event_areas x JOIN locations l ON l.id = x.location_id WHERE x.event_id = ?', e.id).sort((a, b) => naturalCompare(a.code, b.code));
    const lots = all(db, `SELECT x.lot_id, x.pcs, l.code, l.article_code, v.botanical_name, v.eppo_code FROM field_event_lots x JOIN lots l ON l.id = x.lot_id
      JOIN articles a ON a.code = l.article_code JOIN varieties v ON v.code = a.variety_code WHERE x.event_id = ? ORDER BY l.code`, e.id).map((l) => ({ ...l, short_code: shortLotCode(l.code) }));
    const parsed = JSON.parse(e.data);
    const row = { ...e, kind: readKind(e.kind, parsed), data: parsed, products: all(db, 'SELECT * FROM field_event_products WHERE event_id = ? ORDER BY id', e.id) as any[] };
    return {
      ...row, id: e.id as number, date: e.date as string, start_time: e.start_time as string | null, site_code: e.site_code as string, operator: e.operator as string | null, advisor: e.advisor as string | null, notes: e.notes as string | null,
      recorded_at: e.recorded_at as string, reversed_reason: e.reversed_reason as string | null,
      status: e.reversed_by ? 'stornato' : 'eseguito', areas, lots, places: areas.map((a) => a.code).join(', '), details: eventDetails(row), missing: e.reversed_by ? [] : missingEventData(row),
    };
  });
}

type EventFilter = { kind?: string; site?: string | null; location_id?: string | number | null; variety?: string | null; lot_id?: number; from?: string; to?: string; reversed?: boolean };
function eventWhere(f: EventFilter) {
  const where = ['1=1'];
  const p: any[] = [];
  const add = (sql: string, v: any) => { if (v) (where.push(sql), p.push(v)); };
  if (f.kind === 'fertirrigazione') where.push(`e.kind = 'concimazione' AND ${FERTIGATION_SQL}`);
  else if (f.kind === 'concimazione') where.push(`e.kind = 'concimazione' AND NOT ${FERTIGATION_SQL}`);
  else add('e.kind = ?', f.kind);
  add('e.site_code = ?', f.site);
  add('e.date >= ?', f.from);
  add('e.date <= ?', f.to);
  add('EXISTS (SELECT 1 FROM field_event_areas x WHERE x.event_id = e.id AND x.location_id = ?)', Number(f.location_id) || null);
  add('EXISTS (SELECT 1 FROM field_event_lots x WHERE x.event_id = e.id AND x.lot_id = ?)', f.lot_id);
  add('EXISTS (SELECT 1 FROM field_event_lots x JOIN lots l ON l.id = x.lot_id JOIN articles a ON a.code = l.article_code WHERE x.event_id = e.id AND a.variety_code = ?)', f.variety);
  if (f.reversed === false) where.push('o.reversed_by IS NULL');
  return { sql: where.join(' AND '), p };
}

export function listEvents(db: DB, user: User, f: EventFilter) {
  requirePerm(user, 'fitosanitario');
  const w = eventWhere({ ...f, reversed: undefined });
  return getEvents(db, w.sql, w.p, 300);
}

/** Attività di un lotto, per la sua scheda */
export const lotEvents = (db: DB, lotId: number) => getEvents(db, 'e.id IN (SELECT event_id FROM field_event_lots WHERE lot_id = ?) AND o.reversed_by IS NULL', [lotId], 50);

/** Per l'export: dal più vecchio, senza limite di righe */
export function eventsForRegister(db: DB, f: EventFilter) {
  const w = eventWhere(f);
  return getEvents(db, w.sql, w.p).reverse();
}

const STOCK_JOBS: Record<string, string> = { rinvaso: 'Rinvaso', carico_talea: 'Messa a radicare di talee' };
/** Rinvasi e talee sono già nel magazzino: nel quaderno si riportano, senza scriverli due volte */
export function stockJobs(db: DB, f: EventFilter) {
  return all(db, `SELECT o.id, o.date, o.type, o.operator, u.full_name user_name, l.site_code, l.id lot_id, l.code lot_code, v.botanical_name, SUM(m.qty) pcs, GROUP_CONCAT(DISTINCT area.code) areas
    FROM operations o JOIN movements m ON m.op_id = o.id AND m.qty > 0 JOIN lots l ON l.id = m.lot_id JOIN articles a ON a.code = l.article_code JOIN varieties v ON v.code = a.variety_code
    JOIN locations loc ON loc.id = m.location_id JOIN locations area ON area.id = COALESCE(loc.parent_id, loc.id) LEFT JOIN users u ON u.id = o.user_id
    WHERE o.type IN ('rinvaso','carico_talea') AND o.reversed_by IS NULL AND l.cancelled = 0
      ${f.from ? 'AND o.date >= ?' : ''} ${f.to ? 'AND o.date <= ?' : ''} ${f.site ? 'AND l.site_code = ?' : ''} ${f.location_id ? 'AND area.id = ?' : ''} ${f.variety ? 'AND a.variety_code = ?' : ''}
    GROUP BY o.id, l.id ORDER BY o.date, o.id`, ...[f.from, f.to, f.site, f.location_id ? Number(f.location_id) : null, f.variety].filter((v) => v))
    .map((r) => ({ ...r, job: STOCK_JOBS[r.type], operator: r.operator || r.user_name }) as any);
}
