# Analisi: codici sede, più aziende, uso in rete

> **Solo analisi, niente da sviluppare ora** (`docs/prompt-modifiche-dopo-test.md` §7). Fonti: `docs/recap-test-gestionale.md` §6 (punti 1 e 6) e trascrizione della chiamata, `docs/specifiche/specifiche-magazzino.md` §2, codice attuale.
>
> Legenda: **verificato** = controllato nel codice o nei documenti; **da chiedere** = dipende dall'azienda o da un consulente; i costi sono **stime indicative** (ordini di grandezza), non preventivi.

---

## 1. Prefisso dei codici sede configurabile (oggi `IT-001`)

### 1.1 Perché se ne parla

Dalla chiamata: «magari al posto di quel codice IT00… un altro». Il formato `IT-SSS` è stato deciso per questa azienda (specifica §2 e §7 «Decisioni ancora da prendere»: «IT-001 / IT-002 o codice RUOP» → deciso IT-001/IT-002). Un'altra azienda potrebbe voler usare un altro formato (es. il proprio codice di registrazione o una sigla).

La specifica dice che il prefisso è «obbligatorio per legge». Non abbiamo verificato quale norma e quale formato esatto richieda: **da chiedere** all'azienda o al suo consulente prima di decidere quali formati ammettere.

### 1.2 Dove è cablato oggi (verificato)

**Server**
| File | Cosa contiene |
|---|---|
| `server/domain/codes.ts` | `LOT_CODE_RE` (`^IT-\d{3}-…`), `SITE_CODE_RE` (`^IT-\d{3}$`), `shortLotCode`; `parseLotCode` ricava la sede **prendendo le prime due parti separate da trattino** |
| `server/services/master.ts` | creazione sede: messaggio «Codice sede nel formato IT-001» |
| `server/services/core.ts` | ricerca per codice: toglie il prefisso con `/^IT-\d{3}-/` |
| `server/services/queries.ts` | anteprima codici: sede predefinita `'IT-001'` |
| `server/seed.ts` | sedi demo IT-001 e IT-002 (va bene: sono dati demo) |
| `server/tests/rules.test.ts` | test T1–T6 con codici `IT-001-…` (corretto: verificano la regola attuale R1) |

**Interfaccia** (la stessa espressione `/^IT-\d{3}-/` ripetuta in più punti)
| File | Uso |
|---|---|
| `web/src/lib/format.ts` | `shortCode`, `sitePrefix` (le funzioni giuste, ma non usate ovunque) |
| `web/src/components/LotActions.tsx` | etichetta (`LabelCard`) |
| `web/src/App.tsx`, `pages/Lots.tsx`, `pages/LotDetail.tsx`, `pages/OpsLog.tsx`, `pages/Inventory.tsx`, `mobile/MobileApp.tsx` | accorciamento dei codici a video |
| `pages/Receive.tsx`, `pages/Inventory.tsx`, `mobile/MobileApp.tsx` (2 punti) | sede preselezionata `'IT-001'` fissa |
| `pages/Guide.tsx`, `components/Art.tsx` | esempi testuali (innocui) |

**Specifica:** R1 contiene la stessa espressione regolare. Cambiare il formato vuol dire **prima aggiornare R1** e aggiungere un test.

### 1.3 Come renderlo configurabile

1. Il codice sede resta un testo libero ma con regole: solo lettere maiuscole, cifre e trattini, lunghezza massima, nessuna ambiguità con la parte `AAMM-NNN`.
2. Le espressioni `LOT_CODE_RE` e `SITE_CODE_RE` vengono costruite a partire dalle regole (o dall'elenco delle sedi esistenti) invece di essere fisse.
3. `parseLotCode` non deve più contare i trattini da sinistra: deve riconoscere la sede **cercando il prefisso tra le sedi esistenti**, oppure leggere la parte fissa da destra (`AAMM-NNN` più suffisso). Questo è il punto più delicato.
4. Interfaccia: sostituire tutte le copie dell'espressione con `shortCode`/`sitePrefix` di `format.ts`, e la sede preselezionata con «la prima sede attiva» (o l'ultima usata).
5. Test nuovi: un'installazione con prefisso diverso (es. `AB-01`) deve superare gli stessi casi T1–T6.

Stima di lavoro: piccola–media (qualche giorno di sviluppo e prova), più l'aggiornamento della specifica.

### 1.4 Impatto sui codici lotto esistenti

