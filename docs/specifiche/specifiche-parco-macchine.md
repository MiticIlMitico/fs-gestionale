# Specifiche gestionale: parco macchine

> 14 dicembre 2026 · SF SOLUTION. Trascrizione fedele del PDF in `docs/specifiche/originali/Specifiche gestionale parco macchine.pdf`.
> Le note «**Nel gestionale**» (in fondo, §13) dicono come il documento è stato applicato al software esistente.

Questo documento dice come il gestionale registra mezzi e attrezzature, contatori, manutenzioni, scadenze e spese, ed è scritto per chi lo svilupperà. È un settore dello stesso software del documento "Specifiche gestionale: anagrafica articoli e lotti" (il magazzino). Usa le stesse sedi (`IT-001`, `IT-002`), gli stessi utenti e permessi e la stessa voce di costi indiretti per sede. Introduce inoltre il documento di spesa, una tabella comune che la contabilità generale riuserà quando verrà specificata.

## 1. Principi

1. **Il codice del mezzo non cambia mai.** Sede, targa, stato e proprietario sono campi. Il codice resta valido anche se il mezzo cambia sede o targa.
2. **Niente si cancella, si chiude.** Un mezzo venduto, rottamato o restituito cambia stato e resta nello storico con tutte le sue spese. Le registrazioni sbagliate si correggono con uno storno, mai modificando l'originale. È la stessa regola del magazzino.
3. **Il contatore non si scrive a mano.** Km o ore del mezzo sono sempre l'ultima lettura registrata. Una lettura non può essere più bassa della precedente.
4. **Ogni spesa ha un mezzo e, se c'è, un documento.** Una fattura si può dividere su più mezzi. Una spesa senza documento è ammessa solo con permesso e causale.
5. **Pochi dati obbligatori.** I mezzi già in azienda da anni si inseriscono anche senza prezzo d'acquisto, fornitore o data di acquisto: ci sono e basta.
6. **Lavora l'ufficio.** Tutte le registrazioni si fanno da computer, dall'ufficio. Gli avvisi restano dentro il gestionale, e l'ufficio li comunica al titolare.

## 2. Codice mezzo

Ogni mezzo ha un codice `TT-NNN` assegnato dal software alla creazione.

| Parte | Valori | Significato |
|---|---|---|
| TT | MZ o AT | MZ = mezzo semovente (trattore, muletto, auto, furgone, camion). AT = attrezzatura non semovente (miscelatrice, invasatrice, irroratrice, rimorchio) |
| NNN | 001–999 | Progressivo unico per tipo, mai riusato, nemmeno dopo la chiusura del mezzo |

Esempi: `MZ-001` (trattore), `MZ-014` (muletto), `AT-003` (miscelatrice).

- La sede non è nel codice, a differenza del lotto: i mezzi stanno quasi sempre nella stessa sede e un cambio di sede non deve cambiare il codice.
- La targa è un campo. È unica tra i mezzi attivi, ma non è obbligatoria (muletti e attrezzature spesso non sono targati).
- Se serve, ogni mezzo ha anche un nome interno libero (es. "Trattore grande serre") per trovarlo più in fretta.

## 3. Anagrafica mezzo

La scheda mezzo ha pochi campi obbligatori e molti facoltativi, così i mezzi storici entrano subito e i dati si completano col tempo.

### 3.1 Campi obbligatori

| Campo | Note |
|---|---|
| Codice | Assegnato dal software (§2) |
| Tipo | Mezzo (MZ) o attrezzatura (AT) |
| Categoria | Trattore, muletto, auto, furgone, camion, macchina operatrice, miscelatrice, invasatrice, irroratrice, rimorchio, altro. L'amministratore può aggiungerne |
| Descrizione | Marca e modello, oppure testo libero se non si conoscono |
| Sede assegnata | IT-001 o IT-002 |
| Unità del contatore | Km oppure ore, una sola, scelta alla creazione (§4) |
| Lettura iniziale | Km o ore al momento dell'inserimento, con data |
| Stato | Attivo alla creazione (§3.3) |

### 3.2 Campi facoltativi

- **Identificazione:** nome interno, targato sì/no, targa, numero di telaio o matricola, marca, modello, anno di costruzione, data di immatricolazione.
- **Caratteristiche:** alimentazione (gasolio, benzina, elettrico, GPL, metano, nessuna), potenza (kW), portata (kg, per i muletti), massa (kg), capacità serbatoio (l), misure pneumatici, note tecniche libere.
- **Provenienza:** data di entrata in azienda, possesso (proprietà, leasing, noleggio), fornitore, prezzo d'acquisto, documento d'acquisto. Per leasing e noleggio: società, rata, periodicità, data di fine contratto.
- **Allegati:** foto e documenti (libretto, polizza, certificati, manuale), ciascuno con un tipo e una data.

Ogni modifica a mano di un campo finisce nello storico modifiche, con valore prima e dopo, data e utente, come nel magazzino.

### 3.3 Stati del mezzo

| Stato | Quando | Dati richiesti |
|---|---|---|
| Attivo | In uso | — |
| Fermo | In riparazione o inutilizzato | Motivo, data inizio, data fine prevista |
| Venduto | Ceduto a terzi | Data, acquirente, prezzo (facoltativo) |
| Rottamato | Demolito | Data, documento di demolizione (facoltativo) |
| Restituito | Fine leasing o noleggio | Data |

