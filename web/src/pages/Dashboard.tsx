import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Lock, ArrowRight, ArrowUpRight, PackagePlus, Sprout, FolderTree, Repeat2, Receipt, ClipboardCheck, Boxes, Bookmark, Euro, Activity, Warehouse as GreenhouseIcon, Sun, TrendingUp, TrendingDown, History, Truck, Ship } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { n, eur, date, OP_LABEL, REASON_LABEL, monthLabel, plural, lotsPlants } from '../lib/format';
import { useFetch, Card, Stat, LotCode, Loading, ErrorBox, Empty, cx, Button, useAction, useToast } from '../components/ui';
import { PotPicker, defaultPotFor } from '../components/LotActions';
import { api } from '../lib/api';
import { WelcomeCard } from '../components/Welcome';
import { PhytoDueCard, ClosedAreas } from './Phyto';

// Palette validata (dataviz): carichi, vendite, scarti
const SERIES = [
  { key: 'carichi', label: 'Carichi', color: '#3f8a55' },
  { key: 'vendite', label: 'Vendite', color: '#3a6fb5' },
  { key: 'scarti', label: 'Scarti', color: '#c9682c' },
] as const;
const SITE_COLORS = ['#1d2220', '#9ccd3f', '#3f8a55', '#c9682c', '#3a6fb5'];
const MON = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const mon = (ym: string) => MON[Number(ym.slice(5, 7)) - 1];

/** Passo "rotondo" per gli assi: 1, 2, 2.5, 5 × 10^n */
function niceStep(x: number) {
  if (x <= 0) return 1;
  const e = 10 ** Math.floor(Math.log10(x));
  const f = x / e;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * e;
}

/** Curva morbida che passa per i punti senza superarli (monotona) */
function smoothPath(pts: [number, number][]) {
  if (pts.length < 2) return '';
  const d = pts.slice(1).map((p, i) => (p[1] - pts[i][1]) / (p[0] - pts[i][0]));
  const m = pts.map((_, i) => (i === 0 ? d[0] : i === pts.length - 1 ? d[i - 1] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2));
  let path = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
    const h = (x1 - x0) / 3;
    path += ` C${x0 + h},${y0 + m[i] * h} ${x1 - h},${y1 - m[i + 1] * h} ${x1},${y1}`;
  }
  return path;
}

