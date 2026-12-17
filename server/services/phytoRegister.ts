// Quaderno di campagna: registro di un periodo (trattamenti e attività), filtrabile per sede, serra e coltura.
// Excel, PDF e JSON hanno tutto; il CSV, che è una tabella sola, ha i trattamenti.
import writeExcelFile from 'write-excel-file/node';
import PDFDocument from 'pdfkit';
import { DB, all, one } from '../db.js';
import { User, requirePerm, fail } from '../domain/permissions.js';
import { csvDate, toCsv } from '../domain/csv.js';
import { checkDate, today } from './core.js';
import { treatmentsForRegister } from './phyto.js';
import { eventsForRegister, stockJobs } from './fieldEvents.js';
import { SUBJECTS } from '../domain/phytoRegister.js';
import { readCompany } from './phytoMaster.js';

export interface RegisterQuery { site?: string; location_id?: string | number; variety?: string; from?: string; to?: string; reversed?: string | boolean }

const TITLE = 'Quaderno di campagna';
const pcs = (v: number) => v.toLocaleString('it-IT', { useGrouping: 'always' } as any);
const it = (v: number) => String(Math.round(v * 1000) / 1000).replace('.', ',');

function registerData(db: DB, user: User, q: RegisterQuery, onlyTreatments = false) {
  requirePerm(user, 'fitosanitario');
  const to = checkDate(q.to || today(), 'Data finale');
  const from = checkDate(q.from || `${to.slice(0, 4)}-01-01`, 'Data iniziale');
  if (from > to) fail('La data iniziale è dopo quella finale');
  const site = q.site ? one(db, 'SELECT code, name FROM sites WHERE code = ?', q.site) : null;
  if (q.site && !site) fail('Sede non trovata', 404);
  const area = q.location_id ? one(db, "SELECT id, site_code, code FROM locations WHERE id = ? AND level = 'area'", Number(q.location_id)) : null;
  if (q.location_id && !area) fail('Serra non trovata', 404);
  if (area && site && area.site_code !== site.code) fail('La serra scelta non è in questa sede');
  const variety = q.variety ? one(db, 'SELECT code, botanical_name FROM varieties WHERE code = ?', q.variety) : null;
  if (q.variety && !variety) fail('Coltura non trovata', 404);
  const reversed = q.reversed === true || q.reversed === '1';
  const f = { from, to, site: site?.code, location_id: area?.id, variety: variety?.code, reversed };
  const rows = treatmentsForRegister(db, f);
  const events = onlyTreatments ? [] : eventsForRegister(db, f);
  const jobs = onlyTreatments ? [] : stockJobs(db, f);
  if (!rows.length && !events.length && !jobs.length) fail(`${onlyTreatments ? 'Nessun trattamento' : 'Niente di registrato'} in questo periodo: cambia le date o i filtri`);
  // Totali per prodotto e sede: solo trattamenti validi
  const totals = new Map<string, { site: string; name: string; reg: string | null; active: string | null; unit: string; qty: number; times: number }>();
  for (const t of rows) {
    if (t.status === 'stornato') continue;
    for (const p of t.products) {
      const k = `${t.site_code}|${p.material_id}|${p.registration_no ?? ''}`;
      const x = totals.get(k) ?? { site: t.site_code, name: p.description, reg: p.registration_no, active: p.active_ingredient, unit: p.unit, qty: 0, times: 0 };
      x.qty = Math.round((x.qty + p.qty) * 1e6) / 1e6;
      x.times++;
      totals.set(k, x);
    }
  }
  const siteLabel = site ? [site.code, site.name].filter(Boolean).join(' · ') : `tutte (${all(db, 'SELECT code FROM sites WHERE archived = 0 ORDER BY code').map((s) => s.code).join(', ')})`;
  const filters = [area && `serra o terrazza ${area.site_code}-${area.code}`, variety && `coltura ${variety.botanical_name}`].filter(Boolean) as string[];
  return {
    from, to, site, area, variety, siteLabel, filters, reversed, rows, events, jobs, company: readCompany(db),
    totals: [...totals.values()].sort((a, b) => a.site.localeCompare(b.site) || a.name.localeCompare(b.name, 'it')),
    incomplete: rows.filter((t) => t.missing.length).length,
    name: `quaderno-di-campagna_${[site?.code ?? area?.site_code ?? 'tutte-le-sedi', area?.code, variety?.code].filter(Boolean).join('_')}_dal_${from}_al_${to}`.replace(/[^\w.-]/g, '-'),
  };
}

