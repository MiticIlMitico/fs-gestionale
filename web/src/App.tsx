import { useState, useEffect, useRef, FormEvent, ReactNode } from 'react';
import { BrowserRouter, Routes, Route, NavLink, Navigate, Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Home, Briefcase, Contact, FolderTree, Boxes, PackagePlus, Sprout, ClipboardCheck, Receipt, History, Tag, Leaf, MapPin, Package, Calculator, Users, Smartphone, LogOut, Menu, X, Search, BookOpen, SprayCan, FileText, Truck, Ship, CalendarClock, Users2,
} from 'lucide-react';
import { AuthProvider, useAuth } from './lib/auth';
import { api } from './lib/api';
import { n } from './lib/format';
import { ToastProvider, Button, Input, Field, ErrorBox, LotCode, Badge, cx } from './components/ui';
import { LotStoryArt } from './components/Art';
import Guide from './pages/Guide';
import Dashboard from './pages/Dashboard';
import Warehouse from './pages/Warehouse';
import Lots from './pages/Lots';
import LotDetail from './pages/LotDetail';
import Receive from './pages/Receive';
import Cutting from './pages/Cutting';
import Inventory from './pages/Inventory';
import Sales from './pages/Sales';
import SalesDocs from './pages/SalesDocs';
import OpsLog from './pages/OpsLog';
import Articles, { ArticleDetail } from './pages/Articles';
import Varieties from './pages/Varieties';
import Locations from './pages/Locations';
import Materials, { MaterialWarehouse, MaterialDetail } from './pages/Materials';
import Costs from './pages/Costs';
import Phyto from './pages/Phyto';
import UsersPage from './pages/Users';
import MobileApp from './mobile/MobileApp';
import Fleet, { VehicleDetail, FleetAgenda, FleetSettings } from './pages/Fleet';
import { FleetExpenses, FleetCosts } from './pages/FleetMoney';
import DdtRegister, { DdtForm, DdtDetail } from './pages/Ddt';
import Shipments, { ShipmentDetail, ShipmentDeadlines, ShipmentRules, Parties } from './pages/Shipments';
import Customers, { CustomerDetail, CustomerUnlinked } from './pages/Customers';
import Accountant from './pages/Accountant';
const FLEET_PERMS = ['mezzi_vedi', 'mezzi_anagrafica', 'mezzi_chiusura', 'mezzi_letture', 'mezzi_guasti', 'mezzi_interventi', 'mezzi_piani', 'mezzi_scadenze', 'spese_documenti', 'spese_senza_documento', 'mezzi_storni', 'mezzi_costi', 'mezzi_trimestre', 'mezzi_impostazioni'];
const DDT_PERMS = ['ddt', 'ddt_annulla', 'fascicoli', 'ddt_export', 'vendite', 'carico'];

