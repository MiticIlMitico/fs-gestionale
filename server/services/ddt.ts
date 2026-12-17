// Registro DDT (docs/specifiche/specifiche-registro-ddt.md §2, §5, §6.2 · DDT-R1…R8, R18…R21)
// Il gestionale registra, non emette: numero, data, righe, PDF e stato. La giacenza la muovono ricevimento e fatturazione.
import writeExcelFile from 'write-excel-file/node';
import { DB, all, one, run, insert, tx } from '../db.js';
import { User, requirePerm, requireAny, requireAdmin, can, fail } from '../domain/permissions.js';
import { toCsv, csvDate } from '../domain/csv.js';
import { invoiceAlert, retainedUntil, ddtFileName, countryName, isEU } from '../domain/ddt.js';
import { checkDate, nowIso, today, logChange, getLot, stockAt } from './core.js';
import { ensureParty, partyName } from './parties.js';
import * as ops from './ops.js';
import { tracksStock } from './materials.js';

export const DDT_VIEW: Parameters<typeof requireAny>[1] = ['ddt', 'ddt_annulla', 'fascicoli', 'ddt_export', 'vendite', 'carico'];
export const TRANSPORT_BY = { mittente: 'Mittente', destinatario: 'Destinatario', vettore: 'Vettore' } as const;
export const STATUS_LABEL = { registrato: 'Registrato', fatturato: 'Fatturato', contestato: 'Contestato', annullato: 'Annullato' } as const;
const FILE_RE = /^\/uploads\/[\w.-]+\.(pdf|png|jpe?g|webp)$/i;
const COUNTRY_RE = /^[A-Z]{2}$/;

// ------------------------------------------------------------------ Causali (§2.1)

export const listCausali = (db: DB) => all(db, 'SELECT * FROM ddt_causali ORDER BY direction DESC, system DESC, id');
export function saveCausale(db: DB, user: User, inp: { id?: number; name: string; direction: string; active?: boolean }) {
  requireAdmin(user);
  const name = String(inp.name ?? '').trim();
  if (!name) fail('Scrivi il nome della causale');
  if (inp.direction !== 'uscita' && inp.direction !== 'ingresso') fail('Direzione non valida');
  return tx(db, () => {
    if (inp.id) {
      const c = one(db, 'SELECT * FROM ddt_causali WHERE id = ?', inp.id);
      if (!c) fail('Causale non trovata', 404);
      if (c.system && c.direction !== inp.direction) fail('La direzione di una causale di sistema non cambia');
      run(db, 'UPDATE ddt_causali SET name = ?, direction = ?, active = ? WHERE id = ?', name, inp.direction, inp.active === false ? 0 : 1, c.id);
      if (c.name !== name) logChange(db, user, 'ddt_causali', c.id, 'name', c.name, name);
      return c.id as number;
    }
    return insert(db, 'ddt_causali', { name, direction: inp.direction, kind: 'altro' });
  });
}

// ------------------------------------------------------------------ Registrazione

export interface DdtLineInput {
  article_code?: string | null; material_id?: number | null; description?: string | null; qty: number; unit?: string | null; passport_code?: string | null;
  lots?: { lot_id: number; qty?: number | null; location_id?: number | null }[];
  to_location_id?: number | null; // trasferimento e ingresso piante: dove arrivano
  unit_price?: number | null; pot_material_id?: number | null; // ingresso piante: come in Arrivo merce
}
export interface DdtInput {
  direction: 'uscita' | 'ingresso'; causale_id: number; number: string; date: string; site_code: string;
  party_id?: number | null; party?: { name?: string; vat?: string; country?: string; address?: string } | null;
  dest_site_code?: string | null; dest_address?: string | null; dest_country?: string | null;
  transport_start?: string | null; transport_by: string; carrier_id?: number | null; carrier_name?: string | null;
  packages?: string | null; gross_weight?: number | null; goods_appearance?: string | null;
  pdf_url?: string | null; attachments?: { url: string; kind?: string }[];
  invoice_number?: string | null; invoice_date?: string | null; invoice_amount?: number | null; notes?: string | null; shipment_id?: number | null;
  lines: DdtLineInput[]; confirm_transfer?: boolean;
}

export const getDdt = (db: DB, id: number) => {
  const d = one(db, 'SELECT d.*, c.name causale_name, c.kind causale_kind, c.transfer FROM ddts d JOIN ddt_causali c ON c.id = d.causale_id WHERE d.id = ?', id);
  if (!d) fail('DDT non trovato', 404);
  return d;
};
export const ddtLabel = (d: { direction: string; number: string; date: string }) => `DDT ${d.number} del ${csvDate(d.date)}${d.direction === 'ingresso' ? ' (ingresso)' : ''}`;
const siteProvince = (db: DB, code: string) => one(db, 'SELECT province FROM sites WHERE code = ?', code)?.province ?? null;
/** DDT-R18: sedi di province diverse (se le province sono indicate) */
export function provincesDiffer(db: DB, a: string, b: string) {
  const pa = siteProvince(db, a);
  const pb = siteProvince(db, b);
  return !!(pa && pb && pa.trim().toUpperCase() !== pb.trim().toUpperCase());
}
const isPlantLine = (l: DdtLineInput | any) => !!l.article_code;

/** DDT-R2: unicità del numero */
function ensureUniqueNumber(db: DB, d: { direction: string; number: string; year: number; party_id: number | null }, exceptId = 0) {
  const dup = d.direction === 'uscita'
    ? one(db, "SELECT id, date FROM ddts WHERE direction = 'uscita' AND year = ? AND lower(trim(number)) = lower(trim(?)) AND status <> 'annullato' AND id <> ?", d.year, d.number, exceptId)
    : one(db, "SELECT id, date FROM ddts WHERE direction = 'ingresso' AND year = ? AND lower(trim(number)) = lower(trim(?)) AND party_id IS ? AND status <> 'annullato' AND id <> ?", d.year, d.number, d.party_id, exceptId);
  if (dup) fail(d.direction === 'uscita' ? `Il DDT in uscita ${d.number}/${d.year} è già registrato (DDT-R2)` : `Il DDT ${d.number}/${d.year} di questo fornitore è già registrato (DDT-R2)`);
}

