# Modifiche al Quaderno di campagna dopo l'incontro con l'agronomo

> 17 dicembre 2026 · SF SOLUTION. Fonte: [`docs/incontri/trascrizioni/agronomo-parte-fitosanitaria.md`](../incontri/trascrizioni/agronomo-parte-fitosanitaria.md) (solo in locale).
> Documento di lavoro: dice **cosa cambiare** nel Quaderno di campagna e **come**, partendo da quello che il software fa già. Le regole hanno il prefisso **QA-R**, i casi di prova **QA-T**.
> La trascrizione è automatica e in alcuni punti è confusa: dove una frase è stata interpretata, è scritto.

## 1. Cosa ha detto l'agronomo, in breve

| # | Punto | Citazione o sintesi | Stato nel gestionale |
|---|---|---|---|
| A1 | I controlli (ASL e simili) chiedono il quaderno: cosa si è trattato, perché, chi l'ha consigliato, per quale problema | Controlli a campione, soprattutto sulle aziende che prendono fondi PSR | **C'è già**: avversità (`target`), consigliato da (`advisor`), operatore, prodotti, lotti |
| A2 | Il prodotto va indicato con **nome commerciale e principio attivo**, tutti e due | «opportuno metterli entrambi» | **C'è in parte**: il principio attivo è nella scheda del materiale e si copia sul trattamento, ma il modulo e il registro mettono in primo piano il nome |
| A3 | Lo stesso principio attivo esiste in formulati con **percentuali diverse** e quindi dosi diverse (es. lambda-cialotrina al 9% e al 2%) | Nel 70–80% dei casi cambia solo il nome commerciale | **Manca**: concentrazione del formulato e ricerca dei prodotti equivalenti |
| A4 | Del trattamento servono: lotto, giorno, principio attivo, **avversità** e **motivo** (preventivo o curativo), con l'avversità per gruppo (fitomizi, insetti masticatori…) o specifica | «Preventivo per cosa? Per degli insetti. Quali insetti?» | **C'è in parte**: avversità in testo libero, il motivo manca |
| A5 | Lo storico di **tutti** i trattamenti va tenuto **almeno 3 anni** | «Gli ultimi 3 anni almeno» | **C'è**: nulla si cancella. Mancano un controllo esplicito e un export «ultimi 3 anni» per i controlli |
| A6 | Il **tempo di rientro in serra** è il dato più importante per il vivaio ornamentale: ore dopo le quali gli operai possono rientrare (12, 24, 48 ore), e d'estate, con la serra aperta, può essere più breve | «quello è l'aspetto più importante» | **C'è in parte**: `reentry_hours` sul trattamento e negli usi in etichetta, ma si legge solo come testo. Non dice quale serra è chiusa adesso |
| A7 | Il **tempo di carenza** oggi è secondario; servirà se l'azienda venderà alla grande distribuzione | «per il momento è superfluo» | **C'è** (`preharvest_days`, avviso in vendita). Va solo spostato in secondo piano |
| A8 | Nelle attività va distinta la **concimazione granulare** (prodotto solido vaso per vaso) dalla **fertirrigazione** (concime sciolto in acqua), che oggi fa il 99% delle aziende | La fertirrigazione dà acqua e concime insieme | **C'è in parte**: concimazione con modalità «Fertirrigazione», «A mano sul vaso»…, ma la fertirrigazione non ha i suoi dati (acqua, concentrazione, EC/pH) |
| A9 | L'**irrigazione di lavaggio** con acqua pulita o acidificata, d'estate, per togliere i sali accumulati (piante indurite o ingiallite) | Accumulo di sali nel substrato | **Manca** come tipo di irrigazione |
| A10 | Si preparano **soluzioni concentrate** (soluzione madre), per esempio 350 L, che poi si diluiscono o si danno con la doccia pianta per pianta | Inizio dell'audio, mentre preparano il trattamento | **Manca**: volume della miscela e modo di distribuzione sul trattamento |
| A11 | Le **ricette** per i trattamenti periodici | «rimane in memoria quella ricetta» | **C'è** (`phyto_recipes`) |
| A12 | La **banca dati dei prodotti ammessi** si aggiorna spesso: prodotti revocati e poi riammessi **in deroga** per alcune colture dopo qualche mese | «c'è molta confusione» | **C'è in parte**: catalogo del Ministero aggiornabile, ma niente per le autorizzazioni in deroga |
| A13 | I trattamenti oggi passano da **WhatsApp**; l'obiettivo è dettarli (anche a voce) e farli registrare dall'intelligenza artificiale | Idea emersa a fine incontro | **C'è in parte**: testo da condividere in chat (`shareText`). L'inserimento da messaggio manca |
| A14 | Magazzino prodotti: sapere quanto si è consumato e quando ricomprare | | **C'è**: giacenza per sede e uso negli ultimi 12 mesi. Manca la scorta minima |

