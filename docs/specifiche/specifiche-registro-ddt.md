# Specifiche gestionale: registro DDT e spedizioni estero

> 14 dicembre 2026 · SF SOLUTION. Trascrizione fedele del PDF in `docs/specifiche/originali/Specifiche gestionale registro DDT e spedizioni estero.pdf`.
> Le note «**Nel gestionale**» (in fondo, §12) dicono come il documento è stato applicato al software esistente.

Questo documento descrive il settore registro DDT e spedizioni estero del gestionale. Registra tutti i DDT in ingresso e in uscita e raccoglie, per ogni spedizione all'estero, i documenti che servono e le loro scadenze. Usa le stesse sedi (`IT-001`, `IT-002`), gli stessi utenti e lo stesso storico modifiche del documento magazzino e del documento parco macchine. Le regole hanno il prefisso DDT-R, i test DDT-T.

Paesi esteri gestiti oggi: Olanda (paese UE) e Regno Unito (paese extra UE). Gli altri paesi si aggiungono dalla tabella delle regole per paese (§4), senza toccare il codice.

## 1. Principi

1. **Il gestionale registra, non emette.** I DDT si emettono con il programma che l'azienda usa già. Qui si registrano i dati e si allega il PDF. Lo stesso vale per fattura, dichiarazione doganale, Intrastat e certificato fitosanitario: il gestionale conserva numero, data, file e stato.
2. **Ogni spedizione all'estero è un fascicolo.** Il fascicolo raccoglie DDT, CMR, fattura del vettore, certificati e prove di arrivo o di uscita. Il fascicolo è completo solo quando ha tutti i documenti obbligatori per quel paese.
3. **I documenti richiesti li decide la tabella del paese.** Quando una regola cambia (per esempio il Regno Unito dal 1° marzo 2028) l'admin cambia la tabella e basta. Ogni regola ha una data di inizio e una di fine.
4. **Niente si cancella, si annulla.** Un DDT sbagliato si annulla con un motivo e resta nel registro. È la stessa regola del magazzino e del parco macchine.
5. **Il registro non muove la giacenza.** Le righe del DDT si collegano ai lotti del magazzino, ma i movimenti li fanno il ricevimento e la fatturazione, come già scritto nel documento magazzino.
6. **Lavora l'ufficio.** Le registrazioni si fanno da computer. Gli avvisi restano dentro il gestionale.

## 2. Registro DDT

Il registro contiene ogni DDT, in ingresso o in uscita, con le sue righe, il PDF allegato e uno stato. Un DDT si cerca per numero, data, cliente o fornitore, articolo, lotto, paese e sede.

### 2.1 Direzione e causale

| Direzione | Causale | Chi emette il DDT | Esempio |
|---|---|---|---|
| Uscita | Vendita | Azienda | Carrelli CC a un garden center |
| Uscita | Trasferimento tra sedi | Azienda | Lotto da IT-001 a IT-002 |
| Uscita | Reso a fornitore | Azienda | Vasi ø5 difettosi |
| Uscita | Conto visione o omaggio | Azienda | Campioni a un cliente |
| Ingresso | Acquisto | Fornitore | Vasi ø5 di piante, vasi, terriccio |
| Ingresso | Reso da cliente | Cliente | Piante rifiutate alla consegna |
| Ingresso | Trasferimento tra sedi | Azienda | Lo stesso DDT di uscita visto dalla sede di arrivo |

L'admin può aggiungere causali. Un trasferimento tra sedi si registra una sola volta, in uscita: la sede di arrivo lo vede nell'elenco dei DDT in arrivo senza registrarlo di nuovo.

### 2.2 Campi del DDT

| Campo | Obbligatorio | Note |
|---|---|---|
| Direzione, causale | Sì | Vedi §2.1 |
| Numero e data del DDT | Sì | Come stampati sul documento. In uscita il numero viene dal programma che lo emette |
| Sede | Sì | Sede di partenza (uscita) o di arrivo (ingresso) |
| Controparte | Sì | Cliente, fornitore o sede. Anagrafica comune con la fatturazione |
| Destinazione | Sì | Indirizzo e paese di consegna, se diverso dalla sede del cliente |
| Data di inizio trasporto | Sì | Può essere diversa dalla data del DDT |
| Trasporto a cura di | Sì | Mittente, destinatario o vettore |
| Vettore | Se c'è | Anagrafica vettori: ragione sociale, partita IVA, paese |
| Colli, peso lordo, aspetto dei beni | No | Carrelli CC, pianali, bancali |
| Righe | Sì, almeno una | Vedi §2.3 |
| PDF del DDT | Sì | Scansione o PDF originale. Altri allegati ammessi |
| Fascicolo spedizione | Solo estero | Vedi §3 |
| Riferimento fattura | No | Numero e data della fattura che chiude il DDT |
| Note | No | |

