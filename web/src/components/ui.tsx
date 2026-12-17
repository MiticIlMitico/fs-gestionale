import { ReactNode, useEffect, useRef, useState, useCallback, createContext, useContext, InputHTMLAttributes, SelectHTMLAttributes, ButtonHTMLAttributes, TextareaHTMLAttributes, forwardRef, Children, Fragment, isValidElement } from 'react';
import { createPortal } from 'react-dom';
import { X, Loader2, AlertTriangle, CheckCircle2, Lightbulb, ChevronDown, Check } from 'lucide-react';
import { api } from '../lib/api';
import { shortCode, sitePrefix } from '../lib/format';

export const cx = (...c: any[]) => c.filter(Boolean).join(' ');

// ------------------------------------------------------------ Dati

export function useFetch<T = any>(path: string | null, query?: Record<string, any>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);
  const key = path ? path + JSON.stringify(query ?? {}) : null;
  const load = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      setData(await api<T>(path, { query }));
      setError(null);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    load();
  }, [load]);
  return { data, error, loading, reload: load, setData };
}

// ------------------------------------------------------------ Toast

/** Messaggio di conferma. Può contenere link (es. alla scheda di un lotto chiuso): in quel caso passa una durata più lunga. */
const ToastCtx = createContext<(msg: ReactNode, kind?: 'ok' | 'err', ms?: number) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; msg: ReactNode; kind: 'ok' | 'err' }[]>([]);
  const push = useCallback((msg: ReactNode, kind: 'ok' | 'err' = 'ok', ms?: number) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, msg, kind }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), ms ?? (kind === 'err' ? 7000 : 3500));
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="fixed bottom-4 right-4 z-[100] flex flex-col gap-2 no-print" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={cx('rise flex max-w-md items-start gap-2.5 rounded-2xl px-4 py-3 text-sm shadow-xl ring-1', t.kind === 'ok' ? 'bg-night text-white ring-night' : 'bg-rust-soft text-rust ring-rust/30')}>
            {t.kind === 'ok' ? <CheckCircle2 size={18} className="mt-px shrink-0 text-moss" /> : <AlertTriangle size={18} className="mt-px shrink-0" />}
            <span className="min-w-0 [&_a]:font-semibold [&_a]:text-lime [&_a]:underline [&_a]:underline-offset-2">{t.msg}</span>
            <button onClick={() => setItems((x) => x.filter((i) => i.id !== t.id))} className={cx('-mr-1 ml-auto shrink-0 rounded-full p-0.5 opacity-60 hover:opacity-100', t.kind === 'ok' ? 'text-white' : 'text-rust')} aria-label="Chiudi messaggio"><X size={14} /></button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

// ------------------------------------------------------------ Controlli

type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'clay' | 'lime';
export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: 'sm' | 'md' | 'lg'; loading?: boolean; icon?: ReactNode }>(
  ({ variant = 'secondary', size = 'md', loading, icon, className, children, disabled, ...p }, ref) => (
    <button
      ref={ref}
      {...p}
      disabled={disabled || loading}
      className={cx(
        'inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-full [&>svg]:shrink-0 font-semibold transition-[background-color,box-shadow,transform] duration-150 active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100',
        size === 'sm' && 'h-8 px-3 text-[12.5px]',
        size === 'md' && 'h-10 px-4 text-[13.5px]',
        size === 'lg' && 'h-12 px-6 text-[15px]',
        variant === 'primary' && 'bg-night text-white shadow-sm hover:bg-black',
        variant === 'lime' && 'bg-lime text-night shadow-sm hover:bg-lime-2',
        variant === 'clay' && 'bg-clay text-white hover:bg-[#a14e24]',
        variant === 'secondary' && 'bg-white text-ink ring-1 ring-line-strong hover:bg-paper hover:ring-ink-3/40',
        variant === 'ghost' && 'text-ink-2 hover:bg-paper-2 hover:text-ink',
        variant === 'danger' && 'bg-white text-rust ring-1 ring-rust/30 hover:bg-rust-soft',
        className,
      )}
    >
      {loading ? <Loader2 size={16} className="animate-spin" /> : icon}
      {children}
    </button>
  ),
);

