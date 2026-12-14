// Quaderno di campagna (Fase 4 §6.1): registra trattamento, magazzino prodotti, prodotti ammessi, ricette, cronologia, programmazione, azienda e operatori.
// Un trattamento vale per l'intero lotto (D2); i prodotti si scaricano da soli dalla sede dei lotti; si corregge con lo storno.
import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { SprayCan, Plus, ShoppingCart, Trash2, Undo2, CalendarClock, CheckCircle2, Search, X, Split, BookOpen, Pencil, Play, Download, ListChecks, Calculator } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api } from '../lib/api';
import { n, date, eur3, today } from '../lib/format';
import {
  useFetch, PageHeader, Card, Field, Input, Select, Textarea, Button, ErrorBox, InfoBox, useAction, useToast, Th, Td, Loading, Empty, Modal, Badge, cx, Tabs,
  RequiredNote, FormSection, LotCode, Checkbox,
} from '../components/ui';
import { PurchaseModal, MaterialForm } from './Materials';
import { Catalog, CatalogBadge } from './PhytoCatalog';
import { AdvisorField, CheckBox, Check } from './PhytoLabel';
import { Events, EventRows } from './PhytoEvents';
import { SUBJECTS, Subject } from '../../../server/domain/phytoRegister';
import { parseDose, qtyFromDose } from '../../../server/domain/phytoLabel';
import { RegisterFields, treatedWhat, CompleteModal, ChangesModal, ExportModal, areasOf, emptyRegister, registerPayload } from './PhytoRegister';
import { PhytoMaster, OperatorField, Operator, matchOperator } from './PhytoMaster';

type Tab = 'registra' | 'attivita' | 'prodotti' | 'ammessi' | 'ricette' | 'cronologia' | 'programmazione' | 'azienda';
type PhytoLot = { id: number; code: string; short_code: string; article_code: string; article_desc: string; variety_name: string; site_code: string; status: string; stock: number; areas: { id: number; code: string }[] };
type Product = { id: number; description: string; unit: string; archived: number; attrs: Record<string, any>; stock: Record<string, number>; last_price: number; last_purchase: string | null; used_12m: number; treatments: number; label_uses: number; catalog: { registration_no: string; name: string; expires_on: string | null; state: 'ammesso' | 'scaduto' | 'revocato' | 'sospeso' } | null };
type Item = { material_id: string; dose: string; qty: string };

const qtyFmt = (v: number | null | undefined, unit?: string) => (v == null ? '–' : `${String(Math.round(v * 1000) / 1000).replace('.', ',')}${unit ? ' ' + unit : ''}`);
/** Serre e terrazze in ordine naturale: S1, S2 … S10 */
const sortAreas = <T extends { site_code: string; code: string }>(a: T[]) => [...a].sort((x, y) => x.site_code.localeCompare(y.site_code) || x.code.localeCompare(y.code, 'it', { numeric: true }));
const emptyItem = (): Item => ({ material_id: '', dose: '', qty: '' });
const addDays = (d: string, k: number) => {
  const x = new Date(d + 'T00:00:00Z');
  x.setUTCDate(x.getUTCDate() + k);
  return x.toISOString().slice(0, 10);
};

export default function Phyto() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'registra';
  const setTab = (t: Tab) => setParams({ tab: t }, { replace: true });
  const [exporting, setExporting] = useState(false);
  return (
    <div className="mx-auto max-w-[1300px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
      <PageHeader
        icon={<SprayCan size={21} />}
        title="Quaderno di campagna"
        sub="Trattamenti, concimazioni, irrigazioni e lavori in serra: cosa, dove, quando e chi."
        actions={<Button icon={<Download size={15} />} onClick={() => setExporting(true)}>Esporta</Button>}
        help={<ul>
          <li>Un trattamento vale per <b>tutto il lotto</b>. Per trattarne solo una parte, prima <b>dividi il lotto</b> (scheda lotto › Rinvasa nello stesso articolo): la parte separata diventa un lotto figlio.</li>
          <li>La quantità di prodotto usata <b>esce da sola</b> dal magazzino della sede dei lotti. Gli acquisti si registrano in <b>Magazzino prodotti</b>.</li>
          <li>I trattamenti <b>non entrano nel costo</b> del lotto. Se ne registri uno sbagliato, in <b>Cronologia</b> premi <b>Storna</b>: il prodotto torna in giacenza.</li>
          <li>I lotti nati da un rinvaso o da una divisione non ereditano i trattamenti, ma nella loro scheda vedi quelli dei <b>lotti di origine</b>.</li>
          <li>Il registro europeo chiede anche <b>n. di registrazione</b>, <b>superficie trattata</b>, <b>codice EPPO</b> della pianta e <b>patentino</b> di chi tratta. Puoi salvare senza: in <b>Cronologia</b> i trattamenti con dati mancanti sono segnalati e li completi dopo.</li>
          <li><b>Prodotti ammessi</b> è l'elenco del Ministero della Salute. Un prodotto scaduto o revocato è bloccato: se puoi ancora usarlo, per esempio per finire le scorte, scrivi il motivo e resta nel registro.</li>
          <li>Nella scheda di ogni prodotto puoi copiare gli <b>usi in etichetta</b>: piante, dosi, interventi all'anno, carenza e rientro. Da lì in poi il programma li confronta con ogni trattamento.</li>
          <li>In <b>Attività</b> si segnano concimazioni, irrigazioni e operazioni, anche dal telefono. Rinvasi e talee arrivano da soli dal magazzino.</li>
          <li>Un trattamento va scritto <b>entro 30 giorni</b>: oltre, si salva lo stesso ma resta segnalato.</li>
          <li>In <b>Azienda e operatori</b> si inseriscono i dati dell'azienda, i patentini e i codici EPPO.</li>
          <li>Con <b>Esporta</b> scarichi il registro in PDF, Excel, CSV o JSON, per periodo, sede, serra e coltura.</li>
        </ul>}
      />
      <Tabs value={tab} onChange={setTab} tabs={[
        { id: 'registra', label: 'Registra trattamento' },
        { id: 'attivita', label: 'Attività' },
        { id: 'prodotti', label: 'Magazzino prodotti' },
        { id: 'ammessi', label: 'Prodotti ammessi' },
        { id: 'ricette', label: 'Ricette' },
        { id: 'cronologia', label: 'Cronologia' },
        { id: 'programmazione', label: 'Programmazione' },
        { id: 'azienda', label: 'Azienda e operatori' },
      ]} />
      <div className="mt-4">
        {tab === 'registra' && <RegisterTreatment key={(params.get('piano') ?? '') + (params.get('ricetta') ?? '')} planId={params.get('piano')} recipeId={params.get('ricetta')} onDone={(fromPlan) => fromPlan && setTab('programmazione')} />}
        {tab === 'attivita' && <Events />}
        {tab === 'prodotti' && <Products />}
        {tab === 'ammessi' && <Catalog />}
        {tab === 'ricette' && <Recipes onUse={(id) => setParams({ tab: 'registra', ricetta: String(id) })} />}
        {tab === 'cronologia' && <History />}
        {tab === 'programmazione' && <Plans onExecute={(id) => setParams({ tab: 'registra', piano: String(id) })} />}
        {tab === 'azienda' && <PhytoMaster />}
      </div>
      {exporting && <ExportModal onClose={() => setExporting(false)} />}
    </div>
  );
}

