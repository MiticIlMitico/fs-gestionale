// Parco macchine: spese (documenti, import XML, assegnazione delle righe ai mezzi) e costi (mese per mese, per mezzo, chiusura trimestrale)
import { useEffect, useRef, useState, Fragment } from 'react';
import { Link } from 'react-router-dom';
import { Receipt, Upload, Plus, BarChart3, Download, CheckCircle2, AlertTriangle, Lock, Unlock } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api, apiDownload, readDataUrl } from '../lib/api';
import { n, eur, date, today, monthLabel } from '../lib/format';
import {
  useFetch, PageHeader, Card, Field, Input, Select, Textarea, Button, ErrorBox, InfoBox, useAction, useToast, Th, Td, Loading, Empty, Modal, Badge, Tabs, Stat, Checkbox, cx,
} from '../components/ui';
import { FilePick, Uploaded } from '../components/files';
import { FleetNav, useFleetMeta, vLabel, FleetMeta } from './Fleet';

const Page = ({ children }: { children: React.ReactNode }) => <div className="mx-auto max-w-[1240px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">{children}</div>;
const lateMsg = (late: string[]) => `Attenzione: competenza in un trimestre già confermato (${late.join(', ')}). Il totale confermato non cambia: decide l'amministratore in Costi → Chiusura trimestrale (PM-R26).`;

// ====================================================================== Spese (§7)

