import { Router } from 'express';
import { all, one, run, tx } from '../db.js';
import { audit, requirePerm } from '../auth.js';
import { moveStock, variantLabel } from '../inventory.js';
import { HttpError, int, normDate, nowLocal, num, range, round2, round4, str, wrap } from '../util.js';

const r = Router();

/**
 * Rateia frete e despesas entre os itens proporcionalmente ao valor de cada um.
 * O custo efetivo por garrafa = preço unitário + parcela do frete/despesas.
 */
export function computePurchase(items, freight, other) {
  const itemsTotal = round2(items.reduce((s, i) => s + i.qty * i.unit_price, 0));
  const extra = round2(freight + other);
  const totalUnits = items.reduce((s, i) => s + i.qty, 0);
  let allocated = 0;
  const out = items.map((i, idx) => {
    const value = i.qty * i.unit_price;
    let alloc;
    if (idx === items.length - 1) alloc = round2(extra - allocated);
    else alloc = round2(itemsTotal > 0 ? extra * (value / itemsTotal) : extra * (i.qty / totalUnits));
    allocated = round2(allocated + alloc);
    return { ...i, total: round2(value), extra_alloc: alloc, unit_cost: round4((value + alloc) / i.qty) };
  });
  return { items: out, itemsTotal, total: round2(itemsTotal + extra), totalUnits, avgPerBottle: totalUnits ? round4((itemsTotal + extra) / totalUnits) : 0 };
}

r.get('/', requirePerm('purchases.view'), wrap((req, res) => {
  const { from, to } = range(req.query);
  const where = ['p.purchase_date BETWEEN ? AND ?'];
  const p = [from, to];
  if (req.query.supplier_id) { where.push('p.supplier_id = ?'); p.push(Number(req.query.supplier_id)); }
  if (req.query.status) { where.push('p.status = ?'); p.push(req.query.status); }
  if (req.query.q) {
    where.push(`(IFNULL(s.name,'') LIKE ? OR IFNULL(p.notes,'') LIKE ? OR EXISTS (
      SELECT 1 FROM purchase_items i JOIN variants v ON v.id = i.variant_id JOIN products pr ON pr.id = v.product_id
      JOIN brands b ON b.id = pr.brand_id WHERE i.purchase_id = p.id AND (b.name || ' ' || pr.name) LIKE ?))`);
    const q = `%${req.query.q.trim()}%`;
    p.push(q, q, q);
  }
  res.json(all(`SELECT p.*, s.name AS supplier, u.name AS user_name,
      (SELECT SUM(qty) FROM purchase_items i WHERE i.purchase_id = p.id) AS units,
      (SELECT GROUP_CONCAT(b.name || ' ' || pr.name || ' ' || sz.label || ' ×' || i.qty, '; ')
         FROM purchase_items i JOIN variants v ON v.id = i.variant_id JOIN products pr ON pr.id = v.product_id
         JOIN brands b ON b.id = pr.brand_id JOIN sizes sz ON sz.id = v.size_id WHERE i.purchase_id = p.id) AS items_desc
    FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN users u ON u.id = p.user_id
    WHERE ${where.join(' AND ')} ORDER BY p.purchase_date DESC, p.id DESC LIMIT 1000`, ...p));
}));

r.get('/:id', requirePerm('purchases.view'), wrap((req, res) => {
  const p = one(`SELECT p.*, s.name AS supplier, u.name AS user_name, cu.name AS canceled_by_name
    FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN users u ON u.id = p.user_id
    LEFT JOIN users cu ON cu.id = p.canceled_by WHERE p.id = ?`, req.params.id);
  if (!p) throw new HttpError(404, 'Compra não encontrada.');
  p.items = all(`SELECT i.*, b.name || ' ' || pr.name || ' ' || sz.label AS full_name
    FROM purchase_items i JOIN variants v ON v.id = i.variant_id JOIN products pr ON pr.id = v.product_id
    JOIN brands b ON b.id = pr.brand_id JOIN sizes sz ON sz.id = v.size_id WHERE i.purchase_id = ?`, p.id);
  res.json(p);
}));

