// Quaderno di campagna: dati del registro (superficie, ora, fase), completamento, storico delle modifiche ed esportazione.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Download } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api, apiDownload } from '../lib/api';
import { n, date, dateTime, today } from '../lib/format';
import { useFetch, Field, Input, Select, Button, ErrorBox, InfoBox, Modal, Checkbox, Loading, Empty, useAction, useToast, cx } from '../components/ui';
import { Operator, OperatorField, matchOperator } from './PhytoMaster';
import { AdvisorField } from './PhytoLabel';

export type Area = { id: number; code: string; sqm?: number | null };
/** `areas`: superficie trattata in ogni serra (id → m²), usata quando le serre sono più di una */
export type RegisterFieldsValue = { start_time: string; growth_stage: string; treated_amount: string; treated_unit: string; preharvest_days: string; areas: Record<string, string> };
export const emptyRegister = (): RegisterFieldsValue => ({ start_time: '', growth_stage: '', treated_amount: '', treated_unit: 'm²', preharvest_days: '', areas: {} });

/** Lotti trattati o, per le sementi, la pianta */
export const treatedWhat = (t: any): string => (t.crop ? `semi di ${t.crop.botanical_name}` : t.lots.map((l: any) => l.short_code).join(', '));
const it = (v: any) => (v == null ? '' : String(v).replace('.', ','));
const toNum = (v: string) => Number(v.trim().replace(',', '.')) || 0;
const splits = (v: RegisterFieldsValue, areas: Area[]) => areas.length > 1 && v.treated_unit === 'm²';

/** Dal modulo ai dati per il server: con più serre in m² si manda la superficie di ognuna e il totale lo fa il server */
export function registerPayload({ areas: values, ...v }: RegisterFieldsValue, areas: Area[]) {
  const areas_sqm = splits({ ...v, areas: values }, areas) ? areas.filter((a) => values[a.id]?.trim()).map((a) => ({ location_id: a.id, sqm: values[a.id] })) : [];
  return { ...v, treated_amount: v.treated_amount || null, preharvest_days: v.preharvest_days === '' ? null : v.preharvest_days, areas_sqm };
}

/** Le serre scelte, una volta sola, con la superficie presa dall'anagrafica */
export function areasOf(locations: { id: number; code: string; sqm?: number | null }[] | undefined, list: { id: number; code: string }[]): Area[] {
  return [...new Map(list.map((a) => [a.id, a])).values()]
    .map((a) => ({ id: a.id, code: a.code, sqm: locations?.find((l) => l.id === a.id)?.sqm ?? null }))
    .sort((a, b) => a.code.localeCompare(b.code, 'it', { numeric: true }));
}

/** Campi del registro, uguali nel modulo di registrazione e in «Completa» */
export function RegisterFields({ value, onChange, areas, seeds }: { /** Sementi: peso o numero di semi, niente fase di sviluppo */ seeds?: boolean; value: RegisterFieldsValue; onChange: (patch: Partial<RegisterFieldsValue>) => void; areas: Area[] }) {
  const multi = splits(value, areas);
  const filled = areas.filter((a) => value.areas[a.id]?.trim());
  const total = filled.reduce((s, a) => s + toNum(value.areas[a.id]), 0);
  const known = areas.filter((a) => a.sqm);
  const one = areas.length === 1 ? areas[0].sqm : null;
  return (
    <>
      <Field label="Si misura in"><Select value={value.treated_unit} onChange={(e) => onChange({ treated_unit: e.target.value })}>{seeds ? <><option value="kg">kg di semi</option><option value="semi">numero di semi</option></> : <><option value="m²">m² (superficie)</option><option value="m³">m³ (nebulizzazione)</option><option value="L">L di miscela</option></>}</Select></Field>
      {!multi && <Field label="Quanto hai trattato" hint={seeds ? undefined : 'Superficie o volume'}><Input type="text" inputMode="decimal" value={value.treated_amount} onChange={(e) => onChange({ treated_amount: e.target.value })} placeholder="es. 300" /></Field>}
      <Field label="Ora di inizio" hint="Se l'etichetta la richiede"><Input type="time" value={value.start_time} onChange={(e) => onChange({ start_time: e.target.value })} /></Field>
      <Field label="Tempo di carenza (giorni)" hint="Dall'etichetta"><Input type="number" min={0} step={1} value={value.preharvest_days} onChange={(e) => onChange({ preharvest_days: e.target.value })} /></Field>
      {!seeds && <Field label="Fase di sviluppo (BBCH)" hint="Da 0 a 99, se l'etichetta la richiede"><Input type="number" min={0} max={99} step={1} value={value.growth_stage} onChange={(e) => onChange({ growth_stage: e.target.value })} /></Field>}
      {multi && (
        <fieldset className="col-span-2 rounded-2xl bg-paper/70 p-3 ring-1 ring-line md:col-span-4">
          <legend className="sr-only">Superficie trattata in ogni serra</legend>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12.5px] font-semibold text-ink-2">Superficie trattata in ogni serra (m²)</span>
            {known.length > 0 && filled.length < known.length && <Button size="sm" onClick={() => onChange({ areas: { ...value.areas, ...Object.fromEntries(known.map((a) => [a.id, it(a.sqm)])) } })}>Trattate per intero</Button>}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {areas.map((a) => <Field key={a.id} label={a.code} hint={a.sqm ? `su ${n(a.sqm)} m²` : undefined}><Input type="text" inputMode="decimal" value={value.areas[a.id] ?? ''} onChange={(e) => onChange({ areas: { ...value.areas, [a.id]: e.target.value } })} /></Field>)}
          </div>
          <p className="mt-2 text-[12px] text-ink-3 num">{filled.length ? `In tutto ${n(total)} m²${filled.length < areas.length ? `, manca ${areas.filter((a) => !filled.includes(a)).map((a) => a.code).join(', ')}` : ''}` : value.treated_amount ? `Finora c'è solo il totale: ${value.treated_amount} m². Dividilo per serra.` : 'Il totale si calcola da solo.'}</p>
        </fieldset>
      )}
      {!!one && !multi && !value.treated_amount && (
        <div className="col-span-2 flex items-center md:col-span-3">
          <Button size="sm" onClick={() => onChange({ treated_amount: it(one), treated_unit: 'm²' })}>Trattata tutta la serra: {n(one)} m²</Button>
        </div>
      )}
      {value.treated_unit === 'L' && !!value.treated_amount && <p className="col-span-2 text-[12px] text-ink-3 md:col-span-4">Con i litri di miscela non si può calcolare la dose per superficie: per il registro servono i m² o i m³.</p>}
    </>
  );
}

