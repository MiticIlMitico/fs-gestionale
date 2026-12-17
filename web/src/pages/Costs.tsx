// Sezione Costi (Fase 3): spese mese per mese, situazione ad oggi, grafici, spese previste, ripartizione spiegata.
import { useMemo, useState, useEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Calculator, CalendarClock, AlertTriangle, Undo2, CheckCircle2, ChevronDown, Ruler, ArrowUpRight } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api } from '../lib/api';
import { n, eur, eur3, date, dateTime } from '../lib/format';
import { useFetch, PageHeader, Card, Field, Input, Select, Button, ErrorBox, useAction, useToast, Th, Td, Loading, Empty, LotCode, InfoBox, cx, RequiredNote, Modal } from '../components/ui';
import { BarChart, LineChart, type Series, type Row } from '../components/charts';

// Palette validata con lo script della skill dataviz (light, superficie bianca, coppie adiacenti):
// voci ambra/blu/verde/viola → tutti i controlli passano; ambra sotto 3:1 → legenda e vista tabella sempre presenti.
const VOCI: Series[] = [
  { key: 'luce', label: 'Luce', color: '#c9952a' },
  { key: 'acqua', label: 'Acqua', color: '#3a6fb5' },
  { key: 'manodopera', label: 'Manodopera', color: '#3f8a55' },
  { key: 'altro', label: 'Altro', color: '#9b6bc0' },
  // Parco macchine: arriva dalla chiusura trimestrale, non si inserisce a mano (PM-R25). Colore verificato per daltonismo contro gli altri quattro
  { key: 'mezzi', label: 'Mezzi', color: '#1f4e5f' },
];
// Sedi: verde acqua / arancio / indaco, validate su tutte le coppie (servono anche per le linee), contrasto ≥ 3:1
const SITE_COLORS = ['#1a9a8e', '#c9682c', '#5a4fcf'];
const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const MON = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const monthLong = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const addMonths = (ym: string, k: number) => {
  const t = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + k;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};
