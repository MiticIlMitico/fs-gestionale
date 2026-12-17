// Commercialista, fase 1 (docs/analisi/modifiche-commercialista.md §4.1–§4.4, CM-R1–R4, CM-R7).
// Il gestionale registra e archivia, non emette: niente invio allo SDI, niente numerazione delle fatture.
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import writeExcelFile from 'write-excel-file/node';
import { DB, all, one, run, insert, tx } from '../db.js';
import { User, requirePerm, requireAny, can, fail } from '../domain/permissions.js';
import { parseFatturaPA, isFatturaPA } from '../domain/fatturapa.js';
import { normName, normVat, docName } from '../domain/parties.js';
import { toCsv, csvDate } from '../domain/csv.js';
import { writeZip, safeName } from '../domain/zip.js';
import { writeFatturaPA, DEFAULT_VAT_CASES, VatCase, InvoiceToWrite } from '../domain/fatturapaWrite.js';
import { checkDate, nowIso, today, logChange } from './core.js';
import { linkInvoice } from './sales.js';
import { getDdt, ddtLines, DDT_VIEW } from './ddt.js';
import { readCompany } from './phytoMaster.js';
import { getSetting, setSetting } from './indirect.js';
import { EXPENSE_VIEW } from './expenses.js';

const text = (v: unknown) => String(v ?? '').trim();
const FILE_URL = /^\/uploads\/[\w.-]+\.(pdf|xml|p7m|png|jpe?g)$/i;

// ------------------------------------------------------------------ Regime (§5)

/** §5: regime contabile e IVA, solo informativi (si mostrano qui e nell'export). Il regime IVA agricolo va chiesto al commercialista */
export const ACCOUNTING_REGIMES = { semplificata: 'Contabilità semplificata', ordinaria: 'Contabilità ordinaria' } as const;
export function readRegime(db: DB) {
  const r = JSON.parse(getSetting(db, 'accounting_regime', '{}'));
  return { accounting: r.accounting ?? null, vat: r.vat ?? null };
}
export function saveRegime(db: DB, user: User, inp: { accounting?: string | null; vat?: string | null }) {
  if (!user.is_admin) fail('Solo l\'amministratore cambia le impostazioni dell\'azienda', 403);
  const accounting = text(inp.accounting) || null;
  if (accounting && !Object.hasOwn(ACCOUNTING_REGIMES, accounting)) fail('Regime contabile: semplificata o ordinaria');
  const before = readRegime(db);
  const after = { accounting, vat: text(inp.vat) || null };
  tx(db, () => {
    setSetting(db, 'accounting_regime', JSON.stringify(after));
    for (const k of ['accounting', 'vat'] as const) if (before[k] !== after[k]) logChange(db, user, 'settings', 'accounting_regime', k, before[k], after[k]);
  });
  return after;
}

// ------------------------------------------------------------------ Pagina «Per il commercialista» (§4.1)

export type Period = { from?: string; to?: string; site?: string };
function period(q: Period) {
  const from = checkDate(q.from || `${today().slice(0, 7)}-01`, 'Dal');
  const to = checkDate(q.to || today(), 'Al');
  if (to < from) fail('Il periodo finisce prima di cominciare');
  return { from, to, site: text(q.site) || null };
}
const attachmentsOf = (db: DB, type: string, id: number) => all(db, 'SELECT * FROM attachments WHERE object_type = ? AND object_id = ? ORDER BY id', type, id);