function cleanHeader(db: DB, user: User, inp: DdtInput, causale: any) {
  const number = String(inp.number ?? '').trim();
  if (!number) fail('Indica il numero del DDT, come stampato sul documento (DDT-R1)');
  const date = checkDate(inp.date, 'Data del DDT');
  if (!one(db, 'SELECT 1 FROM sites WHERE code = ?', inp.site_code)) fail('Scegli la sede (DDT-R1)');
  if (!(inp.transport_by in TRANSPORT_BY)) fail('Indica chi cura il trasporto: mittente, destinatario o vettore');
  const transport = inp.transport_start ? checkDate(inp.transport_start, 'Data di inizio trasporto') : date;
  if (transport < date) fail('Il trasporto non può iniziare prima della data del DDT');
  const destCountry = String(inp.dest_country || 'IT').toUpperCase();
  if (!COUNTRY_RE.test(destCountry)) fail('Paese di consegna non valido (sigla di due lettere: IT, NL, GB…)');
  let partyId: number | null = null;
  let destSite: string | null = null;
  if (causale.transfer) {
    destSite = inp.dest_site_code ?? null;
    if (!destSite || !one(db, 'SELECT 1 FROM sites WHERE code = ?', destSite)) fail('Scegli la sede di arrivo');
    if (destSite === inp.site_code) fail('La sede di arrivo è uguale a quella di partenza');
    if (destCountry !== 'IT') fail('Un trasferimento tra sedi resta in Italia');
  } else {
    const role = inp.direction === 'ingresso' ? (causale.kind === 'reso_cliente' ? 'customer' : 'supplier') : causale.kind === 'reso_fornitore' ? 'supplier' : 'customer';
    if (!inp.party_id && !inp.party?.name?.trim()) fail(`Indica ${role === 'supplier' ? 'il fornitore' : 'il cliente'} (DDT-R1)`);
    partyId = ensureParty(db, user, { id: inp.party_id, name: inp.party?.name, vat: inp.party?.vat, country: inp.party?.country || destCountry, address: inp.party?.address }, role);
  }
  const carrierId = inp.carrier_id || inp.carrier_name?.trim() ? ensureParty(db, user, { id: inp.carrier_id, name: inp.carrier_name }, 'carrier') : null;
  if (inp.transport_by === 'vettore' && !carrierId) fail('Il trasporto è a cura del vettore: indica quale');
  const gross = inp.gross_weight == null || (inp.gross_weight as any) === '' ? null : Number(inp.gross_weight);
  if (gross != null && !(gross >= 0)) fail('Peso lordo non valido');
  return {
    number, date, year: Number(date.slice(0, 4)), site_code: inp.site_code, party_id: partyId, dest_site_code: destSite,
    dest_address: inp.dest_address?.trim() || null, dest_country: destCountry, transport_start: transport, transport_by: inp.transport_by, carrier_id: carrierId,
    packages: inp.packages?.toString().trim() || null, gross_weight: gross, goods_appearance: inp.goods_appearance?.trim() || null, notes: inp.notes?.trim() || null,
  };
}

function cleanLines(db: DB, inp: DdtInput, causale: any, h: { site_code: string; dest_site_code: string | null }) {
  if (!inp.lines?.length) fail('Il DDT deve avere almeno una riga (DDT-R1)');
  const passportNeeded = causale.transfer && h.dest_site_code && provincesDiffer(db, h.site_code, h.dest_site_code);
  return inp.lines.map((l, i) => {
    const n = `Riga ${i + 1}`;
    const qty = Number(l.qty);
    if (!(qty > 0)) fail(`${n}: quantità non valida`);
    if (l.article_code && l.material_id) fail(`${n}: un articolo oppure un materiale, non tutti e due`);
    if (l.article_code && !one(db, 'SELECT 1 FROM articles WHERE code = ?', l.article_code)) fail(`${n}: articolo ${l.article_code} inesistente`);
    if (l.material_id && !one(db, 'SELECT 1 FROM materials WHERE id = ?', l.material_id)) fail(`${n}: materiale inesistente`);
    if (!l.article_code && !l.material_id && !l.description?.trim()) fail(`${n}: scegli l'articolo o il materiale, o scrivi una descrizione`);
    const passport = l.passport_code?.trim() || null;
    // DDT-R18: tra sedi di province diverse ogni riga di piante chiede il codice del passaporto
    if (passportNeeded && isPlantLine(l) && !passport) fail(`${n}: tra sedi di province diverse serve il codice del passaporto delle piante (DDT-R18)`);
    const lots = (l.lots ?? []).filter((x) => x.lot_id);
    for (const x of lots) {
      const lot = getLot(db, Number(x.lot_id));
      if (l.article_code && lot.article_code !== l.article_code) fail(`${n}: il lotto ${lot.code} non è dell'articolo ${l.article_code}`);
    }
    if (causale.transfer) {
      if (!l.article_code || lots.length !== 1) fail(`${n}: nel trasferimento ogni riga ha un articolo e il suo lotto (DDT-R4)`);
      if (!l.to_location_id) fail(`${n}: scegli la serra o terrazza di arrivo`);
      const lot = getLot(db, Number(lots[0].lot_id));
      if (lot.site_code !== h.site_code) fail(`${n}: il lotto ${lot.code} è nella sede ${lot.site_code}, non in ${h.site_code}`);
      const to = one(db, 'SELECT site_code FROM locations WHERE id = ?', l.to_location_id);
      if (to?.site_code !== h.dest_site_code) fail(`${n}: la serra o terrazza di arrivo non è nella sede ${h.dest_site_code}`);
    }
    return {
      article_code: l.article_code || null, material_id: l.material_id || null, description: l.description?.trim() || null, qty,
      unit: (l.unit || (l.material_id ? one(db, 'SELECT unit FROM materials WHERE id = ?', l.material_id)?.unit : 'pz') || 'pz').trim(),
      passport_code: passport, passport_required: passportNeeded && isPlantLine(l) ? 1 : 0, lots, raw: l,
    };
  });
}

function checkFiles(inp: { pdf_url?: string | null; attachments?: { url: string }[] }) {
  if (!inp.pdf_url || !FILE_RE.test(inp.pdf_url)) fail('Allega il PDF del DDT (scansione o originale) (DDT-R1)');
  for (const a of inp.attachments ?? []) if (!FILE_RE.test(a.url)) fail('Gli allegati devono essere PDF o immagini');
}

function saveAttachment(db: DB, user: User, d: any, url: string, kind: string) {
  const ext = url.split('.').pop()!.toLowerCase();
  const n = one(db, "SELECT COUNT(*) n FROM attachments WHERE object_type = 'ddt' AND object_id = ?", d.id).n;
  return insert(db, 'attachments', { object_type: 'ddt', object_id: d.id, kind, url, name: ddtFileName(d.direction, d.date, d.number, ext, n), doc_date: d.date, uploaded_by: user.id, uploaded_at: nowIso() });
}

/**
 * Registra un DDT (DDT-R1, R2). Non muove la giacenza (DDT-R3), con due eccezioni previste dalla specifica:
 * il trasferimento tra sedi esegue il trasferimento del magazzino (DDT-R4) e l'acquisto di piante crea i lotti
 * come Arrivo merce (stessa maschera, una sola compilazione). L'ingresso di materiali carica il magazzino materiali.
 */
