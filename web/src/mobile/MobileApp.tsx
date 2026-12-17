import { useEffect, useState, ReactNode } from 'react';
import { Routes, Route, Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, MoveRight, Repeat2, Trash, Search, Sprout, PackagePlus, ClipboardCheck, Droplets, Monitor, Sun, Home, Archive, SprayCan, Contact, Phone, Mail } from 'lucide-react';
import { useAuth, useDestinations } from '../lib/auth';
import { api } from '../lib/api';
import { n, date, ORIGIN_LABEL, REASON_LABEL, today, lotsPlants } from '../lib/format';
import { Button, Input, Select, Field, ErrorBox, LotCode, Badge, Loading, useAction, useToast, cx, useFetch } from '../components/ui';
import { RepotModal, useNotifyClosed } from '../components/LotActions';
import GenealogyTree from '../components/GenealogyTree';
import Cutting from '../pages/Cutting';
import Receive from '../pages/Receive';
import { RegisterTreatment, ClosedAreas } from '../pages/Phyto';
import { LegendPill, CustomerNoteAlert } from '../pages/Customers';
import { EventForm } from '../pages/PhytoEvents';

function Screen({ title, back = '/m', children }: { title: ReactNode; back?: string | null; children: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-full max-w-md flex-col bg-paper">
      <header className="sticky top-0 z-10 flex items-center gap-2 rounded-b-[24px] bg-night px-3 pb-3.5 pt-3 text-white shadow-lg" style={{ paddingTop: 'max(12px, env(safe-area-inset-top))' }}>
        {back && <Link to={back} className="rounded-full bg-white/10 p-2 hover:bg-white/15" aria-label="Indietro"><ArrowLeft size={19} /></Link>}
        <h1 className="px-1 text-[17px] font-bold">{title}</h1>
      </header>
      <div className="flex-1 p-4">{children}</div>
    </div>
  );
}

const ACTIONS = [
  { to: '/m/lotto?next=sposta', label: 'Sposta', hint: 'In altra serra, stessa sede', icon: MoveRight, perm: 'sposta', tone: 'bg-lime text-night' },
  { to: '/m/attivita', label: 'Attività', hint: 'Concime, acqua, lavori', icon: Droplets, perm: 'fitosanitario', tone: 'bg-sky-soft text-sky' },
  { to: '/m/lotto?next=rinvasa', label: 'Rinvaso', hint: 'Vaso nuovo, etichetta', icon: Repeat2, perm: 'rinvasa', tone: 'bg-sky-soft text-sky' },
  { to: '/m/lotto?next=scarta', label: 'Scarto', hint: 'Moria, malattia, qualità', icon: Trash, perm: 'scarta', tone: 'bg-clay-soft text-clay' },
  { to: '/m/lotto?next=scheda', label: 'Consulta lotto', hint: 'Giacenza e storia', icon: Search, tone: 'bg-paper-2 text-ink' },
  { to: '/m/talea', label: 'Nuove talee', hint: 'Messa a radicare', icon: Sprout, perm: 'carico', tone: 'bg-leaf-soft text-leaf-2' },
  { to: '/m/ricevimento', label: 'Arrivo merce', hint: 'DDT del fornitore', icon: PackagePlus, perm: 'carico', tone: 'bg-amber-soft text-amber' },
  { to: '/m/inventario', label: 'Inventario', hint: 'Pezzi contati', icon: ClipboardCheck, perm: 'rettifiche', tone: 'bg-paper-2 text-ink' },
  { to: '/m/trattamento', label: 'Trattamento', hint: 'Quaderno di campagna', icon: SprayCan, perm: 'fitosanitario', tone: 'bg-leaf-soft text-leaf-2' },
  { to: '/m/clienti', label: 'Clienti', hint: 'Telefono, note, storico', icon: Contact, perm: 'clienti', tone: 'bg-paper-2 text-ink' },
];

