# Specifiche gestionale: clienti (storico, legende a colori, note)

> 17 dicembre 2026 · SF SOLUTION. Scritta a partire dalla richiesta del cliente riportata al §0.
> Le regole hanno il prefisso **CL-R**, i casi di prova **CL-T**. Nei test va citato il numero della regola che verificano.
> Si costruisce sopra l'anagrafica comune `parties`, introdotta dal parco macchine e dal registro DDT. Va quindi sviluppata dopo quel lavoro (ramo `parco-macchine-registro-ddt`) e non in parallelo.

## 0. Richiesta del cliente

Il testo originale arrivato dal cliente:

> Storico Clienti (recapiti, telefono, partita iva) clicchi sul cliente ti escono le ultime interazioni, le ultime vendite. Sono file dei clienti con cui tu hai a che fare, sia le attive sia le passive, se c'è una fattura, in fattura c'è il nome, e quello entra nello storico clienti. Poter per ogni cliente tramite una legenda a colori, in giallo i clienti che pagano puntuale, in rosso quelli che ancora no ecc. Così si capiscono i tipi di clienti ecc. I colori sono personalizzabili, magari con giallo o scelgo qualsiasi altra cosa. Cioè la classifica dei colori per tipo di, il parametro se paga puntuale o meno o se è dedicato alla frutta o altro è qualcosa che decide chi usa il software. E un piccolo spazio dove si può scrivere la nota al cliente. Es. questo cliente quando mandiamo le piante vuole un doppio giro ecc., una nota classica.

I punti della richiesta, divisi uno per uno:

| # | Cosa chiede | Dove si risolve |
|---|---|---|
| 1 | Un elenco dei clienti con recapiti, telefono e partita IVA | §2, §3 |
| 2 | Cliccando su un cliente si vedono le ultime interazioni e le ultime vendite | §4 |
| 3 | Dentro ci sono tutti i soggetti con cui l'azienda lavora, sia dalle fatture emesse (attive) sia da quelle ricevute (passive) | §1.2, §5 |
| 4 | Il nome scritto su una fattura entra da solo nello storico | §5 |
| 5 | Una legenda a colori per tipo di cliente, per esempio giallo per chi paga puntuale e rosso per chi non ha ancora pagato | §6 |
| 6 | Sia i colori sia i criteri (puntualità, settore come la frutta, altro) li decide chi usa il software | §6 |
| 7 | Uno spazio per una nota sul cliente (es. «vuole un doppio giro quando mandiamo le piante») | §7 |

## 1. Principi

1. **Una sola anagrafica.** I clienti sono i soggetti di `parties` con il ruolo cliente. Lo stesso soggetto può essere insieme cliente e fornitore. Non si crea una seconda tabella clienti.
2. **Lo storico non si scrive a mano: si legge.** Le interazioni si raccolgono dai documenti che esistono già: vendite, DDT, prenotazioni, spedizioni, fatture ricevute, modifiche alla scheda. Lo storico non ha una tabella sua di eventi da tenere allineata.
3. **Niente si cancella.** Un cliente non più attivo si archivia. Due schede doppie si uniscono, e la scheda doppia resta archiviata con il rimando a quella giusta. Ogni modifica va in `change_log`, come nel resto del gestionale.
4. **Il colore non è mai da solo.** Accanto a ogni colore c'è sempre il nome della voce («Puntuale», «In ritardo»), così si legge anche a chi non distingue i colori e anche in stampa.
5. **Il gestionale non calcola se un cliente paga puntuale.** Oggi non ha importi, scadenze né incassi: gli importi e l'IVA restano fermi finché non decide il commercialista (vedi `CLAUDE.md`, Documenti di vendita). La voce «Puntuale / In ritardo» la sceglie una persona. Quando ci saranno scadenze e incassi, il gestionale potrà proporre la voce, e la scelta resterà comunque a una persona (§11).

### 1.2 Clienti, fornitori e «storico clienti»

