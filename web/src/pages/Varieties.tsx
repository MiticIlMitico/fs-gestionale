import { useEffect, useState } from 'react';
import { Plus, Leaf, ImageOff } from 'lucide-react';
import { PhotoGallery } from '../components/Photos';
import { useAuth } from '../lib/auth';
import { invalidate } from '../lib/cache';
import { api } from '../lib/api';
import { useFetch, PageHeader, Field, Input, Select, Button, ErrorBox, useAction, useToast, Th, Td, Loading, Empty, Modal, Textarea, RequiredNote } from '../components/ui';

/**
 * Modulo varietà. Con `quick` è il mini-modulo aperto da «+ Nuova varietà…» in Nuovo articolo (ART-1):
 * solo i dati obbligatori, il resto si completa dopo dalla pagina Varietà.
 */
export function VarietyForm({ initial, onClose, onSaved, quick, prefill }: { initial?: any; onClose: () => void; onSaved: (code: string) => void; quick?: boolean; prefill?: string }) {
  const isNew = !initial;
  const [f, setF] = useState<any>(initial ?? { code: '', botanical_name: prefill ?? '', name_it: '', family: '', names: {}, usual_origin: '', environment: '', exposure: '', photos: [] });
  const [sug, setSug] = useState<any>(null);
  const { busy, error, run } = useAction();
  const families = useFetch<any[]>(isNew ? '/varieties' : null);
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  useEffect(() => {
    if (!isNew || f.botanical_name.trim().split(/\s+/).length < 2) return;
    const t = setTimeout(() => api('/varieties/suggest', { query: { botanical: f.botanical_name } }).then((s) => { setSug(s); if (!f._codeTouched) set('code', s.code); }), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.botanical_name]);
  const save = () => run(async () => {
    const r = isNew ? await api<{ code: string }>('/varieties', { body: f }) : await api<{ code: string }>(`/varieties/${initial.code}`, { method: 'PUT', body: f });
    invalidate('/articles');
    onSaved(r.code);
  });
  return (
    <Modal title={isNew ? 'Nuova varietà' : `Modifica ${initial.code}`} sub={quick ? 'Bastano questi quattro dati. Lingue, note colturali e foto le aggiungi dopo dalla pagina Varietà.' : undefined} onClose={onClose} width={quick ? 'max-w-lg' : 'max-w-2xl'}
      footer={<><Button variant="ghost" onClick={onClose}>Annulla</Button><Button variant="primary" loading={busy} onClick={save}>{quick ? 'Salva e usa nell\'articolo' : 'Salva varietà'}</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Nome botanico (genere e specie)" className="col-span-2" required><Input autoFocus value={f.botanical_name} onChange={(e) => set('botanical_name', e.target.value)} placeholder="es. Ficus benjamina" /></Field>
        <Field label="Codice varietà" required hint={sug?.taken ? `${sug.code} è già usato: scegline un altro (es. cambia l'ultima lettera)` : '3 lettere del genere + 3 della specie, proposto dal programma'} error={sug?.taken && f.code === sug.code ? `${sug.code} è già usato da un'altra varietà: cambia una lettera, ad esempio l'ultima` : null}>
          <Input disabled={!isNew} maxLength={6} className="font-mono uppercase" value={f.code} onChange={(e) => { set('code', e.target.value.toUpperCase()); set('_codeTouched', true); }} />
        </Field>
        <Field label="Famiglia / gruppo merceologico" required><Input list="variety-families" value={f.family} onChange={(e) => set('family', e.target.value)} /></Field>
        <datalist id="variety-families">{[...new Set((families.data ?? []).map((v) => v.family))].sort().map((x) => <option key={x} value={x} />)}</datalist>
        <Field label="Nome commerciale italiano" required className={quick ? 'col-span-2' : undefined}><Input value={f.name_it} onChange={(e) => set('name_it', e.target.value)} placeholder="es. Olivo" /></Field>
        {!quick && <>
          <Field label="Nome inglese"><Input value={f.names?.en ?? ''} onChange={(e) => set('names', { ...f.names, en: e.target.value })} /></Field>
          <Field label="Nome tedesco"><Input value={f.names?.de ?? ''} onChange={(e) => set('names', { ...f.names, de: e.target.value })} /></Field>
          <Field label="Nome francese"><Input value={f.names?.fr ?? ''} onChange={(e) => set('names', { ...f.names, fr: e.target.value })} /></Field>
          <Field label="Origine abituale"><Select value={f.usual_origin ?? ''} onChange={(e) => set('usual_origin', e.target.value)}><option value="">–</option><option value="talea">Talea propria</option><option value="acquisto">Acquisto</option><option value="entrambe">Entrambe</option></Select></Field>
          <Field label="Temperatura minima (°C)"><Input type="number" value={f.min_temp ?? ''} onChange={(e) => set('min_temp', e.target.value)} /></Field>
          <Field label="Esposizione"><Select value={f.exposure ?? ''} onChange={(e) => set('exposure', e.target.value)}><option value="">–</option><option value="sole">Sole</option><option value="mezz'ombra">Mezz'ombra</option><option value="ombra">Ombra</option></Select></Field>
          <Field label="Coltivazione"><Select value={f.environment ?? ''} onChange={(e) => set('environment', e.target.value)}><option value="">–</option><option value="serra">Serra</option><option value="esterno">Esterno</option></Select></Field>
          <Field label="Codice EPPO" hint={<>Codice europeo della specie, per il Quaderno di campagna. Si cerca su <a href="https://gd.eppo.int" target="_blank" rel="noreferrer" className="underline">gd.eppo.int</a></>}><Input maxLength={6} className="font-mono uppercase" value={f.eppo_code ?? ''} onChange={(e) => set('eppo_code', e.target.value.toUpperCase())} /></Field>
          <Field label="Note colturali" className="col-span-2"><Textarea value={f.notes ?? ''} onChange={(e) => set('notes', e.target.value)} placeholder="Es. teme i ristagni, potare a marzo…" /></Field>
          <div className="col-span-2">
            <div className="mb-1.5 text-[12.5px] font-semibold text-ink-2">Foto della varietà</div>
            <PhotoGallery photos={f.photos ?? []} editable onChange={(p) => set('photos', p)} size="sm" />
          </div>
        </>}
        <RequiredNote className="col-span-2" />
        <div className="col-span-2"><ErrorBox>{error}</ErrorBox></div>
      </div>
    </Modal>
  );
}

export default function Varieties() {
  const { can } = useAuth();
  const toast = useToast();
  const { data, loading, reload } = useFetch<any[]>('/varieties');
  const [edit, setEdit] = useState<any>(null);
  return (
    <div className="mx-auto max-w-[1300px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
      <PageHeader
        icon={<Leaf size={21} />}
        title="Varietà"
        sub="Le piante che coltivate. Ogni varietà ha tanti articoli quanti sono i vasi in cui la vendete."
        help={<ul>
          <li>Il <b>codice varietà</b> ha 6 lettere: 3 del genere e 3 della specie (Ficus benjamina → <b>FICBEN</b>). Il programma lo propone; se è già usato ne scegli un altro.</li>
          <li>Le cultivar non si gestiscono: il cliente ordina per codice articolo.</li>
          <li>Tocca una riga per modificarla o aggiungere foto.</li>
        </ul>}
        actions={can('articoli') && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setEdit({})}>Nuova varietà</Button>}
      />
      <div className="overflow-x-auto rounded-[20px] bg-white shadow-[var(--shadow-card)]">
        {loading && !data ? <Loading /> : !data?.length ? <Empty>Nessuna varietà</Empty> : (
          <table className="w-full text-[13px]">
            <thead><tr><Th className="w-14" /><Th>Codice</Th><Th>Nome botanico</Th><Th>Nome commerciale</Th><Th>Altre lingue</Th><Th>Famiglia</Th><Th>Origine</Th><Th>Note colturali</Th><Th className="text-right">Articoli</Th><Th className="text-right">Lotti aperti</Th></tr></thead>
            <tbody>
              {data.map((v) => (
                <tr key={v.code} className={can('articoli') ? 'cursor-pointer hover:bg-paper' : ''} onClick={() => can('articoli') && setEdit(v)}>
                  <Td>{v.photos?.[0] ? <img src={v.photos[0]} alt="" className="h-10 w-10 rounded-xl object-cover" /> : <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-paper text-ink-3"><ImageOff size={14} /></span>}</Td>
                  <Td className="font-mono font-semibold">{v.code}</Td>
                  <Td className="italic">{v.botanical_name}</Td>
                  <Td>{v.name_it}</Td>
                  <Td className="text-[12px] text-ink-2">{Object.entries(v.names).filter(([, x]) => x).map(([k, x]) => `${k.toUpperCase()}: ${x}`).join(' · ')}</Td>
                  <Td>{v.family}</Td>
                  <Td>{v.usual_origin ?? '–'}</Td>
                  <Td className="text-[12px] text-ink-2">{[v.min_temp != null && `min ${v.min_temp}°C`, v.exposure, v.environment].filter(Boolean).join(' · ')}</Td>
                  <Td className="text-right num">{v.articles}</Td>
                  <Td className="text-right num">{v.open_lots}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {edit && <VarietyForm initial={edit.code ? { ...edit, names: edit.names } : undefined} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); toast('Varietà salvata'); }} />}
    </div>
  );
}
