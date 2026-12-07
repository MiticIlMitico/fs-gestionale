import { useState } from 'react';
import { Plus, Trash2, Ban, Receipt } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { useArticles } from '../lib/cache';
import { api } from '../lib/api';
import { n, date, today } from '../lib/format';
import { PageHeader, Card, Field, Input, Select, Button, ErrorBox, useAction, useToast, LotCode, Th, Td, Loading, Empty, useFetch, Badge, Modal, Textarea, cx, InfoBox } from '../components/ui';

interface Line { article_code: string; qty: string; lots: any[] | null; alloc: Record<string, string> }

function LineEditor({ line, onChange, onRemove, customer }: { line: Line; onChange: (l: Line) => void; onRemove: () => void; customer: string }) {
  const articles = useArticles();
  const load = async (code: string) => {
    onChange({ ...line, article_code: code, lots: null, alloc: {} });
    if (code) onChange({ ...line, article_code: code, lots: await api('/sales/available', { query: { article: code } }), alloc: {} });
  };
  const assigned = Object.values(line.alloc).reduce((s, v) => s + Number(v || 0), 0);
  const ok = Number(line.qty || 0) > 0 && assigned === Number(line.qty);
  return (
    <div className="rounded-[20px] bg-white shadow-[var(--shadow-card)] p-3">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Codice articolo" className="min-w-[260px] flex-1">
          <Select value={line.article_code} onChange={(e) => load(e.target.value)}>
            <option value="">Scegli…</option>
            {articles?.filter((a) => a.stock > 0).map((a) => <option key={a.code} value={a.code}>{a.code} · disp. {n(a.stock - a.reserved)}</option>)}
          </Select>
        </Field>
        <Field label="Quantità" className="w-28"><Input type="number" min={1} value={line.qty} onChange={(e) => onChange({ ...line, qty: e.target.value })} /></Field>
        <span className={cx('pb-2 text-[13px] num', ok ? 'text-leaf' : 'text-ink-3')}>assegnati {n(assigned)} / {n(Number(line.qty || 0))}</span>
        <Button variant="ghost" size="sm" className="mb-1 ml-auto" onClick={onRemove} aria-label="Togli riga"><Trash2 size={15} /></Button>
      </div>
      {line.lots && (
        <table className="mt-3 w-full text-[13px]">
          <thead><tr><Th>Lotto</Th><Th>Posizione</Th><Th className="text-right">Giacenza qui</Th><Th className="text-right">Disponibile lotto</Th><Th>Prenotazioni</Th><Th className="w-28">Da scalare</Th></tr></thead>
          <tbody>
            {line.lots.flatMap((l) =>
              l.positions.map((p: any) => {
                const k = `${l.id}:${p.location_id}`;
                const mine = l.reservations.filter((r: any) => customer && r.customer.toLowerCase() === customer.toLowerCase());
                return (
                  <tr key={k} className={cx(l.blocked && 'text-ink-3')}>
                    <Td><LotCode code={l.code} size="sm" />{l.blocked && <Badge tone="bloccato" className="ml-2">bloccato</Badge>}</Td>
                    <Td className="font-mono text-[12px]">{p.code}</Td>
                    <Td className="text-right num">{n(p.qty)}</Td>
                    <Td className="text-right num">{n(l.available)}</Td>
                    <Td className="text-[12px]">{l.reservations.map((r: any) => <div key={r.id} className={cx(mine.includes(r) && 'font-semibold text-sky')}>{r.customer}: {n(r.qty)}</div>)}</Td>
                    <Td><Input type="number" min={0} max={p.qty} disabled={l.blocked} value={line.alloc[k] ?? ''} onChange={(e) => onChange({ ...line, alloc: { ...line.alloc, [k]: e.target.value } })} aria-label={`Da scalare ${l.code}`} /></Td>
                  </tr>
                );
              }),
            )}
          </tbody>
        </table>
      )}
      {line.lots?.length === 0 && <p className="mt-2 text-[13px] text-ink-3">Nessun lotto aperto per questo articolo.</p>}
    </div>
  );
}

export default function Sales() {
  const { meta } = useAuth();
  const toast = useToast();
  const docs = useFetch<any[]>('/sales/docs');
  const [head, setHead] = useState({ doc_type: 'DDT', number: '', date: today(), customer: '' });
  const [lines, setLines] = useState<Line[]>([{ article_code: '', qty: '', lots: null, alloc: {} }]);
  const [cancel, setCancel] = useState<any>(null);
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  const cancelAct = useAction();

  const submit = () =>
    run(async () => {
      await api('/sales/docs', {
        body: {
          ...head,
          lines: lines.filter((l) => l.article_code).map((l) => ({
            article_code: l.article_code, qty: Number(l.qty),
            allocations: Object.entries(l.alloc).filter(([, v]) => Number(v) > 0).map(([k, v]) => { const [lot, loc] = k.split(':'); return { lot_id: Number(lot), location_id: Number(loc), qty: Number(v) }; }),
          })),
        },
      });
      toast(`${head.doc_type} ${head.number} emesso: magazzino scaricato`);
      setHead({ ...head, number: '' });
      setLines([{ article_code: '', qty: '', lots: null, alloc: {} }]);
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
          <li>Per ogni riga scrivi il <b>codice articolo</b> e la quantità: compaiono i lotti di quell'articolo con giacenza, disponibile e serra. Scegli da quali prendere (anche più di uno).</li>
          <li><b>Emetti</b>: il magazzino si scarica da solo e le prenotazioni di quel cliente su quei lotti si chiudono.</li>
          <li>Se annulli un documento, le piante tornano in giacenza con uno storno.</li>
        </ol>} />
      <InfoBox>Prezzi, listini e documenti fiscali appartengono al settore vendite (fuori da questa fase): qui si registra solo lo scarico del magazzino collegato al documento.</InfoBox>
      <Card title="Nuovo documento" className="mt-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Field label="Tipo"><Select value={head.doc_type} onChange={(e) => setHead({ ...head, doc_type: e.target.value })}><option>DDT</option><option>Fattura</option></Select></Field>
          <Field label="Numero"><Input value={head.number} onChange={(e) => setHead({ ...head, number: e.target.value })} /></Field>
          <Field label="Data"><Input type="date" value={head.date} onChange={(e) => setHead({ ...head, date: e.target.value })} /></Field>
          <Field label="Cliente"><Input list="cust" value={head.customer} onChange={(e) => setHead({ ...head, customer: e.target.value })} /></Field>
          <datalist id="cust">{meta?.customers.map((c) => <option key={c} value={c} />)}</datalist>
        </div>
        <div className="mt-4 space-y-3">
          {lines.map((l, i) => (
            <LineEditor key={i} line={l} customer={head.customer} onChange={(x) => setLines((ls) => ls.map((y, j) => (j === i ? x : y)))} onRemove={() => setLines(lines.filter((_, j) => j !== i))} />
          ))}
        </div>
        <div className="mt-3 flex items-center gap-2">
          <Button icon={<Plus size={15} />} onClick={() => setLines([...lines, { article_code: '', qty: '', lots: null, alloc: {} }])}>Aggiungi riga</Button>
          <Button variant="primary" className="ml-auto" size="lg" loading={busy} onClick={submit}>Emetti e scarica</Button>
        </div>
        <div className="mt-3"><ErrorBox>{error}</ErrorBox></div>
      </Card>

      <Card title="Documenti emessi" className="mt-4" pad={false}>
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