const inputCls = 'h-10 w-full rounded-xl border border-line-strong bg-white px-3 text-[13.5px] text-ink placeholder:text-ink-3 transition-shadow focus:border-leaf focus:outline-none focus:ring-4 focus:ring-lime/35 disabled:bg-paper-2 disabled:text-ink-3';
// Se il chiamante passa una larghezza (w-36, flex-1…), quella vince su w-full.
const fieldCls = (className?: string) => (className && /(^|\s)(w-|flex-1|max-w-)/.test(className) ? inputCls.replace('w-full ', '') : inputCls);
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => <input ref={ref} {...p} className={cx(fieldCls(className), className)} />);
// ------------------------------------------------------------ Menu a tendina

/** Testo semplice di un nodo React (per le etichette delle opzioni e la ricerca da tastiera). */
function nodeText(n: ReactNode): string {
  if (n == null || typeof n === 'boolean') return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(nodeText).join('');
  if (isValidElement(n)) return nodeText((n.props as any).children);
  return '';
}
type SelOpt = { value: string; label: string; disabled?: boolean; group?: string };
/** Legge <option> e <optgroup> dai figli, come farebbe il <select> nativo. */
function readOptions(children: ReactNode, group?: string, out: SelOpt[] = []): SelOpt[] {
  Children.forEach(children, (c) => {
    if (!isValidElement(c)) return;
    const pr: any = c.props;
    if (c.type === 'option') {
      const label = nodeText(pr.children);
      out.push({ value: pr.value != null ? String(pr.value) : label, label, disabled: !!pr.disabled, group });
    } else if (c.type === 'optgroup') readOptions(pr.children, pr.label, out);
    else if (c.type === Fragment) readOptions(pr.children, group, out);
  });
  return out;
}
let selSeq = 0;

/**
 * Menu a tendina con lo stile del gestionale. Stessa interfaccia del <select>:
 * figli <option>/<optgroup>, value, onChange(e) con e.target.value.
 * Tastiera: frecce, Home/Fine, Invio/Spazio, Esc, lettere per saltare alla voce.
 * L'elenco si apre in un livello sopra la pagina (non viene tagliato da tabelle o finestre).
 */
