// Quaderno di campagna › Prodotti ammessi: elenco aperto del Ministero della Salute, da consultare e correggere.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, RefreshCw, Upload, Pencil, Plus, ExternalLink } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api } from '../lib/api';
import { n, date } from '../lib/format';
import { useFetch, Card, Field, Input, Select, Textarea, Button, ErrorBox, useAction, useToast, Th, Td, Loading, Empty, Modal, Badge, cx } from '../components/ui';
import { MaterialForm } from './Materials';

type State = 'ammesso' | 'scaduto' | 'revocato' | 'sospeso';
type Entry = {
  registration_no: string; name: string; holder: string | null; category: string | null; formulation: string | null; active_substances: string | null; content: string | null;
  parallel_import: number; status: string; expires_on: string | null; revoked_on: string | null; revoke_reason: string | null; notes: string | null;
  edited: string[]; state: State; material: { id: number; description: string } | null;
};
type Result = { date: string; page: string; counts: Record<State, number>; found: number; categories: string[]; rows: Entry[] };

const TONE: Record<State, string> = { ammesso: 'attivo', scaduto: 'bloccato', revocato: 'bloccato', sospeso: 'attiva' };
export const CatalogBadge = ({ state }: { state: State }) => <Badge tone={TONE[state]}>{state}</Badge>;
/** «FUNGICIDA» → «Fungicida»: l'elenco è tutto maiuscolo */
const soft = (v?: string | null) => (v ? v.charAt(0) + v.slice(1).toLowerCase().replace(/\bcas (?=\d)/g, 'CAS ') : '–');
/** Unità proposta per dosi e giacenza: i solidi a peso, i liquidi a litri. Se non si capisce, la sceglie l'utente. */
const unitFor = (formulation?: string | null) => (/POLVER|GRANUL|COMPRESS|PASTIGLI|ESCA|SOLID|CRISTALL/i.test(formulation ?? '') ? 'kg' : /LIQUID|CONCENTRAT|EMULS|SOSPENSION|SOLUZION|OLIO/i.test(formulation ?? '') ? 'L' : '');

function EditEntry({ e, onClose, onDone }: { e: Entry; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: e.name, active_substances: e.active_substances ?? '', status: e.status, expires_on: e.expires_on ?? '', revoked_on: e.revoked_on ?? '', notes: e.notes ?? '' });
  const { busy, error, run } = useAction();
  const statuses = [...new Set([e.status, 'Autorizzato', 'Revocato', 'Scaduto', 'Sospeso'])];
  return (
    <Modal title={`Correggi ${e.name}`} sub={`N. di registrazione ${e.registration_no}. Le tue correzioni restano anche quando aggiorni l'elenco.`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Annulla</Button><Button variant="primary" loading={busy} onClick={() => run(async () => { await api(`/phyto/catalog/${e.registration_no}`, { method: 'PUT', body: f }); onDone(); })}>Salva</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Nome" required className="col-span-2"><Input value={f.name} onChange={(x) => setF({ ...f, name: x.target.value })} /></Field>
        <Field label="Sostanze attive" className="col-span-2"><Input value={f.active_substances} onChange={(x) => setF({ ...f, active_substances: x.target.value })} /></Field>
        <Field label="Stato" className="col-span-2"><Select value={f.status} onChange={(x) => setF({ ...f, status: x.target.value })}>{statuses.map((s) => <option key={s} value={s}>{s}</option>)}</Select></Field>
        <Field label="Scadenza"><Input type="date" value={f.expires_on} onChange={(x) => setF({ ...f, expires_on: x.target.value })} /></Field>
        <Field label="Revocato dal"><Input type="date" value={f.revoked_on} onChange={(x) => setF({ ...f, revoked_on: x.target.value })} /></Field>
        <Field label="Note" className="col-span-2"><Textarea value={f.notes} onChange={(x) => setF({ ...f, notes: x.target.value })} placeholder="es. colture e dosi dall'etichetta, termine per finire le scorte" /></Field>
        <div className="col-span-2"><ErrorBox>{error}</ErrorBox></div>
      </div>
    </Modal>
  );
}

