// Parco macchine §7: documenti di spesa (tabella comune con la contabilità), import FatturaPA, righe di spesa dei mezzi
import { DB, all, one, run, insert, tx } from '../db.js';
import { User, Permission, requirePerm, requireAny, can, fail } from '../domain/permissions.js';
import { round2 } from '../domain/costs.js';
import { plateInText, normPlate, quarterSegments, sharesBySite } from '../domain/fleet.js';
import { parseFatturaPA, invoiceFilesFrom, ParsedInvoice } from '../domain/fatturapa.js';
import { checkDate, nowIso, today, logChange } from './core.js';
import { ensureParty } from './parties.js';
import { getVehicle, ensureOpenOn, itDate, FLEET_PERMS } from './fleet.js';

export const DOC_TYPES = {
  fattura: 'Fattura', nota_credito: 'Nota di credito', ricevuta: 'Ricevuta o scontrino', avviso: 'Avviso di pagamento', quietanza: 'Quietanza', altro: 'Altro',
} as const;
const sign = (docType: string) => (docType === 'nota_credito' ? -1 : 1);
const LITRE_UNITS = /^(l|lt|lit|litri|litro|ltr)\.?$/i;

// ------------------------------------------------------------------ Documenti

/** PM-R16: unico per partita IVA del fornitore + numero + anno */
function ensureUnique(db: DB, supplierId: number, number: string, year: number) {
  const dup = one(db, 'SELECT d.id, d.date, p.name, p.vat FROM expense_docs d JOIN parties p ON p.id = d.supplier_id WHERE d.supplier_id = ? AND lower(trim(d.number)) = lower(trim(?)) AND d.year = ?', supplierId, number, year);
  if (dup) fail(`Il documento ${number} del ${itDate(dup.date)} di ${dup.name}${dup.vat ? ` (P. IVA ${dup.vat})` : ''} è già registrato (PM-R16)`);
}

const activeVehicles = (db: DB) => all(db, "SELECT id, code, plate_norm FROM vehicles WHERE status NOT IN ('venduto','rottamato','restituito') AND plate_norm IS NOT NULL");

