// Quaderno di campagna: etichette dei prodotti (usi autorizzati), controlli prima del trattamento, tempo di carenza dei lotti.
import { DB, all, one, run, insert, tx } from '../db.js';
import { User, requirePerm, fail } from '../domain/permissions.js';
import { shortLotCode } from '../domain/codes.js';
import { catalogState, daysBetween, doseRate, normRegistration } from '../domain/phytoRegister.js';
import { DOSE_UNITS, LabelUse, checkLabel, parseDose } from '../domain/phytoLabel.js';
import { logChange, nowIso, today } from './core.js';

const text = (v: unknown) => String(v ?? '').trim();

export function addDays(d: string, days: number) {
  const x = new Date(d + 'T00:00:00Z');
  x.setUTCDate(x.getUTCDate() + Number(days));
  return x.toISOString().slice(0, 10);
}

/** Dati e stato di un prodotto nel catalogo del Ministero, cercato per numero di registrazione. null se non c'è. */
export function catalogInfo(db: DB, registrationNo: unknown, at = today()) {
  const reg = normRegistration(registrationNo);
  const c = reg && one(db, 'SELECT * FROM phyto_catalog WHERE registration_no = ?', reg);
  return c ? { registration_no: c.registration_no, name: c.name, status: c.status, expires_on: c.expires_on, revoked_on: c.revoked_on, state: catalogState(c as any, at, today()) } : null;
}

// ------------------------------------------------------------------ Usi in etichetta

const material = (db: DB, id: number) => one(db, "SELECT m.*, w.section FROM materials m JOIN material_warehouses w ON w.code = m.warehouse_code WHERE m.id = ? AND w.section = 'fitosanitario'", id);

export function labelUses(db: DB, materialId: number, archived = false) {
  return all(db, `SELECT u.*, v.botanical_name FROM phyto_label_uses u LEFT JOIN varieties v ON v.code = u.variety_code WHERE u.material_id = ? ${archived ? '' : 'AND u.archived = 0'} ORDER BY v.botanical_name, u.id`, materialId) as (LabelUse & Record<string, any>)[];
}

/** Crea o modifica un uso. Non si cancella: si archivia, così lo storico spiega i controlli fatti prima. */
export function saveLabelUse(db: DB, user: User, inp: Record<string, any>) {
  requirePerm(user, 'fitosanitario');
  const m = material(db, Number(inp.material_id));
  if (!m) fail('Prodotto fitosanitario non trovato', 404);
  const number = (k: string, label: string, int: boolean, zero = false) => {
    const s = text(inp[k]).replace(',', '.');
    if (!s) return null;
    const v = Number(s);
    if (!Number.isFinite(v) || v < 0 || (!zero && v === 0) || (int && !Number.isInteger(v))) fail(`${label}: scrivi un numero${int ? ' intero' : ''}${zero ? '' : ' maggiore di zero'}`);
    return v;
  };
  const row: Record<string, any> = {
    variety_code: text(inp.variety_code) || null, target: text(inp.target) || null,
    dose_min: number('dose_min', 'Dose minima', false), dose_max: number('dose_max', 'Dose massima', false), dose_unit: text(inp.dose_unit) || null,
    max_treatments: number('max_treatments', 'Interventi all\'anno', true), min_interval_days: number('min_interval_days', 'Giorni tra due interventi', true),
    preharvest_days: number('preharvest_days', 'Tempo di carenza', true, true), reentry_hours: number('reentry_hours', 'Tempo di rientro', false, true),
    notes: text(inp.notes) || null, archived: inp.archived ? 1 : 0,
  };
  if (row.variety_code && !one(db, 'SELECT 1 FROM varieties WHERE code = ?', row.variety_code)) fail('Coltura non trovata');
  if (row.dose_min == null && row.dose_max == null) row.dose_unit = null;
  else if (!(DOSE_UNITS as readonly string[]).includes(row.dose_unit)) fail('Scegli l\'unità della dose');
  if (row.dose_min != null && row.dose_max != null && row.dose_min > row.dose_max) fail('La dose minima è più alta della massima');
  return tx(db, () => {
    const id = Number(inp.id) || 0;
    if (!id) return insert(db, 'phyto_label_uses', { material_id: m.id, ...row, created_at: nowIso() });
    const before = one(db, 'SELECT * FROM phyto_label_uses WHERE id = ? AND material_id = ?', id, m.id);
    if (!before) fail('Uso non trovato', 404);
    for (const k of Object.keys(row)) {
      if (String(before[k] ?? '') === String(row[k] ?? '')) continue;
      run(db, `UPDATE phyto_label_uses SET ${k} = ? WHERE id = ?`, row[k], id);
      logChange(db, user, 'phyto_label_uses', id, k, before[k], row[k]);
    }
    return id;
  });
}

