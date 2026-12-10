// Documenti di vendita (Fase 4 §6.2): elenco e filtri, export CSV, collegamento DDT → fattura differita, permessi, migrazione
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AddressInfo } from 'node:net';
import { openDb, DB, one, all, insert } from '../db.js';
import { seedBase, seedDemo } from '../seed.js';
import { loadUser, hashPassword, login } from '../services/auth.js';
import * as ops from '../services/ops.js';
import { saveVariety, saveArticle } from '../services/master.js';
import { issueSale, cancelSale, listDocuments, documentsCsv, linkInvoice, unlinkInvoice } from '../services/sales.js';
import { stockOf, costOf, nowIso } from '../services/core.js';
import { invoiceLinkProblem, docLabel } from '../domain/sales.js';
import { toCsv, csvNumber, csvDate } from '../domain/csv.js';
import { createApp } from '../app.js';
import { User, Permission } from '../domain/permissions.js';

let db: DB;
let admin: User;
let lotId: number;
const loc = (site: string, code: string) => one(db, 'SELECT id FROM locations WHERE site_code = ? AND code = ? AND parent_id IS NULL', site, code).id as number;

function userWith(perms: Permission[], name: string) {
  const pid = insert(db, 'profiles', { name: `P-${name}`, is_admin: 0 });
  perms.forEach((p) => insert(db, 'profile_permissions', { profile_id: pid, perm: p }));
  const uid = insert(db, 'users', { username: name, full_name: name, password_hash: hashPassword('xxxxxx'), profile_id: pid, active: 1, created_at: nowIso() });
  return loadUser(db, uid)!;
}
const sell = (doc_type: 'DDT' | 'Fattura', number: string, date: string, customer: string, qty: number) =>
  issueSale(db, admin, { doc_type, number, date, customer, lines: [{ article_code: 'V09-FICBEN', qty, allocations: [{ lot_id: lotId, location_id: loc('IT-001', 'S3'), qty }] }] }).doc_id;

beforeEach(() => {
  db = openDb(':memory:');
  seedBase(db);
  admin = loadUser(db, 1)!;
  saveVariety(db, admin, { code: 'FICBEN', botanical_name: 'Ficus benjamina', name_it: 'Ficus benjamina', family: 'Verdi' }, true);
  saveArticle(db, admin, { variety_code: 'FICBEN', container: 'V', diameter: 9 });
  lotId = ops.receivePurchase(db, admin, {
    date: '2026-06-01', site_code: 'IT-001', supplier: 'F', document: 'DDT 1',
    rows: [{ article_code: 'V09-FICBEN', qty: 2000, unit_price: 1, allocations: [{ location_id: loc('IT-001', 'S3'), qty: 2000 }] }],
  }).lots[0].id;
});

describe('Elenco e filtri', () => {
  it('mostra tipo, numero, data, cliente, righe, pezzi e stato; filtra per periodo, cliente, tipo e DDT da fatturare', () => {
    const a = sell('DDT', '10', '2026-07-03', 'Garden Center Verde', 100);
    sell('DDT', '11', '2026-07-20', 'Flora Export GmbH', 50);
    sell('Fattura', 'FT 5', '2026-08-02', 'Garden Center Verde', 30);
    const d = sell('DDT', '12', '2026-08-10', 'Garden Center Verde', 20);
    cancelSale(db, admin, d, 'sbagliato');
    // un documento con due righe dello stesso articolo
    issueSale(db, admin, {
      doc_type: 'DDT', number: '13', date: '2026-08-20', customer: 'Flora Export GmbH',
      lines: [5, 7].map((q) => ({ article_code: 'V09-FICBEN', qty: q, allocations: [{ lot_id: lotId, location_id: loc('IT-001', 'S3'), qty: q }] })),
    });

    const allDocs = listDocuments(db, admin);
    expect(allDocs.map((x) => x.number)).toEqual(['13', '12', 'FT 5', '11', '10']); // dal più recente
    expect(allDocs.find((x) => x.id === a)).toMatchObject({ doc_type: 'DDT', label: 'DDT 10', date: '2026-07-03', customer: 'Garden Center Verde', lines: 1, pieces: 100, status: 'emesso', invoice_ref: null });
    expect(allDocs.find((x) => x.number === '13')).toMatchObject({ lines: 2, pieces: 12 });
    expect(allDocs.find((x) => x.id === d)).toMatchObject({ status: 'annullato' });
    expect(allDocs.find((x) => x.id === d)!.cancelled_on).toBeTruthy();

    expect(listDocuments(db, admin, { from: '2026-07-01', to: '2026-07-31' }).map((x) => x.number)).toEqual(['11', '10']);
    expect(listDocuments(db, admin, { customer: 'garden' }).map((x) => x.number)).toEqual(['12', 'FT 5', '10']); // parte del nome, maiuscole indifferenti
    expect(listDocuments(db, admin, { type: 'Fattura' }).map((x) => x.number)).toEqual(['FT 5']);
    expect(listDocuments(db, admin, { type: 'DDT', customer: 'Garden Center Verde', from: '2026-08-01' }).map((x) => x.number)).toEqual(['12']);
    // da fatturare: DDT emessi non collegati (non le fatture, non gli annullati)
    expect(listDocuments(db, admin, { invoice: 'da_fatturare' }).map((x) => x.number)).toEqual(['13', '11', '10']);
    expect(() => listDocuments(db, admin, { type: 'Preventivo' })).toThrow(/Tipo di documento non valido/);
    expect(() => listDocuments(db, admin, { from: '31/12/2026' })).toThrow(/non valida/);
  });
});