export function registerDdt(db: DB, user: User, inp: DdtInput) {
  requirePerm(user, 'ddt');
  if (inp.direction !== 'uscita' && inp.direction !== 'ingresso') fail('Scegli la direzione: uscita o ingresso');
  return tx(db, () => {
    const causale = one(db, 'SELECT * FROM ddt_causali WHERE id = ? AND active = 1', inp.causale_id);
    if (!causale) fail('Scegli la causale (DDT-R1)');
    if (causale.direction !== inp.direction) fail(`La causale «${causale.name}» è ${causale.direction === 'uscita' ? 'in uscita' : 'in ingresso'}`);
    const h = cleanHeader(db, user, inp, causale);
    const lines = cleanLines(db, inp, causale, h);
    checkFiles(inp);
    ensureUniqueNumber(db, { direction: inp.direction, number: h.number, year: h.year, party_id: h.party_id });
    // Ingresso piante da acquisto: i lotti nascono qui, come in Arrivo merce
    let opId: number | null = null;
    const createdLots = new Map<number, { id: number; code: string }[]>();
    if (inp.direction === 'ingresso' && causale.creates_lots && lines.some(isPlantLine)) {
      const plantLines = lines.filter(isPlantLine);
      for (const l of plantLines) if (!l.raw.to_location_id) fail(`Indica dove arrivano le piante di ${l.article_code}`);
      const r = ops.receivePurchase(db, user, {
        date: h.date, site_code: h.site_code, supplier: partyName(db, h.party_id)!, document: `DDT ${h.number}`, notes: h.notes ?? undefined,
        rows: plantLines.map((l) => ({ article_code: l.article_code!, qty: l.qty, unit_price: l.raw.unit_price ?? null, pot_material_id: l.raw.pot_material_id ?? null, allocations: [{ location_id: Number(l.raw.to_location_id), qty: l.qty }] })),
      });
      opId = r.op_id;
      plantLines.forEach((l, i) => createdLots.set(lines.indexOf(l), [r.lots[i]]));
    }
    const id = insert(db, 'ddts', { direction: inp.direction, causale_id: causale.id, ...h, status: 'registrato', op_id: opId, created_at: nowIso(), created_by: user.id });
    const d = getDdt(db, id);
    saveAttachment(db, user, d, inp.pdf_url!, 'pdf');
    for (const a of inp.attachments ?? []) saveAttachment(db, user, d, a.url, a.kind || 'allegato');
    const lineIds: number[] = [];
    lines.forEach((l, i) => {
      const lineId = insert(db, 'ddt_lines', { ddt_id: id, article_code: l.article_code, material_id: l.material_id, description: l.description, qty: l.qty, unit: l.unit, passport_code: l.passport_code, passport_required: l.passport_required });
      lineIds.push(lineId);
      for (const x of l.lots) insert(db, 'ddt_line_lots', { line_id: lineId, lot_id: Number(x.lot_id), qty: x.qty ?? l.qty, location_id: x.location_id ?? null, role: 'origine' });
      for (const x of createdLots.get(i) ?? []) insert(db, 'ddt_line_lots', { line_id: lineId, lot_id: x.id, qty: l.qty, role: 'arrivo' });
      // Ingresso materiali: la riga carica il magazzino materiali della sede (§2.3)
      if (inp.direction === 'ingresso' && causale.kind === 'acquisto' && l.material_id) {
        const m = one(db, 'SELECT m.*, w.mode, w.section FROM materials m JOIN material_warehouses w ON w.code = m.warehouse_code WHERE m.id = ?', l.material_id);
        if (tracksStock(m)) insert(db, 'material_movements', { material_id: m.id, site_code: h.site_code, qty: l.qty, causale: 'acquisto', date: h.date, user_id: user.id, notes: `DDT ${h.number}` });
      }
    });
    // DDT-R4: il trasferimento è legato al movimento del magazzino che crea il lotto figlio nella sede di arrivo
    if (causale.transfer) {
      const ids: number[] = [];
      lines.forEach((l, i) => {
        const x = l.lots[0];
        const r = ops.transferLot(db, user, { lot_id: Number(x.lot_id), qty: l.qty, from_location_id: x.location_id ?? null, to_location_id: Number(l.raw.to_location_id), date: h.transport_start, notes: `DDT ${h.number}` });
        ids.push(r.op_id);
        insert(db, 'ddt_line_lots', { line_id: lineIds[i], lot_id: r.lots[0].id, qty: l.qty, role: 'arrivo' });
      });
      run(db, 'UPDATE ddts SET op_id = ? WHERE id = ?', ids[0], id);
      if (ids.length > 1) run(db, 'UPDATE operations SET linked_op = ? WHERE id IN (' + ids.slice(1).map(() => '?').join(',') + ')', ids[0], ...ids.slice(1));
    }
    if (inp.shipment_id) linkToShipment(db, user, id, Number(inp.shipment_id));
    if (inp.invoice_number?.trim()) invoiceDdt(db, user, id, { invoice_number: inp.invoice_number, invoice_date: inp.invoice_date ?? h.date, invoice_amount: inp.invoice_amount });
    return { id, op_id: opId ?? one(db, 'SELECT op_id FROM ddts WHERE id = ?', id).op_id, lots: [...createdLots.values()].flat() };
  });
}

/** Arrivo merce con il DDT: il ricevimento crea i lotti e registra il DDT in ingresso nella stessa operazione (DDT-R3) */
export function receiveWithDdt(db: DB, user: User, inp: { date: string; site_code: string; supplier: string; supplier_id?: number | null; document: string; notes?: string; rows: (ops.ReceiveRow & { passport_code?: string | null })[]; ddt: { pdf_url: string; attachments?: { url: string }[]; transport_by?: string; transport_start?: string; carrier_name?: string; packages?: string } }) {
  requirePerm(user, 'carico');
  requirePerm(user, 'ddt');
  return tx(db, () => {
    checkFiles(inp.ddt);
    const causale = one(db, "SELECT * FROM ddt_causali WHERE direction = 'ingresso' AND kind = 'acquisto' AND active = 1 ORDER BY system DESC, id LIMIT 1");
    if (!causale) fail('Manca la causale «Acquisto» in ingresso');
    const number = String(inp.document ?? '').trim().replace(/^DDT\s+/i, '');
    if (!number) fail('Indica il numero del DDT del fornitore');
    const partyId = ensureParty(db, user, { id: inp.supplier_id, name: inp.supplier }, 'supplier');
    ensureUniqueNumber(db, { direction: 'ingresso', number, year: Number(checkDate(inp.date).slice(0, 4)), party_id: partyId });
    const r = ops.receivePurchase(db, user, { ...inp, supplier: partyName(db, partyId)!, document: `DDT ${number}` });
    const id = insert(db, 'ddts', {
      direction: 'ingresso', causale_id: causale.id, number, date: inp.date, year: Number(inp.date.slice(0, 4)), site_code: inp.site_code, party_id: partyId,
      dest_country: 'IT', transport_start: inp.ddt.transport_start || inp.date, transport_by: inp.ddt.transport_by && inp.ddt.transport_by in TRANSPORT_BY ? inp.ddt.transport_by : 'mittente',
      carrier_id: inp.ddt.carrier_name?.trim() ? ensureParty(db, user, { name: inp.ddt.carrier_name }, 'carrier') : null, packages: inp.ddt.packages || null,
      status: 'registrato', op_id: r.op_id, notes: inp.notes?.trim() || null, created_at: nowIso(), created_by: user.id,
    });
    const d = getDdt(db, id);
    saveAttachment(db, user, d, inp.ddt.pdf_url, 'pdf');
    for (const a of inp.ddt.attachments ?? []) saveAttachment(db, user, d, a.url, 'allegato');
    // Le righe del DDT: una per riga del ricevimento, con i lotti creati (una riga «divisa» ha più lotti)
    const lotsByRow = new Map<number, { id: number; code: string }[]>();
    let k = 0;
    inp.rows.forEach((row, i) => {
      const n = row.mode === 'split' ? row.allocations.filter((a) => Number(a.qty) > 0).length : 1;
      lotsByRow.set(i, r.lots.slice(k, k + n));
      k += n;
    });
    inp.rows.forEach((row, i) => {
      const lineId = insert(db, 'ddt_lines', { ddt_id: id, article_code: row.article_code, qty: Number(row.qty), unit: 'pz', passport_code: row.passport_code?.trim() || null });
      for (const l of lotsByRow.get(i) ?? []) insert(db, 'ddt_line_lots', { line_id: lineId, lot_id: l.id, qty: one(db, 'SELECT initial_qty FROM lots WHERE id = ?', l.id).initial_qty, role: 'arrivo' });
    });
    return { ...r, ddt_id: id };
  });
}

