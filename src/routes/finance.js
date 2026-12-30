import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { BACKUP_DIR, all, getSettingJSON, one, run, tx, ACTIVE_SUPPLIER_SQL } from '../db.js';
import { audit, can, requirePerm } from '../auth.js';
import { pnl, profitBy, series, stockSnapshot } from '../analytics.js';
import { decorateVariant, VARIANT_SELECT } from './catalog.js';
import { HttpError, normDate, nowLocal, num, range, round2, str, todayLocal, wrap } from '../util.js';

const r = Router();

const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return todayLocal(d); };
const monthsAgoStart = n => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - n); return todayLocal(d); };

// ---------- Dashboard ----------
r.get('/dashboard', requirePerm('dashboard'), wrap((req, res) => {
  const today = todayLocal();
  const monthStart = today.slice(0, 8) + '01';
  const { from, to } = req.query.from ? range(req.query) : { from: daysAgo(29), to: today };
  const low = all(`${VARIANT_SELECT} WHERE v.active = 1 AND p.active = 1 AND v.qty <= v.min_stock
      AND (v.qty <> 0 OR EXISTS (SELECT 1 FROM stock_movements m WHERE m.variant_id = v.id))
    ORDER BY (v.qty - v.min_stock), b.name LIMIT 50`).map(v => decorateVariant(v, req.user));

  // Período anterior de mesma duração, para comparação (não existe para "todo o período")
  let prevPnl = null;
  if (from !== '2000-01-01') {
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1;
    const end = new Date(`${from}T12:00:00`); end.setDate(end.getDate() - 1);
    const start = new Date(end); start.setDate(start.getDate() - (days - 1));
    prevPnl = { ...pnl(todayLocal(start), todayLocal(end)) };
  }
  const prevMonthEnd = new Date(`${monthStart}T12:00:00`); prevMonthEnd.setDate(0);
  const prevMonthStart = todayLocal(prevMonthEnd).slice(0, 8) + '01';
  // Mesmo trecho do mês anterior (dia 1 até o mesmo dia), para uma comparação justa
  const sameDay = Math.min(Number(today.slice(8, 10)), prevMonthEnd.getDate());
  const prevMonthSameTo = `${todayLocal(prevMonthEnd).slice(0, 8)}${String(sameDay).padStart(2, '0')}`;

  const recentSales = all(`SELECT s.id, s.sale_date, s.customer, s.payment_method, s.total, s.gross_profit, s.status,
      (SELECT SUM(qty) FROM sale_items i WHERE i.sale_id = s.id) AS units,
      (SELECT GROUP_CONCAT(b.name || ' ' || pr.name || ' ' || sz.label || ' ×' || i.qty, '; ')
         FROM sale_items i JOIN variants v ON v.id = i.variant_id JOIN products pr ON pr.id = v.product_id
         JOIN brands b ON b.id = pr.brand_id JOIN sizes sz ON sz.id = v.size_id WHERE i.sale_id = s.id) AS items_desc
    FROM sales s ORDER BY s.sale_date DESC, s.id DESC LIMIT 6`);
  const recentPurchases = all(`SELECT p.id, p.purchase_date, p.total, p.status, s.name AS supplier,
      (SELECT SUM(qty) FROM purchase_items i WHERE i.purchase_id = p.id) AS units
    FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id ORDER BY p.purchase_date DESC, p.id DESC LIMIT 6`);

  res.json({
    today,
    period: { from, to },
    totals: pnl('2000-01-01', today),
    month: pnl(monthStart, today),
    prevMonth: pnl(prevMonthStart, prevMonthSameTo),
    periodPnl: pnl(from, to),
    prevPnl,
    stock: stockSnapshot(),
    low,
    topSold: profitBy('variant', from, to, { order: 'units', limit: 6 }),
    topProfit: profitBy('variant', from, to, { order: 'profit', limit: 6 }),
    topMargin: profitBy('variant', from, to, { order: 'margin', limit: 6 }),
    recentSales,
    recentPurchases,
    series: {
      day: series(daysAgo(29), today, 'day'),
      week: series(daysAgo(7 * 12 - 1), today, 'week'),
      month: series(monthsAgoStart(11), today, 'month'),
    },
  });
}));

