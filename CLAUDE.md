# FS Gestionale

Gestionale vivaio: anagrafica articoli, lotti, magazzino digitale, costi di produzione.
La fonte di verità del dominio è `docs/specifiche-magazzino.md` (regole R1–R27, test T1–T16): leggerla prima di toccare la logica.

- Stack: Node ≥ 22 con `node:sqlite`, Express 5, tsx; React 19 + Vite + Tailwind 4. Nessun ORM.
- Regole pure in `server/domain`, operazioni in `server/services` (sempre dentro `tx`). Ogni operazione crea una riga `operations` e movimenti; mai UPDATE/DELETE su movimenti o costi: si storna.
- Permessi: `requirePerm` lato server per ogni operazione.
- R27: vaso o ciotola del lotto coincidono sempre con l'articolo (`V14-…` = vaso ø14, `C20-…` = ciotola ø20); controllo in `server/domain/pots.ts`, applicato in `createLot`. Il vaso cambia solo con un rinvaso.
- Migrazioni solo compatibili in `server/db.ts` (ADD COLUMN se manca, tabelle IF NOT EXISTS): un database esistente deve sempre aprirsi.
- Porte: interfaccia 5180 (strictPort), API 3180. Test in `server/tests/`: `rules.test.ts` (T1–T16), `features.test.ts` (funzionalità e permessi), più `pots`, `anagrafiche`, `costs`, `phyto`, `salesDocs`.
- Verifica: `npm run typecheck && npm test`; per la UI controllare a schermo desktop e `/m` a larghezza telefono.
- Costi indiretti mese per mese (Fase 3): spese con periodo da–a, previste o sostenute; si ripartiscono solo le sostenute, a mese chiuso (`indirect_runs` tiene l'ultima ripartizione di ogni sede e mese). Prevista → sostenuta e storno sono righe nuove.
- Scelta nota: gli scarti lasciano il costo sulle piante sopravvissute (§5.4), anche se R20 dice diversamente.
- Fitosanitario (`server/services/phyto.ts`): un trattamento vale per l'intero lotto (D2); i prodotti sono i materiali del magazzino `fitosanitari` (sezione `fitosanitario`, giacenza per sede, scarico automatico); niente costi sul lotto; storno con movimenti opposti; i figli non ereditano. Campi normativi solo facoltativi finché non arrivano le direttive.
- Documenti di vendita (`/documenti-vendita`): elenco DDT e fatture, export CSV, collegamento DDT → fattura differita (`invoice_ref`, solo annotazione in `change_log`). Niente importi né IVA finché non decide il commercialista (`unit_price` predisposto, non usato).
