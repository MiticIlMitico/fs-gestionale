// Commercialista fase 3 (§4.6): XML FatturaPA generato dal gestionale, da scaricare e caricare dove l'azienda vuole.
// Il gestionale NON lo invia. Casi gestiti: cessione in Italia con IVA e cessione intracomunitaria non imponibile.
// Aliquote, nature e diciture NON sono scritte qui: arrivano dalla tabella dei casi IVA che modifica l'amministratore,
// con valori iniziali segnati «da verificare» finché il commercialista non risponde (§8).

export interface VatCase {
  code: string; label: string;
  /** Aliquota in percento; 0 con una natura per le operazioni senza IVA */
  rate: number;
  /** Natura FatturaPA (es. per le operazioni non imponibili), vuota se c'è l'IVA */
  nature: string | null;
  /** Dicitura da riportare in fattura (riferimento normativo) */
  wording: string | null;
  to_verify: boolean;
}
/** Valori iniziali: tutti da verificare con il commercialista (§8) */
export const DEFAULT_VAT_CASES: VatCase[] = [
  { code: 'it_iva', label: 'Cessione in Italia con IVA', rate: 10, nature: null, wording: null, to_verify: true },
  { code: 'ue_art41', label: 'Cessione intracomunitaria non imponibile', rate: 0, nature: 'N3.2', wording: 'Operazione non imponibile art. 41 D.L. 331/1993', to_verify: true },
];

