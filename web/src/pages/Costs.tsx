import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Calculator } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api } from '../lib/api';
import { n, eur, dateTime, currentQuarter } from '../lib/format';
import { useFetch, PageHeader, Card, Field, Input, Select, Button, ErrorBox, useAction, useToast, Th, Td, Loading, Empty, LotCode, InfoBox, cx, RequiredNote } from '../components/ui';

export default function Costs() {
  const { meta, can, user, refreshMeta } = useAuth();
  const toast = useToast();
  const { data, loading, reload } = useFetch<any>('/costs/indirect');
  const [f, setF] = useState({ site_code: 'IT-001', quarter: currentQuarter(), voce: 'luce', amount: '', notes: '' });
  const [alloc, setAlloc] = useState({ site_code: 'IT-001', quarter: currentQuarter() });
  const [preview, setPreview] = useState<any[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const add = useAction();
  const run = useAction();

  const quarters = [...new Set((data?.costs ?? []).map((c: any) => c.quarter))] as string[];
  const totals = (q: string, s: string) => (data?.costs ?? []).filter((c: any) => c.quarter === q && c.site_code === s).reduce((t: number, c: any) => t + c.amount, 0);

  return (
    <div className="mx-auto max-w-[1300px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
      <PageHeader
        icon={<Calculator size={21} />}
        title="Costi"
        sub="Quanto costa produrre una pianta: serve a fare i prezzi, non a calcolare il margine esatto di ogni lotto."
        help={<ol>
          <li><b>I costi diretti si registrano da soli</b>: il prezzo d'acquisto al ricevimento e i vasi a ogni rinvaso (all'ultimo prezzo pagato).</li>
          <li><b>Ogni trimestre</b> inserisci per ogni sede le spese di <b>luce, acqua e manodopera</b> (da bollette e stipendi). Le ore non si registrano lotto per lotto.</li>
          <li>Premi <b>Ripartisci</b>: il totale della sede si divide sui lotti presenti nel trimestre. Con il criterio standard pesa <b>pezzi × giorni</b>: una pianta presente tutto il trimestre paga una quota intera, una arrivata a metà ne paga metà.</li>
          <li>Il costo per pianta di ogni lotto lo trovi nella sua scheda, sezione <b>Costi</b>. Terriccio, concimi e fitosanitari non entrano nel costo.</li>
        </ol>}
      />
      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        {can('costi_indiretti') && (
          <Card title="Inserisci costo indiretto">
            <div className="grid grid-cols-2 items-start gap-3 md:grid-cols-4 xl:grid-cols-2">
              <Field label="Sede" required><Select value={f.site_code} onChange={(e) => setF({ ...f, site_code: e.target.value })}>{meta?.sites.map((s) => <option key={s.code}>{s.code}</option>)}</Select></Field>
              <Field label="Trimestre" required hint="Es. 2026-Q4"><Input value={f.quarter} onChange={(e) => setF({ ...f, quarter: e.target.value.toUpperCase() })} /></Field>
              <Field label="Voce" required><Select value={f.voce} onChange={(e) => setF({ ...f, voce: e.target.value })}>{meta?.indirect_voci.map((v) => <option key={v}>{v}</option>)}</Select></Field>
              <Field label="Importo (€)" required><Input type="number" step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
              <Field label="Note (bollette, stipendi…)" className="col-span-2"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
              <Button variant="primary" icon={<Plus size={15} />} loading={add.busy} className="col-span-2 self-end" onClick={() => add.run(async () => { await api('/costs/indirect', { body: f }); toast('Costo inserito'); setF({ ...f, amount: '', notes: '' }); reload(); })}>Aggiungi costo</Button>
              <RequiredNote later={false} className="col-span-full" />
              <div className="col-span-full"><ErrorBox>{add.error}</ErrorBox></div>
            </div>
          </Card>
        )}
        <Card title="Costi indiretti per trimestre" pad={false} className={can('costi_indiretti') ? 'xl:col-span-2' : 'xl:col-span-3'}>
          {loading && !data ? <Loading /> : !quarters.length ? <Empty>Nessun costo inserito</Empty> : (
            <table className="w-full text-[13px]">
              <thead><tr><Th>Trimestre</Th>{meta?.sites.map((s) => <Th key={s.code} className="text-right">{s.code}</Th>)}<Th>Dettaglio</Th></tr></thead>
              <tbody>
                {quarters.map((q) => (
                  <tr key={q} className="align-top">
                    <Td className="font-mono font-semibold">{q}</Td>
                    {meta?.sites.map((s) => <Td key={s.code} className="text-right num font-medium">{eur(totals(q, s.code))}</Td>)}
                    <Td className="text-[12px] text-ink-2">{data.costs.filter((c: any) => c.quarter === q).map((c: any) => <div key={c.id}>{c.site_code} · {c.voce}: {eur(c.amount)}{c.notes && ` (${c.notes})`}</div>)}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      {can('costi_indiretti') && (
        <Card title="Ripartizione sui lotti" className="mt-4">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Sede"><Select value={alloc.site_code} onChange={(e) => { setAlloc({ ...alloc, site_code: e.target.value }); setPreview(null); }}>{meta?.sites.map((s) => <option key={s.code}>{s.code}</option>)}</Select></Field>
            <Field label="Trimestre"><Input className="w-32" value={alloc.quarter} onChange={(e) => { setAlloc({ ...alloc, quarter: e.target.value.toUpperCase() }); setPreview(null); }} /></Field>
            <Button onClick={() => run.run(async () => setPreview(await api('/costs/preview', { query: { site: alloc.site_code, quarter: alloc.quarter } })))}>Mostra anteprima</Button>
            <Button variant="primary" icon={<Calculator size={15} />} loading={run.busy} onClick={() => run.run(async () => { const r = await api('/costs/allocate', { body: alloc }); toast(`Ripartiti ${eur(r.total)} su ${r.lots} lotti`); reload(); })}>Ripartisci</Button>
            <span className="text-[12px] text-ink-3">Criterio: <b>{data?.method === 'mq' ? 'metro quadro occupato' : 'pezzi × giorni'}</b>. Se la ripartizione era già stata fatta, il ricalcolo registra solo le differenze.</span>
          </div>
          <div className="mt-2"><ErrorBox>{run.error}</ErrorBox></div>
          {preview && (
            <div className="mt-3 max-h-72 overflow-y-auto rounded-2xl border border-line scroll-thin">
              <table className="w-full text-[13px]">
                <thead><tr><Th>Lotto</Th><Th className="text-right">{data?.method === 'mq' ? 'm² × giorni' : 'Pezzi × giorni'}</Th><Th className="text-right">Quota stimata</Th></tr></thead>
                <tbody>
                  {(() => {
                    const tot = preview.reduce((s, r) => s + r.piece_days, 0);
                    const amount = totals(alloc.quarter, alloc.site_code);
                    return preview.map((r) => <tr key={r.lot_id}><Td><LotCode code={r.code} size="sm" /></Td><Td className="text-right num">{n(r.piece_days)}</Td><Td className="text-right num">{eur((amount * r.piece_days) / (tot || 1))}</Td></tr>);
                  })()}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <Card title="Ripartizioni eseguite" className="mt-4" pad={false}>
        {!data?.runs.length ? <Empty>Nessuna ripartizione</Empty> : (
          <ul className="divide-y divide-line border-t border-line">
            {data.runs.map((r: any) => {
              const k = `${r.site_code}-${r.quarter}`;
              const tot = r.lots.reduce((s: number, l: any) => s + l.amount, 0);
              return (
                <li key={k}>
                  <button className="flex w-full items-center gap-4 px-4 py-2.5 text-left text-[13px] hover:bg-paper" onClick={() => setOpen(open === k ? null : k)}>
                    <span className="font-mono font-semibold">{r.quarter}</span><span>{r.site_code}</span>
                    <span className="num">{r.lots.length} lotti · {eur(tot)}</span>
                    <span className="ml-auto text-ink-3">{dateTime(r.run_at)} · {r.method === 'pezzi_giorno' ? 'pezzi × giorni' : 'metro quadro occupato'}</span>
                  </button>
                  {open === k && (
                    <table className="w-full border-t border-line text-[13px]">
                      <thead><tr><Th>Lotto</Th><Th>Articolo</Th><Th className="text-right">{r.method === 'mq' ? 'm² × giorni' : 'Pezzi × giorni'}</Th><Th className="text-right">Quota</Th></tr></thead>
                      <tbody>{r.lots.map((l: any) => <tr key={l.lot_id}><Td><Link to={`/lotti/${l.lot_id}?tab=costi`} className="hover:underline"><LotCode code={l.code} size="sm" /></Link></Td><Td className="font-mono text-[12px]">{l.article_code}</Td><Td className="text-right num">{n(l.piece_days)}</Td><Td className="text-right num">{eur(l.amount)}</Td></tr>)}</tbody>
                    </table>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card title="Impostazioni" className="mt-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Criterio di ripartizione dei costi indiretti">
            <Select disabled={!user?.is_admin} value={data?.method ?? 'pezzi_giorno'} onChange={(e) => api('/settings', { method: 'PUT', body: { indirect_method: e.target.value } }).then(() => { setPreview(null); reload(); refreshMeta(); toast('Impostazione salvata'); })}>
              <option value="pezzi_giorno">Numero di piante × giorni di presenza</option>
              <option value="mq">Metro quadro occupato</option>
            </Select>
          </Field>
          <span className="max-w-xl pb-1 text-[12.5px] text-ink-3">{data?.method === 'mq'
            ? 'Ogni giorno la superficie di ogni serra o terrazza si divide tra i lotti presenti, in base ai loro pezzi. Servono i metri quadri di tutte le aree (Sedi e serre).'
            : 'Standard: il totale della sede si divide per numero di piante × giorni di presenza.'} Solo l'amministratore può cambiarlo.</span>
        </div>
      </Card>
    </div>
  );
}
