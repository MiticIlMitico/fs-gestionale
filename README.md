# FS Gestionale — lotti, magazzino e costi di produzione

Prima bozza funzionante in locale del gestionale descritto in
[`docs/specifiche-magazzino.md`](docs/specifiche-magazzino.md) (copia del documento originale nella radice).

## Avvio

Serve Node 22 o più recente.

```bash
npm install
npm run dev        # API su :3180 + interfaccia su http://localhost:5180
```

Al primo avvio crea `data/gestionale.db` (SQLite) con dati dimostrativi marzo–dicembre 2026.
Utenti demo: `admin` (amministratore), `marco`, `luca`, `giulia`, `sara` con profili diversi;
le password demo sono in `server/seed.ts`.

App da telefono per la serra: http://localhost:5180/m

Per aggiornare una copia già scaricata: `git pull`, `npm install`, `npm run dev`. Per ripartire dai dati demo aggiornati: `npm run seed` (il database precedente resta come `.bak`).

Chi apre il programma per la prima volta trova la **Guida** (menu a sinistra o pulsante «Come si usa» in alto):
cosa fa ogni sezione, in parole semplici. Ogni pagina ha inoltre il riquadro «Come funziona questa pagina», che si può chiudere e riaprire.

## Comandi

| Comando | Cosa fa |
|---|---|
| `npm run dev` | server + interfaccia in sviluppo |
| `npm run seed` | ricrea il database demo (il precedente viene rinominato `.bak`) |
| `npm test` | test delle regole (T1–T16) e di tutte le funzionalità, permessi compresi |
| `npm run typecheck` | controllo TypeScript |
| `npm run build` / `npm start` | build e avvio in produzione su un'unica porta |

## Struttura

- `server/domain` — regole pure: codici lotto/articolo, calcolo costi, permessi
- `server/services` — operazioni (carico, sposta, rinvasa, unisci, trasferisci, storno…), vendite, materiali, costi indiretti, anagrafiche, utenti
- `server/app.ts` — API REST `/api`
- `web/src/pages` — schermate del gestionale; `web/src/mobile` — app da campo

## Principi applicati

- La giacenza non è mai salvata: è sempre la somma dei movimenti.
- Niente si cancella: gli errori si correggono con lo storno dell'operazione.
- Il contatore dei codici lotto è mensile e unico per l'azienda.
- **R27**: il vaso o la ciotola di un lotto coincidono sempre con l'articolo (`V24-…` = vaso ø24, `C20-…` = ciotola ø20). I moduli propongono solo i vasi compatibili (o fanno creare quello mancante) e il server rifiuta gli altri; l'amministratore vede in Home i lotti incoerenti e può correggerli.
- I permessi sono verificati sul server, non solo nell'interfaccia; chi non ha «vedere i costi» non riceve proprio i dati di costo.
- Costi indiretti per sede e **mese di competenza** (una bolletta di più mesi si divide in parti uguali), **previste** o **sostenute**, con situazione ad oggi, grafici e scadenze; a mese chiuso si ripartiscono per **pezzi × giorni** (standard) o per **m² occupati** (solo se tutte le serre usate hanno la superficie); un ricalcolo registra solo la differenza.
- **Quaderno di campagna** (permesso `fitosanitario`): trattamenti per lotto intero (per trattarne una parte si divide prima il lotto), prodotti con giacenza per sede scaricata in automatico, ricette, cronologia e programmazione. I trattamenti non entrano nel costo, si correggono con lo storno e i figli non li ereditano (li vedono come «lotti di origine»).
  - Dati del registro europeo dei trattamenti (superficie, ora di inizio, fase BBCH, n. di registrazione, codice EPPO): facoltativi, con segnalazione di quelli mancanti e completamento tracciato.
  - **Prodotti ammessi**: elenco dei prodotti fitosanitari autorizzati in Italia, fonte [Ministero della Salute](https://www.dati.salute.gov.it/it/dataset/fitosanitari/), licenza IODL 2.0. Si aggiorna dall'app e si corregge a mano.
  - **Export** Excel e PDF dei trattamenti di una sede, da data a data.
  - Il programma aiuta a tenere il registro, ma non certifica la conformità alla normativa.
- **Documenti di vendita** (permesso `vendite`): elenco di DDT e fatture emessi da Vendite con filtri per periodo, cliente e tipo, export CSV per Excel (separatore `;`, BOM UTF-8) e collegamento di più DDT dello stesso cliente a una **fattura differita**, anche esterna (`invoice_ref`, solo anagrafico, con storia in `change_log`). Niente importi né IVA per ora: la colonna facoltativa `unit_price` sulle righe è pronta ma non usata.
- Scelta nota: gli scarti lasciano il loro costo sulle piante sopravvissute (§5.4).