Il gestionale non permette due DDT in uscita con stesso numero e stesso anno. In ingresso non permette due DDT con stesso fornitore, numero e anno.

### 2.3 Righe e legame con il magazzino

Ogni riga ha: articolo (o materiale, per vasi e terriccio), quantità, unità di misura, lotto o lotti di provenienza o di arrivo, codice del passaporto delle piante se presente (§5).

- **Ingresso piante:** al ricevimento ogni riga del DDT crea uno o più lotti, come già previsto nel documento magazzino. Il ricevimento e la registrazione del DDT sono la stessa maschera: si compila una volta sola.
- **Ingresso materiali:** la riga carica il magazzino materiali di quella sede (vasi, vassoi, terriccio e così via).
- **Uscita per vendita:** la riga indica articolo e lotto. Il registro non scala la giacenza: la scala la fatturazione. Se l'utente indica un lotto, la fatturazione lo propone già scelto.
- **Uscita per trasferimento:** la riga è legata al movimento di trasferimento del magazzino che crea il lotto figlio nella sede di arrivo.

### 2.4 Stati

| Stato | Quando |
|---|---|
| Registrato | Dati e PDF inseriti |
| Fatturato | È collegata la fattura (in uscita) o la fattura del fornitore (in ingresso) |
| Contestato | Solo ingresso: merce mancante o danneggiata, con nota |
| Annullato | DDT sbagliato o spedizione non partita. Serve un motivo. Il DDT resta nel registro |

Un DDT in uscita per vendita che a fine mese non è ancora fatturato genera un avviso (§6): la fattura differita va emessa entro il 15 del mese successivo.

## 3. Fascicolo spedizione

Ogni spedizione verso un paese diverso dall'Italia apre un fascicolo con codice `SP-AAAA-NNN` (anno di partenza, contatore annuale). Il fascicolo raccoglie i DDT di quella spedizione e tutti gli altri documenti. Le spedizioni in Italia non hanno fascicolo: basta il DDT.

### 3.1 Dati del fascicolo

| Campo | Note |
|---|---|
| Codice SP-AAAA-NNN | Assegnato dal gestionale, non cambia mai |
| Paese di destinazione | Decide quali documenti servono (§4) |
| Cliente e indirizzo di consegna | Dalla stessa anagrafica dei DDT |
| DDT collegati | Uno o più. Un DDT appartiene a un solo fascicolo |
| Vettore | Il trasportatore incaricato e pagato dall'azienda |
| Data di partenza prevista ed effettiva | La data effettiva fa partire le scadenze |
| Data di arrivo | Inserita quando arriva il CMR firmato o la conferma del cliente |
| Spedizioniere doganale | Solo extra UE. Nome e contatti |
| Documenti | Uno per ogni documento richiesto dalla regola del paese, più quelli aggiunti a mano |

### 3.2 Documenti del fascicolo

Quando si sceglie il paese, il gestionale crea l'elenco dei documenti richiesti dalla regola valida alla data di partenza. Ogni documento ha:

- tipo (per esempio CMR, certificato fitosanitario, MRN);
- numero e data, quando ci sono;
- file allegato;
- scadenza calcolata dalla regola (§4);
- stato: mancante, ricevuto, non necessario (con motivo, solo utenti autorizzati).

### 3.3 Stati del fascicolo

| Stato | Quando |
|---|---|
| In preparazione | Fascicolo aperto, merce non ancora partita |
| In viaggio | Data di partenza effettiva inserita |
| Consegnato | Data di arrivo inserita |
| Completo | Tutti i documenti obbligatori sono ricevuti o segnati non necessari |
| Annullato | Spedizione non partita. Serve un motivo |

Un fascicolo non può passare a "In viaggio" se manca un documento che la regola chiede prima della partenza (per esempio il certificato fitosanitario per il Regno Unito). Un utente autorizzato può forzare il passaggio scrivendo un motivo.

## 4. Regole per paese

