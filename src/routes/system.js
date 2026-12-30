import { Router } from 'express';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { BACKUP_DIR, DB_FILE, DEFAULT_SETTINGS, all, closeDb, db, one, openDb, run } from '../db.js';
import { ROLES, audit, hashPassword, requirePerm, validatePassword } from '../auth.js';
import { HttpError, nowLocal, str, wrap } from '../util.js';
import { BANNER_STYLES, LOGO_STYLES, brandImageVersions } from './brand.js';

const r = Router();
const adminOnly = requirePerm('admin.only'); // ninguém além do admin possui esta permissão

// ---------- Configurações ----------
const EDITABLE = Object.keys(DEFAULT_SETTINGS);

r.get('/settings', wrap((_req, res) => {
  const rows = all('SELECT key, value FROM settings');
  const out = {};
  for (const { key, value } of rows) {
    if (key === 'logo_image' || key === 'banner_image') continue; // servidas por /api/brand
    out[key] = ['payment_methods', 'expense_categories', 'card_fees', 'cell_card_fees'].includes(key) ? JSON.parse(value) : value;
  }
  res.json({ ...out, ...brandImageVersions() });
}));

r.put('/settings', adminOnly, wrap((req, res) => {
  const b = req.body || {};
  for (const key of EDITABLE) {
    if (!(key in b)) continue;
    let value = b[key];
    if (['payment_methods', 'expense_categories'].includes(key)) {
      if (!Array.isArray(value)) throw new HttpError(400, 'Lista inválida.');
      value = value.map(x => String(x).trim()).filter(Boolean);
      if (!value.length) throw new HttpError(400, 'A lista não pode ficar vazia.');
      value = JSON.stringify([...new Set(value)]);
    } else if (key === 'card_fees') {
      if (!Array.isArray(value) || value.length !== 12) throw new HttpError(400, 'Informe as taxas do crédito de 1x a 12x.');
      value = JSON.stringify(value.map((v, i) => {
        const n = Math.round(Number(v === '' || v == null ? 0 : String(v).replace(',', '.')) * 100) / 100;
        if (!Number.isFinite(n) || n < 0 || n >= 50) throw new HttpError(400, `Taxa do crédito ${i + 1}x inválida (use de 0 a 49,99%).`);
        return n;
      }));
    } else if (key === 'debit_fee') {
      const n = Math.round(Number(value === '' || value == null ? 0 : String(value).replace(',', '.')) * 100) / 100;
      if (!Number.isFinite(n) || n < 0 || n >= 50) throw new HttpError(400, 'Taxa do débito inválida (use de 0 a 49,99%).');
      value = String(n);
    } else if (key.startsWith('cell_')) {
      continue; // configurações do LC Cell são salvas em Serviços e preços
    } else if (key === 'negative_stock_mode') {
      if (!['auto', 'autorizar'].includes(value)) throw new HttpError(400, 'Opção de estoque inválida.');
    } else if (key === 'store_name') {
      value = str(value, 'Nome da loja', { required: true, max: 80 });
    } else if (key === 'store_tagline') {
      value = str(value, 'Slogan', { max: 60 }) || '';
    } else if (key === 'logo_style' || key === 'banner_style') {
      const list = key === 'logo_style' ? LOGO_STYLES : BANNER_STYLES;
      if (!list.includes(value)) throw new HttpError(400, 'Estilo inválido.');
      if (value === 'imagem' && !brandImageVersions()[key === 'logo_style' ? 'logo_v' : 'banner_v']) throw new HttpError(400, 'Envie a imagem antes de escolher esta opção.');
    } else if (key === 'logo_initials') {
      value = String(value ?? '').trim().toUpperCase();
      if (!/^[A-Z0-9À-Ý]{0,3}$/.test(value)) throw new HttpError(400, 'As iniciais do logo devem ter até 3 letras ou números.');
    } else if (key === 'store_document') {
      value = str(value, 'CNPJ/CPF', { max: 30 }) || '';
    } else if (key === 'store_address') {
      value = str(value, 'Endereço', { max: 160 }) || '';
    } else if (key === 'store_phone') {
      value = str(value, 'Telefone', { max: 40 }) || '';
    } else if (key === 'store_instagram') {
      value = (str(value, 'Instagram', { max: 40 }) || '').replace(/^@+/, '');
      if (value && !/^[A-Za-z0-9._]+$/.test(value)) throw new HttpError(400, 'Instagram: use só o nome do perfil, sem espaços.');
    } else if (key === 'catalog_enabled' || key === 'catalog_show_qty') {
      value = value === true || value === '1' || value === 1 ? '1' : '0';
    } else if (key === 'catalog_whatsapp') {
      value = String(value ?? '').trim();
      const d = value.replace(/\D/g, '');
      if (d && (d.length < 10 || d.length > 13)) throw new HttpError(400, 'WhatsApp do catálogo: informe DDD e número, ex.: (21) 99999-9999.');
      value = value.slice(0, 40);
    } else if (key === 'catalog_message') {
      value = str(value, 'Mensagem do catálogo', { max: 240 }) || '';
    } else if (key === 'catalog_mode') {
      if (!['estoque', 'todos'].includes(value)) throw new HttpError(400, 'Opção do catálogo inválida.');
    } else if (key === 'catalog_delivery') {
      if (!['ambos', 'entrega', 'retirada'].includes(value)) throw new HttpError(400, 'Opção de entrega inválida.');
    } else if (key === 'catalog_public_url') {
      value = String(value ?? '').trim().replace(/\/+$/, '');
      if (value && !/^https?:\/\/[^\s<>"']{3,190}$/.test(value)) throw new HttpError(400, 'Link público inválido: comece com https://');
    } else if (key === 'receipt_footer') {
      value = str(value, 'Mensagem do recibo', { max: 200 }) || '';
    } else if (key === 'receipt_format') {
      if (!['80mm', 'a4'].includes(value)) throw new HttpError(400, 'Formato de recibo inválido.');
    } else if (key === 'banner_message') {
      value = str(value, 'Mensagem do banner', { max: 160 }) || '';
    } else {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 0) throw new HttpError(400, 'Informe um número inteiro.');
      value = String(n);
    }
    run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
  }
  audit(req.user, 'alterou', 'configurações', null, Object.keys(b).join(', '));
  res.json({ ok: true });
}));

// ---------- Usuários ----------
r.get('/users', adminOnly, wrap((_req, res) => {
  res.json(all('SELECT id, name, username, role, active, created_at FROM users ORDER BY active DESC, name')
    .map(u => ({ ...u, roleLabel: ROLES[u.role] })));
}));

r.post('/users', adminOnly, wrap((req, res) => {
  const name = str(req.body.name, 'Nome', { required: true, max: 80 });
  const username = str(req.body.username, 'Usuário', { required: true, max: 40 });
  const role = req.body.role;
  if (!ROLES[role]) throw new HttpError(400, 'Perfil inválido.');
  validatePassword(req.body.password);
  if (one('SELECT id FROM users WHERE username = ?', username)) throw new HttpError(409, 'Este nome de usuário já existe.');
  const { lastInsertRowid } = run('INSERT INTO users (name, username, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)',
    name, username, hashPassword(req.body.password), role, nowLocal());
  audit(req.user, 'criou', 'usuário', lastInsertRowid, `${username} (${ROLES[role]})`);
  res.json({ id: lastInsertRowid });
}));

r.put('/users/:id', adminOnly, wrap((req, res) => {
  const id = Number(req.params.id);
  const u = one('SELECT * FROM users WHERE id = ?', id);
  if (!u) throw new HttpError(404, 'Usuário não encontrado.');
  const name = str(req.body.name ?? u.name, 'Nome', { required: true, max: 80 });
  const role = req.body.role ?? u.role;
  const active = req.body.active === undefined ? u.active : (req.body.active ? 1 : 0);
  if (!ROLES[role]) throw new HttpError(400, 'Perfil inválido.');
  if (u.role === 'admin' && (role !== 'admin' || !active)) {
    const { n } = one(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id <> ?`, id);
    if (n === 0) throw new HttpError(400, 'É preciso manter pelo menos um administrador ativo.');
  }
  run('UPDATE users SET name = ?, role = ?, active = ? WHERE id = ?', name, role, active, id);
  if (req.body.password) {
    validatePassword(req.body.password);
    run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(req.body.password), id);
    run('DELETE FROM sessions WHERE user_id = ?', id);
  }
  if (!active) run('DELETE FROM sessions WHERE user_id = ?', id);
  audit(req.user, 'alterou', 'usuário', id, `${u.username}: ${ROLES[role]}, ${active ? 'ativo' : 'inativo'}${req.body.password ? ', senha redefinida' : ''}`);
  res.json({ ok: true });
}));

// ---------- Auditoria ----------
r.get('/audit', requirePerm('audit.view'), wrap((req, res) => {
  const q = `%${(req.query.q || '').trim()}%`;
  const limit = Math.min(Number(req.query.limit) || 200, 1000);
  res.json(all(`SELECT * FROM audit_log
                WHERE (user_name LIKE ? OR action LIKE ? OR entity LIKE ? OR IFNULL(details,'') LIKE ?)
                ORDER BY id DESC LIMIT ?`, q, q, q, q, limit));
}));

// ---------- Backup ----------
const stamp = () => nowLocal().replace(/[: ]/g, '-');

export function makeBackup(prefix = 'backup') {
  const file = path.join(BACKUP_DIR, `${prefix}-${stamp()}.db`);
  if (fs.existsSync(file)) fs.unlinkSync(file);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  return file;
}

export function pruneBackups(keep) {
  const files = fs.readdirSync(BACKUP_DIR).filter(f => f.startsWith('auto-') && f.endsWith('.db')).sort();
  while (files.length > keep) fs.unlinkSync(path.join(BACKUP_DIR, files.shift()));
}

/** Backup automático diário (no máximo um por dia). */
export function autoBackup() {
  const today = nowLocal().slice(0, 10);
  const exists = fs.readdirSync(BACKUP_DIR).some(f => f.startsWith(`auto-${today}`));
  if (!exists) makeBackup('auto');
  const keep = Number(one(`SELECT value FROM settings WHERE key = 'auto_backup_keep'`)?.value) || 15;
  pruneBackups(keep);
}

r.get('/backups', adminOnly, wrap((_req, res) => {
  const files = fs.readdirSync(BACKUP_DIR).filter(f => f.endsWith('.db')).sort().reverse()
    .map(f => ({ name: f, size: fs.statSync(path.join(BACKUP_DIR, f)).size }));
  res.json(files);
}));

r.get('/backup/download', adminOnly, wrap((req, res) => {
  const file = makeBackup('manual');
  audit(req.user, 'gerou', 'backup', null, path.basename(file));
  res.download(file, `gestao-bebidas-${stamp()}.db`);
}));

r.get('/backups/:name', adminOnly, wrap((req, res) => {
  const name = path.basename(req.params.name);
  const file = path.join(BACKUP_DIR, name);
  if (!name.endsWith('.db') || !fs.existsSync(file)) throw new HttpError(404, 'Backup não encontrado.');
  res.download(file, name);
}));

r.post('/backup/restore', adminOnly, express.raw({ type: '*/*', limit: '500mb' }), wrap((req, res) => {
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || buf.length < 100 || buf.subarray(0, 16).toString('latin1') !== 'SQLite format 3\u0000') {
    throw new HttpError(400, 'O arquivo enviado não é um backup válido.');
  }
  // Valida o conteúdo antes de substituir o banco em uso
  const tmp = path.join(BACKUP_DIR, `upload-${stamp()}.tmp`);
  fs.writeFileSync(tmp, buf);
  try {
    const test = new DatabaseSync(tmp, { readOnly: true });
    const tables = test.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all().map(t => t.name);
    const admins = tables.includes('users') ? test.prepare(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1`).get().n : 0;
    test.close();
    for (const t of ['users', 'variants', 'stock_movements', 'sales', 'purchases']) {
      if (!tables.includes(t)) throw new HttpError(400, 'O arquivo não é um backup deste sistema.');
    }
    if (!admins) throw new HttpError(400, 'O backup não possui administrador ativo.');
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, 'Não foi possível ler o arquivo de backup.');
  }
  const safety = makeBackup('antes-restauracao');
  const actor = req.user;
  closeDb();
  for (const ext of ['', '-wal', '-shm']) fs.rmSync(DB_FILE + ext, { force: true });
  fs.renameSync(tmp, DB_FILE);
  openDb();
  audit(actor, 'restaurou', 'backup', null, `Cópia de segurança anterior: ${path.basename(safety)}`);
  res.json({ ok: true, safetyCopy: path.basename(safety) });
}));

export default r;