- **I codici già assegnati non si cambiano mai.** Sono stampati sulle etichette in serra e sui documenti di vendita; il codice è anche chiave (`lots.code` è UNIQUE) ed è salvato per intero, insieme a `root_code`. Rinominare una sede esistente vorrebbe dire riscrivere lotti, movimenti materiali, sedi delle posizioni (`sites.code` è chiave referenziata da molte tabelle): **da evitare**.
- Quindi «configurabile» significa: **il formato si sceglie quando si crea una sede**, prima di caricare lotti. Una sede che ha già lotti mantiene il suo codice.
- Se un giorno servisse davvero cambiare prefisso a una sede in uso, la strada coerente con le regole del programma è la stessa del trasferimento tra sedi: **nuova sede**, e i lotti ci arrivano con un trasferimento (nuovo codice figlio, storia conservata). Va valutato caso per caso.
- Per questa azienda **non cambia nulla**: IT-001 e IT-002 restano validi.

---

## 2. Più aziende sulla stessa installazione

### 2.1 Cosa dice il codice oggi (verificato)

Tutto è pensato per **una sola azienda**:
- `sites.code`, `articles.code`, `varieties.code`, `material_warehouses.code`, `settings.key` sono **chiavi primarie globali**: due aziende con la sede `IT-001` o l'articolo `V14-FICBEN` andrebbero in conflitto;
- `lots.code` è unico in tutta la base dati;
- il contatore dei lotti (`lot_counters`) è per mese e **unico per l'azienda** (regola R2 della specifica);
- utenti e profili non appartengono a nessuna azienda.

### 2.2 Le opzioni

| | **A. Un database per azienda** | **B. Colonna «azienda» in ogni tabella** |
|---|---|---|
| Come | Ogni azienda ha il suo file SQLite (oggi `data/gestionale.db`, già configurabile con `DB_FILE`) e la sua cartella foto. Un'istanza del programma per azienda, oppure un'unica istanza che sceglie il file in base all'indirizzo (es. `aziendaA.dominio.it`) | Un solo database; ogni tabella ha `company_id` e ogni query filtra per azienda |
| Separazione dei dati | **Totale**: un errore nel codice non può mostrare i dati di un'altra azienda | Dipende dal fatto che **ogni** query abbia il filtro: una dimenticanza = dati di un cliente visibili a un altro |
| Modifiche al codice | Minime: quasi tutto resta com'è | Grandi: tutte le chiavi primarie sopra vanno cambiate (codice + azienda), tutte le query e tutti i test vanno rivisti |
| Backup e ripristino | Per azienda, semplice (un file) | Ripristinare una sola azienda è difficile |
| Cancellare/consegnare i dati di un'azienda | Si consegna o si elimina il suo file | Estrazione selettiva |
| Aggiornamenti del programma | Le modifiche allo schema vanno applicate a ogni file (serve un piccolo sistema di migrazioni) | Una sola volta |
| Report tra aziende | Non previsti (bisognerebbe leggere più file) | Facili |
| Risorse | Un processo per azienda (pochi MB di memoria ciascuno) o un processo con più connessioni | Un solo processo |

**Raccomandazione: opzione A (un database per azienda).** Per un gestionale di vivaio con poche aziende, ognuna con i suoi codici e le sue regole, la separazione completa è più sicura e costa molto meno. L'opzione B ha senso solo con molte aziende piccole e una vera offerta «in abbonamento», cosa oggi non prevista.

Cosa servirebbe con A: uno **schema versionato con migrazioni** (oggi lo schema è un unico `CREATE TABLE IF NOT EXISTS`: aggiunge tabelle nuove ma **non** colonne nuove a tabelle esistenti), un modo per creare una nuova azienda vuota **senza dati demo**, e — se si usa un'unica istanza — la scelta del database in base all'indirizzo.

### 2.3 Regole diverse tra aziende

Il recap (§6.1) segnala che il programma riflette le abitudini di una persona. Più aziende vuol dire anche impostazioni per azienda (prefisso sede, criterio costi indiretti — già in `settings` —, formato etichette, magazzini materiali). Con l'opzione A queste impostazioni stanno naturalmente nel database di ciascuna azienda.

---

## 3. Uso in rete (telefono in serra, più utenti)

### 3.1 Com'è oggi (verificato)

