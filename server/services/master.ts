// Anagrafiche: sedi, aree, settori, varietà, articoli (§3, §4.3)
import { DB, all, one, run, insert, tx } from '../db.js';
import { User, requirePerm, fail } from '../domain/permissions.js';
import { EPPO_RE } from '../domain/phytoRegister.js';
import {
  VARIETY_CODE_RE, SITE_CODE_RE, articleCode, articleDescription, suggestVarietyCode, naturalCompare, diameterCode,
} from '../domain/codes.js';
import { nowIso, logChange } from './core.js';

// ------------------------------------------------------------ Sedi e posizioni

export function createSite(db: DB, user: User, inp: { code: string; name: string }) {
  requirePerm(user, 'posizioni');
  const code = inp.code?.trim().toUpperCase();
  if (!SITE_CODE_RE.test(code)) fail('Codice sede nel formato IT-001');
  if (one(db, 'SELECT 1 FROM sites WHERE code = ?', code)) fail('Sede già esistente');
  insert(db, 'sites', { code, name: inp.name?.trim() || code });
}
export function updateSite(db: DB, user: User, code: string, inp: { name?: string; archived?: boolean; province?: string | null }) {
  requirePerm(user, 'posizioni');
  const s = one(db, 'SELECT * FROM sites WHERE code = ?', code);
  if (!s) fail('Sede non trovata', 404);
  if (inp.name != null && inp.name.trim() !== s.name) {
    run(db, 'UPDATE sites SET name = ? WHERE code = ?', inp.name.trim(), code);
    logChange(db, user, 'sites', code, 'name', s.name, inp.name.trim());
  }
  if (inp.archived != null) run(db, 'UPDATE sites SET archived = ? WHERE code = ?', inp.archived ? 1 : 0, code);
  // Provincia: serve al registro DDT per sapere se un trasferimento chiede il passaporto delle piante (DDT-R18)
  if (inp.province !== undefined) {
    const pr = inp.province?.trim().toUpperCase() || null;
    if (pr && !/^[A-Z]{2}$/.test(pr)) fail('Provincia: sigla di due lettere, es. PT');
    if (pr !== (s.province ?? null)) {
      run(db, 'UPDATE sites SET province = ? WHERE code = ?', pr, code);
      logChange(db, user, 'sites', code, 'province', s.province, pr);
    }
  }
}

export function createLocation(db: DB, user: User, inp: { site_code: string; parent_id?: number | null; code: string; type?: string; name?: string; sqm?: number }) {
  requirePerm(user, 'posizioni');
  const code = inp.code?.trim().toUpperCase();
  if (!/^[A-Z0-9]{1,6}$/.test(code ?? '')) fail('Codice posizione: lettere e numeri, es. S13, T14, B12');
  const site = one(db, 'SELECT * FROM sites WHERE code = ?', inp.site_code);
  if (!site) fail('Sede inesistente');
  let level = 'area';
  let type = inp.type;
  if (inp.parent_id) {
    const parent = one(db, 'SELECT * FROM locations WHERE id = ?', inp.parent_id);
    if (!parent || parent.level !== 'area') fail('Un settore va creato dentro una serra o terrazza');
    level = 'settore';
    type = parent.type;
    // Un'area con lotti dentro non si può dividere in settori senza prima spostarli
    const inside = Number(one(db, 'SELECT COALESCE(SUM(qty),0) s FROM movements WHERE location_id = ?', parent.id).s);
    if (inside > 0) fail(`L'area contiene ancora ${inside} pz: i settori si creano quando l'area è vuota. Sposta prima le piante in un'altra serra o terrazza, crea i settori e poi riportale nei settori.`);
  } else if (!['serra', 'terrazza'].includes(type ?? '')) fail('Tipo: serra o terrazza');
  const dup = one(db, 'SELECT 1 FROM locations WHERE site_code = ? AND code = ? AND COALESCE(parent_id,0) = ?', inp.site_code, code, inp.parent_id ?? 0);
  if (dup) fail('Codice già usato');
  return insert(db, 'locations', { site_code: inp.site_code, parent_id: inp.parent_id ?? null, level, code, type, name: inp.name?.trim() || null, sqm: inp.sqm ?? null });
}