// ---------- Notificações (alertas reais do estoque) ----------
r.get('/notifications', wrap((req, res) => {
  const items = [];
  // Adega: vendas agendadas atrasadas, para hoje ou para amanhã (a chave muda a cada dia, e o aviso volta)
  if (can(req.user, 'sales.view')) {
    const today = nowLocal().slice(0, 10);
    const tomorrow = nowLocal(new Date(Date.now() + 864e5)).slice(0, 10);
    const sched = all(`SELECT id, sale_date, customer, total, paid FROM sales WHERE status = 'ativa' AND schedule_status = 'agendada'
      AND date(sale_date) <= ? ORDER BY sale_date, id LIMIT 30`, tomorrow);
    for (const s of sched) {
      const day = s.sale_date.slice(0, 10);
      const when = day < today ? 'late' : day === today ? 'today' : 'tomorrow';
      const hour = s.sale_date.slice(11, 16);
      const dm = day.slice(8, 10) + '/' + day.slice(5, 7);
      items.push({
        key: `sched:${s.id}:${s.sale_date}:${when}`,
        biz: 'adega',
        type: when === 'late' ? 'schedLate' : 'sched',
        title: when === 'late' ? `Venda agendada nº ${s.id} atrasada` : `Venda agendada para ${when === 'today' ? 'hoje' : 'amanhã'} às ${hour}`,
        text: `${s.customer || 'Consumidor'} · R$ ${s.total.toFixed(2).replace('.', ',')}${when === 'late' ? ` · era para ${dm}` : ''}${s.paid ? ' · já paga' : ' · receber na entrega'}`,
        link: `#/vendas?agendada=${s.id}`,
      });
    }
  }
  if (can(req.user, 'stock.view')) {
    const rows = all(`${VARIANT_SELECT} WHERE v.active = 1 AND p.active = 1 AND v.qty <= v.min_stock
        AND (v.qty <> 0 OR EXISTS (SELECT 1 FROM stock_movements m WHERE m.variant_id = v.id))
      ORDER BY v.qty, b.name LIMIT 30`);
    for (const v of rows) {
      items.push({
        key: `stock:${v.id}:${v.qty}`,
        biz: 'adega',
        type: v.qty < 0 ? 'negative' : v.qty === 0 ? 'out' : 'low',
        title: v.full_name,
        text: v.qty < 0 ? `Saldo negativo: ${v.qty}` : v.qty === 0 ? 'Sem estoque' : `Restam ${v.qty} · mínimo ${v.min_stock}`,
        link: '#/estoque',
      });
    }
  }
  // LC Cell: ordens que pedem uma ação (retirada, aprovação, conserto parado)
  if (can(req.user, 'repairs.view')) {
    const days = d => Math.max(0, Math.floor((Date.parse(nowLocal().replace(' ', 'T')) - Date.parse(String(d).replace(' ', 'T'))) / 864e5));
    const nd = n => n === 0 ? 'hoje' : n === 1 ? 'há 1 dia' : `há ${n} dias`;
    const os = id => String(id).padStart(6, '0');
    const who = o => [o.customer, o.device_model].filter(Boolean).join(' · ');
    const orders = all(`SELECT id, status, customer, device_model, total, created_at, updated_at, ready_at, ready_notified_at FROM repair_orders
      WHERE status IN ('pronto', 'orcamento', 'aprovado', 'em_conserto') ORDER BY id`);
    const ready = [], waiting = [], stalled = [];
    for (const o of orders) {
      if (o.status === 'pronto') {
        const n = days(o.ready_at || o.updated_at);
        ready.push({ key: `os:${o.id}:${o.status}`, biz: 'cell', type: 'ready', n, title: `OS ${os(o.id)} pronta para retirada`, text: `${who(o) || 'Sem cliente'} · pronta ${nd(n)}${o.ready_notified_at ? '' : ' · cliente ainda não avisado'}`, link: `#/ordens?os=${o.id}` });
      } else if (o.status === 'orcamento') {
        const n = days(o.created_at);
        if (n >= 1) waiting.push({ key: `os:${o.id}:${o.status}`, biz: 'cell', type: 'quote', n, title: `OS ${os(o.id)} aguardando aprovação`, text: `${who(o) || 'Sem cliente'} · orçamento feito ${nd(n)}`, link: `#/ordens?os=${o.id}` });
      } else {
        const n = days(o.updated_at || o.created_at);
        if (n >= 3) stalled.push({ key: `os:${o.id}:${o.status}`, biz: 'cell', type: 'stalled', n, title: `OS ${os(o.id)} parada ${nd(n)}`, text: `${who(o) || 'Sem cliente'} · ${o.status === 'aprovado' ? 'aprovada, conserto não iniciado' : 'em conserto'}`, link: `#/ordens?os=${o.id}` });
      }
    }
    const byAge = (a, b) => b.n - a.n;
    for (const it of [...ready.sort(byAge), ...stalled.sort(byAge), ...waiting.sort(byAge)].slice(0, 30)) { delete it.n; items.push(it); }
    // Pedidos novos da página do cliente
    const reqs = all("SELECT id, name, model, service FROM site_requests WHERE status = 'novo' ORDER BY id DESC");
    if (reqs.length) {
      items.push({ key: `site:req:${reqs[0].id}:${reqs.length}`, biz: 'cell', type: 'siteRequest',
        title: reqs.length === 1 ? 'Pedido novo pelo site' : `${reqs.length} pedidos novos pelo site`,
        text: `${reqs[0].name} · ${reqs[0].model}, ${reqs[0].service.toLowerCase()}${reqs.length > 1 ? ' e outros' : ''}`, link: '#/pedidos' });
    }
    // Robô de preços: preços que mudaram demais esperam a conferência do dono
    if (can(req.user, 'repairs.config')) {
      const rev = all(`SELECT id, model FROM repair_prices WHERE bot_status = 'revisar' AND ${ACTIVE_SUPPLIER_SQL} ORDER BY id`);
      if (rev.length) {
        const models = [...new Set(rev.map(x => x.model))];
        items.push({ key: `bot:review:${rev.map(x => x.id).join('.')}`, biz: 'cell', type: 'priceReview',
          title: `${rev.length} ${rev.length === 1 ? 'preço de peça mudou' : 'preços de peças mudaram'} muito`,
          text: `O robô não aplicou sozinho: confira ${models.slice(0, 3).join(', ')}${models.length > 3 ? ' e outros' : ''}`, link: '#/servicos?precos' });
      }
    }
  }
  // Lidos e limpos deste usuário; o que não está mais ativo é esquecido
  const marks = new Map(all('SELECT key, state FROM notification_state WHERE user_id = ?', req.user.id).map(m => [m.key, m.state]));
  const active = new Set(items.map(it => it.key));
  for (const k of marks.keys()) if (!active.has(k)) run('DELETE FROM notification_state WHERE user_id = ? AND key = ?', req.user.id, k);
  const visible = [];
  let cleared = 0;
  for (const it of items) {
    const st = marks.get(it.key);
    if (st === 'cleared') { cleared++; continue; }
    visible.push({ ...it, read: st === 'read' });
  }
  let lastBackup = null;
  try {
    const files = fs.readdirSync(BACKUP_DIR).filter(f => f.endsWith('.db')).map(f => fs.statSync(path.join(BACKUP_DIR, f)).mtime);
    if (files.length) lastBackup = nowLocal(new Date(Math.max(...files)));
  } catch { /* pasta ainda não criada */ }
  res.json({ items: visible, cleared, lastBackup, serverTime: nowLocal() });
}));

