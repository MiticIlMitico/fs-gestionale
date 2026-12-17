// Clienti (docs/specifiche/specifiche-clienti.md): elenco con legende, scheda con storico, legende, documenti da collegare, unione
import { useEffect, useMemo, useState, ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Users2, Download, Tags, Link2, AlertTriangle, Merge, Plus, Pencil, Archive, ArrowLeft } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api, apiDownload } from '../lib/api';
import { n, date, dateTime } from '../lib/format';
import {
  useFetch, PageHeader, Card, Field, Input, Select, Textarea, Button, ErrorBox, InfoBox, useAction, useToast, Th, Td, Loading, Empty, Modal, Badge, Checkbox, Tabs, Stat, cx,
} from '../components/ui';
import { textOn, NOTE_MAX } from '../../../server/domain/parties';
import { COUNTRIES, countryName } from './Ddt';

const Page = ({ children }: { children: ReactNode }) => <div className="mx-auto max-w-[1240px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">{children}</div>;
const ROLE_LABEL: Record<string, string> = { customer: 'Cliente', supplier: 'Fornitore', carrier: 'Vettore', broker: 'Spedizioniere' };

/** Voce di una legenda: colore pieno con il testo leggibile sopra (nero o bianco secondo il contrasto) */
export function LegendPill({ item, size = 'md', className }: { item: { name: string; color: string; archived?: boolean } | null | undefined; size?: 'sm' | 'md'; className?: string }) {
  if (!item) return null;
  return (
    <span className={cx('inline-flex items-center whitespace-nowrap rounded-full font-semibold', size === 'sm' ? 'px-2 py-0.5 text-[11.5px]' : 'px-2.5 py-1 text-[12.5px]', item.archived && 'opacity-60', className)}
      style={{ background: item.color, color: textOn(item.color) }} title={item.archived ? `${item.name} (voce archiviata)` : item.name}>
      {item.name}
    </span>
  );
}

/** Nota del cliente da mostrare quando lo si sceglie in un documento (CL-R9) */
export function CustomerNoteAlert({ note, className }: { note?: string | null; className?: string }) {
  if (!note) return null;
  return (
    <div role="note" className={cx('flex items-start gap-2 rounded-[12px] border border-amber/40 bg-amber-soft px-3 py-2 text-[13px] text-ink', className)}>
      <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber" aria-hidden />
      <div><span className="font-semibold">Nota sul cliente: </span><span className="whitespace-pre-line">{note}</span></div>
    </div>
  );
}

const ACTIVITY = [['all', 'Qualsiasi'], ['3', 'Ultimi 3 mesi'], ['6', 'Ultimi 6 mesi'], ['12', 'Ultimi 12 mesi'], ['stale', 'Fermi da oltre 12 mesi']] as const;
const lastLabel = (l: any) => (l ? `${date(l.date)} · ${l.label}` : 'Nessuna');

// ====================================================================== Elenco (§3)

