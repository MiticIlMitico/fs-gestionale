// Lettura delle fatture elettroniche FatturaPA (PM-R17): solo i campi che servono, gli altri si ignorano,
// così vanno bene tutte le versioni del tracciato (1.2.x, 1.10…). Niente librerie: il file è XML semplice.
import zlib from 'node:zlib';

export interface ParsedLine { line_no: number; description: string; qty: number | null; unit: string | null; unit_price: number | null; amount: number; vat_rate: number | null }
export interface ParsedDoc {
  doc_type: string; type_code: string; number: string; date: string; currency: string | null;
  taxable: number; vat: number; total: number; payment_due: string | null; lines: ParsedLine[];
}
export interface ParsedInvoice {
  version: string | null;
  supplier: { name: string; vat: string | null; tax_code: string | null; address: string | null; country: string | null };
  /** Cessionario o committente: il cliente nelle fatture emesse */
  buyer: { name: string; vat: string | null; tax_code: string | null; address: string | null; country: string | null } | null;
  docs: ParsedDoc[];
}

/** TipoDocumento → tipo del documento di spesa (§7.1) */
export const TD_TYPES: Record<string, string> = {
  TD01: 'fattura', TD02: 'fattura', TD03: 'fattura', TD06: 'fattura', TD24: 'fattura', TD25: 'fattura', TD26: 'fattura', TD27: 'fattura',
  TD04: 'nota_credito', TD05: 'fattura', TD16: 'fattura', TD17: 'fattura', TD18: 'fattura', TD19: 'fattura', TD20: 'fattura',
};

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e] ?? m))
    .trim();
/** Toglie i prefissi di namespace (p:FatturaElettronica, ns2:…) per cercare i tag per nome */
const stripNs = (xml: string) => xml.replace(/<(\/?)[A-Za-z_][\w.-]*:([A-Za-z_])/g, '<$1$2');
function blocks(xml: string, tag: string): string[] {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g');
  const out: string[] = [];
  for (let m = re.exec(xml); m; m = re.exec(xml)) out.push(m[1]);
  return out;
}
const first = (xml: string | undefined, tag: string): string | null => (xml == null ? null : blocks(xml, tag)[0] ?? null);
const text = (xml: string | undefined | null, ...path: string[]): string | null => {
  let cur: string | null | undefined = xml;
  for (const t of path) cur = cur == null ? null : first(cur, t);
  return cur == null ? null : decode(cur);
};
const num = (v: string | null) => (v == null || v === '' ? null : Number(v.replace(',', '.')));

export function isFatturaPA(xml: string) {
  return /<(\w+:)?FatturaElettronica[\s>]/.test(xml);
}

/** Legge un file FatturaPA; un file può contenere più fatture (lotto di fatture) */
/** Dati anagrafici di cedente o cessionario: nome, partita IVA, codice fiscale, indirizzo, paese */
function partyOf(block: string | null) {
  const b = block ?? '';
  const anag = first(b, 'DatiAnagrafici') ?? '';
  const idIva = first(anag, 'IdFiscaleIVA');
  const country = text(idIva, 'IdPaese');
  const code = text(idIva, 'IdCodice');
  const a = first(anag, 'Anagrafica');
  const name = text(a, 'Denominazione') || [text(a, 'Nome'), text(a, 'Cognome')].filter(Boolean).join(' ');
  const sede = first(b, 'Sede');
  const address = sede
    ? [[text(sede, 'Indirizzo'), text(sede, 'NumeroCivico')].filter(Boolean).join(' '), [text(sede, 'CAP'), text(sede, 'Comune'), text(sede, 'Provincia') && `(${text(sede, 'Provincia')})`].filter(Boolean).join(' '), text(sede, 'Nazione') !== 'IT' ? text(sede, 'Nazione') : null].filter(Boolean).join(', ')
    : null;
  return { name, vat: code ? `${country && country !== 'IT' ? country : ''}${code}` : null, tax_code: text(anag, 'CodiceFiscale'), address, country: country || (sede ? text(sede, 'Nazione') : null) };
}

