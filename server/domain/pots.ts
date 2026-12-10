// Regola del vaso: il vaso o la ciotola di un lotto coincidono con il codice articolo (R27)
import { ARTICLE_CODE_RE, formatDiameter } from './codes.js';

export type Container = 'V' | 'C';

/** Magazzino materiali che contiene il contenitore richiesto dall'articolo */
export const POT_WAREHOUSE: Record<Container, string> = { V: 'vasi', C: 'ciotole' };

/** Contenitore e diametro letti dal codice articolo: `V14-…` → vaso ø14, `V05V5-…` → vaso ø5,5, `C20-…` → ciotola ø20 */
export function articleContainer(articleCode: string): { container: Container; diameter: number } {
  if (!ARTICLE_CODE_RE.test(articleCode)) throw new Error(`Codice articolo non valido: ${articleCode}`);
  const m = /^([VC])(\d{2})(?:V(\d))?-/.exec(articleCode)!;
  return { container: m[1] as Container, diameter: Number(m[2]) + (m[3] ? Number(m[3]) / 10 : 0) };
}

export interface PotMaterial {
  warehouse_code: string;
  diameter: number | null;
}

const potNoun = (warehouse: string) => (warehouse === 'ciotole' ? 'la ciotola' : warehouse === 'vasi' ? 'il vaso' : 'il materiale');
const containerNoun = (c: Container) => (c === 'C' ? 'una ciotola' : 'un vaso');
const sameDiameter = (a: number, b: number) => Math.abs(a - b) < 1e-9;

/**
 * Il materiale è compatibile con l'articolo? Stesso tipo (vaso nel magazzino `vasi`, ciotola in `ciotole`)
 * e stesso diametro. Restituisce null se compatibile, altrimenti il motivo da mostrare all'utente
 * («Il vaso scelto…» in un'operazione, «Il vaso registrato…» per un lotto già esistente).
 */
export function potMismatch(articleCode: string, pot: PotMaterial, verb: 'scelt' | 'registrat' = 'scelt'): string | null {
  const { container, diameter } = articleContainer(articleCode);
  const need = `${containerNoun(container)} ø${formatDiameter(diameter)}`;
  const wantWarehouse = POT_WAREHOUSE[container];
  if (pot.warehouse_code !== 'vasi' && pot.warehouse_code !== 'ciotole')
    return `Il materiale ${verb}o non è un vaso né una ciotola: l'articolo ${articleCode} richiede ${need}`;
  const chosen = `${potNoun(pot.warehouse_code)} ${verb}${pot.warehouse_code === 'ciotole' ? 'a' : 'o'}`;
  const chosenDia = pot.diameter == null ? 'senza diametro' : `ø${formatDiameter(pot.diameter)}`;
  if (pot.warehouse_code !== wantWarehouse) {
    const cap = chosen[0].toUpperCase() + chosen.slice(1);
    return `${cap} è ${pot.warehouse_code === 'ciotole' ? 'una ciotola' : 'un vaso'} ${chosenDia} ma l'articolo ${articleCode} richiede ${need}`;
  }
  if (pot.diameter == null || !sameDiameter(pot.diameter, diameter)) {
    const cap = chosen[0].toUpperCase() + chosen.slice(1);
    return `${cap} è ${chosenDia} ma l'articolo ${articleCode} richiede ${need}`;
  }
  return null;
}

export const potMatchesArticle = (articleCode: string, pot: PotMaterial) => potMismatch(articleCode, pot) === null;