function HomeScreen() {
  const { user, can, logout } = useAuth();
  return (
    <Screen title="SFsolution · in serra" back={null}>
      <div className="hero-bg mb-4 rounded-[22px] p-4">
        <div className="text-[22px] font-extrabold leading-tight tracking-[-0.02em]">Ciao {user?.full_name.split(' ')[0]}</div>
        <p className="mt-1 text-[13px] text-ink-2">Cosa hai fatto in serra? Ogni operazione aggiorna subito il magazzino, come dal computer.</p>
      </div>
      <ClosedAreas />
      <div className="grid grid-cols-2 gap-3">
        {ACTIONS.filter((a) => !a.perm || can(a.perm)).map((a) => (
          <Link key={a.to} to={a.to} className="flex aspect-[5/4] flex-col justify-between rounded-[22px] bg-white p-4 shadow-[var(--shadow-card)] transition-transform active:scale-[.97]">
            <span className={cx('flex h-11 w-11 items-center justify-center rounded-2xl', a.tone)}><a.icon size={21} /></span>
            <span>
              <span className="block text-[15px] font-bold leading-tight">{a.label}</span>
              <span className="block text-[11.5px] text-ink-3">{a.hint}</span>
            </span>
          </Link>
        ))}
      </div>
      <div className="mt-6 flex items-center justify-between text-[13px]">
        <Link to="/" className="flex items-center gap-1.5 rounded-full bg-white px-3.5 py-2 font-semibold text-ink-2 shadow-[var(--shadow-card)]"><Monitor size={15} /> Versione computer</Link>
        <button onClick={logout} className="rounded-full px-3 py-2 font-semibold text-ink-3">Esci</button>
      </div>
    </Screen>
  );
}

