// Esportazione CSV pensata per Excel in italiano: separatore «;», decimali con la virgola,
// date gg/mm/aaaa, BOM UTF-8 (così accenti e «ø» si leggono bene) e righe terminate da CRLF.
// Funzioni pure.

export type CsvValue = string | number | null | undefined;

/** Numero con la virgola decimale e senza separatore delle migliaia (Excel lo riconosce come numero) */
export const csvNumber = (v: number) => (Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6).replace('.', ','));
/** "2026-09-12" → "12/09/2026" */
export const csvDate = (d?: string | null) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');

function cell(v: CsvValue): string {
  if (v == null) return '';
  if (typeof v === 'number') return csvNumber(v);
  let s = String(v);
  // Un testo che inizia con = + - @ verrebbe letto da Excel come formula: lo si rende testo
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers: string[], rows: CsvValue[][]): string {
  return '﻿' + [headers, ...rows].map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
}