// ------------------------------------------------------------------ Controlli prima di registrare

/** Lotti da cui vengono queste piante, con la data fino a cui contano (la nascita del lotto derivato). Il primo è il lotto stesso. */
export function lineage(db: DB, lotId: number): { id: number; until: string; generation: number }[] {
  const out = [{ id: lotId, until: '9999-12-31', generation: 0 }];
  const seen = new Set([lotId]);
  for (let i = 0; i < out.length; i++) {
    const x = out[i];
    const until = [x.until, one(db, 'SELECT birth_date FROM lots WHERE id = ?', x.id).birth_date as string].sort()[0];
    for (const g of all(db, 'SELECT parent_id FROM genealogy WHERE child_id = ? ORDER BY parent_id', x.id)) {
      if (seen.has(g.parent_id)) continue;
      seen.add(g.parent_id);
      out.push({ id: g.parent_id, until, generation: x.generation + 1 });
    }
  }
  return out;
}

export interface EvaluateIn {
  date: string;
  target: string;
  lot_ids: number[];
  variety_code?: string | null; // sementi
  products: { material_id: number; description: string; unit: string; attrs: Record<string, any>; dose: string | null; qty: number | null }[];
  treated_amount: number | null;
  treated_unit: string | null;
  /** Trattamento da non contare tra i precedenti (quando si ricalcola) */
  exclude?: number;
  /** Carenza scritta da chi registra: si avvisa se è più corta di quella in etichetta */
  given_preharvest?: number | null;
}

/** Deroga valida quel giorno per tutte le colture trattate (nome botanico, genere o codice della varietà) */
function derogationFor(db: DB, materialId: number, date: string, crops: { code: string; name: string }[]) {
  if (!crops.length) return null;
  return all(db, 'SELECT * FROM phyto_derogations WHERE material_id = ? AND archived = 0 AND valid_from <= ? AND valid_to >= ?', materialId, date, date).find((d) => {
    const list = String(d.crops).split(/[,;]/).map((x: string) => x.trim().toLowerCase()).filter(Boolean);
    return crops.every((c) => list.some((x: string) => x === c.code.toLowerCase() || x === String(c.name ?? '').toLowerCase() || String(c.name ?? '').toLowerCase().startsWith(`${x} `)));
  }) ?? null;
}