/** Marca avisos como lidos ou limpa (esconde) — corpo { keys: [...] }; "restore" traz de volta todos os limpos. */
r.post('/notifications/:action(read|clear|restore)', wrap((req, res) => {
  const action = req.params.action;
  const uid = req.user.id;
  if (action === 'restore') {
    const n = run("DELETE FROM notification_state WHERE user_id = ? AND state = 'cleared'", uid).changes;
    return res.json({ ok: true, restored: n });
  }
  const keys = Array.isArray(req.body?.keys) ? [...new Set(req.body.keys.map(k => String(k).slice(0, 80)).filter(Boolean))].slice(0, 200) : [];
  if (!keys.length) throw new HttpError(400, 'Nenhum aviso informado.');
  const now = nowLocal();
  tx(() => {
    for (const k of keys) {
      if (action === 'clear') run(`INSERT INTO notification_state (user_id, key, state, updated_at) VALUES (?, ?, 'cleared', ?)
        ON CONFLICT (user_id, key) DO UPDATE SET state = 'cleared', updated_at = excluded.updated_at`, uid, k, now);
      else run(`INSERT INTO notification_state (user_id, key, state, updated_at) VALUES (?, ?, 'read', ?)
        ON CONFLICT (user_id, key) DO NOTHING`, uid, k, now);
    }
  });
  res.json({ ok: true });
}));

