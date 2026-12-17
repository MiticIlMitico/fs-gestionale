// Parco macchine (docs/specifiche/specifiche-parco-macchine.md): elenco mezzi, scheda, scadenze e manutenzioni, impostazioni
import { useEffect, useMemo, useState, ReactNode } from 'react';
import { Link, NavLink, useNavigate, useParams } from 'react-router-dom';
import { Truck, Plus, Gauge, Wrench, CalendarClock, AlertTriangle, Settings2, Printer, Download, Receipt, BarChart3, MapPin, Power, History } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api, apiDownload } from '../lib/api';
import { n, eur, date, dateTime, today } from '../lib/format';
import {
  useFetch, PageHeader, Card, Field, Input, Select, Textarea, Button, ErrorBox, InfoBox, useAction, useToast, Th, Td, Loading, Empty, Modal, Badge, Tabs, Stat, Checkbox, FormSection, MenuButton, RequiredNote, cx,
} from '../components/ui';
import { FilePick, AttachmentLink, Uploaded } from '../components/files';

export type FleetMeta = {
  categories: { id: number; name: string; type: 'MZ' | 'AT'; active: number; vehicles: number }[];
  expense_categories: { id: number; name: string; code: string | null; active: number }[];
  general_categories: { id: number; name: string; code: string | null; active: number }[];
  deadline_types: { id: number; name: string; months: number | null; lead_days: number; notes: string | null; active: number }[];
  templates: { id: number; name: string; category_id: number | null; category_name: string | null; items: any[] }[];
  settings: { no_reading_days: number; jump_km_day: number; jump_hours_day: number };
  status_label: Record<string, string>; job_types: Record<string, string>; fuels: string[]; ownership: Record<string, string>; priorities: string[]; doc_types: Record<string, string>;
};
export const useFleetMeta = () => useFetch<FleetMeta>('/fleet/meta');
const unitLabel = (u: string) => (u === 'km' ? 'km' : 'h');
export const vLabel = (v: { code: string; internal_name?: string | null; description?: string | null }) => `${v.code} · ${v.internal_name || v.description}`;
const STATE_TXT: Record<string, string> = { scaduto: 'Scaduto', preavviso: 'In preavviso', ok: 'In regola' };

/** Le sezioni del parco macchine, come schede in alto in ogni pagina */
export function FleetNav() {
  const { can } = useAuth();
  const links = [
    { to: '/parco-macchine', label: 'Mezzi', end: true, show: true },
    { to: '/parco-macchine/scadenze', label: 'Scadenze e manutenzioni', show: true },
    { to: '/parco-macchine/spese', label: 'Spese', show: can('spese_documenti') || can('mezzi_costi') || can('mezzi_storni') },
    { to: '/parco-macchine/costi', label: 'Costi', show: can('mezzi_costi') || can('mezzi_trimestre') },
    { to: '/parco-macchine/impostazioni', label: 'Impostazioni', show: true },
  ];
  return (
    <div className="no-print mb-5 inline-flex max-w-full gap-1 overflow-x-auto rounded-full bg-paper-2 p-1 scroll-thin">
      {links.filter((l) => l.show).map((l) => (
        <NavLink key={l.to} to={l.to} end={l.end} className={({ isActive }) => cx('whitespace-nowrap rounded-full px-3.5 py-1.5 text-[13px] font-semibold', isActive ? 'bg-white text-ink shadow-sm' : 'text-ink-3 hover:text-ink')}>{l.label}</NavLink>
      ))}
    </div>
  );
}
const Page = ({ children }: { children: ReactNode }) => <div className="mx-auto max-w-[1240px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">{children}</div>;
const StateBadge = ({ s }: { s: string }) => <Badge tone={s === 'ok' ? 'attivo' : s}>{STATE_TXT[s] ?? s}</Badge>;

// ====================================================================== Elenco mezzi

