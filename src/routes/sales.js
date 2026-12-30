import { Router } from 'express';
import { all, getSetting, getSettingJSON, one, run, tx } from '../db.js';
import { audit, can, checkAdminCredentials, requirePerm } from '../auth.js';
import { moveStock, variantLabel } from '../inventory.js';
import { createCustomer } from './customers.js';
import { HttpError, int, normDateTime, nowLocal, num, range, round2, round4, str, wrap } from '../util.js';

const r = Router();

function hideCosts(row, user) {
  if (can(user, 'costs.view')) return row;
  const { cogs, gross_profit, unit_cost, profit, cost_manual, ...rest } = row;
  return rest;
}

r.get('/', requirePerm('sales.view'), wrap((req, res) => {
  const { from, to } = range(req.query);
  const where = ['date(s.sale_date) BETWEEN ? AND ?'];
  const p = [from, to];
  if (req.query.payment_method) { where.push('s.payment_method = ?'); p.push(req.query.payment_method); }
  if (req.query.status) { where.push('s.status = ?'); p.push(req.query.status); }
  if (req.query.q) {
    where.push(`(IFNULL(s.customer,'') LIKE ? OR c.code = ? OR EXISTS (
      SELECT 1 FROM sale_items i JOIN variants v ON v.id = i.variant_id JOIN products pr ON pr.id = v.product_id
      JOIN brands b ON b.id = pr.brand_id WHERE i.sale_id = s.id AND (b.name || ' ' || pr.name) LIKE ?))`);
    const q = `%${req.query.q.trim()}%`;
    p.push(q, /^\d+$/.test(req.query.q.trim()) ? Number(req.query.q.trim()) : -1, q);
  }
  const rows = all(`SELECT s.*, u.name AS user_name, c.code AS customer_code,
      (SELECT SUM(qty) FROM sale_items i WHERE i.sale_id = s.id) AS units,
      (SELECT GROUP_CONCAT(b.name || ' ' || pr.name || ' ' || sz.label || ' ×' || i.qty, '; ')
         FROM sale_items i JOIN variants v ON v.id = i.variant_id JOIN products pr ON pr.id = v.product_id
         JOIN brands b ON b.id = pr.brand_id JOIN sizes sz ON sz.id = v.size_id WHERE i.sale_id = s.id) AS items_desc
    FROM sales s LEFT JOIN users u ON u.id = s.user_id LEFT JOIN customers c ON c.id = s.customer_id
    WHERE ${where.join(' AND ')} ORDER BY s.sale_date DESC, s.id DESC LIMIT 1000`, ...p);
  res.json(rows.map(x => hideCosts(x, req.user)));
}));

// Vendas agendadas ainda não entregues (qualquer data), da mais próxima para a mais distante
r.get('/scheduled', requirePerm('sales.view'), wrap((req, res) => {
  const rows = all(`SELECT s.*, u.name AS user_name, c.code AS customer_code, c.phone AS customer_phone,
      (SELECT SUM(qty) FROM sale_items i WHERE i.sale_id = s.id) AS units,
      (SELECT GROUP_CONCAT(b.name || ' ' || pr.name || ' ' || sz.label || ' ×' || i.qty, '; ')
         FROM sale_items i JOIN variants v ON v.id = i.variant_id JOIN products pr ON pr.id = v.product_id
         JOIN brands b ON b.id = pr.brand_id JOIN sizes sz ON sz.id = v.size_id WHERE i.sale_id = s.id) AS items_desc
    FROM sales s LEFT JOIN users u ON u.id = s.user_id LEFT JOIN customers c ON c.id = s.customer_id
    WHERE s.status = 'ativa' AND s.schedule_status = 'agendada' ORDER BY s.sale_date, s.id`);
  res.json(rows.map(x => hideCosts(x, req.user)));
}));