export function Catalog() {
  const { meta, refreshMeta } = useAuth();
  const toast = useToast();
  const [flt, setFlt] = useState({ q: '', state: 'ammesso', category: '' });
  const [q, setQ] = useState(flt);
  const [limit, setLimit] = useState(50);
  useEffect(() => { const t = setTimeout(() => { setQ(flt); setLimit(50); }, 250); return () => clearTimeout(t); }, [flt]);
  const { data, loading, error, reload } = useFetch<Result>('/phyto/catalog', { ...q, limit });
  const [edit, setEdit] = useState<Entry | null>(null);
  const [add, setAdd] = useState<Entry | null>(null);
  const upd = useAction();
  const file = useRef<HTMLInputElement>(null);
  const w = meta?.warehouses.find((x) => x.code === 'fitosanitari');
  const updated = (r: { total: number; added: number; date: string } | undefined) => {
    if (!r) return;
    reload();
    toast(`Elenco aggiornato al ${date(r.date)}: ${n(r.total)} prodotti${r.added ? `, ${n(r.added)} nuovi` : ''}`);
  };
  const upload = async (f?: File) => {
    if (!f) return;
    updated(await upd.run(async () => api('/phyto/catalog/import', { body: { name: f.name, text: await f.text() } })));
    if (file.current) file.current.value = '';
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl text-[13px] text-ink-2">
          <p>I prodotti fitosanitari autorizzati in <b>Italia</b>, con quelli scaduti e revocati. Colture, dosi e tempi di carenza non ci sono: si leggono sull'etichetta. Le sostanze attive sono scritte in inglese, ma puoi cercare anche rame, zolfo, olio minerale…</p>
          <p className="mt-1 text-[12px] text-ink-3">
            Fonte: <a href={data?.page} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline underline-offset-2">Ministero della Salute <ExternalLink size={11} /></a>, licenza IODL 2.0.{data?.date && <> Elenco del <b>{date(data.date)}</b>.</>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input ref={file} type="file" accept=".csv,text/csv" className="hidden" aria-label="File CSV del Ministero" onChange={(e) => upload(e.target.files?.[0])} />
          <Button icon={<Upload size={15} />} disabled={upd.busy} onClick={() => file.current?.click()} title="Se il sito non risponde: carica il CSV scaricato a mano dal Ministero">Carica un file</Button>
          <Button variant="primary" icon={<RefreshCw size={15} />} loading={upd.busy} onClick={async () => updated(await upd.run(() => api('/phyto/catalog/refresh', { method: 'POST' })))}>Aggiorna elenco</Button>
        </div>
      </div>
      <ErrorBox>{upd.error ?? error}</ErrorBox>
      <Card>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <Field label="Cerca" className="col-span-2 md:col-span-1">
            <div className="relative">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
              <Input value={flt.q} onChange={(e) => setFlt({ ...flt, q: e.target.value })} className="pl-9" placeholder="Nome, n. di registrazione, sostanza attiva o ditta" />
            </div>
          </Field>
          <Field label="Stato">
            <Select value={flt.state} onChange={(e) => setFlt({ ...flt, state: e.target.value })}>
              <option value="ammesso">Solo ammessi</option><option value="">Tutti</option><option value="scaduto">Scaduti</option><option value="revocato">Revocati</option><option value="sospeso">Sospesi</option>
            </Select>
          </Field>
          <Field label="Tipo"><Select value={flt.category} onChange={(e) => setFlt({ ...flt, category: e.target.value })}><option value="">Tutti</option>{(data?.categories ?? []).map((c) => <option key={c} value={c}>{soft(c)}</option>)}</Select></Field>
        </div>
      </Card>
      <Card pad={false} title="Prodotti" sub={data ? `${n(data.found)} ${data.found === 1 ? 'trovato' : 'trovati'}${flt.state === 'ammesso' && q.q && data.counts.revocato + data.counts.scaduto > 0 ? ` · altri ${n(data.counts.revocato + data.counts.scaduto)} scaduti o revocati` : ''}` : undefined}>
        {loading && !data ? <Loading /> : !data?.rows.length ? <Empty>{q.state === 'ammesso' && data && data.counts.revocato + data.counts.scaduto > 0 ? 'Nessun prodotto ammesso: prova con Stato «Tutti»' : 'Nessun prodotto trovato'}</Empty> : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead><tr><Th>Prodotto</Th><Th>N. reg.</Th><Th>Sostanze attive</Th><Th>Tipo</Th><Th>Stato</Th><Th>Scadenza</Th><Th /></tr></thead>
                <tbody>
                  {data.rows.map((e) => (
                    <tr key={e.registration_no} className="align-top">
                      <Td className="min-w-[180px]"><div className="font-medium">{e.name}</div><div className="text-[11.5px] text-ink-3">{e.holder ?? '–'}</div>{e.notes && <div className="mt-0.5 text-[11.5px] text-ink-2">{e.notes}</div>}</Td>
                      <Td className="num whitespace-nowrap">{e.registration_no}</Td>
                      <Td className="min-w-[170px]">{soft(e.active_substances)}{e.content && <div className="text-[11.5px] text-ink-3 num">{e.content.replace(/\./g, ',')}</div>}</Td>
                      <Td className="max-w-[120px]">{soft(e.category)}</Td>
                      <Td><CatalogBadge state={e.state} />{e.edited.length > 0 && <div className="mt-0.5 text-[11px] text-ink-3">corretto a mano</div>}</Td>
                      <Td className={cx('num whitespace-nowrap', e.state === 'scaduto' && 'text-rust')}>{date(e.expires_on)}{e.state === 'revocato' && e.revoked_on && <div className="text-[11px] text-rust">revocato il {date(e.revoked_on)}</div>}</Td>
                      <Td className="text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button size="sm" variant="ghost" icon={<Pencil size={13} />} onClick={() => setEdit(e)} aria-label={`Correggi ${e.name}`}>Correggi</Button>
                          {e.material
                            ? <Link to={`/quaderno-di-campagna/prodotti/${e.material.id}`} className="inline-flex h-8 items-center whitespace-nowrap px-2 text-[12.5px] font-semibold text-leaf hover:underline">In magazzino</Link>
                            : <Button size="sm" icon={<Plus size={13} />} onClick={() => setAdd(e)} aria-label={`Aggiungi ${e.name} al magazzino`}>Aggiungi</Button>}
                        </div>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.found > data.rows.length && data.rows.length < 500 && <div className="border-t border-line px-5 py-3 text-center"><Button size="sm" loading={loading} onClick={() => setLimit(limit + 100)}>Mostra altri ({n(data.found - data.rows.length)})</Button></div>}
            {data.found > data.rows.length && data.rows.length >= 500 && <p className="border-t border-line px-5 py-3 text-center text-[12.5px] text-ink-3">Sono troppi da mostrare tutti: restringi la ricerca.</p>}
          </>
        )}
      </Card>
      {edit && <EditEntry e={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); toast('Correzione salvata'); }} />}
      {add && w && <MaterialForm warehouse={w} prefill={{ description: add.name, active_ingredient: add.active_substances ?? '', registration_no: add.registration_no, unit: unitFor(add.formulation) }} onClose={() => setAdd(null)}
        onDone={() => { setAdd(null); reload(); refreshMeta(); toast('Aggiunto al magazzino: ora registra l\'acquisto per caricare la giacenza'); }} />}
    </div>
  );
}
