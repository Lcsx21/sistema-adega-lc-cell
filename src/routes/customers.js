import { Router } from 'express';
import { all, one, run } from '../db.js';
import { audit, requirePerm } from '../auth.js';
import { HttpError, nowLocal, str, wrap } from '../util.js';

const r = Router();

/** Código do cliente com 4 dígitos (0001, 0002...). */
export const customerCode = code => String(code).padStart(4, '0');

/** CPF (11 dígitos) ou CNPJ (14), opcional; guarda formatado. */
function validateDocument(v) {
  const s = str(v, 'CPF/CNPJ', { max: 20 });
  if (!s) return null;
  const d = s.replace(/\D/g, '');
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  throw new HttpError(400, 'CPF/CNPJ inválido: informe 11 dígitos (CPF) ou 14 (CNPJ).');
}

function fields(b) {
  return {
    name: str(b.name, 'Nome do cliente', { required: true, max: 100 }),
    phone: str(b.phone, 'Telefone', { max: 30 }),
    document: validateDocument(b.document),
    email: str(b.email, 'E-mail', { max: 100 }),
    address: str(b.address, 'Endereço', { max: 300 }),
    notes: str(b.notes, 'Observações', { max: 1000 }),
  };
}

/** Negócio dos clientes: 'adega' (Adega do LC) ou 'cell' (LC Cell). Cada um tem os seus clientes e a sua numeração. */
export const bizOf = v => (v === 'cell' ? 'cell' : 'adega');
const BIZ_NAME = { adega: 'adega', cell: 'LC Cell' };

/** Cria um cliente do negócio com o próximo código livre dele. Usado aqui, na venda e na ordem de serviço. */
export function createCustomer(f, user, biz = 'adega') {
  const b = bizOf(biz);
  const { next } = one('SELECT IFNULL(MAX(code), 0) + 1 AS next FROM customers WHERE biz = ?', b);
  const id = Number(run(`INSERT INTO customers (biz, code, name, phone, document, email, address, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, b, next, f.name, f.phone ?? null, f.document ?? null, f.email ?? null, f.address ?? null,
  f.notes ?? null, nowLocal()).lastInsertRowid);
  audit(user, 'cadastrou', 'cliente', id, `${BIZ_NAME[b]} · ${customerCode(next)} · ${f.name}`);
  return { id, code: next, name: f.name };
}

// Adega: compras (vendas). LC Cell: serviços (ordens não canceladas; valor recebido das entregues).
const SUMMARY = {
  adega: `
  SELECT c.*,
    (SELECT COUNT(*) FROM sales s WHERE s.customer_id = c.id AND s.status = 'ativa') AS purchases,
    (SELECT IFNULL(SUM(total), 0) FROM sales s WHERE s.customer_id = c.id AND s.status = 'ativa') AS total_spent,
    (SELECT MAX(sale_date) FROM sales s WHERE s.customer_id = c.id AND s.status = 'ativa') AS last_purchase,
    (SELECT IFNULL(MAX(customer_seq), 0) FROM sales s WHERE s.customer_id = c.id) AS last_seq
  FROM customers c`,
  cell: `
  SELECT c.*,
    (SELECT COUNT(*) FROM repair_orders o WHERE o.customer_id = c.id AND o.status <> 'cancelado') AS purchases,
    (SELECT IFNULL(SUM(IFNULL(amount_charged, total)), 0) FROM repair_orders o WHERE o.customer_id = c.id AND o.status = 'entregue') AS total_spent,
    (SELECT MAX(created_at) FROM repair_orders o WHERE o.customer_id = c.id AND o.status <> 'cancelado') AS last_purchase,
    0 AS last_seq
  FROM customers c`,
};

/** Cliente do negócio informado (o de outro negócio não aparece). */
function findCustomer(id, biz) {
  const c = one('SELECT * FROM customers WHERE id = ? AND biz = ?', id, bizOf(biz));
  if (!c) throw new HttpError(404, 'Cliente não encontrado.');
  return c;
}

r.get('/', requirePerm('customers.view'), wrap((req, res) => {
  const raw = (req.query.q || '').trim();
  const q = `%${raw}%`;
  const code = /^\d+$/.test(raw) ? Number(raw) : -1;
  const activeOnly = req.query.active === '1' ? 'AND c.active = 1' : '';
  const biz = bizOf(req.query.biz);
  res.json(all(`${SUMMARY[biz]} WHERE c.biz = ? AND (c.name LIKE ? OR IFNULL(c.phone,'') LIKE ? OR IFNULL(c.document,'') LIKE ? OR c.code = ?) ${activeOnly}
                ORDER BY c.active DESC, c.code DESC`, biz, q, q, q, code));
}));

r.get('/:id', requirePerm('customers.view'), wrap((req, res) => {
  const biz = bizOf(req.query.biz);
  const c = one(`${SUMMARY[biz]} WHERE c.id = ? AND c.biz = ?`, req.params.id, biz);
  if (!c) throw new HttpError(404, 'Cliente não encontrado.');
  c.history = biz === 'cell'
    ? all(`SELECT o.id, o.created_at, o.delivered_at, o.device_model, o.status, o.total, o.amount_charged, o.payment_method, o.installments,
             (SELECT GROUP_CONCAT(description, ', ') FROM repair_items i WHERE i.order_id = o.id) AS services
           FROM repair_orders o WHERE o.customer_id = ? ORDER BY o.id DESC`, c.id)
    : all(`SELECT s.id, s.customer_seq, s.sale_date, s.total, s.payment_method, s.status,
                     (SELECT SUM(qty) FROM sale_items i WHERE i.sale_id = s.id) AS units
                   FROM sales s WHERE s.customer_id = ? ORDER BY s.customer_seq DESC, s.id DESC`, c.id);
  res.json(c);
}));

r.post('/', requirePerm('customers.edit'), wrap((req, res) => {
  res.json(createCustomer(fields(req.body), req.user, req.body.biz));
}));

r.put('/:id', requirePerm('customers.edit'), wrap((req, res) => {
  const cur = findCustomer(req.params.id, req.body.biz ?? req.query.biz);
  const f = fields({ ...cur, ...req.body });
  const active = req.body.active === undefined ? cur.active : (req.body.active ? 1 : 0);
  run('UPDATE customers SET name = ?, phone = ?, document = ?, email = ?, address = ?, notes = ?, active = ? WHERE id = ?',
    f.name, f.phone, f.document, f.email, f.address, f.notes, active, cur.id);
  audit(req.user, 'alterou', 'cliente', cur.id, `${customerCode(cur.code)} · ${f.name}`);
  res.json({ ok: true });
}));

r.delete('/:id', requirePerm('customers.edit'), wrap((req, res) => {
  const cur = findCustomer(req.params.id, req.query.biz);
  if (one('SELECT id FROM sales WHERE customer_id = ? LIMIT 1', cur.id)) {
    throw new HttpError(409, 'Este cliente tem vendas registradas e não pode ser excluído. Você pode desativá-lo.');
  }
  if (one('SELECT id FROM repair_orders WHERE customer_id = ? LIMIT 1', cur.id)) {
    throw new HttpError(409, 'Este cliente tem ordens de serviço registradas e não pode ser excluído. Você pode desativá-lo.');
  }
  run('DELETE FROM customers WHERE id = ?', cur.id);
  audit(req.user, 'excluiu', 'cliente', cur.id, `${customerCode(cur.code)} · ${cur.name}`);
  res.json({ ok: true });
}));

export default r;
