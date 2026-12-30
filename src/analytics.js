import { all, one } from './db.js';
import { round2 } from './util.js';

/** Demonstrativo de resultado do período (vendas canceladas são ignoradas). */
export function pnl(from, to) {
  const s = one(`SELECT COUNT(*) AS sales, IFNULL(SUM(subtotal),0) AS gross_sales, IFNULL(SUM(discount),0) AS discounts,
      IFNULL(SUM(total),0) AS revenue, IFNULL(SUM(cogs),0) AS cogs, IFNULL(SUM(gross_profit),0) AS gross_profit
    FROM sales WHERE status = 'ativa' AND date(sale_date) BETWEEN ? AND ?`, from, to);
  const units = one(`SELECT IFNULL(SUM(i.qty),0) AS n FROM sale_items i JOIN sales s ON s.id = i.sale_id
    WHERE s.status = 'ativa' AND date(s.sale_date) BETWEEN ? AND ?`, from, to).n;
  const p = one(`SELECT COUNT(*) AS purchases, IFNULL(SUM(total),0) AS total, IFNULL(SUM(freight + other_costs),0) AS extras
    FROM purchases WHERE status = 'ativa' AND purchase_date BETWEEN ? AND ?`, from, to);
  const unitsBought = one(`SELECT IFNULL(SUM(i.qty),0) AS n FROM purchase_items i JOIN purchases p ON p.id = i.purchase_id
    WHERE p.status = 'ativa' AND p.purchase_date BETWEEN ? AND ?`, from, to).n;
  const expenses = one(`SELECT IFNULL(SUM(amount),0) AS n FROM expenses WHERE expense_date BETWEEN ? AND ?`, from, to).n;
  const losses = -one(`SELECT IFNULL(SUM(total_cost),0) AS n FROM stock_movements WHERE type = 'perda' AND date(movement_date) BETWEEN ? AND ?`, from, to).n;
  const adjustments = one(`SELECT IFNULL(SUM(total_cost),0) AS n FROM stock_movements WHERE type IN ('ajuste_entrada','ajuste_saida') AND date(movement_date) BETWEEN ? AND ?`, from, to).n;
  const net = s.gross_profit - expenses - losses + adjustments;
  return {
    from, to,
    sales: s.sales,
    units_sold: units,
    gross_sales: round2(s.gross_sales),
    discounts: round2(s.discounts),
    revenue: round2(s.revenue),
    cogs: round2(s.cogs),
    gross_profit: round2(s.gross_profit),
    gross_margin: s.revenue > 0 ? round2((s.gross_profit / s.revenue) * 100) : 0,
    expenses: round2(expenses),
    losses: round2(losses),
    adjustments: round2(adjustments),
    net_profit: round2(net),
    net_margin: s.revenue > 0 ? round2((net / s.revenue) * 100) : 0,
    purchases: p.purchases,
    purchased_total: round2(p.total),
    purchase_extras: round2(p.extras),
    units_bought: unitsBought,
    avg_ticket: s.sales > 0 ? round2(s.revenue / s.sales) : 0,
  };
}

const DIMENSIONS = {
  variant: { key: 'v.id', label: `b.name || ' ' || pr.name || ' ' || sz.label`, extra: 'b.name AS brand, sz.label AS size, c.name AS category' },
  product: { key: 'pr.id', label: `b.name || ' ' || pr.name`, extra: 'b.name AS brand, c.name AS category' },
  brand: { key: 'b.id', label: 'b.name', extra: 'NULL AS brand' },
  size: { key: 'sz.id', label: 'sz.label', extra: 'sz.ml AS ml' },
  category: { key: 'c.id', label: 'c.name', extra: 'NULL AS brand' },
};

/** Vendas, custo e lucro agrupados por produto, marca, tamanho, categoria ou item. */
export function profitBy(dim, from, to, { order = 'profit', limit = 1000 } = {}) {
  const d = DIMENSIONS[dim];
  if (!d) throw new Error('dimensão inválida');
  const orderBy = { profit: 'profit DESC', units: 'units DESC', revenue: 'revenue DESC', margin: 'margin DESC' }[order] || 'profit DESC';
  return all(`SELECT ${d.key} AS id, ${d.label} AS name, ${d.extra},
      SUM(i.qty) AS units, ROUND(SUM(i.total), 2) AS revenue, ROUND(SUM(i.cogs), 2) AS cogs, ROUND(SUM(i.profit), 2) AS profit,
      CASE WHEN SUM(i.total) > 0 THEN ROUND(SUM(i.profit) * 100.0 / SUM(i.total), 2) ELSE 0 END AS margin,
      COUNT(DISTINCT s.id) AS sales
    FROM sale_items i JOIN sales s ON s.id = i.sale_id
    JOIN variants v ON v.id = i.variant_id JOIN products pr ON pr.id = v.product_id
    JOIN brands b ON b.id = pr.brand_id JOIN sizes sz ON sz.id = v.size_id JOIN categories c ON c.id = pr.category_id
    WHERE s.status = 'ativa' AND date(s.sale_date) BETWEEN ? AND ?
    GROUP BY ${d.key} ORDER BY ${orderBy} LIMIT ?`, from, to, limit);
}

