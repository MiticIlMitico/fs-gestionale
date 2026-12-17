// Documenti di vendita (Fase 4 §6.2): elenco dei DDT e delle fatture emessi da Vendite, filtri, export CSV
// e collegamento di uno o più DDT a una fattura differita. Niente importi né IVA: si decidono con il commercialista.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileText, Download, Link2, Unlink, History, Paperclip } from 'lucide-react';
import { FilePick, Uploaded } from '../components/files';
import { useAuth } from '../lib/auth';
import { api, apiDownload } from '../lib/api';
import { n, date, today, plural } from '../lib/format';
import {
  useFetch, PageHeader, Card, Field, Input, Select, Textarea, Button, ErrorBox, InfoBox, useAction, useToast, Th, Td, Loading, Empty, Modal, Badge, cx, RequiredNote,
} from '../components/ui';

type Doc = {
  id: number; doc_type: 'DDT' | 'Fattura'; number: string; label: string; date: string; customer: string; status: 'emesso' | 'annullato';
  lines: number; pieces: number; invoice_ref: string | null; invoice_date: string | null; cancelled_on: string | null;
  invoice_history: { before: string | null; after: string | null; at: string; note: string | null; user_name: string | null }[];
};
type Period = 'mese' | 'mese_scorso' | 'anno' | 'anno_scorso' | 'tutto' | 'scegli';