/** Documento a mano (ricevuta, avviso del bollo, quietanza…) o da XML */
export function createExpenseDoc(db: DB, user: User, inp: {
  supplier_id?: number | null; supplier_name?: string; supplier_vat?: string; doc_type: string; number: string; date: string;
  taxable: number; vat?: number; total?: number; payment_due?: string | null; pdf_url?: string | null; xml_url?: string | null; notes?: string;
  /** Commercialista §4.2: categoria del documento nell'archivio unico delle fatture ricevute */
  category_id?: number | null;
  lines?: { description: string; qty?: number | null; unit?: string | null; amount: number; vat_rate?: number | null }[];
}, source: { kind: 'manuale' | 'xml'; type_code?: string; version?: string | null; supplier?: ParsedInvoice['supplier'] } = { kind: 'manuale' }) {
  requirePerm(user, 'spese_documenti');
  if (!(inp.doc_type in DOC_TYPES)) fail('Scegli il tipo di documento');
  const number = String(inp.number ?? '').trim();
  if (!number) fail('Indica il numero del documento');
  const date = checkDate(inp.date, 'Data del documento');
  const taxable = Number(inp.taxable);
  if (inp.taxable === '' as any || !Number.isFinite(taxable)) fail('Indica l\'imponibile');
  const vat = inp.vat == null || (inp.vat as any) === '' ? 0 : Number(inp.vat);
  const total = inp.total == null || (inp.total as any) === '' ? round2(taxable + vat) : Number(inp.total);
  if (inp.pdf_url && !/^\/uploads\/[\w.-]+$/.test(inp.pdf_url)) fail('File non valido');
  const category = inp.category_id ? one(db, 'SELECT * FROM expense_categories WHERE id = ?', Number(inp.category_id)) : null;
  if (inp.category_id && !category) fail('Categoria non trovata');
  return tx(db, () => {
    const supplierId = source.supplier
      ? ensureParty(db, user, { name: source.supplier.name, vat: source.supplier.vat, tax_code: source.supplier.tax_code, address: source.supplier.address, country: source.supplier.country === 'IT' || !source.supplier.country ? 'IT' : source.supplier.country }, 'supplier')
      : ensureParty(db, user, { id: inp.supplier_id, name: inp.supplier_name, vat: inp.supplier_vat }, 'supplier');
    ensureUnique(db, supplierId, number, Number(date.slice(0, 4)));
    const id = insert(db, 'expense_docs', {
      supplier_id: supplierId, doc_type: inp.doc_type, type_code: source.type_code ?? null, number, date, year: Number(date.slice(0, 4)),
      taxable: round2(taxable), vat: round2(vat), total: round2(total), payment_due: inp.payment_due ? checkDate(inp.payment_due, 'Scadenza del pagamento') : null,
      xml_url: inp.xml_url ?? null, pdf_url: inp.pdf_url ?? null, accounting_status: 'da_registrare', source: source.kind, xml_version: source.version ?? null,
      notes: inp.notes?.trim() || null, created_at: nowIso(), created_by: user.id, category_id: category?.id ?? null,
    });
    const lines = inp.lines?.length ? inp.lines : [{ description: inp.notes?.trim() || DOC_TYPES[inp.doc_type as keyof typeof DOC_TYPES], amount: taxable }];
    const vehicles = activeVehicles(db);
    lines.forEach((l, i) => {
      const amount = Number(l.amount);
      if (!Number.isFinite(amount)) fail(`Riga ${i + 1}: importo non valido`);
      const v = plateInText(l.description ?? '', vehicles); // PM-R18
      insert(db, 'expense_doc_lines', {
        doc_id: id, line_no: i + 1, description: String(l.description ?? '').trim() || `Riga ${i + 1}`, qty: l.qty ?? null, unit: l.unit ?? null,
        amount: round2(Math.abs(amount)), vat_rate: l.vat_rate ?? null, proposed_vehicle_id: category?.scope === 'generale' ? null : v?.id ?? null,
        // Una fattura di una categoria generale (imballaggi, utenze…) non riguarda i mezzi: le righe sono già «non mezzi»
        not_fleet: category?.scope === 'generale' ? 1 : 0,
        proposed_litres: v && l.qty && l.unit && LITRE_UNITS.test(l.unit) ? l.qty : v && l.qty && /gasolio|benzina|diesel|carburante|gpl|metano/i.test(l.description) ? l.qty : null,
      });
    });
    return id;
  });
}

/**
 * PM-R17: import di .xml, .xml.p7m e zip; ogni fattura diventa un documento con le sue righe.
 * `save` scrive il file XML tra gli allegati (nei test si può omettere). I doppioni sono rifiutati (PM-R16).
 */
export function importInvoices(db: DB, user: User, files: { name: string; data: Buffer }[], save?: (xml: string, name: string) => string, opts: { category_id?: number | null } = {}) {
  requirePerm(user, 'spese_documenti');
  if (!files?.length) fail('Scegli almeno un file');
  const results: { file: string; ok: boolean; doc_id?: number; label?: string; error?: string; proposed?: number; lines?: number }[] = [];
  for (const f of files)
    for (const x of invoiceFilesFrom(f.name, f.data)) {
      if (!x.xml) {
        results.push({ file: x.name, ok: false, error: x.error ?? 'File non leggibile' });
        continue;
      }
      try {
        const inv = parseFatturaPA(x.xml);
        for (const d of inv.docs) {
          if (!d.number || !/^\d{4}-\d{2}-\d{2}$/.test(d.date)) throw new Error('Numero o data della fattura mancanti nel file');
          const url = save ? save(x.xml, x.name) : null;
          const id = createExpenseDoc(db, user, {
            doc_type: d.doc_type, number: d.number, date: d.date, taxable: d.taxable, vat: d.vat, total: d.total, payment_due: d.payment_due, xml_url: url, category_id: opts.category_id ?? null,
            lines: d.lines.map((l) => ({ description: l.description, qty: l.qty, unit: l.unit, amount: l.amount, vat_rate: l.vat_rate })),
          }, { kind: 'xml', type_code: d.type_code, version: inv.version, supplier: inv.supplier });
          const n = one(db, 'SELECT COUNT(*) n, COUNT(proposed_vehicle_id) p FROM expense_doc_lines WHERE doc_id = ?', id);
          results.push({ file: x.name, ok: true, doc_id: id, label: `${inv.supplier.name} · ${DOC_TYPES[d.doc_type as keyof typeof DOC_TYPES]} ${d.number} del ${itDate(d.date)}`, lines: n.n, proposed: n.p });
        }
      } catch (e: any) {
        results.push({ file: x.name, ok: false, error: e.message });
      }
    }
  return results;
}