r.get('/:id', requirePerm('sales.view'), wrap((req, res) => {
  const s = one(`SELECT s.*, u.name AS user_name, cu.name AS canceled_by_name, au.name AS authorized_by_name,
      c.code AS customer_code, c.phone AS customer_phone, c.document AS customer_document
    FROM sales s LEFT JOIN users u ON u.id = s.user_id LEFT JOIN users cu ON cu.id = s.canceled_by
    LEFT JOIN users au ON au.id = s.negative_authorized_by LEFT JOIN customers c ON c.id = s.customer_id WHERE s.id = ?`, req.params.id);
  if (!s) throw new HttpError(404, 'Venda não encontrada.');
  s.items = all(`SELECT i.*, b.name || ' ' || pr.name || ' ' || sz.label AS full_name
    FROM sale_items i JOIN variants v ON v.id = i.variant_id JOIN products pr ON pr.id = v.product_id
    JOIN brands b ON b.id = pr.brand_id JOIN sizes sz ON sz.id = v.size_id WHERE i.sale_id = ?`, s.id).map(i => hideCosts(i, req.user));
  res.json(hideCosts(s, req.user));
}));

r.post('/', requirePerm('sales.create'), wrap((req, res) => {
  const b = req.body;
  if (!Array.isArray(b.items) || !b.items.length) throw new HttpError(400, 'Adicione pelo menos um produto à venda.');
  const methods = getSettingJSON('payment_methods');
  const payment = str(b.payment_method, 'Forma de pagamento', { required: true, max: 40 });
  if (!methods.includes(payment)) throw new HttpError(400, 'Forma de pagamento inválida.');
  // Cartão: parcelas (crédito) e taxa da maquininha, repassada ou não ao cliente
  const pm = payment.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const credit = pm.includes('credito');
  const debit = !credit && pm.includes('debito');
  const installments = credit ? int(b.installments ?? 1, 'Parcelas', { min: 1 }) : null;
  if (installments && installments > 12) throw new HttpError(400, 'Máximo de 12 parcelas.');
  const feePct = credit ? (Number(getSettingJSON('card_fees')?.[installments - 1]) || 0) : debit ? (Number(getSetting('debit_fee')) || 0) : 0;
  const passFee = feePct > 0 && b.pass_fee === true;

  // Custo informado na venda: opcional, só para quem pode ver custos. Sem ele, vale o custo médio do estoque.
  const canCost = can(req.user, 'costs.view');
  const items = b.items.map((i, n) => {
    const variant_id = Number(i.variant_id);
    if (!one('SELECT id FROM variants WHERE id = ?', variant_id)) throw new HttpError(400, `Item ${n + 1}: produto inválido.`);
    return {
      variant_id,
      qty: int(i.qty, `Item ${n + 1} — quantidade`, { min: 1 }),
      unit_price: round2(num(i.unit_price, `Item ${n + 1} — preço de venda`)),
      unit_cost: canCost && i.unit_cost !== undefined && i.unit_cost !== null && i.unit_cost !== ''
        ? round4(num(i.unit_cost, `Item ${n + 1} — custo unitário`)) : null,
    };
  });
  const subtotal = round2(items.reduce((s, i) => s + i.qty * i.unit_price, 0));
  const discount = round2(b.discount ? num(b.discount, 'Desconto') : 0);
  if (discount > subtotal) throw new HttpError(400, 'O desconto não pode ser maior que o valor da venda.');
  const total = round2(subtotal - discount);
  const date = normDateTime(b.sale_date);
  // Venda agendada: entrega/retirada na data informada; o cliente pode já ter pago ou pagar na entrega.
  const scheduled = b.scheduled === true;
  const paidNow = scheduled ? b.paid === true : true;
  const customerName = str(b.customer, 'Cliente', { max: 100 });
  const customerId = b.customer_id ? Number(b.customer_id) : null;
  if (customerId) {
    const c = one("SELECT active FROM customers WHERE id = ? AND biz = 'adega'", customerId);
    if (!c) throw new HttpError(400, 'Cliente não encontrado.');
    if (!c.active) throw new HttpError(400, 'Este cliente está desativado. Reative-o em Clientes para vender para ele.');
  }

  // Verifica estoque antes de gravar (somando itens repetidos do mesmo produto)
  const need = new Map();
  for (const i of items) need.set(i.variant_id, (need.get(i.variant_id) || 0) + i.qty);
  const shortages = [];
  for (const [vid, q] of need) {
    const v = one('SELECT qty FROM variants WHERE id = ?', vid);
    if (v.qty < q) shortages.push({ variant_id: vid, name: variantLabel(vid), available: v.qty, requested: q });
  }

  // Modo padrão: o que faltar no estoque entra automaticamente, e o estoque nunca fica negativo.
  const autoEntry = getSetting('negative_stock_mode') !== 'autorizar';
  let authorizedBy = null;
  if (shortages.length && !autoEntry) {
    const auth = b.authorization || {};
    if (req.user.role === 'admin' && auth.self === true) authorizedBy = { id: req.user.id, name: req.user.name };
    else if (auth.username) authorizedBy = checkAdminCredentials(auth.username, auth.password);
    if (!authorizedBy) {
      const msg = auth.username ? 'Credenciais de administrador inválidas.' : 'Estoque insuficiente. A venda exige autorização de um administrador.';
      throw new HttpError(409, msg, { code: 'ESTOQUE_INSUFICIENTE', shortages });
    }
  }

  const result = tx(() => {
    // Cliente: o escolhido na lista, um já cadastrado com o mesmo nome, ou um novo cadastro com o próximo código.
    let customer = null;
    if (customerId) customer = one("SELECT id, code, name FROM customers WHERE id = ? AND biz = 'adega'", customerId);
    else if (customerName) {
      customer = one("SELECT id, code, name FROM customers WHERE biz = 'adega' AND active = 1 AND name = ? COLLATE NOCASE ORDER BY code LIMIT 1", customerName)
        ?? createCustomer({ name: customerName }, req.user, 'adega');
    }
    const seq = customer ? one('SELECT IFNULL(MAX(customer_seq), 0) + 1 AS n FROM sales WHERE customer_id = ?', customer.id).n : null;
    // Repassada: o cliente paga o total + a taxa (a loja recebe o total). Senão: a loja paga a taxa (vira despesa).
    const charged = passFee ? round2(total / (1 - feePct / 100)) : total;
    const cardFee = feePct > 0 ? round2(charged * feePct / 100) : 0;
    const sid = Number(run(`INSERT INTO sales (sale_date, customer, customer_id, customer_seq, payment_method, subtotal, discount, total, cogs, gross_profit, notes,
        negative_authorized_by, user_id, created_at, installments, card_fee, fee_passed, amount_charged, schedule_status, paid) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      date, customer?.name ?? null, customer?.id ?? null, seq, payment, subtotal, discount, total, str(b.notes, 'Observações', { max: 500 }),
      authorizedBy?.id ?? null, req.user.id, nowLocal(), installments, cardFee, passFee ? 1 : 0, charged, scheduled ? 'agendada' : null, paidNow ? 1 : 0).lastInsertRowid);
    if (cardFee > 0 && !passFee) {
      run(`INSERT INTO expenses (expense_date, category, description, amount, user_id, created_at, sale_id) VALUES (?, 'Taxas de cartão', ?, ?, ?, ?, ?)`,
        date.slice(0, 10), `Venda nº ${sid} · ${payment}${installments ? ` ${installments}x` : ''} (${String(feePct).replace('.', ',')}%)`, cardFee, req.user.id, nowLocal(), sid);
    }

    let cogs = 0;
    let allocated = 0;
    const entries = [];
    items.forEach((i, idx) => {
      if (autoEntry) {
        const v = one('SELECT qty, avg_cost FROM variants WHERE id = ?', i.variant_id);
        const missing = i.qty - v.qty;
        if (missing > 0) {
          const cost = i.unit_cost ?? v.avg_cost ?? 0;
          moveStock({ variantId: i.variant_id, type: 'entrada_venda', qty: missing, unitCost: cost, refType: 'venda', refId: sid, date,
            reason: 'Vendido sem estoque registrado: entrada automática da quantidade que faltava', userId: req.user.id });
          entries.push({ variant_id: i.variant_id, name: variantLabel(i.variant_id), qty: missing });
        }
      }
      const gross = round2(i.qty * i.unit_price);
      // Desconto da venda rateado proporcionalmente entre os itens
      const disc = idx === items.length - 1 ? round2(discount - allocated) : round2(subtotal > 0 ? discount * (gross / subtotal) : 0);
      allocated = round2(allocated + disc);
      const mv = moveStock({ variantId: i.variant_id, type: 'venda', qty: -i.qty, refType: 'venda', refId: sid, date,
        userId: req.user.id, allowNegative: !!authorizedBy });
      // O estoque sai sempre pelo custo médio; o custo informado vale só para o lucro desta venda.
      const unitCost = i.unit_cost ?? mv.unitCost;
      const itemCogs = round2(unitCost * i.qty);
      const net = round2(gross - disc);
      cogs = round2(cogs + itemCogs);
      run(`INSERT INTO sale_items (sale_id, variant_id, qty, unit_price, discount, total, unit_cost, cogs, profit, cost_manual)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, sid, i.variant_id, i.qty, i.unit_price, disc, net, round4(unitCost), itemCogs, round2(net - itemCogs),
        i.unit_cost === null ? 0 : 1);
    });
    const profit = round2(total - cogs);
    run('UPDATE sales SET cogs = ?, gross_profit = ? WHERE id = ?', cogs, profit, sid);
    const manual = items.filter(i => i.unit_cost !== null).length;
    audit(req.user, 'registrou', 'venda', sid, `${scheduled ? `Agendada para ${date} (${paidNow ? 'já paga' : 'paga na entrega'}) · ` : ''}Total R$ ${total.toFixed(2)}${manual ? ` · custo informado em ${manual} item(ns)` : ''}${entries.length ? ` · entrada automática: ${entries.map(e => `${e.name} +${e.qty}`).join('; ')}` : ''}${authorizedBy ? ` · estoque negativo autorizado por ${authorizedBy.name}` : ''}`);
    if (authorizedBy && authorizedBy.id !== req.user.id) {
      audit(authorizedBy, 'autorizou estoque negativo', 'venda', sid, shortages.map(s => `${s.name}: ${s.available} → ${s.available - s.requested}`).join('; '));
    }
    return { id: sid, cogs, profit, entries, charged, cardFee, customer: customer ? { id: customer.id, code: customer.code, name: customer.name, seq } : null };
  });

  const stockAfter = [...need.keys()].map(vid => ({ variant_id: vid, name: variantLabel(vid), qty: one('SELECT qty FROM variants WHERE id = ?', vid).qty }));
  res.json(hideCosts({ id: result.id, subtotal, discount, total, cogs: result.cogs, gross_profit: result.profit,
    margin: total > 0 ? round2((result.profit / total) * 100) : 0, stockAfter,
    installments, card_fee: result.cardFee, fee_pct: feePct, schedule_status: scheduled ? 'agendada' : null, paid: paidNow ? 1 : 0, fee_passed: passFee, amount_charged: result.charged, autoEntries: result.entries, customer: result.customer }, req.user));
}));