function Login() {
  const { login } = useAuth();
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await login(u, p);
    } catch (x: any) {
      setErr(x.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex min-h-full items-center justify-center p-3 sm:p-6">
      <div className="grid w-full max-w-5xl overflow-hidden rounded-[32px] bg-paper shadow-2xl md:grid-cols-[1.1fr_1fr]">
        <div className="hero-bg relative hidden flex-col justify-between p-10 md:flex">
          <div className="flex items-center gap-3">
            <Logo size={60} />
            <div className="leading-tight">
              <div className="text-[22px] font-extrabold tracking-[-0.02em]">SFsolution</div>
              <div className="text-[13px] text-ink-2">Gestionale</div>
            </div>
          </div>
          <LotStoryArt className="my-10" />
          <div>
            <h1 className="text-[32px] font-extrabold leading-[1.06] tracking-[-0.035em]">Ogni pianta,<br />dalla talea alla vendita.</h1>
            <p className="mt-3 max-w-sm text-[14px] leading-relaxed text-ink-2">Sai sempre dove sono i lotti, quante piante hai e quanto ti costano.</p>
          </div>
        </div>
        <form onSubmit={submit} className="flex flex-col justify-center bg-white p-7 sm:p-12">
          <div className="mb-8 flex items-center gap-3 md:hidden">
            <Logo size={52} />
            <div className="leading-tight">
              <div className="text-[20px] font-extrabold tracking-[-0.02em]">SFsolution</div>
              <div className="text-[12.5px] text-ink-3">Gestionale</div>
            </div>
          </div>
          <h2 className="text-[24px] font-bold tracking-[-0.02em]">Accedi</h2>
          <p className="mb-6 mt-1 text-[13.5px] text-ink-3">Usa il nome utente e la password che ti ha dato l'amministratore.</p>
          <div className="space-y-4">
            <Field label="Nome utente"><Input autoFocus autoComplete="username" value={u} onChange={(e) => setU(e.target.value)} /></Field>
            <Field label="Password"><Input type="password" autoComplete="current-password" value={p} onChange={(e) => setP(e.target.value)} /></Field>
            <ErrorBox>{err}</ErrorBox>
            <Button variant="primary" className="w-full" size="lg" loading={busy} type="submit">Entra</Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export const Logo = ({ size = 36, onDark = false }: { size?: number; onDark?: boolean }) => (
  <img src={onDark ? '/logo-dark.png' : '/logo.png'} alt="" width={size} height={size} className="shrink-0 object-contain" style={{ width: size, height: size }} draggable={false} />
);

type NavItem = { to: string; label: string; hint: string; icon: any; perm?: string; any?: string[]; admin?: boolean };
const NAV: { title?: string; items: NavItem[] }[] = [
  { items: [{ to: '/', label: 'Home', hint: 'Riepilogo e azioni rapide', icon: Home }] },
  {
    title: 'Ogni giorno',
    items: [
      { to: '/magazzino', label: 'Magazzino', hint: 'Serre e terrazze come cartelle: trascina i lotti per spostarli', icon: FolderTree },
      { to: '/lotti', label: 'Lotti', hint: 'Tutti i lotti con giacenza e disponibilità', icon: Boxes },
      { to: '/carico/acquisto', label: 'Arrivo merce', hint: 'Registra le piante arrivate da un fornitore', icon: PackagePlus, perm: 'carico' },
      { to: '/carico/talea', label: 'Nuove talee', hint: 'Crea un lotto di talee messe a radicare', icon: Sprout, perm: 'carico' },
      { to: '/vendite', label: 'Vendite', hint: 'Scarica dal magazzino le piante vendute', icon: Receipt, perm: 'vendite' },
      { to: '/clienti', label: 'Clienti', hint: 'Schede dei clienti con storico, note e legende colorate', icon: Contact, perm: 'clienti' },
      { to: '/documenti-vendita', label: 'Documenti di vendita', hint: 'DDT e fatture emessi: filtri, export per il commercialista, DDT in fattura differita', icon: FileText, perm: 'vendite' },
      { to: '/inventario', label: 'Inventario', hint: 'Inserisci i conteggi fatti in serra', icon: ClipboardCheck, perm: 'rettifiche' },
      { to: '/quaderno-di-campagna', label: 'Quaderno di campagna', hint: 'Trattamenti sui lotti, prodotti ammessi, ricette, programmazione ed export', icon: SprayCan, perm: 'fitosanitario' },
      { to: '/movimenti', label: 'Storico', hint: 'Tutte le operazioni registrate, con chi e quando', icon: History },
    ],
  },
  {
    title: 'Mezzi e spedizioni',
    items: [
      { to: '/parco-macchine', label: 'Parco macchine', hint: 'Mezzi e attrezzature: letture, manutenzioni, scadenze, spese e costi', icon: Truck, any: FLEET_PERMS },
      { to: '/ddt', label: 'Registro DDT', hint: 'DDT in uscita e in ingresso con il PDF, da fatturare, annullati', icon: FileText, any: DDT_PERMS },
      { to: '/spedizioni', label: 'Spedizioni estero', hint: 'Fascicoli con i documenti richiesti da ogni paese', icon: Ship, any: DDT_PERMS },
      { to: '/spedizioni/scadenze', label: 'Scadenze DDT', hint: 'Fatture differite, documenti mancanti, prove di arrivo', icon: CalendarClock, any: DDT_PERMS },
      { to: '/anagrafiche', label: 'Clienti e fornitori', hint: 'Anagrafica comune di clienti, fornitori, vettori e spedizionieri', icon: Users2, any: ['vettori', 'ddt', 'fascicoli', 'spese_documenti'] },
    ],
  },
  {
    title: 'Catalogo',
    items: [
      { to: '/articoli', label: 'Articoli', hint: 'I prodotti a listino: varietà + vaso', icon: Tag },
      { to: '/varieta', label: 'Varietà', hint: 'Le piante: nome botanico, famiglia, note colturali', icon: Leaf },
      { to: '/posizioni', label: 'Sedi e serre', hint: 'Sedi, serre, terrazze e settori', icon: MapPin },
    ],
  },
  {
    title: 'Materiali e costi',
    items: [
      { to: '/materiali', label: 'Materiali', hint: 'Vasi, vassoi, terriccio e altri materiali', icon: Package },
      { to: '/costi', label: 'Costi', hint: 'Luce, acqua, manodopera e costo per pianta', icon: Calculator, perm: 'vedi_costi' },
    ],
  },
  {
    title: 'Amministrazione',
    items: [
      { to: '/spese', label: 'Fatture ricevute', hint: 'Archivio unico delle fatture dei fornitori, con la categoria', icon: Receipt, perm: 'spese_documenti' },
      { to: '/commercialista', label: 'Per il commercialista', hint: 'Fatture, DDT, documenti mancanti e zip del periodo', icon: Briefcase, any: ['commercialista', 'vendite'] },
      { to: '/utenti', label: 'Utenti e permessi', hint: 'Chi può fare cosa', icon: Users, admin: true },
    ],
  },
];

function GlobalSearch() {
  const [q, setQ] = useState('');
  const [res, setRes] = useState<any[] | null>(null);
  const [open, setOpen] = useState(false);
  const [idx, setIdx] = useState(0);
  const nav = useNavigate();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!q.trim()) { setRes(null); return; }
    const t = setTimeout(() => api<any[]>('/lots/search', { query: { q } }).then((r) => { setRes(r.slice(0, 8)); setIdx(0); }).catch(() => setRes([])), 150);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if (e.key === '/' && !(e.target as HTMLElement).closest('input,textarea,select')) { e.preventDefault(); box.current?.querySelector('input')?.focus(); } };
    document.addEventListener('mousedown', h);
    document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, []);
  const go = (r: any) => { setOpen(false); setQ(''); nav(`/lotti/${r.id}`); };
  return (
    <div ref={box} className="relative w-full max-w-md">
      <Search size={17} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink-3" />
      <input
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (!res?.length) return;
          if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(res.length - 1, i + 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
          if (e.key === 'Enter') go(res[idx]);
          if (e.key === 'Escape') setOpen(false);
        }}
        placeholder="Cerca un lotto: anche solo 034-A, articolo o varietà"
        aria-label="Cerca un lotto"
        className="h-11 w-full rounded-full border border-white bg-white pl-11 pr-10 text-[13.5px] shadow-[var(--shadow-card)] placeholder:text-ink-3 focus:border-leaf focus:outline-none focus:ring-4 focus:ring-lime/35"
      />
      <kbd className="pointer-events-none absolute right-4 top-1/2 hidden -translate-y-1/2 rounded-md border border-line px-1.5 text-[11px] text-ink-3 sm:block">/</kbd>
      {open && res && (
        <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-ink/5">
          {res.length ? res.map((r, i) => (
            <button key={r.id} onMouseEnter={() => setIdx(i)} onClick={() => go(r)} className={cx('flex w-full items-center gap-3 px-4 py-2.5 text-left', i === idx && 'bg-paper')}>
              <div className="min-w-0 flex-1">
                <LotCode code={r.code} />
                <div className="truncate text-[12px] text-ink-3">{r.article_code} · {r.positions.map((p: any) => p.code.replace(/^IT-\d{3}-/, '')).join(', ') || 'nessuna posizione'}</div>
              </div>
              <span className="num text-[13px] font-semibold">{n(r.stock)} pz</span>
              <Badge tone={r.status}>{r.status}</Badge>
            </button>
          )) : <div className="px-4 py-4 text-[13px] text-ink-3">Nessun lotto trovato per “{q}”</div>}
        </div>
      )}
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const { user, can, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const visible = (i: NavItem) => (i.admin ? user?.is_admin : i.perm ? can(i.perm) : i.any ? i.any.some(can) : true);
  // La voce più specifica vince: su /spedizioni/scadenze è attiva «Scadenze DDT», non anche «Spedizioni estero»
  const navMatch = NAV.flatMap((g) => g.items.map((i) => i.to)).filter((to) => to !== '/' && (loc.pathname === to || loc.pathname.startsWith(to + '/'))).sort((a, b) => b.length - a.length)[0];
  const initials = (user?.full_name ?? '?').split(' ').map((x) => x[0]).slice(0, 2).join('');
  return (
    <div className="h-full lg:p-3">
      <div className="flex h-full overflow-hidden bg-paper lg:rounded-[30px] lg:shadow-[0_30px_80px_-30px_rgb(25_29_26/0.35)]">
        <aside
          className={cx(
            'no-print fixed inset-y-0 left-0 z-40 flex w-[244px] shrink-0 flex-col bg-night text-[#c9d0c8] transition-transform lg:static lg:m-3 lg:mr-0 lg:translate-x-0 lg:rounded-[24px]',
            open ? 'translate-x-0' : '-translate-x-full',
          )}
        >
          <div className="flex items-center gap-3 px-5 pb-6 pt-5">
            <Logo size={50} onDark />
            <div className="leading-tight">
              <div className="text-[19px] font-extrabold tracking-[-0.02em] text-white">SFsolution</div>
              <div className="text-[12px] text-[#8e978f]">Gestionale</div>
            </div>
            <button className="ml-auto rounded-full p-1 hover:bg-white/10 lg:hidden" onClick={() => setOpen(false)} aria-label="Chiudi menu"><X size={18} /></button>
          </div>
          <nav className="flex-1 overflow-y-auto px-3 pb-3 scroll-thin" onClick={() => setOpen(false)}>
            {NAV.map((g, i) => {
              const items = g.items.filter(visible);
              if (!items.length) return null;
              return (
                <div key={i} className="mt-3 first:mt-0">
                  {g.title && <div className="px-3 pb-1.5 text-[10.5px] font-bold uppercase tracking-[0.14em] text-[#6f7871]">{g.title}</div>}
                  {items.map((it) => (
                    <NavLink
                      key={it.to}
                      to={it.to}
                      end={it.to === '/'}
                      title={it.hint}
                      className={({ isActive: hit }) => { const isActive = hit && (it.to === '/' || it.to === navMatch); return cx('group mb-0.5 flex items-center gap-3 rounded-full px-2.5 py-1.5 text-[13.5px] font-medium transition-colors', isActive ? 'bg-lime text-night' : 'hover:bg-white/8 hover:text-white'); }}
                    >
                      {({ isActive: hit }) => { const isActive = hit && (it.to === '/' || it.to === navMatch); return (
                        <>
                          <span className={cx('flex h-6 w-6 items-center justify-center rounded-full transition-colors', isActive ? 'bg-night/10' : 'bg-white/5 group-hover:bg-white/10')}><it.icon size={15} strokeWidth={2} /></span>
                          {it.label}
                        </>
                      ); }}
                    </NavLink>
                  ))}
                </div>
              );
            })}
            <div className="mt-3 space-y-0.5 border-t border-white/10 pt-3">
              <NavLink to="/guida" className={({ isActive }) => cx('flex items-center gap-3 rounded-full px-2.5 py-1.5 text-[13.5px] font-medium', isActive ? 'bg-lime text-night' : 'hover:bg-white/8 hover:text-white')} onClick={() => setOpen(false)}>
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/5"><BookOpen size={15} /></span> Guida
              </NavLink>
              <NavLink to="/m" className="flex items-center gap-3 rounded-full px-2.5 py-1.5 text-[13.5px] font-medium hover:bg-white/8 hover:text-white">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/5"><Smartphone size={15} /></span> App da telefono
              </NavLink>
              </div>
          </nav>
          <div className="m-3 mt-1 flex items-center gap-2.5 rounded-2xl bg-white/5 p-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-lime text-[13px] font-bold text-night">{initials}</div>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[13px] font-semibold text-white">{user?.full_name}</div>
              <div className="truncate text-[11.5px] text-[#8e978f]">{user?.profile}</div>
            </div>
            <button onClick={logout} className="rounded-full p-2 text-[#8e978f] hover:bg-white/10 hover:text-white" title="Esci" aria-label="Esci"><LogOut size={16} /></button>
          </div>
        </aside>
        {open && <div className="fixed inset-0 z-30 bg-night/40 lg:hidden" onClick={() => setOpen(false)} />}
        <main className="min-w-0 flex-1 overflow-y-auto scroll-thin" key={loc.pathname.split('/')[1]}>
          <div className="no-print sticky top-0 z-20 flex items-center gap-3 bg-paper/85 px-4 py-3 backdrop-blur-md sm:px-6 lg:px-8">
            <button onClick={() => setOpen(true)} className="rounded-full bg-white p-2.5 shadow-[var(--shadow-card)] lg:hidden" aria-label="Apri menu"><Menu size={18} /></button>
            <GlobalSearch />
            <div className="ml-auto flex items-center gap-2">
              <Link to="/guida" className="hidden h-11 items-center gap-2 rounded-full bg-white px-4 text-[13px] font-semibold text-ink-2 shadow-[var(--shadow-card)] hover:text-ink md:flex"><BookOpen size={16} /> Come si usa</Link>
              <Link to="/m" title="App da telefono" aria-label="App da telefono" className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-ink-2 shadow-[var(--shadow-card)] hover:text-ink"><Smartphone size={17} /></Link>
            </div>
          </div>
          <div>{children}</div>
        </main>
      </div>
    </div>
  );
}

