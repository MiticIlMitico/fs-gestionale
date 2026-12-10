// Vendite: proposta automatica dei lotti da scalare (VEN-1) e controllo della riga (VEN-2).
// Funzioni pure, senza import: le usano sia il server sia l'interfaccia.

export interface SaleLotInput {
  id: number;
  code?: string;
  birth_date: string;
  blocked?: boolean;
  stock: number;
  reservations: { customer: string; qty: number }[];
  positions: { location_id: number; qty: number }[];
}

export interface SaleAllocation {
  lot_id: number;
  location_id: number;
  qty: number;
}

const sameCustomer = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Pezzi prenotati sul lotto da clienti diversi da quello del documento */
export function reservedForOthers(lot: Pick<SaleLotInput, 'reservations'>, customer: string): number {
  return lot.reservations.filter((r) => !customer.trim() || !sameCustomer(r.customer, customer)).reduce((s, r) => s + Number(r.qty || 0), 0);
}

/** Pezzi che il cliente può prendere dal lotto: giacenza meno le prenotazioni degli altri clienti (R18). Le sue prenotazioni contano come sue. */
export function sellableFor(lot: SaleLotInput, customer: string): number {
  if (lot.blocked) return 0;
  return Math.max(0, lot.stock - reservedForOthers(lot, customer));
}

/**
 * Proposta automatica (VEN-1): riempie i lotti dal più vecchio (data di nascita) in poi,
 * salta i bloccati e lascia intatte le prenotazioni di altri clienti.
 * Dentro un lotto prende prima le posizioni con più pezzi.
 * Restituisce le assegnazioni e i pezzi che non è stato possibile coprire.
 */
export function proposeSaleAllocation(qty: number, lots: SaleLotInput[], customer = ''): { allocations: SaleAllocation[]; assigned: number; missing: number } {
  const need = Math.max(0, Math.floor(Number(qty) || 0));
  let left = need;
  const allocations: SaleAllocation[] = [];
  const ordered = [...lots].sort((a, b) => a.birth_date.localeCompare(b.birth_date) || (a.code ?? '').localeCompare(b.code ?? '') || a.id - b.id);
  for (const lot of ordered) {
    if (left <= 0) break;
    let fromLot = Math.min(left, sellableFor(lot, customer));
    const positions = [...lot.positions].filter((p) => p.qty > 0).sort((a, b) => b.qty - a.qty || a.location_id - b.location_id);
    for (const p of positions) {
      if (fromLot <= 0) break;
      const take = Math.min(fromLot, p.qty);
      allocations.push({ lot_id: lot.id, location_id: p.location_id, qty: take });
      fromLot -= take;
      left -= take;
    }
  }
  return { allocations, assigned: need - left, missing: left };
}

const fmt = (v: number) => new Intl.NumberFormat('it-IT', { useGrouping: 'always' } as any).format(v);
const pezzi = (v: number) => `${fmt(v)} ${v === 1 ? 'pezzo' : 'pezzi'}`;

/** Controllo della riga (VEN-2): null se la somma dei lotti coincide con la quantità, altrimenti il messaggio da mostrare */
export function saleLineMismatch(lineNo: number, qty: number, assigned: number): string | null {
  if (qty === assigned) return null;
  const given = assigned === 0 ? 'non ne hai assegnato nessuno' : `ne hai ${assigned === 1 ? 'assegnato' : 'assegnati'} ${fmt(assigned)}`;
  return `Riga ${lineNo}: la riga chiede ${pezzi(qty)} ma ${given} ai lotti`;
}

// ---------------------------------------------------------------- Documenti di vendita (Fase 4 §6.2)

/** Etichetta del documento: «DDT 101» anche se il numero è stato scritto con o senza il tipo davanti */
export function docLabel(d: { doc_type: string; number: string }): string {
  return d.number.toUpperCase().startsWith(d.doc_type.toUpperCase()) ? d.number : `${d.doc_type} ${d.number}`;
}

export interface LinkDoc {
  id: number;
  doc_type: string;
  number: string;
  date: string;
  customer: string;
  status: string;
  invoice_ref: string | null;
  invoice_date: string | null;
}

/**
 * Collegamento di uno o più DDT a una fattura differita (anche emessa da un altro programma).
 * Il collegamento è solo un dato anagrafico: righe e quantità dei DDT non cambiano.
 * Regole: solo DDT emessi, non già collegati, tutti dello stesso cliente, fattura non anteriore ai DDT.
 * `sameRef` sono i DDT già collegati a una fattura con lo stesso numero nello stesso anno:
 * devono avere lo stesso cliente e la stessa data (la numerazione delle fatture riparte ogni anno).
 * Restituisce il primo problema in parole semplici, oppure null.
 */
export function invoiceLinkProblem(docs: LinkDoc[], invoice: { ref: string; date: string }, sameRef: LinkDoc[] = []): string | null {
  if (!docs.length) return 'Scegli almeno un DDT da collegare';
  if (!invoice.ref.trim()) return 'Scrivi il numero della fattura';
  for (const d of docs) {
    const name = docLabel(d);
    if (d.doc_type !== 'DDT') return `${name} è già una fattura: si collegano solo i DDT`;
    if (d.status === 'annullato') return `${name} è annullato: un documento annullato non si collega a una fattura`;
    if (d.invoice_ref) return `${name} è già collegato alla fattura ${d.invoice_ref}: scollegalo prima`;
    if (d.date > invoice.date) return `La fattura non può avere una data precedente al ${name} (${d.date.split('-').reverse().join('/')})`;
  }
  const key = sameCustomerKey(docs[0].customer);
  if (docs.some((d) => sameCustomerKey(d.customer) !== key)) return 'I DDT scelti sono di clienti diversi: una fattura differita raggruppa i DDT di un solo cliente';
  if (sameRef.length && sameCustomerKey(sameRef[0].customer) !== key) return `La fattura ${invoice.ref} è già collegata a DDT di ${sameRef[0].customer}: una fattura è di un solo cliente`;
  const other = sameRef.find((d) => d.invoice_date !== invoice.date);
  if (other) return `La fattura ${invoice.ref} risulta già con data ${other.invoice_date!.split('-').reverse().join('/')}: usa la stessa data`;
  return null;
}
const sameCustomerKey = (c: string) => c.trim().toLowerCase();