const BUCKET = {
  day: col => `date(${col})`,
  week: col => `date(${col}, 'weekday 0', '-6 days')`, // segunda-feira da semana
  month: col => `strftime('%Y-%m', ${col})`,
};

function bucketKeys(from, to, gran) {
  const keys = [];
  const d = new Date(`${from}T12:00:00`);
  const end = new Date(`${to}T12:00:00`);
  const iso = x => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  if (gran === 'week') {
    const dow = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - dow);
  }
  if (gran === 'month') d.setDate(1);
  while (d <= end && keys.length < 1000) {
    keys.push(gran === 'month' ? iso(d).slice(0, 7) : iso(d));
    if (gran === 'day') d.setDate(d.getDate() + 1);
    else if (gran === 'week') d.setDate(d.getDate() + 7);
    else d.setMonth(d.getMonth() + 1);
  }
  return keys;
}

/** Série temporal contínua (períodos sem movimento aparecem zerados). */
export function series(from, to, gran = 'day') {
  const b = BUCKET[gran] || BUCKET.day;
  const sales = all(`SELECT ${b('sale_date')} AS k, SUM(total) AS revenue, SUM(cogs) AS cogs, SUM(gross_profit) AS profit, COUNT(*) AS sales
    FROM sales WHERE status = 'ativa' AND date(sale_date) BETWEEN ? AND ? GROUP BY k`, from, to);
  const units = all(`SELECT ${b('s.sale_date')} AS k, SUM(i.qty) AS units FROM sale_items i JOIN sales s ON s.id = i.sale_id
    WHERE s.status = 'ativa' AND date(s.sale_date) BETWEEN ? AND ? GROUP BY k`, from, to);
  const purchases = all(`SELECT ${b('purchase_date')} AS k, SUM(total) AS purchased FROM purchases
    WHERE status = 'ativa' AND purchase_date BETWEEN ? AND ? GROUP BY k`, from, to);
  const expenses = all(`SELECT ${b('expense_date')} AS k, SUM(amount) AS expenses FROM expenses
    WHERE expense_date BETWEEN ? AND ? GROUP BY k`, from, to);
  const map = new Map(bucketKeys(from, to, gran).map(k => [k, { key: k, revenue: 0, cogs: 0, profit: 0, sales: 0, units: 0, purchased: 0, expenses: 0 }]));
  const merge = rows => rows.forEach(r => { const t = map.get(r.k); if (t) for (const [f, v] of Object.entries(r)) if (f !== 'k') t[f] = round2(v || 0); });
  merge(sales); merge(units); merge(purchases); merge(expenses);
  return [...map.values()];
}

/** Situação atual do estoque. */
export function stockSnapshot() {
  return one(`SELECT IFNULL(SUM(CASE WHEN v.qty > 0 THEN v.qty ELSE 0 END),0) AS bottles,
      ROUND(IFNULL(SUM(CASE WHEN v.qty > 0 THEN v.qty * v.avg_cost ELSE 0 END),0), 2) AS value_cost,
      ROUND(IFNULL(SUM(CASE WHEN v.qty > 0 THEN v.qty * v.sale_price ELSE 0 END),0), 2) AS value_sale,
      SUM(CASE WHEN v.qty > 0 THEN 1 ELSE 0 END) AS items_in_stock,
      SUM(CASE WHEN v.qty <= v.min_stock AND (v.qty > 0 OR EXISTS (SELECT 1 FROM stock_movements m WHERE m.variant_id = v.id)) THEN 1 ELSE 0 END) AS low_items,
      SUM(CASE WHEN v.qty < 0 THEN 1 ELSE 0 END) AS negative_items
    FROM variants v JOIN products p ON p.id = v.product_id WHERE v.active = 1 AND p.active = 1`);
}