Una tabella, modificabile solo dall'admin, dice per ogni paese o gruppo di paesi quali documenti servono, se sono obbligatori, quando vanno prodotti e con quale scadenza. Ogni regola ha *valida dal* e *valida al*: il fascicolo usa la regola valida alla data di partenza. Le regole qui sotto sono quelle iniziali, verificate sulle fonti del §11 al 14 dicembre 2026. Le scadenze segnate "interna" non sono di legge: sono un promemoria che l'admin può cambiare.

### 4.1 Italia

| Documento | Obbligatorio | Quando | Scadenza |
|---|---|---|---|
| DDT | Sì | Prima dell'inizio del trasporto | Conservazione 10 anni |
| Fattura (riferimento) | Sì, per le vendite | Fattura differita | Entro il 15 del mese successivo alla consegna |
| Passaporto delle piante | Sì, se il cliente è un operatore professionale | Sull'unità di vendita, prima dello spostamento | Registrazioni conservate almeno 3 anni |

### 4.2 Paesi UE (oggi: Olanda)

Trasporto organizzato dall'azienda con un vettore che le fattura il servizio. Nessuna dogana.

| Documento | Obbligatorio | Quando | Scadenza |
|---|---|---|---|
| DDT | Sì | Prima della partenza | |
| Controllo VIES della partita IVA del cliente | Sì | Prima della partenza, stampato e allegato | Data del controllo non successiva alla partenza |
| Passaporto delle piante | Sì | Sull'unità di vendita | 3 anni |
| CMR firmato dal destinatario | Sì | Torna dopo la consegna | Interna: avviso a 30 giorni dalla partenza |
| Fattura del vettore | Sì | Dopo il trasporto | Interna: avviso a 60 giorni dalla partenza |
| Fattura di cessione intracomunitaria (riferimento) | Sì | Senza IVA, con partita IVA del cliente | Entro il 15 del mese successivo |
| Intrastat cessioni (riferimento e ricevuta) | Sì | Lo invia chi tiene la contabilità | Entro il 25 del mese dopo il periodo. Mensile se in uno dei 4 trimestri precedenti le cessioni UE superano 50.000 €, altrimenti trimestrale |

Con il trasporto a carico dell'azienda la prova dell'arrivo è data da due documenti indipendenti, per esempio il CMR firmato e la fattura del vettore (art. 45-bis Reg. UE 282/2011). Se in futuro il trasporto lo organizzasse il cliente, serve in più la sua dichiarazione scritta di ricevimento entro il 10 del mese successivo alla consegna: la regola va aggiunta per quel caso.

### 4.3 Regno Unito (Gran Bretagna), regola valida fino al 29 febbraio 2028

Per il Regno Unito le piante da impianto in arrivo dall'UE sono ad alto rischio: servono certificato fitosanitario e pre-notifica per ogni spedizione. C'è la dogana in uscita dall'UE e in entrata nel Regno Unito.

| Documento | Obbligatorio | Chi lo fa | Quando | Scadenza |
|---|---|---|---|---|
| DDT | Sì | Azienda | Prima della partenza | |
| Fattura commerciale e packing list | Sì | Azienda | Prima della partenza | |
| Certificato fitosanitario | Sì | Servizio fitosanitario regionale, dopo ispezione | Richiesta prima della partenza | Data del certificato entro 14 giorni prima della partenza (verificare la procedura della propria regione) |
| Pre-notifica IPAFFS (numero CHED-PP) | Sì | Importatore inglese | Prima dell'arrivo | Almeno 4 ore lavorative prima per camion su traghetto, 1 giorno lavorativo per altri trasporti |
| Invio del certificato originale all'APHA | Solo se il certificato è cartaceo | Importatore o vettore | Dopo l'arrivo | Entro 3 giorni dall'arrivo |
| Dichiarazione di esportazione (MRN) | Sì | Spedizioniere doganale | Prima della partenza | |
| Prova di uscita "uscita conclusa" | Sì | Dogana, si verifica con l'MRN sul sito delle Dogane | Dopo l'uscita dall'UE | Interna: avviso a 30 giorni dalla partenza |
| CMR firmato | Sì | Vettore | Dopo la consegna | Interna: 30 giorni |
| Fattura del vettore | Sì | Vettore | Dopo il trasporto | Interna: 60 giorni |
| Dichiarazione di origine | Da confermare | Azienda | In fattura | Da verificare con lo spedizioniere |

### 4.4 Regno Unito, regola dal 1° marzo 2028