/** Completa o corregge i dati del registro. Lotti, prodotti e quantità non si toccano: per quelli c'è lo storno. */
export function CompleteModal({ t, onClose, onDone }: { t: any; onClose: () => void; onDone: (warnings: string[]) => void }) {
  const { meta, can } = useAuth();
  const { data: operators } = useFetch<Operator[]>('/phyto/operators');
  const initial: RegisterFieldsValue = {
    start_time: t.start_time ?? '', growth_stage: it(t.growth_stage), treated_amount: it(t.treated_amount), treated_unit: t.treated_unit ?? (t.subject === 'sementi' ? 'kg' : 'm²'), preharvest_days: it(t.preharvest_days),
    areas: Object.fromEntries(t.areas.map((a: any) => [a.id, it(a.sqm)])),
  };
  const [f, setF] = useState(initial);
  const [opId, setOpId] = useState<string | null>(null);
  const [regs, setRegs] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [advisor, setAdvisor] = useState<string>(t.advisor ?? '');
  const seeds = t.subject === 'sementi';
  const { busy, error, run } = useAction();
  const areas = areasOf(meta?.locations, t.areas);
  const noEppo = [...new Set<string>((t.crop ? [t.crop] : t.lots).filter((l: any) => !l.eppo_code).map((l: any) => l.botanical_name))];
  const operator = opId ?? String(t.operator_id ?? matchOperator(operators, t.operator ?? '')?.id ?? '');
  const active = (operators ?? []).filter((o) => !o.archived || o.id === t.operator_id);
  const opName = operators?.find((o) => String(o.id) === operator)?.name;
  // Cambiare un dato già scritto è una rettifica: serve il motivo. Aggiungere quello che manca no.
  const was = (a: string, b: string) => a !== '' && a !== b;
  const fix =
    (['start_time', 'growth_stage', 'preharvest_days', 'treated_amount'] as const).some((k) => was(initial[k], f[k])) || (initial.treated_amount !== '' && initial.treated_unit !== f.treated_unit)
    || areas.some((a) => was(initial.areas[a.id] ?? '', f.areas[a.id] ?? '')) || (splits(f, areas) && initial.treated_amount !== '' && areas.some((a) => f.areas[a.id]) && areas.reduce((s, a) => s + toNum(f.areas[a.id] ?? ''), 0) !== toNum(initial.treated_amount))
    || was(t.advisor ?? '', advisor) || (!!opName && opName !== t.operator) || t.products.some((p: any) => p.registration_no && regs[p.id] != null && regs[p.id] !== p.registration_no);
  const save = () => run(async () => {
    const r = await api(`/phyto/treatments/${t.id}`, {
      method: 'PATCH',
      body: {
        ...registerPayload(f, areas), operator_id: operator || null, advisor, reason,
        products: t.products.filter((p: any) => regs[p.id] != null && regs[p.id] !== (p.registration_no ?? '')).map((p: any) => ({ id: p.id, registration_no: regs[p.id] })),
      },
    });
    onDone(r.warnings ?? []);
  });
  return (
    <Modal title="Dati del registro" sub={`${date(t.date)} · ${t.target} · ${treatedWhat(t)}`} onClose={onClose} width="max-w-3xl"
      footer={<><Button variant="ghost" onClick={onClose}>Annulla</Button><Button variant="primary" loading={busy} disabled={fix && !reason.trim()} onClick={save}>Salva</Button></>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <RegisterFields value={f} onChange={(p) => setF({ ...f, ...p })} areas={areas} seeds={seeds} />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Operatore" hint={active.length ? undefined : 'Per il patentino aggiungilo in Azienda e operatori'}>
            {active.length ? (
              <Select value={operator} onChange={(e) => setOpId(e.target.value)}>
                {!opName && <option value="">{t.operator} (non in anagrafica)</option>}
                {active.map((o) => <option key={o.id} value={o.id}>{o.name}{o.license_no ? ` · patentino ${o.license_no}` : ' · senza patentino'}</option>)}
              </Select>
            ) : <Input value={t.operator ?? ''} disabled />}
          </Field>
          <AdvisorField operators={operators} value={advisor} onChange={setAdvisor} />
          {t.products.map((p: any) => <Field key={p.id} label={<>N. di registrazione · {p.description}</>}><Input inputMode="numeric" value={regs[p.id] ?? p.registration_no ?? ''} onChange={(e) => setRegs({ ...regs, [p.id]: e.target.value })} placeholder="Dall'etichetta" /></Field>)}
        </div>
        {noEppo.length > 0 && (
          <InfoBox tone="amber">Manca il codice EPPO di <i>{noEppo.join(', ')}</i>: {can('articoli') ? <>si scrive una volta sola in <Link to="/quaderno-di-campagna?tab=azienda" onClick={onClose} className="font-semibold underline underline-offset-2">Azienda e operatori</Link>.</> : 'lo scrive chi gestisce gli articoli.'}</InfoBox>
        )}
        {fix && <Field label="Motivo della rettifica" required hint="Stai cambiando un dato già scritto: il valore di prima resta nello storico"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="es. superficie letta male" /></Field>}
        <p className="text-[12px] text-ink-3">Ogni modifica resta registrata con nome e data. Lotti, prodotti o quantità sbagliati? Storna il trattamento e registralo di nuovo.</p>
        <ErrorBox>{error}</ErrorBox>
      </div>
    </Modal>
  );
}

/** Storico delle modifiche ai dati del registro: valore prima e dopo, chi, quando e perché */
export function ChangesModal({ t, onClose }: { t: any; onClose: () => void }) {
  const { data, loading, error } = useFetch<any[]>(`/phyto/treatments/${t.id}/changes`);
  const v = (x: any) => (x == null || x === '' ? 'vuoto' : it(x));
  return (
    <Modal title="Storico delle modifiche" sub={`${date(t.date)} · ${t.target} · ${treatedWhat(t)}`} onClose={onClose} width="max-w-2xl" footer={<Button onClick={onClose}>Chiudi</Button>}>
      <p className="mb-3 text-[12.5px] text-ink-3">Registrato il {dateTime(t.recorded_at)} da {t.user_name}.</p>
      <ErrorBox>{error}</ErrorBox>
      {loading && !data ? <Loading /> : !data?.length ? <Empty>Nessuna modifica</Empty> : (
        <ul className="divide-y divide-line">
          {data.map((c, i) => (
            <li key={i} className="py-2.5 text-[13px]">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3"><span className="font-semibold">{c.label}</span><span className="text-[12px] text-ink-3 num">{dateTime(c.at)} · {c.user_name}</span></div>
              <div><span className="text-ink-3">{v(c.before)}</span> → <span className="font-medium">{v(c.after)}</span></div>
              {c.note && <div className="text-[12px] text-ink-2">{c.note}</div>}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

const FORMATS = [
  { id: 'pdf', label: 'PDF', hint: 'Da stampare o mostrare a un controllo' },
  { id: 'xlsx', label: 'Excel', hint: 'Un foglio per trattamenti, concimazioni, irrigazioni e operazioni' },
  { id: 'csv', label: 'CSV', hint: 'Solo i trattamenti, per altri programmi' },
  { id: 'json', label: 'JSON', hint: 'Dati strutturati, per consulenti e software' },
] as const;

/** Esporta il registro in un periodo. Le date partono da inizio anno a oggi e si cambiano. */
export function ExportModal({ onClose }: { onClose: () => void }) {
  const { meta } = useAuth();
  const toast = useToast();
  const { data: varieties } = useFetch<{ code: string; botanical_name: string }[]>('/phyto/eppo');
  const sites = meta?.sites ?? [];
  const t = today();
  const year = Number(t.slice(0, 4));
  const [f, setF] = useState({ site: sites.length === 1 ? sites[0].code : '', location_id: '', variety: '', from: `${year}-01-01`, to: t, reversed: false });
  const [format, setFormat] = useState<(typeof FORMATS)[number]['id']>('pdf');
  const { busy, error, run } = useAction();
  const quick = [
    { label: 'Ultimi 30 giorni', from: new Date(Date.parse(t) - 29 * 864e5).toISOString().slice(0, 10), to: t },
    { label: 'Quest\'anno', from: `${year}-01-01`, to: t },
    { label: 'Anno scorso', from: `${year - 1}-01-01`, to: `${year - 1}-12-31` },
    // QA-R7: il registro si conserva 3 anni; l'export copre l'intero periodo
    { label: 'Ultimi 3 anni', from: `${year - 3}-${t.slice(5)}`, to: t },
  ];
  const areas = (meta?.locations ?? []).filter((l) => l.level === 'area' && (!f.site || l.site_code === f.site)).sort((a, b) => a.site_code.localeCompare(b.site_code) || a.code.localeCompare(b.code, 'it', { numeric: true }));
  const bad = !f.from || !f.to ? 'Scegli le due date' : f.from > f.to ? 'La data iniziale è dopo quella finale' : null;
  const go = () => run(async () => {
    await apiDownload(`/phyto/register.${format}`, { ...f, reversed: f.reversed ? 1 : '' }, `quaderno-di-campagna.${format}`);
    toast(`File ${FORMATS.find((x) => x.id === format)!.label} scaricato`);
  });
  return (
    <Modal title="Esporta il quaderno" sub="Il registro dal giorno al giorno che scegli." onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Annulla</Button><Button variant="primary" icon={<Download size={15} />} disabled={!!bad} loading={busy} onClick={go}>Scarica {FORMATS.find((x) => x.id === format)!.label}</Button></>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Dal"><Input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
          <Field label="Al" error={f.from && f.to ? bad : null}><Input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
        </div>
        <div className="flex flex-wrap gap-2">{quick.map((x) => <Button key={x.label} size="sm" onClick={() => setF({ ...f, from: x.from, to: x.to })}>{x.label}</Button>)}</div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Sede"><Select value={f.site} onChange={(e) => setF({ ...f, site: e.target.value, location_id: '' })}><option value="">Tutte le sedi</option>{sites.map((s: any) => <option key={s.code} value={s.code}>{[s.code, s.name].filter(Boolean).join(' · ')}</option>)}</Select></Field>
          <Field label="Serra o terrazza"><Select value={f.location_id} onChange={(e) => setF({ ...f, location_id: e.target.value })}><option value="">Tutte</option>{areas.map((a) => <option key={a.id} value={a.id}>{a.site_code}-{a.code}</option>)}</Select></Field>
          <Field label="Coltura" className="sm:col-span-2"><Select value={f.variety} onChange={(e) => setF({ ...f, variety: e.target.value })}><option value="">Tutte</option>{(varieties ?? []).map((v) => <option key={v.code} value={v.code}>{v.botanical_name}</option>)}</Select></Field>
        </div>
        {(f.location_id || f.variety) && <p className="text-[12px] text-ink-3">Un trattamento fatto anche su altre serre o colture compare per intero, perché la quantità di prodotto è una sola.</p>}
        <fieldset>
          <legend className="mb-1.5 text-[12.5px] font-semibold text-ink-2">Formato</legend>
          <div className="grid grid-cols-2 gap-2">
            {FORMATS.map((x) => (
              <label key={x.id} className={cx('flex cursor-pointer items-start gap-2.5 rounded-2xl p-3 ring-1', format === x.id ? 'bg-leaf-soft ring-leaf' : 'ring-line hover:bg-paper')}>
                <input type="radio" name="export-format" className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-leaf)]" checked={format === x.id} onChange={() => setFormat(x.id)} />
                <span className="min-w-0"><span className="block text-[13px] font-semibold">{x.label}</span><span className="block text-[12px] text-ink-3">{x.hint}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
        <Checkbox checked={f.reversed} onChange={(v) => setF({ ...f, reversed: v })} label="Includi anche le registrazioni stornate" />
        <ErrorBox>{error}</ErrorBox>
      </div>
    </Modal>
  );
}