const fullDate = (d: string) => new Date(d + 'T00:00:00Z');

type Data = ReturnType<typeof registerData>;
type Kind = 'txt' | 'num' | 'int' | 'day';
const areaLabel = (a: any) => `${a.code}${a.sqm != null ? ` ${it(a.sqm)} m²` : ''}`;
const refs = (t: any, k: 'cadastral_ref' | 'pcg_ref') => t.areas.filter((a: any) => a[k]).map((a: any) => `${a.code}: ${a[k]}`).join('; ');

/** Le righe di un trattamento: i lotti o, per le sementi, la pianta */
const subjectsOf = (t: any): any[] => (t.crop ? [{ code: null, article_code: null, botanical_name: t.crop.botanical_name, eppo_code: t.crop.eppo_code, pcs: null, areas: null }] : t.lots);
const subjectLabel = (t: any) => SUBJECTS[t.subject as keyof typeof SUBJECTS] ?? t.subject;

/** Colonne del dettaglio, una riga per ogni prodotto su ogni lotto: le stesse in Excel e in CSV */
const columns = (d: Data): [string, number, Kind, (t: any, l: any, p: any) => any][] => [
  ['N. trattamento', 12, 'int', (t) => t.id],
  ['Data', 12, 'day', (t) => t.date],
  ['Ora di inizio', 9, 'txt', (t) => t.start_time],
  ['Sede', 10, 'txt', (t) => t.site_code],
  ['Serra o terrazza', 12, 'txt', (_t, l) => l.areas],
  ['Superficie per serra (intero trattamento)', 22, 'txt', (t) => (t.areas.some((a: any) => a.sqm != null) ? t.areas.map(areaLabel).join('; ') : null)],
  ['Cosa si è trattato', 18, 'txt', (t) => subjectLabel(t)],
  ['Lotto', 20, 'txt', (_t, l) => l.code],
  ['Articolo', 16, 'txt', (_t, l) => l.article_code],
  ['Coltura', 24, 'txt', (_t, l) => l.botanical_name],
  ['Codice EPPO', 10, 'txt', (_t, l) => l.eppo_code],
  ['Fase BBCH', 8, 'txt', (t) => t.growth_stage],
  ['Piante del lotto', 10, 'num', (_t, l) => l.pcs],
  ['Prodotto', 30, 'txt', (_t, _l, p) => p.description],
  ['N. registrazione', 14, 'txt', (_t, _l, p) => p.registration_no],
  ['Sostanza attiva', 26, 'txt', (_t, _l, p) => p.active_ingredient],
  ['Dose indicata', 14, 'txt', (_t, _l, p) => p.dose],
  ['Quantità usata (intero trattamento)', 16, 'num', (_t, _l, p) => p.qty],
  ['Unità', 8, 'txt', (_t, _l, p) => p.unit],
  ['Trattato (intero trattamento)', 14, 'num', (t) => t.treated_amount],
  ['Unità trattato', 9, 'txt', (t) => t.treated_unit],
  ['Dose per superficie o volume', 14, 'num', (_t, _l, p) => p.rate?.value],
  ['Unità dose', 9, 'txt', (_t, _l, p) => p.rate?.unit],
  ['Dose per m²', 10, 'num', (_t, _l, p) => p.rate_sqm?.value],
  ['Unità dose per m²', 9, 'txt', (_t, _l, p) => p.rate_sqm?.unit],
  ['Motivo', 11, 'txt', (t) => t.reason_label],
  ['Avversità', 28, 'txt', (t) => t.adversity_label],
  ['Volume miscela (L)', 10, 'num', (t) => t.mix_volume_l],
  ['Distribuzione', 16, 'txt', (t) => t.distribution],
  ['Carenza (giorni)', 9, 'num', (t) => t.preharvest_days],
  ['Rientro (ore)', 9, 'num', (t) => t.reentry_hours],
  ['Serra chiusa fino a', 14, 'txt', (t) => (t.reentry_until ? `${csvDate(t.reentry_until.slice(0, 10))} ${t.reentry_until.slice(11, 16)}` : null)],
  ['Operatore', 20, 'txt', (t) => t.operator],
  ['N. patentino', 14, 'txt', (t) => t.operator_license],
  ['Scadenza patentino', 12, 'day', (t) => t.operator_license_expires],
  ['Indicato da', 18, 'txt', (t) => t.advisor],
  ['Registrato il', 12, 'day', (t) => t.recorded_at.slice(0, 10)],
  ['Riferimento catastale', 22, 'txt', (t) => refs(t, 'cadastral_ref')],
  ['Riferimento PCG', 18, 'txt', (t) => refs(t, 'pcg_ref')],
  ['Note', 30, 'txt', (t) => t.notes],
  ['Segnalazioni', 34, 'txt', (t) => t.alerts.join('; ')],
  ['Dati mancanti', 30, 'txt', (t) => t.missing.join(', ')],
  ...(d.reversed ? ([['Stato', 11, 'txt', (t: any) => t.status], ['Motivo dello storno', 28, 'txt', (t: any) => t.reversed_reason]] as [string, number, Kind, (t: any) => any][]) : []),
];
const detail = (d: Data, cols: ReturnType<typeof columns>) => d.rows.flatMap((t) => subjectsOf(t).flatMap((l: any) => t.products.map((p: any) => cols.map((c) => c[3](t, l, p)))));

