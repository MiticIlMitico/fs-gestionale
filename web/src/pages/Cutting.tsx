import { Sprout } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAuth, useDestinations } from '../lib/auth';
import { useArticles, invalidate } from '../lib/cache';
import { api } from '../lib/api';
import { today } from '../lib/format';
import { PageHeader, Card, Field, Input, Select, Button, ErrorBox, useAction, useToast, LotCode, Textarea } from '../components/ui';
import { PrintAfter } from '../components/LotActions';

export default function Cutting() {
  const { meta } = useAuth();
  const articles = useArticles();
  const toast = useToast();
  const [f, setF] = useState({ site_code: 'IT-001', article_code: '', qty: '', date: today(), location_id: '', pot: '', notes: '' });
  const [preview, setPreview] = useState('');
  const [created, setCreated] = useState<any[] | null>(null);
  const dests = useDestinations(f.site_code);
  const { busy, error, run } = useAction();
  useEffect(() => {
    api<string[]>('/lots/code-preview', { query: { kind: 'root', site: f.site_code, date: f.date } }).then((r) => setPreview(r[0])).catch(() => {});
  }, [f.site_code, f.date]);
  const submit = () =>
    run(async () => {
      const r = await api('/ops/cutting', { body: { ...f, qty: Number(f.qty), location_id: Number(f.location_id), pot_material_id: f.pot ? Number(f.pot) : null } });
      invalidate('/articles');
      toast(`Nuovo lotto ${r.lots[0].code}`);
      setCreated(r.lots);
    });
  if (created) return <PrintAfter lots={created} title="Lotto da talea creato" onClose={() => { setCreated(null); setF({ ...f, qty: '', notes: '' }); }} />;
  return (
    <div className="mx-auto max-w-[760px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
      <PageHeader
        icon={<Sprout size={21} />}
        title="Nuove talee"
        sub="Crea il lotto delle talee che hai messo a radicare. Niente fornitore né documento: il costo di partenza è zero."
        help={<ul>
          <li>Il codice del lotto prende il <b>mese della messa a radicare</b> (es. talee di marzo 2026 → 2603-…).</li>
          <li>Scegli l'articolo ogni volta: il vaso di radicazione può cambiare.</li>
          <li>Le talee che non radicano si tolgono poi dalla scheda del lotto con <b>Scarta</b>.</li>
        </ul>}
      />
      <Card>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Articolo di partenza" hint="Da scegliere ogni volta: il vaso di radicazione può cambiare" className="col-span-2">
            <Select value={f.article_code} onChange={(e) => {
              const a = articles?.find((x) => x.code === e.target.value);
              const p = meta?.pots.find((x) => x.diameter === a?.diameter);
              setF({ ...f, article_code: e.target.value, pot: p ? String(p.id) : f.pot });
            }}>
              <option value="">Scegli…</option>
              {articles?.filter((a) => a.status === 'attivo').map((a) => <option key={a.code} value={a.code}>{a.code} · {a.description}</option>)}
            </Select>
          </Field>
          <Field label="Quantità messa a radicare"><Input type="number" min={1} value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field>
          <Field label="Data di messa a radicare"><Input type="date" max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="Sede">
            <Select value={f.site_code} onChange={(e) => setF({ ...f, site_code: e.target.value, location_id: '' })}>
              {meta?.sites.filter((s) => !s.archived).map((s) => <option key={s.code} value={s.code}>{s.code}</option>)}
            </Select>
          </Field>
          <Field label="Serra o terrazza">
            <Select value={f.location_id} onChange={(e) => setF({ ...f, location_id: e.target.value })}>
              <option value="">Scegli…</option>
              {dests.map((d) => <option key={d.id} value={d.id}>{d.code} · {d.type}</option>)}
            </Select>
          </Field>
          <Field label="Tipo vaso" className="col-span-2">
            <Select value={f.pot} onChange={(e) => setF({ ...f, pot: e.target.value })}>
              <option value="">— non indicato —</option>
              {meta?.pots.map((p) => <option key={p.id} value={p.id}>{p.description}</option>)}
            </Select>
          </Field>
          <Field label="Note" className="col-span-2"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        </div>
        <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-4">
          <span className="text-[13px]">Codice: {preview ? <LotCode code={preview} /> : '…'} <span className="text-ink-3">(anteprima)</span></span>
          <Button variant="primary" size="lg" loading={busy} onClick={submit}>Crea lotto</Button>
        </div>
        <div className="mt-3"><ErrorBox>{error}</ErrorBox></div>
      </Card>
    </div>
  );
}
