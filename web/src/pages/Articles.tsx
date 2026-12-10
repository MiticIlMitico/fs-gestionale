import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Plus, Camera, Pencil, Tag } from 'lucide-react';
import { PhotoGallery } from '../components/Photos';
import { useAuth } from '../lib/auth';
import { invalidate } from '../lib/cache';
import { api, uploadImage } from '../lib/api';
import { n, dateTime } from '../lib/format';
import { useFetch, PageHeader, Card, Field, Input, Select, Button, ErrorBox, useAction, useToast, Th, Td, Loading, Empty, Badge, Modal, LotCode, cx, ComboBox, FormSection, RequiredNote } from '../components/ui';
import { VarietyForm } from './Varieties';

const FORMS = [['', 'Nessuna'], ['AL', 'AL · alberello'], ['CE', 'CE · cespuglio'], ['RI', 'RI · ricadente'], ['PI', 'PI · piramide'], ['SP', 'SP · spalliera'], ['CO', 'CO · colonna']];

function PhotoSlot({ url, label, onUpload, editable }: { url?: string; label: string; onUpload: (u: string) => void; editable: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <figure className="relative overflow-hidden rounded-[20px] bg-white shadow-[var(--shadow-card)]">
      {url ? <img src={url} alt={label} className="aspect-[4/3] w-full object-cover" /> : <div className="flex aspect-[4/3] items-center justify-center text-[12px] text-ink-3">Nessuna foto</div>}
      <figcaption className="flex items-center justify-between px-3 py-2 text-[12.5px] font-semibold text-ink-2">
        {label}
        {editable && (
          <label className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-leaf hover:bg-lime-soft">
            <Camera size={13} /> {busy ? 'Carico…' : url ? 'Cambia' : 'Carica'}
            <input type="file" accept="image/*" capture="environment" className="hidden" onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              setBusy(true);
              try { onUpload(await uploadImage(f)); } finally { setBusy(false); }
            }} />
          </label>
        )}
      </figcaption>
    </figure>
  );
}

const TECH_KEYS = ['pot_shape', 'volume_l', 'height_min', 'height_max', 'plant_form', 'plants_per_pot', 'weight_g', 'ean', 'pcs_tray', 'pcs_no_tray', 'pcs_cc'];

