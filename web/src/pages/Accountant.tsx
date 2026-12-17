// Per il commercialista (docs/analisi/modifiche-commercialista.md §4.1): fatture emesse e ricevute, DDT, documenti mancanti, zip del periodo
import { useState, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Briefcase, Download, AlertTriangle, CheckCircle2, FileText } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api, apiDownload } from '../lib/api';
import { n, eur, date, dateTime, today } from '../lib/format';
import { useFetch, PageHeader, Card, Field, Input, Select, Button, ErrorBox, InfoBox, useAction, useToast, Th, Td, Loading, Empty, Badge, Tabs, Stat, cx } from '../components/ui';

const Page = ({ children }: { children: ReactNode }) => <div className="mx-auto max-w-[1240px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">{children}</div>;
const firstOfMonth = (d: string, back = 0) => { const x = new Date(`${d.slice(0, 7)}-01T12:00:00`); x.setMonth(x.getMonth() - back); return x.toISOString().slice(0, 10); };
const lastOfMonth = (from: string) => { const x = new Date(`${from}T12:00:00`); x.setMonth(x.getMonth() + 1); x.setDate(0); return x.toISOString().slice(0, 10); };

export default function Accountant() {
  const { can, meta, user } = useAuth();
  const toast = useToast();
  const prev = firstOfMonth(today(), 1);
  const [p, setP] = useState({ from: prev, to: lastOfMonth(prev), site: '' });
  const data = useFetch<any>('/accountant', p);
  const [tab, setTab] = useState<'emesse' | 'ricevute' | 'ddt' | 'mancanti'>('emesse');
  const a = useAction();
  const d = data.data;
  const canRegister = can('commercialista_registra') || can('spese_documenti');
  const quick = (back: number) => { const f = firstOfMonth(today(), back); setP({ ...p, from: f, to: lastOfMonth(f) }); };
  const zip = () => a.run(async () => { await apiDownload('/accountant/zip', p, `documenti_${p.from}_${p.to}.zip`); toast('Zip scaricato: il download resta registrato'); data.reload(); });
  return (
    <Page>
      <PageHeader icon={<Briefcase size={21} />} title="Per il commercialista"
        sub="Fatture emesse e ricevute, DDT e documenti mancanti del periodo. Lo zip ha i file originali in cartelle e l'elenco in Excel e CSV."
        help={<ul>
          <li>Il gestionale <b>registra e archivia</b>: le fatture si emettono e si inviano dal programma di fatturazione.</li>
          <li>Ogni download dello zip si registra: chi, quando e quale periodo.</li>
          <li>Il commercialista può solo vedere, scaricare e segnare una fattura ricevuta come «registrata».</li>
        </ul>}
        actions={<Button variant="primary" icon={<Download size={16} />} loading={a.busy} onClick={zip}>Scarica lo zip</Button>} />
      <Card pad={false}>
        <div className="flex flex-wrap items-end gap-3 p-4 sm:px-6">
          <Field label="Dal"><Input type="date" value={p.from} onChange={(e) => setP({ ...p, from: e.target.value })} /></Field>
          <Field label="Al"><Input type="date" value={p.to} onChange={(e) => setP({ ...p, to: e.target.value })} /></Field>
          <Field label="Sede"><Select value={p.site} onChange={(e) => setP({ ...p, site: e.target.value })}><option value="">Tutte</option>{meta?.sites.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}</Select></Field>
          <div className="flex gap-2 pb-0.5">
            <Button size="sm" variant="ghost" onClick={() => quick(0)}>Questo mese</Button>
            <Button size="sm" variant="ghost" onClick={() => quick(1)}>Mese scorso</Button>
          </div>
        </div>
      </Card>
      <ErrorBox>{a.error ?? data.error}</ErrorBox>
      {!d ? <Loading /> : (
        <>
          <div className="my-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Fatture emesse" value={n(d.issued.length)} sub={d.issued.filter((x: any) => !x.file).length ? `${d.issued.filter((x: any) => !x.file).length} senza file` : 'tutte con il file'} />
            <Stat label="DDT da fatturare" value={n(d.to_invoice.length)} />
            <Stat label="Fatture ricevute" value={n(d.received.length)} sub={`${d.received.filter((x: any) => x.accounting_status !== 'registrata').length} da registrare`} />
            <Stat label="Documenti mancanti" value={n(d.missing.length)} tone={d.missing.length ? 'rust' : 'leaf'} />
          </div>
          {user?.is_admin ? <RegimeEditor value={d.regime} onSaved={data.reload} /> : (
            <InfoBox>Regime: {d.regime.accounting === 'ordinaria' ? 'contabilità ordinaria' : d.regime.accounting === 'semplificata' ? 'contabilità semplificata' : 'non indicato'}{d.regime.vat ? ` · IVA: ${d.regime.vat}` : ''}.</InfoBox>
          )}
          <Card pad={false} className="mt-4">
            <div className="border-b border-line px-4 pt-3 sm:px-6">
              <Tabs value={tab} onChange={setTab} tabs={[
                { id: 'emesse', label: 'Emesse', count: d.issued.length + d.to_invoice.length },
                { id: 'ricevute', label: 'Ricevute', count: d.received.length },
                { id: 'ddt', label: 'DDT', count: d.ddts.length },
                { id: 'mancanti', label: 'Mancanti', count: d.missing.length },
              ]} />
            </div>
            <div className="p-4 sm:px-6">
              {tab === 'emesse' && (
                <div className="space-y-5">
                  {!d.issued.length ? <Empty>Nessuna fattura emessa nel periodo.</Empty> : (
                    <div className="overflow-x-auto"><table className="w-full text-[13.5px]"><thead><tr><Th>Fattura</Th><Th>Data</Th><Th>Cliente</Th><Th>Da</Th><Th className="text-right">Totale</Th><Th>File</Th></tr></thead>
                      <tbody>{d.issued.map((x: any) => (
                        <tr key={`${x.kind}${x.id}`}>
                          <Td className="font-semibold">{x.number ?? '–'}</Td><Td>{date(x.date)}</Td><Td>{x.customer}</Td><Td className="text-ink-2">{x.doc}</Td>
                          <Td className="num text-right">{x.invoice_total != null ? eur(x.invoice_total) : '–'}</Td>
                          <Td>{x.files.length ? x.files.map((f: any) => <a key={f.id} href={f.url} target="_blank" rel="noreferrer" className="mr-2 font-semibold text-leaf-2 hover:underline">{f.url.split('.').pop()?.toUpperCase()}</a>) : <Badge tone="preavviso">manca</Badge>}
                            {x.invoice_check && <div className="mt-1 text-[12px] text-amber">{JSON.parse(x.invoice_check).join(' · ')}</div>}</Td>
                        </tr>
                      ))}</tbody></table></div>
                  )}
                  {d.to_invoice.length > 0 && (
                    <div>
                      <div className="mb-2 text-[13px] font-semibold">DDT del periodo ancora da fatturare</div>
                      <div className="flex flex-wrap gap-2">{d.to_invoice.map((x: any) => <Badge key={x.id}>DDT {x.number} · {date(x.date)} · {x.customer}</Badge>)}</div>
                    </div>
                  )}
                </div>
              )}
              {tab === 'ricevute' && (!d.received.length ? <Empty>Nessuna fattura ricevuta nel periodo.</Empty> : (
                <div className="overflow-x-auto"><table className="w-full text-[13.5px]"><thead><tr><Th>Fornitore</Th><Th>Documento</Th><Th>Data</Th><Th>Categoria</Th><Th className="text-right">Totale</Th><Th>File</Th><Th>Contabilità</Th></tr></thead>
                  <tbody>{d.received.map((x: any) => (
                    <tr key={x.id}>
                      <Td className="font-semibold">{x.supplier}{x.supplier_vat && <div className="text-[12px] font-normal text-ink-3">P. IVA {x.supplier_vat}</div>}</Td>
                      <Td>{x.number}</Td><Td>{date(x.date)}</Td><Td>{x.category ?? '–'}</Td><Td className="num text-right">{eur(x.total)}</Td>
                      <Td>{x.xml_url && <a href={x.xml_url} target="_blank" rel="noreferrer" className="mr-2 font-semibold text-leaf-2 hover:underline">XML</a>}{x.pdf_url && <a href={x.pdf_url} target="_blank" rel="noreferrer" className="font-semibold text-leaf-2 hover:underline">PDF</a>}{!x.xml_url && !x.pdf_url && <Badge tone="preavviso">manca</Badge>}</Td>
                      <Td>
                        {canRegister ? (
                          <button type="button" aria-pressed={x.accounting_status === 'registrata'} onClick={() => a.run(async () => { await api(`/accountant/expenses/${x.id}/registered`, { body: { registered: x.accounting_status !== 'registrata' } }); data.reload(); })}
                            className={cx('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-semibold', x.accounting_status === 'registrata' ? 'bg-leaf-soft text-leaf-2' : 'bg-paper text-ink-2 hover:bg-line')}>
                            {x.accounting_status === 'registrata' ? <><CheckCircle2 size={13} /> Registrata</> : 'Segna registrata'}
                          </button>
                        ) : x.accounting_status === 'registrata' ? 'Registrata' : 'Da registrare'}
                      </Td>
                    </tr>
                  ))}</tbody></table></div>
              ))}
              {tab === 'ddt' && (!d.ddts.length ? <Empty>Nessun DDT nel periodo.</Empty> : (
                <div className="overflow-x-auto"><table className="w-full text-[13.5px]"><thead><tr><Th>DDT</Th><Th>Data</Th><Th>Verso</Th><Th>Controparte</Th><Th>Stato</Th><Th>PDF</Th></tr></thead>
                  <tbody>{d.ddts.map((x: any) => (
                    <tr key={x.id}><Td className="font-semibold">{x.number}</Td><Td>{date(x.date)}</Td><Td>{x.direction === 'uscita' ? 'in uscita' : 'in ingresso'}</Td><Td>{x.party ?? x.site_code}</Td><Td>{x.status}</Td>
                      <Td>{x.files.length ? x.files.map((f: any) => <a key={f.id} href={f.url} target="_blank" rel="noreferrer" className="mr-2 font-semibold text-leaf-2 hover:underline"><FileText size={14} className="inline" /> {f.name}</a>) : '–'}</Td></tr>
                  ))}</tbody></table></div>
              ))}
              {tab === 'mancanti' && (!d.missing.length ? <Empty>Niente di mancante nel periodo.</Empty> : (
                <ul className="space-y-2">{d.missing.map((m: any, i: number) => (
                  <li key={i} className="flex items-start gap-2 text-[13.5px]"><AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber" />{m.link ? <Link className="hover:underline" to={m.link}>{m.text}</Link> : m.text}</li>
                ))}</ul>
              ))}
            </div>
          </Card>
          {d.downloads.length > 0 && (
            <Card title="Ultimi download" className="mt-4">
              <ul className="space-y-1 text-[13px]">{d.downloads.map((x: any) => <li key={x.id}>{dateTime(x.at)} · {x.user_name ?? '–'} · {date(x.period_from)}–{date(x.period_to)}{x.site_code ? ` · ${x.site_code}` : ''} · {x.files} file</li>)}</ul>
            </Card>
          )}
        </>
      )}
    </Page>
  );
}

