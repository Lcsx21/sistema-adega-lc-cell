import { all, one, run, tx } from './db.js';
import { audit } from './auth.js';
import { HttpError, nowLocal, round2, round4 } from './util.js';

export const MOVEMENT_TYPES = {
  compra: 'Entrada de estoque',
  venda: 'Venda',
  ajuste_entrada: 'Ajuste (entrada)',
  ajuste_saida: 'Ajuste (saída)',
  perda: 'Perda / avaria',
  estorno_venda: 'Cancelamento de venda',
  estorno_compra: 'Cancelamento de entrada',
  entrada_venda: 'Entrada automática (venda sem estoque)',
  estorno_entrada_venda: 'Cancelamento de entrada automática',
};

export function variantLabel(variantId) {
  const v = one(`SELECT b.name AS brand, p.name AS product, s.label AS size FROM variants v
                 JOIN products p ON p.id = v.product_id JOIN brands b ON b.id = p.brand_id
                 JOIN sizes s ON s.id = v.size_id WHERE v.id = ?`, variantId);
  return v ? `${v.brand} ${v.product} ${v.size}` : `#${variantId}`;
}

/**
 * Aplica uma movimentação de estoque e atualiza o custo médio ponderado.
 *
 * Entradas (qty > 0) entram com unitCost (custo efetivo; se omitido, usa o custo médio atual).
 * Saídas (qty < 0) saem pelo custo médio atual — exceto o cancelamento de compra,
 * que retira as unidades pelo mesmo custo com que entraram.
 *
 * Deve ser chamada dentro de tx(). Retorna { unitCost, qtyAfter, avgAfter }.
 */
export function moveStock({ variantId, type, qty, unitCost, refType = null, refId = null, reason = null, date, userId, allowNegative = false }) {
  if (!MOVEMENT_TYPES[type]) throw new HttpError(400, 'Tipo de movimentação inválido.');
  if (!Number.isInteger(qty) || qty === 0) throw new HttpError(400, 'Quantidade inválida.');
  const v = one('SELECT id, qty, avg_cost FROM variants WHERE id = ?', variantId);
  if (!v) throw new HttpError(404, 'Produto/volume não encontrado.');

  const before = v.qty;
  const avg = v.avg_cost;
  const after = before + qty;
  let cost;
  let newAvg;

  if (qty > 0) {
    cost = unitCost == null ? avg : unitCost;
    // Com saldo zerado ou negativo (venda autorizada sem estoque), o custo de reposição define o novo médio.
    newAvg = before <= 0 ? cost : (before * avg + qty * cost) / after;
  } else {
    if (after < 0 && !allowNegative) {
      throw new HttpError(409, `Estoque insuficiente para ${variantLabel(variantId)}: disponível ${before}, solicitado ${-qty}.`, { code: 'ESTOQUE_INSUFICIENTE' });
    }
    if ((type === 'estorno_compra' || type === 'estorno_entrada_venda') && unitCost != null) {
      cost = unitCost;
      const remainingValue = before * avg + qty * cost; // qty negativo
      newAvg = after > 0 ? Math.max(0, remainingValue / after) : avg;
    } else {
      cost = avg;
      newAvg = avg;
    }
  }

  cost = round4(cost);
  newAvg = round4(newAvg);
  run('UPDATE variants SET qty = ?, avg_cost = ? WHERE id = ?', after, newAvg, variantId);
  run(`INSERT INTO stock_movements (variant_id, type, qty, unit_cost, total_cost, qty_before, qty_after,
        avg_before, avg_after, ref_type, ref_id, reason, movement_date, user_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    variantId, type, qty, cost, round2(cost * qty), before, after, avg, newAvg,
    refType, refId, reason, date || nowLocal(), userId ?? null, nowLocal());
  return { unitCost: cost, qtyAfter: after, avgAfter: newAvg };
}

/**
 * Zera o estoque negativo deixado por vendas feitas sem estoque registrado.
 * O que falta é atribuído às vendas ativas que tiraram essas garrafas, da mais recente para a mais antiga,
 * com o custo usado em cada venda; assim, cancelar uma delas desfaz também a sua entrada.
 */
export function regularizeNegativeStock(user, note = '') {
  return tx(() => {
    const out = [];
    for (const v of all('SELECT id, qty, avg_cost FROM variants WHERE qty < 0')) {
      let missing = -v.qty;
      const sold = all(`SELECT s.id AS sale_id, s.sale_date, SUM(i.qty) AS qty, SUM(i.cogs) / SUM(i.qty) AS unit_cost
          FROM sale_items i JOIN sales s ON s.id = i.sale_id
          WHERE i.variant_id = ? AND s.status = 'ativa' GROUP BY s.id ORDER BY s.sale_date DESC, s.id DESC`, v.id);
      for (const sale of sold) {
        if (missing <= 0) break;
        const already = one(`SELECT IFNULL(SUM(qty), 0) AS n FROM stock_movements
            WHERE type = 'entrada_venda' AND ref_type = 'venda' AND ref_id = ? AND variant_id = ?`, sale.sale_id, v.id).n;
        const qty = Math.min(missing, sale.qty - already);
        if (qty <= 0) continue;
        moveStock({ variantId: v.id, type: 'entrada_venda', qty, unitCost: sale.unit_cost, refType: 'venda', refId: sale.sale_id,
          reason: 'Regularização: garrafas vendidas sem estoque registrado', userId: user.id });
        missing -= qty;
      }
      // Saldo negativo sem venda correspondente (ex.: ajuste antigo): entra pelo custo médio
      if (missing > 0) {
        moveStock({ variantId: v.id, type: 'entrada_venda', qty: missing, unitCost: v.avg_cost,
          reason: 'Regularização de estoque negativo', userId: user.id });
      }
      out.push({ variant_id: v.id, name: variantLabel(v.id), qty: -v.qty });
    }
    if (out.length) audit(user, 'regularizou estoque negativo', 'estoque', null, out.map(o => `${o.name} +${o.qty}`).join('; ') + note);
    return out;
  });
}
