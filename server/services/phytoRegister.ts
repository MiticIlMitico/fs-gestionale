// Quaderno di campagna: registro dei trattamenti di una sede in un periodo, in Excel e in PDF.
import writeExcelFile from 'write-excel-file/node';
import PDFDocument from 'pdfkit';
import { DB, all, one } from '../db.js';
import { User, requirePerm, fail } from '../domain/permissions.js';
import { csvDate } from '../domain/csv.js';
import { checkDate, today } from './core.js';
import { treatmentsForRegister } from './phyto.js';

export interface RegisterQuery { site?: string; from?: string; to?: string; reversed?: string | boolean }

const TITLE = 'Quaderno di campagna · Registro dei trattamenti';
const pcs = (v: number) => v.toLocaleString('it-IT', { useGrouping: 'always' } as any);
const it = (v: number) => String(Math.round(v * 1000) / 1000).replace('.', ',');

function registerData(db: DB, user: User, q: RegisterQuery) {
  requirePerm(user, 'fitosanitario');
  const to = checkDate(q.to || today(), 'Data finale');
  const from = checkDate(q.from || `${to.slice(0, 4)}-01-01`, 'Data iniziale');
  if (from > to) fail('La data iniziale è dopo quella finale');
  const site = q.site ? one(db, 'SELECT code, name FROM sites WHERE code = ?', q.site) : null;
  if (q.site && !site) fail('Sede non trovata', 404);
  const reversed = q.reversed === true || q.reversed === '1';
  const rows = treatmentsForRegister(db, { from, to, site: site?.code, reversed });
  if (!rows.length) fail('Nessun trattamento in questo periodo: cambia le date o la sede');
  // Totali per prodotto e sede: solo trattamenti validi
  const totals = new Map<string, { site: string; name: string; reg: string | null; active: string | null; unit: string; qty: number; times: number }>();
  for (const t of rows) {
    if (t.status === 'stornato') continue;
    for (const p of t.products) {
      const k = `${t.site_code}|${p.material_id}`;
      const x = totals.get(k) ?? { site: t.site_code, name: p.description, reg: p.registration_no, active: p.active_ingredient, unit: p.unit, qty: 0, times: 0 };
      x.qty = Math.round((x.qty + p.qty) * 1e6) / 1e6;
      x.times++;
      totals.set(k, x);
    }
  }
  const siteLabel = site ? [site.code, site.name].filter(Boolean).join(' · ') : `tutte (${all(db, 'SELECT code FROM sites WHERE archived = 0 ORDER BY code').map((s) => s.code).join(', ')})`;
  return {
    from, to, siteLabel, reversed, rows,
    totals: [...totals.values()].sort((a, b) => a.site.localeCompare(b.site) || a.name.localeCompare(b.name, 'it')),
    incomplete: rows.filter((t) => t.missing.length).length,
    name: `quaderno-di-campagna_${site?.code ?? 'tutte-le-sedi'}_dal_${from}_al_${to}`.replace(/[^\w.-]/g, '-'),
  };
}

const fullDate = (d: string) => new Date(d + 'T00:00:00Z');