// ------------------------------------------------------------------ Righe di spesa (§7.3)

const activeCostSql = 'c.reversal_of IS NULL AND NOT EXISTS (SELECT 1 FROM fleet_costs r WHERE r.reversal_of = c.id)';

export interface CostInput {
  vehicle_id: number; category_id: number; amount: number; date?: string; accrual_from?: string | null; accrual_to?: string | null;
  doc_line_id?: number | null; reason?: string | null; job_id?: number | null; deadline_id?: number | null; litres?: number | null; reading?: number | null; notes?: string | null;
}

/** Confermati e non riaperti: per segnalare le spese arrivate tardi (PM-R26) */
export function confirmedQuarters(db: DB): Set<string> {
  return new Set(all(db, 'SELECT site_code, quarter FROM fleet_quarter_closes WHERE reopened_at IS NULL').map((r) => `${r.site_code}|${r.quarter}`));
}
export function lateQuarters(db: DB, vehicleId: number, amount: number, from: string, to: string) {
  const conf = confirmedQuarters(db);
  if (!conf.size) return [];
  const sites = all(db, 'SELECT site_code, from_date, to_date FROM vehicle_sites WHERE vehicle_id = ? ORDER BY from_date', vehicleId);
  return [...new Set(sharesBySite(amount, from, to, quarterSegments(from, to), sites).filter((s) => conf.has(`${s.site}|${s.period}`)).map((s) => `${s.site} ${s.period.replace('-Q', ' T')}`))];
}

function insertCost(db: DB, user: User, inp: CostInput, extra: Record<string, any> = {}) {
  const v = getVehicle(db, Number(inp.vehicle_id));
  const cat = one(db, 'SELECT * FROM expense_categories WHERE id = ?', inp.category_id);
  if (!cat) fail('Scegli la categoria di spesa');
  if (cat.scope === 'generale') fail(`«${cat.name}» è una categoria dell'archivio fatture, non dei mezzi`);
  const amount = round2(Number(inp.amount));
  if (!Number.isFinite(amount) || amount === 0) fail('Importo non valido');
  const date = checkDate(inp.date, 'Data della spesa');
  ensureOpenOn(v, date, 'spese'); // PM-R4
  const from = inp.accrual_from ? checkDate(inp.accrual_from, 'Competenza dal') : date;
  const to = inp.accrual_to ? checkDate(inp.accrual_to, 'Competenza al') : inp.accrual_from ? from : date;
  if (to < from) fail('La competenza finisce prima di iniziare');
  if (inp.job_id && !one(db, 'SELECT 1 FROM fleet_jobs WHERE id = ? AND vehicle_id = ?', inp.job_id, v.id)) fail('L\'intervento collegato non è di questo mezzo');
  if (inp.deadline_id && !one(db, 'SELECT 1 FROM fleet_deadlines WHERE id = ? AND vehicle_id = ?', inp.deadline_id, v.id)) fail('La scadenza collegata non è di questo mezzo');
  const litres = inp.litres == null || (inp.litres as any) === '' ? null : Number(inp.litres);
  if (litres != null && !(litres > 0)) fail('Litri non validi');
  const reading = inp.reading == null || (inp.reading as any) === '' ? null : Number(inp.reading);
  const id = insert(db, 'fleet_costs', {
    vehicle_id: v.id, category_id: cat.id, amount, date, accrual_from: from, accrual_to: to, doc_line_id: inp.doc_line_id ?? null,
    reason: inp.reason?.trim() || null, job_id: inp.job_id || null, deadline_id: inp.deadline_id || null, litres, reading, notes: inp.notes?.trim() || null,
    created_at: nowIso(), created_by: user.id, ...extra,
  });
  return { id, late: extra.reversal_of ? [] : lateQuarters(db, v.id, amount, from, to) };
}

