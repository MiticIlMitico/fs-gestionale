// Quaderno di campagna › Azienda e operatori: intestazione del registro, patentini, codici EPPO delle piante.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Pencil, Users, Wand2 } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api } from '../lib/api';
import { n, date } from '../lib/format';
import { useFetch, Card, Field, Input, Select, Button, ErrorBox, InfoBox, Modal, Checkbox, Badge, Th, Td, Loading, Empty, RequiredNote, useAction, useToast, cx } from '../components/ui';

export type Operator = { id: number; name: string; tax_code: string | null; role: string; license_no: string | null; license_expires: string | null; archived: number; license: 'valido' | 'in scadenza' | 'scaduto' | 'mancante' | 'non serve' };
const ROLES = ['titolare', 'dipendente', 'familiare', 'contoterzista', 'agronomo'];
const TONE: Record<Operator['license'], string> = { valido: 'emesso', 'in scadenza': 'attiva', scaduto: 'bloccato', mancante: '', 'non serve': '' };

export function PhytoMaster() {
  return (
    <div className="space-y-4">
      <Company />
      <Operators />
      <EppoCodes />
    </div>
  );
}

function Company() {
  const { user } = useAuth();
  const toast = useToast();
  const { data, reload } = useFetch<Record<string, string>>('/phyto/company');
  const [f, setF] = useState<Record<string, string> | null>(null);
  useEffect(() => { if (data) setF(data); }, [data]);
  const { busy, error, run } = useAction();
  const editable = !!user?.is_admin;
  const inp = (k: string, extra: Record<string, any> = {}) => <Input disabled={!editable} value={f?.[k] ?? ''} onChange={(e) => setF({ ...f!, [k]: e.target.value })} {...extra} />;
  const save = () => run(async () => { await api('/phyto/company', { method: 'PUT', body: f }); reload(); toast('Dati dell\'azienda salvati'); });
  const dirty = !!data && !!f && Object.keys(f).some((k) => f[k] !== data[k]);
  return (
    <Card title="Azienda" sub="Compare in testa al registro esportato">
      {!f ? <Loading /> : (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Ragione sociale" required>{inp('name')}</Field>
            <Field label="CUAA" hint="Il codice fiscale dell'azienda: 11 cifre o 16 caratteri">{inp('cuaa', { className: 'font-mono uppercase' })}</Field>
            <Field label="Titolare o legale rappresentante">{inp('owner')}</Field>
            <Field label="Sede" className="lg:col-span-2">{inp('address', { placeholder: 'Via, numero, CAP, comune' })}</Field>
            <Field label="CAA di riferimento" hint="Il centro di assistenza agricola">{inp('caa')}</Field>
          </div>
          <ErrorBox>{error}</ErrorBox>
          {editable ? <Button type="submit" variant="primary" loading={busy} disabled={!dirty}>Salva</Button> : <p className="text-[12px] text-ink-3">Li può cambiare solo l'amministratore.</p>}
        </form>
      )}
    </Card>
  );
}

function Operators() {
  const toast = useToast();
  const { data, loading, reload } = useFetch<Operator[]>('/phyto/operators');
  const [modal, setModal] = useState<Partial<Operator> | null>(null);
  return (
    <Card title="Operatori e patentini" sub="Chi fa i trattamenti e l'agronomo che li indica. Nel registro resta il patentino di quel giorno." pad={false}
      actions={<Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={() => setModal({ role: 'dipendente' })}>Nuovo operatore</Button>}>
      {loading && !data ? <Loading /> : !data?.length ? <Empty icon={<Users size={20} />}>Nessun operatore: aggiungi chi fa i trattamenti, con numero e scadenza del patentino</Empty> : (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead><tr><Th>Nome</Th><Th>Ruolo</Th><Th>N. patentino</Th><Th>Scadenza</Th><Th>Stato</Th><Th /></tr></thead>
            <tbody>
              {data.map((o) => (
                <tr key={o.id} className={cx(!!o.archived && 'opacity-50')}>
                  <Td className="min-w-[140px] font-medium">{o.name}</Td>
                  <Td>{o.role}</Td>
                  <Td className="font-mono text-[12.5px]">{o.license_no ?? '–'}</Td>
                  <Td className="num whitespace-nowrap">{o.license_expires ? date(o.license_expires) : '–'}</Td>
                  <Td className="whitespace-nowrap">{o.archived ? <Badge>archiviato</Badge> : <Badge tone={TONE[o.license]}>{o.license}</Badge>}</Td>
                  <Td className="text-right"><Button size="sm" variant="ghost" icon={<Pencil size={13} />} onClick={() => setModal(o)} aria-label={`Modifica ${o.name}`}>Modifica</Button></Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {modal && <OperatorModal initial={modal} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); toast('Operatore salvato'); }} />}
    </Card>
  );
}

function OperatorModal({ initial, onClose, onDone }: { initial: Partial<Operator>; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: initial.name ?? '', role: initial.role ?? 'dipendente', tax_code: initial.tax_code ?? '', license_no: initial.license_no ?? '', license_expires: initial.license_expires ?? '', archived: !!initial.archived });
  const { busy, error, run } = useAction();
  const save = () => run(async () => { await api(`/phyto/operators${initial.id ? `/${initial.id}` : ''}`, { method: initial.id ? 'PUT' : 'POST', body: f }); onDone(); });
  return (
    <Modal title={initial.id ? `Modifica ${initial.name}` : 'Nuovo operatore'} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Annulla</Button><Button variant="primary" loading={busy} onClick={save}>Salva</Button></>}>
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Nome e cognome" required><Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Ruolo"><Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{ROLES.map((r) => <option key={r} value={r}>{r}</option>)}</Select></Field>
          <Field label="N. patentino" hint="Certificato di abilitazione all'uso dei fitosanitari"><Input value={f.license_no} onChange={(e) => setF({ ...f, license_no: e.target.value })} /></Field>
          <Field label="Scadenza del patentino" required={!!f.license_no.trim()}><Input type="date" value={f.license_expires} onChange={(e) => setF({ ...f, license_expires: e.target.value })} /></Field>
          <Field label="Codice fiscale"><Input className="font-mono uppercase" value={f.tax_code} onChange={(e) => setF({ ...f, tax_code: e.target.value })} /></Field>
        </div>
        {initial.id && <Checkbox checked={f.archived} onChange={(v) => setF({ ...f, archived: v })} label="Archiviato (non compare più nelle scelte)" />}
        <RequiredNote />
        <ErrorBox>{error}</ErrorBox>
      </div>
    </Modal>
  );
}

function EppoCodes() {
  const { can } = useAuth();
  const toast = useToast();
  const { data, loading, reload } = useFetch<{ code: string; botanical_name: string; eppo_code: string | null; suggested: string | null }[]>('/phyto/eppo');
  const [edit, setEdit] = useState<Record<string, string>>({});
  const { busy, error, run } = useAction();
  const editable = can('articoli');
  const rows = data ?? [];
  const value = (v: (typeof rows)[number]) => edit[v.code] ?? v.eppo_code ?? '';
  const proposals = rows.filter((v) => !value(v) && v.suggested);
  const changed = rows.filter((v) => edit[v.code] != null && edit[v.code].trim().toUpperCase() !== (v.eppo_code ?? ''));
  const missing = rows.filter((v) => !v.eppo_code).length;
  const save = () => run(async () => {
    await api('/phyto/eppo', { method: 'PUT', body: { codes: Object.fromEntries(changed.map((v) => [v.code, edit[v.code]])) } });
    setEdit({});
    reload();
    toast('Codici EPPO salvati');
  });
  return (
    <Card title="Codici EPPO delle piante" sub={data ? (missing ? `${n(missing)} ${missing === 1 ? 'varietà senza codice' : 'varietà senza codice'} su ${n(rows.length)}` : 'Tutte le varietà hanno il codice') : undefined}
      actions={editable && proposals.length > 0 && <Button size="sm" icon={<Wand2 size={14} />} onClick={() => setEdit({ ...edit, ...Object.fromEntries(proposals.map((v) => [v.code, v.suggested!])) })}>Compila i codici proposti ({proposals.length})</Button>}>
      {loading && !data ? <Loading /> : !rows.length ? <Empty>Nessuna varietà</Empty> : (
        <div className="space-y-3">
          <p className="text-[12.5px] text-ink-2">Il registro europeo identifica ogni pianta con questo codice. Le proposte sono state controllate su <a className="font-semibold underline underline-offset-2" href="https://gd.eppo.int" target="_blank" rel="noreferrer">gd.eppo.int</a>; per le altre piante cercalo lì con il nome botanico.</p>
          <div className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map((v) => (
              <label key={v.code} className="flex items-center justify-between gap-3 text-[13px]">
                <span className="min-w-0 truncate italic" title={v.botanical_name}>{v.botanical_name}</span>
                <Input disabled={!editable} className="w-28 shrink-0 font-mono uppercase" maxLength={6} aria-label={`Codice EPPO di ${v.botanical_name}`} value={value(v)} onChange={(e) => setEdit({ ...edit, [v.code]: e.target.value })} />
              </label>
            ))}
          </div>
          <ErrorBox>{error}</ErrorBox>
          {editable ? <Button variant="primary" loading={busy} disabled={!changed.length} onClick={save}>Salva{changed.length ? ` ${changed.length} ${changed.length === 1 ? 'codice' : 'codici'}` : ''}</Button> : <p className="text-[12px] text-ink-3">Li può cambiare chi gestisce gli articoli.</p>}
        </div>
      )}
    </Card>
  );
}

