import { useEffect, useRef, useState } from 'react';
import { Plus, Trash2, Split, PackagePlus } from 'lucide-react';
import { useAuth, useDestinations } from '../lib/auth';
import { useArticles, invalidate } from '../lib/cache';
import { api } from '../lib/api';
import { n, today, eur } from '../lib/format';
import { PageHeader, Card, Field, Input, Select, Button, ErrorBox, useAction, useToast, LotCode, InfoBox, cx, RequiredNote } from '../components/ui';
import { PrintAfter, PotPicker, defaultPotFor } from '../components/LotActions';
import { FilePick, Uploaded } from '../components/files';
import { Checkbox } from '../components/ui';

interface Row { article_code: string; qty: string; unit_price: string; pot: string; passport: string; mode: 'single' | 'split'; allocations: { location: string; qty: string }[] }
const emptyRow = (): Row => ({ article_code: '', qty: '', unit_price: '', pot: '', passport: '', mode: 'single', allocations: [{ location: '', qty: '' }] });

// RIC-1: una frase sotto ciascuna scelta
const MODES = {
  single: { label: 'Lotto unico', text: 'Stesse piante, un solo codice lotto, anche se le metti in più serre.' },
  split: { label: 'Dividi in più lotti', text: 'Ogni parte riceve un suo codice lotto.' },
} as const;

/** Evidenzia per un attimo la riga appena aggiunta (RIC-1) e la porta in vista */
function useFlash() {
  const [key, setKey] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (!key) return;
    const el = document.querySelector(`[data-flash="${key}"]`);
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el?.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setKey(null), 1700);
    return () => clearTimeout(timer.current);
  }, [key]);
  return { flash: setKey, cls: (k: string) => (key === k ? 'flash-new' : '') };
}