/** PM-R21: spesa senza documento solo con il permesso dedicato e una causale */
export function addCostLine(db: DB, user: User, inp: CostInput) {
  requireAny(user, ['spese_documenti', 'spese_senza_documento']);
  if (!inp.doc_line_id) {
    requirePerm(user, 'spese_senza_documento');
    if (!String(inp.reason ?? '').trim()) fail('Una spesa senza documento richiede la causale (PM-R21)');
  }
  return tx(db, () => insertCost(db, user, inp));
}

/** Righe di spesa attive di una riga di documento */
const lineCosts = (db: DB, lineId: number) => all(db, `SELECT c.* FROM fleet_costs c WHERE c.doc_line_id = ? AND ${activeCostSql}`, lineId);

/**
 * PM-R19: una riga di documento va a un mezzo, divisa su più mezzi (la somma delle parti = importo della riga)
 * o segnata «non parco macchine». Per cambiarla si stornano le parti e si riassegna.
 */
export function assignDocLine(db: DB, user: User, lineId: number, inp: { not_fleet?: boolean; parts?: Omit<CostInput, 'doc_line_id' | 'date'>[] }) {
  requirePerm(user, 'spese_documenti');
  return tx(db, () => {
    const l = one(db, 'SELECT l.*, d.date doc_date, d.doc_type, d.number, d.id doc_id FROM expense_doc_lines l JOIN expense_docs d ON d.id = l.doc_id WHERE l.id = ?', lineId);
    if (!l) fail('Riga non trovata', 404);
    if (lineCosts(db, l.id).length) fail('La riga è già assegnata: storna le sue spese per assegnarla di nuovo (PM-R22)');
    if (inp.not_fleet !== undefined && !inp.parts?.length) {
      run(db, 'UPDATE expense_doc_lines SET not_fleet = ? WHERE id = ?', inp.not_fleet ? 1 : 0, l.id);
      logChange(db, user, 'expense_doc_lines', l.id, 'non_parco_macchine', l.not_fleet, inp.not_fleet ? 1 : 0);
      return { ids: [], late: [] };
    }
    const parts = inp.parts ?? [];
    if (!parts.length) fail('Indica almeno un mezzo');
    const sum = round2(parts.reduce((s, p) => s + Number(p.amount), 0));
    if (Math.abs(sum - l.amount) >= 0.005) fail(`La somma delle parti (${eurIt(sum)}) deve essere uguale all'importo della riga (${eurIt(l.amount)}) (PM-R19)`);
    if (parts.some((p) => !(Number(p.amount) > 0))) fail('Ogni parte deve avere un importo maggiore di zero');
    run(db, 'UPDATE expense_doc_lines SET not_fleet = 0 WHERE id = ?', l.id);
    const s = sign(l.doc_type); // PM-R22: la nota di credito genera righe negative
    const out = parts.map((p) => insertCost(db, user, { ...p, amount: s * Number(p.amount), doc_line_id: l.id, date: l.doc_date }));
    return { ids: out.map((o) => o.id), late: [...new Set(out.flatMap((o) => o.late))] };
  });
}

