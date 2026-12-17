# Documenti del progetto

| Cartella | Cosa contiene |
|---|---|
| `specifiche/` | Le specifiche funzionali, fonte di verità del dominio. Ognuna ha regole numerate e casi di prova citati nei test |
| `specifiche/originali/` | I documenti così come sono arrivati dal cliente (PDF e md originali). Non si modificano |
| `analisi/` | Analisi e piani di modifica non ancora sviluppati (etichette, scalabilità, modifiche dopo gli incontri con agronomo e commercialista) |
| `incontri/` | Recap delle chiamate di prova, prompt di lavoro, `audio/` (registrazioni degli incontri) e `trascrizioni/` (testo degli audio in md). **Solo in locale**, esclusa da git |

## Specifiche

| Documento | Settore | Regole e test |
|---|---|---|
| [`specifiche/specifiche-magazzino.md`](specifiche/specifiche-magazzino.md) | Anagrafica articoli, lotti, magazzino, costi | R1–R27, T1–T16 |
| [`specifiche/specifiche-parco-macchine.md`](specifiche/specifiche-parco-macchine.md) | Mezzi, contatori, manutenzioni, scadenze, spese e fatture XML, costi per sede | PM-R1–R29, PM-T1–T19 |
| [`specifiche/specifiche-registro-ddt.md`](specifiche/specifiche-registro-ddt.md) | Registro DDT in ingresso e uscita, fascicoli delle spedizioni estero, regole per paese | DDT-R1–R22, DDT-T1–T19 |
| [`specifiche/specifiche-clienti.md`](specifiche/specifiche-clienti.md) | Clienti: storico interazioni, legende a colori, nota per cliente (fatto) | CL-R1–R12, CL-T1–T14 |

## Piani di modifica

| Documento | Da dove nasce | Regole e test |
|---|---|---|
| [`analisi/modifiche-quaderno-agronomo.md`](analisi/modifiche-quaderno-agronomo.md) | Incontro con l'agronomo: rientro in serra, nome commerciale e principio attivo, motivo e avversità, fertirrigazione, miscele | QA-R1–R10, QA-T1–T9 |
| [`analisi/modifiche-commercialista.md`](analisi/modifiche-commercialista.md) | Incontro con il commercialista: accesso commercialista, archivio fatture, CMR e prove UE, collegamento al programma di fatturazione | CM-R1–R7, CM-T1–T9 |

Stato: clienti, piano agronomo e piano commercialista sono sviluppati (test in `customers`, `agronomy`, `accountant`). Restano fuori, per scelta: dettatura vocale e lettura con AI a pagamento, l'adattatore reale di Fatture in Cloud (c'è l'interfaccia con un adattatore di prova; nulla va al SDI), i casi IVA marcati «da verificare» finché non li conferma il commercialista, l'interfaccia per creare fatture XML (c'è solo il motore lato server).

Il Quaderno di campagna segue un documento esterno («Specifiche Quaderno di Campagna 2027»), non incluso nel repository.

Quando arriva un nuovo documento: il file originale va in `specifiche/originali/`, la versione md in `specifiche/` con un nome `specifiche-<settore>.md`, e si cita in `CLAUDE.md` e in questa tabella.
