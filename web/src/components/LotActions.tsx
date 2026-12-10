import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import { Plus, Trash2, Printer, ArrowRight, Archive, MoveRight } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth, useDestinations, useLocationName } from '../lib/auth';
import { useArticles, invalidate } from '../lib/cache';
import { today, n, eur3, date as fdate, ORIGIN_LABEL, REASON_LABEL, shortCode } from '../lib/format';
import { Modal, Button, Field, Input, Select, Textarea, ErrorBox, InfoBox, LotCode, useAction, useToast, Loading, cx } from './ui';

export type LotRef = { id: number; code: string };
export type Done = (info?: { lots?: LotRef[]; op_id?: number; label?: string; closed?: LotRef[] }) => void;

// ------------------------------------------------------------ Lotti chiusi da un'operazione (MAG-2)

/** App da telefono: /m e /m/… (non /magazzino) */
const isMobilePath = (p: string) => p === '/m' || p.startsWith('/m/');

/** «Lotto chiuso: resta consultabile in Lotti › Chiusi e nello Storico», con il link alla scheda */
export function ClosedLotsMessage({ lots, mobile }: { lots: LotRef[]; mobile?: boolean }) {
  if (!lots.length) return null;
  const one = lots.length === 1;
  return (
    <span>
      <b>{one ? 'Lotto chiuso' : `${lots.length} lotti chiusi`}:</b> rest{one ? 'a' : 'ano'} consultabil{one ? 'e' : 'i'} in{' '}
      {mobile ? 'Lotti › Chiusi' : <Link to="/lotti?stato=chiusi">Lotti › Chiusi</Link>} e nello {mobile ? 'Storico' : <Link to="/movimenti">Storico</Link>}.{' '}
      {lots.map((l, i) => (
        <span key={l.id}>
          {i > 0 && ', '}
          <Link to={mobile ? `/m/lotto/${l.id}/scheda` : `/lotti/${l.id}`}>Apri la scheda {shortCode(l.code)}</Link>
        </span>
      ))}
    </span>
  );
}

/** Dopo un'operazione: se ha chiuso dei lotti lo dice, con il link alla scheda (messaggio che resta più a lungo) */
export function useNotifyClosed() {
  const toast = useToast();
  const mobile = isMobilePath(useLocation().pathname);
  return (closed?: LotRef[] | null, done?: string) => {
    if (!closed?.length) return done ? toast(done) : undefined;
    toast(<>{done ? `${done}. ` : ''}<ClosedLotsMessage lots={closed} mobile={mobile} /></>, 'ok', 10000);
  };
}

function useLot(id: number | null) {
  const [lot, setLot] = useState<any>(null);
  useEffect(() => {
    if (id) api(`/lots/${id}`).then(setLot).catch(() => setLot(null));
  }, [id]);
  return lot;
}

const Reasons = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
  <Select value={value} onChange={(e) => onChange(e.target.value)}>
    <option value="">Causale…</option>
    {['moria', 'malattia', 'qualita'].map((r) => (
      <option key={r} value={r}>
        {REASON_LABEL[r]}
      </option>
    ))}
  </Select>
);

// ------------------------------------------------------------ Vaso del lotto (R27)

type Pot = NonNullable<ReturnType<typeof useAuth>['meta']>['pots'][number];

/** Contenitore e diametro dal codice articolo: V14-… = vaso ø14, V05V5-… = vaso ø5,5, C20-… = ciotola ø20 */
export function articlePot(code?: string | null): { container: 'V' | 'C'; diameter: number; warehouse: string; noun: string } | null {
  const m = /^([VC])(\d{2})(?:V(\d))?-/.exec(code ?? '');
  if (!m) return null;
  const container = m[1] as 'V' | 'C';
  return { container, diameter: Number(m[2]) + (m[3] ? Number(m[3]) / 10 : 0), warehouse: container === 'C' ? 'ciotole' : 'vasi', noun: container === 'C' ? 'ciotola' : 'vaso' };
}
const dia = (d: number) => String(d).replace('.', ',');
/** Vasi o ciotole con lo stesso tipo e diametro dell'articolo */
export function compatiblePots(pots: Pot[] | undefined, articleCode?: string | null): Pot[] {
  const a = articlePot(articleCode);
  if (!a) return [];
  return (pots ?? []).filter((p) => p.warehouse_code === a.warehouse && Math.abs(Number(p.diameter) - a.diameter) < 1e-9);
}
/** Vaso proposto quando cambia l'articolo: uno compatibile, mai il precedente */
export function defaultPotFor(pots: Pot[] | undefined, articleCode?: string | null): string {
  const c = compatiblePots(pots, articleCode);
  return c.length ? String(c[0].id) : '';
}
/** «ø24 · grigio · Vaso ø24 grigio» */
export const potLabel = (p: { diameter: number; color?: string | null; description: string }) =>
  [`ø${dia(p.diameter)}`, p.color, p.description].filter(Boolean).join(' · ');

/**
 * Scelta del vaso: solo vasi compatibili con l'articolo (si distinguono per colore o materiale).
 * Se non ce n'è nessuno, permette di crearlo al volo e lo seleziona.
 */
export function PotPicker({ articleCode, value, onChange, label = 'Tipo vaso', className, allowEmpty = true }: { articleCode?: string | null; value: string; onChange: (v: string) => void; label?: string; className?: string; allowEmpty?: boolean }) {
  const { meta, can, refreshMeta } = useAuth();
  const a = articlePot(articleCode);
  const list = compatiblePots(meta?.pots, articleCode);
  const current = value ? meta?.pots.find((p) => String(p.id) === String(value)) : null;
  const wrong = !!value && !list.some((p) => String(p.id) === String(value));
  const [creating, setCreating] = useState(false);
  if (!a)
    return (
      <Field label={label} className={className}>
        <Select disabled value=""><option value="">Scegli prima l'articolo</option></Select>
      </Field>
    );
  const need = `${a.noun} ø${dia(a.diameter)}`;
  if (!list.length || creating)
    return (
      <div className={cx('flex min-w-0 flex-col gap-1', className)}>
        <span className="text-[12.5px] font-semibold text-ink-2">{label}</span>
        {creating ? (
          <NewPotForm article={a} onCancel={() => setCreating(false)} onCreated={async (id) => { await refreshMeta(); onChange(String(id)); setCreating(false); }} />
        ) : (
          <div className="flex flex-wrap items-center gap-2 rounded-xl bg-amber-soft px-3 py-2 text-[13px] text-amber" role="status">
            <span>Nessun{a.container === 'C' ? 'a' : ''} {need} in magazzino.</span>
            {can('materiali') ? (
              <Button size="sm" icon={<Plus size={14} />} onClick={() => setCreating(true)}>Crea {need}</Button>
            ) : (
              <span className="text-ink-2">Chiedi a chi gestisce i materiali di crearlo.</span>
            )}
          </div>
        )}
      </div>
    );
  return (
    <Field label={label} className={className} error={wrong ? `${current ? `«${current.description}»` : 'Il vaso indicato'} non va bene: l'articolo ${articleCode} richiede ${a.container === 'C' ? 'una' : 'un'} ${need}` : null}>
      <Select value={value ?? ''} onChange={(e) => onChange(e.target.value)} aria-invalid={wrong || undefined}>
        {allowEmpty && <option value="">— non indicato —</option>}
        {wrong && current && <option value={current.id}>⚠ {potLabel(current)} (non adatto)</option>}
        {list.map((p) => (
          <option key={p.id} value={p.id}>{potLabel(p)}</option>
        ))}
      </Select>
    </Field>
  );
}

