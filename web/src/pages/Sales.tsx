import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Plus, Trash2, Ban, Receipt, Eraser, Wand2 } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { useArticles } from '../lib/cache';
import { api } from '../lib/api';
import { n, date, today } from '../lib/format';
import { PageHeader, Card, Field, Input, Select, Button, ErrorBox, useAction, useToast, LotCode, Th, Td, Loading, Empty, useFetch, Badge, Modal, Textarea, cx, InfoBox, RequiredNote } from '../components/ui';
import { useNotifyClosed } from '../components/LotActions';
import { proposeSaleAllocation, saleLineMismatch, reservedForOthers } from '../../../server/domain/sales';
import { PartyPicker } from './Ddt';

/** touched: l'utente ha corretto a mano i valori, quindi la proposta automatica non li sovrascrive più */
interface Line { article_code: string; qty: string; lots: any[] | null; alloc: Record<string, string>; touched?: boolean }
const emptyLine = (): Line => ({ article_code: '', qty: '', lots: null, alloc: {} });
const assignedOf = (l: Line) => Object.values(l.alloc).reduce((s, v) => s + (Number(v) || 0), 0);

/** VEN-1: assegnazioni proposte (dal lotto più vecchio, saltando bloccati e prenotazioni di altri clienti) */
function proposal(line: Line, customer: string): Record<string, string> {
  if (!line.lots || !(Number(line.qty) > 0)) return {};
  const p = proposeSaleAllocation(Number(line.qty), line.lots, customer);
  return Object.fromEntries(p.allocations.map((a) => [`${a.lot_id}:${a.location_id}`, String(a.qty)]));
}
const sameAlloc = (a: Record<string, string>, b: Record<string, string>) => {
  const clean = (x: Record<string, string>) => Object.entries(x).filter(([, v]) => Number(v) > 0).map(([k, v]) => `${k}=${Number(v)}`).sort().join('|');
  return clean(a) === clean(b);
};

/** VEN-1: contatore sempre visibile «Assegnati 300 su 500 · mancano 200» */
function Counter({ qty, assigned }: { qty: number; assigned: number }) {
  const diff = qty - assigned;
  return (
    <span className={cx('num rounded-full px-2.5 py-1 text-[12.5px] font-semibold', !qty ? 'bg-paper-2 text-ink-3' : diff === 0 ? 'bg-leaf-soft text-leaf-2' : diff > 0 ? 'bg-amber-soft text-amber' : 'bg-rust-soft text-rust')} aria-live="polite">
      Assegnati {n(assigned)} su {n(qty)}
      {qty > 0 && (diff === 0 ? ' · tutto assegnato' : diff > 0 ? ` · mancano ${n(diff)}` : ` · in più ${n(-diff)}`)}
    </span>
  );
}