describe('Export CSV', () => {
  it('formato per Excel in italiano: BOM, «;», CRLF, decimali con la virgola, testi protetti', () => {
    expect(csvNumber(1200)).toBe('1200');
    expect(csvNumber(0.375)).toBe('0,375');
    expect(csvDate('2026-09-30')).toBe('30/09/2026');
    const out = toCsv(['A', 'B'], [['Rossi; Bianchi', 'dice "ciao"'], ['=SOMMA(A1)', 2.5], [null, undefined]]);
    expect(out.startsWith('﻿A;B\r\n')).toBe(true);
    expect(out).toContain('"Rossi; Bianchi";"dice ""ciao"""\r\n');
    expect(out).toContain("'=SOMMA(A1);2,5\r\n"); // non diventa una formula
    expect(out.endsWith(';\r\n')).toBe(true);
  });
  it('intestazioni e contenuto seguono i filtri dell\'elenco', () => {
    const a = sell('DDT', 'DDT 10', '2026-07-03', 'Garden Center Verde', 1500);
    sell('DDT', 'DDT 11', '2026-09-03', 'Flora Export GmbH', 50);
    linkInvoice(db, admin, { doc_ids: [a], invoice_ref: 'FT 2026/9', invoice_date: '2026-07-31' });
    const csv = documentsCsv(db, admin, { from: '2026-07-01', to: '2026-07-31' });
    const lines = csv.replace('﻿', '').trim().split('\r\n');
    expect(lines[0]).toBe('Tipo;Numero;Data;Cliente;Righe;Pezzi;Stato;Fattura differita;Data fattura');
    expect(lines.slice(1)).toEqual(['DDT;DDT 10;03/07/2026;Garden Center Verde;1;1500;emesso;FT 2026/9;31/07/2026']);
    expect(documentsCsv(db, admin, { customer: 'nessuno' }).replace('﻿', '').trim().split('\r\n')).toHaveLength(1); // solo intestazione
  });
});

