import crypto from 'node:crypto';
import { one, run } from './db.js';
import { HttpError, nowLocal } from './util.js';

const SESSION_DAYS = 7;
export const COOKIE = 'gb_session';

export const ROLES = {
  admin: 'Administrador',
  gerente: 'Gerente',
  vendedor: 'Vendedor',
};

// Permissões por papel. O administrador tem todas.
const PERMS = {
  gerente: [
    'dashboard', 'costs.view',
    'sales.view', 'sales.create', 'sales.cancel',
    'purchases.view', 'purchases.create', 'purchases.cancel',
    'stock.view', 'stock.adjust',
    'products.view', 'products.edit',
    'suppliers.view', 'suppliers.edit',
    'customers.view', 'customers.edit',
    'repairs.view', 'repairs.edit', 'repairs.config',
    'finance.view', 'expenses.edit',
    'reports.view', 'audit.view',
    'market.view', 'market.edit',
  ],
  vendedor: ['sales.view', 'sales.create', 'stock.view', 'products.view', 'customers.view', 'customers.edit', 'repairs.view', 'repairs.edit'],
};

export function can(user, perm) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  return (PERMS[user.role] || []).includes(perm);
}
export function permissionsOf(user) {
  if (user.role === 'admin') return ['*'];
  return PERMS[user.role] || [];
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
export function verifyPassword(password, stored) {
  const [alg, saltHex, hashHex] = String(stored).split('$');
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const got = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, got);
}
export function validatePassword(p) {
  if (typeof p !== 'string' || p.length < 6) throw new HttpError(400, 'A senha deve ter pelo menos 6 caracteres.');
}

export function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const exp = new Date(Date.now() + SESSION_DAYS * 864e5);
  run('INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)', token, userId, nowLocal(exp), nowLocal());
  run('DELETE FROM sessions WHERE expires_at < ?', nowLocal());
  return { token, maxAge: SESSION_DAYS * 864e5 };
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

/** Anexa req.user quando houver sessão válida. */
export function loadUser(req, _res, next) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  req.sessionToken = token || null;
  if (token) {
    const u = one(`SELECT u.id, u.name, u.username, u.role, u.active FROM sessions s
                   JOIN users u ON u.id = s.user_id
                   WHERE s.token = ? AND s.expires_at > ?`, token, nowLocal());
    if (u && u.active) req.user = u;
  }
  next();
}

export function requireAuth(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'Sessão expirada. Entre novamente.'));
  next();
}

export const requirePerm = perm => (req, _res, next) => {
  if (!req.user) return next(new HttpError(401, 'Sessão expirada. Entre novamente.'));
  if (!can(req.user, perm)) return next(new HttpError(403, 'Você não tem permissão para esta ação.'));
  next();
};

/** Confere credenciais de um administrador (autorização pontual, ex.: estoque negativo). */
export function checkAdminCredentials(username, password) {
  const u = one('SELECT id, name, role, password_hash, active FROM users WHERE username = ?', String(username || ''));
  if (!u || !u.active || u.role !== 'admin' || !verifyPassword(password || '', u.password_hash)) return null;
  return { id: u.id, name: u.name };
}

export function audit(user, action, entity, entityId, details) {
  run(`INSERT INTO audit_log (user_id, user_name, action, entity, entity_id, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    user?.id ?? null, user?.name ?? null, action, entity, entityId ?? null,
    details == null ? null : (typeof details === 'string' ? details : JSON.stringify(details)), nowLocal());
}