/** Fatture emesse, DDT da fatturare, fatture ricevute e documenti mancanti del periodo */
export function overview(db: DB, user: User, q: Period) {
  requireAny(user, ['commercialista', 'vendite']);
  const p = period(q);
  // Fatture emesse: documenti di vendita di tipo fattura e DDT collegati a una fattura nel periodo
  const issued = all(db, `SELECT d.*, p.vat party_vat, p.country party_country FROM sales_docs d LEFT JOIN parties p ON p.id = d.party_id
      WHERE d.status = 'emesso' AND (d.doc_type = 'Fattura' AND d.date BETWEEN ? AND ? OR d.invoice_ref IS NOT NULL AND d.invoice_date BETWEEN ? AND ?)
        ${p.site ? 'AND EXISTS (SELECT 1 FROM sales_lines l JOIN sales_allocations a ON a.line_id = l.id JOIN lots lo ON lo.id = a.lot_id WHERE l.doc_id = d.id AND lo.site_code = ?)' : ''}
      ORDER BY coalesce(d.invoice_date, d.date), d.id`, p.from, p.to, p.from, p.to, ...(p.site ? [p.site] : []))
    .map((d) => {
      const files = attachmentsOf(db, 'sales_doc', d.id);
      return {
        id: d.id, kind: d.doc_type === 'Fattura' ? 'fattura' : 'ddt_fatturato', number: d.doc_type === 'Fattura' ? d.number : d.invoice_ref, date: d.doc_type === 'Fattura' ? d.date : d.invoice_date,
        doc: docName(d.doc_type, d.number), customer: d.customer, file: files.length > 0, files, invoice_total: d.invoice_total, invoice_check: d.invoice_check,
      };
    });
  const toInvoice = all(db, `SELECT id, doc_type, number, date, customer FROM sales_docs WHERE status = 'emesso' AND doc_type = 'DDT' AND invoice_ref IS NULL AND date BETWEEN ? AND ? ORDER BY date`, p.from, p.to);
  const received = can(user, 'commercialista') || EXPENSE_VIEW.some((x) => can(user, x))
    ? all(db, `SELECT d.id, d.doc_type, d.number, d.date, d.total, d.taxable, d.vat, d.accounting_status, d.xml_url, d.pdf_url, p.name supplier, p.vat supplier_vat, ec.name category
        FROM expense_docs d JOIN parties p ON p.id = d.supplier_id LEFT JOIN expense_categories ec ON ec.id = d.category_id WHERE d.date BETWEEN ? AND ? ORDER BY d.date, d.id`, p.from, p.to)
    : [];
  const ddts = DDT_VIEW.some((x) => can(user, x)) || can(user, 'commercialista')
    ? all(db, `SELECT d.id, d.direction, d.number, d.date, d.status, d.site_code, p.name party FROM ddts d LEFT JOIN parties p ON p.id = d.party_id
        WHERE d.status <> 'annullato' AND d.date BETWEEN ? AND ? ${p.site ? 'AND d.site_code = ?' : ''} ORDER BY d.date, d.id`, p.from, p.to, ...(p.site ? [p.site] : [])).map((d) => ({ ...d, files: attachmentsOf(db, 'ddt', d.id) }))
    : [];
  return { period: p, regime: readRegime(db), company: readCompany(db), issued, to_invoice: toInvoice, received, ddts, missing: missingDocs(db, p, issued, received), downloads: downloads(db) };
}

/** §4.1: documenti mancanti. Fatture senza file, cessioni UE senza CMR firmato o senza prova del pagamento */
function missingDocs(db: DB, p: { from: string; to: string }, issued: any[], received: any[]) {
  const out: { kind: string; ref: string; text: string; link: string | null }[] = [];
  // Una fattura differita copre più DDT: si segnala una volta, con i DDT che contiene
  const noFile = new Map<string, { number: string; customer: string; docs: string[]; kind: string }>();
  for (const d of issued.filter((x) => !x.file)) {
    const k = `${d.number}|${d.customer}`;
    const cur = noFile.get(k) ?? { number: d.number ?? d.doc, customer: d.customer, docs: [] as string[], kind: d.kind };
    if (d.kind === 'ddt_fatturato') cur.docs.push(d.doc);
    noFile.set(k, cur);
  }
  for (const f of noFile.values())
    out.push({ kind: 'fattura_emessa', ref: f.number, text: `${docName('Fattura', f.number)} di ${f.customer}${f.docs.length ? ` (${f.docs.join(', ')})` : ''}: manca il file`, link: '/documenti-vendita' });
  for (const d of received) if (!d.xml_url && !d.pdf_url) out.push({ kind: 'fattura_ricevuta', ref: d.number, text: `Fattura ${d.number} di ${d.supplier} senza file`, link: '/spese' });
  const ue = all(db, `SELECT s.* FROM shipments s JOIN country_rules r ON r.id = s.rule_id WHERE r.country = 'UE' AND s.status <> 'annullato'
      AND coalesce(s.actual_departure, s.planned_departure) BETWEEN ? AND ?`, p.from, p.to);
  for (const s of ue)
    for (const [code, label] of [['cmr', 'CMR firmato'], ['bonifico', 'prova del pagamento']] as const) {
      const d = one(db, "SELECT sd.status, sd.mandatory FROM shipment_docs sd JOIN doc_types t ON t.id = sd.doc_type_id WHERE sd.shipment_id = ? AND t.code = ?", s.id, code);
      if (d && d.status === 'mancante') out.push({ kind: 'cessione_ue', ref: s.code, text: `Cessione UE ${s.code}: manca ${label}${d.mandatory ? '' : ' (facoltativa)'}`, link: `/spedizioni/${s.id}` });
    }
  return out;
}
const downloads = (db: DB) => all(db, 'SELECT a.*, u.full_name user_name FROM accountant_downloads a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 20');

