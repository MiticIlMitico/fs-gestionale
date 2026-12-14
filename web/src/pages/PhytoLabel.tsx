// Quaderno di campagna: etichetta di un prodotto (usi autorizzati), agronomo, esito dei controlli mentre si compila il trattamento.
import { useState } from 'react';
import { Plus, Pencil, FileText } from 'lucide-react';
import { api } from '../lib/api';
import { useFetch, Card, Field, Input, Select, Textarea, Button, ErrorBox, InfoBox, Modal, Checkbox, Loading, Empty, useAction, useToast } from '../components/ui';
import { DOSE_UNITS } from '../../../server/domain/phytoLabel';
import { Operator } from './PhytoMaster';

const it = (v: any) => (v == null ? '' : String(v).replace('.', ','));
type Variety = { code: string; botanical_name: string };

function labelSummary(u: any) {
  const dose = [it(u.dose_min), it(u.dose_max)].filter(Boolean);
  return [
    dose.length && `dose ${u.dose_min != null && u.dose_max != null ? dose.join('–') : u.dose_max != null ? `fino a ${dose[0]}` : `da ${dose[0]}`} ${u.dose_unit}`,
    u.max_treatments != null && `al massimo ${u.max_treatments} ${u.max_treatments === 1 ? 'volta' : 'volte'} l'anno`,
    u.min_interval_days != null && `ogni ${u.min_interval_days} giorni almeno`,
    u.preharvest_days != null && `carenza ${u.preharvest_days} giorni`,
    u.reentry_hours != null && `rientro dopo ${it(u.reentry_hours)} ore`,
  ].filter(Boolean).join(' · ');
}

/** Usi in etichetta, nella scheda del prodotto */
export function LabelCard({ materialId, editable }: { materialId: number; editable: boolean }) {
  const toast = useToast();
  const { data, loading, reload } = useFetch<any[]>(editable ? `/phyto/products/${materialId}/label` : null);
  const [modal, setModal] = useState<any>(null);
  if (!editable) return null;
  return (
    <Card title="Usi in etichetta" sub="Copiali dall'etichetta: il programma li confronta con ogni trattamento" pad={false}
      actions={<Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={() => setModal({})}>Aggiungi un uso</Button>}>
      {loading && !data ? <Loading /> : !data?.length ? <Empty icon={<FileText size={20} />}>Nessun uso inserito: finché manca, dose, interventi e carenza non si controllano</Empty> : (
        <ul className="divide-y divide-line">
          {data.map((u) => (
            <li key={u.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3 text-[13px]">
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{u.botanical_name ?? 'Tutte le piante'} <span className="font-normal text-ink-2">· {u.target ?? 'tutte le avversità'}</span></div>
                <div className="text-ink-2 num">{labelSummary(u) || 'Solo coltura e avversità'}</div>
                {u.notes && <div className="text-[12px] text-ink-3">{u.notes}</div>}
              </div>
              <Button size="sm" variant="ghost" icon={<Pencil size={13} />} onClick={() => setModal(u)} aria-label={`Modifica l'uso su ${u.botanical_name ?? 'tutte le piante'}`}>Modifica</Button>
            </li>
          ))}
        </ul>
      )}
      {modal && <LabelModal materialId={materialId} initial={modal} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); toast('Etichetta aggiornata'); }} />}
    </Card>
  );
}