export default function Fleet() {
  const { meta, can } = useAuth();
  const fm = useFleetMeta();
  const [flt, setFlt] = useState({ q: '', site: '', category_id: '', status: '', closed: '' });
  const list = useFetch<any[]>('/fleet/vehicles', flt);
  const agenda = useFetch<any>('/fleet/agenda');
  const [adding, setAdding] = useState(false);
  const c = agenda.data?.counts;
  return (
    <Page>
      <PageHeader
        icon={<Truck size={21} />}
        title="Parco macchine"
        sub="Mezzi e attrezzature dell'azienda: letture del contatore, manutenzioni, scadenze, spese e costi per sede."
        actions={can('mezzi_anagrafica') && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setAdding(true)}>Nuovo mezzo</Button>}
        help={<ul>
          <li>Ogni mezzo ha un <b>codice</b> (MZ-001 per i mezzi, AT-001 per le attrezzature) che non cambia e non si riusa.</li>
          <li>Il contatore è a <b>km</b> oppure a <b>ore</b>. Le letture servono per le manutenzioni e per il costo al km o all'ora.</li>
          <li>Un mezzo venduto, rottamato o restituito resta in archivio con tutta la sua storia: spunta «Mostra anche i chiusi».</li>
        </ul>}
      />
      <FleetNav />
      {c && (
        <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Link to="/parco-macchine/scadenze"><Stat label="Scaduti" value={n(c.scadute)} tone={c.scadute ? 'rust' : undefined} sub="manutenzioni e scadenze" icon={<AlertTriangle size={16} />} /></Link>
          <Link to="/parco-macchine/scadenze"><Stat label="In preavviso" value={n(c.preavviso)} tone={c.preavviso ? 'clay' : undefined} sub="da programmare" icon={<CalendarClock size={16} />} /></Link>
          <Link to="/parco-macchine/scadenze"><Stat label="Interventi da fare" value={n(c.todos)} sub={c.urgenti ? `${n(c.urgenti)} urgenti` : 'nessuno urgente'} icon={<Wrench size={16} />} /></Link>
          <Link to="/parco-macchine/scadenze"><Stat label="Fermi" value={n(c.fermi)} sub={`${n(c.senza_letture)} senza letture recenti`} icon={<Power size={16} />} /></Link>
        </div>
      )}
      <Card pad={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-line p-4 sm:px-6">
          <Field label="Cerca" className="min-w-[200px] flex-1"><Input value={flt.q} onChange={(e) => setFlt({ ...flt, q: e.target.value })} placeholder="Codice, nome, targa, telaio" /></Field>
          <Field label="Sede"><Select value={flt.site} onChange={(e) => setFlt({ ...flt, site: e.target.value })}><option value="">Tutte</option>{meta!.sites.map((s: any) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</Select></Field>
          <Field label="Categoria"><Select value={flt.category_id} onChange={(e) => setFlt({ ...flt, category_id: e.target.value })}><option value="">Tutte</option>{fm.data?.categories.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
          <Field label="Stato"><Select value={flt.status} onChange={(e) => setFlt({ ...flt, status: e.target.value })}><option value="">Tutti</option><option value="attivo">Attivi</option><option value="fermo">Fermi</option></Select></Field>
          <div className="pb-2"><Checkbox checked={flt.closed === '1'} onChange={(v) => setFlt({ ...flt, closed: v ? '1' : '' })} label="Mostra anche i chiusi" /></div>
        </div>
        {list.loading && !list.data ? <Loading /> : list.error ? <div className="p-6"><ErrorBox>{list.error}</ErrorBox></div> : !list.data?.length ? <Empty icon={<Truck size={22} />}>Nessun mezzo{flt.q || flt.site || flt.category_id || flt.status ? ' con questi filtri' : ': inserisci il primo con «Nuovo mezzo»'}.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13.5px]">
              <thead><tr><Th>Codice</Th><Th>Mezzo</Th><Th>Categoria</Th><Th>Sede</Th><Th>Targa</Th><Th className="text-right">Contatore</Th><Th>Stato</Th><Th>Avvisi</Th></tr></thead>
              <tbody>
                {list.data.map((v) => (
                  <tr key={v.id} className="hover:bg-paper/60">
                    <Td><Link to={`/parco-macchine/${v.code}`} className="num font-bold text-leaf-2 hover:underline">{v.code}</Link></Td>
                    <Td><div className="font-semibold">{v.internal_name || v.description}</div>{v.internal_name && <div className="text-[12px] text-ink-3">{v.description}</div>}</Td>
                    <Td>{v.category_name}</Td>
                    <Td>{v.site_code}</Td>
                    <Td className="num">{v.plate ?? '–'}</Td>
                    <Td className="num text-right">{v.current ? <>{n(v.current.value)} {unitLabel(v.unit)}<div className="text-[11.5px] text-ink-3">{date(v.current.date)}</div></> : '–'}</Td>
                    <Td><Badge tone={v.status}>{fm.data?.status_label[v.status] ?? v.status}</Badge></Td>
                    <Td>
                      <div className="flex flex-wrap gap-1">
                        {v.alerts.scadute > 0 && <Badge tone="scaduto">{v.alerts.scadute} scadut{v.alerts.scadute === 1 ? 'o' : 'i'}</Badge>}
                        {v.alerts.preavviso > 0 && <Badge tone="preavviso">{v.alerts.preavviso} in preavviso</Badge>}
                        {v.alerts.todos > 0 && <Badge tone="programmato">{v.alerts.todos} da fare</Badge>}
                      </div>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {adding && fm.data && <VehicleForm meta={fm.data} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); list.reload(); fm.reload(); }} />}
    </Page>
  );
}

// ====================================================================== Nuovo mezzo / modifica

const blankVehicle = () => ({
  type: 'MZ', category_id: '', description: '', internal_name: '', site_code: 'IT-001', unit: 'ore', reading_date: today(), reading_value: '', plated: false, plate: '',
  chassis: '', brand: '', model: '', year: '', registration_date: '', fuel: '', power_kw: '', capacity_kg: '', mass_kg: '', tank_l: '', tyres: '', tech_notes: '',
  entry_date: '', ownership: '', supplier_name: '', purchase_price: '', purchase_doc: '', lease_company: '', lease_installment: '', lease_period: '', lease_end: '', template_id: '',
});

function VehicleForm({ meta, vehicle, onClose, onSaved }: { meta: FleetMeta; vehicle?: any; onClose: () => void; onSaved: (code: string) => void }) {
  const { meta: m } = useAuth();
  const toast = useToast();
  const edit = !!vehicle;
  const [f, setF] = useState<any>(() => (edit ? { ...blankVehicle(), ...Object.fromEntries(Object.entries(vehicle).map(([k, v]) => [k, v ?? ''])), plated: !!vehicle.plated, supplier_name: vehicle.supplier_name ?? '' } : blankVehicle()));
  const a = useAction();
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e?.target ? e.target.value : e });
  const cats = meta.categories.filter((c) => c.type === f.type && (c.active || String(c.id) === String(f.category_id)));
  const save = () => a.run(async () => {
    const body: any = { ...f };
    for (const k of Object.keys(body)) if (body[k] === '') body[k] = null;
    if (!body.plated) body.plate = null;
    if (edit) {
      for (const k of ['type', 'site_code', 'reading_date', 'reading_value', 'template_id', 'code', 'id', 'seq', 'status', 'current', 'alerts', 'site_code', 'category_name', 'supplier_name']) delete body[k];
      if (f.supplier_name !== (vehicle.supplier_name ?? '')) body.supplier_name = f.supplier_name || null;
      await api(`/fleet/vehicles/${vehicle.id}`, { method: 'PUT', body });
      toast('Scheda aggiornata');
      onSaved(vehicle.code);
    } else {
      const r = await api<{ code: string }>('/fleet/vehicles', { body });
      toast(`Creato ${r.code}`);
      onSaved(r.code);
    }
  });
  return (
    <Modal title={edit ? `Modifica ${vehicle.code}` : 'Nuovo mezzo o attrezzatura'} sub={edit ? 'Le modifiche restano nello storico del mezzo.' : 'Bastano i campi con l\'asterisco: il resto si completa quando serve (PM-R2).'} onClose={onClose} width="max-w-3xl"
      footer={<><Button onClick={onClose}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={save}>{edit ? 'Salva' : 'Crea'}</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {!edit && <Field label="Tipo" required><Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value, category_id: '', unit: e.target.value === 'AT' ? 'ore' : f.unit })}><option value="MZ">Mezzo semovente (MZ)</option><option value="AT">Attrezzatura (AT)</option></Select></Field>}
        <Field label="Categoria" required><Select value={String(f.category_id)} onChange={set('category_id')}><option value="">Scegli…</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        <Field label="Descrizione" required hint="Marca e modello, o un testo libero"><Input value={f.description} onChange={set('description')} /></Field>
        <Field label="Nome interno" hint="Es. «trattore grande»"><Input value={f.internal_name} onChange={set('internal_name')} /></Field>
        {!edit && <>
          <Field label="Sede assegnata" required><Select value={f.site_code} onChange={set('site_code')}>{m!.sites.filter((s: any) => !s.archived).map((s: any) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</Select></Field>
          <Field label="Contatore" required hint="Uno solo: km oppure ore"><Select value={f.unit} onChange={set('unit')}><option value="ore">Ore (contaore)</option><option value="km">Chilometri</option></Select></Field>
          <Field label="Data della lettura iniziale" required><Input type="date" value={f.reading_date} max={today()} onChange={set('reading_date')} /></Field>
          <Field label={`Lettura iniziale (${unitLabel(f.unit)})`} required hint="Anche 0"><Input type="number" min={0} inputMode="decimal" value={f.reading_value} onChange={set('reading_value')} /></Field>
          <Field label="Piano di manutenzione" hint="Copia le voci di un modello; poi si modificano sul mezzo"><Select value={String(f.template_id)} onChange={set('template_id')}><option value="">Nessuno per ora</option>{meta.templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
        </>}
        {edit && f.unit && <InfoBox>Il contatore è a <b>{f.unit === 'km' ? 'chilometri' : 'ore'}</b>. Si cambia solo se non ci sono letture oltre quella iniziale (PM-R6).</InfoBox>}
        <div className="sm:col-span-2 grid gap-4 sm:grid-cols-2">
          <div className="pt-6"><Checkbox checked={f.plated} onChange={(v) => setF({ ...f, plated: v })} label="Targato" /></div>
          {f.plated && <Field label="Targa" hint="Senza spazi o con, è lo stesso"><Input value={f.plate} onChange={set('plate')} className="uppercase" /></Field>}
        </div>
      </div>
      <div className="mt-4 space-y-2">
        <FormSection title="Dati tecnici" sub="Telaio, anno, alimentazione, potenza…">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Marca"><Input value={f.brand} onChange={set('brand')} /></Field>
            <Field label="Modello"><Input value={f.model} onChange={set('model')} /></Field>
            <Field label="Anno"><Input type="number" value={f.year} onChange={set('year')} /></Field>
            <Field label="Telaio"><Input value={f.chassis} onChange={set('chassis')} /></Field>
            <Field label="Immatricolazione"><Input type="date" value={f.registration_date} onChange={set('registration_date')} /></Field>
            <Field label="Alimentazione"><Select value={f.fuel} onChange={set('fuel')}><option value="">–</option>{meta.fuels.map((x) => <option key={x} value={x}>{x}</option>)}</Select></Field>
            <Field label="Potenza (kW)"><Input type="number" value={f.power_kw} onChange={set('power_kw')} /></Field>
            <Field label="Portata (kg)"><Input type="number" value={f.capacity_kg} onChange={set('capacity_kg')} /></Field>
            <Field label="Serbatoio (l)"><Input type="number" value={f.tank_l} onChange={set('tank_l')} /></Field>
            <Field label="Pneumatici" className="sm:col-span-3"><Input value={f.tyres} onChange={set('tyres')} /></Field>
            <Field label="Note tecniche" className="sm:col-span-3"><Textarea value={f.tech_notes} onChange={set('tech_notes')} /></Field>
          </div>
        </FormSection>
        <FormSection title="Acquisto e possesso" sub="Per i mezzi già in azienda si può lasciare vuoto">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="In azienda dal"><Input type="date" value={f.entry_date} onChange={set('entry_date')} /></Field>
            <Field label="Possesso"><Select value={f.ownership} onChange={set('ownership')}><option value="">–</option>{Object.entries(meta.ownership).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
            <Field label="Fornitore"><Input value={f.supplier_name} onChange={set('supplier_name')} /></Field>
            <Field label="Prezzo d'acquisto (€)"><Input type="number" value={f.purchase_price} onChange={set('purchase_price')} /></Field>
            <Field label="Documento d'acquisto"><Input value={f.purchase_doc} onChange={set('purchase_doc')} /></Field>
            {(f.ownership === 'leasing' || f.ownership === 'noleggio') && <>
              <Field label="Società"><Input value={f.lease_company} onChange={set('lease_company')} /></Field>
              <Field label="Rata (€)"><Input type="number" value={f.lease_installment} onChange={set('lease_installment')} /></Field>
              <Field label="Periodicità della rata"><Input value={f.lease_period} onChange={set('lease_period')} placeholder="mensile, trimestrale…" /></Field>
              <Field label="Fine contratto"><Input type="date" value={f.lease_end} onChange={set('lease_end')} /></Field>
            </>}
          </div>
        </FormSection>
      </div>
      <RequiredNote className="mt-3" />
      <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
    </Modal>
  );
}

// ====================================================================== Scheda mezzo

type Tab = 'scheda' | 'letture' | 'manutenzione' | 'scadenze' | 'costi' | 'storico';

export function VehicleDetail() {
  const { code } = useParams();
  const nav = useNavigate();
  const { can } = useAuth();
  const fm = useFleetMeta();
  const { data, loading, error, reload } = useFetch<any>(`/fleet/vehicles/${code}`);
  const [tab, setTab] = useState<Tab>('scheda');
  const [modal, setModal] = useState<string | null>(null);
  if (loading && !data) return <Page><Loading /></Page>;
  if (error) return <Page><ErrorBox>{error}</ErrorBox></Page>;
  if (!data || !fm.data) return <Page><Loading /></Page>;
  const v = data.vehicle;
  const closed = ['venduto', 'rottamato', 'restituito'].includes(v.status);
  const done = () => { setModal(null); reload(); };
  const open = data.todos.filter((t: any) => ['aperto', 'programmato'].includes(t.status));
  const menu = [
    can('mezzi_anagrafica') && { id: 'edit', label: 'Modifica la scheda', onSelect: () => setModal('edit') },
    can('mezzi_chiusura') && !closed && { id: 'site', label: 'Cambia sede', icon: <MapPin size={15} />, onSelect: () => setModal('site') },
    !closed && v.status === 'attivo' && { id: 'fermo', label: 'Metti fermo', onSelect: () => setModal('fermo') },
    !closed && v.status === 'fermo' && { id: 'attivo', label: 'Rimetti attivo', onSelect: () => setModal('attivo') },
    can('mezzi_chiusura') && !closed && { id: 'chiudi', label: 'Vendita, rottamazione o restituzione', danger: true, onSelect: () => setModal('chiudi') },
  ].filter(Boolean) as any[];
  return (
    <Page>
      <PageHeader
        icon={<Truck size={21} />}
        crumbs={<Link to="/parco-macchine" className="hover:underline">Parco macchine</Link>}
        title={<span className="flex flex-wrap items-center gap-3"><span className="num">{v.code}</span><span className="text-ink-2">{v.internal_name || v.description}</span><Badge tone={v.status}>{fm.data.status_label[v.status]}</Badge></span>}
        sub={`${v.category_name} · sede ${v.site_code}${v.plate ? ` · targa ${v.plate}` : ''} · contatore ${v.current ? `${n(v.current.value)} ${unitLabel(v.unit)} al ${date(v.current.date)}` : '–'}`}
        actions={!closed && <>
          {can('mezzi_letture') && <Button icon={<Gauge size={16} />} onClick={() => setModal('lettura')}>Lettura</Button>}
          {can('mezzi_guasti') && <Button icon={<AlertTriangle size={16} />} onClick={() => setModal('guasto')}>Guasto</Button>}
          {can('mezzi_interventi') && <Button variant="primary" icon={<Wrench size={16} />} onClick={() => setModal('intervento')}>Intervento fatto</Button>}
          {menu.length > 0 && <MenuButton label="Altro" items={menu} />}
        </>}
      />
      {closed && <div className="mb-4"><InfoBox tone="amber">Mezzo {v.status} dal {date(v.closed_on)}: resta in archivio con tutta la storia, ma non accetta nuove registrazioni (PM-R4).</InfoBox></div>}
      <div className="mb-4">
        <Tabs value={tab} onChange={setTab} tabs={[
          { id: 'scheda', label: 'Scheda' },
          { id: 'letture', label: 'Letture', count: data.readings.length },
          { id: 'manutenzione', label: 'Manutenzione', count: open.length || undefined },
          { id: 'scadenze', label: 'Scadenze', count: data.deadlines.filter((d: any) => d.status === 'aperta').length || undefined },
          ...(data.can_see_costs ? [{ id: 'costi' as Tab, label: 'Spese e costi' }] : []),
          { id: 'storico', label: 'Storico' },
        ]} />
      </div>
      {tab === 'scheda' && <VehicleCard data={data} meta={fm.data} onChange={reload} />}
      {tab === 'letture' && <ReadingsTab data={data} onChange={reload} onAdd={() => setModal('lettura')} onReplace={() => setModal('sostituzione')} />}
      {tab === 'manutenzione' && <MaintenanceTab data={data} meta={fm.data} onChange={reload} />}
      {tab === 'scadenze' && <DeadlinesTab data={data} meta={fm.data} onChange={reload} />}
      {tab === 'costi' && <VehicleCostsTab v={v} />}
      {tab === 'storico' && <HistoryTab data={data} />}

      {modal === 'edit' && <VehicleForm meta={fm.data} vehicle={v} onClose={() => setModal(null)} onSaved={done} />}
      {modal === 'lettura' && <ReadingModal v={v} onClose={() => setModal(null)} onDone={done} />}
      {modal === 'sostituzione' && <CounterModal v={v} onClose={() => setModal(null)} onDone={done} />}
      {modal === 'guasto' && <FaultModal v={v} meta={fm.data} onClose={() => setModal(null)} onDone={done} />}
      {modal === 'intervento' && <JobModal data={data} meta={fm.data} onClose={() => setModal(null)} onDone={done} />}
      {modal === 'site' && <SiteModal v={v} onClose={() => setModal(null)} onDone={done} />}
      {(modal === 'fermo' || modal === 'attivo' || modal === 'chiudi') && <StatusModal v={v} mode={modal} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); if (modal === 'chiudi') nav(`/parco-macchine/${v.code}`); }} />}
    </Page>
  );
}