/** §4.1.3: il commercialista segna una fattura ricevuta come registrata. È l'unica scrittura che gli è concessa (CM-R1) */
export function setAccounting(db: DB, user: User, id: number, registered: boolean) {
  requireAny(user, ['commercialista_registra', 'spese_documenti']);
  return tx(db, () => {
    const d = one(db, 'SELECT * FROM expense_docs WHERE id = ?', id) ?? fail('Fattura non trovata', 404);
    const next = registered ? 'registrata' : 'da_registrare';
    if (d.accounting_status === next) return { id, accounting_status: next };
    run(db, 'UPDATE expense_docs SET accounting_status = ? WHERE id = ?', next, id);
    logChange(db, user, 'expense_docs', id, 'accounting_status', d.accounting_status, next);
    return { id, accounting_status: next };
  });
}

// ------------------------------------------------------------------ Zip del periodo (§4.1.2, CM-R1)

/** `AAAA-MM-GG_numero_controparte.ext` */
export const accountantFileName = (date: string, number: string, party: string, ext: string) => `${date}_${safeName(number)}_${safeName(party)}.${ext}`;

/**
 * Zip del periodo: cartelle emesse/, ricevute/ e ddt/ con i file originali, più elenco.csv ed elenco.xlsx (una riga per file).
 * Ogni download si registra: chi, quando, quale periodo (CM-R1).
 */
export async function accountantZip(db: DB, user: User, q: Period, uploadsDir: string) {
  const o = overview(db, user, q);
  const files: { name: string; data: Buffer }[] = [];
  const rows: (string | number | null)[][] = [];
  const read = (url: string | null) => {
    if (!url || !/^\/uploads\/[\w.-]+$/.test(url)) return null;
    const f = path.join(uploadsDir, path.basename(url));
    return fs.existsSync(f) ? fs.readFileSync(f) : null;
  };
  const add = (folder: string, date: string, number: string, party: string, url: string | null, kind: string, total: number | null) => {
    const data = read(url);
    if (!data) return;
    const name = `${folder}/${accountantFileName(date, number, party, url!.split('.').pop()!.toLowerCase())}`;
    files.push({ name, data });
    rows.push([name, kind, csvDate(date), number, party, total]);
  };
  for (const d of o.issued) for (const f of d.files) add('emesse', d.date, d.number ?? d.doc, d.customer, f.url, 'Fattura emessa', d.invoice_total ?? null);
  for (const d of o.received) {
    add('ricevute', d.date, d.number, d.supplier, d.xml_url, 'Fattura ricevuta (XML)', d.total);
    add('ricevute', d.date, d.number, d.supplier, d.pdf_url, 'Fattura ricevuta (PDF)', d.total);
  }
  for (const d of o.ddts) for (const f of d.files) add('ddt', d.date, `DDT-${d.number}`, d.party ?? d.site_code, f.url, d.direction === 'uscita' ? 'DDT in uscita' : 'DDT in ingresso', null);
  const headers = ['File', 'Tipo', 'Data', 'Numero', 'Controparte', 'Totale'];
  files.push({ name: 'elenco.csv', data: Buffer.from(toCsv(headers, rows)) });
  const xlsx = await writeExcelFile([{
    sheet: 'Elenco',
    data: [headers.map((value) => ({ value, fontWeight: 'bold' as const })), ...rows.map((r) => r.map((v) => (v == null ? null : typeof v === 'number' ? { type: Number, value: v } : { type: String, value: v })))] as any,
    columns: [{ width: 50 }, { width: 22 }, { width: 12 }, { width: 16 }, { width: 30 }, { width: 12 }],
  }] as any).toBuffer();
  files.push({ name: 'elenco.xlsx', data: xlsx });
  insert(db, 'accountant_downloads', { user_id: user.id, at: nowIso(), period_from: o.period.from, period_to: o.period.to, site_code: o.period.site, files: rows.length });
  return { file: writeZip(files), name: `documenti_${o.period.from}_${o.period.to}`, count: rows.length };
}

