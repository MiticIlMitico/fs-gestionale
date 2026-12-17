# Analisi: etichette termiche, codice a barre e costo dell'etichetta

> **Solo analisi, niente da sviluppare ora.** Decisione D6: per ora l'etichetta resta **10×5 cm, senza codice a barre**, come chiede la specifica (§4.4). Questo documento serve a decidere *dopo*, quando avremo un'etichetta reale e il modello della stampante.
>
> Fonti: `docs/prompt-modifiche-dopo-test.md` (§7, D6), `docs/recap-test-gestionale.md` (§4.2, §6, trascrizione), codice attuale.

---

## 1. Com'è oggi (verificato nel codice)

| Aspetto | Situazione attuale | Dove |
|---|---|---|
| Formato | 10×5 cm, fisso nel codice (`h-[5cm] w-[10cm]`) | `web/src/components/LotActions.tsx`, `LabelCard` |
| Contenuto | sede, codice lotto senza prefisso in grande, codice e descrizione articolo, data di nascita, origine, codice completo in piccolo | `LabelCard` |
| Codice a barre | nessuno (la specifica §4.4 dice «Non si usano QR o codici a barre») | `docs/specifiche/specifiche-magazzino.md` §4.4 |
| Stampa | dal browser: `window.print()` con un foglio di stile di stampa (`@page { margin: 8mm }`), copie da 1 a 50 per lotto | `LabelModal`, `web/src/index.css` |
| Traccia sul server | **nessuna**: la stampa avviene solo nel browser, il server non sa che è stata fatta | — |
| Magazzino «etichette» | esiste già, gestito «a pezzo» (giacenza contata per sede, acquisti, distribuzione, rettifiche) | `server/services/materials.ts` |
| Scarico etichette | **non avviene**: oggi si scaricano in automatico solo vasi e ciotole nel rinvaso | `server/services/ops.ts` (rinvaso) |
| EAN articolo | il campo `ean` esiste già nell'anagrafica articoli (facoltativo) | `server/db.ts`, tabella `articles` |

**Come lavora l'azienda (dalla chiamata, non verificato su un'etichetta vera):**
- etichette **termiche**, comprate a **rotoli** (si è parlato di «3×8, blocco da 3000 pezzi»);
- un modello tipo documento Word con un **codice a barre** e **quattro campi** da riempire;
- per i prodotti ricorrenti tengono un **PDF pronto** e lo ristampano;
- costo stimato dall'azienda: circa **1 centesimo** a etichetta (nei dati demo è 0,03 €: è un valore inventato).

---

## 2. Formato e stampante

### 2.1 Due strade per stampare

