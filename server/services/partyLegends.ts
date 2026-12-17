// Legende a colori dei clienti (docs/specifiche/specifiche-clienti.md §6, CL-R6–R8).
// Le legende valgono per tutta l'installazione. L'assegnazione è l'unica riga che si sostituisce:
// la sua storia completa sta in change_log (campo `legend:<id>`, prima e dopo sono id delle voci).
import { DB, all, one, insert, run, tx } from '../db.js';
import { User, requirePerm, requireAny, fail } from '../domain/permissions.js';
import { HEX_RE, colorDistance, COLOR_TOO_CLOSE, LEGEND_COLORS } from '../domain/parties.js';
import { nowIso, logChange } from './core.js';
import { getParty, PARTY_EDIT } from './parties.js';

export const legendField = (legendId: number) => `legend:${legendId}`;

export function listLegends(db: DB) {
  const legends = all(db, 'SELECT * FROM party_legends ORDER BY archived, is_main DESC, sort, id');
  const items = all(db, `SELECT i.*, (SELECT count(*) FROM party_legend_values v WHERE v.item_id = i.id) AS used FROM party_legend_items i ORDER BY archived, sort, id`);
  return { legends: legends.map((l) => ({ ...l, items: items.filter((i) => i.legend_id === l.id) })), colors: LEGEND_COLORS };
}

const getLegend = (db: DB, id: number) => one(db, 'SELECT * FROM party_legends WHERE id = ?', id) ?? fail('Legenda non trovata', 404);
const getItem = (db: DB, id: number) => one(db, 'SELECT * FROM party_legend_items WHERE id = ?', id) ?? fail('Voce non trovata', 404);

/** Crea o modifica una legenda. CL-R7: una sola principale, impostarne una toglie il ruolo alla precedente */
export function saveLegend(db: DB, user: User, inp: { id?: number; name?: string; description?: string | null; sort?: number; archived?: boolean; is_main?: boolean }) {
  requirePerm(user, 'clienti_legende');
  return tx(db, () => {
    const before = inp.id ? getLegend(db, Number(inp.id)) : null;
    const name = inp.name === undefined && before ? before.name : String(inp.name ?? '').trim();
    if (!name) fail('Indica il nome della legenda');
    const row: Record<string, any> = {
      name, description: inp.description === undefined ? before?.description ?? null : String(inp.description ?? '').trim() || null,
      sort: inp.sort === undefined ? before?.sort ?? 0 : Number(inp.sort) || 0,
      archived: inp.archived === undefined ? before?.archived ?? 0 : inp.archived ? 1 : 0,
    };
    let id = before?.id as number | undefined;
    if (before) {
      for (const [k, v] of Object.entries(row)) if ((before[k] ?? null) !== (v ?? null)) logChange(db, user, 'party_legends', before.id, k, before[k], v);
      run(db, 'UPDATE party_legends SET name = ?, description = ?, sort = ?, archived = ? WHERE id = ?', row.name, row.description, row.sort, row.archived, before.id);
    } else {
      id = insert(db, 'party_legends', { ...row, is_main: 0, created_at: nowIso(), created_by: user.id });
    }
    if (inp.is_main !== undefined) setMain(db, user, id!, !!inp.is_main);
    // La prima legenda creata diventa principale, così l'elenco ha subito un colore
    if (!before && !one(db, 'SELECT 1 FROM party_legends WHERE is_main = 1')) setMain(db, user, id!, true);
    return id!;
  });
}
function setMain(db: DB, user: User, id: number, main: boolean) {
  const prev = one(db, 'SELECT id FROM party_legends WHERE is_main = 1');
  if (main) {
    if (prev?.id === id) return;
    if (getLegend(db, id).archived) fail('Una legenda archiviata non può essere la principale');
    if (prev) { run(db, 'UPDATE party_legends SET is_main = 0 WHERE id = ?', prev.id); logChange(db, user, 'party_legends', prev.id, 'is_main', 1, 0); }
    run(db, 'UPDATE party_legends SET is_main = 1 WHERE id = ?', id);
    logChange(db, user, 'party_legends', id, 'is_main', 0, 1);
  } else if (prev?.id === id) {
    run(db, 'UPDATE party_legends SET is_main = 0 WHERE id = ?', id);
    logChange(db, user, 'party_legends', id, 'is_main', 1, 0);
  }
}

/** Crea o modifica una voce. Due colori troppo simili nella stessa legenda avvisano, non bloccano (§6.2) */
export function saveItem(db: DB, user: User, inp: { id?: number; legend_id?: number; name?: string; color?: string; description?: string | null; sort?: number; archived?: boolean }) {
  requirePerm(user, 'clienti_legende');
  return tx(db, () => {
    const before = inp.id ? getItem(db, Number(inp.id)) : null;
    const legendId = before?.legend_id ?? Number(inp.legend_id);
    getLegend(db, legendId);
    const name = inp.name === undefined && before ? before.name : String(inp.name ?? '').trim();
    if (!name) fail('Indica il nome della voce');
    const color = String(inp.color ?? before?.color ?? '').toLowerCase();
    if (!HEX_RE.test(color)) fail('Colore non valido: scegline uno o scrivi il codice (#rrggbb)');
    const dupName = one(db, 'SELECT id FROM party_legend_items WHERE legend_id = ? AND lower(name) = lower(?) AND id <> ? AND archived = 0', legendId, name, before?.id ?? 0);
    if (dupName) fail(`C'è già la voce «${name}» in questa legenda`);
    const row: Record<string, any> = {
      name, color, description: inp.description === undefined ? before?.description ?? null : String(inp.description ?? '').trim() || null,
      sort: inp.sort === undefined ? before?.sort ?? 0 : Number(inp.sort) || 0,
      archived: inp.archived === undefined ? before?.archived ?? 0 : inp.archived ? 1 : 0,
    };
    let id: number;
    if (before) {
      for (const [k, v] of Object.entries(row)) if ((before[k] ?? null) !== (v ?? null)) logChange(db, user, 'party_legend_items', before.id, k, before[k], v);
      run(db, 'UPDATE party_legend_items SET name = ?, color = ?, description = ?, sort = ?, archived = ? WHERE id = ?', row.name, row.color, row.description, row.sort, row.archived, before.id);
      id = before.id;
    } else id = insert(db, 'party_legend_items', { ...row, legend_id: legendId });
    const close = all(db, 'SELECT name, color FROM party_legend_items WHERE legend_id = ? AND id <> ? AND archived = 0', legendId, id)
      .filter((o) => colorDistance(o.color, color) < COLOR_TOO_CLOSE)
      .map((o) => `Il colore è molto simile a quello di «${o.name}»: si distinguono male`);
    return { id, warnings: close };
  });
}

