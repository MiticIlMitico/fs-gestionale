// Endpoint di Parco macchine e Registro DDT e spedizioni estero. Ogni servizio controlla i permessi.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Router, Response } from 'express';
import { DB, one } from './db.js';
import { AppError, User, requireAny } from './domain/permissions.js';
import * as fleet from './services/fleet.js';
import * as exp from './services/expenses.js';
import * as fc from './services/fleetCosts.js';
import * as parties from './services/parties.js';
import * as ddt from './services/ddt.js';
import * as sh from './services/shipments.js';

type Req = { user: User; params: any; query: any; body: any };
type Wrap = (fn: (req: any, res: Response) => any) => any;

const FILE_TYPES: Record<string, string> = {
  'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp',
  'text/xml': 'xml', 'application/xml': 'xml', 'application/pkcs7-mime': 'p7m', 'application/zip': 'zip', 'application/x-zip-compressed': 'zip',
};
const MIME: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', xml: 'application/xml', p7m: 'application/pkcs7-mime', zip: 'application/zip' };

/** File da data URL; il tipo si deduce anche dall'estensione del nome (il browser spesso non sa cos'è un .p7m) */
export function decodeFile(f: { data_url?: string; name?: string }) {
  const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(f?.data_url ?? '');
  if (!m) throw new AppError(400, 'File non leggibile');
  const byName = (f.name ?? '').toLowerCase().match(/\.(pdf|png|jpe?g|webp|xml|p7m|zip)$/)?.[1];
  const ext = FILE_TYPES[m[1]] ?? (byName === 'jpeg' ? 'jpg' : byName);
  if (!ext) throw new AppError(400, 'Formato non supportato: PDF, immagini, XML, p7m o zip');
  const data = Buffer.from(m[3], m[2] ? 'base64' : 'utf8');
  if (data.length > 20 * 1024 * 1024) throw new AppError(400, 'File troppo grande (max 20 MB)');
  return { ext, data, name: f.name ?? `file.${ext}` };
}