/** Colonne delle attività, una riga per attività */
const lotsLabel = (lots: any[]) => lots.map((l) => `${l.code} (${l.botanical_name})`).join('; ');
const eventColumns = (kind: string, reversed: boolean): [string, number, Kind, (e: any) => any][] => [
  ['N.', 8, 'int', (e) => e.id], ['Data', 12, 'day', (e) => e.date], ['Ora', 8, 'txt', (e) => e.start_time], ['Sede', 10, 'txt', (e) => e.site_code], ['Serre o terrazze', 16, 'txt', (e) => e.places],
  ...((kind === 'fertirrigazione'
    ? [['Concimi e quantità', 40, 'txt', (e) => e.products.map((p: any) => `${p.name}${p.npk ? ` (${p.npk})` : ''} ${it(p.qty)} ${p.unit}`).join('; ')], ['Acqua (L)', 10, 'num', (e) => e.data.water],
      ['Concentrazione (g/L)', 11, 'num', (e) => e.data.concentration ?? null], ['EC', 7, 'num', (e) => e.data.ec], ['pH', 7, 'num', (e) => e.data.ph], ['Modalità', 18, 'txt', (e) => e.data.method], ['Durata (minuti)', 10, 'num', (e) => e.data.minutes]]
    : kind === 'concimazione'
    ? [['Concimi e quantità', 40, 'txt', (e) => e.products.map((p: any) => `${p.name}${p.npk ? ` (${p.npk})` : ''} ${it(p.qty)} ${p.unit}`).join('; ')], ['Modalità', 22, 'txt', (e) => e.data.method], ['Acqua (L)', 10, 'num', (e) => e.data.water]]
    : kind === 'irrigazione'
      ? [['Volume d\'acqua', 11, 'num', (e) => e.data.volume], ['Unità', 7, 'txt', (e) => e.data.volume_unit], ['Durata (minuti)', 10, 'num', (e) => e.data.minutes], ['Sistema', 18, 'txt', (e) => e.data.method], ['Provenienza dell\'acqua', 20, 'txt', (e) => e.data.source],
        ['Scopo', 12, 'txt', (e) => (e.data.purpose === 'lavaggio' ? 'Lavaggio dei sali' : 'Normale')], ['Acqua del lavaggio', 14, 'txt', (e) => (e.data.purpose === 'lavaggio' ? (e.data.acid ? 'Acidificata' : 'Pulita') : null)],
        ['Acido', 22, 'txt', (e) => (e.data.acid_product ? `${e.data.acid_product}${e.data.acid_qty ? ` ${it(e.data.acid_qty)} ${e.data.acid_unit ?? ''}` : ''}` : null)]]
      : [['Operazione', 28, 'txt', (e) => e.data.job]]) as [string, number, Kind, (e: any) => any][]),
  ['Lotti presenti', 50, 'txt', (e) => lotsLabel(e.lots)], ['Operatore', 20, 'txt', (e) => e.operator], ['Indicato da', 18, 'txt', (e) => e.advisor], ['Note', 30, 'txt', (e) => e.notes],
  ...(reversed ? ([['Stato', 11, 'txt', (e) => e.status], ['Motivo dello storno', 28, 'txt', (e) => e.reversed_reason]] as [string, number, Kind, (e: any) => any][]) : []),
];
const EVENT_SHEETS = [['fertirrigazione', 'Fertirrigazioni'], ['concimazione', 'Concimazioni'], ['irrigazione', 'Irrigazioni'], ['operazione', 'Operazioni']] as const;
/** Operazioni scritte a mano più rinvasi e talee, che arrivano dal magazzino, in ordine di data */
function eventRows(d: Data, kind: string): any[] {
  // QA-R5: una concimazione vecchia con modalità «Fertirrigazione» resta tale nei dati e si mostra tra le fertirrigazioni
  const own: any[] = d.events.filter((e) => shownKind(e) === kind);
  if (kind !== 'operazione') return own;
  const stock = d.jobs.map((j) => ({ id: null, date: j.date, site_code: j.site_code, places: j.areas, data: { job: j.job }, details: j.job, lots: [{ code: j.lot_code, botanical_name: j.botanical_name, pcs: j.pcs }], operator: j.operator, status: 'eseguito', notes: `${pcs(j.pcs)} piante, dal magazzino` }));
  return [...own, ...stock].sort((a, b) => a.date.localeCompare(b.date));
}
const shownKind = (e: { kind: string; data: Record<string, any> }) => (e.kind === 'concimazione' && e.data.method === 'Fertirrigazione' ? 'fertirrigazione' : e.kind);
const companyLine = (c: Data['company']) => [c.name, c.cuaa && `CUAA ${c.cuaa}`, c.address].filter(Boolean).join(' · ');

