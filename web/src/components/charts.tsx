// Grafici della sezione Costi, con lo stesso linguaggio di quelli della Home (Dashboard.tsx):
// barre arrotondate alla base, tooltip scuro a lato della colonna, legenda a pillole cliccabili, interruttore Grafico/Tabella.
// Regole (skill dataviz): un asse solo, colori fissi per entità, legenda + tabella sempre disponibili.
import { useState, type ReactNode } from 'react';
import { cx } from './ui';

export type Series = { key: string; label: string; color: string };
export type Row = { key: string; label: string; short: string; current?: boolean };

/** Passo "rotondo" per gli assi: 1, 2, 2.5, 5 × 10^n */
export function niceStep(x: number) {
  if (x <= 0) return 1;
  const e = 10 ** Math.floor(Math.log10(x));
  const f = x / e;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * e;
}
const axis = (raw: number, parts = 4) => {
  const step = niceStep(Math.max(raw, 1e-9) / parts);
  const max = Math.max(step, Math.ceil(raw / step) * step);
  return { max, ticks: Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step) };
};
const compact = (v: number) => (v >= 1000 ? `${(v / 1000).toLocaleString('it-IT', { maximumFractionDigits: 1 })}k` : v.toLocaleString('it-IT', { maximumFractionDigits: 2 }));

/** Interruttore Grafico / Tabella */
export function ViewToggle({ table, onChange }: { table: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="inline-flex rounded-full bg-paper p-1 text-[12px] font-semibold" role="group" aria-label="Vista">
      {([['Grafico', false], ['Tabella', true]] as const).map(([l, v]) => (
        <button key={l} type="button" aria-pressed={table === v} onClick={() => onChange(v)}
          className={cx('rounded-full px-3 py-1 transition-colors', table === v ? 'bg-white text-ink shadow-sm' : 'text-ink-3 hover:text-ink')}>{l}</button>
      ))}
    </div>
  );
}

/** Legenda a pillole: tocca per nascondere o mostrare una serie (almeno una resta visibile) */
export function LegendPills({ series, off, onToggle, totals, fmt, extra }: {
  series: Series[]; off: Set<string>; onToggle: (k: string) => void; totals?: Record<string, number>; fmt?: (v: number) => string; extra?: ReactNode;
}) {
  return (
    <>
      {series.map((s) => {
        const on = !off.has(s.key);
        return (
          <button key={s.key} type="button" aria-pressed={on} onClick={() => onToggle(s.key)} title={on ? `Nascondi ${s.label.toLowerCase()}` : `Mostra ${s.label.toLowerCase()}`}
            className={cx('inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[12.5px] font-semibold transition-colors', on ? 'border-line bg-white text-ink hover:bg-paper' : 'border-dashed border-line-strong bg-transparent text-ink-3 hover:text-ink-2')}>
            <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: on ? s.color : 'transparent', boxShadow: on ? undefined : `inset 0 0 0 1.5px ${s.color}` }} />
            {s.label}
            {totals && fmt && <span className="num font-medium text-ink-3">{fmt(totals[s.key] ?? 0)}</span>}
          </button>
        );
      })}
      {extra}
    </>
  );
}

const useToggles = (all: string[]) => {
  const [off, setOff] = useState<Set<string>>(new Set());
  const toggle = (k: string) => setOff((o) => {
    const nx = new Set(o);
    if (nx.has(k)) nx.delete(k); else if (all.length - nx.size > 1) nx.add(k);
    return nx;
  });
  return { off, toggle };
};

/** Tooltip scuro accanto alla colonna (a destra nella prima metà, a sinistra nella seconda) */
function SideTip({ index, count, left, width, W, children }: { index: number; count: number; left: number; width: number; W: number; children: ReactNode }) {
  const right = index >= count / 2;
  return (
    <div className={cx('pointer-events-none absolute top-[6%] z-10 min-w-[170px] rounded-xl bg-night px-3.5 py-2.5 text-[12px] text-white shadow-xl', right && '-translate-x-full')}
      style={{ left: right ? `calc(${(left / W) * 100}% - 6px)` : `calc(${((left + width) / W) * 100}% + 6px)` }}>
      {children}
    </div>
  );
}
const TipRow = ({ color, label, value, dim, hatch }: { color: string; label: string; value: string; dim?: boolean; hatch?: boolean }) => (
  <div className={cx('flex items-center gap-2 num', dim && 'opacity-50')}>
    <span className="h-[3px] w-3 rounded-full" style={{ background: hatch ? 'repeating-linear-gradient(90deg,#fff 0 2px,transparent 2px 4px)' : color }} />
    <span className="text-white/75">{label}</span>
    <span className="ml-auto pl-3 font-semibold">{value}</span>
  </div>
);