/** Trova il lotto: per codice (bastano le ultime cifre) o dall'elenco dell'area */
function LotPicker() {
  const [params] = useSearchParams();
  const next = params.get('next') ?? 'scheda';
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [found, setFound] = useState<any[] | null>(null);
  const [site, setSite] = useState('IT-001');
  const [area, setArea] = useState('');
  const { meta } = useAuth();
  const dests = useDestinations(site);
  const inArea = useFetch<any[]>(area ? '/lots/folder' : null, { location_id: area });
  useEffect(() => {
    if (q.trim().length < 2) return setFound(null);
    const t = setTimeout(() => api('/lots/search', { query: { q } }).then(setFound), 200);
    return () => clearTimeout(t);
  }, [q]);
  const go = (id: number, loc?: number) => nav(`/m/lotto/${id}/${next}${loc ? `?loc=${loc}` : ''}`);
  const label = { sposta: 'Sposta', rinvasa: 'Rinvaso', scarta: 'Scarto', scheda: 'Consulta lotto' }[next] ?? 'Lotto';
  const areaRows = (inArea.data ?? []).filter((r) => String(r.location_id) === area);
  return (
    <Screen title={`${label}: scegli il lotto`}>
      <Field label="Codice lotto" hint="Bastano le ultime cifre, es. 034-A">
        <Input autoFocus inputMode="text" className="h-12 font-mono text-lg uppercase" value={q} onChange={(e) => setQ(e.target.value.toUpperCase())} />
      </Field>
      {found && (
        <ul className="mt-3 space-y-2">
          {found.length === 0 && <li className="text-sm text-ink-3">Nessun lotto</li>}
          {found.map((f) => (
            <li key={f.id}>
              <button onClick={() => go(f.id, f.positions.length === 1 ? f.positions[0].location_id : undefined)} className="w-full rounded-[18px] bg-white p-3.5 text-left shadow-[var(--shadow-card)] active:bg-lime-soft">
                <div className="flex items-center justify-between"><LotCode code={f.code} size="lg" /><Badge tone={f.status}>{f.status}</Badge></div>
                <div className="text-[13px] text-ink-2">{f.article_code} · {n(f.stock)} pz</div>
                <div className="text-[12px] text-ink-3">{f.positions.map((p: any) => `${p.code} (${n(p.qty)})`).join(', ')}</div>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="my-5 text-center text-[12px] uppercase tracking-wider text-ink-3">oppure dall'elenco della serra o terrazza</div>
      <div className="grid grid-cols-3 gap-2">
        <Select className="h-11" value={site} onChange={(e) => { setSite(e.target.value); setArea(''); }}>{meta?.sites.map((s) => <option key={s.code}>{s.code}</option>)}</Select>
        <Select className="col-span-2 h-11" value={area} onChange={(e) => setArea(e.target.value)}>
          <option value="">Serra o terrazza…</option>
          {dests.map((d) => <option key={d.id} value={d.id}>{d.code.replace(/^IT-\d{3}-/, '')} · {d.type}</option>)}
        </Select>
      </div>
      {area && (inArea.loading && !inArea.data ? <Loading /> : (
        <ul className="mt-3 space-y-2">
          {areaRows.length > 0 && <li className="px-1 text-[13px] font-semibold text-ink-2 num">{lotsPlants(new Set(areaRows.map((r) => r.lot_id)).size, areaRows.reduce((t, r) => t + r.pcs, 0))}</li>}
          {areaRows.map((r) => (
            <li key={r.lot_id}>
              <button onClick={() => go(r.lot_id, r.location_id)} className="w-full rounded-[18px] bg-white p-3.5 text-left shadow-[var(--shadow-card)] active:bg-lime-soft">
                <div className="flex items-center justify-between"><LotCode code={r.code} size="lg" /><span className="num text-lg font-semibold">{n(r.pcs)} <span className="text-[12px] font-medium text-ink-3">{r.pcs === 1 ? 'pianta' : 'piante'}</span></span></div>
                <div className="text-[13px] text-ink-2">{r.article_code} · {r.status}</div>
              </button>
            </li>
          ))}
          {inArea.data && areaRows.length === 0 && <li className="text-sm text-ink-3">Area vuota</li>}
        </ul>
      ))}
    </Screen>
  );
}

function useLotData(id: string | undefined) {
  return useFetch<any>(id ? `/lots/${id}` : null);
}

function MoveScreen() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const { data: lot } = useLotData(id);
  const nav = useNavigate();
  const { user, can } = useAuth();
  const notifyClosed = useNotifyClosed();
  const [from, setFrom] = useState(params.get('loc') ?? '');
  const [to, setTo] = useState('');
  const [qty, setQty] = useState('');
  const [scrap, setScrap] = useState('');
  const [reason, setReason] = useState('');
  const dests = useDestinations(lot?.site_code);
  const { busy, error, run } = useAction();
  useEffect(() => {
    if (!lot) return;
    const f = from || String(lot.positions[0]?.location_id ?? '');
    setFrom(f);
    setQty(String(lot.positions.find((p: any) => String(p.location_id) === f)?.qty ?? ''));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lot]);
  if (!lot) return <Screen title="Sposta in altra serra"><Loading /></Screen>;
  const here = lot.positions.find((p: any) => String(p.location_id) === from)?.qty ?? 0;
  return (
    <Screen title="Sposta in altra serra" back="/m/lotto?next=sposta">
      <LotHeader lot={lot} />
      {lot.status !== 'aperto' ? <ErrorBox>Il lotto è {lot.status}: non si può spostare.</ErrorBox> : (
        <div className="space-y-4">
          <Field label="Da">
            <Select className="h-12" value={from} onChange={(e) => { setFrom(e.target.value); setQty(String(lot.positions.find((p: any) => String(p.location_id) === e.target.value)?.qty ?? '')); }}>
              {lot.positions.map((p: any) => <option key={p.location_id} value={p.location_id}>{p.code} · {n(p.qty)} pz</option>)}
            </Select>
          </Field>
          <Field label="Serra o terrazza di arrivo" hint={`Nella sede ${lot.site_code}: il lotto tiene il suo codice. Per l'altra sede usa il computer (Trasferisci ad altra sede).`}>
            <div className="grid grid-cols-4 gap-2">
              {dests.filter((d) => String(d.id) !== from).map((d) => (
                <button key={d.id} onClick={() => setTo(String(d.id))} className={cx('flex h-12 items-center justify-center gap-1 rounded-2xl border font-mono text-[15px] font-semibold transition-colors', to === String(d.id) ? 'border-night bg-night text-lime' : 'border-transparent bg-white shadow-[var(--shadow-card)]')}>
                  {d.type === 'terrazza' ? <Sun size={13} /> : <Home size={13} />}{d.code.replace(/^IT-\d{3}-/, '')}
                </button>
              ))}
            </div>
          </Field>
          <Field label={`Quantità (presenti ${n(here)})`}><Input className="h-12 text-lg" type="number" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
          {can('scarta') && (
            <div className="grid grid-cols-2 gap-2">
              <Field label="Piante morte"><Input className="h-12" type="number" inputMode="numeric" value={scrap} onChange={(e) => setScrap(e.target.value)} /></Field>
              {Number(scrap) > 0 && <Field label="Causale"><Select className="h-12" value={reason} onChange={(e) => setReason(e.target.value)}><option value="">…</option>{['moria', 'malattia', 'qualita'].map((r) => <option key={r} value={r}>{REASON_LABEL[r]}</option>)}</Select></Field>}
            </div>
          )}
          <ErrorBox>{error}</ErrorBox>
          <Button variant="primary" size="lg" className="w-full" loading={busy} disabled={!to || !qty} onClick={() => run(async () => {
            const r = await api('/ops/move', { body: { date: today(), operator: user?.full_name, moves: [{ lot_id: lot.id, from_location_id: Number(from), to_location_id: Number(to), qty: Number(qty), scrap_qty: Number(scrap || 0), scrap_reason: reason || undefined }] } });
            notifyClosed(r?.closed_lots, 'Spostamento registrato');
            nav(`/m/lotto/${lot.id}/scheda`);
          })}>Conferma spostamento</Button>
        </div>
      )}
    </Screen>
  );
}

function ScrapScreen() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const { data: lot } = useLotData(id);
  const nav = useNavigate();
  const { user } = useAuth();
  const notifyClosed = useNotifyClosed();
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const [loc, setLoc] = useState(params.get('loc') ?? '');
  const { busy, error, run } = useAction();
  if (!lot) return <Screen title="Scarto"><Loading /></Screen>;
  const from = loc || String(lot.positions[0]?.location_id ?? '');
  const pos = lot.positions.find((p: any) => String(p.location_id) === from);
  return (
    <Screen title="Scarto" back="/m/lotto?next=scarta">
      <LotHeader lot={lot} />
      <div className="space-y-4">
        {lot.positions.length > 1 && (
          <Field label="Da">
            <Select className="h-12" value={from} onChange={(e) => setLoc(e.target.value)}>
              {lot.positions.map((p: any) => <option key={p.location_id} value={p.location_id}>{p.code} · {n(p.qty)} pz</option>)}
            </Select>
          </Field>
        )}
        <Field label={pos ? `Pezzi da scartare (presenti ${n(pos.qty)} in ${pos.code})` : 'Pezzi da scartare'}><Input autoFocus className="h-12 text-lg" type="number" inputMode="numeric" min={1} max={pos?.qty} value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
        <div className="grid grid-cols-3 gap-2">
          {['moria', 'malattia', 'qualita'].map((r) => (
            <button key={r} onClick={() => setReason(r)} className={cx('h-14 rounded-2xl border text-[15px] font-semibold', reason === r ? 'border-clay bg-clay text-white' : 'border-transparent bg-white shadow-[var(--shadow-card)]')}>{REASON_LABEL[r]}</button>
          ))}
        </div>
        <ErrorBox>{error}</ErrorBox>
        <Button variant="clay" size="lg" className="w-full" loading={busy} disabled={!qty || !reason} onClick={() => run(async () => {
          const r = await api('/ops/unload', { body: { lot_id: lot.id, location_id: from ? Number(from) : null, qty: Number(qty), reason, causale: 'scarto', date: today(), operator: user?.full_name } });
          notifyClosed(r?.closed_lots, 'Scarto registrato');
          nav(`/m/lotto/${lot.id}/scheda`);
        })}>Registra scarto</Button>
      </div>
    </Screen>
  );
}

function RepotScreen() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const nav = useNavigate();
  return (
    <Screen title="Rinvaso" back="/m/lotto?next=rinvasa">
      <RepotModal lotId={Number(id)} fromLocationId={params.get('loc') ? Number(params.get('loc')) : null} onClose={() => nav('/m')} onDone={(i) => nav(i?.lots?.[0] ? `/m/lotto/${i.lots[0].id}/scheda` : '/m')} />
    </Screen>
  );
}

function LotHeader({ lot }: { lot: any }) {
  return (
    <div className="mb-4 rounded-[22px] bg-white p-4 shadow-[var(--shadow-card)]">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"><LotCode code={lot.code} size="xl" /><Badge tone={lot.status}>{lot.status}</Badge></div>
      <div className="mt-1 font-mono text-[14px]">{lot.article_code}</div>
      <div className="text-[13px] text-ink-2">{lot.article_desc}</div>
    </div>
  );
}

function ActionTile({ to, icon, label, sub, primary }: { to: string; icon: ReactNode; label: string; sub?: string; primary?: boolean }) {
  return (
    <Link to={to} className={cx('flex min-h-[72px] flex-col items-center justify-center gap-0.5 rounded-2xl px-1 py-2 text-center text-[14px] font-semibold leading-tight shadow-[var(--shadow-card)] active:scale-[0.97] transition-transform', primary ? 'bg-night text-white' : 'bg-white')}>
      <span className={primary ? 'text-lime' : 'text-ink-2'}>{icon}</span>
      {label}
      {sub && <span className={cx('text-[11px] font-medium', primary ? 'text-white/70' : 'text-ink-3')}>{sub}</span>}
    </Link>
  );
}

function LotScreen() {
  const { id } = useParams();
  const { data: lot, loading } = useLotData(id);
  const { can } = useAuth();
  const [tree, setTree] = useState(false);
  if (loading || !lot) return <Screen title="Lotto"><Loading /></Screen>;
  const open = lot.status === 'aperto';
  return (
    <Screen title="Scheda lotto" back="/m/lotto?next=scheda">
      <LotHeader lot={lot} />
      <div className="mb-4 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-2xl bg-white p-3 shadow-[var(--shadow-card)]"><div className="text-[11px] text-ink-3">Giacenza</div><div className="num text-xl font-semibold">{n(lot.stock)}</div></div>
        <div className="rounded-2xl bg-white p-3 shadow-[var(--shadow-card)]"><div className="text-[11px] text-ink-3">Disponibile</div><div className="num text-xl font-semibold">{n(lot.available)}</div></div>
        <div className="rounded-2xl bg-white p-3 shadow-[var(--shadow-card)]"><div className="text-[11px] text-ink-3">Scarti</div><div className="num text-xl font-semibold">{n(lot.stats.scrapped)}</div></div>
      </div>
      <div className="mb-4 rounded-[20px] bg-white p-4 text-[14px] shadow-[var(--shadow-card)]">
        <div className="mb-1 text-[12px] uppercase tracking-wider text-ink-3">Posizioni</div>
        {lot.positions.map((p: any) => <div key={p.location_id} className="flex justify-between py-1"><span className="font-mono">{p.code}</span><span className="num font-semibold">{n(p.qty)}</span></div>)}
        {!lot.positions.length && <div className="py-1 text-[13px] text-ink-3">Nessuna: il lotto non ha piante in serra.</div>}
        <div className="mt-2 text-[12.5px] text-ink-2">{ORIGIN_LABEL[lot.origin]} del {date(lot.birth_date)} · {lot.pot_desc ?? 'vaso non indicato'}</div>
      </div>
      {open && (
        <div className="mb-4 grid grid-cols-3 gap-2">
          {can('sposta') && <ActionTile primary to={`/m/lotto/${lot.id}/sposta`} icon={<MoveRight size={20} />} label="Sposta" sub="in altra serra" />}
          {can('rinvasa') && <ActionTile to={`/m/lotto/${lot.id}/rinvasa`} icon={<Repeat2 size={20} />} label="Rinvasa" />}
          {can('scarta') && <ActionTile to={`/m/lotto/${lot.id}/scarta`} icon={<Trash size={20} />} label="Scarta" />}
        </div>
      )}
      {lot.closed && !lot.cancelled ? (
        <div className="mb-4 flex items-start gap-2 rounded-2xl bg-paper-2 px-4 py-3 text-[13.5px] text-ink-2" role="status">
          <Archive size={16} className="mt-0.5 shrink-0" />
          <span>Lotto chiuso: la giacenza è arrivata a zero. Resta consultabile in Lotti › Chiusi e nello Storico, anche dal computer.</span>
        </div>
      ) : null}
      {lot.blocked ? <ErrorBox>Lotto bloccato: {lot.blocks.find((b: any) => !b.unblocked_at)?.reason}</ErrorBox> : null}
      <Button className="w-full" onClick={() => setTree(!tree)}>{tree ? 'Nascondi' : 'Mostra'} genealogia</Button>
      {tree && <div className="mt-3 text-[12px]"><GenealogyTree lotId={lot.id} /></div>}
      {lot.notes.length > 0 && (
        <div className="mt-4 space-y-2">
          {lot.notes.slice(0, 5).map((x: any) => <div key={x.id} className="rounded-2xl bg-white p-3 text-[13px] shadow-[var(--shadow-card)]"><div className="text-[11px] text-ink-3">{date(x.created_at)} · {x.user_name}</div>{x.text}</div>)}
        </div>
      )}
    </Screen>
  );
}

function CountScreen() {
  const [site, setSite] = useState('IT-001');
  const [area, setArea] = useState('');
  const [counts, setCounts] = useState<Record<number, string>>({});
  const { meta } = useAuth();
  const toast = useToast();
  const dests = useDestinations(site);
  const rows = useFetch<any[]>(area ? '/lots/folder' : null, { location_id: area });
  const { busy, error, run } = useAction();
  const list = (rows.data ?? []).filter((r) => String(r.location_id) === area);
  return (
    <Screen title="Conteggio inventario">
      <div className="grid grid-cols-3 gap-2">
        <Select className="h-11" value={site} onChange={(e) => { setSite(e.target.value); setArea(''); }}>{meta?.sites.map((s) => <option key={s.code}>{s.code}</option>)}</Select>
        <Select className="col-span-2 h-11" value={area} onChange={(e) => { setArea(e.target.value); setCounts({}); }}>
          <option value="">Serra o terrazza…</option>
          {dests.map((d) => <option key={d.id} value={d.id}>{d.code.replace(/^IT-\d{3}-/, '')}</option>)}
        </Select>
      </div>
      {!area && <p className="mt-6 px-2 text-center text-[14px] text-ink-3">Scegli la serra o terrazza dove stai contando: compaiono i lotti che ci sono, con i pezzi attesi. Scrivi solo quelli che hai contato.</p>}
      {area && rows.data && !list.length && <p className="mt-6 text-center text-[14px] text-ink-3">Quest'area è vuota.</p>}
      <ul className="mt-4 space-y-2">
        {list.map((r) => (
          <li key={r.lot_id} className="flex items-center gap-3 rounded-[18px] bg-white p-3 shadow-[var(--shadow-card)]">
            <div className="flex-1"><LotCode code={r.code} size="lg" /><div className="text-[12px] text-ink-3">{r.article_code} · attesi {n(r.pcs)}</div></div>
            <Input className="h-12 w-24 text-lg" type="number" inputMode="numeric" placeholder="contati" value={counts[r.lot_id] ?? ''} onChange={(e) => setCounts({ ...counts, [r.lot_id]: e.target.value })} aria-label={`Contati ${r.code}`} />
          </li>
        ))}
      </ul>
      <ErrorBox>{error}</ErrorBox>
      {area && (
        <Button variant="primary" size="lg" className="mt-4 w-full" loading={busy} disabled={!Object.values(counts).some((v) => v !== '')} onClick={() => run(async () => {
          const r = await api<any[]>('/ops/inventory', { body: { date: today(), counts: list.filter((x) => counts[x.lot_id] !== undefined && counts[x.lot_id] !== '').map((x) => ({ lot_id: x.lot_id, location_id: x.location_id, counted: Number(counts[x.lot_id]) })) } });
          const diffs = r.filter((x) => x.ok && x.diff !== 0).length;
          toast(`${r.length === 1 ? '1 conteggio registrato' : `${r.length} conteggi registrati`}, ${diffs === 0 ? 'nessuna rettifica' : diffs === 1 ? '1 rettifica' : `${diffs} rettifiche`}`);
          setCounts({});
          rows.reload();
        })}>Registra conteggi</Button>
      )}
    </Screen>
  );
}

export default function MobileApp() {
  const { can } = useAuth();
  return (
    <div className="min-h-full bg-paper">
      <Routes>
        <Route index element={<HomeScreen />} />
        <Route path="lotto" element={<LotPicker />} />
        <Route path="lotto/:id/scheda" element={<LotScreen />} />
        <Route path="lotto/:id/sposta" element={<MoveScreen />} />
        <Route path="lotto/:id/scarta" element={<ScrapScreen />} />
        <Route path="lotto/:id/rinvasa" element={<RepotScreen />} />
        <Route path="talea" element={<Screen title="Nuovo lotto da talea"><Cutting /></Screen>} />
        <Route path="ricevimento" element={<Screen title="Arrivo merce"><Receive /></Screen>} />
        <Route path="inventario" element={<CountScreen />} />
        <Route path="trattamento" element={can('fitosanitario') ? <Screen title="Registra trattamento"><RegisterTreatment compact /></Screen> : <Navigate to="/m" replace />} />
        <Route path="attivita" element={can('fitosanitario') ? <Screen title="Registra attività"><EventForm compact /></Screen> : <Navigate to="/m" replace />} />
        <Route path="clienti" element={can('clienti') ? <CustomersScreen /> : <Navigate to="/m" replace />} />
        <Route path="clienti/:id" element={can('clienti') ? <CustomerScreen /> : <Navigate to="/m" replace />} />
        <Route path="*" element={<Navigate to="/m" replace />} />
      </Routes>
    </div>
  );
}

/** Clienti dal telefono: cerca, chiama, leggi la nota e le ultime vendite */
function CustomersScreen() {
  const [q, setQ] = useState('');
  const [qq, setQq] = useState('');
  useEffect(() => { const t = setTimeout(() => setQq(q), 250); return () => clearTimeout(t); }, [q]);
  const list = useFetch<{ rows: any[] }>('/customers', { q: qq });
  return (
    <Screen title="Clienti">
      <Field label="Cerca"><Input className="h-12" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome, città, telefono" /></Field>
      {!list.data ? <Loading /> : (
        <ul className="mt-3 space-y-2">
          {!list.data.rows.length && <li className="text-sm text-ink-3">Nessun cliente</li>}
          {list.data.rows.slice(0, 60).map((r) => (
            <li key={r.id}>
              <Link to={`/m/clienti/${r.id}`} className="block rounded-[18px] bg-white p-3.5 shadow-[var(--shadow-card)] active:bg-lime-soft">
                <div className="flex items-center justify-between gap-2"><span className="font-bold">{r.name}</span><LegendPill item={r.main_item} size="sm" /></div>
                <div className="text-[12.5px] text-ink-3">{[r.city, r.last && `ultima: ${date(r.last.date)} · ${r.last.label}`].filter(Boolean).join(' · ')}</div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Screen>
  );
}

function CustomerScreen() {
  const { id } = useParams();
  const card = useFetch<any>(`/parties/${id}/card`);
  const hist = useFetch<{ rows: any[] }>(`/parties/${id}/history`, { limit: 15 });
  if (!card.data) return <Screen title="Cliente" back="/m/clienti"><Loading /></Screen>;
  const { party: p, values, summary: s } = card.data;
  return (
    <Screen title={p.name} back="/m/clienti">
      <div className="mb-3 flex flex-wrap gap-1.5">{values.map((v: any) => <LegendPill key={v.legend_id} item={v} size="sm" />)}</div>
      <CustomerNoteAlert note={p.note} className="mb-3" />
      <div className="grid grid-cols-2 gap-2">
        {(p.phone || p.mobile) && <a href={`tel:${p.mobile || p.phone}`} className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-lime font-bold text-night"><Phone size={17} /> Chiama</a>}
        {p.email && <a href={`mailto:${p.email}`} className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-white font-bold shadow-[var(--shadow-card)]"><Mail size={17} /> Email</a>}
      </div>
      <div className="mt-4 rounded-[18px] bg-white p-3.5 text-[13px] shadow-[var(--shadow-card)]">
        <div>Pezzi {s.year}: <b>{n(s.pieces_year)}</b> · {s.year - 1}: <b>{n(s.pieces_prev_year)}</b></div>
        {s.last_sale && <div className="text-ink-2">Ultima vendita: {s.last_sale.doc_type} {s.last_sale.number} del {date(s.last_sale.date)}</div>}
        {[p.address, p.city].filter(Boolean).length > 0 && <div className="mt-1 text-ink-3">{[p.address, p.zip, p.city].filter(Boolean).join(' ')}</div>}
      </div>
      <div className="mt-4 text-[13px] font-bold">Storico</div>
      <ul className="mt-2 space-y-2">{(hist.data?.rows ?? []).map((e, i) => <li key={i} className="rounded-[14px] bg-white px-3 py-2 text-[12.5px] shadow-[var(--shadow-card)]"><span className="text-ink-3">{date(e.date)}</span> · {e.text}</li>)}</ul>
    </Screen>
  );
}