export function updateLocation(db: DB, user: User, id: number, inp: { code?: string; name?: string; archived?: boolean; sqm?: number | null; cadastral_ref?: string | null; pcg_ref?: string | null }) {
  requirePerm(user, 'posizioni');
  const l = one(db, 'SELECT * FROM locations WHERE id = ?', id);
  if (!l) fail('Posizione non trovata', 404);
  tx(db, () => {
    if (inp.code && inp.code.trim().toUpperCase() !== l.code) {
      const code = inp.code.trim().toUpperCase();
      if (!/^[A-Z0-9]{1,6}$/.test(code)) fail('Codice non valido');
      if (one(db, 'SELECT 1 FROM locations WHERE site_code = ? AND code = ? AND COALESCE(parent_id,0) = ? AND id <> ?', l.site_code, code, l.parent_id ?? 0, id)) fail('Codice già usato');
      run(db, 'UPDATE locations SET code = ? WHERE id = ?', code, id);
      logChange(db, user, 'locations', id, 'code', l.code, code);
    }
    if (inp.name !== undefined && (inp.name ?? '') !== (l.name ?? '')) {
      run(db, 'UPDATE locations SET name = ? WHERE id = ?', inp.name || null, id);
      logChange(db, user, 'locations', id, 'name', l.name, inp.name);
    }
    for (const k of ['cadastral_ref', 'pcg_ref'] as const) {
      const v = inp[k] === undefined ? undefined : inp[k]?.trim() || null;
      if (v === undefined || v === (l[k] ?? null)) continue;
      run(db, `UPDATE locations SET ${k} = ? WHERE id = ?`, v, id);
      logChange(db, user, 'locations', id, k, l[k], v);
    }
    if (inp.sqm !== undefined) run(db, 'UPDATE locations SET sqm = ? WHERE id = ?', inp.sqm, id);
    if (inp.archived !== undefined) {
      if (inp.archived) {
        const inside = Number(one(db, 'SELECT COALESCE(SUM(m.qty),0) s FROM movements m JOIN locations x ON x.id = m.location_id WHERE x.id = ? OR x.parent_id = ?', id, id).s);
        if (inside > 0) fail(`Non si può archiviare: contiene ancora ${inside} pz`);
      }
      run(db, 'UPDATE locations SET archived = ? WHERE id = ?', inp.archived ? 1 : 0, id);
      logChange(db, user, 'locations', id, 'archived', l.archived, inp.archived ? 1 : 0);
    }
  });
}