// ------------------------------------------------------------------ Modifiche, stati, annullo (DDT-R5, R6)

const EDITABLE = ['number', 'date', 'site_code', 'party_id', 'dest_address', 'dest_country', 'transport_start', 'transport_by', 'carrier_id', 'packages', 'gross_weight', 'goods_appearance', 'notes', 'invoice_amount'] as const;

/** DDT-R6: un DDT fatturato accetta solo note e allegati, salvo l'amministratore con un motivo. Tutto va nello storico (DDT-R21) */
export function updateDdt(db: DB, user: User, id: number, inp: Partial<DdtInput> & { reason?: string }) {
  requirePerm(user, 'ddt');
  return tx(db, () => {
    const d = getDdt(db, id);
    if (d.status === 'annullato') fail('Un DDT annullato non si modifica');
    const reason = inp.reason?.trim();
    const touches = (k: string) => k in inp && (inp as any)[k] !== undefined;
    const others = [...EDITABLE.filter((k) => k !== 'notes'), 'lines', 'party', 'carrier_name'].filter(touches);
    if (d.status === 'fatturato' && others.length) {
      if (!user.is_admin) fail('Il DDT è fatturato: si cambiano solo note e allegati. Ogni altra correzione la fa l\'amministratore, con un motivo (DDT-R6)');
      if (!reason) fail('Scrivi il motivo della correzione (DDT-R6)');
    }
    const causale = one(db, 'SELECT * FROM ddt_causali WHERE id = ?', d.causale_id);
    const merged: DdtInput = {
      direction: d.direction, causale_id: d.causale_id, number: d.number, date: d.date, site_code: d.site_code, party_id: d.party_id, dest_site_code: d.dest_site_code,
      dest_address: d.dest_address, dest_country: d.dest_country, transport_start: d.transport_start, transport_by: d.transport_by, carrier_id: d.carrier_id,
      packages: d.packages, gross_weight: d.gross_weight, goods_appearance: d.goods_appearance, notes: d.notes, lines: [], ...inp,
    } as any;
    if (inp.party?.name && !('party_id' in inp)) merged.party_id = null;
    if (inp.carrier_name && !('carrier_id' in inp)) merged.carrier_id = null;
    const h = cleanHeader(db, user, merged, causale);
    if (h.number !== d.number || h.year !== d.year || h.party_id !== d.party_id) ensureUniqueNumber(db, { direction: d.direction, number: h.number, year: h.year, party_id: h.party_id }, d.id);
    if ((causale.transfer || d.op_id) && (h.site_code !== d.site_code || inp.lines)) fail('Righe e sede di un DDT legato a un movimento di magazzino non si cambiano: annulla il DDT e registralo di nuovo');
    const changes: [string, any, any][] = [];
    for (const k of EDITABLE) {
      const after = k === 'invoice_amount' ? (inp.invoice_amount === undefined ? d.invoice_amount : inp.invoice_amount == null || (inp.invoice_amount as any) === '' ? null : Number(inp.invoice_amount)) : (h as any)[k];
      if ((d[k] ?? null) !== (after ?? null)) changes.push([k, d[k], after]);
    }
    if (changes.length) {
      run(db, `UPDATE ddts SET ${changes.map(([k]) => `${k} = ?`).join(', ')}, year = ? WHERE id = ?`, ...changes.map(([, , a]) => a), h.year, d.id);
      for (const [k, b, a] of changes) logChange(db, user, 'ddts', d.id, k, b, a, reason);
    }
    if (inp.lines) {
      const before = ddtLines(db, d.id);
      const lines = cleanLines(db, { ...merged, lines: inp.lines }, causale, h);
      for (const l of before) run(db, 'DELETE FROM ddt_line_lots WHERE line_id = ?', l.id);
      run(db, 'DELETE FROM ddt_lines WHERE ddt_id = ?', d.id);
      for (const l of lines) {
        const lineId = insert(db, 'ddt_lines', { ddt_id: d.id, article_code: l.article_code, material_id: l.material_id, description: l.description, qty: l.qty, unit: l.unit, passport_code: l.passport_code, passport_required: l.passport_required });
        for (const x of l.lots) insert(db, 'ddt_line_lots', { line_id: lineId, lot_id: Number(x.lot_id), qty: x.qty ?? l.qty, location_id: x.location_id ?? null, role: 'origine' });
      }
      logChange(db, user, 'ddts', d.id, 'righe', linesSummary(before), linesSummary(ddtLines(db, d.id)), reason);
    }
    return { id: d.id, changed: changes.map(([k]) => k).concat(inp.lines ? ['righe'] : []) };
  });
}
const linesSummary = (ls: any[]) => ls.map((l) => `${l.article_code ?? l.material_name ?? l.description} ${l.qty} ${l.unit}${l.lots.length ? ` (${l.lots.map((x: any) => x.code).join(', ')})` : ''}`).join('; ');

/** DDT-R5: non si elimina; si annulla con il motivo e resta nel registro */
export function cancelDdt(db: DB, user: User, id: number, reason: string) {
  requirePerm(user, 'ddt_annulla');
  if (!String(reason ?? '').trim()) fail('Scrivi il motivo dell\'annullamento (DDT-R5)');
  return tx(db, () => {
    const d = getDdt(db, id);
    if (d.status === 'annullato') fail('DDT già annullato');
    if (d.sale_doc_id) {
      const s = one(db, 'SELECT * FROM sales_docs WHERE id = ?', d.sale_doc_id);
      if (s?.status === 'emesso') fail(`Il DDT è fatturato con ${s.doc_type} ${s.number}: annulla prima quel documento in Vendite`);
    }
    // Il movimento di magazzino legato (ricevimento o trasferimento) si storna insieme al DDT
    const opIds = d.op_id ? [d.op_id, ...all(db, 'SELECT id FROM operations WHERE linked_op = ? AND reversal_of IS NULL', d.op_id).map((o) => o.id)] : [];
    for (const op of opIds) if (!one(db, 'SELECT 1 FROM operations WHERE reversal_of = ?', op)) ops.reverseOp(db, user, op, `Annullamento ${ddtLabel(d)}: ${reason.trim()}`, true);
    run(db, "UPDATE ddts SET status = 'annullato', cancel_reason = ?, shipment_id = NULL WHERE id = ?", reason.trim(), id);
    logChange(db, user, 'ddts', id, 'status', d.status, 'annullato', reason.trim());
    if (d.shipment_id) logChange(db, user, 'shipments', d.shipment_id, 'ddt', ddtLabel(d), null, 'DDT annullato');
    return { ok: true, reversed_ops: opIds.length };
  });
}