const monthsOf = (y: number) => Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`);
const pct = (v: number) => `${v.toLocaleString('it-IT', { maximumFractionDigits: 1 })}%`;
const STATE: Record<string, { label: string; cls: string }> = {
  sostenuta: { label: 'Sostenuta', cls: 'bg-leaf-soft text-leaf-2' },
  prevista: { label: 'Prevista', cls: 'bg-amber-soft text-amber' },
  sostituita: { label: 'Prevista → sostenuta', cls: 'bg-paper-2 text-ink-3' },
  stornata: { label: 'Stornata', cls: 'bg-paper-2 text-ink-3' },
  storno: { label: 'Storno', cls: 'bg-rust-soft text-rust' },
};

type Overview = {
  today: string; current_month: string; year: number; years: number[]; method: string;
  sites: { code: string; name: string }[];
  costs: any[];
  monthly: { site: string; month: string; voce: string; sostenuta: number; prevista: number }[];
  plants: { site: string; month: string; avg_plants: number; piece_days: number; days: number }[];
  incidence: { site: string; indirect: number; total: number }[];
  pending: { site: string; month: string; label: string; total: number; allocated: number; diff: number; never: boolean }[];
  runs: any[];
  sqm_missing: { id: number; site_code: string; code: string; type: string; name: string | null }[];
};

export default function Costs() {
  const { can } = useAuth();
  const [year, setYear] = useState<number | null>(null);
  const { data, loading, error, reload } = useFetch<Overview>('/costs/overview', year ? { year } : undefined);
  const [site, setSite] = useState<string>('all');
  const [modal, setModal] = useState<null | { kind: 'new' } | { kind: 'settle'; cost: any } | { kind: 'reverse'; cost: any }>(null);
  const [allocReq, setAllocReq] = useState<{ site: string; from: string; to: string; n: number } | null>(null);
  const editor = can('costi_indiretti');

  if (!data) {
    return (
      <div className="mx-auto max-w-[1300px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
        <Header editor={editor} onNew={() => setModal({ kind: 'new' })} />
        {loading ? <Loading /> : <ErrorBox>{error}</ErrorBox>}
      </div>
    );
  }
  const sel = site === 'all' ? data.sites.map((s) => s.code) : [site];
  const siteName = site === 'all' ? 'tutte le sedi' : site;
  const goAllocate = (s: string, from: string, to: string) => {
    setAllocReq({ site: s, from, to, n: Date.now() });
    setTimeout(() => document.getElementById('ripartizione')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
  };

  return (
    <div className="mx-auto max-w-[1300px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
      <Header editor={editor} onNew={() => setModal({ kind: 'new' })} />

      {/* Filtri: valgono per tutto ciò che sta sotto */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div className="inline-flex max-w-full gap-1 overflow-x-auto rounded-full bg-white/70 p-1 scroll-thin" role="group" aria-label="Sede">
          {[{ code: 'all', label: 'Tutte le sedi' }, ...data.sites.map((s) => ({ code: s.code, label: s.code }))].map((s) => (
            <button key={s.code} type="button" aria-pressed={site === s.code} onClick={() => setSite(s.code)}
              className={cx('whitespace-nowrap rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition-colors', site === s.code ? 'bg-night text-white' : 'text-ink-2 hover:bg-white')}>{s.label}</button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-[13px] font-semibold text-ink-2">
          Anno dei grafici
          <Select className="w-28" value={data.year} onChange={(e) => setYear(Number(e.target.value))}>
            {data.years.map((y) => <option key={y} value={y}>{y}</option>)}
          </Select>
        </label>
        {loading && <span className="text-[12px] text-ink-3">Aggiornamento…</span>}
      </div>

      <Pending data={data} sel={sel} editor={editor} onAllocate={goAllocate} />

      <h2 className="mb-3 mt-6 text-[17px] font-bold tracking-[-0.02em]">Situazione ad oggi <span className="text-[13px] font-medium text-ink-3">· {date(data.today)} · {siteName}</span></h2>
      <Kpis data={data} sel={sel} />

      <div className={cx('mt-6 space-y-4 transition-opacity', loading && 'opacity-60')}>
        <Card title={`Spese per mese e per voce · ${data.year}`} sub="Spese sostenute per mese di competenza: una bolletta di due mesi pesa metà su ciascuno. In tratteggio le previste. Tocca una voce per nasconderla.">
          <BarChart
            stacked rows={monthRows(data)} series={VOCI} fmt={eur}
            get={(m, v) => sum(data.monthly, (x) => x.month === m && x.voce === v && sel.includes(x.site), 'sostenuta')}
            extra={{ label: 'Previste', get: (m) => sum(data.monthly, (x) => x.month === m && sel.includes(x.site), 'prevista') }}
            ariaLabel={`Spese indirette per mese e per voce nel ${data.year}, ${siteName}.`} emptyText={`Nessuna spesa nel ${data.year}`}
          />
        </Card>
        <div className="grid gap-4 xl:grid-cols-2">
          <Card title="Confronto tra sedi" sub={`Spese sostenute per mese, ${data.year}.${site !== 'all' ? ` In evidenza ${site}.` : ''}`}>
            <BarChart
              rows={monthRows(data)} series={siteSeries(data)} fmt={eur} highlight={site === 'all' ? null : site}
              get={(m, s) => sum(data.monthly, (x) => x.month === m && x.site === s, 'sostenuta')}
              ariaLabel={`Spese sostenute per sede e per mese nel ${data.year}.`} emptyText={`Nessuna spesa nel ${data.year}`}
            />
          </Card>
          <Card title="Costo indiretto per pianta al mese" sub="Spese sostenute del mese ÷ piante presenti in media nel mese. Solo mesi chiusi.">
            <LineChart
              rows={monthRows(data)} series={siteSeries(data)} fmt={eur3} highlight={site === 'all' ? null : site}
              get={(m, s) => perPlant(data, [s], m)}
              ariaLabel={`Costo indiretto per pianta al mese per sede nel ${data.year}.`} emptyText="Servono spese sostenute e piante presenti in un mese chiuso"
            />
          </Card>
        </div>
      </div>

      <Planned data={data} sel={sel} editor={editor} onSettle={(c) => setModal({ kind: 'settle', cost: c })} />
      <Register data={data} sel={sel} editor={editor} onReverse={(c) => setModal({ kind: 'reverse', cost: c })} onSettle={(c) => setModal({ kind: 'settle', cost: c })} />
      <Allocation data={data} editor={editor} request={allocReq} defaultSite={site === 'all' ? data.sites[0]?.code : site} onDone={reload} />
      <MethodCard data={data} onDone={reload} />

      {modal?.kind === 'new' && <NewCost sites={data.sites} defaultSite={site === 'all' ? data.sites[0]?.code : site} month={data.current_month} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />}
      {modal?.kind === 'settle' && <Settle cost={modal.cost} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />}
      {modal?.kind === 'reverse' && <Reverse cost={modal.cost} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />}
    </div>
  );
}

// ------------------------------------------------------------ calcoli (solo lettura: niente si salva)

const sum = <T,>(rows: T[], f: (x: T) => boolean, k: keyof T) => rows.reduce((t, x) => (f(x) ? t + Number(x[k]) : t), 0);
const monthRows = (d: Overview): Row[] => monthsOf(d.year).map((m) => ({ key: m, label: monthLong(m), short: MON[Number(m.slice(5, 7)) - 1], current: m === d.current_month }));
const siteSeries = (d: Overview): Series[] => d.sites.map((s, i) => ({ key: s.code, label: s.code, color: SITE_COLORS[i % SITE_COLORS.length] }));
/** € per pianta nel mese = spese sostenute ÷ piante medie presenti (null se manca uno dei due) */
function perPlant(d: Overview, sites: string[], m: string): number | null {
  const plants = sum(d.plants, (p) => p.month === m && sites.includes(p.site), 'avg_plants');
  const cost = sum(d.monthly, (x) => x.month === m && sites.includes(x.site), 'sostenuta');
  return plants > 0 && cost > 0 ? cost / plants : null;
}

// ------------------------------------------------------------ intestazione

function Header({ editor, onNew }: { editor: boolean; onNew: () => void }) {
  return (
    <PageHeader
      icon={<Calculator size={21} />}
      title="Costi"
      sub="Quanto costa produrre una pianta: serve a fare i prezzi, non a calcolare il margine esatto di ogni lotto."
      actions={editor ? <Button variant="primary" icon={<Plus size={15} />} onClick={onNew}>Nuova spesa</Button> : undefined}
      help={<ol>
        <li><b>I costi diretti si registrano da soli</b>: il prezzo d'acquisto al ricevimento e i vasi a ogni rinvaso.</li>
        <li><b>Le spese di luce, acqua e manodopera</b> si inseriscono per sede e <b>mese di competenza</b>. Una bolletta di due o tre mesi si inserisce una volta sola con il periodo «da – a»: si divide in parti uguali sui mesi.</li>
        <li>Una spesa che sai già che arriverà (es. l'acqua di gennaio) si inserisce come <b>prevista</b>: compare tra le scadenze ma non pesa sui lotti. Quando arriva la bolletta premi <b>Segna come sostenuta</b> e scrivi l'importo vero.</li>
        <li>A mese finito premi <b>Ripartisci</b>: le spese sostenute del mese si dividono sulle piante presenti in quella sede, per <b>pezzi × giorni</b>. Se poi cambia qualcosa, il ricalcolo registra solo la differenza.</li>
        <li>Il costo per pianta di ogni lotto lo trovi nella sua scheda, sezione <b>Costi</b>. Terriccio, concimi e fitosanitari non entrano nel costo.</li>
      </ol>}
    />
  );
}

// ------------------------------------------------------------ avviso mesi da ripartire (punto 5)

function Pending({ data, sel, editor, onAllocate }: { data: Overview; sel: string[]; editor: boolean; onAllocate: (s: string, from: string, to: string) => void }) {
  const rows = data.pending.filter((p) => sel.includes(p.site));
  if (!rows.length) return null;
  const bySite = data.sites.map((s) => ({ site: s.code, rows: rows.filter((r) => r.site === s.code) })).filter((g) => g.rows.length);
  return (
    <div className="mt-4 rounded-[20px] bg-amber-soft px-5 py-4 text-amber" role="status">
      <div className="flex items-start gap-3">
        <AlertTriangle size={18} className="mt-0.5 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-bold">{rows.length === 1 ? 'Un mese chiuso ha spese non ancora ripartite sui lotti' : `${rows.length} mesi chiusi hanno spese non ancora ripartite sui lotti`}</div>
          <p className="mt-0.5 text-[12.5px]">Finché non le ripartisci, il costo per pianta dei lotti è più basso del vero.</p>
          <ul className="mt-2.5 space-y-2">
            {bySite.map((g) => (
              <li key={g.site} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px] text-ink">
                <span className="font-bold">{g.site}</span>
                {g.rows.map((r) => (
                  <span key={r.month} className="num rounded-full bg-white/80 px-2.5 py-0.5">
                    <span className="capitalize">{monthLong(r.month)}</span>: {r.never ? `${eur(r.total)} da ripartire` : `${r.diff > 0 ? '+' : '−'}${eur(Math.abs(r.diff))} da ricalcolare`}
                  </span>
                ))}
                {editor && <Button size="sm" variant="secondary" onClick={() => onAllocate(g.site, g.rows[0].month, g.rows[g.rows.length - 1].month)}>Ripartisci {g.site}</Button>}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ KPI (punto 2)

function Kpi({ label, value, sub, children }: { label: string; value: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col rounded-[20px] bg-white px-5 py-4 shadow-[var(--shadow-card)]">
      <div className="text-[12.5px] font-semibold text-ink-2">{label}</div>
      <div className="num mt-1 text-[26px] font-extrabold leading-tight tracking-[-0.02em]">{value}</div>
      {sub && <div className="mt-0.5 text-[12px] text-ink-3">{sub}</div>}
      {children && <div className="mt-3 border-t border-line pt-2.5">{children}</div>}
    </div>
  );
}
const SiteLines = ({ items }: { items: { site: string; value: string; note?: string }[] }) => (
  <ul className="space-y-1 text-[12.5px]">
    {items.map((x) => (
      <li key={x.site} className="flex items-baseline gap-2">
        <span className="font-bold">{x.site}</span>
        <span className="num ml-auto font-semibold">{x.value}</span>
        {x.note && <span className="num text-[11.5px] text-ink-3">{x.note}</span>}
      </li>
    ))}
  </ul>
);

function Kpis({ data, sel }: { data: Overview; sel: string[] }) {
  const cur = data.current_month;
  const y = Number(cur.slice(0, 4));
  const ytdMonths = monthsOf(y).filter((m) => m <= cur);
  const prevMonths = ytdMonths.map((m) => `${y - 1}${m.slice(4)}`);
  const spent = (sites: string[], months: string[], k: 'sostenuta' | 'prevista' = 'sostenuta') => sum(data.monthly, (x) => months.includes(x.month) && sites.includes(x.site), k);
  const many = sel.length > 1;
  const curSpent = spent(sel, [cur]);
  const curPlanned = spent(sel, [cur], 'prevista');
  const ytd = spent(sel, ytdMonths);
  const hasPrev = data.monthly.some((x) => prevMonths.includes(x.month) && sel.includes(x.site) && x.sostenuta);
  const ytdPrev = spent(sel, prevMonths);
  // € per pianta al mese, da inizio anno: somma spese ÷ somma piante medie dei mesi chiusi con spese
  const closed = ytdMonths.filter((m) => m < cur);
  const ppm = (sites: string[]) => {
    const ms = closed.filter((m) => perPlant(data, sites, m) != null);
    const c = ms.reduce((t, m) => t + spent(sites, [m]), 0);
    const p = ms.reduce((t, m) => t + sum(data.plants, (x) => x.month === m && sites.includes(x.site), 'avg_plants'), 0);
    return { value: p > 0 ? c / p : null, months: ms };
  };
  const all = ppm(sel);
  const last = all.months[all.months.length - 1];
  const inc = data.incidence.filter((x) => sel.includes(x.site));
  const ind = inc.reduce((t, x) => t + x.indirect, 0);
  const tot = inc.reduce((t, x) => t + x.total, 0);
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Kpi label={`Speso a ${monthLong(cur)}`} value={eur(curSpent)} sub={curPlanned ? `+ ${eur(curPlanned)} di spese previste nel mese` : 'Nessuna spesa prevista nel mese'}>
        {many && <SiteLines items={sel.map((s) => ({ site: s, value: eur(spent([s], [cur])), note: spent([s], [cur], 'prevista') ? `+ ${eur(spent([s], [cur], 'prevista'))} prev.` : undefined }))} />}
      </Kpi>
      <Kpi label={`Da inizio ${y}`} value={eur(ytd)}
        sub={hasPrev
          ? <span className={ytd >= ytdPrev ? 'text-clay' : 'text-leaf-2'}>{ytd >= ytdPrev ? '+' : '−'}{eur(Math.abs(ytd - ytdPrev))} ({ytdPrev ? pct(((ytd - ytdPrev) / ytdPrev) * 100) : '–'}) rispetto a gen–{MON[Number(cur.slice(5, 7)) - 1]} {y - 1}</span>
          : `Nessun dato del ${y - 1} per il confronto`}>
        {many && <SiteLines items={sel.map((s) => ({ site: s, value: eur(spent([s], ytdMonths)) }))} />}
      </Kpi>
      <Kpi label="Costo indiretto per pianta al mese" value={all.value == null ? '–' : eur3(all.value)}
        sub={all.value == null ? 'Serve almeno un mese chiuso con spese e piante' : `Media ${all.months.length === 1 ? 'di 1 mese' : `di ${all.months.length} mesi`} chiusi del ${y}${last ? ` · ${MON[Number(last.slice(5, 7)) - 1]}: ${eur3(perPlant(data, sel, last))}` : ''}`}>
        {many && <SiteLines items={sel.map((s) => { const v = ppm([s]).value; return { site: s, value: v == null ? '–' : eur3(v) }; })} />}
      </Kpi>
      <Kpi label="Peso degli indiretti sui lotti aperti" value={tot > 0 ? pct((ind / tot) * 100) : '–'}
        sub={tot > 0 ? `${eur(ind)} su ${eur(tot)} di costi entrati nei lotti aperti` : 'Nessun costo sui lotti aperti'}>
        {many && <SiteLines items={inc.map((x) => ({ site: x.site, value: x.total > 0 ? pct((x.indirect / x.total) * 100) : '–' }))} />}
        <p className="mt-1.5 text-[11px] leading-snug text-ink-3">Le quote passate da un lotto padre con il rinvaso contano come «ereditato», non come indiretti.</p>
      </Kpi>
    </div>
  );
}

// ------------------------------------------------------------ spese previste e scadenze (punto 4)

function Planned({ data, sel, editor, onSettle }: { data: Overview; sel: string[]; editor: boolean; onSettle: (c: any) => void }) {
  const [day, setDay] = useState<string | null>(null);
  const open = data.costs.filter((c) => c.state === 'prevista' && sel.includes(c.site_code)).sort((a, b) => a.due.localeCompare(b.due));
  const shown = day ? open.filter((c) => c.due === day) : open;
  const cal = [0, 1, 2].map((k) => addMonths(data.current_month, k));
  const byDay = new Map<string, any[]>();
  open.forEach((c) => byDay.set(c.due, [...(byDay.get(c.due) ?? []), c]));
  return (
    <Card title="Spese previste e prossime scadenze" sub="Le previste servono a non dimenticare le bollette in arrivo: non pesano sui lotti finché non le segni come sostenute." className="mt-6">
      {!open.length ? <Empty icon={<CalendarClock size={22} />}>Nessuna spesa prevista{editor ? ': usa «Nuova spesa» e scegli «Prevista».' : '.'}</Empty> : (
        <div className="space-y-5">
          <div className="flex gap-5 overflow-x-auto pb-1 scroll-thin" aria-label="Calendario delle scadenze">
            {cal.map((m) => <MiniMonth key={m} month={m} today={data.today} byDay={byDay} day={day} onDay={(d) => setDay(day === d ? null : d)} />)}
          </div>
          <div className="min-w-0">
            {day && (
              <div className="mb-2 flex items-center gap-2 text-[12.5px] text-ink-2">
                Scadenze del <b>{date(day)}</b>
                <Button size="sm" variant="ghost" onClick={() => setDay(null)}>Mostra tutte</Button>
              </div>
            )}
            <ul className="divide-y divide-line">
              {shown.map((c) => {
                const late = c.due < data.today;
                const voce = VOCI.find((v) => v.key === c.voce);
                return (
                  <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                    <div className={cx('w-[68px] shrink-0 rounded-xl px-2 py-1.5 text-center', late ? 'bg-amber-soft text-amber' : 'bg-paper text-ink-2')}>
                      <div className="num text-[17px] font-bold leading-none">{c.due.slice(8, 10)}</div>
                      <div className="text-[11px] font-semibold uppercase">{MON[Number(c.due.slice(5, 7)) - 1]} {c.due.slice(2, 4)}</div>
                    </div>
                    <div className="min-w-[200px] flex-1">
                      <div className="flex items-center gap-2 text-[13.5px] font-semibold">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: voce?.color }} aria-hidden />
                        <span className="truncate">{c.label}</span>
                      </div>
                      <div className="text-[12px] text-ink-3">{c.site_code} · competenza {c.period_label}{c.months > 1 ? ` (${c.months} mesi)` : ''}{late ? ' · scaduta' : ''}</div>
                    </div>
                    <div className="num text-right text-[14px] font-bold">{eur(c.amount)}<div className="text-[11px] font-medium text-ink-3">previsti</div></div>
                    {editor && <Button size="sm" icon={<CheckCircle2 size={14} />} onClick={() => onSettle(c)}>Segna come sostenuta</Button>}
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </Card>
  );
}

function MiniMonth({ month, today, byDay, day, onDay }: { month: string; today: string; byDay: Map<string, any[]>; day: string | null; onDay: (d: string) => void }) {
  const [y, m] = month.split('-').map(Number);
  const first = (new Date(y, m - 1, 1).getDay() + 6) % 7; // lunedì = 0
  const days = new Date(y, m, 0).getDate();
  const cells = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  return (
    <div className="w-[196px] shrink-0">
      <div className="mb-1.5 text-[12.5px] font-bold capitalize">{monthLong(month)}</div>
      <div className="grid grid-cols-7 gap-0.5 text-center text-[11px]">
        {['L', 'M', 'M', 'G', 'V', 'S', 'D'].map((d, i) => <div key={i} className="py-0.5 font-semibold text-ink-3" aria-hidden>{d}</div>)}
        {cells.map((d, i) => {
          if (!d) return <div key={i} />;
          const iso = `${month}-${String(d).padStart(2, '0')}`;
          const items = byDay.get(iso);
          const isToday = iso === today;
          if (!items) return <div key={i} className={cx('num rounded-lg py-1 text-ink-3', isToday && 'font-bold text-ink ring-1 ring-ink/40')}>{d}</div>;
          return (
            <button key={i} type="button" onClick={() => onDay(iso)} aria-pressed={day === iso}
              title={items.map((c) => `${c.site_code} ${c.label}: ${eur(c.amount)}`).join('\n')}
              aria-label={`${d} ${monthLong(month)}: ${items.length === 1 ? '1 scadenza' : `${items.length} scadenze`}`}
              className={cx('num relative rounded-lg py-1 font-bold transition-colors', day === iso ? 'bg-night text-white' : iso < today ? 'bg-amber-soft text-amber hover:bg-amber/20' : 'bg-lime-soft text-leaf-2 hover:bg-lime/40', isToday && 'ring-1 ring-ink/40')}>
              {d}
              <span className={cx('absolute bottom-0.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full', day === iso ? 'bg-white' : 'bg-current')} />
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ------------------------------------------------------------ registro delle spese (punti 1, 6)

function Register({ data, sel, editor, onReverse, onSettle }: { data: Overview; sel: string[]; editor: boolean; onReverse: (c: any) => void; onSettle: (c: any) => void }) {
  const [all, setAll] = useState(false);
  const y = String(data.year);
  const rows = data.costs.filter((c) => sel.includes(c.site_code) && c.period_from.slice(0, 4) <= y && c.period_to.slice(0, 4) >= y);
  const limit = 25;
  const visible = all ? rows : rows.slice(0, limit);
  return (
    <Card title={`Registro delle spese · ${data.year}`} sub="Ogni spesa resta com'è stata inserita: per correggerla si storna e si inserisce quella giusta." pad={false} className="mt-4">
      {!rows.length ? <Empty>Nessuna spesa nel {data.year}</Empty> : (
        <>
          {/* Telefono: una scheda per spesa */}
          <ul className="divide-y divide-line border-t border-line sm:hidden">
            {visible.map((c) => {
              const st = STATE[c.state];
              const voce = VOCI.find((v) => v.key === c.voce);
              const dead = c.state === 'stornata' || c.state === 'sostituita';
              return (
                <li key={c.id} className={cx('px-5 py-3', dead && 'text-ink-3')}>
                  <div className="flex items-start gap-2">
                    <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: voce?.color }} aria-hidden />
                    <div className="min-w-0 flex-1">
                      <div className={cx('text-[13.5px] font-semibold', dead && 'line-through decoration-ink-3/60')}>{c.label}</div>
                      <div className="text-[12px] text-ink-3">{c.site_code} · {c.period_label}{c.per_month != null ? ` · ${eur(c.per_month)} al mese` : ''}</div>
                    </div>
                    <div className={cx('num shrink-0 text-right text-[13.5px] font-bold', c.amount < 0 && 'text-rust')}>{eur(c.amount)}</div>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 pl-[18px]">
                    <span className={cx('inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold', st.cls)}>{st.label}</span>
                    {c.state === 'sostituita' && c.replaced_amount != null && <span className="num text-[11.5px]">effettivo {eur(c.replaced_amount)}</span>}
                    {editor && c.state === 'prevista' && <Button size="sm" variant="ghost" onClick={() => onSettle(c)}>Segna sostenuta</Button>}
                    {editor && (c.state === 'sostenuta' || c.state === 'prevista') && <Button size="sm" variant="ghost" icon={<Undo2 size={13} />} onClick={() => onReverse(c)}>Storna</Button>}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="hidden overflow-x-auto scroll-thin sm:block">
            <table className="w-full min-w-[760px] text-[13px]">
              <thead><tr><Th>Competenza</Th><Th>Sede</Th><Th>Spesa</Th><Th>Stato</Th><Th className="text-right">Importo</Th><Th className="text-right">Al mese</Th><Th>Inserita</Th>{editor && <Th className="text-right">Azioni</Th>}</tr></thead>
              <tbody>
                {visible.map((c) => {
                  const st = STATE[c.state];
                  const voce = VOCI.find((v) => v.key === c.voce);
                  const dead = c.state === 'stornata' || c.state === 'sostituita';
                  return (
                    <tr key={c.id} className={cx(dead && 'text-ink-3')}>
                      <Td className="whitespace-nowrap">{c.period_label}</Td>
                      <Td className="whitespace-nowrap font-semibold">{c.site_code}</Td>
                      <Td><span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: voce?.color }} aria-hidden /><span className={cx(dead && 'line-through decoration-ink-3/60')}>{c.label}</span></span></Td>
                      <Td><span className={cx('inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold', st.cls)}>{st.label}</span>{c.state === 'sostituita' && c.replaced_amount != null && <span className="num ml-1.5 text-[11.5px]">effettivo {eur(c.replaced_amount)}</span>}</Td>
                      <Td className={cx('num whitespace-nowrap text-right font-semibold', c.amount < 0 && 'text-rust')}>{eur(c.amount)}</Td>
                      <Td className="num whitespace-nowrap text-right text-ink-3">{c.per_month != null ? eur(c.per_month) : '–'}</Td>
                      <Td className="whitespace-nowrap text-[12px] text-ink-3">{c.user_name ?? '–'} · {dateTime(c.created_at)}</Td>
                      {editor && (
                        <Td className="whitespace-nowrap text-right">
                          {c.state === 'prevista' && <Button size="sm" variant="ghost" onClick={() => onSettle(c)}>Segna sostenuta</Button>}
                          {(c.state === 'sostenuta' || c.state === 'prevista') && <Button size="sm" variant="ghost" icon={<Undo2 size={13} />} onClick={() => onReverse(c)}>Storna</Button>}
                        </Td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {rows.length > limit && <div className="border-t border-line px-6 py-3"><Button size="sm" variant="ghost" icon={<ChevronDown size={14} className={cx(all && 'rotate-180')} />} onClick={() => setAll(!all)}>{all ? 'Mostra meno' : `Mostra tutte (${rows.length})`}</Button></div>}
        </>
      )}
    </Card>
  );
}

// ------------------------------------------------------------ ripartizione (punto 5)

function MonthPicker({ label, value, onChange, required }: { label: string; value: string; onChange: (v: string) => void; required?: boolean }) {
  const y = Number(value.slice(0, 4));
  const now = new Date().getFullYear();
  const years = [...new Set([now - 2, now - 1, now, now + 1, y])].sort();
  return (
    <fieldset className="relative flex min-w-0 flex-col gap-1">
      <legend className="mb-1 text-[12.5px] font-semibold text-ink-2">{label}{required && <><span aria-hidden="true" className="ml-0.5 text-rust">*</span><span className="sr-only"> (obbligatorio)</span></>}</legend>
      <div className="flex gap-1.5">
        <Select aria-label={`${label}: mese`} className="w-[128px]" value={value.slice(5, 7)} onChange={(e) => onChange(`${value.slice(0, 4)}-${e.target.value}`)}>
          {MONTHS.map((m, i) => <option key={m} value={String(i + 1).padStart(2, '0')}>{m}</option>)}
        </Select>
        <Select aria-label={`${label}: anno`} className="w-[104px]" value={y} onChange={(e) => onChange(`${e.target.value}-${value.slice(5, 7)}`)}>
          {years.map((yy) => <option key={yy} value={yy}>{yy}</option>)}
        </Select>
      </div>
    </fieldset>
  );
}

function Allocation({ data, editor, request, defaultSite, onDone }: { data: Overview; editor: boolean; request: { site: string; from: string; to: string; n: number } | null; defaultSite: string; onDone: () => void }) {
  const toast = useToast();
  const lastClosed = addMonths(data.current_month, -1);
  const firstPending = (s: string) => data.pending.find((p) => p.site === s)?.month;
  const [f, setF] = useState(() => ({ site: defaultSite, from: firstPending(defaultSite) ?? lastClosed, to: lastClosed }));
  const [preview, setPreview] = useState<any | null>(null);
  const [openRun, setOpenRun] = useState<string | null>(null);
  const act = useAction();
  useEffect(() => {
    if (request) { setF({ site: request.site, from: request.from, to: request.to }); setPreview(null); }
  }, [request]);
  const set = (p: Partial<typeof f>) => { setF((x) => ({ ...x, ...p })); setPreview(null); act.setError(null); };
  const showPreview = () => act.run(async () => setPreview(await api('/costs/preview', { query: { site: f.site, from: f.from, to: f.to } })));
  const allocate = () => act.run(async () => {
    const r = await api<any>('/costs/allocate', { body: { site_code: f.site, from: f.from, to: f.to } });
    const changes = r.months.reduce((t: number, m: any) => t + m.changes, 0);
    toast(`Ripartiti ${eur(r.total)} su ${n(r.lots)} ${r.lots === 1 ? 'lotto' : 'lotti'} (${r.months.length === 1 ? '1 mese' : `${r.months.length} mesi`}): ${changes ? `${n(changes)} ${changes === 1 ? 'riga di differenza registrata' : 'righe di differenza registrate'}` : 'nessuna differenza da registrare'}`);
    setPreview(null);
    onDone();
  });
  const runs = data.runs.filter((r) => r.site_code === f.site || !f.site);
  const mq = data.method === 'mq';
  return (
    <Card title="Ripartizione sui lotti" sub="A mese chiuso, le spese sostenute della sede si dividono sui lotti presenti. Le previste non entrano." className="mt-4">
      <div id="ripartizione" className="scroll-mt-24" />
      <Explain data={data} site={f.site} preview={preview} />
      {editor ? (
        <div className="mt-5 flex flex-wrap items-end gap-3">
          <Field label="Sede" required><Select className="w-32" value={f.site} onChange={(e) => set({ site: e.target.value, from: firstPending(e.target.value) ?? f.from })}>{data.sites.map((s) => <option key={s.code}>{s.code}</option>)}</Select></Field>
          <MonthPicker label="Dal mese" required value={f.from} onChange={(v) => set({ from: v, to: v > f.to ? v : f.to })} />
          <MonthPicker label="Al mese" required value={f.to} onChange={(v) => set({ to: v, from: v < f.from ? v : f.from })} />
          <Button onClick={showPreview} loading={act.busy && !preview}>Mostra anteprima</Button>
          <Button variant="primary" icon={<Calculator size={15} />} loading={act.busy} onClick={allocate}>Ripartisci</Button>
          <RequiredNote later={false} className="w-full" />
        </div>
      ) : (
        <p className="mt-4 text-[12.5px] text-ink-3">Per ripartire serve il permesso «Inserire e ripartire i costi indiretti».</p>
      )}
      <div className="mt-3"><ErrorBox>{act.error}</ErrorBox></div>
      {preview && <PreviewTable preview={preview} mq={mq} />}

      <h3 className="mb-2 mt-6 text-[13.5px] font-bold">Ripartizioni del {data.year}{f.site ? ` · ${f.site}` : ''}</h3>
      {!runs.length ? <p className="text-[13px] text-ink-3">Nessuna ripartizione nel {data.year}.</p> : (
        <ul className="divide-y divide-line rounded-2xl border border-line">
          {runs.map((r) => {
            const k = `${r.site_code}-${r.month}`;
            const isOpen = openRun === k;
            return (
              <li key={k}>
                <button type="button" aria-expanded={isOpen} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-left text-[13px] hover:bg-paper" onClick={() => setOpenRun(isOpen ? null : k)}>
                  <span className="w-[130px] font-semibold capitalize">{monthLong(r.month)}</span>
                  <span className="font-semibold">{r.site_code}</span>
                  <span className="num">{eur(r.total)} · {r.lots.length === 1 ? '1 lotto' : `${n(r.lots.length)} lotti`}</span>
                  <span className="ml-auto flex items-center gap-2 text-[12px] text-ink-3">
                    {r.legacy ? 'da ripartizione trimestrale' : `${dateTime(r.run_at)} · ${r.user_name ?? ''}`} · {r.method === 'mq' ? 'metro quadro' : 'pezzi × giorni'}
                    <ChevronDown size={14} className={cx('shrink-0 transition-transform', isOpen && 'rotate-180')} />
                  </span>
                </button>
                {isOpen && (
                  <div className="max-h-80 overflow-auto border-t border-line scroll-thin">
                    <table className="w-full min-w-[520px] text-[13px]">
                      <thead><tr><Th>Lotto</Th><Th>Articolo</Th><Th className="text-right">{r.method === 'mq' ? 'm² × giorni' : 'Pezzi × giorni'}</Th><Th className="text-right">Quota</Th></tr></thead>
                      <tbody>{r.lots.map((l: any) => <tr key={l.lot_id}><Td><Link to={`/lotti/${l.lot_id}?tab=costi`} className="hover:underline"><LotCode code={l.code} size="sm" /></Link></Td><Td className="whitespace-nowrap font-mono text-[12px]">{l.article_code}</Td><Td className="num text-right">{n(l.piece_days)}</Td><Td className="num text-right">{eur(l.amount)}</Td></tr>)}</tbody>
                    </table>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/** Spiegazione del criterio con un esempio numerico preso dai dati reali della sede */
function Explain({ data, site, preview }: { data: Overview; site: string; preview: any | null }) {
  const ex = useMemo(() => {
    const pm = preview?.months?.find((m: any) => m.total > 0 && m.avg_plants > 0 && m.lots.length);
    if (pm) return { month: pm.month, total: pm.total, plants: pm.avg_plants, pd: pm.piece_days, days: pm.days, lot: pm.lots.find((l: any) => l.amount > 0) };
    const run = data.runs.find((r) => r.site_code === site && r.lots.length && r.total > 0);
    const p = run && data.plants.find((x) => x.site === site && x.month === run.month);
    if (!run || !p) return null;
    return { month: run.month, total: run.total, plants: Math.round(p.avg_plants), pd: p.piece_days, days: p.days, lot: run.lots[0] };
  }, [data, site, preview]);
  const mq = data.method === 'mq';
  return (
    <div className="rounded-2xl bg-paper px-5 py-4 text-[13.5px] leading-relaxed text-ink-2">
      <div className="mb-1 font-bold text-ink">Come si divide una spesa: {mq ? 'metro quadro occupato' : 'pezzi × giorni'}</div>
      {mq ? (
        <p>Ogni giorno la superficie di ogni serra o terrazza si divide tra i lotti presenti, in proporzione ai loro pezzi. Un lotto da solo in una serra di 800 m² per tutto il mese «occupa» 800 m² × 30 giorni; le spese del mese si dividono in proporzione a questi m² × giorni.</p>
      ) : (
        <p>Le spese sostenute di un mese si dividono tra tutte le piante presenti in quella sede nel mese. <b>Una pianta presente tutto il mese paga una quota intera</b>; una arrivata a metà mese ne paga metà; una venduta il 10 ne paga un terzo. Per questo si contano i <b>pezzi × giorni</b>: 1.000 piante per 30 giorni valgono 30.000.</p>
      )}
      {ex && !mq && (
        <p className="mt-2 rounded-xl bg-white px-4 py-3 text-ink">
          <b>Esempio reale · {site}, {monthLong(ex.month)}.</b> Spese sostenute {eur(ex.total)}. In media erano presenti <span className="num">{n(ex.plants)}</span> piante
          (<span className="num">{n(ex.pd)}</span> pezzi × giorni ÷ {ex.days} giorni). Una pianta presente tutto il mese paga {eur(ex.total)} ÷ {n(ex.plants)} = <b className="num">{eur3(ex.total / ex.plants)}</b>; una arrivata a metà mese circa <span className="num">{eur3(ex.total / ex.plants / 2)}</span>.
          {ex.lot && <> Il lotto <Link to={`/lotti/${ex.lot.lot_id}?tab=costi`} className="font-mono font-semibold hover:underline">{ex.lot.code}</Link>, con <span className="num">{n(ex.lot.piece_days)}</span> pezzi × giorni, riceve <b className="num">{eur(ex.lot.amount)}</b>.</>}
        </p>
      )}
      {ex && mq && ex.lot && (
        <p className="mt-2 rounded-xl bg-white px-4 py-3 text-ink"><b>Esempio reale · {site}, {monthLong(ex.month)}.</b> Spese sostenute {eur(ex.total)}. Il lotto <span className="font-mono font-semibold">{ex.lot.code}</span>, con <span className="num">{n(ex.lot.piece_days)}</span> m² × giorni, riceve <b className="num">{eur(ex.lot.amount)}</b>.</p>
      )}
      <p className="mt-2 text-[12.5px] text-ink-3">Se dopo la ripartizione cambia qualcosa (una bolletta arrivata, uno storno), ripartisci di nuovo lo stesso mese: nei lotti si registra solo la differenza.</p>
    </div>
  );
}

function PreviewTable({ preview, mq }: { preview: any; mq: boolean }) {
  return (
    <div className="mt-4 space-y-4">
      {preview.months.map((m: any) => (
        <div key={m.month} className="overflow-hidden rounded-2xl border border-line">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 bg-[#f8f9f6] px-4 py-2.5 text-[13px]">
            <span className="font-bold capitalize">{monthLong(m.month)}</span>
            <span className="num">spese sostenute {eur(m.total)}</span>
            <span className="num text-ink-3">già nei lotti {m.allocated == null ? '–' : eur(m.allocated)}</span>
            <span className={cx('ml-auto text-[12px] font-semibold', !m.closed ? 'text-amber' : m.changes ? 'text-clay' : 'text-leaf-2')}>
              {!m.closed ? 'Mese non ancora finito: non si può ripartire' : m.error ? '' : m.changes ? `${m.changes === 1 ? '1 lotto cambia' : `${n(m.changes)} lotti cambiano`}` : 'Nessuna differenza'}
            </span>
          </div>
          {m.error ? <div className="p-3"><ErrorBox>{m.error}</ErrorBox></div> : !m.lots.length ? <p className="px-4 py-3 text-[13px] text-ink-3">Nessuna pianta presente nel mese{m.total ? ': la spesa non si può attribuire a nessun lotto' : ''}.</p> : (
            <div className="max-h-72 overflow-auto scroll-thin">
              <table className="w-full min-w-[620px] text-[13px]">
                <thead><tr><Th>Lotto</Th><Th>Articolo</Th><Th className="text-right">{mq ? 'm² × giorni' : 'Pezzi × giorni'}</Th><Th className="text-right">Quota</Th><Th className="text-right">Già nel lotto</Th><Th className="text-right">Si registra</Th></tr></thead>
                <tbody>{m.lots.map((l: any) => (
                  <tr key={l.lot_id}>
                    <Td className="whitespace-nowrap"><LotCode code={l.code} size="sm" /></Td>
                    <Td className="whitespace-nowrap font-mono text-[12px]">{l.article_code}</Td>
                    <Td className="num text-right">{n(l.piece_days)}</Td>
                    <Td className="num text-right font-semibold">{eur(l.amount)}</Td>
                    <Td className="num text-right text-ink-3">{l.before ? eur(l.before) : '–'}</Td>
                    <Td className={cx('num text-right', l.delta > 0 ? 'text-clay' : l.delta < 0 ? 'text-leaf-2' : 'text-ink-3')}>{l.delta ? `${l.delta > 0 ? '+' : '−'}${eur(Math.abs(l.delta))}` : '–'}</Td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------ criterio (D7, punto 7)

function MethodCard({ data, onDone }: { data: Overview; onDone: () => void }) {
  const { user, refreshMeta } = useAuth();
  const toast = useToast();
  const act = useAction();
  const miss = data.sqm_missing;
  const change = (v: string) => act.run(async () => {
    await api('/settings', { method: 'PUT', body: { indirect_method: v } });
    await refreshMeta();
    toast('Criterio salvato');
    onDone();
  });
  return (
    <Card title="Criterio di ripartizione" className="mt-4">
      <div className="grid gap-5 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
        <div>
          <Field label="Criterio" hint={user?.is_admin ? 'Vale per le prossime ripartizioni.' : 'Solo l\'amministratore può cambiarlo.'}>
            <Select disabled={!user?.is_admin || act.busy} value={data.method} onChange={(e) => change(e.target.value)}>
              <option value="pezzi_giorno">Pezzi × giorni di presenza (standard)</option>
              <option value="mq" disabled={miss.length > 0}>Metro quadro occupato{miss.length ? ' — mancano superfici' : ''}</option>
            </Select>
          </Field>
          <div className="mt-2"><ErrorBox>{act.error}</ErrorBox></div>
        </div>
        <div className="text-[13px]">
          {miss.length ? (
            <InfoBox tone="amber">
              <div className="flex items-start gap-2">
                <Ruler size={16} className="mt-0.5 shrink-0" />
                <div>
                  <b>Il criterio a metro quadro si attiva quando tutte le serre usate hanno la superficie.</b> Mancano {miss.length === 1 ? '1 serra o terrazza' : `${miss.length} tra serre e terrazze`} (usate negli ultimi 12 mesi):
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {miss.map((a) => <span key={a.id} className="rounded-full bg-white px-2 py-0.5 font-mono text-[12px] font-semibold text-ink">{a.site_code} {a.code}</span>)}
                  </div>
                  <Link to="/posizioni" className="mt-2 inline-flex items-center gap-1 font-semibold underline underline-offset-2">Inserisci le superfici in Sedi e serre <ArrowUpRight size={13} /></Link>
                </div>
              </div>
            </InfoBox>
          ) : (
            <p className="text-ink-2">Tutte le serre e terrazze usate hanno la superficie: il criterio a metro quadro è disponibile.</p>
          )}
        </div>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------ moduli

function NewCost({ sites, defaultSite, month, onClose, onDone }: { sites: { code: string }[]; defaultSite: string; month: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const act = useAction();
  const [f, setF] = useState({ site_code: defaultSite, voce: 'luce', multi: false, from: month, to: month, amount: '', status: 'sostenuta', due_date: '', notes: '' });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const to = f.multi ? f.to : f.from;
  const months = Math.max(1, (Number(to.slice(0, 4)) * 12 + Number(to.slice(5, 7))) - (Number(f.from.slice(0, 4)) * 12 + Number(f.from.slice(5, 7))) + 1);
  const amount = Number(f.amount.replace(',', '.'));
  const voce = VOCI.find((v) => v.key === f.voce)!;
  const repeats = f.notes.trim().toLowerCase().replace(/[()]/g, '') === voce.key || f.notes.trim().toLowerCase().replace(/[()]/g, '') === `bolletta ${voce.key}`;
  const label = f.notes.trim() && !repeats ? `${voce.label} — ${f.notes.trim().charAt(0).toUpperCase()}${f.notes.trim().slice(1)}` : voce.label;
  const amountErr = f.amount && !(amount > 0) ? 'Scrivi un importo maggiore di zero' : null;
  const periodErr = f.multi && f.to < f.from ? 'Il mese finale viene prima di quello iniziale' : null;
  const save = () => act.run(async () => {
    if (!(amount > 0)) throw new Error('Scrivi l\'importo, maggiore di zero');
    if (periodErr) throw new Error(periodErr);
    await api('/costs/indirect', { body: { site_code: f.site_code, voce: f.voce, period_from: f.from, period_to: to, amount, status: f.status, due_date: f.status === 'prevista' ? f.due_date || null : null, notes: f.notes } });
    toast(f.status === 'prevista' ? 'Spesa prevista inserita: la trovi nelle scadenze' : 'Spesa inserita');
    onDone();
  });
  return (
    <Modal title="Nuova spesa" sub="Luce, acqua, manodopera o altro, per una sede." onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Annulla</Button><Button variant="primary" icon={<Plus size={15} />} loading={act.busy} onClick={save}>Salva spesa</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Sede" required><Select value={f.site_code} onChange={(e) => set({ site_code: e.target.value })}>{sites.map((s) => <option key={s.code}>{s.code}</option>)}</Select></Field>
        <Field label="Voce" required><Select value={f.voce} onChange={(e) => set({ voce: e.target.value })}>{VOCI.filter((v) => v.key !== 'mezzi').map((v) => <option key={v.key} value={v.key}>{v.label}</option>)}</Select></Field>
        <fieldset className="relative sm:col-span-2">
          <legend className="mb-1.5 text-[12.5px] font-semibold text-ink-2">Stato<span aria-hidden="true" className="ml-0.5 text-rust">*</span><span className="sr-only"> (obbligatorio)</span></legend>
          <div className="grid grid-cols-2 gap-2">
            {[['sostenuta', 'Sostenuta', 'Bolletta o stipendio già arrivati: entra nella ripartizione.'], ['prevista', 'Prevista', 'Arriverà: va nelle scadenze, non pesa sui lotti.']].map(([k, l, d]) => (
              <label key={k} className={cx('cursor-pointer rounded-2xl border px-3.5 py-2.5 transition-colors', f.status === k ? 'border-night bg-paper ring-1 ring-night' : 'border-line-strong hover:bg-paper')}>
                <input type="radio" name="stato" className="sr-only" checked={f.status === k} onChange={() => set({ status: k })} />
                <div className="text-[13.5px] font-bold">{l}</div>
                <div className="text-[12px] leading-snug text-ink-3">{d}</div>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="relative sm:col-span-2">
          <legend className="mb-1.5 text-[12.5px] font-semibold text-ink-2">Periodo di competenza<span aria-hidden="true" className="ml-0.5 text-rust">*</span><span className="sr-only"> (obbligatorio)</span></legend>
          <div className="mb-2.5 inline-flex rounded-full bg-paper-2 p-1 text-[12.5px] font-semibold" role="group">
            {[[false, 'Un mese'], [true, 'Più mesi (da – a)']].map(([v, l]) => (
              <button key={String(v)} type="button" aria-pressed={f.multi === v} onClick={() => set({ multi: v as boolean, to: f.to < f.from ? f.from : f.to })}
                className={cx('rounded-full px-3 py-1', f.multi === v ? 'bg-white text-ink shadow-sm' : 'text-ink-3 hover:text-ink')}>{l as string}</button>
            ))}
          </div>
          <div className="flex flex-wrap gap-4">
            <MonthPicker label={f.multi ? 'Dal mese' : 'Mese'} value={f.from} onChange={(v) => set({ from: v, to: v > f.to ? v : f.to })} />
            {f.multi && <MonthPicker label="Al mese" value={f.to} onChange={(v) => set({ to: v })} />}
          </div>
          {periodErr && <p className="mt-1 text-[12px] text-rust">{periodErr}</p>}
          {f.multi && !periodErr && <p className="mt-1.5 text-[12px] text-ink-3">Per bollette bimestrali o trimestrali: l'importo si divide in parti uguali sui {months} mesi.</p>}
        </fieldset>
        <Field label="Importo (€)" required error={amountErr}>
          <Input inputMode="decimal" value={f.amount} onChange={(e) => set({ amount: e.target.value })} placeholder="Es. 286,40" />
        </Field>
        {f.status === 'prevista'
          ? <Field label="Scadenza" hint="Quando arriva o si paga: compare nel calendario. Se vuota, fine del periodo."><Input type="date" value={f.due_date} onChange={(e) => set({ due_date: e.target.value })} /></Field>
          : <div className="hidden sm:block" />}
        <Field label="Nota" className="sm:col-span-2" hint={repeats ? `Non serve ripetere «${voce.label.toLowerCase()}»: la voce c'è già. La nota verrà ignorata.` : 'Facoltativa. Es. «Bolletta Enel nov», «Buste paga»: non ripetere la voce.'}>
          <Input value={f.notes} onChange={(e) => set({ notes: e.target.value })} maxLength={120} />
        </Field>
      </div>
      <div className="mt-4 rounded-2xl bg-paper px-4 py-3 text-[13px]">
        <div className="text-[12px] font-semibold text-ink-3">Comparirà così</div>
        <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
          <span className="font-bold">{label}</span>
          <span className="text-ink-3">· {f.site_code} · {f.multi && to !== f.from ? `${monthLong(f.from)} – ${monthLong(to)}` : monthLong(f.from)}</span>
          {amount > 0 && <span className="num ml-auto font-semibold">{eur(amount)}{months > 1 ? ` · ${eur(amount / months)} al mese` : ''}</span>}
        </div>
      </div>
      <RequiredNote later={false} className="mt-3" />
      <div className="mt-2"><ErrorBox>{act.error}</ErrorBox></div>
    </Modal>
  );
}