describe('Collegamento DDT → fattura differita', () => {
  it('raggruppa più DDT dello stesso cliente; righe, giacenze e costi non cambiano; si scollega con il motivo', () => {
    const a = sell('DDT', '20', '2026-09-05', 'Garden Center Verde', 100);
    const b = sell('DDT', '21', '2026-09-19', 'garden center verde ', 60); // stesso cliente scritto in modo diverso
    const before = { stock: stockOf(db, lotId), cost: costOf(db, lotId), moves: all(db, 'SELECT * FROM movements'), lines: all(db, 'SELECT * FROM sales_lines') };
    expect(linkInvoice(db, admin, { doc_ids: [a, b], invoice_ref: ' FT 2026/118 ', invoice_date: '2026-09-30' })).toMatchObject({ linked: 2, invoice_ref: 'FT 2026/118' });
    expect(listDocuments(db, admin, { invoice: 'collegati' }).map((x) => [x.number, x.invoice_ref, x.invoice_date])).toEqual([['21', 'FT 2026/118', '2026-09-30'], ['20', 'FT 2026/118', '2026-09-30']]);
    expect({ stock: stockOf(db, lotId), cost: costOf(db, lotId), moves: all(db, 'SELECT * FROM movements'), lines: all(db, 'SELECT * FROM sales_lines') }).toEqual(before);
    // un altro DDT dello stesso cliente si aggiunge alla stessa fattura (stessa data)
    const c = sell('DDT', '22', '2026-09-25', 'Garden Center Verde', 10);
    expect(() => linkInvoice(db, admin, { doc_ids: [c], invoice_ref: 'FT 2026/118', invoice_date: '2026-09-29' })).toThrow(/già con data 30\/09\/2026/);
    linkInvoice(db, admin, { doc_ids: [c], invoice_ref: 'ft 2026/118', invoice_date: '2026-09-30' });
    // ogni collegamento è nella storia del documento
    const docA = listDocuments(db, admin).find((x) => x.id === a)!;
    expect(docA.invoice_history).toHaveLength(1);
    expect(docA.invoice_history[0]).toMatchObject({ before: null, after: 'FT 2026/118 del 30/09/2026' });
    // un DDT collegato non si annulla finché non lo si scollega
    expect(() => cancelSale(db, admin, a, 'reso')).toThrow(/scollegalo prima di annullarlo/);
    expect(() => unlinkInvoice(db, admin, a, ' ')).toThrow(/motivo/);
    unlinkInvoice(db, admin, a, 'Numero di fattura sbagliato');
    const after = listDocuments(db, admin).find((x) => x.id === a)!;
    expect(after.invoice_ref).toBeNull();
    expect(after.invoice_history.map((h: any) => [h.before, h.after, h.note])).toEqual([
      [null, 'FT 2026/118 del 30/09/2026', 'Collegato alla fattura FT 2026/118'],
      ['FT 2026/118 del 30/09/2026', null, 'Numero di fattura sbagliato'],
    ]);
    expect(() => unlinkInvoice(db, admin, a, 'ancora')).toThrow(/non è collegato/);
    cancelSale(db, admin, a, 'reso');
    // lo stesso numero di fattura in un altro anno è un'altra fattura
    const d = sell('DDT', '1', '2027-01-10', 'Flora Export GmbH', 5);
    expect(linkInvoice(db, admin, { doc_ids: [d], invoice_ref: 'FT 2026/118', invoice_date: '2027-01-31' }).linked).toBe(1);
  });
  it('rifiuta DDT annullati, fatture, clienti diversi, DDT già collegati e fatture con data precedente al DDT', () => {
    const a = sell('DDT', '30', '2026-09-05', 'Garden Center Verde', 10);
    const b = sell('DDT', '31', '2026-09-06', 'Flora Export GmbH', 10);
    const ann = sell('DDT', '32', '2026-09-07', 'Garden Center Verde', 10);
    cancelSale(db, admin, ann, 'errore');
    const ft = sell('Fattura', 'FT 7', '2026-09-08', 'Garden Center Verde', 10);
    const link = (ids: number[], ref = 'FT 50', date = '2026-09-30') => () => linkInvoice(db, admin, { doc_ids: ids, invoice_ref: ref, invoice_date: date });
    expect(link([ann])).toThrow(/DDT 32 è annullato/);
    expect(link([a, ft])).toThrow(/FT 7 è già una fattura/);
    expect(link([a, b])).toThrow(/clienti diversi/);
    expect(link([a], 'FT 50', '2026-09-01')).toThrow(/data precedente al DDT 30/);
    expect(link([a], '  ')).toThrow(/numero della fattura/);
    expect(link([])).toThrow(/almeno un DDT/);
    expect(link([a], 'FT 50', '30/09/2026')).toThrow(/Data della fattura non valida/);
    expect(link([9999])).toThrow(/non trovato/);
    // nessun collegamento parziale: tutto o niente
    expect(listDocuments(db, admin, { invoice: 'collegati' })).toHaveLength(0);
    link([a])();
    expect(link([a], 'FT 51')).toThrow(/già collegato alla fattura FT 50/);
    expect(link([b], 'FT 50')).toThrow(/già collegata a DDT di Garden Center Verde/);
    expect(all(db, "SELECT * FROM change_log WHERE table_name = 'sales_docs'")).toHaveLength(1);
  });
  it('regola pura: messaggio chiaro senza database', () => {
    const ddt = { id: 1, doc_type: 'DDT', number: '5', date: '2026-03-02', customer: 'A', status: 'emesso', invoice_ref: null, invoice_date: null };
    expect(invoiceLinkProblem([ddt], { ref: 'F1', date: '2026-03-31' })).toBeNull();
    expect(invoiceLinkProblem([{ ...ddt, status: 'annullato' }], { ref: 'F1', date: '2026-03-31' })).toMatch(/annullato/);
    expect(docLabel({ doc_type: 'DDT', number: 'ddt 9' })).toBe('ddt 9');
    expect(docLabel({ doc_type: 'Fattura', number: '2026/3' })).toBe('Fattura 2026/3');
  });
});