Venduto, rottamato e restituito sono stati di chiusura. Un mezzo chiuso non riceve letture, interventi o spese con data successiva alla chiusura, e le sue scadenze aperte si annullano.

### 3.4 Sede assegnata

Ogni mezzo ha una sede assegnata, con storico delle assegnazioni (sede, dal, al). Un cambio di sede si registra con una data e serve alla ripartizione dei costi (§8). Gli spostamenti occasionali per necessità non si registrano: il costo resta alla sede assegnata.

## 4. Contatori

Ogni mezzo conta in km oppure in ore, mai tutti e due, e il valore attuale è sempre l'ultima lettura registrata.

- **Scelta dell'unità.** Si sceglie alla creazione del mezzo. Si può cambiare solo finché non esiste nessuna lettura oltre quella iniziale; dopo, solo l'amministratore, con causale.
- **Lettura.** Data, valore, utente, origine (lettura manuale, intervento, rifornimento). Le letture si inseriscono anche dentro un intervento o un rifornimento, senza aprire un'altra maschera.
- **Controlli.** Una lettura non può essere più bassa di una lettura con data precedente, né più alta di una con data successiva. Data futura non ammessa. Un salto anomalo (più di una soglia impostabile al giorno, es. 1.000 km o 24 ore) chiede conferma.
- **Sostituzione del contatore.** Se il contachilometri o il contaore viene sostituito o azzerato, si registra una lettura speciale con valore finale del vecchio e valore iniziale del nuovo. L'uso totale del mezzo è la somma dei tratti.
- **Uso nel periodo.** Km o ore percorsi in un periodo = differenza tra le letture ai bordi del periodo (con interpolazione lineare tra le due letture più vicine, se mancano letture esatte).
- **Promemoria.** Il gestionale segnala i mezzi attivi senza letture da più di N giorni (N impostabile dall'amministratore), perché senza letture le manutenzioni a km o a ore non si calcolano.

## 5. Manutenzioni

La manutenzione ha tre parti: il piano (cosa va fatto e ogni quanto), gli interventi da fare (generati dal piano o segnalati a mano) e gli interventi fatti (con costi e documenti).

### 5.1 Piano di manutenzione

Ogni mezzo ha un piano fatto di voci. Ogni voce ha:

- descrizione (tagliando, cambio olio motore, filtri, olio idraulico, cinghie, ingrassaggio, pneumatici, batteria, altro);
- intervallo nell'unità del contatore (es. ogni 250 ore o 15.000 km), intervallo in mesi, oppure tutti e due: scade la prima soglia raggiunta;
- preavviso in unità del contatore e in giorni (es. 25 ore e 30 giorni prima).

La scadenza di una voce si calcola dall'ultimo intervento fatto su quella voce. Se non c'è nessun intervento (mezzo storico), si parte dalla lettura iniziale e dalla data di inserimento. L'amministratore può salvare dei modelli di piano per categoria (es. "Muletto elettrico") e applicarli a più mezzi; dopo l'applicazione il piano del mezzo si modifica da solo.

### 5.2 Interventi da fare

Un intervento da fare nasce in due modi:

1. **Dal piano:** il software lo crea quando una voce entra nel preavviso.
2. **A mano:** l'ufficio registra un guasto o un'anomalia comunicata dagli operai, con descrizione, priorità (bassa, normale, urgente) e, se serve, il mezzo in stato fermo.

| Stato | Significato |
|---|---|
| Aperto | Da fare, non ancora programmato |
| Programmato | Ha una data e, se nota, l'officina |
| Chiuso | Collegato all'intervento fatto che lo risolve |
| Annullato | Non più necessario, con motivo |

Un intervento è scaduto quando la voce del piano ha superato la soglia (contatore o data) ed è ancora aperto o programmato.

### 5.3 Interventi fatti

Ogni intervento fatto registra:

- mezzo, data, lettura del contatore (obbligatoria per i mezzi con voci del piano a km o ore);
- tipo: manutenzione ordinaria, riparazione, pneumatici, revisione o verifica, altro;
- voci del piano eseguite: ciascuna riparte da questo intervento;
- interventi da fare che chiude;
- officina: interna o esterna (fornitore);
- descrizione del lavoro, ricambi usati (testo libero), ore di manodopera;
- costo: una o più righe di spesa (§7), di solito collegate alla fattura dell'officina. La fattura si può collegare anche dopo, quando arriva;
- fermo del mezzo: dal… al… (facoltativo). Se il mezzo era in stato fermo, l'intervento propone di rimetterlo attivo.

Gli interventi interni senza fattura hanno costo zero, oppure il costo dei ricambi se c'è un documento d'acquisto.

## 6. Scadenze e avvisi

Le scadenze amministrative (assicurazione, bollo, revisione, contratti) si gestiscono come le manutenzioni a data, e tutti gli avvisi stanno in una sola pagina del gestionale.

### 6.1 Tipi di scadenza

L'amministratore gestisce l'elenco dei tipi. Elenco iniziale proposto:

| Tipo | Periodicità proposta | Note |
|---|---|---|
| Assicurazione | 12 mesi | Compagnia, numero polizza, periodo di copertura dal/al, premio |
| Bollo (tassa di possesso) | 12 mesi | Solo mezzi per cui è dovuto |
| Revisione | Impostabile per mezzo | Per i mezzi targati che la richiedono |
| Verifica periodica | Impostabile per mezzo | Es. verifiche su mezzi o attrezzature di sollevamento |
| Fine leasing o noleggio | Una volta | Dalla scheda mezzo (§3.2) |
| Fine garanzia | Una volta | Facoltativa |

Le periodicità sono proposte modificabili, non regole di legge: il software non contiene scadenze di legge fisse, perché le norme cambiano. Chi inserisce la scadenza decide la data.

### 6.2 Scadenza

Ogni scadenza ha: mezzo, tipo, data di scadenza, importo (facoltativo), documento collegato (facoltativo), stato (aperta, rinnovata, annullata). Quando si registra il rinnovo, la scadenza passa a "rinnovata" e il software propone la successiva con la periodicità del tipo. La spesa del rinnovo (premio, bollo) entra come riga di spesa (§7).

### 6.3 Pagina "Scadenze e manutenzioni"

Un'unica pagina mostra, per tutti i mezzi o filtrata per sede, categoria e mezzo:

- scadenze e manutenzioni scadute (in rosso), in preavviso (in arancione) e programmate;
- interventi da fare aperti, per priorità;
- mezzi fermi e mezzi senza letture recenti (§4).

Il preavviso di default è impostabile per tipo di scadenza. Nella home del gestionale un contatore mostra quante voci sono scadute o in preavviso. Non ci sono email né notifiche fuori dal gestionale: l'ufficio comunica al titolare. Per farlo, la pagina si stampa o si esporta in PDF.

## 7. Spese, documenti di spesa e contabilità

Ogni costo di un mezzo è una riga di spesa collegata a un mezzo. Le righe nascono da un documento di spesa (fattura, nota di credito, ricevuta), che di norma si carica dal file XML della fattura elettronica.

### 7.1 Documento di spesa (tabella comune)

Il documento di spesa è la stessa tabella che userà la contabilità generale: il parco macchine la crea, la contabilità la riuserà senza duplicarla. Campi:

- fornitore (anagrafica comune, riconosciuto per partita IVA);
- tipo documento: fattura, nota di credito, ricevuta o scontrino, avviso di pagamento (es. bollo), quietanza (es. polizza), altro;
- numero, data, imponibile, IVA, totale, data di scadenza del pagamento;
- file allegati (XML ed eventuale PDF);
- stato verso la contabilità: "da registrare" alla creazione. Gli altri stati li definirà la contabilità.

Ogni documento ha delle righe: descrizione, quantità, importo, aliquota IVA. Ogni riga può essere assegnata a un mezzo (diventa riga di spesa), divisa tra più mezzi, oppure segnata come "non parco macchine" (resta solo alla contabilità). Un documento è quadrato quando la somma delle righe assegnate e non assegnate è uguale all'imponibile.

### 7.2 Import delle fatture elettroniche XML

Le fatture dei fornitori italiani arrivano come file XML nel formato FatturaPA dal Sistema di Interscambio (SdI). Il gestionale le importa così:

1. L'ufficio carica uno o più file `.xml` o `.xml.p7m` (firmati), anche insieme in un file zip.
2. Il software legge fornitore, numero, data, righe e totali, e crea il documento di spesa con le sue righe.
3. Se il fornitore non esiste, lo crea dalla partita IVA e dai dati del file.
4. Se in una riga compare la targa di un mezzo attivo (tipico delle fatture carburante), propone quel mezzo. Le altre righe si assegnano a mano.
5. Un documento già importato (stesso fornitore, stesso numero, stesso anno) viene rifiutato.

Il lettore deve accettare tutte le versioni del tracciato in uso. L'Agenzia delle Entrate ha pubblicato le specifiche tecniche 1.10, utilizzabili dall'11 gennaio 2027, e i file nel tracciato precedente restano validi (PMI.it, 11 dic 2026). Conviene quindi leggere solo i campi necessari e ignorare quelli sconosciuti. Nella prima versione i file si caricano a mano; il collegamento automatico al cassetto fiscale o all'intermediario è una decisione aperta (§11).

### 7.3 Riga di spesa

| Campo | Note |
|---|---|
| Mezzo | Obbligatorio |
| Categoria | Carburante, manutenzione ordinaria, riparazione, pneumatici, ricambi, assicurazione, bollo, revisione e verifiche, rata leasing o noleggio, lavaggio, altro. L'amministratore può aggiungerne |
| Importo | Imponibile della riga, o la parte assegnata al mezzo |
| Periodo di competenza | Dal… al…. Di default è il giorno del documento. Per assicurazione, bollo e rate è il periodo coperto |
| Documento e riga | Facoltativi solo con il permesso "spese senza documento" e una causale |
| Intervento o scadenza | Collegamento facoltativo a un intervento (§5.3) o a una scadenza (§6.2) |
| Litri e lettura contatore | Solo per il carburante, facoltativi: servono per il consumo (§8.1) |

Una nota di credito crea righe con importo negativo sullo stesso mezzo. Le righe non si modificano dopo il salvataggio: si stornano e si rifanno.

### 7.4 Carburante

Non ci sono cisterne aziendali: il carburante entra solo dalle fatture dei rifornimenti, spesso mensili e con più targhe. Ogni riga della fattura va al suo mezzo con litri e, se disponibile, la lettura del contatore. Se un rifornimento non ha la targa (es. tanica per attrezzature), l'ufficio sceglie il mezzo a mano.

### 7.5 Confine con la contabilità generale

La contabilità generale non è ancora specificata. Il parco macchine scrive solo le tabelle Fornitore, DocumentoSpesa e RigaDocumento, e le righe di spesa dei mezzi. Restano alla contabilità: registrazione in prima nota, IVA e sua detraibilità, pagamenti, scadenzario fornitori, ammortamenti, cespiti.

## 8. Costi per mezzo e ripartizione sulle sedi

I costi dei mezzi si leggono per mezzo e, ogni trimestre, passano alla sede assegnata come voce "mezzi" dei costi indiretti del magazzino, che li distribuisce sui lotti con la regola già esistente.

### 8.1 Costo per mezzo

Per ogni mezzo e per un periodo a scelta, il gestionale calcola:

- spese totali e per categoria;
- uso nel periodo (km o ore, §4);
- costo per unità: € per km oppure € per ora = spese del periodo ÷ uso del periodo;
- consumo carburante: litri ÷ 100 km, oppure litri ÷ ora, solo se ci sono litri e letture;
- giorni di fermo nel periodo.

I report si filtrano per sede, categoria, mezzo e anno, e permettono di confrontare mezzi della stessa categoria. Prezzo d'acquisto e ammortamento non entrano in questi costi (§7.5).

**Costi mese per mese.** In qualsiasi momento, senza aspettare la chiusura del trimestre, la pagina "Costi mensili" mostra una tabella con un mezzo per riga e un mese per colonna:

- periodo a scelta, di default gli ultimi 12 mesi; il mese in corso è parziale e si aggiorna a ogni nuova spesa;
- importo di ogni mese secondo la competenza (§8.2): un'assicurazione annuale pesa su ogni mese per i suoi giorni, non tutta nel mese della fattura. Un interruttore mostra invece i costi per data del documento;
- totale per mezzo (in fondo alla riga) e totale per mese (in fondo alla colonna);
- filtri per sede, categoria di mezzo, singolo mezzo e categoria di spesa;
- un clic su una cella apre le righe di spesa di quel mezzo in quel mese;
- per un singolo mezzo, la stessa vista aggiunge per ogni mese l'uso (km o ore) e il costo per km o per ora;
- esportazione in Excel e in PDF.

| Mezzo | Gen | Feb | Mar | … | Totale |
|---|---|---|---|---|---|
| MZ-001 Trattore | importo | importo | importo | … | somma |
| MZ-014 Muletto | importo | importo | importo | … | somma |
| Totale mese | somma | somma | somma | … | somma |

### 8.2 Competenza per periodo

Una spesa con periodo di competenza (es. assicurazione dal 1 marzo al 28 febbraio) si divide per giorni sui trimestri che copre. Una spesa senza periodo va tutta nel giorno del documento.

### 8.3 Passaggio ai costi della sede

1. A fine trimestre il software somma, per ogni sede, le righe di spesa di competenza del trimestre dei mezzi assegnati a quella sede (con lo storico assegnazioni, §3.4).
2. L'amministratore controlla il totale e lo conferma.
3. Alla conferma il totale diventa la voce mezzi in CostoIndiretto della sede e del trimestre, accanto a luce, acqua e manodopera.
4. Il magazzino ripartisce la voce sui lotti con la sua regola (pezzi × giorni di presenza nella sede).

Se dopo la conferma arriva una spesa di un trimestre già confermato, il gestionale la segnala e l'amministratore decide se riaprire il trimestre o portarla nel trimestre in corso. Gli spostamenti occasionali tra sedi non si ripartiscono: il costo resta alla sede assegnata.

## 9. Utenti e permessi

Valgono le regole del magazzino (§5.7 di quel documento): un amministratore che può fare tutto, crea i profili e attiva i permessi. Un'azione non permessa non compare. Ogni registrazione salva utente, data e ora.

Permessi del parco macchine:

- vedere il parco macchine;
- creare e modificare mezzi;
- chiudere un mezzo (vendita, rottamazione, restituzione) e cambiare la sede assegnata;
- registrare letture del contatore;
- registrare guasti e interventi da fare;
- registrare interventi fatti;
- gestire piani e modelli di manutenzione;
- gestire scadenze;
- caricare documenti di spesa e importare XML;
- registrare spese senza documento;
- fare storni;
- vedere i costi;
- confermare i costi trimestrali delle sedi (di default solo l'amministratore);
- gestire categorie, tipi di scadenza e soglie.

Oggi lavora solo l'ufficio. Un profilo "solo lettura" per il titolare, se non è l'amministratore, si crea con i soli permessi di visione.

## 10. Esempi svolti

I valori (targhe, ore, importi) sono inventati e servono solo a mostrare i calcoli.

### Esempio A – Trattore già in azienda, senza dati d'acquisto

- Si crea `MZ-001`: categoria trattore, descrizione "Trattore", sede IT-001, contatore a ore, lettura iniziale 4.250 h il 15/01/2027. Prezzo, fornitore e anno restano vuoti.
- Piano: tagliando ogni 250 h o 12 mesi, preavviso 25 h o 30 giorni.
- Non c'è un ultimo tagliando registrato, quindi si parte dalla lettura iniziale: scade a 4.500 h oppure il 15/01/2028, la prima che arriva. L'intervento da fare nasce a 4.475 h oppure il 16/12/2027.

### Esempio B – Fattura carburante mensile con più targhe

L'ufficio importa l'XML del fornitore carburante di marzo con tre righe.

| Riga | Testo in fattura | Litri | Imponibile | Assegnazione |
|---|---|---|---|---|
| 1 | Gasolio targa AB123CD | 120 | 210,00 € | Proposta dal software: MZ-002 (furgone, km) |
| 2 | Gasolio targa EF456GH | 80 | 140,00 € | Proposta dal software: MZ-005 |
| 3 | Benzina | 20 | 35,00 € | Scelta a mano: AT-002 |

MZ-002 ha letture di 45.000 km a inizio marzo e 46.500 km a fine marzo: consumo 120 l ÷ 1.500 km = 8,0 l/100 km, costo carburante 210,00 € ÷ 1.500 km = 0,14 €/km.

### Esempio C – Guasto del muletto

1. 3 marzo: l'ufficio registra un guasto su MZ-014 (muletto, ore), priorità urgente, mezzo in stato fermo.
2. 10 marzo: intervento fatto da officina esterna, lettura 1.820 h, tipo riparazione. Chiude il guasto e rimette il mezzo attivo. Fermo: 7 giorni.
3. 25 marzo: arriva la fattura XML dell'officina (480,00 €). L'ufficio la importa e collega la riga all'intervento del 10 marzo, categoria riparazione.

### Esempio D – Assicurazione su due anni solari

Polizza di MZ-005 (sede IT-002), premio 1.200,00 €, dal 01/03/2027 al 28/02/2028 (365 giorni). Ripartizione per giorni:

| Trimestre | Giorni | Quota |
|---|---|---|
| T1 2027 | 31 | 101,92 € |
| T2 2027 | 91 | 299,18 € |
| T3 2027 | 92 | 302,47 € |
| T4 2027 | 92 | 302,47 € |
| T1 2028 | 59 | 193,96 € |
| Totale | 365 | 1.200,00 € |

L'arrotondamento va sull'ultima quota, così il totale torna esatto.

### Esempio E – Chiusura del trimestre

A fine T1 2027 il software somma le righe di competenza T1 dei mezzi assegnati a IT-002, compresi i 101,92 € dell'esempio D. L'amministratore conferma: il totale diventa la voce "mezzi" di IT-002 per T1 2027 e il magazzino lo ripartisce sui lotti della sede per pezzi × giorni.

## 11. Decisioni prese e aperte

**Fuori da questo documento.** La contabilità generale (prima nota, IVA, pagamenti, scadenzario fornitori, cespiti e ammortamenti), il personale (autisti, patentini, formazione), la localizzazione GPS e la telemetria dei mezzi, la prenotazione dei mezzi tra reparti. La contabilità riuserà le tabelle Fornitore, DocumentoSpesa e RigaDocumento definite qui.

**Decisioni prese**

- Contatore: per ogni mezzo si sceglie km oppure ore, uno solo (§4).
- Carburante: niente cisterne aziendali; il carburante entra solo dalle fatture dei rifornimenti (§7.4).
- Sedi: ogni mezzo ha una sede assegnata; gli spostamenti occasionali non si ripartiscono (§3.4, §8.3).
- Fatture: import dei file XML della fattura elettronica (§7.2).
- Chi registra: solo l'ufficio, da computer (§1).
- Avvisi: solo dentro il gestionale; l'ufficio comunica al titolare (§6.3).
- Attrezzature non semoventi: gestite qui con codice AT (§2).
- Ammortamento: alla contabilità. I mezzi già in azienda si inseriscono senza prezzo d'acquisto (§1, §3.1).

**Decisioni ancora da prendere**

- Codice mezzo: confermare `MZ-NNN` / `AT-NNN` (§2).
- Ricezione degli XML: solo caricamento a mano (proposto per la prima versione) o collegamento automatico al cassetto fiscale o all'intermediario. Da decidere con chi tiene la contabilità.
- IVA indetraibile: se una parte dell'IVA di un mezzo non è detraibile, deve entrare nel costo del mezzo? Proposta: sì, con percentuale indicata dalla contabilità per mezzo.
- Rata di leasing o noleggio nei costi della sede: proposta sì, come categoria di spesa. Così i mezzi in leasing pesano sui lotti e quelli di proprietà no, finché la contabilità non calcola l'ammortamento.
- Preavvisi di default: giorni per tipo di scadenza e soglia di "mezzo senza letture" (§4, §6.3).
- Elenco iniziale di categorie di mezzo e categorie di spesa, e modelli di piano per categoria.

## 12. Guida per lo sviluppo

Questa sezione riassume il documento per chi sviluppa, anche con Claude, con la stessa forma del documento del magazzino. Se qualcosa qui sembra in contrasto con le sezioni 1–11, valgono le sezioni 1–11 e il punto va segnalato. Regole e test hanno il prefisso PM- per non confondersi con le regole R e i test T del magazzino.

### 12.1 Come usare questo documento con Claude

- Salvare il documento nel repository come `docs/specifiche-parco-macchine.md`, accanto a `docs/specifiche-magazzino.md`, e citarlo nel `CLAUDE.md`: "Le regole del parco macchine sono in docs/specifiche-parco-macchine.md. Rispettale e cita il numero della regola (PM-R1, PM-R2…) nei test che la verificano." *(Nel progetto i documenti stanno in `docs/specifiche/`.)*
- Riusare quello che esiste già: sedi, utenti, profili, permessi, storico modifiche, CostoIndiretto. Non duplicare queste tabelle.
- Lavorare per fasi (§12.6): per ogni fase chiedere prima un piano, poi i test delle regole e dei casi di prova (§12.5), poi il codice.
- Tenere i calcoli (scadenze di manutenzione, uso nel periodo, competenza per giorni, totale trimestrale, lettura XML) in funzioni separate dall'interfaccia, ciascuna con i suoi test.
- Se una regola cambia, si aggiorna prima questo documento e poi il codice.

### 12.2 Glossario

| Termine | Significato |
|---|---|
| Mezzo | Veicolo semovente (trattore, muletto, auto, furgone, camion), codice MZ-NNN |
| Attrezzatura | Macchina non semovente (miscelatrice, invasatrice, irroratrice, rimorchio), codice AT-NNN. Nel testo "mezzo" comprende anche le attrezzature |
| Sede assegnata | Sede a cui il mezzo appartiene e a cui vanno i suoi costi |
| Contatore | Km oppure ore del mezzo, uno solo per mezzo |
| Lettura | Valore del contatore a una data |
| Piano di manutenzione | Voci con intervallo in km/ore e/o mesi |
| Intervento da fare | Lavoro previsto: dal piano o da un guasto segnalato |
| Intervento fatto | Lavoro eseguito, con lettura, costi e documenti |
| Scadenza | Data amministrativa: assicurazione, bollo, revisione, verifiche, contratti |
| Documento di spesa | Fattura, nota di credito o ricevuta di un fornitore. Tabella comune con la contabilità |
| Riga di spesa | Costo assegnato a un mezzo, con categoria e periodo di competenza |
| Competenza | Periodo a cui il costo appartiene, diviso per giorni |
| Voce "mezzi" | Costo indiretto trimestrale della sede, generato da questo settore |
| Storno | Registrazione che annulla una registrazione sbagliata, collegata all'originale |

### 12.3 Dati principali

| Tabella | Campi chiave | Note |
|---|---|---|
| Mezzo | codice (unico), tipo (MZ/AT), categoria, descrizione, nome interno, targato, targa, telaio, marca, modello, anno, alimentazione, potenza, portata, massa, unità contatore (km/ore), possesso, fornitore, prezzo, dati leasing/noleggio, stato, data e dati di chiusura | Mai cancellato. Targa unica tra i mezzi attivi |
| CategoriaMezzo | nome, tipo (MZ/AT), attiva | Gestita dall'amministratore |
| AssegnazioneSede | mezzo, sede, dal, al | Una sola aperta per mezzo |
| StatoMezzo | mezzo, stato, dal, al, motivo, utente | Storico dei fermi e delle chiusure |
| AllegatoMezzo | mezzo, tipo, file, data | |
| Lettura | mezzo, data, valore, origine (manuale, intervento, rifornimento, sostituzione), valore nuovo contatore (solo sostituzione), utente, lettura stornata | |
| VocePiano | mezzo, descrizione, intervallo unità, intervallo mesi, preavviso unità, preavviso giorni, attiva | |
| ModelloPiano, VoceModello | categoria, voci come VocePiano | Copiate nel piano del mezzo |
| InterventoDaFare | mezzo, origine (piano o guasto), voce piano, descrizione, priorità, stato, data programmata, officina, intervento che lo chiude, motivo annullamento | |
| InterventoFatto | mezzo, data, lettura, tipo, officina (interna/fornitore), descrizione, ricambi, ore manodopera, fermo dal/al, utente | Collegato a voci del piano eseguite e interventi da fare chiusi |
| TipoScadenza | nome, periodicità mesi, preavviso giorni | Gestito dall'amministratore |
| Scadenza | mezzo, tipo, data, importo, documento, stato, scadenza successiva | |
| Fornitore | ragione sociale, partita IVA, codice fiscale, indirizzo | Comune con la contabilità |
| DocumentoSpesa | fornitore, tipo, numero, data, imponibile, IVA, totale, scadenza pagamento, file XML e PDF, stato contabile | Comune con la contabilità. Unico per fornitore + numero + anno |
| RigaDocumento | documento, numero riga, descrizione, quantità, importo, aliquota IVA, "non parco macchine" | Comune con la contabilità |
| RigaSpesa | mezzo, categoria, importo, competenza dal/al, riga documento, causale (se senza documento), intervento, scadenza, litri, lettura, riga stornata, utente | Mai modificata, solo stornata |
| CategoriaSpesa | nome, attiva | Gestita dall'amministratore |
| ChiusuraTrimestreMezzi | sede, trimestre, totale, utente e data di conferma, riaperta sì/no | Alla conferma scrive CostoIndiretto voce "mezzi" |

### 12.4 Regole

**Mezzo e codice**

- **PM-R1** Il codice è `MZ-NNN` o `AT-NNN`, progressivo per tipo, assegnato dal software, mai riusato e mai modificato.
- **PM-R2** Campi obbligatori: tipo, categoria, descrizione, sede assegnata, unità del contatore, lettura iniziale con data. Tutto il resto è facoltativo.
- **PM-R3** La targa, se presente, è unica tra i mezzi non chiusi.
- **PM-R4** Un mezzo non si cancella. Venduto, rottamato e restituito sono stati di chiusura: dopo la data di chiusura non si accettano letture, interventi o righe di spesa, e le scadenze aperte passano ad annullate.
- **PM-R5** Ogni mezzo ha una e una sola assegnazione di sede aperta. Un cambio di sede chiude la precedente il giorno prima della nuova.

**Contatori**

- **PM-R6** Ogni mezzo conta in km oppure in ore. L'unità si cambia solo se esiste la sola lettura iniziale; dopo, solo l'amministratore con causale.
- **PM-R7** Una lettura non è minore di nessuna lettura con data precedente, né maggiore di nessuna con data successiva, e non ha data futura. Fa eccezione la lettura di sostituzione, che riparte dal valore del nuovo contatore.
- **PM-R8** Un salto oltre la soglia giornaliera impostata chiede conferma prima del salvataggio.
- **PM-R9** Uso nel periodo = somma dei tratti tra le letture, interpolati linearmente ai bordi del periodo; i tratti a cavallo di una sostituzione si sommano separatamente.

**Manutenzioni e scadenze**

- **PM-R10** Una voce del piano scade alla prima soglia raggiunta tra unità del contatore e mesi, contando dall'ultimo intervento fatto su quella voce o, se non c'è, dalla lettura iniziale.
- **PM-R11** Quando una voce entra nel preavviso il software crea un intervento da fare, uno solo per voce finché è aperto.
- **PM-R12** Un intervento fatto che esegue una voce del piano la fa ripartire dalla sua data e lettura, e chiude l'intervento da fare collegato.
- **PM-R13** La lettura è obbligatoria in un intervento fatto se il mezzo ha voci del piano a km o a ore; la lettura entra anche nella tabella Lettura.
- **PM-R14** Il rinnovo di una scadenza la segna come rinnovata e propone la successiva a data + periodicità del tipo, modificabile.
- **PM-R15** Il software non contiene scadenze di legge fisse: periodicità e preavvisi sono dati modificabili.

**Spese e documenti**

- **PM-R16** Un documento di spesa è unico per partita IVA del fornitore + numero + anno della data; un secondo import uguale è rifiutato.
- **PM-R17** L'import XML accetta `.xml`, `.xml.p7m` e zip che li contengono, e tutte le versioni del tracciato FatturaPA in uso; i campi sconosciuti si ignorano.
- **PM-R18** Se il testo di una riga contiene la targa di un mezzo non chiuso (confronto senza spazi né trattini, senza distinzione di maiuscole), il software propone quel mezzo; l'utente conferma.
- **PM-R19** Una riga di documento può essere divisa su più mezzi; la somma delle parti è uguale all'importo della riga.
- **PM-R20** Un documento è quadrato quando righe assegnate + righe "non parco macchine" = imponibile. I documenti non quadrati compaiono in un elenco "da completare".
- **PM-R21** Una riga di spesa senza documento richiede il permesso dedicato e una causale.
- **PM-R22** Una riga di spesa non si modifica né si cancella: si storna con una riga uguale e di segno opposto, collegata all'originale. Una nota di credito genera righe negative.

**Costi**

- **PM-R23** Una riga con competenza dal/al si divide per giorni di calendario sui trimestri coperti, arrotondando al centesimo; la differenza di arrotondamento va sull'ultima quota. Senza competenza, vale la data del documento.
- **PM-R24** Il totale trimestrale di una sede è la somma delle quote di competenza del trimestre delle righe dei mezzi assegnati a quella sede alla data di ogni quota.
- **PM-R25** Solo chi ha il permesso conferma il totale; la conferma scrive in CostoIndiretto la voce "mezzi" per sede e trimestre, ripartita poi dal magazzino con la sua regola.
- **PM-R26** Una riga di spesa con competenza in un trimestre confermato viene segnalata; l'amministratore riapre il trimestre (e il totale si ricalcola) oppure la sposta nel trimestre in corso con causale.
- **PM-R27** €/km o €/ora di un periodo = spese di competenza del periodo ÷ uso nel periodo; se l'uso è zero il valore non si mostra.
- **PM-R29** Il costo mensile di un mezzo = somma delle quote di competenza del mese (stessa divisione per giorni di PM-R23, applicata ai mesi). È sempre calcolato al momento, non richiede conferme e non dipende dalla chiusura trimestrale. Con l'interruttore "data documento" si somma invece l'importo intero nel mese della data del documento.

**Permessi**

- **PM-R28** Ogni azione dei §3–§8 richiede il permesso corrispondente del §9; un'azione non permessa non compare. Ogni registrazione salva utente, data e ora.

### 12.5 Casi di prova

| Test | Regola | Situazione | Risultato atteso |
|---|---|---|---|
| PM-T1 | PM-R1 | Creo un mezzo e un'attrezzatura, poi chiudo MZ-003 e creo un nuovo mezzo | Codici MZ-00x e AT-00x progressivi; il nuovo non riusa 003 |
| PM-T2 | PM-R2 | Inserisco un trattore storico senza prezzo, fornitore e anno | Salvataggio riuscito |
| PM-T3 | PM-R3 | Inserisco la targa "AB 123 CD" già usata da un mezzo attivo | Rifiutato |
| PM-T4 | PM-R4 | Registro una spesa con data dopo la vendita del mezzo | Rifiutata |
| PM-T5 | PM-R7 | Lettura 4.200 h dopo una di 4.250 h con data precedente | Rifiutata |
| PM-T6 | PM-R7, PM-R9 | Sostituzione contaore: vecchio 9.950 h, nuovo 0 h, poi lettura 100 h | Accettata; uso totale +150 h dalla lettura a 9.900 h |
| PM-T7 | PM-R10 | Esempio A: lettura iniziale 4.250 h il 15/01/2027, voce 250 h o 12 mesi | Scade a 4.500 h o il 15/01/2028 |
| PM-T8 | PM-R11 | Esempio A: lettura 4.480 h | Un intervento da fare creato; una seconda lettura a 4.490 h non ne crea un altro |
| PM-T9 | PM-R12 | Intervento fatto a 4.510 h il 10/12/2027 sulla voce tagliando | Prossima scadenza 4.760 h o 10/12/2028; intervento da fare chiuso |
| PM-T10 | PM-R16 | Importo due volte lo stesso XML | Il secondo import è rifiutato |
| PM-T11 | PM-R18 | Esempio B | Righe 1 e 2 con mezzo proposto, riga 3 senza proposta |
| PM-T12 | PM-R19, PM-R20 | Divido una riga da 300,00 € in 200,00 € e 90,00 € | Non salvabile finché la somma non fa 300,00 € |
| PM-T13 | PM-R22 | Storno di una riga di 480,00 € | Nuova riga −480,00 € collegata; totale del mezzo invariato rispetto a prima della riga |
| PM-T14 | PM-R23 | Esempio D | Quote 101,92 / 299,18 / 302,47 / 302,47 / 193,96 €; totale 1.200,00 € |
| PM-T15 | PM-R24, PM-R5 | Un mezzo passa da IT-001 a IT-002 il 15/02 con una polizza su tutto il trimestre | Quote fino al 14/02 a IT-001, dal 15/02 a IT-002 |
| PM-T16 | PM-R25 | Conferma del T1 2027 di IT-002 | Riga CostoIndiretto voce "mezzi", sede IT-002, T1 2027, importo uguale al totale |
| PM-T17 | PM-R26 | Arriva una fattura di competenza T1 dopo la conferma | Segnalazione; il totale confermato non cambia senza scelta dell'amministratore |
| PM-T18 | PM-R27 | Esempio B, MZ-002 | 0,14 €/km di carburante; 8,0 l/100 km |
| PM-T19 | PM-R29 | Esempio D, vista "Costi mensili" di MZ-005 per marzo e aprile 2027 | Per competenza: marzo 101,92 €, aprile 98,63 € (30 giorni). Per data documento: 1.200,00 € nel mese della fattura, 0 negli altri |

### 12.6 Ordine di sviluppo consigliato

1. Anagrafica: mezzi, categorie, stati, assegnazione sedi, allegati, permessi (PM-R1–R5, PM-R28). Si inseriscono subito i mezzi già in azienda.
2. Contatori: letture, controlli, sostituzione, uso nel periodo (PM-R6–R9).
3. Manutenzioni e scadenze: piani, modelli, interventi da fare e fatti, scadenze, pagina "Scadenze e manutenzioni" (PM-R10–R15).
4. Spese: fornitori, documenti di spesa, righe di spesa a mano, storni (PM-R16, PM-R19–R22).
5. Import XML: lettura FatturaPA, proposta del mezzo da targa, elenco documenti da completare (PM-R17, PM-R18).
6. Costi: competenza, report per mezzo, costi mese per mese, chiusura trimestrale e passaggio alla voce "mezzi" del magazzino (PM-R23–R27, PM-R29).

## 13. Nel gestionale (come il documento è stato applicato)

Note di chi ha sviluppato, da rileggere quando si decidono i punti aperti del §11.

- **Costi indiretti mensili.** Dopo la Fase 3 il magazzino ripartisce i costi indiretti **mese per mese** (spese con periodo da–a). La conferma trimestrale del §8.3 scrive quindi una spesa «Mezzi» della sede con periodo uguale ai tre mesi del trimestre: la regola dei mesi la divide in parti uguali e il magazzino la ripartisce sui lotti a mese chiuso, come le altre voci. La voce «mezzi» non si inserisce a mano dalla pagina Costi: nasce solo dalla conferma.
- **Riapertura (PM-R26).** Riaprire un trimestre storna la spesa «Mezzi» confermata (riga opposta, come ogni storno dei costi) e permette una nuova conferma col totale ricalcolato. Spostare una riga nel trimestre in corso la storna e la rifà con competenza nel trimestre in corso e la causale scritta.
- **Anagrafica comune.** Fornitori, clienti, vettori e spedizionieri stanno in un'unica anagrafica (`parties`) con i ruoli: la usano anche il registro DDT e, in futuro, la contabilità.
- **Rata di leasing e IVA indetraibile.** Decisioni aperte: la rata è una categoria di spesa come le altre (entra nei costi della sede); la percentuale di IVA indetraibile non è gestita finché la contabilità non la conferma.
- **Codici.** Si usa `MZ-NNN` / `AT-NNN` come proposto (decisione da confermare).