/** PM-R22: una riga di spesa non si modifica né si cancella: riga uguale e di segno opposto, collegata */
export function reverseCostLine(db: DB, user: User, id: number, reason: string) {
  requirePerm(user, 'mezzi_storni');
  if (!String(reason ?? '').trim()) fail('Scrivi il motivo dello storno');
  return tx(db, () => {
    const c = one(db, 'SELECT * FROM fleet_costs WHERE id = ?', id);
    if (!c) fail('Spesa non trovata', 404);
    if (c.reversal_of) fail('Uno storno non si storna');
    if (one(db, 'SELECT 1 FROM fleet_costs WHERE reversal_of = ?', id)) fail('Spesa già stornata');
    const { id: rid } = insertCost(db, user, { ...c, amount: -c.amount, notes: `Storno: ${reason.trim()}` }, { reversal_of: id });
    logChange(db, user, 'fleet_costs', id, 'stornata', c.amount, -c.amount, reason.trim());
    return { id: rid };
  });
}

/** PM-R26: la spesa arrivata in un trimestre già confermato si sposta nel trimestre in corso, con causale */
export function moveCostToCurrentQuarter(db: DB, user: User, id: number, reason: string) {
  requireAny(user, ['mezzi_trimestre']);
  if (!String(reason ?? '').trim()) fail('Scrivi la causale dello spostamento (PM-R26)');
  return tx(db, () => {
    const c = one(db, 'SELECT * FROM fleet_costs WHERE id = ?', id);
    if (!c) fail('Spesa non trovata', 404);
    if (c.reversal_of || one(db, 'SELECT 1 FROM fleet_costs WHERE reversal_of = ?', id)) fail('Questa spesa è uno storno o è già stornata');
    const t = today();
    const { id: rid } = insertCost(db, user, { ...c, amount: -c.amount, notes: `Spostata nel trimestre in corso: ${reason.trim()}` }, { reversal_of: id });
    const { id: nid } = insertCost(db, user, { ...c, date: t > c.date ? t : c.date, accrual_from: t, accrual_to: t, notes: `Da ${itDate(c.accrual_from)}–${itDate(c.accrual_to)}: ${reason.trim()}` }, { moved_from: id });
    logChange(db, user, 'fleet_costs', id, 'competenza', `${c.accrual_from}…${c.accrual_to}`, t, reason.trim());
    return { reversal_id: rid, id: nid };
  });
}

// ------------------------------------------------------------------ Letture

/** PM-R20: quadrato quando righe assegnate + righe «non parco macchine» = imponibile */
function docState(db: DB, d: any) {
  const lines = all(db, 'SELECT * FROM expense_doc_lines WHERE doc_id = ? ORDER BY line_no', d.id).map((l) => {
    const costs = all(db, `SELECT c.*, v.code vehicle_code, ec.name category_name FROM fleet_costs c JOIN vehicles v ON v.id = c.vehicle_id JOIN expense_categories ec ON ec.id = c.category_id WHERE c.doc_line_id = ? AND ${activeCostSql} ORDER BY c.id`, l.id);
    const assigned = round2(Math.abs(costs.reduce((s, c) => s + c.amount, 0)));
    const pv = l.proposed_vehicle_id ? one(db, 'SELECT id, code, plate FROM vehicles WHERE id = ?', l.proposed_vehicle_id) : null;
    return { ...l, costs, assigned, done: l.not_fleet ? true : Math.abs(assigned - l.amount) < 0.005, proposed_vehicle: pv };
  });
  const counted = round2(lines.reduce((s, l) => s + (l.not_fleet ? l.amount : l.assigned), 0));
  const balanced = Math.abs(counted - d.taxable) < 0.005 && lines.every((l) => l.done);
  return { lines, counted, balanced, to_assign: lines.filter((l) => !l.done).length };
}

/** Chi vede l'archivio delle fatture ricevute: chi le carica, chi guarda i costi dei mezzi, il commercialista */
export const EXPENSE_VIEW: Permission[] = ['spese_documenti', 'mezzi_costi', 'mezzi_storni', 'commercialista'];

