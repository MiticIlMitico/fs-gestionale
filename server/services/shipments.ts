// Fascicoli delle spedizioni estero, regole per paese e scadenze (docs/specifiche/specifiche-registro-ddt.md §3, §4, §6 · DDT-R8…R17, R21, R22)
import { DB, all, one, run, insert, tx } from '../db.js';
import { User, requirePerm, requireAny, requireAdmin, can, fail } from '../domain/permissions.js';
import { csvDate } from '../domain/csv.js';
import {
  pickRule, overlappingRule, docDueDate, alertState, invoiceAlert, beforeDepartureAlert, phytoCertTooOld, viesAfterDeparture, missingBeforeDeparture,
  shipmentFileName, countryName, isEU, PHYTO_CERT_DAYS, Alert,
} from '../domain/ddt.js';
import { addDays } from '../domain/fleet.js';
import { checkDate, nowIso, today, logChange } from './core.js';
import { ensureParty, partyName } from './parties.js';
import { getDdt, linkToShipment, syncShipmentAuto, ddtLabel, DDT_VIEW } from './ddt.js';
import { getSetting, setSetting } from './indirect.js';

const FILE_RE = /^\/uploads\/[\w.-]+\.(pdf|png|jpe?g|webp)$/i;
export const SHIPMENT_STATUS = { in_preparazione: 'In preparazione', in_viaggio: 'In viaggio', consegnato: 'Consegnato', completo: 'Completo', annullato: 'Annullato' } as const;
export const DOC_STATUS = { mancante: 'Mancante', ricevuto: 'Ricevuto', non_necessario: 'Non necessario' } as const;

// ------------------------------------------------------------------ Regole per paese (§4, DDT-R10, R11, R21)

export function listRules(db: DB) {
  return all(db, 'SELECT * FROM country_rules ORDER BY country, valid_from').map((r) => ({
    ...r,
    docs: all(db, 'SELECT d.*, t.code type_code, t.name type_name FROM country_rule_docs d JOIN doc_types t ON t.id = d.doc_type_id WHERE d.rule_id = ? ORDER BY d.sort, d.id', r.id),
    shipments: one(db, 'SELECT COUNT(*) n FROM shipments WHERE rule_id = ?', r.id).n,
  }));
}
export const listDocTypes = (db: DB) => all(db, 'SELECT * FROM doc_types ORDER BY name');

export function saveDocType(db: DB, user: User, inp: { name: string; description?: string }) {
  requireAdmin(user);
  const name = String(inp.name ?? '').trim();
  if (!name) fail('Scrivi il nome del documento');
  const code = name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30);
  if (one(db, 'SELECT 1 FROM doc_types WHERE code = ? OR lower(name) = lower(?)', code, name)) fail('Esiste già un tipo di documento con questo nome');
  return tx(db, () => insert(db, 'doc_types', { code, name, description: inp.description?.trim() || null }));
}

/** Solo l'amministratore (DDT-R21); niente periodi sovrapposti per lo stesso paese (DDT-R11) */
export function saveRule(db: DB, user: User, inp: { id?: number; country: string; name: string; valid_from: string; valid_to?: string | null; draft?: boolean; notes?: string; docs?: any[] }) {
  requireAdmin(user);
  const country = String(inp.country ?? '').trim().toUpperCase();
  if (!/^([A-Z]{2}|UE)$/.test(country)) fail('Paese non valido: sigla di due lettere (NL, GB…) oppure UE per tutti i paesi dell\'Unione');
  const name = String(inp.name ?? '').trim() || countryName(country);
  const from = checkDate(inp.valid_from, 'Valida dal');
  const to = inp.valid_to ? checkDate(inp.valid_to, 'Valida al') : null;
  if (to && to < from) fail('La regola finisce prima di iniziare');
  return tx(db, () => {
    const rules = all(db, 'SELECT * FROM country_rules');
    const clash = overlappingRule(rules, { id: inp.id ?? null, country, valid_from: from, valid_to: to });
    if (clash) fail(`Si sovrappone a «${clash.name}» (dal ${csvDate(clash.valid_from)}${clash.valid_to ? ` al ${csvDate(clash.valid_to)}` : ''}): due regole dello stesso paese non possono avere periodi comuni (DDT-R11)`);
    let id = inp.id;
    if (id) {
      const r = one(db, 'SELECT * FROM country_rules WHERE id = ?', id);
      if (!r) fail('Regola non trovata', 404);
      const row = { country, name, valid_from: from, valid_to: to, draft: inp.draft === undefined ? r.draft : inp.draft ? 1 : 0, notes: inp.notes === undefined ? r.notes : inp.notes?.trim() || null };
      for (const [k, v] of Object.entries(row)) if ((r[k] ?? null) !== (v ?? null)) logChange(db, user, 'country_rules', id, k, r[k], v);
      run(db, 'UPDATE country_rules SET country = ?, name = ?, valid_from = ?, valid_to = ?, draft = ?, notes = ? WHERE id = ?', country, name, from, to, row.draft, row.notes, id);
    } else {
      id = insert(db, 'country_rules', { country, name, valid_from: from, valid_to: to, draft: inp.draft ? 1 : 0, notes: inp.notes?.trim() || null, created_at: nowIso(), created_by: user.id });
      logChange(db, user, 'country_rules', id, 'creata', null, `${country} dal ${csvDate(from)}`);
    }
    if (inp.docs) saveRuleDocs(db, user, id!, inp.docs);
    return id!;
  });
}

