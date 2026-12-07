import { ClipboardCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useAuth, useDestinations } from '../lib/auth';
import { api } from '../lib/api';
import { n, today } from '../lib/format';
import { PageHeader, Card, Field, Input, Select, Button, ErrorBox, useAction, useToast, LotCode, Th, Td, Loading, Empty, useFetch, cx, InfoBox } from '../components/ui';

/** Inserimento dei conteggi d'inventario per serra o terrazza (§5.3, R16) */
export default function Inventory() {
  const { meta } = useAuth();
  const toast = useToast();
  const [site, setSite] = useState('IT-001');
  const dests = useDestinations(site);
  const [loc, setLoc] = useState('');
  const [date, setDate] = useState(today());
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [results, setResults] = useState<any[] | null>(null);
  const rows = useFetch<any[]>(loc ? '/lots/folder' : null, { location_id: loc });
  const { busy, error, run } = useAction();
  const list = useMemo(() => (rows.data ?? []).filter((r) => String(r.location_id) === loc), [rows.data, loc]);
  const entered = list.filter((r) => counts[r.lot_id] !== undefined && counts[r.lot_id] !== '');

  const submit = () =>
    run(async () => {
      const r = await api<any[]>('/ops/inventory', { body: { date, counts: entered.map((x) => ({ lot_id: x.lot_id, location_id: x.location_id, counted: Number(counts[x.lot_id]), article_code: x.article_code })) } });
      setResults(r.map((x, i) => ({ ...x, code: entered[i]?.code })));
      const errs = r.filter((x) => !x.ok).length;
      toast(errs ? `${errs} conteggi non registrati` : `${r.length} conteggi registrati`, errs ? 'err' : 'ok');
      setCounts({});
      rows.reload();
    });

  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
      <PageHeader
        icon={<ClipboardCheck size={21} />}
        title="Inventario"
        sub="Inserisci i pezzi contati in serra: il programma li confronta con quelli attesi e registra le differenze."
        help={<ol>
          <li>Scegli <b>sede</b>, <b>serra o terrazza</b> e la <b>data</b> del conteggio: compaiono i lotti presenti con i pezzi attesi.</li>
          <li>Scrivi i <b>pezzi contati</b> di ogni lotto. Lascia vuoto un lotto che non hai contato.</li>
          <li>Conferma: ogni differenza diventa una <b>rettifica</b> con causale «inventario», con il tuo nome e la data. Se i conti tornano non si registra nulla.</li>
        </ol>}
      />
      <Card>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Field label="Sede"><Select value={site} onChange={(e) => { setSite(e.target.value); setLoc(''); }}>{meta?.sites.map((s) => <option key={s.code}>{s.code}</option>)}</Select></Field>
          <Field label="Serra o terrazza" className="md:col-span-2">
            <Select value={loc} onChange={(e) => { setLoc(e.target.value); setCounts({}); setResults(null); }}>
              <option value="">Scegli…</option>
              {dests.map((d) => <option key={d.id} value={d.id}>{d.code} · {d.type}</option>)}
            </Select>
          </Field>
          <Field label="Data del conteggio"><Input type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
      </Card>
      {loc && (
        <Card className="mt-4" pad={false} title="Lotti presenti">
          {rows.loading && !rows.data ? <Loading /> : !list.length ? <Empty>Nessun lotto in questa posizione</Empty> : (
            <table className="w-full text-[13px]">
              <thead><tr><Th>Lotto</Th><Th>Articolo</Th><Th className="text-right">Attesi</Th><Th className="w-36">Contati</Th><Th className="text-right">Differenza</Th></tr></thead>
              <tbody>
                {list.map((r) => {
                  const c = counts[r.lot_id];
                  const d = c === undefined || c === '' ? null : Number(c) - r.pcs;
                  return (
                    <tr key={r.lot_id}>
                      <Td><LotCode code={r.code} /></Td>
                      <Td className="font-mono text-[12.5px]">{r.article_code}</Td>
                      <Td className="text-right num">{n(r.pcs)}</Td>
                      <Td><Input type="number" min={0} value={c ?? ''} onChange={(e) => setCounts({ ...counts, [r.lot_id]: e.target.value })} aria-label={`Contati ${r.code}`} /></Td>
                      <Td className={cx('text-right num font-semibold', d == null ? 'text-ink-3' : d < 0 ? 'text-rust' : d > 0 ? 'text-leaf' : 'text-ink-2')}>{d == null ? '–' : d > 0 ? `+${d}` : d}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3">
            <span className="text-[12px] text-ink-3">{entered.length} conteggi inseriti. I lotti non contati non vengono toccati.</span>
            <Button variant="primary" loading={busy} disabled={!entered.length} onClick={submit}>Registra conteggi</Button>
          </div>
          <div className="px-4 pb-3"><ErrorBox>{error}</ErrorBox></div>
        </Card>
      )}
      {results && (
        <div className="mt-4 space-y-1">
          {results.map((r, i) => (
            <InfoBox key={i} tone={r.ok ? 'leaf' : 'amber'}>{r.code && <b className="mr-1.5 font-mono">{r.code.replace(/^IT-\d{3}-/, '')}</b>}{r.ok ? `attesi ${r.expected}, contati ${r.counted}: ${r.diff === 0 ? 'nessuna differenza' : `rettifica ${r.diff > 0 ? '+' : ''}${r.diff}`}` : r.error}</InfoBox>
          ))}
        </div>
      )}
    </div>
  );
}
