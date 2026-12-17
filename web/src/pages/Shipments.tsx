// Spedizioni estero (docs/specifiche/specifiche-registro-ddt.md §3–§6): fascicoli, documenti per paese, scadenze, regole e anagrafiche
import { useState, ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Ship, Plus, CalendarClock, Scale, Users2, AlertTriangle, CheckCircle2, Truck, Flag, FileText } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api } from '../lib/api';
import { n, date, dateTime, today } from '../lib/format';
import {
  useFetch, PageHeader, Card, Field, Input, Select, Textarea, Button, ErrorBox, InfoBox, useAction, useToast, Th, Td, Loading, Empty, Modal, Badge, Checkbox, MenuButton, cx,
} from '../components/ui';
import { FilePick, Uploaded } from '../components/files';
import { DdtNav, useDdtMeta, PartyPicker, COUNTRIES, countryName } from './Ddt';

const Page = ({ children }: { children: ReactNode }) => <div className="mx-auto max-w-[1240px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">{children}</div>;
const AlertLine = ({ a }: { a: { state: string; text: string } }) => (
  <div className={cx('flex items-start gap-1.5 text-[12.5px] font-semibold', a.state === 'scaduto' ? 'text-rust' : 'text-amber')}><AlertTriangle size={13} className="mt-0.5 shrink-0" />{a.text}</div>
);

// ====================================================================== Elenco fascicoli