/** CSV per Excel in italiano: stesse righe e colonne del foglio «Trattamenti» */
export function registerCsv(db: DB, user: User, q: RegisterQuery) {
  const d = registerData(db, user, q, true);
  const cols = columns(d);
  return { file: Buffer.from(toCsv(cols.map((c) => c[0]), detail(d, cols).map((r) => r.map((v, i) => (cols[i][2] === 'day' ? csvDate(v) : v ?? null))))), name: d.name };
}

/** JSON: il registro in forma strutturata, un oggetto per trattamento. È la base per un futuro invio al SIAN, non il tracciato AGEA. */
export function registerJson(db: DB, user: User, q: RegisterQuery) {
  const d = registerData(db, user, q);
  const rate = (r: any) => (r ? { valore: r.value, unita: r.unit } : null);
  const out = {
    formato: 'fs-gestionale/quaderno-di-campagna', versione: '1.1', creato_il: new Date().toISOString(),
    azienda: { ragione_sociale: d.company.name || null, cuaa: d.company.cuaa || null, sede: d.company.address || null, titolare: d.company.owner || null, caa: d.company.caa || null },
    periodo: { dal: d.from, al: d.to },
    filtri: { sede: d.site?.code ?? null, serra: d.area ? `${d.area.site_code}-${d.area.code}` : null, coltura: d.variety?.botanical_name ?? null, stornati_inclusi: d.reversed },
    trattamenti: d.rows.map((t) => ({
      id: t.id, stato: t.status, data: t.date, ora_inizio: t.start_time ?? null, registrato_il: t.recorded_at, sede: t.site_code, avversita: t.target, motivo: t.reason ?? null, gruppo_avversita: t.adversity_group ?? null, avversita_specifica: t.adversity ?? null, volume_miscela_l: t.mix_volume_l ?? null, distribuzione: t.distribution ?? null, rientro_fino_a: t.reentry_until ?? null, oggetto: t.subject, fase_bbch: t.growth_stage ?? null,
      trattato: t.treated_amount != null ? { valore: t.treated_amount, unita: t.treated_unit } : null,
      luoghi: t.areas.map((a: any) => ({ codice: `${t.site_code}-${a.code}`, tipo: a.type, superficie_trattata_m2: a.sqm ?? null, riferimento_catastale: a.cadastral_ref ?? null, riferimento_pcg: a.pcg_ref ?? null })),
      colture: subjectsOf(t).map((l: any) => ({ lotto: l.code, articolo: l.article_code, nome_botanico: l.botanical_name, codice_eppo: l.eppo_code ?? null, piante: l.pcs, luoghi: l.areas ?? null })),
      prodotti: t.products.map((p: any) => ({ nome: p.description, numero_registrazione: p.registration_no, sostanza_attiva: p.active_ingredient, quantita: p.qty, unita: p.unit, dose_indicata: p.dose || null, dose: rate(p.rate), dose_per_m2: rate(p.rate_sqm) })),
      carenza_giorni: t.preharvest_days ?? null, rientro_ore: t.reentry_hours ?? null, indicato_da: t.advisor ?? null,
      operatore: { nome: t.operator, patentino: t.operator_license, scadenza_patentino: t.operator_license_expires },
      note: t.notes ?? null, segnalazioni: t.alerts, dati_mancanti: t.missing,
      storno: t.status === 'stornato' ? { data: t.reversed_date, motivo: t.reversed_reason } : null,
    })),
    attivita: EVENT_SHEETS.flatMap(([kind]) => eventRows(d, kind).map((e) => ({
      tipo: kind, id: e.id, stato: e.status, data: e.date, ora: e.start_time ?? null, sede: e.site_code, luoghi: e.places || null, dati: e.data,
      concimi: (e.products ?? []).map((p: any) => ({ nome: p.name, npk: p.npk, quantita: p.qty, unita: p.unit })),
      lotti: e.lots.map((l: any) => ({ lotto: l.code, nome_botanico: l.botanical_name, piante: l.pcs })), operatore: e.operator, indicato_da: e.advisor ?? null, note: e.notes ?? null, dal_magazzino: e.id == null,
    }))),
    totali_prodotti: d.totals.map((x) => ({ sede: x.site, nome: x.name, numero_registrazione: x.reg, sostanza_attiva: x.active, trattamenti: x.times, quantita: x.qty, unita: x.unit })),
  };
  return { file: Buffer.from(JSON.stringify(out, null, 2)), name: d.name };
}