/** §2.4: solo in ingresso, merce mancante o danneggiata */
export function contestDdt(db: DB, user: User, id: number, inp: { note: string; resolve?: boolean }) {
  requirePerm(user, 'ddt');
  if (!String(inp.note ?? '').trim()) fail('Scrivi cosa manca o è danneggiato');
  return tx(db, () => {
    const d = getDdt(db, id);
    if (d.direction !== 'ingresso') fail('Si contesta solo un DDT in ingresso');
    if (inp.resolve) {
      if (d.status !== 'contestato') fail('Il DDT non è contestato');
      run(db, "UPDATE ddts SET status = ?, contest_note = ? WHERE id = ?", d.invoice_number ? 'fatturato' : 'registrato', `${d.contest_note ?? ''}\nChiusa: ${inp.note.trim()}`.trim(), id);
      logChange(db, user, 'ddts', id, 'status', 'contestato', d.invoice_number ? 'fatturato' : 'registrato', inp.note.trim());
      return { ok: true };
    }
    if (d.status !== 'registrato') fail(`Il DDT è ${d.status}: si contesta solo quando è registrato`);
    run(db, "UPDATE ddts SET status = 'contestato', contest_note = ? WHERE id = ?", inp.note.trim(), id);
    logChange(db, user, 'ddts', id, 'status', d.status, 'contestato', inp.note.trim());
    return { ok: true };
  });
}

/**
 * Collega la fattura (in uscita) o la fattura del fornitore (in ingresso): il DDT passa a «fatturato».
 * DDT-R8: un DDT verso l'estero deve prima stare in un fascicolo.
 */
export function invoiceDdt(db: DB, user: User, id: number, inp: { invoice_number: string; invoice_date?: string | null; invoice_amount?: number | null; sale_doc_id?: number | null }) {
  requireAny(user, ['ddt', 'vendite']);
  const num = String(inp.invoice_number ?? '').trim();
  if (!num) fail('Indica il numero della fattura');
  return tx(db, () => {
    const d = getDdt(db, id);
    if (d.status === 'annullato') fail('Il DDT è annullato');
    if (d.status === 'fatturato') fail(`Il DDT è già fatturato con ${d.invoice_number}`);
    if (d.direction === 'uscita' && d.dest_country !== 'IT' && !d.shipment_id) fail(`Consegna in ${countryName(d.dest_country)}: il DDT va prima messo in un fascicolo spedizione (DDT-R8)`);
    const date = checkDate(inp.invoice_date || today(), 'Data della fattura');
    if (date < d.date) fail('La fattura non può venire prima del DDT');
    const amount = inp.invoice_amount == null || (inp.invoice_amount as any) === '' ? null : Number(inp.invoice_amount);
    run(db, "UPDATE ddts SET status = 'fatturato', invoice_number = ?, invoice_date = ?, invoice_amount = ?, sale_doc_id = COALESCE(?, sale_doc_id) WHERE id = ?", num, date, amount, inp.sale_doc_id ?? null, id);
    logChange(db, user, 'ddts', id, 'fattura', d.invoice_number, `${num} del ${csvDate(date)}`, d.status === 'contestato' ? `Era contestato: ${d.contest_note ?? ''}` : undefined);
    if (d.shipment_id) syncShipmentAuto(db, d.shipment_id);
    return { ok: true };
  });
}

/** L'amministratore scollega una fattura sbagliata, con motivo (DDT-R6) */
export function uninvoiceDdt(db: DB, user: User, id: number, reason: string) {
  requireAdmin(user);
  if (!String(reason ?? '').trim()) fail('Scrivi il motivo (DDT-R6)');
  return tx(db, () => {
    const d = getDdt(db, id);
    if (d.status !== 'fatturato') fail('Il DDT non è fatturato');
    if (d.sale_doc_id && one(db, "SELECT 1 FROM sales_docs WHERE id = ? AND status = 'emesso'", d.sale_doc_id)) fail('La fattura è un documento di Vendite: annullalo da lì');
    run(db, "UPDATE ddts SET status = ?, invoice_number = NULL, invoice_date = NULL, sale_doc_id = NULL WHERE id = ?", d.contest_note && !/Chiusa:/.test(d.contest_note) ? 'contestato' : 'registrato', id);
    logChange(db, user, 'ddts', id, 'fattura', d.invoice_number, null, reason.trim());
    return { ok: true };
  });
}

/** Vendite (la «fatturazione» che scala la giacenza): quando emette un documento per uno o più DDT, li segna fatturati */
export function markInvoicedBySale(db: DB, user: User, ddtIds: number[], sale: { id: number; doc_type: string; number: string; date: string }) {
  for (const id of ddtIds) invoiceDdt(db, user, id, { invoice_number: `${sale.doc_type} ${sale.number}`, invoice_date: sale.date, sale_doc_id: sale.id });
}
/** Annullato il documento di Vendite, i DDT tornano da fatturare */
export function releaseSale(db: DB, user: User, saleDocId: number) {
  for (const d of all(db, "SELECT * FROM ddts WHERE sale_doc_id = ? AND status = 'fatturato'", saleDocId)) {
    run(db, "UPDATE ddts SET status = 'registrato', invoice_number = NULL, invoice_date = NULL, sale_doc_id = NULL WHERE id = ?", d.id);
    logChange(db, user, 'ddts', d.id, 'fattura', d.invoice_number, null, 'Documento di vendita annullato');
  }
}

export function addDdtAttachment(db: DB, user: User, id: number, inp: { url: string; kind?: string }) {
  requirePerm(user, 'ddt');
  if (!FILE_RE.test(String(inp.url ?? ''))) fail('Gli allegati devono essere PDF o immagini');
  return tx(db, () => {
    const d = getDdt(db, id);
    const aid = saveAttachment(db, user, d, inp.url, inp.kind || 'allegato');
    logChange(db, user, 'ddts', id, 'allegato', null, one(db, 'SELECT name FROM attachments WHERE id = ?', aid).name);
    return aid;
  });
}

/** DDT-R20: 10 anni dalla data del documento; prima non si elimina, nemmeno l'amministratore */
export function deleteDdt(db: DB, user: User, id: number) {
  requireAdmin(user);
  return tx(db, () => {
    const d = getDdt(db, id);
    const until = retainedUntil(d.date);
    if (today() < until) fail(`Il DDT si conserva 10 anni, fino al ${csvDate(until)}: non si può eliminare (DDT-R20)`);
    for (const l of all(db, 'SELECT id FROM ddt_lines WHERE ddt_id = ?', id)) run(db, 'DELETE FROM ddt_line_lots WHERE line_id = ?', l.id);
    run(db, 'DELETE FROM ddt_lines WHERE ddt_id = ?', id);
    run(db, "DELETE FROM attachments WHERE object_type = 'ddt' AND object_id = ?", id);
    run(db, 'DELETE FROM ddts WHERE id = ?', id);
    logChange(db, user, 'ddts', id, 'eliminato', ddtLabel(d), null, 'Fine del periodo di conservazione');
    return { ok: true };
  });
}

