# FS Gestionale

Gestionale vivaio: anagrafica articoli, lotti, magazzino digitale, costi di produzione.
La fonte di verità del dominio è `docs/specifiche-magazzino.md` (regole R1–R26, test T1–T15): leggerla prima di toccare la logica.

- Stack: Node ≥ 22 con `node:sqlite`, Express 5, tsx; React 19 + Vite + Tailwind 4. Nessun ORM.
- Regole pure in `server/domain`, operazioni in `server/services` (sempre dentro `tx`). Ogni operazione crea una riga `operations` e movimenti; mai UPDATE/DELETE su movimenti o costi: si storna.
- Permessi: `requirePerm` lato server per ogni operazione.
- Porte: interfaccia 5180 (strictPort), API 3180. Test: `server/tests/rules.test.ts` (T1–T15) e `server/tests/features.test.ts` (tutte le funzionalità, permessi).
- Verifica: `npm run typecheck && npm test`; per la UI controllare a schermo desktop e `/m` a larghezza telefono.
- Costi indiretti mese per mese (Fase 3): spese con periodo da–a, previste o sostenute; si ripartiscono solo le sostenute, a mese chiuso (`indirect_runs` tiene l'ultima ripartizione di ogni sede e mese). Prevista → sostenuta e storno sono righe nuove.
- Scelta nota: gli scarti lasciano il costo sulle piante sopravvissute (§5.4), anche se R20 dice diversamente.
- Fitosanitario (`server/services/phyto.ts`): un trattamento vale per l'intero lotto (D2); i prodotti sono i materiali del magazzino `fitosanitari` (sezione `fitosanitario`, giacenza per sede, scarico automatico); niente costi sul lotto; storno con movimenti opposti; i figli non ereditano. Campi normativi solo facoltativi finché non arrivano le direttive.