// ------------------------------------------------------------------ Fattura allegata alla vendita (§4.3, CM-R4)

/**
 * Allega il file della fattura (XML, PDF o p7m) a uno o più documenti di vendita: il file si carica una volta sola.
 * Con l'XML numero, data, cliente e totale si leggono dal file e si confrontano con quanto scritto; se non coincidono si avvisa.
 * La stessa fattura compare nel fascicolo della spedizione collegata, senza caricarla due volte.
 */
export function attachSaleInvoice(db: DB, user: User, inp: { doc_ids: number[]; url: string; name?: string; xml?: string | null; invoice_ref?: string; invoice_date?: string }) {
  requirePerm(user, 'vendite');
  const ids = [...new Set((inp.doc_ids ?? []).map(Number).filter(Boolean))];
  if (!ids.length) fail('Scegli almeno un documento di vendita');
  if (!FILE_URL.test(inp.url ?? '')) fail('Allega l\'XML, il PDF o il p7m della fattura');
  const warnings: string[] = [];
  let parsed: { number: string; date: string; total: number; buyer: { name: string; vat: string | null } | null } | null = null;
  if (inp.xml && isFatturaPA(inp.xml)) {
    const x = parseFatturaPA(inp.xml);
    const d = x.docs[0];
    parsed = { number: d.number, date: d.date, total: d.total, buyer: x.buyer };
  }
  return tx(db, () => {
    const docs = ids.map((id) => one(db, 'SELECT d.*, p.vat party_vat, p.name party_name FROM sales_docs d LEFT JOIN parties p ON p.id = d.party_id WHERE d.id = ?', id) ?? fail('Documento non trovato', 404));
    const ref = parsed?.number ?? text(inp.invoice_ref);
    const date = parsed?.date ?? (inp.invoice_date ? checkDate(inp.invoice_date, 'Data della fattura') : null);
    for (const d of docs) {
      if (d.doc_type === 'Fattura') { if (parsed && parsed.number !== d.number) warnings.push(`Il file è la fattura ${parsed.number}, il documento è la ${d.number}`); continue; }
      if (d.invoice_ref && ref && d.invoice_ref.trim().toLowerCase() !== ref.toLowerCase()) warnings.push(`DDT ${d.number}: collegato alla fattura ${d.invoice_ref}, il file è la ${ref}`);
    }
    // Il collegamento DDT → fattura si fa qui se manca (stesse regole di Documenti di vendita)
    const toLink = docs.filter((d) => d.doc_type === 'DDT' && !d.invoice_ref).map((d) => d.id);
    if (toLink.length && ref && date) linkInvoice(db, user, { doc_ids: toLink, invoice_ref: ref, invoice_date: date, note: 'Dal file della fattura allegato' });
    if (parsed?.buyer) for (const d of docs) {
      const vatOk = d.party_vat && parsed.buyer.vat && normVat(d.party_vat)!.replace(/^IT/, '') === normVat(parsed.buyer.vat)!.replace(/^IT/, '');
      if (!vatOk && normName(parsed.buyer.name) !== normName(d.party_name ?? d.customer)) warnings.push(`${d.doc_type} ${d.number}: nel file il cliente è «${parsed.buyer.name}», nel documento «${d.customer}»`);
    }
    for (const d of docs) {
      const name = text(inp.name) || accountantFileName(date ?? d.date, ref || d.number, d.customer, inp.url.split('.').pop()!);
      insert(db, 'attachments', { object_type: 'sales_doc', object_id: d.id, kind: 'fattura', url: inp.url, name, doc_date: date, uploaded_by: user.id, uploaded_at: nowIso() });
      run(db, 'UPDATE sales_docs SET invoice_total = coalesce(?, invoice_total), invoice_check = ? WHERE id = ?', parsed?.total ?? null, warnings.length ? JSON.stringify(warnings) : null, d.id);
      logChange(db, user, 'sales_docs', d.id, 'invoice_file', null, name, warnings.join('; ') || undefined);
      // CM-R4: nel fascicolo della spedizione la fattura è la stessa, non si carica di nuovo
      for (const s of all(db, `SELECT sd.id, sd.status, sd.shipment_id, t.code FROM ddts x JOIN shipment_docs sd ON sd.shipment_id = x.shipment_id JOIN doc_types t ON t.id = sd.doc_type_id
          WHERE x.sale_doc_id = ? AND t.code IN ('fattura_ic', 'fattura_commerciale', 'fattura_packing') AND sd.status = 'mancante'`, d.id)) {
        run(db, "UPDATE shipment_docs SET status = 'ricevuto', number = ?, date = ?, url = ?, updated_at = ?, updated_by = ? WHERE id = ?", ref || null, date, inp.url, nowIso(), user.id, s.id);
        insert(db, 'attachments', { object_type: 'shipment_doc', object_id: s.id, kind: s.code, url: inp.url, name, doc_date: date, uploaded_by: user.id, uploaded_at: nowIso() });
        logChange(db, user, 'shipments', s.shipment_id, s.code, s.status, 'ricevuto', `Fattura allegata alla vendita ${d.doc_type} ${d.number}`);
      }
    }
    return { attached: docs.length, invoice_ref: ref || null, invoice_date: date, total: parsed?.total ?? null, warnings };
  });
}