/** Excel: un foglio con una riga per ogni prodotto su ogni lotto, uno con i totali dei prodotti */
export async function registerXlsx(db: DB, user: User, q: RegisterQuery) {
  const d = registerData(db, user, q);
  const head = (labels: string[]) => labels.map((value) => ({ value, fontWeight: 'bold' as const, backgroundColor: '#e9efe4', wrap: true, alignVertical: 'center' as const }));
  const txt = (v: any) => (v == null || v === '' ? null : { type: String, value: String(v) });
  const num = (v: any) => (v == null ? null : { type: Number, value: Number(v), format: '0.###' });
  const day = (v: string) => ({ type: Date, value: fullDate(v), format: 'dd/mm/yyyy' });

  const cols: [string, number, (t: any, l: any, p: any) => any][] = [
    ['N. trattamento', 12, (t) => ({ type: Number, value: t.id })],
    ['Data', 12, (t) => day(t.date)],
    ['Ora di inizio', 9, (t) => txt(t.start_time)],
    ['Sede', 10, (t) => txt(t.site_code)],
    ['Serra o terrazza', 12, (_t, l) => txt(l.areas)],
    ['Lotto', 20, (_t, l) => txt(l.code)],
    ['Articolo', 16, (_t, l) => txt(l.article_code)],
    ['Coltura', 24, (_t, l) => txt(l.botanical_name)],
    ['Codice EPPO', 10, (_t, l) => txt(l.eppo_code)],
    ['Fase BBCH', 8, (t) => txt(t.growth_stage)],
    ['Piante del lotto', 10, (_t, l) => num(l.pcs)],
    ['Prodotto', 30, (_t, _l, p) => txt(p.description)],
    ['N. registrazione', 14, (_t, _l, p) => txt(p.registration_no)],
    ['Sostanza attiva', 26, (_t, _l, p) => txt(p.active_ingredient)],
    ['Dose indicata', 14, (_t, _l, p) => txt(p.dose)],
    ['Quantità usata (intero trattamento)', 16, (_t, _l, p) => num(p.qty)],
    ['Unità', 8, (_t, _l, p) => txt(p.unit)],
    ['Trattato (intero trattamento)', 14, (t) => num(t.treated_amount)],
    ['Unità trattato', 9, (t) => txt(t.treated_unit)],
    ['Dose per superficie o volume', 14, (_t, _l, p) => num(p.rate?.value)],
    ['Unità dose', 9, (_t, _l, p) => txt(p.rate?.unit)],
    ['Avversità o motivo', 28, (t) => txt(t.target)],
    ['Carenza (giorni)', 9, (t) => num(t.preharvest_days)],
    ['Operatore', 20, (t) => txt(t.operator)],
    ['Note', 30, (t) => txt(t.notes)],
    ['Dati mancanti', 30, (t) => txt(t.missing.join(', '))],
    ...(d.reversed ? ([['Stato', 11, (t: any) => txt(t.status)], ['Motivo dello storno', 28, (t: any) => txt(t.reversed_reason)]] as [string, number, (t: any) => any][]) : []),
  ];
  const data = [head(cols.map((c) => c[0])), ...d.rows.flatMap((t) => t.lots.flatMap((l: any) => t.products.map((p: any) => cols.map((c) => c[2](t, l, p)))))];
  const totals = [
    [{ value: TITLE, fontWeight: 'bold' as const, fontSize: 14 }],
    [txt(`Sede: ${d.siteLabel}`)],
    [txt(`Periodo: dal ${csvDate(d.from)} al ${csvDate(d.to)}`)],
    [txt('Totali dei prodotti usati, esclusi i trattamenti stornati')],
    [],
    head(['Prodotto', 'Sede', 'N. registrazione', 'Sostanza attiva', 'Trattamenti', 'Quantità totale', 'Unità']),
    ...d.totals.map((x) => [txt(x.name), txt(x.site), txt(x.reg), txt(x.active), num(x.times), num(x.qty), txt(x.unit)]),
  ];
  const file = await writeExcelFile([
    { sheet: 'Trattamenti', data: data as any, columns: cols.map((c) => ({ width: c[1] })), stickyRowsCount: 1, orientation: 'landscape' },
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
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margins: { top: M, bottom: M, left: M, right: M }, bufferPages: true, info: { Title: TITLE, Author: 'FS Gestionale' } });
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
  doc.font('Helvetica').fontSize(10).fillColor(GREY).text('Registro dei trattamenti fitosanitari', M, M + 21);
  doc.fontSize(10).fillColor(INK).text(pdfText(`Sede: ${d.siteLabel}`), M, M + 40, { width: W });
  doc.text(`Periodo: dal ${csvDate(d.from)} al ${csvDate(d.to)}   ·   ${d.rows.length} ${d.rows.length === 1 ? 'trattamento' : 'trattamenti'}${d.reversed ? ', compresi gli stornati' : ''}`, M, doc.y + 2, { width: W });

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

  table(
    [
      { label: 'Data e ora', w: 52 }, { label: 'Sede e serra', w: 52 }, { label: 'Lotti e coltura', w: 150 }, { label: 'Prodotti, quantità e dose', w: 205 },
      { label: 'Trattato', w: 48, right: true }, { label: 'Avversità o motivo', w: 96 }, { label: 'Operatore', w: 62 }, { label: 'Carenza e note', w: 92 },
    ],
    d.rows.map((t) => ({
      muted: t.status === 'stornato',
      cells: [
        [csvDate(t.date), t.start_time, t.status === 'stornato' && 'STORNATO'].filter(Boolean).join('\n'),
        [t.site_code, t.areas.map((a: any) => a.code).join(', ')].filter(Boolean).join('\n'),
        t.lots.map((l: any) => `${l.code} · ${pcs(l.pcs)} ${l.pcs === 1 ? 'pianta' : 'piante'}\n${l.botanical_name}${l.eppo_code ? ` (${l.eppo_code})` : ''}`).join('\n') + (t.growth_stage ? `\nFase BBCH ${t.growth_stage}` : ''),
        t.products.map((p: any) => [
          p.description,
          [`reg. ${p.registration_no ?? 'non indicata'}`, p.active_ingredient].filter(Boolean).join(' · '),
          [`${it(p.qty)} ${p.unit}`, p.rate && `${it(p.rate.value)} ${p.rate.unit}`, p.dose && `dose ${p.dose}`].filter(Boolean).join(' · '),
        ].join('\n')).join('\n'),
        t.treated_amount != null ? `${it(t.treated_amount)} ${t.treated_unit}` : '–',
        t.target,
        t.operator ?? '',
        [t.preharvest_days != null && `Carenza ${t.preharvest_days} ${t.preharvest_days === 1 ? 'giorno' : 'giorni'}`, t.notes, t.reversed_reason && `Motivo storno: ${t.reversed_reason}`, t.missing.length && `Manca: ${t.missing.join(', ')}`].filter(Boolean).join('\n'),
      ],
    })),
  );

  if (d.totals.length) {
    y += 20;
    if (y + 80 > bottom) (doc.addPage(), (y = M));
    doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text('Totali dei prodotti usati', M, y);
    y = doc.y + 6;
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
    doc.text(pdfText(`Creato il ${csvDate(today())} da ${user.full_name} con FS Gestionale${d.incomplete ? ` · ${d.incomplete} ${d.incomplete === 1 ? 'trattamento con dati mancanti' : 'trattamenti con dati mancanti'}` : ''}`), M, fy, { width: W * 0.8, lineBreak: false });
    doc.text(`Pagina ${i + 1} di ${pages.count}`, M + W * 0.8, fy, { width: W * 0.2, align: 'right', lineBreak: false });
  }
  doc.end();
  return { file: await done, name: d.name };
}