export function mountFleetDdt(r: Router, db: DB, wrap: Wrap, uploadsDir: string) {
  const id = (req: Req, k = 'id') => Number(req.params[k]);
  const store = (data: Buffer, ext: string) => {
    const name = `${crypto.randomUUID()}.${ext}`;
    fs.writeFileSync(path.join(uploadsDir, name), data);
    return `/uploads/${name}`;
  };
  const send = (res: Response, ext: string, file: Buffer | string, name: string) => {
    res.setHeader('Content-Type', { csv: 'text/csv; charset=utf-8', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pdf: 'application/pdf' }[ext] ?? 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.${ext}"`);
    res.send(file);
  };

  // ---- File (PDF, immagini, XML, p7m, zip) e scaricamento degli allegati con il nome automatico
  r.post('/files', wrap((req: Req) => {
    const f = decodeFile(req.body);
    if (['xml', 'p7m', 'zip'].includes(f.ext)) requireAny(req.user, ['spese_documenti']);
    return { url: store(f.data, f.ext), ext: f.ext, name: f.name, size: f.data.length };
  }));
  r.get('/attachments/:id/download', wrap((req: Req, res) => {
    const a = one(db, 'SELECT * FROM attachments WHERE id = ?', id(req));
    if (!a) throw new AppError(404, 'Allegato non trovato');
    if (a.object_type === 'vehicle') fleet.requireFleetView(req.user);
    else requireAny(req.user, ddt.DDT_VIEW);
    const file = path.join(uploadsDir, path.basename(a.url));
    if (!fs.existsSync(file)) throw new AppError(404, 'File non trovato');
    const ext = a.url.split('.').pop()!.toLowerCase();
    res.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream');
    res.setHeader('Content-Disposition', `${req.query.inline === '1' ? 'inline' : 'attachment'}; filename="${a.name}"`);
    res.send(fs.readFileSync(file));
  }));

  // ---- Anagrafiche condivise: fornitori, clienti, vettori, spedizionieri
  r.get('/parties', wrap((req: Req) => parties.listParties(db, req.query)));
  r.get('/parties/:id', wrap((req: Req) => parties.getParty(db, id(req))));
  r.post('/parties', wrap((req: Req) => ({ id: parties.saveParty(db, req.user, req.body) })));
  r.put('/parties/:id', wrap((req: Req) => ({ id: parties.saveParty(db, req.user, { ...req.body, id: id(req) }) })));

  // ================================================================ PARCO MACCHINE
  r.get('/fleet/meta', wrap((req: Req) => {
    fleet.requireFleetView(req.user);
    return {
      categories: fleet.listCategories(db), expense_categories: fleet.listExpenseCategories(db), general_categories: fleet.listExpenseCategories(db, 'generale'), deadline_types: fleet.listDeadlineTypes(db),
      templates: fleet.listTemplates(db), settings: fleet.fleetSettings(db), status_label: fleet.STATUS_LABEL, job_types: fleet.JOB_TYPES,
      fuels: fleet.FUELS, ownership: fleet.OWNERSHIP, priorities: fleet.PRIORITIES, doc_types: exp.DOC_TYPES,
    };
  }));
  r.put('/fleet/settings', wrap((req: Req) => fleet.saveFleetSettings(db, req.user, req.body)));
  r.post('/fleet/categories', wrap((req: Req) => ({ id: fleet.saveCategory(db, req.user, req.body) })));
  r.put('/fleet/categories/:id', wrap((req: Req) => ({ id: fleet.saveCategory(db, req.user, { ...req.body, id: id(req) }) })));
  r.post('/fleet/expense-categories', wrap((req: Req) => ({ id: fleet.saveExpenseCategory(db, req.user, req.body) })));
  r.put('/fleet/expense-categories/:id', wrap((req: Req) => ({ id: fleet.saveExpenseCategory(db, req.user, { ...req.body, id: id(req) }) })));
  r.post('/fleet/deadline-types', wrap((req: Req) => ({ id: fleet.saveDeadlineType(db, req.user, req.body) })));
  r.put('/fleet/deadline-types/:id', wrap((req: Req) => ({ id: fleet.saveDeadlineType(db, req.user, { ...req.body, id: id(req) }) })));
  r.post('/fleet/templates', wrap((req: Req) => ({ id: fleet.saveTemplate(db, req.user, req.body) })));
  r.put('/fleet/templates/:id', wrap((req: Req) => ({ id: fleet.saveTemplate(db, req.user, { ...req.body, id: id(req) }) })));
  r.post('/fleet/templates/:id/apply', wrap((req: Req) => fleet.applyTemplate(db, req.user, { template_id: id(req), vehicle_ids: req.body.vehicle_ids ?? [] })));

  r.get('/fleet/vehicles', wrap((req: Req) => fleet.listVehicles(db, req.user, req.query)));
  r.post('/fleet/vehicles', wrap((req: Req) => fleet.createVehicle(db, req.user, req.body)));
  r.get('/fleet/vehicles/:code', wrap((req: Req) => fleet.vehicleDetail(db, req.user, /^\d+$/.test(req.params.code) ? Number(req.params.code) : String(req.params.code))));
  r.put('/fleet/vehicles/:id', wrap((req: Req) => fleet.updateVehicle(db, req.user, id(req), req.body)));
  r.post('/fleet/vehicles/:id/status', wrap((req: Req) => fleet.setVehicleStatus(db, req.user, id(req), req.body)));
  r.post('/fleet/vehicles/:id/site', wrap((req: Req) => fleet.changeSite(db, req.user, id(req), req.body)));
  r.post('/fleet/vehicles/:id/readings', wrap((req: Req) => fleet.addReading(db, req.user, id(req), req.body)));
  r.post('/fleet/vehicles/:id/counter', wrap((req: Req) => fleet.replaceCounter(db, req.user, id(req), req.body)));
  r.post('/fleet/readings/:id/reverse', wrap((req: Req) => fleet.reverseReading(db, req.user, id(req), req.body.reason)));
  r.post('/fleet/vehicles/:id/attachments', wrap((req: Req) => ({ id: fleet.addVehicleAttachment(db, req.user, id(req), req.body) })));
  r.post('/fleet/plan-items', wrap((req: Req) => ({ id: fleet.savePlanItem(db, req.user, req.body) })));
  r.put('/fleet/plan-items/:id', wrap((req: Req) => ({ id: fleet.savePlanItem(db, req.user, { ...req.body, id: id(req) }) })));
  r.post('/fleet/faults', wrap((req: Req) => ({ id: fleet.addFault(db, req.user, req.body) })));
  r.patch('/fleet/todos/:id', wrap((req: Req) => fleet.updateTodo(db, req.user, id(req), req.body)));
  r.post('/fleet/jobs', wrap((req: Req) => fleet.addJob(db, req.user, req.body)));
  r.post('/fleet/deadlines', wrap((req: Req) => ({ id: fleet.addDeadline(db, req.user, req.body) })));
  r.post('/fleet/deadlines/:id/renew', wrap((req: Req) => fleet.renewDeadline(db, req.user, id(req), req.body)));
  r.post('/fleet/deadlines/:id/cancel', wrap((req: Req) => fleet.cancelDeadline(db, req.user, id(req), req.body.reason)));
  r.get('/fleet/agenda', wrap((req: Req) => fleet.fleetAgenda(db, req.user, req.query)));
  r.get('/fleet/agenda.pdf', wrap(async (req: Req, res) => {
    const { file, name } = await fc.agendaPdf(db, req.user, req.query);
    send(res, 'pdf', file, name);
  }));

  // Spese (§7)
  r.get('/fleet/expenses', wrap((req: Req) => exp.listExpenseDocs(db, req.user, req.query)));
  r.get('/fleet/expenses/:id', wrap((req: Req) => exp.expenseDocDetail(db, req.user, id(req))));
  r.post('/fleet/expenses', wrap((req: Req) => ({ id: exp.createExpenseDoc(db, req.user, req.body) })));
  r.post('/fleet/expenses/import', wrap((req: Req) => {
    const files = (req.body.files ?? []).map((f: any) => {
      const d = decodeFile(f);
      return { name: d.name, data: d.data };
    });
    return exp.importInvoices(db, req.user, files, (xml) => store(Buffer.from(xml, 'utf8'), 'xml'), { category_id: req.body.category_id ? Number(req.body.category_id) : null });
  }));
  r.post('/fleet/expense-lines/:id/assign', wrap((req: Req) => exp.assignDocLine(db, req.user, id(req), req.body)));
  r.post('/fleet/costs', wrap((req: Req) => exp.addCostLine(db, req.user, req.body)));
  r.post('/fleet/costs/:id/reverse', wrap((req: Req) => ({ id: exp.reverseCostLine(db, req.user, id(req), req.body.reason) })));
  r.post('/fleet/costs/:id/move', wrap((req: Req) => exp.moveCostToCurrentQuarter(db, req.user, id(req), req.body.reason)));
  r.get('/fleet/vehicles/:id/costs', wrap((req: Req) => exp.vehicleCosts(db, req.user, id(req))));

  // Costi e chiusura trimestrale (§8, §9)
  r.get('/fleet/vehicles/:id/report', wrap((req: Req) => fc.vehicleReport(db, req.user, id(req), req.query)));
  r.get('/fleet/comparison', wrap((req: Req) => fc.fleetComparison(db, req.user, req.query)));
  r.get('/fleet/monthly', wrap((req: Req) => fc.monthlyGrid(db, req.user, req.query)));
  r.get('/fleet/monthly/cell', wrap((req: Req) => fc.monthlyCell(db, req.user, req.query)));
  r.get('/fleet/monthly.xlsx', wrap(async (req: Req, res) => {
    const { file, name } = await fc.monthlyXlsx(db, req.user, req.query);
    send(res, 'xlsx', file, name);
  }));
  r.get('/fleet/monthly.pdf', wrap(async (req: Req, res) => {
    const { file, name } = await fc.monthlyPdf(db, req.user, req.query);
    send(res, 'pdf', file, name);
  }));
  r.get('/fleet/quarters', wrap((req: Req) => fc.quarterOverview(db, req.user, req.query)));
  r.post('/fleet/quarters/confirm', wrap((req: Req) => fc.confirmQuarter(db, req.user, req.body)));
  r.post('/fleet/quarters/reopen', wrap((req: Req) => fc.reopenQuarter(db, req.user, req.body)));

  // ================================================================ REGISTRO DDT
  r.get('/ddt/meta', wrap((req: Req) => {
    requireAny(req.user, ddt.DDT_VIEW);
    return { causali: ddt.listCausali(db), transport_by: ddt.TRANSPORT_BY, status_label: ddt.STATUS_LABEL, doc_types: sh.listDocTypes(db), shipment_status: sh.SHIPMENT_STATUS, settings: sh.shipmentSettings(db) };
  }));
  r.post('/ddt/causali', wrap((req: Req) => ({ id: ddt.saveCausale(db, req.user, req.body) })));
  r.put('/ddt/causali/:id', wrap((req: Req) => ({ id: ddt.saveCausale(db, req.user, { ...req.body, id: id(req) }) })));
  r.get('/ddt', wrap((req: Req) => ddt.listDdts(db, req.user, req.query)));
  r.get('/ddt/export.csv', wrap((req: Req, res) => {
    const { file, name } = ddt.ddtCsv(db, req.user, req.query);
    send(res, 'csv', file, name);
  }));
  r.get('/ddt/export.xlsx', wrap(async (req: Req, res) => {
    const { file, name } = await ddt.ddtXlsx(db, req.user, req.query);
    send(res, 'xlsx', file, name);
  }));
  r.get('/ddt/accountant', wrap((req: Req) => ddt.accountantRows(db, req.user, req.query)));
  r.get('/ddt/accountant.csv', wrap((req: Req, res) => {
    const { file, name } = ddt.accountantCsv(db, req.user, req.query);
    send(res, 'csv', file, name);
  }));
  r.get('/ddt/sale-prefill', wrap((req: Req) => ddt.salePrefill(db, req.user, String(req.query.ids ?? '').split(',').filter(Boolean).map(Number))));
  r.get('/ddt/:id', wrap((req: Req) => ddt.ddtDetail(db, req.user, id(req))));
  r.post('/ddt', wrap((req: Req) => ddt.registerDdt(db, req.user, req.body)));
  r.post('/ddt/receive', wrap((req: Req) => ddt.receiveWithDdt(db, req.user, req.body)));
  r.patch('/ddt/:id', wrap((req: Req) => ddt.updateDdt(db, req.user, id(req), req.body)));
  r.post('/ddt/:id/cancel', wrap((req: Req) => ddt.cancelDdt(db, req.user, id(req), req.body.reason)));
  r.post('/ddt/:id/contest', wrap((req: Req) => ddt.contestDdt(db, req.user, id(req), req.body)));
  r.post('/ddt/:id/invoice', wrap((req: Req) => ddt.invoiceDdt(db, req.user, id(req), req.body)));
  r.post('/ddt/:id/uninvoice', wrap((req: Req) => ddt.uninvoiceDdt(db, req.user, id(req), req.body.reason)));
  r.post('/ddt/:id/attachments', wrap((req: Req) => ({ id: ddt.addDdtAttachment(db, req.user, id(req), req.body) })));
  r.delete('/ddt/:id', wrap((req: Req) => ddt.deleteDdt(db, req.user, id(req))));
  r.get('/lots/:id/ddt', wrap((req: Req) => (requireAny(req.user, ddt.DDT_VIEW), ddt.lotTraceability(db, id(req)))));

  // Fascicoli, regole per paese, scadenze
  r.get('/shipments', wrap((req: Req) => sh.listShipments(db, req.user, req.query)));
  r.get('/shipments/deadlines', wrap((req: Req) => sh.ddtDeadlines(db, req.user, req.query)));
  r.get('/shipments/rules', wrap((req: Req) => (requireAny(req.user, ddt.DDT_VIEW), sh.listRules(db))));
  r.post('/shipments/rules', wrap((req: Req) => ({ id: sh.saveRule(db, req.user, req.body) })));
  r.put('/shipments/rules/:id', wrap((req: Req) => ({ id: sh.saveRule(db, req.user, { ...req.body, id: id(req) }) })));
  r.post('/shipments/doc-types', wrap((req: Req) => ({ id: sh.saveDocType(db, req.user, req.body) })));
  r.put('/shipments/settings', wrap((req: Req) => sh.saveShipmentSettings(db, req.user, req.body)));
  r.get('/shipments/:id', wrap((req: Req) => sh.shipmentDetail(db, req.user, id(req))));
  r.post('/shipments', wrap((req: Req) => sh.createShipment(db, req.user, req.body)));
  r.patch('/shipments/:id', wrap((req: Req) => sh.updateShipment(db, req.user, id(req), req.body)));
  r.post('/shipments/:id/depart', wrap((req: Req) => sh.departShipment(db, req.user, id(req), req.body)));
  r.post('/shipments/:id/arrive', wrap((req: Req) => sh.arriveShipment(db, req.user, id(req), req.body)));
  r.post('/shipments/:id/dates', wrap((req: Req) => sh.correctShipmentDates(db, req.user, id(req), req.body)));
  r.post('/shipments/:id/cancel', wrap((req: Req) => sh.cancelShipment(db, req.user, id(req), req.body.reason)));
  r.post('/shipments/:id/ddts', wrap((req: Req) => sh.linkDdts(db, req.user, id(req), req.body.ddt_ids ?? [])));
  r.delete('/shipments/:id/ddts/:ddt', wrap((req: Req) => sh.unlinkDdt(db, req.user, id(req), id(req, 'ddt'))));
  r.post('/shipments/:id/docs', wrap((req: Req) => ({ id: sh.addManualDoc(db, req.user, id(req), req.body) })));
  r.post('/shipment-docs/:id/receive', wrap((req: Req) => sh.receiveDoc(db, req.user, id(req), req.body)));
  r.post('/shipment-docs/:id/not-needed', wrap((req: Req) => sh.notNeededDoc(db, req.user, id(req), req.body.reason)));
  r.post('/shipment-docs/:id/reset', wrap((req: Req) => sh.resetDoc(db, req.user, id(req), req.body.reason)));
}