Con l'accordo UE e Regno Unito sulle norme sanitarie e fitosanitarie (accordo SPS), dal 1° marzo 2028 spariscono il certificato fitosanitario e i controlli di frontiera, e le piante viaggiano con il passaporto UE. Restano le formalità doganali. Il governo inglese pubblicherà i dettagli per il vivaismo ornamentale nella primavera del 2027. L'admin dovrà allora chiudere la regola del §4.3 al 29 febbraio 2028 e attivare quella nuova. Bozza della nuova regola: DDT, fattura commerciale, packing list, passaporto delle piante, MRN, prova di uscita, CMR, fattura del vettore, più un'eventuale notifica per le piante ad alto rischio, da definire.

L'Irlanda del Nord ha regole diverse e non è coperta da questa tabella.

## 5. Passaporto delle piante e sedi in più province

La gestione fitosanitaria resta fuori dal gestionale. Il registro conserva solo i dati che servono alla tracciabilità richiesta per chi emette il passaporto: da chi si è ricevuta la merce, a chi la si è data, e il codice di tracciabilità del passaporto. Questi dati si conservano almeno 3 anni; il registro li tiene 10 anni insieme al DDT.

- Ogni riga di DDT di piante può avere il codice di tracciabilità del passaporto. In ingresso è quello stampato dal fornitore; in uscita è quello dell'azienda.
- Dal lotto si vede l'elenco dei DDT in ingresso e in uscita che lo riguardano, con i codici di passaporto: è la scheda di tracciabilità del lotto.
- Ogni sede ha il campo provincia. Oggi IT-001 e IT-002 sono nella stessa provincia, quindi tra le due sedi non serve il passaporto.
- Se il gestionale viene usato con sedi in province diverse, un trasferimento tra sedi di province diverse segna la riga come "passaporto richiesto" e chiede il codice prima di confermare il DDT. Tra sedi della stessa provincia il campo resta facoltativo.
- Il numero di sedi non ha limite: le regole valgono per due o più sedi in una o più province.

## 6. Scadenze, avvisi e archivio

### 6.1 Pagina scadenze

Una pagina unica elenca tutto quello che manca, ordinato per scadenza, con filtro per sede, paese e tipo di documento. Gli avvisi restano dentro il gestionale, come nel parco macchine.

| Avviso | Quando scatta |
|---|---|
| DDT di vendita non fatturato | Dal 1° del mese successivo alla consegna; diventa scaduto dopo il 15 |
| Documento richiesto prima della partenza mancante | 2 giorni prima della partenza prevista (interna) |
| Certificato fitosanitario oltre la validità | Se la partenza effettiva è più di 14 giorni dopo la data del certificato |
| CMR firmato non arrivato | 30 giorni dopo la partenza (interna) |
| Fattura del vettore non arrivata | 60 giorni dopo la partenza (interna) |
| "Uscita conclusa" non registrata | 30 giorni dopo la partenza (interna) |
| Intrastat del periodo | Il 20 del mese, se nel periodo ci sono cessioni UE; scade il 25 |
| DDT in ingresso contestato aperto | 15 giorni dopo la data del DDT (interna) |

Il giorno di preavviso e le scadenze interne si cambiano dalla tabella delle regole per paese.

### 6.2 Archivio

- I DDT e i fascicoli si conservano 10 anni dalla data del documento. Prima di quella data non si possono eliminare, neanche da admin.
- Gli allegati si salvano in PDF o immagine, con nome automatico: `DDT-<direzione>-<anno>-<numero>`, `SP-AAAA-NNN-<tipo documento>`.
- Ricerche: per cliente o fornitore, paese, periodo, articolo, lotto, vettore, stato, documento mancante.
- Esportazioni: elenco DDT del periodo in Excel o CSV, con le colonne del §2.2. Per il commercialista: elenco delle cessioni UE e delle esportazioni del periodo, con numero di fattura, paese, partita IVA del cliente, valore e stato delle prove.

## 7. Utenti e permessi

Valgono gli utenti e i profili già definiti nel magazzino: l'admin crea i profili e decide i permessi per azione. Permessi di questo settore:

- registrare e modificare un DDT (finché non è fatturato);
- annullare un DDT;
- aprire e modificare un fascicolo spedizione;
- segnare un documento come "non necessario";
- forzare la partenza di un fascicolo con documenti mancanti;
- modificare la tabella delle regole per paese (solo admin);
- modificare le anagrafiche di vettori e spedizionieri;
- esportare elenchi.

Ogni modifica finisce nello storico modifiche comune: chi, quando, valore prima e dopo. Su un DDT fatturato si possono cambiare solo note e allegati; ogni altra correzione la fa l'admin, con un motivo.

## 8. Esempi pratici

