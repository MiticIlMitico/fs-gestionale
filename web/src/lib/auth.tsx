import { createContext, useCallback, useContext, useEffect, useState, ReactNode } from 'react';
import { api, getToken, setToken, setUnauthorizedHandler } from './api';

export interface User {
  id: number;
  username: string;
  full_name: string;
  is_admin: boolean;
  profile: string;
  permissions: string[];
}
export interface Meta {
  permissions: Record<string, string>;
  scrap_reasons: string[];
  indirect_voci: string[];
  sites: { code: string; name: string; archived: number; province?: string | null }[];
  locations: { id: number; site_code: string; parent_id: number | null; level: string; code: string; type: string; name: string | null; sqm: number | null; archived: number }[];
  warehouses: { code: string; name: string; mode: string; is_pot: number; section?: string | null; materials: number; spend_year: number }[];
  pots: { id: number; description: string; diameter: number; color: string; warehouse_code: string; last_price: number }[];
  settings: { indirect_method: string };
  customers: string[];
  suppliers: string[];
}

interface Ctx {
  user: User | null;
  meta: Meta | null;
  ready: boolean;
  can: (perm: string) => boolean;
  login: (u: string, p: string) => Promise<void>;
  logout: () => void;
  refreshMeta: () => Promise<void>;
}
const AuthCtx = createContext<Ctx>(null as any);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [ready, setReady] = useState(false);

  const refreshMeta = useCallback(async () => setMeta(await api<Meta>('/meta')), []);
  const logout = useCallback(() => {
    api('/logout', { method: 'POST' }).catch(() => {});
    setToken(null);
    setUser(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setToken(null);
      setUser(null);
    });
    if (!getToken()) return setReady(true);
    api<User>('/me')
      .then(async (u) => {
        setUser(u);
        await refreshMeta();
      })
      .catch(() => setToken(null))
      .finally(() => setReady(true));
  }, [refreshMeta]);

  const login = async (username: string, password: string) => {
    const r = await api<{ token: string; user: User }>('/login', { body: { username, password } });
    setToken(r.token);
    setUser(r.user);
    await refreshMeta();
  };
  const can = useCallback((p: string) => !!user && (user.is_admin || user.permissions.includes(p)), [user]);
  return <AuthCtx.Provider value={{ user, meta, ready, can, login, logout, refreshMeta }}>{children}</AuthCtx.Provider>;
}
export const useAuth = () => useContext(AuthCtx);

/** Codice completo di una posizione dato l'id */
export function useLocationName() {
  const { meta } = useAuth();
  return (id: number | null | undefined) => {
    if (!id || !meta) return '–';
    const l = meta.locations.find((x) => x.id === id);
    if (!l) return '?';
    if (l.parent_id) {
      const a = meta.locations.find((x) => x.id === l.parent_id);
      return `${l.site_code}-${a?.code}-${l.code}`;
    }
    return `${l.site_code}-${l.code}`;
  };
}

/** Posizioni che possono ricevere piante (aree senza settori attivi + settori), ordinate */
export function useDestinations(site?: string) {
  const { meta } = useAuth();
  if (!meta) return [];
  const active = meta.locations.filter((l) => !l.archived && (!site || l.site_code === site));
  const out = active
    .filter((l) => (l.level === 'settore' ? true : !active.some((c) => c.parent_id === l.id)))
    .map((l) => {
      const area = l.parent_id ? meta.locations.find((a) => a.id === l.parent_id) : null;
      return { id: l.id, site: l.site_code, code: area ? `${l.site_code}-${area.code}-${l.code}` : `${l.site_code}-${l.code}`, type: l.type ?? area?.type };
    });
  return out.sort((a, b) => a.code.localeCompare(b.code, 'it', { numeric: true }));
}