// ------------------------------------------------------------------ Fascicolo: collegamento (DDT-R8)

export function linkToShipment(db: DB, user: User, ddtId: number, shipmentId: number) {
  const d = getDdt(db, ddtId);
  const s = one(db, 'SELECT * FROM shipments WHERE id = ?', shipmentId);
  if (!s) fail('Fascicolo non trovato', 404);
  if (s.status === 'annullato') fail('Il fascicolo è annullato');
  if (d.direction !== 'uscita') fail('Nel fascicolo vanno i DDT in uscita');
  if (d.status === 'annullato') fail(`${ddtLabel(d)} è annullato`);
  if (d.shipment_id && d.shipment_id !== shipmentId) fail(`${ddtLabel(d)} è già nel fascicolo ${one(db, 'SELECT code FROM shipments WHERE id = ?', d.shipment_id).code}: un DDT sta in un solo fascicolo (DDT-R8)`);
  if (d.dest_country !== s.country) fail(`${ddtLabel(d)} consegna in ${countryName(d.dest_country)}, il fascicolo è per ${countryName(s.country)}`);
  if (d.shipment_id === shipmentId) return;
  run(db, 'UPDATE ddts SET shipment_id = ? WHERE id = ?', shipmentId, ddtId);
  logChange(db, user, 'shipments', shipmentId, 'ddt', null, ddtLabel(d));
  syncShipmentAuto(db, shipmentId);
}

/** Documenti del fascicolo che il gestionale conosce già: DDT collegati e fattura dei DDT */
export function syncShipmentAuto(db: DB, shipmentId: number) {
  const ddts = all(db, "SELECT * FROM ddts WHERE shipment_id = ? AND status <> 'annullato' ORDER BY date, number", shipmentId);
  const doc = (code: string) => one(db, 'SELECT sd.* FROM shipment_docs sd JOIN doc_types t ON t.id = sd.doc_type_id WHERE sd.shipment_id = ? AND t.code = ?', shipmentId, code);
  const ddtDoc = doc('ddt');
  if (ddtDoc && ddtDoc.status !== 'non_necessario') {
    if (ddts.length) run(db, "UPDATE shipment_docs SET status = 'ricevuto', number = ?, date = ?, updated_at = ? WHERE id = ?", ddts.map((d) => d.number).join(', '), ddts[0].date, nowIso(), ddtDoc.id);
    else if (ddtDoc.status === 'ricevuto' && !ddtDoc.url) run(db, "UPDATE shipment_docs SET status = 'mancante', number = NULL, date = NULL WHERE id = ?", ddtDoc.id);
  }
  for (const code of ['fattura_ic', 'fattura']) {
    const f = doc(code);
    if (f && f.status === 'mancante' && ddts.length && ddts.every((d) => d.status === 'fatturato'))
      run(db, "UPDATE shipment_docs SET status = 'ricevuto', number = ?, date = ?, updated_at = ? WHERE id = ?", [...new Set(ddts.map((d) => d.invoice_number))].join(', '), ddts.map((d) => d.invoice_date).sort().pop(), nowIso(), f.id);
  }
  const s = one(db, 'SELECT * FROM shipments WHERE id = ?', shipmentId);
  if (s && s.status !== 'annullato') {
    const docs = all(db, 'SELECT * FROM shipment_docs WHERE shipment_id = ?', shipmentId);
    const complete = !!s.arrival_date && docs.every((x) => !x.mandatory || x.status !== 'mancante');
    const st = complete ? 'completo' : s.arrival_date ? 'consegnato' : s.actual_departure ? 'in_viaggio' : 'in_preparazione';
    if (st !== s.status) run(db, 'UPDATE shipments SET status = ? WHERE id = ?', st, shipmentId);
  }
}

// ------------------------------------------------------------------ Letture

export function ddtLines(db: DB, ddtId: number) {
  return all(db, 'SELECT l.*, m.description material_name FROM ddt_lines l LEFT JOIN materials m ON m.id = l.material_id WHERE l.ddt_id = ? ORDER BY l.id', ddtId).map((l) => ({
    ...l,
    lots: all(db, 'SELECT x.lot_id, x.qty, x.location_id, x.role, lo.code, lo.site_code FROM ddt_line_lots x JOIN lots lo ON lo.id = x.lot_id WHERE x.line_id = ? ORDER BY x.role DESC', l.id),
  }));
}

export interface DdtQuery {
  direction?: string; status?: string; site?: string; from?: string; to?: string; party_id?: string; q?: string; country?: string; causale_id?: string;
  article?: string; lot?: string; carrier_id?: string; to_invoice?: string; incoming_site?: string; shipment_id?: string; free?: string;
}

export function listDdts(db: DB, user: User, q: DdtQuery = {}) {
  requireAny(user, DDT_VIEW);
  const where: string[] = [];
  const p: any[] = [];
  const add = (sql: string, ...v: any[]) => { where.push(sql); p.push(...v); };
  if (q.direction) add('d.direction = ?', q.direction);
  if (q.status) add('d.status = ?', q.status);
  if (q.site) add('(d.site_code = ? OR d.dest_site_code = ?)', q.site, q.site);
  if (q.from) add('d.date >= ?', q.from);
  if (q.to) add('d.date <= ?', q.to);
  if (q.party_id) add('d.party_id = ?', Number(q.party_id));
  if (q.carrier_id) add('d.carrier_id = ?', Number(q.carrier_id));
  if (q.country) add('d.dest_country = ?', q.country.toUpperCase());
  if (q.causale_id) add('d.causale_id = ?', Number(q.causale_id));
  if (q.shipment_id) add('d.shipment_id = ?', Number(q.shipment_id));
  if (q.free === '1') add("d.shipment_id IS NULL AND d.direction = 'uscita' AND d.status <> 'annullato'");
  if (q.q) add('(lower(d.number) LIKE ? OR lower(p.name) LIKE ? OR lower(d.invoice_number) LIKE ?)', ...Array(3).fill(`%${q.q.toLowerCase()}%`));
  if (q.article) add('EXISTS (SELECT 1 FROM ddt_lines l WHERE l.ddt_id = d.id AND l.article_code LIKE ?)', `%${q.article.toUpperCase()}%`);
  if (q.lot) add('EXISTS (SELECT 1 FROM ddt_lines l JOIN ddt_line_lots x ON x.line_id = l.id JOIN lots lo ON lo.id = x.lot_id WHERE l.ddt_id = d.id AND lo.code LIKE ?)', `%${q.lot.toUpperCase()}%`);
  if (q.to_invoice === '1') add("d.direction = 'uscita' AND c.kind = 'vendita' AND d.status = 'registrato'");
  if (q.incoming_site) add('c.transfer = 1 AND d.dest_site_code = ?', q.incoming_site);
  const t = today();
  return all(
    db,
    `SELECT d.*, c.name causale_name, c.kind causale_kind, c.transfer, p.name party_name, p.vat party_vat, cr.name carrier_name, s.code shipment_code,
            (SELECT COUNT(*) FROM ddt_lines l WHERE l.ddt_id = d.id) lines, (SELECT COALESCE(SUM(qty), 0) FROM ddt_lines l WHERE l.ddt_id = d.id) qty,
            (SELECT url FROM attachments a WHERE a.object_type = 'ddt' AND a.object_id = d.id AND a.kind = 'pdf' ORDER BY a.id LIMIT 1) pdf_url
       FROM ddts d JOIN ddt_causali c ON c.id = d.causale_id LEFT JOIN parties p ON p.id = d.party_id LEFT JOIN parties cr ON cr.id = d.carrier_id
       LEFT JOIN shipments s ON s.id = d.shipment_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY d.date DESC, d.id DESC LIMIT 1000`,
    ...p,
  ).map((d) => ({
    ...d,
    counterpart: d.transfer ? (d.direction === 'uscita' ? `Sede ${d.dest_site_code}` : `Sede ${d.site_code}`) : d.party_name,
    invoice_alert: d.direction === 'uscita' && d.causale_kind === 'vendita' && d.status === 'registrato' ? invoiceAlert(d.transport_start, t) : null,
    needs_shipment: d.direction === 'uscita' && d.dest_country !== 'IT' && !d.shipment_id && d.status !== 'annullato',
  }));
}

