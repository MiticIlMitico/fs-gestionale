# Specifiche gestionale: anagrafica articoli e lotti

Dec 3, 2026 · @SF SOLUTION

Questo documento definisce come il gestionale identifica articoli e lotti e come ne traccia la storia, per chi lo svilupperà. Copre la prima fase (MVP): articoli, lotti, rinvasi, spostamenti, giacenza per posizione, magazzini materiali, costi di produzione, utenti e permessi. Ordini, documenti di export e analisi dei costi arrivano dopo, ma il modello dati qui sotto è già pensato per sostenerli.

## 1. Principi

1. **Articolo e lotto sono cose diverse.** L'articolo è il prodotto a listino (varietà + vaso). Il lotto è un gruppo fisico di piante con una storia.
2. **L'anagrafica articolo non cambia quando la pianta cresce.** Cambia il lotto: un rinvaso chiude (in tutto o in parte) un lotto e ne genera uno nuovo, collegato al padre.
3. **Il codice identifica, non descrive.** Varietà, vaso, posizione e origine stanno in campi del gestionale, non nel codice lotto. Il codice resta valido qualunque cosa cambi.
4. **Niente si cancella, si chiude.** Ogni lotto e ogni movimento restano nello storico con data e utente. Gli errori si correggono con un movimento di storno, mai modificando quello originale.
5. **La giacenza non si scrive mai a mano.** È sempre la somma dei movimenti del lotto. Anche l'inventario fisico entra come movimento di rettifica, con causale.

## 2. Regola del codice lotto

Il codice lotto ha la forma IT-SSS-**AAMM-NNN**, seguita da un suffisso solo se il lotto deriva da un altro lotto (rinvaso o trasferimento tra sedi).

| Parte | Significato | Esempio |
| --- | --- | --- |
| IT-SSS | Prefisso della sede, obbligatorio per legge: `IT-001` o `IT-002` | IT-001 |
| AA | Anno di arrivo in azienda (2 cifre) | 26 |
| MM | Mese di arrivo in azienda (2 cifre) | 07 |
| NNN | Progressivo del mese, da 001 a 999, **riparte ogni mese** | 034 |
| Suffisso | Generazione da rinvaso (vedi sotto) | -A, -A1 |

Esempio: `IT-001-2607-034` = trentaquattresimo lotto entrato a luglio 2026, nato nella sede IT-001. Per brevità, nel resto del documento e negli esempi il prefisso sede è omesso: `2607-034` sta per `IT-001-2607-034`.

### Prefisso sede (IT-001 / IT-002)

- Il prefisso identifica la sede ed è richiesto per legge. Le sedi sono **IT-001** e **IT-002**.
- **Regola decisa: il prefisso è la sede in cui il lotto si trova**, quindi anche quella da cui viene venduto. Un lotto vive sempre in una sola sede.
- **Trasferimento tra sedi = lotto nuovo (deciso).** Il lotto trasferito genera un figlio nella sede di arrivo, con il prefisso della nuova sede e un carattere di generazione in più, come un rinvaso. Esempio: `IT-001-2607-034-A` trasferito nella sede 2 diventa `IT-002-2607-034-A1`. Il padre si chiude, oppure resta aperto con il resto se il trasferimento è parziale.
- Il figlio eredita articolo, tipo vaso, costo unitario, prenotazioni attive e note. Il trasferimento non aggiunge costi: il trasporto non si carica sul lotto. Il collegamento padre → figlio conserva tutto lo storico, quindi dal lotto venduto in IT-002 si risale all'arrivo in IT-001.
- Un lotto nato da rinvaso o da unione prende il prefisso della sede in cui avviene l'operazione.
- Documenti di vendita e DDT riportano il codice completo con il prefisso.

### Regole sul lotto radice (AAMM-NNN)

