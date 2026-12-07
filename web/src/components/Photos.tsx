import { useState } from 'react';
import { Camera, X, Loader2, ImageOff } from 'lucide-react';
import { uploadImage } from '../lib/api';
import { Modal, cx } from './ui';

/** Galleria di foto: miniature, aggiunta da computer o telefono (fotocamera), rimozione. */
export function PhotoGallery({ photos, editable, onChange, empty = 'Nessuna foto', size = 'md' }: { photos: string[]; editable?: boolean; onChange?: (p: string[]) => void | Promise<void>; empty?: string; size?: 'sm' | 'md' }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [view, setView] = useState<string | null>(null);
  const box = size === 'sm' ? 'h-20 w-20' : 'h-28 w-28';
  const add = async (files: FileList | null) => {
    if (!files?.length || !onChange) return;
    setBusy(true);
    setErr(null);
    try {
      const urls: string[] = [];
      for (const f of Array.from(files)) urls.push(await uploadImage(f));
      await onChange([...photos, ...urls]);
    } catch (e: any) {
      setErr(e.message ?? 'Caricamento non riuscito');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <div className="flex flex-wrap gap-2.5">
        {photos.map((p, i) => (
          <div key={p + i} className={cx('group relative overflow-hidden rounded-2xl bg-paper', box)}>
            <button type="button" className="h-full w-full" onClick={() => setView(p)} aria-label={`Apri foto ${i + 1}`}>
              <img src={p} alt={`Foto ${i + 1}`} className="h-full w-full object-cover" />
            </button>
            {editable && (
              <button type="button" onClick={() => onChange?.(photos.filter((_, j) => j !== i))} aria-label={`Rimuovi foto ${i + 1}`}
                className="absolute right-1.5 top-1.5 rounded-full bg-night/70 p-1 text-white opacity-0 transition-opacity hover:bg-night focus:opacity-100 group-hover:opacity-100">
                <X size={13} />
              </button>
            )}
          </div>
        ))}
        {editable && (
          <label className={cx('flex cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-line-strong text-[12px] font-semibold text-ink-2 transition-colors hover:border-leaf hover:bg-lime-soft', box)}>
            {busy ? <Loader2 size={18} className="animate-spin" /> : <Camera size={18} />}
            {busy ? 'Carico…' : 'Aggiungi'}
            <input type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
          </label>
        )}
        {!editable && !photos.length && <div className="flex items-center gap-2 text-[13px] text-ink-3"><ImageOff size={15} /> {empty}</div>}
      </div>
      {err && <div className="mt-2 text-[12px] text-rust">{err}</div>}
      {view && (
        <Modal title="Foto" onClose={() => setView(null)} width="max-w-3xl">
          <img src={view} alt="" className="max-h-[70vh] w-full rounded-2xl object-contain" />
        </Modal>
      )}
    </div>
  );
}