describe('Permessi', () => {
  it('servono le vendite per vedere, esportare, collegare e scollegare (anche via API)', async () => {
    const a = sell('DDT', '40', '2026-09-05', 'Garden Center Verde', 10);
    const vend = userWith(['vendite'], 'giulia');
    const other = userWith(['vedi_costi', 'costi_indiretti', 'materiali', 'prenotazioni'], 'sara');
    const forbidden = (fn: () => any) => { try { fn(); return 0; } catch (e: any) { return e.status; } };
    expect(forbidden(() => listDocuments(db, other))).toBe(403);
    expect(forbidden(() => documentsCsv(db, other))).toBe(403);
    expect(forbidden(() => linkInvoice(db, other, { doc_ids: [a], invoice_ref: 'F', invoice_date: '2026-09-30' }))).toBe(403);
    expect(listDocuments(db, vend)).toHaveLength(1);
    linkInvoice(db, vend, { doc_ids: [a], invoice_ref: 'F', invoice_date: '2026-09-30' });
    expect(forbidden(() => unlinkInvoice(db, other, a, 'x'))).toBe(403);

    const app = createApp(db, { uploadsDir: path.join(os.tmpdir(), 'fs-gestionale-test-uploads') });
    const server = app.listen(0);
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
      const call = (token: string, url: string, body?: any) =>
        fetch(`${base}${url}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
      const { token: tv } = login(db, 'giulia', 'xxxxxx');
      const { token: to } = login(db, 'sara', 'xxxxxx');
      for (const url of ['/sales/register', '/sales/register.csv']) expect((await call(to, url)).status).toBe(403);
      expect((await call(to, '/sales/register/link', { doc_ids: [a], invoice_ref: 'G', invoice_date: '2026-09-30' })).status).toBe(403);
      expect((await call(to, `/sales/docs/${a}/unlink`, { reason: 'x' })).status).toBe(403);
      const res = await call(tv, '/sales/register.csv?from=2026-09-01&to=2026-09-30');
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toMatch(/text\/csv; charset=utf-8/);
      expect(res.headers.get('content-disposition')).toBe('attachment; filename="documenti-vendita_dal_2026-09-01_al_2026-09-30.csv"');
      const bytes = new Uint8Array(await res.arrayBuffer());
      expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // BOM UTF-8
      expect(new TextDecoder().decode(bytes)).toContain('DDT;40;05/09/2026;Garden Center Verde;1;10;emesso;F;30/09/2026');
      expect((await call(tv, `/sales/docs/${a}/unlink`, { reason: 'prova' })).status).toBe(200);
      const list = await (await call(tv, '/sales/register?invoice=da_fatturare')).json();
      expect(list.map((x: any) => x.number)).toEqual(['40']);
    } finally {
      server.close();
    }
  });
});

describe('Migrazione e dati demo', () => {
  it('un database vecchio senza le colonne nuove si apre, le riceve e conserva i documenti', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fs-migr-sales-')), 'vecchio.db');
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE sales_docs (
        id INTEGER PRIMARY KEY, doc_type TEXT NOT NULL, number TEXT NOT NULL, date TEXT NOT NULL,
        customer TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'emesso', op_id INTEGER, cancel_op_id INTEGER, created_by INTEGER, created_at TEXT NOT NULL);
      CREATE TABLE sales_lines (id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL, article_code TEXT NOT NULL, qty INTEGER NOT NULL);
      INSERT INTO sales_docs (doc_type, number, date, customer, created_at) VALUES ('DDT', '7', '2026-05-28', 'Garden Center Verde', '2026-05-28');
      INSERT INTO sales_lines (doc_id, article_code, qty) VALUES (1, 'V14-CITLIM', 60);`);
    old.close();
    const d2 = openDb(file);
    expect(one(d2, 'SELECT * FROM sales_docs')).toMatchObject({ number: '7', invoice_ref: null, invoice_date: null });
    expect(one(d2, 'SELECT * FROM sales_lines')).toMatchObject({ qty: 60, unit_price: null });
    d2.close();
    const d3 = openDb(file); // una seconda apertura non rifà nulla
    expect(all(d3, 'PRAGMA table_info(sales_docs)').filter((c) => c.name === 'invoice_ref')).toHaveLength(1);
    expect(all(d3, 'PRAGMA table_info(sales_lines)').filter((c) => c.name === 'unit_price')).toHaveLength(1);
    d3.close();
  });
  it('dati demo: DDT e fatture, un DDT annullato, due DDT collegati alla stessa fattura differita', () => {
    const d = openDb(':memory:');
    seedBase(d);
    seedDemo(d);
    const a = loadUser(d, 1)!;
    const docs = listDocuments(d, a);
    expect(docs.filter((x) => x.doc_type === 'Fattura').length).toBeGreaterThanOrEqual(2);
    expect(docs.filter((x) => x.doc_type === 'DDT').length).toBeGreaterThanOrEqual(5);
    expect(docs.filter((x) => x.status === 'annullato').length).toBeGreaterThanOrEqual(1);
    const linked = docs.filter((x) => x.invoice_ref === 'FT 2026/118');
    expect(linked.map((x) => x.number).sort()).toEqual(['DDT 214', 'DDT 220']);
    expect(listDocuments(d, a, { invoice: 'da_fatturare' }).length).toBeGreaterThan(0);
    // nessun importo nei dati demo: il prezzo sulle righe resta vuoto finché non si decide con il commercialista
    expect(one(d, 'SELECT COUNT(*) c FROM sales_lines WHERE unit_price IS NOT NULL').c).toBe(0);
    d.close();
  });
});
