import { useState } from 'react';
import { Plus, ShieldCheck, Users, Copy, Archive, ArchiveRestore } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api } from '../lib/api';
import { useFetch, PageHeader, Card, Field, Input, Select, Button, ErrorBox, useAction, useToast, Th, Td, Loading, Modal, Badge, Checkbox, RequiredNote } from '../components/ui';
import { PERMISSION_GROUPS, ADMIN_ONLY } from '../../../server/domain/permissions';

/** UTE-1: modulo profilo con i permessi raggruppati per area. Usato anche da «+ Crea nuovo profilo» nel modulo utente. */
function ProfileForm({ initial, onClose, onSaved }: { initial: any; onClose: () => void; onSaved: (id: number) => void }) {
  const { meta } = useAuth();
  const [p, setP] = useState<any>(initial);
  const { busy, error, run } = useAction();
  const toggle = (k: string, v: boolean) => setP({ ...p, permissions: v ? [...p.permissions, k] : p.permissions.filter((x: string) => x !== k) });
  const save = () => run(async () => {
    const r = p.id ? await api<{ id: number }>(`/profiles/${p.id}`, { method: 'PUT', body: p }) : await api<{ id: number }>('/profiles', { body: p });
    onSaved(r.id);
  });
  return (
    <Modal title={p.id ? `Profilo ${initial.name}` : 'Nuovo profilo'} sub="Un profilo è un insieme di permessi. Lo assegni a una o più persone." onClose={onClose} width="max-w-2xl"
      footer={<><Button variant="ghost" onClick={onClose}>Annulla</Button><Button variant="primary" loading={busy} onClick={save}>Salva profilo</Button></>}>
      <div className="space-y-4">
        <Field label="Nome profilo" required hint="Es. Capo serra, Ufficio commerciale, Stagionale"><Input autoFocus value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></Field>
        {PERMISSION_GROUPS.map((g) => (
          <fieldset key={g.area} className="rounded-2xl bg-paper/70 px-4 py-3 ring-1 ring-line">
            <legend className="sr-only">{g.area}</legend>
            <div className="flex items-baseline justify-between gap-3">
              <div className="text-[13.5px] font-bold text-ink" aria-hidden="true">{g.area}</div>
              <span className="text-[11.5px] text-ink-3 num">{g.perms.filter((x) => p.permissions.includes(x.key)).length} di {g.perms.length}</span>
            </div>
            <p className="mb-2 text-[12px] leading-snug text-ink-3">{g.text}</p>
            <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
              {g.perms.map((x) => (
                <label key={x.key} className="flex cursor-pointer items-start gap-2 text-[13px]">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-leaf)]" checked={p.permissions.includes(x.key)} onChange={(e) => toggle(x.key, e.target.checked)} />
                  <span><span className="font-medium text-ink">{meta?.permissions[x.key] ?? x.key}</span><span className="block text-[11.5px] leading-snug text-ink-3">{x.hint}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
        ))}
        <div className="rounded-2xl px-4 py-3 text-[12px] leading-snug text-ink-3 ring-1 ring-line">
          <b className="text-ink-2">Amministrazione</b> — riservata al profilo Amministratore, non si assegna: {ADMIN_ONLY.join(', ')}.
        </div>
        <RequiredNote later={false} />
        <ErrorBox>{error}</ErrorBox>
      </div>
    </Modal>
  );
}

export default function UsersPage() {
  const { meta, user: me } = useAuth();
  const toast = useToast();
  const { data, loading, reload } = useFetch<any>('/users');
  const [u, setU] = useState<any>(null);
  const [p, setP] = useState<any>(null); // profilo aperto: { ...profilo, fromUser?: true }
  const [showArchived, setShowArchived] = useState(false);
  const { busy, error, run, setError } = useAction();
  const arch = useAction();
  const [archFor, setArchFor] = useState<number | null>(null); // profilo dell'ultimo tentativo: l'errore compare lì sotto
  if (loading && !data) return <div className="p-6"><Loading /></div>;
  const active = data.profiles.filter((x: any) => !x.archived);
  const archived = data.profiles.filter((x: any) => x.archived);
  // Nella scelta compaiono solo i profili non archiviati (più quello attuale dell'utente, se archiviato)
  const choosable = (cur?: number) => data.profiles.filter((x: any) => !x.archived || x.id === cur);
  const setArchived = (x: any, archived: boolean) => arch.run(async () => {
    setArchFor(x.id);
    await api(`/profiles/${x.id}/archive`, { body: { archived } });
    reload();
    toast(archived ? `Profilo «${x.name}» archiviato` : `Profilo «${x.name}» ripristinato`);
  });
  return (
    <div className="mx-auto max-w-[1300px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
      <PageHeader
        icon={<Users size={21} />}
        title="Utenti e permessi"
        sub="Chi può entrare nel programma e cosa può fare."
        help={<ul>
          <li>Ogni utente ha un <b>profilo</b> (es. Capo serra, Ufficio commerciale). Ogni profilo ha un elenco di <b>permessi</b>, raggruppati per area.</li>
          <li>Per un profilo simile a uno esistente usa <b>Duplica</b> e cambia solo i permessi diversi. Puoi crearne uno nuovo anche dal modulo dell'utente.</li>
          <li>Un'azione non permessa <b>non compare</b> né da computer né da telefono, e il server la rifiuta comunque.</li>
          <li>Utenti e profili non si cancellano: l'utente si <b>disattiva</b>, il profilo si <b>archivia</b> (solo se nessun utente attivo lo usa).</li>
        </ul>}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Utenti" pad={false} actions={<Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={() => { setError(null); setU({ username: '', full_name: '', password: '', profile_id: active.find((x: any) => !x.is_admin)?.id ?? active[0].id, active: true }); }}>Nuovo utente</Button>}>
          <table className="w-full text-[13px]">
            <thead><tr><Th>Nome</Th><Th>Utente</Th><Th>Profilo</Th><Th>Stato</Th></tr></thead>
            <tbody>
              {data.users.map((x: any) => (
                <tr key={x.id} className="cursor-pointer hover:bg-paper" onClick={() => { setError(null); setU({ ...x, active: !!x.active, password: '' }); }}>
                  <Td className="font-medium">{x.full_name}{x.id === me?.id && <span className="ml-1 text-[11px] text-ink-3">(tu)</span>}</Td>
                  <Td className="font-mono text-[12.5px]">{x.username}</Td>
                  <Td>{x.profile}</Td>
                  <Td><Badge tone={x.active ? 'attivo' : 'annullata'}>{x.active ? 'attivo' : 'disattivato'}</Badge></Td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card title="Profili" pad={false} actions={<Button size="sm" icon={<Plus size={14} />} onClick={() => setP({ name: '', permissions: [] })}>Nuovo profilo</Button>}>
          <ul className="divide-y divide-line">
            {active.map((x: any) => (
              <li key={x.id} className="px-6 py-3">
                <div className="flex flex-wrap items-baseline gap-x-2 text-[13.5px] font-semibold">
                  {x.is_admin ? <ShieldCheck size={15} className="self-center text-leaf" /> : null}{x.name}
                  <span className="text-[11.5px] font-normal text-ink-3">{x.users.filter((y: any) => y.active).length === 1 ? '1 utente attivo' : `${x.users.filter((y: any) => y.active).length} utenti attivi`}</span>
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {x.is_admin ? <span className="text-[12px] text-ink-3">Tutti i permessi, più blocco lotti, utenti, impostazioni e nuovi magazzini</span> : x.permissions.map((k: string) => <span key={k} className="rounded bg-leaf-soft px-1.5 py-0.5 text-[11.5px] text-leaf-2">{meta?.permissions[k]}</span>)}
                  {!x.is_admin && !x.permissions.length && <span className="text-[12px] text-ink-3">Solo consultazione</span>}
                </div>
                {!x.is_admin && (
                  <div className="-ml-3 mt-1.5 flex flex-wrap gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setP({ ...x })} aria-label={`Modifica il profilo ${x.name}`}>Modifica</Button>
                    <Button size="sm" variant="ghost" icon={<Copy size={13} />} onClick={() => setP({ name: `Copia di ${x.name}`, permissions: [...x.permissions] })} aria-label={`Duplica il profilo ${x.name}`}>Duplica</Button>
                    <Button size="sm" variant="ghost" icon={<Archive size={13} />} disabled={arch.busy} onClick={() => setArchived(x, true)} aria-label={`Archivia il profilo ${x.name}`}>Archivia</Button>
                  </div>
                )}
                {arch.error && archFor === x.id && <div className="mt-2"><ErrorBox>{arch.error}</ErrorBox></div>}
              </li>
            ))}
          </ul>
          {archived.length > 0 && (
            <div className="border-t border-line px-6 py-3">
              <button className="text-[12.5px] font-semibold text-ink-2 hover:text-ink" aria-expanded={showArchived} onClick={() => setShowArchived(!showArchived)}>
                {showArchived ? 'Nascondi' : 'Mostra'} i profili archiviati ({archived.length})
              </button>
              {showArchived && (
                <ul className="mt-2 space-y-1.5">
                  {archived.map((x: any) => (
                    <li key={x.id} className="flex items-center gap-2 text-[13px] text-ink-3">
                      <span className="flex-1 line-through decoration-ink-3/40">{x.name}</span>
                      <Button size="sm" variant="ghost" icon={<ArchiveRestore size={13} />} onClick={() => setArchived(x, false)}>Ripristina</Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </Card>
      </div>
      {u && (
        <Modal title={u.id ? `Modifica ${u.full_name}` : 'Nuovo utente'} onClose={() => setU(null)}
          footer={<><Button variant="ghost" onClick={() => setU(null)}>Annulla</Button><Button variant="primary" loading={busy} onClick={() => run(async () => { u.id ? await api(`/users/${u.id}`, { method: 'PUT', body: u }) : await api('/users', { body: u }); setU(null); reload(); toast('Utente salvato'); })}>Salva utente</Button></>}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Nome e cognome" required><Input value={u.full_name} onChange={(e) => setU({ ...u, full_name: e.target.value })} /></Field>
            <Field label="Nome utente" required hint="Per entrare: lettere minuscole, numeri, punto"><Input autoCapitalize="none" value={u.username} onChange={(e) => setU({ ...u, username: e.target.value.toLowerCase() })} /></Field>
            <Field label={u.id ? 'Nuova password' : 'Password'} required={!u.id} hint={u.id ? 'Lascia vuoto per non cambiarla' : 'Almeno 6 caratteri'}><Input type="password" autoComplete="new-password" value={u.password} onChange={(e) => setU({ ...u, password: e.target.value })} /></Field>
            <div className="flex min-w-0 flex-col gap-1">
              <Field label="Profilo" required>
                <Select value={u.profile_id} onChange={(e) => setU({ ...u, profile_id: Number(e.target.value) })}>
                  {choosable(u.id ? data.users.find((y: any) => y.id === u.id)?.profile_id : undefined).map((x: any) => <option key={x.id} value={x.id}>{x.name}{x.archived ? ' (archiviato)' : ''}</option>)}
                </Select>
              </Field>
              <button type="button" className="self-start rounded-full px-1 text-[12.5px] font-semibold text-leaf hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-lime/35" onClick={() => setP({ name: '', permissions: [], fromUser: true })}>+ Crea nuovo profilo</button>
            </div>
            <div className="col-span-2"><Checkbox checked={u.active} onChange={(v) => setU({ ...u, active: v })} label="Utente attivo (può entrare nel programma)" /></div>
            <RequiredNote later={false} className="col-span-2" />
            <div className="col-span-2"><ErrorBox>{error}</ErrorBox></div>
          </div>
        </Modal>
      )}
      {p && (
        <ProfileForm
          initial={p}
          onClose={() => setP(null)}
          onSaved={(id) => {
            const fromUser = p.fromUser;
            setP(null);
            reload();
            if (fromUser) { setU((cur: any) => (cur ? { ...cur, profile_id: id } : cur)); toast('Profilo creato e scelto per l\'utente'); }
            else toast('Profilo salvato');
          }}
        />
      )}
    </div>
  );
}