/** Riquadro del banner: piante in vivaio negli ultimi 12 mesi e divisione per sede */
function StockPanel({ trend, sites, total }: { trend: { month: string; pcs: number }[]; sites: any[]; total: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 520, H = 132, pad = { l: 6, r: 6, t: 12, b: 22 };
  const max = Math.max(1, ...trend.map((t) => t.pcs));
  const x = (i: number) => pad.l + (i * (W - pad.l - pad.r)) / Math.max(1, trend.length - 1);
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / (max * 1.08));
  const pts = trend.map((t, i) => [x(i), y(t.pcs)] as [number, number]);
  const line = smoothPath(pts);
  const prev = trend.length > 1 ? trend[trend.length - 2].pcs : 0;
  const diff = total - prev;
  const sel = hover ?? trend.length - 1;
  const sum = Math.max(1, sites.reduce((t, s) => t + s.pcs, 0));
  return (
    <div className="glass rounded-[24px] p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="text-[12.5px] font-semibold text-ink-2">Piante in vivaio</div>
          <div className="num mt-0.5 text-[34px] font-extrabold leading-none tracking-[-0.03em]">{n(total)}</div>
        </div>
        {trend.length > 1 && (
          <div className={cx('mt-1 inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-semibold num', diff >= 0 ? 'bg-leaf-soft text-leaf-2' : 'bg-clay-soft text-clay')}>
            {diff >= 0 ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
            {diff >= 0 ? '+' : '−'}{n(Math.abs(diff))} da fine {mon(trend[trend.length - 2].month)}
          </div>
        )}
      </div>
      <div className="relative mx-auto mt-3 max-w-[640px]" onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full overflow-visible" role="img" aria-label={`Piante in vivaio a fine mese, ultimi 12 mesi: oggi ${n(total)}`}>
          <defs>
            <linearGradient id="stockFill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#9ccd3f" stopOpacity="0.45" />
              <stop offset="1" stopColor="#9ccd3f" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={`${line} L${x(trend.length - 1)},${H - pad.b} L${x(0)},${H - pad.b} Z`} fill="url(#stockFill)" />
          <path d={line} fill="none" stroke="#2c5d1a" strokeWidth={2} strokeLinecap="round" />
          <line x1={x(sel)} x2={x(sel)} y1={pad.t - 4} y2={H - pad.b} stroke="#1d2220" strokeOpacity={0.18} strokeDasharray="3 3" />
          <circle cx={x(sel)} cy={y(trend[sel]?.pcs ?? 0)} r={5} fill="#2c5d1a" stroke="#fff" strokeWidth={2} />
          {trend.map((t, i) => (
            <text key={t.month} x={x(i)} y={H - 4} textAnchor={i === 0 ? 'start' : i === trend.length - 1 ? 'end' : 'middle'} fontSize="10.5" fill={i === sel ? '#191d1a' : '#828a84'} fontWeight={i === sel ? 700 : 500}>{mon(t.month)}</text>
          ))}
          {trend.map((t, i) => (
            <rect key={t.month} x={x(i) - (W / trend.length) / 2} y={0} width={W / trend.length} height={H} fill="transparent" onMouseEnter={() => setHover(i)} />
          ))}
        </svg>
        {hover != null && (
          <div className="pointer-events-none absolute -top-2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-night px-2.5 py-1 text-[12px] font-semibold text-white shadow-lg num"
            style={{ left: `${Math.min(88, Math.max(12, (x(hover) / W) * 100))}%` }}>
            {monthLabel(trend[hover].month)} · {n(trend[hover].pcs)} pz
          </div>
        )}
      </div>
      {sites.length > 0 && (
        <div className="mt-4 border-t border-white/70 pt-4">
          <div className="flex h-2 gap-[2px] overflow-hidden rounded-full" aria-hidden>
            {sites.map((s, i) => <div key={s.code} className="h-full first:rounded-l-full last:rounded-r-full" style={{ width: `${(s.pcs / sum) * 100}%`, background: SITE_COLORS[i % SITE_COLORS.length] }} />)}
          </div>
          <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-[12.5px]">
            {sites.map((s, i) => (
              <li key={s.code} className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: SITE_COLORS[i % SITE_COLORS.length] }} />
                <span className="font-bold">{s.code}</span>
                <span className="text-ink-3">{s.name}</span>
                <span className="num font-semibold">{plural(s.pcs, 'pianta', 'piante')}</span>
                <span className="text-ink-3">· {plural(s.lots, 'lotto', 'lotti')}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function MonthlyChart({ rows }: { rows: any[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const [off, setOff] = useState<Set<string>>(new Set());
  const shown = SERIES.filter((s) => !off.has(s.key));
  if (!rows.some((r) => SERIES.some((s) => r[s.key]))) return <Empty>Nessun movimento negli ultimi 12 mesi</Empty>;
  const raw = Math.max(1, ...rows.flatMap((r) => shown.map((s) => r[s.key])));
  const step = niceStep(raw / 4);
  const max = Math.ceil(raw / step) * step;
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);
  const W = 760, H = 270, pad = { l: 46, r: 4, t: 14, b: 40 };
  const gw = (W - pad.l - pad.r) / rows.length;
  const gap = 3;
  const bw = Math.min(18, (gw - 14 - gap * (shown.length - 1)) / Math.max(1, shown.length));
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const base = y(0);
  const bar = (x: number, v: number) => {
    const h = base - y(v);
    if (h <= 0) return '';
    const r = Math.min(bw / 2, h);
    return `M${x},${base} V${base - h + r} A${r},${r} 0 0 1 ${x + bw},${base - h + r} V${base} Z`;
  };
  const toggle = (k: string) => setOff((o) => {
    const nx = new Set(o);
    if (nx.has(k)) nx.delete(k); else if (SERIES.length - nx.size > 1) nx.add(k);
    return nx;
  });
  const cur = rows.length - 1;
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {SERIES.map((s) => {
          const on = !off.has(s.key);
          return (
            <button key={s.key} type="button" aria-pressed={on} onClick={() => toggle(s.key)} title={on ? `Nascondi ${s.label.toLowerCase()}` : `Mostra ${s.label.toLowerCase()}`}
              className={cx('inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[12.5px] font-semibold transition-colors', on ? 'border-line bg-white text-ink hover:bg-paper' : 'border-dashed border-line-strong bg-transparent text-ink-3 hover:text-ink-2')}>
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: on ? s.color : 'transparent', boxShadow: on ? undefined : `inset 0 0 0 1.5px ${s.color}` }} />
              {s.label}
              <span className="num font-medium text-ink-3">{n(rows.reduce((t, r) => t + r[s.key], 0))}</span>
            </button>
          );
        })}
        <div className="ml-auto inline-flex rounded-full bg-paper p-1 text-[12px] font-semibold" role="group" aria-label="Vista">
          {[['Grafico', false], ['Tabella', true]].map(([l, v]) => (
            <button key={l as string} type="button" aria-pressed={table === v} onClick={() => setTable(v as boolean)}
              className={cx('rounded-full px-3 py-1 transition-colors', table === v ? 'bg-white text-ink shadow-sm' : 'text-ink-3 hover:text-ink')}>{l as string}</button>
          ))}
        </div>
      </div>
      {table ? (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] num">
            <thead><tr className="text-left text-[12px] text-ink-3"><th className="py-2 font-semibold">Mese</th>{SERIES.map((s) => <th key={s.key} className="py-2 text-right font-semibold">{s.label}</th>)}</tr></thead>
            <tbody>{rows.map((r) => <tr key={r.month} className="border-t border-line"><td className="py-2 capitalize">{monthLabel(r.month)}</td>{SERIES.map((s) => <td key={s.key} className="py-2 text-right">{r[s.key] ? n(r[s.key]) : '–'}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="relative" onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Pezzi caricati, venduti e scartati per mese, ultimi 12 mesi. La stessa informazione è nella vista Tabella.">
            {ticks.map((t) => (
              <g key={t}>
                <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? '#ccd2c6' : '#e9ece4'} strokeDasharray={t === 0 ? undefined : '2 5'} />
                <text x={pad.l - 10} y={y(t) + 3.5} textAnchor="end" fontSize="10.5" fill="#828a84" className="num">{n(t)}</text>
              </g>
            ))}
            {rows.map((r, i) => {
              const cx0 = pad.l + i * gw;
              const groupW = bw * shown.length + gap * (shown.length - 1);
              const x0 = cx0 + (gw - groupW) / 2;
              const active = hover === i;
              return (
                <g key={r.month}>
                  {active && <rect x={cx0 + 4} y={pad.t - 6} width={gw - 8} height={base - pad.t + 6} rx={14} fill="#eef3e6" />}
                  {shown.map((s, j) => <path key={s.key} d={bar(x0 + j * (bw + gap), r[s.key])} fill={s.color} opacity={hover == null || active ? 1 : 0.45} style={{ transition: 'opacity .15s' }} />)}
                  {i === cur
                    ? <g><rect x={cx0 + gw / 2 - 19} y={H - 30} width={38} height={22} rx={11} fill="#1d2220" /><text x={cx0 + gw / 2} y={H - 15} textAnchor="middle" fontSize="11" fontWeight={700} fill="#fff">{mon(r.month)}</text></g>
                    : <text x={cx0 + gw / 2} y={H - 15} textAnchor="middle" fontSize="11" fontWeight={active ? 700 : 500} fill={active ? '#191d1a' : '#828a84'}>{mon(r.month)}</text>}
                  <rect x={cx0} y={0} width={gw} height={H} fill="transparent" onMouseEnter={() => setHover(i)} />
                </g>
              );
            })}
          </svg>
          {hover != null && (
            <div className={cx('pointer-events-none absolute top-[8%] z-10 min-w-[150px] rounded-xl bg-night px-3.5 py-2.5 text-[12px] text-white shadow-xl', hover >= rows.length / 2 && '-translate-x-full')}
              style={{ left: hover >= rows.length / 2 ? `calc(${((pad.l + hover * gw + 4) / W) * 100}% - 6px)` : `calc(${((pad.l + (hover + 1) * gw - 4) / W) * 100}% + 6px)` }}>
              <div className="mb-1.5 font-semibold capitalize">{monthLabel(rows[hover].month)}</div>
              {SERIES.map((s) => (
                <div key={s.key} className={cx('flex items-center gap-2 num', off.has(s.key) && 'opacity-50')}>
                  <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
                  <span className="text-white/75">{s.label}</span>
                  <span className="ml-auto pl-3 font-semibold">{n(rows[hover][s.key])} pz</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const SCRAP_SHADES = ['#c9682c', '#e0a072', '#8d4520', '#f0cdb2'];

function SectionTitle({ title, sub, actions }: { title: string; sub?: string; actions?: ReactNode }) {
  return (
    <div className="mb-4 mt-12 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-[19px] font-bold tracking-[-0.02em]">{title}</h2>
        {sub && <p className="mt-1 text-[13px] text-ink-3">{sub}</p>}
      </div>
      {actions}
    </div>
  );
}

const greeting = () => {
  const h = new Date().getHours();
  return h < 13 ? 'Buongiorno' : h < 18 ? 'Buon pomeriggio' : 'Buonasera';
};

type QuickAction = { to: string; title: string; text: string; icon: any; perm?: string; tone: string };
const ACTIONS: QuickAction[] = [
  { to: '/carico/acquisto', title: 'Sono arrivate piante', text: 'Registra il DDT del fornitore: nasce il lotto e stampi l\'etichetta.', icon: PackagePlus, perm: 'carico', tone: 'bg-lime text-night' },
  { to: '/carico/talea', title: 'Ho messo talee a radicare', text: 'Crea il lotto delle talee, senza fornitore né documenti.', icon: Sprout, perm: 'carico', tone: 'bg-leaf-soft text-leaf-2' },
  { to: '/magazzino', title: 'Ho spostato o rinvasato', text: 'Apri il magazzino, trova il lotto e scegli l\'azione.', icon: Repeat2, perm: 'sposta', tone: 'bg-sky-soft text-sky' },
  { to: '/vendite', title: 'Ho venduto piante', text: 'Scegli articolo e lotti: il magazzino si scarica da solo.', icon: Receipt, perm: 'vendite', tone: 'bg-clay-soft text-clay' },
  { to: '/inventario', title: 'Ho contato le piante', text: 'Inserisci i conteggi: le differenze diventano rettifiche.', icon: ClipboardCheck, perm: 'rettifiche', tone: 'bg-amber-soft text-amber' },
  { to: '/lotti', title: 'Cerco un lotto', text: 'Giacenza, disponibilità, storia e albero genealogico.', icon: Boxes, tone: 'bg-paper-2 text-ink' },
];

function AreasMap({ areas, sites }: { areas: any[]; sites: any[] }) {
  const max = Math.max(1, ...areas.map((a) => a.pcs));
  return (
    <div className="space-y-5">
      {sites.map((s) => {
        const list = areas.filter((a) => a.site_code === s.code);
        return (
          <div key={s.code}>
            <div className="mb-2 flex items-baseline justify-between">
              <div className="text-[13px] font-bold">{s.code} <span className="font-medium text-ink-3">· {s.name}</span></div>
              <div className="num text-[12.5px] text-ink-3">{lotsPlants(s.lots, s.pcs)}</div>
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-2">
              {list.map((a) => {
                const k = a.pcs / max;
                return (
                  <Link key={a.id} to={`/magazzino?loc=${a.id}`} title={`${a.code}: ${lotsPlants(a.lots, a.pcs)}`}
                    className="group relative overflow-hidden rounded-2xl bg-paper px-3 py-2.5 transition-colors hover:bg-paper-2">
                    <div className="absolute inset-x-0 bottom-0 bg-lime/45 transition-[height]" style={{ height: `${Math.max(a.pcs ? 8 : 0, k * 100)}%` }} />
                    <div className="relative">
                      <div className="flex items-center gap-1 text-[12.5px] font-bold">
                        {a.type === 'terrazza' ? <Sun size={12} className="text-amber" /> : <GreenhouseIcon size={12} className="text-leaf" />}
                        {a.code}
                      </div>
                      <div className="num mt-1 text-[15px] font-bold leading-none">{a.pcs ? n(a.pcs) : '—'}</div>
                      <div className="text-[11px] text-ink-3">{a.lots ? `${a.pcs === 1 ? 'pianta' : 'piante'} in ${plural(a.lots, 'lotto', 'lotti')}` : 'vuota'}</div>
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Lotti aperti con un vaso diverso da quello del codice articolo (R27): solo amministratore */
function PotCheck() {
  const { data, error, loading, reload } = useFetch<any[]>('/lots/pot-check');
  if (loading && !data) return <Card title="Lotti con vaso incoerente"><Loading /></Card>;
  const rows = data ?? [];
  return (
    <Card
      title={rows.length ? `Lotti con vaso incoerente · ${n(rows.length)} ${rows.length === 1 ? 'lotto' : 'lotti'}` : 'Lotti con vaso incoerente'}
      sub="Il vaso registrato deve essere quello del codice articolo (V14 = vaso ø14, C20 = ciotola ø20). La correzione cambia solo il dato del lotto: giacenza e costi restano come sono. Visibile solo all'amministratore."
      pad={!rows.length}
    >
      <ErrorBox>{error}</ErrorBox>
      {rows.length ? (
        <ul className="divide-y divide-line px-5 pb-3">
          {rows.map((l) => <PotFixRow key={l.id} lot={l} onDone={reload} />)}
        </ul>
      ) : !error ? <div className="text-[13.5px] text-leaf-2">Tutti i lotti aperti hanno il vaso giusto.</div> : null}
    </Card>
  );
}

function PotFixRow({ lot, onDone }: { lot: any; onDone: () => void }) {
  const { meta } = useAuth();
  const toast = useToast();
  const [pot, setPot] = useState(() => defaultPotFor(meta?.pots, lot.article_code));
  const { busy, error, run } = useAction();
  const fix = () =>
    run(async () => {
      if (!pot) throw new Error('Scegli il vaso giusto');
      await api(`/lots/${lot.id}/pot`, { body: { pot_material_id: Number(pot) } });
      toast(`Vaso del lotto ${lot.code} corretto`);
      onDone();
    });
  return (
    <li className="grid items-end gap-3 py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,320px)_auto]">
      <div className="min-w-0">
        <Link to={`/lotti/${lot.id}`} className="hover:underline"><LotCode code={lot.code} size="sm" /></Link>
        <div className="text-[13px] text-ink-2">{lot.article_code} · {lot.article_desc} · <span className="num">{n(lot.stock)} pz</span></div>
        <div className="text-[12.5px] text-rust">{lot.problem} (oggi: {lot.pot_desc}).</div>
      </div>
      <PotPicker label="Vaso giusto" articleCode={lot.article_code} value={pot} onChange={setPot} allowEmpty={false} />
      <div className="flex flex-col gap-1">
        <Button variant="primary" loading={busy} disabled={!pot} onClick={fix}>Correggi vaso</Button>
        {error && <span className="text-[12px] text-rust" role="alert">{error}</span>}
      </div>
    </li>
  );
}

/** Contatori del parco macchine (PM §6.3) e di DDT e spedizioni (DDT §6.1): solo per chi ha i permessi, solo se c'è qualcosa */
function HomeAlerts({ fleet, ddt }: { fleet?: any; ddt?: any }) {
  const items: { to: string; icon: ReactNode; title: string; text: string; urgent: boolean }[] = [];
  if (fleet && (fleet.scadute || fleet.preavviso || fleet.urgenti || fleet.fermi))
    items.push({ to: '/parco-macchine/scadenze', icon: <Truck size={18} />, urgent: fleet.scadute > 0 || fleet.urgenti > 0, title: 'Parco macchine',
      text: [fleet.scadute && `${fleet.scadute} scadut${fleet.scadute === 1 ? 'o' : 'i'}`, fleet.preavviso && `${fleet.preavviso} in preavviso`, fleet.urgenti && `${fleet.urgenti} intervent${fleet.urgenti === 1 ? 'o urgente' : 'i urgenti'}`, fleet.fermi && `${fleet.fermi} mezz${fleet.fermi === 1 ? 'o fermo' : 'i fermi'}`].filter(Boolean).join(' · ') });
  if (ddt && (ddt.scaduti || ddt.avvisi))
    items.push({ to: '/spedizioni/scadenze', icon: <Ship size={18} />, urgent: ddt.scaduti > 0, title: 'DDT e spedizioni',
      text: [ddt.scaduti && `${ddt.scaduti} scadut${ddt.scaduti === 1 ? 'o' : 'i'}`, ddt.avvisi && `${ddt.avvisi} in arrivo`].filter(Boolean).join(' · ') });
  if (!items.length) return null;
  return (
    <div className="mb-5 grid gap-3 md:grid-cols-2">
      {items.map((i) => (
        <Link key={i.to} to={i.to} className={cx('flex items-center gap-3 rounded-[20px] px-4 py-3.5 shadow-[var(--shadow-card)] transition-colors', i.urgent ? 'bg-rust-soft hover:bg-rust-soft/70' : 'bg-amber-soft hover:bg-amber-soft/70')}>
          <span className={cx('grid h-9 w-9 place-items-center rounded-full bg-white', i.urgent ? 'text-rust' : 'text-amber')}>{i.icon}</span>
          <span className="min-w-0 flex-1"><span className="block text-[13.5px] font-bold">{i.title}</span><span className="block text-[12.5px] text-ink-2">{i.text}</span></span>
          <ArrowRight size={16} className="text-ink-3" />
        </Link>
      ))}
    </div>
  );
}

export default function Dashboard() {
  const { user, can } = useAuth();
  const { data, error, loading } = useFetch<any>('/dashboard');
  if (loading && !data) return <div className="p-8"><Loading /></div>;
  if (error) return <div className="p-8"><ErrorBox>{error}</ErrorBox></div>;
  const d = data!;
  const scrapTotal = Math.max(1, d.scraps_by_reason.reduce((t: number, s: any) => t + s.qty, 0));
  const totalPcs = d.sites.reduce((t: number, s: any) => t + s.pcs, 0);
  const available = Math.max(0, totalPcs - d.totals.reserved);
  const actions = ACTIONS.filter((a) => !a.perm || can(a.perm));
  const todayLabel = new Date().toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <div className="mx-auto max-w-[1400px] px-4 pb-16 pt-2 sm:px-6 lg:px-8">
      <WelcomeCard />
      {/* Agronomo QA-R2: chi entra in serra lo vede subito */}
      <ClosedAreas className="mb-4" />
      {/* Banner */}
      <section className="hero-bg @container relative overflow-hidden rounded-[28px] p-5 shadow-[var(--shadow-card)] sm:p-8 lg:p-10">
        <div className="grid items-center gap-8 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,420px)] @3xl:gap-10 @5xl:grid-cols-[minmax(0,1fr)_minmax(0,500px)]">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 rounded-full bg-white/70 px-3 py-1 text-[12px] font-semibold capitalize text-ink-2">{todayLabel}</div>
            <h1 className="mt-4 text-[32px] font-extrabold leading-[1.04] tracking-[-0.035em] sm:text-[40px] @5xl:text-[44px]">{greeting()},<br />{user?.full_name.split(' ')[0]}</h1>
            <p className="mt-3 max-w-md text-[14.5px] leading-relaxed text-ink-2">Oggi hai <b className="text-ink">{plural(totalPcs, 'pianta', 'piante')}</b> in <b className="text-ink">{plural(d.totals.open_lots, 'lotto', 'lotti')}</b> {d.totals.open_lots === 1 ? 'aperto' : 'aperti'}{d.blocked.length ? <>, e <Link to="/lotti" className="font-semibold text-rust underline decoration-rust/30 underline-offset-2 hover:decoration-rust">{d.blocked.length === 1 ? '1 è bloccato' : `${d.blocked.length} sono bloccati`}</Link></> : null}.</p>
            <div className="mt-7 grid max-w-[480px] grid-cols-2 gap-3">
              <Link to="/lotti" className="glass group rounded-2xl p-4 transition-colors hover:bg-white/80">
                <div className="flex items-center justify-between text-[12.5px] font-semibold text-ink-2">Disponibili alla vendita <ArrowUpRight size={15} className="text-ink-3 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-ink" /></div>
                <div className="num mt-1.5 text-[26px] font-extrabold leading-none tracking-[-0.03em]">{n(available)}</div>
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-night/10"><div className="h-full rounded-full bg-lime-2" style={{ width: `${totalPcs ? (available / totalPcs) * 100 : 0}%` }} /></div>
                <div className="mt-1.5 text-[11.5px] text-ink-3 num">{n(d.totals.reserved)} prenotati</div>
              </Link>
              <Link to="/movimenti" className="glass group rounded-2xl p-4 transition-colors hover:bg-white/80">
                <div className="flex items-center justify-between text-[12.5px] font-semibold text-ink-2">Ultimi 7 giorni <ArrowUpRight size={15} className="text-ink-3 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-ink" /></div>
                <div className="num mt-1.5 text-[26px] font-extrabold leading-none tracking-[-0.03em]">{n(d.week?.ops ?? 0)}<span className="ml-1.5 text-[13px] font-semibold tracking-normal text-ink-3">operazioni</span></div>
                <div className="mt-3 space-y-0.5 text-[11.5px] text-ink-3 num">
                  <div><b className="text-ink">{n(d.week?.moves ?? 0)}</b> spostamenti</div>
                  <div><b className="text-ink">{n(d.week?.transforms ?? 0)}</b> rinvasi e unioni</div>
                </div>
              </Link>
            </div>
          </div>
          <StockPanel trend={d.trend ?? []} sites={d.sites} total={totalPcs} />
        </div>
      </section>

      {/* Cosa devi fare */}
      <SectionTitle title="Cosa devi fare?" sub="Scegli quello che è successo: ti porto alla pagina giusta." />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {actions.map((a) => (
          <Link key={a.to + a.title} to={a.to} className="group flex items-start gap-4 rounded-[20px] bg-white p-5 shadow-[var(--shadow-card)] transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-[0_2px_4px_rgb(25_29_26/0.04),0_14px_32px_-14px_rgb(25_29_26/0.22)]">
            <span className={cx('flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl', a.tone)}><a.icon size={20} /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14.5px] font-bold">{a.title}</span>
              <span className="mt-1 block text-[12.5px] leading-snug text-ink-3">{a.text}</span>
            </span>
            <ArrowRight size={17} className="mt-1 shrink-0 text-ink-3 transition-transform group-hover:translate-x-0.5 group-hover:text-ink" />
          </Link>
        ))}
      </div>

      {/* Numeri e andamento */}
      <SectionTitle title="Come sta andando" sub="Numeri di oggi e movimenti degli ultimi 12 mesi." />
      <HomeAlerts fleet={d.fleet} ddt={d.ddt} />
      {can('fitosanitario') && <ReorderCard />}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Stat icon={<Boxes size={18} />} label="Lotti aperti" value={n(d.totals.open_lots)} sub={`${d.totals.articles} articoli attivi`} />
        <Stat icon={<Bookmark size={18} />} label="Pezzi prenotati" value={n(d.totals.reserved)} sub="su prenotazioni attive" />
        {d.stock_value != null
          ? <Stat icon={<Euro size={18} />} label="Costo in giacenza" value={eur(d.stock_value)} sub="stima per fare i prezzi" />
          : <Stat icon={<Activity size={18} />} label="Varietà" value={n(d.totals.varieties)} sub="in anagrafica" />}
        <Stat icon={<Lock size={18} />} label="Lotti bloccati" value={d.blocked.length} tone={d.blocked.length ? 'rust' : undefined} sub="non vendibili né spostabili" />
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-3">
        <Card title="Carichi, vendite e scarti" sub="Pezzi al mese. Tocca una voce per nasconderla, passa sopra un mese per i numeri." className="xl:col-span-2">
          <MonthlyChart rows={d.monthly} />
        </Card>
        <Card title="Perché muoiono le piante" sub="Scarti per causale, da inizio anno scorso">
          {d.scraps_by_reason.length ? (
            <>
              <div className="flex items-baseline gap-2">
                <span className="num text-[30px] font-extrabold leading-none tracking-[-0.03em]">{n(scrapTotal)}</span>
                <span className="text-[13px] text-ink-3">pezzi scartati</span>
              </div>
              <div className="mt-4 flex h-2.5 gap-[2px] overflow-hidden rounded-full" aria-hidden>
                {d.scraps_by_reason.map((s: any, i: number) => <div key={s.reason} className="h-full" style={{ width: `${(s.qty / scrapTotal) * 100}%`, background: SCRAP_SHADES[i % SCRAP_SHADES.length] }} />)}
              </div>
              <ul className="mt-5 divide-y divide-line">
                {d.scraps_by_reason.map((s: any, i: number) => (
                  <li key={s.reason} className="flex items-center gap-3 py-3 text-[13.5px]">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: SCRAP_SHADES[i % SCRAP_SHADES.length] }} />
                    <span className="flex-1 font-medium">{REASON_LABEL[s.reason] ?? s.reason}</span>
                    <span className="num w-12 text-right text-ink-3">{Math.round((s.qty / scrapTotal) * 100)}%</span>
                    <span className="num w-16 text-right font-bold">{n(s.qty)} pz</span>
                  </li>
                ))}
              </ul>
            </>
          ) : <Empty>Nessuno scarto</Empty>}
        </Card>
      </div>

      <SectionTitle title="Le tue serre e terrazze" sub="Quante piante ci sono in ogni area. Tocca un'area per aprirla nel magazzino."
        actions={<Link to="/magazzino" className="flex items-center gap-1.5 rounded-full bg-white px-3.5 py-2 text-[12.5px] font-semibold text-ink-2 shadow-[var(--shadow-card)] hover:text-ink"><FolderTree size={14} /> Apri il magazzino</Link>} />
      <Card>
        <AreasMap areas={d.areas} sites={d.sites} />
      </Card>

      <SectionTitle title="Da tenere d'occhio" sub="Lotti da rinvasare, consegne in arrivo e lotti fermi." />
      {d.phyto_due && d.phyto_due.length > 0 && <div className="mb-5"><PhytoDueCard plans={d.phyto_due} /></div>}
      <div className="grid gap-5 xl:grid-cols-3">
        <Card title="Da rinvasare" sub="Lotti con più di 150 giorni e un vaso successivo previsto" pad={false}>
          {d.repot.length ? (
            <ul className="px-3 pb-3">
              {d.repot.map((l: any) => (
                <li key={l.id}>
                  <Link to={`/lotti/${l.id}`} className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 hover:bg-paper">
                    <div>
                      <LotCode code={l.code} size="sm" />
                      <div className="text-[12px] text-ink-3">{l.article_code} <ArrowRight size={11} className="inline" /> {l.next_article}</div>
                    </div>
                    <div className="text-right text-[12px] text-ink-3"><div className="num font-semibold text-ink">{n(l.stock)} pz</div>dal {date(l.birth_date)}</div>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <Empty>Nessun lotto oltre i 150 giorni</Empty>}
        </Card>
        <Card title="Consegne prenotate" sub="Prenotazioni attive, le più vicine prima" pad={false}>
          {d.reservations.length ? (
            <ul className="px-3 pb-3">
              {d.reservations.map((r: any) => (
                <li key={r.id}>
                  <Link to={`/lotti/${r.lot_id}`} className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 hover:bg-paper">
                    <div><div className="text-[13px] font-semibold">{r.customer}</div><LotCode code={r.lot_code} size="sm" /></div>
                    <div className="text-right text-[12px] text-ink-3"><div className="num font-semibold text-ink">{n(r.qty)} pz</div>{date(r.delivery_date)}</div>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <Empty>Nessuna prenotazione attiva</Empty>}
        </Card>
        <Card title="Lotti bloccati" sub="Non si vendono, non si spostano, non si trasformano" pad={false}>
          {d.blocked.length ? (
            <ul className="px-3 pb-3">
              {d.blocked.map((l: any) => (
                <li key={l.id}>
                  <Link to={`/lotti/${l.id}`} className="flex items-start gap-2.5 rounded-xl px-3 py-2 hover:bg-paper">
                    <span className="mt-0.5 flex h-7 w-7 items-center justify-center rounded-full bg-rust-soft text-rust"><Lock size={13} /></span>
                    <div><LotCode code={l.code} size="sm" /><div className="text-[12px] text-ink-2">{l.reason}</div></div>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <Empty>Nessun lotto bloccato</Empty>}
        </Card>
      </div>

      {user?.is_admin && (
        <div className="mt-5">
          <PotCheck />
        </div>
      )}

      <SectionTitle title="Ultime operazioni" sub="Chi ha fatto cosa, in ordine di data."
        actions={<Link to="/movimenti" className="flex items-center gap-1.5 rounded-full bg-white px-3.5 py-2 text-[12.5px] font-semibold text-ink-2 shadow-[var(--shadow-card)] hover:text-ink"><History size={14} /> Storico completo</Link>} />
      <Card pad={false}>
        <ul className="p-2">
          {d.recent.map((o: any) => (
            <li key={o.id} className={cx('flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl px-3 py-2 text-[13px] hover:bg-paper', o.reversed_by && 'opacity-60')}>
              <span className="w-24 text-ink-3 num">{date(o.date)}</span>
              <span className="w-52 font-semibold">{OP_LABEL[o.type] ?? o.type}{o.reversed_by ? ' (annullata)' : ''}</span>
              <span className="flex flex-1 flex-wrap gap-2">
                {[...new Set(o.movements.map((m: any) => m.lot_code))].slice(0, 4).map((c: any) => (
                  <Link key={c} to={`/lotti/${o.movements.find((m: any) => m.lot_code === c).lot_id}`} className="hover:underline"><LotCode code={c} size="sm" /></Link>
                ))}
                {o.customer && <span className="text-ink-2">· {o.customer}</span>}
              </span>
              <span className="text-ink-3">{o.user_name}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

/** Prodotti fitosanitari e concimi sotto la scorta minima di una sede (§6) */
function ReorderCard() {
  const { data } = useFetch<any[]>('/phyto/below-min');
  if (!data?.length) return null;
  return (
    <Card title="Da riordinare" sub="Prodotti sotto la scorta minima della sede" className="mb-4">
      <ul className="grid gap-x-6 gap-y-1.5 text-[13.5px] sm:grid-cols-2">
        {data.map((r) => (
          <li key={`${r.material_id}-${r.site_code}`} className="flex justify-between gap-3">
            <Link to={r.warehouse_code === 'fitosanitari' ? `/quaderno-di-campagna/prodotti/${r.material_id}` : `/materiali/m/${r.material_id}`} className="font-semibold hover:underline">{r.description}</Link>
            <span className="num text-ink-2">{r.site_code}: {String(r.stock).replace('.', ',')} / min {String(r.min).replace('.', ',')} {r.unit}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