/** Tutto quello che si può controllare prima di salvare: elenco del Ministero ed etichetta. Non scrive niente. */
export function evaluate(db: DB, inp: EvaluateIn) {
  const crops = inp.variety_code
    ? all(db, 'SELECT code, botanical_name name FROM varieties WHERE code = ?', inp.variety_code)
    : inp.lot_ids.length
      ? all(db, `SELECT DISTINCT v.code, v.botanical_name name FROM lots l JOIN articles a ON a.code = l.article_code JOIN varieties v ON v.code = a.variety_code WHERE l.id IN (${inp.lot_ids.map(() => '?').join(',')}) ORDER BY v.botanical_name`, ...inp.lot_ids)
      : [];
  const out = { blocking: [] as string[], warnings: [] as string[], no_label: [] as string[], preharvest_days: null as number | null, reentry_hours: null as number | null };
  const longest = (a: number | null, b: number | null) => (a == null ? b : b == null ? a : Math.max(a, b));
  for (const p of inp.products) {
    const cat = catalogInfo(db, p.attrs.registration_no, inp.date);
    if (cat && cat.state !== 'ammesso') {
      // QA-R9: un prodotto revocato o scaduto con una deroga valida per quella coltura e quel giorno avvisa e non blocca
      const der = derogationFor(db, p.material_id, inp.date, crops as any);
      if (der) out.warnings.push(`«${p.description}» il ${inp.date.split('-').reverse().join('/')} risulta ${cat.state}, ma è autorizzato in deroga dal ${der.valid_from.split('-').reverse().join('/')} al ${der.valid_to.split('-').reverse().join('/')} per ${der.crops}${der.decree ? ` (${der.decree})` : ''}`);
      else out.blocking.push(`«${p.description}» il ${inp.date.split('-').reverse().join('/')} risulta ${cat.state}`);
    }
    const uses = labelUses(db, p.material_id);
    const history = !uses.length ? [] : inp.lot_ids.map((id) => {
      const chain = lineage(db, id);
      const dates = chain.flatMap((c) => all(db, `SELECT t.date FROM phyto_treatments t JOIN operations o ON o.id = t.op_id JOIN phyto_treatment_lots tl ON tl.treatment_id = t.id JOIN phyto_treatment_products tp ON tp.treatment_id = t.id
        WHERE tl.lot_id = ? AND tp.material_id = ? AND o.reversed_by IS NULL AND t.date <= ? AND t.date <= ? AND t.id <> ?`, c.id, p.material_id, inp.date, c.until, inp.exclude ?? 0).map((r) => r.date as string)).sort();
      const last = dates[dates.length - 1];
      return { lot: shortLotCode(one(db, 'SELECT code FROM lots WHERE id = ?', id).code), count: dates.filter((d) => d.slice(0, 4) === inp.date.slice(0, 4)).length, last_days_ago: last ? daysBetween(last, inp.date) : null };
    });
    const r = checkLabel({ name: p.description, uses, crops: crops as any, target: inp.target, history, doses: [p.qty ? doseRate(p.qty, p.unit, inp.treated_amount, inp.treated_unit) : null, parseDose(p.dose)] });
    if (r.unknown) out.no_label.push(p.description);
    out.blocking.push(...r.blocking);
    out.warnings.push(...r.warnings);
    out.preharvest_days = longest(out.preharvest_days, r.preharvest_days);
    out.reentry_hours = longest(out.reentry_hours, r.reentry_hours);
  }
  if (inp.given_preharvest != null && out.preharvest_days != null && inp.given_preharvest < out.preharvest_days) out.warnings.push(`Carenza di ${inp.given_preharvest} giorni, ma l'etichetta ne indica ${out.preharvest_days}`);
  return out;
}

// ------------------------------------------------------------------ Tempo di carenza

/**
 * Fino a quando un lotto è in carenza in una certa data. Contano anche i trattamenti fatti sui lotti di origine prima della divisione
 * o del rinvaso: le piante sono le stesse, anche se il registro non li eredita. null se il lotto è libero.
 */
export function waitingUntil(db: DB, lotId: number, at = today()): { until: string; product: string } | null {
  const rows = lineage(db, lotId).flatMap((c) => all(db, `SELECT t.id, t.date, t.preharvest_days FROM phyto_treatments t JOIN operations o ON o.id = t.op_id JOIN phyto_treatment_lots tl ON tl.treatment_id = t.id
      WHERE tl.lot_id = ? AND o.reversed_by IS NULL AND t.preharvest_days > 0 AND t.date <= ? AND t.date <= ?`, c.id, c.until, at));
  const last = rows.map((t) => ({ id: t.id, until: addDays(t.date, t.preharvest_days) })).filter((t) => t.until >= at).sort((a, b) => b.until.localeCompare(a.until))[0];
  if (!last) return null;
  const product = all(db, 'SELECT product_name FROM phyto_treatment_products WHERE treatment_id = ? ORDER BY id', last.id).map((p) => p.product_name).join(', ');
  return { until: last.until, product };
}