export function parseFatturaPA(raw: string): ParsedInvoice {
  if (!isFatturaPA(raw)) throw new Error('Non è una fattura elettronica FatturaPA');
  const version = /<(?:\w+:)?FatturaElettronica[^>]*\bversione="([^"]+)"/.exec(raw)?.[1] ?? null;
  const xml = stripNs(raw);
  const header = first(xml, 'FatturaElettronicaHeader') ?? '';
  const supplier = partyOf(first(header, 'CedentePrestatore'));
  const buyerBlock = first(header, 'CessionarioCommittente');
  const buyer = buyerBlock ? partyOf(buyerBlock) : null;
  const docs = blocks(xml, 'FatturaElettronicaBody').map((body): ParsedDoc => {
    const gen = first(first(body, 'DatiGenerali') ?? '', 'DatiGeneraliDocumento') ?? '';
    const typeCode = text(gen, 'TipoDocumento') ?? 'TD01';
    const beni = first(body, 'DatiBeniServizi') ?? '';
    const lines = blocks(beni, 'DettaglioLinee').map((l, i) => ({
      line_no: Number(text(l, 'NumeroLinea')) || i + 1,
      description: text(l, 'Descrizione') ?? '',
      qty: num(text(l, 'Quantita')),
      unit: text(l, 'UnitaMisura'),
      unit_price: num(text(l, 'PrezzoUnitario')),
      amount: num(text(l, 'PrezzoTotale')) ?? 0,
      vat_rate: num(text(l, 'AliquotaIVA')),
    }));
    const riep = blocks(beni, 'DatiRiepilogo');
    const taxable = round2(riep.reduce((s, r) => s + (num(text(r, 'ImponibileImporto')) ?? 0), 0) || lines.reduce((s, l) => s + l.amount, 0));
    const vat = round2(riep.reduce((s, r) => s + (num(text(r, 'Imposta')) ?? 0), 0));
    const totalDoc = num(text(gen, 'ImportoTotaleDocumento'));
    const pay = first(first(body, 'DatiPagamento') ?? '', 'DettaglioPagamento');
    return {
      doc_type: TD_TYPES[typeCode] ?? 'fattura', type_code: typeCode,
      number: text(gen, 'Numero') ?? '', date: (text(gen, 'Data') ?? '').slice(0, 10), currency: text(gen, 'Divisa'),
      taxable, vat, total: round2(totalDoc ?? taxable + vat), payment_due: text(pay, 'DataScadenzaPagamento'), lines,
    };
  });
  if (!docs.length) throw new Error('Il file non contiene nessuna fattura');
  return { version, supplier: { ...supplier, name: supplier.name || 'Fornitore senza nome' }, buyer, docs };
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * File .p7m (fattura firmata): il contenuto XML sta dentro la busta CMS. Se il file è in base64 si decodifica prima.
 * Si prende il testo da «<?xml» (o dal tag radice) alla chiusura di FatturaElettronica e si tolgono i separatori
 * che la codifica a pezzi (BER) inserisce: in un XML valido quei byte di controllo non esistono.
 */
export function xmlFromP7m(buf: Buffer): string {
  let b = buf;
  const head = buf.subarray(0, 64).toString('latin1');
  if (/^[A-Za-z0-9+/=\s-]+$/.test(head) && !head.includes('<')) {
    const txt = buf.toString('latin1').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
    b = Buffer.from(txt, 'base64');
  }
  const s = b.toString('latin1');
  const start = s.search(/<\?xml|<(\w+:)?FatturaElettronica[\s>]/);
  const endRe = /<\/(\w+:)?FatturaElettronica>/g;
  let end = -1;
  for (let m = endRe.exec(s); m; m = endRe.exec(s)) end = m.index + m[0].length;
  if (start < 0 || end < 0) throw new Error('Nel file firmato non si trova la fattura XML');
  // Toglie i separatori dei pezzi: 0x04 + lunghezza (1, 2 o 3 byte)
  const bytes = Buffer.from(s.slice(start, end), 'latin1');
  const clean: number[] = [];
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0x04 && i + 1 < bytes.length) {
      const l = bytes[i + 1];
      if (l === 0x81) { i += 2; continue; }
      if (l === 0x82) { i += 3; continue; }
      if (l === 0x83) { i += 4; continue; }
      if (l < 0x80) { i += 1; continue; }
    }
    clean.push(bytes[i]);
  }
  const out = Buffer.from(clean);
  const enc = /encoding=["']([^"']+)["']/i.exec(out.subarray(0, 100).toString('latin1'))?.[1]?.toLowerCase() ?? 'utf-8';
  return out.toString(enc.includes('8859') || enc.includes('latin') || enc.includes('1252') ? 'latin1' : 'utf8');
}

/** Legge un file zip (anche con più fatture dentro): metodo «stored» o «deflate» */
export function readZip(buf: Buffer): { name: string; data: Buffer }[] {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--)
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('File zip non valido');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out: { name: string; data: Buffer }[] = [];
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('File zip non valido');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString('utf8');
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/')) continue;
    const lnlen = buf.readUInt16LE(local + 26);
    const lxlen = buf.readUInt16LE(local + 28);
    const raw = buf.subarray(local + 30 + lnlen + lxlen, local + 30 + lnlen + lxlen + csize);
    const data = method === 0 ? Buffer.from(raw) : method === 8 ? zlib.inflateRawSync(raw) : null;
    if (data) out.push({ name: name.split('/').pop()!, data });
  }
  return out;
}

/** Da un file caricato (xml, p7m o zip) alle fatture XML che contiene */
export function invoiceFilesFrom(name: string, data: Buffer): { name: string; xml: string | null; error?: string }[] {
  const lower = name.toLowerCase();
  if (lower.endsWith('.zip') || data.subarray(0, 4).readUInt32LE(0) === 0x04034b50) {
    const entries = readZip(data).filter((e) => /\.(xml|p7m)$/i.test(e.name) && !e.name.startsWith('._'));
    if (!entries.length) return [{ name, xml: null, error: 'Nello zip non ci sono file .xml o .xml.p7m' }];
    return entries.flatMap((e) => invoiceFilesFrom(e.name, e.data));
  }
  try {
    if (lower.endsWith('.p7m')) return [{ name, xml: xmlFromP7m(data) }];
    const s = data.toString('utf8');
    if (!s.includes('<')) return [{ name, xml: xmlFromP7m(data) }];
    return [{ name, xml: s.replace(/^﻿/, '') }];
  } catch (e: any) {
    return [{ name, xml: null, error: e.message }];
  }
}
