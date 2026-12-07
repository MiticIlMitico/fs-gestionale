// Pagina di accesso: la vita di un lotto raccontata con le sue etichette (stesse informazioni di quelle stampate)
const STEPS = [
  { code: '2603-001', site: 'IT-001', article: 'V09-LAVANG', desc: 'Lavanda angustifolia · talea', note: 'Nato il 02/03/2026', tag: 'Talea', tone: 'bg-leaf-soft text-leaf-2' },
  { code: '2603-001-A', site: 'IT-001', article: 'V14-LAVANG', desc: 'Lavanda angustifolia · vaso 14', note: 'Rinvasato il 10/06/2026', tag: 'Rinvaso', tone: 'bg-sky-soft text-sky' },
  { code: '2603-001-A1', site: 'IT-001', article: 'V18-LAVANG', desc: 'Lavanda angustifolia · vaso 18', note: '420 pz disponibili', tag: 'In vendita', tone: 'bg-lime text-night' },
];

export function LotStoryArt({ className }: { className?: string }) {
  return (
    <ol className={className} aria-label="Esempio: lo stesso lotto dalla talea alla vendita">
      {STEPS.map((s, i) => (
        <li key={s.code} className="relative" style={{ marginLeft: `${i * 28}px` }}>
          {i > 0 && <span aria-hidden className="absolute -top-4 h-4 w-px bg-ink/20" style={{ left: '-6px' }} />}
          {i > 0 && <span aria-hidden className="absolute -top-px h-px w-[6px] bg-ink/20" style={{ left: '-6px', top: '22px' }} />}
          <div className="relative mb-4 max-w-[340px] rounded-2xl bg-white/90 p-4 shadow-[0_1px_2px_rgb(25_29_26/0.05),0_12px_28px_-14px_rgb(25_29_26/0.25)] ring-1 ring-white">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] text-ink-3">{s.site}</span>
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${s.tone}`}>{s.tag}</span>
            </div>
            <div className="mt-1 font-mono text-[24px] font-semibold leading-none tracking-tight">{s.code}</div>
            <div className="mt-2.5 flex items-end justify-between gap-3">
              <div className="min-w-0">
                <div className="font-mono text-[12px] font-semibold">{s.article}</div>
                <div className="truncate text-[12px] text-ink-2">{s.desc}</div>
              </div>
              <div className="shrink-0 text-[11px] text-ink-3">{s.note}</div>
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}