r.post('/', requirePerm('purchases.create'), wrap((req, res) => {
  const b = req.body;
  if (!Array.isArray(b.items) || !b.items.length) throw new HttpError(400, 'Adicione pelo menos um item à compra.');
  const items = b.items.map((i, n) => {
    const variant_id = Number(i.variant_id);
    const v = one('SELECT v.id, v.active FROM variants v WHERE v.id = ?', variant_id);
    if (!v) throw new HttpError(400, `Item ${n + 1}: selecione o produto e o volume.`);
    return {
      variant_id,
      qty: int(i.qty, `Item ${n + 1} — quantidade`, { min: 1 }),
      unit_price: round2(num(i.unit_price, `Item ${n + 1} — preço unitário`)),
    };
  });
  const freight = round2(b.freight ? num(b.freight, 'Frete') : 0);
  const other = round2(b.other_costs ? num(b.other_costs, 'Despesas adicionais') : 0);
  const supplierId = b.supplier_id ? Number(b.supplier_id) : null;
  if (supplierId && !one('SELECT id FROM suppliers WHERE id = ?', supplierId)) throw new HttpError(400, 'Fornecedor inválido.');
  const date = normDate(b.purchase_date);
  const notes = str(b.notes, 'Observações', { max: 1000 });
  const calc = computePurchase(items, freight, other);

  const id = tx(() => {
    const pid = Number(run(`INSERT INTO purchases (supplier_id, purchase_date, items_total, freight, other_costs, total, notes, user_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, supplierId, date, calc.itemsTotal, freight, other, calc.total, notes, req.user.id, nowLocal()).lastInsertRowid);
    for (const i of calc.items) {
      run(`INSERT INTO purchase_items (purchase_id, variant_id, qty, unit_price, extra_alloc, unit_cost, total)
           VALUES (?, ?, ?, ?, ?, ?, ?)`, pid, i.variant_id, i.qty, i.unit_price, i.extra_alloc, i.unit_cost, i.total);
      moveStock({ variantId: i.variant_id, type: 'compra', qty: i.qty, unitCost: i.unit_cost, refType: 'compra', refId: pid,
        date: `${date} ${nowLocal().slice(11)}`, userId: req.user.id });
    }
    audit(req.user, 'registrou', 'entrada de estoque', pid, `${calc.totalUnits} garrafa(s), total R$ ${calc.total.toFixed(2)}`);
    return pid;
  });
  res.json({ id, ...calc });
}));

r.post('/:id/cancel', requirePerm('purchases.cancel'), wrap((req, res) => {
  const reason = str(req.body.reason, 'Motivo do cancelamento', { required: true, max: 300 });
  tx(() => {
    const p = one('SELECT * FROM purchases WHERE id = ?', req.params.id);
    if (!p) throw new HttpError(404, 'Compra não encontrada.');
    if (p.status === 'cancelada') throw new HttpError(409, 'Esta compra já foi cancelada.');
    for (const i of all('SELECT * FROM purchase_items WHERE purchase_id = ?', p.id)) {
      const v = one('SELECT qty FROM variants WHERE id = ?', i.variant_id);
      if (v.qty < i.qty) {
        throw new HttpError(409, `Não é possível cancelar: ${variantLabel(i.variant_id)} tem ${v.qty} em estoque e a compra adicionou ${i.qty}. Parte dessas garrafas já saiu.`);
      }
      moveStock({ variantId: i.variant_id, type: 'estorno_compra', qty: -i.qty, unitCost: i.unit_cost, refType: 'compra', refId: p.id,
        reason, userId: req.user.id });
    }
    run(`UPDATE purchases SET status = 'cancelada', canceled_at = ?, canceled_by = ?, cancel_reason = ? WHERE id = ?`, nowLocal(), req.user.id, reason, p.id);
    audit(req.user, 'cancelou', 'entrada de estoque', p.id, reason);
  });
  res.json({ ok: true });
}));

export default r;