// ------------------------------------------------------------------ CMR (§4.4.1)

/** Numero del CMR: progressivo per anno (CMR-AAAA-NNN), assegnato alla prima stampa; oppure quello del vettore */
function cmrNumber(db: DB, user: User, ddt: any, given?: string | null) {
  if (text(given)) {
    const n = text(given);
    if (n !== ddt.cmr_number) { run(db, 'UPDATE ddts SET cmr_number = ? WHERE id = ?', n, ddt.id); logChange(db, user, 'ddts', ddt.id, 'cmr_number', ddt.cmr_number, n, 'Numero del vettore'); }
    return n;
  }
  if (ddt.cmr_number) return ddt.cmr_number as string;
  const y = ddt.date.slice(0, 4);
  const last = all(db, "SELECT cmr_number FROM ddts WHERE cmr_number LIKE ?", `CMR-${y}-%`).map((r) => Number(r.cmr_number.split('-')[2]) || 0);
  const n = `CMR-${y}-${String(Math.max(0, ...last) + 1).padStart(3, '0')}`;
  run(db, 'UPDATE ddts SET cmr_number = ? WHERE id = ?', n, ddt.id);
  logChange(db, user, 'ddts', ddt.id, 'cmr_number', null, n);
  return n;
}

/** Dati del CMR: tutto quello che il gestionale sa già. Firme e timbri restano vuoti */
export function cmrData(db: DB, user: User, ddtId: number, carrierNumber?: string | null) {
  requireAny(user, [...DDT_VIEW, 'commercialista']);
  const d = getDdt(db, ddtId);
  if (d.direction !== 'uscita') fail('Il CMR si stampa per un DDT in uscita');
  if (d.dest_country === 'IT') fail('Il CMR serve per i trasporti verso l\'estero');
  const company = readCompany(db);
  const site = one(db, 'SELECT * FROM sites WHERE code = ?', d.site_code);
  const party = d.party_id ? one(db, 'SELECT * FROM parties WHERE id = ?', d.party_id) : null;
  const carrier = d.carrier_id ? one(db, 'SELECT * FROM parties WHERE id = ?', d.carrier_id) : null;
  const lines = ddtLines(db, ddtId);
  const passports = [...new Set(lines.map((l: any) => l.passport_code).filter(Boolean))];
  const number = tx(db, () => cmrNumber(db, user, d, carrierNumber));
  const addr = (p: any) => (p ? [p.address, [p.zip, p.city, p.province && `(${p.province})`].filter(Boolean).join(' '), p.country].filter(Boolean).join(', ') : '');
  return {
    number,
    sender: [company.name || 'Azienda (completa i dati in Quaderno → Azienda)', company.address].filter(Boolean).join('\n'),
    loading_place: `${site?.name ?? d.site_code}${site?.province ? ` (${site.province})` : ''}, Italia`,
    consignee: [party?.name ?? '', party?.vat ? `P. IVA ${party.vat}` : '', addr(party)].filter(Boolean).join('\n'),
    delivery_place: d.dest_address || addr(party) || d.dest_country,
    carrier: [carrier?.name ?? '', carrier?.vat ? `P. IVA ${carrier.vat}` : '', addr(carrier)].filter(Boolean).join('\n'),
    taking_over: `${site?.name ?? d.site_code}, ${csvDate(d.transport_start?.slice(0, 10) || d.date)}`,
    packages: d.packages ?? '', goods: d.goods_appearance || lines.map((l: any) => `${l.qty} ${l.unit ?? 'pz'} ${l.article_code ?? l.material_name ?? l.description ?? ''}`).join('; '),
    gross_weight: d.gross_weight ? `${String(d.gross_weight).replace('.', ',')} kg` : '',
    documents: [`DDT ${d.number} del ${csvDate(d.date)}`, passports.length && `Passaporti delle piante: ${passports.join(', ')}`].filter(Boolean).join('\n'),
    ddt: `DDT ${d.number}`, country: d.dest_country,
  };
}

