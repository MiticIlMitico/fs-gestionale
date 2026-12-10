import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { PackagePlus, Sprout, Boxes } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { n, date, ORIGIN_LABEL, eur3 } from '../lib/format';
import { useFetch, PageHeader, Input, Select, Badge, LotCode, Loading, Empty, Th, Td, Button, ErrorBox } from '../components/ui';

export default function Lots() {
  const { meta, can } = useAuth();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [site, setSite] = useState('');
  const [params] = useSearchParams();
  // ?stato=chiusi: arriva dal messaggio «Lotto chiuso: resta consultabile in Lotti › Chiusi» (MAG-2)
  const [status, setStatus] = useState(params.get('stato') ?? 'aperti');
  const [origin, setOrigin] = useState('');
  const { data, loading, error } = useFetch<any[]>('/lots', { q, site, status, origin });
  const total = (data ?? []).reduce((s, l) => s + l.stock, 0);
  return (
    <div className="mx-auto max-w-[1400px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
      <PageHeader
        icon={<Boxes size={21} />}
        title="Lotti"
        sub="Ogni lotto è un gruppo di piante dello stesso articolo, con la sua storia, i suoi costi e la sua etichetta."
        help={<ul>
          <li><b>Giacenza</b> = piante presenti. <b>Disponibile</b> = giacenza meno le piante prenotate dai clienti.</li>
          <li>Tocca un lotto per aprire la sua scheda: posizioni, movimenti, albero genealogico, note, prenotazioni e costi.</li>
          <li>I lotti chiusi (arrivati a 0) restano consultabili: scegli «Chiusi» nel filtro.</li>
        </ul>}
        actions={
          can('carico') && (
            <>
              <Link to="/carico/talea"><Button icon={<Sprout size={16} />}>Nuovo lotto da talea</Button></Link>
              <Link to="/carico/acquisto"><Button variant="primary" icon={<PackagePlus size={16} />}>Registra arrivo merce</Button></Link>
            </>
          )
        }
      />
      <div className="mb-3 flex flex-wrap gap-2">
        <Input className="w-72" placeholder="Codice (anche solo 034-A), articolo o varietà" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cerca" />
        <Select className="w-36" value={site} onChange={(e) => setSite(e.target.value)} aria-label="Sede">
          <option value="">Tutte le sedi</option>
          {meta?.sites.map((s) => <option key={s.code} value={s.code}>{s.code}</option>)}
        </Select>
        <Select className="w-36" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Stato">
          <option value="aperti">Aperti</option>
          <option value="bloccati">Bloccati</option>
          <option value="chiusi">Chiusi</option>
          <option value="tutti">Tutti</option>
        </Select>
        <Select className="w-48" value={origin} onChange={(e) => setOrigin(e.target.value)} aria-label="Origine">
          <option value="">Tutte le origini</option>
          {Object.entries(ORIGIN_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <span className="ml-auto self-center text-[13px] text-ink-3 num">{data?.length ?? 0} lotti · {n(total)} pz</span>
      </div>
      <ErrorBox>{error}</ErrorBox>
      <div className="overflow-x-auto rounded-[20px] bg-white shadow-[var(--shadow-card)]">
        {loading && !data ? <Loading /> : !data?.length ? <Empty>Nessun lotto con questi filtri</Empty> : (
          <table className="w-full text-[13px]">
            <thead>
              <tr>
                <Th>Lotto</Th><Th>Articolo</Th><Th>Origine</Th><Th>Nato</Th><Th>Posizioni</Th>
                <Th className="text-right">Giacenza (pz)</Th><Th className="text-right">Disponibile (pz)</Th>
                {can('vedi_costi') && <Th className="text-right">€/pz</Th>}
                <Th>Stato</Th>
              </tr>
            </thead>
            <tbody>
              {data.map((l) => (
                <tr key={l.id} className="cursor-pointer hover:bg-paper" onClick={() => nav(`/lotti/${l.id}`)}>
                  <Td><LotCode code={l.code} /></Td>
                  <Td><span className="whitespace-nowrap font-mono text-[12.5px]">{l.article_code}</span><div className="text-[11.5px] text-ink-3">{l.article_desc}</div></Td>
                  <Td>{ORIGIN_LABEL[l.origin]}</Td>
                  <Td className="num">{date(l.birth_date)}</Td>
                  <Td><div className="flex flex-wrap gap-1">{l.positions.map((p: any) => <span key={p.location_id} className="whitespace-nowrap rounded bg-paper-2 px-1.5 font-mono text-[11.5px]">{p.code.replace(/^IT-\d{3}-/, '')} · {n(p.qty)}</span>)}</div></Td>
                  <Td className="text-right num font-medium">{n(l.stock)}</Td>
                  <Td className="text-right num">{n(l.available)}</Td>
                  {can('vedi_costi') && <Td className="text-right num">{eur3(l.unit_cost)}</Td>}
                  <Td><Badge tone={l.status}>{l.status}</Badge></Td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