// ---------- Vendas agendadas ----------
function scheduledSale(id) {
  const s = one('SELECT * FROM sales WHERE id = ?', id);
  if (!s) throw new HttpError(404, 'Venda não encontrada.');
  if (s.status === 'cancelada') throw new HttpError(409, 'Esta venda foi cancelada.');
  if (s.schedule_status !== 'agendada') throw new HttpError(409, 'Esta venda não está agendada.');
  return s;
}
/** Muda a data da venda junto com a saída do estoque e a taxa do cartão ligadas a ela (valores não mudam). */
function moveSaleDate(id, date) {
  run('UPDATE sales SET sale_date = ? WHERE id = ?', date, id);
  run("UPDATE stock_movements SET movement_date = ? WHERE ref_type = 'venda' AND ref_id = ?", date, id);
  run('UPDATE expenses SET expense_date = ? WHERE sale_id = ?', date.slice(0, 10), id);
}

r.post('/:id/reschedule', requirePerm('sales.create'), wrap((req, res) => {
  const date = normDateTime(req.body.sale_date, null);
  if (!date) throw new HttpError(400, 'Informe a nova data.');
  tx(() => {
    const s = scheduledSale(req.params.id);
    moveSaleDate(s.id, date);
    audit(req.user, 'remarcou', 'venda', s.id, `${s.sale_date} → ${date}`);
  });
  res.json({ ok: true, sale_date: date });
}));