const KV = ({ k, v }: { k: string; v: ReactNode }) => (v == null || v === false || v === '' || v === '–' ? null : <div className="flex justify-between gap-4 border-b border-line/70 py-2 text-[13.5px] last:border-0"><span className="text-ink-3">{k}</span><span className="text-right font-medium">{v}</span></div>);

function VehicleCard({ data, meta, onChange }: { data: any; meta: FleetMeta; onChange: () => void }) {
  const v = data.vehicle;
  const { can } = useAuth();
  const toast = useToast();
  const [file, setFile] = useState<Uploaded | null>(null);
  const [kind, setKind] = useState('libretto');
  const a = useAction();
  const attach = () => a.run(async () => {
    await api(`/fleet/vehicles/${v.id}/attachments`, { body: { url: file!.url, kind } });
    setFile(null);
    toast('Allegato salvato');
    onChange();
  });
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="Anagrafica" className="lg:col-span-2">
        <div className="grid gap-x-8 sm:grid-cols-2">
          <div>
            <KV k="Tipo" v={v.type === 'MZ' ? 'Mezzo semovente' : 'Attrezzatura'} />
            <KV k="Descrizione" v={v.description} />
            <KV k="Marca e modello" v={[v.brand, v.model].filter(Boolean).join(' ')} />
            <KV k="Anno" v={v.year} />
            <KV k="Targa" v={v.plate} />
            <KV k="Telaio" v={v.chassis} />
            <KV k="Immatricolazione" v={v.registration_date && date(v.registration_date)} />
            <KV k="Alimentazione" v={v.fuel} />
            <KV k="Potenza" v={v.power_kw && `${n(v.power_kw)} kW`} />
            <KV k="Portata" v={v.capacity_kg && `${n(v.capacity_kg)} kg`} />
            <KV k="Serbatoio" v={v.tank_l && `${n(v.tank_l)} l`} />
            <KV k="Pneumatici" v={v.tyres} />
          </div>
          <div>
            <KV k="Contatore" v={v.unit === 'km' ? 'Chilometri' : 'Ore'} />
            <KV k="In azienda dal" v={v.entry_date && date(v.entry_date)} />
            <KV k="Possesso" v={meta.ownership[v.ownership]} />
            <KV k="Fornitore" v={v.supplier_name} />
            <KV k="Prezzo d'acquisto" v={v.purchase_price != null && eur(v.purchase_price)} />
            <KV k="Documento d'acquisto" v={v.purchase_doc} />
            <KV k="Società di leasing/noleggio" v={v.lease_company} />
            <KV k="Rata" v={v.lease_installment != null && `${eur(v.lease_installment)}${v.lease_period ? ` ${v.lease_period}` : ''}`} />
            <KV k="Fine contratto" v={v.lease_end && date(v.lease_end)} />
            <KV k="Note tecniche" v={v.tech_notes} />
          </div>
        </div>
      </Card>
      <div className="space-y-4">
        <Card title="Sede assegnata">
          {data.sites.map((s: any) => <div key={s.id} className="flex justify-between border-b border-line/70 py-2 text-[13.5px] last:border-0"><b>{s.site_code}</b><span className="text-ink-3">dal {date(s.from_date)}{s.to_date ? ` al ${date(s.to_date)}` : ''}</span></div>)}
        </Card>
        <Card title="Stati">
          {data.states.map((s: any) => (
            <div key={s.id} className="border-b border-line/70 py-2 text-[13px] last:border-0">
              <div className="flex justify-between"><Badge tone={s.status}>{meta.status_label[s.status]}</Badge><span className="text-ink-3">dal {date(s.from_date)}{s.to_date ? ` al ${date(s.to_date)}` : ''}</span></div>
              {s.reason && <div className="mt-1 text-ink-2">{s.reason}</div>}
              {s.data?.buyer && <div className="mt-1 text-ink-2">Acquirente: {s.data.buyer}{s.data.price != null ? ` · ${eur(s.data.price)}` : ''}</div>}
            </div>
          ))}
        </Card>
        <Card title="Documenti" sub="Libretto, carta di circolazione, polizza, contratto, foto">
          <div className="flex flex-wrap gap-1.5">{data.attachments.length ? data.attachments.map((x: any) => <AttachmentLink key={x.id} a={x} />) : <span className="text-[13px] text-ink-3">Nessun documento</span>}</div>
          {can('mezzi_anagrafica') && (
            <div className="mt-3 space-y-2">
              <div className="grid grid-cols-[1fr_auto] gap-2">
                <Select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Tipo di documento">{['libretto', 'carta di circolazione', 'polizza', 'contratto', 'foto', 'altro'].map((k) => <option key={k} value={k}>{k}</option>)}</Select>
                <Button size="sm" disabled={!file} loading={a.busy} onClick={attach}>Salva</Button>
              </div>
              <FilePick value={file} onChange={setFile} label="Allega un file" />
              <ErrorBox>{a.error}</ErrorBox>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

function ReadingsTab({ data, onChange, onAdd, onReplace }: { data: any; onChange: () => void; onAdd: () => void; onReplace: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const v = data.vehicle;
  const [rev, setRev] = useState<any>(null);
  const [reason, setReason] = useState('');
  const a = useAction();
  const ORIGIN: Record<string, string> = { iniziale: 'Iniziale', manuale: 'A mano', intervento: 'Da intervento', rifornimento: 'Da rifornimento', sostituzione: 'Sostituzione contatore' };
  const closed = ['venduto', 'rottamato', 'restituito'].includes(v.status);
  return (
    <Card title="Letture del contatore" sub="Una lettura sbagliata non si cancella: si storna (resta visibile) e se ne inserisce una giusta."
      actions={can('mezzi_letture') && !closed && <><Button size="sm" onClick={onReplace}>Sostituzione contatore</Button><Button size="sm" variant="primary" onClick={onAdd}>Nuova lettura</Button></>} pad={false}>
      <div className="overflow-x-auto">
        <table className="w-full text-[13.5px]">
          <thead><tr><Th>Data</Th><Th className="text-right">Valore</Th><Th>Origine</Th><Th>Note</Th><Th>Chi</Th><Th /></tr></thead>
          <tbody>
            {data.readings.map((r: any) => (
              <tr key={r.id} className={cx(r.reversed_at && 'text-ink-3 line-through')}>
                <Td>{date(r.date)}</Td>
                <Td className="num text-right font-semibold">{n(r.value)} {unitLabel(v.unit)}{r.origin === 'sostituzione' && <div className="text-[12px] font-normal text-ink-3">nuovo: {n(r.new_value)}</div>}</Td>
                <Td>{ORIGIN[r.origin] ?? r.origin}</Td>
                <Td className="max-w-[260px] text-ink-2">{r.reversed_at ? `Stornata: ${r.reversed_reason}` : r.notes}</Td>
                <Td className="text-ink-3">{r.user_name}</Td>
                <Td className="text-right">{can('mezzi_letture') && !r.reversed_at && !['iniziale', 'intervento'].includes(r.origin) && <Button size="sm" variant="ghost" onClick={() => { setRev(r); setReason(''); }}>Storna</Button>}</Td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rev && (
        <Modal title={`Storna la lettura del ${date(rev.date)}`} onClose={() => setRev(null)} footer={<><Button onClick={() => setRev(null)}>Annulla</Button><Button variant="danger" loading={a.busy} onClick={() => a.run(async () => { await api(`/fleet/readings/${rev.id}/reverse`, { body: { reason } }); toast('Lettura stornata'); setRev(null); onChange(); })}>Storna</Button></>}>
          <Field label="Motivo" required><Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Es. valore scritto male" /></Field>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
    </Card>
  );
}

function ReadingModal({ v, onClose, onDone }: { v: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ date: today(), value: '', notes: '' });
  const [confirm, setConfirm] = useState<string | null>(null);
  const a = useAction();
  const save = (ok = false) => a.run(async () => {
    try {
      const r = await api<{ created_todos: number }>(`/fleet/vehicles/${v.id}/readings`, { body: { ...f, confirm: ok } });
      toast(r.created_todos ? `Lettura salvata · ${r.created_todos === 1 ? 'nuovo intervento da fare' : `${r.created_todos} interventi da fare`} dal piano` : 'Lettura salvata');
      onDone();
    } catch (e: any) {
      if (e.status === 409) { setConfirm(e.message); return; }
      throw e;
    }
  });
  return (
    <Modal title={`Lettura di ${v.code}`} sub={v.current ? `Ultima: ${n(v.current.value)} ${unitLabel(v.unit)} il ${date(v.current.date)}` : undefined} onClose={onClose}
      footer={<><Button onClick={onClose}>Annulla</Button>{confirm ? <Button variant="primary" loading={a.busy} onClick={() => save(true)}>Il valore è giusto, salva</Button> : <Button variant="primary" loading={a.busy} onClick={() => save()}>Salva</Button>}</>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Data" required><Input type="date" max={today()} value={f.date} onChange={(e) => { setF({ ...f, date: e.target.value }); setConfirm(null); }} /></Field>
        <Field label={`Valore (${unitLabel(v.unit)})`} required><Input type="number" min={0} inputMode="decimal" autoFocus value={f.value} onChange={(e) => { setF({ ...f, value: e.target.value }); setConfirm(null); }} /></Field>
        <Field label="Note" className="sm:col-span-2"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
      {confirm && <div className="mt-3"><InfoBox tone="amber">{confirm}</InfoBox></div>}
      <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
    </Modal>
  );
}

function CounterModal({ v, onClose, onDone }: { v: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ date: today(), old_final: '', new_start: '0', notes: '' });
  const a = useAction();
  return (
    <Modal title="Sostituzione o azzeramento del contatore" sub="Il software continua a contare l'uso del mezzo sommando il vecchio e il nuovo contatore." onClose={onClose}
      footer={<><Button onClick={onClose}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => a.run(async () => { await api(`/fleet/vehicles/${v.id}/counter`, { body: f }); toast('Sostituzione registrata'); onDone(); })}>Registra</Button></>}>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Data" required><Input type="date" max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Valore finale del vecchio" required><Input type="number" value={f.old_final} onChange={(e) => setF({ ...f, old_final: e.target.value })} /></Field>
        <Field label="Valore iniziale del nuovo" required><Input type="number" value={f.new_start} onChange={(e) => setF({ ...f, new_start: e.target.value })} /></Field>
        <Field label="Note" className="sm:col-span-3"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Es. contaore sostituito dall'officina" /></Field>
      </div>
      <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
    </Modal>
  );
}

function FaultModal({ v, meta, onClose, onDone }: { v: any; meta: FleetMeta; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ description: '', priority: 'normale', date: today(), set_fermo: false, expected_end: '' });
  const a = useAction();
  return (
    <Modal title={`Guasto o anomalia su ${v.code}`} onClose={onClose}
      footer={<><Button onClick={onClose}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => a.run(async () => { await api('/fleet/faults', { body: { ...f, vehicle_id: v.id, expected_end: f.expected_end || undefined } }); toast('Guasto registrato tra gli interventi da fare'); onDone(); })}>Registra</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Descrizione" required className="sm:col-span-2"><Textarea autoFocus value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label="Priorità"><Select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>{meta.priorities.map((p) => <option key={p} value={p}>{p}</option>)}</Select></Field>
        <Field label="Data"><Input type="date" max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        {v.status === 'attivo' && <div className="sm:col-span-2"><Checkbox checked={f.set_fermo} onChange={(x) => setF({ ...f, set_fermo: x })} label="Il mezzo è fermo da questa data" /></div>}
        {f.set_fermo && <Field label="Fine prevista del fermo"><Input type="date" value={f.expected_end} onChange={(e) => setF({ ...f, expected_end: e.target.value })} /></Field>}
      </div>
      <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
    </Modal>
  );
}

function JobModal({ data, meta, onClose, onDone, todoId }: { data: any; meta: FleetMeta; onClose: () => void; onDone: () => void; todoId?: number }) {
  const v = data.vehicle;
  const toast = useToast();
  const open = data.todos.filter((t: any) => ['aperto', 'programmato'].includes(t.status));
  const [f, setF] = useState<any>({ date: today(), reading: '', type: 'ordinaria', workshop_kind: 'interna', supplier_name: '', description: '', parts: '', labour_hours: '', down_from: '', down_to: '', plan_item_ids: [] as number[], todo_ids: todoId ? [todoId] : [], reactivate: v.status === 'fermo' });
  const [confirm, setConfirm] = useState<string | null>(null);
  const a = useAction();
  const needsReading = data.plan.some((p: any) => p.active && p.interval_units != null);
  const toggle = (k: 'plan_item_ids' | 'todo_ids', id: number) => setF({ ...f, [k]: f[k].includes(id) ? f[k].filter((x: number) => x !== id) : [...f[k], id] });
  const save = (ok = false) => a.run(async () => {
    try {
      const r = await api<{ closed_todos: number }>('/fleet/jobs', { body: { ...f, vehicle_id: v.id, confirm: ok, reading: f.reading === '' ? null : f.reading, labour_hours: f.labour_hours || null, down_from: f.down_from || null, down_to: f.down_to || null } });
      toast(r.closed_todos ? `Intervento salvato · ${r.closed_todos} da fare chius${r.closed_todos === 1 ? 'o' : 'i'}` : 'Intervento salvato');
      onDone();
    } catch (e: any) {
      if (e.status === 409) { setConfirm(e.message); return; }
      throw e;
    }
  });
  return (
    <Modal title={`Intervento fatto su ${v.code}`} sub="Il costo si collega dopo, dalla fattura dell'officina (Spese)." onClose={onClose} width="max-w-2xl"
      footer={<><Button onClick={onClose}>Annulla</Button>{confirm ? <Button variant="primary" loading={a.busy} onClick={() => save(true)}>La lettura è giusta, salva</Button> : <Button variant="primary" loading={a.busy} onClick={() => save()}>Salva</Button>}</>}>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Data" required><Input type="date" max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label={`Lettura (${unitLabel(v.unit)})`} required={needsReading} hint={needsReading ? 'Obbligatoria: il piano ha voci a ' + unitLabel(v.unit) : undefined}><Input type="number" value={f.reading} onChange={(e) => { setF({ ...f, reading: e.target.value }); setConfirm(null); }} /></Field>
        <Field label="Tipo" required><Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{Object.entries(meta.job_types).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</Select></Field>
        <Field label="Officina"><Select value={f.workshop_kind} onChange={(e) => setF({ ...f, workshop_kind: e.target.value })}><option value="interna">Interna</option><option value="esterna">Esterna</option></Select></Field>
        {f.workshop_kind === 'esterna' && <Field label="Quale officina" className="sm:col-span-2"><Input value={f.supplier_name} onChange={(e) => setF({ ...f, supplier_name: e.target.value })} /></Field>}
        <Field label="Lavori eseguiti" className="sm:col-span-3"><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label="Ricambi"><Input value={f.parts} onChange={(e) => setF({ ...f, parts: e.target.value })} /></Field>
        <Field label="Ore di manodopera"><Input type="number" value={f.labour_hours} onChange={(e) => setF({ ...f, labour_hours: e.target.value })} /></Field>
        <div />
        <Field label="Fermo dal" hint="Se il mezzo è rimasto fermo"><Input type="date" value={f.down_from} onChange={(e) => setF({ ...f, down_from: e.target.value })} /></Field>
        <Field label="Fermo al"><Input type="date" value={f.down_to} onChange={(e) => setF({ ...f, down_to: e.target.value })} /></Field>
      </div>
      {data.plan.filter((p: any) => p.active).length > 0 && (
        <div className="mt-4"><div className="mb-1.5 text-[12.5px] font-semibold text-ink-2">Voci del piano eseguite <span className="font-normal text-ink-3">(ripartono da questa data e lettura)</span></div>
          <div className="flex flex-col gap-1.5">{data.plan.filter((p: any) => p.active).map((p: any) => <Checkbox key={p.id} checked={f.plan_item_ids.includes(p.id)} onChange={() => toggle('plan_item_ids', p.id)} label={<>{p.description} <StateBadge s={p.state} /></>} />)}</div>
        </div>
      )}
      {open.length > 0 && (
        <div className="mt-4"><div className="mb-1.5 text-[12.5px] font-semibold text-ink-2">Interventi da fare che si chiudono</div>
          <div className="flex flex-col gap-1.5">{open.map((t: any) => <Checkbox key={t.id} checked={f.todo_ids.includes(t.id)} onChange={() => toggle('todo_ids', t.id)} label={<>{t.description} <Badge tone={t.priority === 'urgente' ? 'urgente' : t.status}>{t.priority}</Badge></>} />)}</div>
        </div>
      )}
      {v.status === 'fermo' && <div className="mt-4"><Checkbox checked={f.reactivate} onChange={(x) => setF({ ...f, reactivate: x })} label="Rimetti il mezzo attivo" /></div>}
      {confirm && <div className="mt-3"><InfoBox tone="amber">{confirm}</InfoBox></div>}
      <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
    </Modal>
  );
}

function MaintenanceTab({ data, meta, onChange }: { data: any; meta: FleetMeta; onChange: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const v = data.vehicle;
  const [item, setItem] = useState<any>(null);
  const [tpl, setTpl] = useState('');
  const [todo, setTodo] = useState<any>(null);
  const [jobFor, setJobFor] = useState<number | null>(null);
  const a = useAction();
  const closed = ['venduto', 'rottamato', 'restituito'].includes(v.status);
  const open = data.todos.filter((t: any) => ['aperto', 'programmato'].includes(t.status));
  return (
    <div className="space-y-4">
      <Card title="Interventi da fare" sub="Nascono dal piano (quando una voce entra in preavviso) o dai guasti segnalati." pad={false}>
        {!open.length ? <Empty>Niente da fare per ora.</Empty> : (
          <div className="overflow-x-auto"><table className="w-full text-[13.5px]">
            <thead><tr><Th>Intervento</Th><Th>Origine</Th><Th>Priorità</Th><Th>Programmato</Th><Th>Officina</Th><Th /></tr></thead>
            <tbody>{open.map((t: any) => (
              <tr key={t.id}>
                <Td className="font-semibold">{t.description}</Td>
                <Td>{t.origin === 'piano' ? 'Piano' : 'Guasto'}</Td>
                <Td><Badge tone={t.priority === 'urgente' ? 'urgente' : 'programmato'}>{t.priority}</Badge></Td>
                <Td>{t.scheduled_date ? date(t.scheduled_date) : '–'}</Td>
                <Td>{t.workshop ?? '–'}</Td>
                <Td className="whitespace-nowrap text-right">
                  {can('mezzi_guasti') && <Button size="sm" variant="ghost" onClick={() => setTodo({ ...t, reason: '' })}>Programma</Button>}
                  {can('mezzi_interventi') && !closed && <Button size="sm" onClick={() => setJobFor(t.id)}>Fatto</Button>}
                </Td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      <Card title="Piano di manutenzione" sub="Ogni voce scade al primo dei due limiti: unità del contatore o mesi (PM-R10)." pad={false}
        actions={can('mezzi_piani') && !closed && <Button size="sm" variant="primary" icon={<Plus size={15} />} onClick={() => setItem({ description: '', interval_units: '', interval_months: '', lead_units: '', lead_days: '' })}>Voce</Button>}>
        {!data.plan.length ? (
          <div className="p-6">
            <Empty>Nessuna voce nel piano.</Empty>
            {can('mezzi_piani') && meta.templates.length > 0 && !closed && (
              <div className="mx-auto mt-2 flex max-w-md gap-2">
                <Select value={tpl} onChange={(e) => setTpl(e.target.value)} aria-label="Modello"><option value="">Copia da un modello…</option>{meta.templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
                <Button disabled={!tpl} loading={a.busy} onClick={() => a.run(async () => { await api(`/fleet/templates/${tpl}/apply`, { body: { vehicle_ids: [v.id] } }); toast('Piano copiato dal modello'); onChange(); })}>Copia</Button>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto"><table className="w-full text-[13.5px]">
            <thead><tr><Th>Voce</Th><Th>Intervallo</Th><Th>Ultima volta</Th><Th>Prossima scadenza</Th><Th>Stato</Th><Th /></tr></thead>
            <tbody>{data.plan.map((p: any) => (
              <tr key={p.id} className={cx(!p.active && 'text-ink-3')}>
                <Td className="font-semibold">{p.description}{!p.active && ' (sospesa)'}</Td>
                <Td>{[p.interval_units && `${n(p.interval_units)} ${unitLabel(v.unit)}`, p.interval_months && `${p.interval_months} mesi`].filter(Boolean).join(' o ')}<div className="text-[11.5px] text-ink-3">preavviso {[p.lead_units && `${n(p.lead_units)} ${unitLabel(v.unit)}`, p.lead_days && `${p.lead_days} gg`].filter(Boolean).join(' o ') || '–'}</div></Td>
                <Td>{date(p.base_date)}{p.base_value != null && <> · {n(p.base_value)} {unitLabel(v.unit)}</>}<div className="text-[11.5px] text-ink-3">{p.base_from === 'intervento' ? 'ultimo intervento' : 'lettura iniziale'}</div></Td>
                <Td className="num">{[p.due_value != null && `${n(p.due_value)} ${unitLabel(v.unit)}`, p.due_date && date(p.due_date)].filter(Boolean).join(' o ')}{p.left_units != null && <div className="text-[11.5px] text-ink-3">mancano {n(p.left_units)} {unitLabel(v.unit)}</div>}</Td>
                <Td><StateBadge s={p.state} /></Td>
                <Td className="text-right">{can('mezzi_piani') && <Button size="sm" variant="ghost" onClick={() => setItem({ ...p })}>Modifica</Button>}</Td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      <Card title="Interventi fatti" pad={false}>
        {!data.jobs.length ? <Empty>Nessun intervento registrato.</Empty> : (
          <div className="overflow-x-auto"><table className="w-full text-[13.5px]">
            <thead><tr><Th>Data</Th><Th>Tipo</Th><Th>Lettura</Th><Th>Lavori</Th><Th>Officina</Th><Th>Fermo</Th>{data.can_see_costs && <Th className="text-right">Costo</Th>}</tr></thead>
            <tbody>{data.jobs.map((j: any) => (
              <tr key={j.id}>
                <Td>{date(j.date)}</Td>
                <Td>{meta.job_types[j.type]}</Td>
                <Td className="num">{j.reading != null ? `${n(j.reading)} ${unitLabel(v.unit)}` : '–'}</Td>
                <Td className="max-w-[320px]">{j.description}{j.items.length > 0 && <div className="text-[12px] text-ink-3">Piano: {j.items.map((x: any) => x.description).join(', ')}</div>}{j.parts && <div className="text-[12px] text-ink-3">Ricambi: {j.parts}</div>}</Td>
                <Td>{j.workshop_kind === 'esterna' ? j.supplier_name ?? 'Esterna' : 'Interna'}</Td>
                <Td>{j.down_from ? `${date(j.down_from)} → ${date(j.down_to)}` : '–'}</Td>
                {data.can_see_costs && <Td className="num text-right">{j.cost ? eur(j.cost) : <span className="text-ink-3">da collegare</span>}</Td>}
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {item && (
        <Modal title={item.id ? 'Modifica la voce' : 'Nuova voce del piano'} sub="Indica l'intervallo a contatore, in mesi o tutti e due: vale il primo che arriva." onClose={() => setItem(null)}
          footer={<><Button onClick={() => setItem(null)}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => a.run(async () => { await api(item.id ? `/fleet/plan-items/${item.id}` : '/fleet/plan-items', { method: item.id ? 'PUT' : 'POST', body: { ...item, vehicle_id: v.id } }); toast('Voce salvata'); setItem(null); onChange(); })}>Salva</Button></>}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Descrizione" required className="sm:col-span-2"><Input value={item.description} onChange={(e) => setItem({ ...item, description: e.target.value })} placeholder="Es. tagliando motore" /></Field>
            <Field label={`Ogni (${unitLabel(v.unit)})`}><Input type="number" value={item.interval_units ?? ''} onChange={(e) => setItem({ ...item, interval_units: e.target.value })} /></Field>
            <Field label="Ogni (mesi)"><Input type="number" value={item.interval_months ?? ''} onChange={(e) => setItem({ ...item, interval_months: e.target.value })} /></Field>
            <Field label={`Preavviso (${unitLabel(v.unit)})`}><Input type="number" value={item.lead_units ?? ''} onChange={(e) => setItem({ ...item, lead_units: e.target.value })} /></Field>
            <Field label="Preavviso (giorni)"><Input type="number" value={item.lead_days ?? ''} onChange={(e) => setItem({ ...item, lead_days: e.target.value })} /></Field>
            {item.id && <div className="sm:col-span-2"><Checkbox checked={item.active !== 0 && item.active !== false} onChange={(x) => setItem({ ...item, active: x })} label="Voce attiva" /></div>}
          </div>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {todo && (
        <Modal title="Programma o annulla" sub={todo.description} onClose={() => setTodo(null)}
          footer={<>
            <Button variant="danger" loading={a.busy} onClick={() => a.run(async () => { await api(`/fleet/todos/${todo.id}`, { method: 'PATCH', body: { status: 'annullato', reason: todo.reason } }); toast('Intervento annullato'); setTodo(null); onChange(); })}>Non serve più</Button>
            <Button variant="primary" loading={a.busy} onClick={() => a.run(async () => { await api(`/fleet/todos/${todo.id}`, { method: 'PATCH', body: { scheduled_date: todo.scheduled_date || null, workshop: todo.workshop, priority: todo.priority } }); toast('Salvato'); setTodo(null); onChange(); })}>Salva</Button>
          </>}>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Data programmata"><Input type="date" value={todo.scheduled_date ?? ''} onChange={(e) => setTodo({ ...todo, scheduled_date: e.target.value })} /></Field>
            <Field label="Officina"><Input value={todo.workshop ?? ''} onChange={(e) => setTodo({ ...todo, workshop: e.target.value })} /></Field>
            <Field label="Priorità"><Select value={todo.priority} onChange={(e) => setTodo({ ...todo, priority: e.target.value })}>{meta.priorities.map((p) => <option key={p} value={p}>{p}</option>)}</Select></Field>
            <Field label="Motivo (solo se non serve più)" className="sm:col-span-3"><Input value={todo.reason} onChange={(e) => setTodo({ ...todo, reason: e.target.value })} /></Field>
          </div>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {jobFor != null && <JobModal data={data} meta={meta} todoId={jobFor} onClose={() => setJobFor(null)} onDone={() => { setJobFor(null); onChange(); }} />}
    </div>
  );
}

function DeadlinesTab({ data, meta, onChange }: { data: any; meta: FleetMeta; onChange: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const v = data.vehicle;
  const [add, setAdd] = useState<any>(null);
  const [renew, setRenew] = useState<any>(null);
  const [cancel, setCancel] = useState<any>(null);
  const a = useAction();
  const closed = ['venduto', 'rottamato', 'restituito'].includes(v.status);
  const addMonths = (d: string, m: number) => { const x = new Date(`${d}T00:00:00Z`); const day = x.getUTCDate(); x.setUTCDate(1); x.setUTCMonth(x.getUTCMonth() + m); const last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate(); x.setUTCDate(Math.min(day, last)); return x.toISOString().slice(0, 10); };
  return (
    <Card title="Scadenze" sub="Assicurazione, bollo, revisione, verifiche, fine leasing o garanzia. Il rinnovo chiude la scadenza e crea la successiva (PM-R14)." pad={false}
      actions={can('mezzi_scadenze') && !closed && <Button size="sm" variant="primary" icon={<Plus size={15} />} onClick={() => setAdd({ type_id: String(meta.deadline_types[0]?.id ?? ''), due_date: '', amount: '', compagnia: '', polizza: '' })}>Scadenza</Button>}>
      {!data.deadlines.length ? <Empty>Nessuna scadenza inserita.</Empty> : (
        <div className="overflow-x-auto"><table className="w-full text-[13.5px]">
          <thead><tr><Th>Tipo</Th><Th>Scade il</Th><Th>Stato</Th><Th className="text-right">Importo</Th><Th>Dettagli</Th><Th /></tr></thead>
          <tbody>{data.deadlines.map((d: any) => (
            <tr key={d.id} className={cx(d.status !== 'aperta' && 'text-ink-3')}>
              <Td className="font-semibold">{d.type_name}</Td>
              <Td>{date(d.due_date)}</Td>
              <Td>{d.status === 'aperta' ? <StateBadge s={d.state} /> : <Badge tone={d.status}>{d.status}</Badge>}</Td>
              <Td className="num text-right">{d.amount != null ? eur(d.amount) : '–'}</Td>
              <Td className="text-ink-2">{d.details && Object.entries(d.details).filter(([, x]) => x).map(([k, x]) => `${k}: ${x}`).join(' · ')}{d.cancel_reason && ` ${d.cancel_reason}`}</Td>
              <Td className="whitespace-nowrap text-right">{can('mezzi_scadenze') && d.status === 'aperta' && <>
                <Button size="sm" variant="ghost" onClick={() => setCancel({ ...d, reason: '' })}>Annulla</Button>
                <Button size="sm" onClick={() => setRenew({ ...d, next_due_date: d.months ? addMonths(d.due_date, d.months) : '', new_amount: d.amount ?? '' })}>Rinnova</Button>
              </>}</Td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {add && (
        <Modal title="Nuova scadenza" onClose={() => setAdd(null)} footer={<><Button onClick={() => setAdd(null)}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => a.run(async () => { await api('/fleet/deadlines', { body: { vehicle_id: v.id, type_id: Number(add.type_id), due_date: add.due_date, amount: add.amount, details: add.compagnia || add.polizza ? { compagnia: add.compagnia, polizza: add.polizza } : null } }); toast('Scadenza aggiunta'); setAdd(null); onChange(); })}>Salva</Button></>}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Tipo" required><Select value={add.type_id} onChange={(e) => setAdd({ ...add, type_id: e.target.value })}>{meta.deadline_types.filter((t) => t.active).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
            <Field label="Scade il" required><Input type="date" value={add.due_date} onChange={(e) => setAdd({ ...add, due_date: e.target.value })} /></Field>
            <Field label="Importo (€)"><Input type="number" value={add.amount} onChange={(e) => setAdd({ ...add, amount: e.target.value })} /></Field>
            <Field label="Compagnia o ente"><Input value={add.compagnia} onChange={(e) => setAdd({ ...add, compagnia: e.target.value })} /></Field>
            <Field label="Numero polizza o pratica"><Input value={add.polizza} onChange={(e) => setAdd({ ...add, polizza: e.target.value })} /></Field>
          </div>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {renew && (
        <Modal title={`Rinnova: ${renew.type_name}`} sub={`Scadenza attuale ${date(renew.due_date)}. La spesa si registra a parte, dal documento (Spese).`} onClose={() => setRenew(null)}
          footer={<><Button onClick={() => setRenew(null)}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => a.run(async () => { await api(`/fleet/deadlines/${renew.id}/renew`, { body: { next_due_date: renew.next_due_date, amount: renew.new_amount } }); toast('Rinnovata'); setRenew(null); onChange(); })}>Rinnova</Button></>}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nuova scadenza" required hint={renew.months ? `Proposta: + ${renew.months} mesi` : 'Questo tipo non ha periodicità: indica la data'}><Input type="date" value={renew.next_due_date} onChange={(e) => setRenew({ ...renew, next_due_date: e.target.value })} /></Field>
            <Field label="Importo (€)"><Input type="number" value={renew.new_amount} onChange={(e) => setRenew({ ...renew, new_amount: e.target.value })} /></Field>
          </div>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {cancel && (
        <Modal title={`Annulla: ${cancel.type_name}`} onClose={() => setCancel(null)} footer={<><Button onClick={() => setCancel(null)}>Indietro</Button><Button variant="danger" loading={a.busy} onClick={() => a.run(async () => { await api(`/fleet/deadlines/${cancel.id}/cancel`, { body: { reason: cancel.reason } }); toast('Scadenza annullata'); setCancel(null); onChange(); })}>Annulla la scadenza</Button></>}>
          <Field label="Motivo" required><Input value={cancel.reason} onChange={(e) => setCancel({ ...cancel, reason: e.target.value })} /></Field>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
    </Card>
  );
}

function VehicleCostsTab({ v }: { v: any }) {
  const { can } = useAuth();
  const toast = useToast();
  const y = today().slice(0, 4);
  const [p, setP] = useState({ from: `${y}-01-01`, to: today() });
  const rep = useFetch<any>(can('mezzi_costi') ? `/fleet/vehicles/${v.id}/report` : null, p);
  const lines = useFetch<any[]>(`/fleet/vehicles/${v.id}/costs`);
  const [rev, setRev] = useState<any>(null);
  const a = useAction();
  const r = rep.data;
  return (
    <div className="space-y-4">
      {can('mezzi_costi') && (
        <Card title="Costo nel periodo" sub="Per competenza: una spesa su più mesi pesa per i giorni del periodo (PM-R23)."
          actions={<div className="flex gap-2"><Input type="date" value={p.from} onChange={(e) => setP({ ...p, from: e.target.value })} aria-label="Dal" /><Input type="date" value={p.to} onChange={(e) => setP({ ...p, to: e.target.value })} aria-label="Al" /></div>}>
          {!r ? <Loading /> : (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <Stat label="Totale" value={eur(r.total)} />
                <Stat label={`Uso (${unitLabel(r.vehicle.unit)})`} value={n(r.usage)} />
                <Stat label={`Costo per ${r.vehicle.unit === 'km' ? 'km' : 'ora'}`} value={r.per_unit != null ? `${r.per_unit.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 3 })} €` : '–'} sub={r.usage > 0 ? undefined : 'uso zero: non si calcola'} />
                <Stat label="Consumo" value={r.consumption != null ? `${r.consumption.toLocaleString('it-IT')} ${r.consumption_unit}` : '–'} sub={r.litres ? `${n(r.litres)} litri · carburante ${r.fuel_per_unit != null ? `${r.fuel_per_unit.toLocaleString('it-IT', { maximumFractionDigits: 3 })} €/${r.vehicle.unit === 'km' ? 'km' : 'h'}` : '–'}` : 'nessun litro registrato'} />
              </div>
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {r.by_category.map((c: any) => <div key={c.id} className="flex justify-between rounded-2xl bg-paper px-4 py-2 text-[13.5px]"><span>{c.name}</span><b className="num">{eur(c.amount)}</b></div>)}
                <div className="flex justify-between rounded-2xl bg-paper px-4 py-2 text-[13.5px]"><span>Giorni di fermo</span><b className="num">{n(r.down_days)}</b></div>
              </div>
            </>
          )}
        </Card>
      )}
      <Card title="Righe di spesa" sub="Una riga non si modifica né si cancella: si storna con una riga uguale e di segno opposto (PM-R22)." pad={false}>
        {!lines.data ? <Loading /> : !lines.data.length ? <Empty>Nessuna spesa su questo mezzo.</Empty> : (
          <div className="overflow-x-auto"><table className="w-full text-[13.5px]">
            <thead><tr><Th>Data</Th><Th>Categoria</Th><Th>Documento</Th><Th>Competenza</Th><Th className="text-right">Importo</Th><Th /></tr></thead>
            <tbody>{lines.data.map((c) => (
              <tr key={c.id} className={cx((c.reversed_by || c.reversal_of) && 'text-ink-3')}>
                <Td>{date(c.date)}</Td>
                <Td>{c.category_name}{c.litres ? <div className="text-[12px] text-ink-3">{n(c.litres)} l</div> : null}</Td>
                <Td className="max-w-[300px]">{c.doc_id ? <><b>{c.supplier_name}</b> · n. {c.doc_number}<div className="truncate text-[12px] text-ink-3">{c.line_description}</div></> : <span className="text-ink-2">Senza documento: {c.reason}</span>}{c.notes && <div className="text-[12px] text-ink-3">{c.notes}</div>}</Td>
                <Td>{c.accrual_from === c.accrual_to ? date(c.accrual_from) : `${date(c.accrual_from)} → ${date(c.accrual_to)}`}</Td>
                <Td className={cx('num text-right font-semibold', c.amount < 0 && 'text-rust')}>{eur(c.amount)}</Td>
                <Td className="text-right">{c.reversed_by ? <span className="text-[12px]">stornata</span> : c.reversal_of ? <span className="text-[12px]">storno</span> : can('mezzi_storni') && <Button size="sm" variant="ghost" onClick={() => setRev({ ...c, reason: '' })}>Storna</Button>}</Td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {rev && (
        <Modal title={`Storna ${eur(rev.amount)}`} sub={`${rev.category_name} del ${date(rev.date)}`} onClose={() => setRev(null)}
          footer={<><Button onClick={() => setRev(null)}>Indietro</Button><Button variant="danger" loading={a.busy} onClick={() => a.run(async () => { await api(`/fleet/costs/${rev.id}/reverse`, { body: { reason: rev.reason } }); toast('Spesa stornata'); setRev(null); lines.reload(); rep.reload(); })}>Storna</Button></>}>
          <Field label="Motivo" required><Input value={rev.reason} onChange={(e) => setRev({ ...rev, reason: e.target.value })} placeholder="Es. imputata al mezzo sbagliato" /></Field>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
    </div>
  );
}

function HistoryTab({ data }: { data: any }) {
  return (
    <Card title="Storico delle modifiche" sub="Chi ha cambiato cosa, e quando." pad={false}>
      {!data.changes.length ? <Empty icon={<History size={22} />}>Nessuna modifica registrata.</Empty> : (
        <div className="overflow-x-auto"><table className="w-full text-[13.5px]">
          <thead><tr><Th>Quando</Th><Th>Chi</Th><Th>Campo</Th><Th>Prima</Th><Th>Dopo</Th><Th>Nota</Th></tr></thead>
          <tbody>{data.changes.map((c: any) => <tr key={c.id}><Td className="whitespace-nowrap">{dateTime(c.at)}</Td><Td>{c.user_name}</Td><Td>{c.field}</Td><Td className="text-ink-3">{c.before ?? '–'}</Td><Td>{c.after ?? '–'}</Td><Td className="text-ink-2">{c.note}</Td></tr>)}</tbody>
        </table></div>
      )}
    </Card>
  );
}

function SiteModal({ v, onClose, onDone }: { v: any; onClose: () => void; onDone: () => void }) {
  const { meta } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ site_code: meta!.sites.find((s: any) => s.code !== v.site_code)?.code ?? '', from_date: today() });
  const a = useAction();
  return (
    <Modal title={`Cambia sede di ${v.code}`} sub={`Oggi è assegnato a ${v.site_code}. Dalla data scelta le sue spese vanno alla nuova sede (PM-R5).`} onClose={onClose}
      footer={<><Button onClick={onClose}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => a.run(async () => { await api(`/fleet/vehicles/${v.id}/site`, { body: f }); toast('Sede cambiata'); onDone(); })}>Cambia</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Nuova sede" required><Select value={f.site_code} onChange={(e) => setF({ ...f, site_code: e.target.value })}>{meta!.sites.filter((s: any) => s.code !== v.site_code && !s.archived).map((s: any) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</Select></Field>
        <Field label="Dal" required><Input type="date" value={f.from_date} onChange={(e) => setF({ ...f, from_date: e.target.value })} /></Field>
      </div>
      <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
    </Modal>
  );
}

function StatusModal({ v, mode, onClose, onDone }: { v: any; mode: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ status: mode === 'chiudi' ? 'venduto' : mode, date: today(), reason: '', expected_end: '', buyer: '', price: '', document: '' });
  const a = useAction();
  const title = mode === 'fermo' ? `Metti fermo ${v.code}` : mode === 'attivo' ? `Rimetti attivo ${v.code}` : `Chiudi ${v.code}`;
  return (
    <Modal title={title} sub={mode === 'chiudi' ? 'Il mezzo resta in archivio con la sua storia. Le scadenze aperte si annullano; dopo questa data non si registra più niente (PM-R4).' : undefined} onClose={onClose}
      footer={<><Button onClick={onClose}>Annulla</Button><Button variant={mode === 'chiudi' ? 'danger' : 'primary'} loading={a.busy} onClick={() => a.run(async () => { const r = await api<any>(`/fleet/vehicles/${v.id}/status`, { body: { ...f, price: f.price || undefined, expected_end: f.expected_end || undefined } }); toast(r.cancelled_deadlines ? `Fatto · ${r.cancelled_deadlines} scadenze annullate` : 'Fatto'); onDone(); })}>Conferma</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {mode === 'chiudi' && <Field label="Cosa è successo" required><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="venduto">Venduto</option><option value="rottamato">Rottamato</option><option value="restituito">Restituito (leasing o noleggio)</option></Select></Field>}
        <Field label="Data" required><Input type="date" max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        {mode === 'fermo' && <><Field label="Motivo" required><Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field><Field label="Fine prevista"><Input type="date" value={f.expected_end} onChange={(e) => setF({ ...f, expected_end: e.target.value })} /></Field></>}
        {f.status === 'venduto' && mode === 'chiudi' && <><Field label="Acquirente" required><Input value={f.buyer} onChange={(e) => setF({ ...f, buyer: e.target.value })} /></Field><Field label="Prezzo (€)"><Input type="number" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field></>}
        {f.status === 'rottamato' && <Field label="Documento di rottamazione"><Input value={f.document} onChange={(e) => setF({ ...f, document: e.target.value })} /></Field>}
        {mode === 'chiudi' && <Field label="Note" className="sm:col-span-2"><Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>}
      </div>
      <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
    </Modal>
  );
}

// ====================================================================== Scadenze e manutenzioni (§6.3)

export function FleetAgenda() {
  const { meta } = useAuth();
  const toast = useToast();
  const fm = useFleetMeta();
  const [flt, setFlt] = useState({ site: '', category_id: '' });
  const { data, loading, error } = useFetch<any>('/fleet/agenda', flt);
  return (
    <Page>
      <PageHeader icon={<CalendarClock size={21} />} title="Scadenze e manutenzioni" sub="Cosa è scaduto, cosa sta per scadere, gli interventi da fare e i mezzi fermi. Gli avvisi stanno solo qui: l'ufficio li comunica al titolare."
        actions={<>
          <Button icon={<Printer size={16} />} onClick={() => window.print()}>Stampa</Button>
          <Button icon={<Download size={16} />} onClick={() => apiDownload('/fleet/agenda.pdf', flt, 'scadenze-mezzi.pdf').catch((e) => toast(e.message, 'err'))}>PDF</Button>
        </>} />
      <FleetNav />
      <div className="no-print mb-4 flex flex-wrap gap-3">
        <Field label="Sede"><Select value={flt.site} onChange={(e) => setFlt({ ...flt, site: e.target.value })}><option value="">Tutte</option>{meta!.sites.map((s: any) => <option key={s.code} value={s.code}>{s.code}</option>)}</Select></Field>
        <Field label="Categoria"><Select value={flt.category_id} onChange={(e) => setFlt({ ...flt, category_id: e.target.value })}><option value="">Tutte</option>{fm.data?.categories.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
      </div>
      {loading && !data ? <Loading /> : error ? <ErrorBox>{error}</ErrorBox> : data && (
        <div className="space-y-4">
          <Card title="Manutenzioni e scadenze" sub={`${n(data.counts.scadute)} scadute · ${n(data.counts.preavviso)} in preavviso`} pad={false}>
            {!data.items.length ? <Empty>Tutto in regola.</Empty> : (
              <div className="overflow-x-auto"><table className="w-full text-[13.5px]">
                <thead><tr><Th>Stato</Th><Th>Mezzo</Th><Th>Sede</Th><Th>Cosa</Th><Th>Scadenza</Th><Th>Contatore</Th></tr></thead>
                <tbody>{data.items.map((i: any, k: number) => (
                  <tr key={k}>
                    <Td><StateBadge s={i.state} /></Td>
                    <Td><Link to={`/parco-macchine/${i.code}`} className="font-semibold text-leaf-2 hover:underline">{i.vehicle}</Link></Td>
                    <Td>{i.site_code}</Td>
                    <Td>{i.kind === 'scadenza' ? i.title : <><Wrench size={13} className="mr-1 inline text-ink-3" />{i.title}</>}</Td>
                    <Td className="num">{[i.due_value != null && `${n(i.due_value)} ${unitLabel(i.unit)}`, i.due_date && date(i.due_date)].filter(Boolean).join(' o ')}</Td>
                    <Td className="num text-ink-2">{i.current != null ? `${n(i.current)} ${unitLabel(i.unit)}` : ''}{i.left_units != null && <div className="text-[11.5px] text-ink-3">{i.left_units >= 0 ? `mancano ${n(i.left_units)}` : `superato di ${n(-i.left_units)}`}</div>}</Td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
          </Card>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Interventi da fare" sub={data.counts.urgenti ? `${n(data.counts.urgenti)} urgenti` : undefined} pad={false}>
              {!data.todos.length ? <Empty>Nessuno.</Empty> : data.todos.map((t: any) => (
                <div key={t.id} className="flex items-center gap-3 border-b border-line/70 px-6 py-3 text-[13.5px] last:border-0">
                  <Badge tone={t.priority === 'urgente' ? 'urgente' : t.status}>{t.priority}</Badge>
                  <div className="min-w-0 flex-1"><Link to={`/parco-macchine/${t.code}`} className="font-semibold hover:underline">{t.code} · {t.internal_name || t.description}</Link><div className="text-ink-2">{t.description}</div></div>
                  <div className="text-right text-[12.5px] text-ink-3">{t.scheduled_date ? `il ${date(t.scheduled_date)}` : 'da programmare'}{t.workshop && <div>{t.workshop}</div>}</div>
                </div>
              ))}
            </Card>
            <div className="space-y-4">
              <Card title="Mezzi fermi" pad={false}>
                {!data.stopped.length ? <Empty>Nessuno.</Empty> : data.stopped.map((v: any) => (
                  <div key={v.id} className="border-b border-line/70 px-6 py-3 text-[13.5px] last:border-0"><Link to={`/parco-macchine/${v.code}`} className="font-semibold hover:underline">{vLabel(v)}</Link><div className="text-ink-2">dal {date(v.state?.from_date)}{v.state?.reason ? ` · ${v.state.reason}` : ''}{v.state?.expected_end ? ` · fine prevista ${date(v.state.expected_end)}` : ''}</div></div>
                ))}
              </Card>
              <Card title="Senza letture recenti" sub={`Attivi senza letture da più di ${data.settings.no_reading_days} giorni`} pad={false}>
                {!data.no_readings.length ? <Empty>Nessuno.</Empty> : data.no_readings.map((v: any) => (
                  <div key={v.id} className="flex justify-between border-b border-line/70 px-6 py-3 text-[13.5px] last:border-0"><Link to={`/parco-macchine/${v.code}`} className="font-semibold hover:underline">{vLabel(v)}</Link><span className="text-ink-3">{v.current ? `ultima il ${date(v.current.date)}` : 'nessuna'}</span></div>
                ))}
              </Card>
            </div>
          </div>
        </div>
      )}
    </Page>
  );
}

// ====================================================================== Impostazioni (§3.1, §5.1, §6.1, §7.3)

export function FleetSettings() {
  const { can, user } = useAuth();
  const toast = useToast();
  const fm = useFleetMeta();
  const vehicles = useFetch<any[]>('/fleet/vehicles');
  const [edit, setEdit] = useState<{ kind: string; row: any } | null>(null);
  const [tpl, setTpl] = useState<any>(null);
  const [apply, setApply] = useState<any>(null);
  const [s, setS] = useState<any>(null);
  const a = useAction();
  useEffect(() => { if (fm.data && !s) setS(fm.data.settings); }, [fm.data, s]);
  if (!fm.data) return <Page><Loading /></Page>;
  const m = fm.data;
  const isAdmin = !!user?.is_admin;
  const saveRow = () => a.run(async () => {
    const { kind, row } = edit!;
    const base = { categoria: '/fleet/categories', spesa: '/fleet/expense-categories', scadenza: '/fleet/deadline-types' }[kind]!;
    await api(row.id ? `${base}/${row.id}` : base, { method: row.id ? 'PUT' : 'POST', body: { ...row, active: row.active !== 0 && row.active !== false } });
    toast('Salvato');
    setEdit(null);
    fm.reload();
  });
  const List = ({ title, sub, kind, rows, render, can: ok }: { title: string; sub: string; kind: string; rows: any[]; render: (r: any) => ReactNode; can: boolean }) => (
    <Card title={title} sub={sub} pad={false} actions={ok && <Button size="sm" icon={<Plus size={15} />} onClick={() => setEdit({ kind, row: kind === 'categoria' ? { name: '', type: 'MZ' } : kind === 'scadenza' ? { name: '', months: '', lead_days: 30 } : { name: '' } })}>Aggiungi</Button>}>
      {rows.map((r) => (
        <div key={r.id} className={cx('flex items-center gap-3 border-b border-line/70 px-6 py-2.5 text-[13.5px] last:border-0', !r.active && 'text-ink-3 line-through')}>
          <div className="min-w-0 flex-1">{render(r)}</div>
          {ok && <Button size="sm" variant="ghost" onClick={() => setEdit({ kind, row: { ...r } })}>Modifica</Button>}
        </div>
      ))}
    </Card>
  );
  return (
    <Page>
      <PageHeader icon={<Settings2 size={21} />} title="Impostazioni del parco macchine" sub="Categorie, tipi di scadenza, categorie di spesa, modelli di piano di manutenzione e soglie degli avvisi." />
      <FleetNav />
      <div className="grid gap-4 lg:grid-cols-2">
        <List title="Categorie di mezzo" sub="Ogni categoria è per i mezzi (MZ) o per le attrezzature (AT)" kind="categoria" rows={m.categories} can={can('mezzi_impostazioni')} render={(r) => <><b>{r.name}</b> <span className="text-ink-3">· {r.type} · {n(r.vehicles)} mezzi</span></>} />
        <List title="Tipi di scadenza" sub="Periodicità proposta al rinnovo e giorni di preavviso" kind="scadenza" rows={m.deadline_types} can={can('mezzi_impostazioni')} render={(r) => <><b>{r.name}</b> <span className="text-ink-3">· {r.months ? `ogni ${r.months} mesi` : 'senza periodicità'} · preavviso {r.lead_days} gg</span></>} />
        <List title="Categorie di spesa" sub="Carburante serve per i consumi: il suo codice non cambia" kind="spesa" rows={m.expense_categories} can={can('mezzi_impostazioni')} render={(r) => <b>{r.name}</b>} />
        <Card title="Modelli di piano" sub="Si copiano nel piano dei mezzi; dopo, il piano del mezzo si modifica da solo" pad={false}
          actions={can('mezzi_piani') && <Button size="sm" icon={<Plus size={15} />} onClick={() => setTpl({ name: '', category_id: '', items: [{ description: '', interval_units: '', interval_months: '', lead_units: '', lead_days: '' }] })}>Modello</Button>}>
          {!m.templates.length ? <Empty>Nessun modello.</Empty> : m.templates.map((t) => (
            <div key={t.id} className="flex items-center gap-3 border-b border-line/70 px-6 py-2.5 text-[13.5px] last:border-0">
              <div className="min-w-0 flex-1"><b>{t.name}</b>{t.category_name && <span className="text-ink-3"> · {t.category_name}</span>}<div className="text-[12px] text-ink-3">{t.items.map((i: any) => i.description).join(', ')}</div></div>
              {can('mezzi_piani') && <><Button size="sm" variant="ghost" onClick={() => setTpl({ ...t, items: t.items.map((i: any) => ({ ...i })) })}>Modifica</Button><Button size="sm" onClick={() => setApply({ id: t.id, name: t.name, ids: [] as number[] })}>Applica</Button></>}
            </div>
          ))}
        </Card>
        <Card title="Soglie degli avvisi" sub={isAdmin || can('mezzi_impostazioni') ? 'Mezzo senza letture e salto anomalo del contatore (PM-R8)' : 'Le cambia chi ha il permesso per le impostazioni'}>
          {s && <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Senza letture da (giorni)"><Input type="number" value={s.no_reading_days} onChange={(e) => setS({ ...s, no_reading_days: e.target.value })} disabled={!can('mezzi_impostazioni')} /></Field>
            <Field label="Salto massimo km al giorno"><Input type="number" value={s.jump_km_day} onChange={(e) => setS({ ...s, jump_km_day: e.target.value })} disabled={!can('mezzi_impostazioni')} /></Field>
            <Field label="Salto massimo ore al giorno"><Input type="number" value={s.jump_hours_day} onChange={(e) => setS({ ...s, jump_hours_day: e.target.value })} disabled={!can('mezzi_impostazioni')} /></Field>
          </div>}
          {can('mezzi_impostazioni') && <div className="mt-3 flex justify-end"><Button variant="primary" loading={a.busy} onClick={() => a.run(async () => { await api('/fleet/settings', { method: 'PUT', body: s }); toast('Soglie salvate'); fm.reload(); })}>Salva</Button></div>}
        </Card>
      </div>
      <div className="mt-3"><ErrorBox>{!edit && !tpl && !apply ? a.error : null}</ErrorBox></div>
      {edit && (
        <Modal title={edit.row.id ? 'Modifica' : 'Aggiungi'} onClose={() => setEdit(null)} footer={<><Button onClick={() => setEdit(null)}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={saveRow}>Salva</Button></>}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nome" required className="sm:col-span-2"><Input value={edit.row.name} onChange={(e) => setEdit({ ...edit, row: { ...edit.row, name: e.target.value } })} /></Field>
            {edit.kind === 'categoria' && <Field label="Per"><Select value={edit.row.type} onChange={(e) => setEdit({ ...edit, row: { ...edit.row, type: e.target.value } })}><option value="MZ">Mezzi (MZ)</option><option value="AT">Attrezzature (AT)</option></Select></Field>}
            {edit.kind === 'scadenza' && <><Field label="Periodicità (mesi)"><Input type="number" value={edit.row.months ?? ''} onChange={(e) => setEdit({ ...edit, row: { ...edit.row, months: e.target.value } })} /></Field><Field label="Preavviso (giorni)"><Input type="number" value={edit.row.lead_days ?? ''} onChange={(e) => setEdit({ ...edit, row: { ...edit.row, lead_days: e.target.value } })} /></Field></>}
            {edit.row.id && <div className="sm:col-span-2"><Checkbox checked={edit.row.active !== 0 && edit.row.active !== false} onChange={(x) => setEdit({ ...edit, row: { ...edit.row, active: x } })} label="Attiva (le disattivate non compaiono nelle scelte)" /></div>}
          </div>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {tpl && (
        <Modal title={tpl.id ? `Modello «${tpl.name}»` : 'Nuovo modello di piano'} sub="Le modifiche al modello non cambiano i piani dei mezzi a cui è già stato applicato." width="max-w-3xl" onClose={() => setTpl(null)}
          footer={<><Button onClick={() => setTpl(null)}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => a.run(async () => { await api(tpl.id ? `/fleet/templates/${tpl.id}` : '/fleet/templates', { method: tpl.id ? 'PUT' : 'POST', body: { ...tpl, items: tpl.items.filter((i: any) => i.description.trim()) } }); toast('Modello salvato'); setTpl(null); fm.reload(); })}>Salva</Button></>}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nome" required><Input value={tpl.name} onChange={(e) => setTpl({ ...tpl, name: e.target.value })} /></Field>
            <Field label="Categoria"><Select value={String(tpl.category_id ?? '')} onChange={(e) => setTpl({ ...tpl, category_id: e.target.value })}><option value="">Qualsiasi</option>{m.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          </div>
          <div className="mt-4 space-y-2">
            {tpl.items.map((it: any, i: number) => (
              <div key={i} className="grid grid-cols-2 gap-2 rounded-2xl bg-paper p-3 sm:grid-cols-[2fr_repeat(4,1fr)]">
                <Input aria-label="Voce" placeholder="Voce" value={it.description} onChange={(e) => { const items = [...tpl.items]; items[i] = { ...it, description: e.target.value }; setTpl({ ...tpl, items }); }} className="col-span-2 sm:col-span-1" />
                {(['interval_units', 'interval_months', 'lead_units', 'lead_days'] as const).map((k) => (
                  <Input key={k} type="number" aria-label={{ interval_units: 'Ogni (km o ore)', interval_months: 'Ogni (mesi)', lead_units: 'Preavviso (km o ore)', lead_days: 'Preavviso (giorni)' }[k]} placeholder={{ interval_units: 'ogni km/h', interval_months: 'ogni mesi', lead_units: 'preav. km/h', lead_days: 'preav. gg' }[k]} value={it[k] ?? ''} onChange={(e) => { const items = [...tpl.items]; items[i] = { ...it, [k]: e.target.value }; setTpl({ ...tpl, items }); }} />
                ))}
              </div>
            ))}
            <Button size="sm" icon={<Plus size={15} />} onClick={() => setTpl({ ...tpl, items: [...tpl.items, { description: '', interval_units: '', interval_months: '', lead_units: '', lead_days: '' }] })}>Voce</Button>
          </div>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {apply && (
        <Modal title={`Applica «${apply.name}»`} sub="Le voci si aggiungono al piano dei mezzi scelti." onClose={() => setApply(null)}
          footer={<><Button onClick={() => setApply(null)}>Annulla</Button><Button variant="primary" disabled={!apply.ids.length} loading={a.busy} onClick={() => a.run(async () => { const r = await api<any>(`/fleet/templates/${apply.id}/apply`, { body: { vehicle_ids: apply.ids } }); toast(`${r.items} voci aggiunte`); setApply(null); })}>Applica</Button></>}>
          <div className="flex flex-col gap-1.5">{(vehicles.data ?? []).map((v) => <Checkbox key={v.id} checked={apply.ids.includes(v.id)} onChange={(x) => setApply({ ...apply, ids: x ? [...apply.ids, v.id] : apply.ids.filter((y: number) => y !== v.id) })} label={vLabel(v)} />)}</div>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
    </Page>
  );
}