export function Select({ className, children, value, defaultValue, onChange, disabled, id, required, title, autoFocus, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  const options = readOptions(children);
  const [inner, setInner] = useState(String(defaultValue ?? options[0]?.value ?? ''));
  const cur = value !== undefined ? String(value ?? '') : inner;
  const selected = options.find((o) => o.value === cur);
  const [open, setOpen] = useState(false);
  const [idx, setIdx] = useState(-1);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; width: number; maxH: number }>({ left: 0, width: 0, maxH: 300 });
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [uid] = useState(() => `sel-${++selSeq}`);
  const typed = useRef({ text: '', t: 0 });
  const enabled = options.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0);

  const place = useCallback(() => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const vh = window.innerHeight, vw = window.innerWidth;
    const below = vh - r.bottom - 12, above = r.top - 12;
    const up = below < 220 && above > below;
    const width = Math.min(Math.max(r.width, 180), vw - 16);
    const left = Math.max(8, Math.min(r.left, vw - width - 8));
    setPos(up ? { bottom: vh - r.top + 6, left, width, maxH: Math.min(320, above) } : { top: r.bottom + 6, left, width, maxH: Math.min(320, below) });
  }, []);
  const openList = (at?: number) => {
    if (disabled) return;
    place();
    const si = options.findIndex((o) => o.value === cur);
    setIdx(at ?? (si >= 0 ? si : enabled[0] ?? -1));
    setOpen(true);
  };
  const close = (focus = true) => { setOpen(false); if (focus) btn.current?.focus(); };
  const pick = (i: number) => {
    const o = options[i];
    if (!o || o.disabled) return;
    if (value === undefined) setInner(o.value);
    if (o.value !== cur) onChange?.({ target: { value: o.value, name: rest.name }, currentTarget: { value: o.value, name: rest.name } } as any);
    close();
  };
  const step = (from: number, dir: 1 | -1) => {
    const k = enabled.indexOf(from);
    if (k < 0) return dir > 0 ? enabled[0] : enabled[enabled.length - 1];
    return enabled[Math.max(0, Math.min(enabled.length - 1, k + dir))];
  };

  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => { const t = e.target as Node; if (!btn.current?.contains(t) && !list.current?.contains(t)) close(false); };
    const re = () => place();
    document.addEventListener('mousedown', out);
    window.addEventListener('resize', re);
    window.addEventListener('scroll', re, true);
    return () => { document.removeEventListener('mousedown', out); window.removeEventListener('resize', re); window.removeEventListener('scroll', re, true); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, place]);
  useEffect(() => { if (open && idx >= 0) list.current?.querySelector(`[data-i="${idx}"]`)?.scrollIntoView({ block: 'nearest' }); }, [open, idx]);

  const onKey = (e: React.KeyboardEvent) => {
    if (disabled) return;
    const k = e.key;
    if (!open) {
      if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Enter' || k === ' ') { e.preventDefault(); openList(); }
      return;
    }
    if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); close(); }
    else if (k === 'ArrowDown') { e.preventDefault(); setIdx((i) => step(i, 1)); }
    else if (k === 'ArrowUp') { e.preventDefault(); setIdx((i) => step(i, -1)); }
    else if (k === 'Home') { e.preventDefault(); setIdx(enabled[0]); }
    else if (k === 'End') { e.preventDefault(); setIdx(enabled[enabled.length - 1]); }
    else if (k === 'Enter' || k === ' ') { e.preventDefault(); pick(idx); }
    else if (k === 'Tab') close(false);
    else if (k.length === 1 && /\S/.test(k)) {
      const now = Date.now();
      typed.current = { text: (now - typed.current.t < 700 ? typed.current.text : '') + k.toLowerCase(), t: now };
      const hit = enabled.find((i) => options[i].label.toLowerCase().startsWith(typed.current.text));
      if (hit != null) setIdx(hit);
    }
  };

  // Voce vuota tipo «Scegli…» in grigio; «Tutte le sedi» (anch'essa vuota) resta una scelta normale
  const isPlaceholder = !selected || (selected.value === '' && /scegli|seleziona|non indicat|^\W*$/i.test(selected.label));
  let lastGroup: string | undefined;
  return (
    <>
      <button
        ref={btn}
        type="button"
        id={id}
        title={title}
        autoFocus={autoFocus}
        disabled={disabled}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? uid : undefined}
        aria-activedescendant={open && idx >= 0 ? `${uid}-${idx}` : undefined}
        aria-required={required || undefined}
        aria-label={rest['aria-label']}
        aria-labelledby={rest['aria-labelledby']}
        aria-describedby={rest['aria-describedby']}
        aria-invalid={rest['aria-invalid']}
        onClick={(e) => { e.preventDefault(); open ? close() : openList(); }}
        onKeyDown={onKey}
        className={cx(fieldCls(className), 'flex cursor-pointer items-center gap-2 pr-2.5 text-left hover:border-ink-3/50 disabled:cursor-not-allowed', open && 'border-leaf ring-4 ring-lime/35', className)}
      >
        <span className={cx('min-w-0 flex-1 truncate', isPlaceholder && 'text-ink-3')}>{selected?.label || ' '}</span>
        <ChevronDown size={15} aria-hidden className={cx('shrink-0 text-ink-3 transition-transform duration-150', open && 'rotate-180 text-ink')} />
      </button>
      {open && createPortal(
        <ul
          ref={list}
          id={uid}
          role="listbox"
          aria-label={rest['aria-label']}
          onMouseDown={(e) => e.preventDefault()}
          style={{ top: pos.top, bottom: pos.bottom, left: pos.left, minWidth: pos.width, maxWidth: Math.max(pos.width, Math.min(440, window.innerWidth - pos.left - 8)), maxHeight: pos.maxH }}
          className="sel-pop fixed z-[80] overflow-y-auto rounded-2xl bg-white p-1.5 shadow-[0_12px_40px_-12px_rgb(25_29_26/0.35)] ring-1 ring-ink/8 scroll-thin"
        >
          {options.map((o, i) => {
            const head = o.group && o.group !== lastGroup ? o.group : null;
            lastGroup = o.group;
            const sel = o.value === cur && !(o.value === '' && isPlaceholder);
            return (
              <Fragment key={`${o.group ?? ''}|${o.value}|${i}`}>
                {head && <li role="presentation" className="px-3 pb-1 pt-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-3 first:pt-1">{head}</li>}
                <li
                  id={`${uid}-${i}`}
                  data-i={i}
                  role="option"
                  aria-selected={sel}
                  aria-disabled={o.disabled || undefined}
                  onMouseEnter={() => !o.disabled && setIdx(i)}
                  onClick={() => pick(i)}
                  className={cx(
                    'flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-[13.5px] leading-snug',
                    o.group && 'pl-4',
                    i === idx && !o.disabled && 'bg-paper-2',
                    sel ? 'font-semibold text-ink' : 'text-ink-2',
                    o.disabled && 'cursor-not-allowed opacity-45',
                    o.value === '' && !sel && 'text-ink-3',
                  )}
                >
                  <span className="min-w-0 flex-1">{o.label || ' '}</span>
                  {sel && <Check size={15} aria-hidden className="shrink-0 text-leaf" />}
                </li>
              </Fragment>
            );
          })}
          {!options.length && <li className="px-3 py-2 text-[13px] text-ink-3">Nessuna voce</li>}
        </ul>,
        document.body,
      )}
    </>
  );
}
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx(fieldCls(className), 'h-auto min-h-[72px] py-2', className)} />;