r.post('/:id/paid', requirePerm('sales.create'), wrap((req, res) => {
  const paid = req.body.paid === true;
  tx(() => {
    const s = scheduledSale(req.params.id);
    run('UPDATE sales SET paid = ? WHERE id = ?', paid ? 1 : 0, s.id);
    audit(req.user, paid ? 'marcou como paga' : 'marcou como a pagar', 'venda', s.id, 'Venda agendada');
  });
  res.json({ ok: true, paid });
}));

// Entrega: a venda sai das agendadas e passa a ter o recibo normal (pago).
// Com move_date, a venda passa a valer na data da entrega (relatórios e estoque acompanham).
r.post('/:id/deliver', requirePerm('sales.create'), wrap((req, res) => {
  const when = nowLocal();
  let saleDate;
  tx(() => {
    const s = scheduledSale(req.params.id);
    saleDate = s.sale_date;
    if (req.body.move_date === true && s.sale_date.slice(0, 10) !== when.slice(0, 10)) { moveSaleDate(s.id, when); saleDate = when; }
    run("UPDATE sales SET schedule_status = 'entregue', delivered_at = ?, paid = 1 WHERE id = ?", when, s.id);
    audit(req.user, 'entregou', 'venda', s.id, `Venda agendada entregue${s.paid ? '' : ' · pagamento recebido na entrega'}${saleDate !== s.sale_date ? ` · data da venda: ${s.sale_date} → ${saleDate}` : ''}`);
  });
  res.json({ ok: true, delivered_at: when, sale_date: saleDate });
}));