const HATCH_ID = 'cost-hatch';
const Hatch = () => (
  <defs>
    <pattern id={HATCH_ID} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <rect width="6" height="6" fill="#f1f3ee" />
      <line x1="0" y1="0" x2="0" y2="6" stroke="#828a84" strokeWidth="2" />
    </pattern>
  </defs>
);
export const HatchSwatch = () => <span className="h-2.5 w-2.5 rounded-[3px] ring-1 ring-ink-3/50" style={{ background: 'repeating-linear-gradient(45deg,#828a84 0 1.5px,#f1f3ee 1.5px 4px)' }} />;

/**
 * Barre per mese: impilate (voci) o affiancate (sedi). `extra` aggiunge in cima un segmento tratteggiato (es. spese previste).
 */
export function BarChart({ rows, series, get, stacked, extra, fmt, ariaLabel, emptyText, highlight, firstCol = 'Mese' }: {
  rows: Row[]; series: Series[]; get: (row: string, s: string) => number; stacked?: boolean;
  extra?: { label: string; get: (row: string) => number }; fmt: (v: number) => string; ariaLabel: string; emptyText: string;
  highlight?: string | null; firstCol?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const keys = [...series.map((s) => s.key), ...(extra ? ['__extra'] : [])];
  const { off, toggle } = useToggles(keys);
  const shown = series.filter((s) => !off.has(s.key));
  const showExtra = !!extra && !off.has('__extra');
  const ex = (r: string) => (showExtra ? Math.max(0, extra!.get(r)) : 0);
  const totals = Object.fromEntries(series.map((s) => [s.key, rows.reduce((t, r) => t + get(r.key, s.key), 0)]));
  if (extra) totals.__extra = rows.reduce((t, r) => t + extra.get(r.key), 0);
  const any = rows.some((r) => series.some((s) => get(r.key, s.key)) || (extra && extra.get(r.key)));
  const raw = Math.max(0, ...rows.map((r) => (stacked ? shown.reduce((t, s) => t + Math.max(0, get(r.key, s.key)), 0) + ex(r.key) : Math.max(0, ...shown.map((s) => get(r.key, s.key))))));
  const { max, ticks } = axis(raw);
  const W = 760, H = 268, pad = { l: 52, r: 4, t: 14, b: 40 };
  const gw = (W - pad.l - pad.r) / Math.max(1, rows.length);
  const gap = 2;
  const n = stacked ? 1 : Math.max(1, shown.length);
  const bw = Math.min(stacked ? 30 : 16, (gw - 12 - gap * (n - 1)) / n);
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const base = y(0);
  /** Rettangolo con angoli superiori arrotondati solo se è il pezzo più alto */
  const seg = (x: number, y0: number, y1: number, top: boolean) => {
    const h = y0 - y1;
    if (h <= 0.3) return '';
    const r = top ? Math.min(4, bw / 2, h) : 0;
    return `M${x},${y0} V${y1 + r} ${r ? `A${r},${r} 0 0 1 ${x + r},${y1} H${x + bw - r} A${r},${r} 0 0 1 ${x + bw},${y1 + r}` : `H${x + bw}`} V${y0} Z`;
  };
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <LegendPills series={series} off={off} onToggle={toggle} totals={totals} fmt={fmt}
          extra={extra && (
            <button type="button" aria-pressed={showExtra} onClick={() => toggle('__extra')}
              className={cx('inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[12.5px] font-semibold transition-colors', showExtra ? 'border-line bg-white text-ink hover:bg-paper' : 'border-dashed border-line-strong text-ink-3')}>
              <HatchSwatch />{extra.label}<span className="num font-medium text-ink-3">{fmt(totals.__extra)}</span>
            </button>
          )} />
        <div className="ml-auto"><ViewToggle table={table} onChange={setTable} /></div>
      </div>
      {!any ? <div className="py-10 text-center text-sm text-ink-3">{emptyText}</div> : table ? (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] num">
            <thead><tr className="text-left text-[12px] text-ink-3">
              <th className="py-2 font-semibold">{firstCol}</th>
              {series.map((s) => <th key={s.key} className="py-2 pl-3 text-right font-semibold">{s.label}</th>)}
              {stacked && <th className="py-2 pl-3 text-right font-semibold">Totale</th>}
              {extra && <th className="py-2 pl-3 text-right font-semibold">{extra.label}</th>}
            </tr></thead>
            <tbody>{rows.map((r) => {
              const tot = series.reduce((t, s) => t + get(r.key, s.key), 0);
              return (
                <tr key={r.key} className="border-t border-line">
                  <td className="py-2 capitalize">{r.label}</td>
                  {series.map((s) => <td key={s.key} className="py-2 pl-3 text-right">{get(r.key, s.key) ? fmt(get(r.key, s.key)) : '–'}</td>)}
                  {stacked && <td className="py-2 pl-3 text-right font-semibold">{tot ? fmt(tot) : '–'}</td>}
                  {extra && <td className="py-2 pl-3 text-right text-ink-2">{extra.get(r.key) ? fmt(extra.get(r.key)) : '–'}</td>}
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      ) : (
        <div className="-mx-1 overflow-x-auto px-1 scroll-thin">
        <div className="relative min-w-[600px] sm:min-w-0" onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${ariaLabel} La stessa informazione è nella vista Tabella.`}>
            <Hatch />
            {ticks.map((t) => (
              <g key={t}>
                <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? '#ccd2c6' : '#e9ece4'} strokeDasharray={t === 0 ? undefined : '2 5'} />
                <text x={pad.l - 10} y={y(t) + 3.5} textAnchor="end" fontSize="10.5" fill="#828a84" className="num">{compact(t)} €</text>
              </g>
            ))}
            {rows.map((r, i) => {
              const cx0 = pad.l + i * gw;
              const active = hover === i;
              const fade = hover != null && !active ? 0.45 : 1;
              let marks: ReactNode;
              if (stacked) {
                const x0 = cx0 + (gw - bw) / 2;
                let acc = 0;
                const vals = shown.map((s) => ({ s, v: Math.max(0, get(r.key, s.key)) })).filter((p) => p.v > 0);
                const e = ex(r.key);
                marks = (
                  <g opacity={fade} style={{ transition: 'opacity .15s' }}>
                    {vals.map(({ s, v }, j) => {
                      const y0 = y(acc), y1 = y(acc + v);
                      acc += v;
                      const top = j === vals.length - 1 && e <= 0;
                      // 2px di stacco tra i segmenti (colore della superficie)
                      return <path key={s.key} d={seg(x0, j === 0 ? y0 : y0 - 1, y1 + (top ? 0 : 1), top)} fill={s.color} />;
                    })}
                    {e > 0 && <path d={seg(x0, acc > 0 ? y(acc) - 1 : y(acc), y(acc + e), true)} fill={`url(#${HATCH_ID})`} stroke="#828a84" strokeWidth={1} />}
                  </g>
                );
              } else {
                const groupW = bw * shown.length + gap * (shown.length - 1);
                const x0 = cx0 + (gw - groupW) / 2;
                marks = shown.map((s, j) => (
                  <path key={s.key} d={seg(x0 + j * (bw + gap), base, y(Math.max(0, get(r.key, s.key))), true)} fill={s.color}
                    opacity={hover != null ? fade : highlight && highlight !== s.key ? 0.35 : 1} style={{ transition: 'opacity .15s' }} />
                ));
              }
              return (
                <g key={r.key}>
                  {active && <rect x={cx0 + 3} y={pad.t - 6} width={gw - 6} height={base - pad.t + 6} rx={12} fill="#eef3e6" />}
                  {marks}
                  {r.current
                    ? <g><rect x={cx0 + gw / 2 - 19} y={H - 30} width={38} height={22} rx={11} fill="#1d2220" /><text x={cx0 + gw / 2} y={H - 15} textAnchor="middle" fontSize="11" fontWeight={700} fill="#fff">{r.short}</text></g>
                    : <text x={cx0 + gw / 2} y={H - 15} textAnchor="middle" fontSize="11" fontWeight={active ? 700 : 500} fill={active ? '#191d1a' : '#828a84'}>{r.short}</text>}
                  <rect x={cx0} y={0} width={gw} height={H} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
                </g>
              );
            })}
          </svg>
          {hover != null && (
            <SideTip index={hover} count={rows.length} left={pad.l + hover * gw + 4} width={gw - 8} W={W}>
              <div className="mb-1.5 font-semibold capitalize">{rows[hover].label}</div>
              {series.map((s) => <TipRow key={s.key} color={s.color} label={s.label} value={fmt(get(rows[hover].key, s.key))} dim={off.has(s.key)} />)}
              {stacked && <div className="mt-1.5 border-t border-white/15 pt-1.5"><TipRow color="transparent" label="Totale" value={fmt(series.reduce((t, s) => t + get(rows[hover].key, s.key), 0))} /></div>}
              {extra && extra.get(rows[hover].key) > 0 && <TipRow color="#fff" hatch label={extra.label} value={fmt(extra.get(rows[hover].key))} dim={!showExtra} />}
            </SideTip>
          )}
        </div>
        </div>
      )}
    </div>
  );
}