Gli spunti che non riguardano il Quaderno (codice lotto configurabile, semplicità d'uso, video o chatbot di aiuto) sono raccolti al §9.

## 2. Priorità

| Priorità | Modifiche | Perché |
|---|---|---|
| **1 – subito** | §3 Rientro in serra · §4 Nome commerciale e principio attivo · §5 Motivo e avversità | Sono le cose che l'agronomo ha indicato come importanti e che un controllore guarda per prime |
| **2 – poi** | §6 Fertirrigazione, granulare e lavaggio · §7 Miscela e concentrazione · §8.1 Export ultimi 3 anni · §8.2 Scorta minima | Completano il quaderno |
| **3 – dopo** | §8.3 Deroghe · §8.4 Trattamento da messaggio | Richiedono una fonte dati da verificare o un servizio esterno |

## 3. Tempo di rientro in serra (priorità 1)

### 3.1 Cosa cambia

Oggi il rientro è un numero di ore scritto sul trattamento. Deve diventare uno **stato della serra**: «Serra 3 chiusa fino alle 08:00 di domani».

1. **Sul trattamento**:
   - il rientro si propone dall'etichetta, con il valore più lungo tra i prodotti usati, come oggi;
   - se l'etichetta non lo dice, il campo si compila a mano;
   - nel modulo il rientro sta **in alto**, accanto a data e ora, non nella parte dei dati del registro.
2. **Ora di fine**: `reentry_until = data + ora di inizio + ore di rientro`. Se manca l'ora di inizio, il conteggio parte dalla fine della giornata e il trattamento lo segnala tra i dati mancanti.
3. **Rientro più breve**: d'estate, con la serra aperta, il rientro può essere più breve di quello abituale (A6). Il rientro scritto non può però essere più breve di quello in etichetta (QA-R1). Se una persona lo accorcia rispetto all'etichetta, il gestionale chiede un motivo, come per gli altri `override_reason`.
4. **Le serre trattate** sono le ubicazioni dei lotti trattati quel giorno (`phyto_treatment_areas`).

### 3.2 Dove si vede

| Dove | Cosa |
|---|---|
| Home (cruscotto) | Riquadro **«Serre chiuse adesso»**: serra, prodotto, fino a quando, ore che mancano |
| Pagina del Quaderno | Pastiglia rossa «Chiusa fino alle 14:00» accanto alla serra nei filtri e nell'elenco |
| Attività (concimazione, irrigazione, operazione) | Registrare un'attività in una serra chiusa **avvisa** (QA-R2): «Serra 3 chiusa per trattamento fino alle 14:00» |
| Movimenti di magazzino (sposta, rinvasa) | Stesso avviso se la serra di partenza o di arrivo è chiusa |
| Versione telefono `/m` | In testa, la lista delle serre chiuse, ben visibile: è il telefono che gli operai hanno in serra |
| Testo per WhatsApp (`shareText`) | Aggiunge «Rientro in serra dalle 08:00 del 18/12» |

L'avviso non blocca: una persona può dover entrare con i dispositivi di protezione. Se si conferma, l'attività registra la conferma nelle note.

### 3.3 Dati

- `phyto_treatments.reentry_until TEXT`: data e ora ISO, calcolata al salvataggio e ricalcolata da `completeTreatment` se cambiano ora o ore.
- Nessuna tabella nuova: le serre chiuse si leggono dai trattamenti non stornati con `reentry_until > adesso`.

## 4. Nome commerciale e principio attivo (priorità 1)

1. **Ovunque si mostra un prodotto fitosanitario**, si mostrano tutti e due: **nome commerciale** in grassetto e **principio attivo** sotto o accanto. Questo vale per:
   - il menu di scelta nel modulo del trattamento;
   - l'elenco dei trattamenti;
   - il registro PDF ed Excel;
   - il magazzino prodotti;
   - le ricette.
2. **La ricerca** nel menu dei prodotti trova anche per principio attivo: scrivendo «lambda» escono tutti i formulati con lambda-cialotrina.
3. **Il principio attivo è obbligatorio** per i prodotti del magazzino `fitosanitari`, salvo i prodotti che non ne hanno uno (corroboranti, bagnanti) con la casella «senza principio attivo» (QA-R3). Quando un prodotto viene dal catalogo del Ministero, il principio attivo si copia da lì (`active_substances`), come già succede con `PhytoCatalog`.
4. **Più principi attivi**: alcuni formulati ne hanno due o tre. Si scrivono separati da «+», come nel catalogo del Ministero, e ognuno ha la sua concentrazione (§7.2).

## 5. Motivo e avversità (priorità 1)

1. **Motivo** del trattamento, obbligatorio nei trattamenti nuovi (QA-R4): *Preventivo* o *Curativo*.
2. **Avversità in due livelli**:
   - **gruppo**, da un elenco: *Insetti fitomizi (succhiatori)*, *Insetti masticatori*, *Acari*, *Funghi*, *Batteri*, *Virus*, *Nematodi*, *Infestanti*, *Lumache*, *Altro*;
   - **avversità specifica**, testo libero con suggerimenti dagli usi in etichetta (per esempio «afidi», «oidio»).

   Basta il gruppo; la specifica è facoltativa. Il gruppo vale anche per i trattamenti preventivi, quando l'avversità specifica non c'è ancora.
3. Il campo `target` esistente resta e contiene la descrizione completa. I trattamenti vecchi si mostrano come sono e non diventano «incompleti».
4. L'elenco dei gruppi lo può modificare l'admin. Si parte dai valori qui sopra, che sono categorie generali e non dati inventati dell'azienda.
5. Il registro PDF ed Excel ha la colonna «Motivo» e l'avversità scritta come «Insetti fitomizi – afidi».

Dati: `phyto_treatments.reason TEXT CHECK (reason IN ('preventivo','curativo'))`, `phyto_treatments.adversity_group TEXT`, `phyto_treatments.adversity TEXT`, tutti con `ADD COLUMN`.

## 6. Concimazione granulare, fertirrigazione e lavaggio (priorità 2)

L'agronomo distingue tre cose che oggi sono mescolate:

| Tipo | Cos'è | Dati da chiedere |
|---|---|---|
| **Concimazione granulare** | Concime solido distribuito vaso per vaso o nel terriccio (anche a lenta cessione) | Concime, quantità totale, **grammi per vaso** (facoltativo), numero di vasi |
| **Fertirrigazione** | Acqua e concime insieme, dall'impianto | Concime o concimi e quantità, **litri d'acqua**, concentrazione (g/L), EC e pH della soluzione (facoltativi), modalità (goccia, aspersione, flusso e riflusso), durata |
| **Irrigazione** | Solo acqua | Come oggi, più lo **scopo**: *Normale* o *Lavaggio dei sali*. Con il lavaggio si chiede se l'acqua è *pulita* o *acidificata*, con prodotto e quantità dell'acido |

Come si fa nel codice esistente:

1. In `EVENT_KINDS` si aggiunge **`fertirrigazione`** come tipo a sé, accanto a concimazione, irrigazione e operazione. È l'attività più frequente e merita un pulsante suo.
2. La **concimazione** resta per granulare, fogliare e a mano. Dalle sue modalità (`FERT_METHODS`) si toglie «Fertirrigazione»:
   - le attività vecchie con quella modalità restano come sono e si leggono correttamente (QA-R5);
   - nell'export si mostrano come fertirrigazione.
3. L'**irrigazione** ha due campi nuovi: lo scopo (`purpose`, con valori `normale` o `lavaggio`) e, per il lavaggio, `acid` (sì o no) e il prodotto acido usato, preso dai concimi o dai materiali.
4. **Concentrazione**: se ci sono litri d'acqua e quantità del concime, il gestionale la calcola da solo (g/L) e la mostra. Non c'è bisogno di scriverla.
5. **Scarico del magazzino**: oggi le attività non toccano giacenze né costi, e questo non cambia in questa fase. Il consumo dei concimi dal magazzino è una scelta da fare a parte con il cliente (vedi §10).

Dati: le attività hanno già un campo `data` (JSON). I campi nuovi stanno lì, con gli elenchi in `domain/fieldEvents.ts`. `missingEventData` va aggiornato:
- la fertirrigazione senza litri d'acqua è incompleta;
- il lavaggio senza tipo d'acqua è incompleto.

## 7. Miscela, distribuzione e concentrazione del formulato (priorità 2)

### 7.1 Miscela

All'inizio dell'audio preparano una **soluzione concentrata** da 350 L e discutono se diluirla o darla «con la doccia» pianta per pianta. Sul trattamento servono:

- **volume della miscela** in litri (`mix_volume_l`);
- **modo di distribuzione**: *Pompa a spalla*, *Lancia o doccia*, *Barra o atomizzatore*, *Nebulizzatore*, *Impianto di irrigazione*, *Altro*;
- per ogni prodotto, la **dose** in forma strutturata: numero, unità e riferimento. Il riferimento è *per 100 L (hl)*, *per ettaro*, *per 1.000 m²* o *per pianta*. Oggi `dose` è testo libero e resta per i trattamenti vecchi.

Controlli:

- Con dose «per 100 L» e volume della miscela, il gestionale calcola la quantità di prodotto attesa e la confronta con la quantità scaricata. Se la differenza supera il 10%, avvisa (QA-R6).
- Gli usi in etichetta (`phyto_label_uses`) hanno già `dose_min`, `dose_max` e `dose_unit`. Il confronto con l'etichetta usa la dose strutturata quando c'è.

### 7.2 Concentrazione del formulato e prodotti equivalenti

- Nella scheda del prodotto fitosanitario si aggiunge la **concentrazione** di ogni principio attivo: percentuale o g/L, presa dal campo `content` del catalogo del Ministero quando c'è.
- Nel modulo del trattamento, il pulsante **«Prodotti equivalenti»** elenca i prodotti in giacenza con lo stesso principio attivo, la loro concentrazione e la **dose equivalente** ricalcolata. L'esempio dell'agronomo: un formulato al 9% a 20 g per 100 L equivale a circa 90 g per 100 L di un formulato al 2%. Il conto è `dose × conc_A / conc_B`.
- La dose equivalente è **solo un'indicazione**. Vale sempre l'etichetta del prodotto usato, e il controllo di etichetta resta quello del prodotto scelto (QA-R7). Lo dice un testo fisso sotto l'elenco.

## 8. Altre modifiche

### 8.1 Storico di almeno 3 anni (priorità 2)

- Nulla si cancella già oggi. Si aggiunge una regola: **i trattamenti e le attività non si possono cancellare né archiviare prima di 3 anni** (QA-R8). È una protezione per eventuali funzioni future di pulizia o archivio.
- Nell'export del registro (`phytoRegister.ts`) si aggiunge il periodo rapido **«Ultimi 3 anni»** accanto a quelli esistenti, per avere tutto pronto durante un controllo.
- *Da verificare*: l'agronomo dice «almeno 3 anni». Il periodo di conservazione previsto dalla norma per il registro dei trattamenti va confermato dal consulente, e la costante va messa in un solo punto (`REGISTER_KEEP_YEARS`).

### 8.2 Scorta minima dei prodotti (priorità 2)

- Nel magazzino `fitosanitari`, ogni prodotto può avere una **scorta minima per sede**.
- Sotto la scorta, il prodotto compare nel magazzino prodotti con la pastiglia «Da riordinare» e nel cruscotto. Il gestionale mostra anche il **consumo medio mensile** degli ultimi 12 mesi, che c'è già come «Usato 12 mesi».
- Vale anche per i concimi.

### 8.3 Autorizzazioni in deroga (priorità 3)

- L'agronomo racconta di prodotti revocati e poi autorizzati di nuovo **in deroga** solo per alcune colture e per un periodo limitato.
- *Da verificare prima di sviluppare*: se il Ministero della Salute pubblica queste autorizzazioni in un elenco aperto e scaricabile, come la banca dati che usiamo già (IODL 2.0).
  - **Se sì**: si importa come il catalogo, con periodo e colture.
  - **Se no**: si inserisce a mano nella scheda del prodotto: «Autorizzato in deroga dal … al … per …», con allegato il decreto.
- Il controllo del trattamento considera la deroga: un prodotto revocato ma in deroga per quella coltura e in quel periodo **non blocca**, avvisa e cita la deroga (QA-R9).

### 8.4 Trattamento da un messaggio (WhatsApp o vocale) (priorità 3)

L'idea: oggi l'agronomo manda il trattamento su WhatsApp. Lo si incolla (o si detta) nel gestionale e il gestionale **prepara una bozza** del trattamento.

1. Pulsante **«Da messaggio»** nel Quaderno. Si incolla il testo, oppure si registra o carica un vocale, che va trascritto.
2. Un modello di linguaggio estrae: data, serre o lotti, prodotti (cercati per nome commerciale o principio attivo nel magazzino), dosi, avversità, motivo e consigliere.
3. Il risultato **compila il modulo**, non salva nulla. Una persona controlla, corregge e salva, con tutti i controlli di etichetta normali (QA-R10). Le parti non riconosciute restano vuote ed evidenziate.
4. Il testo originale si conserva nelle note del trattamento.

Cose da decidere prima di svilupparlo:
- **Servizio da usare e costo per messaggio**: è un servizio a pagamento, va mostrato al cliente prima.
- **Dove passano i dati**: il messaggio contiene nomi di persone.
- **Come funziona senza rete.**

## 9. Spunti emersi che non riguardano il Quaderno

Sono stati detti durante l'incontro, ma riguardano il prodotto in generale. Vanno in un documento a parte quando si decide di farli.

| Spunto | Sintesi | Nota |
|---|---|---|
| Codice lotto configurabile | Le 3 cifre finali del lotto (`IT-001-2603-001`) bastano per Campo dei Fiori, ma un'altra azienda potrebbe volerlo diverso. Ogni azienda dovrebbe poter scegliere il formato del lotto e del codice articolo | Tocca R1–R27 delle specifiche magazzino (`domain/codes.ts`): serve una specifica dedicata |
| Semplicità d'uso | Deve usarlo anche chi non sa usare il computer; si cita Duolingo come esempio di semplicità | Un giro di revisione dell'interfaccia sulle operazioni più frequenti |
| Aiuto nel software | Video brevi o un assistente (chatbot) al posto dei video | La Guida c'è già (`Guide.tsx`); l'assistente è un progetto a parte |

## 10. Domande per l'agronomo o il cliente

1. **Rientro**: il gestionale deve solo avvisare o anche impedire di registrare attività nella serra chiusa? *Proposta: solo avvisare.*
2. **Gruppi di avversità**: l'elenco del §5 va bene come punto di partenza?
3. **Fertirrigazione**: EC e pH si misurano davvero? Se no, i campi restano nascosti.
4. **Concimi**: le concimazioni e le fertirrigazioni devono scaricare il magazzino concimi, come fanno i trattamenti? Oggi no, per scelta.
5. **Conservazione**: quanti anni vanno tenuti per legge registro e attività? Serve una conferma con la fonte.
6. **Deroghe**: esiste un elenco ufficiale scaricabile delle autorizzazioni in deroga?

## 11. Regole

| Regola | Testo |
|---|---|
| **QA-R1** | Il rientro di un trattamento è il più lungo tra quelli dei prodotti usati in etichetta. Si può scrivere più lungo; più breve solo con `override_reason` |
| **QA-R2** | Una serra è chiusa da `data e ora del trattamento` fino a `reentry_until`. Un'attività o un movimento in una serra chiusa avvisa e non blocca; la conferma resta nelle note dell'operazione |
| **QA-R3** | Un prodotto del magazzino `fitosanitari` ha almeno un principio attivo, salvo la casella «senza principio attivo» |
| **QA-R4** | I trattamenti nuovi hanno motivo (preventivo o curativo) e gruppo di avversità. Senza, compaiono tra i dati mancanti (`missing`) come gli altri dati del registro e si completano con `completeTreatment` |
| **QA-R5** | Le attività già registrate non cambiano tipo: una concimazione con modalità «Fertirrigazione» resta tale nei dati e si mostra come fertirrigazione |
| **QA-R6** | Con dose per 100 L e volume della miscela, una quantità scaricata diversa di oltre il 10% da quella attesa genera un avviso (`checks`), non un blocco |
| **QA-R7** | La dose equivalente tra prodotti con lo stesso principio attivo è solo informativa: il controllo di etichetta resta quello del prodotto usato |
| **QA-R8** | Trattamenti e attività non si cancellano né si archiviano prima di `REGISTER_KEEP_YEARS` anni (3, da confermare) |
| **QA-R9** | Un prodotto revocato ma con una deroga valida per quella coltura e quel giorno non blocca: avvisa e cita la deroga |
| **QA-R10** | Un trattamento preparato da un messaggio non si salva da solo: passa dal modulo con tutti i controlli |

## 12. Casi di prova

| Test | Verifica |
|---|---|
| **QA-T1** (QA-R1) | Due prodotti con rientro 24 h e 48 h: il trattamento ha 48 h. Scrivere 12 h senza motivo è rifiutato; con motivo è salvato e il motivo è in `change_log` |
| **QA-T2** (QA-R2) | Trattamento alle 10:00 con rientro 24 h nella serra 3: alle 09:00 del giorno dopo la serra è tra quelle chiuse, alle 10:01 no. Un'irrigazione nella serra 3 alle 15:00 dello stesso giorno restituisce l'avviso e viene salvata |
| **QA-T3** (QA-R3) | Un prodotto fitosanitario senza principio attivo e senza la casella è rifiutato |
| **QA-T4** (QA-R4) | Un trattamento senza motivo è salvato e ha `missing` con «motivo»; dopo `completeTreatment` non ce l'ha più |
| **QA-T5** (QA-R5) | Una concimazione vecchia con modalità «Fertirrigazione» compare tra le fertirrigazioni nell'export Excel |
| **QA-T6** (QA-R6) | Dose 20 g/hl, miscela 350 L, scaricati 100 g: avviso (atteso 70 g). Scaricati 72 g: nessun avviso |
| **QA-T7** (QA-R7) | Formulato A al 9% a 20 g/hl e formulato B al 2%: la dose equivalente proposta è 90 g/hl; il trattamento con B è controllato con l'etichetta di B |
| **QA-T8** (§8.4, QA-R10) | L'endpoint «da messaggio» restituisce una bozza e non crea righe in `phyto_treatments` |
| **QA-T9** (§6) | Una fertirrigazione con 2 kg di concime in 1.000 L mostra la concentrazione 2 g/L; senza litri d'acqua è incompleta |

## 13. Ordine di lavoro

1. Priorità 1:
   - rientro: `reentry_until`, serre chiuse, avvisi, cruscotto, `/m`;
   - nome commerciale e principio attivo ovunque, e ricerca per principio attivo;
   - motivo e gruppo di avversità.
2. Test QA-T1–T4. Aggiornare l'export del registro.
3. Priorità 2: fertirrigazione come tipo, lavaggio, miscela e dose strutturata, concentrazioni ed equivalenti, «ultimi 3 anni», scorta minima. Test QA-T5–T7 e QA-T9.
4. Priorità 3 dopo le risposte del §10: deroghe e trattamento da messaggio.
5. Aggiornare Guida, `CLAUDE.md` (sezione Quaderno) e seed demo.
6. Verifica: `npm run typecheck && npm test`, build, controllo a schermo su desktop e su `/m` a 375 px.
