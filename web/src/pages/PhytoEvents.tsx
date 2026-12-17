// Quaderno di campagna › Attività: concimazioni, irrigazioni, operazioni colturali. Il modulo è lo stesso su computer e telefono.
import { useEffect, useState } from 'react';
import { Waves, Droplets, FlaskConical, Scissors, Plus, Repeat, Undo2, CheckCircle2, Trash2, Pencil, MessageCircle, List } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api } from '../lib/api';
import { n, date, today } from '../lib/format';
import { useFetch, Card, Field, Input, Select, Textarea, Button, ErrorBox, Modal, Checkbox, Badge, Loading, Empty, FormSection, RequiredNote, useAction, useToast, cx } from '../components/ui';
import { EVENT_KINDS, EventKind, FERTIGATION_METHODS, WATER_PURPOSES, FERT_METHODS, FERT_UNITS, FIELD_JOBS, WATER_METHODS, WATER_SOURCES, WATER_UNITS, shareText } from '../../../server/domain/fieldEvents';
import { LotPicker } from './Phyto';
import { Operator, OperatorField, matchOperator } from './PhytoMaster';
import { AdvisorField } from './PhytoLabel';

const ICON = { fertirrigazione: Waves, concimazione: FlaskConical, irrigazione: Droplets, operazione: Scissors } as const;
const TONE = { fertirrigazione: 'bg-sky-soft text-leaf-2', concimazione: 'bg-leaf-soft text-leaf-2', irrigazione: 'bg-sky-soft text-sky', operazione: 'bg-amber-soft text-amber' } as const;
const it = (v: any) => (v == null ? '' : String(v).replace('.', ','));
type Fert = { id: number; description: string; archived: number; attrs: Record<string, any> };
type Row = { material_id: string; qty: string; unit: string };
const emptyRow = (): Row => ({ material_id: '', qty: '', unit: 'kg' });

