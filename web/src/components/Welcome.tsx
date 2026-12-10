// GEN-1: scheda di benvenuto al primo accesso, con i 5 gesti principali. Si chiude e si riapre dalla Guida.
// Lo stato è per utente e per browser (localStorage): basta per chi usa sempre lo stesso computer.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { X, Search, MoveRight, Repeat2, PackagePlus, Receipt, ArrowRight } from 'lucide-react';
import { useAuth } from '../lib/auth';

const key = (userId?: number) => `welcome:hidden:${userId ?? 0}`;
export const showWelcomeAgain = (userId?: number) => localStorage.removeItem(key(userId));

const STEPS = [
  { to: '/lotti', icon: Search, title: 'Trova un lotto', text: 'Nella barra in alto bastano le ultime cifre, es. 034-A.' },
  { to: '/magazzino', icon: MoveRight, title: 'Sposta piante', text: 'Apri la serra e trascina il lotto su quella di arrivo.', perm: 'sposta' },
  { to: '/magazzino', icon: Repeat2, title: 'Rinvasa', text: 'Apri il lotto e premi Rinvasa: il vaso nuovo è già proposto.', perm: 'rinvasa' },
  { to: '/carico/acquisto', icon: PackagePlus, title: 'Registra un arrivo', text: 'Con il DDT in mano: fornitore, articoli, pezzi e serra.', perm: 'carico' },
  { to: '/vendite', icon: Receipt, title: 'Registra una vendita', text: 'Scrivi articolo e quantità: i lotti da scalare sono proposti.', perm: 'vendite' },
];

export function WelcomeCard() {
  const { user, can } = useAuth();
  const [hidden, setHidden] = useState(() => localStorage.getItem(key(user?.id)) === '1');
  if (hidden || !user) return null;
  const steps = STEPS.filter((s) => !s.perm || can(s.perm));
  const close = () => { localStorage.setItem(key(user.id), '1'); setHidden(true); };
  return (
    <section aria-labelledby="welcome-title" className="rise mb-6 rounded-[28px] bg-night p-5 text-white shadow-[var(--shadow-card)] sm:p-6">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h2 id="welcome-title" className="text-[19px] font-extrabold tracking-[-0.02em]">Benvenuto in FS Gestionale</h2>
          <p className="mt-0.5 text-[13.5px] text-[#b9c1ba]">Ecco i {steps.length === 5 ? 'cinque gesti' : 'gesti'} che userai più spesso. Tocca un riquadro per andare alla pagina giusta.</p>
        </div>
        <button onClick={close} className="shrink-0 rounded-full p-2 text-[#b9c1ba] hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-lime/50" aria-label="Chiudi la scheda di benvenuto"><X size={18} /></button>
      </div>
      <ol className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {steps.map((s, i) => (
          <li key={s.title}>
            <Link to={s.to} className="group flex h-full flex-col gap-2 rounded-2xl bg-white/[.06] p-4 ring-1 ring-white/10 transition-colors hover:bg-white/[.11] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-lime/50">
              <span className="flex items-center gap-2.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-lime text-[12.5px] font-extrabold text-night">{i + 1}</span>
                <s.icon size={17} className="text-lime" aria-hidden />
              </span>
              <span className="flex items-center gap-1 text-[14.5px] font-bold">{s.title}<ArrowRight size={14} className="text-[#b9c1ba] transition-transform group-hover:translate-x-0.5" aria-hidden /></span>
              <span className="text-[12.5px] leading-snug text-[#b9c1ba]">{s.text}</span>
            </Link>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-[12px] text-[#8f998f]">Puoi chiudere questa scheda: la ritrovi nella <Link to="/guida" className="font-semibold text-lime underline-offset-2 hover:underline">Guida</Link>.</p>
    </section>
  );
}