/** Scelta dell'operatore dall'anagrafica; «Altro» lascia scrivere un nome libero, che resta senza patentino */
export function OperatorField({ operators, id, name, onChange, className, plain }: { /** Attività che non chiedono il patentino */ plain?: boolean; operators: Operator[] | null; id: string; name: string; onChange: (id: string, name: string) => void; className?: string }) {
  const list = (operators ?? []).filter((o) => treats(o) || String(o.id) === id);
  const sel = list.find((o) => String(o.id) === id);
  const free = <Input value={name} onChange={(e) => onChange('altro', e.target.value)} aria-label="Nome dell'operatore" placeholder="Nome e cognome" />;
  if (!list.length) return <Field label="Operatore" hint={plain ? undefined : <>Senza patentino: aggiungilo in <Link to="/quaderno-di-campagna?tab=azienda" className="underline underline-offset-2">Azienda e operatori</Link></>} className={className}>{free}</Field>;
  return (
    <div className={className}>
      <Field label="Operatore" error={!plain && sel?.license === 'scaduto' ? `Patentino scaduto il ${date(sel.license_expires!)}` : null}
        hint={plain ? undefined : sel ? (sel.license_no ? `Patentino ${sel.license_no}, scade il ${date(sel.license_expires!)}` : 'Senza patentino in anagrafica') : 'Non è in anagrafica: il registro resta senza patentino'}>
        <Select value={sel ? id : 'altro'} onChange={(e) => onChange(e.target.value, list.find((o) => String(o.id) === e.target.value)?.name ?? '')}>
          {list.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          <option value="altro">Altro (scrivi il nome)</option>
        </Select>
      </Field>
      {!sel && <div className="mt-2">{free}</div>}
    </div>
  );
}

/** Chi può comparire come operatore: l'agronomo solo se ha il patentino */
const treats = (o: Operator) => !o.archived && (o.role !== 'agronomo' || !!o.license_no);
/** L'operatore in anagrafica con questo nome, se c'è */
export const matchOperator = (operators: Operator[] | null, name: string) => operators?.find((o) => treats(o) && o.name.trim().toLowerCase() === name.trim().toLowerCase());