/** Apre WhatsApp con il messaggio già scritto: la chat la sceglie chi lo manda */
function ShareButton({ events, children, size = 'sm', variant = 'ghost', className }: { events: any[]; children: string; size?: 'sm' | 'lg'; variant?: 'ghost' | 'secondary'; className?: string }) {
  return <Button size={size} variant={variant} className={className} icon={<MessageCircle size={size === 'lg' ? 17 : 13} />} onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(shareText(events))}`, '_blank', 'noopener')}>{children}</Button>;
}

// ------------------------------------------------------------------ Concimi

function FertilizerModal({ initial, onClose, onDone }: { initial: Partial<Fert>; onClose: () => void; onDone: (id: number) => void }) {
  const [f, setF] = useState({ description: initial.description ?? '', npk: initial.attrs?.npk ?? '', package: initial.attrs?.package ?? '', archived: !!initial.archived });
  const { busy, error, run } = useAction();
  const save = () => run(async () => {
    const body = { warehouse_code: 'concimi', ...f };
    onDone((await api(initial.id ? `/materials/${initial.id}` : '/materials', { method: initial.id ? 'PUT' : 'POST', body: initial.id ? body : { ...body, unit: f.package || 'kg' } })).id);
  });
  return (
    <Modal title={initial.id ? `Modifica ${initial.description}` : 'Nuovo concime'} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Annulla</Button><Button variant="primary" loading={busy} onClick={save}>Salva concime</Button></>}>
      <div className="space-y-3">
        <Field label="Nome" required><Input autoFocus value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Titolo NPK" hint="Azoto, fosforo, potassio"><Input value={f.npk} onChange={(e) => setF({ ...f, npk: e.target.value })} placeholder="es. 20-20-20" /></Field>
          <Field label="Confezione"><Input value={f.package} onChange={(e) => setF({ ...f, package: e.target.value })} placeholder="es. sacco 25 kg" /></Field>
        </div>
        {initial.id && <Checkbox checked={f.archived} onChange={(v) => setF({ ...f, archived: v })} label="Archiviato (non compare più nelle scelte)" />}
        <ErrorBox>{error}</ErrorBox>
      </div>
    </Modal>
  );
}

function FertilizerList({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const { data, loading, reload } = useFetch<Fert[]>('/materials', { warehouse: 'concimi' });
  const [edit, setEdit] = useState<Partial<Fert> | null>(null);
  if (edit) return <FertilizerModal initial={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); toast('Concime salvato'); }} />;
  return (
    <Modal title="Elenco dei concimi" sub="Gli stessi del magazzino Concimi, dove si registrano gli acquisti." onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Chiudi</Button><Button variant="primary" icon={<Plus size={15} />} onClick={() => setEdit({})}>Nuovo concime</Button></>}>
      {loading && !data ? <Loading /> : !data?.length ? <Empty>Nessun concime: aggiungi il primo</Empty> : (
        <ul className="divide-y divide-line">
          {data.map((m) => (
            <li key={m.id} className={cx('flex items-center justify-between gap-3 py-2.5 text-[13.5px]', !!m.archived && 'opacity-50')}>
              <span className="min-w-0"><span className="block font-medium">{m.description}</span><span className="text-[12px] text-ink-3">{[m.attrs.npk && `NPK ${m.attrs.npk}`, m.attrs.package, m.archived && 'archiviato'].filter(Boolean).join(' · ') || 'Titolo non indicato'}</span></span>
              <Button size="sm" variant="ghost" icon={<Pencil size={13} />} onClick={() => setEdit(m)} aria-label={`Modifica ${m.description}`}>Modifica</Button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------ Modulo

const blank = (operator: string) => ({
  date: today(), start_time: '', site: '', location_ids: [] as number[], lot_ids: [] as number[], operator, operator_id: '', advisor: '', notes: '',
  products: [emptyRow()], method: '', water: '', volume: '', volume_unit: 'L', minutes: '', source: '', job: '',
  ec: '', ph: '', purpose: 'normale', acid: '', acid_product: '', acid_qty: '', acid_unit: 'L',
});
type Form = ReturnType<typeof blank>;

/** `repeat`: attività da cui ripartire, con la data di oggi */
export function EventForm({ compact, repeat, onDone }: { compact?: boolean; repeat?: any; onDone?: (e: any) => void }) {
  const { user, meta } = useAuth();
  const toast = useToast();
  const { data: operators } = useFetch<Operator[]>('/phyto/operators');
  const { data: ferts, reload: reloadFerts } = useFetch<Fert[]>('/materials', { warehouse: 'concimi' });
  const { data: recent, reload: reloadRecent } = useFetch<any[]>('/phyto/events');
  const { data: lots } = useFetch<any[]>('/phyto/lots');
  const [kind, setKind] = useState<EventKind>('fertirrigazione');
  const [f, setF] = useState<Form>(() => blank(user?.full_name ?? ''));
  const [newFert, setNewFert] = useState<number | null>(null);
  const [saved, setSaved] = useState<any>(null);
  const { busy, error, setError, run } = useAction();
  const set = (p: Partial<Form>) => setF((c) => ({ ...c, ...p }));

  const copy = (e: any) => {
    setKind(e.kind);
    setSaved(null);
    setError(null);
    set({
      site: e.site_code, location_ids: e.areas.map((a: any) => a.id), lot_ids: [], advisor: e.advisor ?? '', notes: e.notes ?? '',
      products: e.products.length ? e.products.map((p: any) => ({ material_id: String(p.material_id), qty: it(p.qty), unit: p.unit })) : [emptyRow()],
      method: e.data.method ?? '', ec: it(e.data.ec), ph: it(e.data.ph), purpose: e.data.purpose ?? 'normale', acid: e.data.acid == null ? '' : e.data.acid ? 'acidificata' : 'pulita', acid_product: e.data.acid_product ?? '', acid_qty: it(e.data.acid_qty), acid_unit: e.data.acid_unit ?? 'L', water: it(e.data.water), volume: it(e.data.volume), volume_unit: e.data.volume_unit ?? 'L', minutes: it(e.data.minutes), source: e.data.source ?? '', job: e.data.job ?? '',
    });
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (repeat) copy(repeat); }, [repeat]);

  const sites = (meta?.sites ?? []).filter((s) => !s.archived);
  const site = f.site || recent?.[0]?.site_code || sites[0]?.code || '';
  const areas = (meta?.locations ?? []).filter((l) => l.level === 'area' && !l.archived && l.site_code === site).sort((a, b) => a.code.localeCompare(b.code, 'it', { numeric: true }));
  const operatorId = f.operator_id || String(matchOperator(operators, f.operator)?.id ?? 'altro');
  const last = (recent ?? []).filter((e) => e.kind === kind && e.status === 'eseguito').slice(0, 3);
  const setRow = (i: number, p: Partial<Row>) => set({ products: f.products.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const changeKind = (k: EventKind) => { setKind(k); set({ method: '' }); setError(null); };

  const submit = () => run(async () => {
    const r = await api('/phyto/events', { body: { ...f, location_ids: f.lot_ids.length ? [] : f.location_ids, kind, operator_id: operatorId === 'altro' ? null : Number(operatorId), products: f.products.filter((p) => p.material_id).map((p) => ({ ...p, material_id: Number(p.material_id) })) } });
    toast(`${EVENT_KINDS[kind]} registrata`);
    // QA-R2: serra chiusa per un trattamento: si registra lo stesso, ma si avvisa
    for (const w of r.warnings ?? []) toast(w, 'err', 9000);
    setF({ ...blank(user?.full_name ?? ''), site });
    reloadRecent();
    if (compact) (setSaved(r.event), window.scrollTo(0, 0));
    onDone?.(r.event);
  });

  if (saved)
    return (
      <div className="space-y-4">
        <div className="rounded-[22px] bg-leaf-soft p-5">
          <CheckCircle2 size={28} className="text-leaf-2" />
          <div className="mt-2 text-[17px] font-bold">{EVENT_KINDS[saved.kind as EventKind]} registrata</div>
          <div className="mt-1 text-[13.5px] text-ink-2">{saved.site_code} {saved.places} · {saved.details}</div>
        </div>
        <Button variant="primary" size="lg" className="w-full" icon={<Plus size={17} />} onClick={() => setSaved(null)}>Segna un'altra attività</Button>
        <ShareButton events={[saved]} size="lg" variant="secondary" className="w-full">Manda su WhatsApp</ShareButton>
      </div>
    );

  return (
    <div className="space-y-4">
      <div role="radiogroup" aria-label="Cosa hai fatto" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {(Object.keys(EVENT_KINDS) as EventKind[]).map((k) => {
          const I = ICON[k];
          return (
            <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => changeKind(k)}
              className={cx('flex flex-col items-center gap-1.5 rounded-2xl px-2 py-3 text-[12.5px] font-semibold ring-1 transition-transform active:scale-[.97]', kind === k ? 'bg-leaf-soft ring-leaf' : 'bg-white ring-line hover:bg-paper')}>
              <span className={cx('flex h-9 w-9 items-center justify-center rounded-xl', TONE[k])}><I size={18} /></span>{k === 'operazione' ? 'Operazione' : EVENT_KINDS[k]}
            </button>
          );
        })}
      </div>

      {last.length > 0 && !repeat && (
        <div>
          <div className="mb-1.5 text-[12.5px] font-semibold text-ink-2">Come l'altra volta</div>
          <div className="flex flex-col gap-1.5">
            {last.map((e) => (
              <button key={e.id} type="button" onClick={() => copy(e)} className="flex items-center gap-2.5 rounded-2xl bg-white px-3.5 py-2.5 text-left text-[12.5px] ring-1 ring-line hover:bg-paper">
                <Repeat size={14} className="shrink-0 text-ink-3" /><span className="min-w-0 flex-1"><b>{e.site_code} {e.places}</b> · {e.details}</span><span className="shrink-0 text-ink-3 num">{date(e.date)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div>
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[12.5px] font-semibold text-ink-2">Dove<span aria-hidden="true" className="ml-0.5 text-rust">*</span></span>
          {sites.length > 1 && <span className="flex gap-1">{sites.map((s) => <button key={s.code} type="button" aria-pressed={s.code === site} onClick={() => set({ site: s.code, location_ids: [] })} className={cx('rounded-full px-3 py-1.5 text-[12px] font-semibold', s.code === site ? 'bg-night text-white' : 'bg-white text-ink-2 ring-1 ring-line')}>{s.code}</button>)}</span>}
        </div>
        <div className="flex flex-wrap gap-2">
          {areas.map((a) => {
            const on = f.location_ids.includes(a.id);
            return <button key={a.id} type="button" aria-pressed={on} disabled={f.lot_ids.length > 0} onClick={() => set({ site, location_ids: on ? f.location_ids.filter((x) => x !== a.id) : [...f.location_ids, a.id] })} className={cx('min-h-10 min-w-12 rounded-xl px-3 text-[13.5px] font-semibold ring-1 disabled:opacity-40', on ? 'bg-leaf text-white ring-leaf' : 'bg-white ring-line hover:bg-paper')}>{a.code}</button>;
          })}
        </div>
        <p className="mt-1.5 text-[12px] text-ink-3">{f.lot_ids.length ? 'Hai scelto dei lotti precisi: le serre si ricavano da quelli.' : 'Vale per tutte le piante presenti quel giorno. Solo alcuni lotti? Sceglili qui sotto.'}</p>
      </div>
      <FormSection title="Solo alcuni lotti" sub={f.lot_ids.length ? `${n(f.lot_ids.length)} scelti` : 'facoltativo'}>
        <LotPicker lots={lots} selected={f.lot_ids} onChange={(lot_ids) => set({ lot_ids })} required={false} />
      </FormSection>

      {(kind === 'concimazione' || kind === 'fertirrigazione') && (
        <div className="space-y-3">
          {f.products.map((r, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_84px] gap-3 rounded-2xl bg-white p-3 ring-1 ring-line sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_90px_auto]">
              <Field label={f.products.length > 1 ? `Concime ${i + 1}` : 'Concime'} required className="col-span-2 sm:col-span-1">
                <Select value={r.material_id} onChange={(e) => (e.target.value === 'nuovo' ? setNewFert(i) : setRow(i, { material_id: e.target.value }))}>
                  <option value="">Scegli il concime…</option>
                  {(ferts ?? []).filter((m) => !m.archived || String(m.id) === r.material_id).map((m) => <option key={m.id} value={m.id}>{m.description}{m.attrs.npk ? ` · ${m.attrs.npk}` : ''}</option>)}
                  <option value="nuovo">+ Nuovo concime…</option>
                </Select>
              </Field>
              <Field label="Quantità" required><Input inputMode="decimal" value={r.qty} onChange={(e) => setRow(i, { qty: e.target.value })} placeholder="es. 5" /></Field>
              <Field label="Unità"><Select value={r.unit} onChange={(e) => setRow(i, { unit: e.target.value })}>{FERT_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}</Select></Field>
              {f.products.length > 1 && <div className="col-span-2 flex items-end sm:col-span-1"><Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => set({ products: f.products.filter((_, j) => j !== i) })} aria-label={`Togli il concime ${i + 1}`}>Togli</Button></div>}
            </div>
          ))}
          <Button size="sm" icon={<Plus size={14} />} onClick={() => set({ products: [...f.products, emptyRow()] })}>Aggiungi un concime</Button>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {kind === 'concimazione' && <>
          <Field label="Come"><Select value={f.method} onChange={(e) => set({ method: e.target.value })}><option value="">Scegli…</option>{FERT_METHODS.map((x) => <option key={x}>{x}</option>)}</Select></Field>
          <Field label="Litri d'acqua"><Input inputMode="decimal" value={f.water} onChange={(e) => set({ water: e.target.value })} placeholder="es. 500" /></Field>
        </>}
        {kind === 'fertirrigazione' && <>
          <Field label="Litri d'acqua" required hint="Serve per la concentrazione"><Input inputMode="decimal" value={f.water} onChange={(e) => set({ water: e.target.value })} placeholder="es. 1000" /></Field>
          <Field label="Sistema"><Select value={f.method} onChange={(e) => set({ method: e.target.value })}><option value="">Scegli…</option>{FERTIGATION_METHODS.map((x) => <option key={x}>{x}</option>)}</Select></Field>
          <Field label="EC (mS/cm)"><Input inputMode="decimal" value={f.ec} onChange={(e) => set({ ec: e.target.value })} placeholder="es. 1,8" /></Field>
          <Field label="pH"><Input inputMode="decimal" value={f.ph} onChange={(e) => set({ ph: e.target.value })} placeholder="es. 6,2" /></Field>
          <Field label="Durata (minuti)"><Input inputMode="decimal" value={f.minutes} onChange={(e) => set({ minutes: e.target.value })} /></Field>
        </>}
        {kind === 'irrigazione' && <>
          <fieldset className="col-span-2">
            <legend className="mb-1.5 text-[12.5px] font-semibold text-ink-2">Scopo</legend>
            <div className="flex gap-2">{Object.entries(WATER_PURPOSES).map(([k, v]) => (
              <label key={k} className={cx('inline-flex min-h-10 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl px-3 text-[13px] font-semibold ring-1', f.purpose === k ? 'bg-sky-soft ring-sky' : 'bg-white ring-line hover:bg-paper')}>
                <input type="radio" name="purpose" checked={f.purpose === k} onChange={() => set({ purpose: k })} />{v}
              </label>
            ))}</div>
          </fieldset>
          {f.purpose === 'lavaggio' && <>
            <Field label="Acqua del lavaggio" required><Select value={f.acid} onChange={(e) => set({ acid: e.target.value })}><option value="">Scegli…</option><option value="pulita">Pulita</option><option value="acidificata">Acidificata</option></Select></Field>
            {f.acid === 'acidificata' && <>
              <Field label="Acido usato"><Input value={f.acid_product} onChange={(e) => set({ acid_product: e.target.value })} placeholder="es. acido nitrico" /></Field>
              <Field label="Quantità di acido"><div className="flex gap-2"><Input inputMode="decimal" className="min-w-0 flex-1" value={f.acid_qty} onChange={(e) => set({ acid_qty: e.target.value })} aria-label="Quantità di acido" /><Select className="w-20 shrink-0" value={f.acid_unit} onChange={(e) => set({ acid_unit: e.target.value })} aria-label="Unità dell'acido">{FERT_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}</Select></div></Field>
            </>}
          </>}
          <Field label="Durata (minuti)"><Input inputMode="decimal" value={f.minutes} onChange={(e) => set({ minutes: e.target.value })} placeholder="es. 20" /></Field>
          <Field label="Quantità d'acqua"><div className="flex gap-2"><Input inputMode="decimal" className="min-w-0 flex-1" value={f.volume} onChange={(e) => set({ volume: e.target.value })} placeholder="es. 800" aria-label="Quantità d'acqua" /><Select className="w-20 shrink-0" value={f.volume_unit} onChange={(e) => set({ volume_unit: e.target.value })} aria-label="Unità">{WATER_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}</Select></div></Field>
          <Field label="Sistema"><Select value={f.method} onChange={(e) => set({ method: e.target.value })}><option value="">Scegli…</option>{WATER_METHODS.map((x) => <option key={x}>{x}</option>)}</Select></Field>
          <Field label="Da dove viene"><Select value={f.source} onChange={(e) => set({ source: e.target.value })}><option value="">Scegli…</option>{WATER_SOURCES.map((x) => <option key={x}>{x}</option>)}</Select></Field>
        </>}
        {kind === 'operazione' && <Field label="Cosa" required className="col-span-2"><Select value={f.job} onChange={(e) => set({ job: e.target.value })}><option value="">Scegli…</option>{FIELD_JOBS.map((x) => <option key={x}>{x}</option>)}</Select></Field>}
        <Field label="Data" required><Input type="date" max={today()} value={f.date} onChange={(e) => set({ date: e.target.value })} /></Field>
        <Field label="Ora"><Input type="time" value={f.start_time} onChange={(e) => set({ start_time: e.target.value })} /></Field>
      </div>
      {kind === 'operazione' && <p className="text-[12px] text-ink-3">Rinvasi e talee non si riscrivono qui: arrivano da soli dal magazzino nel registro esportato.</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <OperatorField operators={operators} id={operatorId} name={f.operator} onChange={(id, name) => set({ operator_id: id, operator: name })} plain />
        <AdvisorField operators={operators} value={f.advisor} onChange={(advisor) => set({ advisor })} />
        <Field label="Note" className="sm:col-span-2"><Textarea value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
      </div>
      <ErrorBox>{error}</ErrorBox>
      <Button variant="primary" size={compact ? 'lg' : 'md'} className={compact ? 'w-full' : undefined} icon={<CheckCircle2 size={16} />} loading={busy} onClick={submit}>Registra {EVENT_KINDS[kind].toLowerCase()}</Button>
      {!compact && <RequiredNote later={false} />}
      {newFert != null && <FertilizerModal initial={{}} onClose={() => setNewFert(null)} onDone={(id) => { setRow(newFert, { material_id: String(id) }); setNewFert(null); reloadFerts(); }} />}
    </div>
  );
}

// ------------------------------------------------------------------ Elenco

/** Righe di attività: elenco del quaderno e scheda lotto */
export function EventRows({ rows, onRepeat, onReverse }: { rows: any[]; onRepeat?: (e: any) => void; onReverse?: (e: any) => void }) {
  return (
    <ul className="divide-y divide-line">
      {rows.map((e) => {
        const I = ICON[e.kind as EventKind];
        return (
          <li key={e.id} className={cx('flex flex-wrap items-start gap-x-4 gap-y-2 px-5 py-3.5 text-[13px]', e.status === 'stornato' && 'text-ink-3')}>
            <span className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', TONE[e.kind as EventKind])}><I size={17} /></span>
            <div className="min-w-[200px] flex-1">
              <div className="font-semibold">{EVENT_KINDS[e.kind as EventKind]} <span className="font-normal text-ink-2">· {e.site_code} {e.places}</span>{e.status === 'stornato' && <Badge className="ml-2">stornata</Badge>}</div>
              <div className="num">{e.details}</div>
              <div className="text-[12px] text-ink-3 num">{date(e.date)}{e.start_time ? ` ore ${e.start_time}` : ''} · {e.operator}{e.advisor ? ` · indicato da ${e.advisor}` : ''}{e.lots.length ? ` · ${n(e.lots.length)} ${e.lots.length === 1 ? 'lotto' : 'lotti'}` : ''}</div>
              {e.notes && <div className="text-[12px] text-ink-2">{e.notes}</div>}
              {e.reversed_reason && <div className="text-[12px]">Motivo: {e.reversed_reason}</div>}
              {e.missing.length > 0 && <div className="text-[12px] text-amber">Manca: {e.missing.join(', ')}</div>}
            </div>
            {onRepeat && e.status === 'eseguito' && (
              <div className="flex flex-wrap gap-1">
                <Button size="sm" icon={<Repeat size={13} />} onClick={() => onRepeat(e)} aria-label={`Ripeti ${EVENT_KINDS[e.kind as EventKind].toLowerCase()} del ${date(e.date)}`}>Ripeti</Button>
                <ShareButton events={[e]}>WhatsApp</ShareButton>
                <Button size="sm" variant="ghost" icon={<Undo2 size={13} />} onClick={() => onReverse!(e)} aria-label={`Storna ${EVENT_KINDS[e.kind as EventKind].toLowerCase()} del ${date(e.date)}`}>Storna</Button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function ReverseEventModal({ e, onClose, onDone }: { e: any; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  return (
    <Modal title={`Storna ${EVENT_KINDS[e.kind as EventKind].toLowerCase()}`} sub={`${date(e.date)} · ${e.site_code} ${e.places} · ${e.details}`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Chiudi</Button><Button variant="danger" loading={busy} disabled={!reason.trim()} onClick={() => run(async () => { await api(`/phyto/events/${e.id}/reverse`, { body: { reason } }); onDone(); })}>Registra storno</Button></>}>
      <div className="space-y-3">
        <p className="text-[13.5px] text-ink-2">Resta nello storico come stornata. Per correggerla, registrala di nuovo.</p>
        <Field label="Motivo dello storno" required><Input autoFocus value={reason} onChange={(x) => setReason(x.target.value)} placeholder="es. serra sbagliata" /></Field>
        <ErrorBox>{error}</ErrorBox>
      </div>
    </Modal>
  );
}

export function Events() {
  const { meta } = useAuth();
  const toast = useToast();
  const [flt, setFlt] = useState({ kind: '', site: '', from: '', to: '' });
  const { data, loading, reload } = useFetch<any[]>('/phyto/events', Object.fromEntries(Object.entries(flt).filter(([, v]) => v)));
  const [form, setForm] = useState<{ repeat?: any } | null>(null);
  const [rev, setRev] = useState<any>(null);
  const [list, setList] = useState(false);
  const ofToday = (data ?? []).filter((e) => e.date === today() && e.status === 'eseguito');
  const open = (x: { repeat?: any }) => { setForm(x); window.scrollTo({ top: 0 }); };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-[13px] text-ink-2">Concimazioni, irrigazioni e lavori in serra. Dal telefono si segnano in pochi tocchi da <b>In serra › Attività</b>, al posto della chat.</p>
        <div className="flex flex-wrap gap-2">
          <Button icon={<List size={15} />} onClick={() => setList(true)}>Elenco concimi</Button>
          {!form && <Button variant="primary" icon={<Plus size={16} />} onClick={() => open({})}>Nuova attività</Button>}
        </div>
      </div>
      {form && (
        <Card title="Nuova attività" actions={<Button size="sm" variant="ghost" onClick={() => setForm(null)}>Chiudi</Button>}>
          <EventForm key={form.repeat?.id ?? 'nuova'} repeat={form.repeat} onDone={() => { setForm(null); reload(); }} />
        </Card>
      )}
      <Card>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Field label="Cosa"><Select value={flt.kind} onChange={(e) => setFlt({ ...flt, kind: e.target.value })}><option value="">Tutto</option>{Object.entries(EVENT_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label="Sede"><Select value={flt.site} onChange={(e) => setFlt({ ...flt, site: e.target.value })}><option value="">Tutte</option>{(meta?.sites ?? []).map((s) => <option key={s.code} value={s.code}>{s.code}</option>)}</Select></Field>
          <Field label="Dal"><Input type="date" value={flt.from} onChange={(e) => setFlt({ ...flt, from: e.target.value })} /></Field>
          <Field label="Al"><Input type="date" value={flt.to} onChange={(e) => setFlt({ ...flt, to: e.target.value })} /></Field>
        </div>
      </Card>
      <Card title="Attività" sub={data ? `${n(data.length)} registrate` : undefined} pad={false} actions={ofToday.length > 0 && <ShareButton events={[...ofToday].reverse()} variant="secondary">Manda il riepilogo di oggi</ShareButton>}>
        {loading && !data ? <Loading /> : !data?.length ? <Empty icon={<Droplets size={20} />}>{Object.values(flt).some(Boolean) ? 'Nessuna attività con questi filtri' : 'Ancora nessuna attività: premi «Nuova attività»'}</Empty> : <EventRows rows={data} onRepeat={(e) => open({ repeat: e })} onReverse={setRev} />}
      </Card>
      {list && <FertilizerList onClose={() => setList(false)} />}
      {rev && <ReverseEventModal e={rev} onClose={() => setRev(null)} onDone={() => { setRev(null); reload(); toast('Attività stornata'); }} />}
    </div>
  );
}