function ArticleForm({ initial, onClose, onSaved }: { initial?: any; onClose: () => void; onSaved: (code: string) => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const varieties = useFetch<any[]>('/varieties');
  const articles = useFetch<any[]>('/articles');
  const isNew = !initial;
  const [f, setF] = useState<any>(() => initial ?? { container: 'V', diameter: '', variety_code: '', form_suffix: '', status: 'attivo', pot_shape: 'tondo', plants_per_pot: 1, descriptions: {} });
  const [preview, setPreview] = useState<any>(null);
  const [newVariety, setNewVariety] = useState<string | null>(null); // testo cercato, passato al mini-modulo
  const { busy, error, run } = useAction();
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  useEffect(() => {
    if (!isNew || !f.variety_code || !f.diameter) return setPreview(null);
    const t = setTimeout(() => api('/articles/preview', { query: { container: f.container, diameter: f.diameter, variety_code: f.variety_code, form_suffix: f.form_suffix } }).then((p) => { setPreview(p); if (!f._descTouched) set('description', p.description); }).catch((e) => setPreview({ error: e.message })), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.container, f.diameter, f.variety_code, f.form_suffix]);
  const sameVar = (articles.data ?? []).filter((a) => a.variety_code === (f.variety_code || initial?.variety_code) && a.code !== initial?.code);
  const num = (k: string, label: string, hint?: string) => <Field label={label} hint={hint}><Input type="number" value={f[k] ?? ''} onChange={(e) => set(k, e.target.value)} /></Field>;
  const techFilled = TECH_KEYS.filter((k) => f[k] != null && f[k] !== '' && !(isNew && ((k === 'pot_shape' && f[k] === 'tondo') || (k === 'plants_per_pot' && Number(f[k]) === 1)))).length;
  const submit = () => run(async () => {
    const r = isNew ? await api('/articles', { body: f }) : await api(`/articles/${initial.code}`, { method: 'PUT', body: f });
    invalidate('/articles');
    onSaved(r.code);
  });
  const missing = isNew && (!f.variety_code ? 'Scegli la varietà' : !f.diameter ? 'Scrivi il diametro' : null);
  return (
    <>
    <Modal title={isNew ? 'Nuovo articolo' : `Modifica ${initial.code}`} sub="Codice: contenitore + diametro in cm + codice varietà (es. V14-FICBEN, V05V5-FICBEN, C20-FICBEN)." onClose={onClose} width="max-w-3xl"
      footer={<>{missing && <span className="mr-auto text-[12.5px] text-ink-3">{missing} per comporre il codice</span>}<Button variant="ghost" onClick={onClose}>Annulla</Button><Button variant="primary" loading={busy} onClick={submit} disabled={isNew && (!preview || preview.error || preview.exists)}>Salva articolo</Button></>}>
      <div className="space-y-4">
        {isNew && (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div className="col-span-2 flex min-w-0 flex-col gap-1">
              <label htmlFor="article-variety" className="text-[12.5px] font-semibold text-ink-2">Varietà<span aria-hidden="true" className="ml-0.5 text-rust">*</span><span className="sr-only"> (obbligatorio)</span></label>
              <ComboBox
                id="article-variety"
                value={f.variety_code}
                onChange={(v) => set('variety_code', v)}
                placeholder={varieties.loading ? 'Caricamento…' : 'Cerca per nome o codice'}
                options={(varieties.data ?? []).map((v) => ({ value: v.code, label: v.code, sub: v.botanical_name }))}
                action={can('articoli') ? { label: (q) => <>+ Nuova varietà{q ? <> «{q}»</> : ''}…</>, onSelect: (q) => setNewVariety(q) } : undefined}
              />
              <span className="text-[12px] text-ink-3">Non c'è? In fondo all'elenco trovi «+ Nuova varietà…»</span>
            </div>
            <Field label="Contenitore" required><Select value={f.container} onChange={(e) => set('container', e.target.value)}><option value="V">V · vaso</option><option value="C">C · ciotola</option></Select></Field>
            <Field label="Diametro (cm)" hint="Es. 14 o 5,5" required><Input type="number" step="0.5" min={0} value={f.diameter} onChange={(e) => set('diameter', e.target.value)} /></Field>
            <Field label="Suffisso di forma" hint="Solo se la stessa varietà nello stesso vaso si vende in forme diverse"><Select value={f.form_suffix} onChange={(e) => set('form_suffix', e.target.value)}>{FORMS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
            <div className="col-span-2 self-end pb-2 text-sm md:col-span-3" aria-live="polite">
              {preview?.error ? <span className="text-rust">{preview.error}</span> : preview ? <>Codice: <span className="font-mono text-base font-semibold">{preview.code}</span> {preview.exists && <span className="text-rust">— esiste già</span>}</> : <span className="text-ink-3">Il codice si compone da solo</span>}
            </div>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Field label="Descrizione (italiano)" className="col-span-2" hint="Generata da varietà + vaso, modificabile"><Input value={f.description ?? ''} onChange={(e) => { set('description', e.target.value); set('_descTouched', true); }} /></Field>
          <Field label="Descrizione inglese"><Input value={f.descriptions?.en ?? ''} onChange={(e) => set('descriptions', { ...f.descriptions, en: e.target.value })} /></Field>
          <Field label="Descrizione tedesca"><Input value={f.descriptions?.de ?? ''} onChange={(e) => set('descriptions', { ...f.descriptions, de: e.target.value })} /></Field>
        </div>
        <FormSection title="Dati tecnici (facoltativi)" sub={techFilled ? `${techFilled} compilati su ${TECH_KEYS.length}` : 'vaso, altezza, peso, pezzi per pianale e carrello'}>
          <h3 className="text-[12px] font-semibold uppercase tracking-wider text-ink-3">Vaso e pianta</h3>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Field label="Forma vaso"><Select value={f.pot_shape ?? ''} onChange={(e) => set('pot_shape', e.target.value)}><option value="tondo">Tondo</option><option value="quadro">Quadro</option></Select></Field>
            {num('volume_l', 'Volume (L)')}
            {num('height_min', 'Altezza min (cm)')}
            {num('height_max', 'Altezza max (cm)')}
            <Field label="Forma pianta"><Select value={f.plant_form ?? ''} onChange={(e) => set('plant_form', e.target.value)}><option value="">–</option>{['cespuglio', 'alberello', 'ricadente', 'piramide', 'spalliera', 'colonna'].map((x) => <option key={x}>{x}</option>)}</Select></Field>
            {num('plants_per_pot', 'Piante per vaso')}
            {num('weight_g', 'Peso medio (g)')}
            <Field label="EAN" hint="8 o 13 cifre"><Input inputMode="numeric" value={f.ean ?? ''} onChange={(e) => set('ean', e.target.value)} /></Field>
          </div>
          <h3 className="text-[12px] font-semibold uppercase tracking-wider text-ink-3">Unità di vendita</h3>
          <div className="grid grid-cols-3 gap-3">
            {num('pcs_tray', 'Pz per pianale con vassoio')}
            {num('pcs_no_tray', 'Pz per pianale senza vassoio')}
            {num('pcs_cc', 'Pz per carrello CC')}
          </div>
        </FormSection>
        <h3 className="text-[12px] font-semibold uppercase tracking-wider text-ink-3">Ciclo (serve a proporre il rinvaso)</h3>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Articolo di provenienza tipico"><Select value={f.prev_article ?? ''} onChange={(e) => set('prev_article', e.target.value)}><option value="">–</option>{sameVar.map((a) => <option key={a.code}>{a.code}</option>)}</Select></Field>
          <Field label="Articolo successivo tipico"><Select value={f.next_article ?? ''} onChange={(e) => set('next_article', e.target.value)}><option value="">–</option>{sameVar.map((a) => <option key={a.code}>{a.code}</option>)}</Select></Field>
          <Field label="Stato"><Select value={f.status} onChange={(e) => set('status', e.target.value)}><option value="attivo">Attivo</option><option value="fuori_produzione">Fuori produzione</option></Select></Field>
        </div>
        {isNew && <RequiredNote />}
        <ErrorBox>{error}</ErrorBox>
      </div>
    </Modal>
    {newVariety != null && (
      <VarietyForm quick prefill={newVariety} onClose={() => { setNewVariety(null); document.getElementById('article-variety')?.focus(); }}
        onSaved={(code) => { setNewVariety(null); varieties.reload(); set('variety_code', code); toast(`Varietà ${code} creata e scelta per l'articolo`); }} />
    )}
    </>
  );
}

export default function Articles() {
  const { can } = useAuth();
  const nav = useNavigate();
  const { data, loading, reload } = useFetch<any[]>('/articles');
  const [q, setQ] = useState('');
  const [fam, setFam] = useState('');
  const [showOff, setShowOff] = useState(false);
  const [edit, setEdit] = useState(false);
  const list = useMemo(() => (data ?? []).filter((a) => (showOff || a.status === 'attivo') && (!fam || a.family === fam) && (!q || `${a.code} ${a.description} ${a.botanical_name}`.toUpperCase().includes(q.toUpperCase()))), [data, q, fam, showOff]);
  const families = [...new Set((data ?? []).map((a) => a.family))].sort();
  return (
    <div className="mx-auto max-w-[1400px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
      <PageHeader
        icon={<Tag size={21} />}
        title="Articoli"
        sub="Quello che il cliente ordina: una varietà in un certo vaso. Non cambia quando la pianta cresce e non si cancella mai."
        help={<ul>
          <li>Come si legge il codice: <b>V14-FICBEN</b> = <b>V</b>aso (o <b>C</b> ciotola) da <b>14</b> cm + codice varietà. I decimali usano una V: <b>V05V5</b> = vaso ø5,5.</li>
          <li>Se la stessa pianta nello stesso vaso si vende in forme diverse si aggiunge la forma: <b>V14-FICBEN-AL</b> (alberello).</li>
          <li>Un articolo non si cancella: quando non lo producete più lo segnate <b>fuori produzione</b>.</li>
        </ul>}
        actions={can('articoli') && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setEdit(true)}>Nuovo articolo</Button>}
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Input className="w-72" placeholder="Cerca codice o nome" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cerca" />
        <Select className="w-60" value={fam} onChange={(e) => setFam(e.target.value)} aria-label="Famiglia"><option value="">Tutte le famiglie</option>{families.map((f) => <option key={f}>{f}</option>)}</Select>
        <label className="flex items-center gap-2 text-sm text-ink-2"><input type="checkbox" className="accent-[var(--color-leaf)]" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> Mostra fuori produzione</label>
      </div>
      <div className="overflow-x-auto rounded-[20px] bg-white shadow-[var(--shadow-card)]">
        {loading && !data ? <Loading /> : !list.length ? <Empty>Nessun articolo</Empty> : (
          <table className="w-full text-[13px]">
            <thead><tr><Th>Codice</Th><Th>Descrizione</Th><Th>Famiglia</Th><Th className="text-right">Altezza (cm)</Th><Th className="text-right">Pz per pianale con/senza vassoio</Th><Th className="text-right">Pz per carrello</Th><Th className="text-right">Lotti aperti</Th><Th className="text-right">Giacenza (pz)</Th><Th className="text-right">Disponibile (pz)</Th><Th>Stato</Th></tr></thead>
            <tbody>
              {list.map((a) => (
                <tr key={a.code} className="cursor-pointer hover:bg-paper" onClick={() => nav(`/articoli/${a.code}`)}>
                  <Td className="whitespace-nowrap font-mono font-semibold">{a.code}</Td>
                  <Td>{a.description}<div className="text-[11.5px] italic text-ink-3">{a.botanical_name}</div></Td>
                  <Td className="text-ink-2">{a.family}</Td>
                  <Td className="text-right num">{a.height_min != null ? `${a.height_min}/${a.height_max}` : '–'}</Td>
                  <Td className="text-right num">{n(a.pcs_tray)} / {n(a.pcs_no_tray)}</Td>
                  <Td className="text-right num">{n(a.pcs_cc)}</Td>
                  <Td className="text-right num">{a.open_lots}</Td>
                  <Td className="text-right num font-medium">{n(a.stock)}</Td>
                  <Td className="text-right num">{n(a.stock - a.reserved)}</Td>
                  <Td><Badge tone={a.status}>{a.status}</Badge></Td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {edit && <ArticleForm onClose={() => setEdit(false)} onSaved={(c) => { setEdit(false); reload(); nav(`/articoli/${c}`); }} />}
    </div>
  );
}

export function ArticleDetail() {
  const { code } = useParams();
  const { can } = useAuth();
  const toast = useToast();
  const { data: a, loading, error, reload } = useFetch<any>(`/articles/${code}`);
  const lots = useFetch<any[]>('/lots', { article: code, status: 'aperti' });
  const [edit, setEdit] = useState(false);
  if (loading && !a) return <div className="p-6"><Loading /></div>;
  if (error) return <div className="p-6"><ErrorBox>{error}</ErrorBox></div>;
  const savePhoto = async (k: 'photo_top' | 'photo_front' | 'photos', url: any) => {
    await api(`/articles/${a.code}`, { method: 'PUT', body: { ...a, [k]: url } });
    toast('Foto aggiornata');
    reload();
  };
  return (
    <div className="mx-auto max-w-[1300px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
      <PageHeader
        crumbs={<><Link to="/articoli" className="hover:underline">Articoli</Link> / {a.code}</>}
        title={<span className="flex items-center gap-3"><span className="font-mono">{a.code}</span><Badge tone={a.status}>{a.status}</Badge></span>}
        sub={<>{a.description} · <i>{a.botanical_name}</i> · {a.family}</>}
        actions={can('articoli') && <Button icon={<Pencil size={15} />} onClick={() => setEdit(true)}>Modifica</Button>}
      />
      {/* In testa alla scheda, sempre visibili (§3.2) */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="grid grid-cols-2 gap-3">
          <PhotoSlot url={a.photo_top} label="Vista dall'alto" editable={can('articoli')} onUpload={(u) => savePhoto('photo_top', u)} />
          <PhotoSlot url={a.photo_front} label="Vista frontale" editable={can('articoli')} onUpload={(u) => savePhoto('photo_front', u)} />
        </div>
        <div className="grid grid-cols-2 content-start gap-3">
          {[
            ['Altezza', a.height_min != null ? `${a.height_min}/${a.height_max} cm` : '–'],
            ['Pz per carrello CC', n(a.pcs_cc)],
            ['Pz per pianale con vassoio', n(a.pcs_tray)],
            ['Pz per pianale senza vassoio', n(a.pcs_no_tray)],
            ['Giacenza', `${n(a.stock)} pz`],
            ['Disponibile', `${n(a.stock - a.reserved)} pz`],
          ].map(([k, v]) => (
            <div key={k} className="rounded-[20px] bg-white shadow-[var(--shadow-card)] px-4 py-3">
              <div className="text-[12px] text-ink-3">{k}</div>
              <div className="num mt-0.5 text-xl font-semibold">{v}</div>
            </div>
          ))}
        </div>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card title="Anagrafica">
          <dl className="grid grid-cols-2 gap-3 text-[13px]">
            {[
              ['Contenitore', a.container === 'C' ? 'Ciotola' : 'Vaso'], ['Diametro', `ø${String(a.diameter).replace('.', ',')} cm`], ['Forma vaso', a.pot_shape ?? '–'], ['Volume', a.volume_l ? `${a.volume_l} L` : '–'],
              ['Forma pianta', a.plant_form ?? '–'], ['Piante per vaso', a.plants_per_pot ?? '–'], ['Peso medio', a.weight_g ? `${n(a.weight_g)} g` : '–'], ['EAN', a.ean ?? '–'],
              ['Proviene da', a.prev_article ? <Link to={`/articoli/${a.prev_article}`} className="font-mono text-leaf hover:underline">{a.prev_article}</Link> : '–'],
              ['Passa a', a.next_article ? <Link to={`/articoli/${a.next_article}`} className="font-mono text-leaf hover:underline">{a.next_article}</Link> : '–'],
              ['Inglese', a.descriptions?.en || '–'], ['Tedesco', a.descriptions?.de || '–'],
            ].map(([k, v]: any) => <div key={k}><dt className="text-[11.5px] uppercase tracking-wide text-ink-3">{k}</dt><dd>{v}</dd></div>)}
          </dl>
        </Card>
        <Card title={`Lotti aperti (${lots.data?.length ?? 0})`} pad={false} className="lg:col-span-2">
          {!lots.data?.length ? <Empty>Nessun lotto aperto</Empty> : (
            <table className="w-full text-[13px]">
              <thead><tr><Th>Lotto</Th><Th>Posizioni</Th><Th>Vaso</Th><Th className="text-right">Giacenza (pz)</Th><Th className="text-right">Disponibile (pz)</Th><Th>Stato</Th></tr></thead>
              <tbody>
                {lots.data.map((l) => (
                  <tr key={l.id}>
                    <Td><Link to={`/lotti/${l.id}`} className="hover:underline"><LotCode code={l.code} /></Link></Td>
                    <Td className="font-mono text-[12px]">{l.positions.map((p: any) => p.code.replace(/^IT-\d{3}-/, '')).join(', ')}</Td>
                    <Td className="text-[12px] text-ink-2">{l.pot_desc ?? '–'}</Td>
                    <Td className="text-right num">{n(l.stock)}</Td>
                    <Td className="text-right num">{n(l.available)}</Td>
                    <Td><Badge tone={l.status}>{l.status}</Badge></Td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
      <Card title="Altre foto" sub="Facoltative: dettagli, fioritura, confezione…" className="mt-4">
        <PhotoGallery photos={a.photos ?? []} editable={can('articoli')} onChange={(p) => savePhoto('photos', p)} empty="Nessuna altra foto" />
      </Card>
      {a.history?.length > 0 && (
        <Card title="Storico modifiche" pad={false} className="mt-4">
          <table className="w-full text-[13px]">
            <thead><tr><Th>Data</Th><Th>Campo</Th><Th>Prima</Th><Th>Dopo</Th><Th>Utente</Th></tr></thead>
            <tbody>{a.history.slice(0, 30).map((h: any) => <tr key={h.id}><Td>{dateTime(h.at)}</Td><Td>{h.field}</Td><Td className={cx('max-w-xs truncate')}>{h.before}</Td><Td className="max-w-xs truncate">{h.after}</Td><Td>{h.user_name}</Td></tr>)}</tbody>
          </table>
        </Card>
      )}
      {edit && <ArticleForm initial={a} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); toast('Articolo salvato'); }} />}
    </div>
  );
}
