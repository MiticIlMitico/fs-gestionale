// File allegati di parco macchine e registro DDT: scelta, caricamento e scaricamento con il nome automatico
import { useRef, useState } from 'react';
import { Paperclip, FileText, Download, X, Loader2 } from 'lucide-react';
import { uploadFile, apiDownload } from '../lib/api';
import { cx, useToast } from './ui';

export type Uploaded = { url: string; name: string; ext: string };

/** Pulsante «Allega»: carica subito il file e restituisce l'indirizzo. `accept` di default: PDF e immagini */
export function FilePick({ value, onChange, accept = '.pdf,image/*', label = 'Allega il PDF', required, className, id }: {
  value: Uploaded | null; onChange: (f: Uploaded | null) => void; accept?: string; label?: string; required?: boolean; className?: string; id?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const pick = async (file?: File | null) => {
    if (!file) return;
    setBusy(true);
    try {
      const r = await uploadFile(file);
      onChange({ url: r.url, name: file.name, ext: r.ext });
    } catch (e: any) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
      if (ref.current) ref.current.value = '';
    }
  };
  if (value)
    return (
      <div className={cx('flex h-11 items-center gap-2 rounded-2xl border border-leaf/30 bg-leaf-soft/50 px-3 text-[13px]', className)}>
        <FileText size={16} className="shrink-0 text-leaf" />
        <a href={value.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate font-semibold text-leaf-2 hover:underline">{value.name}</a>
        <button type="button" onClick={() => onChange(null)} className="rounded-full p-1 text-ink-3 hover:bg-white hover:text-ink" aria-label="Togli il file"><X size={15} /></button>
      </div>
    );
  return (
    <>
      <input ref={ref} id={id} type="file" accept={accept} className="sr-only" onChange={(e) => pick(e.target.files?.[0])} aria-required={required} />
      <button
        type="button"
        onClick={() => ref.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files?.[0]); }}
        className={cx('flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-line-strong bg-white px-3 text-[13px] font-semibold text-ink-2 hover:border-leaf hover:text-ink', className)}
      >
        {busy ? <Loader2 size={16} className="animate-spin" /> : <Paperclip size={16} />} {busy ? 'Caricamento…' : label}
      </button>
    </>
  );
}

/** Link a un allegato: si apre nel browser; l'icona scarica con il nome automatico (es. DDT-uscita-2027-245.pdf) */
export function AttachmentLink({ a, className }: { a: { id: number; url: string; name: string }; className?: string }) {
  const toast = useToast();
  return (
    <span className={cx('inline-flex max-w-full items-center gap-1.5 rounded-full bg-paper px-2.5 py-1 text-[12.5px]', className)}>
      <FileText size={13} className="shrink-0 text-ink-3" />
      <a href={a.url} target="_blank" rel="noreferrer" className="truncate font-semibold text-leaf-2 hover:underline">{a.name}</a>
      <button type="button" title="Scarica con questo nome" aria-label={`Scarica ${a.name}`} className="rounded-full p-0.5 text-ink-3 hover:text-ink"
        onClick={() => apiDownload(`/attachments/${a.id}/download`, {}, a.name).catch((e) => toast(e.message, 'err'))}><Download size={13} /></button>
    </span>
  );
}