function LineEditor({ line, index, onChange, onRemove, customer, docDate }: { docDate: string; line: Line; index: number; onChange: (l: Line) => void; onRemove: () => void; customer: string }) {
  const articles = useArticles();
  const load = async (code: string) => {
    onChange({ ...line, article_code: code, lots: null, alloc: {}, touched: false });
    if (code) onChange({ ...line, article_code: code, lots: await api('/sales/available', { query: { article: code } }), alloc: {}, touched: false });
  };
  // Proposta automatica: quando cambiano quantità, lotti o cliente, finché l'utente non corregge a mano
  useEffect(() => {
    if (line.touched || !line.lots) return;
    const p = proposal(line, customer);
    if (!sameAlloc(p, line.alloc)) onChange({ ...line, alloc: p });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line.qty, line.lots, line.touched, customer]);

  const qty = Number(line.qty || 0);
  const assigned = assignedOf(line);
  const mismatch = qty > 0 && line.lots ? saleLineMismatch(index + 1, qty, assigned) : null;
  const shortBy = line.lots && qty > 0 ? proposeSaleAllocation(qty, line.lots, customer).missing : 0;
  const errId = `sale-line-${index}-err`;
  // Pezzi presi da lotti prenotati da altri clienti: si può, ma va segnalato
  const eatsOthers = (line.lots ?? []).filter((l) => {
    const taken = l.positions.reduce((s: number, p: any) => s + (Number(line.alloc[`${l.id}:${p.location_id}`]) || 0), 0);
    return taken > 0 && taken > l.stock - reservedForOthers(l, customer);
  });
  // Tempo di carenza ancora in corso alla data del documento: si vende lo stesso, ma va detto
  const waits = (l: any) => l.waiting && l.waiting.until >= docDate;
  const waiting = (line.lots ?? []).filter((l) => waits(l) && l.positions.some((p: any) => Number(line.alloc[`${l.id}:${p.location_id}`]) > 0));
  return (
    <div className="rounded-[20px] bg-white p-3 shadow-[var(--shadow-card)]">
      <div className="flex flex-wrap items-end gap-2">
        <Field label={`Riga ${index + 1} · codice articolo`} required className="min-w-[260px] flex-1">
          <Select value={line.article_code} onChange={(e) => load(e.target.value)}>
            <option value="">Scegli…</option>
            {articles?.filter((a) => a.stock > 0).map((a) => <option key={a.code} value={a.code}>{a.code} · disp. {n(a.stock - a.reserved)} pz</option>)}
          </Select>
        </Field>
        <Field label="Quantità (pz)" required className="w-28"><Input type="number" min={1} value={line.qty} onChange={(e) => onChange({ ...line, qty: e.target.value })} aria-describedby={mismatch ? errId : undefined} /></Field>
        <div className="flex flex-wrap items-center gap-1.5 pb-1">
          <Counter qty={qty} assigned={assigned} />
          {line.lots && line.lots.length > 0 && (
            <>
              {line.touched && qty > 0 && <Button size="sm" variant="ghost" icon={<Wand2 size={14} />} onClick={() => onChange({ ...line, touched: false })} title="Riempie di nuovo dal lotto più vecchio">Proponi di nuovo</Button>}
              <Button size="sm" variant="ghost" icon={<Eraser size={14} />} disabled={!assigned} onClick={() => onChange({ ...line, alloc: {}, touched: true })}>Svuota</Button>
            </>
          )}
        </div>
        <Button variant="ghost" size="sm" className="mb-1 ml-auto" onClick={onRemove} aria-label={`Togli la riga ${index + 1}`}><Trash2 size={15} /></Button>
      </div>
      {mismatch && <p id={errId} className="mt-2 text-[13px] font-medium text-rust" role="status">{mismatch}{shortBy > 0 && assigned < qty && !line.touched ? `. Nei lotti vendibili mancano ${n(shortBy)} pz.` : ''}</p>}
      {eatsOthers.length > 0 && (
        <p className="mt-2 text-[12.5px] text-amber">Attenzione: dal lotto {eatsOthers.map((l) => l.code.replace(/^IT-\d{3}-/, '')).join(', ')} stai prendendo piante prenotate da un altro cliente.</p>
      )}
      {waiting.map((l) => <p key={l.id} className="mt-2 text-[12.5px] text-amber" role="status">Attenzione: il lotto {l.code.replace(/^IT-\d{3}-/, '')} è in carenza fino al {date(l.waiting.until)} ({l.waiting.product}). Se emetti, resta annotato.</p>)}
      {line.lots && line.lots.length > 0 && (
        <>
          <p className="mt-3 text-[12px] text-ink-3">Proposta automatica: dal lotto più vecchio in poi, senza i lotti bloccati e senza toccare le prenotazioni di altri clienti. Puoi correggere i valori.</p>
          <div className="mt-1 overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead><tr><Th>Lotto</Th><Th>Nato il</Th><Th>Posizione</Th><Th className="text-right">Giacenza qui (pz)</Th><Th className="text-right">Disponibile nel lotto (pz)</Th><Th>Prenotazioni</Th><Th className="w-28">Da scalare</Th></tr></thead>
              <tbody>
                {line.lots.flatMap((l) =>
                  l.positions.map((p: any) => {
                    const k = `${l.id}:${p.location_id}`;
                    const mine = l.reservations.filter((r: any) => customer && r.customer.trim().toLowerCase() === customer.trim().toLowerCase());
                    return (
                      <tr key={k} className={cx(l.blocked && 'text-ink-3', Number(line.alloc[k]) > 0 && 'bg-lime-soft/50')}>
                        <Td><LotCode code={l.code} size="sm" />{l.blocked && <Badge tone="bloccato" className="ml-2">bloccato</Badge>}{waits(l) && <Badge tone="attiva" className="ml-2">carenza fino al {date(l.waiting.until)}</Badge>}</Td>
                        <Td className="num whitespace-nowrap">{date(l.birth_date)}</Td>
                        <Td className="font-mono text-[12px]">{p.code}</Td>
                        <Td className="text-right num">{n(p.qty)}</Td>
                        <Td className="text-right num">{n(l.available)}</Td>
                        <Td className="text-[12px]">{l.reservations.map((r: any) => <div key={r.id} className={cx(mine.includes(r) && 'font-semibold text-sky')}>{r.customer}: {n(r.qty)}</div>)}</Td>
                        <Td><Input type="number" min={0} max={p.qty} disabled={l.blocked} value={line.alloc[k] ?? ''} onChange={(e) => onChange({ ...line, alloc: { ...line.alloc, [k]: e.target.value }, touched: true })} aria-label={`Da scalare dal lotto ${l.code} in ${p.code}`} /></Td>
                      </tr>
                    );
                  }),
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
      {line.lots?.length === 0 && <p className="mt-2 text-[13px] text-ink-3">Nessun lotto aperto per questo articolo.</p>}
    </div>
  );
}

export default function Sales() {
  const { meta } = useAuth();
  const toast = useToast();
  const docs = useFetch<any[]>('/sales/docs');
  const [head, setHead] = useState({ doc_type: 'DDT', number: '', date: today(), customer: '', party_id: null as number | null });
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [cancel, setCancel] = useState<any>(null);
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  const cancelAct = useAction();
  const notifyClosed = useNotifyClosed();
  // Registro DDT §2.3: fattura differita da uno o più DDT di vendita, con lotti e posizioni già scelti
  const [params, setParams] = useSearchParams();
  const [fromDdt, setFromDdt] = useState<{ ids: number[]; labels: string[] } | null>(null);
  const [prefillError, setPrefillError] = useState<string | null>(null);
  useEffect(() => {
    const ids = params.get('ddt');
    if (!ids) return;
    api<any>('/ddt/sale-prefill', { query: { ids } })
      .then(async (p) => {
        const ls: Line[] = await Promise.all(p.lines.map(async (l: any) => ({
          article_code: l.article_code, qty: String(l.qty), touched: true,
          lots: await api('/sales/available', { query: { article: l.article_code } }),
          alloc: Object.fromEntries(l.allocations.filter((a: any) => a.location_id).map((a: any) => [`${a.lot_id}:${a.location_id}`, String(a.qty)])),
        })));
        setHead((h) => ({ ...h, doc_type: 'Fattura', customer: p.customer ?? '', party_id: p.party_id ?? null, date: p.date }));
        setLines(ls.length ? ls : [emptyLine()]);
        setFromDdt({ ids: p.ddt_ids, labels: p.labels });
      })
      .catch((e) => setPrefillError(e.message));
  }, [params]);
  // VEN-2: lo stesso controllo del server, prima dell'invio
  const problems = lines.map((l, i) => (l.article_code && Number(l.qty) > 0 && l.lots ? saleLineMismatch(i + 1, Number(l.qty), assignedOf(l)) : null)).filter(Boolean) as string[];

  const submit = () =>
    run(async () => {
      const r = await api('/sales/docs', {
        body: {
          ...head,
          ddt_ids: fromDdt?.ids,
          lines: lines.filter((l) => l.article_code).map((l) => ({
            article_code: l.article_code, qty: Number(l.qty),
            allocations: Object.entries(l.alloc).filter(([, v]) => Number(v) > 0).map(([k, v]) => { const [lot, loc] = k.split(':'); return { lot_id: Number(lot), location_id: Number(loc), qty: Number(v) }; }),
          })),
        },
      });
      notifyClosed(r?.closed_lots, `${head.doc_type} ${head.number} emesso: magazzino scaricato`);
      setHead({ ...head, number: '' });
      setLines([emptyLine()]);
      if (fromDdt) { setFromDdt(null); setParams({}); toast(`${fromDdt.labels.join(', ')}: fatturat${fromDdt.ids.length === 1 ? 'o' : 'i'}`); }
      docs.reload();
    });

  return (
    <div className="mx-auto max-w-[1200px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
      <PageHeader
        icon={<Receipt size={21} />}
        title="Vendite"
        sub="Scarica dal magazzino le piante vendute con DDT o fattura, senza doppi inserimenti."
        help={<ol>
          <li>Indica tipo e numero del documento, data e cliente.</li>
          <li>Per ogni riga scegli il <b>codice articolo</b> e scrivi la quantità: il programma <b>propone</b> da quali lotti scalare, dal più vecchio in poi, saltando i lotti bloccati e le piante prenotate da altri clienti. Puoi correggere i valori o usare <b>Svuota</b>.</li>
          <li>Il contatore dice quanti pezzi hai assegnato e quanti ne mancano: si emette solo quando ogni riga torna.</li>
          <li><b>Emetti</b>: il magazzino si scarica da solo e le prenotazioni di quel cliente su quei lotti si chiudono.</li>
          <li>Se annulli un documento, le piante tornano in giacenza con uno storno.</li>
        </ol>} />
      <InfoBox>Prezzi, listini e documenti fiscali appartengono al settore vendite (fuori da questa fase): qui si registra solo lo scarico del magazzino collegato al documento.</InfoBox>
      {prefillError && <div className="mt-4"><ErrorBox>{prefillError}</ErrorBox></div>}
      {fromDdt && <div className="mt-4"><InfoBox tone="leaf">Fattura differita di <b>{fromDdt.labels.join(', ')}</b>: righe, lotti e posizioni vengono dal DDT. All'emissione il magazzino si scarica e il DDT passa a «Fatturato». <button className="font-semibold underline" onClick={() => { setFromDdt(null); setParams({}); setLines([emptyLine()]); }}>Togli</button></InfoBox></div>}
      <Card title="Nuovo documento" className="mt-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Field label="Tipo" required><Select value={head.doc_type} onChange={(e) => setHead({ ...head, doc_type: e.target.value })}><option>DDT</option><option>Fattura</option></Select></Field>
          <Field label="Numero" required><Input value={head.number} onChange={(e) => setHead({ ...head, number: e.target.value })} /></Field>
          <Field label="Data" required><Input type="date" value={head.date} onChange={(e) => setHead({ ...head, date: e.target.value })} /></Field>
          <Field label="Cliente" required className="col-span-2 md:col-span-1"><PartyPicker role="customer" value={{ id: head.party_id, name: head.customer }} onChange={(p) => setHead({ ...head, customer: p.name, party_id: p.id })} placeholder="Cerca il cliente o scrivi un nome nuovo" /></Field>
        </div>
        <div className="mt-4 space-y-3">
          {lines.map((l, i) => (
            <LineEditor key={i} index={i} line={l} docDate={head.date} customer={head.customer} onChange={(x) => setLines((ls) => ls.map((y, j) => (j === i ? x : y)))} onRemove={() => setLines(lines.filter((_, j) => j !== i))} />
          ))}
        </div>
        <div className="mt-3 flex items-center gap-2">
          <Button icon={<Plus size={15} />} onClick={() => setLines([...lines, emptyLine()])}>Aggiungi riga</Button>
          {problems.length > 0 && <span className="ml-auto text-[12.5px] text-rust">Sistema {problems.length === 1 ? 'la riga segnata' : 'le righe segnate'} prima di emettere</span>}
          <Button variant="primary" className={problems.length ? '' : 'ml-auto'} size="lg" loading={busy} disabled={problems.length > 0} onClick={submit}>Emetti e scarica</Button>
        </div>
        <RequiredNote later={false} className="mt-3" />
        <div className="mt-3"><ErrorBox>{error}</ErrorBox></div>
      </Card>

      <Card title="Documenti emessi" className="mt-4" pad={false} actions={<Link to="/documenti-vendita" className="text-[13px] font-semibold text-leaf hover:underline">Tutti i documenti →</Link>}>
        {docs.loading && !docs.data ? <Loading /> : !docs.data?.length ? <Empty>Nessun documento</Empty> : (
          <table className="w-full text-[13px]">
            <thead><tr><Th>Data</Th><Th>Documento</Th><Th>Cliente</Th><Th>Righe e lotti</Th><Th>Stato</Th><Th /></tr></thead>
            <tbody>
              {docs.data.map((d) => (
                <tr key={d.id} className={cx(d.status === 'annullato' && 'text-ink-3')}>
                  <Td className="num whitespace-nowrap">{date(d.date)}</Td>
                  <Td className="whitespace-nowrap font-medium">{d.number.toUpperCase().startsWith(d.doc_type.toUpperCase()) ? d.number : `${d.doc_type} ${d.number}`}</Td>
                  <Td>{d.customer}</Td>
                  <Td>
                    {d.lines.map((l: any) => (
                      <div key={l.id} className="text-[12.5px]">
                        <span className="font-mono">{l.article_code}</span> × {n(l.qty)}:{' '}
                        {l.allocations.map((a: any) => <span key={a.id} className="mr-3 inline-block whitespace-nowrap"><LotCode code={a.lot_code} size="sm" /> <span className="num text-ink-2">{n(a.qty)} pz</span></span>)}
                      </div>
                    ))}
                  </Td>
                  <Td><Badge tone={d.status}>{d.status}</Badge></Td>
                  <Td className="text-right">{d.status === 'emesso' && <Button size="sm" variant="ghost" icon={<Ban size={13} />} onClick={() => { setCancel(d); setReason(''); }}>Annulla</Button>}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {cancel && (
        <Modal
          title={`Annulla ${cancel.doc_type} ${cancel.number}`}
          onClose={() => setCancel(null)}
          footer={<><Button variant="ghost" onClick={() => setCancel(null)}>Chiudi</Button><Button variant="danger" loading={cancelAct.busy} onClick={() => cancelAct.run(async () => { await api(`/sales/docs/${cancel.id}/cancel`, { body: { reason } }); toast('Documento annullato: scarichi stornati'); setCancel(null); docs.reload(); })}>Annulla documento</Button></>}
        >
          <div className="space-y-3">
            <p className="text-sm text-ink-2">Il magazzino registra lo storno degli scarichi; le prenotazioni chiuse da questa vendita tornano attive.</p>
            <Field label="Motivo"><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            <ErrorBox>{cancelAct.error}</ErrorBox>
          </div>
        </Modal>
      )}
    </div>
  );
}
