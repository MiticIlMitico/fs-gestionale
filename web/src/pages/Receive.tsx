import { useEffect, useState } from 'react';
import { Plus, Trash2, Split, PackagePlus } from 'lucide-react';
import { useAuth, useDestinations } from '../lib/auth';
import { useArticles, invalidate } from '../lib/cache';
import { api } from '../lib/api';
import { n, today, eur } from '../lib/format';
import { PageHeader, Card, Field, Input, Select, Button, ErrorBox, useAction, useToast, LotCode, InfoBox, cx } from '../components/ui';
import { PrintAfter } from '../components/LotActions';

interface Row { article_code: string; qty: string; unit_price: string; pot: string; mode: 'single' | 'split'; allocations: { location: string; qty: string }[] }
const emptyRow = (): Row => ({ article_code: '', qty: '', unit_price: '', pot: '', mode: 'single', allocations: [{ location: '', qty: '' }] });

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
  const dests = useDestinations(site);
  const { busy, error, run } = useAction();

  const lotsCount = rows.reduce((s, r) => s + (r.mode === 'split' ? r.allocations.length : 1), 0);
  useEffect(() => {
    api<string[]>('/lots/code-preview', { query: { kind: 'root', site, date, count: lotsCount } }).then(setPreview).catch(() => setPreview([]));
  }, [site, date, lotsCount]);

  const upd = (i: number, p: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const art = (code: string) => articles?.find((a) => a.code === code);

  const submit = () =>
    run(async () => {
      const r = await api('/ops/receive', {
        body: {
          date, site_code: site, supplier, document: doc, notes,
          rows: rows.map((r) => ({
            article_code: r.article_code, qty: Number(r.qty), unit_price: r.unit_price === '' ? null : Number(r.unit_price), pot_material_id: r.pot ? Number(r.pot) : null, mode: r.mode,
            allocations: (r.mode === 'single' && r.allocations.length === 1 ? [{ ...r.allocations[0], qty: r.qty }] : r.allocations).map((a) => ({ location_id: Number(a.location), qty: Number(a.qty) })),
          })),
        },
      });
      invalidate('/articles');
      toast(`Ricevimento registrato: ${r.lots.length} lott${r.lots.length === 1 ? 'o' : 'i'}`);
      setCreated(r.lots);
    });

  if (created)
    return (
      <PrintAfter
        lots={created}
        title="Ricevimento registrato"
        onClose={() => {
          setCreated(null);
          setRows([emptyRow()]);
          setDoc('');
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
          <li>Il programma propone <b>un lotto unico</b>, che può stare anche in più serre. Con <b>Dividi in più lotti</b> crei un lotto per serra: la somma deve tornare.</li>
          <li>Registra e stampa le etichette.</li>
        </ol>}
      />
      <Card title="Documento del fornitore">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Field label="Sede di arrivo">
            <Select value={site} onChange={(e) => { setSite(e.target.value); setRows(rows.map((r) => ({ ...r, allocations: r.allocations.map((a) => ({ ...a, location: '' })) }))); }}>
              {meta?.sites.filter((s) => !s.archived).map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}
            </Select>
          </Field>
          <Field label="Data di arrivo" hint="Determina AAMM del codice"><Input type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Fornitore"><Input list="suppliers" value={supplier} onChange={(e) => setSupplier(e.target.value)} /></Field>
          <Field label="DDT fornitore"><Input value={doc} placeholder="es. DDT 1234/26" onChange={(e) => setDoc(e.target.value)} /></Field>
          <datalist id="suppliers">{meta?.suppliers.map((s) => <option key={s} value={s} />)}</datalist>
        </div>
      </Card>

      <div className="mt-4 space-y-3">
        {rows.map((r, i) => {
          const a = art(r.article_code);
          const sum = r.allocations.reduce((s, x) => s + Number(x.qty || 0), 0);
          const multiAlloc = r.mode === 'split' || r.allocations.length > 1;
          const ok = !multiAlloc || sum === Number(r.qty || 0);
          const codes = r.mode === 'split' ? r.allocations.map(() => preview[codeIdx++]) : [preview[codeIdx++]];
          return (
            <Card key={i} title={`Riga ${i + 1}`} actions={rows.length > 1 && <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => setRows(rows.filter((_, j) => j !== i))}>Togli riga</Button>}>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-12">
                <Field label="Articolo" className="col-span-2 md:col-span-4">
                  <Select value={r.article_code} onChange={(e) => {
                    const ar = art(e.target.value);
                    const pot = meta?.pots.find((p) => p.diameter === ar?.diameter && p.warehouse_code === (ar?.container === 'C' ? 'ciotole' : 'vasi'));
                    upd(i, { article_code: e.target.value, pot: pot ? String(pot.id) : r.pot });
                  }}>
                    <option value="">Scegli l'articolo…</option>
                    {articles?.filter((x) => x.status === 'attivo').map((x) => <option key={x.code} value={x.code}>{x.code} · {x.description}</option>)}
                  </Select>
                </Field>
                <Field label="Q.tà arrivata" className="md:col-span-2"><Input type="number" min={1} value={r.qty} onChange={(e) => upd(i, { qty: e.target.value })} /></Field>
                <Field label="Prezzo €/pz" className="md:col-span-2"><Input type="number" step="0.001" min={0} value={r.unit_price} onChange={(e) => upd(i, { unit_price: e.target.value })} /></Field>
                <Field label="Tipo vaso" className="col-span-2 md:col-span-4">
                  <Select value={r.pot} onChange={(e) => upd(i, { pot: e.target.value })}>
                    <option value="">— non indicato —</option>
                    {meta?.pots.map((p) => <option key={p.id} value={p.id}>{p.description}</option>)}
                  </Select>
                </Field>
              </div>
              {a && <div className="mt-2 text-[12px] text-ink-3">{a.description}{can('vedi_costi') && r.qty && r.unit_price ? ` · valore ${eur(Number(r.qty) * Number(r.unit_price))}` : ''}</div>}

              <div className="mt-4 flex flex-wrap items-center gap-2">
                <span className="text-[12px] font-semibold uppercase tracking-wider text-ink-3">Come caricarla</span>
                <div className="inline-flex rounded-full bg-paper-2 p-1" role="radiogroup" aria-label="Come caricarla">
                  {(['single', 'split'] as const).map((m) => (
                    <button key={m} type="button" role="radio" aria-checked={r.mode === m} className={cx('rounded-full px-3.5 py-1.5 text-[13px] font-medium transition', r.mode === m ? 'bg-night text-lime shadow-sm' : 'text-ink-2 hover:text-ink')} onClick={() => upd(i, { mode: m, allocations: m === 'split' && r.allocations.length < 2 ? [...r.allocations, { location: '', qty: '' }] : r.allocations })}>
                      {m === 'single' ? 'Lotto unico' : 'Dividi in più lotti'}
                    </button>
                  ))}
                </div>
              </div>
              <div className="mt-3 space-y-2">
                {r.allocations.map((al, k) => (
                  <div key={k} className="flex flex-wrap items-end gap-2">
                    <Field label={r.mode === 'split' ? `Lotto ${k + 1} · serra o terrazza` : 'Serra o terrazza'} className="min-w-[200px] flex-1">
                      <Select value={al.location} onChange={(e) => upd(i, { allocations: r.allocations.map((x, j) => (j === k ? { ...x, location: e.target.value } : x)) })}>
                        <option value="">Scegli…</option>
                        {dests.map((d) => <option key={d.id} value={d.id}>{d.code} · {d.type}</option>)}
                      </Select>
                    </Field>
                    {multiAlloc && (
                      <Field label="Pezzi" className="w-28"><Input type="number" min={1} value={al.qty} onChange={(e) => upd(i, { allocations: r.allocations.map((x, j) => (j === k ? { ...x, qty: e.target.value } : x)) })} /></Field>
                    )}
                    <div className="pb-2 text-[13px]">{r.mode === 'split' && codes[k] ? <LotCode code={codes[k]} size="sm" /> : null}</div>
                    {r.allocations.length > 1 && <Button variant="ghost" size="sm" onClick={() => upd(i, { allocations: r.allocations.filter((_, j) => j !== k) })} aria-label="Togli"><Trash2 size={14} /></Button>}
                  </div>
                ))}
                <div className="flex flex-wrap items-center gap-3">
                  <Button size="sm" icon={r.mode === 'split' ? <Split size={14} /> : <Plus size={14} />} onClick={() => upd(i, { allocations: [...r.allocations, { location: '', qty: '' }] })}>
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
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button icon={<Plus size={15} />} onClick={() => setRows([...rows, emptyRow()])}>Aggiungi riga del DDT</Button>
        <Input className="w-full sm:w-auto sm:max-w-sm sm:flex-1" placeholder="Note (facoltative)" value={notes} onChange={(e) => setNotes(e.target.value)} />
        <Button variant="primary" size="lg" className="w-full sm:ml-auto sm:w-auto" loading={busy} onClick={submit}>Registra ricevimento</Button>
      </div>
      <div className="mt-3 space-y-2">
        <ErrorBox>{error}</ErrorBox>
        <InfoBox>Il codice viene assegnato dal software alla registrazione: le anteprime possono cambiare se nel frattempo qualcun altro carica un lotto.</InfoBox>
      </div>
    </div>
  );
}