- Il programma gira sul computer di chi lo avvia: interfaccia su porta 5180, API su 3180; in produzione (`npm run build` + `npm start`) un'unica porta.
- Il server ascolta già su **tutte le interfacce di rete** (`HOST` predefinito `0.0.0.0`, e Vite con `host: true`): un telefono nella stessa rete Wi-Fi può già raggiungerlo, **in HTTP non cifrato**.
- Le password sono salvate in modo corretto (hash `scrypt` con sale), ma gli **utenti demo** hanno password semplici; inoltre, al primo avvio su un database vuoto viene sempre creato l'utente `admin` con la password demo (anche con `NO_DEMO=1`, che salta solo i dati di prova).
- Le **sessioni non scadono** mai (un token resta valido finché non si fa «Esci») e il token è salvato nel browser (`localStorage`).
- Non c'è limite ai tentativi di accesso.
- Le **foto** caricate (`/uploads/...`) sono servite **senza login** a chi conosce l'indirizzo (nomi casuali, quindi difficili da indovinare, ma pubblici).
- Il database è un file SQLite (`data/gestionale.db`) in modalità WAL; le scritture passano da transazioni `BEGIN IMMEDIATE` in **un solo processo**: non ci sono conflitti tra utenti finché resta un solo processo server. Non c'è alcun backup automatico.

### 3.2 Le opzioni

