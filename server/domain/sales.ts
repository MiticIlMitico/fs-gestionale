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