const pad = (v: number) => String(v).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m = 1…12
function periodRange(p: Period): { from: string; to: string } {
  const [y, m] = today().split('-').map(Number);
  if (p === 'mese') return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(lastDay(y, m))}` };
  if (p === 'mese_scorso') {
    const [yy, mm] = m === 1 ? [y - 1, 12] : [y, m - 1];
    return { from: `${yy}-${pad(mm)}-01`, to: `${yy}-${pad(mm)}-${pad(lastDay(yy, mm))}` };
  }
  if (p === 'anno') return { from: `${y}-01-01`, to: `${y}-12-31` };
  if (p === 'anno_scorso') return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
  return { from: '', to: '' };
}
/** Data proposta per la fattura differita: l'ultimo giorno del mese del DDT più recente */
const endOfMonth = (d: string) => {
  const [y, m] = d.split('-').map(Number);
  return `${y}-${pad(m)}-${pad(lastDay(y, m))}`;
};
const sameCustomer = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const canLink = (d: Doc) => d.doc_type === 'DDT' && d.status === 'emesso' && !d.invoice_ref;

export default function SalesDocs() {
  const { meta } = useAuth();
  const toast = useToast();
  const [period, setPeriod] = useState<Period>('anno');
  const [flt, setFlt] = useState({ ...periodRange('anno'), customer: '', type: '', invoice: '' });
  const [q, setQ] = useState(flt);
  useEffect(() => { const t = setTimeout(() => setQ(flt), 250); return () => clearTimeout(t); }, [flt]);
  const query = Object.fromEntries(Object.entries(q).filter(([, v]) => v));
  const { data, loading, error, reload } = useFetch<Doc[]>('/sales/register', query);
  const [sel, setSel] = useState<number[]>([]);
  const [linking, setLinking] = useState<Doc[] | null>(null);
  const [attaching, setAttaching] = useState<Doc[] | null>(null);
  const [unlinking, setUnlinking] = useState<Doc | null>(null);
  const [story, setStory] = useState<Doc | null>(null);
  const exp = useAction();

  // La selezione segue l'elenco: un DDT che sparisce dai filtri o viene collegato esce dalla selezione
  useEffect(() => { if (data) setSel((s) => s.filter((id) => data.some((d) => d.id === id && canLink(d)))); }, [data]);
  const chosen = useMemo(() => (data ?? []).filter((d) => sel.includes(d.id)), [data, sel]);
  const mixed = chosen.some((d) => !sameCustomer(d.customer, chosen[0].customer));
  const toggle = (id: number) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const valid = (data ?? []).filter((d) => d.status === 'emesso');
  const summary = data
    ? `${plural(data.length, 'documento', 'documenti')} · ${plural(valid.filter((d) => d.doc_type === 'DDT').length, 'DDT', 'DDT')} e ${plural(valid.filter((d) => d.doc_type === 'Fattura').length, 'fattura', 'fatture')} emessi · ${plural(valid.reduce((s, d) => s + d.pieces, 0), 'pezzo', 'pezzi')}`
    : undefined;
  const toFatt = (data ?? []).filter(canLink).length;
  const setPeriodTo = (p: Period) => { setPeriod(p); if (p !== 'scegli') setFlt({ ...flt, ...periodRange(p) }); };
  const filtersOn = flt.customer || flt.type || flt.invoice || period !== 'anno';

  return (
    <div className="mx-auto max-w-[1200px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
      <PageHeader
        icon={<FileText size={21} />}
        title="Documenti di vendita"
        sub="I DDT e le fatture emessi da Vendite: cercali, esportali per il commercialista e collega i DDT alla fattura di fine mese."
        help={<ul>
          <li>Qui trovi <b>tutti i documenti</b> nati da <Link to="/vendite" className="font-semibold text-leaf hover:underline">Vendite</Link>. Per emettere o annullare un documento usa Vendite.</li>
          <li>Scegli il <b>periodo</b> (es. «Mese scorso»), il cliente o il tipo. <b>Esporta CSV</b> scarica proprio l'elenco che vedi: si apre con Excel.</li>
          <li><b>Fattura differita:</b> spunta i DDT di un cliente e premi <b>Collega a fattura</b>, scrivendo numero e data della fattura (anche se l'hai fatta con un altro programma). I DDT non cambiano: si annota solo in quale fattura sono finiti.</li>
          <li>Numero sbagliato? Premi <b>Scollega</b> e scrivi il motivo: resta nella storia del DDT.</li>
          <li>Per ora non ci sono <b>importi né IVA</b>: si aggiungeranno dopo l'incontro con il commercialista.</li>
        </ul>}
      />

      <Card>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Field label="Periodo">
            <Select value={period} onChange={(e) => setPeriodTo(e.target.value as Period)}>
              <option value="mese">Questo mese</option>
              <option value="mese_scorso">Mese scorso</option>
              <option value="anno">Quest'anno</option>
              <option value="anno_scorso">Anno scorso</option>
              <option value="tutto">Tutti i documenti</option>
              <option value="scegli">Scegli le date…</option>
            </Select>
          </Field>
          <Field label="Dal"><Input type="date" value={flt.from} onChange={(e) => { setPeriod('scegli'); setFlt({ ...flt, from: e.target.value }); }} /></Field>
          <Field label="Al"><Input type="date" value={flt.to} onChange={(e) => { setPeriod('scegli'); setFlt({ ...flt, to: e.target.value }); }} /></Field>
          <Field label="Cliente">
            <Input list="docs-customers" value={flt.customer} onChange={(e) => setFlt({ ...flt, customer: e.target.value })} placeholder="Tutti (basta una parte del nome)" />
          </Field>
          <datalist id="docs-customers">{meta?.customers.map((c) => <option key={c} value={c} />)}</datalist>
          <Field label="Tipo">
            <Select value={flt.type} onChange={(e) => setFlt({ ...flt, type: e.target.value })}>
              <option value="">DDT e fatture</option>
              <option value="DDT">Solo DDT</option>
              <option value="Fattura">Solo fatture</option>
            </Select>
          </Field>
          <Field label="Fatturazione">
            <Select value={flt.invoice} onChange={(e) => setFlt({ ...flt, invoice: e.target.value })}>
              <option value="">Tutti</option>
              <option value="da_fatturare">DDT da fatturare</option>
              <option value="collegati">DDT già in fattura</option>
            </Select>
          </Field>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {filtersOn && <button className="text-[12.5px] font-semibold text-leaf hover:underline" onClick={() => { setPeriod('anno'); setFlt({ ...periodRange('anno'), customer: '', type: '', invoice: '' }); }}>Togli i filtri</button>}
          <Button
            className="ml-auto"
            icon={<Download size={15} />}
            loading={exp.busy}
            disabled={!data?.length}
            onClick={() => exp.run(() => apiDownload('/sales/register.csv', query, 'documenti-vendita.csv'))}
            title="Scarica l'elenco che vedi, con gli stessi filtri, in un file che si apre con Excel"
          >
            Esporta CSV
          </Button>
        </div>
        {exp.error && <div className="mt-2"><ErrorBox>{exp.error}</ErrorBox></div>}
      </Card>

      {toFatt > 0 && flt.invoice !== 'da_fatturare' && (
        <div className="mt-4">
          <InfoBox tone="amber">
            {toFatt === 1 ? 'C\'è 1 DDT' : `Ci sono ${n(toFatt)} DDT`} non ancora collegati a una fattura in questo elenco.{' '}
            <button className="font-semibold underline" onClick={() => setFlt({ ...flt, invoice: 'da_fatturare', type: '' })}>Mostra solo quelli</button>
          </InfoBox>
        </div>
      )}

      <Card className="mt-4" pad={false} title="Documenti" sub={summary}>
        {error ? <div className="p-4"><ErrorBox>{error}</ErrorBox></div> : loading && !data ? <Loading /> : !data?.length ? <Empty>Nessun documento{filtersOn ? ' con questi filtri' : ''}</Empty> : (
          <>
            {/* Schermi larghi: tabella */}
            <div className="hidden overflow-x-auto xl:block">
              <table className="w-full text-[13px]">
                <caption className="sr-only">Documenti di vendita. Spunta i DDT da collegare a una fattura.</caption>
                <thead><tr><Th className="w-10"><span className="sr-only">Scegli</span></Th><Th>Tipo</Th><Th>Numero</Th><Th>Data</Th><Th>Cliente</Th><Th className="text-right">Righe</Th><Th className="text-right">Pezzi</Th><Th>Stato</Th><Th>Fattura differita</Th></tr></thead>
                <tbody>
                  {data.map((d) => (
                    <tr key={d.id} className={cx(d.status === 'annullato' && 'text-ink-3', sel.includes(d.id) && 'bg-lime-soft/50')}>
                      <Td className="w-10"><Pick d={d} checked={sel.includes(d.id)} onToggle={toggle} /></Td>
                      <Td><TypeTag d={d} /></Td>
                      <Td className="whitespace-nowrap font-medium">{d.number}</Td>
                      <Td className="num whitespace-nowrap">{date(d.date)}</Td>
                      <Td>{d.customer}</Td>
                      <Td className="text-right num">{n(d.lines)}</Td>
                      <Td className="text-right num whitespace-nowrap">{n(d.pieces)} pz</Td>
                      <Td><Badge tone={d.status}>{d.status}</Badge>{d.cancelled_on && <div className="mt-0.5 text-[11px] text-ink-3">il {date(d.cancelled_on)}</div>}</Td>
                      <Td className="min-w-[190px]"><InvoiceCell d={d} onUnlink={setUnlinking} onStory={setStory} /></Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Telefono e tablet: schede (una o due colonne) */}
            <ul className="divide-y divide-line/70 border-t border-line/70 md:grid md:grid-cols-2 md:gap-px md:divide-y-0 md:bg-line/70 xl:hidden">
              {data.map((d) => (
                <li key={d.id} className={cx('flex gap-3 px-4 py-3 sm:px-6', d.status === 'annullato' && 'text-ink-3', sel.includes(d.id) ? 'bg-lime-soft' : 'bg-white')}>
                  <div className="w-4 shrink-0 pt-0.5"><Pick d={d} checked={sel.includes(d.id)} onToggle={toggle} /></div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <TypeTag d={d} />
                      <span className="font-semibold">{d.number}</span>
                      <span className="num text-[12.5px] text-ink-2">{date(d.date)}</span>
                      <Badge tone={d.status} className="ml-auto">{d.status}</Badge>
                    </div>
                    <div className="mt-0.5 text-[13.5px]">{d.customer}</div>
                    <div className="num text-[12.5px] text-ink-2">{plural(d.lines, 'riga', 'righe')} · {n(d.pieces)} pz</div>
                    <div className="mt-1 text-[12.5px]"><InvoiceCell d={d} onUnlink={setUnlinking} onStory={setStory} /></div>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      {chosen.length > 0 && (
        <div className="sticky bottom-3 z-20 mt-3 rounded-[20px] bg-white px-4 py-3 shadow-[var(--shadow-card),0_8px_28px_rgba(0,0,0,0.12)]" role="region" aria-label="DDT selezionati">
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 text-[13.5px]" aria-live="polite">
              <b>{plural(chosen.length, 'DDT scelto', 'DDT scelti')}</b> · {n(chosen.reduce((s, d) => s + d.pieces, 0))} pz
              {mixed ? <span className="ml-1 font-medium text-rust">· sono di clienti diversi: una fattura è di un solo cliente</span> : <span className="text-ink-2"> · {chosen[0].customer}</span>}
            </div>
            <div className="ml-auto flex gap-2">
              <Button variant="ghost" onClick={() => setSel([])}>Deseleziona</Button>
              <Button icon={<Paperclip size={15} />} disabled={mixed} onClick={() => setAttaching(chosen)}>Allega il file della fattura</Button>
              <Button variant="primary" icon={<Link2 size={15} />} disabled={mixed} onClick={() => setLinking(chosen)}>Collega a fattura</Button>
            </div>
          </div>
        </div>
      )}

      {attaching && <AttachInvoiceModal docs={attaching} onClose={() => setAttaching(null)} onDone={(r) => { setAttaching(null); setSel([]); reload(); toast(r.warnings.length ? r.warnings.join(' · ') : `Fattura${r.invoice_ref ? ` ${r.invoice_ref}` : ''} allegata`, r.warnings.length ? 'err' : 'ok', r.warnings.length ? 9000 : undefined); }} />}
      {linking && <LinkModal docs={linking} onClose={() => setLinking(null)} onDone={(ref) => { setLinking(null); setSel([]); reload(); toast(`${linking.length === 1 ? 'DDT collegato' : `${linking.length} DDT collegati`} alla fattura ${ref}`); }} />}
      {unlinking && <UnlinkModal d={unlinking} onClose={() => setUnlinking(null)} onDone={() => { setUnlinking(null); reload(); toast(`${unlinking.label} scollegato dalla fattura`); }} />}
      {story && (
        <Modal title={`Storia del collegamento · ${story.label}`} onClose={() => setStory(null)} footer={<Button onClick={() => setStory(null)}>Chiudi</Button>}>
          <ol className="space-y-2.5">
            {story.invoice_history.map((h, i) => (
              <li key={i} className="rounded-xl bg-paper-2/60 px-3 py-2 text-[13px]">
                <div className="font-semibold">{h.after ? `Collegato alla fattura ${h.after}` : `Scollegato dalla fattura ${h.before}`}</div>
                <div className="text-[12px] text-ink-2">{date(h.at)} · {h.user_name ?? '–'}{h.note && !h.note.startsWith('Collegato alla fattura') ? ` · ${h.note}` : ''}</div>
              </li>
            ))}
          </ol>
        </Modal>
      )}
    </div>
  );
}

function TypeTag({ d }: { d: Doc }) {
  return <span className={cx('inline-flex rounded-md px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide', d.doc_type === 'DDT' ? 'bg-sky-soft text-sky' : 'bg-clay/10 text-clay')}>{d.doc_type === 'DDT' ? 'DDT' : 'Fattura'}</span>;
}

/** Casella per scegliere i DDT da collegare: solo DDT emessi e non ancora in fattura */
function Pick({ d, checked, onToggle }: { d: Doc; checked: boolean; onToggle: (id: number) => void }) {
  if (!canLink(d)) return null;
  return <input type="checkbox" className="h-4 w-4 accent-[var(--color-leaf)]" checked={checked} onChange={() => onToggle(d.id)} aria-label={`Scegli ${d.label} di ${d.customer} per collegarlo a una fattura`} />;
}

function InvoiceCell({ d, onUnlink, onStory }: { d: Doc; onUnlink: (d: Doc) => void; onStory: (d: Doc) => void }) {
  const story = d.invoice_history.length > 0 && (
    <button className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-ink-3 hover:text-ink hover:underline" onClick={() => onStory(d)} aria-label={`Storia del collegamento di ${d.label}`}>
      <History size={12} /> storia
    </button>
  );
  if (d.doc_type === 'Fattura') return <span className="text-[12px] text-ink-3">fattura immediata</span>;
  if (d.invoice_ref)
    return (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="font-medium">{d.invoice_ref}</span>
        <span className="num text-[12px] text-ink-2">del {date(d.invoice_date)}</span>
        <button className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-rust hover:underline" onClick={() => onUnlink(d)} aria-label={`Scollega ${d.label} dalla fattura ${d.invoice_ref}`}>
          <Unlink size={12} /> Scollega
        </button>
        {story}
      </div>
    );
  if (d.status === 'annullato') return <span className="text-[12px]">–{story && <span className="ml-2">{story}</span>}</span>;
  return <span className="text-[12px] text-amber">da fatturare{story && <span className="ml-2">{story}</span>}</span>;
}

function LinkModal({ docs, onClose, onDone }: { docs: Doc[]; onClose: () => void; onDone: (ref: string) => void }) {
  const latest = docs.reduce((m, d) => (d.date > m ? d.date : m), docs[0].date);
  const [f, setF] = useState({ invoice_ref: '', invoice_date: endOfMonth(latest) > today() && latest <= today() ? today() : endOfMonth(latest), note: '' });
  const { busy, error, run } = useAction();
  const tooEarly = f.invoice_date && f.invoice_date < latest;
  return (
    <Modal
      title="Collega a fattura differita"
      sub={`${plural(docs.length, 'DDT', 'DDT')} di ${docs[0].customer}`}
      onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Annulla</Button><Button variant="primary" icon={<Link2 size={15} />} loading={busy} disabled={!f.invoice_ref.trim() || !f.invoice_date || !!tooEarly} onClick={() => run(async () => { await api('/sales/register/link', { body: { doc_ids: docs.map((d) => d.id), ...f } }); onDone(f.invoice_ref.trim()); })}>Collega</Button></>}
    >
      <div className="space-y-3">
        <ul className="rounded-xl bg-paper-2/60 px-3 py-2 text-[13px]">
          {docs.map((d) => <li key={d.id} className="flex justify-between gap-3 py-0.5"><span className="font-medium">{d.label}</span><span className="num text-ink-2">{date(d.date)} · {n(d.pieces)} pz</span></li>)}
        </ul>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Numero della fattura" required hint="Come è scritto sulla fattura, es. FT 2026/118">
            <Input autoFocus value={f.invoice_ref} onChange={(e) => setF({ ...f, invoice_ref: e.target.value })} />
          </Field>
          <Field label="Data della fattura" required error={tooEarly ? `Non prima del ${date(latest)}, data del DDT più recente` : null}>
            <Input type="date" min={latest} value={f.invoice_date} onChange={(e) => setF({ ...f, invoice_date: e.target.value })} aria-invalid={!!tooEarly} />
          </Field>
        </div>
        <Field label="Nota"><Textarea value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="Facoltativa, es. fatturata dal programma del commercialista" /></Field>
        <p className="text-[12.5px] text-ink-2">La fattura può essere fatta anche con un altro programma: qui si annota solo in quale fattura sono finiti i DDT. Righe, pezzi e magazzino non cambiano.</p>
        <RequiredNote later={false} />
        <ErrorBox>{error}</ErrorBox>
      </div>
    </Modal>
  );
}

function UnlinkModal({ d, onClose, onDone }: { d: Doc; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  return (
    <Modal
      title={`Scollega ${d.label}`}
      sub={`dalla fattura ${d.invoice_ref} del ${date(d.invoice_date)}`}
      onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Annulla</Button><Button variant="danger" icon={<Unlink size={15} />} loading={busy} disabled={!reason.trim()} onClick={() => run(async () => { await api(`/sales/docs/${d.id}/unlink`, { body: { reason } }); onDone(); })}>Scollega</Button></>}
    >
      <div className="space-y-3">
        <p className="text-sm text-ink-2">Il DDT torna «da fatturare». Il collegamento di prima e il motivo restano nella storia del documento.</p>
        <Field label="Motivo" required><Textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="es. numero di fattura sbagliato" /></Field>
        <ErrorBox>{error}</ErrorBox>
      </div>
    </Modal>
  );
}

/**
 * Commercialista §4.3: il file della fattura (XML, PDF o p7m) si allega una volta ai DDT che contiene.
 * Con l'XML numero, data, cliente e totale si leggono dal file: se non tornano con il DDT, si avvisa.
 */
function AttachInvoiceModal({ docs, onClose, onDone }: { docs: Doc[]; onClose: () => void; onDone: (r: any) => void }) {
  const [file, setFile] = useState<Uploaded | null>(null);
  const [f, setF] = useState({ invoice_ref: '', invoice_date: today() });
  const { busy, error, run } = useAction();
  const xml = file?.ext === 'xml';
  return (
    <Modal title="Allega il file della fattura" sub={`${docs.map((d) => `${d.doc_type} ${d.number}`).join(', ')} · ${docs[0].customer}`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Annulla</Button><Button variant="primary" disabled={!file} loading={busy} onClick={() => run(async () => onDone(await api('/sales-docs/invoice-file', { body: { doc_ids: docs.map((d) => d.id), url: file!.url, name: file!.name, ...(xml ? {} : f) } })))}>Allega</Button></>}>
      <div className="space-y-4">
        <FilePick value={file} onChange={setFile} accept=".xml,.pdf,.p7m" label="Scegli il file (XML, PDF o p7m)" />
        {file && !xml && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Numero della fattura"><Input value={f.invoice_ref} onChange={(e) => setF({ ...f, invoice_ref: e.target.value })} /></Field>
            <Field label="Data"><Input type="date" value={f.invoice_date} onChange={(e) => setF({ ...f, invoice_date: e.target.value })} /></Field>
          </div>
        )}
        <InfoBox>{xml ? 'Dal file XML si leggono numero, data, cliente e totale.' : 'Con il PDF scrivi numero e data: con l\'XML si leggono da soli.'} Lo stesso file compare anche nel fascicolo della spedizione, se c'è.</InfoBox>
        <ErrorBox>{error}</ErrorBox>
      </div>
    </Modal>
  );
}