/** Excel: trattamenti (una riga per ogni prodotto su ogni lotto), un foglio per tipo di attività, totali dei prodotti */
export async function registerXlsx(db: DB, user: User, q: RegisterQuery) {
  const d = registerData(db, user, q);
  const head = (labels: string[]) => labels.map((value) => ({ value, fontWeight: 'bold' as const, backgroundColor: '#e9efe4', wrap: true, alignVertical: 'center' as const }));
  const txt = (v: any) => (v == null || v === '' ? null : { type: String, value: String(v) });
  const num = (v: any) => (v == null ? null : { type: Number, value: Number(v), format: '0.###' });
  const cell: Record<Kind, (v: any) => any> = { txt, num, int: (v) => (v == null ? null : { type: Number, value: v }), day: (v) => (v ? { type: Date, value: fullDate(v), format: 'dd/mm/yyyy' } : null) };
  const cols = columns(d);
  const data = [head(cols.map((c) => c[0])), ...detail(d, cols).map((r) => r.map((v, i) => cell[cols[i][2]](v)))];
  const sheets = EVENT_SHEETS.flatMap(([kind, sheet]) => {
    const rows = eventRows(d, kind);
    const ec = eventColumns(kind, d.reversed);
    return rows.length ? [{ sheet, data: [head(ec.map((c) => c[0])), ...rows.map((e) => ec.map((c) => cell[c[2]](c[3](e))))] as any, columns: ec.map((c) => ({ width: c[1] })), stickyRowsCount: 1, orientation: 'landscape' as const }] : [];
  });
  const totals = [
    [{ value: TITLE, fontWeight: 'bold' as const, fontSize: 14 }],
    ...(companyLine(d.company) ? [[txt(companyLine(d.company))]] : []),
    [txt(`Sede: ${[d.siteLabel, ...d.filters].join(' · ')}`)],
    [txt(`Periodo: dal ${csvDate(d.from)} al ${csvDate(d.to)}`)],
    [txt('Totali dei prodotti usati, esclusi i trattamenti stornati')],
    [],
    head(['Prodotto', 'Sede', 'N. registrazione', 'Sostanza attiva', 'Trattamenti', 'Quantità totale', 'Unità']),
    ...d.totals.map((x) => [txt(x.name), txt(x.site), txt(x.reg), txt(x.active), num(x.times), num(x.qty), txt(x.unit)]),
  ];
  const file = await writeExcelFile([
    { sheet: 'Trattamenti', data: data as any, columns: cols.map((c) => ({ width: c[1] })), stickyRowsCount: 1, orientation: 'landscape' },
    ...sheets,
    { sheet: 'Totali prodotti', data: totals as any, columns: [34, 10, 16, 30, 12, 14, 8].map((width) => ({ width })) },
  ]).toBuffer();
  return { file, name: d.name };
}