/** CL-R8: si cancella solo ciò che non è mai stato assegnato (né oggi né in passato) */
const itemEverUsed = (db: DB, itemId: number) =>
  !!one(db, 'SELECT 1 FROM party_legend_values WHERE item_id = ?', itemId) ||
  !!one(db, "SELECT 1 FROM change_log WHERE table_name = 'parties' AND field LIKE 'legend:%' AND (before = ? OR after = ?)", String(itemId), String(itemId));

export function deleteItem(db: DB, user: User, id: number) {
  requirePerm(user, 'clienti_legende');
  return tx(db, () => {
    const it = getItem(db, id);
    if (itemEverUsed(db, id)) fail(`La voce «${it.name}» è stata assegnata almeno una volta: si può solo archiviare`);
    run(db, 'DELETE FROM party_legend_items WHERE id = ?', id);
    logChange(db, user, 'party_legend_items', id, 'deleted', it.name, null);
  });
}
export function deleteLegend(db: DB, user: User, id: number) {
  requirePerm(user, 'clienti_legende');
  return tx(db, () => {
    const l = getLegend(db, id);
    const items = all(db, 'SELECT id FROM party_legend_items WHERE legend_id = ?', id);
    if (items.some((i) => itemEverUsed(db, i.id))) fail(`La legenda «${l.name}» è stata usata: si può solo archiviare`);
    run(db, 'DELETE FROM party_legend_items WHERE legend_id = ?', id);
    run(db, 'DELETE FROM party_legends WHERE id = ?', id);
    logChange(db, user, 'party_legends', id, 'deleted', l.name, null);
  });
}

/** CL-R6: al massimo una voce per legenda. `itemId` null toglie la voce. CL-R8: una voce archiviata non si assegna */
export function setValue(db: DB, user: User, partyId: number, legendId: number, itemId: number | null) {
  requireAny(user, PARTY_EDIT);
  return tx(db, () => {
    getParty(db, partyId);
    const legend = getLegend(db, legendId);
    const cur = one(db, 'SELECT item_id FROM party_legend_values WHERE party_id = ? AND legend_id = ?', partyId, legendId);
    if ((cur?.item_id ?? null) === (itemId ?? null)) return;
    if (itemId != null) {
      const it = getItem(db, itemId);
      if (it.legend_id !== legendId) fail('La voce non è di questa legenda');
      if (it.archived) fail(`La voce «${it.name}» è archiviata e non si assegna più`);
      if (legend.archived) fail(`La legenda «${legend.name}» è archiviata`);
      run(db, `INSERT INTO party_legend_values (party_id, legend_id, item_id, set_at, set_by) VALUES (?, ?, ?, ?, ?)
               ON CONFLICT (party_id, legend_id) DO UPDATE SET item_id = excluded.item_id, set_at = excluded.set_at, set_by = excluded.set_by`,
        partyId, legendId, itemId, nowIso(), user.id);
    } else run(db, 'DELETE FROM party_legend_values WHERE party_id = ? AND legend_id = ?', partyId, legendId);
    logChange(db, user, 'parties', partyId, legendField(legendId), cur?.item_id ?? null, itemId);
  });
}
/** Assegna una voce a più clienti insieme (§6.3) */
export function setValueMany(db: DB, user: User, partyIds: number[], legendId: number, itemId: number | null) {
  requireAny(user, PARTY_EDIT);
  if (!partyIds?.length) fail('Seleziona almeno un cliente');
  return tx(db, () => { for (const id of partyIds) setValue(db, user, Number(id), legendId, itemId); return partyIds.length; });
}

/** Voci assegnate a un soggetto, con la legenda (le voci archiviate restano visibili, CL-R8) */
export const valuesOf = (db: DB, partyId: number) =>
  all(db, `SELECT l.id AS legend_id, l.name AS legend, l.is_main, i.id AS item_id, i.name, i.color, i.archived, v.set_at
           FROM party_legend_values v JOIN party_legends l ON l.id = v.legend_id JOIN party_legend_items i ON i.id = v.item_id
           WHERE v.party_id = ? ORDER BY l.is_main DESC, l.sort, l.id`, partyId);

/** §6.5: la legenda d'esempio del cliente, creata solo con il pulsante */
export function createPaymentsLegend(db: DB, user: User) {
  requirePerm(user, 'clienti_legende');
  return tx(db, () => {
    const id = saveLegend(db, user, { name: 'Pagamenti', description: 'Scelta da una persona: il gestionale non calcola la puntualità (§1.5)' });
    [['Puntuale', '#f2c94c'], ['In ritardo', '#d64545'], ['Da verificare', '#9aa0a6']].forEach(([name, color], i) => saveItem(db, user, { legend_id: id, name, color, sort: i }));
    return id;
  });
}
