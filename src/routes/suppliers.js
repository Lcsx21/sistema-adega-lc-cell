import { Router } from 'express';
import { all, one, run } from '../db.js';
import { audit, requirePerm } from '../auth.js';
import { HttpError, nowLocal, str, wrap } from '../util.js';

const r = Router();

function validateCnpj(v) {
  const c = str(v, 'CNPJ', { max: 20 });
  if (!c) return null;
  const d = c.replace(/\D/g, '');
  if (d.length !== 14 || /^(\d)\1+$/.test(d)) throw new HttpError(400, 'CNPJ inválido.');
  const calc = len => {
    let sum = 0;
    let pos = len - 7;
    for (let i = len; i >= 1; i--) {
      sum += Number(d[len - i]) * pos--;
      if (pos < 2) pos = 9;
    }
    const res = sum % 11 < 2 ? 0 : 11 - (sum % 11);
    return res;
  };
  if (calc(12) !== Number(d[12]) || calc(13) !== Number(d[13])) throw new HttpError(400, 'CNPJ inválido.');
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

function fields(b) {
  return {
    name: str(b.name, 'Nome do fornecedor', { required: true, max: 100 }),
    phone: str(b.phone, 'Telefone', { max: 30 }),
    cnpj: validateCnpj(b.cnpj),
    email: str(b.email, 'E-mail', { max: 100 }),
    address: str(b.address, 'Endereço', { max: 300 }),
    notes: str(b.notes, 'Observações', { max: 1000 }),
  };
}

const SUMMARY = `
  SELECT s.*,
    (SELECT COUNT(*) FROM purchases p WHERE p.supplier_id = s.id AND p.status = 'ativa') AS purchases,
    (SELECT IFNULL(SUM(total), 0) FROM purchases p WHERE p.supplier_id = s.id AND p.status = 'ativa') AS total_bought,
    (SELECT MAX(purchase_date) FROM purchases p WHERE p.supplier_id = s.id AND p.status = 'ativa') AS last_purchase
  FROM suppliers s`;

r.get('/', requirePerm('suppliers.view'), wrap((req, res) => {
  const q = `%${(req.query.q || '').trim()}%`;
  const activeOnly = req.query.active === '1' ? 'AND s.active = 1' : '';
  res.json(all(`${SUMMARY} WHERE (s.name LIKE ? OR IFNULL(s.cnpj,'') LIKE ? OR IFNULL(s.phone,'') LIKE ?) ${activeOnly}
                ORDER BY s.active DESC, s.name`, q, q, q));
}));

r.get('/:id', requirePerm('suppliers.view'), wrap((req, res) => {
  const s = one(`${SUMMARY} WHERE s.id = ?`, req.params.id);
  if (!s) throw new HttpError(404, 'Fornecedor não encontrado.');
  s.history = all(`SELECT p.id, p.purchase_date, p.total, p.status,
                     (SELECT SUM(qty) FROM purchase_items i WHERE i.purchase_id = p.id) AS units
                   FROM purchases p WHERE p.supplier_id = ? ORDER BY p.purchase_date DESC, p.id DESC`, s.id);
  res.json(s);
}));

r.post('/', requirePerm('suppliers.edit'), wrap((req, res) => {
  const f = fields(req.body);
  const { lastInsertRowid } = run(`INSERT INTO suppliers (name, phone, cnpj, email, address, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`, f.name, f.phone, f.cnpj, f.email, f.address, f.notes, nowLocal());
  audit(req.user, 'criou', 'fornecedor', lastInsertRowid, f.name);
  res.json({ id: lastInsertRowid });
}));

r.put('/:id', requirePerm('suppliers.edit'), wrap((req, res) => {
  const cur = one('SELECT * FROM suppliers WHERE id = ?', req.params.id);
  if (!cur) throw new HttpError(404, 'Fornecedor não encontrado.');
  const f = fields({ ...cur, ...req.body });
  const active = req.body.active === undefined ? cur.active : (req.body.active ? 1 : 0);
  run('UPDATE suppliers SET name = ?, phone = ?, cnpj = ?, email = ?, address = ?, notes = ?, active = ? WHERE id = ?',
    f.name, f.phone, f.cnpj, f.email, f.address, f.notes, active, cur.id);
  audit(req.user, 'alterou', 'fornecedor', cur.id, f.name);
  res.json({ ok: true });
}));

r.delete('/:id', requirePerm('suppliers.edit'), wrap((req, res) => {
  const cur = one('SELECT * FROM suppliers WHERE id = ?', req.params.id);
  if (!cur) throw new HttpError(404, 'Fornecedor não encontrado.');
  if (one('SELECT id FROM purchases WHERE supplier_id = ? LIMIT 1', cur.id)) {
    throw new HttpError(409, 'Este fornecedor tem compras registradas e não pode ser excluído. Você pode desativá-lo.');
  }
  run('DELETE FROM suppliers WHERE id = ?', cur.id);
  audit(req.user, 'excluiu', 'fornecedor', cur.id, cur.name);
  res.json({ ok: true });
}));

export default r;