/** Spese dei mezzi; con `general` è l'archivio unico delle fatture ricevute (Commercialista §4.2), con le categorie generali */
export function FleetExpenses({ general = false }: { general?: boolean }) {
  const { can } = useAuth();
  const toast = useToast();
  const fm = useFleetMeta();
  const y = today().slice(0, 4);
  const [flt, setFlt] = useState({ from: `${y}-01-01`, to: '', state: '', q: '', category_id: '', accounting: '' });
  const [importCat, setImportCat] = useState('');
  const list = useFetch<any[]>('/fleet/expenses', flt);
  const [open, setOpen] = useState<number | null>(null);
  const [manual, setManual] = useState(false);
  const [free, setFree] = useState(false);
  const [results, setResults] = useState<any[] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const imp = useAction();
  const importFiles = (files: FileList | null) => imp.run(async () => {
    if (!files?.length) return;
    const payload = await Promise.all([...files].map(async (f) => ({ name: f.name, data_url: await readDataUrl(f) })));
    const r = await api<any[]>('/fleet/expenses/import', { body: { files: payload, category_id: importCat || null } });
    setResults(r);
    list.reload();
    if (fileRef.current) fileRef.current.value = '';
  });
  const todo = (list.data ?? []).filter((d) => !d.balanced).length;
  return (
    <Page>
      <PageHeader icon={<Receipt size={21} />} title={general ? 'Fatture ricevute' : 'Spese dei mezzi'}
        sub={general ? 'Tutte le fatture dei fornitori in un archivio solo: XML o PDF, con la categoria. Quelle dei mezzi si assegnano anche ai mezzi; il commercialista le scarica dalla sua pagina.' : 'Fatture, ricevute e avvisi. Ogni riga va a un mezzo, si divide su più mezzi o si segna «non parco macchine»: il documento è quadrato quando la somma torna.'}
        actions={can('spese_documenti') && <>
          {general && <Select aria-label="Categoria delle fatture da importare" value={importCat} onChange={(e) => setImportCat(e.target.value)} className="w-56"><option value="">Categoria: mezzi / da decidere</option>{fm.data?.general_categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}
          {can('spese_senza_documento') && <Button onClick={() => setFree(true)}>Spesa senza documento</Button>}
          <Button icon={<Plus size={16} />} onClick={() => setManual(true)}>Documento a mano</Button>
          <input ref={fileRef} type="file" multiple accept=".xml,.p7m,.zip" className="sr-only" onChange={(e) => importFiles(e.target.files)} />
          <Button variant="primary" icon={<Upload size={16} />} loading={imp.busy} onClick={() => fileRef.current?.click()}>Importa fatture XML</Button>
        </>}
        help={<ul>
          <li><b>Importa fatture XML</b>: scegli uno o più file della fattura elettronica (.xml, .xml.p7m o uno .zip). Lo stesso documento non entra due volte (PM-R16).</li>
          <li>Se il testo di una riga contiene la targa di un mezzo, il software lo propone: controlla e conferma (PM-R18).</li>
          <li>«Da completare» mostra i documenti con righe ancora da assegnare.</li>
        </ul>} />
      {!general && <FleetNav />}
      <ErrorBox>{imp.error}</ErrorBox>
      <Card pad={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-line p-4 sm:px-6">
          <Field label="Cerca" className="min-w-[180px] flex-1"><Input value={flt.q} onChange={(e) => setFlt({ ...flt, q: e.target.value })} placeholder="Fornitore, numero, testo della riga" /></Field>
          <Field label="Dal"><Input type="date" value={flt.from} onChange={(e) => setFlt({ ...flt, from: e.target.value })} /></Field>
          <Field label="Al"><Input type="date" value={flt.to} onChange={(e) => setFlt({ ...flt, to: e.target.value })} /></Field>
          <Field label="Stato"><Select value={flt.state} onChange={(e) => setFlt({ ...flt, state: e.target.value })}><option value="">Tutti</option><option value="da_completare">Da completare{todo ? ` (${todo})` : ''}</option><option value="quadrati">Quadrati</option></Select></Field>
          {general && <Field label="Categoria"><Select value={flt.category_id} onChange={(e) => setFlt({ ...flt, category_id: e.target.value })}><option value="">Tutte</option>{fm.data?.general_categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>}
          {general && <Field label="Contabilità"><Select value={flt.accounting} onChange={(e) => setFlt({ ...flt, accounting: e.target.value })}><option value="">Tutte</option><option value="da_registrare">Da registrare</option><option value="registrata">Registrate</option></Select></Field>}
        </div>
        {list.loading && !list.data ? <Loading /> : list.error ? <div className="p-6"><ErrorBox>{list.error}</ErrorBox></div> : !list.data?.length ? <Empty icon={<Receipt size={22} />}>Nessun documento.</Empty> : (
          <div className="overflow-x-auto"><table className="w-full text-[13.5px]">
            <thead><tr><Th>Data</Th><Th>Fornitore</Th><Th>Documento</Th><Th className="text-right">Imponibile</Th><Th className="text-right">Totale</Th><Th>Righe</Th><Th>Stato</Th>{general && <Th>Categoria</Th>}</tr></thead>
            <tbody>{list.data.map((d) => (
              <tr key={d.id} className="cursor-pointer hover:bg-paper/60" onClick={() => setOpen(d.id)}>
                <Td>{date(d.date)}</Td>
                <Td><b>{d.supplier_name}</b>{d.supplier_vat && <div className="text-[12px] text-ink-3">P. IVA {d.supplier_vat}</div>}</Td>
                <Td>{fm.data?.doc_types[d.doc_type]} n. {d.number}{d.source === 'xml' && <Badge className="ml-2" tone="programmato">XML</Badge>}</Td>
                <Td className="num text-right">{eur(d.doc_type === 'nota_credito' ? -d.taxable : d.taxable)}</Td>
                <Td className="num text-right">{eur(d.doc_type === 'nota_credito' ? -d.total : d.total)}</Td>
                <Td>{n(d.lines)}{d.proposed > 0 && <span className="text-[12px] text-ink-3"> · {d.proposed} proposte</span>}</Td>
                <Td>{d.balanced ? <Badge tone="completo">quadrato</Badge> : <Badge tone="preavviso">{d.to_assign} da assegnare</Badge>}</Td>
                {general && <Td>{d.category_name ?? <span className="text-ink-3">–</span>}{d.accounting_status === 'registrata' && <div className="text-[12px] text-leaf-2">registrata</div>}</Td>}
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {results && (
        <Modal title="Risultato dell'import" onClose={() => setResults(null)} footer={<Button variant="primary" onClick={() => setResults(null)}>Chiudi</Button>}>
          <div className="space-y-2">{results.map((r, i) => (
            <div key={i} className={cx('flex gap-3 rounded-2xl p-3 text-[13.5px]', r.ok ? 'bg-leaf-soft/60' : 'bg-rust-soft/70')}>
              {r.ok ? <CheckCircle2 size={18} className="shrink-0 text-leaf" /> : <AlertTriangle size={18} className="shrink-0 text-rust" />}
              <div className="min-w-0"><div className="truncate font-semibold">{r.ok ? r.label : r.file}</div><div className="text-ink-2">{r.ok ? `${r.lines} righe${r.proposed ? `, ${r.proposed} con il mezzo proposto dalla targa` : ''}` : r.error}</div>
                {r.ok && <button className="mt-1 text-[12.5px] font-semibold text-leaf-2 hover:underline" onClick={() => { setResults(null); setOpen(r.doc_id); }}>Assegna le righe</button>}</div>
            </div>
          ))}</div>
        </Modal>
      )}
      {open != null && fm.data && <ExpenseDoc id={open} meta={fm.data} onClose={() => setOpen(null)} onChange={list.reload} />}
      {manual && fm.data && <ManualDoc meta={fm.data} onClose={() => setManual(false)} onSaved={(id) => { setManual(false); list.reload(); setOpen(id); }} />}
      {free && fm.data && <FreeCost meta={fm.data} onClose={() => setFree(false)} onSaved={(late) => { setFree(false); toast(late?.length ? lateMsg(late) : 'Spesa registrata', late?.length ? 'err' : 'ok', late?.length ? 9000 : undefined); }} />}
    </Page>
  );
}

function useVehicles() {
  return useFetch<any[]>('/fleet/vehicles', { closed: '1' });
}

type Part = { vehicle_id: string; category_id: string; amount: string; accrual_from: string; accrual_to: string; litres: string; reading: string; job_id: string };

function ExpenseDoc({ id, meta, onClose, onChange }: { id: number; meta: FleetMeta; onClose: () => void; onChange: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const { data, reload } = useFetch<any>(`/fleet/expenses/${id}`);
  const vehicles = useVehicles();
  const [line, setLine] = useState<any>(null);
  const [parts, setParts] = useState<Part[]>([]);
  const a = useAction();
  const fuel = meta.expense_categories.find((c) => c.code === 'carburante');
  const startAssign = (l: any) => {
    setLine(l);
    setParts([{ vehicle_id: l.proposed_vehicle_id ? String(l.proposed_vehicle_id) : '', category_id: l.proposed_litres && fuel ? String(fuel.id) : '', amount: String(l.amount), accrual_from: '', accrual_to: '', litres: l.proposed_litres ? String(l.proposed_litres) : '', reading: '', job_id: '' }]);
  };
  const sum = parts.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const done = (late: string[]) => { toast(late.length ? lateMsg(late) : 'Riga assegnata', late.length ? 'err' : 'ok', late.length ? 9000 : undefined); setLine(null); reload(); onChange(); };
  const save = () => a.run(async () => {
    const r = await api<any>(`/fleet/expense-lines/${line.id}/assign`, { body: { parts: parts.map((p) => ({ vehicle_id: Number(p.vehicle_id), category_id: Number(p.category_id), amount: Number(p.amount), accrual_from: p.accrual_from || null, accrual_to: p.accrual_to || null, litres: p.litres || null, reading: p.reading || null, job_id: p.job_id ? Number(p.job_id) : null })) } });
    done(r.late);
  });
  const notFleet = (l: any, v: boolean) => a.run(async () => { await api(`/fleet/expense-lines/${l.id}/assign`, { body: { not_fleet: v } }); reload(); onChange(); });
  if (!data) return <Modal title="Documento" onClose={onClose}><Loading /></Modal>;
  return (
    <Modal title={`${data.supplier_name} · ${meta.doc_types[data.doc_type]} n. ${data.number}`} sub={`del ${date(data.date)} · imponibile ${eur(data.taxable)} · IVA ${eur(data.vat)} · totale ${eur(data.total)}${data.payment_due ? ` · pagamento entro ${date(data.payment_due)}` : ''}`} width="max-w-4xl" onClose={onClose}
      footer={<Button onClick={onClose}>Chiudi</Button>}>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px]">
        {data.balanced ? <Badge tone="completo">quadrato</Badge> : <Badge tone="preavviso">{data.to_assign} righe da assegnare</Badge>}
        <span className="text-ink-3">Assegnato {eur(data.counted)} di {eur(data.taxable)}</span>
        {data.xml_url && <a className="font-semibold text-leaf-2 hover:underline" href={data.xml_url} target="_blank" rel="noreferrer">File XML</a>}
        {data.pdf_url && <a className="font-semibold text-leaf-2 hover:underline" href={data.pdf_url} target="_blank" rel="noreferrer">PDF</a>}
        {meta.general_categories && can('spese_documenti') && (
          <Select aria-label="Categoria nell'archivio" value={data.category_id ?? ''} className="w-60" onChange={(e) => a.run(async () => { await api(`/fleet/expenses/${id}/category`, { method: 'PUT', body: { category_id: e.target.value ? Number(e.target.value) : null } }); reload(); onChange(); })}>
            <option value="">Categoria: mezzi / da decidere</option>{meta.general_categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        )}
        <span className="text-ink-3">Contabilità: {data.accounting_status === 'registrata' ? 'registrata' : 'da registrare'}</span>
        {data.doc_type === 'nota_credito' && <InfoBox>Nota di credito: le righe diventano spese negative sui mezzi.</InfoBox>}
      </div>
      <div className="overflow-x-auto rounded-2xl ring-1 ring-line"><table className="w-full text-[13.5px]">
        <thead><tr><Th>#</Th><Th>Descrizione</Th><Th className="text-right">Importo</Th><Th>Assegnazione</Th><Th /></tr></thead>
        <tbody>{data.lines.map((l: any) => (
          <tr key={l.id}>
            <Td className="num text-ink-3">{l.line_no}</Td>
            <Td className="max-w-[300px]">{l.description}{l.qty != null && <div className="text-[12px] text-ink-3">{n(l.qty)} {l.unit ?? ''}</div>}</Td>
            <Td className="num text-right font-semibold">{eur(l.amount)}</Td>
            <Td>
              {l.not_fleet ? <span className="text-ink-3">Non parco macchine</span> : l.costs.length ? l.costs.map((c: any) => <div key={c.id}><Link className="font-semibold text-leaf-2 hover:underline" to={`/parco-macchine/${c.vehicle_code}`}>{c.vehicle_code}</Link> · {c.category_name} · <span className="num">{eur(c.amount)}</span></div>)
                : l.proposed_vehicle ? <span className="text-amber">Proposto: <b>{l.proposed_vehicle.code}</b> (targa {l.proposed_vehicle.plate})</span> : <span className="text-ink-3">Da assegnare</span>}
            </Td>
            <Td className="whitespace-nowrap text-right">{can('spese_documenti') && !l.costs.length && <>
              {l.not_fleet ? <Button size="sm" variant="ghost" onClick={() => notFleet(l, false)}>Togli «non parco macchine»</Button> : <Button size="sm" variant="ghost" onClick={() => notFleet(l, true)}>Non parco macchine</Button>}
              {!l.not_fleet && <Button size="sm" variant={l.proposed_vehicle ? 'primary' : 'secondary'} onClick={() => startAssign(l)}>{l.proposed_vehicle ? 'Conferma' : 'Assegna'}</Button>}
            </>}{l.costs.length > 0 && <span className="text-[12px] text-ink-3">per cambiarla, storna dal mezzo</span>}</Td>
          </tr>
        ))}</tbody>
      </table></div>
      <ErrorBox>{!line ? a.error : null}</ErrorBox>
      {line && (
        <Modal title={`Riga ${line.line_no}: ${eur(line.amount)}`} sub={line.description} width="max-w-4xl" onClose={() => setLine(null)}
          footer={<>
            <span className={cx('mr-auto text-[13px] font-semibold', Math.abs(sum - line.amount) < 0.005 ? 'text-leaf' : 'text-rust')}>Somma delle parti {eur(sum)} di {eur(line.amount)}</span>
            <Button onClick={() => setLine(null)}>Annulla</Button>
            <Button variant="primary" loading={a.busy} disabled={Math.abs(sum - line.amount) >= 0.005} onClick={save}>Salva</Button>
          </>}>
          <div className="space-y-3">
            {parts.map((p, i) => {
              const set = (k: keyof Part, v: string) => setParts(parts.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
              return (
                <div key={i} className="grid gap-3 rounded-2xl bg-paper p-3 sm:grid-cols-4">
                  <Field label="Mezzo" required className="sm:col-span-2"><Select value={p.vehicle_id} onChange={(e) => set('vehicle_id', e.target.value)}><option value="">Scegli…</option>{(vehicles.data ?? []).map((v) => <option key={v.id} value={v.id}>{vLabel(v)}{v.plate ? ` · ${v.plate}` : ''}</option>)}</Select></Field>
                  <Field label="Categoria" required><Select value={p.category_id} onChange={(e) => set('category_id', e.target.value)}><option value="">Scegli…</option>{meta.expense_categories.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
                  <Field label="Importo (€)" required><Input type="number" step="0.01" value={p.amount} onChange={(e) => set('amount', e.target.value)} /></Field>
                  <Field label="Competenza dal" hint="Vuoto = data del documento"><Input type="date" value={p.accrual_from} onChange={(e) => set('accrual_from', e.target.value)} /></Field>
                  <Field label="Competenza al"><Input type="date" value={p.accrual_to} onChange={(e) => set('accrual_to', e.target.value)} /></Field>
                  <Field label="Litri" hint="Per i rifornimenti"><Input type="number" value={p.litres} onChange={(e) => set('litres', e.target.value)} /></Field>
                  <Field label="Lettura al rifornimento"><Input type="number" value={p.reading} onChange={(e) => set('reading', e.target.value)} /></Field>
                  {parts.length > 1 && <div className="sm:col-span-4 text-right"><Button size="sm" variant="ghost" onClick={() => setParts(parts.filter((_, j) => j !== i))}>Togli questa parte</Button></div>}
                </div>
              );
            })}
            <Button size="sm" icon={<Plus size={15} />} onClick={() => setParts([...parts, { vehicle_id: '', category_id: parts[0]?.category_id ?? '', amount: String(Math.max(0, Math.round((line.amount - sum) * 100) / 100)), accrual_from: '', accrual_to: '', litres: '', reading: '', job_id: '' }])}>Dividi su un altro mezzo</Button>
          </div>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
    </Modal>
  );
}

function ManualDoc({ meta, onClose, onSaved }: { meta: FleetMeta; onClose: () => void; onSaved: (id: number) => void }) {
  const [f, setF] = useState({ supplier_name: '', supplier_vat: '', doc_type: 'ricevuta', number: '', date: today(), vat: '', payment_due: '', notes: '', category_id: '' });
  const [lines, setLines] = useState([{ description: '', amount: '' }]);
  const [pdf, setPdf] = useState<Uploaded | null>(null);
  const a = useAction();
  const taxable = lines.reduce((s, l) => s + (Number(l.amount) || 0), 0);
  return (
    <Modal title="Documento a mano" sub="Ricevute, avvisi del bollo, quietanze, fatture cartacee (con il PDF)." width="max-w-2xl" onClose={onClose}
      footer={<><Button onClick={onClose}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => a.run(async () => { const r = await api<{ id: number }>('/fleet/expenses', { body: { ...f, taxable, category_id: f.category_id ? Number(f.category_id) : null, pdf_url: pdf?.url ?? null, payment_due: f.payment_due || null, lines: lines.filter((l) => l.description || l.amount).map((l) => ({ description: l.description, amount: Number(l.amount) })) } }); onSaved(r.id); })}>Salva e assegna</Button></>}>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Fornitore" required className="sm:col-span-2"><Input value={f.supplier_name} onChange={(e) => setF({ ...f, supplier_name: e.target.value })} /></Field>
        <Field label="Partita IVA"><Input value={f.supplier_vat} onChange={(e) => setF({ ...f, supplier_vat: e.target.value })} /></Field>
        <Field label="Tipo" required><Select value={f.doc_type} onChange={(e) => setF({ ...f, doc_type: e.target.value })}>{Object.entries(meta.doc_types).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Numero" required><Input value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} /></Field>
        <Field label="Data" required><Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="IVA (€)"><Input type="number" value={f.vat} onChange={(e) => setF({ ...f, vat: e.target.value })} /></Field>
        <Field label="Scadenza pagamento"><Input type="date" value={f.payment_due} onChange={(e) => setF({ ...f, payment_due: e.target.value })} /></Field>
        <Field label="File"><FilePick value={pdf} onChange={setPdf} label="Allega" /></Field>
        <Field label="Categoria" hint="Lascia vuoto per le spese dei mezzi" className="sm:col-span-2"><Select value={f.category_id} onChange={(e) => setF({ ...f, category_id: e.target.value })}><option value="">Mezzi / da decidere</option>{meta.general_categories?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
      </div>
      <div className="mt-4 space-y-2">
        <div className="text-[12.5px] font-semibold text-ink-2">Righe (imponibile {eur(taxable)})</div>
        {lines.map((l, i) => (
          <div key={i} className="grid grid-cols-[1fr_140px] gap-2">
            <Input aria-label="Descrizione" placeholder="Descrizione, es. bollo AB123CD" value={l.description} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
            <Input aria-label="Importo" type="number" step="0.01" placeholder="€" value={l.amount} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
          </div>
        ))}
        <Button size="sm" icon={<Plus size={15} />} onClick={() => setLines([...lines, { description: '', amount: '' }])}>Riga</Button>
      </div>
      <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
    </Modal>
  );
}

function FreeCost({ meta, onClose, onSaved }: { meta: FleetMeta; onClose: () => void; onSaved: (late: string[]) => void }) {
  const vehicles = useVehicles();
  const [f, setF] = useState({ vehicle_id: '', category_id: '', amount: '', date: today(), accrual_from: '', accrual_to: '', reason: '', litres: '' });
  const a = useAction();
  return (
    <Modal title="Spesa senza documento" sub="Solo con una causale: resta segnata come spesa senza documento (PM-R21)." onClose={onClose}
      footer={<><Button onClick={onClose}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => a.run(async () => { const r = await api<any>('/fleet/costs', { body: { ...f, vehicle_id: Number(f.vehicle_id), category_id: Number(f.category_id), accrual_from: f.accrual_from || null, accrual_to: f.accrual_to || null, litres: f.litres || null } }); onSaved(r.late ?? []); })}>Registra</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Mezzo" required className="sm:col-span-2"><Select value={f.vehicle_id} onChange={(e) => setF({ ...f, vehicle_id: e.target.value })}><option value="">Scegli…</option>{(vehicles.data ?? []).map((v) => <option key={v.id} value={v.id}>{vLabel(v)}</option>)}</Select></Field>
        <Field label="Categoria" required><Select value={f.category_id} onChange={(e) => setF({ ...f, category_id: e.target.value })}><option value="">Scegli…</option>{meta.expense_categories.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        <Field label="Importo (€)" required><Input type="number" step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="Data" required><Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Litri"><Input type="number" value={f.litres} onChange={(e) => setF({ ...f, litres: e.target.value })} /></Field>
        <Field label="Competenza dal"><Input type="date" value={f.accrual_from} onChange={(e) => setF({ ...f, accrual_from: e.target.value })} /></Field>
        <Field label="Competenza al"><Input type="date" value={f.accrual_to} onChange={(e) => setF({ ...f, accrual_to: e.target.value })} /></Field>
        <Field label="Causale" required className="sm:col-span-2"><Textarea value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="Es. addebito in conto della rata di leasing" /></Field>
      </div>
      <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
    </Modal>
  );
}

// ====================================================================== Costi (§8)

type CTab = 'mesi' | 'mezzi' | 'trimestri';

export function FleetCosts() {
  const { can } = useAuth();
  const [tab, setTab] = useState<CTab>(can('mezzi_costi') ? 'mesi' : 'trimestri');
  return (
    <Page>
      <PageHeader icon={<BarChart3 size={21} />} title="Costi dei mezzi" sub="Mese per mese, per mezzo e per sede. A fine trimestre il totale di ogni sede diventa la voce «Mezzi» dei costi indiretti, che il magazzino ripartisce sui lotti." />
      <FleetNav />
      <div className="mb-4"><Tabs value={tab} onChange={setTab} tabs={[...(can('mezzi_costi') ? [{ id: 'mesi' as CTab, label: 'Mese per mese' }, { id: 'mezzi' as CTab, label: 'Per mezzo' }] : []), { id: 'trimestri', label: 'Chiusura trimestrale' }]} /></div>
      {tab === 'mesi' && <Monthly />}
      {tab === 'mezzi' && <Comparison />}
      {tab === 'trimestri' && <Quarters />}
    </Page>
  );
}

function Monthly() {
  const { meta } = useAuth();
  const toast = useToast();
  const fm = useFleetMeta();
  const vehicles = useFetch<any[]>('/fleet/vehicles', { closed: '1' });
  const t = today().slice(0, 7);
  const y = Number(t.slice(0, 4));
  const [q, setQ] = useState({ from: `${y}-01`, to: t, mode: 'competenza', site: '', category_id: '', vehicle_id: '', expense_category_id: '' });
  const { data, loading, error } = useFetch<any>('/fleet/monthly', q);
  const [cell, setCell] = useState<{ v: any; m: string } | null>(null);
  const dl = (ext: string) => apiDownload(`/fleet/monthly.${ext}`, q, `costi-mensili.${ext}`).catch((e) => toast(e.message, 'err'));
  return (
    <>
      <Card pad={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-line p-4 sm:px-6">
          <Field label="Dal mese"><Input type="month" value={q.from} onChange={(e) => setQ({ ...q, from: e.target.value })} /></Field>
          <Field label="Al mese"><Input type="month" value={q.to} onChange={(e) => setQ({ ...q, to: e.target.value })} /></Field>
          <Field label="Criterio"><Select value={q.mode} onChange={(e) => setQ({ ...q, mode: e.target.value })}><option value="competenza">Per competenza</option><option value="documento">Per data del documento</option></Select></Field>
          <Field label="Sede"><Select value={q.site} onChange={(e) => setQ({ ...q, site: e.target.value })}><option value="">Tutte</option>{meta!.sites.map((s: any) => <option key={s.code} value={s.code}>{s.code}</option>)}</Select></Field>
          <Field label="Categoria mezzo"><Select value={q.category_id} onChange={(e) => setQ({ ...q, category_id: e.target.value })}><option value="">Tutte</option>{fm.data?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          <Field label="Mezzo"><Select value={q.vehicle_id} onChange={(e) => setQ({ ...q, vehicle_id: e.target.value })}><option value="">Tutti</option>{(vehicles.data ?? []).map((v) => <option key={v.id} value={v.id}>{v.code}</option>)}</Select></Field>
          <Field label="Categoria spesa"><Select value={q.expense_category_id} onChange={(e) => setQ({ ...q, expense_category_id: e.target.value })}><option value="">Tutte</option>{fm.data?.expense_categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          <div className="ml-auto flex gap-2 pb-0.5"><Button icon={<Download size={15} />} onClick={() => dl('xlsx')}>Excel</Button><Button icon={<Download size={15} />} onClick={() => dl('pdf')}>PDF</Button></div>
        </div>
        {q.mode === 'documento' && <div className="px-6 pt-4"><InfoBox>Per data del documento ogni spesa sta tutta nel mese del documento: utile per confrontarsi con le fatture, non per il costo dei lotti.</InfoBox></div>}
        {loading && !data ? <Loading /> : error ? <div className="p-6"><ErrorBox>{error}</ErrorBox></div> : data && (!data.rows.length ? <Empty>Nessuna spesa nel periodo.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead><tr><Th className="sticky left-0 z-[2]">Mezzo</Th>{data.months.map((m: string) => <Th key={m} className={cx('text-right', m === data.current_month && 'bg-lime-soft')}>{monthLabel(m)}{m === data.current_month && <div className="text-[10px] normal-case tracking-normal">in corso</div>}</Th>)}<Th className="text-right">Totale</Th></tr></thead>
              <tbody>
                {data.rows.map((r: any) => (
                  <Fragment key={r.id}>
                    <tr>
                      <Td className="sticky left-0 z-[1] bg-white"><Link to={`/parco-macchine/${r.code}`} className="font-semibold hover:underline">{r.code}</Link><div className="max-w-[180px] truncate text-[12px] text-ink-3">{r.label}</div></Td>
                      {r.values.map((v: number, i: number) => <Td key={i} className={cx('num text-right', data.months[i] === data.current_month && 'bg-lime-soft/40')}>{v ? <button className="hover:underline" onClick={() => setCell({ v: r, m: data.months[i] })}>{eur(v)}</button> : <span className="text-ink-3">–</span>}</Td>)}
                      <Td className="num text-right font-bold">{eur(r.total)}</Td>
                    </tr>
                    {r.usage && <>
                      <tr className="text-ink-2"><Td className="sticky left-0 bg-white text-[12px]">Uso ({r.unit === 'km' ? 'km' : 'ore'})</Td>{r.usage.map((u: number, i: number) => <Td key={i} className="num text-right text-[12px]">{u ? n(u) : '–'}</Td>)}<Td className="num text-right text-[12px]">{n(r.usage.reduce((s: number, x: number) => s + x, 0))}</Td></tr>
                      <tr className="text-ink-2"><Td className="sticky left-0 bg-white text-[12px]">€ per {r.unit === 'km' ? 'km' : 'ora'}</Td>{r.per_unit.map((u: number | null, i: number) => <Td key={i} className="num text-right text-[12px]">{u != null ? u.toLocaleString('it-IT', { maximumFractionDigits: 3 }) : '–'}</Td>)}<Td /></tr>
                    </>}
                  </Fragment>
                ))}
              </tbody>
              <tfoot><tr className="font-bold"><Td className="sticky left-0 bg-white">Totale</Td>{data.totals.map((v: number, i: number) => <Td key={i} className="num text-right">{eur(v)}</Td>)}<Td className="num text-right">{eur(data.total)}</Td></tr></tfoot>
            </table>
          </div>
        ))}
      </Card>
      {cell && <CellModal q={q} v={cell.v} m={cell.m} onClose={() => setCell(null)} />}
    </>
  );
}

function CellModal({ q, v, m, onClose }: { q: any; v: any; m: string; onClose: () => void }) {
  const { data } = useFetch<any[]>('/fleet/monthly/cell', { vehicle_id: v.id, month: m, mode: q.mode, site: q.site, expense_category_id: q.expense_category_id });
  return (
    <Modal title={`${v.code} · ${monthLabel(m)}`} sub={q.mode === 'competenza' ? 'Quota del mese di ogni spesa' : 'Spese con il documento nel mese'} width="max-w-3xl" onClose={onClose} footer={<Button onClick={onClose}>Chiudi</Button>}>
      {!data ? <Loading /> : (
        <table className="w-full text-[13.5px]">
          <thead><tr><Th>Spesa</Th><Th>Competenza</Th><Th className="text-right">Importo</Th><Th className="text-right">Nel mese</Th></tr></thead>
          <tbody>{data.map((c) => (
            <tr key={c.id}>
              <Td>{c.category_name}<div className="text-[12px] text-ink-3">{c.doc_number ? `${c.supplier_name} n. ${c.doc_number}` : `Senza documento: ${c.reason}`}</div></Td>
              <Td>{date(c.accrual_from)} → {date(c.accrual_to)}</Td>
              <Td className="num text-right">{eur(c.amount)}</Td>
              <Td className="num text-right font-semibold">{eur(c.share)}</Td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </Modal>
  );
}

function Comparison() {
  const { meta } = useAuth();
  const fm = useFleetMeta();
  const y = today().slice(0, 4);
  const [q, setQ] = useState({ from: `${y}-01-01`, to: today(), site: '', category_id: '' });
  const { data, loading, error } = useFetch<any[]>('/fleet/comparison', q);
  return (
    <Card pad={false}>
      <div className="flex flex-wrap items-end gap-3 border-b border-line p-4 sm:px-6">
        <Field label="Dal"><Input type="date" value={q.from} onChange={(e) => setQ({ ...q, from: e.target.value })} /></Field>
        <Field label="Al"><Input type="date" value={q.to} onChange={(e) => setQ({ ...q, to: e.target.value })} /></Field>
        <Field label="Sede"><Select value={q.site} onChange={(e) => setQ({ ...q, site: e.target.value })}><option value="">Tutte</option>{meta!.sites.map((s: any) => <option key={s.code} value={s.code}>{s.code}</option>)}</Select></Field>
        <Field label="Categoria"><Select value={q.category_id} onChange={(e) => setQ({ ...q, category_id: e.target.value })}><option value="">Tutte</option>{fm.data?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
      </div>
      {loading && !data ? <Loading /> : error ? <div className="p-6"><ErrorBox>{error}</ErrorBox></div> : !data?.length ? <Empty>Nessun mezzo.</Empty> : (
        <div className="overflow-x-auto"><table className="w-full text-[13.5px]">
          <thead><tr><Th>Mezzo</Th><Th className="text-right">Totale</Th><Th className="text-right">Carburante</Th><Th className="text-right">Uso</Th><Th className="text-right">€ per km/ora</Th><Th className="text-right">Consumo</Th><Th className="text-right">Giorni fermo</Th></tr></thead>
          <tbody>{data.map((r) => (
            <tr key={r.vehicle.id}>
              <Td><Link to={`/parco-macchine/${r.vehicle.code}`} className="font-semibold hover:underline">{vLabel(r.vehicle)}</Link></Td>
              <Td className="num text-right font-semibold">{eur(r.total)}</Td>
              <Td className="num text-right">{eur(r.fuel)}</Td>
              <Td className="num text-right">{n(r.usage)} {r.vehicle.unit === 'km' ? 'km' : 'h'}</Td>
              <Td className="num text-right">{r.per_unit != null ? `${r.per_unit.toLocaleString('it-IT', { maximumFractionDigits: 3 })} €` : '–'}</Td>
              <Td className="num text-right">{r.consumption != null ? `${r.consumption.toLocaleString('it-IT')} ${r.consumption_unit}` : '–'}</Td>
              <Td className="num text-right">{n(r.down_days)}</Td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </Card>
  );
}

function Quarters() {
  const { can } = useAuth();
  const toast = useToast();
  const [year, setYear] = useState(today().slice(0, 4));
  const { data, loading, error, reload } = useFetch<any>('/fleet/quarters', { year });
  const [reopen, setReopen] = useState<any>(null);
  const [move, setMove] = useState<any>(null);
  const a = useAction();
  const confirm = (r: any) => a.run(async () => { const x = await api<any>('/fleet/quarters/confirm', { body: { site_code: r.site, quarter: r.quarter } }); toast(`${r.label} di ${r.site} confermato: ${eur(x.total)} nella voce «Mezzi» dei costi indiretti`); reload(); });
  return (
    <>
      <div className="mb-4 flex items-end gap-3">
        <Field label="Anno"><Select value={year} onChange={(e) => setYear(e.target.value)}>{(data?.years ?? [Number(year)]).map((y: number) => <option key={y} value={y}>{y}</option>)}</Select></Field>
        <InfoBox>Si conferma a trimestre finito. Una spesa arrivata dopo la conferma viene segnalata: si riapre il trimestre o la si sposta nel trimestre in corso (PM-R26).</InfoBox>
      </div>
      <ErrorBox>{a.error}</ErrorBox>
      {loading && !data ? <Loading /> : error ? <ErrorBox>{error}</ErrorBox> : data && (
        <Card pad={false}>
          <div className="overflow-x-auto"><table className="w-full text-[13.5px]">
            <thead><tr><Th>Sede</Th><Th>Trimestre</Th><Th className="text-right">Totale calcolato</Th><Th>Conferma</Th><Th>Mezzi</Th><Th /></tr></thead>
            <tbody>{data.rows.map((r: any) => (
              <Fragment key={`${r.site}${r.quarter}`}>
                <tr className={cx(r.current && 'bg-lime-soft/40')}>
                  <Td className="font-semibold">{r.site}</Td>
                  <Td>{r.label}{r.current && <div className="text-[11.5px] text-ink-3">in corso</div>}</Td>
                  <Td className="num text-right font-semibold">{eur(r.total)}</Td>
                  <Td>{r.confirmed ? <><Badge tone="completo">confermato {eur(r.confirmed.total)}</Badge><div className="mt-0.5 text-[11.5px] text-ink-3">{date(r.confirmed.at)} · {r.confirmed.by}</div>{r.diff ? <div className="text-[12px] font-semibold text-rust">differenza {eur(r.diff)}</div> : null}</> : r.reopened ? <span className="text-[12px] text-amber">riaperto: {r.reopened.reason}</span> : <span className="text-ink-3">–</span>}</Td>
                  <Td className="max-w-[300px] text-[12.5px] text-ink-2">{r.vehicles.map((v: any) => `${v.code} ${eur(v.amount)}`).join(' · ') || '–'}</Td>
                  <Td className="whitespace-nowrap text-right">{can('mezzi_trimestre') && (r.confirmed
                    ? <Button size="sm" variant="ghost" icon={<Unlock size={14} />} onClick={() => setReopen({ ...r, reason: '' })}>Riapri</Button>
                    : r.closed && <Button size="sm" variant="primary" icon={<Lock size={14} />} loading={a.busy} onClick={() => confirm(r)}>Conferma</Button>)}</Td>
                </tr>
                {r.late.length > 0 && (
                  <tr><Td colSpan={6} className="bg-amber-soft/50">
                    <div className="text-[12.5px] font-semibold text-amber"><AlertTriangle size={13} className="mr-1 inline" />Spese arrivate dopo la conferma</div>
                    {r.late.map((c: any) => (
                      <div key={c.id} className="mt-1 flex flex-wrap items-center gap-3 text-[13px]">
                        <span>{c.vehicle_code} · {c.category_name} · quota {eur(c.share)} (registrata il {date(c.created_at)})</span>
                        {can('mezzi_trimestre') && <Button size="sm" variant="ghost" onClick={() => setMove({ ...c, reason: '' })}>Sposta nel trimestre in corso</Button>}
                      </div>
                    ))}
                  </Td></tr>
                )}
              </Fragment>
            ))}</tbody>
          </table></div>
        </Card>
      )}
      {reopen && (
        <Modal title={`Riapri ${reopen.label} di ${reopen.site}`} sub="La voce «Mezzi» confermata si storna nei costi indiretti; poi si conferma di nuovo con il totale ricalcolato." onClose={() => setReopen(null)}
          footer={<><Button onClick={() => setReopen(null)}>Annulla</Button><Button variant="danger" loading={a.busy} onClick={() => a.run(async () => { await api('/fleet/quarters/reopen', { body: { site_code: reopen.site, quarter: reopen.quarter, reason: reopen.reason } }); toast('Trimestre riaperto'); setReopen(null); reload(); })}>Riapri</Button></>}>
          <Field label="Motivo" required><Input value={reopen.reason} onChange={(e) => setReopen({ ...reopen, reason: e.target.value })} /></Field>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {move && (
        <Modal title="Sposta nel trimestre in corso" sub="La spesa si storna e si registra di nuovo con competenza oggi: il trimestre confermato non cambia." onClose={() => setMove(null)}
          footer={<><Button onClick={() => setMove(null)}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => a.run(async () => { await api(`/fleet/costs/${move.id}/move`, { body: { reason: move.reason } }); toast('Spesa spostata'); setMove(null); reload(); })}>Sposta</Button></>}>
          <Field label="Causale" required><Input value={move.reason} onChange={(e) => setMove({ ...move, reason: e.target.value })} placeholder="Es. fattura arrivata a trimestre chiuso" /></Field>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
    </>
  );
}