Numeri, nomi e codici sono inventati per mostrare il funzionamento.

**Esempio A: vendita in Italia.** L'ufficio emette con il suo programma il DDT 245 del 3 marzo 2027 per 4 carrelli CC di V14-FICBEN dal lotto IT-001-2611-007. Nel registro inserisce numero, data, cliente, vettore, la riga con articolo e lotto, il codice del passaporto e il PDF. Il DDT è "Registrato". Il 31 marzo la fattura differita la emette la fatturazione e scala la giacenza dal lotto già indicato. Il DDT passa a "Fatturato". Se il 1° aprile la fattura non c'è ancora, compare l'avviso.

**Esempio B: spedizione in Olanda.**

1. L'ufficio apre il fascicolo SP-2027-004, paese Olanda, e collega il DDT 251. Il gestionale crea l'elenco: VIES, passaporto, CMR firmato, fattura del vettore, riferimento fattura, Intrastat.
2. Prima della partenza allega la stampa del controllo VIES. Il fascicolo passa a "In viaggio" il 10 marzo.
3. Il 14 marzo arriva il CMR firmato dal cliente: si allega e si inserisce la data di arrivo. Il fascicolo è "Consegnato".
4. Il 2 aprile arriva la fattura del vettore. Con fattura di vendita e ricevuta Intrastat il fascicolo diventa "Completo".

**Esempio C: spedizione nel Regno Unito.**

1. Fascicolo SP-2027-005, paese Regno Unito, partenza prevista il 20 aprile 2027. Il gestionale applica la regola del §4.3.
2. Il 19 aprile il Servizio fitosanitario ispeziona e rilascia il certificato: si allega. Lo spedizioniere fa la dichiarazione di esportazione: si inserisce l'MRN.
3. L'importatore inglese comunica il numero CHED-PP della pre-notifica: si inserisce.
4. Il fascicolo passa a "In viaggio" il 20 aprile. Il 15 maggio l'"uscita conclusa" non è ancora registrata: il 20 maggio compare l'avviso (30 giorni dalla partenza). L'ufficio controlla l'MRN sul sito delle Dogane, stampa la conferma e la allega.

**Esempio D: acquisto con DDT in ingresso.** Arriva il DDT 1188 del fornitore con 2 righe di vasi ø5. Nella maschera di ricevimento l'utente registra numero, data, fornitore, PDF e codici di passaporto. Ogni riga crea un lotto (IT-002-2703-011 e IT-002-2703-012). Una riga ha 20 piante rotte: il DDT diventa "Contestato" con nota. Quando arriva la fattura del fornitore, il DDT passa a "Fatturato".

## 9. Decisioni

**Fuori da questo documento.** Emissione di DDT, fatture e dichiarazioni doganali; invio dell'Intrastat; richiesta del certificato fitosanitario; autocontrolli fitosanitari; calcolo di dazi e IVA; prezzi e listini. Il registro conserva solo riferimenti, file e scadenze.

**Decisioni prese (14 dicembre 2026)**

- Paesi esteri gestiti all'avvio: Olanda e Regno Unito. Gli altri si aggiungono con la tabella del §4.
- Il trasporto all'estero lo organizza l'azienda con vettori che le fatturano il servizio.
- IT-001 e IT-002 sono nella stessa provincia, ma il gestionale gestisce sedi in più province (§5).
- I DDT si emettono con un altro programma: qui si registrano soltanto.
- Dogana e Intrastat li fa un soggetto esterno, oggi non definito: il registro tiene riferimenti e ricevute.

**Da confermare**

- Chi fa la dichiarazione di esportazione e l'Intrastat (spedizioniere, commercialista o ufficio).
- Dichiarazione di origine in fattura per il Regno Unito ed eventuale numero REX: da verificare con lo spedizioniere.
- Procedura e anticipo per il certificato fitosanitario nella vostra regione (in Veneto: richiesta via PEC entro le 12 del giorno prima).
- Scadenze interne proposte (30 giorni CMR e "uscita conclusa", 60 giorni fattura vettore): vanno bene?
- Codice fascicolo SP-AAAA-NNN.
- Giacenza e fattura differita: oggi la giacenza scende quando si fattura, quindi tra la partenza e la fattura (fino a 45 giorni) le piante risultano ancora in magazzino. Proposta: la fatturazione resta come è, ma il magazzino mostra "in uscita con DDT" per i lotti spediti e non ancora fatturati.

## 10. Guida per lo sviluppo