export function ddtDetail(db: DB, user: User, id: number) {
  requireAny(user, DDT_VIEW);
  const d = getDdt(db, id);
  return {
    ...d,
    party: d.party_id ? one(db, 'SELECT * FROM parties WHERE id = ?', d.party_id) : null,
    carrier_name: partyName(db, d.carrier_id),
    shipment: d.shipment_id ? one(db, 'SELECT id, code, status FROM shipments WHERE id = ?', d.shipment_id) : null,
    sale_doc: d.sale_doc_id ? one(db, 'SELECT id, doc_type, number, date, status FROM sales_docs WHERE id = ?', d.sale_doc_id) : null,
    lines: ddtLines(db, id),
    attachments: all(db, "SELECT a.*, u.full_name user_name FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by WHERE a.object_type = 'ddt' AND a.object_id = ? ORDER BY a.id", id),
    history: all(db, "SELECT c.*, u.full_name user_name FROM change_log c LEFT JOIN users u ON u.id = c.user_id WHERE c.table_name = 'ddts' AND c.record_id = ? ORDER BY c.id DESC", String(id)),
    user_name: one(db, 'SELECT full_name FROM users WHERE id = ?', d.created_by)?.full_name,
    retained_until: retainedUntil(d.date),
    invoice_alert: d.direction === 'uscita' && d.causale_kind === 'vendita' && d.status === 'registrato' ? invoiceAlert(d.transport_start, today()) : null,
    can_edit: d.status !== 'annullato' && (d.status !== 'fatturato' || user.is_admin) && can(user, 'ddt'),
  };
}

/** §2.3: da un DDT di vendita registrato si prepara la fatturazione con lotti e posizioni già scelti */
export function salePrefill(db: DB, user: User, ids: number[]) {
  requirePerm(user, 'vendite');
  const docs = ids.map((id) => getDdt(db, id));
  if (!docs.length) fail('Scegli almeno un DDT');
  for (const d of docs) {
    if (d.direction !== 'uscita' || d.causale_kind !== 'vendita') fail(`${ddtLabel(d)} non è un DDT di vendita`);
    if (d.status !== 'registrato') fail(`${ddtLabel(d)} è ${d.status}`);
    if (d.dest_country !== 'IT' && !d.shipment_id) fail(`${ddtLabel(d)}: consegna in ${countryName(d.dest_country)}, va prima messo in un fascicolo (DDT-R8)`);
  }
  if (new Set(docs.map((d) => d.party_id)).size > 1) fail('I DDT sono di clienti diversi: una fattura è di un solo cliente');
  return {
    ddt_ids: docs.map((d) => d.id), customer: partyName(db, docs[0].party_id), date: today(),
    labels: docs.map(ddtLabel),
    lines: docs.flatMap((d) => ddtLines(db, d.id).filter((l) => l.article_code).map((l) => ({
      article_code: l.article_code, qty: l.qty,
      allocations: l.lots.filter((x: any) => x.role === 'origine').map((x: any) => {
        const loc = x.location_id ?? one(db, 'SELECT location_id FROM movements WHERE lot_id = ? GROUP BY location_id HAVING SUM(qty) > 0 ORDER BY SUM(qty) DESC LIMIT 1', x.lot_id)?.location_id;
        return { lot_id: x.lot_id, location_id: loc, qty: x.qty ?? l.qty, available_here: loc ? stockAt(db, x.lot_id, loc) : 0 };
      }),
    }))),
  };
}

/** DDT-R19: scheda di tracciabilità del lotto: DDT in ingresso e in uscita, con i codici del passaporto (anche dei lotti di origine) */
export function lotTraceability(db: DB, lotId: number) {
  const lot = getLot(db, lotId);
  const lineage: number[] = [];
  for (let cur: any = lot; cur; cur = cur.derived_from ? one(db, 'SELECT id, derived_from FROM lots WHERE id = ?', cur.derived_from) : null) lineage.push(cur.id);
  const rows = all(
    db,
    `SELECT d.id, d.direction, d.number, d.date, d.status, d.dest_country, d.site_code, d.dest_site_code, c.name causale_name, p.name party_name,
            l.article_code, l.qty line_qty, l.unit, l.passport_code, l.passport_required, x.qty lot_qty, x.role, lo.code lot_code, x.lot_id
       FROM ddt_line_lots x JOIN ddt_lines l ON l.id = x.line_id JOIN ddts d ON d.id = l.ddt_id JOIN ddt_causali c ON c.id = d.causale_id
       JOIN lots lo ON lo.id = x.lot_id LEFT JOIN parties p ON p.id = d.party_id
      WHERE x.lot_id IN (${lineage.map(() => '?').join(',')}) ORDER BY d.date, d.id`,
    ...lineage,
  ).map((r) => ({ ...r, inherited: r.lot_id !== lotId, counterpart: r.party_name ?? (r.direction === 'uscita' ? `Sede ${r.dest_site_code}` : `Sede ${r.site_code}`) }));
  // Proposta §9: «in uscita con DDT» = piante spedite con DDT di vendita non ancora fatturato (la giacenza non cambia)
  const outgoing = one(
    db,
    `SELECT COALESCE(SUM(x.qty), 0) q FROM ddt_line_lots x JOIN ddt_lines l ON l.id = x.line_id JOIN ddts d ON d.id = l.ddt_id JOIN ddt_causali c ON c.id = d.causale_id
      WHERE x.lot_id = ? AND x.role = 'origine' AND d.direction = 'uscita' AND c.kind = 'vendita' AND d.status = 'registrato'`,
    lotId,
  ).q;
  return { rows, outgoing_unbilled: Number(outgoing) };
}

// ------------------------------------------------------------------ Esportazioni (§6.2)