/** §5: regime contabile e IVA, solo informativi. Il regime IVA agricolo si chiede al commercialista */
function RegimeEditor({ value, onSaved }: { value: { accounting: string | null; vat: string | null }; onSaved: () => void }) {
  const [f, setF] = useState({ accounting: value.accounting ?? '', vat: value.vat ?? '' });
  const a = useAction();
  const toast = useToast();
  return (
    <Card pad>
      <div className="flex flex-wrap items-start gap-3">
        <Field label="Regime contabile"><Select value={f.accounting} onChange={(e) => setF({ ...f, accounting: e.target.value })}><option value="">Non indicato</option><option value="semplificata">Contabilità semplificata</option><option value="ordinaria">Contabilità ordinaria</option></Select></Field>
        <Field label="Regime IVA" hint="Da chiedere al commercialista (es. regime speciale agricolo)" className="min-w-[240px] flex-1"><Input value={f.vat} onChange={(e) => setF({ ...f, vat: e.target.value })} /></Field>
        <Button className="mt-6" loading={a.busy} onClick={() => a.run(async () => { await api('/accountant/regime', { method: 'PUT', body: f }); toast('Salvato'); onSaved(); })}>Salva</Button>
      </div>
      <p className="mt-2 text-[12px] text-ink-3">Solo informativo: si vede qui e nell'export. Il gestionale non tiene la contabilità.</p>
      <ErrorBox>{a.error}</ErrorBox>
    </Card>
  );
}
