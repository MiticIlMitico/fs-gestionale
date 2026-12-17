const TOKEN_KEY = 'fs-gestionale-token';

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string | null) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

let onUnauthorized: (() => void) | null = null;
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

export async function api<T = any>(path: string, opts: { method?: string; body?: any; query?: Record<string, any> } = {}): Promise<T> {
  const qs = opts.query
    ? '?' + new URLSearchParams(Object.entries(opts.query).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])).toString()
    : '';
  const res = await fetch(`/api${path}${qs}`, {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* risposta vuota */
  }
  if (!res.ok) {
    if (res.status === 401 && path !== '/login') onUnauthorized?.();
    throw new ApiError(res.status, data?.error ?? `Errore ${res.status}`);
  }
  return data as T;
}

export async function uploadImage(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Lettura del file non riuscita'));
    r.readAsDataURL(file);
  });
  const res = await api<{ url: string }>('/upload', { body: { data_url: dataUrl } });
  return res.url;
}

/**
 * Scarica un file dall'API (es. export CSV). Serve fetch con il token: un semplice link non lo invierebbe.
 * Il nome del file arriva dal server (Content-Disposition); `fallback` se manca.
 */
export async function apiDownload(path: string, query: Record<string, any>, fallback: string): Promise<void> {
  const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])).toString();
  const res = await fetch(`/api${path}${qs ? '?' + qs : ''}`, { headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {} });
  if (!res.ok) {
    let msg = `Errore ${res.status}`;
    try {
      msg = (await res.json())?.error ?? msg;
    } catch {
      /* risposta non JSON */
    }
    if (res.status === 401) onUnauthorized?.();
    throw new ApiError(res.status, msg);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallback;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Carica un file qualsiasi ammesso dal server (PDF, immagini, XML, p7m, zip) e ne restituisce l'indirizzo */
export async function uploadFile(file: File): Promise<{ url: string; ext: string; name: string; size: number }> {
  if (file.size > 20 * 1024 * 1024) throw new Error('File troppo grande (max 20 MB)');
  const dataUrl = await readDataUrl(file);
  return api('/files', { body: { data_url: dataUrl, name: file.name } });
}
export const readDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Lettura del file non riuscita'));
    r.readAsDataURL(file);
  });
