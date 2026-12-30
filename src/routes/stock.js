import { Router } from 'express';
import { all, one, tx } from '../db.js';
import { audit, can, requirePerm } from '../auth.js';
import { MOVEMENT_TYPES, moveStock, regularizeNegativeStock, variantLabel } from '../inventory.js';
import { HttpError, int, normDateTime, num, range, round2, round4, str, todayLocal, wrap } from '../util.js';

const r = Router();

r.get('/movement-types', requirePerm('stock.view'), (_req, res) => res.json(MOVEMENT_TYPES));

// ---------- Lista de reposição ----------
// Para cada produto que a loja trabalha: quanto vendeu no período, quantos dias o estoque dura e quanto pedir
// para cobrir as vendas dos próximos dias + o estoque mínimo. O fornecedor sugerido é o da última compra.
r.get('/restock', requirePerm('stock.view'), wrap((req, res) => {
  const clamp = (v, def, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : def; };
  const days = clamp(req.query.days, 30, 7, 120);
  const lookback = clamp(req.query.lookback, 60, 14, 365);
  const today = todayLocal();
  const since = todayLocal(new Date(Date.now() - (lookback - 1) * 864e5));
  const lastBuy = col => `(SELECT ${col} FROM purchase_items pi JOIN purchases pu ON pu.id = pi.purchase_id
      WHERE pi.variant_id = v.id AND pu.status = 'ativa' ORDER BY pu.purchase_date DESC, pu.id DESC LIMIT 1)`;
  const rows = all(`SELECT v.id, p.id AS product_id, v.qty, v.min_stock, v.avg_cost, v.sale_price, b.name AS brand, p.name AS product, s.label AS size,
      c.name AS category, b.name || ' ' || p.name || ' ' || s.label AS full_name,
      (SELECT version FROM product_photos ph WHERE ph.product_id = p.id) AS photo_v,
      IFNULL((SELECT SUM(i.qty) FROM sale_items i JOIN sales sa ON sa.id = i.sale_id
        WHERE i.variant_id = v.id AND sa.status = 'ativa' AND date(sa.sale_date) BETWEEN ? AND ?), 0) AS sold,
      ${lastBuy('pu.supplier_id')} AS supplier_id, ${lastBuy('pi.unit_cost')} AS last_cost, ${lastBuy('pu.purchase_date')} AS last_purchase
    FROM variants v JOIN products p ON p.id = v.product_id JOIN brands b ON b.id = p.brand_id
    JOIN sizes s ON s.id = v.size_id JOIN categories c ON c.id = p.category_id
    WHERE v.active = 1 AND p.active = 1 AND (v.qty <> 0 OR EXISTS (SELECT 1 FROM stock_movements m WHERE m.variant_id = v.id))
    ORDER BY c.sort, b.name, p.name, s.ml`, since, today);
  const showCost = can(req.user, 'costs.view');
  const items = [];
  for (const r0 of rows) {
    const have = Math.max(0, r0.qty);
    const daily = r0.sold / lookback;
    const target = Math.ceil(daily * days) + r0.min_stock;
    const suggest = Math.max(0, target - have);
    if (!suggest) continue;
    const it = {
      id: r0.id, product_id: r0.product_id, photo_v: r0.photo_v, full_name: r0.full_name, brand: r0.brand, product: r0.product, size: r0.size,
      category: r0.category, qty: r0.qty, min_stock: r0.min_stock, sold: r0.sold,
      days_left: daily > 0 ? Math.floor(have / daily) : null,
      reason: r0.qty <= 0 ? 'zerado' : r0.qty <= r0.min_stock ? 'abaixo do mínimo' : 'vai acabar',
      suggest, supplier_id: r0.supplier_id ?? null, last_purchase: r0.last_purchase ?? null,
    };
    if (showCost) it.unit_cost = round2(r0.last_cost ?? r0.avg_cost ?? 0);
    items.push(it);
  }
  const ids = [...new Set(items.map(i => i.supplier_id).filter(Boolean))];
  const suppliers = ids.length ? all(`SELECT id, name, phone FROM suppliers WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids) : [];
  res.json({ days, lookback, since, items, suppliers });
}));

r.get('/movements', requirePerm('stock.view'), wrap((req, res) => {
  const { from, to } = range(req.query);
  const where = ['date(m.movement_date) BETWEEN ? AND ?'];
  const p = [from, to];
  if (req.query.variant_id) { where.push('m.variant_id = ?'); p.push(Number(req.query.variant_id)); }
  if (req.query.type) { where.push('m.type = ?'); p.push(req.query.type); }
  if (req.query.q) {
    for (const term of String(req.query.q).trim().split(/\s+/)) {
      where.push(`(b.name || ' ' || pr.name || ' ' || sz.label || ' ' || IFNULL(m.reason,'') || ' ' || IFNULL(u.name,'')) LIKE ?`);
      p.push(`%${term}%`);
    }
  }
  const limit = Math.min(Number(req.query.limit) || 500, 5000);
  const rows = all(`SELECT m.*, b.name || ' ' || pr.name || ' ' || sz.label AS full_name, u.name AS user_name
    FROM stock_movements m JOIN variants v ON v.id = m.variant_id JOIN products pr ON pr.id = v.product_id
    JOIN brands b ON b.id = pr.brand_id JOIN sizes sz ON sz.id = v.size_id LEFT JOIN users u ON u.id = m.user_id
    WHERE ${where.join(' AND ')} ORDER BY m.id DESC LIMIT ?`, ...p, limit);
  const showCost = can(req.user, 'costs.view');
  res.json(rows.map(m => {
    const out = { ...m, type_label: MOVEMENT_TYPES[m.type] };
    if (!showCost) { delete out.unit_cost; delete out.total_cost; delete out.avg_before; delete out.avg_after; }
    return out;
  }));
}));

// Ajuste manual: entrada, saída ou perda/avaria
r.post('/adjust', requirePerm('stock.adjust'), wrap((req, res) => {
  const b = req.body;
  const type = b.type;
  if (!['ajuste_entrada', 'ajuste_saida', 'perda'].includes(type)) throw new HttpError(400, 'Tipo de ajuste inválido.');
  const variantId = Number(b.variant_id);
  const v = one('SELECT * FROM variants WHERE id = ?', variantId);
  if (!v) throw new HttpError(400, 'Selecione o produto e o volume.');
  const qty = int(b.qty, 'Quantidade', { min: 1 });
  const reason = str(b.reason, 'Motivo', { required: true, max: 300 });
  const date = normDateTime(b.date);
  let unitCost;
  if (type === 'ajuste_entrada') {
    unitCost = b.unit_cost === '' || b.unit_cost == null ? null : round4(num(b.unit_cost, 'Custo unitário'));
    if (unitCost == null && v.avg_cost <= 0) throw new HttpError(400, 'Este item ainda não tem custo médio. Informe o custo unitário das garrafas que estão entrando.');
  }
  const out = tx(() => {
    const mv = moveStock({ variantId, type, qty: type === 'ajuste_entrada' ? qty : -qty, unitCost, refType: 'ajuste', reason, date, userId: req.user.id });
    audit(req.user, MOVEMENT_TYPES[type].toLowerCase(), 'estoque', variantId, `${variantLabel(variantId)}: ${type === 'ajuste_entrada' ? '+' : '-'}${qty} · ${reason}`);
    return mv;
  });
  res.json({ ok: true, qty: out.qtyAfter });
}));

/**
 * Zera o estoque negativo deixado por vendas feitas sem estoque registrado.
 * O que falta é atribuído às vendas ativas que tiraram essas garrafas, da mais recente para a mais antiga,
 * com o custo usado em cada venda; assim, cancelar uma delas desfaz também a sua entrada.
 */
r.post('/regularize', requirePerm('stock.adjust'), wrap((req, res) => {
  res.json({ items: regularizeNegativeStock(req.user) });
}));

export default r;
