import { Router } from 'express';
import { one, run, getSetting } from '../db.js';
import { COOKIE, ROLES, audit, createSession, hashPassword, permissionsOf, requireAuth, validatePassword, verifyPassword } from '../auth.js';
import { HttpError, nowLocal, str, wrap } from '../util.js';
import { publicBrand } from './brand.js';

const r = Router();

function setCookie(req, res, token, maxAge) {
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge, path: '/' });
}
const publicUser = u => ({ id: u.id, name: u.name, username: u.username, role: u.role, roleLabel: ROLES[u.role], permissions: permissionsOf(u) });

// Estado inicial: precisa criar o primeiro administrador? Quem está logado?
r.get('/status', wrap((req, res) => {
  const { n } = one('SELECT COUNT(*) AS n FROM users');
  res.json({ needsSetup: n === 0, user: req.user ? publicUser(req.user) : null, storeName: getSetting('store_name'), storeTagline: getSetting('store_tagline'), brand: publicBrand() });
}));

r.post('/setup', wrap((req, res) => {
  const { n } = one('SELECT COUNT(*) AS n FROM users');
  if (n > 0) throw new HttpError(409, 'O sistema já foi configurado.');
  const name = str(req.body.name, 'Nome', { required: true, max: 80 });
  const username = str(req.body.username, 'Usuário', { required: true, max: 40 });
  validatePassword(req.body.password);
  const { lastInsertRowid } = run(`INSERT INTO users (name, username, password_hash, role, created_at) VALUES (?, ?, ?, 'admin', ?)`,
    name, username, hashPassword(req.body.password), nowLocal());
  if (req.body.storeName) run('UPDATE settings SET value = ? WHERE key = ?', str(req.body.storeName, 'Nome da loja', { max: 80 }), 'store_name');
  const user = one('SELECT id, name, username, role FROM users WHERE id = ?', lastInsertRowid);
  audit(user, 'criou', 'usuário', user.id, 'Administrador inicial');
  const s = createSession(user.id);
  setCookie(req, res, s.token, s.maxAge);
  res.json({ user: publicUser(user) });
}));

// Limite simples de tentativas por IP para dificultar força bruta
const attempts = new Map();
r.post('/login', wrap((req, res) => {
  const key = req.ip;
  const a = attempts.get(key) || { n: 0, until: 0 };
  if (a.until > Date.now()) throw new HttpError(429, 'Muitas tentativas. Aguarde alguns minutos.');
  const u = one('SELECT * FROM users WHERE username = ?', String(req.body.username || '').trim());
  if (!u || !u.active || !verifyPassword(req.body.password || '', u.password_hash)) {
    a.n += 1;
    if (a.n >= 8) { a.until = Date.now() + 5 * 60e3; a.n = 0; }
    attempts.set(key, a);
    throw new HttpError(401, 'Usuário ou senha incorretos.');
  }
  attempts.delete(key);
  const s = createSession(u.id);
  setCookie(req, res, s.token, s.maxAge);
  audit(u, 'entrou', 'sessão', null);
  res.json({ user: publicUser(u) });
}));

r.post('/logout', wrap((req, res) => {
  if (req.sessionToken) run('DELETE FROM sessions WHERE token = ?', req.sessionToken);
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ ok: true });
}));

r.post('/password', requireAuth, wrap((req, res) => {
  const u = one('SELECT * FROM users WHERE id = ?', req.user.id);
  if (!verifyPassword(req.body.current || '', u.password_hash)) throw new HttpError(400, 'Senha atual incorreta.');
  validatePassword(req.body.next);
  run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(req.body.next), u.id);
  run('DELETE FROM sessions WHERE user_id = ? AND token <> ?', u.id, req.sessionToken);
  audit(req.user, 'alterou a senha', 'usuário', u.id);
  res.json({ ok: true });
}));

export default r;
