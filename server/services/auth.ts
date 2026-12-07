// Utenti, profili e permessi (§5.7, R26)
import crypto from 'node:crypto';
import { DB, all, one, run, insert, tx } from '../db.js';
import { User, Permission, ALL_PERMISSIONS, requireAdmin, fail } from '../domain/permissions.js';
import { nowIso, logChange } from './core.js';

export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}
function verifyPassword(pw: string, stored: string) {
  const [salt, hash] = stored.split(':');
  const h = crypto.scryptSync(pw, salt, 32);
  return crypto.timingSafeEqual(h, Buffer.from(hash, 'hex'));
}

export function loadUser(db: DB, id: number): User | null {
  const u = one(db, 'SELECT u.*, p.name profile, p.is_admin FROM users u JOIN profiles p ON p.id = u.profile_id WHERE u.id = ? AND u.active = 1', id);
  if (!u) return null;
  const perms = u.is_admin ? [...ALL_PERMISSIONS] : all(db, 'SELECT perm FROM profile_permissions WHERE profile_id = ?', u.profile_id).map((r) => r.perm as Permission);
  return { id: u.id, username: u.username, full_name: u.full_name, is_admin: !!u.is_admin, profile: u.profile, permissions: perms };
}

export function login(db: DB, username: string, password: string) {
  const u = one(db, 'SELECT * FROM users WHERE username = ? AND active = 1', String(username ?? '').trim().toLowerCase());
  if (!u || !verifyPassword(String(password ?? ''), u.password_hash)) fail('Nome utente o password errati', 401);
  const token = crypto.randomBytes(24).toString('hex');
  insert(db, 'sessions', { token, user_id: u.id, created_at: nowIso() });
  return { token, user: loadUser(db, u.id) };
}

export function userFromToken(db: DB, token?: string | null): User | null {
  if (!token) return null;
  const s = one(db, 'SELECT user_id FROM sessions WHERE token = ?', token);
  return s ? loadUser(db, s.user_id) : null;
}
export const logout = (db: DB, token: string) => run(db, 'DELETE FROM sessions WHERE token = ?', token);

export function listUsers(db: DB, user: User) {
  requireAdmin(user);
  return {
    users: all(db, 'SELECT u.id, u.username, u.full_name, u.active, u.profile_id, p.name profile FROM users u JOIN profiles p ON p.id = u.profile_id ORDER BY u.full_name'),
    profiles: all(db, 'SELECT * FROM profiles ORDER BY is_admin DESC, name').map((p) => ({
      ...p,
      permissions: p.is_admin ? ALL_PERMISSIONS : all(db, 'SELECT perm FROM profile_permissions WHERE profile_id = ?', p.id).map((r) => r.perm),
    })),
  };
}

export function saveUser(db: DB, user: User, inp: { id?: number; username: string; full_name: string; password?: string; profile_id: number; active?: boolean }) {
  requireAdmin(user);
  const username = String(inp.username ?? '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) fail('Nome utente: 3–30 caratteri, lettere minuscole, numeri, punto o trattino');
  if (!inp.full_name?.trim()) fail('Nome e cognome obbligatori');
  if (!one(db, 'SELECT 1 FROM profiles WHERE id = ?', inp.profile_id)) fail('Profilo inesistente');
  if (inp.id) {
    const before = one(db, 'SELECT * FROM users WHERE id = ?', inp.id);
    if (!before) fail('Utente non trovato', 404);
    if (before.id === user.id && inp.active === false) fail('Non puoi disattivare il tuo utente');
    if (one(db, 'SELECT 1 FROM users WHERE username = ? AND id <> ?', username, inp.id)) fail('Nome utente già in uso');
    tx(db, () => {
      run(db, 'UPDATE users SET username = ?, full_name = ?, profile_id = ?, active = ? WHERE id = ?', username, inp.full_name.trim(), inp.profile_id, inp.active === false ? 0 : 1, inp.id);
      if (inp.password) {
        if (inp.password.length < 6) fail('Password: almeno 6 caratteri');
        run(db, 'UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(inp.password!), inp.id);
        run(db, 'DELETE FROM sessions WHERE user_id = ?', inp.id);
      }
      if (before.profile_id !== Number(inp.profile_id)) logChange(db, user, 'users', inp.id!, 'profile_id', before.profile_id, inp.profile_id);
      if (inp.active === false) run(db, 'DELETE FROM sessions WHERE user_id = ?', inp.id);
    });
    return inp.id;
  }
  if (!inp.password || inp.password.length < 6) fail('Password: almeno 6 caratteri');
  if (one(db, 'SELECT 1 FROM users WHERE username = ?', username)) fail('Nome utente già in uso');
  return insert(db, 'users', { username, full_name: inp.full_name.trim(), password_hash: hashPassword(inp.password!), profile_id: inp.profile_id, active: 1, created_at: nowIso() });
}

export function saveProfile(db: DB, user: User, inp: { id?: number; name: string; permissions: string[] }) {
  requireAdmin(user);
  if (!inp.name?.trim()) fail('Nome profilo obbligatorio');
  const perms = (inp.permissions ?? []).filter((p) => (ALL_PERMISSIONS as string[]).includes(p));
  return tx(db, () => {
    let id = inp.id;
    if (id) {
      const p = one(db, 'SELECT * FROM profiles WHERE id = ?', id);
      if (!p) fail('Profilo non trovato', 404);
      if (p.is_admin) fail('Il profilo amministratore ha sempre tutti i permessi');
      const before = all(db, 'SELECT perm FROM profile_permissions WHERE profile_id = ?', id).map((r) => r.perm).sort().join(',');
      run(db, 'UPDATE profiles SET name = ? WHERE id = ?', inp.name.trim(), id);
      run(db, 'DELETE FROM profile_permissions WHERE profile_id = ?', id);
      if (before !== [...perms].sort().join(',')) logChange(db, user, 'profiles', id, 'permissions', before, [...perms].sort().join(','));
    } else {
      if (one(db, 'SELECT 1 FROM profiles WHERE name = ?', inp.name.trim())) fail('Profilo già esistente');
      id = insert(db, 'profiles', { name: inp.name.trim(), is_admin: 0 });
    }
    for (const p of perms) insert(db, 'profile_permissions', { profile_id: id, perm: p });
    return id;
  });
}