function Guard({ perm, any, admin, children }: { perm?: string; any?: string[]; admin?: boolean; children: ReactNode }) {
  const { user, can } = useAuth();
  if ((admin && !user?.is_admin) || (perm && !can(perm)) || (any && !any.some(can))) return <div className="p-8"><div className="max-w-lg rounded-[22px] bg-white p-6 shadow-[var(--shadow-card)]"><div className="text-[17px] font-bold">Sezione non disponibile</div><p className="mt-1 text-ink-2">Il tuo profilo non ha il permesso per questa sezione. Se ti serve, chiedilo all'amministratore.</p></div></div>;
  return <>{children}</>;
}

function Routed() {
  const { user, ready, meta } = useAuth();
  if (!ready) return null;
  if (!user) return <Login />;
  if (!meta) return null;
  return (
    <Routes>
      <Route path="/m/*" element={<MobileApp />} />
      <Route
        path="*"
        element={
          <Shell>
            <Routes>
              <Route path="/" element={<Dashboard />} />
              <Route path="/magazzino" element={<Warehouse />} />
              <Route path="/lotti" element={<Lots />} />
              <Route path="/lotti/:id" element={<LotDetail />} />
              <Route path="/carico/acquisto" element={<Guard perm="carico"><Receive /></Guard>} />
              <Route path="/carico/talea" element={<Guard perm="carico"><Cutting /></Guard>} />
              <Route path="/inventario" element={<Guard perm="rettifiche"><Inventory /></Guard>} />
              <Route path="/vendite" element={<Guard perm="vendite"><Sales /></Guard>} />
              <Route path="/documenti-vendita" element={<Guard perm="vendite"><SalesDocs /></Guard>} />
              <Route path="/movimenti" element={<OpsLog />} />
              <Route path="/articoli" element={<Articles />} />
              <Route path="/articoli/:code" element={<ArticleDetail />} />
              <Route path="/varieta" element={<Varieties />} />
              <Route path="/posizioni" element={<Locations />} />
              <Route path="/materiali" element={<Materials />} />
              <Route path="/materiali/m/:id" element={<MaterialDetail />} />
              <Route path="/materiali/:code" element={<MaterialWarehouse />} />
              <Route path="/costi" element={<Guard perm="vedi_costi"><Costs /></Guard>} />
              <Route path="/quaderno-di-campagna" element={<Guard perm="fitosanitario"><Phyto /></Guard>} />
              <Route path="/quaderno-di-campagna/prodotti/:id" element={<Guard perm="fitosanitario"><MaterialDetail /></Guard>} />
              <Route path="/parco-macchine" element={<Guard any={FLEET_PERMS}><Fleet /></Guard>} />
              <Route path="/parco-macchine/scadenze" element={<Guard any={FLEET_PERMS}><FleetAgenda /></Guard>} />
              <Route path="/parco-macchine/spese" element={<Guard any={FLEET_PERMS}><FleetExpenses /></Guard>} />
              <Route path="/parco-macchine/costi" element={<Guard any={['mezzi_costi', 'mezzi_trimestre']}><FleetCosts /></Guard>} />
              <Route path="/parco-macchine/impostazioni" element={<Guard any={FLEET_PERMS}><FleetSettings /></Guard>} />
              <Route path="/parco-macchine/:code" element={<Guard any={FLEET_PERMS}><VehicleDetail /></Guard>} />
              <Route path="/ddt" element={<Guard any={DDT_PERMS}><DdtRegister /></Guard>} />
              <Route path="/ddt/nuovo" element={<Guard perm="ddt"><DdtForm /></Guard>} />
              <Route path="/ddt/:id" element={<Guard any={DDT_PERMS}><DdtDetail /></Guard>} />
              <Route path="/spedizioni" element={<Guard any={DDT_PERMS}><Shipments /></Guard>} />
              <Route path="/spedizioni/scadenze" element={<Guard any={DDT_PERMS}><ShipmentDeadlines /></Guard>} />
              <Route path="/spedizioni/regole" element={<Guard any={DDT_PERMS}><ShipmentRules /></Guard>} />
              <Route path="/spedizioni/:id" element={<Guard any={DDT_PERMS}><ShipmentDetail /></Guard>} />
              <Route path="/clienti" element={<Guard perm="clienti"><Customers /></Guard>} />
              <Route path="/clienti/da-collegare" element={<Guard any={['clienti_modifica', 'vettori']}><CustomerUnlinked /></Guard>} />
              <Route path="/clienti/:id" element={<Guard perm="clienti"><CustomerDetail /></Guard>} />
              <Route path="/spese" element={<Guard perm="spese_documenti"><FleetExpenses general /></Guard>} />
              <Route path="/commercialista" element={<Guard any={['commercialista', 'vendite']}><Accountant /></Guard>} />
              <Route path="/anagrafiche" element={<Guard any={['vettori', 'ddt', 'fascicoli', 'spese_documenti']}><Parties /></Guard>} />
              <Route path="/utenti" element={<Guard admin><UsersPage /></Guard>} />
              <Route path="/guida" element={<Guide />} />
              <Route path="/fitosanitario/*" element={<OldPhytoLink />} />
              <Route path="*" element={<Navigate to="/" />} />
            </Routes>
          </Shell>
        }
      />
    </Routes>
  );
}

/** La sezione si chiamava «Fitosanitario»: i vecchi indirizzi salvati continuano a funzionare */
function OldPhytoLink() {
  const l = useLocation();
  return <Navigate to={l.pathname.replace('/fitosanitario', '/quaderno-di-campagna') + l.search} replace />;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <Routed />
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