Questa sezione serve a chi sviluppa il gestionale con Claude Code. Traduce i capitoli precedenti in dati, regole numerate e casi di prova. Le regole hanno prefisso DDT- per non confondersi con quelle del magazzino (R, T) e del parco macchine (PM-).

### 10.1 Come usarla

- Salvare il documento nel repository come `docs/specifiche-registro-ddt.md`, accanto agli altri, e citarlo nel `CLAUDE.md`: "Le regole del registro DDT sono in docs/specifiche-registro-ddt.md. Rispettale e cita il numero della regola (DDT-R1, DDT-R2…) nei test che la verificano." *(Nel progetto i documenti stanno in `docs/specifiche/`.)*
- Riusare quello che esiste già: sedi, utenti, profili, permessi, storico modifiche, anagrafica clienti e fornitori, articoli, lotti, movimenti di ricevimento e trasferimento.
- Lavorare per fasi (§10.6): per ogni fase prima un piano, poi i test, poi il codice.
- Tenere i calcoli (scadenze, scelta della regola valida, controllo completezza del fascicolo) in funzioni separate dall'interfaccia, con i loro test.
- Se una regola cambia, si aggiorna prima questo documento e poi il codice.

### 10.2 Glossario

| Termine | Significato |
|---|---|
| DDT | Documento di trasporto. Accompagna la merce, emesso prima della partenza |
| CMR | Lettera di vettura internazionale su strada, firmata dal destinatario alla consegna |
| VIES | Banca dati UE delle partite IVA, si controlla prima di vendere senza IVA in UE |
| Intrastat | Elenco delle cessioni verso altri paesi UE, inviato all'Agenzia delle Dogane |
| Passaporto delle piante | Etichetta ufficiale sull'unità di vendita per spostare piante tra operatori professionali in UE |
| Certificato fitosanitario | Certificato del Servizio fitosanitario per piante dirette fuori UE |
| IPAFFS, CHED-PP | Sistema inglese di pre-notifica delle importazioni e numero della notifica |
| APHA | Autorità inglese per la salute di piante e animali |
| MRN | Numero della dichiarazione di esportazione |
| Uscita conclusa | Messaggio doganale che prova che la merce è uscita dall'UE |
| Fascicolo | Pratica che raccoglie i documenti di una spedizione all'estero |
| Regola paese | Riga della tabella che dice quali documenti servono in un paese, valida tra due date |

### 10.3 Dati

| Tabella | Campi principali |
|---|---|
| Ddt | id, direzione (uscita, ingresso), causale_id, numero, data, anno, sede_id, controparte_id, indirizzo_consegna, paese_consegna, data_inizio_trasporto, trasporto_a_cura, vettore_id, colli, peso_lordo, aspetto_beni, fascicolo_id, fattura_numero, fattura_data, fattura_importo (facoltativo), stato, motivo_annullamento, note |
| RigaDdt | id, ddt_id, articolo_id o materiale_id, quantita, unita, lotto_id (uno o più tramite RigaDdtLotto), codice_passaporto, passaporto_richiesto |
| Causale | id, nome, direzione, crea_lotti (sì, no), legata_a_trasferimento |
| Vettore | id, ragione_sociale, partita_iva, paese, contatti |
| Spedizioniere | id, ragione_sociale, contatti |
| Fascicolo | id, codice, anno, paese, controparte_id, spedizioniere_id, vettore_id, partenza_prevista, partenza_effettiva, data_arrivo, regola_id, stato, motivo_forzatura |
| DocumentoFascicolo | id, fascicolo_id, tipo_documento_id, numero, data, file, scadenza, stato (mancante, ricevuto, non necessario), motivo |
| TipoDocumento | id, nome, descrizione |
| RegolaPaese | id, paese o gruppo (IT, UE, GB…), valida_dal, valida_al |
| RegolaDocumento | id, regola_id, tipo_documento_id, obbligatorio, momento (prima della partenza, dopo), base_scadenza (partenza, arrivo, fine mese, data documento), giorni, giorno_mese_successivo, interna (sì, no) |
| Allegato | id, oggetto (ddt o documento), file, nome, caricato_da, caricato_il |
| Sede (esistente) | aggiungere: provincia |

### 10.4 Regole

**DDT**