export function listExpenseDocs(db: DB, user: User, q: { from?: string; to?: string; supplier_id?: string; state?: string; q?: string; vehicle_id?: string; category_id?: string; accounting?: string } = {}) {
  requireAny(user, EXPENSE_VIEW);
  const where: string[] = [];
  const p: any[] = [];
  if (q.from) { where.push('d.date >= ?'); p.push(q.from); }
  if (q.to) { where.push('d.date <= ?'); p.push(q.to); }
  if (q.supplier_id) { where.push('d.supplier_id = ?'); p.push(Number(q.supplier_id)); }
  if (q.q) { where.push('(lower(d.number) LIKE ? OR lower(p.name) LIKE ? OR EXISTS (SELECT 1 FROM expense_doc_lines l WHERE l.doc_id = d.id AND lower(l.description) LIKE ?))'); p.push(...Array(3).fill(`%${q.q.toLowerCase()}%`)); }
  if (q.category_id) { where.push('d.category_id = ?'); p.push(Number(q.category_id)); }
  if (q.accounting) { where.push('d.accounting_status = ?'); p.push(q.accounting); }
  if (q.vehicle_id) { where.push(`EXISTS (SELECT 1 FROM expense_doc_lines l JOIN fleet_costs c ON c.doc_line_id = l.id WHERE l.doc_id = d.id AND c.vehicle_id = ?)`); p.push(Number(q.vehicle_id)); }
  const rows = all(db, `SELECT d.*, p.name supplier_name, p.vat supplier_vat, ec.name category_name FROM expense_docs d JOIN parties p ON p.id = d.supplier_id LEFT JOIN expense_categories ec ON ec.id = d.category_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY d.date DESC, d.id DESC LIMIT 500`, ...p)
    .map((d) => {
      const s = docState(db, d);
      return { ...d, balanced: s.balanced, to_assign: s.to_assign, counted: s.counted, lines: s.lines.length, proposed: s.lines.filter((l) => !l.done && l.proposed_vehicle_id).length };
    });
  return q.state === 'da_completare' ? rows.filter((r) => !r.balanced) : q.state === 'quadrati' ? rows.filter((r) => r.balanced) : rows;
}

export function expenseDocDetail(db: DB, user: User, id: number) {
  requireAny(user, EXPENSE_VIEW);
  const d = one(db, 'SELECT d.*, ec.name category_name, p.name supplier_name, p.vat supplier_vat, p.address supplier_address, u.full_name user_name FROM expense_docs d JOIN parties p ON p.id = d.supplier_id LEFT JOIN expense_categories ec ON ec.id = d.category_id LEFT JOIN users u ON u.id = d.created_by WHERE d.id = ?', id);
  if (!d) fail('Documento non trovato', 404);
  return { ...d, ...docState(db, d), sign: sign(d.doc_type) };
}

/** Righe di spesa di un mezzo, con documento e stato di storno */
export function vehicleCosts(db: DB, user: User, vehicleId: number) {
  requireAny(user, ['mezzi_costi', 'spese_documenti', 'mezzi_storni']);
  return all(
    db,
    `SELECT c.*, ec.name category_name, d.id doc_id, d.number doc_number, d.doc_type, d.date doc_date, p.name supplier_name, l.description line_description, u.full_name user_name,
            (SELECT r.id FROM fleet_costs r WHERE r.reversal_of = c.id) reversed_by
       FROM fleet_costs c JOIN expense_categories ec ON ec.id = c.category_id
       LEFT JOIN expense_doc_lines l ON l.id = c.doc_line_id LEFT JOIN expense_docs d ON d.id = l.doc_id LEFT JOIN parties p ON p.id = d.supplier_id
       LEFT JOIN users u ON u.id = c.created_by
      WHERE c.vehicle_id = ? ORDER BY c.date DESC, c.id DESC`,
    vehicleId,
  );
}

export const canSeeFleet = (u: User) => FLEET_PERMS.some((p) => can(u, p));
const eurIt = (v: number) => `${v.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
void normPlate;
