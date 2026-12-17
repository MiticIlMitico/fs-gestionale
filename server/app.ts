import express, { Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DB, all, one } from './db.js';
import { AppError, User, PERMISSIONS, requireAdmin, requirePerm, can } from './domain/permissions.js';
import * as auth from './services/auth.js';
import * as ops from './services/ops.js';
import * as master from './services/master.js';
import * as q from './services/queries.js';
import * as sales from './services/sales.js';
import * as mat from './services/materials.js';
import * as ind from './services/indirect.js';
import * as phyto from './services/phyto.js';
import * as catalog from './services/phytoCatalog.js';
import * as register from './services/phytoRegister.js';
import * as label from './services/phytoLabel.js';
import * as events from './services/fieldEvents.js';
import * as phytoMaster from './services/phytoMaster.js';
import { suggestEppo } from './domain/phytoRegister.js';
import { SCRAP_REASONS } from './services/ops.js';
import { mountFleetDdt } from './routesFleetDdt.js';
import { mountBusiness } from './routesBusiness.js';

type Req = Request & { user: User; token: string };
type H = (req: Req, res: Response) => any;

export function createApp(db: DB, opts: { uploadsDir: string; staticDir?: string }) {
  const app = express();
  app.use(express.json({ limit: '15mb' }));
  fs.mkdirSync(opts.uploadsDir, { recursive: true });
  app.use('/uploads', express.static(opts.uploadsDir, { maxAge: '7d' }));

  const wrap = (fn: H, pub = false) => async (req: Request, res: Response, next: NextFunction) => {
    try {
      const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
      const user = auth.userFromToken(db, token);
      if (!pub && !user) throw new AppError(401, 'Sessione scaduta: accedi di nuovo');
      (req as Req).user = user!;
      (req as Req).token = token;
      const out = await fn(req as Req, res);
      if (!res.headersSent) res.json(out ?? { ok: true });
    } catch (e) {
      next(e);
    }
  };
  const r = express.Router();
  const id = (req: Req, k = 'id') => Number(req.params[k]);

  // ---- Accesso
  r.post('/login', wrap((req) => auth.login(db, req.body.username, req.body.password), true));
  r.post('/logout', wrap((req) => (auth.logout(db, req.token), { ok: true })));
  r.get('/me', wrap((req) => req.user));

  // ---- Dati di base per l'interfaccia
  r.get('/meta', wrap(() => ({
    permissions: PERMISSIONS,
    scrap_reasons: SCRAP_REASONS,
    indirect_voci: ind.INDIRECT_VOCI,
    sites: all(db, 'SELECT * FROM sites ORDER BY code'),
    locations: all(db, 'SELECT * FROM locations ORDER BY site_code, code'),
    warehouses: mat.listWarehouses(db),
    pots: mat.listPotMaterials(db),
    settings: { indirect_method: ind.getSetting(db, 'indirect_method', 'pezzi_giorno') },
    customers: all(db, "SELECT DISTINCT customer FROM (SELECT customer FROM reservations UNION SELECT customer FROM sales_docs) WHERE customer IS NOT NULL ORDER BY customer").map((x) => x.customer),
    suppliers: all(db, "SELECT DISTINCT supplier FROM (SELECT supplier FROM lots UNION SELECT supplier FROM material_purchases) WHERE supplier IS NOT NULL ORDER BY supplier").map((x) => x.supplier),
  })));
  r.get('/dashboard', wrap((req) => q.dashboard(db, req.user)));

  // ---- Posizioni
  r.get('/locations/tree', wrap((req) => master.locationTree(db, { includeArchived: req.query.archived === '1' })));
  r.post('/sites', wrap((req) => master.createSite(db, req.user, req.body)));
  r.patch('/sites/:code', wrap((req) => master.updateSite(db, req.user, String(req.params.code), req.body)));
  r.post('/locations', wrap((req) => ({ id: master.createLocation(db, req.user, req.body) })));
  r.patch('/locations/:id', wrap((req) => master.updateLocation(db, req.user, id(req), req.body)));

  // ---- Varietà e articoli
  r.get('/varieties', wrap(() => master.listVarieties(db)));
  r.get('/varieties/suggest', wrap((req) => master.suggestCode(db, String(req.query.botanical ?? ''))));
  r.post('/varieties', wrap((req) => ({ code: master.saveVariety(db, req.user, req.body, true) })));
  r.put('/varieties/:code', wrap((req) => ({ code: master.saveVariety(db, req.user, { ...req.body, code: req.params.code }, false) })));
  r.get('/articles', wrap(() => master.listArticles(db)));
  r.get('/articles/preview', wrap((req) => master.previewArticle(db, req.query as any)));
  r.get('/articles/:code', wrap((req) => master.getArticle(db, String(req.params.code))));
  r.post('/articles', wrap((req) => ({ code: master.saveArticle(db, req.user, req.body) })));
  r.put('/articles/:code', wrap((req) => ({ code: master.saveArticle(db, req.user, req.body, String(req.params.code)) })));

  // ---- Lotti: letture
  r.get('/lots', wrap((req) => q.listLots(db, req.user, req.query as any)));
  r.get('/lots/folder', wrap((req) => q.lotsInFolder(db, req.user, { site: req.query.site as string, location_id: Number(req.query.location_id) || undefined, showClosed: req.query.closed === '1' })));
  r.get('/lots/search', wrap((req) => q.searchLots(db, String(req.query.q ?? ''))));
  r.get('/lots/pot-check', wrap((req) => q.incoherentPotLots(db, req.user))); // solo amministratore (R27)
  r.get('/lots/code-preview', wrap((req) => q.codePreview(db, req.query as any)));
  r.get('/lots/by-code/:code', wrap((req) => {
    const l = one(db, 'SELECT id FROM lots WHERE code = ?', String(req.params.code).toUpperCase());
    if (!l) throw new AppError(404, 'Lotto non trovato');
    return l;
  }));
  r.get('/lots/:id', wrap((req) => q.lotDetail(db, req.user, id(req))));
  r.get('/lots/:id/tree', wrap((req) => q.lotTree(db, id(req))));

  // ---- Lotti: operazioni (ogni servizio verifica il permesso: R26)
  r.post('/ops/receive', wrap((req) => ops.receivePurchase(db, req.user, req.body)));
  r.post('/ops/cutting', wrap((req) => ops.newCuttingLot(db, req.user, req.body)));
  r.post('/ops/move', wrap((req) => ops.moveLots(db, req.user, req.body)));
  r.post('/ops/unload', wrap((req) => ops.unload(db, req.user, req.body)));
  r.post('/ops/adjust', wrap((req) => ops.inventoryAdjust(db, req.user, req.body)));
  r.post('/ops/inventory', wrap((req) => {
    requirePerm(req.user, 'rettifiche');
    const rows: any[] = req.body.counts ?? [];
    return rows.map((c) => {
      try {
        return { ok: true, ...ops.inventoryAdjust(db, req.user, { ...c, date: c.date ?? req.body.date }) };
      } catch (e: any) {
        return { ok: false, error: e.message, lot_id: c.lot_id };
      }
    });
  }));
  r.post('/ops/repot', wrap((req) => ops.repot(db, req.user, req.body)));
  r.post('/ops/merge', wrap((req) => ops.mergeLots(db, req.user, req.body)));
  r.post('/ops/transfer', wrap((req) => ops.transferLot(db, req.user, req.body)));
  r.post('/ops/:id/reverse', wrap((req) => ops.reverseOp(db, req.user, id(req), req.body.reason)));
  r.get('/ops', wrap((req) => q.operationsLog(db, req.user, req.query as any)));
  r.post('/lots/:id/block', wrap((req) => ops.blockLot(db, req.user, id(req), req.body.reason)));
  r.post('/lots/:id/unblock', wrap((req) => ops.unblockLot(db, req.user, id(req), req.body.reason)));
  r.post('/lots/:id/pot', wrap((req) => ops.correctLotPot(db, req.user, id(req), req.body))); // solo amministratore (R27)
  r.post('/lots/:id/notes', wrap((req) => ops.addNote(db, req.user, id(req), req.body.text, req.body.photo)));
  r.post('/lots/:id/reservations', wrap((req) => ({ id: ops.addReservation(db, req.user, id(req), req.body) })));
  r.patch('/reservations/:id', wrap((req) => ops.setReservationStatus(db, req.user, id(req), req.body.status)));
  r.post('/lots/:id/forecasts', wrap((req) => ({ id: ops.addForecast(db, req.user, id(req), req.body) })));
  r.delete('/forecasts/:id', wrap((req) => ops.archiveForecast(db, req.user, id(req))));

  // ---- Vendite (§5.6)
  r.get('/sales/available', wrap((req) => sales.availableLots(db, String(req.query.article ?? ''))));
  r.get('/sales/docs', wrap((req) => (requirePerm(req.user, 'vendite'), sales.listSales(db))));
  r.post('/sales/docs', wrap((req) => sales.issueSale(db, req.user, req.body)));
  r.post('/sales/docs/:id/cancel', wrap((req) => sales.cancelSale(db, req.user, id(req), req.body.reason)));
  // ---- Documenti di vendita (Fase 4 §6.2): elenco, export CSV, collegamento DDT → fattura differita
  r.get('/sales/register', wrap((req) => sales.listDocuments(db, req.user, req.query as any)));
  r.get('/sales/register.csv', wrap((req, res) => {
    const csv = sales.documentsCsv(db, req.user, req.query as any);
    const q = req.query as Record<string, string>;
    const name = `documenti-vendita${q.from ? '_dal_' + q.from : ''}${q.to ? '_al_' + q.to : ''}.csv`.replace(/[^\w.-]/g, '');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(csv);
  }));
  r.post('/sales/register/link', wrap((req) => sales.linkInvoice(db, req.user, req.body)));
  r.post('/sales/docs/:id/unlink', wrap((req) => sales.unlinkInvoice(db, req.user, id(req), req.body.reason)));

  // ---- Materiali (§5.5)
  r.get('/materials/warehouses', wrap(() => mat.listWarehouses(db)));
  r.post('/materials/warehouses', wrap((req) => mat.createWarehouse(db, req.user, req.body)));
  r.get('/materials', wrap((req) => mat.listMaterials(db, req.query.warehouse as string)));
  r.get('/materials/:id', wrap((req) => mat.materialDetail(db, id(req))));
  r.post('/materials', wrap((req) => ({ id: mat.saveMaterial(db, req.user, req.body) })));
  r.put('/materials/:id', wrap((req) => ({ id: mat.saveMaterial(db, req.user, { ...req.body, id: id(req) }) })));
  r.post('/materials/:id/adjust', wrap((req) => mat.adjustMaterial(db, req.user, id(req), req.body)));
  r.post('/material-purchases', wrap((req) => ({ id: mat.addPurchase(db, req.user, req.body) })));
  r.post('/material-purchases/:id/distribute', wrap((req) => mat.distributePurchase(db, req.user, id(req), req.body)));

  // ---- Quaderno di campagna (Fase 4 §6.1): ogni servizio verifica il permesso «fitosanitario»
  r.get('/phyto/lots', wrap((req) => phyto.treatableLots(db, req.user)));
  r.get('/phyto/products', wrap((req) => phyto.listProducts(db, req.user)));
  r.get('/phyto/recipes', wrap((req) => phyto.listRecipes(db, req.user)));
  r.post('/phyto/recipes', wrap((req) => ({ id: phyto.saveRecipe(db, req.user, req.body) })));
  r.put('/phyto/recipes/:id', wrap((req) => ({ id: phyto.saveRecipe(db, req.user, { ...req.body, id: id(req) }) })));
  r.get('/phyto/treatments', wrap((req) => phyto.listTreatments(db, req.user, req.query as any)));
  r.post('/phyto/check', wrap((req) => phyto.previewTreatment(db, req.user, req.body)));
  r.get('/phyto/products/:id/label', wrap((req) => (requirePerm(req.user, 'fitosanitario'), label.labelUses(db, id(req)))));
  r.post('/phyto/products/:id/label', wrap((req) => ({ id: label.saveLabelUse(db, req.user, { ...req.body, material_id: id(req) }) })));
  r.get('/phyto/events', wrap((req) => events.listEvents(db, req.user, req.query as any)));
  r.post('/phyto/events', wrap((req) => events.registerEvent(db, req.user, req.body)));
  r.post('/phyto/events/:id/reverse', wrap((req) => events.reverseEvent(db, req.user, id(req), req.body.reason)));
  r.post('/phyto/treatments', wrap((req) => phyto.registerTreatment(db, req.user, req.body)));
  r.post('/phyto/treatments/:id/reverse', wrap((req) => phyto.reverseTreatment(db, req.user, id(req), req.body.reason)));
  r.patch('/phyto/treatments/:id', wrap((req) => phyto.completeTreatment(db, req.user, id(req), req.body)));
  r.get('/phyto/treatments/:id/changes', wrap((req) => (requirePerm(req.user, 'fitosanitario'), phyto.treatmentChanges(db, id(req)))));
  // Anagrafica del registro: azienda, operatori, codici EPPO proposti
  r.get('/phyto/company', wrap((req) => (requirePerm(req.user, 'fitosanitario'), phytoMaster.readCompany(db))));
  r.put('/phyto/company', wrap((req) => phytoMaster.saveCompany(db, req.user, req.body)));
  r.get('/phyto/operators', wrap((req) => (requirePerm(req.user, 'fitosanitario'), phytoMaster.listOperators(db))));
  r.post('/phyto/operators', wrap((req) => ({ id: phytoMaster.saveOperator(db, req.user, { ...req.body, id: null }) })));
  r.put('/phyto/operators/:id', wrap((req) => ({ id: phytoMaster.saveOperator(db, req.user, { ...req.body, id: id(req) }) })));
  r.get('/phyto/eppo', wrap((req) => (requirePerm(req.user, 'fitosanitario'), all(db, 'SELECT code, botanical_name, eppo_code FROM varieties ORDER BY botanical_name').map((v) => ({ ...v, suggested: suggestEppo(v.botanical_name) })))));
  r.put('/phyto/eppo', wrap((req) => master.saveEppoCodes(db, req.user, req.body.codes ?? {})));
  // Registro dei trattamenti in Excel, PDF, CSV e JSON
  for (const [ext, type, make] of [
    ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', register.registerXlsx],
    ['pdf', 'application/pdf', register.registerPdf],
    ['csv', 'text/csv; charset=utf-8', register.registerCsv],
    ['json', 'application/json; charset=utf-8', register.registerJson],
  ] as const)
    r.get(`/phyto/register.${ext}`, wrap(async (req, res) => {
      const { file, name } = await make(db, req.user, req.query as any);
      res.setHeader('Content-Type', type);
      res.setHeader('Content-Disposition', `attachment; filename="${name}.${ext}"`);
      res.send(file);
    }));
  // Catalogo dei prodotti ammessi (elenco del Ministero della Salute)
  r.get('/phyto/catalog', wrap((req) => catalog.searchCatalog(db, req.user, req.query as any)));
  r.put('/phyto/catalog/:reg', wrap((req) => catalog.editCatalogEntry(db, req.user, String(req.params.reg), req.body)));
  r.post('/phyto/catalog/refresh', wrap((req) => catalog.refreshCatalog(db, req.user)));
  r.post('/phyto/catalog/import', wrap((req) => catalog.importCatalogFile(db, req.user, req.body)));
  r.get('/phyto/plans', wrap((req) => phyto.listPlans(db, req.user, req.query as any)));
  r.post('/phyto/plans', wrap((req) => ({ id: phyto.savePlan(db, req.user, req.body) })));
  r.post('/phyto/plans/:id/cancel', wrap((req) => phyto.cancelPlan(db, req.user, id(req))));
  r.get('/phyto/plans/:id/prefill', wrap((req) => phyto.planPrefill(db, req.user, id(req))));
  // Scheda lotto: sola lettura per chi vede il lotto
  r.get('/lots/:id/events', wrap((req) => events.lotEvents(db, id(req))));
  r.get('/lots/:id/treatments', wrap((req) => phyto.lotTreatments(db, id(req))));

  // ---- Costi (§5.4)
  r.get('/costs/overview', wrap((req) => (requirePerm(req.user, 'vedi_costi'), ind.costsOverview(db, Number(req.query.year) || undefined))));
  r.post('/costs/indirect', wrap((req) => ({ id: ind.addIndirectCost(db, req.user, req.body) })));
  r.post('/costs/indirect/:id/settle', wrap((req) => ({ id: ind.settleIndirectCost(db, req.user, id(req), req.body) })));
  r.post('/costs/indirect/:id/reverse', wrap((req) => ({ id: ind.reverseIndirectCost(db, req.user, id(req), req.body.reason) })));
  r.get('/costs/preview', wrap((req) => (requirePerm(req.user, 'vedi_costi'), ind.previewAllocation(db, String(req.query.site), String(req.query.from), req.query.to ? String(req.query.to) : undefined))));
  r.post('/costs/allocate', wrap((req) => ind.runAllocation(db, req.user, req.body.site_code, req.body.from ?? req.body.quarter, req.body.to)));
  r.put('/settings', wrap((req) => {
    requireAdmin(req.user);
    if (req.body.indirect_method) ind.setMethod(db, req.user, req.body.indirect_method);
  }));

  // ---- Utenti
  r.get('/users', wrap((req) => auth.listUsers(db, req.user)));
  r.post('/users', wrap((req) => ({ id: auth.saveUser(db, req.user, req.body) })));
  r.put('/users/:id', wrap((req) => ({ id: auth.saveUser(db, req.user, { ...req.body, id: id(req) }) })));
  r.post('/profiles', wrap((req) => ({ id: auth.saveProfile(db, req.user, req.body) })));
  r.put('/profiles/:id', wrap((req) => ({ id: auth.saveProfile(db, req.user, { ...req.body, id: id(req) }) })));
  r.post('/profiles/:id/archive', wrap((req) => auth.setProfileArchived(db, req.user, id(req), req.body.archived !== false))); // UTE-2, solo amministratore

  // ---- Foto (da computer o telefono)
  r.post('/upload', wrap((req) => {
    const m = /^data:(image\/(png|jpe?g|webp|heic));base64,(.+)$/.exec(req.body.data_url ?? '');
    if (!m) throw new AppError(400, 'Formato immagine non supportato (PNG, JPG, WEBP)');
    const buf = Buffer.from(m[3], 'base64');
    if (buf.length > 10 * 1024 * 1024) throw new AppError(400, 'Immagine troppo grande (max 10 MB)');
    const name = `${crypto.randomUUID()}.${m[2] === 'jpeg' ? 'jpg' : m[2]}`;
    fs.writeFileSync(path.join(opts.uploadsDir, name), buf);
    return { url: `/uploads/${name}` };
  }));

  mountBusiness(r, db, wrap, opts.uploadsDir);
  mountFleetDdt(r, db, wrap, opts.uploadsDir);

  app.use('/api', r);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Endpoint inesistente' }));

  if (opts.staticDir && fs.existsSync(opts.staticDir)) {
    app.use(express.static(opts.staticDir));
    app.get(/^\/(?!api|uploads).*/, (_req, res) => res.sendFile(path.join(opts.staticDir!, 'index.html')));
  }

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err instanceof AppError ? err.status : 400;
    if (!(err instanceof AppError)) console.error(err);
    res.status(status).json({ error: err.message ?? 'Errore' });
  });
  return app;
}

export { can };
