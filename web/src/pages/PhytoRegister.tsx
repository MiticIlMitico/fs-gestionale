// Quaderno di campagna: dati del registro (superficie, ora, fase), completamento dei trattamenti ed esportazione Excel/PDF.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { FileSpreadsheet, FileText } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api, apiDownload } from '../lib/api';
import { n, date, today } from '../lib/format';
import { Field, Input, Select, Button, ErrorBox, InfoBox, Modal, Checkbox, useAction, useToast } from '../components/ui';

export type RegisterFieldsValue = { start_time: string; growth_stage: string; treated_amount: string; treated_unit: string; preharvest_days: string };
export const emptyRegister = (): RegisterFieldsValue => ({ start_time: '', growth_stage: '', treated_amount: '', treated_unit: 'm²', preharvest_days: '' });

/** Campi del registro, uguali nel modulo di registrazione e in «Completa». `sqm`: superficie delle serre interessate, se nota. */
export function RegisterFields({ value, onChange, sqm }: { value: RegisterFieldsValue; onChange: (patch: Partial<RegisterFieldsValue>) => void; sqm?: number }) {
  return (
    <>
      <Field label="Quanto hai trattato" hint="Superficie o volume"><Input type="text" inputMode="decimal" value={value.treated_amount} onChange={(e) => onChange({ treated_amount: e.target.value })} placeholder="es. 300" /></Field>
      <Field label="Unità"><Select value={value.treated_unit} onChange={(e) => onChange({ treated_unit: e.target.value })}><option value="m²">m² (superficie)</option><option value="m³">m³ (nebulizzazione)</option><option value="L">L di miscela</option></Select></Field>
      <Field label="Ora di inizio" hint="Se l'etichetta la richiede"><Input type="time" value={value.start_time} onChange={(e) => onChange({ start_time: e.target.value })} /></Field>
      <Field label="Tempo di carenza (giorni)" hint="Dall'etichetta"><Input type="number" min={0} step={1} value={value.preharvest_days} onChange={(e) => onChange({ preharvest_days: e.target.value })} /></Field>
      <Field label="Fase di sviluppo (BBCH)" hint="Da 0 a 99, se l'etichetta la richiede"><Input type="number" min={0} max={99} step={1} value={value.growth_stage} onChange={(e) => onChange({ growth_stage: e.target.value })} /></Field>
      {!!sqm && !value.treated_amount && (
        <div className="col-span-2 flex items-center md:col-span-3">
          <Button size="sm" onClick={() => onChange({ treated_amount: String(sqm).replace('.', ','), treated_unit: 'm²' })}>Trattata tutta la serra: {n(sqm)} m²</Button>
        </div>
      )}
      {value.treated_unit === 'L' && !!value.treated_amount && <p className="col-span-2 text-[12px] text-ink-3 md:col-span-4">Con i litri di miscela non si può calcolare la dose per ettaro: per il registro serve la superficie.</p>}
    </>
  );
}