/** PDF precompilato con lo schema delle 24 caselle della lettera di vettura internazionale. Non si invia: viaggia con la merce */
export async function cmrPdf(db: DB, user: User, ddtId: number, carrierNumber?: string | null) {
  const c = cmrData(db, user, ddtId, carrierNumber);
  const doc = new PDFDocument({ size: 'A4', margin: 28, compress: false, info: { Title: `CMR ${c.number}` } });
  const chunks: Buffer[] = [];
  doc.on('data', (b) => chunks.push(b));
  const done = new Promise<Buffer>((r) => doc.on('end', () => r(Buffer.concat(chunks))));
  const W = doc.page.width - 56, X = 28;
  doc.font('Helvetica-Bold').fontSize(13).text('LETTERA DI VETTURA INTERNAZIONALE — CMR', X, 28, { width: W - 140 });
  doc.font('Helvetica').fontSize(8).fillColor('#555').text('Convenzione CMR (Ginevra, 1956). Compilato dal gestionale con i dati del DDT: da verificare prima della partenza.', X, doc.y + 2, { width: W - 140 });
  doc.font('Helvetica-Bold').fontSize(12).fillColor('#000').text(`N. ${c.number}`, X + W - 140, 30, { width: 140, align: 'right' });
  let y = 72;
  const box = (n: string, label: string, value: string, x: number, w: number, h: number) => {
    doc.rect(x, y, w, h).lineWidth(0.6).strokeColor('#333').stroke();
    doc.font('Helvetica-Bold').fontSize(7).fillColor('#333').text(`${n}  ${label}`, x + 4, y + 3, { width: w - 8 });
    doc.font('Helvetica').fontSize(9).fillColor('#000').text(value || '', x + 4, y + 14, { width: w - 8, height: h - 16 });
  };
  const row = (h: number, cells: [string, string, string, number][]) => {
    let x = X;
    for (const [n, label, value, frac] of cells) { const w = W * frac; box(n, label, value, x, w, h); x += w; }
    y += h;
  };
  row(70, [['1', 'Mittente (nome, indirizzo, paese)', c.sender, 0.5], ['16', 'Vettore (nome, indirizzo, paese)', c.carrier, 0.5]]);
  row(70, [['2', 'Destinatario (nome, indirizzo, paese)', c.consignee, 0.5], ['17', 'Vettori successivi', '', 0.5]]);
  row(46, [['3', 'Luogo previsto per la consegna della merce', c.delivery_place, 0.5], ['18', 'Riserve e osservazioni del vettore', '', 0.5]]);
  row(46, [['4', 'Luogo e data della presa in carico della merce', c.taking_over, 0.5], ['5', 'Documenti allegati', c.documents, 0.5]]);
  row(90, [['6–9', 'Contrassegni e numeri · Numero dei colli · Imballaggio · Denominazione della merce', [c.packages && `Colli: ${c.packages}`, c.goods].filter(Boolean).join('\n'), 0.6], ['10–12', 'N. statistico · Peso lordo · Volume', c.gross_weight ? `Peso lordo: ${c.gross_weight}` : '', 0.4]]);
  row(46, [['13', 'Istruzioni del mittente', '', 0.5], ['19', 'Convenzioni particolari', '', 0.5]]);
  row(40, [['14', 'Disposizioni relative al porto', '', 0.5], ['20', 'Da pagare da', '', 0.5]]);
  row(40, [['21', 'Compilato a … il …', '', 0.5], ['15', 'Rimborso', '', 0.5]]);
  row(80, [['22', 'Firma e timbro del mittente', '', 1 / 3], ['23', 'Firma e timbro del vettore', '', 1 / 3], ['24', 'Merce ricevuta: luogo, data, firma e timbro del destinatario', '', 1 / 3]]);
  doc.font('Helvetica').fontSize(7.5).fillColor('#555').text(`Rif. ${c.ddt} · Paese di destinazione ${c.country}. Il CMR firmato dal destinatario si carica nel fascicolo della spedizione come «CMR firmato».`, X, y + 8, { width: W });
  doc.end();
  return { file: await done, name: safeName(`${c.number}_${c.ddt}`) };
}