/** Albero sedi → aree → settori con conteggi lotti/pezzi (sommati verso l'alto) */
export function locationTree(db: DB, opts: { includeArchived?: boolean } = {}) {
  const sites = all(db, `SELECT * FROM sites ${opts.includeArchived ? '' : 'WHERE archived = 0'} ORDER BY code`);
  const locs = all(db, `SELECT * FROM locations ${opts.includeArchived ? '' : 'WHERE archived = 0'}`);
  const stock = all(db, 'SELECT location_id, lot_id, SUM(qty) q FROM movements GROUP BY location_id, lot_id HAVING SUM(qty) > 0');
  const byLoc = new Map<number, { lots: Set<number>; pcs: number }>();
  for (const s of stock) {
    const e = byLoc.get(s.location_id) ?? { lots: new Set(), pcs: 0 };
    e.lots.add(s.lot_id);
    e.pcs += s.q;
    byLoc.set(s.location_id, e);
  }
  const node = (l: any): any => {
    const children = locs.filter((c) => c.parent_id === l.id).sort((a, b) => naturalCompare(a.code, b.code)).map(node);
    const own = byLoc.get(l.id);
    const lots = new Set<number>(own?.lots ?? []);
    children.forEach((c: any) => c._lots.forEach((x: number) => lots.add(x)));
    return {
      id: l.id, code: l.code, full_code: l.parent_id ? null : `${l.site_code}-${l.code}`, level: l.level, type: l.type, name: l.name, sqm: l.sqm, cadastral_ref: l.cadastral_ref, pcg_ref: l.pcg_ref,
      archived: !!l.archived, site_code: l.site_code, children, lots: lots.size, pcs: (own?.pcs ?? 0) + children.reduce((s: number, c: any) => s + c.pcs, 0), _lots: lots,
    };
  };
  const out = sites.map((s) => {
    const areas = locs.filter((l) => l.site_code === s.code && !l.parent_id).sort((a, b) => naturalCompare(a.code, b.code)).map(node);
    areas.forEach((a: any) => a.children.forEach((c: any) => (c.full_code = `${s.code}-${a.code}-${c.code}`)));
    const lots = new Set<number>();
    areas.forEach((a: any) => a._lots.forEach((x: number) => lots.add(x)));
    return { code: s.code, name: s.name, archived: !!s.archived, children: areas, lots: lots.size, pcs: areas.reduce((t: number, a: any) => t + a.pcs, 0) };
  });
  const strip = (n: any) => {
    delete n._lots;
    n.children?.forEach(strip);
    return n;
  };
  return out.map(strip);
}

// ------------------------------------------------------------ Varietà

export function suggestCode(db: DB, botanical: string) {
  const base = suggestVarietyCode(botanical);
  const taken = !!one(db, 'SELECT 1 FROM varieties WHERE code = ?', base);
  return { code: base, taken };
}

export function saveVariety(db: DB, user: User, inp: any, isNew: boolean) {
  requirePerm(user, 'articoli');
  const code = String(inp.code ?? '').trim().toUpperCase();
  if (!VARIETY_CODE_RE.test(code)) fail('Codice varietà: 6 lettere maiuscole (3 genere + 3 specie), es. FICBEN');
  for (const [k, l] of [['botanical_name', 'Nome botanico'], ['name_it', 'Nome commerciale'], ['family', 'Famiglia / gruppo merceologico']])
    if (!String(inp[k] ?? '').trim()) fail(`${l} obbligatorio`);
  const eppo = String(inp.eppo_code ?? '').trim().toUpperCase();
  if (eppo && !EPPO_RE.test(eppo)) fail('Codice EPPO: 5 o 6 lettere maiuscole o cifre, come si legge su gd.eppo.int');
  const row: Record<string, any> = {
    botanical_name: inp.botanical_name.trim(), name_it: inp.name_it.trim(), names_json: JSON.stringify(inp.names ?? {}),
    family: inp.family.trim(), usual_origin: inp.usual_origin || null, min_temp: inp.min_temp === '' || inp.min_temp == null ? null : Number(inp.min_temp),
    exposure: inp.exposure || null, environment: inp.environment || null, notes: inp.notes || null, photos_json: JSON.stringify(inp.photos ?? []),
    eppo_code: eppo || null,
  };
  if (isNew) {
    if (one(db, 'SELECT 1 FROM varieties WHERE code = ?', code)) fail(`Il codice ${code} esiste già: scegline un altro (es. con l'ultima lettera diversa)`);
    insert(db, 'varieties', { code, ...row, created_at: nowIso() });
  } else {
    const before = one(db, 'SELECT * FROM varieties WHERE code = ?', code);
    if (!before) fail('Varietà non trovata', 404);
    tx(db, () => {
      run(db, `UPDATE varieties SET ${Object.keys(row).map((k) => `${k} = ?`).join(', ')} WHERE code = ?`, ...Object.values(row), code);
      for (const k of Object.keys(row)) if (String(before[k] ?? '') !== String((row as any)[k] ?? '')) logChange(db, user, 'varieties', code, k, before[k], (row as any)[k]);
    });
  }
  return code;
}

