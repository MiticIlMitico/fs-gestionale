// Registro DDT (docs/specifiche/specifiche-registro-ddt.md §2): elenco, registrazione, scheda, fatturazione e annullamento.
// Il gestionale registra i DDT emessi o ricevuti: non li emette. La giacenza la muovono ricevimento e fatturazione (DDT-R3).
import { useEffect, useMemo, useState, ReactNode } from 'react';
import { Link, NavLink, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { FileText, Plus, Download, Ban, Receipt, Ship, AlertTriangle, Trash2, History, Paperclip } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { useArticles } from '../lib/cache';
import { api, apiDownload } from '../lib/api';
import { n, eur, date, dateTime, today } from '../lib/format';
import {
  useFetch, PageHeader, Card, Field, Input, Select, Textarea, Button, ErrorBox, InfoBox, useAction, useToast, Th, Td, Loading, Empty, Modal, Badge, Tabs, Checkbox, FormSection, MenuButton, RequiredNote, ComboBox, LotCode, cx,
} from '../components/ui';
import { LegendPill, CustomerNoteAlert } from './Customers';
import { FilePick, AttachmentLink, Uploaded } from '../components/files';

export type DdtMeta = {
  causali: { id: number; name: string; direction: 'uscita' | 'ingresso'; kind: string; creates_lots: number; transfer: number; system: number; active: number }[];
  transport_by: Record<string, string>; status_label: Record<string, string>; doc_types: { id: number; code: string; name: string }[];
  shipment_status: Record<string, string>; settings: { contest_days: number; intrastat_period: string };
};
export const useDdtMeta = () => useFetch<DdtMeta>('/ddt/meta');
export const COUNTRIES: [string, string][] = [['IT', 'Italia'], ['NL', 'Olanda'], ['GB', 'Regno Unito'], ['DE', 'Germania'], ['FR', 'Francia'], ['BE', 'Belgio'], ['AT', 'Austria'], ['ES', 'Spagna'], ['DK', 'Danimarca'], ['PL', 'Polonia'], ['CH', 'Svizzera']];
export const countryName = (c?: string | null) => COUNTRIES.find(([k]) => k === c)?.[1] ?? c ?? '';
const Page = ({ children }: { children: ReactNode }) => <div className="mx-auto max-w-[1240px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">{children}</div>;

/** Le sezioni di DDT e spedizioni, come schede in alto */
export function DdtNav() {
  const { can } = useAuth();
  const links = [
    { to: '/ddt', label: 'Registro DDT', end: true, show: true },
    { to: '/spedizioni', label: 'Spedizioni estero', end: true, show: true },
    { to: '/spedizioni/scadenze', label: 'Scadenze', show: true },
    { to: '/spedizioni/regole', label: 'Regole per paese', show: true },
    { to: '/anagrafiche', label: 'Clienti, fornitori e vettori', show: can('vettori') || can('ddt') || can('fascicoli') },
  ];
  return (
    <div className="no-print mb-5 inline-flex max-w-full gap-1 overflow-x-auto rounded-full bg-paper-2 p-1 scroll-thin">
      {links.filter((l) => l.show).map((l) => (
        <NavLink key={l.to} to={l.to} end={l.end} className={({ isActive }) => cx('whitespace-nowrap rounded-full px-3.5 py-1.5 text-[13px] font-semibold', isActive ? 'bg-white text-ink shadow-sm' : 'text-ink-3 hover:text-ink')}>{l.label}</NavLink>
      ))}
    </div>
  );
}
export const PartyPicker = ({ role, value, onChange, id, placeholder }: { role: string; value: { id?: number | null; name: string }; onChange: (v: { id: number | null; name: string }) => void; id?: string; placeholder?: string }) => {
  const parties = useFetch<any[]>('/parties', { role });
  // Clienti CL-R7: la voce della legenda principale accanto al nome, la città per distinguere gli omonimi
  const opts = (parties.data ?? []).map((p) => ({ value: String(p.id), label: p.name, sub: [p.main_item?.name, p.city, p.vat, p.country !== 'IT' ? p.country : null].filter(Boolean).join(' · ') || undefined }));
  const extra = value.name && !value.id ? [{ value: 'new', label: value.name, sub: 'nuovo' }] : [];
  const chosen = value.id ? parties.data?.find((x) => x.id === value.id) : null;
  return (
    <div className="space-y-2">
      <ComboBox id={id} value={value.id ? String(value.id) : value.name ? 'new' : ''} options={[...extra, ...opts]} placeholder={placeholder ?? 'Cerca o scrivi un nome nuovo'}
        onChange={(v) => { const p = parties.data?.find((x) => String(x.id) === v); if (p) onChange({ id: p.id, name: p.name }); }}
        action={{ label: (q) => (q ? <>Nuovo: «{q}»</> : 'Scrivi il nome per aggiungerne uno nuovo'), onSelect: (q) => q && onChange({ id: null, name: q }) }} />
      {chosen?.main_item && <LegendPill item={chosen.main_item} size="sm" />}
      {/* CL-R9: la nota segnata «da mostrare» compare appena si sceglie il soggetto */}
      <CustomerNoteAlert note={chosen?.alert} />
    </div>
  );
};

// ====================================================================== Registro

const pad = (v: number) => String(v).padStart(2, '0');
export default function DdtRegister() {
  const { meta, can } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const dm = useDdtMeta();
  const y = today().slice(0, 4);
  const [flt, setFlt] = useState({ direction: '', from: `${y}-01-01`, to: '', status: '', site: '', causale_id: '', country: '', q: '', article: '', lot: '', to_invoice: '' });
  const [q, setQ] = useState(flt);
  useEffect(() => { const t = setTimeout(() => setQ(flt), 250); return () => clearTimeout(t); }, [flt]);
  const list = useFetch<any[]>('/ddt', q);
  const [sel, setSel] = useState<number[]>([]);
  const chosen = (list.data ?? []).filter((d) => sel.includes(d.id));
  const sellable = (d: any) => d.direction === 'uscita' && d.causale_kind === 'vendita' && d.status === 'registrato';
  const mixed = chosen.some((d) => d.party_id !== chosen[0]?.party_id);
  const dl = (path: string, name: string) => apiDownload(path, q, name).catch((e) => toast(e.message, 'err'));
  const [acc, setAcc] = useState(false);
  const late = (list.data ?? []).filter((d) => d.invoice_alert && d.invoice_alert.state !== 'ok');
  return (
    <Page>
      <PageHeader icon={<FileText size={21} />} title="Registro DDT" sub="Tutti i DDT in uscita e in ingresso, con il PDF. Qui si registrano: si emettono con il programma di sempre."
        actions={<>
          {can('ddt_export') && <MenuButton label="Esporta" icon={<Download size={16} />} items={[
            { id: 'csv', label: 'Elenco in CSV', onSelect: () => dl('/ddt/export.csv', 'registro-ddt.csv') },
            { id: 'xlsx', label: 'Elenco in Excel (con le righe)', onSelect: () => dl('/ddt/export.xlsx', 'registro-ddt.xlsx') },
            { id: 'acc', label: 'Per il commercialista: cessioni UE ed esportazioni', onSelect: () => setAcc(true) },
          ]} />}
          {can('ddt') && <Button variant="primary" icon={<Plus size={16} />} onClick={() => nav('/ddt/nuovo')}>Registra DDT</Button>}
        </>}
        help={<ul>
          <li>Un DDT si registra con <b>numero, data, causale, controparte, righe e PDF</b> (DDT-R1). Lo stesso numero in uscita nello stesso anno non entra due volte.</li>
          <li>Il DDT di vendita <b>non scala</b> la giacenza: la scala la fattura, da <Link to="/vendite" className="font-semibold text-leaf hover:underline">Vendite</Link>. Spunta i DDT da fatturare e premi «Fattura in Vendite».</li>
          <li>Un DDT verso l'estero va prima messo in un <Link to="/spedizioni" className="font-semibold text-leaf hover:underline">fascicolo spedizione</Link>.</li>
          <li>Un DDT non si cancella: si annulla con il motivo e resta nel registro.</li>
        </ul>} />
      <DdtNav />
      {late.length > 0 && <div className="mb-4"><InfoBox tone="amber"><b>{late.length === 1 ? '1 DDT di vendita' : `${late.length} DDT di vendita`}</b> del mese scorso ancora da fatturare: la fattura differita va emessa entro il 15 del mese dopo la consegna (DDT-R7). <button className="font-semibold underline" onClick={() => setFlt({ ...flt, to_invoice: '1' })}>Mostrali</button></InfoBox></div>}
      <Card pad={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-line p-4 sm:px-6">
          <Tabs value={flt.direction} onChange={(v) => setFlt({ ...flt, direction: v })} tabs={[{ id: '', label: 'Tutti' }, { id: 'uscita', label: 'In uscita' }, { id: 'ingresso', label: 'In ingresso' }]} />
          <Field label="Cerca" className="min-w-[170px] flex-1"><Input value={flt.q} onChange={(e) => setFlt({ ...flt, q: e.target.value })} placeholder="Numero, controparte, fattura" /></Field>
          <Field label="Dal"><Input type="date" value={flt.from} onChange={(e) => setFlt({ ...flt, from: e.target.value })} /></Field>
          <Field label="Al"><Input type="date" value={flt.to} onChange={(e) => setFlt({ ...flt, to: e.target.value })} /></Field>
        </div>
        <FormSection title="Altri filtri" sub="Stato, sede, causale, paese, articolo, lotto">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Stato"><Select value={flt.status} onChange={(e) => setFlt({ ...flt, status: e.target.value })}><option value="">Tutti</option>{Object.entries(dm.data?.status_label ?? {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
            <Field label="Sede"><Select value={flt.site} onChange={(e) => setFlt({ ...flt, site: e.target.value })}><option value="">Tutte</option>{meta!.sites.map((s: any) => <option key={s.code} value={s.code}>{s.code}</option>)}</Select></Field>
            <Field label="Causale"><Select value={flt.causale_id} onChange={(e) => setFlt({ ...flt, causale_id: e.target.value })}><option value="">Tutte</option>{dm.data?.causali.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.direction})</option>)}</Select></Field>
            <Field label="Paese"><Select value={flt.country} onChange={(e) => setFlt({ ...flt, country: e.target.value })}><option value="">Tutti</option>{COUNTRIES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
            <Field label="Articolo"><Input value={flt.article} onChange={(e) => setFlt({ ...flt, article: e.target.value })} placeholder="V14-FICBEN" /></Field>
            <Field label="Lotto"><Input value={flt.lot} onChange={(e) => setFlt({ ...flt, lot: e.target.value })} placeholder="2611-007" /></Field>
            <div className="pb-2"><Checkbox checked={flt.to_invoice === '1'} onChange={(v) => setFlt({ ...flt, to_invoice: v ? '1' : '' })} label="Solo vendite da fatturare" /></div>
          </div>
        </FormSection>
        {chosen.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 border-b border-line bg-lime-soft/60 px-6 py-3 text-[13px]">
            <b>{chosen.length} DDT scelti</b>
            {mixed ? <span className="text-rust">Sono di clienti diversi: una fattura è di un solo cliente.</span> : <span className="text-ink-2">{chosen[0].counterpart}</span>}
            <Button size="sm" variant="primary" disabled={mixed || !can('vendite')} icon={<Receipt size={15} />} onClick={() => nav(`/vendite?ddt=${sel.join(',')}`)}>Fattura in Vendite</Button>
            <Button size="sm" variant="ghost" onClick={() => setSel([])}>Togli la scelta</Button>
          </div>
        )}
        {list.loading && !list.data ? <Loading /> : list.error ? <div className="p-6"><ErrorBox>{list.error}</ErrorBox></div> : !list.data?.length ? <Empty icon={<FileText size={22} />}>Nessun DDT con questi filtri.</Empty> : (
          <div className="overflow-x-auto"><table className="w-full text-[13.5px]">
            <thead><tr><Th className="w-8" /><Th>Numero</Th><Th>Data</Th><Th>Causale</Th><Th>Controparte</Th><Th>Sede</Th><Th className="text-right">Q.tà</Th><Th>Fattura / fascicolo</Th><Th>Stato</Th></tr></thead>
            <tbody>{list.data.map((d) => (
              <tr key={d.id} className={cx('hover:bg-paper/60', d.status === 'annullato' && 'text-ink-3')}>
                <Td>{sellable(d) && <input type="checkbox" aria-label={`Scegli il DDT ${d.number}`} checked={sel.includes(d.id)} onChange={() => setSel(sel.includes(d.id) ? sel.filter((x) => x !== d.id) : [...sel, d.id])} className="h-4 w-4 accent-[var(--color-leaf)]" />}</Td>
                <Td><Link to={`/ddt/${d.id}`} className="num font-bold text-leaf-2 hover:underline">{d.number}</Link><div><Badge tone={d.direction}>{d.direction}</Badge></div></Td>
                <Td>{date(d.date)}</Td>
                <Td>{d.causale_name}</Td>
                <Td><div className="font-semibold">{d.counterpart}</div>{d.dest_country !== 'IT' && <div className="text-[12px] text-ink-3">{countryName(d.dest_country)}</div>}</Td>
                <Td>{d.site_code}</Td>
                <Td className="num text-right">{n(d.qty)}</Td>
                <Td className="text-[12.5px]">
                  {d.invoice_number && <div>Fatt. {d.invoice_number}</div>}
                  {d.shipment_code && <Link to={`/spedizioni/${d.shipment_id}`} className="font-semibold text-leaf-2 hover:underline">{d.shipment_code}</Link>}
                  {d.needs_shipment && <div className="font-semibold text-rust">manca il fascicolo</div>}
                  {d.invoice_alert && d.invoice_alert.state !== 'ok' && <div className={cx('font-semibold', d.invoice_alert.state === 'scaduto' ? 'text-rust' : 'text-amber')}>da fatturare entro il {date(d.invoice_alert.due)}</div>}
                </Td>
                <Td><Badge tone={d.status}>{dm.data?.status_label[d.status] ?? d.status}</Badge></Td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {acc && <AccountantModal onClose={() => setAcc(false)} />}
    </Page>
  );
}

function AccountantModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const t = today();
  const [m] = t.split('-').map(Number).slice(1);
  const [y] = t.split('-').map(Number);
  const [yy, mm] = m === 1 ? [y - 1, 12] : [y, m - 1];
  const [q, setQ] = useState({ from: `${yy}-${pad(mm)}-01`, to: `${yy}-${pad(mm)}-${pad(new Date(Date.UTC(yy, mm, 0)).getUTCDate())}` });
  const { data } = useFetch<any[]>('/ddt/accountant', q);
  return (
    <Modal title="Per il commercialista" sub="Cessioni intracomunitarie ed esportazioni del periodo, con fattura, paese, partita IVA del cliente, valore e prove dell'arrivo o dell'uscita." width="max-w-4xl" onClose={onClose}
      footer={<><Button onClick={onClose}>Chiudi</Button><Button variant="primary" icon={<Download size={15} />} onClick={() => apiDownload('/ddt/accountant.csv', q, 'cessioni.csv').catch((e) => toast(e.message, 'err'))}>Scarica CSV</Button></>}>
      <div className="mb-3 flex gap-3"><Field label="Dal"><Input type="date" value={q.from} onChange={(e) => setQ({ ...q, from: e.target.value })} /></Field><Field label="Al"><Input type="date" value={q.to} onChange={(e) => setQ({ ...q, to: e.target.value })} /></Field></div>
      {!data ? <Loading /> : !data.length ? <Empty>Nessuna spedizione estera nel periodo.</Empty> : (
        <table className="w-full text-[13px]">
          <thead><tr><Th>Fascicolo</Th><Th>Tipo</Th><Th>Cliente</Th><Th>Fattura</Th><Th className="text-right">Valore</Th><Th>Prove</Th></tr></thead>
          <tbody>{data.map((r) => <tr key={r.code}><Td className="font-semibold">{r.code}</Td><Td>{r.kind}<div className="text-[12px] text-ink-3">{r.country_name}</div></Td><Td>{r.customer}<div className="text-[12px] text-ink-3">{r.vat}</div></Td><Td>{r.invoices || '–'}</Td><Td className="num text-right">{r.value != null ? eur(r.value) : '–'}</Td><Td className={cx('text-[12px]', r.proofs_ok ? 'text-leaf-2' : 'text-rust')}>{r.proofs}</Td></tr>)}</tbody>
        </table>
      )}
    </Modal>
  );
}

// ====================================================================== Registrazione

type FormLine = { kind: 'articolo' | 'materiale' | 'testo'; article_code: string; material_id: string; description: string; qty: string; unit: string; passport_code: string; lot_id: string; location_id: string; to_location_id: string; unit_price: string; lots: any[] | null };
const blankLine = (kind: FormLine['kind'] = 'articolo'): FormLine => ({ kind, article_code: '', material_id: '', description: '', qty: '', unit: 'pz', passport_code: '', lot_id: '', location_id: '', to_location_id: '', unit_price: '', lots: null });

export function DdtForm() {
  const { meta } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const dm = useDdtMeta();
  const articles = useArticles();
  const materials = useFetch<any[]>('/materials');
  const [f, setF] = useState<any>({ direction: 'uscita', causale_id: '', number: '', date: today(), site_code: meta!.sites[0]?.code, party: { id: null, name: '' }, dest_site_code: '', dest_address: '', dest_country: 'IT', transport_start: today(), transport_by: 'vettore', carrier: { id: null, name: '' }, packages: '', gross_weight: '', goods_appearance: '', notes: '' });
  const [lines, setLines] = useState<FormLine[]>([blankLine()]);
  const [pdf, setPdf] = useState<Uploaded | null>(null);
  const [extra, setExtra] = useState<Uploaded | null>(null);
  const a = useAction();
  const causali = (dm.data?.causali ?? []).filter((c) => c.active && c.direction === f.direction);
  const causale = causali.find((c) => String(c.id) === String(f.causale_id));
  useEffect(() => { if (causali.length && !causale) setF((x: any) => ({ ...x, causale_id: String(causali[0].id) })); }, [f.direction, dm.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const transfer = !!causale?.transfer;
  const createsLots = f.direction === 'ingresso' && !!causale?.creates_lots;
  const role = f.direction === 'ingresso' ? (causale?.kind === 'reso_cliente' ? 'customer' : 'supplier') : causale?.kind === 'reso_fornitore' ? 'supplier' : 'customer';
  const siteLocs = (site: string) => meta!.locations.filter((l: any) => l.site_code === site && !l.archived);
  const setLine = (i: number, patch: Partial<FormLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const loadLots = async (i: number, code: string) => {
    setLine(i, { article_code: code, lots: null, lot_id: '', location_id: '' });
    if (code && f.direction === 'uscita') setLine(i, { article_code: code, lots: (await api<any[]>('/sales/available', { query: { article: code } })).filter((l) => l.site_code === f.site_code && l.stock > 0), lot_id: '', location_id: '' });
  };
  const save = () => a.run(async () => {
    if (!pdf) throw new Error('Allega il PDF del DDT (DDT-R1)');
    const body = {
      ...f, causale_id: Number(f.causale_id), party_id: f.party.id, party: f.party.id ? null : { name: f.party.name, country: f.dest_country }, carrier_id: f.carrier.id, carrier_name: f.carrier.id ? null : f.carrier.name || null,
      dest_site_code: transfer ? f.dest_site_code : null, gross_weight: f.gross_weight || null, pdf_url: pdf.url, attachments: extra ? [{ url: extra.url }] : [],
      lines: lines.filter((l) => l.article_code || l.material_id || l.description).map((l) => ({
        article_code: l.kind === 'articolo' ? l.article_code : null, material_id: l.kind === 'materiale' ? Number(l.material_id) : null, description: l.kind === 'testo' ? l.description : l.description || null,
        qty: Number(l.qty), unit: l.unit, passport_code: l.passport_code || null, lots: l.lot_id ? [{ lot_id: Number(l.lot_id), location_id: l.location_id ? Number(l.location_id) : null }] : [],
        to_location_id: l.to_location_id ? Number(l.to_location_id) : null, unit_price: l.unit_price ? Number(l.unit_price) : null,
      })),
    };
    const r = await api<{ id: number; lots: any[] }>('/ddt', { body });
    toast(r.lots?.length ? `DDT registrato · creati ${r.lots.length} lotti` : transfer ? 'DDT registrato e trasferimento eseguito' : 'DDT registrato');
    nav(`/ddt/${r.id}`);
  });
  return (
    <Page>
      <PageHeader icon={<FileText size={21} />} crumbs={<Link to="/ddt" className="hover:underline">Registro DDT</Link>} title="Registra un DDT" sub="Copia i dati dal DDT emesso o ricevuto e allega il PDF. Per l'arrivo di piante da un fornitore puoi usare anche «Arrivo merce», che registra il DDT nello stesso passaggio." />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Documento" className="lg:col-span-2">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Direzione" required><Select value={f.direction} onChange={(e) => { setF({ ...f, direction: e.target.value, causale_id: '' }); setLines([blankLine(e.target.value === 'ingresso' ? 'testo' : 'articolo')]); }}><option value="uscita">In uscita</option><option value="ingresso">In ingresso</option></Select></Field>
            <Field label="Causale" required><Select value={String(f.causale_id)} onChange={(e) => setF({ ...f, causale_id: e.target.value })}>{causali.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
            <Field label="Sede" required hint={f.direction === 'uscita' ? 'Da dove parte' : 'Dove arriva'}><Select value={f.site_code} onChange={(e) => setF({ ...f, site_code: e.target.value })}>{meta!.sites.filter((s: any) => !s.archived).map((s: any) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</Select></Field>
            <Field label="Numero" required hint="Come stampato sul DDT"><Input value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} /></Field>
            <Field label="Data" required><Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
            <Field label="Inizio trasporto"><Input type="date" value={f.transport_start} onChange={(e) => setF({ ...f, transport_start: e.target.value })} /></Field>
            {transfer ? (
              <Field label="Sede di arrivo" required><Select value={f.dest_site_code} onChange={(e) => setF({ ...f, dest_site_code: e.target.value })}><option value="">Scegli…</option>{meta!.sites.filter((s: any) => s.code !== f.site_code && !s.archived).map((s: any) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</Select></Field>
            ) : (
              <Field label={role === 'supplier' ? 'Fornitore' : 'Cliente'} required className="sm:col-span-2"><PartyPicker role={role} value={f.party} onChange={(p) => setF({ ...f, party: p })} /></Field>
            )}
            {!transfer && <Field label="Paese di consegna"><Select value={f.dest_country} onChange={(e) => setF({ ...f, dest_country: e.target.value })}>{COUNTRIES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>}
            {!transfer && f.direction === 'uscita' && <Field label="Destinazione" className="sm:col-span-2" hint="Se diversa dalla sede del cliente"><Input value={f.dest_address} onChange={(e) => setF({ ...f, dest_address: e.target.value })} /></Field>}
          </div>
          {f.dest_country !== 'IT' && f.direction === 'uscita' && <div className="mt-3"><InfoBox>Consegna in {countryName(f.dest_country)}: dopo la registrazione metti il DDT in un fascicolo spedizione, altrimenti non si può fatturare (DDT-R8).</InfoBox></div>}
        </Card>
        <Card title="Trasporto e file">
          <div className="space-y-4">
            <Field label="Trasporto a cura" required><Select value={f.transport_by} onChange={(e) => setF({ ...f, transport_by: e.target.value })}>{Object.entries(dm.data?.transport_by ?? {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
            {f.transport_by === 'vettore' && <Field label="Vettore" required><PartyPicker role="carrier" value={f.carrier} onChange={(p) => setF({ ...f, carrier: p })} /></Field>}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Colli"><Input value={f.packages} onChange={(e) => setF({ ...f, packages: e.target.value })} placeholder="4 carrelli CC" /></Field>
              <Field label="Peso lordo (kg)"><Input type="number" value={f.gross_weight} onChange={(e) => setF({ ...f, gross_weight: e.target.value })} /></Field>
            </div>
            <Field label="Aspetto dei beni"><Input value={f.goods_appearance} onChange={(e) => setF({ ...f, goods_appearance: e.target.value })} /></Field>
            <Field label="PDF del DDT" required><FilePick value={pdf} onChange={setPdf} label="Allega il PDF o la scansione" /></Field>
            <Field label="Altro allegato" hint="Es. foto del DDT firmato"><FilePick value={extra} onChange={setExtra} label="Allega" /></Field>
          </div>
        </Card>
      </div>
      <Card title="Righe" className="mt-4" sub={transfer ? 'Ogni riga: articolo, lotto di partenza e serra di arrivo. Il magazzino crea il lotto figlio nella sede di arrivo (DDT-R4).' : createsLots ? 'Per le piante indica la serra di arrivo: si creano i lotti come in Arrivo merce. Materiali e testo libero non creano lotti.' : f.direction === 'uscita' ? 'Indica il lotto: la giacenza non cambia finché non si fattura (DDT-R3).' : undefined}>
        <div className="space-y-3">
          {lines.map((l, i) => (
            <div key={i} className="grid gap-3 rounded-2xl bg-paper p-3 md:grid-cols-6">
              <Field label="Tipo"><Select value={l.kind} onChange={(e) => setLine(i, { ...blankLine(e.target.value as any) })} disabled={transfer}><option value="articolo">Piante (articolo)</option><option value="materiale">Materiale</option><option value="testo">Testo libero</option></Select></Field>
              {l.kind === 'articolo' && <Field label="Articolo" required className="md:col-span-2"><ComboBox value={l.article_code} onChange={(v) => loadLots(i, v)} options={(articles ?? []).map((x: any) => ({ value: x.code, label: x.code, sub: x.description }))} /></Field>}
              {l.kind === 'materiale' && <Field label="Materiale" required className="md:col-span-2"><Select value={l.material_id} onChange={(e) => setLine(i, { material_id: e.target.value, unit: materials.data?.find((m) => String(m.id) === e.target.value)?.unit ?? 'pz' })}><option value="">Scegli…</option>{(materials.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.description}</option>)}</Select></Field>}
              {l.kind === 'testo' && <Field label="Descrizione" required className="md:col-span-2"><Input value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} /></Field>}
              <Field label="Quantità" required><Input type="number" min={0} value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} /></Field>
              <Field label="Unità"><Input value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })} /></Field>
              {l.kind === 'articolo' && <Field label="Codice passaporto" hint={transfer ? 'Obbligatorio tra province diverse (DDT-R18)' : undefined}><Input value={l.passport_code} onChange={(e) => setLine(i, { passport_code: e.target.value })} /></Field>}
              {l.kind === 'articolo' && f.direction === 'uscita' && (
                <Field label="Lotto e posizione" required={transfer} className="md:col-span-3">
                  <Select value={l.lot_id && l.location_id ? `${l.lot_id}:${l.location_id}` : ''} onChange={(e) => { const [lot, loc] = e.target.value.split(':'); setLine(i, { lot_id: lot ?? '', location_id: loc ?? '' }); }}>
                    <option value="">{l.lots == null ? 'Scegli prima l\'articolo' : l.lots.length ? 'Scegli il lotto…' : `Nessun lotto in ${f.site_code}`}</option>
                    {(l.lots ?? []).flatMap((lot: any) => lot.positions.map((p: any) => <option key={`${lot.id}:${p.location_id}`} value={`${lot.id}:${p.location_id}`}>{lot.code} · {p.code} · {n(p.qty)} pz{lot.blocked ? ' · BLOCCATO' : ''}</option>))}
                  </Select>
                </Field>
              )}
              {l.kind === 'articolo' && (transfer || createsLots) && (
                <Field label={transfer ? 'Serra o terrazza di arrivo' : 'Dove arrivano'} required className="md:col-span-2">
                  <Select value={l.to_location_id} onChange={(e) => setLine(i, { to_location_id: e.target.value })}><option value="">Scegli…</option>{siteLocs(transfer ? f.dest_site_code : f.site_code).map((x: any) => <option key={x.id} value={x.id}>{x.code}</option>)}</Select>
                </Field>
              )}
              {l.kind === 'articolo' && createsLots && <Field label="Prezzo unitario (€)"><Input type="number" step="0.01" value={l.unit_price} onChange={(e) => setLine(i, { unit_price: e.target.value })} /></Field>}
              {lines.length > 1 && <div className="flex items-end md:col-start-6"><Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => setLines(lines.filter((_, j) => j !== i))}>Togli</Button></div>}
            </div>
          ))}
          <Button size="sm" icon={<Plus size={15} />} onClick={() => setLines([...lines, blankLine(transfer ? 'articolo' : lines[lines.length - 1]?.kind)])}>Riga</Button>
        </div>
      </Card>
      <Card className="mt-4"><Field label="Note"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field></Card>
      <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
        <RequiredNote later={false} className="mr-auto" />
        <ErrorBox>{a.error}</ErrorBox>
        <Button onClick={() => nav('/ddt')}>Annulla</Button>
        <Button variant="primary" size="lg" loading={a.busy} onClick={save}>Registra il DDT</Button>
      </div>
    </Page>
  );
}

// ====================================================================== Scheda DDT

export function DdtDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { can, user } = useAuth();
  const toast = useToast();
  const dm = useDdtMeta();
  const { data: d, loading, error, reload } = useFetch<any>(`/ddt/${id}`);
  const [modal, setModal] = useState<string | null>(null);
  const [f, setF] = useState<any>({});
  const [file, setFile] = useState<Uploaded | null>(null);
  const shipments = useFetch<any[]>(d && d.direction === 'uscita' && d.dest_country !== 'IT' && !d.shipment_id ? '/shipments' : null, d ? { country: d.dest_country, status: 'in_preparazione' } : undefined);
  const a = useAction();
  if (loading && !d) return <Page><Loading /></Page>;
  if (error) return <Page><ErrorBox>{error}</ErrorBox></Page>;
  if (!d) return null;
  const open = (m: string, init: any = {}) => { setF(init); a.setError(null); setModal(m); };
  const act = (path: string, body: any, msg: string, after?: () => void) => a.run(async () => { await api(path, { body }); toast(msg); setModal(null); reload(); after?.(); });
  const sale = d.direction === 'uscita' && d.causale_kind === 'vendita';
  const foreign = d.direction === 'uscita' && d.dest_country !== 'IT';
  const menu = [
    d.can_edit && { id: 'edit', label: 'Modifica', onSelect: () => open('edit', { number: d.number, date: d.date, transport_start: d.transport_start, packages: d.packages ?? '', gross_weight: d.gross_weight ?? '', goods_appearance: d.goods_appearance ?? '', dest_address: d.dest_address ?? '', notes: d.notes ?? '', reason: '' }) },
    d.status === 'registrato' && can('ddt') && !(sale && can('vendite')) && { id: 'inv', label: d.direction === 'ingresso' ? 'Collega la fattura del fornitore' : 'Collega la fattura', onSelect: () => open('invoice', { invoice_number: '', invoice_date: today(), invoice_amount: '' }) },
    d.status === 'contestato' && can('ddt') && { id: 'inv2', label: 'Collega la fattura del fornitore', onSelect: () => open('invoice', { invoice_number: '', invoice_date: today(), invoice_amount: '' }) },
    d.direction === 'ingresso' && d.status === 'registrato' && can('ddt') && { id: 'contest', label: 'Contesta (merce mancante o danneggiata)', onSelect: () => open('contest', { note: '' }) },
    d.status === 'contestato' && can('ddt') && { id: 'resolve', label: 'Chiudi la contestazione', onSelect: () => open('resolve', { note: '' }) },
    d.status === 'fatturato' && user?.is_admin && !d.sale_doc_id && { id: 'uninv', label: 'Scollega la fattura (amministratore)', onSelect: () => open('uninvoice', { reason: '' }) },
    d.status !== 'annullato' && can('ddt_annulla') && { id: 'cancel', label: 'Annulla il DDT', danger: true, onSelect: () => open('cancel', { reason: '' }) },
    user?.is_admin && { id: 'del', label: 'Elimina (dopo 10 anni)', danger: true, onSelect: () => open('delete') },
  ].filter(Boolean) as any[];
  return (
    <Page>
      <PageHeader icon={<FileText size={21} />} crumbs={<Link to="/ddt" className="hover:underline">Registro DDT</Link>}
        title={<span className="flex flex-wrap items-center gap-3">DDT {d.number} <span className="text-ink-2">del {date(d.date)}</span><Badge tone={d.direction}>{d.direction}</Badge><Badge tone={d.status}>{dm.data?.status_label[d.status] ?? d.status}</Badge></span>}
        sub={`${d.causale_name} · ${d.transfer ? `da ${d.site_code} a ${d.dest_site_code}` : `${d.party?.name ?? ''}${d.dest_country !== 'IT' ? ` · ${countryName(d.dest_country)}` : ''}`} · registrato da ${d.user_name ?? '–'}`}
        actions={<>
          {sale && d.status === 'registrato' && can('vendite') && (!foreign || d.shipment_id) && <Button variant="primary" icon={<Receipt size={16} />} onClick={() => nav(`/vendite?ddt=${d.id}`)}>Fattura in Vendite</Button>}
          {foreign && !d.shipment_id && d.status !== 'annullato' && can('fascicoli') && <Button variant="primary" icon={<Ship size={16} />} onClick={() => open('shipment', { shipment_id: '' })}>Metti in un fascicolo</Button>}
          {d.direction === 'uscita' && d.dest_country !== 'IT' && d.status !== 'annullato' && <Button icon={<FileText size={16} />} onClick={() => apiDownload(`/ddts/${d.id}/cmr.pdf`, {}, `CMR_DDT-${d.number}.pdf`).then(reload).catch((e) => toast(e.message, 'err'))}>CMR precompilato{d.cmr_number ? ` ${d.cmr_number}` : ''}</Button>}
          {menu.length > 0 && <MenuButton label="Azioni" items={menu} />}
        </>} />
      <DdtNav />
      {d.status === 'annullato' && <div className="mb-4"><InfoBox tone="amber">Annullato: {d.cancel_reason}</InfoBox></div>}
      {d.status === 'contestato' && <div className="mb-4"><InfoBox tone="amber">Contestato: {d.contest_note}</InfoBox></div>}
      {d.invoice_alert && d.invoice_alert.state !== 'ok' && <div className="mb-4"><InfoBox tone="amber"><AlertTriangle size={14} className="mr-1 inline" />Da fatturare entro il {date(d.invoice_alert.due)} (fattura differita, DDT-R7).</InfoBox></div>}
      {foreign && !d.shipment_id && d.status !== 'annullato' && <div className="mb-4"><InfoBox tone="amber">Consegna in {countryName(d.dest_country)}: il DDT va in un fascicolo spedizione prima della fattura (DDT-R8).</InfoBox></div>}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Righe" className="lg:col-span-2" pad={false}>
          <table className="w-full text-[13.5px]">
            <thead><tr><Th>Articolo o materiale</Th><Th className="text-right">Quantità</Th><Th>Lotti</Th><Th>Passaporto</Th></tr></thead>
            <tbody>{d.lines.map((l: any) => (
              <tr key={l.id}>
                <Td className="font-semibold">{l.article_code ?? l.material_name ?? l.description}{l.article_code && l.description && <div className="text-[12px] font-normal text-ink-3">{l.description}</div>}</Td>
                <Td className="num text-right">{n(l.qty)} {l.unit}</Td>
                <Td>{l.lots.map((x: any) => <div key={`${x.lot_id}${x.role}`} className="flex items-center gap-1.5"><Link to={`/lotti/${x.lot_id}`}><LotCode code={x.code} size="sm" /></Link>{x.role === 'arrivo' && <span className="text-[11.5px] text-ink-3">{d.transfer ? 'lotto di arrivo' : 'creato'}</span>}</div>)}</Td>
                <Td className="num">{l.passport_code ?? (l.passport_required ? <span className="text-rust">manca</span> : '–')}</Td>
              </tr>
            ))}</tbody>
          </table>
        </Card>
        <div className="space-y-4">
          <Card title="Dati">
            <div className="space-y-1.5 text-[13.5px]">
              {d.party && <div><span className="text-ink-3">{d.direction === 'ingresso' ? 'Da' : 'A'}:</span> <b>{d.party.name}</b>{d.party.vat && <span className="text-ink-3"> · {d.party.vat}</span>}</div>}
              {d.dest_address && <div><span className="text-ink-3">Destinazione:</span> {d.dest_address}</div>}
              <div><span className="text-ink-3">Inizio trasporto:</span> {date(d.transport_start)} · a cura del {dm.data?.transport_by[d.transport_by]?.toLowerCase()}{d.carrier_name && ` (${d.carrier_name})`}</div>
              {(d.packages || d.gross_weight) && <div><span className="text-ink-3">Colli e peso:</span> {[d.packages, d.gross_weight && `${n(d.gross_weight)} kg`].filter(Boolean).join(' · ')}</div>}
              {d.goods_appearance && <div><span className="text-ink-3">Aspetto:</span> {d.goods_appearance}</div>}
              {d.invoice_number && <div><span className="text-ink-3">Fattura:</span> <b>{d.invoice_number}</b> del {date(d.invoice_date)}{d.invoice_amount != null && ` · ${eur(d.invoice_amount)}`}</div>}
              {d.shipment && <div><span className="text-ink-3">Fascicolo:</span> <Link className="font-semibold text-leaf-2 hover:underline" to={`/spedizioni/${d.shipment.id}`}>{d.shipment.code}</Link></div>}
              {d.op_id && <div><span className="text-ink-3">Movimento di magazzino:</span> <Link className="font-semibold text-leaf-2 hover:underline" to={`/movimenti?op=${d.op_id}`}>operazione {d.op_id}</Link></div>}
              {d.notes && <div className="pt-1 text-ink-2">{d.notes}</div>}
              <div className="pt-1 text-[12px] text-ink-3">Si conserva fino al {date(d.retained_until)} (10 anni).</div>
            </div>
          </Card>
          <Card title="File">
            <div className="flex flex-wrap gap-1.5">{d.attachments.map((x: any) => <AttachmentLink key={x.id} a={x} />)}</div>
            {can('ddt') && d.status !== 'annullato' && <div className="mt-3 flex gap-2"><div className="flex-1"><FilePick value={file} onChange={setFile} label="Aggiungi un allegato" /></div>{file && <Button loading={a.busy} onClick={() => a.run(async () => { await api(`/ddt/${d.id}/attachments`, { body: { url: file.url } }); setFile(null); toast('Allegato aggiunto'); reload(); })}>Salva</Button>}</div>}
          </Card>
        </div>
      </div>
      <Card title="Storico" className="mt-4" pad={false}>
        {!d.history.length ? <Empty icon={<History size={20} />}>Nessuna modifica.</Empty> : (
          <table className="w-full text-[13px]"><tbody>{d.history.map((h: any) => <tr key={h.id}><Td className="whitespace-nowrap text-ink-3">{dateTime(h.at)}</Td><Td>{h.user_name}</Td><Td className="font-semibold">{h.field}</Td><Td className="text-ink-3">{h.before ?? '–'} → {h.after ?? '–'}</Td><Td className="text-ink-2">{h.note}</Td></tr>)}</tbody></table>
        )}
      </Card>

      {modal === 'edit' && (
        <Modal title={`Modifica DDT ${d.number}`} sub={d.status === 'fatturato' ? 'Il DDT è fatturato: l\'amministratore può correggere, con il motivo (DDT-R6).' : 'Le modifiche restano nello storico.'} onClose={() => setModal(null)}
          footer={<><Button onClick={() => setModal(null)}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => a.run(async () => { const body: any = {};
              for (const [k, v] of Object.entries(f)) if (k !== 'reason' && String(v ?? '') !== String(d[k] ?? '')) body[k] = v === '' ? null : v;
              if (!Object.keys(body).length) { setModal(null); return; }
              await api(`/ddt/${d.id}`, { method: 'PATCH', body: { ...body, reason: f.reason || undefined } }); toast('DDT aggiornato'); setModal(null); reload(); })}>Salva</Button></>}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Numero"><Input value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} /></Field>
            <Field label="Data"><Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
            <Field label="Inizio trasporto"><Input type="date" value={f.transport_start} onChange={(e) => setF({ ...f, transport_start: e.target.value })} /></Field>
            <Field label="Colli"><Input value={f.packages} onChange={(e) => setF({ ...f, packages: e.target.value })} /></Field>
            <Field label="Peso lordo (kg)"><Input type="number" value={f.gross_weight} onChange={(e) => setF({ ...f, gross_weight: e.target.value })} /></Field>
            <Field label="Aspetto dei beni"><Input value={f.goods_appearance} onChange={(e) => setF({ ...f, goods_appearance: e.target.value })} /></Field>
            <Field label="Destinazione" className="sm:col-span-2"><Input value={f.dest_address} onChange={(e) => setF({ ...f, dest_address: e.target.value })} /></Field>
            <Field label="Note" className="sm:col-span-2"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
            {d.status === 'fatturato' && <Field label="Motivo della correzione" required className="sm:col-span-2"><Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>}
          </div>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {modal === 'invoice' && (
        <Modal title="Collega la fattura" sub={sale ? 'Per le vendite di solito si fattura da Vendite, che scala anche la giacenza. Qui annoti una fattura fatta altrove.' : undefined} onClose={() => setModal(null)}
          footer={<><Button onClick={() => setModal(null)}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => act(`/ddt/${d.id}/invoice`, f, 'DDT fatturato')}>Salva</Button></>}>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Numero fattura" required><Input value={f.invoice_number} onChange={(e) => setF({ ...f, invoice_number: e.target.value })} /></Field>
            <Field label="Data" required><Input type="date" value={f.invoice_date} onChange={(e) => setF({ ...f, invoice_date: e.target.value })} /></Field>
            <Field label="Importo (€)"><Input type="number" value={f.invoice_amount} onChange={(e) => setF({ ...f, invoice_amount: e.target.value })} /></Field>
          </div>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {(modal === 'contest' || modal === 'resolve') && (
        <Modal title={modal === 'contest' ? 'Contesta il DDT' : 'Chiudi la contestazione'} onClose={() => setModal(null)}
          footer={<><Button onClick={() => setModal(null)}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => act(`/ddt/${d.id}/contest`, { note: f.note, resolve: modal === 'resolve' }, modal === 'contest' ? 'DDT contestato' : 'Contestazione chiusa')}>Salva</Button></>}>
          <Field label={modal === 'contest' ? 'Cosa manca o è danneggiato' : 'Come si è chiusa'} required><Textarea value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {(modal === 'cancel' || modal === 'uninvoice') && (
        <Modal title={modal === 'cancel' ? `Annulla il DDT ${d.number}` : 'Scollega la fattura'} sub={modal === 'cancel' ? `Resta nel registro come «Annullato»${d.op_id ? '; il movimento di magazzino legato si storna' : ''} (DDT-R5).` : undefined} onClose={() => setModal(null)}
          footer={<><Button onClick={() => setModal(null)}>Indietro</Button><Button variant="danger" loading={a.busy} onClick={() => act(`/ddt/${d.id}/${modal}`, { reason: f.reason }, modal === 'cancel' ? 'DDT annullato' : 'Fattura scollegata')}>Conferma</Button></>}>
          <Field label="Motivo" required><Textarea value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {modal === 'delete' && (
        <Modal title="Elimina il DDT" sub={`Si può eliminare solo dopo 10 anni dalla data del documento (fino al ${date(d.retained_until)}).`} onClose={() => setModal(null)}
          footer={<><Button onClick={() => setModal(null)}>Indietro</Button><Button variant="danger" loading={a.busy} onClick={() => a.run(async () => { await api(`/ddt/${d.id}`, { method: 'DELETE' }); toast('DDT eliminato'); nav('/ddt'); })}>Elimina definitivamente</Button></>}>
          <ErrorBox>{a.error}</ErrorBox>
        </Modal>
      )}
      {modal === 'shipment' && (
        <Modal title="Metti il DDT in un fascicolo" sub={`Fascicoli per ${countryName(d.dest_country)} in preparazione, oppure uno nuovo.`} onClose={() => setModal(null)}
          footer={<><Button onClick={() => setModal(null)}>Annulla</Button>
            <Button loading={a.busy} onClick={() => a.run(async () => { const r = await api<any>('/shipments', { body: { country: d.dest_country, party_id: d.party_id, carrier_id: d.carrier_id, planned_departure: d.transport_start, ddt_ids: [d.id] } }); toast(`Creato il fascicolo ${r.code}`); nav(`/spedizioni/${r.id}`); })}>Nuovo fascicolo</Button>
            <Button variant="primary" disabled={!f.shipment_id} loading={a.busy} onClick={() => act(`/shipments/${f.shipment_id}/ddts`, { ddt_ids: [d.id] }, 'DDT collegato')}>Collega</Button></>}>
          <Field label="Fascicolo esistente"><Select value={f.shipment_id} onChange={(e) => setF({ ...f, shipment_id: e.target.value })}><option value="">{shipments.data?.length ? 'Scegli…' : 'Nessuno in preparazione'}</option>{(shipments.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.code} · {s.party_name} · partenza {date(s.planned_departure)}</option>)}</Select></Field>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
    </Page>
  );
}

/** Scheda lotto: DDT in ingresso e in uscita con i codici del passaporto, anche dei lotti di origine (DDT-R19) */
export function LotDdtCard({ lotId }: { lotId: number }) {
  const { can } = useAuth();
  const show = ['ddt', 'ddt_annulla', 'fascicoli', 'ddt_export', 'vendite', 'carico'].some(can);
  const { data } = useFetch<any>(show ? `/lots/${lotId}/ddt` : null);
  if (!show) return null;
  if (!data) return <Loading />;
  if (!data.rows.length && !data.outgoing_unbilled) return <Card><Empty icon={<FileText size={22} />}>Nessun DDT registrato per questo lotto o per i lotti da cui viene.</Empty></Card>;
  return (
    <Card title="DDT e passaporti" sub="Tracciabilità del lotto: da chi è arrivato e a chi è andato (DDT-R19)." pad={false}>
      {data.outgoing_unbilled > 0 && <div className="px-6 pt-4"><InfoBox>{n(data.outgoing_unbilled)} piante in uscita con DDT non ancora fatturato: sono ancora in giacenza finché non si emette la fattura.</InfoBox></div>}
      <table className="w-full text-[13px]">
        <thead><tr><Th>DDT</Th><Th>Data</Th><Th>Controparte</Th><Th className="text-right">Q.tà</Th><Th>Passaporto</Th></tr></thead>
        <tbody>{data.rows.map((r: any, i: number) => (
          <tr key={i} className={cx(r.status === 'annullato' && 'text-ink-3 line-through')}>
            <Td><Link to={`/ddt/${r.id}`} className="font-semibold text-leaf-2 hover:underline">{r.number}</Link> <Badge tone={r.direction}>{r.direction}</Badge>{r.inherited && <div className="text-[11.5px] text-ink-3">dal lotto di origine {r.lot_code}</div>}</Td>
            <Td>{date(r.date)}</Td>
            <Td>{r.counterpart}{r.dest_country && r.dest_country !== 'IT' && <span className="text-ink-3"> · {r.dest_country}</span>}</Td>
            <Td className="num text-right">{n(r.lot_qty)}</Td>
            <Td className="num">{r.passport_code ?? '–'}</Td>
          </tr>
        ))}</tbody>
      </table>
    </Card>
  );
}
