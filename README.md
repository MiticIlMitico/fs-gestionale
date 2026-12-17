# FS Gestionale — lotti, magazzino e costi di produzione

Prima bozza funzionante in locale del gestionale descritto in
[`docs/specifiche/specifiche-magazzino.md`](docs/specifiche/specifiche-magazzino.md) (l'originale è in `docs/specifiche/originali/`), con i settori parco macchine e registro DDT. Indice dei documenti: [`docs/README.md`](docs/README.md).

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
  Usi in etichetta per prodotto (piante, dosi, interventi, carenza, rientro) confrontati con ogni trattamento; trattamenti anche su piante pronte e sementi; avviso in vendita per i lotti in carenza. Concimazioni, irrigazioni e operazioni si registrano dal computer o da `/m/attivita`, con riepilogo da mandare su WhatsApp.
  - Dati del registro europeo dei trattamenti (superficie serra per serra, ora di inizio, fase BBCH, n. di registrazione, codice EPPO, patentino): facoltativi, con segnalazione di quelli mancanti. Aggiungere un dato è libero, cambiarne uno già scritto richiede un motivo; lo storico si vede in Cronologia.
  - **Azienda e operatori**: dati dell'azienda (CUAA, titolare, CAA), operatori con numero e scadenza del patentino, codici EPPO con proposte controllate su gd.eppo.int.
  - Un prodotto scaduto o revocato il giorno del trattamento è bloccato, salvo motivo scritto. Un trattamento registrato oltre 30 giorni dopo si salva ma resta segnalato.
  - **Prodotti ammessi**: elenco dei prodotti fitosanitari autorizzati in Italia, fonte [Ministero della Salute](https://www.dati.salute.gov.it/it/dataset/fitosanitari/), licenza IODL 2.0. Si aggiorna dall'app e si corregge a mano.
  - **Export** in PDF, Excel, CSV e JSON, da data a data, filtrabile per sede, serra e coltura. Il JSON è un formato del gestionale, non il tracciato AGEA/SIAN.
  - Il programma aiuta a tenere il registro, ma non certifica la conformità alla normativa.
- **Documenti di vendita** (permesso `vendite`): elenco di DDT e fatture emessi da Vendite con filtri per periodo, cliente e tipo, export CSV per Excel (separatore `;`, BOM UTF-8) e collegamento di più DDT dello stesso cliente a una **fattura differita**, anche esterna (`invoice_ref`, solo anagrafico, con storia in `change_log`). Niente importi né IVA per ora: la colonna facoltativa `unit_price` sulle righe è pronta ma non usata.
- **Parco macchine** (`/parco-macchine`, specifica `docs/specifiche/specifiche-parco-macchine.md`): mezzi (`MZ-001`) e attrezzature (`AT-001`) con sede, stato e storico; un contatore a km o a ore con letture, storno e sostituzione; piano di manutenzione (scade al primo tra unità e mesi), interventi da fare, guasti e interventi fatti; scadenze con rinnovo; spese da fattura elettronica XML (anche `.p7m` e `.zip`, una sola volta per documento), documenti a mano e spese senza documento con causale; ogni riga va a uno o più mezzi o è «non parco macchine». Costi mese per mese per competenza o per data del documento, €/km o €/ora, consumi, export Excel e PDF; a trimestre chiuso il totale di ogni sede diventa la voce **Mezzi** dei costi indiretti (si riapre o si sposta una spesa arrivata tardi). Permessi `mezzi_*` e `spese_*`.
- **Registro DDT e spedizioni estero** (`/ddt`, `/spedizioni`, specifica `docs/specifiche/specifiche-registro-ddt.md`): ogni DDT emesso o ricevuto con PDF, causale e righe sui lotti; il DDT di vendita non scala la giacenza, lo fa la fattura da Vendite (anche di più DDT dello stesso cliente); il DDT di trasferimento tra sedi esegue il trasferimento in magazzino; l'arrivo merce registra anche il DDT del fornitore. Annullo con motivo, contestazione, conservazione 10 anni. Per l'estero, fascicolo `SP-anno-numero` con i documenti richiesti dalla **regola del paese** valida alla partenza (UE, Regno Unito prima e dopo il 1° marzo 2028), controllo prima della partenza, scadenze dopo l'arrivo, export per il commercialista. Anagrafica comune di clienti, fornitori, vettori e spedizionieri (`/anagrafiche`).
- **Clienti** (`/clienti`, specifica `docs/specifiche/specifiche-clienti.md`): scheda con storico di vendite, prenotazioni, DDT, spedizioni e modifiche; legende a colori decise dall'azienda con una principale visibile nella scelta del cliente; nota con avviso; unione di doppioni (admin); vendite vecchie da collegare; anche dal telefono (`/m/clienti`).
- **Quaderno, richieste dell'agronomo** (`docs/analisi/modifiche-quaderno-agronomo.md`): rientro in serra calcolato e serre chiuse in Home, motivo e gruppo di avversità, dose strutturata con calcolo dalla miscela, principio attivo ed equivalenti, scorta minima e deroghe, bozza da messaggio (regole locali, nessuna AI a pagamento), fertirrigazione, export «Ultimi 3 anni».
- **Per il commercialista** (`/commercialista`, `docs/analisi/modifiche-commercialista.md`): profilo Commercialista, zip del periodo con cartelle e elenco Excel/CSV, fatture ricevute generali (`/spese`) con stato di registrazione, file della fattura emessa allegato ai DDT, CMR precompilato per l'estero, casi IVA e scrittura FatturaPA lato server, collegamento a un programma di fatturazione solo come interfaccia (chiave in `SECRET_KEY` o `data/secret.key`, mai mostrata).
- Scelta nota: gli scarti lasciano il loro costo sulle piante sopravvissute (§5.4).