export default function Customers() {
  const { can } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [flt, setFlt] = useState({ q: '', role: 'customer', activity: 'all', archived: '', sort: 'last', items: [] as number[] });
  const [q, setQ] = useState(flt);
  useEffect(() => { const t = setTimeout(() => setQ(flt), 250); return () => clearTimeout(t); }, [flt]);
  const query = { ...q, items: q.items.join(',') };
  const list = useFetch<{ rows: any[]; unlinked: number }>('/customers', query);
  const lg = useFetch<{ legends: any[]; colors: string[] }>('/party-legends');
  const legends = (lg.data?.legends ?? []).filter((l) => !l.archived);
  const main = legends.find((l) => l.is_main);
  const [sel, setSel] = useState<number[]>([]);
  const [bulk, setBulk] = useState<{ legend_id: string; item_id: string } | null>(null);
  const [manage, setManage] = useState(false);
  const [create, setCreate] = useState<any>(null);
  const a = useAction();
  const editable = can('clienti_modifica') || can('vettori');
  const rows = list.data?.rows ?? [];
  const toggleItem = (id: number) => setFlt((f) => ({ ...f, items: f.items.includes(id) ? f.items.filter((x) => x !== id) : [...f.items, id] }));
  const dl = (ext: string) => apiDownload(`/customers/export.${ext}`, query, `clienti.${ext}`).catch((e) => toast(e.message, 'err'));
  const bulkLegend = legends.find((l) => String(l.id) === bulk?.legend_id);

  return (
    <Page>
      <PageHeader icon={<Users2 size={21} />} title="Clienti"
        sub="Chi compra, quanto e quando. Le legende colorate dicono a colpo d'occhio come va con ogni cliente."
        help={<ol>
          <li>Cerca per nome, partita IVA, città o telefono. Clicca un cliente per la scheda con lo storico.</li>
          <li>Le <b>legende</b> sono etichette colorate scelte da voi (es. Pagamenti: puntuale, in ritardo). Quella <b>principale</b> si vede anche quando scegliete il cliente in una vendita.</li>
          <li>Seleziona più righe per dare a tutti la stessa voce.</li>
          <li>«Da collegare» elenca le vendite vecchie scritte solo con il nome, quando il nome corrisponde a più schede.</li>
        </ol>}
        actions={<div className="flex flex-wrap gap-2">
          {can('clienti_legende') && <Button icon={<Tags size={16} />} onClick={() => setManage(true)}>Legende</Button>}
          <Button icon={<Download size={16} />} onClick={() => dl('xlsx')}>Excel</Button>
          <Button onClick={() => dl('csv')}>CSV</Button>
          {editable && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setCreate({ name: '', vat: '', city: '', province: '', phone: '', email: '', country: 'IT' })}>Nuovo cliente</Button>}
        </div>} />

      {!!list.data?.unlinked && editable && (
        <div className="mb-4"><InfoBox tone="amber"><Link to="/clienti/da-collegare" className="font-semibold underline">{n(list.data.unlinked)} documenti da collegare</Link>: vendite o prenotazioni con un nome che corrisponde a più schede o a nessuna.</InfoBox></div>
      )}

      {/* Barra delle legende: un clic filtra, più voci della stessa legenda valgono «o», legende diverse «e» */}
      {legends.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2" aria-label="Filtra per voce di legenda">
          {legends.map((l) => (
            <div key={l.id} className="flex flex-wrap items-center gap-1.5">
              <span className="text-[12.5px] font-semibold text-ink-2">{l.name}{l.is_main ? ' ★' : ''}</span>
              {l.items.filter((i: any) => !i.archived).map((i: any) => (
                <button key={i.id} type="button" aria-pressed={flt.items.includes(i.id)} onClick={() => toggleItem(i.id)}
                  className={cx('rounded-full outline-offset-2 transition', flt.items.length && !flt.items.includes(i.id) && 'opacity-40', flt.items.includes(i.id) && 'ring-2 ring-ink ring-offset-1')}>
                  <LegendPill item={i} size="sm" />
                </button>
              ))}
            </div>
          ))}
          {flt.items.length > 0 && <button className="text-[12.5px] font-semibold text-sky underline" onClick={() => setFlt({ ...flt, items: [] })}>Togli i filtri colore</button>}
        </div>
      )}

      <Card pad={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-line p-4 sm:px-6">
          <Field label="Cerca" className="min-w-[220px] flex-1"><Input value={flt.q} onChange={(e) => setFlt({ ...flt, q: e.target.value })} placeholder="Nome, P. IVA, città, telefono" /></Field>
          <Field label="Ruolo"><Select value={flt.role} onChange={(e) => setFlt({ ...flt, role: e.target.value })}><option value="customer">Clienti</option><option value="all">Tutti i soggetti</option>{Object.entries(ROLE_LABEL).filter(([k]) => k !== 'customer').map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label="Ultima attività"><Select value={flt.activity} onChange={(e) => setFlt({ ...flt, activity: e.target.value })}>{ACTIVITY.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label="Ordine"><Select value={flt.sort} onChange={(e) => setFlt({ ...flt, sort: e.target.value })}><option value="last">Più recenti</option><option value="name">Nome</option></Select></Field>
          <div className="pb-2"><Checkbox checked={flt.archived === '1'} onChange={(v) => setFlt({ ...flt, archived: v ? '1' : '' })} label="Anche archiviati" /></div>
        </div>
        {sel.length > 0 && editable && (
          <div className="flex flex-wrap items-center gap-3 border-b border-line bg-sky-soft/50 px-4 py-2.5 sm:px-6">
            <span className="text-[13px] font-semibold">{sel.length} selezionati</span>
            <Button size="sm" variant="primary" onClick={() => setBulk({ legend_id: String(main?.id ?? legends[0]?.id ?? ''), item_id: '' })} disabled={!legends.length}>Assegna una voce</Button>
            <Button size="sm" variant="ghost" onClick={() => setSel([])}>Deseleziona</Button>
          </div>
        )}
        {!list.data ? <Loading /> : !rows.length ? <Empty>Nessun cliente con questi filtri.</Empty> : (
          <div className="overflow-x-auto"><table className="w-full text-[13.5px]">
            <thead><tr>
              {editable && <Th className="w-8"><input type="checkbox" aria-label="Seleziona tutti" checked={sel.length === rows.length} onChange={(e) => setSel(e.target.checked ? rows.map((r) => r.id) : [])} /></Th>}
              <Th>Cliente</Th><Th>{main?.name ?? 'Legenda principale'}</Th><Th>Ultima interazione</Th><Th className="text-right">Pezzi 12 mesi</Th><Th>Contatti</Th>
            </tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} className={cx('cursor-pointer hover:bg-paper', r.archived && 'text-ink-3')} onClick={() => nav(`/clienti/${r.id}`)}>
                {editable && <Td><input type="checkbox" aria-label={`Seleziona ${r.name}`} checked={sel.includes(r.id)} onClick={(e) => e.stopPropagation()} onChange={(e) => setSel(e.target.checked ? [...sel, r.id] : sel.filter((x) => x !== r.id))} /></Td>}
                <Td>
                  <Link to={`/clienti/${r.id}`} className="font-semibold hover:underline" onClick={(e) => e.stopPropagation()}>{r.name}</Link>
                  {r.note_alert && <AlertTriangle size={13} className="ml-1.5 inline text-amber" aria-label="Ha una nota da mostrare" />}
                  <div className="text-[12px] text-ink-3">{[r.city && `${r.city}${r.province ? ` (${r.province})` : ''}`, r.country !== 'IT' && countryName(r.country), r.vat].filter(Boolean).join(' · ')}</div>
                  {r.roles.filter((x: string) => x !== 'customer').length > 0 && <div className="mt-1 flex gap-1">{r.roles.filter((x: string) => x !== 'customer').map((x: string) => <Badge key={x}>{ROLE_LABEL[x]}</Badge>)}</div>}
                </Td>
                <Td><LegendPill item={r.main_item} size="sm" />{!r.main_item && <span className="text-ink-3">–</span>}</Td>
                <Td className="max-w-[320px] text-[12.5px] text-ink-2">{lastLabel(r.last)}</Td>
                <Td className="num text-right">{n(r.pieces_12m)}</Td>
                <Td className="text-[12.5px] text-ink-2">{[r.phone, r.email].filter(Boolean).join(' · ') || '–'}</Td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>

      {bulk && (
        <Modal title={`Voce per ${sel.length} clienti`} sub="Chi ha già una voce di questa legenda la cambia: resta nella storia di ogni cliente." onClose={() => setBulk(null)}
          footer={<><Button onClick={() => setBulk(null)}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => a.run(async () => {
            const r = await api('/parties/legend-bulk', { body: { party_ids: sel, legend_id: Number(bulk.legend_id), item_id: bulk.item_id ? Number(bulk.item_id) : null } });
            toast(`Aggiornati ${r.n} clienti`); setBulk(null); setSel([]); list.reload();
          })}>Assegna</Button></>}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Legenda"><Select value={bulk.legend_id} onChange={(e) => setBulk({ legend_id: e.target.value, item_id: '' })}>{legends.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
            <Field label="Voce"><Select value={bulk.item_id} onChange={(e) => setBulk({ ...bulk, item_id: e.target.value })}><option value="">Nessuna (togli la voce)</option>{bulkLegend?.items.filter((i: any) => !i.archived).map((i: any) => <option key={i.id} value={i.id}>{i.name}</option>)}</Select></Field>
          </div>
          <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
        </Modal>
      )}
      {manage && <LegendManager onClose={() => { setManage(false); lg.reload(); list.reload(); }} />}
      {create && <PartyForm value={create} onClose={() => setCreate(null)} onSaved={(id) => { setCreate(null); nav(`/clienti/${id}`); }} />}
    </Page>
  );
}

// ====================================================================== Dati anagrafici (CL-R1, CL-R2)

function PartyForm({ value, onClose, onSaved }: { value: any; onClose: () => void; onSaved: (id: number) => void }) {
  const [f, setF] = useState<any>({ roles: ['customer'], ...value });
  const [vatWarn, setVatWarn] = useState<string | null>(null);
  const a = useAction();
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  const save = (confirm_vat = false) => a.run(async () => {
    try {
      const r = await api(f.id ? `/parties/${f.id}` : '/parties', { method: f.id ? 'PUT' : 'POST', body: { ...f, confirm_vat } });
      onSaved(r.id);
    } catch (e: any) {
      if (e.status === 409 && /partita IVA/i.test(e.message) && !confirm_vat) { setVatWarn(e.message); return; }
      throw e;
    }
  });
  const txt = (k: string, label: string, extra: any = {}) => <Field label={label} className={extra.className} hint={extra.hint}><Input value={f[k] ?? ''} type={extra.type} inputMode={extra.inputMode} onChange={(e) => set(k, e.target.value)} /></Field>;
  return (
    <Modal width="max-w-2xl" title={f.id ? `Dati di ${value.name}` : 'Nuovo cliente'} sub="Se la partita IVA o il nome ci sono già, il programma lo dice e non crea un doppione." onClose={onClose}
      footer={<><Button onClick={onClose}>Annulla</Button><Button variant="primary" loading={a.busy} onClick={() => save(false)}>Salva</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {txt('name', 'Ragione sociale o nome', { className: 'sm:col-span-2' })}
        {txt('vat', 'Partita IVA', { hint: 'Con il prefisso del paese per l\'estero (NL…)' })}
        {txt('tax_code', 'Codice fiscale')}
        {txt('address', 'Indirizzo', { className: 'sm:col-span-2' })}
        {txt('zip', 'CAP', { inputMode: 'numeric' })}
        {txt('city', 'Comune')}
        {txt('province', 'Provincia')}
        <Field label="Paese"><Select value={f.country ?? 'IT'} onChange={(e) => set('country', e.target.value)}>{COUNTRIES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        {txt('contact_person', 'Referente')}
        {txt('phone', 'Telefono', { type: 'tel' })}
        {txt('mobile', 'Cellulare', { type: 'tel' })}
        {txt('email', 'Email', { type: 'email' })}
        {txt('pec', 'PEC', { type: 'email' })}
        {txt('sdi_code', 'Codice destinatario SDI')}
        <div className="flex flex-wrap gap-4 sm:col-span-2">{Object.entries(ROLE_LABEL).map(([k, v]) => <Checkbox key={k} checked={(f.roles ?? []).includes(k)} onChange={(x) => set('roles', x ? [...(f.roles ?? []), k] : (f.roles ?? []).filter((r: string) => r !== k))} label={v} />)}</div>
        {f.id && <div className="sm:col-span-2"><Checkbox checked={!!f.remove_roles} onChange={(x) => set('remove_roles', x)} label="Togli i ruoli non selezionati" /></div>}
      </div>
      {vatWarn && <div className="mt-3"><InfoBox tone="amber">{vatWarn} <Button size="sm" className="ml-2" onClick={() => save(true)}>Salva lo stesso</Button></InfoBox></div>}
      <div className="mt-3"><ErrorBox>{a.error}</ErrorBox></div>
    </Modal>
  );
}

// ====================================================================== Legende (§6, CL-R6–R8)

function LegendManager({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const lg = useFetch<{ legends: any[]; colors: string[] }>('/party-legends');
  const [newLegend, setNewLegend] = useState('');
  const [item, setItem] = useState<any>(null);
  const a = useAction();
  const colors = lg.data?.colors ?? [];
  const legends = lg.data?.legends ?? [];
  const call = (fn: () => Promise<any>, msg?: string) => a.run(async () => { const r = await fn(); if (r?.warnings?.length) toast(r.warnings.join(' '), 'err'); else if (msg) toast(msg); lg.reload(); });
  return (
    <Modal width="max-w-3xl" title="Legende dei clienti" sub="Una legenda è un gruppo di voci colorate. La principale (★) si vede nei menu di scelta del cliente." onClose={onClose}
      footer={<Button onClick={onClose}>Chiudi</Button>}>
      {!lg.data ? <Loading /> : (
        <div className="space-y-4">
          {!legends.length && (
            <InfoBox>Nessuna legenda. Comincia da quella sui pagamenti (Puntuale, In ritardo, Da verificare) e cambiala come vuoi.
              <Button size="sm" className="ml-2" onClick={() => call(() => api('/party-legends/default', { body: {} }), 'Legenda creata')}>Crea «Pagamenti»</Button></InfoBox>
          )}
          {legends.map((l) => (
            <div key={l.id} className={cx('rounded-[16px] border border-line p-4', l.archived && 'opacity-60')}>
              <div className="flex flex-wrap items-center gap-2">
                <div className="text-[15px] font-bold">{l.name}</div>
                {l.is_main ? <Badge tone="leaf">Principale</Badge> : !l.archived && <Button size="sm" variant="ghost" onClick={() => call(() => api(`/party-legends/${l.id}`, { method: 'PUT', body: { is_main: true } }), `«${l.name}» è la principale`)}>Rendi principale</Button>}
                <div className="flex-1" />
                <Button size="sm" variant="ghost" onClick={() => call(() => api(`/party-legends/${l.id}`, { method: 'PUT', body: { archived: !l.archived } }))}>{l.archived ? 'Riattiva' : 'Archivia'}</Button>
                {l.items.every((i: any) => !i.used) && <Button size="sm" variant="ghost" onClick={() => call(() => api(`/party-legends/${l.id}`, { method: 'DELETE' }), 'Legenda eliminata')}>Elimina</Button>}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {l.items.map((i: any) => (
                  <button key={i.id} type="button" onClick={() => setItem({ ...i })} className="rounded-full" title="Modifica">
                    <LegendPill item={i} /><span className="sr-only">Modifica {i.name}</span>
                  </button>
                ))}
                <Button size="sm" icon={<Plus size={14} />} onClick={() => setItem({ legend_id: l.id, name: '', color: colors.find((c) => !l.items.some((i: any) => i.color === c)) ?? colors[0] })}>Voce</Button>
              </div>
            </div>
          ))}
          <div className="flex items-end gap-2">
            <Field label="Nuova legenda" className="flex-1"><Input value={newLegend} onChange={(e) => setNewLegend(e.target.value)} placeholder="Es. Settore, Affidabilità, Zona" /></Field>
            <Button disabled={!newLegend.trim()} onClick={() => call(() => api('/party-legends', { body: { name: newLegend } }).then((r) => (setNewLegend(''), r)), 'Legenda creata')}>Aggiungi</Button>
          </div>
          <ErrorBox>{a.error}</ErrorBox>
        </div>
      )}
      {item && (
        <Modal title={item.id ? `Voce «${item.name}»` : 'Nuova voce'} sub="Una voce già usata non si elimina: si archivia, e chi la ha la conserva." onClose={() => setItem(null)}
          footer={<>
            {item.id && !item.used && <Button variant="ghost" onClick={() => call(() => api(`/party-legend-items/${item.id}`, { method: 'DELETE' }).then(() => setItem(null)), 'Voce eliminata')}>Elimina</Button>}
            {item.id && <Button variant="ghost" onClick={() => call(() => api(`/party-legend-items/${item.id}`, { method: 'PUT', body: { archived: !item.archived } }).then(() => setItem(null)))}>{item.archived ? 'Riattiva' : 'Archivia'}</Button>}
            <Button onClick={() => setItem(null)}>Annulla</Button>
            <Button variant="primary" onClick={() => call(() => api(item.id ? `/party-legend-items/${item.id}` : '/party-legend-items', { method: item.id ? 'PUT' : 'POST', body: item }).then((r) => (setItem(null), r)), 'Salvato')}>Salva</Button>
          </>}>
          <div className="space-y-4">
            <Field label="Nome"><Input value={item.name} onChange={(e) => setItem({ ...item, name: e.target.value })} /></Field>
            <fieldset>
              <legend className="mb-2 text-[13px] font-semibold">Colore</legend>
              <div className="flex flex-wrap gap-2">{colors.map((c) => (
                <button key={c} type="button" aria-label={`Colore ${c}`} aria-pressed={item.color === c} onClick={() => setItem({ ...item, color: c })}
                  className={cx('h-9 w-9 rounded-full border border-black/10', item.color === c && 'ring-2 ring-ink ring-offset-2')} style={{ background: c }} />
              ))}
                <label className="flex items-center gap-2 text-[12.5px] text-ink-2">Altro <input type="color" value={item.color} onChange={(e) => setItem({ ...item, color: e.target.value })} className="h-9 w-12 cursor-pointer rounded" /></label>
              </div>
            </fieldset>
            <div>Anteprima: <LegendPill item={{ name: item.name || 'Voce', color: item.color }} /></div>
          </div>
        </Modal>
      )}
    </Modal>
  );
}

// ====================================================================== Scheda (§4)

const HISTORY_TYPES: [string, string][] = [['vendita', 'Vendite'], ['annullata', 'Annullate'], ['fattura_collegata', 'Fatture'], ['prenotazione', 'Prenotazioni'], ['ddt', 'DDT'], ['spedizione', 'Spedizioni'], ['fattura_ricevuta', 'Fatture ricevute'], ['nota', 'Note'], ['legenda', 'Legende']];

export function CustomerDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const card = useFetch<any>(`/parties/${id}/card`);
  const [tab, setTab] = useState<'storico' | 'vendite' | 'prenotazioni' | 'ddt' | 'spese' | 'modifiche'>('storico');
  const [types, setTypes] = useState<string[]>([]);
  const [limit, setLimit] = useState(50);
  const hist = useFetch<{ total: number; rows: any[] }>(`/parties/${id}/history`, { types: types.join(','), limit });
  const [edit, setEdit] = useState(false);
  const [note, setNote] = useState<{ note: string; note_alert: boolean } | null>(null);
  const [merge, setMerge] = useState(false);
  const a = useAction();
  useEffect(() => { if (card.data?.redirect) nav(`/clienti/${card.data.redirect}`, { replace: true }); }, [card.data, nav]);
  if (card.error) return <Page><ErrorBox>{card.error}</ErrorBox></Page>;
  if (!card.data || card.data.redirect) return <Loading />;
  const { party: p, values, legends, summary: s, can_edit } = card.data;
  const valueOf = (lid: number) => values.find((v: any) => v.legend_id === lid);
  const setValue = (legend_id: number, item_id: string) => a.run(async () => { await api(`/parties/${p.id}/legend`, { method: 'PUT', body: { legend_id, item_id: item_id || null } }); card.reload(); hist.reload(); });
  const tabs = [
    { id: 'storico' as const, label: 'Storico', count: hist.data?.total },
    { id: 'vendite' as const, label: 'Vendite', count: card.data.sales.length },
    { id: 'prenotazioni' as const, label: 'Prenotazioni', count: card.data.reservations.length },
    ...(card.data.ddts ? [{ id: 'ddt' as const, label: 'DDT e spedizioni', count: card.data.ddts.length + card.data.shipments.length }] : []),
    ...(card.data.expenses ? [{ id: 'spese' as const, label: 'Fatture ricevute', count: card.data.expenses.length }] : []),
    { id: 'modifiche' as const, label: 'Modifiche' },
  ];
  return (
    <Page>
      <PageHeader icon={<Users2 size={21} />} crumbs={<Link to="/clienti" className="inline-flex items-center gap-1 hover:underline"><ArrowLeft size={13} /> Clienti</Link>}
        title={<span className="flex flex-wrap items-center gap-2">{p.name}{p.archived ? <Badge>Archiviato</Badge> : null}</span>}
        sub={[p.vat && `P. IVA ${p.vat}`, [p.address, p.zip, p.city, p.province && `(${p.province})`].filter(Boolean).join(' '), p.country !== 'IT' && countryName(p.country)].filter(Boolean).join(' · ') || 'Dati anagrafici da completare'}
        actions={<div className="flex flex-wrap gap-2">
          {can_edit && <Button icon={<Pencil size={15} />} onClick={() => setEdit(true)}>Dati</Button>}
          {can_edit && <Button icon={<Archive size={15} />} onClick={() => a.run(async () => { await api(`/parties/${p.id}/archive`, { body: { archived: !p.archived } }); toast(p.archived ? 'Riattivato' : 'Archiviato'); card.reload(); })}>{p.archived ? 'Riattiva' : 'Archivia'}</Button>}
          {user?.is_admin && <Button icon={<Merge size={15} />} onClick={() => setMerge(true)}>Unisci</Button>}
        </div>} />

      {/* Voci delle legende: una per legenda, si cambiano dal menu (CL-R6) */}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        {legends.map((l: any) => {
          const v = valueOf(l.id);
          return (
            <label key={l.id} className="flex items-center gap-2 rounded-full bg-white py-1 pl-3 pr-1 shadow-[var(--shadow-card)]">
              <span className="text-[12.5px] font-semibold text-ink-2">{l.name}{l.is_main ? ' ★' : ''}</span>
              {can_edit ? (
                <span className="relative">
                  <LegendPill item={v} />
                  {!v && <span className="rounded-full bg-paper px-2.5 py-1 text-[12.5px] text-ink-3">Nessuna</span>}
                  <select aria-label={`${l.name}: voce`} value={v?.item_id ?? ''} onChange={(e) => setValue(l.id, e.target.value)} className="absolute inset-0 cursor-pointer opacity-0">
                    <option value="">Nessuna</option>
                    {l.items.filter((i: any) => !i.archived || i.id === v?.item_id).map((i: any) => <option key={i.id} value={i.id}>{i.name}</option>)}
                  </select>
                </span>
              ) : v ? <LegendPill item={v} /> : <span className="px-2 text-[12.5px] text-ink-3">Nessuna</span>}
            </label>
          );
        })}
      </div>
      <ErrorBox>{a.error}</ErrorBox>

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label={`Pezzi ${s.year}`} value={n(s.pieces_year)} />
            <Stat label={`Pezzi ${s.year - 1}`} value={n(s.pieces_prev_year)} />
            <Stat label="Documenti 12 mesi" value={n(s.docs_12m)} />
            <Stat label="Ultima vendita" value={s.last_sale ? date(s.last_sale.date) : '–'} sub={s.last_sale ? `${s.last_sale.doc_type} ${s.last_sale.number}` : undefined} />
          </div>
          <Card pad={false}>
            <div className="border-b border-line px-4 pt-3 sm:px-6"><Tabs value={tab} onChange={setTab} tabs={tabs} /></div>
            <div className="p-4 sm:px-6">
              {tab === 'storico' && (
                <>
                  <div className="mb-3 flex flex-wrap gap-1.5">{HISTORY_TYPES.map(([k, v]) => (
                    <button key={k} type="button" aria-pressed={types.includes(k)} onClick={() => setTypes(types.includes(k) ? types.filter((x) => x !== k) : [...types, k])}
                      className={cx('rounded-full border px-2.5 py-1 text-[12px] font-semibold', types.includes(k) ? 'border-ink bg-ink text-white' : 'border-line text-ink-2 hover:bg-paper')}>{v}</button>
                  ))}</div>
                  {!hist.data ? <Loading /> : !hist.data.rows.length ? <Empty>Niente da mostrare.</Empty> : (
                    <ol className="relative space-y-3 border-l border-line pl-4">
                      {hist.data.rows.map((e, i) => (
                        <li key={i} className="relative">
                          <span className={cx('absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full', e.type === 'annullata' ? 'bg-rust' : e.type === 'legenda' || e.type === 'nota' ? 'bg-ink-3' : 'bg-leaf')} aria-hidden />
                          <div className="text-[12px] text-ink-3">{date(e.date)}</div>
                          <div className="text-[13.5px]">{e.link ? <Link to={e.link} className="hover:underline">{e.text}</Link> : e.text}</div>
                        </li>
                      ))}
                    </ol>
                  )}
                  {hist.data && hist.data.total > hist.data.rows.length && <Button className="mt-3" size="sm" onClick={() => setLimit(limit + 50)}>Mostra altri</Button>}
                </>
              )}
              {tab === 'vendite' && (!card.data.sales.length ? <Empty>Nessuna vendita collegata.</Empty> : (
                <div className="overflow-x-auto"><table className="w-full text-[13.5px]"><thead><tr><Th>Documento</Th><Th>Data</Th><Th className="text-right">Pezzi</Th><Th>Fattura</Th><Th>Stato</Th></tr></thead>
                  <tbody>{card.data.sales.map((d: any) => <tr key={d.id} className={cx(d.status === 'annullato' && 'text-ink-3 line-through')}><Td className="font-semibold">{d.doc_type} {d.number}</Td><Td>{date(d.date)}</Td><Td className="num text-right">{n(d.pieces)}</Td><Td>{d.invoice_ref ? `${d.invoice_ref} del ${date(d.invoice_date)}` : '–'}</Td><Td>{d.status}</Td></tr>)}</tbody></table></div>
              ))}
              {tab === 'prenotazioni' && (!card.data.reservations.length ? <Empty>Nessuna prenotazione.</Empty> : (
                <div className="overflow-x-auto"><table className="w-full text-[13.5px]"><thead><tr><Th>Lotto</Th><Th>Articolo</Th><Th className="text-right">Pezzi</Th><Th>Consegna</Th><Th>Stato</Th></tr></thead>
                  <tbody>{card.data.reservations.map((r: any) => <tr key={r.id}><Td><Link className="font-semibold hover:underline" to={`/lotti/${r.lot_id}`}>{r.lot_code}</Link></Td><Td>{r.article_code}</Td><Td className="num text-right">{n(r.qty)}</Td><Td>{date(r.delivery_date)}</Td><Td>{r.status}</Td></tr>)}</tbody></table></div>
              ))}
              {tab === 'ddt' && (
                <div className="space-y-4">
                  {!card.data.ddts.length ? <Empty>Nessun DDT.</Empty> : (
                    <div className="overflow-x-auto"><table className="w-full text-[13.5px]"><thead><tr><Th>DDT</Th><Th>Data</Th><Th>Causale</Th><Th>Colli</Th><Th>Stato</Th></tr></thead>
                      <tbody>{card.data.ddts.map((d: any) => <tr key={d.id}><Td><Link className="font-semibold hover:underline" to={`/ddt/${d.id}`}>{d.number}</Link> <span className="text-[12px] text-ink-3">{d.direction}</span></Td><Td>{date(d.date)}</Td><Td>{d.causale}</Td><Td>{d.packages ?? '–'}</Td><Td>{d.status}</Td></tr>)}</tbody></table></div>
                  )}
                  {card.data.shipments.length > 0 && <div className="flex flex-wrap gap-2">{card.data.shipments.map((x: any) => <Link key={x.id} to={`/spedizioni/${x.id}`}><Badge>{x.code} · {x.country} · {x.status.replace('_', ' ')}</Badge></Link>)}</div>}
                </div>
              )}
              {tab === 'spese' && (!card.data.expenses.length ? <Empty>Nessuna fattura ricevuta.</Empty> : (
                <div className="overflow-x-auto"><table className="w-full text-[13.5px]"><thead><tr><Th>Documento</Th><Th>Data</Th><Th className="text-right">Totale</Th><Th>Contabilità</Th></tr></thead>
                  <tbody>{card.data.expenses.map((d: any) => <tr key={d.id}><Td className="font-semibold">{d.doc_type} {d.number}</Td><Td>{date(d.date)}</Td><Td className="num text-right">{Number(d.total).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' })}</Td><Td>{d.accounting_status === 'registrata' ? 'Registrata' : 'Da registrare'}</Td></tr>)}</tbody></table></div>
              ))}
              {tab === 'modifiche' && (!card.data.changes.length ? <Empty>Nessuna modifica registrata.</Empty> : (
                <ul className="space-y-2 text-[13px]">{card.data.changes.map((c: any) => (
                  <li key={c.id}><span className="text-ink-3">{dateTime(c.at)} · {c.user_name ?? 'sistema'}:</span> <b>{c.label}</b> {c.before_text ? <>da «{String(c.before_text).slice(0, 80)}» </> : ''}a «{c.after_text == null ? '—' : String(c.after_text).slice(0, 80)}»{c.note ? <span className="text-ink-3"> ({c.note})</span> : null}</li>
                ))}</ul>
              ))}
            </div>
          </Card>
        </div>

        <div className="space-y-4">
          <Card title="Nota" sub="Quello che serve sapere su questo cliente."
            actions={can_edit && !note && <Button size="sm" variant="ghost" onClick={() => setNote({ note: p.note ?? '', note_alert: !!p.note_alert })}>{p.note ? 'Modifica' : 'Scrivi'}</Button>}>
            {note ? (
              <div className="space-y-3">
                <Textarea rows={6} value={note.note} maxLength={NOTE_MAX} onChange={(e) => setNote({ ...note, note: e.target.value })} aria-describedby="note-help" />
                <div id="note-help" className="text-[12px] text-ink-3">{note.note.length}/{NOTE_MAX} caratteri. Ogni modifica resta nella storia del cliente.</div>
                <Checkbox checked={note.note_alert} onChange={(v) => setNote({ ...note, note_alert: v })} label="Mostrala quando scelgo il cliente in vendite, DDT, prenotazioni e spedizioni" />
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => setNote(null)}>Annulla</Button>
                  <Button size="sm" variant="primary" loading={a.busy} onClick={() => a.run(async () => { await api(`/parties/${p.id}/note`, { method: 'PUT', body: note }); setNote(null); toast('Nota salvata'); card.reload(); hist.reload(); })}>Salva</Button>
                </div>
              </div>
            ) : p.note ? (
              <>
                <p className="whitespace-pre-line text-[13.5px]">{p.note}</p>
                {p.note_alert ? <div className="mt-2 text-[12px] font-semibold text-amber">Si mostra nella scelta del cliente</div> : null}
              </>
            ) : <p className="text-[13px] text-ink-3">Nessuna nota.</p>}
          </Card>
          <Card title="Contatti">
            <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5 text-[13px]">
              {[['Referente', p.contact_person], ['Telefono', p.phone], ['Cellulare', p.mobile], ['Email', p.email], ['PEC', p.pec], ['Codice SDI', p.sdi_code], ['Cod. fiscale', p.tax_code]].map(([k, v]) => (
                <div key={k} className="contents"><dt className="text-ink-3">{k}</dt><dd className="break-words">{k === 'Email' && v ? <a className="text-sky hover:underline" href={`mailto:${v}`}>{v}</a> : (k === 'Telefono' || k === 'Cellulare') && v ? <a className="hover:underline" href={`tel:${v}`}>{v}</a> : v || '–'}</dd></div>
              ))}
            </dl>
          </Card>
          {s.top.length > 0 && (
            <Card title="Più comprati" sub="Ultimi 12 mesi">
              <ul className="space-y-1.5 text-[13px]">{s.top.map((t: any) => <li key={t.article_code} className="flex justify-between gap-3"><Link to={`/articoli/${t.article_code}`} className="font-semibold hover:underline">{t.article_code}</Link><span className="num">{n(t.qty)} pz</span></li>)}</ul>
            </Card>
          )}
        </div>
      </div>

      {edit && <PartyForm value={{ ...p, roles: Object.entries({ customer: p.is_customer, supplier: p.is_supplier, carrier: p.is_carrier, broker: p.is_broker }).filter(([, v]) => v).map(([k]) => k) }} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); toast('Salvato'); card.reload(); }} />}
      {merge && <MergeModal from={p} onClose={() => setMerge(false)} onDone={(into) => { setMerge(false); toast('Schede unite'); nav(`/clienti/${into}`); }} />}
    </Page>
  );
}

// ====================================================================== Unione (§8, solo amministratore)

function MergeModal({ from, onClose, onDone }: { from: any; onClose: () => void; onDone: (into: number) => void }) {
  const [into, setInto] = useState('');
  const [q, setQ] = useState('');
  const cands = useFetch<{ rows: any[] }>('/customers', { q, role: 'all' });
  const preview = useFetch<any>(into ? `/parties/${from.id}/merge` : null, { into });
  const [keep, setKeep] = useState<Record<string, number>>({});
  const a = useAction();
  return (
    <Modal width="max-w-2xl" title={`Unisci «${from.name}» a un'altra scheda`} sub="I documenti passano all'altra scheda, questa si archivia. L'operazione resta nella storia di entrambe." onClose={onClose}
      footer={<><Button onClick={onClose}>Annulla</Button><Button variant="primary" disabled={!into} loading={a.busy} onClick={() => a.run(async () => { const r = await api('/parties/merge', { body: { from_id: from.id, into_id: Number(into), keep } }); onDone(r.into_id); })}>Unisci</Button></>}>
      <div className="space-y-4">
        <Field label="Cerca la scheda che resta"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome o partita IVA" /></Field>
        <Field label="Scheda che resta"><Select value={into} onChange={(e) => setInto(e.target.value)}><option value="">Scegli…</option>{(cands.data?.rows ?? []).filter((r) => r.id !== from.id).map((r) => <option key={r.id} value={r.id}>{r.name}{r.vat ? ` · ${r.vat}` : ''}{r.city ? ` · ${r.city}` : ''}</option>)}</Select></Field>
        {preview.error && <ErrorBox>{preview.error}</ErrorBox>}
        {preview.data && (
          <>
            <InfoBox>Passano a «{preview.data.into.name}»: {preview.data.counts.length ? preview.data.counts.map((c: any) => `${c.n} ${c.table.replace('_', ' ')}`).join(', ') : 'nessun documento'}.{preview.data.note_from ? ' La nota si aggiunge in fondo a quella esistente.' : ''}</InfoBox>
            {preview.data.conflicts.map((c: any) => (
              <Field key={c.legend_id} label={`${c.legend}: le due schede hanno voci diverse`}>
                <Select value={keep[c.legend_id] ?? c.into.id} onChange={(e) => setKeep({ ...keep, [c.legend_id]: Number(e.target.value) })}>
                  <option value={c.into.id}>Tieni «{c.into.name}»</option><option value={c.from.id}>Tieni «{c.from.name}»</option>
                </Select>
              </Field>
            ))}
          </>
        )}
        <ErrorBox>{a.error}</ErrorBox>
      </div>
    </Modal>
  );
}

// ====================================================================== Da collegare (§5.3)

export function CustomerUnlinked() {
  const toast = useToast();
  const list = useFetch<any[]>('/parties/unlinked');
  const [pick, setPick] = useState<Record<string, string>>({});
  const a = useAction();
  const key = (r: any) => `${r.table}:${r.id}`;
  const groups = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const r of list.data ?? []) m.set(r.name, [...(m.get(r.name) ?? []), r]);
    return [...m.entries()];
  }, [list.data]);
  return (
    <Page>
      <PageHeader icon={<Link2 size={21} />} crumbs={<Link to="/clienti" className="inline-flex items-center gap-1 hover:underline"><ArrowLeft size={13} /> Clienti</Link>}
        title="Documenti da collegare" sub="Vendite e prenotazioni scritte solo con il nome del cliente, quando il nome corrisponde a più schede. Scegli la scheda giusta: il documento non cambia, cambia solo il collegamento." />
      {!list.data ? <Loading /> : !groups.length ? <Card><Empty>Tutto collegato.</Empty></Card> : (
        <div className="space-y-4">
          {groups.map(([name, rows]) => (
            <Card key={name} title={`«${name}»`} sub={`${rows.length} documenti`}>
              <ul className="divide-y divide-line">
                {rows.map((r) => (
                  <li key={key(r)} className="flex flex-wrap items-center gap-3 py-2.5">
                    <div className="min-w-[220px] flex-1 text-[13.5px]"><span className="font-semibold">{r.type}</span> · {r.description}</div>
                    <Select aria-label="Scheda" value={pick[key(r)] ?? ''} onChange={(e) => setPick({ ...pick, [key(r)]: e.target.value })} className="w-64">
                      <option value="">Scegli la scheda…</option>
                      {r.candidates.map((c: any) => <option key={c.id} value={c.id}>{c.name}{c.city ? ` · ${c.city}` : ''}{c.vat ? ` · ${c.vat}` : ''}</option>)}
                    </Select>
                    <Button size="sm" variant="primary" disabled={!pick[key(r)]} onClick={() => a.run(async () => { await api('/parties/link', { body: { table: r.table, id: r.id, party_id: Number(pick[key(r)]) } }); toast('Collegato'); list.reload(); })}>Collega</Button>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
          <ErrorBox>{a.error}</ErrorBox>
        </div>
      )}
    </Page>
  );
}