/** Le voci della regola. Le voci già usate dai fascicoli restano: un fascicolo conserva i documenti con cui è nato */
function saveRuleDocs(db: DB, user: User, ruleId: number, docs: any[]) {
  const before = all(db, 'SELECT d.*, t.name type_name FROM country_rule_docs d JOIN doc_types t ON t.id = d.doc_type_id WHERE d.rule_id = ?', ruleId);
  const keep = new Set<number>();
  docs.forEach((d, i) => {
    const t = one(db, 'SELECT * FROM doc_types WHERE id = ? OR code = ?', d.doc_type_id ?? 0, d.type_code ?? '');
    if (!t) fail(`Riga ${i + 1}: scegli il documento`);
    if (d.moment !== 'prima' && d.moment !== 'dopo') fail(`Riga ${i + 1}: indica se serve prima o dopo la partenza`);
    if (d.base && !['partenza', 'arrivo', 'fine_mese', 'data_documento'].includes(d.base)) fail(`Riga ${i + 1}: base della scadenza non valida`);
    const n = (v: any) => (v === '' || v == null ? null : Number(v));
    if (d.base === 'fine_mese' && !(n(d.next_month_day)! >= 1 && n(d.next_month_day)! <= 28)) fail(`Riga ${i + 1}: indica il giorno del mese successivo (1–28)`);
    const row = {
      rule_id: ruleId, doc_type_id: t.id, mandatory: d.mandatory === false || d.mandatory === 0 ? 0 : 1, moment: d.moment, base: d.base || null, days: n(d.days),
      next_month_day: n(d.next_month_day), internal: d.internal ? 1 : 0, warn_days: n(d.warn_days) ?? 0, who: d.who?.trim() || null, notes: d.notes?.trim() || null, sort: i,
    };
    if (d.id && before.some((b) => b.id === d.id)) {
      const b = before.find((x) => x.id === d.id)!;
      for (const [k, v] of Object.entries(row)) if (k !== 'sort' && (b[k] ?? null) !== (v ?? null)) logChange(db, user, 'country_rules', ruleId, `${b.type_name}.${k}`, b[k], v);
      const keys = Object.keys(row);
      run(db, `UPDATE country_rule_docs SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => (row as any)[k]), d.id);
      keep.add(d.id);
    } else {
      keep.add(insert(db, 'country_rule_docs', row));
      logChange(db, user, 'country_rules', ruleId, 'documento', null, t.name);
    }
  });
  for (const b of before)
    if (!keep.has(b.id)) {
      if (one(db, 'SELECT 1 FROM shipment_docs WHERE rule_doc_id = ?', b.id)) run(db, 'UPDATE shipment_docs SET rule_doc_id = NULL WHERE rule_doc_id = ?', b.id);
      run(db, 'DELETE FROM country_rule_docs WHERE id = ?', b.id);
      logChange(db, user, 'country_rules', ruleId, 'documento', b.type_name, null);
    }
}

export function shipmentSettings(db: DB) {
  return { contest_days: Number(getSetting(db, 'ddt_contest_days', '15')), intrastat_period: getSetting(db, 'intrastat_period', 'mensile') };
}
export function saveShipmentSettings(db: DB, user: User, inp: { contest_days?: number; intrastat_period?: string }) {
  requireAdmin(user);
  const b = shipmentSettings(db);
  if (inp.contest_days !== undefined) {
    if (!(Number(inp.contest_days) > 0)) fail('Giorni non validi');
    setSetting(db, 'ddt_contest_days', String(Number(inp.contest_days)));
    logChange(db, user, 'settings', 'ddt_contest_days', 'value', b.contest_days, inp.contest_days);
  }
  if (inp.intrastat_period !== undefined) {
    if (!['mensile', 'trimestrale'].includes(inp.intrastat_period)) fail('Periodicità Intrastat: mensile o trimestrale');
    setSetting(db, 'intrastat_period', inp.intrastat_period);
    logChange(db, user, 'settings', 'intrastat_period', 'value', b.intrastat_period, inp.intrastat_period);
  }
  return shipmentSettings(db);
}

// ------------------------------------------------------------------ Fascicolo (§3)

const ruleAt = (db: DB, country: string, date: string) => pickRule(all(db, 'SELECT * FROM country_rules ORDER BY valid_from'), country, date);
const ruleDocs = (db: DB, ruleId: number) => all(db, 'SELECT * FROM country_rule_docs WHERE rule_id = ? ORDER BY sort, id', ruleId);

/**
 * DDT-R10: crea i documenti della regola. Se la regola cambia, aggiunge i documenti nuovi e tiene quelli già
 * ricevuti; i mancanti che la nuova regola non chiede più diventano «non necessari» con il motivo (niente si cancella).
 */
function applyRule(db: DB, shipmentId: number, rule: any, why: string) {
  const docs = all(db, 'SELECT sd.*, t.code FROM shipment_docs sd JOIN doc_types t ON t.id = sd.doc_type_id WHERE sd.shipment_id = ?', shipmentId);
  const wanted = ruleDocs(db, rule.id);
  const wantedTypes = new Set(wanted.map((w) => w.doc_type_id));
  let added = 0;
  for (const w of wanted) {
    const have = docs.find((d) => d.doc_type_id === w.doc_type_id);
    if (have) {
      run(db, 'UPDATE shipment_docs SET rule_doc_id = ?, mandatory = ?, moment = ? WHERE id = ?', w.id, w.mandatory, w.moment, have.id);
      if (have.status === 'non_necessario' && have.reason?.startsWith('Non richiesto dalla regola')) run(db, "UPDATE shipment_docs SET status = 'mancante', reason = NULL WHERE id = ?", have.id);
    } else {
      insert(db, 'shipment_docs', { shipment_id: shipmentId, doc_type_id: w.doc_type_id, rule_doc_id: w.id, mandatory: w.mandatory, moment: w.moment, status: 'mancante' });
      added++;
    }
  }
  let dropped = 0;
  for (const d of docs)
    if (!d.manual && !wantedTypes.has(d.doc_type_id) && d.status === 'mancante') {
      run(db, "UPDATE shipment_docs SET status = 'non_necessario', reason = ?, rule_doc_id = NULL WHERE id = ?", `Non richiesto dalla regola «${rule.name}» (${why})`, d.id);
      dropped++;
    } else if (!d.manual && !wantedTypes.has(d.doc_type_id)) run(db, 'UPDATE shipment_docs SET rule_doc_id = NULL, mandatory = 0 WHERE id = ?', d.id);
  run(db, 'UPDATE shipments SET rule_id = ? WHERE id = ?', rule.id, shipmentId);
  return { added, dropped };
}

/** DDT-R9: SP-AAAA-NNN, contatore annuale, assegnato alla creazione e mai cambiato */
function nextCode(db: DB, year: number) {
  const seq = Number(one(db, 'SELECT COALESCE(MAX(seq), 0) m FROM shipments WHERE year = ?', year).m) + 1;
  return { code: `SP-${year}-${String(seq).padStart(3, '0')}`, seq };
}

export function createShipment(db: DB, user: User, inp: { country: string; party_id?: number | null; party_name?: string; party_vat?: string; dest_address?: string; carrier_id?: number | null; carrier_name?: string; broker_id?: number | null; broker_name?: string; planned_departure?: string | null; ddt_ids?: number[]; notes?: string }) {
  requirePerm(user, 'fascicoli');
  const country = String(inp.country ?? '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) fail('Scegli il paese di destinazione');
  if (country === 'IT') fail('Le spedizioni in Italia non hanno fascicolo: basta il DDT (§3)');
  const planned = inp.planned_departure ? checkDate(inp.planned_departure, 'Partenza prevista') : null;
  return tx(db, () => {
    const rule = ruleAt(db, country, planned ?? today());
    if (!rule) fail(`Non c'è una regola per ${countryName(country)} valida al ${csvDate(planned ?? today())}: l'amministratore la aggiunge in Regole per paese`);
    const firstDdt = inp.ddt_ids?.length ? getDdt(db, Number(inp.ddt_ids[0])) : null;
    const partyId = inp.party_id || inp.party_name?.trim() ? ensureParty(db, user, { id: inp.party_id, name: inp.party_name, vat: inp.party_vat, country }, 'customer') : firstDdt?.party_id ?? null;
    if (!partyId) fail('Indica il cliente');
    const year = Number((planned ?? today()).slice(0, 4));
    const { code, seq } = nextCode(db, year);
    const id = insert(db, 'shipments', {
      code, year, seq, country, party_id: partyId, dest_address: inp.dest_address?.trim() || firstDdt?.dest_address || null,
      carrier_id: inp.carrier_id || inp.carrier_name?.trim() ? ensureParty(db, user, { id: inp.carrier_id, name: inp.carrier_name }, 'carrier') : firstDdt?.carrier_id ?? null,
      broker_id: inp.broker_id || inp.broker_name?.trim() ? ensureParty(db, user, { id: inp.broker_id, name: inp.broker_name }, 'broker') : null,
      planned_departure: planned, status: 'in_preparazione', notes: inp.notes?.trim() || null, created_at: nowIso(), created_by: user.id,
    });
    applyRule(db, id, rule, 'apertura');
    logChange(db, user, 'shipments', id, 'creato', null, `${code} · ${countryName(country)} · regola «${rule.name}»`);
    for (const did of inp.ddt_ids ?? []) linkToShipment(db, user, Number(did), id);
    syncShipmentAuto(db, id);
    return { id, code };
  });
}

const getShipment = (db: DB, id: number) => {
  const s = one(db, 'SELECT * FROM shipments WHERE id = ?', id);
  if (!s) fail('Fascicolo non trovato', 404);
  return s;
};

/** Dati del fascicolo; cambiando paese o partenza prevista si riapplica la regola (DDT-R10) */
export function updateShipment(db: DB, user: User, id: number, inp: { country?: string; party_id?: number | null; party_name?: string; dest_address?: string | null; carrier_id?: number | null; carrier_name?: string; broker_id?: number | null; broker_name?: string; planned_departure?: string | null; notes?: string | null }) {
  requirePerm(user, 'fascicoli');
  return tx(db, () => {
    const s = getShipment(db, id);
    if (s.status === 'annullato') fail('Il fascicolo è annullato');
    const row: Record<string, any> = {};
    if (inp.country !== undefined) {
      const c = inp.country.toUpperCase();
      if (!/^[A-Z]{2}$/.test(c) || c === 'IT') fail('Paese non valido');
      if (c !== s.country && one(db, "SELECT 1 FROM ddts WHERE shipment_id = ? AND status <> 'annullato'", id)) fail('Il fascicolo ha DDT collegati per un altro paese: scollegali prima di cambiare paese');
      row.country = c;
    }
    if (inp.planned_departure !== undefined) row.planned_departure = inp.planned_departure ? checkDate(inp.planned_departure, 'Partenza prevista') : null;
    if (inp.dest_address !== undefined) row.dest_address = inp.dest_address?.trim() || null;
    if (inp.notes !== undefined) row.notes = inp.notes?.trim() || null;
    if (inp.party_id !== undefined || inp.party_name) row.party_id = ensureParty(db, user, { id: inp.party_id, name: inp.party_name }, 'customer');
    if (inp.carrier_id !== undefined || inp.carrier_name !== undefined) row.carrier_id = inp.carrier_id || inp.carrier_name?.trim() ? ensureParty(db, user, { id: inp.carrier_id, name: inp.carrier_name }, 'carrier') : null;
    if (inp.broker_id !== undefined || inp.broker_name !== undefined) row.broker_id = inp.broker_id || inp.broker_name?.trim() ? ensureParty(db, user, { id: inp.broker_id, name: inp.broker_name }, 'broker') : null;
    const changed = Object.entries(row).filter(([k, v]) => (s[k] ?? null) !== (v ?? null));
    for (const [k, v] of changed) logChange(db, user, 'shipments', id, k, s[k], v);
    if (changed.length) run(db, `UPDATE shipments SET ${changed.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, ...changed.map(([, v]) => v), id);
    let warning: string | null = null;
    if (changed.some(([k]) => k === 'country' || k === 'planned_departure') && !s.actual_departure) warning = recheckRule(db, user, id, 'partenza prevista o paese cambiati');
    syncShipmentAuto(db, id);
    return { ok: true, warning };
  });
}

/** DDT-R10: ricontrolla la regola; se è diversa avvisa e aggiorna i documenti */
function recheckRule(db: DB, user: User, id: number, why: string): string | null {
  const s = getShipment(db, id);
  const date = s.actual_departure ?? s.planned_departure ?? today();
  const rule = ruleAt(db, s.country, date);
  if (!rule) fail(`Non c'è una regola per ${countryName(s.country)} valida al ${csvDate(date)}`);
  if (rule.id === s.rule_id) return null;
  const old = s.rule_id ? one(db, 'SELECT name FROM country_rules WHERE id = ?', s.rule_id)?.name : null;
  const r = applyRule(db, id, rule, why);
  const warning = `Al ${csvDate(date)} vale la regola «${rule.name}»${old ? ` invece di «${old}»` : ''}: ${r.added === 1 ? 'aggiunto 1 documento' : `aggiunti ${r.added} documenti`}${r.dropped ? `, ${r.dropped} non più richiesti` : ''}. I documenti già ricevuti restano.`;
  run(db, 'UPDATE shipments SET rule_warning = ? WHERE id = ?', warning, id);
  logChange(db, user, 'shipments', id, 'regola', old, rule.name, warning);
  return warning;
}

/** DDT-R12: «In viaggio» solo con i documenti «prima della partenza» ricevuti o non necessari; altrimenti forzatura con permesso e motivo */
export function departShipment(db: DB, user: User, id: number, inp: { date: string; force_reason?: string }) {
  requirePerm(user, 'fascicoli');
  const date = checkDate(inp.date, 'Data di partenza effettiva');
  return tx(db, () => {
    const s = getShipment(db, id);
    if (s.status === 'annullato') fail('Il fascicolo è annullato');
    if (s.actual_departure) fail(`Il fascicolo è già partito il ${csvDate(s.actual_departure)}`);
    if (!one(db, "SELECT 1 FROM ddts WHERE shipment_id = ? AND status <> 'annullato'", id)) fail('Collega almeno un DDT prima della partenza');
    if (date > today()) fail('La partenza effettiva non può essere nel futuro');
    run(db, 'UPDATE shipments SET actual_departure = ? WHERE id = ?', date, id);
    const warning = recheckRule(db, user, id, 'partenza effettiva');
    const missing = missingBeforeDeparture(all(db, 'SELECT sd.*, t.name FROM shipment_docs sd JOIN doc_types t ON t.id = sd.doc_type_id WHERE sd.shipment_id = ?', id));
    if (missing.length) {
      const names = missing.map((m: any) => m.name).join(', ');
      if (!inp.force_reason?.trim()) fail(`Mancano documenti da avere prima della partenza: ${names} (DDT-R12)`);
      requirePerm(user, 'fascicoli_forza');
      run(db, 'UPDATE shipments SET force_reason = ? WHERE id = ?', inp.force_reason!.trim(), id);
      logChange(db, user, 'shipments', id, 'partenza forzata', null, names, inp.force_reason!.trim());
    }
    logChange(db, user, 'shipments', id, 'actual_departure', null, date);
    syncShipmentAuto(db, id);
    return { ok: true, warning, forced: missing.length > 0 };
  });
}

export function arriveShipment(db: DB, user: User, id: number, inp: { date: string }) {
  requirePerm(user, 'fascicoli');
  const date = checkDate(inp.date, 'Data di arrivo');
  return tx(db, () => {
    const s = getShipment(db, id);
    if (s.status === 'annullato') fail('Il fascicolo è annullato');
    if (!s.actual_departure) fail('Prima segna la partenza effettiva');
    if (date < s.actual_departure) fail('L\'arrivo non può venire prima della partenza');
    if (date > today()) fail('La data di arrivo non può essere nel futuro');
    logChange(db, user, 'shipments', id, 'arrival_date', s.arrival_date, date);
    run(db, 'UPDATE shipments SET arrival_date = ? WHERE id = ?', date, id);
    syncShipmentAuto(db, id);
    return { status: getShipment(db, id).status };
  });
}

/** Correzione delle date da parte dell'amministratore, con motivo */
export function correctShipmentDates(db: DB, user: User, id: number, inp: { actual_departure?: string | null; arrival_date?: string | null; reason: string }) {
  requireAdmin(user);
  if (!inp.reason?.trim()) fail('Scrivi il motivo della correzione');
  return tx(db, () => {
    const s = getShipment(db, id);
    for (const k of ['actual_departure', 'arrival_date'] as const)
      if (inp[k] !== undefined) {
        const v = inp[k] ? checkDate(inp[k], k === 'arrival_date' ? 'Data di arrivo' : 'Partenza effettiva') : null;
        if ((s[k] ?? null) !== v) {
          run(db, `UPDATE shipments SET ${k} = ? WHERE id = ?`, v, id);
          logChange(db, user, 'shipments', id, k, s[k], v, inp.reason.trim());
        }
      }
    const after = getShipment(db, id);
    if (after.arrival_date && after.actual_departure && after.arrival_date < after.actual_departure) fail('L\'arrivo non può venire prima della partenza');
    if (!after.actual_departure && after.arrival_date) fail('Senza partenza non c\'è arrivo');
    if (!after.actual_departure) run(db, "UPDATE shipments SET status = 'in_preparazione' WHERE id = ?", id);
    syncShipmentAuto(db, id);
    return { ok: true };
  });
}

export function cancelShipment(db: DB, user: User, id: number, reason: string) {
  requirePerm(user, 'fascicoli');
  if (!String(reason ?? '').trim()) fail('Scrivi il motivo: spedizione non partita, errore…');
  return tx(db, () => {
    const s = getShipment(db, id);
    if (s.status === 'annullato') fail('Fascicolo già annullato');
    if (s.actual_departure) fail('La spedizione è già partita: non si annulla');
    if (one(db, "SELECT 1 FROM ddts WHERE shipment_id = ? AND status = 'fatturato'", id)) fail('Ci sono DDT già fatturati in questo fascicolo');
    const ddts = all(db, 'SELECT * FROM ddts WHERE shipment_id = ?', id);
    run(db, 'UPDATE ddts SET shipment_id = NULL WHERE shipment_id = ?', id);
    run(db, "UPDATE shipments SET status = 'annullato', cancel_reason = ? WHERE id = ?", reason.trim(), id);
    logChange(db, user, 'shipments', id, 'status', s.status, 'annullato', `${reason.trim()}${ddts.length ? ` · DDT liberati: ${ddts.map((d) => d.number).join(', ')}` : ''}`);
    return { ok: true };
  });
}

export function linkDdts(db: DB, user: User, id: number, ddtIds: number[]) {
  requirePerm(user, 'fascicoli');
  return tx(db, () => {
    for (const d of ddtIds) linkToShipment(db, user, Number(d), id);
    return { ok: true };
  });
}
export function unlinkDdt(db: DB, user: User, id: number, ddtId: number) {
  requirePerm(user, 'fascicoli');
  return tx(db, () => {
    const s = getShipment(db, id);
    const d = getDdt(db, ddtId);
    if (d.shipment_id !== id) fail('Il DDT non è in questo fascicolo');
    if (s.actual_departure) fail('La spedizione è partita: i DDT restano nel fascicolo');
    if (d.status === 'fatturato' && d.dest_country !== 'IT') fail('Il DDT è fatturato: deve restare in un fascicolo (DDT-R8)');
    run(db, 'UPDATE ddts SET shipment_id = NULL WHERE id = ?', ddtId);
    logChange(db, user, 'shipments', id, 'ddt', ddtLabel(d), null);
    syncShipmentAuto(db, id);
    return { ok: true };
  });
}

// ------------------------------------------------------------------ Documenti del fascicolo (§3.2)

const getDoc = (db: DB, id: number) => {
  const d = one(db, 'SELECT sd.*, t.code type_code, t.name type_name, s.code shipment_code, s.status shipment_status FROM shipment_docs sd JOIN doc_types t ON t.id = sd.doc_type_id JOIN shipments s ON s.id = sd.shipment_id WHERE sd.id = ?', id);
  if (!d) fail('Documento non trovato', 404);
  return d;
};

/** Ricevuto: numero, data, file (nome automatico SP-AAAA-NNN-<tipo>) */
export function receiveDoc(db: DB, user: User, docId: number, inp: { number?: string | null; date?: string | null; url?: string | null }) {
  requirePerm(user, 'fascicoli');
  return tx(db, () => {
    const d = getDoc(db, docId);
    if (d.shipment_status === 'annullato') fail('Il fascicolo è annullato');
    if (inp.url && !FILE_RE.test(inp.url)) fail('Allega un PDF o un\'immagine');
    const date = inp.date ? checkDate(inp.date, 'Data del documento') : null;
    if (!inp.url && !inp.number?.trim() && !date && !d.url) fail('Allega il file o scrivi almeno numero o data');
    const before = `${d.status}${d.number ? ` n. ${d.number}` : ''}${d.date ? ` del ${csvDate(d.date)}` : ''}`;
    run(db, "UPDATE shipment_docs SET status = 'ricevuto', number = ?, date = ?, url = COALESCE(?, url), reason = NULL, updated_at = ?, updated_by = ? WHERE id = ?",
      inp.number?.trim() || d.number || null, date ?? d.date, inp.url ?? null, nowIso(), user.id, docId);
    if (inp.url) {
      const ext = inp.url.split('.').pop()!.toLowerCase();
      const n = one(db, "SELECT COUNT(*) n FROM attachments WHERE object_type = 'shipment_doc' AND object_id = ?", docId).n;
      insert(db, 'attachments', { object_type: 'shipment_doc', object_id: docId, kind: d.type_code, url: inp.url, name: shipmentFileName(d.shipment_code, d.type_code, ext, n), doc_date: date, uploaded_by: user.id, uploaded_at: nowIso() });
    }
    logChange(db, user, 'shipments', d.shipment_id, d.type_name, before, `ricevuto${inp.number ? ` n. ${inp.number}` : ''}${date ? ` del ${csvDate(date)}` : ''}`);
    syncShipmentAuto(db, d.shipment_id);
    return { alerts: docAlerts(db, getDoc(db, docId), getShipment(db, d.shipment_id)) };
  });
}

/** DDT-R14: «non necessario» con permesso e motivo */
export function notNeededDoc(db: DB, user: User, docId: number, reason: string) {
  requirePerm(user, 'fascicoli_non_necessario');
  if (!String(reason ?? '').trim()) fail('Scrivi perché il documento non serve (DDT-R14)');
  return tx(db, () => {
    const d = getDoc(db, docId);
    if (d.shipment_status === 'annullato') fail('Il fascicolo è annullato');
    run(db, "UPDATE shipment_docs SET status = 'non_necessario', reason = ?, updated_at = ?, updated_by = ? WHERE id = ?", reason.trim(), nowIso(), user.id, docId);
    logChange(db, user, 'shipments', d.shipment_id, d.type_name, d.status, 'non necessario', reason.trim());
    syncShipmentAuto(db, d.shipment_id);
    return { ok: true };
  });
}
/** Torna «mancante» (es. documento sbagliato); resta nello storico */
export function resetDoc(db: DB, user: User, docId: number, reason: string) {
  requirePerm(user, 'fascicoli');
  if (!String(reason ?? '').trim()) fail('Scrivi il motivo');
  return tx(db, () => {
    const d = getDoc(db, docId);
    run(db, "UPDATE shipment_docs SET status = 'mancante', reason = NULL, updated_at = ?, updated_by = ? WHERE id = ?", nowIso(), user.id, docId);
    logChange(db, user, 'shipments', d.shipment_id, d.type_name, d.status, 'mancante', reason.trim());
    syncShipmentAuto(db, d.shipment_id);
    return { ok: true };
  });
}
/** Un documento in più, aggiunto a mano (§3.1) */
export function addManualDoc(db: DB, user: User, shipmentId: number, inp: { doc_type_id: number; mandatory?: boolean; moment?: string }) {
  requirePerm(user, 'fascicoli');
  return tx(db, () => {
    const s = getShipment(db, shipmentId);
    if (s.status === 'annullato') fail('Il fascicolo è annullato');
    const t = one(db, 'SELECT * FROM doc_types WHERE id = ?', inp.doc_type_id);
    if (!t) fail('Scegli il documento');
    if (one(db, "SELECT 1 FROM shipment_docs WHERE shipment_id = ? AND doc_type_id = ? AND status <> 'non_necessario'", shipmentId, t.id)) fail(`${t.name} è già nell'elenco`);
    const id = insert(db, 'shipment_docs', { shipment_id: shipmentId, doc_type_id: t.id, mandatory: inp.mandatory ? 1 : 0, moment: inp.moment === 'prima' ? 'prima' : 'dopo', status: 'mancante', manual: 1 });
    logChange(db, user, 'shipments', shipmentId, 'documento', null, `${t.name} (aggiunto a mano)`);
    syncShipmentAuto(db, shipmentId);
    return id;
  });
}

// ------------------------------------------------------------------ Scadenze e avvisi (DDT-R15…R17, §6.1)

/** Avvisi di un documento: scadenza (R15), certificato fitosanitario (R16), VIES (R17) */
export function docAlerts(db: DB, d: any, s: any, t = today()) {
  const rd = d.rule_doc_id ? one(db, 'SELECT * FROM country_rule_docs WHERE id = ?', d.rule_doc_id) : null;
  const due = rd ? docDueDate(rd, { actual_departure: s.actual_departure, arrival_date: s.arrival_date, doc_date: d.date }) : null;
  const out: { kind: string; state: Alert; text: string; due?: string | null }[] = [];
  if (d.status === 'mancante' && s.status !== 'annullato') {
    if (d.moment === 'prima' && !s.actual_departure && d.mandatory) {
      const st = beforeDepartureAlert(s.planned_departure, rd?.warn_days || 2, t);
      if (st !== 'ok') out.push({ kind: 'prima', state: st, due: s.planned_departure, text: `${d.type_name ?? d.name}: serve prima della partenza prevista del ${csvDate(s.planned_departure)}` });
    }
    if (due) {
      const st = alertState(due, rd?.warn_days ?? 0, t);
      if (st !== 'ok') out.push({ kind: 'scadenza', state: st, due, text: `${d.type_name ?? d.name}: ${st === 'scaduto' ? 'scaduto il' : 'entro il'} ${csvDate(due)}${rd?.internal ? ' (scadenza interna)' : ''}` });
    }
  }
  if (d.status === 'ricevuto') {
    const code = d.type_code ?? d.code;
    const old = code === 'cert_fito' ? phytoCertTooOld(d.date, s.actual_departure) : null;
    if (old) out.push({ kind: 'validita', state: 'scaduto', text: `Certificato fitosanitario del ${csvDate(d.date)}: ${old} giorni prima della partenza, oltre i ${PHYTO_CERT_DAYS} (DDT-R16)` });
    if (code === 'vies' && isEU(s.country) && viesAfterDeparture(d.date, s.actual_departure)) out.push({ kind: 'vies', state: 'scaduto', text: `Controllo VIES del ${csvDate(d.date)}, dopo la partenza del ${csvDate(s.actual_departure)}: documento non valido (DDT-R17)` });
  }
  return { due, alerts: out };
}

export function shipmentDetail(db: DB, user: User, id: number) {
  requireAny(user, DDT_VIEW);
  const s = getShipment(db, id);
  const docs = all(db, 'SELECT sd.*, t.code type_code, t.name type_name, t.description type_description, u.full_name user_name FROM shipment_docs sd JOIN doc_types t ON t.id = sd.doc_type_id LEFT JOIN users u ON u.id = sd.updated_by WHERE sd.shipment_id = ? ORDER BY sd.moment DESC, sd.mandatory DESC, sd.id', id)
    .map((d) => {
      const rd = d.rule_doc_id ? one(db, 'SELECT * FROM country_rule_docs WHERE id = ?', d.rule_doc_id) : null;
      const a = docAlerts(db, d, s);
      return { ...d, rule: rd, due_date: a.due, alerts: a.alerts, files: all(db, "SELECT * FROM attachments WHERE object_type = 'shipment_doc' AND object_id = ? ORDER BY id", d.id) };
    });
  return {
    ...s, country_name: countryName(s.country), party: s.party_id ? one(db, 'SELECT * FROM parties WHERE id = ?', s.party_id) : null,
    carrier_name: partyName(db, s.carrier_id), broker_name: partyName(db, s.broker_id), extra_eu: !isEU(s.country),
    rule: s.rule_id ? one(db, 'SELECT * FROM country_rules WHERE id = ?', s.rule_id) : null,
    ddts: all(db, 'SELECT d.*, c.name causale_name FROM ddts d JOIN ddt_causali c ON c.id = d.causale_id WHERE d.shipment_id = ? ORDER BY d.date, d.number', id),
    docs, missing_before: missingBeforeDeparture(docs).map((d: any) => d.type_name),
    history: all(db, "SELECT c.*, u.full_name user_name FROM change_log c LEFT JOIN users u ON u.id = c.user_id WHERE c.table_name = 'shipments' AND c.record_id = ? ORDER BY c.id DESC", String(id)),
    can_force: can(user, 'fascicoli_forza'), can_not_needed: can(user, 'fascicoli_non_necessario'),
  };
}

export function listShipments(db: DB, user: User, q: { status?: string; country?: string; from?: string; to?: string; q?: string; missing?: string; party_id?: string; carrier_id?: string } = {}) {
  requireAny(user, DDT_VIEW);
  const where: string[] = [];
  const p: any[] = [];
  if (q.status) { where.push('s.status = ?'); p.push(q.status); }
  if (q.country) { where.push('s.country = ?'); p.push(q.country.toUpperCase()); }
  if (q.from) { where.push('COALESCE(s.actual_departure, s.planned_departure, substr(s.created_at, 1, 10)) >= ?'); p.push(q.from); }
  if (q.to) { where.push('COALESCE(s.actual_departure, s.planned_departure, substr(s.created_at, 1, 10)) <= ?'); p.push(q.to); }
  if (q.party_id) { where.push('s.party_id = ?'); p.push(Number(q.party_id)); }
  if (q.carrier_id) { where.push('s.carrier_id = ?'); p.push(Number(q.carrier_id)); }
  if (q.q) { where.push('(lower(s.code) LIKE ? OR lower(pa.name) LIKE ? OR EXISTS (SELECT 1 FROM ddts d WHERE d.shipment_id = s.id AND lower(d.number) LIKE ?))'); p.push(...Array(3).fill(`%${q.q.toLowerCase()}%`)); }
  if (q.missing) { where.push("EXISTS (SELECT 1 FROM shipment_docs sd WHERE sd.shipment_id = s.id AND sd.doc_type_id = ? AND sd.status = 'mancante')"); p.push(Number(q.missing)); }
  const t = today();
  return all(db, `SELECT s.*, pa.name party_name, ca.name carrier_name FROM shipments s LEFT JOIN parties pa ON pa.id = s.party_id LEFT JOIN parties ca ON ca.id = s.carrier_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY s.year DESC, s.seq DESC`, ...p).map((s) => {
    const docs = all(db, 'SELECT sd.*, t.code type_code, t.name type_name FROM shipment_docs sd JOIN doc_types t ON t.id = sd.doc_type_id WHERE sd.shipment_id = ?', s.id);
    const alerts = docs.flatMap((d) => docAlerts(db, d, s, t).alerts);
    return {
      ...s, country_name: countryName(s.country), ddts: all(db, "SELECT id, number FROM ddts WHERE shipment_id = ? AND status <> 'annullato'", s.id),
      docs_total: docs.filter((d) => d.mandatory).length, docs_done: docs.filter((d) => d.mandatory && d.status !== 'mancante').length,
      alerts: { scaduti: alerts.filter((a) => a.state === 'scaduto').length, avvisi: alerts.filter((a) => a.state === 'avviso').length },
    };
  });
}

/** §6.1: tutto quello che manca, ordinato per scadenza, con filtro per sede, paese e tipo di documento */
export function ddtDeadlines(db: DB, user: User, q: { site?: string; country?: string; doc_type_id?: string } = {}, t = today()) {
  requireAny(user, DDT_VIEW);
  const settings = shipmentSettings(db);
  const items: { kind: string; state: Alert; due: string | null; title: string; detail: string; ddt_id?: number; shipment_id?: number; site?: string | null; country?: string; doc_type_id?: number }[] = [];
  // DDT di vendita non fatturati (DDT-R7)
  for (const d of all(db, "SELECT d.*, p.name party_name FROM ddts d JOIN ddt_causali c ON c.id = d.causale_id LEFT JOIN parties p ON p.id = d.party_id WHERE d.direction = 'uscita' AND c.kind = 'vendita' AND d.status = 'registrato'")) {
    const a = invoiceAlert(d.transport_start, t);
    if (a.state !== 'ok') items.push({ kind: 'fattura', state: a.state, due: a.due, title: `DDT ${d.number} non fatturato`, detail: `${d.party_name} · consegna del ${csvDate(d.transport_start)} · fattura differita entro il ${csvDate(a.due)}`, ddt_id: d.id, site: d.site_code, country: d.dest_country });
  }
  // DDT in ingresso contestati aperti (interna)
  for (const d of all(db, "SELECT d.*, p.name party_name FROM ddts d LEFT JOIN parties p ON p.id = d.party_id WHERE d.status = 'contestato'")) {
    const due = addDays(d.date, settings.contest_days);
    const st = alertState(due, 0, t);
    if (st !== 'ok') items.push({ kind: 'contestato', state: st, due, title: `DDT ${d.number} contestato ancora aperto`, detail: `${d.party_name} · ${d.contest_note ?? ''}`, ddt_id: d.id, site: d.site_code, country: 'IT' });
  }
  // Documenti dei fascicoli (DDT-R15…R17)
  for (const s of all(db, "SELECT s.*, p.name party_name FROM shipments s LEFT JOIN parties p ON p.id = s.party_id WHERE s.status NOT IN ('annullato','completo')")) {
    const site = one(db, 'SELECT site_code FROM ddts WHERE shipment_id = ? LIMIT 1', s.id)?.site_code ?? null;
    for (const d of all(db, 'SELECT sd.*, t.code type_code, t.name type_name FROM shipment_docs sd JOIN doc_types t ON t.id = sd.doc_type_id WHERE sd.shipment_id = ?', s.id))
      for (const a of docAlerts(db, d, s, t).alerts)
        items.push({ kind: a.kind, state: a.state, due: a.due ?? null, title: `${s.code} · ${a.text}`, detail: `${countryName(s.country)} · ${s.party_name ?? ''}${s.actual_departure ? ` · partito il ${csvDate(s.actual_departure)}` : s.planned_departure ? ` · partenza prevista ${csvDate(s.planned_departure)}` : ''}`, shipment_id: s.id, site, country: s.country, doc_type_id: d.doc_type_id });
  }
  let out = items;
  if (q.site) out = out.filter((i) => i.site === q.site);
  if (q.country) out = out.filter((i) => i.country === q.country!.toUpperCase());
  if (q.doc_type_id) out = out.filter((i) => String(i.doc_type_id) === String(q.doc_type_id));
  const order = { scaduto: 0, avviso: 1, ok: 2 } as const;
  out.sort((a, b) => order[a.state] - order[b.state] || (a.due ?? '9999').localeCompare(b.due ?? '9999'));
  return { today: t, items: out, counts: { scaduti: out.filter((i) => i.state === 'scaduto').length, avvisi: out.filter((i) => i.state === 'avviso').length } };
}

/** Contatore per la home */
export function ddtHomeCounter(db: DB, user: User) {
  if (!DDT_VIEW.some((p) => can(user, p))) return null;
  return ddtDeadlines(db, user).counts;
}
