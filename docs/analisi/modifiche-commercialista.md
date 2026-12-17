# Modifiche dopo l'incontro con il commercialista: fatture, documenti, estero

> 17 dicembre 2026 · SF SOLUTION. Fonte: [`docs/incontri/trascrizioni/commercialista.md`](../incontri/trascrizioni/commercialista.md) (solo in locale).
> Documento di lavoro: dice **cosa cambiare** nelle sezioni esistenti (Vendite, Documenti di vendita, registro DDT e spedizioni, spese) e **dove fermarsi**. Le regole hanno il prefisso **CM-R**, i casi di prova **CM-T**.
> Gli aspetti fiscali sono riportati come li ha detti il commercialista. Quelli segnati *da verificare* vanno confermati con lui prima di sviluppare.

## 1. Cosa ha detto il commercialista, in breve

| # | Punto | Sintesi | Stato nel gestionale |
|---|---|---|---|
| C1 | **Non gestire l'invio allo SDI.** Creare l'XML è facile; il resto no: invio, ricevute, scarti, firma, conservazione a norma, responsabile dell'invio, assistenza quando l'Agenzia delle Entrate è ferma | Costi fissi alti e responsabilità; i grandi lo vendono a 35 € l'anno | Oggi non c'è nessun invio: **coerente** |
| C2 | Se si vuole offrire la fatturazione, **appoggiarsi a chi lo fa già** tramite API, pagando a consumo, così il costo segue le vendite | Partnership invece di sviluppo in casa | Da progettare (§4.5) |
| C3 | La scelta preferita: **ogni azienda collega il proprio programma di fatturazione** (Fatture in Cloud o un altro) con un pulsante | «più semplice, ma anche più potente»; non lega il gestionale a un solo fornitore | Da progettare (§4.5) |
| C4 | Per il vivaio la cosa quotidiana sono le **cessioni intracomunitarie**: dallo scarico del magazzino al **DDT**, al **CMR**, alla **fattura** | Il CMR prova l'uscita dall'Italia e giustifica l'esenzione IVA | **C'è in parte**: registro DDT e fascicoli spedizione con CMR firmato e fattura di cessione intracomunitaria. Manca la **stampa del CMR** |
| C5 | In un controllo verificano: **CMR**, **pagamento con bonifico** (o un altro documento che attesti l'operazione), **copia della fattura** | | Il bonifico **manca** tra i documenti del fascicolo UE |
| C6 | Al cliente estero arriva una **copia di cortesia** leggibile della fattura (PDF), perché lo SDI non arriva fuori dall'Italia | | Manca il PDF della fattura nel fascicolo e nella vendita |
| C7 | Al commercialista servono **tutte le fatture, emesse e ricevute, di qualsiasi tipo**: piante comprate e vendute, imballaggi, fitosanitari, visite mediche degli operai… | «tutto ciò che entra e tutto ciò che esce» | **C'è in parte**: fatture ricevute XML solo per il parco macchine (`expense_docs`); per le vendite si annota solo numero e data |
| C8 | Un **accesso commercialista**: un utente che vede solo fatture e documenti e li scarica | Come fanno Aruba e Fatture in Cloud | Si può già fare con un profilo, ma serve una pagina dedicata |
| C9 | **Prima nota** e **contabilità semplificata o ordinaria**: nell'ordinaria ogni movimento di denaro deve trovare un documento | Il regime si sceglie all'installazione | **Non c'è**, e il commercialista consiglia di **non** farla ora (§5) |
| C10 | Casi di fattura che complicano: **non imponibile art. 41** (cessione intracomunitaria), **IVA al 10%**, **autofattura** quando si compra da un produttore agricolo esonerato, **Pubblica Amministrazione** (firma digitale, campi obbligatori, rifiuto) | «fare una fattura semplice è facile, il resto no» | Da considerare solo se si genera l'XML (§4.6) |
| C11 | Le fatture ricevute arrivano elettronicamente al **codice destinatario** dell'azienda, cioè al server del programma di fatturazione | Il codice di TeamSystem/Fatture in Cloud citato a memoria: *da verificare* | Si importano a mano (XML, p7m, zip) solo nelle spese del parco macchine |
| C12 | **Definire i limiti** del prodotto: cosa fa e dove si ferma. Esempio: un pacchetto con fitosanitario, magazzino e fatturazione, e la contabilità in futuro come modulo a parte | Mercato molto concorrenziale: conta anche il prezzo | Nota di prodotto (§7) |

Quello che ha già visto gli è sembrato una buona base: Documenti di vendita con «collega a fattura» ed export CSV.

## 2. Decisione di perimetro

| Il gestionale fa | Il gestionale non fa |
|---|---|
| Registra vendite, DDT, CMR e fascicoli spedizione | Invio allo SDI, ricevute, scarti |
| Archivia **tutte** le fatture emesse e ricevute (XML e PDF) con i documenti collegati | Conservazione sostitutiva a norma |
| Prepara i dati della fattura e li **passa al programma di fatturazione** dell'azienda (fase 2) | Firma digitale, fatture verso la PA |
| Dà al commercialista un accesso in lettura e gli export | Prima nota, partitari, bilancio, F24 |

Questo conferma la regola già scritta in `CLAUDE.md` e nel registro DDT: «il gestionale registra, non emette». Gli importi e l'IVA sulle vendite restano fermi finché il commercialista non risponde alle domande del §8 (`unit_price` è predisposto e non usato).

## 3. Priorità

| Fase | Modifiche | Dipende da |
|---|---|---|
| **1 – subito** | §4.1 Accesso commercialista · §4.2 Archivio di tutte le fatture ricevute · §4.3 Allegati della fattura nelle vendite · §4.4 CMR e prove della cessione UE | Nulla di nuovo: usa tabelle e upload che ci sono già |
| **2 – dopo** | §4.5 Collegamento al programma di fatturazione | Prezzi e IVA decisi (§8), scelta del primo programma da collegare |
| **3 – solo se serve** | §4.6 XML della fattura generato dal gestionale | Un cliente senza programma di fatturazione |
| **Fuori** | §5 Prima nota e contabilità | Decisione di prodotto futura |

## 4. Modifiche

### 4.1 Accesso commercialista (fase 1)

1. **Profilo predefinito «Commercialista»** nel seed base, non solo nel demo, in **sola lettura**:
   - documenti di vendita;
   - registro DDT e fascicoli;
   - fatture ricevute (§4.2);
   - costi;
   - export.

   Non ha nessun permesso che crea, modifica o storna. Si assegna a un utente come gli altri profili.
2. **Pagina «Per il commercialista»** (`/commercialista`), visibile con il permesso nuovo `commercialista`. Contiene:
   - **Periodo** (mese, trimestre, anno, da–a) e sede;
   - **Fatture emesse**: documenti di vendita con fattura collegata (numero, data, cliente, file allegato sì/no) e DDT ancora da fatturare;
   - **Fatture ricevute**: tutte, con categoria, fornitore e totale, e lo stato «da registrare / registrata» (c'è già in `expense_docs.accounting_status`);
   - **Documenti mancanti**: fatture senza file, cessioni UE senza CMR firmato o senza prova del pagamento (§4.4);
   - **Scarica tutto**: un file zip del periodo, con le cartelle `emesse/`, `ricevute/` e `ddt/` (XML e PDF originali, nominati `AAAA-MM-GG_numero_controparte.ext`), e un `elenco.csv` e un `elenco.xlsx` di riepilogo.
3. Il commercialista può segnare una fattura ricevuta come «registrata», così vede cosa ha già preso. Per questo serve il permesso `commercialista_registra`. È l'unica scrittura concessa e va in `change_log`.
4. Ogni download dello zip si registra: chi, quando e quale periodo (CM-R1). Così si sa cosa è già stato passato.

### 4.2 Archivio di tutte le fatture ricevute (fase 1)

Oggi `expense_docs` con import XML, p7m e zip esiste solo per il parco macchine. Diventa l'**archivio unico delle fatture ricevute**.

1. Le **categorie di spesa** diventano generali. Alle categorie del parco macchine si aggiungono:
   - Piante e talee;
   - Vasi e materiali di coltivazione;
   - Imballaggi;
   - Prodotti fitosanitari;
   - Concimi;
   - Trasporti;
   - Utenze;
   - Servizi e consulenze;
   - Visite mediche e sicurezza;
   - Altro.

   Le categorie si modificano dall'admin.
2. La pagina **Spese** esce dal menu del parco macchine ed è nel gruppo amministrazione:
   - una fattura ricevuta si carica (XML, p7m, zip con più fatture, PDF per le fatture non elettroniche) e si assegna a una categoria;
   - le righe che riguardano i mezzi si assegnano ancora ai mezzi, come oggi (PM-R19); le altre restano `not_fleet`.
3. **Collegamenti**:
   - una fattura ricevuta si collega al **ricevimento** merce (operazione di acquisto) e al **DDT in ingresso** del registro, per ritrovare la merce dalla fattura e la fattura dalla merce;
   - per i materiali (vasi, terriccio, fitosanitari), il prezzo della riga può proporre l'«ultimo prezzo» del materiale, ma non lo cambia da solo (CM-R3).
4. **Doppioni**: la stessa fattura (fornitore, numero, anno) non entra due volte. C'è già: `UNIQUE (supplier_id, number, year)`.
5. Il fornitore letto dall'XML entra nell'anagrafica comune (`ensureParty`) e quindi nello storico del soggetto. Vedi [`specifiche-clienti.md`](../specifiche/specifiche-clienti.md) §5.2.

### 4.3 Fattura allegata nelle vendite (fase 1)

Oggi **Documenti di vendita** salva solo il numero e la data della fattura che chiude il DDT (`invoice_ref`, `invoice_date`). Le modifiche:

1. Si può **allegare il file della fattura**: XML, PDF o p7m, con la tabella `attachments` esistente e `object_type = 'sales_doc'`.
2. Se si allega l'XML, numero, data, cliente e totale **si leggono dal file** (`parseFatturaPA` c'è già, va esteso alle fatture emesse) e si confrontano con quanto scritto. Se non coincidono, il gestionale avvisa.
3. Una fattura può chiudere **più DDT**. Si collegano tutti in un colpo dall'elenco, selezionandoli.
4. Il filtro **«DDT da fatturare»** mostra i DDT di vendita del mese precedente ancora senza fattura (stesso criterio dell'avviso DDT-R7).
5. Per le vendite all'estero, la fattura allegata alla vendita compare anche nel fascicolo della spedizione come documento «Fattura di cessione intracomunitaria» o «Fattura commerciale», senza caricarla due volte (CM-R4).

### 4.4 CMR e prove della cessione intracomunitaria (fase 1)

Il commercialista mette al centro il percorso **scarico → DDT → CMR → fattura** e le prove dell'uscita dall'Italia.

1. **Stampa del CMR** dal DDT o dal fascicolo. È un PDF precompilato con i dati che ci sono già:
   - mittente (azienda e sede di carico);
   - destinatario e luogo di consegna;
   - vettore e luogo e data di presa in carico;
   - colli, aspetto dei beni, peso lordo;
   - documenti allegati (numero del DDT, numero dei passaporti).

   Le caselle per firme e timbri restano vuote. Il CMR **non va inviato** a nessuno (lo ha detto il commercialista): si stampa, viaggia con la merce, torna firmato e si carica nel fascicolo come «CMR firmato», che è già un documento della regola UE.
   - Numero del CMR: progressivo per anno (`CMR-AAAA-NNN`), oppure il numero del vettore se è lui a emetterlo.
   - Formato: lo schema standard della lettera di vettura internazionale. Che il modello sia accettabile va verificato con il commercialista e con un vettore.
2. **Prova del pagamento**: alla regola UE (`COUNTRY_RULES`) si aggiunge il documento **«Prova del pagamento (bonifico)»**, di tipo nuovo `bonifico`, momento «dopo», base «data documento». Va deciso con il commercialista se obbligatorio o facoltativo (§8). Si carica la contabile del bonifico.
3. **Copia di cortesia** (C6): nel fascicolo, il pulsante «Copia di cortesia per il cliente» scarica il PDF della fattura allegata. Il gestionale **non** la invia: niente email dal gestionale in questa fase.
4. **Controllo della cessione UE**: il fascicolo di un paese UE è «completo» solo con DDT, fattura, CMR firmato e, se obbligatoria, la prova del pagamento. Usa la logica esistente dei documenti obbligatori (DDT-R13), non serve codice nuovo.
5. *Da verificare*: se applicare anche le prove previste dall'art. 45-bis del Reg. UE 282/2011 (due documenti di trasporto non contraddittori, o uno solo più un documento di pagamento o assicurazione). La tabella delle regole per paese le gestisce già: basta aggiungere i documenti.

### 4.5 Collegamento al programma di fatturazione (fase 2)

La soluzione scelta durante l'incontro: **un pulsante «Collega il tuo programma di fatturazione»**. Ogni azienda usa il suo e se ne occupa il programma. Il gestionale non diventa responsabile dell'invio e non paga un fornitore per tutti.

1. **Interfaccia unica** nel codice, `server/services/invoicing/`, con un adattatore per ogni programma. Ogni adattatore espone:
   - `connect` (autorizzazione dell'azienda);
   - `createDraft` (crea la fattura in bozza a partire da una vendita o da uno o più DDT);
   - `getStatus` (stato SDI: inviata, consegnata, scartata con motivo);
   - `listReceived` (fatture ricevute da importare nell'archivio del §4.2).
2. **Primo adattatore**: Fatture in Cloud, perché è quello più usato secondo il commercialista. *Da verificare prima*: API disponibili, autorizzazione, limiti e **costo** per l'azienda e per noi.
3. **Il gestionale crea solo bozze** (CM-R5). La fattura si controlla e si invia dal programma di fatturazione, dove ci sono numerazione, firma e invio. Il gestionale rilegge numero, data, stato SDI e PDF, e li collega alla vendita (§4.3).
4. **Credenziali**: le chiavi o i token del collegamento si salvano cifrati e non compaiono mai nell'interfaccia né nei log («presente (mascherata)»). Si scollega con un pulsante.
5. **Se il collegamento non c'è** o il programma non risponde, tutto continua a funzionare come in fase 1: si allega il file a mano.

### 4.6 XML della fattura generato dal gestionale (fase 3, solo se serve)

Solo per un'azienda che non ha nessun programma di fatturazione. Il gestionale produce il **file XML FatturaPA** da scaricare e caricare dove l'azienda vuole (portale dell'Agenzia delle Entrate o intermediario). **Non lo invia** (C1).

- Casi da gestire, e **solo questi**, come suggerito dal commercialista:
  1. cessione in Italia con IVA;
  2. cessione intracomunitaria non imponibile art. 41;
  3. *da verificare*: autofattura per acquisto da produttore agricolo esonerato.
- Esclusa la fattura verso la Pubblica Amministrazione.
- Aliquote, nature IVA e diciture **non si inventano**: arrivano dalle risposte del commercialista (§8) e vanno in una tabella modificabile dall'admin.
- Il file generato si rilegge con `parseFatturaPA` nei test, per controllare che sia coerente (CM-T8).

## 5. Fuori perimetro: prima nota e contabilità

Il commercialista ha spiegato la differenza:

- **contabilità semplificata**: costi e ricavi;
- **contabilità ordinaria**: anche i flussi di denaro; ogni movimento deve avere un documento, perché poi si fa il bilancio.

Il suo consiglio è di **fermarsi alla fattura** («non è un programma di contabilità»).

Si fa solo questo:

- **Impostazione** in Impostazioni azienda (`settings.company`) del **regime contabile** (semplificata o ordinaria) e del **regime IVA**. Il regime IVA agricolo speciale va chiesto al commercialista (§8). Oggi l'impostazione è solo informativa: si mostra nella pagina del commercialista e nell'export. Serve a non dover cambiare la struttura dopo.
- In futuro, come modulo a parte, un **registro incassi** legato alle fatture emesse. Darebbe anche la puntualità dei pagamenti dei clienti, che oggi si segna a mano (vedi [`specifiche-clienti.md`](../specifiche/specifiche-clienti.md) §1 e §11).

## 6. Cose escluse

| Escluso | Perché |
|---|---|
| Accreditamento SDI, invio diretto e codice destinatario nostro | C1: costi, responsabilità e assistenza fuori portata |
| Conservazione a norma | La fa il programma di fatturazione o l'intermediario |
| Fatture verso la PA | Firma digitale e regole dedicate (C10) |
| F24, scadenze fiscali, buste paga | Sono lavoro dello studio del commercialista |
| Contratti dei dipendenti agricoli (novità citate) | Tema interessante per il futuro, fuori da fatture e documenti |
| Notifiche via email o WhatsApp | Non richieste. Il commercialista ha citato servizi email a basso costo e i problemi di privacy di WhatsApp Business: da valutare a parte |

## 7. Note di prodotto (non sono modifiche al codice)

- **Moduli**: l'idea emersa è vendere a pacchetti (quaderno fitosanitario, magazzino, documenti e fatture) e aggiungere moduli dopo. Il codice è già diviso per permessi e gruppi di menu: un modulo spento potrebbe essere un gruppo di permessi non assegnabile. Va pensato quando si prepara la versione per altre aziende.
- **Concorrenza**: il commercialista conosce un'azienda informatica di Modica con un prodotto per aziende agricole. Il nome è da cercare per confrontarlo.
- **Prezzo**: il costo dei servizi esterni (fatturazione, eventuale intelligenza artificiale) deve essere a consumo, perché segua le vendite e non pesi come costo fisso (C2).
- Il commercialista ha offerto di rivedere il prodotto quando sarà più avanti e di girare i link dei servizi di fatturazione via API che aveva valutato.

## 8. Domande per il commercialista

Da fare prima delle fasi 2 e 3.

1. **Aliquote e diciture** sulle vendite di piante ornamentali, in Italia e all'estero: quali aliquote, quale natura e quale dicitura per la non imponibilità art. 41?
2. **Regime IVA**: le aziende tipo (vivai) sono in regime speciale agricolo o ordinario? Cambia qualcosa su cosa deve stare in fattura?
3. **Autofattura** per acquisti da produttori agricoli esonerati: va gestita dal gestionale o resta al programma di fatturazione?
4. **Prove della cessione UE**: la prova del pagamento va resa obbligatoria nel fascicolo? Si aggiungono le prove dell'art. 45-bis Reg. UE 282/2011?
5. **CMR**: il modello stampato dal gestionale va bene, o di solito lo compila il vettore?
6. **Zip per il commercialista**: struttura e nomi dei file del §4.1 vanno bene? Che periodicità gli serve (mensile, trimestrale)?
7. **Servizi di fatturazione via API**: quali aveva valutato? (Aveva detto di mandare i link.)

## 9. Regole

| Regola | Testo |
|---|---|
| **CM-R1** | Ogni download dello zip del commercialista registra utente, data e periodo. Il profilo Commercialista non ha permessi che creano, modificano o stornano, tranne segnare una fattura ricevuta come registrata |
| **CM-R2** | Una fattura ricevuta (fornitore, numero, anno) entra una sola volta nell'archivio, da qualsiasi sezione arrivi (spese, parco macchine, collegamento) |
| **CM-R3** | Collegare una fattura ricevuta a un acquisto non cambia costi né prezzi già registrati. Una differenza si segnala; la correzione resta una scelta di una persona, con storno se riguarda i costi |
| **CM-R4** | Un file si carica una volta sola. La fattura allegata alla vendita è la stessa che compare nel fascicolo della spedizione collegata |
| **CM-R5** | Il collegamento al programma di fatturazione crea solo bozze. Il gestionale non invia fatture allo SDI e non le numera |
| **CM-R6** | Le credenziali del collegamento si salvano cifrate e non compaiono mai in API, interfaccia o log |
| **CM-R7** | Il fascicolo di una cessione UE è completo solo con i documenti obbligatori della regola del paese, compresi CMR firmato e, se obbligatoria, prova del pagamento |

## 10. Casi di prova

| Test | Verifica |
|---|---|
| **CM-T1** (CM-R1) | Un utente con profilo Commercialista scarica lo zip di gennaio e il download è registrato. Se prova a emettere una vendita o stornare un DDT riceve 403 |
| **CM-T2** (§4.1) | Lo zip di un mese contiene tutte le fatture emesse e ricevute del mese, con i nomi nel formato previsto, e `elenco.csv` con una riga per file |
| **CM-T3** (CM-R2) | La stessa fattura XML caricata dalle spese generali e dal parco macchine viene rifiutata la seconda volta |
| **CM-T4** (§4.2) | Una fattura di imballaggi senza righe per i mezzi entra nell'archivio con categoria «Imballaggi» e non compare nei costi dei mezzi |
| **CM-T5** (§4.3) | Allegando l'XML di una fattura a un DDT di vendita, numero e data si leggono dal file. Se il cliente nel file è diverso da quello del DDT, compare un avviso |
| **CM-T6** (§4.4) | Il PDF del CMR di un DDT verso l'Olanda contiene mittente, destinatario, vettore, colli e numero del DDT |
| **CM-T7** (CM-R7) | Un fascicolo UE senza CMR firmato non è completo; con CMR firmato e, se obbligatoria, la prova del pagamento lo diventa |
| **CM-T8** (§4.6) | L'XML generato per una cessione art. 41 si rilegge con `parseFatturaPA` con stessi totali, partita IVA del cliente e nessuna IVA |
| **CM-T9** (CM-R5, CM-R6) | Con un adattatore finto, `createDraft` crea una bozza e non chiama nessun invio; la risposta dell'API sul collegamento non contiene il token |

## 11. Ordine di lavoro

1. **Fase 1**:
   - profilo e pagina del commercialista con zip;
   - archivio generale delle fatture ricevute, con le categorie nuove e Spese spostata fuori dal parco macchine;
   - allegati della fattura nelle vendite;
   - stampa del CMR e documento «Prova del pagamento» nella regola UE.

   Test CM-T1–T7.
2. Risposte del commercialista (§8). Si aggiornano questo documento e `CLAUDE.md`.
3. **Fase 2**: interfaccia del collegamento e adattatore Fatture in Cloud, dopo aver verificato API e costi (da mostrare a Francesco prima). Test CM-T9.
4. **Fase 3**, solo se richiesta: generazione dell'XML. Test CM-T8.
5. Guida, seed demo (profilo Commercialista con un utente di prova), `docs/README.md`.
6. Verifica: `npm run typecheck && npm test`, build, controllo a schermo su desktop e su `/m` a 375 px.
