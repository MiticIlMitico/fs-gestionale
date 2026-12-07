import { useEffect, useState } from 'react';
import { api } from './api';

// Piccola cache in memoria per elenchi usati da molti moduli
const store = new Map<string, Promise<any>>();
export function invalidate(key?: string) {
  if (key) store.delete(key);
  else store.clear();
}
export function useCached<T>(path: string): T | null {
  const [v, setV] = useState<T | null>(null);
  useEffect(() => {
    let alive = true;
    if (!store.has(path)) store.set(path, api<T>(path).catch((e) => (store.delete(path), Promise.reject(e))));
    store.get(path)!.then((d) => alive && setV(d)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [path]);
  return v;
}
export interface Article {
  code: string;
  variety_code: string;
  variety_name: string;
  botanical_name: string;
  description: string;
  container: string;
  diameter: number;
  status: string;
  next_article: string | null;
  prev_article: string | null;
  stock: number;
  reserved: number;
  open_lots: number;
  [k: string]: any;
}
export const useArticles = () => useCached<Article[]>('/articles');