export interface InvoiceToWrite {
  progressive: string;
  seller: { name: string; vat: string; tax_code?: string | null; address: string; zip: string; city: string; province?: string | null; regime?: string };
  buyer: { name: string; vat: string | null; tax_code?: string | null; country: string; address: string; zip: string; city: string; province?: string | null; sdi_code?: string | null; pec?: string | null };
  number: string; date: string; currency?: string;
  lines: { description: string; qty: number; unit_price: number }[];
  vat_case: VatCase;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const money = (n: number) => (Math.round((n + Number.EPSILON) * 100) / 100).toFixed(2);
const tag = (name: string, v: string | number | null | undefined) => (v == null || v === '' ? '' : `<${name}>${typeof v === 'number' ? v : esc(v)}</${name}>`);
/** Partita IVA del cliente divisa in paese e codice (IT01234567897 → IT, 01234567897) */
export function splitVat(vat: string, country: string) {
  const v = vat.replace(/\s/g, '').toUpperCase();
  return /^[A-Z]{2}/.test(v) ? { country: v.slice(0, 2), code: v.slice(2) } : { country, code: v };
}

/** Problemi che impediscono di generare il file (si mostrano all'utente, non si genera un XML sbagliato) */
export function invoiceProblems(i: InvoiceToWrite): string[] {
  const p: string[] = [];
  if (!i.seller.vat) p.push('Manca la partita IVA dell\'azienda');
  if (!i.lines.length) p.push('Nessuna riga');
  if (i.vat_case.code === 'ue_art41') {
    if (!i.buyer.vat) p.push('Cessione intracomunitaria: serve la partita IVA del cliente');
    if (i.buyer.country === 'IT') p.push('Cessione intracomunitaria: il cliente deve essere in un altro paese UE');
  }
  if (i.vat_case.rate === 0 && !i.vat_case.nature) p.push('Operazione senza IVA: manca la natura');
  return p;
}

export function writeFatturaPA(i: InvoiceToWrite): string {
  const problems = invoiceProblems(i);
  if (problems.length) throw new Error(problems.join('; '));
  const vc = i.vat_case;
  const rows = i.lines.map((l, n) => ({ ...l, n: n + 1, total: Math.round(l.qty * l.unit_price * 100) / 100 }));
  const taxable = rows.reduce((s, r) => s + r.total, 0);
  const vat = Math.round(taxable * vc.rate) / 100;
  const foreign = i.buyer.country !== 'IT';
  const bv = i.buyer.vat ? splitVat(i.buyer.vat, i.buyer.country) : null;
  const sv = splitVat(i.seller.vat, 'IT');
  return `<?xml version="1.0" encoding="UTF-8"?>
<p:FatturaElettronica versione="FPR12" xmlns:p="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2">
<FatturaElettronicaHeader>
<DatiTrasmissione><IdTrasmittente><IdPaese>IT</IdPaese><IdCodice>${esc(sv.code)}</IdCodice></IdTrasmittente>${tag('ProgressivoInvio', i.progressive)}<FormatoTrasmissione>FPR12</FormatoTrasmissione><CodiceDestinatario>${foreign ? 'XXXXXXX' : esc(i.buyer.sdi_code || '0000000')}</CodiceDestinatario>${!foreign && i.buyer.pec && !i.buyer.sdi_code ? tag('PECDestinatario', i.buyer.pec) : ''}</DatiTrasmissione>
<CedentePrestatore><DatiAnagrafici><IdFiscaleIVA><IdPaese>${sv.country}</IdPaese><IdCodice>${esc(sv.code)}</IdCodice></IdFiscaleIVA>${tag('CodiceFiscale', i.seller.tax_code)}<Anagrafica>${tag('Denominazione', i.seller.name)}</Anagrafica><RegimeFiscale>${esc(i.seller.regime ?? 'RF01')}</RegimeFiscale></DatiAnagrafici>
<Sede>${tag('Indirizzo', i.seller.address)}${tag('CAP', i.seller.zip)}${tag('Comune', i.seller.city)}${tag('Provincia', i.seller.province)}<Nazione>IT</Nazione></Sede></CedentePrestatore>
<CessionarioCommittente><DatiAnagrafici>${bv ? `<IdFiscaleIVA><IdPaese>${bv.country}</IdPaese><IdCodice>${esc(bv.code)}</IdCodice></IdFiscaleIVA>` : ''}${tag('CodiceFiscale', i.buyer.tax_code)}<Anagrafica>${tag('Denominazione', i.buyer.name)}</Anagrafica></DatiAnagrafici>
<Sede>${tag('Indirizzo', i.buyer.address)}<CAP>${foreign ? '00000' : esc(i.buyer.zip)}</CAP>${tag('Comune', i.buyer.city)}${foreign ? '' : tag('Provincia', i.buyer.province)}<Nazione>${esc(i.buyer.country)}</Nazione></Sede></CessionarioCommittente>
</FatturaElettronicaHeader>
<FatturaElettronicaBody>
<DatiGenerali><DatiGeneraliDocumento><TipoDocumento>TD01</TipoDocumento><Divisa>${i.currency ?? 'EUR'}</Divisa><Data>${i.date}</Data>${tag('Numero', i.number)}<ImportoTotaleDocumento>${money(taxable + vat)}</ImportoTotaleDocumento>${vc.wording ? tag('Causale', vc.wording) : ''}</DatiGeneraliDocumento></DatiGenerali>
<DatiBeniServizi>
${rows.map((r) => `<DettaglioLinee><NumeroLinea>${r.n}</NumeroLinea>${tag('Descrizione', r.description)}<Quantita>${r.qty.toFixed(2)}</Quantita><PrezzoUnitario>${money(r.unit_price)}</PrezzoUnitario><PrezzoTotale>${money(r.total)}</PrezzoTotale><AliquotaIVA>${vc.rate.toFixed(2)}</AliquotaIVA>${vc.nature ? tag('Natura', vc.nature) : ''}</DettaglioLinee>`).join('\n')}
<DatiRiepilogo><AliquotaIVA>${vc.rate.toFixed(2)}</AliquotaIVA>${vc.nature ? tag('Natura', vc.nature) : ''}<ImponibileImporto>${money(taxable)}</ImponibileImporto><Imposta>${money(vat)}</Imposta>${vc.nature ? '' : '<EsigibilitaIVA>I</EsigibilitaIVA>'}${vc.wording ? tag('RiferimentoNormativo', vc.wording) : ''}</DatiRiepilogo>
</DatiBeniServizi>
</FatturaElettronicaBody>
</p:FatturaElettronica>
`;
}