/** Linee per mese (es. costo per pianta per sede). I mesi senza dato restano vuoti, la linea si interrompe. */
export function LineChart({ rows, series, get, fmt, ariaLabel, emptyText, highlight }: {
  rows: Row[]; series: Series[]; get: (row: string, s: string) => number | null; fmt: (v: number) => string; ariaLabel: string; emptyText: string; highlight?: string | null;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const { off, toggle } = useToggles(series.map((s) => s.key));
  const shown = series.filter((s) => !off.has(s.key));
  const vals = rows.flatMap((r) => shown.map((s) => get(r.key, s.key))).filter((v): v is number => v != null);
  const { max, ticks } = axis(Math.max(0, ...vals), 4);
  const W = 760, H = 268, pad = { l: 58, r: 14, t: 14, b: 40 };
  const gw = (W - pad.l - pad.r) / Math.max(1, rows.length);
  const x = (i: number) => pad.l + i * gw + gw / 2;
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const path = (s: Series) => {
    let d = '';
    let pen = false;
    rows.forEach((r, i) => {
      const v = get(r.key, s.key);
      if (v == null) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${x(i)},${y(v)} `;
      pen = true;
    });
    return d;
  };
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <LegendPills series={series} off={off} onToggle={toggle} />
        <div className="ml-auto"><ViewToggle table={table} onChange={setTable} /></div>
      </div>
      {!vals.length && !table ? <div className="py-10 text-center text-sm text-ink-3">{emptyText}</div> : table ? (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] num">
            <thead><tr className="text-left text-[12px] text-ink-3"><th className="py-2 font-semibold">Mese</th>{series.map((s) => <th key={s.key} className="py-2 pl-3 text-right font-semibold">{s.label}</th>)}</tr></thead>
            <tbody>{rows.map((r) => <tr key={r.key} className="border-t border-line"><td className="py-2 capitalize">{r.label}</td>{series.map((s) => { const v = get(r.key, s.key); return <td key={s.key} className="py-2 pl-3 text-right">{v == null ? '–' : fmt(v)}</td>; })}</tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="-mx-1 overflow-x-auto px-1 scroll-thin">
        <div className="relative min-w-[600px] sm:min-w-0" onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${ariaLabel} La stessa informazione è nella vista Tabella.`}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? '#ccd2c6' : '#e9ece4'} strokeDasharray={t === 0 ? undefined : '2 5'} />
                <text x={pad.l - 10} y={y(t) + 3.5} textAnchor="end" fontSize="10.5" fill="#828a84" className="num">{fmt(t)}</text>
              </g>
            ))}
            {hover != null && <line x1={x(hover)} x2={x(hover)} y1={pad.t - 4} y2={H - pad.b} stroke="#1d2220" strokeOpacity={0.2} strokeDasharray="3 3" />}
            {shown.map((s) => (
              <g key={s.key} opacity={highlight && highlight !== s.key ? 0.35 : 1}>
                <path d={path(s)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                {rows.map((r, i) => {
                  const v = get(r.key, s.key);
                  if (v == null) return null;
                  const prev = i > 0 ? get(rows[i - 1].key, s.key) : null;
                  const next = i < rows.length - 1 ? get(rows[i + 1].key, s.key) : null;
                  const lonely = prev == null && next == null;
                  return (hover === i || lonely) ? <circle key={r.key} cx={x(i)} cy={y(v)} r={4.5} fill={s.color} stroke="#fff" strokeWidth={2} /> : null;
                })}
              </g>
            ))}
            {rows.map((r, i) => (
              <g key={r.key}>
                {r.current
                  ? <g><rect x={x(i) - 19} y={H - 30} width={38} height={22} rx={11} fill="#1d2220" /><text x={x(i)} y={H - 15} textAnchor="middle" fontSize="11" fontWeight={700} fill="#fff">{r.short}</text></g>
                  : <text x={x(i)} y={H - 15} textAnchor="middle" fontSize="11" fontWeight={hover === i ? 700 : 500} fill={hover === i ? '#191d1a' : '#828a84'}>{r.short}</text>}
                <rect x={x(i) - gw / 2} y={0} width={gw} height={H} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
              </g>
            ))}
          </svg>
          {hover != null && (
            <SideTip index={hover} count={rows.length} left={x(hover) - gw / 2 + 4} width={gw - 8} W={W}>
              <div className="mb-1.5 font-semibold capitalize">{rows[hover].label}</div>
              {series.map((s) => { const v = get(rows[hover].key, s.key); return <TipRow key={s.key} color={s.color} label={s.label} value={v == null ? 'nessun dato' : fmt(v)} dim={off.has(s.key)} />; })}
            </SideTip>
          )}
        </div>
        </div>
      )}
    </div>
  );
}
