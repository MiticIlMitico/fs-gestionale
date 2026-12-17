import { useState, ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { showWelcomeAgain } from '../components/Welcome';
import {
  PackagePlus, Sprout, MoveRight, Repeat2, Trash2, Receipt, FileText, ClipboardCheck, Undo2, Lock, Calculator, Package, Smartphone, Merge, Truck, ChevronDown, Tag, Boxes, MapPin, Scale, History, BookOpen, SprayCan, Droplets, Split, Gauge, Ship, Wrench, Contact,
} from 'lucide-react';
import { useAuth } from '../lib/auth';
import { cx } from '../components/ui';

const WORDS = [
  { icon: Tag, t: 'Articolo', d: 'Il prodotto a listino: varietà + vaso. È quello che il cliente ordina.', ex: 'V14-FICBEN = Ficus benjamina in vaso ø14' },
  { icon: Boxes, t: 'Lotto', d: 'Un gruppo fisico di piante dello stesso articolo, con la sua storia, i suoi costi e la sua etichetta.', ex: 'IT-001-2607-034' },
  { icon: MapPin, t: 'Posizione', d: 'Dove sono le piante: sede, serra (S) o terrazza (T), ed eventuale settore. Un lotto può stare in più serre della stessa sede.', ex: 'IT-001-S3' },
  { icon: Scale, t: 'Giacenza e disponibile', d: 'Giacenza = piante presenti. Disponibile = giacenza meno le piante già prenotate dai clienti.', ex: '650 in giacenza, 200 prenotate → 450 disponibili' },
  { icon: History, t: 'Movimento', d: 'Ogni cosa che succede a un lotto. Non si cancella mai: se è sbagliato si annulla con uno storno, e restano visibili entrambi.', ex: 'Spostamento S1 → S3, 300 pz' },
];

type Task = { icon: any; title: string; when: string; steps: ReactNode[]; to?: string; cta?: string; perm?: string };
const TASKS: Task[] = [
  {
    icon: PackagePlus, title: 'Sono arrivate piante da un fornitore', when: 'Al ricevimento della merce, con il DDT in mano.', to: '/carico/acquisto', cta: 'Apri Arrivo merce', perm: 'carico',
    steps: ['Scrivi fornitore, numero DDT e data di arrivo.', 'Per ogni riga scegli l\'articolo e scrivi i pezzi realmente arrivati (non quelli ordinati) e il prezzo.', 'Scegli in che serra vanno. Se le vuoi dividere in più lotti, usa "Dividi in più lotti".', 'Conferma: il programma crea il codice del lotto e ti propone di stampare le etichette.'],
  },
  {
    icon: Sprout, title: 'Ho messo talee a radicare', when: 'Quando prepari un nuovo giro di talee.', to: '/carico/talea', cta: 'Apri Nuove talee', perm: 'carico',
    steps: ['Scegli l\'articolo (il vaso di radicazione può cambiare ogni volta).', 'Scrivi quante talee hai messo, la data e la serra.', 'Conferma e stampa l\'etichetta. Le talee che non radicano si tolgono poi con "Scarta".'],
  },
  {
    icon: MoveRight, title: 'Ho spostato piante in un\'altra serra', when: 'Ogni volta che le piante cambiano serra o terrazza.', to: '/magazzino', cta: 'Apri il Magazzino', perm: 'sposta',
    steps: ['Nel Magazzino apri la serra di partenza.', 'Trascina il lotto sulla serra di arrivo, oppure usa il tasto "Sposta".', 'Controlla la quantità (è proposta tutta) e, se qualche pianta è morta, scrivila in "Piante morte o scartate".', 'Conferma. Dal telefono: Spostamento → lotto → serra → conferma.'],
  },
  {
    icon: Truck, title: 'Ho portato piante nell\'altra sede', when: 'Spostamento tra IT-001 e IT-002.', to: '/magazzino', cta: 'Apri il Magazzino', perm: 'trasferisci',
    steps: ['Trascina il lotto su una serra dell\'altra sede, oppure usa "Trasferisci".', 'Il programma crea un lotto nuovo con il prefisso della nuova sede (es. IT-001-2607-034-A diventa IT-002-2607-034-A1).', 'Puoi correggere i dati del lotto prima di salvare: ogni correzione resta nello storico.', 'Stampa la nuova etichetta.'],
  },
  {
    icon: Repeat2, title: 'Ho rinvasato', when: 'Quando le piante passano in un vaso più grande.', to: '/magazzino', cta: 'Apri il Magazzino', perm: 'rinvasa',
    steps: ['Apri il lotto e premi "Rinvasa".', 'L\'articolo di destinazione è già proposto (es. da ø9 a ø14). Scegli il tipo di vaso usato.', 'Scrivi quante piante hai preso, quante sono finite nei vasi nuovi e quante hai scartato: i conti devono tornare.', 'Se hai usato vasi di colore diverso aggiungi un secondo figlio. I vasi escono da soli dal magazzino materiali.', 'Conferma e stampa l\'etichetta del lotto nuovo (es. 2607-034-A).'],
  },
  {
    icon: Merge, title: 'Ho messo insieme due lotti', when: 'Rimanenze dello stesso articolo messe sullo stesso bancale.', to: '/magazzino', cta: 'Apri il Magazzino', perm: 'rinvasa',
    steps: ['Nel Magazzino seleziona i lotti (stesso articolo e stesso vaso) e premi "Unisci".', 'Scrivi quanti pezzi prendi da ciascuno e dove va il lotto nuovo.', 'Nasce un lotto con un codice nuovo; i lotti di partenza restano collegati nella genealogia.'],
  },
  {
    icon: Trash2, title: 'Sono morte delle piante', when: 'Moria, malattia o piante di scarsa qualità.', to: '/magazzino', cta: 'Apri il Magazzino', perm: 'scarta',
    steps: ['Apri il lotto e premi "Scarta".', 'Scrivi quante piante e scegli la causa: moria, malattia o qualità.', 'Il loro costo resta sulle piante sopravvissute: è giusto così, il costo vero di una pianta comprende quelle perse per arrivarci.'],
  },
  {
    icon: Receipt, title: 'Ho venduto piante', when: 'All\'emissione di DDT o fattura.', to: '/vendite', cta: 'Apri Vendite', perm: 'vendite',
    steps: ['Crea il documento e, per ogni riga, scrivi il codice articolo.', 'Il programma mostra i lotti di quell\'articolo con giacenza e disponibilità: scegli da quali prendere (anche più di uno).', 'Emetti: il magazzino si scarica da solo e le prenotazioni di quel cliente si chiudono.', 'Se annulli il documento, le piante tornano in giacenza.'],
  },
  {
    icon: FileText, title: 'Devo mandare i documenti al commercialista o fare la fattura di fine mese', when: 'A fine mese, o quando servono i DDT e le fatture di un periodo.', to: '/documenti-vendita', cta: 'Apri Documenti di vendita', perm: 'vendite',
    steps: [
      'In Documenti di vendita trovi tutti i DDT e le fatture emessi da Vendite, con data, cliente, righe, pezzi e stato (emesso o annullato).',
      'Scegli il periodo (es. «Mese scorso»), il cliente o il tipo. «Esporta CSV» scarica proprio l\'elenco che vedi: si apre con Excel.',
      'Fattura differita: con il filtro «DDT da fatturare» spunta i DDT di un cliente, premi «Collega a fattura» e scrivi numero e data della fattura, anche se l\'hai fatta con un altro programma. Righe e pezzi dei DDT non cambiano.',
      'Numero sbagliato? «Scollega» con il motivo: resta nella storia del DDT. Un DDT annullato non si collega, e un DDT collegato si annulla solo dopo averlo scollegato.',
      'Il file della fattura (XML, PDF o p7m) si allega con «Allega il file della fattura»: dall\'XML numero, data, cliente e totale si leggono da soli.',
      'Per il commercialista c\'è la pagina «Per il commercialista»: periodo, zip con fatture emesse, ricevute e DDT in cartelle, elenco Excel e documenti mancanti. Il commercialista può avere un suo accesso (profilo Commercialista).',
    ],
  },
  {
    icon: Contact, title: 'Voglio vedere la storia di un cliente o segnare come paga', when: 'Prima di una vendita, o quando qualcosa cambia con un cliente.', to: '/clienti', cta: 'Apri Clienti', perm: 'clienti',
    steps: [
      'In Clienti cerchi per nome, partita IVA, città o telefono; la scheda ha tutto lo storico: vendite, prenotazioni, DDT, spedizioni e modifiche.',
      'Le legende sono etichette a colori scelte da voi (es. Pagamenti: puntuale, in ritardo). La principale compare anche quando scegli il cliente in Vendite, nei DDT e nelle prenotazioni.',
      'La nota del cliente, se spunti «mostra nella scelta», appare come avviso ogni volta che lo scegli.',
      'Dal telefono: tessera Clienti, con chiamata diretta e storico.',
    ],
  },
  {
    icon: ClipboardCheck, title: 'Ho fatto l\'inventario', when: 'Almeno tre volte l\'anno, quando contate le piante.', to: '/inventario', cta: 'Apri Inventario', perm: 'rettifiche',
    steps: ['Scegli la serra: compaiono i lotti presenti con i pezzi attesi.', 'Scrivi i pezzi contati. Le differenze si vedono subito.', 'Conferma: ogni differenza diventa una rettifica con causale "inventario".'],
  },
  {
    icon: Undo2, title: 'Ho sbagliato una registrazione', when: 'Un movimento con dati sbagliati.', to: '/movimenti', cta: 'Apri lo Storico', perm: 'rettifiche',
    steps: ['Apri lo Storico (o la scheda del lotto, sezione Movimenti).', 'Sull\'operazione sbagliata premi "Annulla" e scrivi il motivo.', 'Il programma registra uno storno: l\'errore e la correzione restano visibili entrambi. Poi registra di nuovo l\'operazione giusta.'],
  },
  {
    icon: Lock, title: 'Un lotto non deve uscire', when: 'Problemi sanitari, controlli, piante non pronte.', to: '/lotti', cta: 'Apri i Lotti',
    steps: ['Solo l\'amministratore può bloccare: apri il lotto e premi "Blocca", scrivendo il motivo.', 'Un lotto bloccato non si vende, non si sposta e non si rinvasa.', 'Per sbloccarlo serve di nuovo un motivo. Tutto resta nello storico del lotto.'],
  },
  {
    icon: SprayCan, title: 'Ho fatto un trattamento fitosanitario', when: 'Dopo ogni trattamento, anche dal telefono (Trattamento).', to: '/quaderno-di-campagna', cta: 'Apri il Quaderno di campagna', perm: 'fitosanitario',
    steps: [
      'In Quaderno di campagna › Registra trattamento scegli cosa hai trattato: piante in coltivazione, piante pronte per la vendita o sementi.',
      'Scegli i lotti: cerca il codice (bastano le ultime cifre), l\'articolo o la serra, oppure aggiungi tutti i lotti di una serra.',
      'Scrivi data, avversità o motivo e chi l\'ha fatto. Se usi una ricetta, prodotti e dosi si compilano da soli.',
      'Se nella scheda del prodotto hai copiato gli usi in etichetta, il programma controlla pianta, dose, interventi e carenza, e ti dice quando si può rientrare.',
      'Per ogni prodotto scrivi la dose e la quantità usata (si può calcolare dalla dose): esce da sola dal magazzino della sede dei lotti.',
      'In «Dati per il registro» scrivi superficie trattata (serra per serra), ora e tempo di carenza. Chi ha fatto il trattamento si sceglie dall\'elenco in Azienda e operatori, così resta anche il patentino. Puoi farlo anche dopo: in Cronologia i trattamenti con dati mancanti sono segnalati e si completano con «Completa».',
      'Sbagliato? In Cronologia premi «Storna»: il trattamento resta come stornato e il prodotto torna in giacenza.',
    ],
  },
  {
    icon: Droplets, title: 'Ho concimato, irrigato o fatto un lavoro in serra', when: 'Subito dopo, dal telefono (Attività), al posto della chat.', to: '/quaderno-di-campagna?tab=attivita', cta: 'Apri le Attività', perm: 'fitosanitario',
    steps: [
      'Scegli concimazione, irrigazione o operazione, poi tocca le serre. Se è uguale all\'altra volta, premi l\'attività già fatta: il modulo si compila da solo.',
      'Scrivi concime e quantità, oppure durata o acqua usata, oppure il lavoro fatto. Un concime che manca si aggiunge lì, con «Nuovo concime».',
      'Dopo il salvataggio puoi mandare il riepilogo su WhatsApp, se il gruppo serve ancora.',
      'Rinvasi e talee non si riscrivono: arrivano da soli dal magazzino nel registro esportato.',
      'Sbagliato? In Quaderno di campagna › Attività premi «Storna».',
    ],
  },
  {
    icon: Split, title: 'Voglio trattare solo una parte di un lotto', when: 'Il trattamento vale sempre per tutto il lotto.', to: '/lotti', cta: 'Apri i Lotti', perm: 'rinvasa',
    steps: [
      'Prima dividi il lotto: apri il lotto e scegli «Rinvasa», oppure dal modulo del trattamento usa il collegamento «Dividi il lotto».',
      'Lascia lo stesso articolo e lo stesso vaso, scrivi in «Pezzi prelevati» quante piante separare e metti 0 vasi nuovi.',
      'Nasce un lotto figlio (es. -A): registra il trattamento solo su quello. Il lotto di partenza resta non trattato.',
    ],
  },
  {
    icon: Gauge, title: 'Ho letto il contatore di un mezzo', when: 'Almeno una volta al mese, e a ogni rifornimento o intervento.', to: '/parco-macchine', cta: 'Apri il Parco macchine', perm: 'mezzi_letture',
    steps: ['Apri il mezzo dall\'elenco e premi «Lettura».', 'Scrivi data e valore (km o ore). Se il salto sembra troppo grande il programma chiede conferma.', 'Se una voce del piano di manutenzione entra in preavviso, nasce da sola tra gli «Interventi da fare».', 'Una lettura sbagliata non si cancella: si storna con il motivo e se ne inserisce una giusta.'],
  },
  {
    icon: Wrench, title: 'Un mezzo si è guastato o è stato riparato', when: 'Appena succede.', to: '/parco-macchine/scadenze', cta: 'Apri Scadenze e manutenzioni', perm: 'mezzi_guasti',
    steps: ['Dalla scheda del mezzo premi «Guasto»: descrizione, priorità e, se serve, «il mezzo è fermo».', 'A lavoro finito premi «Intervento fatto»: lettura, lavori, officina, voci del piano eseguite e interventi da fare che si chiudono.', 'Il costo si collega dopo, dalla fattura dell\'officina in Spese.'],
  },
  {
    icon: Receipt, title: 'È arrivata una fattura del gasolio, dell\'officina o l\'assicurazione', when: 'Quando arriva il documento.', to: '/parco-macchine/spese', cta: 'Apri le Spese dei mezzi', perm: 'spese_documenti',
    steps: ['Fattura elettronica: «Importa fatture XML» e scegli i file (.xml, .p7m o uno .zip). La stessa fattura non entra due volte.', 'Ricevute e avvisi: «Documento a mano».', 'Apri il documento e assegna ogni riga a un mezzo (o dividila su più mezzi), oppure segnala «non parco macchine». Se la riga contiene una targa il mezzo è già proposto.', 'Per assicurazione o bollo indica il periodo di competenza: la spesa si divide sui mesi.'],
  },
  {
    icon: FileText, title: 'Devo registrare un DDT', when: 'Per ogni DDT emesso o ricevuto, con il PDF.', to: '/ddt', cta: 'Apri il Registro DDT', perm: 'ddt',
    steps: ['«Registra DDT»: direzione, causale, numero, data, controparte, righe con i lotti e il PDF.', 'Il DDT di vendita non scala la giacenza: a fine mese spunta i DDT dello stesso cliente e premi «Fattura in Vendite».', 'Il DDT di trasferimento tra sedi esegue anche il trasferimento in magazzino.', 'Per le piante arrivate da un fornitore usa «Arrivo merce» con la spunta «Registra il DDT»: lotti e DDT in un passaggio.'],
  },
  {
    icon: Ship, title: 'Spedisco piante all\'estero', when: 'Prima di ogni spedizione fuori Italia.', to: '/spedizioni', cta: 'Apri Spedizioni estero', perm: 'fascicoli',
    steps: ['Crea il fascicolo: paese, cliente, vettore, partenza prevista, e collega i DDT.', 'Il programma elenca i documenti che servono per quel paese, prima e dopo la partenza (regola valida alla data di partenza).', 'Segna ogni documento come ricevuto, con il file. Se uno non serve, «Non serve» con il motivo.', 'Alla partenza e all\'arrivo registra le date: le scadenze dei documenti di prova partono da lì e compaiono in «Scadenze DDT».'],
  },
  {
    icon: Calculator, title: 'Voglio sapere quanto costa una pianta', when: 'Per fare i prezzi.', to: '/costi', cta: 'Apri Costi', perm: 'vedi_costi',
    steps: ['Inserisci per sede le spese di luce, acqua e manodopera con il mese di competenza (una bolletta di due mesi: periodo da–a). Quelle in arrivo come «prevista».', 'A mese finito premi "Ripartisci": le spese sostenute si dividono sui lotti presenti in base a pezzi × giorni di presenza.', 'Nella scheda di ogni lotto trovi costo accumulato e costo per pianta (acquisto + vasi + quota spese).'],
  },
  {
    icon: Package, title: 'Ho comprato vasi, terriccio o altro', when: 'All\'arrivo di materiali.', to: '/materiali', cta: 'Apri Materiali', perm: 'materiali',
    steps: ['Apri il magazzino del materiale (vasi, ciotole, vassoi, terriccio…).', 'Registra l\'acquisto: per vasi e ciotole indichi bancali e pezzi per bancale, poi "Distribuisci alle sedi".', 'Terriccio e concimi restano solo nel registro acquisti: vedi ogni quanto li ricompri e come cambia il prezzo.', 'I prodotti fitosanitari si comprano in Fitosanitario › Prodotti: lì hanno la giacenza per sede.'],
  },
];

function TaskItem({ t, open, onToggle }: { t: Task; open: boolean; onToggle: () => void }) {
  return (
    <div className={cx('rounded-[20px] bg-white shadow-[var(--shadow-card)] transition-shadow', open && 'ring-2 ring-lime')}>
      <button onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-3.5 p-4 text-left">
        <span className={cx('flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl', open ? 'bg-lime text-night' : 'bg-paper text-ink')}><t.icon size={19} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14.5px] font-bold">{t.title}</span>
          <span className="block text-[12.5px] text-ink-3">{t.when}</span>
        </span>
        <ChevronDown size={18} className={cx('shrink-0 text-ink-3 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="px-4 pb-4 sm:pl-[74px]">
          <ol className="space-y-2">
            {t.steps.map((s, i) => (
              <li key={i} className="flex gap-3 text-[13.5px] leading-relaxed text-ink-2">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-night text-[11.5px] font-bold text-white">{i + 1}</span>
                <span>{s}</span>
              </li>
            ))}
          </ol>
          {t.to && <Link to={t.to} className="mt-4 inline-flex h-10 items-center gap-2 rounded-full bg-night px-4 text-[13px] font-semibold text-white hover:bg-black">{t.cta} <MoveRight size={15} /></Link>}
        </div>
      )}
    </div>
  );
}