function Settle({ cost, onClose, onDone }: { cost: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const act = useAction();
  const [amount, setAmount] = useState(String(cost.amount).replace('.', ','));
  const [notes, setNotes] = useState(cost.notes ?? '');
  const v = Number(amount.replace(',', '.'));
  const save = () => act.run(async () => {
    if (!(v > 0)) throw new Error('Scrivi l\'importo effettivo, maggiore di zero');
    await api(`/costs/indirect/${cost.id}/settle`, { body: { amount: v, notes } });
    toast(`${cost.label}: segnata come sostenuta (${eur(v)})`);
    onDone();
  });
  return (
    <Modal title="Segna come sostenuta" sub={`${cost.label} · ${cost.site_code} · competenza ${cost.period_label}`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Annulla</Button><Button variant="primary" icon={<CheckCircle2 size={15} />} loading={act.busy} onClick={save}>Segna come sostenuta</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Importo effettivo (€)" required hint={`Previsti ${eur(cost.amount)}. Scrivi quello della bolletta.`} error={amount && !(v > 0) ? 'Scrivi un importo maggiore di zero' : null}>
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} onFocus={(e) => e.target.select()} autoFocus />
        </Field>
        <Field label="Nota" hint="Facoltativa, senza ripetere la voce."><Input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={120} /></Field>
      </div>
      {v > 0 && v !== cost.amount && <p className="mt-3 text-[12.5px] text-ink-2 num">Differenza rispetto alla previsione: {v > cost.amount ? '+' : '−'}{eur(Math.abs(v - cost.amount))}.</p>}
      <p className="mt-2 text-[12.5px] text-ink-3">La spesa prevista resta nello storico; nasce la spesa sostenuta, che entrerà nella prossima ripartizione.</p>
      <RequiredNote later={false} className="mt-3" />
      <div className="mt-2"><ErrorBox>{act.error}</ErrorBox></div>
    </Modal>
  );
}

function Reverse({ cost, onClose, onDone }: { cost: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const act = useAction();
  const [reason, setReason] = useState('');
  const save = () => act.run(async () => {
    await api(`/costs/indirect/${cost.id}/reverse`, { body: { reason } });
    toast(cost.state === 'prevista' ? 'Spesa prevista annullata' : 'Spesa stornata: se il mese era già ripartito, ripartiscilo di nuovo');
    onDone();
  });
  return (
    <Modal title={cost.state === 'prevista' ? 'Annulla spesa prevista' : 'Storna spesa'} sub={`${cost.label} · ${cost.site_code} · ${cost.period_label} · ${eur(cost.amount)}`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Indietro</Button><Button variant="danger" icon={<Undo2 size={15} />} loading={act.busy} onClick={save}>{cost.state === 'prevista' ? 'Annulla prevista' : 'Storna spesa'}</Button></>}>
      <p className="text-[13.5px] text-ink-2">Nasce una riga uguale con importo opposto: la spesa resta visibile nel registro, barrata. {cost.state === 'sostenuta' && 'Se il mese era già ripartito, comparirà l\'avviso per ricalcolarlo.'}</p>
      <Field label="Motivo" className="mt-4" hint="Facoltativo. Es. «importo sbagliato», «sede sbagliata»."><Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={120} autoFocus /></Field>
      <div className="mt-2"><ErrorBox>{act.error}</ErrorBox></div>
    </Modal>
  );
}