| | **1. Server in azienda (rete locale)** | **2. Server in cloud (VPS)** | **3. Server in azienda + accesso remoto sicuro** |
|---|---|---|---|
| Cos'è | Un mini-PC (o un PC sempre acceso / NAS che esegue Node) in ufficio; i telefoni in serra si collegano via Wi-Fi | Un server virtuale presso un fornitore europeo, raggiungibile da Internet con un indirizzo tipo `gestionale.azienda.it` | Come 1, più una VPN «semplice» (es. Tailscale, WireGuard) o un tunnel (es. Cloudflare Tunnel) per usarlo anche fuori azienda |
| Funziona senza Internet | **Sì** | No | Sì in azienda, fuori serve Internet |
| Raggiungibile da fuori | No | Sì | Sì, solo per dispositivi autorizzati (VPN) o dietro login (tunnel) |
| HTTPS | Più scomodo (certificato interno o dominio con verifica DNS) | Semplice e gratuito (Let's Encrypt) | Spesso incluso dalla VPN/tunnel |
| Copertura in serra | **Va verificata**: Wi-Fi dentro serre e su terrazze grandi spesso richiede access point aggiuntivi da esterno | Basta la rete dati del telefono (se c'è campo) o il Wi-Fi | Come 1 |
| Chi lo gestisce | Qualcuno in azienda (accensione, aggiornamenti, disco) o noi da remoto | Noi; il fornitore gestisce l'hardware | Misto |
| Rischi principali | Guasto/furto del PC, corrente, nessuno che controlla i backup | Esposto a Internet: attacchi automatici, serve mantenere aggiornato | Complessità in più; dipendenza dal servizio VPN/tunnel |

### 3.3 Costi indicativi (stime, da verificare)

| Voce | Ordine di grandezza |
|---|---|
| Mini-PC adatto (anche usato/ricondizionato) | 150–400 € una tantum |
| Gruppo di continuità (UPS) piccolo | 60–150 € una tantum |
| Access point Wi-Fi da esterno per serre/terrazze | 100–300 € ciascuno, più cablaggio; quanti dipende da un sopralluogo |
| VPS piccolo (2 CPU, 2–4 GB RAM) presso fornitore europeo | circa 5–20 €/mese |
| Dominio | circa 10–20 €/anno |
| Certificato HTTPS (Let's Encrypt) | gratuito |
| Backup fuori sede (spazio di archiviazione cloud) | pochi €/mese per i volumi di questo programma |
| VPN «semplice» per pochi dispositivi | spesso gratuita nei piani base; verificare le condizioni |
| Manutenzione (aggiornamenti, controllo backup) | tempo nostro: da concordare (poche ore al mese) |

Questi numeri servono solo a confrontare le opzioni; prima di qualunque acquisto o attivazione si chiede conferma con servizio e costo precisi.

### 3.4 Cosa serve in ogni caso prima dell'uso reale

**Indispensabile**
1. **Password vere**: niente utenti demo; creare l'amministratore al primo avvio con una password scelta (oggi `seedBase` lo crea con la password demo). Regole minime di lunghezza.
2. **Avvio senza dati demo** in produzione (oggi bisogna ricordarsi `NO_DEMO=1`).
3. **HTTPS** per qualunque accesso che non sia sullo stesso PC. È necessario anche per usare la fotocamera del telefono dal browser (es. lettura di codici a barre, vedi `docs/analisi/analisi-etichette.md`).
4. **Backup automatici**: copia giornaliera del database fatta in modo sicuro mentre il programma gira (comando SQLite `VACUUM INTO` o API di backup, **non** una semplice copia del file in modalità WAL) + cartella `data/uploads`; almeno una copia **fuori dall'azienda**; **prova di ripristino** periodica.
5. **Sessioni con scadenza** (es. dopo alcuni giorni di inattività) e **limite ai tentativi** di accesso.
6. Avvio automatico del servizio e riavvio in caso di errore (servizio di sistema).

**Consigliato**
7. Foto servite solo a utenti autenticati.
8. Migrazioni dello schema versionate (servono anche per gli aggiornamenti futuri, vedi §2.2).
9. Registro degli errori consultabile e un controllo «il server è acceso?».
10. Su VPS: firewall con solo la porta HTTPS aperta, aggiornamenti di sicurezza automatici del sistema.

### 3.5 Più utenti insieme: SQLite basta?

- Per un vivaio con **qualche decina di utenti** e operazioni di pochi millisecondi, **sì** (stima ragionata, non misurata con un test di carico): le scritture sono serializzate in un unico processo e la modalità WAL permette letture mentre si scrive. Il contatore dei lotti è protetto dalla transazione `BEGIN IMMEDIATE` (regola R2).
- Va mantenuto **un solo processo server** per database. Se un giorno si avviassero più processi sullo stesso file, servirebbe almeno un tempo di attesa sui blocchi (`busy_timeout`), oggi non impostato.
- Operazioni lunghe (es. ricalcolo dei costi indiretti di un trimestre con molti lotti) bloccano le altre scritture per la loro durata: da misurare con dati reali.
- Passare a un database server (es. PostgreSQL) avrebbe senso solo con l'opzione B «colonna azienda» e molte aziende, o con carichi molto superiori. Oggi non serve.
- **Telefono senza campo in serra:** l'app `/m` oggi richiede la connessione per ogni operazione. Un uso «offline con sincronizzazione» è un progetto a parte, complesso (conflitti su giacenze e codici lotto): da affrontare solo se la copertura si rivela un problema reale.

---

## 4. Raccomandazione

1. **Prefisso sede:** renderlo configurabile **alla creazione della sede**, senza mai toccare i codici esistenti. Lavoro contenuto; per questa azienda nulla cambia. Da fare prima di installare il programma presso una seconda azienda, non prima.
2. **Più aziende:** **un database per azienda**. Prima di aggiungerne una seconda servono migrazioni dello schema e la creazione di un'azienda vuota senza demo.
3. **Uso in rete:** per partire, **opzione 3** (mini-PC in azienda + accesso remoto tramite VPN o tunnel) se la copertura Wi-Fi in serra è buona o si può migliorare; altrimenti **opzione 2** (VPS) se in serra c'è buona rete dati. In entrambi i casi, prima del primo giorno d'uso reale: password vere, niente demo, HTTPS, backup automatici fuori sede con prova di ripristino, sessioni con scadenza.
4. Fare una **prova pilota** di 2–4 settimane con 2–3 utenti prima di estendere a tutti.

---

## 5. Domande aperte

**Per l'azienda**
1. Quante persone useranno il programma, e quante contemporaneamente (ufficio + serra)?
2. Che copertura c'è in serra e sulle terrazze: Wi-Fi aziendale, rete dati del telefono, nessuna?
3. Serve usarlo **fuori dall'azienda** (da casa, da un cliente, dall'altra sede)? Le due sedi IT-001 e IT-002 sono nello stesso luogo o distanti?
4. C'è già un PC sempre acceso, un NAS o un tecnico informatico di riferimento?
5. Preferenza tra dati **in azienda** e dati **in cloud** (fiducia, contratti, abitudini)?
6. Il prefisso `IT-001` deriva da un obbligo preciso (quale norma, quale formato)? Un'altra azienda userebbe lo stesso schema o un proprio codice?

**Per noi / per chi decide il progetto**
7. Il programma è pensato per questa azienda o da offrire anche ad altre? (Decide se servono subito migrazioni e più database.)
8. Chi si occupa della manutenzione dopo l'installazione (aggiornamenti, backup, assistenza), e con quale accordo?
9. Quanto tempo di fermo è accettabile se il server si guasta (ore? un giorno?) — decide quanto investire in backup e ripristino.
