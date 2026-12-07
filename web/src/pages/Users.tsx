import { useState } from 'react';
import { Plus, ShieldCheck, Users } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api } from '../lib/api';
import { useFetch, PageHeader, Card, Field, Input, Select, Button, ErrorBox, useAction, useToast, Th, Td, Loading, Modal, Badge, Checkbox } from '../components/ui';

export default function UsersPage() {
  const { meta, user: me } = useAuth();
  const toast = useToast();
  const { data, loading, reload } = useFetch<any>('/users');
  const [u, setU] = useState<any>(null);
  const [p, setP] = useState<any>(null);
  const { busy, error, run, setError } = useAction();
  if (loading && !data) return <div className="p-6"><Loading /></div>;
  const perms = Object.entries(meta?.permissions ?? {});
  return (
    <div className="mx-auto max-w-[1300px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
      <PageHeader
        icon={<Users size={21} />}
        title="Utenti e permessi"
        sub="Chi può entrare nel programma e cosa può fare."
        help={<ul>
          <li>Ogni utente ha un <b>profilo</b> (es. Capo serra, Ufficio commerciale). Ogni profilo ha un elenco di <b>permessi</b> da attivare o disattivare.</li>
          <li>Un'azione non permessa <b>non compare</b> né da computer né da telefono, e il server la rifiuta comunque.</li>
          <li>L'amministratore può fare tutto. Un utente non si cancella: si disattiva.</li>
        </ul>}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Utenti" pad={false} actions={<Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={() => { setError(null); setU({ username: '', full_name: '', password: '', profile_id: data.profiles[1]?.id ?? data.profiles[0].id, active: true }); }}>Nuovo utente</Button>}>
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
        <Card title="Profili" pad={false} actions={<Button size="sm" icon={<Plus size={14} />} onClick={() => { setError(null); setP({ name: '', permissions: [] }); }}>Nuovo profilo</Button>}>
          <ul className="divide-y divide-line">
            {data.profiles.map((x: any) => (
              <li key={x.id} className="cursor-pointer px-4 py-3 hover:bg-paper" onClick={() => { if (!x.is_admin) { setError(null); setP({ ...x }); } }}>
                <div className="flex items-center gap-2 text-[13.5px] font-medium">{x.is_admin ? <ShieldCheck size={15} className="text-leaf" /> : null}{x.name}</div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {x.is_admin ? <span className="text-[12px] text-ink-3">Tutti i permessi, più blocco lotti, utenti, impostazioni e nuovi magazzini</span> : x.permissions.map((k: string) => <span key={k} className="rounded bg-leaf-soft px-1.5 py-0.5 text-[11.5px] text-leaf-2">{meta?.permissions[k]}</span>)}
                  {!x.is_admin && !x.permissions.length && <span className="text-[12px] text-ink-3">Solo consultazione</span>}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>
      {u && (
        <Modal title={u.id ? `Modifica ${u.full_name}` : 'Nuovo utente'} onClose={() => setU(null)}
          footer={<><Button variant="ghost" onClick={() => setU(null)}>Annulla</Button><Button variant="primary" loading={busy} onClick={() => run(async () => { u.id ? await api(`/users/${u.id}`, { method: 'PUT', body: u }) : await api('/users', { body: u }); setU(null); reload(); toast('Utente salvato'); })}>Salva</Button></>}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Nome e cognome"><Input value={u.full_name} onChange={(e) => setU({ ...u, full_name: e.target.value })} /></Field>
            <Field label="Nome utente"><Input value={u.username} onChange={(e) => setU({ ...u, username: e.target.value.toLowerCase() })} /></Field>
            <Field label={u.id ? 'Nuova password (lascia vuoto per non cambiarla)' : 'Password'} hint="Almeno 6 caratteri"><Input type="password" autoComplete="new-password" value={u.password} onChange={(e) => setU({ ...u, password: e.target.value })} /></Field>
            <Field label="Profilo"><Select value={u.profile_id} onChange={(e) => setU({ ...u, profile_id: Number(e.target.value) })}>{data.profiles.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
            <div className="col-span-2"><Checkbox checked={u.active} onChange={(v) => setU({ ...u, active: v })} label="Utente attivo" /></div>
            <div className="col-span-2"><ErrorBox>{error}</ErrorBox></div>
          </div>
        </Modal>
      )}
      {p && (
        <Modal title={p.id ? `Profilo ${p.name}` : 'Nuovo profilo'} onClose={() => setP(null)}
          footer={<><Button variant="ghost" onClick={() => setP(null)}>Annulla</Button><Button variant="primary" loading={busy} onClick={() => run(async () => { p.id ? await api(`/profiles/${p.id}`, { method: 'PUT', body: p }) : await api('/profiles', { body: p }); setP(null); reload(); toast('Profilo salvato'); })}>Salva</Button></>}>
          <div className="space-y-3">
            <Field label="Nome profilo"><Input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></Field>
            <div className="grid gap-2 sm:grid-cols-2">
              {perms.map(([k, label]) => (
                <Checkbox key={k} checked={p.permissions.includes(k)} onChange={(v) => setP({ ...p, permissions: v ? [...p.permissions, k] : p.permissions.filter((x: string) => x !== k) })} label={label} />
              ))}
            </div>
            <ErrorBox>{error}</ErrorBox>
          </div>
        </Modal>
      )}
    </div>
  );
}