function LabelModal({ materialId, initial, onClose, onDone }: { materialId: number; initial: any; onClose: () => void; onDone: () => void }) {
  const { data: varieties } = useFetch<Variety[]>('/phyto/eppo');
  const [f, setF] = useState<any>({
    id: initial.id, variety_code: initial.variety_code ?? '', target: initial.target ?? '', dose_unit: initial.dose_unit ?? 'ml/hl', notes: initial.notes ?? '', archived: false,
    ...Object.fromEntries(['dose_min', 'dose_max', 'max_treatments', 'min_interval_days', 'preharvest_days', 'reentry_hours'].map((k) => [k, it(initial[k])])),
  });
  const { busy, error, run } = useAction();
  const num = (k: string, label: string, hint?: string) => <Field label={label} hint={hint}><Input inputMode="decimal" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>;
  return (
    <Modal title={initial.id ? 'Modifica uso in etichetta' : 'Nuovo uso in etichetta'} sub="Compila quello che trovi: i campi vuoti non si controllano." onClose={onClose} width="max-w-2xl"
      footer={<><Button variant="ghost" onClick={onClose}>Annulla</Button><Button variant="primary" loading={busy} onClick={() => run(async () => { await api(`/phyto/products/${materialId}/label`, { body: f }); onDone(); })}>Salva</Button></>}>
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Pianta" hint="«Tutte» se l'etichetta dice ornamentali o floreali in genere"><Select value={f.variety_code} onChange={(e) => setF({ ...f, variety_code: e.target.value })}><option value="">Tutte le piante</option>{(varieties ?? []).map((v) => <option key={v.code} value={v.code}>{v.botanical_name}</option>)}</Select></Field>
          <Field label="Avversità" hint="Più di una: separale con la virgola"><Input value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} placeholder="es. afidi, aleurodidi" /></Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          {num('dose_min', 'Dose minima')}
          {num('dose_max', 'Dose massima')}
          <Field label="Unità"><Select value={f.dose_unit} onChange={(e) => setF({ ...f, dose_unit: e.target.value })}>{DOSE_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}</Select></Field>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {num('max_treatments', 'Volte all\'anno', 'al massimo')}
          {num('min_interval_days', 'Intervallo', 'giorni, minimo')}
          {num('preharvest_days', 'Carenza', 'giorni')}
          {num('reentry_hours', 'Rientro', 'ore')}
        </div>
        <Field label="Note"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="es. solo in serra, non in fioritura" /></Field>
        {initial.id && <Checkbox checked={f.archived} onChange={(v) => setF({ ...f, archived: v })} label="Togli dall'etichetta (non si controlla più)" />}
        <ErrorBox>{error}</ErrorBox>
      </div>
    </Modal>
  );
}

/** Chi ha indicato il lavoro. Gli agronomi dell'anagrafica si scelgono, altrimenti si scrive il nome. */
export function AdvisorField({ operators, value, onChange, className }: { operators: Operator[] | null; value: string; onChange: (v: string) => void; className?: string }) {
  const names = (operators ?? []).filter((o) => o.role === 'agronomo' && !o.archived).map((o) => o.name);
  return (
    <Field label="Indicato da" hint={names.length ? undefined : 'Es. l\'agronomo. Aggiungilo in Azienda e operatori per sceglierlo'} className={className}>
      {names.length ? (
        <Select value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Nessuno</option>
          {[...new Set([...names, value].filter(Boolean))].map((x) => <option key={x} value={x}>{x}</option>)}
        </Select>
      ) : <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder="Nome e cognome" />}
    </Field>
  );
}

export type Check = { blocking: string[]; warnings: string[]; no_label: string[]; preharvest_days: number | null; reentry_hours: number | null };

/** Esito dei controlli: cosa blocca (con il motivo per andare avanti), cosa va guardato, cosa dice l'etichetta */
export function CheckBox({ check, reason, onReason }: { check: Check | null; reason: string; onReason: (v: string) => void }) {
  if (!check) return null;
  const facts = [check.preharvest_days != null && `carenza ${check.preharvest_days} giorni`, check.reentry_hours != null && `si rientra dopo ${it(check.reentry_hours)} ore`].filter(Boolean);
  return (
    <div className="mt-3 space-y-2" aria-live="polite">
      {check.blocking.length > 0 && (
        <InfoBox tone="amber">
          <div className="space-y-2">
            {check.blocking.map((x) => <p key={x} className="font-semibold">{x}.</p>)}
            <Field label="Perché si può fare lo stesso" required hint="Resta scritto nel registro"><Input value={reason} onChange={(e) => onReason(e.target.value)} placeholder="es. smaltimento scorte concesso fino al…" /></Field>
          </div>
        </InfoBox>
      )}
      {check.warnings.length > 0 && <InfoBox tone="amber"><p className="font-semibold">Da controllare. Si registra lo stesso, ma resta segnalato.</p><ul className="mt-1 list-disc space-y-0.5 pl-5">{check.warnings.map((x) => <li key={x}>{x}</li>)}</ul></InfoBox>}
      {facts.length > 0 && <InfoBox tone="leaf">Dall'etichetta: {facts.join(', ')}.</InfoBox>}
      {check.no_label.length > 0 && <p className="text-[12px] text-ink-3">Etichetta non inserita per {check.no_label.map((x) => `«${x}»`).join(', ')}: dose, interventi e carenza non sono stati controllati.</p>}
    </div>
  );
}