// ---------- Financeiro ----------
r.get('/finance/summary', requirePerm('finance.view'), wrap((req, res) => {
  const { from, to } = range(req.query);
  const days = (Date.parse(to) - Date.parse(from)) / 864e5;
  const gran = days <= 62 ? 'day' : days <= 400 ? 'week' : 'month';
  const effFrom = from === '2000-01-01' ? (one(`SELECT MIN(d) AS d FROM (SELECT MIN(date(sale_date)) AS d FROM sales UNION ALL SELECT MIN(purchase_date) FROM purchases UNION ALL SELECT MIN(expense_date) FROM expenses)`).d || to) : from;
  res.json({
    pnl: pnl(from, to),
    byProduct: profitBy('product', from, to),
    byBrand: profitBy('brand', from, to),
    bySize: profitBy('size', from, to),
    byCategory: profitBy('category', from, to),
    byVariant: profitBy('variant', from, to),
    granularity: gran,
    series: series(effFrom, to, gran),
    expensesByCategory: all(`SELECT category, ROUND(SUM(amount), 2) AS total, COUNT(*) AS n FROM expenses
      WHERE expense_date BETWEEN ? AND ? GROUP BY category ORDER BY total DESC`, from, to),
  });
}));

// ---------- Despesas operacionais ----------
function expenseFields(b) {
  const categories = getSettingJSON('expense_categories');
  const category = str(b.category, 'Categoria', { required: true, max: 60 });
  if (!categories.includes(category)) throw new HttpError(400, 'Categoria de despesa inválida.');
  return {
    expense_date: normDate(b.expense_date),
    category,
    description: str(b.description, 'Descrição', { required: true, max: 200 }),
    amount: round2(num(b.amount, 'Valor', { min: 0.01 })),
  };
}

r.get('/expenses', requirePerm('finance.view'), wrap((req, res) => {
  const { from, to } = range(req.query);
  const q = `%${(req.query.q || '').trim()}%`;
  res.json(all(`SELECT e.*, u.name AS user_name FROM expenses e LEFT JOIN users u ON u.id = e.user_id
    WHERE e.expense_date BETWEEN ? AND ? AND (e.description LIKE ? OR e.category LIKE ?)
    ORDER BY e.expense_date DESC, e.id DESC`, from, to, q, q));
}));

r.post('/expenses', requirePerm('expenses.edit'), wrap((req, res) => {
  const f = expenseFields(req.body);
  const { lastInsertRowid } = run(`INSERT INTO expenses (expense_date, category, description, amount, user_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?)`, f.expense_date, f.category, f.description, f.amount, req.user.id, nowLocal());
  audit(req.user, 'registrou', 'despesa', lastInsertRowid, `${f.description} · R$ ${f.amount.toFixed(2)}`);
  res.json({ id: lastInsertRowid });
}));

r.put('/expenses/:id', requirePerm('expenses.edit'), wrap((req, res) => {
  const cur = one('SELECT * FROM expenses WHERE id = ?', req.params.id);
  if (!cur) throw new HttpError(404, 'Despesa não encontrada.');
  const f = expenseFields({ ...cur, ...req.body });
  run('UPDATE expenses SET expense_date = ?, category = ?, description = ?, amount = ? WHERE id = ?',
    f.expense_date, f.category, f.description, f.amount, cur.id);
  audit(req.user, 'alterou', 'despesa', cur.id, `${cur.description}: R$ ${cur.amount.toFixed(2)} → R$ ${f.amount.toFixed(2)}`);
  res.json({ ok: true });
}));

r.delete('/expenses/:id', requirePerm('expenses.edit'), wrap((req, res) => {
  const cur = one('SELECT * FROM expenses WHERE id = ?', req.params.id);
  if (!cur) throw new HttpError(404, 'Despesa não encontrada.');
  run('DELETE FROM expenses WHERE id = ?', cur.id);
  audit(req.user, 'excluiu', 'despesa', cur.id, `${cur.description} · R$ ${cur.amount.toFixed(2)}`);
  res.json({ ok: true });
}));

export default r;