// ------------------------------------------------------------------ Collegamenti della fattura ricevuta (§4.2.3, CM-R3)

/** Collega una fattura ricevuta al ricevimento merce e al DDT in ingresso. Non cambia costi né prezzi: una differenza si segnala */
export function linkExpenseDoc(db: DB, user: User, id: number, inp: { purchase_op_id?: number | null; ddt_id?: number | null }) {
  requirePerm(user, 'spese_documenti');
  return tx(db, () => {
    const d = one(db, 'SELECT * FROM expense_docs WHERE id = ?', id) ?? fail('Fattura non trovata', 404);
    const warnings: string[] = [];
    if (inp.purchase_op_id !== undefined) {
      const opId = inp.purchase_op_id ? Number(inp.purchase_op_id) : null;
      if (opId) {
        const op = one(db, "SELECT * FROM operations WHERE id = ? AND type = 'carico_acquisto'", opId) ?? fail('Ricevimento merce non trovato');
        const cost = Number(one(db, "SELECT coalesce(sum(amount), 0) s FROM lot_costs WHERE op_id = ? AND kind = 'acquisto'", op.id).s);
        if (cost > 0 && Math.abs(cost - d.taxable) > Math.max(1, d.taxable * 0.01))
          warnings.push(`Il ricevimento vale ${cost.toFixed(2).replace('.', ',')} €, la fattura ${Number(d.taxable).toFixed(2).replace('.', ',')} € di imponibile: i costi non cambiano da soli, correggili con uno storno se serve`);
      }
      if (opId !== d.purchase_op_id) { run(db, 'UPDATE expense_docs SET purchase_op_id = ? WHERE id = ?', opId, id); logChange(db, user, 'expense_docs', id, 'purchase_op_id', d.purchase_op_id, opId); }
    }
    if (inp.ddt_id !== undefined) {
      const ddtId = inp.ddt_id ? Number(inp.ddt_id) : null;
      if (ddtId) { const x = getDdt(db, ddtId); if (x.direction !== 'ingresso') fail('Collega un DDT in ingresso'); }
      if (ddtId !== d.ddt_id) { run(db, 'UPDATE expense_docs SET ddt_id = ? WHERE id = ?', ddtId, id); logChange(db, user, 'expense_docs', id, 'ddt_id', d.ddt_id, ddtId); }
    }
    return { id, warnings };
  });
}
/** Ricevimenti merce che si possono collegare a una fattura ricevuta (stesso fornitore per nome, ultimi 6 mesi) */
export function purchaseCandidates(db: DB, user: User, id: number) {
  requireAny(user, ['spese_documenti', 'commercialista']);
  const d = one(db, 'SELECT d.*, p.name supplier FROM expense_docs d JOIN parties p ON p.id = d.supplier_id WHERE d.id = ?', id) ?? fail('Fattura non trovata', 404);
  const ops = all(db, `SELECT o.id, o.date, o.document, o.notes, (SELECT coalesce(sum(amount),0) FROM lot_costs c WHERE c.op_id = o.id AND c.kind = 'acquisto') total
      FROM operations o WHERE o.type = 'carico_acquisto' AND o.reversed_by IS NULL AND o.date BETWEEN date(?, '-6 months') AND date(?, '+1 month') ORDER BY o.date DESC LIMIT 50`, d.date, d.date);
  const ddts = all(db, "SELECT id, number, date FROM ddts WHERE direction = 'ingresso' AND status <> 'annullato' AND party_id = ? ORDER BY date DESC LIMIT 50", d.supplier_id);
  return { operations: ops, ddts };
}