/** Codici EPPO di più varietà insieme (Quaderno di campagna › Azienda e operatori) */
export function saveEppoCodes(db: DB, user: User, codes: Record<string, string>) {
  requirePerm(user, 'articoli');
  tx(db, () => {
    for (const [code, v] of Object.entries(codes)) {
      const b = one(db, 'SELECT eppo_code, botanical_name FROM varieties WHERE code = ?', code);
      if (!b) fail('Varietà non trovata', 404);
      const eppo = String(v ?? '').trim().toUpperCase() || null;
      if (eppo && !EPPO_RE.test(eppo)) fail(`Codice EPPO di ${b.botanical_name}: 5 o 6 lettere maiuscole o cifre`);
      if (eppo === (b.eppo_code ?? null)) continue;
      run(db, 'UPDATE varieties SET eppo_code = ? WHERE code = ?', eppo, code);
      logChange(db, user, 'varieties', code, 'eppo_code', b.eppo_code, eppo);
    }
  });
}

export function listVarieties(db: DB) {
  return all(
    db,
    `SELECT v.*, (SELECT COUNT(*) FROM articles a WHERE a.variety_code = v.code) articles,
       (SELECT COUNT(*) FROM lots l JOIN articles a ON a.code = l.article_code WHERE a.variety_code = v.code AND l.closed = 0) open_lots
     FROM varieties v ORDER BY v.botanical_name`,
  ).map((v) => ({ ...v, names: JSON.parse(v.names_json), photos: JSON.parse(v.photos_json) }));
}

// ------------------------------------------------------------ Articoli

const FORM_LABELS: Record<string, string> = { AL: 'alberello', CE: 'cespuglio', RI: 'ricadente', PI: 'piramide', SP: 'spalliera', CO: 'colonna' };
export const formLabel = (s?: string | null) => (s ? FORM_LABELS[s] ?? s : null);

export function previewArticle(db: DB, inp: { container: 'V' | 'C'; diameter: number; variety_code: string; form_suffix?: string }) {
  const v = one(db, 'SELECT * FROM varieties WHERE code = ?', inp.variety_code);
  if (!v) fail('Varietà inesistente');
  const code = articleCode(inp.container, Number(inp.diameter), v.code, inp.form_suffix || null);
  return { code, description: articleDescription(v.name_it, inp.container, Number(inp.diameter), formLabel(inp.form_suffix)), exists: !!one(db, 'SELECT 1 FROM articles WHERE code = ?', code) };
}

const ART_FIELDS = [
  'pot_shape', 'volume_l', 'description', 'descriptions_json', 'status', 'height_min', 'height_max', 'plant_form', 'plants_per_pot',
  'prev_article', 'next_article', 'pcs_tray', 'pcs_no_tray', 'pcs_cc', 'weight_g', 'ean', 'photo_top', 'photo_front', 'photos_json',
] as const;
const numOrNull = (v: any) => (v === '' || v == null ? null : Number(v));

