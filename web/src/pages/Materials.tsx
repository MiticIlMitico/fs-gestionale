import { useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { Plus, Package, ShoppingCart, Share2, ClipboardCheck, SprayCan, ArrowRight } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api } from '../lib/api';
import { n, eur, eur3, date, today } from '../lib/format';
import { useFetch, PageHeader, Card, Field, Input, Select, Button, ErrorBox, useAction, useToast, Th, Td, Loading, Empty, Modal, Badge, cx, InfoBox, Checkbox, RequiredNote } from '../components/ui';
import { LabelCard } from './PhytoLabel';
import { warehouseConfig, materialValue, MaterialField } from '../../../server/domain/materialFields';

export default function Materials() {
  const { user, refreshMeta } = useAuth();
  const toast = useToast();
  const { data, loading, reload } = useFetch<any[]>('/materials/warehouses');
  const [add, setAdd] = useState<any>(null);
  const { busy, error, run } = useAction();
  return (
    <div className="mx-auto max-w-[1300px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
      <PageHeader
        icon={<Package size={21} />}
        title="Materiali"
        sub="Un magazzino per ogni tipo di materiale: vasi, ciotole, vassoi, etichette, terriccio, concimi e altro. I prodotti fitosanitari sono nel Quaderno di campagna."
        help={<ul>
          <li><b>A pezzo</b> (vasi, ciotole, vassoi, etichette): giacenza contata per sede. Si comprano a bancali e con <b>Distribuisci alle sedi</b> si dice quanti vanno a IT-001 e quanti a IT-002. Nel rinvaso i vasi escono da soli.</li>
          <li><b>Solo registro</b> (terriccio, concimi): si registrano gli acquisti per vedere ogni quanto si ricompra e come cambia il prezzo. Non entrano nel costo dei lotti.</li>
          <li>I <b>prodotti fitosanitari</b> si gestiscono nel <b>Quaderno di campagna</b>, con giacenza per sede che scende da sola a ogni trattamento.</li>
          <li>Ogni magazzino chiede solo i dati che servono: il diametro per vasi e ciotole, i fori per i vassoi, la confezione per terriccio e concimi.</li>
          <li>L'<b>unità di misura</b> si sceglie quando crei il materiale e non si cambia: lo stesso prodotto in una confezione diversa è un altro materiale.</li>
          <li>L'amministratore può aggiungere altri magazzini.</li>
          <li>Nei dati di prova i prodotti con «(demo)» nel nome sono esempi: sostituiteli con i vostri.</li>
        </ul>}
        actions={user?.is_admin && <Button icon={<Plus size={16} />} onClick={() => setAdd({ code: '', name: '', mode: 'registro' })}>Nuovo magazzino</Button>}
      />
      {loading && !data ? <Loading /> : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {data?.map((w) => w.section === 'fitosanitario' ? (
            // FITO-1: i fitosanitari vivono nel Quaderno di campagna; qui resta solo un collegamento
            <Link key={w.code} to="/quaderno-di-campagna?tab=prodotti" className="group rounded-[20px] border border-dashed border-line-strong bg-white/60 p-4 hover:bg-white">
              <div className="flex items-center justify-between">
                <SprayCan size={18} className="text-leaf" />
                <Badge>collegamento</Badge>
              </div>
              <div className="mt-3 flex items-center gap-1.5 text-base font-semibold group-hover:text-leaf">{w.name} <ArrowRight size={15} /></div>
              <div className="mt-1 text-[12.5px] text-ink-3">Si gestiscono nel Quaderno di campagna: giacenza per sede e scarico a ogni trattamento.</div>
            </Link>
          ) : (
            <Link key={w.code} to={`/materiali/${w.code}`} className="group rounded-[20px] bg-white shadow-[var(--shadow-card)] p-4 hover:border-leaf">
              <div className="flex items-center justify-between">
                <Package size={18} className="text-leaf" />
                <Badge tone={w.mode === 'pezzo' ? 'attiva' : undefined}>{w.mode === 'pezzo' ? 'a pezzo' : 'solo registro'}</Badge>
              </div>
              <div className="mt-3 text-base font-semibold group-hover:text-leaf">{w.name}</div>
              <div className="mt-1 text-[12.5px] text-ink-3 num">{w.materials} {w.materials === 1 ? 'materiale' : 'materiali'} · spesa 12 mesi {eur(w.spend_year)}</div>
              {w.is_pot ? <div className="mt-1 text-[11.5px] text-clay">Scarico automatico nel rinvaso</div> : null}
            </Link>
          ))}
        </div>
      )}
      {add && (
        <Modal title="Nuovo magazzino materiali" onClose={() => setAdd(null)} footer={<><Button variant="ghost" onClick={() => setAdd(null)}>Annulla</Button><Button variant="primary" loading={busy} onClick={() => run(async () => { await api('/materials/warehouses', { body: add }); setAdd(null); reload(); refreshMeta(); toast('Magazzino creato'); })}>Crea magazzino</Button></>}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Nome" required><Input value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value, code: add.code || e.target.value.toLowerCase().replace(/[^a-z0-9]/g, '') })} /></Field>
            <Field label="Codice" required hint="Lettere minuscole e numeri, senza spazi"><Input value={add.code} onChange={(e) => setAdd({ ...add, code: e.target.value })} /></Field>
            <Field label="Gestione" className="col-span-2" required hint="I campi di un magazzino nuovo sono: confezione o formato e una descrizione libera."><Select value={add.mode} onChange={(e) => setAdd({ ...add, mode: e.target.value })}><option value="pezzo">A pezzo (giacenza contata per sede)</option><option value="registro">Solo registro acquisti</option></Select></Field>
            <RequiredNote later={false} className="col-span-2" />
            <div className="col-span-2"><ErrorBox>{error}</ErrorBox></div>
          </div>
        </Modal>
      )}
    </div>
  );
}

