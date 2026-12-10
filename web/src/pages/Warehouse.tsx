import { useEffect, useMemo, useState, DragEvent, MouseEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronRight, Building2, Sun, Warehouse as Greenhouse, Search, Repeat2, Trash, Merge, Printer, ClipboardCheck, Truck, GitBranch, MoveRight, Lock, FileText, Undo2, X, Hand, MoreHorizontal } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api } from '../lib/api';
import { n, date, ORIGIN_LABEL, eur3, lotsPlants } from '../lib/format';
import { useFetch, Input, Select, Checkbox, Badge, LotCode, Loading, Empty, Th, Td, Button, cx, useToast, ErrorBox, Help, MenuButton } from '../components/ui';
import { MoveModal, RepotModal, ScrapModal, MergeModal, AdjustModal, TransferModal, LabelModal, MoveItem } from '../components/LotActions';

type Folder = { site?: string; location_id?: number; label: string };
type Row = any;

/** Aggiunge o toglie senza modificare l'insieme originale (lo stato React va trattato come immutabile). */
function toggleIn<T>(s: Set<T>, v: T): Set<T> {
  const n = new Set(s);
  if (n.has(v)) n.delete(v);
  else n.add(v);
  return n;
}

function TreeNode({ node, depth, sel, onSelect, onDrop, expanded, toggle }: any) {
  const [over, setOver] = useState(false);
  const isSite = depth === 0;
  const id = isSite ? `s:${node.code}` : `l:${node.id}`;
  const open = expanded.has(id);
  const active = isSite ? sel.site === node.code && !sel.location_id : sel.location_id === node.id;
  const Icon = isSite ? Building2 : node.type === 'terrazza' ? Sun : Greenhouse;
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (!isSite) onDrop(node);
  };
  return (
    <li>
      <div
        onDragOver={(e) => {
          if (!isSite) {
            e.preventDefault();
            setOver(true);
          }
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={cx('group flex cursor-pointer items-center gap-1.5 rounded-xl py-1.5 pr-2.5 text-[13px] transition-colors', active ? 'bg-night text-white' : 'hover:bg-paper', over && 'drop-target')}
        style={{ paddingLeft: depth * 14 + 4 }}
        onClick={() => onSelect(isSite ? { site: node.code, label: node.code } : { location_id: node.id, label: node.full_code })}
        title={isSite ? node.name : node.name ?? undefined}
      >
        <button
          className={cx('rounded p-0.5', !node.children?.length && 'invisible')}
          onClick={(e) => {
            e.stopPropagation();
            toggle(id);
          }}
          aria-label={open ? 'Chiudi' : 'Apri'}
        >
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        <Icon size={14} className={cx(active ? 'text-lime' : isSite ? 'text-ink-2' : node.type === 'terrazza' ? 'text-amber' : 'text-leaf')} />
        <span className={cx('whitespace-nowrap font-medium', isSite && 'font-semibold')}>{isSite ? node.code : node.code}</span>
        <span className={cx('ml-auto whitespace-nowrap pl-2 num text-[11px]', active ? 'text-white/75' : 'text-ink-3')}>
          {node.lots ? lotsPlants(node.lots, node.pcs) : 'vuota'}
        </span>
      </div>
      {open && node.children?.length > 0 && (
        <ul>
          {node.children.map((c: any) => (
            <TreeNode key={c.id} node={c} depth={depth + 1} sel={sel} onSelect={onSelect} onDrop={onDrop} expanded={expanded} toggle={toggle} />
          ))}
        </ul>
      )}
    </li>
  );
}

type SortKey = 'code' | 'article_code' | 'pcs' | 'birth_date' | 'days_here' | 'status';

export default function Warehouse() {
  const { can } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const tree = useFetch<any[]>('/locations/tree');
  const [sel, setSel] = useState<Folder>(() => {
    const l = params.get('loc') ?? params.get('area');
    const s = params.get('site');
    return l ? { location_id: Number(l), label: '' } : { site: s ?? 'IT-001', label: s ?? 'IT-001' };
  });
  const [expanded, setExpanded] = useState<Set<string>>(new Set(['s:IT-001', 's:IT-002']));
  const [showClosed, setShowClosed] = useState(false);
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: 'code', dir: 1 });
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const rows = useFetch<Row[]>('/lots/folder', { site: sel.site, location_id: sel.location_id, closed: showClosed ? 1 : undefined });
  const [modal, setModal] = useState<any>(null);
  const [ctx, setCtx] = useState<{ x: number; y: number; row: Row } | null>(null);
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<any[] | null>(null);
  const [pot, setPot] = useState('');
  const [undo, setUndo] = useState<{ op_id: number; label: string } | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);

  const folderLabel = useMemo(() => {
    if (sel.site) return sel.site;
    const find = (nodes: any[]): any => nodes?.flatMap((x) => [x, ...(find(x.children) ?? [])]);
    const all = find(tree.data ?? []) ?? [];
    return all.find((x: any) => x.id === sel.location_id)?.full_code ?? '';
  }, [sel, tree.data]);
  const folderNode = useMemo(() => {
    const flat = (nodes: any[]): any[] => nodes?.flatMap((x) => [x, ...flat(x.children ?? [])]) ?? [];
    return flat(tree.data ?? []).find((x) => (sel.site ? x.code === sel.site && !x.id : x.id === sel.location_id));
  }, [sel, tree.data]);

  useEffect(() => {
    setChecked(new Set());
    setParams(sel.site ? { site: sel.site } : { loc: String(sel.location_id) }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel]);

  useEffect(() => {
    if (!search.trim()) return setFound(null);
    const t = setTimeout(() => api('/lots/search', { query: { q: search } }).then(setFound), 200);
    return () => clearTimeout(t);
  }, [search]);

  const key = (r: Row) => `${r.lot_id}:${r.location_id}`;
  const list = useMemo(() => {
    const q = filter.trim().toUpperCase();
    const out = (rows.data ?? []).filter((r) => (!q || r.code.includes(q) || r.article_code.includes(q) || (r.variety_name ?? '').toUpperCase().includes(q)) && (!pot || (r.pot_desc ?? 'Nessun vaso indicato') === pot));
    return out.sort((a, b) => {
      const va = a[sort.k] ?? '';
      const vb = b[sort.k] ?? '';
      return (typeof va === 'number' ? va - vb : String(va).localeCompare(String(vb))) * sort.dir;
    });
  }, [rows.data, filter, sort, pot]);
  const pots = useMemo(() => [...new Set((rows.data ?? []).map((r) => r.pot_desc ?? 'Nessun vaso indicato'))].sort(), [rows.data]);
  const selected = list.filter((r) => checked.has(key(r)));
  const totals = list.reduce((s, r) => s + (r.pcs > 0 ? r.pcs : 0), 0);
  // Un lotto diviso tra più settori della stessa serra conta una volta sola
  const openLots = new Set(list.filter((r) => r.pcs > 0).map((r) => r.lot_id)).size;
  const closedShown = new Set(list.filter((r) => r.status === 'chiuso').map((r) => r.lot_id)).size;

  const refresh = () => {
    rows.reload();
    tree.reload();
    setChecked(new Set());
  };
  const done = (info?: { op_id?: number; label?: string }) => {
    setModal(null);
    refresh();
    if (info?.op_id && modal?.type === 'move' && can('rettifiche')) setUndo({ op_id: info.op_id, label: info.label ?? '' });
  };
  const undoMove = async () => {
    if (!undo) return;
    setUndoBusy(true);
    try {
      await api(`/ops/${undo.op_id}/reverse`, { body: { reason: 'Annulla spostamento' } });
      toast('Spostamento annullato: registrato lo storno');
      setUndo(null);
      refresh();
    } catch (e: any) {
      toast(e.message, 'err');
    } finally {
      setUndoBusy(false);
    }
  };
  const toggle = (id: string) => setExpanded((s) => toggleIn(s, id));

  const onDragStart = (e: DragEvent, r: Row) => {
    const items = checked.has(key(r)) ? selected : [r];
    e.dataTransfer.setData('application/json', JSON.stringify(items.map((i) => key(i))));
    e.dataTransfer.effectAllowed = 'move';
    (window as any).__dragItems = items;
  };
  const onDrop = (node: any) => {
    const items: Row[] = (window as any).__dragItems ?? [];
    (window as any).__dragItems = null;
    if (!items.length) return;
    const movable = items.filter((i) => i.status === 'aperto');
    if (movable.length < items.length) toast('I lotti bloccati o chiusi non si spostano', 'err');
    if (!movable.length) return;
    const crossSite = movable.some((i) => i.site_code !== node.site_code);
    if (crossSite) {
      if (!can('trasferisci')) return toast('Non hai il permesso di trasferire tra sedi', 'err');
      if (movable.length > 1) toast('Trasferimento tra sedi: un lotto alla volta. Apro il primo.', 'err');
      return setModal({ type: 'transfer', lot: movable[0], to: node.id });
    }
    if (!can('sposta')) return toast('Non hai il permesso di spostare', 'err');
    if (movable.some((i) => i.location_id === node.id)) return toast('Il lotto è già in questa posizione', 'err');
    setModal({ type: 'move', items: movable.map((i): MoveItem => ({ lot_id: i.lot_id, code: i.code, article_code: i.article_code, from_location_id: i.location_id, pcs: i.pcs, site_code: i.site_code })), to: node.id });
  };

  // MAG-3/MAG-4: in evidenza le azioni di tutti i giorni (Sposta per prima), le altre nel menu «Altre azioni»
  const actions = [
    { id: 'move', label: 'Sposta in altra serra', hint: 'Stessa sede, il lotto tiene il suo codice', icon: MoveRight, perm: 'sposta', need: 1, main: true },
    { id: 'repot', label: 'Rinvasa', hint: 'Vaso nuovo: nasce un lotto figlio', icon: Repeat2, perm: 'rinvasa', need: 1, main: true },
    { id: 'scrap', label: 'Scarta', hint: 'Piante morte, malate o di scarto', icon: Trash, perm: 'scarta', need: 1, main: true },
    { id: 'label', label: 'Etichetta', hint: 'Stampa l\'etichetta del lotto', icon: Printer, need: 1, main: true },
    { id: 'merge', label: 'Unisci', hint: 'Seleziona almeno due lotti dello stesso articolo', icon: Merge, perm: 'rinvasa', need: 2 },
    { id: 'transfer', label: 'Trasferisci ad altra sede', hint: 'Verso l\'altra sede: nasce un lotto nuovo', icon: Truck, perm: 'trasferisci', need: 1 },
    { id: 'adjust', label: 'Rettifica inventario', hint: 'Correggi i pezzi dopo un conteggio', icon: ClipboardCheck, perm: 'rettifiche', need: 1 },
    { id: 'tree', label: 'Albero genealogico', hint: 'Da dove viene e cosa ne è nato', icon: GitBranch, need: 1 },
  ].filter((a) => !a.perm || can(a.perm));
  const moveItems = (rowsSel: Row[]) => rowsSel.filter((i) => i.status === 'aperto').map((i): MoveItem => ({ lot_id: i.lot_id, code: i.code, article_code: i.article_code, from_location_id: i.location_id, pcs: i.pcs, site_code: i.site_code }));
  const enabled = (a: (typeof actions)[number]) => (a.id === 'move' ? selected.length > 0 : a.need === 1 ? selected.length === 1 : selected.length >= 2);
  const runAction = (id: string, rowsSel: Row[]) => {
    setCtx(null);
    const r = rowsSel[0];
    if (!r) return;
    const blocked = rowsSel.some((x) => x.status !== 'aperto');
    if (['move', 'repot', 'scrap', 'merge', 'transfer'].includes(id) && blocked) return toast('Operazione non possibile su un lotto bloccato o chiuso', 'err');
    if (id === 'move') return setModal({ type: 'move', items: moveItems(rowsSel), to: null });
    if (id === 'tree') return nav(`/lotti/${r.lot_id}?tab=albero`);
    if (id === 'label') return setModal({ type: 'label', ids: [...new Set(rowsSel.map((x) => x.lot_id))] });
    if (id === 'merge') return setModal({ type: 'merge', ids: [...new Set(rowsSel.map((x) => x.lot_id))] });
    setModal({ type: id, lot: r });
  };

  return (
    <div className="px-4 pb-6 pt-2 sm:px-6 lg:px-8" onClick={() => setCtx(null)}>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="flex items-center gap-3.5">
          <div className="hidden h-12 w-12 items-center justify-center rounded-2xl bg-white shadow-[var(--shadow-card)] sm:flex"><Greenhouse size={21} /></div>
          <div>
            <h1 className="text-[26px] font-bold leading-tight tracking-[-0.02em]">Magazzino</h1>
            <p className="text-[13.5px] text-ink-2">Le serre e le terrazze sono cartelle. Apri una cartella per vedere i lotti che contiene.</p>
          </div>
        </div>
        <div className="relative ml-auto w-full max-w-sm">
          <Search size={15} className="absolute left-3.5 top-3 text-ink-3" />
          <Input className="rounded-full pl-9" placeholder="Trova in quali serre è un lotto" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Trova un lotto nel magazzino" />
          {found && (
            <div className="rise absolute right-0 top-12 z-30 max-h-96 w-[28rem] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl bg-white shadow-2xl ring-1 ring-ink/5 scroll-thin">
              {found.length === 0 ? (
                <div className="p-4 text-sm text-ink-3">Nessun lotto trovato</div>
              ) : (
                found.map((f) => (
                  <div key={f.id} className="border-b border-line px-4 py-2.5 last:border-0">
                    <div className="flex items-center justify-between">
                      <Link to={`/lotti/${f.id}`} className="hover:underline"><LotCode code={f.code} size="sm" /></Link>
                      <Badge tone={f.status}>{f.status}</Badge>
                    </div>
                    <div className="text-[12px] text-ink-3">{f.article_code} · {n(f.stock)} pz · tocca una posizione per aprirla</div>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {f.positions.map((p: any) => (
                        <button
                          key={p.location_id}
                          className="rounded-full bg-lime-soft px-2 py-0.5 text-[11.5px] font-semibold text-leaf-2 hover:bg-lime"
                          onClick={() => {
                            setSel({ location_id: p.location_id, label: p.code });
                            setSearch('');
                            setFilter(f.code);
                          }}
                        >
                          {p.code} · {n(p.qty)}
                        </button>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
      <Help id="magazzino">
        <ul>
          <li><b>Per cambiare serra</b>: trascina uno o più lotti dall'elenco su una serra o terrazza a sinistra, oppure selezionali e premi <b>Sposta in altra serra</b>. Se trascini nell'altra sede diventa un <b>trasferimento ad altra sede</b> e nasce un lotto nuovo.</li>
          <li><b>Per le altre azioni</b> (rinvasa, scarta, etichetta e, in <b>Altre azioni</b>, unisci, trasferisci, rettifica) seleziona il lotto e usa i pulsanti, oppure fai clic destro sulla riga. Doppio clic apre la scheda del lotto.</li>
          <li>Ogni cartella mostra quanti <b>lotti</b> e quante <b>piante</b> contiene. Un lotto diviso in più serre compare in ognuna con i suoi pezzi.</li>
          <li>Un lotto arrivato a zero (venduto o scartato tutto) si <b>chiude</b> e sparisce dalla serra, ma non si perde: attiva <b>Mostra lotti chiusi negli ultimi 30 giorni</b>, oppure cercalo in Lotti › Chiusi.</li>
        </ul>
      </Help>
      {undo && (
        <div className="rise mt-4 flex flex-wrap items-center gap-3 rounded-2xl bg-night px-4 py-3 text-[13.5px] text-white">
          <MoveRight size={17} className="text-lime" />
          <span>Spostamento registrato: <b>{undo.label}</b>. Hai sbagliato?</span>
          <Button size="sm" variant="lime" icon={<Undo2 size={14} />} loading={undoBusy} onClick={undoMove}>Annulla spostamento</Button>
          <button className="ml-auto rounded-full p-1 text-white/60 hover:bg-white/10 hover:text-white" onClick={() => setUndo(null)} aria-label="Chiudi"><X size={16} /></button>
        </div>
      )}
      <div className="mt-4 flex min-h-[560px] flex-col gap-4 lg:h-[calc(100dvh-150px)] lg:flex-row">
        <aside className="shrink-0 overflow-y-auto rounded-[22px] bg-white p-3 shadow-[var(--shadow-card)] scroll-thin lg:w-64">
          <div className="flex items-center justify-between px-2 pb-2 pt-1">
            <span className="text-[13px] font-bold">Sedi, serre e terrazze</span>
            <Link to="/posizioni" className="text-[11.5px] font-semibold text-leaf hover:underline">Gestisci</Link>
          </div>
          {tree.loading && !tree.data ? <Loading /> : (
            <ul>
              {tree.data?.map((s) => (
                <TreeNode key={s.code} node={s} depth={0} sel={sel} onSelect={setSel} onDrop={onDrop} expanded={expanded} toggle={toggle} />
              ))}
            </ul>
          )}
          <div className="mt-3 flex items-start gap-2 rounded-xl bg-paper px-3 py-2 text-[11.5px] text-ink-3"><Hand size={14} className="mt-px shrink-0" /> Trascina qui i lotti per spostarli in un'altra serra.</div>
        </aside>
        <section className="flex min-h-[480px] min-w-0 flex-1 flex-col overflow-hidden rounded-[22px] bg-white shadow-[var(--shadow-card)]">
          <div className="flex flex-wrap items-center gap-3 px-5 pb-3 pt-4">
            <div>
              <div className="font-mono text-[17px] font-semibold">{folderLabel}</div>
              <div className="text-[12px] text-ink-3 num">{lotsPlants(openLots, totals)}{closedShown ? ` · ${closedShown} chius${closedShown === 1 ? 'o' : 'i'} di recente` : ''}{folderNode?.type ? ` · ${folderNode.type}` : ''}</div>
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <Input className="w-48" placeholder="Filtra: codice, articolo…" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filtra elenco" />
              <Select className="w-48" value={pot} onChange={(e) => setPot(e.target.value)} aria-label="Filtra per tipo di vaso">
                <option value="">Tutti i vasi</option>
                {pots.map((p) => <option key={p} value={p}>{p}</option>)}
              </Select>
              <Checkbox checked={showClosed} onChange={setShowClosed} label="Mostra lotti chiusi negli ultimi 30 giorni" />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 border-y border-line bg-paper/70 px-5 py-2">
            <span className={cx('mr-1 rounded-full px-2.5 py-1 text-[12px] font-semibold', selected.length ? 'bg-lime text-night' : 'text-ink-3')}>{selected.length ? `${selected.length} selezionat${selected.length === 1 ? 'o' : 'i'}` : 'Seleziona uno o più lotti'}</span>
            {actions.filter((a) => a.main).map((a) => (
              <Button key={a.id} size="sm" variant={a.id === 'move' ? 'primary' : 'secondary'} icon={<a.icon size={14} />} title={a.hint} disabled={!enabled(a)} onClick={() => runAction(a.id, selected)}>
                {a.label}
              </Button>
            ))}
            <MenuButton
              size="sm"
              align="left"
              label="Altre azioni"
              icon={<MoreHorizontal size={14} />}
              items={actions.filter((a) => !a.main).map((a) => ({ id: a.id, label: a.label, hint: a.hint, icon: <a.icon size={14} />, disabled: !enabled(a), onSelect: () => runAction(a.id, selected) }))}
            />
          </div>
          <div className="min-h-0 flex-1 overflow-auto scroll-thin">
            {rows.error && <div className="p-4"><ErrorBox>{rows.error}</ErrorBox></div>}
            {rows.loading && !rows.data ? <Loading /> : list.length === 0 ? (
              <Empty>Nessun lotto in questa cartella{showClosed ? '' : ' (i lotti chiusi sono nascosti)'}</Empty>
            ) : (
              <table className="w-full text-[13px]">
                <thead>
                  <tr>
                    <Th className="w-8">
                      <input
                        type="checkbox"
                        aria-label="Seleziona tutti"
                        className="accent-[var(--color-leaf)]"
                        checked={selected.length === list.length && list.length > 0}
                        onChange={(e) => setChecked(e.target.checked ? new Set(list.map(key)) : new Set())}
                      />
                    </Th>
                    {([['code', 'Lotto'], ['article_code', 'Articolo'], ['pcs', 'Pezzi qui'], ['birth_date', 'Nato il'], ['days_here', 'Qui da'], ['status', 'Stato']] as [SortKey, string][]).map(([k, l]) => (
                      <Th key={k} className={k === 'pcs' || k === 'days_here' ? 'text-right' : ''} sorted={sort.k === k ? (sort.dir === 1 ? 'asc' : 'desc') : null} onClick={() => setSort({ k, dir: sort.k === k ? (-sort.dir as 1 | -1) : 1 })}>
                        {l}
                      </Th>
                    ))}
                    {!sel.location_id && <Th>Posizione</Th>}
                    <Th>Vaso</Th>
                    <Th className="text-right">Disponibile (pz)</Th>
                    {can('vedi_costi') && <Th className="text-right">€/pz</Th>}
                  </tr>
                </thead>
                <tbody>
                  {list.map((r) => {
                    const k = key(r);
                    return (
                      <tr
                        key={k}
                        draggable={r.status === 'aperto' && (can('sposta') || can('trasferisci'))}
                        onDragStart={(e) => onDragStart(e, r)}
                        onContextMenu={(e: MouseEvent) => {
                          e.preventDefault();
                          setChecked(new Set([k]));
                          setCtx({ x: e.clientX, y: e.clientY, row: r });
                        }}
                        onDoubleClick={() => nav(`/lotti/${r.lot_id}`)}
                        onClick={(e) => {
                          if ((e.target as HTMLElement).closest('a,input')) return;
                          setChecked((s) => (e.metaKey || e.ctrlKey || e.shiftKey ? toggleIn(s, k) : new Set([k])));
                        }}
                        className={cx('cursor-default', checked.has(k) ? 'bg-lime-soft' : 'hover:bg-paper/70', r.status !== 'aperto' && 'text-ink-3')}
                      >
                        <Td>
                          <input type="checkbox" aria-label={`Seleziona ${r.code}`} className="accent-[var(--color-leaf)]" checked={checked.has(k)} onChange={() => setChecked((s) => toggleIn(s, k))} />
                        </Td>
                        <Td>
                          <Link to={`/lotti/${r.lot_id}`} className="hover:underline"><LotCode code={r.code} /></Link>
                          {r.status === 'bloccato' && <Lock size={12} className="ml-1 inline text-rust" />}
                        </Td>
                        <Td><span className="whitespace-nowrap font-mono text-[12.5px]">{r.article_code}</span><div className="whitespace-nowrap text-[11.5px] text-ink-3">{r.variety_name}</div></Td>
                        <Td className="text-right num font-medium">{n(r.pcs)}</Td>
                        <Td className="num">{date(r.birth_date)}<div className="text-[11.5px] text-ink-3">{ORIGIN_LABEL[r.origin]}</div></Td>
                        <Td className="whitespace-nowrap text-right num">{r.days_here != null ? `${r.days_here} gg` : '–'}</Td>
                        <Td><Badge tone={r.status}>{r.status}</Badge>{r.closed_at && <div className="whitespace-nowrap text-[11px] text-ink-3">il {date(r.closed_at)}</div>}</Td>
                        {!sel.location_id && <Td className="font-mono text-[12px]">{r.location_code}</Td>}
                        <Td className="whitespace-nowrap text-[12px] text-ink-2">{r.pot_desc ?? '–'}</Td>
                        <Td className="text-right num">{n(r.available)}{r.reserved > 0 && <div className="text-[11px] text-sky">{n(r.reserved)} prenotati</div>}</Td>
                        {can('vedi_costi') && <Td className="text-right num">{eur3(r.unit_cost)}</Td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>

      {ctx && (
        <div className="rise fixed z-50 w-60 overflow-hidden rounded-2xl bg-white py-1.5 shadow-2xl ring-1 ring-ink/5" style={{ left: Math.min(ctx.x, window.innerWidth - 240), top: Math.min(ctx.y, window.innerHeight - 400) }} onClick={(e) => e.stopPropagation()}>
          <div className="border-b border-line px-4 pb-2 pt-1"><LotCode code={ctx.row.code} size="sm" /></div>
          <button className="flex w-full items-center gap-2.5 px-4 py-2 text-left text-[13px] hover:bg-paper" onClick={() => nav(`/lotti/${ctx.row.lot_id}`)}><FileText size={14} /> Apri scheda</button>
          {actions.filter((a) => a.need === 1).map((a, i, arr) => (
            <button key={a.id} title={a.hint} className={cx('flex w-full items-center gap-2.5 px-4 py-2 text-left text-[13px] hover:bg-paper', a.id === 'move' && 'font-semibold text-leaf-2', a.main && !arr[i + 1]?.main && 'border-b border-line')} onClick={() => runAction(a.id, [ctx.row])}>
              <a.icon size={14} /> {a.label}
            </button>
          ))}
        </div>
      )}

      {modal?.type === 'move' && <MoveModal items={modal.items} toLocationId={modal.to} onClose={() => setModal(null)} onDone={done} />}
      {modal?.type === 'transfer' && <TransferModal lotId={modal.lot.lot_id} fromLocationId={modal.lot.location_id} toLocationId={modal.to} onClose={() => setModal(null)} onDone={done} onSwitchToMove={can('sposta') ? () => setModal({ type: 'move', items: moveItems([modal.lot]), to: null }) : undefined} />}
      {modal?.type === 'repot' && <RepotModal lotId={modal.lot.lot_id} fromLocationId={modal.lot.location_id} onClose={() => setModal(null)} onDone={done} />}
      {modal?.type === 'scrap' && <ScrapModal lotId={modal.lot.lot_id} locationId={modal.lot.location_id} onClose={() => setModal(null)} onDone={done} />}
      {modal?.type === 'adjust' && <AdjustModal lotId={modal.lot.lot_id} locationId={modal.lot.location_id} onClose={() => setModal(null)} onDone={done} />}
      {modal?.type === 'merge' && <MergeModal lotIds={modal.ids} onClose={() => setModal(null)} onDone={done} />}
      {modal?.type === 'label' && <LabelModal lotIds={modal.ids} onClose={() => setModal(null)} />}
    </div>
  );
}