const COLS: [string, (d: any) => any][] = [
  ['Direzione', (d) => d.direction], ['Causale', (d) => d.causale_name], ['Numero', (d) => d.number], ['Data', (d) => csvDate(d.date)], ['Sede', (d) => d.site_code],
  ['Controparte', (d) => d.counterpart], ['Partita IVA', (d) => d.party_vat], ['Indirizzo di consegna', (d) => d.dest_address], ['Paese', (d) => d.dest_country],
  ['Inizio trasporto', (d) => csvDate(d.transport_start)], ['Trasporto a cura', (d) => TRANSPORT_BY[d.transport_by as keyof typeof TRANSPORT_BY] ?? d.transport_by],
  ['Vettore', (d) => d.carrier_name], ['Colli', (d) => d.packages], ['Peso lordo (kg)', (d) => d.gross_weight], ['Aspetto dei beni', (d) => d.goods_appearance],
  ['Righe', (d) => d.lines], ['Quantità', (d) => d.qty], ['Fascicolo', (d) => d.shipment_code], ['Fattura', (d) => d.invoice_number], ['Data fattura', (d) => csvDate(d.invoice_date)],
  ['Stato', (d) => STATUS_LABEL[d.status as keyof typeof STATUS_LABEL]], ['Motivo annullamento', (d) => d.cancel_reason], ['Note', (d) => d.notes],
];
const exportName = (q: DdtQuery) => `registro-ddt${q.direction ? `_${q.direction}` : ''}${q.from ? `_dal_${q.from}` : ''}${q.to ? `_al_${q.to}` : ''}`.replace(/[^\w.-]/g, '-');

export function ddtCsv(db: DB, user: User, q: DdtQuery) {
  requirePerm(user, 'ddt_export');
  const rows = listDdts(db, user, q);
  return { file: Buffer.from(toCsv(COLS.map((c) => c[0]), rows.map((d) => COLS.map((c) => c[1](d) ?? null)))), name: exportName(q) };
}
export async function ddtXlsx(db: DB, user: User, q: DdtQuery) {
  requirePerm(user, 'ddt_export');
  const rows = listDdts(db, user, q);
  const head = COLS.map(([value]) => ({ value, fontWeight: 'bold' as const, backgroundColor: '#e9efe4', wrap: true }));
  const data = [head, ...rows.map((d) => COLS.map(([, f]) => {
    const v = f(d);
    return v == null || v === '' ? null : typeof v === 'number' ? { type: Number, value: v } : { type: String, value: String(v) };
  }))];
  const lines = [
    ['Numero', 'Data', 'Direzione', 'Articolo o materiale', 'Quantità', 'Unità', 'Lotti', 'Codice passaporto'].map((value) => ({ value, fontWeight: 'bold' as const, backgroundColor: '#e9efe4' })),
    ...rows.flatMap((d) => ddtLines(db, d.id).map((l) => [d.number, csvDate(d.date), d.direction, l.article_code ?? l.material_name ?? l.description, l.qty, l.unit, l.lots.map((x: any) => x.code).join(', '), l.passport_code].map((v) => (v == null || v === '' ? null : typeof v === 'number' ? { type: Number, value: v } : { type: String, value: String(v) })))),
  ];
  const file = await writeExcelFile([
    { sheet: 'DDT', data: data as any, columns: COLS.map(() => ({ width: 16 })), stickyRowsCount: 1 },
    { sheet: 'Righe', data: lines as any, columns: [{ width: 10 }, { width: 11 }, { width: 10 }, { width: 26 }, { width: 10 }, { width: 8 }, { width: 30 }, { width: 22 }], stickyRowsCount: 1 },
  ] as any).toBuffer();
  return { file, name: exportName(q) };
}

/** Per il commercialista: cessioni UE ed esportazioni del periodo, con fattura, paese, partita IVA del cliente, valore e prove */
export function accountantRows(db: DB, user: User, q: { from?: string; to?: string }) {
  requirePerm(user, 'ddt_export');
  const to = checkDate(q.to || today(), 'Data finale');
  const from = checkDate(q.from || `${to.slice(0, 7)}-01`, 'Data iniziale');
  return all(
    db,
    `SELECT s.*, p.name party_name, p.vat party_vat FROM shipments s LEFT JOIN parties p ON p.id = s.party_id
      WHERE s.status <> 'annullato' AND COALESCE(s.actual_departure, s.planned_departure) BETWEEN ? AND ? ORDER BY COALESCE(s.actual_departure, s.planned_departure), s.code`,
    from, to,
  ).map((s) => {
    const ddts = all(db, "SELECT number, invoice_number, invoice_date, invoice_amount FROM ddts WHERE shipment_id = ? AND status <> 'annullato'", s.id);
    const docs = all(db, 'SELECT sd.status, sd.mandatory, t.code, t.name FROM shipment_docs sd JOIN doc_types t ON t.id = sd.doc_type_id WHERE sd.shipment_id = ?', s.id);
    const proofCodes = isEU(s.country) ? ['cmr', 'fattura_vettore'] : ['mrn', 'uscita_conclusa'];
    const proofs = docs.filter((x) => proofCodes.includes(x.code));
    return {
      code: s.code, kind: isEU(s.country) ? 'Cessione intracomunitaria' : 'Esportazione', country: s.country, country_name: countryName(s.country), customer: s.party_name, vat: s.party_vat,
      departure: s.actual_departure ?? s.planned_departure, arrival: s.arrival_date, ddts: ddts.map((d) => d.number).join(', '),
      invoices: [...new Set(ddts.map((d) => d.invoice_number).filter(Boolean))].join(', '),
      value: ddts.some((d) => d.invoice_amount != null) ? Math.round(ddts.reduce((a, d) => a + (d.invoice_amount ?? 0), 0) * 100) / 100 : null,
      proofs: proofs.map((x) => `${x.name}: ${x.status === 'ricevuto' ? 'ricevuto' : x.status === 'non_necessario' ? 'non necessario' : 'mancante'}`).join('; '),
      proofs_ok: proofs.every((x) => x.status !== 'mancante'), status: s.status,
    };
  });
}
export function accountantCsv(db: DB, user: User, q: { from?: string; to?: string }) {
  const rows = accountantRows(db, user, q);
  const cols: [string, (r: any) => any][] = [
    ['Fascicolo', (r) => r.code], ['Tipo', (r) => r.kind], ['Paese', (r) => r.country_name], ['Cliente', (r) => r.customer], ['Partita IVA cliente', (r) => r.vat],
    ['Partenza', (r) => csvDate(r.departure)], ['Arrivo', (r) => csvDate(r.arrival)], ['DDT', (r) => r.ddts], ['Fattura', (r) => r.invoices], ['Valore (€)', (r) => r.value],
    ['Prove', (r) => r.proofs], ['Prove complete', (r) => (r.proofs_ok ? 'sì' : 'no')],
  ];
  return { file: Buffer.from(toCsv(cols.map((c) => c[0]), rows.map((r) => cols.map((c) => c[1](r) ?? null)))), name: `cessioni-ue-ed-esportazioni${q.from ? `_dal_${q.from}` : ''}${q.to ? `_al_${q.to}` : ''}`.replace(/[^\w.-]/g, '-') };
}