/** §4.2: la categoria del documento nell'archivio. Si può cambiare: resta nel registro delle modifiche */
export function setExpenseCategory(db: DB, user: User, id: number, categoryId: number | null) {
  requirePerm(user, 'spese_documenti');
  return tx(db, () => {
    const d = one(db, 'SELECT * FROM expense_docs WHERE id = ?', id) ?? fail('Fattura non trovata', 404);
    const c = categoryId ? one(db, 'SELECT * FROM expense_categories WHERE id = ?', Number(categoryId)) ?? fail('Categoria non trovata') : null;
    if ((c?.id ?? null) === d.category_id) return { id };
    const name = (cid: number | null) => (cid ? one(db, 'SELECT name FROM expense_categories WHERE id = ?', cid)?.name ?? null : null);
    run(db, 'UPDATE expense_docs SET category_id = ? WHERE id = ?', c?.id ?? null, id);
    logChange(db, user, 'expense_docs', id, 'category', name(d.category_id), c?.name ?? null);
    return { id };
  });
}

// ------------------------------------------------------------------ Casi IVA per l'XML (fase 3, §4.6)

/** Tabella dei casi IVA: aliquote, nature e diciture le decide il commercialista. Finché non risponde restano «da verificare» */
export function vatCases(db: DB): VatCase[] {
  const saved = JSON.parse(getSetting(db, 'vat_cases', 'null')) as VatCase[] | null;
  return saved ?? DEFAULT_VAT_CASES;
}
export function saveVatCase(db: DB, user: User, inp: Partial<VatCase> & { code: string }) {
  if (!user.is_admin) fail('Solo l\'amministratore cambia i casi IVA', 403);
  const list = vatCases(db);
  const c = list.find((x) => x.code === inp.code) ?? fail('Caso IVA non trovato', 404);
  const rate = inp.rate == null ? c.rate : Number(inp.rate);
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) fail('Aliquota non valida');
  const next: VatCase = { ...c, rate, nature: inp.nature === undefined ? c.nature : text(inp.nature) || null, wording: inp.wording === undefined ? c.wording : text(inp.wording) || null, to_verify: inp.to_verify ?? c.to_verify };
  tx(db, () => {
    setSetting(db, 'vat_cases', JSON.stringify(list.map((x) => (x.code === c.code ? next : x))));
    for (const k of ['rate', 'nature', 'wording', 'to_verify'] as const) if (c[k] !== next[k]) logChange(db, user, 'settings', `vat_cases:${c.code}`, k, c[k] as any, next[k] as any);
  });
  return next;
}

/** XML FatturaPA da un documento di vendita. Non numera e non invia: numero e data li scrive l'utente */
export function saleInvoiceXml(db: DB, user: User, inp: { sale_doc_id: number; vat_case: string; number: string; date: string; prices: Record<string, number>; seller: InvoiceToWrite['seller'] }) {
  requirePerm(user, 'vendite');
  const doc = one(db, 'SELECT d.*, p.* , d.id id FROM sales_docs d LEFT JOIN parties p ON p.id = d.party_id WHERE d.id = ?', Number(inp.sale_doc_id)) ?? fail('Documento non trovato', 404);
  const vc = vatCases(db).find((c) => c.code === inp.vat_case) ?? fail('Caso IVA non trovato');
  const lines = all(db, 'SELECT article_code, qty FROM sales_lines WHERE doc_id = ? ORDER BY id', doc.id).map((l) => {
    const price = Number(inp.prices?.[l.article_code]);
    if (!Number.isFinite(price) || price < 0) fail(`Prezzo mancante per ${l.article_code}`);
    return { description: l.article_code, qty: l.qty, unit_price: price };
  });
  const xml = writeFatturaPA({
    progressive: String(doc.id).padStart(5, '0'), seller: inp.seller,
    buyer: { name: doc.customer, vat: doc.vat ?? null, tax_code: doc.tax_code ?? null, country: doc.country || 'IT', address: doc.address ?? '', zip: doc.zip ?? '', city: doc.city ?? '', province: doc.province, sdi_code: doc.sdi_code, pec: doc.pec },
    number: text(inp.number) || fail('Scrivi il numero della fattura'), date: checkDate(inp.date, 'Data della fattura'), lines, vat_case: vc,
  });
  return { xml, warnings: vc.to_verify ? [`Caso IVA «${vc.label}» da verificare con il commercialista`] : [] };
}