export function saveArticle(db: DB, user: User, inp: any, existingCode?: string) {
  requirePerm(user, 'articoli');
  const fields: Record<string, any> = {
    pot_shape: inp.pot_shape || null, volume_l: numOrNull(inp.volume_l), description: String(inp.description ?? '').trim(),
    descriptions_json: JSON.stringify(inp.descriptions ?? {}), status: inp.status === 'fuori_produzione' ? 'fuori_produzione' : 'attivo',
    height_min: numOrNull(inp.height_min), height_max: numOrNull(inp.height_max), plant_form: inp.plant_form || null,
    plants_per_pot: numOrNull(inp.plants_per_pot), prev_article: inp.prev_article || null, next_article: inp.next_article || null,
    pcs_tray: numOrNull(inp.pcs_tray), pcs_no_tray: numOrNull(inp.pcs_no_tray), pcs_cc: numOrNull(inp.pcs_cc),
    weight_g: numOrNull(inp.weight_g), ean: inp.ean?.trim() || null, photo_top: inp.photo_top || null, photo_front: inp.photo_front || null,
    photos_json: JSON.stringify(inp.photos ?? []),
  };
  if (fields.height_min != null && fields.height_max != null && fields.height_min > fields.height_max) fail('Altezza minima maggiore della massima');
  if (fields.ean && !/^\d{8}(\d{5})?$/.test(fields.ean)) fail('EAN: 8 o 13 cifre');
  for (const k of ['prev_article', 'next_article']) if (fields[k] && !one(db, 'SELECT 1 FROM articles WHERE code = ?', fields[k])) fail(`Articolo ${fields[k]} inesistente`);

  if (existingCode) {
    const before = one(db, 'SELECT * FROM articles WHERE code = ?', existingCode);
    if (!before) fail('Articolo non trovato', 404);
    if (!fields.description) fields.description = before.description;
    tx(db, () => {
      run(db, `UPDATE articles SET ${ART_FIELDS.map((k) => `${k} = ?`).join(', ')} WHERE code = ?`, ...ART_FIELDS.map((k) => fields[k]), existingCode);
      for (const k of ART_FIELDS) if (String(before[k] ?? '') !== String(fields[k] ?? '') && !k.startsWith('photo')) logChange(db, user, 'articles', existingCode, k, before[k], fields[k]);
    });
    return existingCode;
  }
  const v = one(db, 'SELECT * FROM varieties WHERE code = ?', inp.variety_code);
  if (!v) fail('Scegliere la varietà');
  if (!['V', 'C'].includes(inp.container)) fail('Contenitore: vaso o ciotola');
  const diameter = Number(inp.diameter);
  diameterCode(diameter);
  const form = inp.form_suffix ? String(inp.form_suffix).toUpperCase() : null;
  if (form && !/^[A-Z]{2}$/.test(form)) fail('Suffisso di forma: 2 lettere, es. AL');
  const code = articleCode(inp.container, diameter, v.code, form);
  if (one(db, 'SELECT 1 FROM articles WHERE code = ?', code)) fail(`L'articolo ${code} esiste già`);
  if (!fields.description) fields.description = articleDescription(v.name_it, inp.container, diameter, formLabel(form));
  insert(db, 'articles', { code, variety_code: v.code, container: inp.container, diameter, form_suffix: form, ...fields, created_at: nowIso() });
  return code;
}

export function listArticles(db: DB) {
  return all(
    db,
    `SELECT a.*, v.name_it variety_name, v.botanical_name, v.family,
      (SELECT COUNT(*) FROM lots l WHERE l.article_code = a.code AND l.closed = 0 AND l.cancelled = 0) open_lots,
      (SELECT COALESCE(SUM(m.qty),0) FROM movements m JOIN lots l ON l.id = m.lot_id WHERE l.article_code = a.code) stock,
      (SELECT COALESCE(SUM(r.qty),0) FROM reservations r JOIN lots l ON l.id = r.lot_id WHERE l.article_code = a.code AND r.status = 'attiva') reserved
     FROM articles a JOIN varieties v ON v.code = a.variety_code`,
  )
    .map((a) => ({ ...a, descriptions: JSON.parse(a.descriptions_json), photos: JSON.parse(a.photos_json) }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

export function getArticle(db: DB, code: string) {
  const a = listArticles(db).find((x) => x.code === code);
  if (!a) fail('Articolo non trovato', 404);
  const lots = all(db, 'SELECT id FROM lots WHERE article_code = ? AND cancelled = 0', code);
  return { ...a, lot_ids: lots.map((l) => l.id), history: all(db, "SELECT c.*, u.full_name user_name FROM change_log c LEFT JOIN users u ON u.id = c.user_id WHERE table_name = 'articles' AND record_id = ? ORDER BY at DESC", code) };
}
