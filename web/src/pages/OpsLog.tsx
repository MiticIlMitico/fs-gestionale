import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Undo2, History } from 'lucide-react';
import { n, date, dateTime, OP_LABEL, causale, REASON_LABEL } from '../lib/format';
import { PageHeader, Input, Select, Button, LotCode, Th, Td, Loading, Empty, useFetch, cx, ErrorBox } from '../components/ui';
import { ReverseModal } from './LotDetail';

export default function OpsLog() {
  const [type, setType] = useState('');
  const [lot, setLot] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const { data, loading, error, reload } = useFetch<any[]>('/ops', { type, lot, from, to, limit: 300 });
  const [rev, setRev] = useState<any>(null);
  return (
    <div className="mx-auto max-w-[1400px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
      <PageHeader
        icon={<History size={21} />}
        title="Storico"
        sub="Tutte le operazioni registrate, con data, chi le ha fatte e i movimenti che hanno generato."
        help={<ul>
          <li><b>Niente si cancella.</b> Se un'operazione è sbagliata premi <b>Annulla</b>: nasce un movimento opposto (storno) collegato all'originale, e restano visibili entrambi.</li>
          <li>Le righe in giallo sono storni; quelle in grigio sono operazioni annullate.</li>
          <li>Le vendite si annullano dalla pagina <b>Vendite</b>, annullando il documento.</li>
        </ul>}
      />
      <div className="mb-3 flex flex-wrap gap-2">
        <Select className="w-56" value={type} onChange={(e) => setType(e.target.value)} aria-label="Tipo">
          <option value="">Tutte le operazioni</option>
          {Object.entries(OP_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <Input className="w-48" placeholder="Codice lotto" value={lot} onChange={(e) => setLot(e.target.value)} aria-label="Codice lotto" />
        <Input type="date" className="w-40" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Dal" />
        <Input type="date" className="w-40" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Al" />
      </div>
      <ErrorBox>{error}</ErrorBox>
      <div className="overflow-x-auto rounded-[22px] bg-white shadow-[var(--shadow-card)]">
        {loading && !data ? <Loading /> : !data?.length ? <Empty>Nessuna operazione</Empty> : (
          <table className="w-full text-[13px]">
            <thead><tr><Th>Data</Th><Th>Operazione</Th><Th>Movimenti</Th><Th>Documento / note</Th><Th>Utente</Th><Th /></tr></thead>
            <tbody>
              {data.map((o) => (
                <tr key={o.id} className={cx('align-top', o.reversed_by && 'text-ink-3', o.reversal_of && 'bg-amber-soft/40')}>
                  <Td className="num whitespace-nowrap">{date(o.date)}<div className="text-[11px] text-ink-3">{dateTime(o.recorded_at)}</div></Td>
                  <Td className="font-medium">{OP_LABEL[o.type] ?? o.type}{o.reversed_by && <div className="text-[11px] font-normal text-amber">annullata con storno</div>}{o.reversal_of && <div className="text-[11px] font-normal text-amber">storno dell'operazione #{o.reversal_of}</div>}</Td>
                  <Td>
                    {o.movements.map((m: any) => (
                      <div key={m.id} className="flex items-baseline gap-2 whitespace-nowrap py-px text-[12.5px]">
                        <Link to={`/lotti/${m.lot_id}`} className="hover:underline"><LotCode code={m.lot_code} size="sm" /></Link>
                        <span className={cx('num', m.qty < 0 ? 'text-rust' : 'text-leaf')}>{m.qty > 0 ? '+' : ''}{n(m.qty)}</span>
                        <span className="font-mono text-ink-3">{m.location_code.replace(/^IT-\d{3}-/, '')}</span>
                        <span className="text-ink-2">{causale(m.causale)}{m.reason ? ` · ${REASON_LABEL[m.reason] ?? m.reason}` : ''}</span>
                      </div>
                    ))}
                  </Td>
                  <Td className="text-[12px]">{o.document}{o.customer && ` · ${o.customer}`}{o.notes && <div className="text-ink-3">{o.notes}</div>}</Td>
                  <Td className="text-[12px]">{o.user_name}{o.operator && o.operator !== o.user_name && <div className="text-ink-3">{o.operator}</div>}</Td>
                  <Td>{o.can_reverse && <Button size="sm" variant="secondary" icon={<Undo2 size={13} />} onClick={() => setRev(o)}>Annulla{o.type === 'spostamento' ? ' spostamento' : ''}</Button>}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {rev && <ReverseModal op={rev} onClose={() => setRev(null)} onDone={() => { setRev(null); reload(); }} />}
    </div>
  );
}
