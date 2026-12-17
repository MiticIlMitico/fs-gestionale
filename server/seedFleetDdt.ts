// Dati dimostrativi di Parco macchine e Registro DDT (esempi delle due specifiche, spostati sulle date della demo).
// Passano dalle funzioni dell'applicazione. Partono solo su un database demo (c'è l'utente «giulia») senza mezzi né DDT.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DB, one, all, run, tx } from './db.js';
import { loadUser } from './services/auth.js';
import { stockByLocation, today } from './services/core.js';
import * as fleet from './services/fleet.js';
import * as exp from './services/expenses.js';
import * as fc from './services/fleetCosts.js';
import * as ddt from './services/ddt.js';
import * as sh from './services/shipments.js';
import { addDays } from './domain/fleet.js';

/** PDF minimo con una riga di testo, per avere allegati apribili nella demo */
function tinyPdf(text: string) {
  const esc = text.replace(/[()\\]/g, (c) => `\\${c}`);
  const stream = `BT /F1 14 Tf 60 760 Td (${esc}) Tj 0 -22 Td /F1 10 Tf (Documento di esempio dei dati dimostrativi) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const fuelXml = (date: string, number: string) => `<?xml version="1.0" encoding="UTF-8"?>
<p:FatturaElettronica versione="FPR12" xmlns:p="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2">
  <FatturaElettronicaHeader><CedentePrestatore><DatiAnagrafici><IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>01234567890</IdCodice></IdFiscaleIVA>
    <Anagrafica><Denominazione>Carburanti Demo srl</Denominazione></Anagrafica></DatiAnagrafici>
    <Sede><Indirizzo>Via di prova 1</Indirizzo><CAP>00000</CAP><Comune>Demo</Comune><Nazione>IT</Nazione></Sede></CedentePrestatore></FatturaElettronicaHeader>
  <FatturaElettronicaBody>
    <DatiGenerali><DatiGeneraliDocumento><TipoDocumento>TD01</TipoDocumento><Divisa>EUR</Divisa><Data>${date}</Data><Numero>${number}</Numero><ImportoTotaleDocumento>469.70</ImportoTotaleDocumento></DatiGeneraliDocumento></DatiGenerali>
    <DatiBeniServizi>
      <DettaglioLinee><NumeroLinea>1</NumeroLinea><Descrizione>Gasolio targa AB123CD</Descrizione><Quantita>120.00</Quantita><UnitaMisura>LT</UnitaMisura><PrezzoTotale>210.00</PrezzoTotale><AliquotaIVA>22.00</AliquotaIVA></DettaglioLinee>
      <DettaglioLinee><NumeroLinea>2</NumeroLinea><Descrizione>Gasolio targa EF456GH</Descrizione><Quantita>80.00</Quantita><UnitaMisura>LT</UnitaMisura><PrezzoTotale>140.00</PrezzoTotale><AliquotaIVA>22.00</AliquotaIVA></DettaglioLinee>
      <DettaglioLinee><NumeroLinea>3</NumeroLinea><Descrizione>Benzina</Descrizione><Quantita>20.00</Quantita><UnitaMisura>LT</UnitaMisura><PrezzoTotale>35.00</PrezzoTotale><AliquotaIVA>22.00</AliquotaIVA></DettaglioLinee>
      <DatiRiepilogo><AliquotaIVA>22.00</AliquotaIVA><ImponibileImporto>385.00</ImponibileImporto><Imposta>84.70</Imposta></DatiRiepilogo>
    </DatiBeniServizi>
  </FatturaElettronicaBody>
</p:FatturaElettronica>`;

export function seedFleetDdtDemo(db: DB, uploadsDir: string) {
  if (!one(db, "SELECT 1 FROM users WHERE username = 'giulia'")) return false;
  if (one(db, 'SELECT 1 FROM vehicles LIMIT 1') || one(db, 'SELECT 1 FROM ddts LIMIT 1')) return false;
  fs.mkdirSync(uploadsDir, { recursive: true });
  const file = (data: Buffer, ext: string) => {
    const name = `${crypto.randomUUID()}.${ext}`;
    fs.writeFileSync(path.join(uploadsDir, name), data);
    return `/uploads/${name}`;
  };
  const pdf = (title: string) => file(tinyPdf(title), 'pdf');
  tx(db, () => {
    const admin = loadUser(db, 1)!;
    const t = today();
    const d = (k: number) => addDays(t, k);
    // Permessi dei profili demo: l'ufficio commerciale tiene DDT e spedizioni, l'amministrazione i mezzi
    const addPerms = (profile: string, perms: string[]) => {
      const p = one(db, 'SELECT id FROM profiles WHERE name = ?', profile);
      if (p) for (const x of perms) run(db, 'INSERT OR IGNORE INTO profile_permissions (profile_id, perm) VALUES (?, ?)', p.id, x);
    };
    addPerms('Ufficio commerciale', ['ddt', 'fascicoli', 'vettori', 'ddt_export']);
    addPerms('Amministrazione costi', ['mezzi_vedi', 'mezzi_anagrafica', 'mezzi_letture', 'mezzi_guasti', 'mezzi_interventi', 'mezzi_piani', 'mezzi_scadenze', 'spese_documenti', 'mezzi_costi', 'mezzi_trimestre']);
    addPerms('Capo serra', ['mezzi_vedi', 'mezzi_letture', 'mezzi_guasti']);

    // ------------------------------------------------ Parco macchine
    const cat = (n: string) => one(db, 'SELECT id FROM vehicle_categories WHERE name = ?', n).id;
    const ecat = (c: string) => one(db, 'SELECT id FROM expense_categories WHERE code = ?', c).id;
    const tpl = fleet.saveTemplate(db, admin, { name: 'Trattore: tagliando', category_id: cat('Trattore'), items: [{ description: 'Tagliando motore', interval_units: 250, interval_months: 12, lead_units: 25, lead_days: 30 }] });
    const v = (inp: any) => fleet.createVehicle(db, admin, inp);
    const mz1 = v({ type: 'MZ', description: 'Trattore già in azienda', internal_name: 'Trattore grande', category_id: cat('Trattore'), site_code: 'IT-001', unit: 'ore', reading_date: '2026-01-15', reading_value: 4250, template_id: tpl, fuel: 'gasolio', ownership: 'proprieta' });
    const mz2 = v({ type: 'MZ', description: 'Furgone', internal_name: 'Furgone consegne', category_id: cat('Furgone'), plated: true, plate: 'AB123CD', site_code: 'IT-001', unit: 'km', reading_date: '2026-02-28', reading_value: 45000, fuel: 'gasolio', ownership: 'leasing', lease_company: 'Leasing demo', lease_installment: 420, lease_end: '2028-02-28' });
    const mz3 = v({ type: 'MZ', description: 'Muletto elettrico', internal_name: 'Muletto magazzino', category_id: cat('Muletto'), site_code: 'IT-002', unit: 'ore', reading_date: '2026-01-10', reading_value: 1700, fuel: 'elettrico' });
    const mz4 = v({ type: 'MZ', description: 'Auto aziendale', category_id: cat('Auto'), plated: true, plate: 'GH789IL', site_code: 'IT-001', unit: 'km', reading_date: '2026-01-02', reading_value: 81200, fuel: 'benzina' });
    const mz5 = v({ type: 'MZ', description: 'Auto di servizio', category_id: cat('Auto'), plated: true, plate: 'EF456GH', site_code: 'IT-002', unit: 'km', reading_date: '2026-02-01', reading_value: 23000, fuel: 'gasolio' });
    v({ type: 'AT', description: 'Irroratrice trainata 600 l', category_id: cat('Irroratrice'), site_code: 'IT-001', unit: 'ore', reading_date: '2026-03-01', reading_value: 310 });
    const at2 = v({ type: 'AT', description: 'Invasatrice', category_id: cat('Invasatrice'), site_code: 'IT-001', unit: 'ore', reading_date: '2026-03-01', reading_value: 1250, fuel: 'benzina' });

    fleet.addReading(db, admin, mz2.id, { date: '2026-03-31', value: 46500, confirm: true });
    fleet.addReading(db, admin, mz2.id, { date: '2026-09-30', value: 55800, confirm: true });
    fleet.addReading(db, admin, mz2.id, { date: d(-12), value: 59420, confirm: true });
    fleet.addReading(db, admin, mz1.id, { date: '2026-06-30', value: 4370 });
    fleet.addReading(db, admin, mz1.id, { date: d(-5), value: 4480 }); // preavviso del tagliando: nasce l'intervento da fare
    fleet.addReading(db, admin, mz3.id, { date: '2026-09-01', value: 1810 });
    fleet.addReading(db, admin, mz5.id, { date: d(-20), value: 31900, confirm: true });
    // mz4 senza letture da quasi un anno: compare tra i mezzi «senza letture»

    // Esempio C: guasto del muletto, fermo e riparazione
    fleet.addFault(db, admin, { vehicle_id: mz3.id, description: 'Perdita olio dal circuito idraulico', priority: 'urgente', date: '2026-09-03', set_fermo: true });
    const job = fleet.addJob(db, admin, { vehicle_id: mz3.id, date: '2026-09-10', reading: 1820, type: 'riparazione', workshop_kind: 'esterna', supplier_name: 'Officina Demo', description: 'Sostituzione tubo idraulico', down_from: '2026-09-03', reactivate: true });
    fleet.addFault(db, admin, { vehicle_id: mz2.id, description: 'Spia pressione pneumatici accesa', priority: 'normale', date: d(-3) });

    // Scadenze: una scaduta, una in preavviso, una lontana
    const dt = (n: string) => one(db, 'SELECT id FROM deadline_types WHERE name LIKE ?', `${n}%`).id;
    fleet.addDeadline(db, admin, { vehicle_id: mz2.id, type_id: dt('Bollo'), due_date: d(-10), amount: 180 });
    fleet.addDeadline(db, admin, { vehicle_id: mz5.id, type_id: dt('Assicurazione'), due_date: '2027-02-28', amount: 1200, details: { compagnia: 'Assicurazione demo', polizza: 'RCA-0001' } });
    fleet.addDeadline(db, admin, { vehicle_id: mz4.id, type_id: dt('Assicurazione'), due_date: d(12), amount: 760 });
    fleet.addDeadline(db, admin, { vehicle_id: mz2.id, type_id: dt('Revisione'), due_date: '2027-06-30' });

    // Esempio B: fattura carburante con tre righe; la terza resta da assegnare («da completare»)
    const xmlUrl = file(Buffer.from(fuelXml(d(-16), 'F-DEMO-310')), 'xml');
    const [imp] = exp.importInvoices(db, admin, [{ name: 'IT01234567890_DEMO.xml', data: Buffer.from(fuelXml(d(-16), 'F-DEMO-310')) }], () => xmlUrl);
    const fl = all(db, 'SELECT * FROM expense_doc_lines WHERE doc_id = ? ORDER BY line_no', imp.doc_id!);
    exp.assignDocLine(db, admin, fl[0].id, { parts: [{ vehicle_id: mz2.id, category_id: ecat('carburante'), amount: 210, litres: 120 }] });
    exp.assignDocLine(db, admin, fl[1].id, { parts: [{ vehicle_id: mz5.id, category_id: ecat('carburante'), amount: 140, litres: 80 }] });
    void at2;
    // Esempio C: fattura dell'officina collegata all'intervento
    const off = exp.createExpenseDoc(db, admin, { supplier_name: 'Officina Demo', doc_type: 'fattura', number: '480/26', date: '2026-09-25', taxable: 480, vat: 105.6, pdf_url: pdf('Fattura officina 480/26'), lines: [{ description: 'Riparazione circuito idraulico muletto', amount: 480 }] });
    exp.assignDocLine(db, admin, one(db, 'SELECT id FROM expense_doc_lines WHERE doc_id = ?', off).id, { parts: [{ vehicle_id: mz3.id, category_id: ecat('riparazione'), amount: 480, job_id: job.id }] });
    // Esempio D: polizza su due anni solari
    const pol = exp.createExpenseDoc(db, admin, { supplier_name: 'Assicurazione demo', doc_type: 'quietanza', number: 'RCA-0001', date: '2026-03-01', taxable: 1200, pdf_url: pdf('Quietanza polizza RCA-0001'), lines: [{ description: 'Polizza RCA EF456GH 01/03/2026–28/02/2027', amount: 1200 }] });
    exp.assignDocLine(db, admin, one(db, 'SELECT id FROM expense_doc_lines WHERE doc_id = ?', pol).id, { parts: [{ vehicle_id: mz5.id, category_id: ecat('assicurazione'), amount: 1200, accrual_from: '2026-03-01', accrual_to: '2027-02-28' }] });
    // Rate del leasing del furgone e una spesa senza documento
    for (const m of ['2026-03', '2026-06', '2026-09'])
      exp.addCostLine(db, admin, { vehicle_id: mz2.id, category_id: ecat('leasing'), amount: 1260, date: `${m}-05`, accrual_from: `${m}-01`, accrual_to: addDays(`${m.slice(0, 5)}${String(Number(m.slice(5)) + 3).padStart(2, '0')}-01`, -1), reason: 'Rata trimestrale leasing (addebito in conto)' });
    exp.addCostLine(db, admin, { vehicle_id: mz4.id, category_id: ecat('lavaggio'), amount: 25, date: '2026-10-12', reason: 'Lavaggio, scontrino smarrito' });
    // Chiusura del terzo trimestre per le due sedi
    for (const site of ['IT-001', 'IT-002']) fc.confirmQuarter(db, admin, { site_code: site, quarter: '2026-Q3' });

    // ------------------------------------------------ Registro DDT e spedizioni
    const causale = (k: string) => one(db, 'SELECT id FROM ddt_causali WHERE kind = ?', k).id;
    // Un lotto di IT-001 con piante in una posizione, per le righe di vendita
    const lots = all(db, "SELECT id, code, article_code FROM lots WHERE site_code = 'IT-001' AND closed = 0 AND cancelled = 0 AND blocked = 0 ORDER BY id");
    const pickLot = (min: number, skip = 0) => {
      let n = 0;
      for (const l of lots) {
        const where = stockByLocation(db, l.id).find((x: any) => Number(x.qty) >= min);
        if (where && n++ >= skip) return { ...l, location_id: where.location_id as number };
      }
      return null;
    };
    const sale = (number: string, date: string, customer: string, country: string, qty: number, skip = 0) => {
      const l = pickLot(qty, skip);
      if (!l) return null;
      return ddt.registerDdt(db, admin, {
        direction: 'uscita', causale_id: causale('vendita'), number, date, site_code: 'IT-001', party: { name: customer, country }, dest_country: country,
        transport_by: 'vettore', carrier_name: country === 'IT' ? 'Trasporti Demo' : 'Euro Trucks Demo', packages: `${Math.max(1, Math.round(qty / 50))} carrelli CC`,
        pdf_url: pdf(`DDT ${number} del ${date}`),
        lines: [{ article_code: l.article_code, qty, lots: [{ lot_id: l.id, location_id: l.location_id }] }],
      }).id;
    };
    // Esempio A: vendita in Italia, non ancora fatturata (avviso dal 1° del mese dopo)
    sale('245', '2026-11-12', 'Garden Center Demo', 'IT', 40);
    sale('246', d(-6), 'Il Giardino di Anna', 'IT', 20, 1);
    // Esempio B: Olanda, partita, CMR ancora da ricevere
    const nl = sale('251', d(-14), 'Tuinen Demo BV', 'NL', 60, 2);
    if (nl) {
      const s = sh.createShipment(db, admin, { country: 'NL', planned_departure: d(-13), ddt_ids: [nl] });
      const doc = (code: string) => one(db, 'SELECT sd.id FROM shipment_docs sd JOIN doc_types t ON t.id = sd.doc_type_id WHERE sd.shipment_id = ? AND t.code = ?', s.id, code).id;
      sh.receiveDoc(db, admin, doc('vies'), { date: d(-14), url: pdf('Controllo VIES') });
      sh.receiveDoc(db, admin, doc('passaporto'), { number: 'IT-DEMO-0001' });
      sh.departShipment(db, admin, s.id, { date: d(-13) });
      sh.arriveShipment(db, admin, s.id, { date: d(-11) });
    }
    // Esempio C: Regno Unito, in preparazione, partenza tra pochi giorni
    const gb = sale('256', d(-1), 'Garden Imports Demo Ltd', 'GB', 30, 3);
    if (gb) {
      const s = sh.createShipment(db, admin, { country: 'GB', planned_departure: d(2), ddt_ids: [gb], broker_name: 'Spedizioni Doganali Demo' });
      const doc = (code: string) => one(db, 'SELECT sd.id FROM shipment_docs sd JOIN doc_types t ON t.id = sd.doc_type_id WHERE sd.shipment_id = ? AND t.code = ?', s.id, code).id;
      sh.receiveDoc(db, admin, doc('fattura_packing'), { number: 'FP-256', date: d(-1) });
    }
    // Esempio D: DDT in ingresso di materiali, contestato
    const inc = ddt.registerDdt(db, admin, {
      direction: 'ingresso', causale_id: causale('acquisto'), number: '1188', date: d(-8), site_code: 'IT-002', party: { name: 'Vasi Demo srl' },
      transport_by: 'mittente', pdf_url: pdf('DDT 1188 fornitore'), lines: [{ description: 'Vasi ø5 neri', qty: 2000, unit: 'pz' }],
    });
    ddt.contestDdt(db, admin, inc.id, { note: 'Mancano 200 vasi rispetto al DDT' });
  });
  return true;
}