- **Data di riferimento:** per un acquisto è il mese di arrivo in azienda; per le talee è il mese in cui le talee vengono messe a radicare.
- **Contatore unico per tutta l'azienda** anche con il prefisso sede: il progressivo non riparte per sede, quindi AAMM-NNN resta univoco da solo e si può dire a voce o scrivere a mano senza ambiguità.
- **Assegnato dal software**, mai a mano, nel momento della registrazione del carico.
- **Anno e mese davanti** perché il codice si ordina da solo in ordine cronologico. Va sempre salvato come testo (in Excel come in database), per non perdere gli zeri iniziali.
- Se in un mese si superano 999 lotti, il progressivo di quel mese passa a 4 cifre. Con i volumi attuali 3 cifre bastano (confermato dall'azienda).

### Suffissi per i lotti derivati (rinvaso, trasferimento tra sedi)

Ogni rinvaso genera un lotto figlio che **mantiene il codice del padre e aggiunge un carattere**. Le generazioni alternano lettere e numeri:

| Generazione | Si aggiunge | Esempi |
| --- | --- | --- |
| 1° rinvaso | una lettera | `2607-034-A`, `2607-034-B` |
| 2° rinvaso | un numero | `2607-034-A1`, `2607-034-A2` |
| 3° rinvaso | una lettera | `2607-034-A1A`, `2607-034-A1B` |

- La lettera o il numero indicano **l'ordine dei rinvasi dallo stesso padre**: `-A` è il primo rinvaso di (una parte di) `2607-034`, `-B` il secondo.
- **Perché lettere e numeri alternati** e non `-AA`: con le sole lettere `-AA` potrebbe essere sia il nipote di `-A` sia il ventisettesimo figlio dopo `-Z`. Con l'alternanza ogni cambio di tipo di carattere segna una generazione, quindi il codice si legge senza ambiguità: `A1B` = terza generazione.
- **Lettere escluse: I e O**, per non confonderle con 1 e 0 quando il codice si legge o si scrive a mano. Restano 24 lettere per generazione.
- Con lotti di circa 3 anni e pochi rinvasi, il codice resta corto (massimo 3-4 caratteri di suffisso).

### Unione di lotti

Quando due o più lotti vengono uniti fisicamente (es. due rimanenze dello stesso articolo messe insieme), **nasce un nuovo lotto radice** con il codice del mese dell'unione (es. `2711-005`). I padri restano collegati nel software con le quantità conferite. Non si usa il codice di uno dei padri, perché il nuovo lotto ha origini miste e il codice mentirebbe.

Si possono unire solo lotti dello **stesso articolo**. Unire varietà o articoli diversi non è consentito. Se i lotti hanno vasi di colore diverso, l'unione si fa con un rinvaso: il modulo Rinvasa accetta più lotti padre della stessa varietà e crea un solo figlio nel vaso nuovo, con un codice radice nuovo come nell'unione.

### Cosa NON è nel codice

Varietà, diametro vaso, origine (talea o acquisto), sede attuale e posizione: sono campi del lotto e compaiono sull'etichetta in chiaro.

## 3. Anagrafica varietà e articolo

L'anagrafica ha due livelli: la **varietà** (la pianta) e l'**articolo** (varietà + formato vaso, cioè ciò che si vende). Una varietà ha tanti articoli quanti sono i vasi in cui viene venduta: "Ficus benjamina" ha gli articoli ø9, ø14, ø19 e così via.

### 3.1 Varietà

| Campo | Contenuto | Obbligatorio |
| --- | --- | --- |
| Codice varietà | 6 caratteri, es. `FICBEN` (3 genere + 3 specie). Se due varietà danno lo stesso codice, il secondo lo sceglie l'utente (es. FICBEG); il software non accetta codici doppi. Le cultivar non si gestiscono: il cliente ordina solo per codice articolo | Sì |
| Nome botanico | Genere e specie | Sì |
| Nome commerciale | Italiano e lingue dei clienti esteri | Sì |
| Famiglia / gruppo merceologico | Per filtri, listini e statistiche | Sì |
| Origine abituale | Talea propria, acquisto, entrambe | No |
| Note colturali | Temperatura minima, esposizione, serra o esterno | No |
| Foto | Una o più | No |

### 3.2 Articolo

Codice articolo: **tipo contenitore + diametro in cm + codice varietà**, es. `V14-FICBEN`. La prima lettera indica il contenitore: **V = vaso, C = ciotola** (es. `C20-FICBEN`). Vaso e ciotola sono articoli diversi, come due diametri diversi. Il simbolo ø resta nella descrizione e sull'etichetta ("Ficus benjamina vaso ø14"), ma non nel codice: non si digita da tastiera, molti lettori di codici a barre non lo gestiscono e si corrompe in CSV, Excel e portali B2B. Se la stessa varietà nello stesso contenitore viene venduta in forme diverse, si aggiunge un suffisso di forma: `V14-FICBEN-AL` (alberello).

**Diametro nel codice: sempre in centimetri.** Interi su 2 cifre (`V05`, `V09`, `V14`); i decimali con la lettera **V** al posto della virgola (`V05V5` = vaso ø5,5: la prima lettera è sempre il contenitore, quella in mezzo la virgola). Niente virgole o punti nel codice, perché Excel ed esportazioni CSV li interpretano come separatori o decimali. Così i codici si ordinano da soli per contenitore e diametro: `C20-FICBEN`, `V05-FICBEN`, `V05V5-FICBEN`, `V09-FICBEN`, `V14-FICBEN`. Nel campo diametro dell'anagrafica il valore resta numerico (5,5 cm).

| Gruppo | Campo | Note |
| --- | --- | --- |
| Identità | Codice articolo, varietà collegata, descrizione (multilingua) | Descrizione generata da varietà + vaso, modificabile |
| Identità | Stato | Attivo / fuori produzione (mai cancellato) |
| Vaso | Tipo contenitore (vaso o ciotola), diametro (cm), forma (tondo/quadro), volume (L). Colore e materiale del vaso non sono dell'articolo, perché il cliente non li sceglie: stanno sul lotto (§4.1) | Il diametro è il dato che definisce l'articolo |
| Pianta | Altezza min–max (cm), forma (cespuglio, alberello, ricadente…), piante per vaso | Altezza come misura in cm, minima/massima, es. 50/70 cm |
| Ciclo | Articolo di provenienza tipico e articolo successivo tipico (es. ø9 → ø14) | Serve a proporre il rinvaso |
| Unità di vendita | Pezzi per pianale con vassoio, pezzi per pianale senza vassoio, pezzi per carrello CC | Inseriti a mano, in evidenza nella scheda |
| Logistica | Peso medio per pezzo, EAN (se richiesto dai clienti) |  |
| Media | Due foto generiche della pianta, dall'alto e frontale: si scattano una volta e servono da mostrare al cliente; altre facoltative |  |

**In testa alla scheda articolo**, sempre visibili senza aprire altre schede:

- due spazi foto affiancati: **vista dall'alto** e **vista frontale** (caricabili anche da telefono);
- altezza (es. 50/70 cm);
- pezzi per pianale con vassoio e pezzi per pianale senza vassoio;
- pezzi per carrello.

Acquisti e produzione usano gli stessi articoli: il vaso ø5 comprato dal fornitore è l'articolo `V05-FICBEN`, con il fornitore indicato sul lotto e non sull'articolo.

## 4. Lotto, genealogia e posizioni

Un lotto appartiene a **un solo articolo per tutta la sua vita**. Quando le piante cambiano vaso, cambiano lotto (§5, trasformazione).

### 4.1 Dati del lotto

| Campo | Contenuto |
| --- | --- |
| Codice lotto | Generato dal software secondo §2 |
| Articolo | Fisso, non modificabile dopo il primo movimento |
| Origine | Acquisto, talea propria, rinvaso, unione |
| Data di nascita | Data del carico (arrivo, messa a radicare, rinvaso o unione) |
| Lotto radice | Il primo antenato (es. `2607-034` per `2607-034-A1`): calcolato |
| Padri | Uno o più lotti, con la quantità presa da ciascuno (tabella genealogia) |
| Fornitore e documento d'acquisto | Solo per origine acquisto; ereditato in lettura dai discendenti |
| Quantità iniziale | Pezzi al carico |
| Giacenza | **Calcolata** dai movimenti, totale e per posizione |
| Costo accumulato e costo unitario | **Calcolati** (§5.4) |
| Stato | Aperto, chiuso (giacenza 0), bloccato (non vendibile né spostabile; lo blocca e sblocca l'amministratore con un motivo, §4.5) |
| Note e foto | Libere, con data |
| Tipo vaso | Il vaso realmente usato, dal magazzino materiali (es. vaso ø14 grigio o rosso), sempre con tipo e diametro del codice articolo (R27): si sceglie solo colore o materiale. Uso interno: il cliente non lo sceglie. Si indica al ricevimento e a ogni rinvaso, si filtra nel magazzino digitale e determina il costo del vaso (§5.5). Un lotto ha un solo tipo di vaso: se in un rinvaso si usano vasi grigi e rossi, nascono due figli (-A grigio, -B rosso). |

### 4.2 Genealogia

La genealogia si registra in una tabella **padre → figlio → quantità**, non solo nel codice. Il codice aiuta a leggere l'etichetta; il collegamento affidabile è quello nel database. Questo copre tutti i casi:

- **Rinvaso totale:** un padre, un figlio, il padre si chiude.
- **Rinvaso parziale:** un padre, un figlio, il padre resta aperto con il resto.
- **Più rinvasi dallo stesso padre in tempi diversi:** un padre, più figli (`-A`, `-B`).
- **Unione:** più padri, un figlio con codice radice nuovo.

Da qualunque lotto il software deve mostrare in una schermata l'albero completo: antenati fino all'origine (fornitore o talea) e tutti i discendenti, con quantità, date, vendite e scarti di ciascuno.

### 4.3 Posizioni a tre livelli

| Livello | Situazione attuale | Codice |
| --- | --- | --- |
| Sede | 2 sedi | `IT-001`, `IT-002` |
| Area | IT-001: 12 serre. IT-002: 2 serre e 13 terrazze | Nomi usati in azienda: S = serra, T = terrazza. `IT-001-S1` … `IT-001-S12`; `IT-002-S1`, `IT-002-S2`; `IT-002-T1` … `IT-002-T13` |
| Settore (facoltativo) | Bancale, fila, campata, da definire | `IT-001-S3-B12` |

- Un lotto **può stare in più aree della stessa sede contemporaneamente** (es. 650 pz divisi tra S1 e S2). La giacenza si calcola per lotto e per posizione, quindi non serve dividere il lotto per spostarlo.
- Le posizioni hanno un attributo **tipo** (serra o terrazza), utile per filtri e statistiche di crescita.
- Per ora serre e terrazze non sono divise in settori: i lotti stanno direttamente nell'area. Il livello settore resta previsto nel software e si può attivare in seguito senza cambiare i dati. Nell'elenco il software ordina le aree per numero (S2 prima di S10).

### 4.4 Etichetta e uso da telefono

Ogni lotto ha un'etichetta stampata al momento del carico (e a ogni rinvaso, unione o trasferimento, per il figlio). **Non si usano QR o codici a barre:** il lotto si trova cercando il suo codice o scegliendolo dall'elenco della serra o terrazza.

**Etichetta lotto, in chiaro:** codice lotto in grande, codice e descrizione articolo, data di nascita, origine.

**Operazioni da telefono.** L'app da telefono lavora connessa (per ora niente modalità offline). Il lotto si cerca per codice (proposta: bastano le ultime cifre, es. "034-A") o si sceglie dall'elenco dell'area.

1. Spostamento: lotto → area di destinazione (serra o terrazza) → quantità (proposta: tutta quella presente nella posizione di partenza) → conferma.
2. Rinvaso: lotto → articolo di destinazione (proposto dall'anagrafica, §3.2) → quantità rinvasate e scarti → stampa etichetta del figlio.
3. Scarto: lotto → quantità → causale (moria, malattia, qualità).
4. Consultazione: scheda lotto con giacenza, posizioni e genealogia.
5. Nuovo lotto da talea (§4.6).
6. Ricevimento merce da acquisto (§4.6).
7. Inserimento del conteggio d'inventario (§5.3).

### 4.5 Magazzino digitale (interfaccia da computer)

Il magazzino si gestisce come un **esplora risorse**: a sinistra un albero di cartelle che sono le sedi, le serre e le terrazze; a destra i lotti contenuti nella cartella selezionata. Gli spostamenti si fanno trascinando i lotti col mouse.

```
MAGAZZINO                        │ IT-001-S3                 12 lotti · 8.430 pz
▾ IT-001                         │ Lotto        Articolo    Pz   Nato     In posiz.
   ▾ S1                          │ 2607-034-A   V14-FICBEN   630  07/2027  45 gg
   ▸ S3        ◀ selezionata     │ 2609-012     V09-FICBEN   900  09/2026  120 gg
   ▸ T1                         │ ...
▾ IT-002                         │
   ▸ S1                          │ [Rinvasa] [Scarta] [Unisci] [Stampa etichetta]
   ▸ T2                         │
```

**Albero delle posizioni**

- Livelli: sede → serra o terrazza → settore (facoltativo). Se un'area non è divisa in settori, i lotti stanno direttamente nella cartella dell'area.
- Ogni cartella mostra quanti lotti e quanti pezzi contiene, sommando le sottocartelle.
- Sedi, aree e settori si creano e si rinominano dall'interfaccia; un'area dismessa si archivia, non si cancella.

**Elenco lotti della cartella**

- Colonne: codice lotto, articolo, pezzi presenti in quella posizione, data di nascita, giorni nella posizione, stato. Ordinabile e filtrabile.
- Ricerca globale per codice lotto, articolo o varietà, che mostra in quali cartelle si trova.
- I lotti chiusi sono nascosti; un filtro "mostra chiusi" li fa vedere per consultare lo storico.
- Un lotto diviso in più posizioni compare in ognuna con i suoi pezzi di quella posizione.

**Spostamento con il mouse**

1. Si trascinano uno o più lotti dall'elenco su una cartella dell'albero.
2. Si apre il modulo "Completa spostamento", con i dati già compilati dove possibile:
   - da / a: precompilati dal trascinamento; se si è lasciato il lotto su una serra divisa in settori, si sceglie il settore;
   - quantità: proposta tutta quella presente nella posizione di partenza, modificabile per uno spostamento parziale;
   - data: oggi, modificabile per registrare uno spostamento già avvenuto;
   - operatore: l'utente collegato, modificabile per indicare chi ha spostato fisicamente le piante;
   - note.
3. Solo alla conferma nasce il movimento di spostamento (§5). Se si annulla, non cambia nulla.
4. Uno spostamento tra IT-001 e IT-002 è un trasferimento tra sedi: nasce un lotto nuovo nella sede di arrivo (§2). Il modulo mostra tutti i dati del lotto (articolo, tipo vaso, quantità, posizione, note, prenotazioni, costi) e permette di correggerli prima di salvare. Alla conferma il software registra il trasferimento, crea il lotto figlio e propone la stampa delle nuove etichette. Ogni dato corretto resta nello storico con il valore precedente, la data e l'utente. Codice, genealogia e giacenza non si modificano a mano: cambiano solo con i movimenti.

Un errore si corregge con "Annulla spostamento", che crea un movimento di storno: lo storico mostra entrambi.

**Mortalità durante lo spostamento.** Il modulo ha un campo facoltativo "piante morte o scartate", con causale (moria, malattia, qualità). Il software lo salva come **movimento di scarto separato**, collegato allo spostamento: si spostano i pezzi vivi, lo scarto esce dalla giacenza e resta nelle statistiche di mortalità. Lo scarto si può registrare anche da solo, senza spostare il lotto (azione Scarta).

**Azioni sul lotto** (pulsanti o tasto destro)

| Azione | Cosa chiede il modulo | Risultato |
| --- | --- | --- |
| Rinvasa | Articolo di destinazione (proposto dall'anagrafica), pezzi prelevati, pezzi rinvasati, scarti con causale, posizione del figlio (proposta: la stessa), tipo vaso usato (es. grigio o rosso), vasi usati (proposti: 1 per pianta, §5.5), data, operatore | Trasformazione: nasce il lotto figlio con il codice mostrato in anteprima, si stampa la sua etichetta |
| Scarta | Pezzi, causale (moria, malattia, qualità), data, operatore | Scarico |
| Unisci | Selezione di più lotti dello stesso articolo, pezzi da ciascuno, posizione | Trasformazione: nasce un nuovo lotto radice |
| Rettifica inventario | Pezzi contati | Rettifica, solo per utenti autorizzati dall'amministratore |
| Albero genealogico | – | Antenati e discendenti con movimenti (§4.2) |
| Stampa etichetta | Numero di copie | Etichetta del lotto |

**Blocco e sblocco.** L'amministratore può bloccare e sbloccare qualunque lotto in qualunque momento, scrivendo il motivo. Il software registra nello storico del lotto data, utente e motivo del blocco e dello sblocco. Un lotto bloccato non si può vendere, spostare né trasformare: il software lo segnala e rifiuta l'operazione.

**Computer e telefono insieme.** Il magazzino digitale serve in ufficio per pianificare e correggere. L'app da telefono (§4.4) serve in campo, dove le piante si spostano davvero. Entrambi generano gli stessi movimenti, quindi l'albero è sempre allineato con quello che succede in serra.

### 4.6 Come nasce un lotto

**Da acquisto.** Il lotto nasce al ricevimento della merce, non all'ordine: si registra il DDT del fornitore e, per ogni riga, il software crea un lotto con la **quantità realmente arrivata** (che può differire da quella ordinata). Per ogni riga si sceglie come caricarla: un unico lotto, che può stare anche in più serre, oppure più lotti, uno per serra, dividendo la quantità (es. 3.000 pz in 5 lotti da 600). Il software propone il lotto unico; con "Dividi in più lotti" si indicano serra e quantità di ciascuno e nascono codici radice consecutivi (es. 2612-001 … 2612-005). La somma deve essere uguale alla quantità arrivata. Nello stesso modulo si sceglie la serra o terrazza di destinazione e si stampano le etichette. Esempio: 3.000 Ficus ø5,5 ricevuti a dicembre 2026 nella sede IT-001 diventano il lotto `IT-001-2612-001` (se è il primo del mese).

**Da talea.** Le talee sono di produzione propria: niente fornitore, niente DDT o fattura. Il lotto si crea a mano quando si vuole, con il pulsante "Nuovo lotto da talea", indicando articolo di partenza (da scegliere ogni volta, perché il vaso di radicazione può cambiare), quantità messa a radicare, data di messa a radicare (proposta quella di oggi, modificabile), sede e posizione. Nessun documento da allegare: il campo documento resta vuoto. Il codice prende il mese della data di messa a radicare. Le talee che non radicano escono come scarto.

### 4.7 Scheda lotto: note e registri

Cliccando un lotto si apre la scheda con dati (§4.1), posizioni, movimenti e albero genealogico. In più ha tre spazi. Le note libere servono per tutto ciò che è utile sapere; prenotazioni e previsioni hanno invece **campi strutturati**, perché il software deve poterli contare, filtrare e usare nei calcoli.

| Spazio | Campi | Perché strutturato |
| --- | --- | --- |
| Note | Testo libero, con data e autore registrati in automatico; non si cancellano, si aggiungono | – |
| Prenotazioni | Cliente, quantità, data prevista di consegna, stato (attiva, evasa, annullata) | Serve a calcolare la disponibilità |
| Previsione di vendita | Quantità, periodo previsto, cliente o mercato (facoltativo) | Serve a pianificare rinvasi e a confrontare previsto e venduto |

**Giacenza e disponibilità sono due numeri diversi**, entrambi calcolati:

- **Giacenza** = pezzi fisicamente presenti (somma dei movimenti).
- **Disponibile** = giacenza − prenotazioni attive. È il numero da mostrare ai commerciali e, in futuro, ai clienti.

Una prenotazione non sposta pezzi: quando la vendita avviene, diventa uno scarico e la prenotazione si chiude. Nel rinvaso totale le prenotazioni attive passano al figlio, perché il cliente aspetta quelle piante, non quel codice. Nel rinvaso parziale chi fa il rinvaso sceglie, per ogni prenotazione, se resta sul padre o passa al figlio.

## 5. Movimenti, giacenza e costi

Tutto ciò che succede a un lotto è un movimento. I movimenti non si modificano né si cancellano: un errore si corregge con un movimento di storno collegato all'originale. Come le rettifiche, gli storni li può fare solo un utente autorizzato dall'amministratore.

### 5.1 Tipi di movimento

| Tipo | Effetto sulla giacenza del lotto | Causali |
| --- | --- | --- |
| Carico | + quantità | Arrivo da acquisto, messa a radicare talee, rettifica inventario positiva |
| Scarico | − quantità | Vendita, scarto (moria, malattia, qualità), campione/omaggio, rettifica inventario negativa |
| Trasformazione | − sui padri, + sul figlio, in un'unica operazione | Rinvaso, unione, trasferimento tra sedi |
| Spostamento | Nessuno sul totale: − sulla posizione di partenza, + su quella di arrivo | Spostamento all'interno della stessa sede |

### 5.2 Campi di ogni movimento

Data e ora, utente, tipo e causale, lotto, quantità, posizione di partenza e/o arrivo, documento collegato (DDT, fattura, ordine cliente; facoltativo, perché le talee proprie non ne hanno), costo (se il movimento ne aggiunge), note. Una trasformazione registra in più l'elenco dei padri con le quantità prelevate, il figlio generato e gli scarti avvenuti durante l'operazione.

### 5.3 Regole di calcolo e controlli

- **Giacenza del lotto** = somma dei carichi − somma degli scarichi ± trasformazioni. Per posizione, si aggiungono gli spostamenti.
- **Il lotto si chiude da solo** quando la giacenza arriva a 0. Un lotto chiuso non riceve altri movimenti, salvo storni.
- **Nessuna giacenza negativa:** il software blocca uno scarico o un rinvaso superiore a quanto presente nel lotto (e nella posizione indicata).
- **Quadratura del rinvaso:** quantità prelevata dal padre = quantità caricata nel figlio + scarti. Il software non accetta una trasformazione che non quadra.
- **Inventario fisico:** si fa almeno 3 volte l'anno, senza calendario fisso. Un operatore conta le piante una per una e le annota; poi si inseriscono nel software, per ogni conteggio, codice articolo, lotto, serra o terrazza, data e pezzi contati. Il software confronta con la giacenza attesa in quella posizione e registra la differenza come rettifica con causale "inventario". Le rettifiche le può fare solo un utente con il permesso "rettifiche", assegnato dall'amministratore; agli altri utenti l'azione non compare. Valgono subito e restano nello storico con nome, data e quantità.

### 5.4 Costi che passano dal padre al figlio

Ogni lotto accumula costi; il costo unitario è il costo accumulato diviso per la giacenza.

- **Costi diretti:** acquisto del vaso ø5 (solo lotti da acquisto; le talee proprie non hanno costo d'acquisto, quindi il loro lotto parte da zero), vasi. Si registrano sul lotto quando avvengono.
- **Costi indiretti** (luce, acqua, manodopera; le serre non sono riscaldate): si inseriscono per sede e **mese di competenza**, presi da bollette e stipendi; una bolletta che copre più mesi (bimestrale, trimestrale) si inserisce una volta con il periodo da–a e si divide in parti uguali sui mesi. Ogni spesa è **prevista** (serve solo come promemoria e non pesa sui lotti) o **sostenuta**; una prevista diventa sostenuta con l'importo effettivo, senza modificare la riga originale, e una spesa sbagliata si storna. A mese chiuso, le spese sostenute della sede si dividono sulle piante presenti in quella sede nel mese, per numero di piante pesato sui giorni di presenza (pezzi × giorni): una pianta presente tutto il mese paga una quota intera, una arrivata a metà mese ne paga metà. Un lotto trasferito tra sedi nel mese paga a ciascuna sede la quota dei giorni passati lì. Il criterio deve essere un'impostazione modificabile, perché in futuro si potrà passare alla ripartizione per metro quadro occupato. Lo scopo è una stima del costo per pianta utile a fare i prezzi, non il margine esatto di ogni lotto. La manodopera è tutta qui: le ore non si registrano lotto per lotto.
- **Vendite e scarichi** escono al costo unitario del momento: il costo unitario del lotto non cambia.
- **Rinvaso:** il figlio eredita costo unitario del padre × pezzi prelevati, più i costi del rinvaso (vaso nuovo).
- **Scarti durante la crescita o il rinvaso:** il loro costo resta sulle piante sopravvissute. È il comportamento corretto: il costo vero di una pianta venduta comprende quelle morte per arrivarci.
- **Unione:** il figlio somma i costi conferiti da ciascun padre.

### 5.5 Magazzino materiali e consumo nel rinvaso

Accanto al magazzino piante ci sono **magazzini separati, uno per ogni tipo di materiale**, ciascuno con la sua pagina, il suo elenco e le sue giacenze per sede: vasi, ciotole, vassoi, etichette, terriccio, concimi, prodotti fitosanitari, altro. L'amministratore può aggiungere altri magazzini. Secondo il tipo, un magazzino si gestisce in uno di due modi:

| Tipo | Esempi | Come si gestisce |
| --- | --- | --- |
| A pezzo | Vasi, ciotole, vassoi, etichette | Giacenza contata. Vasi e ciotole sono due categorie, ciascuna con diametro e colore. Nel rinvaso vasi e ciotole si scaricano in automatico |
| Sfusi e di consumo | Terriccio, concimi, prodotti fitosanitari | Solo **registro acquisti**: cosa, quanto, prezzo, date. Nessuno scarico automatico e nessun costo sul lotto |

**Registro acquisti.** Ogni acquisto di materiale registra: data, fornitore, materiale, quantità e unità (es. 20 sacchi da 70 L), prezzo, DDT o fattura, sede. Per ogni materiale il software mostra:

- lo storico degli acquisti con le date;
- ogni quanto si riacquista in media (es. terriccio ogni 6 settimane);
- quantità e spesa per mese e per anno, e l'andamento del prezzo.

**Avvisi di riacquisto.** Non richiesti per ora (deciso 4 dic).

**Vasi per sede.** Vasi e ciotole hanno una giacenza separata per ogni sede. Si ordinano a bancali: l'acquisto registra il numero di bancali e i pezzi per bancale, poi con "Distribuisci alle sedi" si indica quanti bancali vanno a IT-001 e quanti a IT-002. La giacenza di ciascuna sede sale di conseguenza.

**Magazzino vassoi.** I vassoi su cui si possono vendere le piante hanno un magazzino a parte, contato a pezzo e per sede. Tipi, misure e uso dei vassoi li definisce il settore commerciale.

**Vasi nel rinvaso (confermato).** Il modulo di rinvaso propone 1 vaso del tipo scelto (es. ø14 grigio) per ogni pianta rinvasata. L'operatore può correggere il numero (vasi rotti, scarti). Alla conferma i vasi escono dal magazzino della sede e il loro costo, all'ultimo prezzo d'acquisto, va sul lotto figlio.

**Costo degli sfusi (stima).** Non richiesto per ora (deciso 3 dic): terriccio e concimi restano solo nel registro acquisti e non entrano nel costo del lotto. Se in futuro servisse, il metodo sarebbe questo:

1. Terriccio: la spesa di un periodo (proposta: trimestre) si divide sui lotti rinvasati nello stesso periodo, in proporzione ai pezzi rinvasati pesati per il diametro del vaso (un ø19 usa più terra di un ø9).
2. Concimi: la spesa del periodo si divide sui lotti presenti, in proporzione a pezzi × giorni, come gli altri costi indiretti (§5.4).

Il risultato è una stima, non un consumo misurato. Basta per avere un costo per lotto realistico; un periodo lungo come il trimestre attenua l'effetto degli acquisti fatti a scorta.

### 5.6 Scarico delle vendite dalla fatturazione

Vendite e fatturazione sono un settore separato, ma ogni vendita deve scaricare il magazzino **in automatico**, senza doppio inserimento.

1. Nella riga di vendita (DDT o fattura) l'utente inserisce il **codice articolo**: il cliente ordina sempre per codice articolo.
2. Il software mostra i **lotti aperti di quell'articolo**, con giacenza, disponibile e posizione (sede e serra o terrazza) di ciascuno.
3. L'utente sceglie da quale lotto, e da quale posizione, scalare le piante. Una riga può prendere piante da più lotti (es. 300 da un lotto e 200 da un altro).
4. All'emissione del documento il magazzino registra uno **scarico per vendita** per ogni lotto scelto, collegato al documento e al cliente. Se il lotto aveva una prenotazione di quel cliente, la prenotazione si chiude.
5. Se il documento viene annullato, il magazzino registra lo storno degli scarichi.

Per lo sviluppo: il magazzino espone due funzioni al settore vendite, "lotti disponibili per articolo" e "scarica per vendita" (lotto, posizione, quantità, documento, cliente). Le stesse regole di §5.3 valgono anche qui: nessuna giacenza negativa, nessuno scarico da un lotto bloccato o chiuso.

### 5.7 Utenti e permessi

- Esiste un profilo **amministratore**, che può fare tutto.
- L'amministratore crea gli altri profili e, per ciascuno, decide quali azioni sono permesse con un elenco di permessi da attivare o disattivare. Esempi di permessi: creare e modificare articoli; caricare lotti (acquisto e talea); spostare; rinvasare e unire; scartare; trasferire tra sedi; fare rettifiche e storni; inserire i costi indiretti; vedere i costi; gestire i materiali.
- Un'azione non permessa non compare all'utente, né da computer né da telefono.
- Ogni movimento registra l'utente che l'ha fatto.

## 6. Esempi svolti

Articoli, date e costi qui sotto sono **numeri di esempio** per mostrare il funzionamento, non dati aziendali.

### Esempio A – Arrivo, vendita parziale, rinvaso totale (lotto 2607-034)

A luglio 2026 arrivano 1000 Ficus ø9 (`V09-FICBEN`) a 1,20 €/pz. A settembre se ne vendono 350. A luglio 2027 i 650 rimasti vengono rinvasati in ø14 e 20 muoiono durante il rinvaso.

| Data | Movimento | Lotto | Q.tà | Giacenza lotto | Costo lotto | Costo unitario |
| --- | --- | --- | --- | --- | --- | --- |
| 07/2026 | Carico – arrivo da acquisto | 2607-034 | +1000 | 1000 | 1.200 € | 1,20 € |
| 09/2026 | Scarico – vendita | 2607-034 | −350 | 650 | 780 € | 1,20 € |
| 09/2026–06/2027 | Quota costi indiretti (luce, acqua, manodopera) | 2607-034 | – | 650 | 1.105 € | 1,70 € |
| 07/2027 | Trasformazione – rinvaso (uscita) | 2607-034 | −650 | 0, **chiuso** | 0 € | – |
| 07/2027 | Trasformazione – scarto durante il rinvaso | – | 20 | – | – | – |
| 07/2027 | Trasformazione – rinvaso (ingresso) | 2607-034-A (`V14-FICBEN`) | +630 | 630 | 1.105 + 315 = 1.420 € | 2,25 € |

Cosa si vede: la vendita non crea codici, è solo un movimento. Il rinvaso chiude il padre (resta nello storico) e crea `2607-034-A`, collegato a `2607-034`. I 315 € sono il costo del rinvaso (0,50 €/pz, il vaso nuovo). I 20 pezzi morti non hanno un costo a parte: il loro costo (20 × 1,70 = 34 €) resta distribuito sui 630 sopravvissuti. L'anagrafica di `V09-FICBEN` e `V14-FICBEN` non è mai stata toccata.

### Esempio B – Rinvaso parziale

Stesso punto di partenza (650 pz ø9 a luglio 2027), ma se ne rinvasano solo 400, con 10 scarti.

- `2607-034` scende a 250 pz e **resta aperto** come ø9.
- Nasce `2607-034-A`, ø14, 390 pz.
- A ottobre 2027 si rinvasano anche i 250 rimasti, senza scarti: nasce `2607-034-B`, ø14, 250 pz, e `2607-034` si chiude.

`-A` e `-B` sono lo stesso articolo ma restano lotti distinti, perché hanno date e costi diversi. Si possono unire (esempio D).

### Esempio C – Seconda generazione

Nel 2028 `2607-034-A` (390 pz ø14) ne vende 200; i 190 rimasti passano in ø19 con 5 scarti. Nasce `2607-034-A1`, `V19-FICBEN`, 185 pz. Leggendo l'etichetta si capisce subito: radice `2607-034` (arrivato a luglio 2026), primo rinvaso `A`, secondo rinvaso `1`.

### Esempio D – Unione

A novembre 2027 restano 60 pz di `2607-034-B` e 40 pz di un altro lotto dello stesso articolo, `2609-012-A`. Vengono messi sullo stesso bancale come un unico lotto.

- Nasce un **nuovo lotto radice** `2711-005`, `V14-FICBEN`, 100 pz, origine "unione".
- Padri registrati: `2607-034-B` (60 pz) e `2609-012-A` (40 pz). Entrambi si chiudono.
- Il costo di `2711-005` è la somma dei costi conferiti dai due padri.

### L'albero che il software mostra per gli esempi B, C e D

```
2607-034  V09-FICBEN  (acquisto 07/2026, 1000 pz)
├── 2607-034-A  V14-FICBEN  (rinvaso 07/2027, 390 pz)
│   └── 2607-034-A1  V19-FICBEN  (rinvaso 2028, 185 pz)
└── 2607-034-B  V14-FICBEN  (rinvaso 10/2027, 250 pz)
    └── 2711-005  V14-FICBEN  (unione 11/2027, 100 pz)
            ↑ secondo padre: 2609-012-A (40 pz)
```

## 7. Da verificare e decisioni aperte

### Fuori da questo documento

La parte fitosanitaria (trattamenti, passaporto delle piante, RUOP, certificati per l'export; i prodotti fitosanitari compaiono qui solo come magazzino acquisti, §5.5), le spedizioni e le regole di vendita per carrello CC (si vende almeno 1 CC, salvo piante molto grandi; piante sfuse, su vassoi o carrelli interi di una pianta) e i prezzi di vendita (listino e offerte personalizzate) saranno settori separati del gestionale e non sono trattati in questo documento. Il magazzino conosce solo i costi di produzione della pianta, non il prezzo a cui si vende.

### Decisioni ancora da prendere

- [x] Vendete solo in UE o anche fuori? Cambia la parte documentale dell'export. Deciso: anche fuori UE.
- [x] Volumi reali: lotti nuovi al mese (conferma che 3 cifre bastano), varietà e lotti attivi. Deciso: 3 cifre bastano.
- [x] Settori: dividere serre e terrazze in bancali o file? Deciso: per ora no (§4.3).
- [x] Data di riferimento per le talee: messa a radicare (proposta) o altro momento. Deciso: messa a radicare.
- [x] Metodo di ripartizione dei costi indiretti. Deciso: luce, acqua e manodopera, totale per sede, ~~ogni trimestre~~ mese per mese (dopo la prova con il referente: i trimestri non erano comodi), per numero di piante × giorni; il metro quadro si attiva quando tutte le serre usate hanno la superficie.
- [x] Copertura di rete in serre e terrazze: serve l'app offline? Deciso: per ora no.
- [x] Etichette e stampante: materiale resistente, stampa in campo o in ufficio. Deciso: già risolto dall'azienda.
- [x] Chi può approvare rettifiche di inventario e storni. Deciso: rettifiche e storni li fa solo l'utente autorizzato dall'amministratore, senza altra approvazione.
- [x] Prefisso sede: formato esatto (IT-001 / IT-002 o codice RUOP) e se un trasferimento tra sedi può cambiare solo il prefisso o deve generare un lotto nuovo. Deciso: IT-001 / IT-002, il trasferimento genera un lotto nuovo (§2).
- [x] Dati richiesti per un trasferimento di piante tra le due sedi. Deciso: il modulo mostra tutti i dati del lotto, modificabili prima di salvare (§4.5).
- [x] Costo degli sfusi: periodo di ripartizione (trimestre proposto) e se pesare per diametro del vaso (proposta) o solo per pezzi. Deciso: non serve, resta solo il registro acquisti.
- [x] Costo dei vasi: media ponderata degli acquisti o ultimo prezzo. Deciso: ultimo prezzo.
- [x] Altezza: se la stessa varietà nello stesso vaso si vende a prezzi diversi per altezza (es. 50/70 e 70/90 cm), l'altezza entra nel codice articolo come suffisso (es. `V14-FICBEN-5070`); altrimenti resta solo un campo. Deciso: resta solo un campo, non entra nel codice.
- [x] Vaso e ciotola: confermare che a listino e negli ordini dei clienti sono prodotti diversi. Se il cliente non li distingue, il contenitore passa da campo dell'articolo a campo del lotto, come il colore. Confermato: sono prodotti diversi.

## 8. Guida per lo sviluppo

Questa sezione riassume il documento in una forma pensata per chi sviluppa, anche con Claude: glossario, dati, regole numerate e casi di prova. Se qualcosa qui sembra in contrasto con le sezioni 1–7, valgono le sezioni 1–7 e il punto va segnalato.

### 8.1 Come usare questo documento con Claude

- Salvare il documento nel repository come `docs/specifiche/specifiche-magazzino.md` e citarlo nel file `CLAUDE.md` del progetto, ad esempio: "Le regole del magazzino sono in docs/specifiche/specifiche-magazzino.md. Rispettale e cita il numero della regola (R1, R2…) nei test che la verificano."
- Lavorare per fasi (§8.6). Per ogni fase chiedere a Claude prima un piano, poi i test delle regole e dei casi di prova (§8.5), poi il codice.
- Tenere i calcoli (codice lotto, giacenza, quadrature, costi) in funzioni separate dall'interfaccia, ciascuna con i suoi test.
- Se una regola cambia, si aggiorna prima questo documento e poi il codice.

### 8.2 Glossario

| Termine | Significato |
| --- | --- |
| Sede | Luogo fisico dell'azienda: `IT-001` o `IT-002` |
| Area | Serra (S1…) o terrazza (T1…) dentro una sede |
| Settore | Suddivisione di un'area. Previsto ma non attivo |
| Posizione | Sede + area (+ settore, quando attivo) |
| Varietà | La pianta (es. Ficus benjamina), codice di 6 lettere |
| Articolo | Varietà + contenitore + diametro: ciò che il cliente ordina (es. `V14-FICBEN`) |
| Lotto | Gruppo fisico di piante dello stesso articolo, con storia, costi e codice propri |
| Lotto radice | Lotto senza padri nel codice (acquisto, talea, unione, rinvaso con più padri) |
| Lotto figlio | Lotto nato da una trasformazione (rinvaso, trasferimento tra sedi) |
| Movimento | Ogni evento che cambia giacenza o posizione di un lotto |
| Trasformazione | Movimento che chiude (in tutto o in parte) uno o più lotti e ne crea uno nuovo |
| Storno | Movimento che annulla un movimento sbagliato, collegato all'originale |
| Rettifica | Movimento che allinea la giacenza al conteggio d'inventario |
| Giacenza | Pezzi presenti, calcolati dai movimenti |
| Disponibile | Giacenza meno prenotazioni attive |
| CC | Carrello di vendita: unità usata da vendite e spedizioni |

### 8.3 Dati principali

| Tabella | Campi chiave | Note |
| --- | --- | --- |
| Sede | codice (`IT-001`), nome |  |
| Area | sede, codice (S1, T1…), tipo (serra o terrazza), archiviata sì/no | Mai cancellata |
| Varieta | codice (6 lettere, unico), nome botanico, nomi commerciali, famiglia |  |
| Articolo | codice (unico), varietà, contenitore (V/C), diametro cm, forma, altezza min e max, pezzi per pianale con e senza vassoio, pezzi per carrello, peso, EAN, stato, 2 foto | Mai cancellato |
| Lotto | codice (unico), articolo, sede, origine, data di nascita, tipo vaso, stato, fornitore e documento (solo acquisto) | Giacenza e costi non sono campi: si calcolano |
| Genealogia | lotto padre, lotto figlio, quantità prelevata | Più righe per unione e rinvaso con più padri |
| Movimento | data e ora, utente, tipo, causale, lotto, quantità, posizione di partenza e arrivo, documento, cliente, costo, movimento stornato, note | Mai modificato né cancellato |
| Prenotazione | lotto, cliente, quantità, data di consegna prevista, stato |  |
| PrevisioneVendita | lotto, quantità, periodo, cliente o mercato |  |
| NotaLotto | lotto, testo, data, utente | Solo aggiunta |
| BloccoLotto | lotto, data blocco, motivo, utente, data sblocco, utente sblocco |  |
| StoricoModifiche | tabella, record, campo, valore prima e dopo, data, utente | Per ogni dato corretto a mano |
| Materiale | magazzino di appartenenza (vasi, ciotole, vassoi, etichette, terriccio, concimi, prodotti fitosanitari, altro), descrizione, diametro, colore, gestione (a pezzo o solo registro) |  |
| AcquistoMateriale | data, fornitore, materiale, quantità, unità, bancali e pezzi per bancale, prezzo, documento |  |
| MovimentoMateriale | materiale, sede, quantità (+/−), causale (distribuzione alle sedi, rinvaso, rettifica), lotto collegato | Giacenza per sede = somma |
| CostoIndiretto | sede, periodo di competenza (mese da–a), voce (luce, acqua, manodopera, altro), importo, stato (prevista/sostenuta), scadenza, nota facoltativa | Correzioni con righe nuove: sostituzione (prevista → sostenuta) e storno |
| QuotaCostoLotto | lotto, sede, mese, pezzi-giorno, importo | Calcolata; nel lotto entra come riga di costo (solo la differenza se si ricalcola) |
| Utente, Profilo, Permesso | utente → profilo → permessi attivi | Un solo amministratore iniziale |

### 8.4 Regole

**Codici**

- **R1.** Codice lotto: `IT-SSS-AAMM-NNN` più un eventuale suffisso. Espressione regolare: `^IT-\d{3}-\d{4}-\d{3,4}(-[A-HJ-NP-Z1-9]+)?$`.
- **R2.** NNN è un progressivo per mese, unico per tutta l'azienda (non per sede), assegnato dal software al momento della registrazione. Due registrazioni contemporanee non devono mai ricevere lo stesso numero.
- **R3.** AAMM: data di arrivo in azienda per gli acquisti; data di messa a radicare per le talee; data dell'operazione per unione e rinvaso con più padri.
- **R4.** Un figlio prende il codice del padre e aggiunge un carattere. Le generazioni alternano lettera e numero: lettere da A a Z senza I e O (24), numeri da 1 a 9. Il carattere segue l'ordine di creazione dei figli dello stesso padre (`-A`, `-B`…; `-A1`, `-A2`…).
- **R5.** Trasferimento tra sedi: il figlio ha il prefisso della sede di arrivo e il carattere successivo secondo R4.
- **R6.** Unione: nuovo codice radice (R2, R3). Solo lotti dello stesso articolo e dello stesso tipo di vaso.
- **R7.** Rinvaso con più padri (lotti della stessa varietà con vasi diversi): nuovo codice radice, un solo figlio.
- **R8.** Codice articolo: `^[VC]\d{2}(V\d)?-[A-Z]{6}(-[A-Z]{2})?$` (es. `V14-FICBEN`, `V05V5-FICBEN`, `V14-FICBEN-AL`). Codice varietà: 6 lettere, unico; in caso di conflitto lo sceglie l'utente.

**Lotti e movimenti**

- **R9.** Un lotto ha un solo articolo, un solo tipo di vaso e una sola sede per tutta la vita. Può stare in più aree della stessa sede.
- **R10.** La giacenza non è mai un campo modificabile: è la somma dei movimenti, per lotto e per posizione.
- **R11.** Nessuna giacenza negativa, né sul lotto né sulla singola posizione.
- **R12.** Quadratura di ogni trasformazione: pezzi prelevati dai padri = pezzi caricati nel figlio + scarti.
- **R13.** Un lotto con giacenza 0 si chiude da solo e non riceve altri movimenti, salvo storni.
- **R14.** I movimenti non si modificano né si cancellano. Un errore si corregge con uno storno collegato all'originale.
- **R15.** Un lotto bloccato non si vende, non si sposta e non si trasforma. Solo l'amministratore blocca e sblocca, sempre con un motivo; data, utente e motivo restano nello storico.
- **R16.** Rettifica d'inventario: l'utente inserisce articolo, lotto, area, data e pezzi contati; il software registra la differenza rispetto alla giacenza attesa in quella posizione.
- **R17.** Vendita: per ogni riga del documento di vendita l'utente sceglie lotto e posizione (anche più lotti); all'emissione il magazzino registra uno scarico per ciascuno. L'annullamento del documento genera gli storni.
- **R18.** Disponibile = giacenza − prenotazioni attive. Nel rinvaso totale le prenotazioni attive passano al figlio; nel parziale chi fa il rinvaso sceglie, per ogni prenotazione, padre o figlio.
- **R19.** Ogni dato del lotto corretto a mano (es. nel trasferimento tra sedi) salva valore precedente, data e utente.
- **R27.** Il vaso o la ciotola di un lotto devono sempre coincidere con il codice articolo: `V14-…` = vaso ø14 (magazzino vasi), `C20-…` = ciotola ø20 (magazzino ciotole), `V05V5-…` = vaso ø5,5. Il vaso cambia solo con un rinvaso, che cambia anche l'articolo. Ricevimento, talea, rinvaso, unione e trasferimento rifiutano un vaso incompatibile; il vaso resta facoltativo e, se non è indicato ma esiste un solo vaso compatibile, il software usa quello. I lotti registrati prima della regola con un vaso incoerente si correggono dall'elenco dei lotti incoerenti (solo amministratore): è un dato anagrafico del lotto, non un movimento, e la correzione resta nello storico come in R19.

**Costi**

- **R20.** Costo unitario del lotto = costo accumulato ÷ giacenza. Vendite e scarti escono al costo unitario del momento.
- **R21.** In una trasformazione il figlio riceve costo unitario del padre × pezzi prelevati (scarti compresi), più il costo dei vasi nuovi. Gli scarti non hanno un costo a parte.
- **R22.** Vasi nel rinvaso: proposto 1 per pianta caricata nel figlio, modificabile; escono dal magazzino vasi della sede e valgono l'ultimo prezzo d'acquisto.
- **R23.** Lotto da talea: costo iniziale 0. Il trasferimento tra sedi non aggiunge costi.
- **R24.** Costi indiretti: per sede e mese, solo spese sostenute e solo a mese chiuso; una spesa su più mesi pesa in parti uguali su ciascun mese. Quota del lotto = totale del mese della sede × pezzi-giorno del lotto in quella sede ÷ pezzi-giorno di tutti i lotti della sede. I pezzi-giorno sono la somma, giorno per giorno, della giacenza del lotto nella sede. Il criterio (oggi pezzi-giorno, in futuro metri quadri) è un'impostazione.
- **R25.** Terriccio, concimi e prodotti fitosanitari non entrano nel costo del lotto.

**Utenti**

- **R26.** Ogni azione è legata a un permesso. L'amministratore ha tutti i permessi e assegna gli altri. Un'azione non permessa non compare e viene rifiutata anche dal server.

### 8.5 Casi di prova

| # | Situazione | Risultato atteso | Regola |
| --- | --- | --- | --- |
| T1 | Primo carico di luglio 2026 in IT-001 | `IT-001-2607-001` | R1, R2 |
| T2 | Primo rinvaso di `IT-001-2607-034` | `IT-001-2607-034-A` | R4 |
| T3 | Secondo rinvaso dallo stesso padre | `IT-001-2607-034-B` | R4 |
| T4 | Rinvaso di `-A` | `IT-001-2607-034-A1` | R4 |
| T5 | Nono figlio a lettera dello stesso padre (dopo `-H`) | `-J` (la I è saltata) | R4 |
| T6 | Trasferimento di `IT-001-2607-034-A` (primo figlio) in IT-002 | `IT-002-2607-034-A1` | R5 |
| T7 | Unione a novembre 2027, quinto lotto del mese | `IT-00X-2711-005`, due righe di genealogia | R6 |
| T8 | Unione di un lotto `V14-FICBEN` con un `V19-FICBEN` | Rifiutata | R6 |
| T9 | Scarico di 700 pz da un lotto con 650 | Rifiutato | R11 |
| T10 | Rinvaso: prelevati 400, figlio 390, scarti 5 | Rifiutato (non quadra) | R12 |
| T11 | Vendita da un lotto bloccato | Rifiutata | R15 |
| T12 | Utente senza permesso "rettifiche" | Azione non visibile; chiamata al server rifiutata | R26 |
| T13 | Esempio A (§6): carico 1000 a 1,20 €, vendita 350, quota indiretti 325 €, rinvaso 650 con 20 scarti, vasi 0,50 € | Padre chiuso; figlio 630 pz, costo 1.420 €, unitario 2,25 € | R20–R22 |
| T14 | Costi indiretti IT-001 a gennaio: 3.900 €. Lotto X 1.000 pz per 31 giorni, lotto Y 500 pz per 16 giorni | X 3.100 €, Y 800 € | R24 |
| T15 | Inventario: attesi 650 in S3, contati 640 | Rettifica −10 con causale "inventario" | R16 |
| T16 | Ricevimento di 1000 `V24-OLEEUR` con vaso ø19 | Rifiutato: «Il vaso scelto è ø19 ma l'articolo V24-OLEEUR richiede un vaso ø24». Con vaso ø24 accettato | R27 |

### 8.6 Ordine di sviluppo consigliato

1. Anagrafiche: sedi, aree, varietà, articoli; utenti, profili e permessi.
2. Lotti e carichi: ricevimento da acquisto (anche diviso in più lotti), nuovo lotto da talea, generazione dei codici.
3. Movimenti semplici: spostamento, scarto, rettifica, storno, blocco e sblocco.
4. Trasformazioni e genealogia: rinvaso (anche parziale e con più padri), unione, trasferimento tra sedi; albero genealogico.
5. Magazzino digitale da computer: albero delle posizioni, elenco lotti, trascinamento.
6. Magazzini materiali, uno per tipo: vasi, ciotole e vassoi per sede, distribuzione dei bancali, registro acquisti di terriccio, concimi e prodotti fitosanitari.
7. Costi: diretti, vasi nel rinvaso, costi indiretti mensili.
8. Collegamento con vendite e fatturazione: le due funzioni di §5.6.
9. App da telefono (§4.4).