La richiesta dice «sia le attive sia le passive». Lo storico comprende quindi tutti i soggetti che compaiono in un documento:

- chi riceve le fatture e i DDT emessi dall'azienda (clienti);
- chi manda le fatture e i DDT ricevuti (fornitori).

La pagina si chiama **Clienti** e si apre sul filtro *Clienti*. Gli altri filtri sono *Fornitori* e *Tutti*. Scheda, legende e nota funzionano allo stesso modo per tutti i ruoli.

## 2. Dati della scheda

Alla tabella `parties` esistente si aggiungono colonne. La migrazione è compatibile: si usa `ADD COLUMN` solo se la colonna manca.

| Campo | Colonna | Obbligatorio | Controllo |
|---|---|---|---|
| Ragione sociale o nome | `name` (c'è già) | Sì | Non vuoto |
| Partita IVA | `vat` (c'è già) | No | Unica tra le schede non archiviate (indice esistente). Per l'Italia: 11 cifre e cifra di controllo valida; se il controllo fallisce si blocca, salvo conferma esplicita (CL-R3). Per l'estero si scrive con il prefisso del paese |
| Codice fiscale | `tax_code` (c'è già) | No | 16 caratteri (persona) o 11 cifre (società) |
| Indirizzo | `address` (c'è già), più `zip`, `city`, `province` | No | Provincia: sigla di 2 lettere |
| Paese | `country` (c'è già) | Sì, predefinito IT | Sigla di 2 lettere |
| Referente | `contact_person` | No | Testo libero |
| Telefono | `phone` | No | Si salva come scritto. Per il link «chiama» si tolgono spazi e trattini |
| Cellulare | `mobile` | No | Come il telefono |
| Email | `email` | No | Formato email valido |
| PEC | `pec` | No | Formato email valido |
| Codice destinatario SDI | `sdi_code` | No | 7 caratteri alfanumerici, maiuscoli. Si conserva per la futura fatturazione elettronica e oggi non è usato |
| Ruoli | `is_customer`, `is_supplier`, … (ci sono già) | Almeno uno | |
| Nota | `note` (§7) | No | Al massimo 2.000 caratteri |
| Nota come avviso | `note_alert` | No | Vale 0 o 1 (§7.2) |
| Unito in | `merged_into` | No | Rimando alla scheda giusta (§8) |

Il campo libero `contacts` esistente resta, perché i dati vecchi non si perdono. Nella scheda compare come «Altri recapiti».

## 3. Elenco clienti (`/clienti`)

### 3.1 Cosa si vede

Una tabella con:

- **Colore** della voce della legenda principale: un pallino con il nome della voce accanto (§6.3);
- ragione sociale;
- città e provincia;
- telefono, cliccabile;
- partita IVA;
- **ultima interazione**: data e tipo, per esempio «12/03/2027 · DDT 145»;
- **pezzi venduti negli ultimi 12 mesi**;
- un'icona se il cliente ha una nota (al passaggio del mouse si legge la nota).

### 3.2 Filtri e ricerca

- **Ricerca** per nome, partita IVA, città, telefono o email.
- **Ruolo**: Clienti (predefinito), Fornitori, Tutti.
- **Voci delle legende**: uno o più filtri, per esempio «Pagamenti = In ritardo» insieme a «Settore = Frutta».
- **Attività**: tutti; con interazioni negli ultimi 3, 6 o 12 mesi; senza interazioni da più di 12 mesi.
- **Archiviati**: nascosti per impostazione, visibili con una casella.

L'ordine predefinito è per ultima interazione, dalla più recente; si può ordinare anche per nome.

### 3.3 Azioni

- **Nuovo cliente**: apre la scheda vuota.
- **Esporta** in CSV ed Excel, con l'elenco filtrato. Le colonne sono i campi del §2 più una colonna per ogni legenda.
- **Legenda**: in alto, sopra la tabella, si vedono le voci della legenda principale con il loro colore e un link «Gestisci legende» (§6.4).
- **Da collegare**: un contatore che porta alla pagina del §5.3, se ci sono nomi da collegare.

## 4. Scheda cliente (`/clienti/:id`)

### 4.1 Testata

- Il nome e, sotto, le voci di tutte le legende, ciascuna come pastiglia colorata con il nome.
- Il ruolo (Cliente, Fornitore, …).
- I recapiti principali, con azioni rapide: chiama (`tel:`), scrivi (`mailto:`), copia la partita IVA.
- La **nota**, ben visibile in un riquadro (§7). Si modifica sul posto.
- Pulsanti: *Modifica dati*, *Archivia*, *Unisci con…* (solo admin).

### 4.2 Riepilogo

Tre numeri in alto:

- **pezzi venduti** nell'anno in corso e nell'anno precedente;
- **numero di documenti** (vendite e DDT) negli ultimi 12 mesi;
- **ultima vendita**, con data e numero del documento.

Sotto, gli **articoli più venduti** a questo cliente: i primi 5 per pezzi negli ultimi 12 mesi, con link all'articolo.

Gli importi in euro compaiono solo dove il documento li ha già: totale delle fatture ricevute (`expense_docs.total`) e importo della fattura annotata sul DDT (`ddts.invoice_amount`). Gli importi non si sommano e non si stimano finché non ci sono prezzi di vendita.

### 4.3 Schede (tab)

| Tab | Contenuto |
|---|---|
| **Storico** | La linea del tempo di tutte le interazioni (§4.4), dalla più recente |
| **Vendite** | Documenti di vendita (DDT e fatture di `sales_docs`) con righe, pezzi, stato e fattura collegata |
| **DDT e spedizioni** | DDT in uscita e in ingresso del registro, e i fascicoli delle spedizioni estero del cliente |
| **Prenotazioni** | Prenotazioni attive, evase e annullate |
| **Fatture ricevute** | Solo se il soggetto è anche fornitore: documenti di spesa con numero, data e totale |
| **Dati** | Tutti i campi del §2 e lo storico delle modifiche alla scheda (`change_log`) |

Ogni tab vuoto mostra un messaggio chiaro (per esempio «Nessuna prenotazione per questo cliente») e non una tabella vuota.

### 4.4 Storico interazioni

Ogni riga ha data, tipo (con icona), riferimento del documento, un riassunto breve e un link al documento.

| Tipo | Da dove si legge | Riassunto |
|---|---|---|
| Vendita (DDT o fattura) | `sales_docs` + `sales_lines` | «DDT 145 · 3 articoli · 480 pezzi» |
| Vendita annullata | `sales_docs.status = 'annullato'` | «Annullata: DDT 145» |
| DDT registrato | `ddts` (uscita o ingresso) | Causale, colli, stato |
| Spedizione estero | `shipments` | Codice SP, paese, stato |
| Prenotazione | `reservations` | Lotto, pezzi, data di consegna, stato |
| Fattura ricevuta | `expense_docs` | Numero, data, totale |
| Collegamento a fattura | `sales_docs.invoice_ref` / `ddts.invoice_number` | «DDT 145 → fattura 88» |
| Nota modificata | `change_log` su `parties.note` | «Nota aggiornata da Giulia» |
| Voce di legenda cambiata | `change_log` sulle voci | «Pagamenti: da Puntuale a In ritardo» |

Comportamento:

- Si caricano gli ultimi 50 elementi, poi altri 50 con «Mostra altri».
- Filtro per tipo e per periodo.
- Ogni tipo compare solo a chi ha il permesso di vedere quella sezione (CL-R10). Per esempio, le fatture ricevute non si vedono senza il permesso delle spese.

## 5. Come i nomi entrano nello storico

### 5.1 Documenti nuovi

Ogni documento che ha una controparte deve puntare a una scheda di `parties` tramite `party_id`:

- vendite (`sales_docs`);
- prenotazioni (`reservations`);
- DDT (`ddts`, c'è già);
- spedizioni (`shipments`, c'è già);
- fatture ricevute (`expense_docs`, c'è già).

Le colonne mancanti (`sales_docs.party_id`, `reservations.party_id`) si aggiungono con `ADD COLUMN`. Il campo di testo `customer` resta e conserva il nome **come scritto sul documento**.

Nel modulo di vendita, nelle prenotazioni e nei DDT il cliente si sceglie da un menu con ricerca (`ComboBox`). Se il nome non c'è, la voce «Nuovo cliente: …» crea la scheda con il solo nome e il ruolo cliente; il resto si completa dopo. È la stessa logica di `ensureParty`.

### 5.2 Fatture importate

Quando si importa una fattura elettronica XML:

- se è **ricevuta** (oggi dalle spese del parco macchine), il cedente diventa fornitore;
- se è **emessa** (in futuro, dal collegamento con il programma di fatturazione), il cessionario diventa cliente.

Il soggetto si cerca nell'ordine indicato in CL-R2. Se non esiste, si crea con ragione sociale, partita IVA, codice fiscale, indirizzo e codice SDI letti dall'XML.

### 5.3 Dati già presenti («Da collegare»)

Le vendite e le prenotazioni registrate prima di questa funzione hanno solo il nome in testo. Il collegamento procede così:

1. All'avvio, la migrazione confronta ogni nome distinto con le schede, **dopo averlo normalizzato**:
   - minuscole;
   - spazi ripetuti tolti;
   - punteggiatura tolta;
   - forme societarie uniformate: `s.r.l.`, `srl` e `s r l` diventano `srl`, e lo stesso per `snc`, `sas`, `spa`, `ss`.
2. Se il nome normalizzato coincide con **una sola** scheda, il documento si collega da solo.
3. Se non coincide con nessuna scheda, si crea la scheda con quel nome e il ruolo cliente, e il documento si collega.
4. Se coincide con **più schede**, il documento non si collega. Finisce nella pagina **Da collegare**, dove una persona sceglie la scheda giusta.

Il nome scritto sul documento non si modifica mai (CL-R4). Ogni collegamento fatto dalla migrazione o a mano va in `change_log`.

## 6. Legende a colori

### 6.1 Come sono fatte

La richiesta mescola due cose diverse: «paga puntuale o no» e «è dedicato alla frutta». Un solo colore per cliente non basta a dirle entrambe. Per questo ci sono **più legende**, ognuna con le sue voci colorate:

| Legenda (esempio) | Voci (esempio) |
|---|---|
| Pagamenti | Puntuale (giallo) · In ritardo (rosso) · Da verificare (grigio) |
| Settore | Frutta · Garden center · Grossista · Privato |

Le regole delle legende:

- Ogni legenda ha un nome, una descrizione facoltativa, un ordine e uno stato attivo o archiviato.
- Ogni voce ha un nome, un colore, una descrizione facoltativa («paga entro la scadenza da almeno 6 mesi»), un ordine e uno stato attivo o archiviato.
- A un cliente si assegna **al massimo una voce per legenda** (CL-R6). Un cliente può non avere nessuna voce.
- **Una sola** legenda è la **principale** (CL-R7). Il suo colore è quello che si vede nell'elenco e nel menu di scelta del cliente. Le altre si vedono nella scheda e servono come filtri.
- Le legende valgono per tutta l'installazione, non per sede.

### 6.2 Colori

- **10 colori pronti** tra cui scegliere, più un selettore libero (codice esadecimale).
- Il testo sopra il colore (nero o bianco) si sceglie da solo in base al contrasto, perché la pastiglia resti leggibile.
- Se due voci della stessa legenda hanno colori troppo simili, il salvataggio avvisa ma non blocca. Il criterio è una distanza di colore sotto una soglia fissata nel codice.
- Il colore non è mai l'unico segnale: c'è sempre il nome della voce (principio 4). In stampa e nell'export compare il nome.

### 6.3 Assegnare una voce

- Dalla **scheda**: si clicca sulla pastiglia della legenda e si sceglie la voce, oppure «nessuna».
- Dall'**elenco**: si selezionano più clienti con le caselle e si usa *Assegna voce…* per assegnarla a tutti insieme.
- Ogni cambio va in `change_log` con il prima, il dopo, la data e l'utente, e compare nello storico del §4.4. Così si vede anche *da quando* un cliente è «In ritardo».

### 6.4 Gestione legende (`/clienti/legende`)

- Crea, rinomina, riordina e archivia legende e voci.
- Indica la legenda principale.
- **Archiviare una voce** non toglie la voce ai clienti che l'hanno già: la voce resta visibile su di loro con la scritta «archiviata», ma non si può più assegnare a nessun altro (CL-R8).
- **Cancellare** una voce o una legenda è possibile solo se non è mai stata assegnata.
- **Rinominare o cambiare colore** si riflette subito ovunque e va in `change_log`.

### 6.5 Prima installazione

Una legenda inventata non si crea da sola. Se non esiste nessuna legenda, la pagina mostra uno stato vuoto con un pulsante:

- **«Crea la legenda Pagamenti»**, con le voci *Puntuale* (giallo), *In ritardo* (rosso) e *Da verificare* (grigio), cioè l'esempio fatto dal cliente.

Il seed demo crea questa legenda e una legenda «Settore», e le assegna ad alcuni clienti di prova.

## 7. Nota sul cliente

### 7.1 La nota

- Un campo di testo libero, **una sola nota per cliente**, lunga al massimo 2.000 caratteri, con gli a capo conservati.
- Si scrive e si modifica dalla scheda, direttamente nel riquadro, e si salva con un pulsante.
- Ogni modifica va in `change_log`: le versioni precedenti si leggono nel tab *Dati* e nello storico.
- Esempio: «Quando mandiamo le piante vuole un doppio giro di film sul carrello. Consegna solo la mattina.»

### 7.2 Dove compare

Una nota serve solo se la si legge nel momento giusto. La casella **«Mostra come avviso»** (`note_alert`) fa comparire la nota in un riquadro giallo con un'icona quando si sceglie quel cliente in:

- Vendite (nuovo documento);
- registrazione di un DDT;
- nuova prenotazione;
- nuovo fascicolo di spedizione;
- la versione telefono (`/m`), nella scheda del cliente.

L'avviso non blocca nulla: è solo un promemoria (CL-R9). Senza la casella, la nota si vede solo nella scheda e nell'elenco (icona).

### 7.3 Cosa non scrivere

Sotto il campo c'è un testo di aiuto: «Scrivi solo informazioni di lavoro (consegne, imballi, orari, referenti). Non scrivere dati sanitari, giudizi personali o dati che il cliente non vorrebbe leggere.» Una nota è un dato personale quando il cliente è una ditta individuale o un privato, e può essere chiesta in visione.

## 8. Archiviare e unire

- **Archivia**: la scheda sparisce dall'elenco e dai menu di scelta, ma lo storico resta consultabile. Si può riattivare. Serve il permesso `clienti_modifica`.
- **Unisci con…** (solo admin), per due schede che sono lo stesso soggetto:
  1. si sceglie la scheda che resta;
  2. si vede l'anteprima di cosa si sposta: numero di documenti per tipo, voci di legenda e nota;
  3. tutti i `party_id` dei documenti passano alla scheda che resta;
  4. la nota della scheda doppia si **aggiunge** in fondo a quella che resta (non la sostituisce);
  5. se le due schede hanno voci diverse nella stessa legenda, l'admin sceglie quale tenere;
  6. la scheda doppia diventa archiviata con `merged_into`, e chi la apre viene portato a quella giusta.

  Tutto avviene in una sola transazione (`tx`) e ogni spostamento va in `change_log` (CL-R5).
- L'unione **non si annulla** con un pulsante. È un'azione rara e la conferma lo dice chiaramente.

## 9. Utenti e permessi

| Permesso | Cosa permette |
|---|---|
| `clienti` | Vedere elenco, scheda, storico ed export |
| `clienti_modifica` | Creare e modificare schede, scrivere la nota, assegnare voci, archiviare, collegare i nomi «Da collegare» |
| `clienti_legende` | Creare e modificare legende, voci e colori |
| admin | Unire schede (§8) |

Il permesso esistente `vettori` (modifica delle anagrafiche) resta valido per vettori e spedizionieri. Per clienti e fornitori basta `clienti_modifica` oppure `vettori`. Il controllo è `requireAny`, per non togliere niente a chi oggi modifica le anagrafiche.

La creazione rapida di un cliente dal modulo di vendita, dei DDT o delle prenotazioni resta possibile a chi ha il permesso di quella sezione (come `ensureParty` oggi). Si crea solo nome e ruolo.

Il gruppo di permessi **«Clienti»** va aggiunto in `PERMISSION_GROUPS`. Il test delle anagrafiche verifica che ogni chiave stia in un gruppo.

## 10. Versione telefono (`/m`)

- Una ricerca per nome o telefono.
- Una scheda in sola lettura con:
  - colore e voce principale;
  - pulsanti grandi *Chiama* ed *Email*;
  - nota in evidenza;
  - ultime 5 vendite.
- Non si modifica niente dal telefono, tranne la nota, se l'utente ha `clienti_modifica`.

## 11. Cose escluse da questa fase

| Escluso | Perché | Quando |
|---|---|---|
| Calcolo automatico della puntualità nei pagamenti | Mancano importi, scadenze e incassi | Quando il commercialista decide su prezzi, IVA e scadenze. Il gestionale proporrà la voce e una persona la conferma |
| Più indirizzi di consegna per cliente | Non richiesto | Se serve, una tabella `party_addresses` |
| Invio di email o WhatsApp dal gestionale | Non richiesto; WhatsApp Business ha problemi tecnici e di privacy (vedi incontro con il commercialista) | Da valutare a parte |
| Listini e prezzi per cliente | Niente prezzi finché non decide il commercialista | Con la fatturazione |
| Fido, solleciti, partitari | È contabilità: il commercialista ha consigliato di fermarsi alla fattura XML | Fuori dal perimetro |

## 12. Regole

| Regola | Testo |
|---|---|
| **CL-R1** | Un cliente è una scheda di `parties` con `is_customer = 1`. Non esiste una seconda anagrafica clienti |
| **CL-R2** | Quando un documento porta una controparte, la scheda si cerca in quest'ordine: partita IVA normalizzata, poi codice fiscale, poi nome normalizzato (§5.3). Con un solo risultato si collega; con nessuno si crea; con più di uno si chiede a una persona |
| **CL-R3** | Una partita IVA italiana deve avere 11 cifre e cifra di controllo valida. Se il controllo fallisce, il salvataggio chiede conferma esplicita e la conferma va in `change_log`. La partita IVA è unica tra le schede non archiviate |
| **CL-R4** | Il nome scritto su un documento (`customer`, `supplier`) non si modifica mai. Collegare un documento a una scheda cambia solo `party_id` |
| **CL-R5** | Unire due schede sposta tutti i riferimenti, aggiunge la nota della scheda doppia in coda, archivia la scheda doppia con `merged_into` e scrive ogni spostamento in `change_log`, in una sola transazione. Solo admin |
| **CL-R6** | Un cliente ha al massimo una voce per legenda |
| **CL-R7** | C'è al massimo una legenda principale. Impostarne una nuova toglie il ruolo alla precedente |
| **CL-R8** | Una voce archiviata resta sui clienti che l'hanno, ma non si può assegnare. Una voce o una legenda si cancella solo se non è mai stata assegnata (nessuna riga in `change_log` né assegnazione attuale) |
| **CL-R9** | La nota ha al massimo 2.000 caratteri. Con `note_alert = 1` compare come avviso quando si sceglie il cliente in vendite, DDT, prenotazioni e spedizioni, e non blocca mai l'operazione |
| **CL-R10** | Nello storico, un tipo di interazione compare solo se l'utente ha il permesso di vedere la sezione da cui proviene |
| **CL-R11** | Ogni modifica a recapiti, nota, voci di legenda, archiviazione e collegamenti va in `change_log` con il prima e il dopo |
| **CL-R12** | Lo storico e i totali del riepilogo escludono i documenti annullati, ma lo storico mostra l'annullamento come evento a sé |

## 13. Dati (tabelle nuove)

```sql
-- Colonne nuove su parties (ADD COLUMN se mancano)
-- zip, city, province, contact_person, phone, mobile, email, pec, sdi_code,
-- note TEXT, note_alert INTEGER NOT NULL DEFAULT 0, merged_into INTEGER REFERENCES parties(id)

CREATE TABLE IF NOT EXISTS party_legends (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, description TEXT,
  is_main INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, created_by INTEGER REFERENCES users(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS party_legends_main ON party_legends(is_main) WHERE is_main = 1;

CREATE TABLE IF NOT EXISTS party_legend_items (
  id INTEGER PRIMARY KEY, legend_id INTEGER NOT NULL REFERENCES party_legends(id),
  name TEXT NOT NULL, color TEXT NOT NULL, description TEXT,
  sort INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0
);

-- Assegnazione attuale: una riga per cliente e legenda (CL-R6). La storia sta in change_log.
CREATE TABLE IF NOT EXISTS party_legend_values (
  party_id INTEGER NOT NULL REFERENCES parties(id), legend_id INTEGER NOT NULL REFERENCES party_legends(id),
  item_id INTEGER NOT NULL REFERENCES party_legend_items(id),
  set_at TEXT NOT NULL, set_by INTEGER REFERENCES users(id),
  PRIMARY KEY (party_id, legend_id)
);

-- Colonne nuove sui documenti esistenti
-- sales_docs.party_id, reservations.party_id (ADD COLUMN, REFERENCES parties(id))
```

`party_legend_values` è l'unico punto del modulo in cui una riga si sostituisce: è un'**assegnazione**, non un movimento né un costo, e il suo storico completo sta in `change_log`. In questo modulo non ci sono movimenti, giacenze o costi da stornare.

## 14. Dove va il codice

| Parte | File |
|---|---|
| Regole pure: normalizzazione del nome, controllo della partita IVA e del codice fiscale, contrasto e distanza dei colori | `server/domain/parties.ts` |
| Operazioni: scheda, nota, voci, archiviazione, unione, collegamento «Da collegare», storico, riepilogo, export | `server/services/parties.ts` (esistente, da estendere) e `server/services/partyLegends.ts` |
| Migrazione e collegamento dei dati vecchi | `server/db.ts` (`migrateParties`) e una funzione di collegamento richiamata all'avvio, che si può ripetere senza effetti doppi |
| API | `/api/parties` (esistente) più `/api/parties/:id/history`, `/api/parties/:id/summary`, `/api/parties/:id/merge`, `/api/party-legends`, `/api/parties/unlinked` |
| Pagine | `web/src/pages/Customers.tsx` (elenco), `CustomerDetail.tsx` (scheda), `CustomerLegends.tsx` (legende), `CustomerUnlinked.tsx` (da collegare) |
| Componenti riusabili | `LegendPill` (pastiglia colore + nome), `CustomerNoteAlert` (avviso giallo), da usare in Vendite, DDT, Prenotazioni, Spedizioni |
| Navigazione | Voce **Clienti** nel gruppo vendite della `NAV` in `App.tsx`, permesso `clienti` |
| Telefono | Sezione Clienti in `web/src/mobile/MobileApp.tsx` |
| Guida | Paragrafo «Clienti» in `web/src/pages/Guide.tsx` |

Si riusano i componenti già presenti in `web/src/components/ui.tsx`: `PageHeader`, `Tabs`, `ComboBox`, `Badge`, `Modal`, `Empty`, `InfoBox`, `useAction`, `useToast`.

## 15. Casi di prova

| Test | Verifica |
|---|---|
| **CL-T1** (CL-R2) | Una vendita a «Verdi Garden S.r.l.» si collega alla scheda «verdi garden srl». Con due schede «Rossi» il documento finisce in «Da collegare» |
| **CL-T2** (CL-R2) | L'import di una fattura XML ricevuta con partita IVA già presente si collega alla scheda esistente anche se il nome è scritto diverso |
| **CL-T3** (CL-R3) | La partita IVA `01234567890` con cifra di controllo errata chiede conferma; una partita IVA già usata da un'altra scheda attiva è rifiutata |
| **CL-T4** (CL-R4) | Dopo il collegamento, `sales_docs.customer` è identico a prima e cambia solo `party_id` |
| **CL-T5** (CL-R5) | Unendo B in A: i DDT, le vendite e le prenotazioni di B passano ad A, la nota di B è in coda a quella di A, B è archiviata con `merged_into = A`, e un utente non admin riceve 403 |
| **CL-T6** (CL-R6) | Assegnare «In ritardo» a un cliente che è «Puntuale» sostituisce la voce: una sola riga per legenda, e in `change_log` c'è il passaggio |
| **CL-T7** (CL-R7) | Impostare «Settore» come principale toglie il ruolo a «Pagamenti» |
| **CL-T8** (CL-R8) | Una voce archiviata resta sul cliente ma assegnarla a un altro è rifiutato; cancellare una voce mai usata riesce, cancellarne una usata no |
| **CL-T9** (CL-R9) | Una nota di 2.001 caratteri è rifiutata. Con `note_alert = 1` il dettaglio del cliente richiesto dal modulo di vendita contiene l'avviso, e la vendita si emette comunque |
| **CL-T10** (CL-R10) | Un utente con `clienti` ma senza il permesso delle spese non vede le fatture ricevute nello storico |
| **CL-T11** (CL-R12) | Una vendita annullata non conta nei pezzi venduti del riepilogo, ma compare nello storico come «Annullata» |
| **CL-T12** (CL-R11) | Modificare telefono e nota scrive due righe in `change_log` con il valore prima e dopo |
| **CL-T13** (§5.3) | Eseguire due volte il collegamento dei dati vecchi non crea schede doppie né collegamenti doppi |
| **CL-T14** (§9) | Senza `clienti` le API dei clienti rispondono 403; senza `clienti_legende` non si crea una legenda |

## 16. Ordine di lavoro

1. Migrazione: colonne nuove su `parties`, `sales_docs`, `reservations` e tabelle delle legende.
2. Regole pure in `server/domain/parties.ts` con i loro test.
3. Collegamento dei dati vecchi e pagina «Da collegare».
4. Servizi: scheda, nota, legende, voci, storico, riepilogo, unione, export, con i test CL-T1–T14.
5. Scelta del cliente da anagrafica in Vendite, DDT e Prenotazioni, con l'avviso della nota.
6. Pagine: elenco, scheda, legende, da collegare; poi la versione telefono.
7. Seed demo, Guida, `CLAUDE.md`, `docs/README.md`.
8. Verifica: `npm run typecheck && npm test`, build, controllo a schermo su desktop e su `/m` a 375 px.

## 17. Domande aperte per il cliente

Sono domande che non bloccano lo sviluppo: per ognuna c'è un'impostazione predefinita, indicata qui.

1. **Più legende o una sola?** Predefinito: più legende (Pagamenti, Settore…), una principale. Se il cliente ne vuole una sola, basta crearne una.
2. **Chi può cambiare la voce «Pagamenti»?** Predefinito: chiunque abbia `clienti_modifica`. Se deve farlo solo l'amministrazione, si aggiunge un permesso per legenda.
3. **La nota deve comparire anche sul DDT stampato o nel fascicolo?** Predefinito: no, è una nota interna.
4. **Servono più indirizzi di consegna per cliente?** Predefinito: no (§11).