/** Completa i dati del registro di un trattamento già fatto. Lotti, prodotti e quantità non si toccano: per quelli c'è lo storno. */
export function CompleteModal({ t, onClose, onDone }: { t: any; onClose: () => void; onDone: () => void }) {
  const { meta, can } = useAuth();
  const s = (v: any) => (v == null ? '' : String(v).replace('.', ','));
  const [f, setF] = useState<RegisterFieldsValue>({ start_time: t.start_time ?? '', growth_stage: s(t.growth_stage), treated_amount: s(t.treated_amount), treated_unit: t.treated_unit ?? 'm²', preharvest_days: s(t.preharvest_days) });
  const { busy, error, run } = useAction();
  const noReg = t.products.filter((p: any) => !p.registration_no);
  const noEppo = [...new Set<string>(t.lots.filter((l: any) => !l.eppo_code).map((l: any) => l.botanical_name))];
  const save = () => run(async () => { await api(`/phyto/treatments/${t.id}`, { method: 'PATCH', body: f }); onDone(); });
  return (
    <Modal title="Completa i dati del registro" sub={`${date(t.date)} · ${t.target} · ${t.lots.map((l: any) => l.short_code).join(', ')}`} onClose={onClose} width="max-w-2xl"
      footer={<><Button variant="ghost" onClick={onClose}>Annulla</Button><Button variant="primary" loading={busy} onClick={save}>Salva</Button></>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <RegisterFields value={f} onChange={(p) => setF({ ...f, ...p })} sqm={areasSqm(meta?.locations, t.areas.map((a: any) => a.id))} />
        </div>
        {(noReg.length > 0 || noEppo.length > 0) && (
          <InfoBox tone="amber">
            <ul className="space-y-1">
              {noReg.map((p: any) => <li key={p.id}>Manca il n. di registrazione di <Link to={`/quaderno-di-campagna/prodotti/${p.material_id}`} className="font-semibold underline underline-offset-2">{p.description}</Link>: aprilo e premi Modifica.</li>)}
              {noEppo.map((v) => <li key={v}>Manca il codice EPPO di <i>{v}</i>: {can('articoli') ? <>si scrive nella scheda della <Link to="/varieta" className="font-semibold underline underline-offset-2">varietà</Link>, una volta sola.</> : 'lo scrive nella scheda della varietà chi gestisce gli articoli.'}</li>)}
            </ul>
          </InfoBox>
        )}
        <p className="text-[12px] text-ink-3">Ogni modifica resta registrata con nome e data. Lotti, prodotti o quantità sbagliati? Storna il trattamento e registralo di nuovo.</p>
        <ErrorBox>{error}</ErrorBox>
      </div>
    </Modal>
  );
}

/** Superficie totale di più serre; 0 se di una non si conosce */
export function areasSqm(locations: { id: number; sqm?: number | null }[] | undefined, ids: number[]): number {
  const v = [...new Set(ids)].map((id) => locations?.find((l) => l.id === id)?.sqm ?? 0);
  return v.length && v.every((x) => x > 0) ? v.reduce((a, b) => a + b, 0) : 0;
}

/** Esporta il registro di una sede in un periodo. Le date partono da inizio anno a oggi e si cambiano. */
export function ExportModal({ onClose }: { onClose: () => void }) {
  const { meta } = useAuth();
  const toast = useToast();
  const sites = meta?.sites ?? [];
  const t = today();
  const year = Number(t.slice(0, 4));
  const [f, setF] = useState({ site: sites.length === 1 ? sites[0].code : '', from: `${year}-01-01`, to: t, reversed: false });
  const [format, setFormat] = useState<'xlsx' | 'pdf' | null>(null);
  const { busy, error, run } = useAction();
  const quick = [
    { label: 'Ultimi 30 giorni', from: new Date(Date.parse(t) - 29 * 864e5).toISOString().slice(0, 10), to: t },
    { label: 'Quest\'anno', from: `${year}-01-01`, to: t },
    { label: 'Anno scorso', from: `${year - 1}-01-01`, to: `${year - 1}-12-31` },
  ];
  const bad = !f.from || !f.to ? 'Scegli le due date' : f.from > f.to ? 'La data iniziale è dopo quella finale' : null;
  const go = (ext: 'xlsx' | 'pdf') => run(async () => {
    setFormat(ext);
    await apiDownload(`/phyto/register.${ext}`, { site: f.site, from: f.from, to: f.to, reversed: f.reversed ? 1 : '' }, `quaderno-di-campagna.${ext}`);
    toast(ext === 'pdf' ? 'PDF scaricato' : 'File Excel scaricato');
  });
  return (
    <Modal title="Esporta i trattamenti" sub="Tutti i trattamenti fatti in una sede, dal giorno al giorno che scegli." onClose={onClose}
      footer={<>
        <Button icon={<FileText size={15} />} disabled={!!bad || busy} loading={busy && format === 'pdf'} onClick={() => go('pdf')}>Scarica PDF</Button>
        <Button variant="primary" icon={<FileSpreadsheet size={15} />} disabled={!!bad || busy} loading={busy && format === 'xlsx'} onClick={() => go('xlsx')}>Scarica Excel</Button>
      </>}>
      <div className="space-y-4">
        <Field label="Sede"><Select value={f.site} onChange={(e) => setF({ ...f, site: e.target.value })}><option value="">Tutte le sedi</option>{sites.map((s: any) => <option key={s.code} value={s.code}>{[s.code, s.name].filter(Boolean).join(' · ')}</option>)}</Select></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Dal"><Input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
          <Field label="Al" error={f.from && f.to ? bad : null}><Input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
        </div>
        <div className="flex flex-wrap gap-2">{quick.map((x) => <Button key={x.label} size="sm" onClick={() => setF({ ...f, from: x.from, to: x.to })}>{x.label}</Button>)}</div>
        <Checkbox checked={f.reversed} onChange={(v) => setF({ ...f, reversed: v })} label="Includi anche i trattamenti stornati" />
        <p className="text-[12px] text-ink-3"><b>Excel</b>: una riga per ogni prodotto e lotto, più un foglio con i totali. <b>PDF</b>: da stampare o mostrare a un controllo.</p>
        <ErrorBox>{error}</ErrorBox>
      </div>
    </Modal>
  );
}