/** Mini-modulo «Crea vaso ø24»: diametro e tipo già fissati dall'articolo, si sceglie colore o nome */
function NewPotForm({ article, onCancel, onCreated }: { article: NonNullable<ReturnType<typeof articlePot>>; onCancel: () => void; onCreated: (id: number) => void }) {
  const [color, setColor] = useState('');
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const { busy, error, run } = useAction();
  const base = `${article.container === 'C' ? 'Ciotola' : 'Vaso'} ø${dia(article.diameter)}`;
  const description = nameTouched ? name : `${base}${color.trim() ? ` ${color.trim()}` : ''}`;
  const save = () =>
    run(async () => {
      if (!description.trim()) throw new Error('Scrivi il nome del vaso');
      const r = await api<{ id: number }>('/materials', { body: { warehouse_code: article.warehouse, description: description.trim(), diameter: article.diameter, color: color.trim() || null, unit: 'pz' } });
      onCreated(r.id);
    });
  return (
    <div className="space-y-2 rounded-2xl bg-paper-2 p-3 ring-1 ring-line">
      <div className="text-[12.5px] text-ink-2">
        Nuov{article.container === 'C' ? 'a ciotola' : 'o vaso'} nel magazzino <b>{article.container === 'C' ? 'Ciotole' : 'Vasi'}</b> · diametro <b>ø{dia(article.diameter)} cm</b>
      </div>
      <div className="grid grid-cols-1 gap-2">
        <Field label="Colore o materiale" hint="es. grigio, rosso, terracotta">
          <Input value={color} autoFocus onChange={(e) => setColor(e.target.value)} />
        </Field>
        <Field label="Nome" error={error}>
          <Input value={description} onChange={(e) => { setNameTouched(true); setName(e.target.value); }} />
        </Field>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onCancel}>Annulla</Button>
        <Button size="sm" variant="primary" loading={busy} onClick={save}>Crea e usa</Button>
      </div>
      <div className="text-[12px] text-ink-3">La giacenza parte da zero: registra l'acquisto in Materiali quando arriva.</div>
    </div>
  );
}

function DestSelect({ site, value, onChange, label = 'Posizione', exclude = [] }: { site?: string; value: any; onChange: (v: string) => void; label?: string; exclude?: number[] }) {
  const dests = useDestinations(site).filter((d) => !exclude.includes(d.id));
  return (
    <Select value={value ?? ''} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      <option value="">Scegli…</option>
      {dests.map((d) => (
        <option key={d.id} value={d.id}>
          {d.code} · {d.type}
        </option>
      ))}
    </Select>
  );
}

function OperatorDate({ date, setDate, operator, setOperator }: any) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label="Data" hint="Modificabile per registrare un'operazione già avvenuta">
        <Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field label="Operatore" hint="Chi ha lavorato fisicamente le piante">
        <Input value={operator} onChange={(e) => setOperator(e.target.value)} />
      </Field>
    </div>
  );
}

// ------------------------------------------------------------ Spostamento

export interface MoveItem {
  lot_id: number;
  code: string;
  article_code: string;
  from_location_id: number;
  pcs: number;
  site_code: string;
}

export function MoveModal({ items, toLocationId, onClose, onDone }: { items: MoveItem[]; toLocationId?: number | null; onClose: () => void; onDone: Done }) {
  const { user, meta, can } = useAuth();
  const locName = useLocationName();
  const notifyClosed = useNotifyClosed();
  const site = items[0]?.site_code;
  const target = meta?.locations.find((l) => l.id === toLocationId);
  const sectors = toLocationId ? meta?.locations.filter((l) => l.parent_id === toLocationId && !l.archived) ?? [] : [];
  const [to, setTo] = useState<string>(target && !sectors.length ? String(target.id) : '');
  const [rows, setRows] = useState(items.map((i) => ({ ...i, qty: String(i.pcs), scrap: '', reason: '' })));
  const [date, setDate] = useState(today());
  const [operator, setOperator] = useState(user?.full_name ?? '');
  const [notes, setNotes] = useState('');
  const { busy, error, setError, run } = useAction();
  // La serra di partenza non è una destinazione (se tutti i lotti partono dalla stessa)
  const fromIds = [...new Set(items.map((i) => i.from_location_id))];
  const exclude = fromIds.length === 1 ? fromIds : [];
  const pickTo = (v: string) => { setTo(v); setError(null); };

  const submit = () =>
    run(async () => {
      const r: any = await api('/ops/move', {
        body: {
          date, operator, notes,
          moves: rows.filter((r) => Number(r.qty || 0) > 0 || Number(r.scrap || 0) > 0).map((r) => ({ lot_id: r.lot_id, from_location_id: r.from_location_id, to_location_id: Number(to), qty: Number(r.qty || 0), scrap_qty: Number(r.scrap || 0), scrap_reason: r.reason || undefined })),
        },
      });
      const label = `${rows.length} lott${rows.length === 1 ? 'o' : 'i'} → ${locName(Number(to))}`;
      notifyClosed(r?.closed_lots, `Spostamento registrato: ${label}`);
      onDone({ op_id: r?.op_id, label, closed: r?.closed_lots });
    });

  return (
    <Modal
      title="Sposta in altra serra"
      sub={`Cambia serra o terrazza nella sede ${site}: il lotto tiene lo stesso codice. Solo alla conferma nasce il movimento.`}
      onClose={onClose}
      width="max-w-2xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Annulla</Button>
          <Button variant="primary" loading={busy} disabled={!to} onClick={submit}>Conferma spostamento</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Verso" hint={sectors.length ? "L'area è divisa in settori: scegli il settore" : 'Serra o terrazza di arrivo, nella stessa sede. Per l\'altra sede usa «Trasferisci ad altra sede».'}>
          {sectors.length ? (
            <Select value={to} onChange={(e) => pickTo(e.target.value)}>
              <option value="">Scegli il settore…</option>
              {sectors.filter((s) => !exclude.includes(s.id)).map((s) => (
                <option key={s.id} value={s.id}>{locName(s.id)}</option>
              ))}
            </Select>
          ) : (
            <DestSelect site={site} value={to} onChange={pickTo} exclude={exclude} label="Verso" />
          )}
        </Field>
        <div className="overflow-hidden rounded-2xl border border-line bg-white">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-paper text-left text-[11px] uppercase tracking-wider text-ink-3">
                <th className="px-3 py-2">Lotto</th>
                <th className="px-3 py-2">Da</th>
                <th className="px-3 py-2 w-24">Pezzi</th>
                {can('scarta') && <th className="px-3 py-2 w-64">Morte o scartate</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.lot_id + '-' + r.from_location_id} className="border-t border-line">
                  <td className="px-3 py-2">
                    <LotCode code={r.code} size="sm" />
                    <div className="text-[12px] text-ink-3">{r.article_code}</div>
                  </td>
                  <td className="px-3 py-2 text-[13px]">
                    {locName(r.from_location_id)}
                    <div className="text-[12px] text-ink-3">presenti {n(r.pcs)}</div>
                  </td>
                  <td className="px-3 py-2">
                    <Input type="number" min={0} max={r.pcs} value={r.qty} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} aria-label="Pezzi da spostare" />
                  </td>
                  {can('scarta') && (
                    <td className="px-3 py-2">
                      <div className="flex gap-1">
                        <Input type="number" min={0} className="w-20" placeholder="0" value={r.scrap} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, scrap: e.target.value } : x)))} aria-label="Piante morte" />
                        {Number(r.scrap) > 0 && <Reasons value={r.reason} onChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, reason: v } : x)))} />}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[12px] text-ink-3">Le piante morte escono come movimento di scarto separato, collegato allo spostamento: si spostano solo quelle vive.</p>
        <OperatorDate date={date} setDate={setDate} operator={operator} setOperator={setOperator} />
        <Field label="Note"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <ErrorBox>{error}</ErrorBox>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------ Prenotazioni nelle trasformazioni

