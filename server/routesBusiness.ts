// Endpoint di Clienti (specifiche-clienti.md), Commercialista (modifiche-commercialista.md) e delle aggiunte
// al Quaderno dopo l'incontro con l'agronomo (modifiche-quaderno-agronomo.md). Ogni servizio controlla i permessi.
// Va montato prima di routesFleetDdt: `/parties/unlinked` deve venire prima di `/parties/:id`.
import fs from 'node:fs';
import path from 'node:path';
import type { Router, Response } from 'express';
import { DB } from './db.js';
import { User } from './domain/permissions.js';
import * as parties from './services/parties.js';
import * as legends from './services/partyLegends.js';
import * as cust from './services/customers.js';
import * as phyto from './services/phyto.js';
import * as acc from './services/accountant.js';
import * as invoicing from './services/invoicing/index.js';
import { insert, run, one } from './db.js';
import { requireAdmin, fail } from './domain/permissions.js';
import { logChange } from './services/core.js';

type Req = { user: User; params: any; query: any; body: any };
type Wrap = (fn: (req: any, res: Response) => any) => any;

export function mountBusiness(r: Router, db: DB, wrap: Wrap, uploadsDir: string) {
  const id = (req: Req, k = 'id') => Number(req.params[k]);
  const send = (res: Response, ext: string, file: Buffer | string, name: string) => {
    res.setHeader('Content-Type', { csv: 'text/csv; charset=utf-8', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pdf: 'application/pdf', zip: 'application/zip' }[ext] ?? 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.${ext}"`);
    res.send(file);
  };

  // ---- Clienti (§3–§9)
  r.get('/customers', wrap((req: Req) => cust.listCustomers(db, req.user, req.query)));
  r.get('/customers/export.csv', wrap((req: Req, res: Response) => send(res, 'csv', cust.customersCsv(db, req.user, req.query), 'clienti')));
  r.get('/customers/export.xlsx', wrap(async (req: Req, res: Response) => send(res, 'xlsx', await cust.customersXlsx(db, req.user, req.query), 'clienti')));
  r.get('/parties/unlinked', wrap((req: Req) => cust.unlinked(db, req.user)));
  r.post('/parties/link', wrap((req: Req) => cust.linkDocument(db, req.user, req.body)));
  r.post('/parties/merge', wrap((req: Req) => cust.mergeParties(db, req.user, req.body)));
  r.get('/parties/:id/card', wrap((req: Req) => cust.customerCard(db, req.user, id(req))));
  r.get('/parties/:id/summary', wrap((req: Req) => (cust.customerCard(db, req.user, id(req)), cust.summary(db, id(req)))));
  r.get('/parties/:id/history', wrap((req: Req) => cust.history(db, req.user, id(req), req.query)));
  r.get('/parties/:id/merge', wrap((req: Req) => cust.mergePreview(db, req.user, id(req), Number(req.query.into))));
  r.put('/parties/:id/note', wrap((req: Req) => parties.saveNote(db, req.user, id(req), req.body)));
  r.post('/parties/:id/archive', wrap((req: Req) => parties.setArchived(db, req.user, id(req), req.body.archived !== false)));
  r.put('/parties/:id/legend', wrap((req: Req) => legends.setValue(db, req.user, id(req), Number(req.body.legend_id), req.body.item_id ? Number(req.body.item_id) : null)));
  r.post('/parties/legend-bulk', wrap((req: Req) => ({ n: legends.setValueMany(db, req.user, req.body.party_ids ?? [], Number(req.body.legend_id), req.body.item_id ? Number(req.body.item_id) : null) })));

  // ---- Legende (§6)
  r.get('/party-legends', wrap(() => legends.listLegends(db)));
  r.post('/party-legends', wrap((req: Req) => ({ id: legends.saveLegend(db, req.user, req.body) })));
  r.post('/party-legends/default', wrap((req: Req) => ({ id: legends.createPaymentsLegend(db, req.user) })));
  r.put('/party-legends/:id', wrap((req: Req) => ({ id: legends.saveLegend(db, req.user, { ...req.body, id: id(req) }) })));
  r.delete('/party-legends/:id', wrap((req: Req) => legends.deleteLegend(db, req.user, id(req))));
  r.post('/party-legend-items', wrap((req: Req) => legends.saveItem(db, req.user, req.body)));
  r.put('/party-legend-items/:id', wrap((req: Req) => legends.saveItem(db, req.user, { ...req.body, id: id(req) })));
  r.delete('/party-legend-items/:id', wrap((req: Req) => legends.deleteItem(db, req.user, id(req))));

  // ---- Quaderno: modifiche dopo l'incontro con l'agronomo
  // Le serre chiuse si vedono da tutti: è un dato di sicurezza per chi entra in serra (Home, telefono)
  r.get('/phyto/closed', wrap(() => phyto.closedAreas(db)));
  r.get('/phyto/closure-warnings', wrap((req: Req) => phyto.closureWarnings(db, String(req.query.location_ids ?? '').split(',').map(Number).filter(Boolean))));
  r.get('/phyto/products/:id/equivalents', wrap((req: Req) => phyto.equivalents(db, req.user, id(req), req.query.dose)));
  r.post('/phyto/draft-from-message', wrap((req: Req) => phyto.draftFromMessage(db, req.user, req.body)));
  r.put('/phyto/min-stock', wrap((req: Req) => phyto.setMinStock(db, req.user, req.body)));
  r.get('/phyto/below-min', wrap(() => phyto.belowMinStock(db)));
  r.post('/phyto/derogations', wrap((req: Req) => ({ id: phyto.saveDerogation(db, req.user, req.body) })));
  r.put('/phyto/derogations/:id', wrap((req: Req) => ({ id: phyto.saveDerogation(db, req.user, { ...req.body, id: id(req) }) })));
  r.get('/phyto/adversity-groups', wrap((req: Req) => phyto.adversityGroups(db, req.query.archived === '1')));
  // §5.4: l'elenco dei gruppi lo modifica l'amministratore
  r.post('/phyto/adversity-groups', wrap((req: Req) => {
    requireAdmin(req.user);
    const name = String(req.body.name ?? '').trim();
    if (!name) fail('Scrivi il nome del gruppo');
    if (one(db, 'SELECT 1 FROM adversity_groups WHERE lower(name) = lower(?)', name)) fail('Il gruppo c\'è già');
    return { id: insert(db, 'adversity_groups', { name, sort: (one(db, 'SELECT max(sort) m FROM adversity_groups').m ?? 0) + 1 }) };
  }));
  r.put('/phyto/adversity-groups/:id', wrap((req: Req) => {
    requireAdmin(req.user);
    const g = one(db, 'SELECT * FROM adversity_groups WHERE id = ?', id(req)) ?? fail('Gruppo non trovato', 404);
    // Il nome è scritto nei trattamenti: non si rinomina, si archivia e se ne crea un altro
    const archived = req.body.archived ? 1 : 0;
    run(db, 'UPDATE adversity_groups SET archived = ? WHERE id = ?', archived, g.id);
    logChange(db, req.user, 'adversity_groups', g.id, 'archived', g.archived, archived);
    return { id: g.id };
  }));

  // ---- Commercialista (modifiche-commercialista.md)
  r.get('/accountant', wrap((req: Req) => acc.overview(db, req.user, req.query)));
  r.get('/accountant/zip', wrap(async (req: Req, res: Response) => {
    const z = await acc.accountantZip(db, req.user, req.query, uploadsDir);
    send(res, 'zip', z.file, z.name);
  }));
  r.post('/accountant/expenses/:id/registered', wrap((req: Req) => acc.setAccounting(db, req.user, id(req), req.body.registered !== false)));
  r.get('/accountant/regime', wrap(() => ({ regime: acc.readRegime(db), options: acc.ACCOUNTING_REGIMES })));
  r.put('/accountant/regime', wrap((req: Req) => acc.saveRegime(db, req.user, req.body)));
  r.post('/sales-docs/invoice-file', wrap((req: Req) => {
    // Il testo dell'XML si legge dal file caricato: il nome viene da /files, sempre dentro uploads
    const url = String(req.body.url ?? '');
    const xml = /\.xml$/i.test(url) ? readUpload(uploadsDir, url) : null;
    return acc.attachSaleInvoice(db, req.user, { ...req.body, xml });
  }));
  r.get('/ddts/:id/cmr', wrap((req: Req) => acc.cmrData(db, req.user, id(req), req.query.number)));
  r.get('/ddts/:id/cmr.pdf', wrap(async (req: Req, res: Response) => {
    const c = await acc.cmrPdf(db, req.user, id(req), req.query.number);
    send(res, 'pdf', c.file, c.name);
  }));
  r.put('/fleet/expenses/:id/links', wrap((req: Req) => acc.linkExpenseDoc(db, req.user, id(req), req.body)));
  r.get('/fleet/expenses/:id/link-candidates', wrap((req: Req) => acc.purchaseCandidates(db, req.user, id(req))));
  r.put('/fleet/expenses/:id/category', wrap((req: Req) => acc.setExpenseCategory(db, req.user, id(req), req.body.category_id ?? null)));
  r.get('/accountant/vat-cases', wrap(() => acc.vatCases(db)));
  r.put('/accountant/vat-cases/:code', wrap((req: Req) => acc.saveVatCase(db, req.user, { ...req.body, code: String(req.params.code) })));
  // Fatturazione (fase 2): solo interfaccia e adattatore di prova finché il programma non è scelto
  r.get('/invoicing', wrap((req: Req) => invoicing.status(db, req.user)));
  r.post('/invoicing/connect', wrap((req: Req) => invoicing.connect(db, req.user, req.body)));
  r.post('/invoicing/drafts', wrap((req: Req) => invoicing.createDraft(db, req.user, req.body)));
}

function readUpload(dir: string, url: string) {
  if (!/^\/uploads\/[\w.-]+$/.test(url)) return null;
  const f = path.join(dir, path.basename(url));
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
}