// ------------------------------------------------------------------ Scelta dei lotti

/** Lotti aperti da cercare per codice (anche ultime cifre), articolo o serra; oppure tutti quelli di una serra */
export function LotPicker({ lots, selected, onChange, invalid, required = true }: { required?: boolean; lots: PhytoLot[] | null; selected: number[]; onChange: (ids: number[]) => void; invalid?: string | null }) {
  const { meta } = useAuth();
  const [q, setQ] = useState('');
  const [area, setArea] = useState('');
  const areas = sortAreas((meta?.locations ?? []).filter((l) => l.level === 'area' && !l.archived));
  const words = q.trim().toUpperCase().split(/\s+/).filter(Boolean);
  const found = useMemo(() => {
    if (!lots || !words.length) return [];
    return lots.filter((l) => words.every((w) => `${l.code} ${l.article_code} ${l.variety_name} ${l.areas.map((a) => a.code).join(' ')}`.toUpperCase().includes(w))).slice(0, 30);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lots, q]);
  const byId = new Map((lots ?? []).map((l) => [l.id, l]));
  const chosen = selected.map((id) => byId.get(id)).filter(Boolean) as PhytoLot[];
  const toggle = (id: number) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  const inArea = area ? (lots ?? []).filter((l) => l.areas.some((a) => a.id === Number(area))) : [];
  const sites = [...new Set(chosen.map((l) => l.site_code))];
  return (
    <div className="space-y-3">
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,320px)]">
        <Field label="Cerca un lotto" hint="Codice, anche solo le ultime cifre (es. 034-A), articolo o serra (es. S3)">
          <div className="relative">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" placeholder="es. 034, FICBEN, S3" aria-describedby={invalid ? 'lot-err' : undefined} />
          </div>
        </Field>
        <Field label="oppure tutti i lotti di una serra">
          <div className="flex gap-2">
            <Select value={area} onChange={(e) => setArea(e.target.value)} className="min-w-0 flex-1">
              <option value="">Scegli serra o terrazza…</option>
              {(meta?.sites ?? []).map((s) => (
                <optgroup key={s.code} label={s.code}>
                  {areas.filter((a) => a.site_code === s.code).map((a) => <option key={a.id} value={a.id}>{s.code}-{a.code}</option>)}
                </optgroup>
              ))}
            </Select>
            <Button disabled={!inArea.length} onClick={() => { onChange([...new Set([...selected, ...inArea.map((l) => l.id)])]); setArea(''); }}>Aggiungi {area ? n(inArea.length) : ''}</Button>
          </div>
        </Field>
      </div>
      {words.length > 0 && (
        <div className="max-h-72 overflow-y-auto rounded-2xl ring-1 ring-line scroll-thin">
          {!lots ? <Loading /> : !found.length ? <div className="px-4 py-3 text-[13px] text-ink-3">Nessun lotto aperto trovato per «{q}»</div> : (
            <ul className="divide-y divide-line">
              {found.map((l) => (
                <li key={l.id}>
                  <label className="flex cursor-pointer items-center gap-3 px-4 py-2.5 hover:bg-paper">
                    <input type="checkbox" className="h-4 w-4 shrink-0 accent-[var(--color-leaf)]" aria-label={`Lotto ${l.short_code}, ${l.article_code}, ${l.stock} piante`} checked={selected.includes(l.id)} onChange={() => toggle(l.id)} />
                    <span className="min-w-0 flex-1">
                      <LotCode code={l.code} size="sm" />
                      <span className="block truncate text-[12px] text-ink-3">{l.article_code} · {l.areas.map((a) => a.code).join(', ') || '–'}</span>
                    </span>
                    {l.status === 'bloccato' && <Badge tone="bloccato">bloccato</Badge>}
                    <span className="num shrink-0 text-[13px] font-semibold">{n(l.stock)} pz</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div>
        <div className="mb-1.5 text-[12.5px] font-semibold text-ink-2">Lotti scelti{required && <><span aria-hidden="true" className="ml-0.5 text-rust">*</span><span className="sr-only"> (obbligatorio)</span></>}</div>
        {chosen.length ? (
          <>
            <ul className="flex flex-wrap gap-2">
              {chosen.map((l) => (
                <li key={l.id} className="inline-flex items-center gap-1.5 rounded-full bg-leaf-soft py-1 pl-3 pr-1 text-[12.5px]">
                  <LotCode code={l.code} size="sm" /><span className="text-ink-3">{n(l.stock)} pz</span>
                  <button type="button" onClick={() => toggle(l.id)} className="rounded-full p-1 text-ink-3 hover:bg-white hover:text-ink" aria-label={`Togli il lotto ${l.short_code}`}><X size={13} /></button>
                </li>
              ))}
            </ul>
            <div className="mt-1.5 text-[12.5px] text-ink-2 num">{n(chosen.length)} {chosen.length === 1 ? 'lotto' : 'lotti'} · {n(chosen.reduce((s, l) => s + l.stock, 0))} piante · sede {sites.join(', ')}</div>
            {sites.length > 1 && <p className="mt-1 text-[12px] text-rust" role="alert">I lotti sono in sedi diverse: fai una registrazione per sede.</p>}
          </>
        ) : <p className="text-[12.5px] text-ink-3">Nessun lotto: cercalo qui sopra o scegli una serra.</p>}
        {invalid && <p id="lot-err" className="mt-1 text-[12px] text-rust">{invalid}</p>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Registra trattamento

function ProductRows({ items, setItems, products, site, requireQty, amount }: { /** Quanto si tratta, per calcolare la quantità dalla dose */ amount?: { value: number; unit: string }; items: Item[]; setItems: (x: Item[]) => void; products: Product[] | null; site?: string; requireQty: boolean }) {
  const active = (products ?? []).filter((p) => !p.archived);
  const set = (i: number, patch: Partial<Item>) => setItems(items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const [mix, setMix] = useState('');
  const perLitre = !!amount && amount.unit !== 'L' && items.some((x) => /\/h?l$/i.test(parseDose(x.dose)?.unit ?? ''));
  return (
    <div className="space-y-3">
      {items.map((it, i) => {
        const p = active.find((x) => String(x.id) === it.material_id);
        const stock = p && site ? p.stock[site] ?? 0 : null;
        const over = p && site && it.qty && Number(it.qty.replace(',', '.')) > (stock ?? 0);
        const dose = amount && p ? parseDose(it.dose) : null;
        const litres = /\/h?l$/i.test(dose?.unit ?? '');
        const base = litres && amount!.unit !== 'L' ? { value: Number(mix.replace(',', '.')) || 0, unit: 'L' } : amount;
        const calc = dose && base ? qtyFromDose(it.dose, base.value, base.unit, p!.unit) : null;
        const calcText = calc != null ? String(calc).replace('.', ',') : '';
        return (
          <div key={i} className="grid grid-cols-2 gap-3 rounded-2xl bg-paper/70 p-3 ring-1 ring-line sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
            <Field label={`Prodotto ${items.length > 1 ? i + 1 : ''}`} required className="col-span-2 sm:col-span-1"
              error={p?.catalog && p.catalog.state !== 'ammesso' ? `Risulta ${p.catalog.state} nell'elenco del Ministero${p.catalog.state === 'scaduto' && p.catalog.expires_on ? ` (scadenza ${date(p.catalog.expires_on)})` : ''}.` : null}>
              <Select value={it.material_id} onChange={(e) => set(i, { material_id: e.target.value })}>
                <option value="">Scegli il prodotto…</option>
                {active.map((x) => <option key={x.id} value={x.id}>{x.description}{site ? ` · ${qtyFmt(x.stock[site], x.unit)} a ${site}` : ` (${x.unit})`}</option>)}
              </Select>
            </Field>
            <Field label="Dose">
              <Input value={it.dose} onChange={(e) => set(i, { dose: e.target.value })} placeholder="es. 2 ml/L" />
            </Field>
            <Field label={`Quantità usata${p ? ` (${p.unit})` : ''}`} required={requireQty}
              error={over ? `Giacenza a ${site}: ${qtyFmt(stock, p!.unit)}. Si registra lo stesso, ma la giacenza andrà sotto zero.` : null}
              hint={p && site ? `In giacenza a ${site}: ${qtyFmt(stock, p.unit)}` : undefined}>
              <Input type="text" inputMode="decimal" value={it.qty} onChange={(e) => set(i, { qty: e.target.value })} placeholder="es. 0,5" />
            </Field>
            <div className="col-span-2 flex items-end sm:col-span-1">
              <Button variant="ghost" size="sm" icon={<Trash2 size={14} />} disabled={items.length === 1} onClick={() => setItems(items.filter((_, j) => j !== i))} aria-label={`Togli il prodotto ${i + 1}`}>Togli</Button>
            </div>
            {calc != null && calcText !== it.qty && <div className="col-span-full"><Button size="sm" variant="lime" icon={<Calculator size={13} />} onClick={() => set(i, { qty: calcText })}>Usa la quantità calcolata: {qtyFmt(calc, p!.unit)}</Button><span className="ml-2 text-[12px] text-ink-3 num">{it.dose} × {qtyFmt(base!.value, base!.unit)}</span></div>}
            {dose && calc == null && !litres && !(base && base.value > 0) && <p className="col-span-full text-[12px] text-ink-3">Scrivi quanto hai trattato nei dati per il registro: la quantità si calcola dalla dose.</p>}
          </div>
        );
      })}
      {perLitre && <Field label="Litri di miscela preparati" hint="Serve solo a calcolare la quantità dalla dose" className="max-w-xs"><Input inputMode="decimal" value={mix} onChange={(e) => setMix(e.target.value)} placeholder="es. 100" /></Field>}
      <Button size="sm" icon={<Plus size={14} />} onClick={() => setItems([...items, emptyItem()])}>Aggiungi un prodotto</Button>
    </div>
  );
}

/** Modulo di registrazione: usato nella pagina e nell'app da telefono */
export function RegisterTreatment({ planId, recipeId, onDone, compact }: { planId?: string | null; recipeId?: string | null; onDone?: (fromPlan: boolean) => void; compact?: boolean }) {
  const { user, meta } = useAuth();
  const toast = useToast();
  const { data: lots, reload: reloadLots } = useFetch<PhytoLot[]>('/phyto/lots');
  const { data: products, reload: reloadProducts } = useFetch<Product[]>('/phyto/products');
  const { data: recipes } = useFetch<any[]>('/phyto/recipes');
  const { data: operators } = useFetch<Operator[]>('/phyto/operators');
  const blank = () => ({ date: today(), lot_ids: [] as number[], recipe_id: '', target: '', operator: user?.full_name ?? '', operator_id: '', advisor: '', subject: 'piante' as Subject, variety_code: '', site_code: '', override_reason: '', notes: '', ...emptyRegister(), plan_id: '' });
  const [f, setF] = useState(blank);
  const [items, setItems] = useState<Item[]>([emptyItem()]);
  const { data: varieties } = useFetch<{ code: string; botanical_name: string }[]>('/phyto/eppo');
  const [check, setCheck] = useState<Check | null>(null);
  const [lotErr, setLotErr] = useState<string | null>(null);
  const { busy, error, setError, run } = useAction();

  const applyRecipe = (id: string, keepTarget = false) => {
    const r = recipes?.find((x) => String(x.id) === id);
    setF((cur) => ({ ...cur, recipe_id: id, target: keepTarget || cur.target ? cur.target : r?.target ?? r?.name ?? '' }));
    if (r) setItems(r.items.map((i: any) => ({ material_id: String(i.material_id), dose: i.dose ?? '', qty: i.qty != null ? String(i.qty).replace('.', ',') : '' })));
  };
  // Da Programmazione («Registra come eseguito») o da Ricette («Usa»)
  useEffect(() => {
    if (!planId) return;
    api(`/phyto/plans/${planId}/prefill`).then((p) => {
      if (p.status !== 'programmato') return setError('Questo trattamento programmato è già stato eseguito o annullato');
      setF((cur) => ({ ...cur, lot_ids: p.lot_ids, recipe_id: p.recipe_id ? String(p.recipe_id) : '', target: p.target ?? '', notes: p.notes ?? '', plan_id: String(p.plan_id) }));
      if (p.products.length) setItems(p.products.map((i: any) => ({ material_id: String(i.material_id), dose: i.dose ?? '', qty: i.qty != null ? String(i.qty).replace('.', ',') : '' })));
    }).catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planId]);
  useEffect(() => {
    if (recipeId && recipes && !planId) applyRecipe(recipeId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recipeId, recipes]);

  const seeds = f.subject === 'sementi';
  const chosen = seeds ? [] : (lots ?? []).filter((l) => f.lot_ids.includes(l.id));
  const site = seeds ? f.site_code || undefined : chosen[0]?.site_code;
  const single = chosen.length === 1 ? chosen[0] : null;
  const areas = areasOf(meta?.locations, chosen.flatMap((l) => l.areas));
  // Finché non si sceglie altro, l'operatore è chi sta scrivendo, se è in anagrafica
  const operatorId = f.operator_id || String(matchOperator(operators, f.operator)?.id ?? 'altro');
  const used = items.filter((i) => i.material_id).map((i) => ({ material_id: Number(i.material_id), dose: i.dose, qty: i.qty }));
  const reg = registerPayload(f, areas);
  const payload = { ...f, ...reg, areas: undefined, lot_ids: seeds ? [] : f.lot_ids, variety_code: seeds ? f.variety_code : null, site_code: seeds ? f.site_code : null, products: used };
  const treated = reg.areas_sqm.length ? { value: reg.areas_sqm.reduce((s, a) => s + (Number(String(a.sqm).replace(',', '.')) || 0), 0), unit: 'm²' } : { value: Number(f.treated_amount.replace(',', '.')) || 0, unit: f.treated_unit };
  // Gli stessi controlli del server, mentre si compila: elenco del Ministero ed etichetta
  const ready = used.length > 0 && !!f.date && (seeds ? !!f.variety_code : f.lot_ids.length > 0);
  const checkKey = ready ? JSON.stringify({ ...payload, notes: '', override_reason: '', operator: '' }) : '';
  useEffect(() => {
    if (!checkKey) return setCheck(null);
    let live = true;
    const wait = setTimeout(() => api('/phyto/check', { body: JSON.parse(checkKey) }).then((r) => live && setCheck(r)).catch(() => live && setCheck(null)), 350);
    return () => { live = false; clearTimeout(wait); };
  }, [checkKey]);
  const setSubject = (subject: Subject) => setF((c) => ({ ...c, subject, site_code: c.site_code || meta?.sites[0]?.code || '', ...((subject === 'sementi') !== (c.subject === 'sementi') && { treated_unit: subject === 'sementi' ? 'kg' : 'm²', treated_amount: '', areas: {}, growth_stage: '' }) }));
  const daysLate = f.date ? Math.round((Date.parse(today()) - Date.parse(f.date)) / 864e5) : 0;

  const submit = () => run(async () => {
    if (!seeds && !f.lot_ids.length) { setLotErr('Scegli almeno un lotto'); throw new Error('Scegli almeno un lotto da trattare'); }
    setLotErr(null);
    const r = await api('/phyto/treatments', {
      body: {
        ...payload, operator_id: operatorId === 'altro' ? null : Number(operatorId), recipe_id: f.recipe_id ? Number(f.recipe_id) : null, plan_id: f.plan_id ? Number(f.plan_id) : null,
      },
    });
    toast(`Trattamento registrato su ${seeds ? 'sementi' : chosen.length === 1 ? '1 lotto' : `${chosen.length} lotti`}: prodotti scaricati dalla sede ${site}`);
    const after = [r.reentry_hours && `si rientra dopo ${String(r.reentry_hours).replace('.', ',')} ore`, r.preharvest_until && `carenza fino al ${date(r.preharvest_until)}`].filter(Boolean).join(', ');
    if (after) toast(`Ricorda: ${after}`, 'ok', 9000);
    for (const w of r.warnings ?? []) toast(w, 'err', 9000);
    const fromPlan = !!f.plan_id;
    setF(blank());
    setItems([emptyItem()]);
    reloadLots();
    reloadProducts();
    onDone?.(fromPlan);
  });

  const lotsBlock = (
    <>
      <fieldset>
        <legend className="mb-1.5 text-[12.5px] font-semibold text-ink-2">Cosa hai trattato</legend>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(SUBJECTS) as Subject[]).map((k) => (
            <label key={k} className={cx('inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl px-3 text-[13px] font-semibold ring-1', f.subject === k ? 'bg-leaf-soft ring-leaf' : 'bg-white ring-line hover:bg-paper')}>
              <input type="radio" name="subject" className="accent-[var(--color-leaf)]" checked={f.subject === k} onChange={() => setSubject(k)} />{SUBJECTS[k]}
            </label>
          ))}
        </div>
      </fieldset>
      {seeds ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Semi di quale pianta" required><Select value={f.variety_code} onChange={(e) => setF({ ...f, variety_code: e.target.value })}><option value="">Scegli…</option>{(varieties ?? []).map((v) => <option key={v.code} value={v.code}>{v.botanical_name}</option>)}</Select></Field>
          <Field label="Sede" required hint="Il prodotto esce dal magazzino di questa sede"><Select value={f.site_code} onChange={(e) => setF({ ...f, site_code: e.target.value })}>{(meta?.sites ?? []).map((s) => <option key={s.code} value={s.code}>{s.code}</option>)}</Select></Field>
        </div>
      ) : <>
      <LotPicker lots={lots} selected={f.lot_ids} onChange={(ids) => { setF({ ...f, lot_ids: ids }); setLotErr(null); }} invalid={lotErr} />
      <InfoBox tone="amber">
        <span className="inline-flex items-start gap-2"><Split size={15} className="mt-0.5 shrink-0" />
          <span>Il trattamento vale per <b>tutto il lotto</b>. Vuoi trattarne solo una parte? <b>Dividi prima il lotto</b>: la parte da trattare diventa un lotto figlio.{' '}
            {single
              ? <Link to={`/lotti/${single.id}?azione=dividi`} className="font-semibold underline underline-offset-2">Dividi il lotto {single.short_code}</Link>
              : <Link to="/guida" className="font-semibold underline underline-offset-2">Come si divide un lotto</Link>}
          </span>
        </span>
      </InfoBox>
      </>}
    </>
  );
  const detailsBlock = (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <Field label="Data" required error={daysLate > 30 ? `Sono passati ${daysLate} giorni: il termine è 30. Resterà segnalato nel registro.` : null}><Input type="date" max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
      <Field label="Ricetta usata" hint="Riempie prodotti e dosi" className="md:col-span-1">
        <Select value={f.recipe_id} onChange={(e) => (e.target.value ? applyRecipe(e.target.value) : setF({ ...f, recipe_id: '' }))}>
          <option value="">Nessuna</option>
          {(recipes ?? []).filter((r) => !r.archived || String(r.id) === f.recipe_id).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </Select>
      </Field>
      <Field label="Avversità o motivo" required className="col-span-2"><Input value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} placeholder="es. afidi, oidio, prevenzione" /></Field>
      <OperatorField operators={operators} id={operatorId} name={f.operator} onChange={(id, name) => setF({ ...f, operator_id: id, operator: name })} className="col-span-2" />
      <AdvisorField operators={operators} value={f.advisor} onChange={(advisor) => setF({ ...f, advisor })} className="col-span-2" />
    </div>
  );
  const override = <CheckBox check={check} reason={f.override_reason} onReason={(override_reason) => setF({ ...f, override_reason })} />;
  const optional = (
    <FormSection title="Dati per il registro" sub={compact ? "anche dopo" : "si possono completare anche dopo"} defaultOpen={!compact}>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <RegisterFields value={f} onChange={(p) => setF({ ...f, ...p })} areas={areas} seeds={seeds} />
        <Field label="Note" className="col-span-2 md:col-span-4"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Condizioni, attrezzatura, cose da ricontrollare…" /></Field>
      </div>
    </FormSection>
  );
  const footer = (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="primary" size={compact ? 'lg' : 'md'} className={compact ? 'w-full' : undefined} loading={busy} icon={<CheckCircle2 size={16} />} onClick={submit}>Registra trattamento</Button>
      {!compact && <RequiredNote later={false} />}
    </div>
  );

  if (compact)
    return (
      <div className="space-y-4">
        {f.plan_id && <InfoBox tone="leaf">Stai registrando un trattamento programmato.</InfoBox>}
        {lotsBlock}
        {detailsBlock}
        <div><div className="mb-2 text-[13px] font-bold">Prodotti</div><ProductRows items={items} setItems={setItems} products={products} site={site} requireQty amount={treated} />{override}</div>
        {optional}
        <ErrorBox>{error}</ErrorBox>
        {footer}
      </div>
    );
  return (
    <div className="space-y-4">
      {f.plan_id && <InfoBox tone="leaf">Stai registrando come eseguito un trattamento programmato: controlla lotti e quantità, poi premi <b>Registra trattamento</b>.</InfoBox>}
      <Card title="1. Cosa hai trattato" sub={seeds ? 'Le sementi non hanno lotto: si indica la pianta' : 'Solo lotti aperti. Il trattamento vale per tutto il lotto.'}>
        <div className="space-y-3">{lotsBlock}</div>
      </Card>
      <Card title="2. Quando, perché e chi">{detailsBlock}</Card>
      <Card title="3. Prodotti usati" sub={site ? `Escono dal magazzino della sede ${site}` : 'Escono dal magazzino della sede dei lotti'}>
        <ProductRows items={items} setItems={setItems} products={products} site={site} requireQty amount={treated} />
        {override}
        {products && !products.filter((p) => !p.archived).length && <p className="mt-2 text-[12.5px] text-ink-3">Non c'è ancora nessun prodotto: aggiungilo dalla scheda <b>Prodotti ammessi</b>.</p>}
      </Card>
      {optional}
      <ErrorBox>{error}</ErrorBox>
      {footer}
    </div>
  );
}

// ------------------------------------------------------------------ Prodotti

function Products() {
  const { meta, refreshMeta } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const { data, loading, reload } = useFetch<Product[]>('/phyto/products');
  const [modal, setModal] = useState<any>(null);
  const w = meta?.warehouses.find((x) => x.code === 'fitosanitari');
  const sites = meta?.sites.filter((s) => !s.archived) ?? [];
  const done = (msg: string) => { setModal(null); reload(); refreshMeta(); toast(msg); };
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-[13px] text-ink-2">Giacenza per sede. Gli acquisti la aumentano, ogni trattamento la scarica da solo. Tocca un prodotto per lo storico acquisti, i movimenti e la rettifica dopo un conteggio.</p>
        {w && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setModal({ t: 'new' })}>Nuovo prodotto</Button>}
      </div>
      <div className="overflow-x-auto rounded-[20px] bg-white shadow-[var(--shadow-card)]">
        {loading && !data ? <Loading /> : !data?.length ? <Empty icon={<SprayCan size={20} />}>Nessun prodotto fitosanitario</Empty> : (
          <table className="w-full text-[13px]">
            <thead><tr><Th>Prodotto</Th><Th>Principio attivo</Th><Th>N. reg.</Th>{sites.map((s) => <Th key={s.code} className="text-right">{s.code}</Th>)}<Th className="text-right">Usato 12 mesi</Th><Th className="text-right">Ultimo prezzo</Th><Th /></tr></thead>
            <tbody>
              {data.map((m) => (
                <tr key={m.id} className={cx('cursor-pointer hover:bg-paper', m.archived && 'opacity-50')} onClick={() => nav(`/quaderno-di-campagna/prodotti/${m.id}`)}>
                  <Td className="min-w-[180px]"><Link to={`/quaderno-di-campagna/prodotti/${m.id}`} onClick={(e) => e.stopPropagation()} className="font-medium hover:underline">{m.description}</Link><div className="text-[11.5px] text-ink-3">{[m.attrs.package, `unità: ${m.unit}`].filter(Boolean).join(' · ')}</div></Td>
                  <Td>{m.attrs.active_ingredient ?? '–'}</Td>
                  <Td className="whitespace-nowrap">{m.attrs.registration_no ?? '–'}{m.catalog && m.catalog.state !== 'ammesso' && <div className="mt-0.5"><CatalogBadge state={m.catalog.state} /></div>}<div className={cx('text-[11.5px]', m.label_uses ? 'text-ink-3' : 'text-amber')}>{m.label_uses ? `etichetta: ${m.label_uses} ${m.label_uses === 1 ? 'uso' : 'usi'}` : 'etichetta da inserire'}</div></Td>
                  {sites.map((s) => <Td key={s.code} className={cx('text-right num font-medium whitespace-nowrap', (m.stock[s.code] ?? 0) < 0 && 'text-rust')}>{qtyFmt(m.stock[s.code] ?? 0, m.unit)}</Td>)}
                  <Td className="text-right num whitespace-nowrap">{qtyFmt(m.used_12m, m.unit)}</Td>
                  <Td className="text-right num">{m.last_purchase ? `${eur3(m.last_price)}/${m.unit}` : '–'}</Td>
                  <Td className="whitespace-nowrap text-right"><Button size="sm" variant="ghost" icon={<Pencil size={13} />} aria-label={`Modifica ${m.description}`} title="Modifica" onClick={(e) => { e.stopPropagation(); setModal({ t: 'edit', m }); }} /><Button size="sm" icon={<ShoppingCart size={13} />} aria-label={`Registra un acquisto di ${m.description}`} onClick={(e) => { e.stopPropagation(); setModal({ t: 'buy', m }); }}>Acquisto</Button></Td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="mt-3 text-[12px] text-ink-3">Per un prodotto in commercio parti da <b>Prodotti ammessi</b>: nome, sostanza attiva e n. di registrazione si compilano da soli. Stesso prodotto in una confezione diversa = un altro prodotto (l'unità di misura si sceglie alla creazione). I prodotti con «(demo)» nel nome sono esempi.</p>
      {modal?.t === 'new' && w && <MaterialForm warehouse={w} onClose={() => setModal(null)} onDone={() => done('Prodotto creato')} />}
      {modal?.t === 'edit' && w && <MaterialForm warehouse={w} initial={modal.m} onClose={() => setModal(null)} onDone={() => done('Prodotto salvato')} />}
      {modal?.t === 'buy' && <PurchaseModal material={{ ...modal.m, mode: 'registro' }} onClose={() => setModal(null)} onDone={() => done('Acquisto registrato: giacenza aggiornata')} />}
    </>
  );
}

// ------------------------------------------------------------------ Ricette

function RecipeForm({ initial, onClose, onDone }: { initial?: any; onClose: () => void; onDone: () => void }) {
  const { data: products } = useFetch<Product[]>('/phyto/products');
  const [f, setF] = useState({ name: initial?.name ?? '', target: initial?.target ?? '', notes: initial?.notes ?? '', archived: !!initial?.archived });
  const [items, setItems] = useState<Item[]>(initial?.items?.length ? initial.items.map((i: any) => ({ material_id: String(i.material_id), dose: i.dose ?? '', qty: i.qty != null ? String(i.qty).replace('.', ',') : '' })) : [emptyItem()]);
  const { busy, error, run } = useAction();
  const save = () => run(async () => {
    const body = { ...f, items: items.filter((i) => i.material_id).map((i) => ({ material_id: Number(i.material_id), dose: i.dose, qty: i.qty || null })) };
    initial ? await api(`/phyto/recipes/${initial.id}`, { method: 'PUT', body }) : await api('/phyto/recipes', { body });
    onDone();
  });
  return (
    <Modal title={initial ? `Modifica ${initial.name}` : 'Nuova ricetta'} sub="Una combinazione di prodotti e dosi da riusare. Cambiarla non tocca i trattamenti già registrati." onClose={onClose} width="max-w-3xl"
      footer={<><Button variant="ghost" onClick={onClose}>Annulla</Button><Button variant="primary" loading={busy} onClick={save}>Salva ricetta</Button></>}>
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Nome" required><Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="es. Prevenzione funghi primavera" /></Field>
          <Field label="Avversità o motivo" hint="Proposto quando usi la ricetta"><Input value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} /></Field>
        </div>
        <ProductRows items={items} setItems={setItems} products={products} requireQty={false} />
        <p className="text-[12px] text-ink-3">La quantità è quella usata di solito per un trattamento: si può cambiare ogni volta.</p>
        <Field label="Note"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        {initial && <Checkbox checked={f.archived} onChange={(v) => setF({ ...f, archived: v })} label="Archiviata (non compare più nelle scelte)" />}
        <RequiredNote later={false} />
        <ErrorBox>{error}</ErrorBox>
      </div>
    </Modal>
  );
}

function Recipes({ onUse }: { onUse: (id: number) => void }) {
  const toast = useToast();
  const { data, loading, reload } = useFetch<any[]>('/phyto/recipes');
  const [modal, setModal] = useState<any>(null);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-[13px] text-ink-2">Le combinazioni di prodotti e dosi che usate più spesso. Con <b>Usa</b> si apre il modulo di registrazione già compilato.</p>
        <Button variant="primary" icon={<Plus size={16} />} onClick={() => setModal({})}>Nuova ricetta</Button>
      </div>
      {loading && !data ? <Loading /> : !data?.length ? <Card><Empty icon={<BookOpen size={20} />}>Nessuna ricetta: creane una con «Nuova ricetta»</Empty></Card> : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.map((r) => (
            <Card key={r.id} className={r.archived ? 'opacity-60' : undefined} title={r.name} sub={r.target || undefined}
              actions={r.archived ? <Badge>archiviata</Badge> : undefined}>
              <ul className="space-y-1.5 text-[13px]">
                {r.items.map((i: any) => (
                  <li key={i.id} className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate font-medium">{i.description}</span>
                    <span className="shrink-0 text-ink-2 num">{[i.dose, i.qty != null ? qtyFmt(i.qty, i.unit) : null].filter(Boolean).join(' · ') || '–'}</span>
                  </li>
                ))}
              </ul>
              {r.notes && <p className="mt-2 text-[12px] text-ink-3">{r.notes}</p>}
              <div className="mt-3 text-[12px] text-ink-3">{r.used ? `Usata ${r.used} ${r.used === 1 ? 'volta' : 'volte'}, l'ultima il ${date(r.last_used)}` : 'Mai usata'}</div>
              <div className="mt-3 flex flex-wrap gap-2">
                {!r.archived && <Button size="sm" variant="lime" icon={<Play size={13} />} onClick={() => onUse(r.id)}>Usa</Button>}
                <Button size="sm" icon={<Pencil size={13} />} onClick={() => setModal({ r })}>Modifica</Button>
              </div>
            </Card>
          ))}
        </div>
      )}
      {modal && <RecipeForm initial={modal.r} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); toast('Ricetta salvata'); }} />}
    </>
  );
}

// ------------------------------------------------------------------ Cronologia

function ReverseTreatmentModal({ t, onClose, onDone }: { t: any; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  return (
    <Modal title="Storna il trattamento" sub={`${date(t.date)} · ${t.target} · ${treatedWhat(t)}`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Chiudi</Button><Button variant="danger" loading={busy} disabled={!reason.trim()} onClick={() => run(async () => { await api(`/phyto/treatments/${t.id}/reverse`, { body: { reason } }); onDone(); })}>Registra storno</Button></>}>
      <div className="space-y-3">
        <p className="text-[13.5px] text-ink-2">Il trattamento resta nello storico come <b>stornato</b> e i prodotti tornano in giacenza a {t.site_code}:</p>
        <ul className="list-disc pl-5 text-[13px]">{t.products.map((p: any) => <li key={p.id}>{p.description}: +{qtyFmt(p.qty, p.unit)}</li>)}</ul>
        <Field label="Motivo dello storno" required><Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="es. registrato sul lotto sbagliato" /></Field>
        <ErrorBox>{error}</ErrorBox>
      </div>
    </Modal>
  );
}

/** Elenco di trattamenti (cronologia e scheda lotto) */
export function TreatmentTable({ rows, onReverse, onComplete, onChanges, showLots = true }: { rows: any[]; onChanges?: (t: any) => void; onReverse?: (t: any) => void; onComplete?: (t: any) => void; showLots?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead><tr><Th>Data</Th>{showLots && <Th>Lotti</Th>}<Th>Serra</Th><Th>Prodotti e dosi</Th><Th>Avversità o motivo</Th><Th>Operatore</Th><Th>Stato</Th>{onReverse && <Th />}</tr></thead>
        <tbody>
          {rows.map((t) => (
            <Fragment key={t.id}>
            <tr className={cx('align-top', t.status === 'stornato' && 'text-ink-3')}>
              <Td className="num whitespace-nowrap">{date(t.date)}{t.start_time && <div className="text-[11.5px] text-ink-3">ore {t.start_time}</div>}</Td>
              {showLots && <Td className="min-w-[125px]"><div className="flex flex-col gap-0.5">{t.subject !== 'piante' && <span className="text-[11.5px] font-semibold text-ink-2">{SUBJECTS[t.subject as Subject]}</span>}{t.crop && <i>{t.crop.botanical_name}</i>}{t.lots.map((l: any) => <Link key={l.lot_id} to={`/lotti/${l.lot_id}?tab=trattamenti`} className="hover:underline"><LotCode code={l.code} size="sm" /> <span className="text-[11.5px] text-ink-3 num">{n(l.pcs)} pz</span></Link>)}</div></Td>}
              <Td className="whitespace-nowrap">{t.site_code}{t.areas.length ? ` · ${t.areas.map((a: any) => a.code).join(', ')}` : ''}</Td>
              <Td className="min-w-[140px]">
                {t.products.map((p: any) => <div key={p.id}><span className="font-medium">{p.description}</span> <span className="text-ink-2 num">{[p.dose, qtyFmt(p.qty, p.unit)].filter(Boolean).join(' · ')}</span>{p.registration_no && <span className="text-[11.5px] text-ink-3"> · reg. {p.registration_no}</span>}{p.rate && <span className="text-[11.5px] text-ink-3 num"> · {qtyFmt(p.rate.value, p.rate.unit)}</span>}</div>)}
                {t.recipe_name && <div className="text-[11.5px] text-ink-3">Ricetta: {t.recipe_name}</div>}
              </Td>
              <Td className="min-w-[100px]">{t.target}{t.notes && <div className="text-[11.5px] text-ink-3">{t.notes}</div>}{t.preharvest_days != null && <div className="text-[11.5px] text-ink-2 num">Carenza {t.preharvest_days} {t.preharvest_days === 1 ? 'giorno' : 'giorni'}</div>}{t.reentry_hours != null && <div className="text-[11.5px] text-ink-2 num">Rientro dopo {qtyFmt(t.reentry_hours)} ore</div>}{t.treated_amount != null && <div className="text-[11.5px] text-ink-3 num">{qtyFmt(t.treated_amount, t.treated_unit)} trattati</div>}{t.growth_stage && <div className="text-[11.5px] text-ink-3 num">Fase BBCH {t.growth_stage}</div>}</Td>
              <Td>{t.operator}{t.operator_license && <div className="text-[11.5px] text-ink-3">pat. {t.operator_license}</div>}{t.advisor && <div className="text-[11.5px] text-ink-3">indicato da {t.advisor}</div>}</Td>
              <Td>{t.status === 'stornato' ? <span title={`Stornato il ${date(t.reversed_date)} da ${t.reversed_user}: ${t.reversed_reason}`}><Badge>stornato</Badge><div className="mt-0.5 max-w-[160px] text-[11px]">{t.reversed_reason}</div></span> : <><Badge tone="emesso">eseguito</Badge>{onComplete && t.missing.length > 0 && <div className="mt-1 max-w-[150px] text-[11px] leading-snug text-amber">Manca: {t.missing.join(', ')}</div>}</>}
                {onChanges && t.changes > 0 && <button type="button" onClick={() => onChanges(t)} className="mt-1 block text-left text-[11.5px] font-semibold text-leaf hover:underline">{t.changes === 1 ? '1 modifica' : `${n(t.changes)} modifiche`}</button>}</Td>
              {onReverse && <Td className="text-right">{t.status === 'eseguito' && <div className="flex flex-col items-end gap-1">{onComplete && <Button size="sm" variant={t.missing.length ? 'secondary' : 'ghost'} icon={<Pencil size={13} />} onClick={() => onComplete(t)} aria-label={`${t.missing.length ? 'Completa' : 'Modifica'} i dati del registro del ${date(t.date)}`}>{t.missing.length ? 'Completa' : 'Dati'}</Button>}<Button size="sm" variant="ghost" icon={<Undo2 size={13} />} onClick={() => onReverse(t)} aria-label={`Storna il trattamento del ${date(t.date)}`}>Storna</Button></div>}</Td>}
            </tr>
            {t.alerts.length > 0 && (
              <tr><Td colSpan={6 + (showLots ? 1 : 0) + (onReverse ? 1 : 0)} className="pt-0!">
                <div className="rounded-xl bg-rust-soft/60 px-3 py-2 text-[12px] leading-snug text-rust"><b>Segnalato nel registro del {date(t.date)}.</b> {t.alerts.map((a: string) => a[0].toUpperCase() + a.slice(1)).join('. ')}.</div>
              </Td></tr>
            )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function History() {
  const { meta } = useAuth();
  const toast = useToast();
  const [flt, setFlt] = useState({ lot: '', material_id: '', site: '', location_id: '', from: '', to: '' });
  const [q, setQ] = useState(flt);
  useEffect(() => { const t = setTimeout(() => setQ(flt), 250); return () => clearTimeout(t); }, [flt]);
  const { data, loading, reload } = useFetch<any[]>('/phyto/treatments', Object.fromEntries(Object.entries(q).filter(([, v]) => v)));
  const { data: products } = useFetch<Product[]>('/phyto/products');
  const [rev, setRev] = useState<any>(null);
  const [fill, setFill] = useState<any>(null);
  const [log, setLog] = useState<any>(null);
  const [onlyMissing, setOnlyMissing] = useState(false);
  const incomplete = (data ?? []).filter((t) => t.missing.length);
  const rows = onlyMissing && incomplete.length ? incomplete : data ?? [];
  const areas = sortAreas((meta?.locations ?? []).filter((l) => l.level === 'area'));
  const active = Object.values(flt).some(Boolean);
  return (
    <>
      <Card className="mb-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Field label="Lotto" hint="Anche solo le ultime cifre"><Input value={flt.lot} onChange={(e) => setFlt({ ...flt, lot: e.target.value })} placeholder="es. 034-A" /></Field>
          <Field label="Prodotto"><Select value={flt.material_id} onChange={(e) => setFlt({ ...flt, material_id: e.target.value })}><option value="">Tutti</option>{(products ?? []).map((p) => <option key={p.id} value={p.id}>{p.description}</option>)}</Select></Field>
          <Field label="Sede"><Select value={flt.site} onChange={(e) => setFlt({ ...flt, site: e.target.value, location_id: '' })}><option value="">Tutte</option>{(meta?.sites ?? []).map((x) => <option key={x.code} value={x.code}>{x.code}</option>)}</Select></Field>
          <Field label="Serra o terrazza"><Select value={flt.location_id} onChange={(e) => setFlt({ ...flt, location_id: e.target.value })}><option value="">Tutte</option>{areas.filter((a) => !flt.site || a.site_code === flt.site).map((a) => <option key={a.id} value={a.id}>{a.site_code}-{a.code}</option>)}</Select></Field>
          <Field label="Dal"><Input type="date" value={flt.from} onChange={(e) => setFlt({ ...flt, from: e.target.value })} /></Field>
          <Field label="Al"><Input type="date" value={flt.to} onChange={(e) => setFlt({ ...flt, to: e.target.value })} /></Field>
        </div>
        {active && <button className="mt-2 text-[12.5px] font-semibold text-leaf hover:underline" onClick={() => setFlt({ lot: '', material_id: '', site: '', location_id: '', from: '', to: '' })}>Togli i filtri</button>}
      </Card>
      <Card pad={false} title="Trattamenti" sub={data ? `${n(data.length)} ${data.length === 1 ? 'trattamento' : 'trattamenti'}${active ? ' con questi filtri' : ''}` : undefined}
        actions={incomplete.length > 0 && <Button size="sm" icon={<ListChecks size={14} />} aria-pressed={onlyMissing} onClick={() => setOnlyMissing(!onlyMissing)}>{onlyMissing ? 'Mostra tutti' : `${n(incomplete.length)} con dati mancanti`}</Button>}>
        {loading && !data ? <Loading /> : !data?.length ? <Empty>Nessun trattamento{active ? ' con questi filtri' : ''}</Empty> : <TreatmentTable rows={rows} onReverse={setRev} onComplete={setFill} onChanges={setLog} />}
      </Card>
      {fill && <CompleteModal t={fill} onClose={() => setFill(null)} onDone={(w) => { setFill(null); reload(); toast('Dati del registro salvati'); w.forEach((x) => toast(x, 'err', 9000)); }} />}
      {log && <ChangesModal t={log} onClose={() => setLog(null)} />}
      {rev && <ReverseTreatmentModal t={rev} onClose={() => setRev(null)} onDone={() => { setRev(null); reload(); toast('Storno registrato: i prodotti sono tornati in giacenza'); }} />}
    </>
  );
}

// ------------------------------------------------------------------ Programmazione

function Plans({ onExecute }: { onExecute: (id: number) => void }) {
  const { meta } = useAuth();
  const toast = useToast();
  const { data, loading, reload } = useFetch<any[]>('/phyto/plans');
  const { data: lots } = useFetch<PhytoLot[]>('/phyto/lots');
  const { data: recipes } = useFetch<any[]>('/phyto/recipes');
  const blank = { due_date: addDays(today(), 7), mode: 'lotti' as 'lotti' | 'serra', lot_ids: [] as number[], location_id: '', recipe_id: '', target: '', notes: '' };
  const [f, setF] = useState(blank);
  const [showForm, setShowForm] = useState(false);
  const act = useAction();
  const areas = sortAreas((meta?.locations ?? []).filter((l) => l.level === 'area' && !l.archived));
  const todo = (data ?? []).filter((p) => p.status === 'programmato');
  const past = (data ?? []).filter((p) => p.status !== 'programmato');
  const save = () => act.run(async () => {
    await api('/phyto/plans', { body: { due_date: f.due_date, lot_ids: f.mode === 'lotti' ? f.lot_ids : [], location_id: f.mode === 'serra' ? Number(f.location_id) || null : null, recipe_id: f.recipe_id ? Number(f.recipe_id) : null, target: f.target, notes: f.notes } });
    setF(blank);
    setShowForm(false);
    reload();
    toast('Trattamento programmato');
  });
  const cancel = (id: number) => act.run(async () => { await api(`/phyto/plans/${id}/cancel`, { method: 'POST' }); reload(); toast('Trattamento programmato annullato'); });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-[13px] text-ink-2">I trattamenti da fare. Quelli scaduti o dei prossimi 7 giorni compaiono anche in Home. Quando l'hai fatto premi <b>Registra come eseguito</b>: il modulo si apre già compilato.</p>
        {!showForm && <Button variant="primary" icon={<CalendarClock size={16} />} onClick={() => setShowForm(true)}>Programma un trattamento</Button>}
      </div>
      {showForm && (
        <Card title="Nuovo trattamento programmato" actions={<Button variant="ghost" size="sm" onClick={() => setShowForm(false)}>Chiudi</Button>}>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Field label="Data prevista" required><Input type="date" value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></Field>
              <Field label="Ricetta"><Select value={f.recipe_id} onChange={(e) => setF({ ...f, recipe_id: e.target.value })}><option value="">Nessuna</option>{(recipes ?? []).filter((r) => !r.archived).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
              <Field label="Avversità o motivo" hint="Obbligatorio se non scegli una ricetta" className="col-span-2"><Input value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} /></Field>
            </div>
            <fieldset>
              <legend className="mb-1.5 text-[12.5px] font-semibold text-ink-2">Su cosa</legend>
              <div className="flex flex-wrap gap-4 text-[13.5px]">
                <label className="inline-flex items-center gap-2"><input type="radio" name="plan-mode" className="accent-[var(--color-leaf)]" checked={f.mode === 'lotti'} onChange={() => setF({ ...f, mode: 'lotti' })} /> Lotti scelti</label>
                <label className="inline-flex items-center gap-2"><input type="radio" name="plan-mode" className="accent-[var(--color-leaf)]" checked={f.mode === 'serra'} onChange={() => setF({ ...f, mode: 'serra' })} /> Tutta una serra (i lotti presenti quel giorno)</label>
              </div>
            </fieldset>
            {f.mode === 'lotti'
              ? <LotPicker lots={lots} selected={f.lot_ids} onChange={(ids) => setF({ ...f, lot_ids: ids })} />
              : <Field label="Serra o terrazza" required className="max-w-xs"><Select value={f.location_id} onChange={(e) => setF({ ...f, location_id: e.target.value })}><option value="">Scegli…</option>{areas.map((a) => <option key={a.id} value={a.id}>{a.site_code}-{a.code}</option>)}</Select></Field>}
            <Field label="Note"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
            <ErrorBox>{act.error}</ErrorBox>
            <Button variant="primary" loading={act.busy} onClick={save}>Salva</Button>
          </div>
        </Card>
      )}
      <Card title="Da fare" pad={false}>
        {loading && !data ? <Loading /> : !todo.length ? <Empty>Nessun trattamento da fare</Empty> : (
          <ul className="divide-y divide-line">
            {todo.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 text-[13px]">
                <div className="w-28 shrink-0">
                  <div className="num font-semibold">{date(p.due_date)}</div>
                  {p.overdue ? <Badge tone="bloccato">scaduto</Badge> : p.due_soon ? <Badge tone="attiva">entro 7 giorni</Badge> : null}
                </div>
                <div className="min-w-[200px] flex-1">
                  <div className="font-semibold">{p.recipe_name ?? p.target}{p.recipe_name && p.target ? <span className="font-normal text-ink-2"> · {p.target}</span> : null}</div>
                  <div className="text-[12px] text-ink-3">{p.location_code ? `Tutta la serra ${p.site_code}-${p.location_code} (${p.lots.length} ${p.lots.length === 1 ? 'lotto' : 'lotti'} oggi)` : p.lots.map((l: any) => l.short_code + (l.open ? '' : ' (chiuso)')).join(', ')}{p.notes ? ` · ${p.notes}` : ''}</div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="lime" icon={<CheckCircle2 size={14} />} onClick={() => onExecute(p.id)}>Registra come eseguito</Button>
                  <Button size="sm" variant="ghost" disabled={act.busy} onClick={() => cancel(p.id)} aria-label={`Annulla il trattamento programmato del ${date(p.due_date)}`}>Annulla</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {past.length > 0 && (
        <FormSection title="Eseguiti e annullati" sub={`${past.length}`}>
          <ul className="divide-y divide-line text-[13px]">
            {past.map((p) => (
              <li key={p.id} className="flex flex-wrap gap-x-4 px-1 py-2">
                <span className="w-24 num">{date(p.due_date)}</span>
                <span className="flex-1">{p.recipe_name ?? p.target}</span>
                <span>{p.status === 'eseguito' ? <>eseguito il {date(p.done_date)}</> : 'annullato'}</span>
              </li>
            ))}
          </ul>
        </FormSection>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Scheda lotto

/** Scheda «Trattamenti» del lotto: i suoi e, in sola lettura, quelli dei lotti di origine */
export function LotTreatments({ lotId }: { lotId: number }) {
  const { can } = useAuth();
  const { data, loading, error } = useFetch<any>(`/lots/${lotId}/treatments`);
  const { data: events } = useFetch<any[]>(`/lots/${lotId}/events`);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox>{error}</ErrorBox>;
  return (
    <div className="space-y-4">
      {data.preharvest_until && <InfoBox tone="amber">Tempo di carenza in corso: fino al <b>{date(data.preharvest_until)}</b> (conta anche i trattamenti fatti sui lotti di origine).</InfoBox>}
      <Card title="Trattamenti di questo lotto" pad={false}
        actions={can('fitosanitario') && <Link to="/quaderno-di-campagna" className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white px-3 text-[12.5px] font-semibold ring-1 ring-line-strong hover:bg-paper"><SprayCan size={13} /> Registra trattamento</Link>}>
        {data.own.length ? <TreatmentTable rows={data.own} showLots={false} /> : <Empty>Nessun trattamento registrato su questo lotto</Empty>}
      </Card>
      {!!events?.length && <Card title="Concimazioni, irrigazioni e operazioni" pad={false}><EventRows rows={events} /></Card>}
      {data.ancestors.length > 0 && (
        <Card title="Trattamenti dei lotti di origine" sub="Sola lettura: il lotto non li eredita. Sono quelli fatti sui lotti da cui viene, fino al giorno in cui è nato." pad={false}>
          {data.ancestors.map((a: any) => (
            <div key={a.id} className="border-t border-line first:border-t-0">
              <div className="flex flex-wrap items-center gap-2 px-6 pt-3 text-[13px]">
                <Link to={`/lotti/${a.id}?tab=trattamenti`} className="hover:underline"><LotCode code={a.code} size="sm" /></Link>
                <span className="text-ink-3">{a.article_code} · {a.generation === 1 ? 'lotto padre' : `${a.generation}ª generazione prima`}</span>
              </div>
              <TreatmentTable rows={a.treatments} showLots={false} />
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Home

export function PhytoDueCard({ plans }: { plans: any[] }) {
  return (
    <Card title="Trattamenti in scadenza" sub="Programmati scaduti o nei prossimi 7 giorni" pad={false}
      actions={<Link to="/quaderno-di-campagna?tab=programmazione" className="text-[12.5px] font-semibold text-leaf hover:underline">Programmazione</Link>}>
      {plans.length ? (
        <ul className="px-3 pb-3">
          {plans.map((p) => (
            <li key={p.id}>
              <Link to={`/quaderno-di-campagna?tab=registra&piano=${p.id}`} className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 hover:bg-paper">
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-semibold">{p.recipe_name ?? p.target}</div>
                  <div className="truncate text-[12px] text-ink-3">{p.location_code ? `Serra ${p.site_code}-${p.location_code}` : (p.lots ?? []).join(', ')}</div>
                </div>
                <div className={cx('shrink-0 text-right text-[12px] num', p.overdue ? 'font-semibold text-rust' : 'text-ink-3')}>{p.overdue ? 'scaduto ' : ''}{date(p.due_date)}</div>
              </Link>
            </li>
          ))}
        </ul>
      ) : <Empty>Nessun trattamento da fare a breve</Empty>}
    </Card>
  );
}