/**
 * Campo con etichetta. `required` mostra l'asterisco (ART-2): visivo per chi vede, «obbligatorio» letto dagli screen reader.
 * Gli obbligatori devono corrispondere ai controlli del server. Accanto al modulo va messa <RequiredNote />.
 */
export function Field({ label, hint, error, children, className, required }: { label: ReactNode; hint?: ReactNode; error?: string | null; children: ReactNode; className?: string; required?: boolean }) {
  return (
    <label className={cx('relative flex min-w-0 flex-col gap-1', className)}>
      <span className="text-[12.5px] font-semibold text-ink-2">
        {label}
        {required && <><span aria-hidden="true" className="ml-0.5 text-rust">*</span><span className="sr-only"> (obbligatorio)</span></>}
      </span>
      {children}
      {hint && !error && <span className="text-[12px] text-ink-3">{hint}</span>}
      {error && <span className="text-[12px] text-rust">{error}</span>}
    </label>
  );
}

/**
 * Nota che spiega l'asterisco (ART-2). Nelle anagrafiche (`later`) i campi facoltativi si completano dopo (D3);
 * nelle operazioni (arrivo, vendita…) sono solo facoltativi.
 */
export function RequiredNote({ later = true, className }: { later?: boolean; className?: string }) {
  return (
    <p className={cx('text-[12px] text-ink-3', className)}>
      <span aria-hidden="true" className="font-semibold text-rust">*</span> campo obbligatorio.{' '}
      {later ? 'I campi senza * si possono completare dopo.' : 'Gli altri sono facoltativi.'}
    </p>
  );
}