export default function Shipments() {
  const { can } = useAuth();
  const nav = useNavigate();
  const dm = useDdtMeta();
  const [flt, setFlt] = useState({ status: '', country: '', q: '', missing: '' });
  const list = useFetch<any[]>('/shipments', flt);
  const [adding, setAdding] = useState(false);
  return (
    <Page>
      <PageHeader icon={<Ship size={21} />} title="Spedizioni estero" sub="Ogni spedizione fuori Italia ha un fascicolo: DDT, documenti richiesti dal paese, date e scadenze. I documenti da raccogliere li decide la regola del paese valida alla partenza."
        actions={can('fascicoli') && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setAdding(true)}>Nuovo fascicolo</Button>}
        help={<ul>
          <li>Il fascicolo nasce <b>in preparazione</b>: colleghi i DDT e raccogli i documenti che servono prima della partenza.</li>
          <li>Alla partenza il software controlla che non manchi nulla di obbligatorio (DDT-R12). Si forza solo con il permesso e il motivo.</li>
          <li>Il fascicolo è <b>completo</b> quando ha tutti i documenti obbligatori, ricevuti o segnati «non necessario» con il motivo (DDT-R13).</li>
        </ul>} />
      <DdtNav />
      <Card pad={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-line p-4 sm:px-6">
          <Field label="Cerca" className="min-w-[180px] flex-1"><Input value={flt.q} onChange={(e) => setFlt({ ...flt, q: e.target.value })} placeholder="Codice, cliente, numero DDT" /></Field>
          <Field label="Stato"><Select value={flt.status} onChange={(e) => setFlt({ ...flt, status: e.target.value })}><option value="">Tutti</option>{Object.entries(dm.data?.shipment_status ?? {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label="Paese"><Select value={flt.country} onChange={(e) => setFlt({ ...flt, country: e.target.value })}><option value="">Tutti</option>{COUNTRIES.filter(([k]) => k !== 'IT').map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label="Con documento mancante"><Select value={flt.missing} onChange={(e) => setFlt({ ...flt, missing: e.target.value })}><option value="">Qualsiasi</option>{dm.data?.doc_types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
        </div>
        {list.loading && !list.data ? <Loading /> : list.error ? <div className="p-6"><ErrorBox>{list.error}</ErrorBox></div> : !list.data?.length ? <Empty icon={<Ship size={22} />}>Nessun fascicolo.</Empty> : (
          <div className="overflow-x-auto"><table className="w-full text-[13.5px]">
            <thead><tr><Th>Fascicolo</Th><Th>Paese</Th><Th>Cliente</Th><Th>DDT</Th><Th>Partenza</Th><Th>Documenti</Th><Th>Stato</Th></tr></thead>
            <tbody>{list.data.map((s) => (
              <tr key={s.id} className="cursor-pointer hover:bg-paper/60" onClick={() => nav(`/spedizioni/${s.id}`)}>
                <Td><Link to={`/spedizioni/${s.id}`} className="num font-bold text-leaf-2 hover:underline">{s.code}</Link></Td>
                <Td>{s.country_name}</Td>
                <Td>{s.party_name ?? '–'}{s.carrier_name && <div className="text-[12px] text-ink-3">vettore {s.carrier_name}</div>}</Td>
                <Td className="text-[12.5px]">{s.ddts.map((d: any) => d.number).join(', ') || <span className="text-rust">nessuno</span>}</Td>
                <Td>{s.actual_departure ? date(s.actual_departure) : s.planned_departure ? <span className="text-ink-3">prevista {date(s.planned_departure)}</span> : '–'}{s.arrival_date && <div className="text-[12px] text-ink-3">arrivo {date(s.arrival_date)}</div>}</Td>
                <Td><span className="num">{s.docs_done}/{s.docs_total}</span>{s.alerts.scaduti > 0 && <Badge className="ml-2" tone="scaduto">{s.alerts.scaduti} scadut{s.alerts.scaduti === 1 ? 'o' : 'i'}</Badge>}{s.alerts.avvisi > 0 && <Badge className="ml-2" tone="avviso">{s.alerts.avvisi} in arrivo</Badge>}</Td>
                <Td><Badge tone={s.status}>{dm.data?.shipment_status[s.status] ?? s.status}</Badge></Td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {adding && <NewShipment onClose={() => setAdding(false)} onSaved={(id) => nav(`/spedizioni/${id}`)} />}
    </Page>
  );
}

function NewShipment({ onClose, onSaved }: { onClose: () => void; onSaved: (id: number) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ country: 'NL', party: { id: null as number | null, name: '' }, carrier: { id: null as number | null, name: '' }, broker: { id: null as number | null, name: '' }, dest_address: '', planned_departure: '', notes: '', ddt_ids: [] as number[] });
  const free = useFetch<any[]>('/ddt', { direction: 'uscita', country: f.country, free: '1' });
  const a = useAction();
  const extra = f.country === 'GB' || f.country === 'CH';
  return (
    <Modal title="Nuovo fascicolo spedizione" sub="Il codice (SP-anno-numero) lo dà il software. I documenti da raccogliere arrivano dalla regola del paese." width="max-w-2xl" onClose={onClose}
      footer={<><Button onClick={onClose}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => a.run(async () => {
        const r = await api<{ id: number; code: string }>('/shipments', { body: { country: f.country, party_id: f.party.id, party_name: f.party.id ? undefined : f.party.name, carrier_id: f.carrier.id, carrier_name: f.carrier.id ? undefined : f.carrier.name, broker_id: f.broker.id, broker_name: f.broker.id ? undefined : f.broker.name, dest_address: f.dest_address, planned_departure: f.planned_departure || null, notes: f.notes, ddt_ids: f.ddt_ids } });
        toast(`Creato ${r.code}`); onSaved(r.id);
      })}>Crea</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Paese di destinazione" required><Select value={f.country} onChange={(e) => setF({ ...f, country: e.target.value, ddt_ids: [] })}>{COUNTRIES.filter(([k]) => k !== 'IT').map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Partenza prevista"><Input type="date" value={f.planned_departure} onChange={(e) => setF({ ...f, planned_departure: e.target.value })} /></Field>
        <Field label="Cliente" className="sm:col-span-2"><PartyPicker role="customer" value={f.party} onChange={(p) => setF({ ...f, party: p })} /></Field>
        <Field label="Indirizzo di consegna" className="sm:col-span-2"><Input value={f.dest_address} onChange={(e) => setF({ ...f, dest_address: e.target.value })} /></Field>
        <Field label="Vettore"><PartyPicker role="carrier" value={f.carrier} onChange={(p) => setF({ ...f, carrier: p })} /></Field>
        {extra && <Field label="Spedizioniere doganale"><PartyPicker role="broker" value={f.broker} onChange={(p) => setF({ ...f, broker: p })} /></Field>}
      </div>
      <div className="mt-4">
        <div className="mb-1.5 text-[12.5px] font-semibold text-ink-2">DDT da collegare <span className="font-normal text-ink-3">(in uscita verso {countryName(f.country)}, non ancora in un fascicolo)</span></div>
        {!free.data ? <Loading /> : !free.data.length ? <div className="text-[13px] text-ink-3">Nessuno: si collegano anche dopo.</div> : (
          <div className="flex flex-col gap-1.5">{free.data.map((d) => <Checkbox key={d.id} checked={f.ddt_ids.includes(d.id)} onChange={(v) => setF({ ...f, ddt_ids: v ? [...f.ddt_ids, d.id] : f.ddt_ids.filter((x) => x !== d.id) })} label={<>DDT <b>{d.number}</b> del {date(d.date)} · {d.counterpart} · {n(d.qty)} pz</>} />)}</div>
        )}
      </div>
      <Field label="Note" className="mt-4"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
    </Modal>
  );
}

// ====================================================================== Fascicolo

export function ShipmentDetail() {
  const { id } = useParams();
  const { can, user } = useAuth();
  const toast = useToast();
  const dm = useDdtMeta();
  const { data: s, loading, error, reload } = useFetch<any>(`/shipments/${id}`);
  const [modal, setModal] = useState<string | null>(null);
  const [f, setF] = useState<any>({});
  const [doc, setDoc] = useState<any>(null);
  const [file, setFile] = useState<Uploaded | null>(null);
  const free = useFetch<any[]>(s && modal === 'link' ? '/ddt' : null, s ? { direction: 'uscita', country: s.country, free: '1' } : undefined);
  const a = useAction();
  if (loading && !s) return <Page><Loading /></Page>;
  if (error) return <Page><ErrorBox>{error}</ErrorBox></Page>;
  if (!s) return null;
  const open = (m: string, init: any = {}) => { setF(init); a.setError(null); setModal(m); };
  const act = (path: string, body: any, msg: string, method = 'POST') => a.run(async () => { const r = await api<any>(path, { method, body }); setModal(null); setDoc(null); setFile(null); reload(); const al = r?.alerts?.alerts ?? []; toast(al.length ? al.map((x: any) => x.text).join(' · ') : r?.warning ?? msg, al.length ? 'err' : 'ok', al.length ? 9000 : undefined); });
  const prep = s.status === 'in_preparazione';
  const live = s.status !== 'annullato';
  const editable = can('fascicoli') && live;
  const before = s.docs.filter((d: any) => d.moment === 'prima');
  const after = s.docs.filter((d: any) => d.moment === 'dopo');
  const DocRow = ({ d }: { d: any }) => (
    <div className="grid gap-2 border-b border-line/70 px-6 py-3 last:border-0 md:grid-cols-[1.6fr_1fr_1.2fr_auto] md:items-center">
      <div>
        <div className="font-semibold">{d.type_name}{!d.mandatory && <span className="ml-1 text-[12px] font-normal text-ink-3">(facoltativo)</span>}{d.manual ? <span className="ml-1 text-[12px] font-normal text-ink-3">(aggiunto a mano)</span> : null}</div>
        {d.rule?.who && <div className="text-[12px] text-ink-3">Chi lo fa: {d.rule.who}</div>}
        {d.rule?.notes && <div className="text-[12px] text-ink-3">{d.rule.notes}</div>}
        {d.alerts.map((x: any, i: number) => <AlertLine key={i} a={x} />)}
      </div>
      <div className="text-[13px]">
        <Badge tone={d.status}>{d.status === 'non_necessario' ? 'non necessario' : d.status}</Badge>
        {d.due_date && d.status === 'mancante' && <div className="mt-0.5 text-[12px] text-ink-3">entro il {date(d.due_date)}{d.rule?.internal ? ' (interna)' : ''}</div>}
      </div>
      <div className="text-[12.5px] text-ink-2">
        {d.number && <>n. {d.number} </>}{d.date && <>del {date(d.date)}</>}
        {d.reason && <div>{d.reason}</div>}
        <div className="flex flex-wrap gap-2">{d.files.map((x: any) => <a key={x.id} href={`/api/attachments/${x.id}/download?inline=1`} target="_blank" rel="noreferrer" className="font-semibold text-leaf-2 hover:underline">{x.name}</a>)}</div>
      </div>
      <div className="flex gap-1 md:justify-end">
        {editable && d.status === 'mancante' && <Button size="sm" variant="primary" onClick={() => { setDoc(d); setFile(null); setF({ number: '', date: today() }); setModal('receive'); }}>Ricevuto</Button>}
        {editable && d.status === 'ricevuto' && <Button size="sm" variant="ghost" onClick={() => { setDoc(d); setFile(null); setF({ number: d.number ?? '', date: d.date ?? '' }); setModal('receive'); }}>Aggiungi file</Button>}
        {editable && d.status === 'mancante' && s.can_not_needed && <Button size="sm" variant="ghost" onClick={() => { setDoc(d); setF({ reason: '' }); setModal('not_needed'); }}>Non serve</Button>}
        {editable && d.status !== 'mancante' && <Button size="sm" variant="ghost" onClick={() => { setDoc(d); setF({ reason: '' }); setModal('reset'); }}>Rimetti mancante</Button>}
      </div>
    </div>
  );
  const menu = [
    editable && s.status !== 'completo' && { id: 'edit', label: 'Modifica i dati', onSelect: () => open('edit', { country: s.country, party: { id: s.party_id, name: s.party?.name ?? '' }, carrier: { id: s.carrier_id, name: s.carrier_name ?? '' }, dest_address: s.dest_address ?? '', planned_departure: s.planned_departure ?? '', notes: s.notes ?? '' }) },
    editable && { id: 'doc', label: 'Aggiungi un documento', onSelect: () => open('add_doc', { doc_type_id: '', moment: 'dopo', mandatory: true }) },
    user?.is_admin && s.actual_departure && { id: 'dates', label: 'Correggi le date (amministratore)', onSelect: () => open('dates', { actual_departure: s.actual_departure ?? '', arrival_date: s.arrival_date ?? '', reason: '' }) },
    editable && prep && { id: 'cancel', label: 'Annulla il fascicolo', danger: true, onSelect: () => open('cancel', { reason: '' }) },
  ].filter(Boolean) as any[];
  return (
    <Page>
      <PageHeader icon={<Ship size={21} />} crumbs={<Link to="/spedizioni" className="hover:underline">Spedizioni estero</Link>}
        title={<span className="flex flex-wrap items-center gap-3"><span className="num">{s.code}</span><span className="text-ink-2">{s.country_name}</span><Badge tone={s.status}>{dm.data?.shipment_status[s.status]}</Badge></span>}
        sub={`${s.party?.name ?? 'Cliente da indicare'}${s.carrier_name ? ` · vettore ${s.carrier_name}` : ''}${s.broker_name ? ` · spedizioniere ${s.broker_name}` : ''}`}
        actions={<>
          {editable && prep && <Button variant="primary" icon={<Truck size={16} />} onClick={() => open('depart', { date: today(), force_reason: '' })}>Partita</Button>}
          {editable && s.status === 'in_viaggio' && <Button variant="primary" icon={<Flag size={16} />} onClick={() => open('arrive', { date: today() })}>Arrivata</Button>}
          {menu.length > 0 && <MenuButton label="Altro" items={menu} />}
        </>} />
      <DdtNav />
      {s.rule_warning && <div className="mb-4"><InfoBox tone="amber">{s.rule_warning}</InfoBox></div>}
      {s.rule?.draft ? <div className="mb-4"><InfoBox tone="amber">Regola «{s.rule.name}» ancora in bozza: l'elenco dei documenti va confermato con lo spedizioniere.</InfoBox></div> : null}
      {s.force_reason && <div className="mb-4"><InfoBox tone="amber">Partenza forzata con documenti mancanti: {s.force_reason}</InfoBox></div>}
      {s.cancel_reason && <div className="mb-4"><InfoBox tone="amber">Annullato: {s.cancel_reason}</InfoBox></div>}
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <InfoTile label="Partenza prevista" value={s.planned_departure ? date(s.planned_departure) : '–'} />
        <InfoTile label="Partenza effettiva" value={s.actual_departure ? date(s.actual_departure) : '–'} />
        <InfoTile label="Arrivo" value={s.arrival_date ? date(s.arrival_date) : '–'} />
        <InfoTile label="Regola applicata" value={s.rule ? `${s.rule.name}` : 'nessuna'} sub={s.rule ? `dal ${date(s.rule.valid_from)}${s.rule.valid_to ? ` al ${date(s.rule.valid_to)}` : ''}` : undefined} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title="Prima della partenza" sub={s.missing_before.length && prep ? `Mancano: ${s.missing_before.join(', ')}` : 'Senza questi la spedizione non parte'} pad={false}>
            {!before.length ? <Empty>Nessun documento richiesto prima della partenza.</Empty> : before.map((d: any) => <DocRow key={d.id} d={d} />)}
          </Card>
          <Card title="Dopo la partenza" sub="Prove dell'arrivo o dell'uscita, fatture, dichiarazioni: con la scadenza calcolata dalla regola" pad={false}>
            {!after.length ? <Empty>Nessun documento richiesto dopo la partenza.</Empty> : after.map((d: any) => <DocRow key={d.id} d={d} />)}
          </Card>
        </div>
        <div className="space-y-4">
          <Card title="DDT" pad={false} actions={editable && s.status !== 'completo' && <Button size="sm" icon={<Plus size={14} />} onClick={() => open('link', { ddt_ids: [] })}>Collega</Button>}>
            {!s.ddts.length ? <Empty icon={<FileText size={20} />}>Nessun DDT collegato.</Empty> : s.ddts.map((d: any) => (
              <div key={d.id} className={cx('flex items-center gap-3 border-b border-line/70 px-6 py-2.5 text-[13.5px] last:border-0', d.status === 'annullato' && 'text-ink-3 line-through')}>
                <div className="flex-1"><Link to={`/ddt/${d.id}`} className="font-semibold text-leaf-2 hover:underline">DDT {d.number}</Link> <span className="text-ink-3">del {date(d.date)}</span><div className="text-[12px] text-ink-3">{d.causale_name}{d.invoice_number ? ` · fatt. ${d.invoice_number}` : ''}</div></div>
                {editable && prep && <Button size="sm" variant="ghost" onClick={() => a.run(async () => { await api(`/shipments/${s.id}/ddts/${d.id}`, { method: 'DELETE' }); toast('DDT scollegato'); reload(); })}>Togli</Button>}
              </div>
            ))}
          </Card>
          <Card title="Dati">
            <div className="space-y-1.5 text-[13.5px]">
              {s.party && <div><span className="text-ink-3">Cliente:</span> <b>{s.party.name}</b>{s.party.vat && <span className="text-ink-3"> · {s.party.vat}</span>}</div>}
              {s.dest_address && <div><span className="text-ink-3">Consegna:</span> {s.dest_address}</div>}
              <div><span className="text-ink-3">Tipo:</span> {s.extra_eu ? 'esportazione (fuori UE)' : 'cessione intracomunitaria'}</div>
              {s.notes && <div className="pt-1 text-ink-2">{s.notes}</div>}
            </div>
          </Card>
          <Card title="Storico" pad={false}>
            {!s.history.length ? <Empty>Nessuna modifica.</Empty> : s.history.slice(0, 30).map((h: any) => (
              <div key={h.id} className="border-b border-line/70 px-6 py-2 text-[12.5px] last:border-0"><span className="text-ink-3">{dateTime(h.at)} · {h.user_name}</span><div><b>{h.field}</b>: {h.before ?? '–'} → {h.after ?? '–'}</div>{h.note && <div className="text-ink-2">{h.note}</div>}</div>
            ))}
          </Card>
        </div>
      </div>

      {modal === 'receive' && doc && (
        <Modal title={doc.type_name} sub={doc.type_description ?? undefined} onClose={() => setModal(null)}
          footer={<><Button onClick={() => setModal(null)}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => act(`/shipment-docs/${doc.id}/receive`, { number: f.number || null, date: f.date || null, url: file?.url ?? null }, 'Documento ricevuto')}>Salva</Button></>}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Numero"><Input value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} /></Field>
            <Field label="Data del documento" hint={doc.type_code === 'cert_fito' ? 'Al massimo 14 giorni prima della partenza' : doc.type_code === 'vies' ? 'Prima della partenza' : undefined}><Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
            <Field label="File" className="sm:col-span-2"><FilePick value={file} onChange={setFile} label="Allega il PDF o la foto" /></Field>
          </div>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {(modal === 'not_needed' || modal === 'reset') && doc && (
        <Modal title={modal === 'not_needed' ? `${doc.type_name}: non necessario` : `${doc.type_name}: rimetti mancante`} sub={modal === 'not_needed' ? 'Il motivo resta nel fascicolo (DDT-R14).' : undefined} onClose={() => setModal(null)}
          footer={<><Button onClick={() => setModal(null)}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => act(`/shipment-docs/${doc.id}/${modal === 'not_needed' ? 'not-needed' : 'reset'}`, { reason: f.reason }, 'Salvato')}>Salva</Button></>}>
          <Field label="Motivo" required><Textarea value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder={modal === 'not_needed' ? 'Es. il trasporto lo fa il cliente con il suo camion' : undefined} /></Field>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {modal === 'depart' && (
        <Modal title="Registra la partenza" sub={s.missing_before.length ? undefined : 'Tutti i documenti richiesti prima della partenza ci sono.'} onClose={() => setModal(null)}
          footer={<><Button onClick={() => setModal(null)}>Annulla</Button><Button variant={s.missing_before.length ? 'danger' : 'primary'} disabled={!!s.missing_before.length && !s.can_force} loading={a.busy} onClick={() => act(`/shipments/${s.id}/depart`, { date: f.date, force_reason: s.missing_before.length ? f.force_reason : undefined }, 'Partenza registrata')}>{s.missing_before.length ? 'Parte lo stesso' : 'Conferma la partenza'}</Button></>}>
          <Field label="Data di partenza effettiva" required><Input type="date" max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          {s.missing_before.length > 0 && <div className="mt-3 space-y-3">
            <InfoBox tone="amber"><b>Mancano:</b> {s.missing_before.join(', ')}. {s.can_force ? 'Puoi forzare la partenza scrivendo il motivo: resta nel fascicolo.' : 'Per farla partire lo stesso serve il permesso «forza partenza» (DDT-R12).'}</InfoBox>
            {s.can_force && <Field label="Motivo" required><Textarea value={f.force_reason} onChange={(e) => setF({ ...f, force_reason: e.target.value })} /></Field>}
          </div>}
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {modal === 'arrive' && (
        <Modal title="Registra l'arrivo" sub="Da questa data partono le scadenze dei documenti di prova (CMR firmato, fattura del vettore…)." onClose={() => setModal(null)}
          footer={<><Button onClick={() => setModal(null)}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => act(`/shipments/${s.id}/arrive`, { date: f.date }, 'Arrivo registrato')}>Conferma</Button></>}>
          <Field label="Data di arrivo" required><Input type="date" max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {modal === 'dates' && (
        <Modal title="Correggi le date" sub="Solo l'amministratore, con il motivo: le scadenze si ricalcolano." onClose={() => setModal(null)}
          footer={<><Button onClick={() => setModal(null)}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => act(`/shipments/${s.id}/dates`, { actual_departure: f.actual_departure || null, arrival_date: f.arrival_date || null, reason: f.reason }, 'Date corrette')}>Salva</Button></>}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Partenza effettiva"><Input type="date" value={f.actual_departure} onChange={(e) => setF({ ...f, actual_departure: e.target.value })} /></Field>
            <Field label="Arrivo"><Input type="date" value={f.arrival_date} onChange={(e) => setF({ ...f, arrival_date: e.target.value })} /></Field>
            <Field label="Motivo" required className="sm:col-span-2"><Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
          </div>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {modal === 'cancel' && (
        <Modal title={`Annulla ${s.code}`} sub="I DDT tornano liberi; il fascicolo resta in archivio come annullato." onClose={() => setModal(null)}
          footer={<><Button onClick={() => setModal(null)}>Indietro</Button><Button variant="danger" loading={a.busy} onClick={() => act(`/shipments/${s.id}/cancel`, { reason: f.reason }, 'Fascicolo annullato')}>Annulla il fascicolo</Button></>}>
          <Field label="Motivo" required><Textarea value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {modal === 'edit' && (
        <Modal title={`Modifica ${s.code}`} sub="Cambiando paese o partenza prevista, il software ricontrolla la regola da applicare (DDT-R10)." width="max-w-2xl" onClose={() => setModal(null)}
          footer={<><Button onClick={() => setModal(null)}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => act(`/shipments/${s.id}`, { country: prep ? f.country : undefined, party_id: f.party.id, party_name: f.party.id ? undefined : f.party.name, carrier_id: f.carrier.id, carrier_name: f.carrier.id ? undefined : f.carrier.name, dest_address: f.dest_address, planned_departure: f.planned_departure || null, notes: f.notes }, 'Fascicolo aggiornato', 'PATCH')}>Salva</Button></>}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Paese" hint={prep ? undefined : 'Dopo la partenza non cambia'}><Select value={f.country} disabled={!prep} onChange={(e) => setF({ ...f, country: e.target.value })}>{COUNTRIES.filter(([k]) => k !== 'IT').map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
            <Field label="Partenza prevista"><Input type="date" value={f.planned_departure} onChange={(e) => setF({ ...f, planned_departure: e.target.value })} /></Field>
            <Field label="Cliente" className="sm:col-span-2"><PartyPicker role="customer" value={f.party} onChange={(p) => setF({ ...f, party: p })} /></Field>
            <Field label="Indirizzo di consegna" className="sm:col-span-2"><Input value={f.dest_address} onChange={(e) => setF({ ...f, dest_address: e.target.value })} /></Field>
            <Field label="Vettore"><PartyPicker role="carrier" value={f.carrier} onChange={(p) => setF({ ...f, carrier: p })} /></Field>
            <Field label="Note" className="sm:col-span-2"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
          </div>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {modal === 'add_doc' && (
        <Modal title="Aggiungi un documento" sub="Per un documento che la regola non prevede, solo per questo fascicolo." onClose={() => setModal(null)}
          footer={<><Button onClick={() => setModal(null)}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => act(`/shipments/${s.id}/docs`, { doc_type_id: Number(f.doc_type_id), moment: f.moment, mandatory: f.mandatory }, 'Documento aggiunto')}>Aggiungi</Button></>}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Documento" required className="sm:col-span-2"><Select value={f.doc_type_id} onChange={(e) => setF({ ...f, doc_type_id: e.target.value })}><option value="">Scegli…</option>{dm.data?.doc_types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
            <Field label="Quando serve"><Select value={f.moment} onChange={(e) => setF({ ...f, moment: e.target.value })}><option value="prima">Prima della partenza</option><option value="dopo">Dopo la partenza</option></Select></Field>
            <div className="pt-6"><Checkbox checked={f.mandatory} onChange={(v) => setF({ ...f, mandatory: v })} label="Obbligatorio" /></div>
          </div>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {modal === 'link' && (
        <Modal title="Collega DDT" sub={`DDT in uscita verso ${s.country_name} non ancora in un fascicolo.`} onClose={() => setModal(null)}
          footer={<><Button onClick={() => setModal(null)}>Annulla</Button><Button variant="primary" disabled={!f.ddt_ids.length} loading={a.busy} onClick={() => act(`/shipments/${s.id}/ddts`, { ddt_ids: f.ddt_ids }, 'DDT collegati')}>Collega</Button></>}>
          {!free.data ? <Loading /> : !free.data.length ? <Empty>Nessun DDT libero.</Empty> : <div className="flex flex-col gap-1.5">{free.data.map((d) => <Checkbox key={d.id} checked={f.ddt_ids.includes(d.id)} onChange={(v) => setF({ ...f, ddt_ids: v ? [...f.ddt_ids, d.id] : f.ddt_ids.filter((x: number) => x !== d.id) })} label={<>DDT <b>{d.number}</b> del {date(d.date)} · {d.counterpart}</>} />)}</div>}
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
    </Page>
  );
}
const InfoTile = ({ label, value, sub }: { label: string; value: ReactNode; sub?: string }) => (
  <div className="rounded-3xl bg-white p-4 shadow-[var(--shadow-card)]"><div className="text-[12px] font-semibold text-ink-3">{label}</div><div className="mt-1 text-[15px] font-bold">{value}</div>{sub && <div className="text-[12px] text-ink-3">{sub}</div>}</div>
);

// ====================================================================== Scadenze (§6.1)

export function ShipmentDeadlines() {
  const { meta } = useAuth();
  const dm = useDdtMeta();
  const [flt, setFlt] = useState({ site: '', country: '', doc_type_id: '' });
  const { data, loading, error } = useFetch<any>('/shipments/deadlines', flt);
  const KIND: Record<string, string> = { fattura: 'Fattura differita', contestato: 'Contestazione', prima: 'Prima della partenza', scadenza: 'Documento', validita: 'Documento non valido', vies: 'VIES' };
  return (
    <Page>
      <PageHeader icon={<CalendarClock size={21} />} title="Scadenze di DDT e spedizioni" sub="Fatture differite, documenti che mancano prima della partenza, prove dell'arrivo, Intrastat: in ordine di scadenza. Gli avvisi stanno qui e nella pagina iniziale, non arrivano per email." />
      <DdtNav />
      <div className="mb-4 flex flex-wrap gap-3">
        <Field label="Sede"><Select value={flt.site} onChange={(e) => setFlt({ ...flt, site: e.target.value })}><option value="">Tutte</option>{meta!.sites.map((s: any) => <option key={s.code} value={s.code}>{s.code}</option>)}</Select></Field>
        <Field label="Paese"><Select value={flt.country} onChange={(e) => setFlt({ ...flt, country: e.target.value })}><option value="">Tutti</option>{COUNTRIES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Documento"><Select value={flt.doc_type_id} onChange={(e) => setFlt({ ...flt, doc_type_id: e.target.value })}><option value="">Tutti</option>{dm.data?.doc_types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
      </div>
      {loading && !data ? <Loading /> : error ? <ErrorBox>{error}</ErrorBox> : data && (
        <Card title={`${n(data.counts.scaduti)} scaduti · ${n(data.counts.avvisi)} in arrivo`} pad={false}>
          {!data.items.length ? <Empty icon={<CheckCircle2 size={22} />}>Niente in scadenza.</Empty> : (
            <div className="overflow-x-auto"><table className="w-full text-[13.5px]">
              <thead><tr><Th>Stato</Th><Th>Scadenza</Th><Th>Cosa</Th><Th>Dettagli</Th></tr></thead>
              <tbody>{data.items.map((i: any, k: number) => (
                <tr key={k}>
                  <Td><Badge tone={i.state}>{i.state === 'scaduto' ? 'scaduto' : 'in arrivo'}</Badge></Td>
                  <Td className="num whitespace-nowrap">{i.due ? date(i.due) : '–'}</Td>
                  <Td><Link to={i.shipment_id ? `/spedizioni/${i.shipment_id}` : `/ddt/${i.ddt_id}`} className="font-semibold text-leaf-2 hover:underline">{i.title}</Link><div className="text-[12px] text-ink-3">{KIND[i.kind] ?? i.kind}</div></Td>
                  <Td className="text-ink-2">{i.detail}</Td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </Card>
      )}
    </Page>
  );
}

// ====================================================================== Regole per paese, causali, impostazioni (§4, §2.2)

const BASE_LABEL: Record<string, string> = { partenza: 'dalla partenza', arrivo: 'dall\'arrivo', data_documento: 'dalla data del documento', fine_mese: 'il giorno del mese dopo' };
const blankDoc = () => ({ doc_type_id: '', mandatory: true, moment: 'prima', base: '', days: '', next_month_day: '', internal: false, warn_days: '', who: '', notes: '' });

export function ShipmentRules() {
  const { user } = useAuth();
  const toast = useToast();
  const dm = useDdtMeta();
  const rules = useFetch<any[]>('/shipments/rules');
  const [rule, setRule] = useState<any>(null);
  const [caus, setCaus] = useState<any>(null);
  const [docType, setDocType] = useState<any>(null);
  const [set, setSet] = useState<any>(null);
  const a = useAction();
  const admin = !!user?.is_admin;
  const t = today();
  const describe = (d: any) => d.base === 'fine_mese' ? `entro il ${d.next_month_day} del mese dopo la partenza` : d.base ? `entro ${d.days ?? 0} giorni ${BASE_LABEL[d.base]}` : d.moment === 'prima' ? 'prima della partenza' : 'senza scadenza';
  const saveRule = () => a.run(async () => {
    const body = { ...rule, docs: rule.docs.filter((d: any) => d.doc_type_id).map((d: any) => ({ ...d, doc_type_id: Number(d.doc_type_id), base: d.base || null })) };
    const r = await api<{ id: number }>(rule.id ? `/shipments/rules/${rule.id}` : '/shipments/rules', { method: rule.id ? 'PUT' : 'POST', body });
    toast('Regola salvata'); setRule(null); rules.reload(); void r;
  });
  return (
    <Page>
      <PageHeader icon={<Scale size={21} />} title="Regole per paese" sub="Per ogni paese, quali documenti servono, prima o dopo la partenza, con quale scadenza. Una regola ha un periodo di validità: il fascicolo usa quella valida alla data di partenza."
        actions={admin && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setRule({ country: '', name: '', valid_from: t, valid_to: '', draft: false, notes: '', docs: [blankDoc()] })}>Nuova regola</Button>}
        help={<ul>
          <li>Le regole le cambia solo l'amministratore; ogni modifica resta nello storico (DDT-R21).</li>
          <li>Due regole dello stesso paese non possono avere periodi comuni (DDT-R11). Per un cambio di norme, chiudi la vecchia e aprine una nuova dal giorno dopo.</li>
          <li>«UE» vale per tutti i paesi dell'Unione che non hanno una regola propria.</li>
        </ul>} />
      <DdtNav />
      {!rules.data ? <Loading /> : (
        <div className="space-y-4">
          {rules.data.map((r) => {
            const active = r.valid_from <= t && (!r.valid_to || r.valid_to >= t);
            return (
              <Card key={r.id} title={<span className="flex flex-wrap items-center gap-2">{r.name} <span className="text-ink-3">({r.country})</span>{active && <Badge tone="attivo">in vigore</Badge>}{r.draft ? <Badge tone="preavviso">bozza</Badge> : null}</span>}
                sub={`Dal ${date(r.valid_from)}${r.valid_to ? ` al ${date(r.valid_to)}` : ''} · ${n(r.shipments)} fascicoli${r.notes ? ` · ${r.notes}` : ''}`}
                actions={admin && <Button size="sm" variant="ghost" onClick={() => setRule({ ...r, valid_to: r.valid_to ?? '', notes: r.notes ?? '', draft: !!r.draft, docs: r.docs.map((d: any) => ({ ...d, doc_type_id: String(d.doc_type_id), mandatory: !!d.mandatory, internal: !!d.internal, base: d.base ?? '', days: d.days ?? '', next_month_day: d.next_month_day ?? '', warn_days: d.warn_days ?? '', who: d.who ?? '', notes: d.notes ?? '' })) })}>Modifica</Button>} pad={false}>
                <div className="overflow-x-auto"><table className="w-full text-[13px]">
                  <thead><tr><Th>Documento</Th><Th>Quando</Th><Th>Scadenza</Th><Th>Chi lo fa</Th></tr></thead>
                  <tbody>{r.docs.map((d: any) => (
                    <tr key={d.id}><Td className="font-semibold">{d.type_name}{!d.mandatory && <span className="font-normal text-ink-3"> (facoltativo)</span>}</Td><Td>{d.moment === 'prima' ? 'Prima della partenza' : 'Dopo'}</Td><Td>{describe(d)}{d.internal ? ' (interna)' : ''}{d.warn_days ? <span className="text-ink-3"> · avviso {d.warn_days} gg prima</span> : null}</Td><Td className="text-ink-2">{d.who ?? '–'}{d.notes && <div className="text-[12px] text-ink-3">{d.notes}</div>}</Td></tr>
                  ))}</tbody>
                </table></div>
              </Card>
            );
          })}
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Causali dei DDT" sub="Quelle di sistema (vendita, trasferimento, acquisto…) muovono il magazzino; le altre sono solo un'etichetta" pad={false}
              actions={admin && <Button size="sm" icon={<Plus size={14} />} onClick={() => setCaus({ name: '', direction: 'uscita', active: true })}>Causale</Button>}>
              {dm.data?.causali.map((c) => (
                <div key={c.id} className={cx('flex items-center gap-3 border-b border-line/70 px-6 py-2.5 text-[13.5px] last:border-0', !c.active && 'text-ink-3 line-through')}>
                  <div className="flex-1"><b>{c.name}</b> <Badge tone={c.direction}>{c.direction}</Badge>{c.system ? <span className="ml-1 text-[12px] text-ink-3">di sistema</span> : null}</div>
                  {admin && <Button size="sm" variant="ghost" onClick={() => setCaus({ ...c, active: !!c.active })}>Modifica</Button>}
                </div>
              ))}
            </Card>
            <div className="space-y-4">
              <Card title="Tipi di documento" pad={false} actions={admin && <Button size="sm" icon={<Plus size={14} />} onClick={() => setDocType({ name: '', description: '' })}>Tipo</Button>}>
                <div className="flex flex-wrap gap-1.5 p-4 sm:px-6">{dm.data?.doc_types.map((d) => <Badge key={d.id}>{d.name}</Badge>)}</div>
              </Card>
              <Card title="Impostazioni" sub="Giorni per chiudere una contestazione sui DDT in ingresso e periodicità Intrastat">
                {dm.data && <div className="flex flex-wrap items-end gap-3">
                  <Field label="Giorni per la contestazione"><Input type="number" disabled={!admin} value={(set ?? dm.data.settings).contest_days} onChange={(e) => setSet({ ...(set ?? dm.data!.settings), contest_days: e.target.value })} /></Field>
                  <Field label="Intrastat"><Select disabled={!admin} value={(set ?? dm.data.settings).intrastat_period} onChange={(e) => setSet({ ...(set ?? dm.data!.settings), intrastat_period: e.target.value })}><option value="mensile">Mensile</option><option value="trimestrale">Trimestrale</option></Select></Field>
                  {admin && <Button disabled={!set} loading={a.busy} onClick={() => a.run(async () => { await api('/shipments/settings', { method: 'PUT', body: set }); toast('Impostazioni salvate'); setSet(null); dm.reload(); })}>Salva</Button>}
                </div>}
              </Card>
            </div>
          </div>
        </div>
      )}
      <div className="mt-3"><ErrorBox>{!rule && !caus && !docType ? a.error : null}</ErrorBox></div>
      {rule && (
        <Modal title={rule.id ? `Modifica «${rule.name}»` : 'Nuova regola'} sub="I fascicoli già creati tengono i documenti con cui sono nati." width="max-w-5xl" onClose={() => setRule(null)}
          footer={<><Button onClick={() => setRule(null)}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={saveRule}>Salva</Button></>}>
          <div className="grid gap-4 sm:grid-cols-4">
            <Field label="Paese" required hint="Sigla: NL, GB… o UE"><Input value={rule.country} onChange={(e) => setRule({ ...rule, country: e.target.value.toUpperCase() })} maxLength={2} /></Field>
            <Field label="Nome"><Input value={rule.name} onChange={(e) => setRule({ ...rule, name: e.target.value })} /></Field>
            <Field label="Valida dal" required><Input type="date" value={rule.valid_from} onChange={(e) => setRule({ ...rule, valid_from: e.target.value })} /></Field>
            <Field label="Valida al" hint="Vuoto = senza fine"><Input type="date" value={rule.valid_to} onChange={(e) => setRule({ ...rule, valid_to: e.target.value })} /></Field>
            <Field label="Note" className="sm:col-span-3"><Input value={rule.notes} onChange={(e) => setRule({ ...rule, notes: e.target.value })} /></Field>
            <div className="pt-6"><Checkbox checked={rule.draft} onChange={(v) => setRule({ ...rule, draft: v })} label="Bozza da confermare" /></div>
          </div>
          <div className="mt-4 space-y-2">
            {rule.docs.map((d: any, i: number) => {
              const setD = (patch: any) => setRule({ ...rule, docs: rule.docs.map((x: any, j: number) => (j === i ? { ...x, ...patch } : x)) });
              return (
                <div key={i} className="grid gap-2 rounded-2xl bg-paper p-3 md:grid-cols-6">
                  <Field label="Documento" className="md:col-span-2"><Select value={d.doc_type_id} onChange={(e) => setD({ doc_type_id: e.target.value })}><option value="">Scegli…</option>{dm.data?.doc_types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
                  <Field label="Quando"><Select value={d.moment} onChange={(e) => setD({ moment: e.target.value })}><option value="prima">Prima della partenza</option><option value="dopo">Dopo la partenza</option></Select></Field>
                  <Field label="Scadenza"><Select value={d.base} onChange={(e) => setD({ base: e.target.value })}><option value="">Nessuna</option>{Object.entries(BASE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
                  {d.base === 'fine_mese' ? <Field label="Giorno del mese dopo"><Input type="number" min={1} max={28} value={d.next_month_day} onChange={(e) => setD({ next_month_day: e.target.value })} /></Field> : <Field label="Giorni"><Input type="number" value={d.days} onChange={(e) => setD({ days: e.target.value })} disabled={!d.base} /></Field>}
                  <Field label="Avviso (gg prima)"><Input type="number" value={d.warn_days} onChange={(e) => setD({ warn_days: e.target.value })} /></Field>
                  <Field label="Chi lo fa" className="md:col-span-2"><Input value={d.who} onChange={(e) => setD({ who: e.target.value })} /></Field>
                  <Field label="Note" className="md:col-span-2"><Input value={d.notes} onChange={(e) => setD({ notes: e.target.value })} /></Field>
                  <div className="flex flex-wrap items-end gap-3 md:col-span-2">
                    <Checkbox checked={d.mandatory} onChange={(v) => setD({ mandatory: v })} label="Obbligatorio" />
                    <Checkbox checked={d.internal} onChange={(v) => setD({ internal: v })} label="Scadenza interna" />
                    <Button size="sm" variant="ghost" onClick={() => setRule({ ...rule, docs: rule.docs.filter((_: any, j: number) => j !== i) })}>Togli</Button>
                  </div>
                </div>
              );
            })}
            <Button size="sm" icon={<Plus size={14} />} onClick={() => setRule({ ...rule, docs: [...rule.docs, blankDoc()] })}>Documento</Button>
          </div>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {caus && (
        <Modal title={caus.id ? 'Modifica causale' : 'Nuova causale'} onClose={() => setCaus(null)}
          footer={<><Button onClick={() => setCaus(null)}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => a.run(async () => { await api(caus.id ? `/ddt/causali/${caus.id}` : '/ddt/causali', { method: caus.id ? 'PUT' : 'POST', body: caus }); toast('Causale salvata'); setCaus(null); dm.reload(); })}>Salva</Button></>}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nome" required><Input value={caus.name} onChange={(e) => setCaus({ ...caus, name: e.target.value })} /></Field>
            <Field label="Direzione"><Select value={caus.direction} disabled={!!caus.system} onChange={(e) => setCaus({ ...caus, direction: e.target.value })}><option value="uscita">In uscita</option><option value="ingresso">In ingresso</option></Select></Field>
            {caus.id && <div className="sm:col-span-2"><Checkbox checked={caus.active} onChange={(v) => setCaus({ ...caus, active: v })} label="Attiva" /></div>}
          </div>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {docType && (
        <Modal title="Nuovo tipo di documento" onClose={() => setDocType(null)}
          footer={<><Button onClick={() => setDocType(null)}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => a.run(async () => { await api('/shipments/doc-types', { body: docType }); toast('Tipo aggiunto'); setDocType(null); dm.reload(); })}>Salva</Button></>}>
          <div className="grid gap-4"><Field label="Nome" required><Input value={docType.name} onChange={(e) => setDocType({ ...docType, name: e.target.value })} /></Field><Field label="Descrizione"><Textarea value={docType.description} onChange={(e) => setDocType({ ...docType, description: e.target.value })} /></Field></div>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
    </Page>
  );
}

// ====================================================================== Anagrafica comune (§2.2, parco macchine §7.1)

const ROLE_LABEL: Record<string, string> = { supplier: 'Fornitore', customer: 'Cliente', carrier: 'Vettore', broker: 'Spedizioniere doganale' };
export function Parties() {
  const { can } = useAuth();
  const toast = useToast();
  const [flt, setFlt] = useState({ role: '', q: '', archived: '' });
  const list = useFetch<any[]>('/parties', flt);
  const [edit, setEdit] = useState<any>(null);
  const a = useAction();
  const editable = can('vettori');
  return (
    <Page>
      <PageHeader icon={<Users2 size={21} />} title="Clienti, fornitori e vettori" sub="Un'anagrafica sola per DDT, spedizioni e spese dei mezzi: lo stesso soggetto può avere più ruoli. La partita IVA non si ripete."
        actions={(editable || can('ddt') || can('spese_documenti')) && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setEdit({ name: '', vat: '', tax_code: '', address: '', country: 'IT', contacts: '', roles: [] })}>Nuovo</Button>} />
      <DdtNav />
      <Card pad={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-line p-4 sm:px-6">
          <Field label="Cerca" className="min-w-[200px] flex-1"><Input value={flt.q} onChange={(e) => setFlt({ ...flt, q: e.target.value })} placeholder="Nome o partita IVA" /></Field>
          <Field label="Ruolo"><Select value={flt.role} onChange={(e) => setFlt({ ...flt, role: e.target.value })}><option value="">Tutti</option>{Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <div className="pb-2"><Checkbox checked={flt.archived === '1'} onChange={(v) => setFlt({ ...flt, archived: v ? '1' : '' })} label="Anche gli archiviati" /></div>
        </div>
        {!list.data ? <Loading /> : !list.data.length ? <Empty>Nessun soggetto.</Empty> : (
          <div className="overflow-x-auto"><table className="w-full text-[13.5px]">
            <thead><tr><Th>Nome</Th><Th>Partita IVA</Th><Th>Paese</Th><Th>Ruoli</Th><Th>Contatti</Th><Th /></tr></thead>
            <tbody>{list.data.map((p) => (
              <tr key={p.id} className={cx(p.archived && 'text-ink-3')}>
                <Td className="font-semibold">{p.name}{p.address && <div className="text-[12px] font-normal text-ink-3">{p.address}</div>}</Td>
                <Td className="num">{p.vat ?? '–'}</Td>
                <Td>{countryName(p.country)}</Td>
                <Td><div className="flex flex-wrap gap-1">{p.roles.map((r: string) => <Badge key={r}>{ROLE_LABEL[r]}</Badge>)}</div></Td>
                <Td className="text-ink-2">{p.contacts ?? ''}</Td>
                <Td className="text-right">{editable && <Button size="sm" variant="ghost" onClick={() => setEdit({ ...p, vat: p.vat ?? '', tax_code: p.tax_code ?? '', address: p.address ?? '', contacts: p.contacts ?? '', archived: !!p.archived })}>Modifica</Button>}</Td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {edit && (
        <Modal title={edit.id ? edit.name : 'Nuovo soggetto'} sub={edit.id ? 'Un ruolo si toglie solo spuntando «togli i ruoli non selezionati».' : undefined} onClose={() => setEdit(null)}
          footer={<><Button onClick={() => setEdit(null)}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => a.run(async () => { await api(edit.id ? `/parties/${edit.id}` : '/parties', { method: edit.id ? 'PUT' : 'POST', body: edit }); toast('Salvato'); setEdit(null); list.reload(); })}>Salva</Button></>}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Ragione sociale" required className="sm:col-span-2"><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="Partita IVA" hint="Con il prefisso del paese per l'estero (NL…)"><Input value={edit.vat} onChange={(e) => setEdit({ ...edit, vat: e.target.value })} /></Field>
            <Field label="Codice fiscale"><Input value={edit.tax_code} onChange={(e) => setEdit({ ...edit, tax_code: e.target.value })} /></Field>
            <Field label="Indirizzo" className="sm:col-span-2"><Input value={edit.address} onChange={(e) => setEdit({ ...edit, address: e.target.value })} /></Field>
            <Field label="Paese"><Select value={edit.country} onChange={(e) => setEdit({ ...edit, country: e.target.value })}>{COUNTRIES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
            <Field label="Contatti"><Input value={edit.contacts} onChange={(e) => setEdit({ ...edit, contacts: e.target.value })} /></Field>
            <div className="flex flex-wrap gap-4 sm:col-span-2">{Object.entries(ROLE_LABEL).map(([k, v]) => <Checkbox key={k} checked={edit.roles.includes(k)} onChange={(x) => setEdit({ ...edit, roles: x ? [...edit.roles, k] : edit.roles.filter((r: string) => r !== k) })} label={v} />)}</div>
            {edit.id && <div className="flex flex-wrap gap-4 sm:col-span-2"><Checkbox checked={!!edit.remove_roles} onChange={(x) => setEdit({ ...edit, remove_roles: x })} label="Togli i ruoli non selezionati" /><Checkbox checked={edit.archived} onChange={(x) => setEdit({ ...edit, archived: x })} label="Archiviato" /></div>}
          </div>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
    </Page>
  );
}