// ------------------------------------------------------------------ PDF

/** I caratteri base del PDF coprono solo l'alfabeto occidentale: il resto diventa «?» invece di un simbolo a caso */
const pdfText = (v: string) => v.normalize('NFC').replace(/[−‐‑]/g, '-').replace(/[^\n -~ -ÿ–—‘’“”•…€]/g, '?');

/** PDF A4 orizzontale: una riga per trattamento, totali dei prodotti, pagine numerate */
export async function registerPdf(db: DB, user: User, q: RegisterQuery) {
  const d = registerData(db, user, q);
  const M = 32;
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margins: { top: M, bottom: M, left: M, right: M }, bufferPages: true, info: { Title: TITLE, Author: 'SFsolution Gestionale' } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const W = doc.page.width - M * 2;
  const bottom = doc.page.height - M - 18;
  const INK = '#1d2a1f';
  const GREY = '#667066';
  const LINE = '#d5dbd2';

  doc.font('Helvetica-Bold').fontSize(17).fillColor(INK).text('Quaderno di campagna', M, M);
  doc.font('Helvetica').fontSize(10).fillColor(GREY).text('Registro dei trattamenti e delle attività', M, M + 21);
  const c = d.company;
  doc.fontSize(10).fillColor(INK);
  let top = M + 40;
  if (companyLine(c)) {
    doc.font('Helvetica-Bold').text(pdfText(companyLine(c)), M, top, { width: W });
    const extra = [c.owner && `Titolare: ${c.owner}`, c.caa && `CAA: ${c.caa}`].filter(Boolean).join('   ·   ');
    if (extra) doc.font('Helvetica').text(pdfText(extra), M, doc.y + 2, { width: W });
    top = doc.y + 6;
  }
  doc.font('Helvetica').text(pdfText(`Sede: ${[d.siteLabel, ...d.filters].join(' · ')}`), M, top, { width: W });
  doc.text(`Periodo: dal ${csvDate(d.from)} al ${csvDate(d.to)}   ·   ${d.rows.length} ${d.rows.length === 1 ? 'trattamento' : 'trattamenti'}   ·   ${d.events.length + d.jobs.length} attività${d.reversed ? ', compresi gli stornati' : ''}`, M, doc.y + 2, { width: W });

  type Col = { label: string; w: number; right?: boolean };
  let y = doc.y + 12;
  /** Tabella con intestazione ripetuta a ogni pagina; una riga non si spezza, se non è più alta della pagina */
  const table = (cols: Col[], rows: { cells: string[]; muted?: boolean }[]) => {
    const total = cols.reduce((s, c) => s + c.w, 0);
    const ws = cols.map((c) => (c.w / total) * W);
    const xs = ws.map((_, i) => M + ws.slice(0, i).reduce((s, w) => s + w, 0));
    const PAD = 4;
    const draw = (cells: string[], font: string, color: string) => cells.forEach((c, i) => doc.font(font).fontSize(7.5).fillColor(color).text(c, xs[i] + PAD, y + PAD, { width: ws[i] - PAD * 2, align: cols[i].right ? 'right' : 'left', lineGap: 1 }));
    const height = (cells: string[], font: string) => Math.max(...cells.map((c, i) => doc.font(font).fontSize(7.5).heightOfString(c || ' ', { width: ws[i] - PAD * 2, lineGap: 1 }))) + PAD * 2;
    const header = () => {
      const labels = cols.map((c) => c.label);
      const h = height(labels, 'Helvetica-Bold');
      doc.rect(M, y, W, h).fill('#e9efe4');
      draw(labels, 'Helvetica-Bold', INK);
      y += h;
    };
    const newPage = () => { doc.addPage(); y = M; };
    if (y + 60 > bottom) newPage();
    header();
    for (const r of rows) {
      let cells = r.cells.map(pdfText);
      // Trattamento con moltissimi lotti: si continua nella pagina dopo, dividendo le righe di ogni cella
      while (cells.some(Boolean)) {
        let rest: string[] = cells.map(() => '');
        let part = cells;
        if (height(cells, 'Helvetica') > bottom - M - 40) {
          const max = 40;
          part = cells.map((c) => c.split('\n').slice(0, max).join('\n'));
          rest = cells.map((c) => c.split('\n').slice(max).join('\n'));
          if (rest.some(Boolean)) rest[0] = `${cells[0].split('\n')[0]}\n(segue)`;
        }
        const h = height(part, 'Helvetica');
        if (y + h > bottom) (newPage(), header());
        draw(part, 'Helvetica', r.muted ? GREY : INK);
        y += h;
        doc.moveTo(M, y).lineTo(M + W, y).lineWidth(0.5).strokeColor(LINE).stroke();
        cells = rest;
      }
    }
  };

  if (d.rows.length) table(
    [
      { label: 'Data e ora', w: 52 }, { label: 'Sede e serra', w: 52 }, { label: 'Lotti e coltura', w: 150 }, { label: 'Prodotti, quantità e dose', w: 205 },
      { label: 'Trattato', w: 56, right: true }, { label: 'Motivo e avversità', w: 96 }, { label: 'Operatore', w: 70 }, { label: 'Carenza e note', w: 92 },
    ],
    d.rows.map((t) => ({
      muted: t.status === 'stornato',
      cells: [
        [csvDate(t.date), t.start_time, t.status === 'stornato' && 'STORNATO'].filter(Boolean).join('\n'),
        [t.site_code, t.areas.map((a: any) => a.code).join(', ')].filter(Boolean).join('\n'),
        (t.subject !== 'piante' ? `${subjectLabel(t)}\n` : '') + subjectsOf(t).map((l: any) => `${l.code ? `${l.code} · ${pcs(l.pcs)} ${l.pcs === 1 ? 'pianta' : 'piante'}\n` : ''}${l.botanical_name}${l.eppo_code ? ` (${l.eppo_code})` : ''}`).join('\n') + (t.growth_stage ? `\nFase BBCH ${t.growth_stage}` : ''),
        t.products.map((p: any) => [
          p.description,
          [`reg. ${p.registration_no ?? 'non indicata'}`, p.active_ingredient].filter(Boolean).join(' · '),
          [`${it(p.qty)} ${p.unit}`, p.rate && `${it(p.rate.value)} ${p.rate.unit}${p.rate_sqm ? ` (${it(p.rate_sqm.value)} ${p.rate_sqm.unit})` : ''}`, p.dose && `dose ${p.dose}`].filter(Boolean).join(' · '),
        ].join('\n')).join('\n'),
        t.treated_amount != null ? [`${it(t.treated_amount)} ${t.treated_unit}`, ...(t.areas.length > 1 ? t.areas.filter((a: any) => a.sqm != null).map(areaLabel) : [])].join('\n') : '–',
        [t.reason_label, t.adversity_label].filter(Boolean).join('\n'),
        [t.operator, t.operator_license && `pat. ${t.operator_license}`, t.operator_license_expires && `scad. ${csvDate(t.operator_license_expires)}`, t.advisor && `indicato da ${t.advisor}`].filter(Boolean).join('\n'),
        [t.preharvest_days != null && `Carenza ${t.preharvest_days} ${t.preharvest_days === 1 ? 'giorno' : 'giorni'}`, t.reentry_hours != null && `Rientro dopo ${it(t.reentry_hours)} ore`, t.notes, t.reversed_reason && `Motivo storno: ${t.reversed_reason}`, t.alerts.length && `Segnalato: ${t.alerts.join('; ')}`, t.missing.length && `Manca: ${t.missing.join(', ')}`].filter(Boolean).join('\n'),
      ],
    })),
  );

  const title = (s: string) => {
    y += 20;
    if (y + 80 > bottom) (doc.addPage(), (y = M));
    doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text(s, M, y);
    y = doc.y + 6;
  };
  for (const [kind, label] of EVENT_SHEETS) {
    const rows = eventRows(d, kind);
    if (!rows.length) continue;
    title(label);
    table(
      [{ label: 'Data e ora', w: 60 }, { label: 'Sede e serre', w: 80 }, { label: 'Cosa è stato fatto', w: 210 }, { label: 'Lotti presenti', w: 210 }, { label: 'Operatore', w: 90 }, { label: 'Note', w: 120 }],
      rows.map((e) => ({
        muted: e.status === 'stornato',
        cells: [
          [csvDate(e.date), e.start_time, e.status === 'stornato' && 'STORNATO'].filter(Boolean).join('\n'), [e.site_code, e.places].filter(Boolean).join('\n'), e.details,
          e.lots.map((l: any) => `${l.code} · ${l.botanical_name}`).join('\n'), [e.operator, e.advisor && `indicato da ${e.advisor}`].filter(Boolean).join('\n'),
          [e.notes, e.reversed_reason && `Motivo storno: ${e.reversed_reason}`].filter(Boolean).join('\n'),
        ],
      })),
    );
  }

  if (d.totals.length) {
    title('Totali dei prodotti usati');
    table(
      [{ label: 'Prodotto', w: 190 }, { label: 'Sede', w: 60 }, { label: 'N. registrazione', w: 90 }, { label: 'Sostanza attiva', w: 220 }, { label: 'Trattamenti', w: 70, right: true }, { label: 'Quantità totale', w: 90, right: true }],
      d.totals.map((x) => ({ cells: [x.name, x.site, x.reg ?? '–', x.active ?? '–', String(x.times), `${it(x.qty)} ${x.unit}`] })),
    );
  }

  const pages = doc.bufferedPageRange();
  for (let i = 0; i < pages.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0; // altrimenti il piè di pagina aprirebbe una pagina nuova
    const fy = doc.page.height - M - 8;
    doc.font('Helvetica').fontSize(7.5).fillColor(GREY);
    doc.text(pdfText(`Creato il ${csvDate(today())} da ${user.full_name} con SFsolution Gestionale${d.incomplete ? ` · ${d.incomplete} ${d.incomplete === 1 ? 'trattamento con dati mancanti' : 'trattamenti con dati mancanti'}` : ''}`), M, fy, { width: W * 0.8, lineBreak: false });
    doc.text(`Pagina ${i + 1} di ${pages.count}`, M + W * 0.8, fy, { width: W * 0.2, align: 'right', lineBreak: false });
  }
  doc.end();
  return { file: await done, name: d.name };
}