/** Sezione richiudibile di un modulo (ART-3), chiusa all'inizio. Usa <details>: tastiera e screen reader funzionano da soli. */
export function FormSection({ title, sub, children, defaultOpen = false }: { title: ReactNode; sub?: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  return (
    <details open={defaultOpen} className="group rounded-2xl bg-paper/70 ring-1 ring-line">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-2xl px-4 py-3 text-[13px] font-semibold text-ink hover:bg-paper focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-lime/35 [&::-webkit-details-marker]:hidden">
        <ChevronDown size={15} className="shrink-0 -rotate-90 text-ink-3 transition-transform group-open:rotate-0" />
        <span>{title}</span>
        {sub && <span className="ml-1 truncate text-[12px] font-normal text-ink-3">{sub}</span>}
      </summary>
      <div className="space-y-4 px-4 pb-4 pt-1">{children}</div>
    </details>
  );
}

/**
 * Scelta da elenco con ricerca (ART-1). In fondo all'elenco può esserci un'azione («+ Nuova varietà…»)
 * che riceve il testo cercato. Tastiera: frecce, Invio, Esc.
 */
export type ComboOption = { value: string; label: string; sub?: string };
export function ComboBox({ value, onChange, options, placeholder, action, id, invalid }: {
  value: string; onChange: (v: string) => void; options: ComboOption[]; placeholder?: string;
  action?: { label: (q: string) => ReactNode; onSelect: (q: string) => void }; id?: string; invalid?: boolean;
}) {
  const selected = options.find((o) => o.value === value);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [idx, setIdx] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const listId = (id ?? 'combo') + '-list';
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = options.filter((o) => words.every((w) => `${o.label} ${o.sub ?? ''}`.toLowerCase().includes(w))).slice(0, 50);
  const total = list.length + (action ? 1 : 0);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) { setOpen(false); setQ(''); } };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  useEffect(() => { box.current?.querySelector(`[data-i="${idx}"]`)?.scrollIntoView({ block: 'nearest' }); }, [idx]);
  const pick = (i: number) => {
    if (i < list.length) { onChange(list[i].value); setOpen(false); setQ(''); }
    else if (action) { const text = q.trim(); setOpen(false); setQ(''); action.onSelect(text); }
  };
  return (
    <div ref={box} className="relative">
      <input
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-invalid={invalid || undefined}
        aria-activedescendant={open && total ? `${listId}-${idx}` : undefined}
        autoComplete="off"
        className={cx(inputCls, 'pr-8')}
        placeholder={placeholder}
        value={open ? q : selected ? `${selected.label}${selected.sub ? ' · ' + selected.sub : ''}` : ''}
        onFocus={() => { setOpen(true); setIdx(0); }}
        onClick={() => setOpen(true)}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setIdx(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setIdx((i) => Math.min(total - 1, i + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
          else if (e.key === 'Enter' && open && total) { e.preventDefault(); pick(idx); }
          else if (e.key === 'Escape' && open) { e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); setOpen(false); setQ(''); }
          else if (e.key === 'Tab') { setOpen(false); setQ(''); }
        }}
      />
      <ChevronDown size={15} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-3" />
      {open && (
        <ul id={listId} role="listbox" className="absolute left-0 right-0 top-[calc(100%+4px)] z-30 max-h-64 overflow-y-auto rounded-2xl bg-white py-1 shadow-2xl ring-1 ring-ink/5 scroll-thin">
          {list.map((o, i) => (
            <li key={o.value} id={`${listId}-${i}`} data-i={i} role="option" aria-selected={o.value === value} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(i)} onMouseEnter={() => setIdx(i)}
              className={cx('cursor-pointer px-3.5 py-2 text-[13px]', i === idx && 'bg-paper', o.value === value && 'font-semibold')}>
              <span className="font-mono text-[12.5px]">{o.label}</span>{o.sub && <span className="text-ink-2"> · {o.sub}</span>}
            </li>
          ))}
          {!list.length && <li className="px-3.5 py-2 text-[12.5px] text-ink-3">Nessun risultato per «{q}»</li>}
          {action && (
            <li id={`${listId}-${list.length}`} data-i={list.length} role="option" aria-selected={false} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(list.length)} onMouseEnter={() => setIdx(list.length)}
              className={cx('cursor-pointer border-t border-line px-3.5 py-2.5 text-[13px] font-semibold text-leaf', idx === list.length && 'bg-lime-soft')}>
              {action.label(q.trim())}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

export function Checkbox({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-ink-2">
      <input type="checkbox" className="h-4 w-4 accent-[var(--color-leaf)]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

/**
 * Pulsante con menu a tendina («Altre azioni»). Accessibile: frecce su/giù, Esc chiude e riporta il focus al pulsante.
 * Ogni voce può avere una riga di spiegazione.
 */
export type MenuItem = { id: string; label: ReactNode; hint?: ReactNode; icon?: ReactNode; onSelect: () => void; disabled?: boolean; danger?: boolean };
export function MenuButton({ label, icon, items, size = 'md', align = 'right', className }: { label: ReactNode; icon?: ReactNode; items: MenuItem[]; size?: 'sm' | 'md'; align?: 'left' | 'right'; className?: string }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left?: number; right?: number }>({ top: 0 });
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const focusItem = (dir: 1 | -1 | 0) => {
    const els = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? [])];
    if (!els.length) return;
    const i = els.indexOf(document.activeElement as HTMLButtonElement);
    els[dir === 0 ? 0 : (i + dir + els.length) % els.length].focus();
  };
  // Posizione fissa calcolata dal pulsante: il menu non viene tagliato dai riquadri con overflow nascosto
  const toggle = () => {
    const r = btn.current?.getBoundingClientRect();
    if (r) setPos(align === 'right' ? { top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) } : { top: r.bottom + 6, left: Math.min(r.left, window.innerWidth - 296) });
    setOpen((o) => !o);
  };
  useEffect(() => {
    if (!open) return;
    focusItem(0);
    const away = (e: Event) => {
      if (!menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener('mousedown', away);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('mousedown', away);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open]);
  if (!items.length) return null;
  return (
    <div className={cx('relative inline-block', className)}>
      <Button ref={btn} size={size} icon={icon} aria-haspopup="menu" aria-expanded={open} onClick={toggle} onKeyDown={(e) => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); toggle(); } }}>
        {label}
        <ChevronDown size={14} className={cx('transition-transform', open && 'rotate-180')} />
      </Button>
      {open && (
        <div
          ref={menu}
          role="menu"
          style={pos}
          className="rise fixed z-40 w-72 max-w-[calc(100vw-16px)] overflow-hidden rounded-2xl bg-white py-1.5 shadow-2xl ring-1 ring-ink/5"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); focusItem(1); }
            if (e.key === 'ArrowUp') { e.preventDefault(); focusItem(-1); }
            if (e.key === 'Escape' || e.key === 'Tab') { e.stopPropagation(); setOpen(false); if (e.key === 'Escape') btn.current?.focus(); }
          }}
        >
          {items.map((it) => (
            <button
              key={it.id}
              role="menuitem"
              disabled={it.disabled}
              className={cx('flex w-full items-start gap-2.5 px-4 py-2 text-left text-[13px] outline-none hover:bg-paper focus-visible:bg-lime-soft disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent', it.danger ? 'text-rust' : 'text-ink')}
              onClick={() => { setOpen(false); it.onSelect(); }}
            >
              {it.icon && <span className="mt-0.5 shrink-0 text-ink-2">{it.icon}</span>}
              <span className="min-w-0">
                <span className="block font-semibold">{it.label}</span>
                {it.hint && <span className="block text-[11.5px] font-normal leading-snug text-ink-3">{it.hint}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------ Layout

export function PageHeader({ title, sub, actions, crumbs, help, icon }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; crumbs?: ReactNode; help?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="mb-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-1 basis-[420px] items-center gap-3.5">
          {icon && <div className="hidden h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white text-ink shadow-[var(--shadow-card)] sm:flex">{icon}</div>}
          <div className="min-w-0">
            {crumbs && <div className="mb-0.5 text-[12px] font-medium text-ink-3">{crumbs}</div>}
            <h1 className="text-[28px] font-extrabold leading-tight tracking-[-0.03em] text-ink">{title}</h1>
            {sub && <p className="mt-1 max-w-3xl text-[14px] leading-relaxed text-ink-2">{sub}</p>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {help && <Help id={typeof title === 'string' ? title : 'pagina'}>{help}</Help>}
    </div>
  );
}

/** Riquadro "Come funziona": spiega la pagina in parole semplici. Si chiude e resta chiuso. */
export function Help({ id, children, title = 'Come funziona questa pagina' }: { id: string; children: ReactNode; title?: ReactNode }) {
  const k = `help:${id}`;
  const [open, setOpen] = useState(() => localStorage.getItem(k) !== '0');
  const toggle = () => { localStorage.setItem(k, open ? '0' : '1'); setOpen(!open); };
  return (
    <div className={cx('mt-5 rounded-[20px] bg-white/65 text-[13.5px] text-ink-2 ring-1 ring-white', open ? 'px-5 py-4' : 'inline-flex')}>
      <button onClick={toggle} aria-expanded={open} className={cx('flex items-center gap-2.5 font-semibold text-ink', !open && 'px-3.5 py-2 text-[12.5px]')}>
        <span className={cx('flex items-center justify-center rounded-full bg-lime-soft text-leaf', open ? 'h-7 w-7' : 'h-5 w-5')}><Lightbulb size={open ? 15 : 12} /></span>
        {title}
        <ChevronDown size={15} className={cx('text-ink-3 transition-transform', open && 'rotate-180')} />
      </button>
      {open && <div className="mt-3 max-w-[78ch] space-y-1.5 pl-[38px] leading-relaxed [&_b]:font-semibold [&_b]:text-ink [&_ol]:list-decimal [&_ol]:space-y-1 [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5">{children}</div>}
    </div>
  );
}

export function Card({ title, sub, actions, children, className, pad = true }: { title?: ReactNode; sub?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={cx('overflow-hidden rounded-[var(--radius-card)] bg-white shadow-[var(--shadow-card)]', className)}>
      {(title || actions) && (
        <header className={cx('flex items-start justify-between gap-3 px-6 pt-5', pad ? 'pb-1' : 'pb-3')}>
          <div className="min-w-0">
            <h2 className="text-[15.5px] font-bold tracking-[-0.015em] text-ink">{title}</h2>
            {sub && <p className="mt-1 text-[12.5px] leading-snug text-ink-3">{sub}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
        </header>
      )}
      <div className={pad ? (title || actions ? 'px-6 pb-6 pt-4' : 'p-6') : ''}>{children}</div>
    </section>
  );
}

export function Stat({ label, value, sub, tone, icon }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'leaf' | 'clay' | 'rust'; icon?: ReactNode }) {
  return (
    <div className="flex items-start gap-3.5 rounded-[20px] bg-white px-5 py-4 shadow-[var(--shadow-card)]">
      {icon && <div className={cx('hidden h-10 w-10 shrink-0 items-center justify-center rounded-full sm:flex', tone === 'rust' ? 'bg-rust-soft text-rust' : tone === 'clay' ? 'bg-clay-soft text-clay' : 'bg-paper text-ink-2')}>{icon}</div>}
      <div className="min-w-0">
        <div className={cx('num text-[22px] font-bold leading-tight tracking-[-0.02em]', tone === 'clay' && 'text-clay', tone === 'rust' && 'text-rust', tone === 'leaf' && 'text-leaf')}>{value}</div>
        <div className="text-[12.5px] font-medium text-ink-2">{label}</div>
        {sub && <div className="mt-0.5 text-[11.5px] text-ink-3">{sub}</div>}
      </div>
    </div>
  );
}

export function Empty({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center text-sm text-ink-3">
      {icon}
      {children}
    </div>
  );
}
export const Loading = () => (
  <div className="flex items-center gap-2 p-6 text-sm text-ink-3">
    <Loader2 size={16} className="animate-spin" /> Caricamento…
  </div>
);
export const ErrorBox = ({ children }: { children: ReactNode }) =>
  children ? (
    <div className="flex items-start gap-2 rounded-xl bg-rust-soft px-3.5 py-2.5 text-[13.5px] text-rust" role="alert">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" />
      <div>{children}</div>
    </div>
  ) : null;
export const InfoBox = ({ children, tone = 'sky' }: { children: ReactNode; tone?: 'sky' | 'amber' | 'leaf' }) => (
  <div className={cx('rounded-xl px-3.5 py-2.5 text-[13px] leading-relaxed', tone === 'sky' && 'bg-sky-soft text-sky', tone === 'amber' && 'bg-amber-soft text-amber', tone === 'leaf' && 'bg-leaf-soft text-leaf-2')}>{children}</div>
);

// ------------------------------------------------------------ Modale

// Modali aperte una sopra l'altra (es. «+ Nuova varietà…» dentro Nuovo articolo): Esc chiude solo quella in cima
const modalStack: symbol[] = [];
export function Modal({ title, sub, onClose, children, footer, width = 'max-w-xl' }: { title: ReactNode; sub?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: string }) {
  const me = useRef(Symbol('modal'));
  useEffect(() => {
    const id = me.current;
    modalStack.push(id);
    return () => { modalStack.splice(modalStack.indexOf(id), 1); };
  }, []);
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && modalStack[modalStack.length - 1] === me.current && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-night/45 p-3 pt-[5vh] backdrop-blur-[3px] no-print sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" className={cx('rise w-full overflow-hidden rounded-[26px] bg-white shadow-2xl ring-1 ring-ink/5', width)}>
        <div className="flex items-start justify-between gap-4 px-6 pb-3 pt-5">
          <div className="min-w-0">
            <h2 className="text-[19px] font-bold leading-tight tracking-[-0.01em]">{title}</h2>
            {sub && <div className="mt-1 text-[13px] text-ink-2">{sub}</div>}
          </div>
          <button onClick={onClose} className="rounded-full p-1.5 text-ink-3 hover:bg-paper-2 hover:text-ink" aria-label="Chiudi">
            <X size={18} />
          </button>
        </div>
        <div className="max-h-[72vh] overflow-y-auto px-6 pb-5 pt-1 scroll-thin">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-paper/60 px-6 py-3.5">{footer}</div>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------ Elementi di dominio

/** Codice lotto: prefisso sede in tono minore, radice e suffisso in evidenza */
export function LotCode({ code, size = 'md', className }: { code: string; size?: 'sm' | 'md' | 'lg' | 'xl'; className?: string }) {
  const short = shortCode(code);
  const parts = short.split('-');
  const root = parts.slice(0, 2).join('-');
  const suffix = parts[2];
  return (
    <span className={cx('font-mono whitespace-nowrap', size === 'sm' && 'text-[12px]', size === 'md' && 'text-[13px]', size === 'lg' && 'text-lg', size === 'xl' && 'text-3xl font-semibold tracking-tight', className)}>
      <span className="text-ink-3">{sitePrefix(code)}-</span>
      <span className="font-semibold text-ink">{root}</span>
      {suffix && <span className="font-semibold text-clay">-{suffix}</span>}
    </span>
  );
}

const STATUS: Record<string, string> = {
  aperto: 'bg-leaf-soft text-leaf-2',
  chiuso: 'bg-paper-2 text-ink-3',
  bloccato: 'bg-rust-soft text-rust',
  annullato: 'bg-paper-2 text-ink-3 line-through',
  attiva: 'bg-sky-soft text-sky',
  evasa: 'bg-leaf-soft text-leaf-2',
  annullata: 'bg-paper-2 text-ink-3',
  emesso: 'bg-leaf-soft text-leaf-2',
  attivo: 'bg-leaf-soft text-leaf-2',
  fuori_produzione: 'bg-paper-2 text-ink-3',
  // Parco macchine e registro DDT
  fermo: 'bg-amber-soft text-amber',
  venduto: 'bg-paper-2 text-ink-3',
  rottamato: 'bg-paper-2 text-ink-3',
  restituito: 'bg-paper-2 text-ink-3',
  programmato: 'bg-sky-soft text-sky',
  rinnovata: 'bg-paper-2 text-ink-3',
  urgente: 'bg-rust-soft text-rust',
  scaduto: 'bg-rust-soft text-rust',
  preavviso: 'bg-amber-soft text-amber',
  avviso: 'bg-amber-soft text-amber',
  registrato: 'bg-sky-soft text-sky',
  fatturato: 'bg-leaf-soft text-leaf-2',
  contestato: 'bg-clay-soft text-clay',
  in_preparazione: 'bg-paper-2 text-ink-2',
  in_viaggio: 'bg-sky-soft text-sky',
  consegnato: 'bg-amber-soft text-amber',
  completo: 'bg-leaf-soft text-leaf-2',
  mancante: 'bg-rust-soft text-rust',
  ricevuto: 'bg-leaf-soft text-leaf-2',
  non_necessario: 'bg-paper-2 text-ink-3',
  ingresso: 'bg-sky-soft text-sky',
  uscita: 'bg-lime-soft text-leaf-2',
};
export function Badge({ children, tone, className }: { children: ReactNode; tone?: string; className?: string }) {
  return <span className={cx('inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wide', STATUS[tone ?? String(children)] ?? 'bg-paper-2 text-ink-2', className)}>{String(children).replace('_', ' ')}</span>;
}

export const Th = ({ children, className, onClick, sorted }: { children?: ReactNode; className?: string; onClick?: () => void; sorted?: 'asc' | 'desc' | null }) => (
  <th
    onClick={onClick}
    className={cx('sticky top-0 z-[1] whitespace-nowrap border-b border-line bg-[#f8f9f6] px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3 first:pl-6 last:pr-6', onClick && 'cursor-pointer select-none hover:text-ink', className)}
    aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}
  >
    {children}
    {sorted && <span className="ml-1">{sorted === 'asc' ? '↑' : '↓'}</span>}
  </th>
);
export const Td = ({ children, className, ...p }: { children?: ReactNode; className?: string; colSpan?: number; title?: string }) => (
  <td {...p} className={cx('border-b border-line/70 px-4 py-3 align-middle first:pl-6 last:pr-6', className)}>
    {children}
  </td>
);

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { id: T; label: ReactNode; count?: number }[] }) {
  return (
    <div className="inline-flex max-w-full gap-1 overflow-x-auto rounded-full bg-paper-2 p-1 scroll-thin" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={cx('whitespace-nowrap rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition-colors', value === t.id ? 'bg-white text-ink shadow-sm' : 'text-ink-3 hover:text-ink')}
        >
          {t.label}
          {t.count != null && <span className={cx('ml-1.5 rounded-full px-1.5 text-[11px]', value === t.id ? 'bg-lime text-night' : 'bg-white/70 text-ink-2')}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Esegue un'azione asincrona gestendo caricamento ed errore */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e: any) {
      setError(e.message);
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
}