r.post('/:id/cancel', requirePerm('sales.cancel'), wrap((req, res) => {
  const reason = str(req.body.reason, 'Motivo do cancelamento', { required: true, max: 300 });
  tx(() => {
    const s = one('SELECT * FROM sales WHERE id = ?', req.params.id);
    if (!s) throw new HttpError(404, 'Venda não encontrada.');
    if (s.status === 'cancelada') throw new HttpError(409, 'Esta venda já foi cancelada.');
    // Devolve as garrafas ao estoque pelo mesmo custo com que saíram
    for (const i of all('SELECT * FROM sale_items WHERE sale_id = ?', s.id)) {
      // Custo com que as garrafas saíram do estoque (pode diferir do custo informado na venda)
      const out = one(`SELECT unit_cost FROM stock_movements WHERE ref_type = 'venda' AND ref_id = ? AND variant_id = ? AND type = 'venda'
        ORDER BY id LIMIT 1`, s.id, i.variant_id);
      moveStock({ variantId: i.variant_id, type: 'estorno_venda', qty: i.qty, unitCost: out ? out.unit_cost : i.unit_cost, refType: 'venda', refId: s.id,
        reason, userId: req.user.id });
    }
    // Desfaz as entradas automáticas feitas por esta venda, pelo mesmo custo com que entraram
    for (const m of all(`SELECT * FROM stock_movements WHERE ref_type = 'venda' AND ref_id = ? AND type = 'entrada_venda'`, s.id)) {
      moveStock({ variantId: m.variant_id, type: 'estorno_entrada_venda', qty: -m.qty, unitCost: m.unit_cost, refType: 'venda', refId: s.id,
        reason, userId: req.user.id, allowNegative: true });
    }
    run(`UPDATE sales SET status = 'cancelada', canceled_at = ?, canceled_by = ?, cancel_reason = ? WHERE id = ?`, nowLocal(), req.user.id, reason, s.id);
    // A taxa do cartão lançada automaticamente sai junto (no estorno a maquininha devolve a taxa)
    const feeExp = run('DELETE FROM expenses WHERE sale_id = ?', s.id).changes;
    audit(req.user, 'cancelou', 'venda', s.id, `${reason}${feeExp ? ' · taxa do cartão retirada das despesas' : ''}`);
  });
  res.json({ ok: true });
}));

export default r;