export default function Guide() {
  const { can, user } = useAuth();
  const nav = useNavigate();
  const [open, setOpen] = useState<number | null>(0);
  const tasks = TASKS.filter((t) => !t.perm || can(t.perm) || (t.title.startsWith('Un lotto') && user?.is_admin));
  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
      <section className="hero-bg rounded-[28px] p-6 shadow-[var(--shadow-card)] sm:p-8">
        <div className="inline-flex items-center gap-2 rounded-full bg-white/60 px-3 py-1 text-[12px] font-semibold text-ink-2"><BookOpen size={14} /> Guida</div>
        <h1 className="mt-3 text-[30px] font-extrabold leading-tight tracking-[-0.03em] sm:text-[36px]">Come si usa SFsolution</h1>
        <p className="mt-2 max-w-2xl text-[14px] leading-relaxed text-ink-2">
          Il programma segue ogni gruppo di piante dall'arrivo (o dalla talea) fino alla vendita: dove si trova, quante piante ci sono, cosa è successo e quanto è costato.
          Non devi mai scrivere a mano la giacenza: la calcola il programma da quello che registri.
        </p>
        <button onClick={() => { showWelcomeAgain(user?.id); nav('/'); }} className="mt-4 inline-flex h-10 items-center gap-2 rounded-full bg-night px-4 text-[13px] font-semibold text-white hover:bg-black focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-lime/50">
          Mostra la scheda di benvenuto <MoveRight size={15} />
        </button>
      </section>

      <h2 className="mb-3 mt-8 text-[17px] font-bold">Cinque parole da sapere</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {WORDS.map((w) => (
          <div key={w.t} className="rounded-[20px] bg-white p-4 shadow-[var(--shadow-card)]">
            <div className="flex items-center gap-2.5"><span className="flex h-9 w-9 items-center justify-center rounded-full bg-lime-soft text-leaf-2"><w.icon size={17} /></span><span className="text-[15px] font-bold">{w.t}</span></div>
            <p className="mt-2 text-[13px] leading-relaxed text-ink-2">{w.d}</p>
            <div className="mt-2 rounded-xl bg-paper px-3 py-2 font-mono text-[12px] text-ink-2">{w.ex}</div>
          </div>
        ))}
      </div>

      <h2 className="mb-3 mt-8 text-[17px] font-bold">Come si legge il codice di un lotto</h2>
      <div className="rounded-[22px] bg-white p-5 shadow-[var(--shadow-card)] sm:p-6">
        <div className="flex flex-wrap items-end justify-center gap-1.5 font-mono text-[26px] font-semibold sm:text-[34px]">
          {[
            { p: 'IT-001', l: 'sede', c: 'text-ink-3' },
            { p: '-', l: '', c: 'text-ink-3' },
            { p: '26', l: 'anno', c: 'text-ink' },
            { p: '07', l: 'mese', c: 'text-ink' },
            { p: '-', l: '', c: 'text-ink-3' },
            { p: '034', l: 'n° del mese', c: 'text-ink' },
            { p: '-A', l: '1° rinvaso', c: 'text-clay' },
            { p: '1', l: '2° rinvaso', c: 'text-clay' },
          ].map((x, i) => (
            <div key={i} className="flex flex-col items-center">
              <span className={x.c}>{x.p}</span>
              <span className={cx('mt-1 min-h-[30px] max-w-[84px] text-center font-sans text-[11px] font-semibold leading-tight', x.l ? 'rounded-lg bg-paper px-2 py-1 text-ink-2' : '')}>{x.l}</span>
            </div>
          ))}
        </div>
        <ul className="mx-auto mt-5 max-w-3xl space-y-1.5 text-[13.5px] leading-relaxed text-ink-2">
          <li>• <b className="text-ink">Il codice lo assegna il programma</b>, mai a mano. Il numero del mese è unico per tutta l'azienda: <span className="font-mono">2607-034</span> basta a riconoscere il lotto anche a voce.</li>
          <li>• <b className="text-ink">Ogni rinvaso aggiunge un carattere</b>: una lettera, poi un numero, poi di nuovo una lettera (-A, -A1, -A1B). Mancano la I e la O per non confonderle con 1 e 0.</li>
          <li>• <b className="text-ink">Il codice non dice varietà, vaso o serra</b>: quelli sono scritti in chiaro sull'etichetta e nella scheda del lotto.</li>
          <li>• Per cercare un lotto <b className="text-ink">bastano le ultime cifre</b>, ad esempio <span className="font-mono">034-A</span>, nella barra in alto.</li>
        </ul>
      </div>

      <h2 className="mb-3 mt-8 text-[17px] font-bold">La vita di un lotto</h2>
      <div className="overflow-x-auto rounded-[22px] bg-white p-5 shadow-[var(--shadow-card)] scroll-thin">
        <ol className="flex min-w-[760px] items-start">
          {[
            { i: PackagePlus, t: 'Arriva', d: 'Acquisto o talea: nasce 2607-034 (1.000 pz ø9)' },
            { i: MoveRight, t: 'Si sposta', d: 'Da una serra all\'altra, anche diviso in più serre' },
            { i: Receipt, t: 'Si vende in parte', d: 'Vendita di 350 pz: restano 650' },
            { i: Repeat2, t: 'Si rinvasa', d: 'In ø14: nasce 2607-034-A, il padre si chiude' },
            { i: Receipt, t: 'Si vende', d: 'Quando arriva a 0 il lotto si chiude da solo' },
          ].map((s, i, arr) => (
            <li key={i} className="flex flex-1 items-start">
              <div className="flex flex-1 flex-col items-center px-2 text-center">
                <span className={cx('flex h-12 w-12 items-center justify-center rounded-2xl', i === 3 ? 'bg-lime text-night' : 'bg-paper text-ink')}><s.i size={20} /></span>
                <span className="mt-2 text-[13.5px] font-bold">{s.t}</span>
                <span className="mt-0.5 text-[12px] leading-snug text-ink-3">{s.d}</span>
              </div>
              {i < arr.length - 1 && <span className="mt-6 h-px w-8 shrink-0 bg-line-strong" />}
            </li>
          ))}
        </ol>
      </div>

      <h2 className="mb-1 mt-8 text-[17px] font-bold">Cosa fare quando…</h2>
      <p className="mb-3 text-[13px] text-ink-3">Tocca una situazione per vedere i passaggi. Vedi solo quelle permesse al tuo profilo.</p>
      <div className="grid gap-3">
        {tasks.map((t, i) => <TaskItem key={t.title} t={t} open={open === i} onToggle={() => setOpen(open === i ? null : i)} />)}
      </div>

      <div className="mt-8 flex flex-wrap items-center gap-4 rounded-[22px] bg-night p-5 text-white sm:p-6">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-lime text-night"><Smartphone size={22} /></span>
        <div className="min-w-0 flex-1">
          <div className="text-[16px] font-bold">In serra usa il telefono</div>
          <p className="text-[13px] text-[#b9c1ba]">Spostamenti, rinvasi, scarti, talee, arrivi e conteggi d'inventario, con pulsanti grandi. Genera gli stessi movimenti del computer.</p>
        </div>
        <Link to="/m" className="inline-flex h-10 items-center gap-2 rounded-full bg-lime px-4 text-[13px] font-bold text-night hover:bg-lime-2">Apri l'app da telefono <MoveRight size={15} /></Link>
      </div>
    </div>
  );
}