export default function Receive() {
  const { meta, can } = useAuth();
  const articles = useArticles();
  const toast = useToast();
  const [site, setSite] = useState('IT-001');
  const [date, setDate] = useState(today());
  const [supplier, setSupplier] = useState('');
  const [doc, setDoc] = useState('');
  const [notes, setNotes] = useState('');
  const [rows, setRows] = useState<Row[]>([emptyRow()]);
  const [preview, setPreview] = useState<string[]>([]);
  const [created, setCreated] = useState<any[] | null>(null);
  // Registro DDT (DDT-R1): il DDT del fornitore si registra insieme all'arrivo, con il PDF
  const [withDdt, setWithDdt] = useState(can('ddt'));
  const [pdf, setPdf] = useState<Uploaded | null>(null);
  const [transportBy, setTransportBy] = useState('mittente');
  const [carrier, setCarrier] = useState('');
  const [packages, setPackages] = useState('');
  const dests = useDestinations(site);
  const { busy, error, run } = useAction();
  const { flash, cls } = useFlash();

  const lotsCount = rows.reduce((s, r) => s + (r.mode === 'split' ? r.allocations.length : 1), 0);
  useEffect(() => {
    api<string[]>('/lots/code-preview', { query: { kind: 'root', site, date, count: lotsCount } }).then(setPreview).catch(() => setPreview([]));
  }, [site, date, lotsCount]);

  const upd = (i: number, p: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const art = (code: string) => articles?.find((a) => a.code === code);

  const submit = () =>
    run(async () => {
      if (withDdt && !pdf) throw new Error('Allega il PDF del DDT del fornitore, oppure togli la spunta «Registra il DDT»');
      const r = await api<any>(withDdt ? '/ddt/receive' : '/ops/receive', {
        body: {
          date, site_code: site, supplier, document: doc, notes,
          ddt: withDdt ? { pdf_url: pdf!.url, transport_by: transportBy, carrier_name: transportBy === 'vettore' ? carrier : undefined, packages, transport_start: date } : undefined,
          rows: rows.map((r) => ({
            passport_code: r.passport || null,
            article_code: r.article_code, qty: Number(r.qty), unit_price: r.unit_price === '' ? null : Number(r.unit_price), pot_material_id: r.pot ? Number(r.pot) : null, mode: r.mode,
            allocations: (r.mode === 'single' && r.allocations.length === 1 ? [{ ...r.allocations[0], qty: r.qty }] : r.allocations).map((a) => ({ location_id: Number(a.location), qty: Number(a.qty) })),
          })),
        },
      });
      invalidate('/articles');
      toast(`Arrivo registrato: ${r.lots.length} lott${r.lots.length === 1 ? 'o' : 'i'}`);
      setCreated(r.lots);
    });

  if (created)
    return (
      <PrintAfter
        lots={created}
        title="Arrivo registrato"
        onClose={() => {
          setCreated(null);
          setRows([emptyRow()]);
          setDoc('');
          setPdf(null);
        }}
      />
    );

  let codeIdx = 0;
  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
      <PageHeader
        icon={<PackagePlus size={21} />}
        title="Arrivo merce"
        sub="Registra le piante arrivate da un fornitore: per ogni riga del DDT nasce un lotto con la quantità realmente arrivata."
        help={<ol>
          <li>Scrivi <b>fornitore</b>, <b>numero del DDT</b> e <b>data di arrivo</b> (il codice del lotto prende questo mese).</li>
          <li>Per ogni riga scegli l'<b>articolo</b>, i <b>pezzi arrivati</b> (anche se diversi dall'ordinato), il <b>prezzo</b> e il <b>tipo di vaso</b>.</li>
          <li><b>Lotto unico</b>: stesse piante, un solo codice lotto, anche se le metti in più serre. <b>Dividi in più lotti</b>: ogni parte riceve un suo codice lotto; la somma delle parti deve tornare.</li>
          <li>Registra e stampa le etichette.</li>
        </ol>}
      />
      <Card title="Documento del fornitore">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Field label="Sede di arrivo" required>
            <Select value={site} onChange={(e) => { setSite(e.target.value); setRows(rows.map((r) => ({ ...r, allocations: r.allocations.map((a) => ({ ...a, location: '' })) }))); }}>
              {meta?.sites.filter((s) => !s.archived).map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}
            </Select>
          </Field>
          <Field label="Data di arrivo" required hint="Dà anno e mese al codice del lotto"><Input type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Fornitore" required><Input list="suppliers" value={supplier} onChange={(e) => setSupplier(e.target.value)} /></Field>
          <Field label="DDT fornitore" required><Input value={doc} placeholder="es. DDT 1234/26" onChange={(e) => setDoc(e.target.value)} /></Field>
          <datalist id="suppliers">{meta?.suppliers.map((s) => <option key={s} value={s} />)}</datalist>
        </div>
        {can('ddt') && (
          <div className="mt-4 rounded-2xl bg-paper p-4">
            <Checkbox checked={withDdt} onChange={setWithDdt} label={<><b>Registra il DDT</b> nel registro, con il PDF</>} />
            {withDdt && (
              <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
                <Field label="PDF del DDT" required className="col-span-2"><FilePick value={pdf} onChange={setPdf} label="Allega il PDF o la scansione" /></Field>
                <Field label="Trasporto a cura"><Select value={transportBy} onChange={(e) => setTransportBy(e.target.value)}><option value="mittente">Mittente</option><option value="destinatario">Destinatario</option><option value="vettore">Vettore</option></Select></Field>
                {transportBy === 'vettore' ? <Field label="Vettore"><Input value={carrier} onChange={(e) => setCarrier(e.target.value)} /></Field> : <Field label="Colli"><Input value={packages} onChange={(e) => setPackages(e.target.value)} /></Field>}
              </div>
            )}
          </div>
        )}
      </Card>

      <div className="mt-4 space-y-3">
        {rows.map((r, i) => {
          const a = art(r.article_code);
          const sum = r.allocations.reduce((s, x) => s + Number(x.qty || 0), 0);
          const multiAlloc = r.mode === 'split' || r.allocations.length > 1;
          const ok = !multiAlloc || sum === Number(r.qty || 0);
          const codes = r.mode === 'split' ? r.allocations.map(() => preview[codeIdx++]) : [preview[codeIdx++]];
          return (
            <div key={i} data-flash={`r${i}`} className={cx('rounded-[var(--radius-card)]', cls(`r${i}`))}>
            <Card title={`Riga ${i + 1}`} actions={rows.length > 1 && <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => setRows(rows.filter((_, j) => j !== i))}>Togli riga</Button>}>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-12">
                <Field label="Articolo" required className="col-span-2 md:col-span-4">
                  <Select value={r.article_code} onChange={(e) => upd(i, { article_code: e.target.value, pot: defaultPotFor(meta?.pots, e.target.value) })}>
                    <option value="">Scegli l'articolo…</option>
                    {articles?.filter((x) => x.status === 'attivo').map((x) => <option key={x.code} value={x.code}>{x.code} · {x.description}</option>)}
                  </Select>
                </Field>
                <Field label="Pezzi arrivati" required className="md:col-span-2"><Input type="number" min={1} value={r.qty} onChange={(e) => upd(i, { qty: e.target.value })} /></Field>
                <Field label="Prezzo €/pz" className="md:col-span-2"><Input type="number" step="0.001" min={0} value={r.unit_price} onChange={(e) => upd(i, { unit_price: e.target.value })} /></Field>
                <PotPicker className="col-span-2 md:col-span-4" articleCode={r.article_code} value={r.pot} onChange={(v) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, pot: v } : x)))} />
                {withDdt && <Field label="Codice passaporto" hint="Dal DDT o dall'etichetta del fornitore" className="col-span-2 md:col-span-4"><Input value={r.passport} onChange={(e) => upd(i, { passport: e.target.value })} /></Field>}
              </div>
              {a && <div className="mt-2 text-[12px] text-ink-3">{a.description}{can('vedi_costi') && r.qty && r.unit_price ? ` · valore ${eur(Number(r.qty) * Number(r.unit_price))}` : ''}</div>}

              <div className="mt-4 flex flex-wrap items-center gap-2">
                <span id={`mode-${i}`} className="w-full text-[12px] font-semibold uppercase tracking-wider text-ink-3">Come caricarla</span>
                <div className="grid w-full gap-2 sm:grid-cols-2" role="radiogroup" aria-labelledby={`mode-${i}`}>
                  {(['single', 'split'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      role="radio"
                      aria-checked={r.mode === m}
                      aria-label={MODES[m].label}
                      aria-describedby={`mode-${i}-${m}`}
                      className={cx('flex items-start gap-2.5 rounded-2xl px-3.5 py-2.5 text-left ring-1 transition-colors', r.mode === m ? 'bg-night text-white ring-night' : 'bg-white text-ink ring-line-strong hover:bg-paper')}
                      onClick={() => {
                        if (r.mode === m) return;
                        const add = m === 'split' && r.allocations.length < 2;
                        upd(i, { mode: m, allocations: add ? [...r.allocations, { location: '', qty: '' }] : r.allocations });
                        if (add) flash(`a${i}-${r.allocations.length}`);
                      }}
                    >
                      <span className={cx('mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full ring-2', r.mode === m ? 'ring-lime' : 'ring-ink-3/50')} aria-hidden>{r.mode === m && <span className="h-2 w-2 rounded-full bg-lime" />}</span>
                      <span>
                        <span className="block text-[13.5px] font-semibold">{MODES[m].label}</span>
                        <span id={`mode-${i}-${m}`} className={cx('block text-[12.5px] leading-snug', r.mode === m ? 'text-white/75' : 'text-ink-3')}>{MODES[m].text}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="mt-3 space-y-2">
                {r.allocations.map((al, k) => (
                  <div key={k} data-flash={`a${i}-${k}`} className={cx('-mx-2 flex flex-wrap items-end gap-2 rounded-xl px-2 py-1', cls(`a${i}-${k}`))}>
                    <Field label={r.mode === 'split' ? `Lotto ${k + 1} · serra o terrazza` : 'Serra o terrazza'} required className="min-w-[200px] flex-1">
                      <Select value={al.location} onChange={(e) => upd(i, { allocations: r.allocations.map((x, j) => (j === k ? { ...x, location: e.target.value } : x)) })}>
                        <option value="">Scegli…</option>
                        {dests.map((d) => <option key={d.id} value={d.id}>{d.code} · {d.type}</option>)}
                      </Select>
                    </Field>
                    {multiAlloc && (
                      <Field label="Pezzi" required className="w-28"><Input type="number" min={1} value={al.qty} onChange={(e) => upd(i, { allocations: r.allocations.map((x, j) => (j === k ? { ...x, qty: e.target.value } : x)) })} /></Field>
                    )}
                    <div className="pb-2 text-[13px]">{r.mode === 'split' && codes[k] ? <LotCode code={codes[k]} size="sm" /> : null}</div>
                    {r.allocations.length > 1 && <Button variant="ghost" size="sm" onClick={() => upd(i, { allocations: r.allocations.filter((_, j) => j !== k) })} aria-label="Togli"><Trash2 size={14} /></Button>}
                  </div>
                ))}
                <div className="flex flex-wrap items-center gap-3">
                  <Button size="sm" icon={r.mode === 'split' ? <Split size={14} /> : <Plus size={14} />} onClick={() => { upd(i, { allocations: [...r.allocations, { location: '', qty: '' }] }); flash(`a${i}-${r.allocations.length}`); }}>
                    {r.mode === 'split' ? 'Altro lotto' : 'Altra serra (stesso lotto)'}
                  </Button>
                  {r.mode === 'split' && r.qty && (
                    <Button size="sm" variant="ghost" onClick={() => {
                      const k = r.allocations.length;
                      const base = Math.floor(Number(r.qty) / k);
                      upd(i, { allocations: r.allocations.map((x, j) => ({ ...x, qty: String(j === k - 1 ? Number(r.qty) - base * (k - 1) : base) })) });
                    }}>Dividi in parti uguali</Button>
                  )}
                  {multiAlloc && <span className={cx('text-[13px] num', ok ? 'text-leaf' : 'text-rust')}>Somma {n(sum)} / {n(Number(r.qty || 0))} {ok ? '✓' : '— deve essere uguale alla quantità arrivata'}</span>}
                  {r.mode === 'single' && codes[0] && <span className="text-[13px]">Codice: <LotCode code={codes[0]} size="sm" /> <span className="text-ink-3">(anteprima)</span></span>}
                </div>
              </div>
            </Card>
            </div>
          );
        })}
      </div>
      {preview.length > 0 && (
        <div className="mt-3 rounded-[20px] bg-white/70 px-5 py-3.5 text-[13px] text-ink-2 ring-1 ring-white" aria-live="polite">
          <span className="font-semibold text-ink">Alla registrazione {lotsCount === 1 ? 'nascerà 1 lotto' : `nasceranno ${lotsCount} lotti`}:</span>{' '}
          <span className="inline-flex flex-wrap gap-x-3 gap-y-1 align-middle">{preview.slice(0, lotsCount).map((c) => <LotCode key={c} code={c} size="sm" />)}</span>
          <span className="text-ink-3"> (anteprima)</span>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button icon={<Plus size={15} />} onClick={() => { setRows([...rows, emptyRow()]); flash(`r${rows.length}`); }}>Aggiungi riga del DDT</Button>
        <Input className="w-full sm:w-auto sm:max-w-sm sm:flex-1" placeholder="Note (facoltative)" aria-label="Note" value={notes} onChange={(e) => setNotes(e.target.value)} />
        <Button variant="primary" size="lg" className="w-full sm:ml-auto sm:w-auto" loading={busy} onClick={submit}>Registra arrivo</Button>
      </div>
      <div className="mt-3 space-y-2">
        <RequiredNote later={false} />
        <ErrorBox>{error}</ErrorBox>
        <InfoBox>Il codice viene assegnato dal software alla registrazione: le anteprime possono cambiare se nel frattempo qualcun altro carica un lotto.</InfoBox>
      </div>
    </div>
  );
}