- **DDT-R1** Ogni DDT ha direzione, causale, numero, data, sede, controparte, almeno una riga e un PDF.
- **DDT-R2** Non esistono due DDT in uscita con stesso numero e anno, né due DDT in ingresso con stesso fornitore, numero e anno.
- **DDT-R3** Il registro non crea movimenti di giacenza. In ingresso piante la maschera di ricevimento del magazzino e la registrazione del DDT sono un'unica operazione; la creazione dei lotti segue le regole del magazzino.
- **DDT-R4** Un trasferimento tra sedi si registra una volta sola, in uscita, ed è legato al movimento di trasferimento del magazzino.
- **DDT-R5** Un DDT non si elimina. Si annulla con motivo; resta visibile con stato "Annullato".
- **DDT-R6** Un DDT fatturato accetta solo modifiche a note e allegati, salvo intervento dell'admin con motivo.
- **DDT-R7** Un DDT di vendita in uscita non fatturato genera un avviso dal 1° del mese successivo alla data di inizio trasporto; è scaduto dopo il 15.

**Fascicolo e regole paese**

- **DDT-R8** Ogni DDT con paese di consegna diverso da IT deve appartenere a un fascicolo prima di passare a "Fatturato". Un DDT appartiene al massimo a un fascicolo.
- **DDT-R9** Il codice fascicolo è `SP-AAAA-NNN`, contatore annuale per azienda, assegnato alla creazione e mai cambiato.
- **DDT-R10** All'apertura (e quando cambia paese o partenza prevista) il gestionale sceglie la RegolaPaese valida alla data di partenza prevista e crea un DocumentoFascicolo per ogni RegolaDocumento. Alla partenza effettiva ricontrolla la regola; se è diversa avvisa e aggiunge i documenti mancanti senza eliminare quelli già ricevuti.
- **DDT-R11** Le regole paese non si sovrappongono: per uno stesso paese due regole non possono avere periodi comuni.
- **DDT-R12** Un fascicolo passa a "In viaggio" solo se tutti i documenti con momento "prima della partenza" sono ricevuti o non necessari; altrimenti serve il permesso di forzatura e un motivo.
- **DDT-R13** Un fascicolo è "Completo" quando tutti i documenti obbligatori sono ricevuti o non necessari e la data di arrivo è inserita.
- **DDT-R14** "Non necessario" richiede permesso e motivo.
- **DDT-R15** La scadenza di un documento si calcola dalla RegolaDocumento: giorni dalla partenza, giorni dall'arrivo, oppure un giorno del mese successivo. Se la base manca (partenza non ancora avvenuta) la scadenza resta vuota.
- **DDT-R16** Per il certificato fitosanitario il gestionale avvisa se la partenza effettiva è più di 14 giorni dopo la data del certificato.
- **DDT-R17** Per i paesi UE il controllo VIES allegato deve avere data non successiva alla partenza effettiva.

**Passaporto e sedi**

- **DDT-R18** Ogni sede ha una provincia. Per un trasferimento tra sedi di province diverse ogni riga di piante ha `passaporto_richiesto` e non si conferma senza codice passaporto.
- **DDT-R19** Dalla scheda del lotto si vedono tutti i DDT (ingresso e uscita) che lo riguardano con i codici di passaporto.

**Archivio e permessi**

- **DDT-R20** DDT, fascicoli e allegati si conservano 10 anni dalla data del documento e prima non si eliminano.
- **DDT-R21** Solo l'admin modifica le regole paese. Ogni modifica a DDT, fascicoli e regole va nello storico modifiche.
- **DDT-R22** Gli avvisi restano nel gestionale; nessuna email o notifica esterna nella prima versione.

### 10.5 Casi di prova