| | **A. Stampa dal browser** (come oggi) | **B. Stampa diretta in linguaggio stampante** (es. ZPL) |
|---|---|---|
| Come funziona | Il programma impagina l'etichetta come pagina web; il sistema operativo la manda alla stampante con il suo driver | Il programma genera i comandi della stampante (ZPL per Zebra, EPL, TSPL per altre marche…) e li invia alla stampante in rete o tramite un piccolo programma ponte |
| Cosa serve | Driver della stampante installato su ogni PC/telefono che stampa; formato carta impostato nel driver (es. 80×30 mm) | Stampante con scheda di rete o un PC «ponte»; conoscere il linguaggio esatto del modello |
| Precisione | Buona se driver e formato sono impostati bene; i margini del browser vanno azzerati; ogni browser si comporta un po' diversamente | Massima: si lavora in punti della testina (es. 203 o 300 dpi) |
| Codice a barre | Disegnato come immagine/SVG: va stampato a risoluzione sufficiente, altrimenti non si legge | Generato dalla stampante stessa: leggibilità ottima |
| Da telefono | Difficile: la stampa da telefono verso una termica dipende da app/driver del produttore | Possibile se il server invia direttamente alla stampante in rete |
| Costo di sviluppo | Basso (si estende quello che c'è) | Medio: va scritto e provato sul modello reale |
| Rischio | Margini, scala «adatta alla pagina», dialogo di stampa da confermare ogni volta | Legato a un linguaggio/marca: cambiare stampante può voler dire riscrivere il modello |

**Proposta:** partire con **A** (stampa dal browser con formato configurabile e driver della stampante impostato sul formato del rotolo), e valutare **B** solo se:
- serve stampare dal telefono in serra, oppure
- la stampa dal browser risulta imprecisa sul modello reale.

Con A conviene un **PDF generato dal server** (dimensioni esatte in mm, una pagina per etichetta): si comporta meglio di `window.print()` e coincide con l'abitudine dell'azienda di «tenere il PDF pronto». È una scelta tecnica da confermare con una prova sulla stampante vera.

### 2.2 Formato 3×8 cm

- Un formato configurabile richiede: larghezza e altezza in mm, margini, orientamento, risoluzione della stampante (dpi).
- In 3×8 cm il contenuto attuale (codice lotto a 30 px, descrizione, data, origine, sede) **non entra così com'è** insieme a un codice a barre e a 4 campi: bisogna scegliere cosa tenere. Esempio di impaginazione possibile, da validare con l'etichetta reale:
  - riga 1: codice lotto breve (es. `2607-034-A`) in grande;
  - riga 2: codice a barre (lineare, alto 8–10 mm);
  - righe 3–4: i 4 campi su due colonne, testo piccolo.
- Il formato 10×5 attuale resta disponibile come **formato predefinito** (D6).

### 2.3 Termica diretta o a trasferimento termico

Da chiedere all'azienda. In generale (da verificare con il fornitore delle etichette): la **termica diretta** non usa nastro ma tende a sbiadire con luce e calore; il **trasferimento termico** usa un nastro (ribbon) ed è più resistente all'esterno e all'acqua. Per un'etichetta che resta in serra o sul vaso è una differenza importante, e cambia anche il costo per etichetta (nastro compreso).

---

## 3. Codice a barre

### 3.1 Cosa metterci dentro

| Opzione | Pro | Contro | Quando ha senso |
|---|---|---|---|
| **Codice lotto** (es. `IT-001-2607-034-A`) | Identifica esattamente il gruppo di piante: con un lettore o la fotocamera si apre la scheda lotto, si sposta, si vende | Cambia a ogni rinvaso o trasferimento (nuova etichetta, ma succede già oggi) | Uso **interno**: serra, inventario, spedizioni |
| **Codice articolo** (es. `V14-FICBEN`) | Stabile, uguale per tutti i lotti dello stesso articolo | Non dice di quale lotto si tratta: la tracciabilità si perde | Listini, ordini, magazzino per articolo |
| **EAN del cliente/articolo** (campo `ean` già presente) | È quello che legge la **cassa del cliente** (garden center, GDO) | Va comprato/assegnato (sistema GS1) o fornito dal cliente; nulla a che vedere con il lotto | Etichette destinate alla vendita al dettaglio |
| **Entrambi** (lotto + articolo/EAN) | Copre uso interno e cliente | Serve più spazio; due codici sulla stessa etichetta possono confondere chi legge con il lettore | Solo se l'etichetta è abbastanza grande o se uno dei due è un codice 2D |

**Proposta:** il codice a barre di base contiene il **codice lotto completo** (dal lotto si risale sempre all'articolo, il contrario no). L'EAN si aggiunge **solo nei modelli per cliente** che lo richiedono. Da confermare con la domanda ETI-1: *chi legge il codice, e con cosa?*

### 3.2 Quale simbologia

| Simbologia | Tipo | Pro | Contro |
|---|---|---|---|
| **Code 128** | lineare (barre) | Standard, accetta lettere, numeri e trattini: il codice lotto ci va così com'è; letto da qualunque lettore laser | Diventa lungo: un codice di ~17 caratteri in 8 cm ci sta, in 3 cm di larghezza no (va messo in orizzontale sul lato lungo) |
| **Code 39** | lineare | Semplice, molto diffuso | Meno compatto di Code 128: su 8 cm il codice lotto rischia di non starci a dimensione leggibile |
| **EAN-13** | lineare | È lo standard della cassa | Solo 13 cifre: **non** può contenere il codice lotto; serve un codice GS1 |
| **QR code** | 2D (quadrato) | Piccolo (bastano ~12–15 mm), letto da qualsiasi telefono con la fotocamera, tollera graffi e sporco | I lettori laser economici non lo leggono (servono lettori «2D» o «imager») |
| **DataMatrix** | 2D | Ancora più compatto del QR a parità di contenuto, molto usato in industria | Meno noto; le fotocamere dei telefoni lo leggono solo con app dedicate o la lettura nel browser |
| **GS1-128 / GS1 DataMatrix** | lineare / 2D con struttura GS1 | Può contenere sia EAN (GTIN) sia lotto in un unico codice, standard nella filiera | Richiede codici GS1 dell'azienda; più complessità |

**Proposta indicativa:**
- se si legge con il **telefono** in serra → **QR** con il codice lotto (spazio minimo, nessun lettore da comprare);
- se l'azienda ha già **lettori laser** → **Code 128** con il codice lotto;
- se un cliente chiede l'EAN → **EAN-13** aggiuntivo solo sul suo modello.

Nota: leggere un codice con la fotocamera **dal browser** richiede che il gestionale sia servito in **HTTPS** (vedi `docs/analisi/analisi-scalabilita.md`). Senza HTTPS si può comunque usare un lettore esterno (Bluetooth/USB) che «scrive» il codice come una tastiera nella casella di ricerca.

### 3.3 Impatto sulla specifica

La specifica §4.4 dice esplicitamente «Non si usano QR o codici a barre». Introdurli richiede **prima** di modificare la specifica (nuova regola e relativo test), poi il codice. I caratteri del codice lotto sono già compatibili con Code 128 e QR (lettere maiuscole, cifre, trattino; niente `ø`, scelta già fatta in §3.2 della specifica proprio per i lettori).

---

## 4. I 4 campi configurabili

Non sappiamo ancora **quali** sono i 4 campi (ETI-2). Proposta: ogni campo del modello ha un'**etichetta** (es. «Varietà») e una **sorgente**:

| Sorgente | Esempi |
|---|---|
| Dato del lotto | codice lotto, data di nascita, origine, fornitore, sede, posizione |
| Dato dell'articolo | descrizione, codice, diametro, altezza min–max, forma, EAN |
| Dato della varietà | nome botanico, nome italiano, esposizione, temperatura minima |
| Testo fisso del modello | es. «Prodotto in Italia», nome del cliente |
| Testo libero alla stampa | chiesto al momento di stampare (es. prezzo, numero ordine) |

Così il modello resta valido per lotti diversi e i campi si riempiono da soli. Per ogni campo serve anche un **limite di caratteri** (in 3×8 cm lo spazio è poco): il programma deve avvisare se il testo viene troncato.

---

## 5. Modelli salvati (per articolo o cliente) e ristampa

- **Modello** = formato + tipo di codice a barre + 4 campi + materiale etichetta da scaricare.
- Può valere per: **tutti** (predefinito), **un articolo**, **un cliente**. Alla stampa il programma propone il più specifico (cliente+articolo → articolo → predefinito), modificabile.
- **Ristampa:** dalla scheda lotto o da un elenco «ultime stampe» si ristampa con lo stesso modello senza ricompilare nulla. Questo sostituisce il «PDF pronto» che oggi l'azienda tiene per i prodotti ricorrenti, con il vantaggio che lotto e data sono sempre aggiornati.
- I modelli sono **anagrafica** (come articoli e materiali): si possono modificare, con traccia in `change_log` come avviene già per i materiali. Ogni stampa registra però *quale versione* dei campi è stata stampata (copia del contenuto), così una modifica successiva al modello non riscrive il passato.

---

## 6. Scarico dell'etichetta e costo nel lotto

### 6.1 Come si integra con quello che c'è (verificato nel codice)

Il meccanismo esiste già per i **vasi nel rinvaso** (`server/services/ops.ts`):
1. si crea una riga in `operations`;
2. si aggiunge in `lot_costs` una riga `kind = 'vasi'` con importo = pezzi × **ultimo prezzo di acquisto** (`lastPrice`);
3. si aggiunge in `material_movements` una riga con quantità negativa, `lot_id` e `op_id`.

Lo **storno** generico (`reverseOp`) cerca già tutte le righe di `lot_costs` e `material_movements` con lo stesso `op_id` e inserisce le righe opposte. Quindi una stampa registrata così **si storna senza codice nuovo** e senza UPDATE/DELETE.

### 6.2 Proposta per la stampa

A ogni stampa confermata, dentro una transazione (`tx`) e con un permesso dedicato (es. «stampare etichette», controllato con `requirePerm`):

| Passo | Tabella | Contenuto |
|---|---|---|
| 1 | `operations` | `type = 'stampa_etichette'`, data, utente, nota (modello usato) |
| 2 | `material_movements` | per ogni lotto: `qty = −copie`, `causale = 'etichette'`, `material_id` = etichetta del modello, `site_code` = sede del lotto, `lot_id`, `op_id` |
| 3 | `lot_costs` | per ogni lotto: `kind = 'etichette'`, importo = copie × ultimo prezzo dell'etichetta |
| 4 | nuova `label_prints` | quale modello, quante copie, contenuto stampato (per la ristampa e lo storico) |

Correzioni: **mai** modificare o cancellare; se la stampa era sbagliata si **storna** l'operazione (giacenza e costo tornano indietro). Se le etichette sono state davvero consumate (stampate male), **non** si storna: il costo è reale.

### 6.3 Punti delicati

- **Arrotondamento (verificato):** `addCost` arrotonda a 2 decimali e **non registra nulla se il risultato è 0**. Con un'etichetta da 0,004 € una stampa da 1 copia darebbe 0,00 € e il costo andrebbe perso. Opzioni: (a) registrare il costo per lavoro di stampa (copie × prezzo, poi arrotondato), che riduce il problema ma non lo elimina per 1 copia; (b) consentire più decimali per questo tipo di costo; (c) accettare la perdita come trascurabile. Da decidere quando si conosce il prezzo reale.
- **Ultimo prezzo vs prezzo medio:** oggi i vasi usano l'ultimo prezzo di acquisto. Per coerenza conviene fare lo stesso; va solo saputo che è una stima.
- **Giacenza negativa:** oggi il rinvaso non blocca se i vasi in giacenza non bastano. Per le etichette conviene lo stesso comportamento (non bloccare la stampa in serra) con un **avviso** e la correzione via inventario materiali (rettifica).
- **Stampa annullata nel dialogo del browser:** con la stampa dal browser il programma non sa se la stampante ha davvero stampato. Proposta: registrare lo scarico **dopo** una conferma («Le etichette sono uscite correttamente?»). Con la stampa diretta (ZPL) la conferma può essere automatica.
- **Rotoli:** l'acquisto si registra già così: «1 rotolo da 3000 pz» = quantità 3000 con prezzo totale; l'ultimo prezzo unitario esce da solo (totale ÷ pezzi).
- **Valore economico:** con ~1 centesimo a etichetta l'impatto sul costo del lotto è minimo; l'utilità maggiore è **sapere quante etichette restano** e quando ricomprarle. Il referente stesso l'ha definito prima «irrealistico», poi utile «se è facile». Vale la pena solo se lo scarico è automatico e non chiede passaggi in più.

---

## 7. Proposta di modello dati (da confermare)

```text
label_formats      id, name, width_mm, height_mm, margin_mm, orientation, dpi,
                   output ('browser' | 'pdf' | 'zpl'), archived, created_at
label_templates    id, name, format_id → label_formats,
                   scope ('generale' | 'articolo' | 'cliente'), article_code?, customer?,
                   barcode_symbology ('nessuno' | 'code128' | 'qr' | 'datamatrix' | 'ean13'),
                   barcode_source ('lotto' | 'articolo' | 'ean'),
                   fields_json  -- 4 voci: { label, source, max_chars }
                   material_id? → materials (etichetta da scaricare), archived, created_at
label_prints       id, op_id → operations, template_id, lot_id → lots, copies,
                   content_json (testo stampato), printed_at, user_id
```

- Il formato **10×5 senza codice a barre** diventa il primo `label_format` + modello «generale» predefinito: chi non configura nulla non vede differenze (rispetta D6).
- `label_prints` è solo in inserimento, come movimenti e costi.
- Nessuna modifica a `movements` (le etichette non muovono piante) né al calcolo della giacenza.

---

## 8. Passi proposti (quando si deciderà di farlo)

1. **Raccolta dati** (sezione 9): etichetta reale, stampante, chi legge il codice.
2. **Aggiornare la specifica**: regola sul codice a barre (sostituisce il divieto di §4.4), regola sullo scarico etichette, nuovi test.
3. **Formato configurabile** senza codice a barre, mantenendo 10×5 come predefinito. Prova di stampa sulla stampante vera (è il passo che decide tra browser/PDF e ZPL).
4. **Codice a barre** con la simbologia scelta; prova di lettura con il lettore o il telefono dell'azienda, anche su etichetta bagnata/sporca.
5. **Modelli** per articolo/cliente e ristampa.
6. **Scarico etichetta + costo** (operazione, movimento materiale, costo, storno) con test.
7. Solo se serve: **stampa diretta** in rete (ZPL o simile) e stampa dal telefono.

I passi 3–6 sono indipendenti: si può fare solo lo scarico senza codice a barre, o il contrario.

**Costi indicativi (stime, ordini di grandezza da verificare con un fornitore):** una stampante termica da banco per etichette costa in genere qualche centinaio di euro, un modello industriale da oltre mille euro; un lettore di codici a barre da qualche decina a qualche centinaio di euro (i lettori 2D costano di più dei laser). Probabilmente l'azienda ha già la stampante: in quel caso il costo è solo di sviluppo.

---

## 9. Domande da fare all'azienda

**Etichetta**
1. Ci date **un'etichetta reale** (foto o, meglio, il file/PDF del modello) per ciascun tipo che usate?
2. Quali sono esattamente i **4 campi**? Cambiano da cliente a cliente?
3. Misure esatte del rotolo (larghezza × altezza, distanza tra etichette, diametro dell'anima) e quante etichette per rotolo.
4. Etichetta **termica diretta** o a **trasferimento termico** (con nastro)? Deve resistere all'esterno, all'acqua, al sole per quanto tempo?
5. Prezzo reale di un rotolo (per il costo per etichetta) e, se c'è, del nastro.

**Stampante**
6. **Marca e modello** della stampante (e risoluzione: 203 o 300 dpi). È collegata in USB, in rete o in Wi-Fi?
7. Da dove stampate oggi: da un PC in ufficio, da più PC, o vorreste stampare anche dalla serra (telefono/tablet)?
8. Che programma usate oggi per il modello (Word, software della stampante, altro)?

**Codice a barre**
9. Chi deve **leggere** il codice: voi in serra, il magazzino in spedizione, o la **cassa del cliente**?
10. Avete già **lettori** di codici a barre? Di che tipo (laser, 2D)? Oppure pensate di usare il telefono?
11. Avete codici **EAN/GS1** per i vostri articoli, o ve li chiedono i clienti?

**Modelli e costo**
12. I modelli ricorrenti sono **per articolo**, **per cliente** o per entrambi? Quanti sono, all'incirca?
13. Volete davvero vedere il costo dell'etichetta nel costo del lotto, o basta che il magazzino etichette si scarichi da solo?
14. Un'etichetta stampata male si butta e si ristampa: va comunque scaricata (secondo noi sì)?
15. Le etichette si stampano solo alla nascita del lotto (carico, rinvaso, unione, trasferimento) o anche alla **vendita**, con i dati del cliente?