function ReservationChoices({ lot, taken, childCount, value, onChange }: { lot: any; taken: number; childCount: number; value: Record<number, string>; onChange: (v: Record<number, string>) => void }) {
  const active = (lot?.reservations ?? []).filter((r: any) => r.status === 'attiva');
  if (!active.length) return null;
  const total = taken >= lot.stock;
  return (
    <div className="rounded-2xl border border-line bg-white p-3">
      <div className="mb-2 text-[13px] font-medium">Prenotazioni attive di {lot.short_code}</div>
      {total ? (
        <p className="text-[13px] text-ink-2">Rinvaso totale: le prenotazioni passano al figlio, perché il cliente aspetta quelle piante.</p>
      ) : (
        <p className="mb-2 text-[13px] text-ink-2">Rinvaso parziale: scegli per ogni prenotazione se resta sul padre o passa al figlio.</p>
      )}
      <ul className="space-y-1.5">
        {active.map((r: any) => (
          <li key={r.id} className="flex items-center justify-between gap-2 text-[13px]">
            <span>
              <b>{r.customer}</b> · {n(r.qty)} pz · consegna {fdate(r.delivery_date)}
            </span>
            {!total && (
              <Select className="w-44" value={value[r.id] ?? 'parent'} onChange={(e) => onChange({ ...value, [r.id]: e.target.value })}>
                <option value="parent">Resta sul padre</option>
                {Array.from({ length: childCount }, (_, i) => (
                  <option key={i} value={i}>
                    Passa al figlio {childCount > 1 ? i + 1 : ''}
                  </option>
                ))}
              </Select>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
const resPayload = (v: Record<number, string>) => Object.entries(v).map(([id, t]) => ({ id: Number(id), target: t === 'parent' ? 'parent' : Number(t) }));

// ------------------------------------------------------------ Rinvaso

/** `split` (Fase 4, D2): dividere un lotto = rinvaso nello stesso articolo senza vasi nuovi; la parte separata diventa un lotto figlio. */
export function RepotModal({ lotId, fromLocationId, onClose, onDone, split }: { lotId: number; fromLocationId?: number | null; onClose: () => void; onDone: Done; split?: boolean }) {
  const { user } = useAuth();
  const toast = useToast();
  const lot = useLot(lotId);
  const articles = useArticles();
  const locName = useLocationName();
  const [extraParents, setExtraParents] = useState<{ lot: any; qty: string }[]>([]);
  const [taken, setTaken] = useState('');
  const [from, setFrom] = useState<string>(fromLocationId ? String(fromLocationId) : '');
  const [children, setChildren] = useState<{ article_code: string; qty: string; pot: string; pots: string; location: string }[]>([]);
  const [scrap, setScrap] = useState('');
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(today());
  const [operator, setOperator] = useState(user?.full_name ?? '');
  const [notes, setNotes] = useState('');
  const [res, setRes] = useState<Record<number, string>>({});
  const [preview, setPreview] = useState<string[]>([]);
  const [addCode, setAddCode] = useState('');
  const [created, setCreated] = useState<any[] | null>(null);
  const [closed, setClosed] = useState<LotRef[]>([]);
  const { busy, error, setError, run } = useAction();

  useEffect(() => {
    if (!lot || !articles) return;
    const here = fromLocationId ? lot.positions.find((p: any) => p.location_id === fromLocationId)?.qty : lot.stock;
    setTaken(String(here ?? lot.stock));
    const next = split ? lot.article_code : lot.article?.next_article ?? lot.article_code;
    const pot = split && lot.pot_material_id ? String(lot.pot_material_id) : defaultPotFor(meta?.pots, next);
    setChildren([{ article_code: next, qty: String(here ?? lot.stock), pot, pots: split ? '0' : '', location: String(fromLocationId ?? lot.positions[0]?.location_id ?? '') }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lot, articles]);
  const { meta } = useAuth();

  const multi = extraParents.length > 0;
  const takenTotal = Number(taken || 0) + extraParents.reduce((s, p) => s + Number(p.qty || 0), 0);
  const placed = children.reduce((s, c) => s + Number(c.qty || 0), 0);
  const balance = takenTotal - placed - Number(scrap || 0);
  const [childTouched, setChildTouched] = useState(false);
  // Con un solo figlio i pezzi seguono "prelevati − scarti" finché l'utente non li cambia a mano.
  useEffect(() => {
    if (childTouched || children.length !== 1) return;
    const want = String(Math.max(0, takenTotal - Number(scrap || 0)));
    if (children[0].qty !== want) setChildren([{ ...children[0], qty: want }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [takenTotal, scrap, children.length, childTouched]);

  useEffect(() => {
    if (!lot) return;
    const q = multi ? { kind: 'root', site: lot.site_code, date } : { kind: 'child', parent_id: lot.id, count: children.length };
    api<string[]>('/lots/code-preview', { query: q }).then(setPreview).catch(() => setPreview([]));
  }, [lot, multi, children.length, date]);

  const variety = lot?.variety_code;
  const sameVariety = (articles ?? []).filter((a) => a.variety_code === variety && a.status === 'attivo');

  const addParent = () =>
    run(async () => {
      const found = await api<any[]>('/lots/search', { query: { q: addCode } });
      const cand = found.find((f) => f.status === 'aperto' && f.id !== lot.id && !extraParents.some((p) => p.lot.id === f.id));
      if (!cand) throw new Error('Nessun lotto aperto trovato con questo codice');
      const detail = await api(`/lots/${cand.id}`);
      if (detail.variety_code !== variety) throw new Error(`Il lotto ${detail.code} non è della varietà ${variety}`);
      if (detail.site_code !== lot.site_code) throw new Error('Il lotto è in un\'altra sede');
      setExtraParents([...extraParents, { lot: detail, qty: String(detail.stock) }]);
      setChildren(children.slice(0, 1));
      setAddCode('');
    });

  const submit = () =>
    run(async () => {
      if (balance !== 0) throw new Error(`La trasformazione non quadra: prelevati ${takenTotal}, figli ${placed} + scarti ${Number(scrap || 0)}`);
      const r = await api('/ops/repot', {
        body: {
          parents: [{ lot_id: lot.id, qty: Number(taken), from_location_id: from ? Number(from) : null }, ...extraParents.map((p) => ({ lot_id: p.lot.id, qty: Number(p.qty) }))],
          children: children.map((c) => ({ article_code: c.article_code, qty: Number(c.qty), pot_material_id: c.pot ? Number(c.pot) : null, pots_used: c.pots === '' ? null : Number(c.pots), location_id: Number(c.location) })),
          scrap_qty: Number(scrap || 0), scrap_reason: reason || undefined, date, operator, notes, reservations: resPayload(res),
        },
      });
      invalidate('/articles');
      toast(`Rinvaso registrato: nato ${r.lots.map((l: any) => l.code).join(', ')}`);
      setClosed(r.closed_lots ?? []);
      setCreated(r.lots);
    });

  if (created) return <PrintAfter lots={created} closed={closed} onClose={() => onDone({ lots: created, closed })} title="Rinvaso registrato" />;

  return (
    <Modal
      title={split ? 'Dividi il lotto' : 'Rinvasa'}
      sub={lot ? <>Lotto <LotCode code={lot.code} size="sm" /> · {lot.article_code} · giacenza {n(lot.stock)} pz</> : null}
      onClose={onClose}
      width="max-w-3xl"
      footer={
        <>
          <span className={cx('mr-auto w-full text-[13px] num sm:w-auto', balance === 0 ? 'text-leaf' : 'text-rust')}>
            Prelevati {n(takenTotal)} = figli {n(placed)} + scarti {n(Number(scrap || 0))} {balance === 0 ? '✓' : `(differenza ${balance})`}
          </span>
          <Button variant="ghost" onClick={onClose}>Annulla</Button>
          <Button variant="primary" loading={busy} disabled={!lot || balance !== 0} onClick={submit}>{split ? 'Conferma divisione' : 'Conferma rinvaso'}</Button>
        </>
      }
    >
      {!lot || !articles ? (
        <Loading />
      ) : (
        <div className="space-y-4">
          {split && <InfoBox tone="leaf">Scrivi in <b>Pezzi prelevati</b> quante piante separare: diventano un lotto figlio con lo stesso articolo e lo stesso vaso (vasi nuovi: 0). Il resto rimane nel lotto di partenza.</InfoBox>}
          <section>
            <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-ink-3">Padre</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label="Pezzi prelevati">
                <Input type="number" min={1} value={taken} onChange={(e) => setTaken(e.target.value)} />
              </Field>
              <Field label="Dalla posizione" className="sm:col-span-2">
                <Select value={from} onChange={(e) => setFrom(e.target.value)}>
                  <option value="">Automatico (dalle posizioni più piene)</option>
                  {lot.positions.map((p: any) => (
                    <option key={p.location_id} value={p.location_id}>
                      {p.code} · {n(p.qty)} pz
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            {extraParents.map((p, i) => (
              <div key={p.lot.id} className="mt-2 flex items-end gap-3 rounded-2xl bg-white p-2.5 ring-1 ring-line">
                <div className="flex-1 text-sm">
                  <LotCode code={p.lot.code} size="sm" /> · {p.lot.article_code} · {n(p.lot.stock)} pz
                </div>
                <Field label="Pezzi">
                  <Input type="number" className="w-24" value={p.qty} onChange={(e) => setExtraParents(extraParents.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
                </Field>
                <Button variant="ghost" size="sm" onClick={() => setExtraParents(extraParents.filter((_, j) => j !== i))} aria-label="Togli padre">
                  <Trash2 size={15} />
                </Button>
              </div>
            ))}
            <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end">
              <Field label="Aggiungi un altro lotto padre della stessa varietà (es. vasi di colore diverso)" className="flex-1">
                <Input placeholder="Codice o ultime cifre, es. 034-A" value={addCode} onChange={(e) => setAddCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && addCode.trim()) { e.preventDefault(); addParent(); } }} />
              </Field>
              <Button onClick={addParent} disabled={!addCode.trim()} icon={<Plus size={15} />}>Aggiungi lotto</Button>
            </div>
            {multi && <InfoBox>Con più padri nasce un solo figlio con un codice radice nuovo (R7).</InfoBox>}
          </section>

          <section>
            <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-ink-3">Figli</h3>
            <div className="space-y-2">
              {children.map((c, i) => (
                <div key={i} className="grid grid-cols-2 items-start gap-2 rounded-2xl bg-white p-3 ring-1 ring-line sm:grid-cols-12 sm:items-end">
                  <div className="col-span-2 flex items-center justify-between gap-2 text-[13px] sm:col-span-12">
                    <span>
                      Nuovo lotto: {preview[i] ? <LotCode code={preview[i]} size="sm" /> : '…'} <span className="text-ink-3">(anteprima)</span>
                    </span>
                    {children.length > 1 && (
                      <Button variant="ghost" size="sm" onClick={() => setChildren(children.filter((_, j) => j !== i))} aria-label="Togli figlio">
                        <Trash2 size={15} />
                      </Button>
                    )}
                  </div>
                  <Field label="Articolo di destinazione" className="col-span-2 sm:col-span-4">
                    <Select value={c.article_code} onChange={(e) => setChildren(children.map((x, j) => (j === i ? { ...x, article_code: e.target.value, pot: defaultPotFor(meta?.pots, e.target.value) } : x)))}>
                      {sameVariety.map((a) => (
                        <option key={a.code} value={a.code}>
                          {a.code}{a.code === lot.article?.next_article ? ' (proposto)' : ''}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Pezzi rinvasati" className="col-span-1 sm:col-span-2">
                    <Input type="number" min={1} value={c.qty} onChange={(e) => { setChildTouched(true); setChildren(children.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x))); }} />
                  </Field>
                  <PotPicker label="Tipo vaso usato" className="col-span-2 sm:col-span-3" articleCode={c.article_code} value={c.pot} onChange={(v) => setChildren((cs) => cs.map((x, j) => (j === i ? { ...x, pot: v } : x)))} />
                  <Field label="Vasi usati" className="col-span-1 row-start-3 col-start-2 sm:col-span-3 sm:row-auto sm:col-auto" hint="Proposto: 1 per pianta">
                    <Input type="number" min={0} placeholder={c.qty} value={c.pots} onChange={(e) => setChildren(children.map((x, j) => (j === i ? { ...x, pots: e.target.value } : x)))} />
                  </Field>
                  <Field label="Posizione del figlio" className="col-span-2 sm:col-span-12">
                    <DestSelect site={lot.site_code} value={c.location} onChange={(v) => setChildren(children.map((x, j) => (j === i ? { ...x, location: v } : x)))} />
                  </Field>
                </div>
              ))}
            </div>
            {!multi && (
              <Button
                className="mt-2"
                size="sm"
                icon={<Plus size={14} />}
                onClick={() => setChildren([...children, { ...children[0], qty: '', pots: '', pot: defaultPotFor(meta?.pots, children[0].article_code) }])}
              >
                Altro figlio con vaso diverso<span className="hidden sm:inline">&nbsp;(es. -A grigio, -B rosso)</span>
              </Button>
            )}
          </section>

          <section className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field label="Scarti durante il rinvaso">
              <Input type="number" min={0} placeholder="0" value={scrap} onChange={(e) => setScrap(e.target.value)} />
            </Field>
            <Field label="Causale scarto">
              <Reasons value={reason} onChange={setReason} />
            </Field>
            <div className="col-span-2 self-end pb-2 text-[12px] text-ink-3 sm:col-span-1">Il costo degli scarti resta sulle piante sopravvissute.</div>
          </section>
          <ReservationChoices lot={lot} taken={Number(taken)} childCount={children.length} value={res} onChange={setRes} />
          <OperatorDate date={date} setDate={setDate} operator={operator} setOperator={setOperator} />
          <Field label="Note"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          {from && <div className="text-[12px] text-ink-3">Prelievo da {locName(Number(from))}</div>}
          <ErrorBox>{error}</ErrorBox>
          {error && <button className="text-[12px] text-ink-3 underline" onClick={() => setError(null)}>Nascondi errore</button>}
        </div>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------ Trasferimento tra sedi

export function TransferModal({ lotId, fromLocationId, toLocationId, onClose, onDone, onSwitchToMove }: { lotId: number; fromLocationId?: number | null; toLocationId?: number | null; onClose: () => void; onDone: Done; onSwitchToMove?: () => void }) {
  const { user, meta, can } = useAuth();
  const toast = useToast();
  const lot = useLot(lotId);
  const articles = useArticles();
  const locName = useLocationName();
  const [qty, setQty] = useState('');
  const [from, setFrom] = useState(fromLocationId ? String(fromLocationId) : '');
  const [to, setTo] = useState(toLocationId ? String(toLocationId) : '');
  const [article, setArticle] = useState('');
  const [pot, setPot] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [costTouched, setCostTouched] = useState(false);
  const [corrNote, setCorrNote] = useState('');
  const [scrap, setScrap] = useState('');
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(today());
  const [operator, setOperator] = useState(user?.full_name ?? '');
  const [notes, setNotes] = useState('');
  const [res, setRes] = useState<Record<number, string>>({});
  const [preview, setPreview] = useState('');
  const [created, setCreated] = useState<any[] | null>(null);
  const [closed, setClosed] = useState<LotRef[]>([]);
  const { busy, error, run } = useAction();

  const destLoc = meta?.locations.find((l) => l.id === Number(to));
  const [siteChoice, setSiteChoice] = useState('');
  const toSite = siteChoice || destLoc?.site_code || meta?.sites.find((s) => s.code !== lot?.site_code && !s.archived)?.code;
  // MAG-3: chi sceglie la sede in cui è già il lotto voleva solo cambiare serra
  const sameSite = !!lot && toSite === lot.site_code;
  const sectorsOfTarget = meta?.locations.filter((l) => l.parent_id === Number(toLocationId)) ?? [];

  useEffect(() => {
    if (!lot) return;
    const here = fromLocationId ? lot.positions.find((p: any) => p.location_id === fromLocationId)?.qty : lot.stock;
    setQty(String(here ?? lot.stock));
    setArticle(lot.article_code);
    setPot(lot.pot_material_id ? String(lot.pot_material_id) : '');
    if (sectorsOfTarget.length) setTo('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lot]);
  useEffect(() => {
    if (lot && toSite) api<string[]>('/lots/code-preview', { query: { kind: 'child', parent_id: lot.id, site: toSite } }).then((r) => setPreview(r[0])).catch(() => {});
  }, [lot, toSite]);

  // Costo unitario che il figlio eredita senza correzioni: le piante morte lasciano il costo alle sopravvissute
  const q = Number(qty) || 0;
  const taken = q + Number(scrap || 0);
  const inheritedUnit = lot?.unit_cost == null || q <= 0 ? lot?.unit_cost ?? null : taken >= lot.stock ? lot.cost / q : (lot.unit_cost * taken) / q;
  const submit = () =>
    run(async () => {
      const corrections: any = { note: corrNote || undefined };
      if (article !== lot.article_code) corrections.article_code = article;
      if ((pot || null) !== (lot.pot_material_id ? String(lot.pot_material_id) : null)) corrections.pot_material_id = pot ? Number(pot) : null;
      if (can('vedi_costi') && costTouched && unitCost !== '' && inheritedUnit != null && Math.abs(Number(unitCost) - inheritedUnit) > 0.0001) corrections.unit_cost = Number(unitCost);
      const r = await api('/ops/transfer', {
        body: {
          lot_id: lot.id, qty: Number(qty), from_location_id: from ? Number(from) : null, to_location_id: Number(to), date, operator, notes,
          scrap_qty: Number(scrap || 0), scrap_reason: reason || undefined, corrections, reservations: resPayload(res),
        },
      });
      toast(`Trasferimento registrato: nato ${r.lots[0].code}`);
      setClosed(r.closed_lots ?? []);
      setCreated(r.lots);
    });

  if (created) return <PrintAfter lots={created} closed={closed} onClose={() => onDone({ lots: created, closed })} title="Trasferimento registrato" />;
  const sameVariety = (articles ?? []).filter((a) => a.variety_code === lot?.variety_code);

  return (
    <Modal
      title="Trasferisci ad altra sede"
      sub="Verso un'altra sede (es. da IT-001 a IT-002): nasce un lotto nuovo nella sede di arrivo. Ogni dato corretto resta nello storico con il valore precedente."
      onClose={onClose}
      width="max-w-3xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Annulla</Button>
          <Button variant="primary" loading={busy} disabled={!lot || !to || !qty || sameSite} onClick={submit}>Conferma trasferimento</Button>
        </>
      }
    >
      {!lot || !articles ? (
        <Loading />
      ) : (
        <div className="space-y-4">
          <div className={cx('flex items-center gap-3 rounded-lg bg-white p-3 ring-1 ring-line', sameSite && 'hidden')}>
            <div>
              <LotCode code={lot.code} />
              <div className="text-[12px] text-ink-3">{lot.site_code} · giacenza {n(lot.stock)}</div>
            </div>
            <ArrowRight className="text-ink-3" />
            <div>
              {preview ? <LotCode code={preview} /> : '…'}
              <div className="text-[12px] text-ink-3">{toSite} · anteprima codice</div>
            </div>
          </div>
          <Field label="Sede di arrivo" className="sm:w-72">
            <Select value={toSite ?? ''} onChange={(e) => { setSiteChoice(e.target.value); setTo(''); }}>
              {meta?.sites.filter((s) => !s.archived || s.code === toSite).map((s) => (
                <option key={s.code} value={s.code}>{s.code} · {s.name}{s.code === lot.site_code ? ' (sede attuale)' : ''}</option>
              ))}
            </Select>
          </Field>
          {sameSite && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl bg-amber-soft px-3.5 py-2.5 text-[13px] text-amber" role="status">
              <span>Il lotto è già in {lot.site_code}. Per cambiare serra nella stessa sede usa <b>Sposta</b>: il lotto tiene il suo codice.</span>
              {onSwitchToMove && <Button size="sm" variant="primary" icon={<MoveRight size={14} />} onClick={onSwitchToMove}>Apri Sposta</Button>}
            </div>
          )}
          <div className={cx('space-y-4', sameSite && 'hidden')}>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Pezzi trasferiti">
              <Input type="number" value={qty} onChange={(e) => setQty(e.target.value)} />
            </Field>
            <Field label="Da">
              <Select value={from} onChange={(e) => setFrom(e.target.value)}>
                <option value="">Automatico</option>
                {lot.positions.map((p: any) => (
                  <option key={p.location_id} value={p.location_id}>{p.code} · {n(p.qty)}</option>
                ))}
              </Select>
            </Field>
            <Field label="A (serra o terrazza)">
              {sectorsOfTarget.length && !siteChoice ? (
                <Select value={to} onChange={(e) => setTo(e.target.value)}>
                  <option value="">Scegli il settore…</option>
                  {sectorsOfTarget.map((s) => <option key={s.id} value={s.id}>{locName(s.id)}</option>)}
                </Select>
              ) : (
                <DestSelect site={toSite} value={to} onChange={setTo} />
              )}
            </Field>
          </div>
          <fieldset className="rounded-2xl border border-line bg-white p-3">
            <legend className="px-1 text-[12px] font-semibold uppercase tracking-wider text-ink-3">Dati del lotto (correggibili)</legend>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Articolo">
                <Select value={article} onChange={(e) => { setArticle(e.target.value); setPot(e.target.value === lot.article_code && lot.pot_material_id ? String(lot.pot_material_id) : defaultPotFor(meta?.pots, e.target.value)); }}>
                  {sameVariety.map((a) => <option key={a.code} value={a.code}>{a.code} · {a.description}</option>)}
                </Select>
              </Field>
              <PotPicker articleCode={article} value={pot} onChange={setPot} />
              {can('vedi_costi') && (
                <Field
                  label="Costo unitario ereditato (€)"
                  hint={costTouched
                    ? `Senza correzioni sarebbe ${eur3(inheritedUnit)}. Il trasporto non si carica sul lotto.`
                    : `Oggi ${eur3(lot.unit_cost)}${Number(scrap) > 0 ? '; le piante morte lasciano il loro costo alle sopravvissute' : ''}. Il trasporto non si carica sul lotto.`}
                >
                  <Input type="number" step="0.0001" value={costTouched ? unitCost : inheritedUnit != null ? inheritedUnit.toFixed(4) : ''} onChange={(e) => { setCostTouched(true); setUnitCost(e.target.value); }} />
                </Field>
              )}
              <Field label="Motivo delle correzioni">
                <Input value={corrNote} onChange={(e) => setCorrNote(e.target.value)} placeholder="Facoltativo" />
              </Field>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-[13px] text-ink-2">
              <div>Origine: <b>{ORIGIN_LABEL[lot.origin]}</b></div>
              <div>Nato il: <b>{fdate(lot.birth_date)}</b></div>
              <div>Note ereditate: <b>{lot.notes.length}</b></div>
            </div>
          </fieldset>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Piante morte o scartate">
              <Input type="number" min={0} placeholder="0" value={scrap} onChange={(e) => setScrap(e.target.value)} />
            </Field>
            {Number(scrap) > 0 && (
              <Field label="Causale">
                <Reasons value={reason} onChange={setReason} />
              </Field>
            )}
          </div>
          <ReservationChoices lot={lot} taken={Number(qty) + Number(scrap || 0)} childCount={1} value={res} onChange={setRes} />
          <OperatorDate date={date} setDate={setDate} operator={operator} setOperator={setOperator} />
          <Field label="Note"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          </div>
          <ErrorBox>{error}</ErrorBox>
        </div>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------ Scarto

export function ScrapModal({ lotId, locationId, onClose, onDone }: { lotId: number; locationId?: number | null; onClose: () => void; onDone: Done }) {
  const { user } = useAuth();
  const notifyClosed = useNotifyClosed();
  const lot = useLot(lotId);
  const [qty, setQty] = useState('');
  const [causale, setCausale] = useState<'scarto' | 'campione'>('scarto');
  const [reason, setReason] = useState('');
  const [loc, setLoc] = useState(locationId ? String(locationId) : '');
  const [date, setDate] = useState(today());
  const [operator, setOperator] = useState(user?.full_name ?? '');
  const [notes, setNotes] = useState('');
  const { busy, error, run } = useAction();
  const submit = () =>
    run(async () => {
      const r = await api('/ops/unload', { body: { lot_id: lotId, location_id: loc ? Number(loc) : null, qty: Number(qty), causale, reason, date, operator, notes } });
      notifyClosed(r?.closed_lots, causale === 'scarto' ? `Scarto di ${n(Number(qty))} pz registrato` : `Campione di ${n(Number(qty))} pz registrato`);
      onDone({ op_id: r?.op_id, closed: r?.closed_lots });
    });
  return (
    <Modal
      title="Scarta"
      sub={lot ? <><LotCode code={lot.code} size="sm" /> · giacenza {n(lot.stock)} pz</> : null}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Annulla</Button>
          <Button variant="clay" loading={busy} disabled={!qty || (causale === 'scarto' && !reason)} onClick={submit}>Registra scarico</Button>
        </>
      }
    >
      {!lot ? <Loading /> : (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Tipo">
              <Select value={causale} onChange={(e) => setCausale(e.target.value as any)}>
                <option value="scarto">Scarto</option>
                <option value="campione">Campione / omaggio</option>
              </Select>
            </Field>
            {causale === 'scarto' && (
              <Field label="Causale"><Reasons value={reason} onChange={setReason} /></Field>
            )}
            <Field label="Pezzi"><Input type="number" min={1} autoFocus value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
            <Field label="Posizione">
              <Select value={loc} onChange={(e) => setLoc(e.target.value)}>
                <option value="">Automatico</option>
                {lot.positions.map((p: any) => <option key={p.location_id} value={p.location_id}>{p.code} · {n(p.qty)}</option>)}
              </Select>
            </Field>
          </div>
          <OperatorDate date={date} setDate={setDate} operator={operator} setOperator={setOperator} />
          <Field label="Note"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <p className="text-[12px] text-ink-3">{causale === 'scarto' ? 'Il costo delle piante scartate resta sulle sopravvissute.' : 'Il campione esce al costo unitario del momento.'}</p>
          <ErrorBox>{error}</ErrorBox>
        </div>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------ Unione

export function MergeModal({ lotIds, onClose, onDone }: { lotIds: number[]; onClose: () => void; onDone: Done }) {
  const { user } = useAuth();
  const toast = useToast();
  const [lots, setLots] = useState<any[] | null>(null);
  const [qty, setQty] = useState<Record<number, string>>({});
  const [location, setLocation] = useState('');
  const [date, setDate] = useState(today());
  const [operator, setOperator] = useState(user?.full_name ?? '');
  const [notes, setNotes] = useState('');
  const [preview, setPreview] = useState('');
  const [addCode, setAddCode] = useState('');
  const [created, setCreated] = useState<any[] | null>(null);
  const [closed, setClosed] = useState<LotRef[]>([]);
  const { busy, error, run } = useAction();
  useEffect(() => {
    Promise.all(lotIds.map((id) => api(`/lots/${id}`))).then((ls) => {
      setLots(ls);
      setQty(Object.fromEntries(ls.map((l) => [l.id, String(l.stock)])));
      setLocation(String(ls[0]?.positions[0]?.location_id ?? ''));
    });
  }, [lotIds]);
  useEffect(() => {
    if (lots?.[0]) api<string[]>('/lots/code-preview', { query: { kind: 'root', site: lots[0].site_code, date } }).then((r) => setPreview(r[0]));
  }, [lots, date]);
  const problems = useMemo(() => {
    if (!lots || lots.length < 2) return 'Servono almeno due lotti';
    if (lots.some((l) => l.article_code !== lots[0].article_code)) return 'Si possono unire solo lotti dello stesso articolo (R6)';
    if (lots.some((l) => (l.pot_material_id ?? null) !== (lots[0].pot_material_id ?? null))) return 'I lotti hanno tipi di vaso diversi: usa Rinvasa con più padri';
    if (lots.some((l) => l.site_code !== lots[0].site_code)) return 'I lotti devono essere nella stessa sede';
    return null;
  }, [lots]);
  const add = () =>
    run(async () => {
      const found = await api<any[]>('/lots/search', { query: { q: addCode } });
      const open = found.filter((f) => f.status === 'aperto' && !lots!.some((l) => l.id === f.id));
      // a parità di ricerca, preferisce i lotti dello stesso articolo e della stessa sede
      const c = open.find((f) => f.article_code === lots![0].article_code && f.site_code === lots![0].site_code) ?? open[0];
      if (!c) throw new Error('Nessun lotto aperto trovato con questo codice');
      const d = await api(`/lots/${c.id}`);
      setLots([...lots!, d]);
      setQty({ ...qty, [d.id]: String(d.stock) });
      setAddCode('');
    });
  const submit = () =>
    run(async () => {
      const r = await api('/ops/merge', { body: { parents: lots!.map((l) => ({ lot_id: l.id, qty: Number(qty[l.id]) })), location_id: Number(location), date, operator, notes } });
      toast(`Unione registrata: nato ${r.lots[0].code}`);
      setClosed(r.closed_lots ?? []);
      setCreated(r.lots);
    });
  if (created) return <PrintAfter lots={created} closed={closed} onClose={() => onDone({ lots: created, closed })} title="Unione registrata" />;
  const total = lots?.reduce((s, l) => s + Number(qty[l.id] || 0), 0) ?? 0;
  return (
    <Modal
      title="Unisci lotti"
      sub="Nasce un nuovo lotto radice con il codice del mese dell'unione: i padri restano collegati con le quantità conferite."
      onClose={onClose}
      width="max-w-2xl"
      footer={
        <>
          <span className="mr-auto text-[13px]">Nuovo lotto {preview && <LotCode code={preview} size="sm" />} · {n(total)} pz</span>
          <Button variant="ghost" onClick={onClose}>Annulla</Button>
          <Button variant="primary" loading={busy} disabled={!!problems || !location} onClick={submit}>Conferma unione</Button>
        </>
      }
    >
      {!lots ? <Loading /> : (
        <div className="space-y-3">
          {lots.map((l) => (
            <div key={l.id} className="flex items-center gap-3 rounded-2xl bg-white p-3 ring-1 ring-line">
              <div className="flex-1 text-sm">
                <LotCode code={l.code} size="sm" /> · {l.article_code} · {l.pot_desc ?? 'vaso non indicato'}
                <div className="text-[12px] text-ink-3">giacenza {n(l.stock)}</div>
              </div>
              <Input type="number" className="w-24" value={qty[l.id] ?? ''} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })} aria-label="Pezzi conferiti" />
              {l.id !== lots[0].id && <Button variant="ghost" size="sm" onClick={() => setLots(lots.filter((x) => x.id !== l.id))} aria-label="Togli dall'unione"><Trash2 size={15} /></Button>}
            </div>
          ))}
          <div className="flex items-end gap-2">
            <Field label="Aggiungi un lotto" className="flex-1"><Input placeholder="Codice o ultime cifre, es. 2609-012-A" value={addCode} onChange={(e) => setAddCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && addCode.trim()) { e.preventDefault(); add(); } }} /></Field>
            <Button onClick={add} disabled={!addCode.trim()} icon={<Plus size={15} />}>Aggiungi lotto</Button>
          </div>
          {problems && <InfoBox tone="amber">{problems}</InfoBox>}
          <Field label="Posizione del nuovo lotto"><DestSelect site={lots[0]?.site_code} value={location} onChange={setLocation} /></Field>
          <OperatorDate date={date} setDate={setDate} operator={operator} setOperator={setOperator} />
          <Field label="Note"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <ErrorBox>{error}</ErrorBox>
        </div>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------ Rettifica inventario

export function AdjustModal({ lotId, locationId, onClose, onDone }: { lotId: number; locationId?: number | null; onClose: () => void; onDone: Done }) {
  const notifyClosed = useNotifyClosed();
  const lot = useLot(lotId);
  const [loc, setLoc] = useState(locationId ? String(locationId) : '');
  const [counted, setCounted] = useState('');
  const [date, setDate] = useState(today());
  const { busy, error, run } = useAction();
  useEffect(() => {
    if (lot && !loc && lot.positions[0]) setLoc(String(lot.positions[0].location_id));
  }, [lot, loc]);
  const expected = lot?.positions.find((p: any) => String(p.location_id) === loc)?.qty ?? 0;
  const diff = counted === '' ? null : Number(counted) - expected;
  const submit = () =>
    run(async () => {
      const r = await api('/ops/adjust', { body: { lot_id: lotId, location_id: Number(loc), counted: Number(counted), date } });
      notifyClosed(r.closed_lots, r.diff === 0 ? 'Conteggio registrato: nessuna differenza' : `Rettifica ${r.diff > 0 ? '+' : ''}${n(r.diff)} pz registrata`);
      onDone({ op_id: r.op_id ?? undefined, closed: r.closed_lots });
    });
  return (
    <Modal
      title="Rettifica inventario"
      sub={lot ? <><LotCode code={lot.code} size="sm" /> · {lot.article_code}</> : null}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Annulla</Button>
          <Button variant="primary" loading={busy} disabled={counted === '' || !loc} onClick={submit}>Registra conteggio</Button>
        </>
      }
    >
      {!lot ? <Loading /> : (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <Field label="Serra o terrazza" className="col-span-2">
              <Select value={loc} onChange={(e) => setLoc(e.target.value)}>
                {lot.positions.map((p: any) => <option key={p.location_id} value={p.location_id}>{p.code}</option>)}
                <DestOptionsOfSite site={lot.site_code} exclude={lot.positions.map((p: any) => p.location_id)} />
              </Select>
            </Field>
            <Field label="Data del conteggio"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Giacenza attesa"><Input disabled value={n(expected)} /></Field>
            <Field label="Pezzi contati"><Input type="number" min={0} autoFocus value={counted} onChange={(e) => setCounted(e.target.value)} /></Field>
            <Field label="Differenza">
              <div className={cx('num flex h-9 items-center text-lg font-semibold', diff == null ? 'text-ink-3' : diff < 0 ? 'text-rust' : diff > 0 ? 'text-leaf' : 'text-ink-2')}>{diff == null ? '–' : diff > 0 ? `+${diff}` : diff}</div>
            </Field>
          </div>
          <p className="text-[12px] text-ink-3">La differenza entra come movimento di rettifica con causale "inventario", con nome, data e quantità.</p>
          <ErrorBox>{error}</ErrorBox>
        </div>
      )}
    </Modal>
  );
}
function DestOptionsOfSite({ site, exclude }: { site: string; exclude: number[] }) {
  const d = useDestinations(site).filter((x) => !exclude.includes(x.id));
  return (
    <optgroup label="Altre posizioni (piante trovate dove non risultavano)">
      {d.map((x) => <option key={x.id} value={x.id}>{x.code}</option>)}
    </optgroup>
  );
}

// ------------------------------------------------------------ Blocco

export function BlockModal({ lot, onClose, onDone }: { lot: any; onClose: () => void; onDone: Done }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  const blocking = !lot.blocked;
  const submit = () =>
    run(async () => {
      await api(`/lots/${lot.id}/${blocking ? 'block' : 'unblock'}`, { body: { reason } });
      toast(blocking ? 'Lotto bloccato' : 'Lotto sbloccato');
      onDone();
    });
  return (
    <Modal
      title={blocking ? 'Blocca lotto' : 'Sblocca lotto'}
      sub={<LotCode code={lot.code} size="sm" />}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Annulla</Button>
          <Button variant={blocking ? 'danger' : 'primary'} loading={busy} disabled={!reason.trim()} onClick={submit}>{blocking ? 'Blocca' : 'Sblocca'}</Button>
        </>
      }
    >
      <div className="space-y-3">
        {blocking && <InfoBox tone="amber">Un lotto bloccato non si può vendere, spostare né trasformare.</InfoBox>}
        <Field label="Motivo (obbligatorio)"><Textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <ErrorBox>{error}</ErrorBox>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------ Etichette

function LabelCard({ lot }: { lot: any }) {
  return (
    <div className="label-sheet flex h-[5cm] w-[10cm] flex-col justify-between border border-ink bg-white p-[3mm] text-black">
      <div className="font-mono text-[11px]">{lot.site_code}</div>
      <div className="font-mono text-[30px] font-bold leading-none tracking-tight">{lot.code.replace(/^IT-\d{3}-/, '')}</div>
      <div>
        <div className="font-mono text-[13px] font-semibold">{lot.article_code}</div>
        <div className="text-[12px] leading-tight">{lot.article_desc ?? lot.article?.description}</div>
      </div>
      <div className="flex justify-between text-[11px]">
        <span>Nato il {fdate(lot.birth_date)}</span>
        <span>{ORIGIN_LABEL[lot.origin]}</span>
      </div>
      <div className="font-mono text-[9px] text-neutral-600">{lot.code}</div>
    </div>
  );
}

export function LabelModal({ lotIds, onClose }: { lotIds: number[]; onClose: () => void }) {
  const [lots, setLots] = useState<any[] | null>(null);
  const [copies, setCopies] = useState('1');
  useEffect(() => {
    Promise.all(lotIds.map((id) => api(`/lots/${id}`))).then(setLots);
  }, [lotIds]);
  const print = () => {
    document.body.classList.add('printing-labels');
    setTimeout(() => {
      window.print();
      document.body.classList.remove('printing-labels');
    }, 50);
  };
  const c = Math.max(1, Math.min(50, Number(copies) || 1));
  return (
    <>
      <Modal
        title="Stampa etichetta"
        sub="Codice lotto in grande, articolo, data di nascita e origine. Niente QR o codici a barre."
        onClose={onClose}
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>Chiudi</Button>
            <Button variant="primary" icon={<Printer size={16} />} onClick={print} disabled={!lots}>Stampa</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Numero di copie per lotto" className="w-48"><Input type="number" min={1} max={50} value={copies} onChange={(e) => setCopies(e.target.value)} /></Field>
          <div className="flex flex-wrap gap-3">{lots ? lots.map((l) => <LabelCard key={l.id} lot={l} />) : <Loading />}</div>
        </div>
      </Modal>
      {lots &&
        createPortal(
          <div className="label-print">
            {lots.flatMap((l) => Array.from({ length: c }, (_, i) => <LabelCard key={`${l.id}-${i}`} lot={l} />))}
          </div>,
          document.body,
        )}
    </>
  );
}

/** Dopo una trasformazione: proposta di stampa delle etichette dei figli */
function PrintAfter({ lots, onClose, title, closed = [] }: { lots: { id: number; code: string }[]; onClose: () => void; title: string; closed?: LotRef[] }) {
  const [print, setPrint] = useState(false);
  const mobile = isMobilePath(useLocation().pathname);
  if (print) return <LabelModal lotIds={lots.map((l) => l.id)} onClose={onClose} />;
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Fatto</Button>
          <Button variant="primary" icon={<Printer size={16} />} onClick={() => setPrint(true)}>Stampa etichett{lots.length > 1 ? 'e' : 'a'}</Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-ink-2">Nuov{lots.length > 1 ? 'i lotti' : 'o lotto'}:</p>
      <ul className="space-y-1">
        {lots.map((l) => (
          <li key={l.id}>
            <Link to={mobile ? `/m/lotto/${l.id}/scheda` : `/lotti/${l.id}`} onClick={mobile ? undefined : onClose} className="group inline-flex items-center gap-2 rounded-xl px-1 hover:bg-paper" title="Apri la scheda del lotto">
              <LotCode code={l.code} size="lg" />
              <ArrowRight size={16} className="text-ink-3 transition group-hover:translate-x-0.5 group-hover:text-ink" />
            </Link>
          </li>
        ))}
      </ul>
      {/* Il lotto chiuso è il padre: il messaggio va dopo i figli, non tra «Nuovo lotto:» e il codice */}
      {closed.length > 0 && (
        <div className="mt-4 flex items-start gap-2 rounded-xl bg-paper-2 px-3.5 py-2.5 text-[13px] text-ink-2 [&_a]:font-semibold [&_a]:text-leaf [&_a]:underline [&_a]:underline-offset-2" role="status">
          <Archive size={16} className="mt-0.5 shrink-0" />
          <ClosedLotsMessage lots={closed} mobile={mobile} />
        </div>
      )}
    </Modal>
  );
}
export { PrintAfter };