| Test | Situazione | Risultato atteso | Regole |
|---|---|---|---|
| DDT-T1 | Registro un DDT in uscita senza PDF | Rifiutato | R1 |
| DDT-T2 | Registro il DDT 245/2027 in uscita due volte | Il secondo è rifiutato | R2 |
| DDT-T3 | Stesso numero 1188/2027 da due fornitori diversi | Entrambi accettati | R2 |
| DDT-T4 | Registro un DDT di vendita con lotto indicato | Giacenza invariata finché non si fattura | R3 |
| DDT-T5 | Annullo un DDT senza motivo | Rifiutato; con motivo resta nel registro come Annullato | R5 |
| DDT-T6 | Modifico la quantità di un DDT fatturato, utente normale | Rifiutato | R6 |
| DDT-T7 | DDT di vendita del 3 marzo, non fatturato, il 1° aprile e il 16 aprile | Avviso il 1°, scaduto il 16 | R7 |
| DDT-T8 | DDT con consegna NL senza fascicolo, provo a fatturarlo | Rifiutato | R8 |
| DDT-T9 | Apro fascicolo GB con partenza 20/04/2027 | Usa la regola §4.3, crea i 10 documenti | R10 |
| DDT-T10 | Fascicolo GB, partenza prevista 25/02/2028, spostata al 03/03/2028 | Applica la regola dal 01/03/2028, aggiunge i documenti nuovi, tiene quelli ricevuti, avvisa | R10 |
| DDT-T11 | Admin crea due regole GB con periodi sovrapposti | Rifiutato | R11 |
| DDT-T12 | Fascicolo GB senza certificato fitosanitario passa a In viaggio | Rifiutato; accettato con forzatura e motivo | R12 |
| DDT-T13 | Certificato del 01/04, partenza effettiva 20/04 | Avviso validità | R16 |
| DDT-T14 | Fascicolo NL, VIES datato il giorno dopo la partenza | Avviso, documento non valido | R17 |
| DDT-T15 | Partenza 10/03, CMR assente il 09/04 | Avviso CMR (30 giorni) | R15 |
| DDT-T16 | Tutti i documenti ricevuti ma data di arrivo vuota | Fascicolo non Completo | R13 |
| DDT-T17 | Trasferimento tra sedi in province diverse senza codice passaporto | Rifiutato; stessa provincia accettato | R18 |
| DDT-T18 | Elimino un DDT di 4 anni fa, da admin | Rifiutato | R20 |
| DDT-T19 | Utente non admin modifica una regola paese | Rifiutato | R21 |

### 10.6 Ordine di lavoro

1. Anagrafiche: causali, vettori, spedizionieri, tipi documento, provincia sulle sedi.
2. Registro DDT in uscita e in ingresso, con allegati, stati e unione con la maschera di ricevimento del magazzino (DDT-R1…R7).
3. Regole paese con le tre regole iniziali del §4 (DDT-R10, R11).
4. Fascicolo spedizione, documenti e stati (DDT-R8…R17).
5. Passaporto e scheda tracciabilità del lotto (DDT-R18, R19).
6. Pagina scadenze, archivio, ricerche ed esportazioni (DDT-R20…R22).

## 11. Fonti consultate

Pagine consultate il 14 dicembre 2026. Le regole cambiano: vanno ricontrollate prima dell'avvio e almeno una volta l'anno.

- DDT: contenuto, emissione, conservazione, PartitaIva.it
- Passaporto delle piante e tracciabilità, Regione Veneto, Servizio fitosanitario
- Certificato fitosanitario per l'export verso paesi terzi, Regione Veneto
- Prova delle cessioni intracomunitarie e delle esportazioni, EC News, 18 giugno 2026
- Prova delle vendite intracomunitarie: dichiarazione del cliente e VIES, FiscoeTasse (articolo del 2020)
- Intrastat 2026: soglie e scadenze, Studio Pizzano
- Import plants and plant products from the EU to Great Britain, GOV.UK, aggiornata ottobre 2026
- Risk categorisations, Defra Plant Health Portal
- Horticulture industry: preparing your business for changes, GOV.UK, aggiornata 4 dicembre 2026 (accordo SPS dal 1° marzo 2028)

## 12. Nel gestionale (come il documento è stato applicato)

- **Fatturazione = Vendite.** La «fatturazione» che scala la giacenza è la pagina Vendite già esistente. Da un DDT di vendita registrato si apre Vendite con righe e lotti già scelti; quando il documento di vendita è emesso il DDT passa a «Fatturato» con il riferimento della fattura. Si può anche solo annotare una fattura fatta altrove, senza scaricare (il DDT resta collegato e la giacenza la scala chi emette la fattura in Vendite).
- **Anagrafica comune.** Clienti, fornitori, vettori e spedizionieri stanno in un'unica anagrafica con i ruoli (la stessa dei fornitori del parco macchine).
- **Ricevimento.** La maschera «Arrivo merce» chiede anche il PDF e i codici di passaporto del DDT: crea i lotti e registra il DDT in ingresso nella stessa operazione.
- **Trasferimento.** Il DDT di trasferimento si registra dal trasferimento del lotto (o dal registro scegliendo il lotto), ed esegue il trasferimento del magazzino nella stessa operazione.
- **In uscita con DDT.** Proposta accolta in sola lettura: il lotto mostra le piante in uscita con DDT non ancora fatturato, senza cambiare la giacenza.
- **Intrastat mensile o trimestrale.** La periodicità si imposta dalle regole paese (impostazione `intrastat_period`); il gestionale non calcola la soglia dei 50.000 € perché non conosce gli importi.