export function PurchaseModal({ material, onClose, onDone }: { material: any; onClose: () => void; onDone: () => void }) {
  const { meta } = useAuth();
  const piece = material.mode === 'pezzo';
  const [f, setF] = useState<any>({ date: today(), supplier: '', qty: '', unit: material.unit, pallets: '', pcs_per_pallet: '', unit_price: '', total: '', document: '', site_code: piece ? '' : 'IT-001' });
  const { busy, error, run } = useAction();
  const qty = f.pallets && f.pcs_per_pallet ? Number(f.pallets) * Number(f.pcs_per_pallet) : Number(f.qty || 0);
  return (
    <Modal title={`Acquisto · ${material.description}`} onClose={onClose} width="max-w-2xl"
      footer={<><Button variant="ghost" onClick={onClose}>Annulla</Button><Button variant="primary" loading={busy} onClick={() => run(async () => { await api('/material-purchases', { body: { ...f, material_id: material.id, site_code: f.site_code || null } }); onDone(); })}>Registra acquisto</Button></>}>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Field label="Data" required><Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Fornitore"><Input list="sup" value={f.supplier} onChange={(e) => setF({ ...f, supplier: e.target.value })} /></Field>
        <Field label="DDT o fattura"><Input value={f.document} onChange={(e) => setF({ ...f, document: e.target.value })} /></Field>
        <datalist id="sup">{meta?.suppliers.map((s) => <option key={s} value={s} />)}</datalist>
        {piece ? (
          <>
            <Field label="Bancali"><Input type="number" value={f.pallets} onChange={(e) => setF({ ...f, pallets: e.target.value })} /></Field>
            <Field label="Pezzi per bancale"><Input type="number" value={f.pcs_per_pallet} onChange={(e) => setF({ ...f, pcs_per_pallet: e.target.value })} /></Field>
            <Field label="oppure pezzi totali"><Input type="number" disabled={!!(f.pallets && f.pcs_per_pallet)} value={f.pallets && f.pcs_per_pallet ? qty : f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field>
          </>
        ) : (
          <Field label={`Quantità (${material.unit})`} required hint={`L'unità è quella del materiale: ${material.unit}`}><Input type="number" min={0} value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field>
        )}
        <Field label={`Prezzo per ${piece ? 'pezzo' : 'unità'} (€)`} hint="Indica il prezzo unitario oppure il totale"><Input type="number" step="0.001" value={f.unit_price} onChange={(e) => setF({ ...f, unit_price: e.target.value })} /></Field>
        <Field label="oppure totale (€)"><Input type="number" step="0.01" value={f.total} onChange={(e) => setF({ ...f, total: e.target.value })} /></Field>
        <Field label="Sede" required={!piece} hint={piece ? 'Lascia «Da distribuire» per dividere i bancali tra le sedi dopo' : undefined}>
          <Select value={f.site_code} onChange={(e) => setF({ ...f, site_code: e.target.value })}>
            {piece && <option value="">Da distribuire</option>}
            {meta?.sites.map((s) => <option key={s.code}>{s.code}</option>)}
          </Select>
        </Field>
        <div className="col-span-full text-[13px] text-ink-2 num">Totale: {n(qty)} {f.unit} {f.unit_price && `· ${eur(qty * Number(f.unit_price))}`}</div>
        <RequiredNote later={false} className="col-span-full" />
        <div className="col-span-full"><ErrorBox>{error}</ErrorBox></div>
      </div>
    </Modal>
  );
}

function DistributeModal({ purchase, onClose, onDone }: { purchase: any; onClose: () => void; onDone: () => void }) {
  const { meta } = useAuth();
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const { busy, error, run } = useAction();
  const left = purchase.qty - purchase.distributed;
  const byPallet = !!purchase.pcs_per_pallet;
  return (
    <Modal title="Distribuisci alle sedi" sub={`${n(purchase.pallets)} bancali × ${n(purchase.pcs_per_pallet)} pz · da distribuire ${n(left)} pz`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Annulla</Button><Button variant="primary" loading={busy} onClick={() => run(async () => { await api(`/material-purchases/${purchase.id}/distribute`, { body: { allocations: Object.entries(alloc).map(([s, v]) => (byPallet ? { site_code: s, pallets: Number(v) } : { site_code: s, qty: Number(v) })) } }); onDone(); })}>Distribuisci</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        {meta?.sites.map((s) => <Field key={s.code} label={`${s.code} · ${byPallet ? 'bancali' : 'pezzi'}`}><Input type="number" min={0} value={alloc[s.code] ?? ''} onChange={(e) => setAlloc({ ...alloc, [s.code]: e.target.value })} /></Field>)}
        <div className="col-span-2"><ErrorBox>{error}</ErrorBox></div>
      </div>
    </Modal>
  );
}

/** MAT-1: i campi vengono dalla configurazione del magazzino (server/domain/materialFields.ts) */
export function MaterialForm({ warehouse, initial, prefill, onClose, onDone }: { warehouse: { code: string; name: string; mode: string; is_pot?: number }; initial?: any; prefill?: Record<string, string>; onClose: () => void; onDone: () => void }) {
  const cfg = warehouseConfig(warehouse);
  const [f, setF] = useState<any>(() => initial
    ? { ...initial, ...Object.fromEntries(cfg.fields.map((x) => [x.key, materialValue(initial, x.key) ?? ''])) }
    : { warehouse_code: warehouse.code, description: '', unit: '', ...Object.fromEntries(cfg.fields.map((x) => [x.key, ''])), ...prefill });
  const { busy, error, run } = useAction();
  const save = () => run(async () => { initial ? await api(`/materials/${initial.id}`, { method: 'PUT', body: f }) : await api('/materials', { body: f }); onDone(); });
  return (
    <Modal title={initial ? `Modifica ${initial.description}` : `Nuovo materiale · ${warehouse.name}`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Annulla</Button><Button variant="primary" loading={busy} onClick={save}>Salva materiale</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Nome" className="col-span-2" required hint="Come lo riconoscete in magazzino"><Input autoFocus value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder={warehouse.is_pot ? 'es. Vaso ø14 grigio' : warehouse.code === 'etichette' ? 'es. Etichette 3×8 – blocco 3000' : ''} /></Field>
        {cfg.fields.map((x) => (
          <Field key={x.key} label={x.label} required={x.required} hint={x.hint} className={x.wide ? 'col-span-2' : undefined}>
            <Input type={x.type === 'number' ? 'number' : 'text'} step={x.type === 'number' ? 'any' : undefined} min={x.type === 'number' ? 0 : undefined} placeholder={x.placeholder} value={f[x.key] ?? ''} onChange={(e) => setF({ ...f, [x.key]: e.target.value })} />
          </Field>
        ))}
        {cfg.unit && (
          initial
            ? <Field label="Unità di misura" hint="Si sceglie alla creazione e non si cambia. Per una confezione diversa crea un altro materiale."><Input value={initial.unit} disabled /></Field>
            : <Field label="Unità di misura" hint={cfg.unitHint}><Input value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} placeholder={cfg.unitPlaceholder ?? 'es. sacchi 70 L'} /></Field>
        )}
        {!cfg.unit && <p className="col-span-2 text-[12px] text-ink-3">Si conta a pezzi (pz).</p>}
        {initial && <div className="col-span-2"><Checkbox checked={!!f.archived} onChange={(v) => setF({ ...f, archived: v })} label="Archiviato (non compare più nelle scelte)" /></div>}
        <RequiredNote className="col-span-2" />
        <div className="col-span-2"><ErrorBox>{error}</ErrorBox></div>
      </div>
    </Modal>
  );
}

/** Valore di un campo in tabella, con la sua unità */
const cell = (m: any, x: MaterialField) => {
  const v = materialValue(m, x.key);
  if (v == null || v === '') return '–';
  return typeof v === 'number' ? `${String(v).replace('.', ',')}${x.suffix ? ' ' + x.suffix : ''}` : v;
};

export function MaterialWarehouse() {
  const { code } = useParams();
  const nav = useNavigate();
  const { can, meta, refreshMeta } = useAuth();
  const toast = useToast();
  const w = meta?.warehouses.find((x) => x.code === code);
  const { data, loading, reload } = useFetch<any[]>('/materials', { warehouse: code });
  const [modal, setModal] = useState<any>(null);
  if (!w) return <div className="p-6">Magazzino non trovato</div>;
  if (w.section === 'fitosanitario') return <Navigate to="/quaderno-di-campagna?tab=prodotti" replace />;
  const piece = w.mode === 'pezzo';
  // Solo le colonne pertinenti: quelle del magazzino che hanno almeno un valore
  const cols = warehouseConfig(w).fields.filter((x) => x.column && (data ?? []).some((m) => cell(m, x) !== '–'));
  const done = (msg: string) => { setModal(null); reload(); refreshMeta(); toast(msg); };
  return (
    <div className="mx-auto max-w-[1300px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
      <PageHeader crumbs={<><Link to="/materiali" className="hover:underline">Magazzini materiali</Link> / {w.name}</>} title={w.name} sub={piece ? 'Giacenza contata per sede.' : 'Solo registro acquisti: nessuno scarico automatico e nessun costo sul lotto.'}
        actions={can('materiali') && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setModal({ t: 'new' })}>Nuovo materiale</Button>} />
      <div className="overflow-x-auto rounded-[20px] bg-white shadow-[var(--shadow-card)]">
        {loading && !data ? <Loading /> : !data?.length ? <Empty>Nessun materiale</Empty> : (
          <table className="w-full text-[13px]">
            <thead><tr><Th>Materiale</Th>{cols.map((x) => <Th key={x.key} className={x.type === 'number' ? 'text-right' : undefined}>{x.column}</Th>)}{piece && meta!.sites.map((s) => <Th key={s.code} className="text-right">{s.code} (pz)</Th>)}{piece && <Th className="text-right whitespace-normal!">Da distribuire</Th>}<Th className="text-right whitespace-normal!">Ultimo prezzo</Th><Th className="whitespace-normal!">Ultimo acquisto</Th><Th /></tr></thead>
            <tbody>
              {data.map((m) => (
                <tr key={m.id} className={cx('cursor-pointer hover:bg-paper', m.archived && 'opacity-50')} onClick={() => nav(`/materiali/m/${m.id}`)}>
                  <Td className="min-w-[160px] font-medium">{m.description}<div className="text-[11.5px] text-ink-3">{m.unit}</div></Td>
                  {cols.map((x) => <Td key={x.key} className={cx('whitespace-nowrap', x.type === 'number' && 'text-right num', x.wide && 'max-w-xs truncate')}>{cell(m, x)}</Td>)}
                  {piece && meta!.sites.map((s) => <Td key={s.code} className={cx('text-right num font-medium', m.stock[s.code] < 0 && 'text-rust')}>{n(m.stock[s.code])}</Td>)}
                  {piece && <Td className="text-right num">{m.undistributed ? n(m.undistributed) : '–'}</Td>}
                  <Td className="text-right num">{m.last_purchase ? eur3(m.last_price) : '–'}</Td>
                  <Td className="num">{date(m.last_purchase)}</Td>
                  <Td className="text-right" >
                    {can('materiali') && <Button size="sm" icon={<ShoppingCart size={13} />} aria-label={`Registra un acquisto di ${m.description}`} title="Registra un acquisto" onClick={(e) => { e.stopPropagation(); setModal({ t: 'buy', m }); }}>Acquisto</Button>}
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {modal?.t === 'new' && <MaterialForm warehouse={w} onClose={() => setModal(null)} onDone={() => done('Materiale creato')} />}
      {modal?.t === 'buy' && <PurchaseModal material={{ ...modal.m, mode: w.mode }} onClose={() => setModal(null)} onDone={() => done('Acquisto registrato')} />}
    </div>
  );
}

function PriceTrend({ points }: { points: { date: string; unit_price: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  if (points.length < 2) return <Empty>Servono almeno due acquisti</Empty>;
  const W = 520, H = 140, p = 30;
  const vals = points.map((x) => x.unit_price);
  const min = Math.min(...vals) * 0.95, max = Math.max(...vals) * 1.05;
  const x = (i: number) => p + (i * (W - 2 * p)) / (points.length - 1);
  const y = (v: number) => H - 20 - ((v - min) / (max - min || 1)) * (H - 40);
  const d = points.map((pt, i) => `${i ? 'L' : 'M'}${x(i)},${y(pt.unit_price)}`).join(' ');
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Andamento del prezzo unitario">
        <line x1={p} x2={W - p} y1={H - 20} y2={H - 20} stroke="#e7e3da" />
        <path d={d} fill="none" stroke="#3a6fb5" strokeWidth="2" />
        {points.map((pt, i) => (
          <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <circle cx={x(i)} cy={y(pt.unit_price)} r={12} fill="transparent" />
            <circle cx={x(i)} cy={y(pt.unit_price)} r={hover === i ? 5 : 4} fill="#3a6fb5" stroke="white" strokeWidth="2" />
          </g>
        ))}
        <text x={p} y={H - 4} fontSize="10" fill="#7b847d">{date(points[0].date)}</text>
        <text x={W - p} y={H - 4} fontSize="10" fill="#7b847d" textAnchor="end">{date(points[points.length - 1].date)}</text>
        <text x={x(points.length - 1)} y={y(vals[vals.length - 1]) - 9} fontSize="11" fill="#1c2620" textAnchor="end">{eur3(vals[vals.length - 1])}</text>
      </svg>
      {hover != null && <div className="pointer-events-none absolute top-0 rounded bg-ink px-2 py-1 text-[12px] text-white" style={{ left: `${(x(hover) / W) * 100}%` }}>{date(points[hover].date)} · {eur3(points[hover].unit_price)}</div>}
    </div>
  );
}

const MOV_LABEL: Record<string, string> = {
  acquisto: 'Acquisto', distribuzione: 'Distribuzione alle sedi', rettifica: 'Rettifica dopo conteggio', rinvaso: 'Uscita nel rinvaso', storno: 'Storno',
  trattamento: 'Trattamento', storno_trattamento: 'Storno trattamento',
};

export function MaterialDetail() {
  const { id } = useParams();
  const { can, meta } = useAuth();
  const toast = useToast();
  const { data: m, loading, reload } = useFetch<any>(`/materials/${id}`);
  const [modal, setModal] = useState<any>(null);
  const [adj, setAdj] = useState({ site_code: 'IT-001', counted: '' });
  const act = useAction();
  if (loading && !m) return <div className="p-6"><Loading /></div>;
  // FITO-1: un prodotto fitosanitario si gestisce con il permesso «fitosanitario» e ha giacenza per sede
  const phyto = m.section === 'fitosanitario';
  const perm = phyto ? 'fitosanitario' : 'materiali';
  const piece = m.mode === 'pezzo' || phyto;
  const done = (msg: string) => { setModal(null); reload(); toast(msg); };
  return (
    <div className="mx-auto max-w-[1300px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
      <PageHeader crumbs={phyto
          ? <><Link to="/quaderno-di-campagna" className="hover:underline">Quaderno di campagna</Link> / <Link to="/quaderno-di-campagna?tab=prodotti" className="hover:underline">Magazzino prodotti</Link></>
          : <><Link to="/materiali" className="hover:underline">Magazzini materiali</Link> / <Link to={`/materiali/${m.warehouse_code}`} className="hover:underline">{m.warehouse_name}</Link></>} title={m.description}
        sub={[...warehouseConfig({ code: m.warehouse_code, mode: m.mode }).fields.filter((x) => cell(m, x) !== '–').map((x) => `${x.label.replace(/ \(cm\)$/, '')}: ${cell(m, x)}`), `unità: ${m.unit}`].join(' · ')}
        actions={can(perm) && <><Button onClick={() => setModal({ t: 'edit' })}>Modifica</Button><Button variant="primary" icon={<ShoppingCart size={15} />} onClick={() => setModal({ t: 'buy' })}>Registra acquisto</Button></>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {piece && meta!.sites.map((s) => <div key={s.code} className="rounded-[20px] bg-white shadow-[var(--shadow-card)] px-4 py-3"><div className="text-[12px] text-ink-3">Giacenza {s.code}</div><div className={cx('num text-xl font-semibold', m.stock[s.code] < 0 && 'text-rust')}>{n(Math.round(m.stock[s.code] * 1000) / 1000)} {m.unit}</div></div>)}
        <div className="rounded-[20px] bg-white shadow-[var(--shadow-card)] px-4 py-3"><div className="text-[12px] text-ink-3">Ultimo prezzo</div><div className="num text-xl font-semibold">{eur3(m.last_price)}</div></div>
        <div className="rounded-[20px] bg-white shadow-[var(--shadow-card)] px-4 py-3"><div className="text-[12px] text-ink-3">Si riacquista in media ogni</div><div className="num text-xl font-semibold">{m.avg_repurchase_days != null ? `${m.avg_repurchase_days} giorni` : '–'}</div>{m.avg_repurchase_days != null && <div className="text-[11.5px] text-ink-3">circa {Math.round(m.avg_repurchase_days / 7)} settimane</div>}</div>
      </div>
      {phyto && <div className="mt-4"><LabelCard materialId={m.id} editable={can('fitosanitario')} /></div>}
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card title="Andamento del prezzo" className="lg:col-span-2"><PriceTrend points={m.price_trend} /></Card>
        <Card title="Quantità e spesa" pad={false}>
          <table className="w-full text-[13px]">
            <thead><tr><Th>Periodo</Th><Th className="text-right">Quantità</Th><Th className="text-right">Spesa</Th></tr></thead>
            <tbody>
              {m.by_year.map((r: any) => <tr key={r.period} className="bg-paper font-semibold"><Td>{r.period}</Td><Td className="text-right num">{n(r.qty)}</Td><Td className="text-right num">{eur(r.spend)}</Td></tr>)}
              {m.by_month.slice().reverse().map((r: any) => <tr key={r.period}><Td className="num">{r.period.slice(5)}/{r.period.slice(0, 4)}</Td><Td className="text-right num">{n(r.qty)}</Td><Td className="text-right num">{eur(r.spend)}</Td></tr>)}
            </tbody>
          </table>
        </Card>
      </div>
      <Card title="Storico acquisti" className="mt-4" pad={false}>
        {!m.purchases.length ? <Empty>Nessun acquisto</Empty> : (
          <table className="w-full text-[13px]">
            <thead><tr><Th>Data</Th><Th>Fornitore</Th><Th>Documento</Th><Th className="text-right">Quantità</Th>{m.mode === 'pezzo' && <Th>Bancali</Th>}<Th className="text-right">€/unità</Th><Th className="text-right">Totale</Th><Th>Sede</Th><Th /></tr></thead>
            <tbody>
              {m.purchases.map((p: any) => (
                <tr key={p.id}>
                  <Td className="num">{date(p.date)}</Td><Td>{p.supplier ?? '–'}</Td><Td>{p.document ?? '–'}</Td>
                  <Td className="text-right num">{n(p.qty)} {p.unit}</Td>
                  {m.mode === 'pezzo' && <Td className="num">{p.pallets ? `${p.pallets} × ${n(p.pcs_per_pallet)}` : '–'}</Td>}
                  <Td className="text-right num">{eur3(p.unit_price)}</Td><Td className="text-right num">{eur(p.total)}</Td>
                  <Td>{p.site_code ?? (piece ? <span className="text-[12px]">{n(p.distributed)} / {n(p.qty)} distribuiti</span> : '–')}</Td>
                  <Td className="text-right">{piece && !p.site_code && p.distributed < p.qty && can(perm) && <Button size="sm" icon={<Share2 size={13} />} onClick={() => setModal({ t: 'dist', p })}>Distribuisci alle sedi</Button>}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {piece && (
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          {can(perm) && (
            <Card title="Rettifica giacenza">
              <div className="space-y-3">
                <Field label="Sede"><Select value={adj.site_code} onChange={(e) => setAdj({ ...adj, site_code: e.target.value })}>{meta!.sites.map((s) => <option key={s.code}>{s.code}</option>)}</Select></Field>
                <Field label={phyto ? `Quantità contata (${m.unit})` : 'Pezzi contati'} required><Input type="number" step="any" value={adj.counted} onChange={(e) => setAdj({ ...adj, counted: e.target.value })} /></Field>
                <Button icon={<ClipboardCheck size={15} />} loading={act.busy} onClick={() => act.run(async () => { const r = await api(`/materials/${m.id}/adjust`, { body: adj }); toast(r.diff ? `Giacenza corretta: ${r.diff > 0 ? '+' : ''}${n(r.diff)} ${m.unit}` : 'Il conteggio coincide con la giacenza: nessuna correzione'); setAdj({ ...adj, counted: '' }); reload(); })}>Registra conteggio</Button>
                <ErrorBox>{act.error}</ErrorBox>
              </div>
            </Card>
          )}
          <Card title="Movimenti" pad={false} className="lg:col-span-2">
            <div className="max-h-96 overflow-y-auto scroll-thin">
              <table className="w-full text-[13px]">
                <thead><tr><Th>Data</Th><Th>Sede</Th><Th>Causale</Th><Th className="text-right">Q.tà</Th><Th>Lotto</Th><Th>Utente</Th></tr></thead>
                <tbody>{m.movements.map((x: any) => <tr key={x.id}><Td className="num">{date(x.date)}</Td><Td>{x.site_code}</Td><Td>{MOV_LABEL[x.causale] ?? x.causale}{x.notes && <div className="text-[11px] text-ink-3">{x.notes}</div>}</Td><Td className={cx('text-right num', x.qty < 0 ? 'text-rust' : 'text-leaf')}>{x.qty > 0 ? '+' : ''}{n(x.qty)}</Td><Td>{x.lot_code && <Link to={`/lotti/${x.lot_id}`} className="font-mono text-[12px] hover:underline">{x.lot_code}</Link>}</Td><Td>{x.user_name}</Td></tr>)}</tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
      {modal?.t === 'buy' && <PurchaseModal material={m} onClose={() => setModal(null)} onDone={() => done('Acquisto registrato')} />}
      {modal?.t === 'dist' && <DistributeModal purchase={modal.p} onClose={() => setModal(null)} onDone={() => done('Distribuzione registrata')} />}
      {modal?.t === 'edit' && <MaterialForm warehouse={{ code: m.warehouse_code, name: m.warehouse_name, mode: m.mode, is_pot: m.is_pot }} initial={m} onClose={() => setModal(null)} onDone={() => done('Materiale salvato')} />}
      {phyto && <div className="mt-4"><InfoBox>Prodotto fitosanitario: la giacenza scende da sola a ogni trattamento e risale se il trattamento si storna. Non entra nel costo del lotto.</InfoBox></div>}
      {!piece && <div className="mt-4"><InfoBox>Materiale sfuso o di consumo: resta nel registro acquisti e non entra nel costo del lotto.</InfoBox></div>}
    </div>
  );
}
