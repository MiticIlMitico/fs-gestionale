import { useState } from 'react';
import { Plus, Archive, ArchiveRestore, Pencil, Sun, Home, MapPin } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api } from '../lib/api';
import { n } from '../lib/format';
import { useFetch, PageHeader, Card, Field, Input, Select, Button, ErrorBox, useAction, useToast, Loading, Modal, Checkbox, cx, InfoBox } from '../components/ui';

export default function Locations() {
  const { can, refreshMeta, meta } = useAuth();
  const toast = useToast();
  const [archived, setArchived] = useState(false);
  const { data, loading, reload } = useFetch<any[]>('/locations/tree', { archived: archived ? 1 : undefined });
  const [modal, setModal] = useState<any>(null);
  const { busy, error, run, setError } = useAction();
  const editable = can('posizioni');
  const after = async (msg: string) => {
    setModal(null);
    reload();
    await refreshMeta();
    toast(msg);
  };
  const save = () =>
    run(async () => {
      const m = modal;
      if (m.kind === 'site') await api('/sites', { body: { code: m.code, name: m.name } });
      else if (m.kind === 'rename-site') { await api(`/sites/${m.code}`, { method: 'PATCH', body: { name: m.name, province: m.province } }); await refreshMeta(); }
      else if (m.id) await api(`/locations/${m.id}`, { method: 'PATCH', body: { code: m.code, name: m.name, sqm: m.sqm === '' ? null : Number(m.sqm), ...(m.kind === 'area' ? { cadastral_ref: m.cadastral_ref ?? '', pcg_ref: m.pcg_ref ?? '' } : {}) } });
      else await api('/locations', { body: { site_code: m.site_code, parent_id: m.parent_id ?? null, code: m.code, type: m.type, name: m.name, sqm: m.sqm ? Number(m.sqm) : null } });
      after('Salvato');
    });
  const archive = (node: any, v: boolean) => run(async () => { await api(`/locations/${node.id}`, { method: 'PATCH', body: { archived: v } }); after(v ? 'Archiviata' : 'Ripristinata'); });

  return (
    <div className="mx-auto max-w-[1300px] px-4 pb-12 pt-2 sm:px-6 lg:px-8">
      <PageHeader
        icon={<MapPin size={21} />}
        title="Sedi e serre"
        sub="Dove stanno le piante: sede, serra (S) o terrazza (T) e, se serve, settore."
        help={<ul>
          <li>Le aree si ordinano per numero (S2 prima di S10). I <b>metri quadri</b> servono per il Quaderno di campagna e se ripartite i costi per superficie.</li>
          <li>I <b>settori</b> (bancali, file, campate) sono facoltativi: se un'area ha settori, le piante vanno messe in un settore.</li>
          <li>Un'area dismessa si <b>archivia</b> (solo se è vuota): non si cancella mai.</li>
        </ul>}
        actions={<>
          <Checkbox checked={archived} onChange={setArchived} label="Mostra archiviate" />
          {editable && <Button icon={<Plus size={16} />} onClick={() => { setError(null); setModal({ kind: 'site', code: 'IT-00', name: '' }); }}>Nuova sede</Button>}
        </>}
      />
      <InfoBox>I settori (bancale, fila, campata) sono previsti ma per ora non usati: si possono attivare in un'area quando serve, senza cambiare i dati. Un'area con settori riceve le piante solo nei settori.</InfoBox>
      <ErrorBox>{!modal && error}</ErrorBox>
      {loading && !data ? <Loading /> : (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {data?.map((s) => (
            <Card key={s.code} title={<span className="font-mono normal-case tracking-normal text-ink">{s.code} · <span className="font-sans">{s.name}</span></span>}
              actions={editable && <>
                <Button size="sm" variant="ghost" icon={<Pencil size={13} />} onClick={() => { setError(null); setModal({ kind: 'rename-site', code: s.code, name: s.name, province: meta?.sites.find((x: any) => x.code === s.code)?.province ?? '' }); }}>Modifica</Button>
                <Button size="sm" icon={<Plus size={13} />} onClick={() => { setError(null); setModal({ kind: 'area', site_code: s.code, code: '', type: 'serra', name: '', sqm: '' }); }}>Nuova serra o terrazza</Button>
              </>} pad={false}>
              <div className="px-4 py-2 text-[12px] text-ink-3 num">{meta?.sites.find((x: any) => x.code === s.code)?.province ? `Provincia ${meta?.sites.find((x: any) => x.code === s.code)?.province} · ` : ''}{s.children.length} aree · {s.lots} lotti · {n(s.pcs)} pz</div>
              <ul className="divide-y divide-line border-t border-line">
                {s.children.map((a: any) => (
                  <li key={a.id} className={cx('px-4 py-2', a.archived && 'opacity-50')}>
                    <div className="flex items-center gap-2 text-[13px]">
                      {a.type === 'terrazza' ? <Sun size={14} className="text-amber" /> : <Home size={14} className="text-leaf" />}
                      <span className="w-12 font-mono font-semibold">{a.code}</span>
                      <span className="text-ink-2">{a.name ?? a.type}</span>
                      {a.sqm && <span className="text-[12px] text-ink-3">{n(a.sqm)} m²</span>}
                      <span className="ml-auto text-[12px] text-ink-3 num">{a.lots} lotti · {n(a.pcs)} pz</span>
                      {editable && <>
                        <Button size="sm" variant="ghost" aria-label="Modifica" onClick={() => { setError(null); setModal({ kind: 'area', ...a, sqm: a.sqm ?? '' }); }}><Pencil size={13} /></Button>
                        <Button size="sm" variant="ghost" onClick={() => { setError(null); setModal({ kind: 'sector', site_code: s.code, parent_id: a.id, code: '', name: '', parentCode: a.code }); }}>+ Settore</Button>
                        <Button size="sm" variant="ghost" aria-label={a.archived ? 'Ripristina' : 'Archivia'} onClick={() => archive(a, !a.archived)}>{a.archived ? <ArchiveRestore size={13} /> : <Archive size={13} />}</Button>
                      </>}
                    </div>
                    {a.children.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1 pl-6">
                        {a.children.map((c: any) => (
                          <span key={c.id} className={cx('inline-flex items-center gap-1 rounded bg-paper-2 px-1.5 py-0.5 font-mono text-[11.5px]', c.archived && 'line-through opacity-60')}>
                            {c.code} · {n(c.pcs)}
                            {editable && <button className="text-ink-3 hover:text-ink" onClick={() => archive(c, !c.archived)} aria-label="Archivia settore">{c.archived ? '↺' : '×'}</button>}
                          </span>
                        ))}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
      {modal && (
        <Modal
          title={{ site: 'Nuova sede', 'rename-site': 'Modifica sede', area: modal.id ? `Modifica ${modal.code}` : 'Nuova serra o terrazza', sector: `Nuovo settore in ${modal.parentCode}` }[modal.kind as string]}
          onClose={() => { setModal(null); setError(null); }}
          footer={<><Button variant="ghost" onClick={() => { setModal(null); setError(null); }}>Annulla</Button><Button variant="primary" loading={busy} onClick={save}>Salva</Button></>}
        >
          <div className="grid grid-cols-2 gap-3">
            {modal.kind !== 'rename-site' && <Field label="Codice" hint={modal.kind === 'site' ? 'Formato IT-001 (obbligatorio per legge)' : modal.kind === 'sector' ? 'es. B12' : 'S = serra, T = terrazza: es. S13'}><Input className="font-mono uppercase" value={modal.code} onChange={(e) => setModal({ ...modal, code: e.target.value.toUpperCase() })} /></Field>}
            <Field label="Nome (facoltativo)"><Input value={modal.name ?? ''} onChange={(e) => setModal({ ...modal, name: e.target.value })} /></Field>
            {modal.kind === 'rename-site' && <Field label="Provincia" hint="Sigla, es. PT: tra province diverse il trasferimento vuole il passaporto (DDT-R18)"><Input className="uppercase" maxLength={2} value={modal.province ?? ''} onChange={(e) => setModal({ ...modal, province: e.target.value.toUpperCase() })} /></Field>}
            {modal.kind === 'area' && !modal.id && <Field label="Tipo"><Select value={modal.type} onChange={(e) => setModal({ ...modal, type: e.target.value })}><option value="serra">Serra</option><option value="terrazza">Terrazza</option></Select></Field>}
            {modal.kind === 'area' && <Field label="Superficie (m²)" hint="Per il Quaderno di campagna e i costi"><Input type="number" value={modal.sqm} onChange={(e) => setModal({ ...modal, sqm: e.target.value })} /></Field>}
            {modal.kind === 'area' && modal.id && <>
              <Field label="Riferimento catastale" hint="Facoltativo: foglio e particella"><Input value={modal.cadastral_ref ?? ''} onChange={(e) => setModal({ ...modal, cadastral_ref: e.target.value })} /></Field>
              <Field label="Riferimento PCG" hint="Facoltativo: codice nel Piano Colturale Grafico"><Input value={modal.pcg_ref ?? ''} onChange={(e) => setModal({ ...modal, pcg_ref: e.target.value })} /></Field>
            </>}
            <div className="col-span-2"><ErrorBox>{error}</ErrorBox></div>
          </div>
        </Modal>
      )}
    </div>
  );
}
