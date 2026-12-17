import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Repeat2, Trash, Truck, ClipboardCheck, Printer, Lock, Unlock, Undo2, ImagePlus, Merge, MoveRight, Archive, MoreHorizontal } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api, uploadImage } from '../lib/api';
import { n, date, dateTime, eur, eur3, ORIGIN_LABEL, causale, KIND_LABEL, REASON_LABEL, COST_KIND, OP_LABEL, today, monthLabel } from '../lib/format';
import { LotDdtCard } from './Ddt';
import { useFetch, PageHeader, Card, Badge, LotCode, Loading, ErrorBox, Th, Td, Button, Tabs, Input, Textarea, Field, Modal, useAction, useToast, Empty, cx, InfoBox, MenuButton, MenuItem } from '../components/ui';
import { PartyPicker } from './Ddt';
import { RepotModal, ScrapModal, TransferModal, AdjustModal, BlockModal, LabelModal, MergeModal, MoveModal } from '../components/LotActions';
import GenealogyTree from '../components/GenealogyTree';
import { LotTreatments } from './Phyto';

type Tab = 'dati' | 'movimenti' | 'albero' | 'note' | 'trattamenti' | 'prenotazioni' | 'previsioni' | 'costi' | 'storico' | 'ddt';

export function ReverseModal({ op, onClose, onDone }: { op: { id: number; type: string; date: string }; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const toast = useToast();
  const { busy, error, run } = useAction();
  return (
    <Modal
      title={`Annulla ${(OP_LABEL[op.type] ?? 'operazione').toLowerCase()}`}
      sub={`${OP_LABEL[op.type] ?? op.type} del ${date(op.date)}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Chiudi</Button>
          <Button variant="danger" loading={busy} disabled={!reason.trim()} onClick={() => run(async () => { await api(`/ops/${op.id}/reverse`, { body: { reason } }); toast('Storno registrato'); onDone(); })}>
            Registra storno
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <InfoBox tone="amber">Il movimento originale non si modifica: nasce un movimento opposto collegato, e lo storico mostra entrambi.</InfoBox>
        <Field label="Perché lo annulli?" hint="Resta nello storico insieme allo storno."><Textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Es. quantità sbagliata, serra sbagliata…" /></Field>
        <ErrorBox>{error}</ErrorBox>
      </div>
    </Modal>
  );
}

/** «Storna»: sceglie l'operazione da annullare tra quelle del lotto che si possono ancora stornare */
const reversible = (m: any) => !m.reversed_by && !m.op_reversal_of && !m.sale_doc_id && m.op_type !== 'costi_indiretti';
function ReversePicker({ movements, onPick, onClose }: { movements: any[]; onPick: (op: { id: number; type: string; date: string }) => void; onClose: () => void }) {
  const ops = [...new Map(movements.filter(reversible).map((m) => [m.op_id, m])).values()].reverse();
  return (
    <Modal title="Storna un'operazione" sub="Scegli l'operazione sbagliata: nasce un movimento opposto, l'originale resta nello storico." onClose={onClose} footer={<Button variant="ghost" onClick={onClose}>Chiudi</Button>}>
      {ops.length ? (
        <ul className="divide-y divide-line">
          {ops.map((m) => (
            <li key={m.op_id} className="flex items-center justify-between gap-3 py-2.5 text-[13px]">
              <div>
                <div className="font-semibold">{OP_LABEL[m.op_type] ?? causale(m.causale)} <span className="font-normal text-ink-3">· {date(m.date)}</span></div>
                <div className="text-[12px] text-ink-3">{causale(m.causale)} · <span className="num">{m.qty > 0 ? '+' : ''}{n(m.qty)} pz</span> · {m.location_code}{m.user_name ? ` · ${m.user_name}` : ''}</div>
              </div>
              <Button size="sm" variant="danger" icon={<Undo2 size={13} />} onClick={() => onPick({ id: m.op_id, type: m.op_type, date: m.date })}>Storna</Button>
            </li>
          ))}
        </ul>
      ) : <Empty>Nessuna operazione da stornare su questo lotto. Le vendite si annullano dalla pagina Vendite.</Empty>}
    </Modal>
  );
}

function Photos({ photos }: { photos: { url: string; label: string }[] }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {photos.map((p) => (
        <figure key={p.label} className="overflow-hidden rounded-2xl bg-paper">
          {p.url ? <img src={p.url} alt={p.label} className="aspect-[4/3] w-full object-cover" /> : <div className="flex aspect-[4/3] items-center justify-center text-[12px] text-ink-3">Nessuna foto</div>}
          <figcaption className="px-2 py-1 text-[11px] text-ink-3">{p.label}</figcaption>
        </figure>
      ))}
    </div>
  );
}

export default function LotDetail() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) ?? 'dati';
  const setTab = (t: Tab) => setParams({ tab: t }, { replace: true });
  const { can, user } = useAuth();
  const toast = useToast();
  const { data: lot, loading, error, reload } = useFetch<any>(`/lots/${id}`);
  // «Dividi prima il lotto» (Quaderno di campagna, D2): /lotti/:id?azione=dividi apre il rinvaso nello stesso articolo
  const [modal, setModal] = useState<any>(() => (params.get('azione') === 'dividi' ? { t: 'split' } : null));
  const [note, setNote] = useState('');
  const [res, setRes] = useState({ customer: '', party_id: null as number | null, qty: '', delivery_date: '' });
  const [fc, setFc] = useState({ qty: '', period_from: '', period_to: '', customer_market: '' });
  const act = useAction();
  const { meta } = useAuth();

  if (loading && !lot) return <div className="p-6"><Loading /></div>;
  if (error) return <div className="p-6"><ErrorBox>{error}</ErrorBox></div>;
  const open = lot.status === 'aperto';
  const done = () => {
    setModal(null);
    reload();
  };
  const art = lot.article;

  return (
    <div className="mx-auto max-w-[1400px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
      <PageHeader
        crumbs={<><Link to="/lotti" className="hover:underline">Lotti</Link> / {lot.short_code}</>}
        title={<span className="flex flex-wrap items-center gap-3"><LotCode code={lot.code} size="xl" /><Badge tone={lot.status}>{lot.status}</Badge></span>}
        sub={<><span className="font-mono">{lot.article_code}</span> · {lot.article_desc} · {ORIGIN_LABEL[lot.origin]} del {date(lot.birth_date)}</>}
        actions={
          <>
            {/* MAG-3/MAG-4: le azioni di tutti i giorni in evidenza, Sposta per prima; le altre nel menu */}
            {can('sposta') && <Button disabled={!open} variant="primary" icon={<MoveRight size={15} />} title="Cambia serra o terrazza nella stessa sede: il lotto tiene il suo codice" onClick={() => setModal({ t: 'move' })}>Sposta in altra serra</Button>}
            {can('rinvasa') && <Button disabled={!open} icon={<Repeat2 size={15} />} title="Vaso nuovo: nasce un lotto figlio con il nuovo articolo" onClick={() => setModal({ t: 'repot' })}>Rinvasa</Button>}
            {can('scarta') && <Button disabled={!open} icon={<Trash size={15} />} title="Piante morte, malate o di scarto, oppure campioni" onClick={() => setModal({ t: 'scrap' })}>Scarta</Button>}
            <Button icon={<Printer size={15} />} onClick={() => setModal({ t: 'label' })}>Etichetta</Button>
            <MenuButton
              label="Altre azioni"
              icon={<MoreHorizontal size={15} />}
              items={([
                can('rinvasa') && { id: 'merge', label: 'Unisci', hint: 'Più lotti dello stesso articolo e vaso diventano uno', icon: <Merge size={15} />, disabled: !open, onSelect: () => setModal({ t: 'merge' }) },
                can('trasferisci') && { id: 'transfer', label: 'Trasferisci ad altra sede', hint: 'Verso l\'altra sede: nasce un lotto nuovo', icon: <Truck size={15} />, disabled: !open, onSelect: () => setModal({ t: 'transfer' }) },
                can('rettifiche') && !lot.cancelled && { id: 'adjust', label: 'Rettifica inventario', hint: 'Correggi i pezzi dopo un conteggio', icon: <ClipboardCheck size={15} />, onSelect: () => setModal({ t: 'adjust' }) },
                user?.is_admin && !lot.cancelled && !lot.closed && { id: 'block', label: lot.blocked ? 'Sblocca' : 'Blocca', hint: lot.blocked ? 'Torna vendibile e spostabile' : 'Non si potrà vendere, spostare né trasformare', icon: lot.blocked ? <Unlock size={15} /> : <Lock size={15} />, danger: !lot.blocked, onSelect: () => setModal({ t: 'block' }) },
                can('rettifiche') && { id: 'reverse', label: 'Storna un\'operazione', hint: 'Annulla un movimento sbagliato con un movimento opposto', icon: <Undo2 size={15} />, onSelect: () => setModal({ t: 'reverse-pick' }) },
              ].filter(Boolean) as MenuItem[])}
            />
          </>
        }
      />
      {lot.closed && !lot.cancelled ? (
        <div className="mb-4 flex items-start gap-2.5 rounded-2xl bg-paper-2 px-4 py-3 text-[13.5px] text-ink-2">
          <Archive size={17} className="mt-0.5 shrink-0" /> <div><b className="text-ink">Lotto chiuso:</b> la giacenza è arrivata a zero. Resta consultabile in <Link to="/lotti?stato=chiusi" className="font-semibold text-leaf hover:underline">Lotti › Chiusi</Link> e nello <Link to="/movimenti" className="font-semibold text-leaf hover:underline">Storico</Link>, con tutta la sua storia; non riceve altri movimenti, salvo storni.</div>
        </div>
      ) : null}
      {lot.blocked ? (
        <div className="mb-4 flex items-start gap-2.5 rounded-2xl bg-rust-soft px-4 py-3 text-[13.5px] text-rust">
          <Lock size={16} className="mt-0.5" /> <div><b>Lotto bloccato:</b> {lot.blocks.find((b: any) => !b.unblocked_at)?.reason}. Non si può vendere, spostare né trasformare.</div>
        </div>
      ) : null}

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        {[
          ['Giacenza', n(lot.stock), `iniziale ${n(lot.initial_qty)}`],
          ['Disponibile', n(lot.available), lot.reserved ? `${n(lot.reserved)} prenotati` : 'nessuna prenotazione'],
          ['Venduti', n(lot.stats.sold), ''],
          ['Scarti', n(lot.stats.scrapped), lot.initial_qty ? `${((lot.stats.scrapped / lot.initial_qty) * 100).toFixed(1)}% dell'iniziale` : ''],
          ...(can('vedi_costi') ? [['Costo accumulato', eur(lot.cost), ''], ['Costo unitario', eur3(lot.unit_cost), 'costo ÷ giacenza']] : []),
        ].map(([l, v, s]) => (
          <div key={l} className="rounded-[20px] bg-white px-4 py-3.5 shadow-[var(--shadow-card)]">
            <div className="text-[12.5px] font-medium text-ink-2">{l}</div>
            <div className="num mt-0.5 text-[22px] font-bold tracking-[-0.02em]">{v}</div>
            {s && <div className="text-[11.5px] text-ink-3">{s}</div>}
          </div>
        ))}
      </div>

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'dati', label: 'Dati e posizioni' },
          { id: 'movimenti', label: 'Movimenti', count: lot.movements.length },
          { id: 'albero', label: 'Albero genealogico' },
          { id: 'note', label: 'Note', count: lot.notes.length },
          { id: 'trattamenti', label: 'Trattamenti' },
          ...(['ddt', 'ddt_annulla', 'fascicoli', 'ddt_export', 'vendite', 'carico'].some(can) ? [{ id: 'ddt' as Tab, label: 'DDT e passaporti' }] : []),
          { id: 'prenotazioni', label: 'Prenotazioni', count: lot.reservations.filter((r: any) => r.status === 'attiva').length },
          { id: 'previsioni', label: 'Previsioni di vendita', count: lot.forecasts.length },
          ...(can('vedi_costi') ? [{ id: 'costi' as Tab, label: 'Costi' }] : []),
          { id: 'storico', label: 'Blocchi e correzioni' },
        ]}
      />
      <div className="mt-4">
        {tab === 'dati' && (
          <div className="grid gap-4 lg:grid-cols-3">
            <Card title="Dati del lotto" className="lg:col-span-2">
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-[13px] md:grid-cols-3">
                {[
                  ['Codice lotto', <LotCode code={lot.code} />],
                  ['Lotto radice', <LotCode code={lot.root_code} />],
                  ['Sede', lot.site_code],
                  ['Articolo', <Link to={`/articoli/${lot.article_code}`} className="font-mono text-leaf hover:underline">{lot.article_code}</Link>],
                  ['Varietà', `${lot.variety_name} (${lot.variety_code})`],
                  ['Tipo vaso', lot.pot_desc ?? '–'],
                  ['Origine', ORIGIN_LABEL[lot.origin]],
                  ['Data di nascita', date(lot.birth_date)],
                  ['Quantità iniziale', `${n(lot.initial_qty)} pz`],
                  [
                    'Fornitore e documento',
                    lot.purchase_origin?.supplier ? (
                      <span>
                        {lot.purchase_origin.supplier} · {lot.purchase_origin.document}
                        {lot.origin !== 'acquisto' && <span className="text-ink-3"> (ereditato da {lot.purchase_origin.lot_code.replace(/^IT-\d{3}-/, '')})</span>}
                      </span>
                    ) : lot.purchase_origin?.talea ? 'Talea propria · nessun documento' : '–',
                  ],
                  ['Padri', lot.parents.length ? <span className="flex flex-col gap-0.5">{lot.parents.map((p: any) => <Link key={p.id} to={`/lotti/${p.id}`} className="whitespace-nowrap hover:underline"><LotCode code={p.code} size="sm" /> <span className="text-ink-3">· {n(p.qty)} pz</span></Link>)}</span> : '–'],
                  ['Figli', lot.children.length ? <span className="flex flex-col gap-0.5">{lot.children.map((c: any) => <Link key={c.id} to={`/lotti/${c.id}`} className="whitespace-nowrap hover:underline"><LotCode code={c.code} size="sm" /> <span className="text-ink-3">· {n(c.qty)} pz</span></Link>)}</span> : '–'],
                  ['Prossimo figlio', lot.next_child_code ? <LotCode code={lot.next_child_code} size="sm" /> : '–'],
                ].map(([k, v]: any) => (
                  <div key={k}>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-ink-3">{k}</dt>
                    <dd className="mt-0.5">{v}</dd>
                  </div>
                ))}
              </dl>
            </Card>
            <Card title="Articolo">
              <Photos photos={[{ url: art?.photo_top, label: 'Vista dall\'alto' }, { url: art?.photo_front, label: 'Vista frontale' }]} />
              <div className="mt-3 grid grid-cols-2 gap-2 text-[13px]">
                <div><div className="text-[11.5px] text-ink-3">Altezza</div>{art?.height_min ?? '–'}/{art?.height_max ?? '–'} cm</div>
                <div><div className="text-[11.5px] text-ink-3">Pz per carrello CC</div>{n(art?.pcs_cc)}</div>
                <div><div className="text-[11.5px] text-ink-3">Pianale con vassoio</div>{n(art?.pcs_tray)}</div>
                <div><div className="text-[11.5px] text-ink-3">Pianale senza vassoio</div>{n(art?.pcs_no_tray)}</div>
              </div>
            </Card>
            <Card title="Giacenza per posizione" pad={false} className="lg:col-span-3">
              {lot.positions.length ? (
                <table className="w-full text-[13px]">
                  <thead><tr><Th>Posizione</Th><Th>Tipo</Th><Th className="text-right">Pezzi</Th><Th className="text-right">Giorni nella posizione</Th><Th /></tr></thead>
                  <tbody>
                    {lot.positions.map((p: any) => (
                      <tr key={p.location_id}>
                        <Td className="font-mono">{p.code}</Td>
                        <Td>{p.type}</Td>
                        <Td className="text-right num font-medium">{n(p.qty)}</Td>
                        <Td className="text-right num">{p.days_here ?? '–'}</Td>
                        <Td className="text-right"><Link to={`/magazzino?loc=${p.location_id}`} className="text-[12px] text-leaf hover:underline">Apri nel magazzino</Link></Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <Empty>Lotto senza giacenza</Empty>}
            </Card>
          </div>
        )}

        {tab === 'movimenti' && (
          <div className="overflow-x-auto rounded-[20px] bg-white shadow-[var(--shadow-card)]">
            <table className="w-full text-[13px]">
              <thead><tr><Th>Data</Th><Th>Tipo</Th><Th>Causale</Th><Th>Posizione</Th><Th className="text-right">Q.tà</Th><Th className="text-right">Giacenza</Th><Th>Documento / cliente</Th><Th>Utente · operatore</Th><Th /></tr></thead>
              <tbody>
                {lot.movements.map((m: any) => (
                  <tr key={m.id} className={cx(m.reversed_by && 'text-ink-3', m.reversal_of && 'bg-amber-soft/40')}>
                    <Td className="num whitespace-nowrap">{date(m.date)}<div className="text-[11px] text-ink-3">reg. {dateTime(m.recorded_at)}</div></Td>
                    <Td>{KIND_LABEL[m.kind]}</Td>
                    <Td>{causale(m.causale)}{m.reason && <span className="text-ink-3"> · {REASON_LABEL[m.reason] ?? m.reason}</span>}{m.reversed_by && <div className="text-[11px] text-amber">stornato</div>}</Td>
                    <Td className="font-mono text-[12px]">{m.location_code}</Td>
                    <Td className={cx('text-right num font-medium', m.qty < 0 ? 'text-rust' : 'text-leaf')}>{m.qty > 0 ? '+' : ''}{n(m.qty)}</Td>
                    <Td className="text-right num">{n(m.balance)}</Td>
                    <Td className="text-[12px]">{m.document ?? ''}{m.customer ? ` · ${m.customer}` : ''}{m.op_notes && <div className="text-ink-3">{m.op_notes}</div>}</Td>
                    <Td className="text-[12px]">{m.user_name}{m.operator && m.operator !== m.user_name ? <div className="text-ink-3">{m.operator}</div> : null}</Td>
                    <Td className="text-right">
                      {can('rettifiche') && reversible(m) && (
                        <Button size="sm" variant="ghost" icon={<Undo2 size={13} />} onClick={() => setModal({ t: 'reverse', op: { id: m.op_id, type: m.op_type, date: m.date } })}>Annulla</Button>
                      )}
                      {m.sale_doc_id && !m.reversed_by && <Link to="/vendite" className="text-[12px] text-leaf hover:underline">Documento</Link>}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'albero' && <Card><GenealogyTree lotId={lot.id} /></Card>}

        {tab === 'trattamenti' && <LotTreatments lotId={lot.id} />}

        {tab === 'ddt' && <LotDdtCard lotId={lot.id} />}

        {tab === 'note' && (
          <div className="grid gap-4 lg:grid-cols-3">
            <Card title="Aggiungi nota">
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Tutto ciò che è utile sapere. Le note non si cancellano: si aggiungono." />
              <div className="mt-2 flex gap-2">
                <Button variant="primary" loading={act.busy} disabled={!note.trim()} onClick={() => act.run(async () => { await api(`/lots/${lot.id}/notes`, { body: { text: note } }); setNote(''); reload(); })}>Aggiungi nota</Button>
                <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md bg-white px-3 text-sm ring-1 ring-line-strong hover:bg-paper-2">
                  <ImagePlus size={15} /> Foto
                  <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => e.target.files?.[0] && act.run(async () => { const url = await uploadImage(e.target.files![0]); await api(`/lots/${lot.id}/notes`, { body: { text: note, photo: url } }); setNote(''); reload(); toast('Foto aggiunta'); })} />
                </label>
              </div>
              <ErrorBox>{act.error}</ErrorBox>
            </Card>
            <Card title="Note" className="lg:col-span-2" pad={false}>
              {lot.notes.length ? (
                <ul className="divide-y divide-line">
                  {lot.notes.map((x: any) => (
                    <li key={x.id} className="px-4 py-3 text-[13px]">
                      <div className="mb-1 text-[11.5px] text-ink-3">{dateTime(x.created_at)} · {x.user_name}{x.inherited_code && ` · ereditata da ${x.inherited_code}`}</div>
                      {x.text && <p className="whitespace-pre-wrap">{x.text}</p>}
                      {x.photo && <img src={x.photo} alt="Foto del lotto" className="mt-2 max-h-56 rounded-md border border-line" />}
                    </li>
                  ))}
                </ul>
              ) : <Empty>Nessuna nota</Empty>}
            </Card>
          </div>
        )}

        {tab === 'prenotazioni' && (
          <div className="grid gap-4 lg:grid-cols-3">
            {can('prenotazioni') && (
              <Card title="Nuova prenotazione">
                <div className="space-y-3">
                  <Field label="Cliente"><PartyPicker role="customer" value={{ id: res.party_id, name: res.customer }} onChange={(p) => setRes({ ...res, customer: p.name, party_id: p.id })} /></Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Quantità" hint={`Disponibile ${n(lot.available)}`}><Input type="number" value={res.qty} onChange={(e) => setRes({ ...res, qty: e.target.value })} /></Field>
                    <Field label="Consegna prevista"><Input type="date" min={today()} value={res.delivery_date} onChange={(e) => setRes({ ...res, delivery_date: e.target.value })} /></Field>
                  </div>
                  <Button variant="primary" disabled={!open} loading={act.busy} onClick={() => act.run(async () => { await api(`/lots/${lot.id}/reservations`, { body: res }); setRes({ customer: '', party_id: null, qty: '', delivery_date: '' }); reload(); toast('Prenotazione registrata'); })}>Prenota</Button>
                  <ErrorBox>{act.error}</ErrorBox>
                  <p className="text-[12px] text-ink-3">Una prenotazione non sposta pezzi: riduce il disponibile. Con la vendita si chiude da sola.</p>
                </div>
              </Card>
            )}
            <Card title="Prenotazioni" pad={false} className="lg:col-span-2">
              {lot.reservations.length ? (
                <table className="w-full text-[13px]">
                  <thead><tr><Th>Cliente</Th><Th className="text-right">Q.tà</Th><Th>Consegna</Th><Th>Stato</Th><Th>Inserita</Th><Th /></tr></thead>
                  <tbody>
                    {lot.reservations.map((r: any) => (
                      <tr key={r.id}>
                        <Td className="font-medium">{r.customer}</Td>
                        <Td className="text-right num">{n(r.qty)}</Td>
                        <Td className="num">{date(r.delivery_date)}</Td>
                        <Td><Badge tone={r.status}>{r.status}</Badge></Td>
                        <Td className="text-[12px] text-ink-3">{date(r.created_at)} · {r.user_name}</Td>
                        <Td className="text-right">
                          {r.status === 'attiva' && can('prenotazioni') && (
                            <Button size="sm" variant="ghost" onClick={() => act.run(async () => { await api(`/reservations/${r.id}`, { method: 'PATCH', body: { status: 'annullata' } }); reload(); })}>Annulla</Button>
                          )}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <Empty>Nessuna prenotazione</Empty>}
            </Card>
          </div>
        )}

        {tab === 'previsioni' && (
          <div className="grid gap-4 lg:grid-cols-3">
            {can('prenotazioni') && (
              <Card title="Nuova previsione">
                <div className="space-y-3">
                  <Field label="Quantità"><Input type="number" value={fc.qty} onChange={(e) => setFc({ ...fc, qty: e.target.value })} /></Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Dal mese"><Input type="month" value={fc.period_from} onChange={(e) => setFc({ ...fc, period_from: e.target.value })} /></Field>
                    <Field label="Al mese"><Input type="month" value={fc.period_to} onChange={(e) => setFc({ ...fc, period_to: e.target.value })} /></Field>
                  </div>
                  <Field label="Cliente o mercato (facoltativo)"><Input value={fc.customer_market} onChange={(e) => setFc({ ...fc, customer_market: e.target.value })} /></Field>
                  <Button variant="primary" loading={act.busy} onClick={() => act.run(async () => { await api(`/lots/${lot.id}/forecasts`, { body: fc }); setFc({ qty: '', period_from: '', period_to: '', customer_market: '' }); reload(); })}>Aggiungi previsione</Button>
                  <ErrorBox>{act.error}</ErrorBox>
                </div>
              </Card>
            )}
            <Card title="Previsto e venduto" pad={false} className="lg:col-span-2">
              {lot.forecasts.length ? (
                <table className="w-full text-[13px]">
                  <thead><tr><Th>Periodo</Th><Th>Cliente / mercato</Th><Th className="text-right">Previsto</Th><Th className="text-right">Venduto nel periodo</Th><Th /></tr></thead>
                  <tbody>
                    {lot.forecasts.map((f: any) => (
                      <tr key={f.id}>
                        <Td className="whitespace-nowrap">{monthLabel(f.period_from)}{f.period_to && f.period_to !== f.period_from ? ` → ${monthLabel(f.period_to)}` : ''}</Td>
                        <Td>{f.customer_market ?? '–'}</Td>
                        <Td className="text-right num">{n(f.qty)}</Td>
                        <Td className="text-right num">{n(f.sold)} <span className="text-ink-3">({Math.round((f.sold / f.qty) * 100)}%)</span></Td>
                        <Td className="text-right">{can('prenotazioni') && <Button size="sm" variant="ghost" onClick={() => act.run(async () => { await api(`/forecasts/${f.id}`, { method: 'DELETE' }); reload(); })}>Archivia</Button>}</Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <Empty>Nessuna previsione</Empty>}
            </Card>
          </div>
        )}

        {tab === 'costi' && can('vedi_costi') && (
          <Card title="Registro dei costi del lotto" pad={false}>
            <table className="w-full text-[13px]">
              <thead><tr><Th>Data</Th><Th>Voce</Th><Th>Dettaglio</Th><Th className="text-right">Importo</Th><Th className="text-right">Cumulato</Th></tr></thead>
              <tbody>
                {(() => {
                  let c = 0;
                  return lot.cost_ledger.map((x: any) => {
                    c += x.amount;
                    return (
                      <tr key={x.id}>
                        <Td className="num">{date(x.date)}</Td>
                        <Td>{COST_KIND[x.kind] ?? x.kind}</Td>
                        <Td className="text-[12px] text-ink-2">{x.note}</Td>
                        <Td className={cx('text-right num', x.amount < 0 && 'text-rust')}>{eur(x.amount)}</Td>
                        <Td className="text-right num font-medium">{eur(c)}</Td>
                      </tr>
                    );
                  });
                })()}
              </tbody>
            </table>
            <p className="px-4 py-3 text-[12px] text-ink-3">Le vendite escono al costo unitario del momento; gli scarti non portano via costo, che resta sulle piante sopravvissute. Terriccio, concimi e fitosanitari non entrano nel costo del lotto.</p>
          </Card>
        )}

        {tab === 'storico' && (
          <div className="grid gap-4 lg:grid-cols-5">
            <Card title="Blocchi e sblocchi" pad={false} className="lg:col-span-2">
              {lot.blocks.length ? (
                <ul className="divide-y divide-line text-[13px]">
                  {lot.blocks.map((b: any) => (
                    <li key={b.id} className="px-4 py-3">
                      <div><b>Bloccato</b> il {dateTime(b.blocked_at)} da {b.user_name}: {b.reason}</div>
                      {b.unblocked_at && <div className="mt-1 text-ink-2"><b>Sbloccato</b> il {dateTime(b.unblocked_at)} da {b.unblock_user_name}: {b.unblock_reason}</div>}
                    </li>
                  ))}
                </ul>
              ) : <Empty>Mai bloccato</Empty>}
            </Card>
            <Card title="Dati corretti a mano" pad={false} className="lg:col-span-3">
              {lot.changes.length ? (
                <table className="w-full text-[13px]">
                  <thead><tr><Th>Data</Th><Th>Campo</Th><Th>Prima</Th><Th>Dopo</Th><Th>Utente</Th></tr></thead>
                  <tbody>{lot.changes.map((c: any) => <tr key={c.id}><Td className="whitespace-nowrap">{dateTime(c.at)}</Td><Td className="whitespace-nowrap font-medium">{c.field_label}</Td><Td>{c.before}</Td><Td>{c.after}</Td><Td>{c.user_name}<div className="text-[11px] text-ink-3">{c.note}</div></Td></tr>)}</tbody>
                </table>
              ) : <Empty>Nessuna correzione</Empty>}
            </Card>
            <Card title="Conteggi d'inventario" pad={false} className="lg:col-span-5">
              {lot.inventory.length ? (
                <table className="w-full text-[13px]">
                  <thead><tr><Th>Data</Th><Th>Posizione</Th><Th className="text-right">Attesi</Th><Th className="text-right">Contati</Th><Th className="text-right">Differenza</Th><Th>Utente</Th></tr></thead>
                  <tbody>{lot.inventory.map((i: any) => <tr key={i.id}><Td>{date(i.date)}</Td><Td className="font-mono">{i.location_code}</Td><Td className="text-right num">{n(i.expected)}</Td><Td className="text-right num">{n(i.counted)}</Td><Td className={cx('text-right num font-medium', i.diff < 0 && 'text-rust')}>{i.diff > 0 ? '+' : ''}{n(i.diff)}</Td><Td>{i.user_name}</Td></tr>)}</tbody>
                </table>
              ) : <Empty>Nessun conteggio</Empty>}
            </Card>
          </div>
        )}
      </div>

      {modal?.t === 'repot' && <RepotModal lotId={lot.id} onClose={() => setModal(null)} onDone={done} />}
      {modal?.t === 'split' && (can('rinvasa') && open
        ? <RepotModal split lotId={lot.id} onClose={() => setModal(null)} onDone={done} />
        : <Modal title="Dividi il lotto" onClose={() => setModal(null)} footer={<Button onClick={() => setModal(null)}>Chiudi</Button>}><p className="text-[13.5px] text-ink-2">{open ? 'Per dividere un lotto serve il permesso di rinvasare: chiedi al capo serra o all\'amministratore.' : 'Il lotto non è aperto: non si può dividere.'}</p></Modal>)}
      {modal?.t === 'merge' && <MergeModal lotIds={[lot.id]} onClose={() => setModal(null)} onDone={done} />}
      {modal?.t === 'scrap' && <ScrapModal lotId={lot.id} onClose={() => setModal(null)} onDone={done} />}
      {modal?.t === 'transfer' && <TransferModal lotId={lot.id} onClose={() => setModal(null)} onDone={done} onSwitchToMove={can('sposta') ? () => setModal({ t: 'move' }) : undefined} />}
      {modal?.t === 'reverse-pick' && <ReversePicker movements={lot.movements} onClose={() => setModal(null)} onPick={(op) => setModal({ t: 'reverse', op })} />}
      {modal?.t === 'adjust' && <AdjustModal lotId={lot.id} onClose={() => setModal(null)} onDone={done} />}
      {modal?.t === 'block' && <BlockModal lot={lot} onClose={() => setModal(null)} onDone={done} />}
      {modal?.t === 'label' && <LabelModal lotIds={[lot.id]} onClose={() => setModal(null)} />}
      {modal?.t === 'move' && <MoveModal items={lot.positions.map((p: any) => ({ lot_id: lot.id, code: lot.code, article_code: lot.article_code, from_location_id: p.location_id, pcs: p.qty, site_code: lot.site_code }))} onClose={() => setModal(null)} onDone={done} />}
      {modal?.t === 'reverse' && <ReverseModal op={modal.op} onClose={() => setModal(null)} onDone={done} />}
    </div>
  );
}
