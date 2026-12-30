// LC Cell: assistência técnica. Serviços com mão de obra fixa, calculadora de preço
// (peça + mão de obra, com a taxa da maquininha opcional) e ordens de serviço.
import { Router } from 'express';
import { all, getSetting, getSettingJSON, newPublicToken, one, run, tx, ACTIVE_SUPPLIER_SQL, suppliersOff } from '../db.js';
import { audit, can, requirePerm } from '../auth.js';
import { HttpError, int, normDate, normDateTime, nowLocal, num, range, round2, str, wrap } from '../util.js';
import { createCustomer } from './customers.js';
import { pnl } from '../analytics.js';
import { botState, lastRun, runPriceBot } from '../price-bot.js';
import { accessToken, authorizeUrl, exchangeCode, mlSearch, mlStatus, setKey } from '../ml.js';

const r = Router();

export const STATUSES = ['orcamento', 'aprovado', 'em_conserto', 'pronto', 'entregue', 'cancelado'];
const OPEN = ['orcamento', 'aprovado', 'em_conserto', 'pronto'];

const CONFIG_TEXT = {
  cell_name: ['Nome da assistência', 80, true],
  cell_tagline: ['Slogan', 60],
  cell_document: ['CNPJ/CPF', 30],
  cell_address: ['Endereço', 160],
  cell_phone: ['Telefone', 40],
  cell_instagram: ['Instagram', 40],
  cell_footer: ['Mensagem do rodapé', 200],
  cell_terms: ['Termos da garantia', 600],
  cell_ready_msg: ['Mensagem de aparelho pronto', 600],
  cell_hours: ['Horário de funcionamento', 120],
};

const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Taxa da maquininha (%) para a forma de pagamento escolhida. */
export function cardFeePct(method, installments) {
  const m = norm(method);
  if (m.includes('debito')) return Number(getSetting('cell_debit_fee')) || 0;
  if (m.includes('credito')) {
    const fees = getSettingJSON('cell_card_fees');
    return Number(fees[(installments || 1) - 1]) || 0;
  }
  return 0;
}

function hideProfit(o, user) {
  if (can(user, 'costs.view')) return o;
  const { profit, card_fee, ...rest } = o;
  return rest;
}

// ---------- Configuração (dados do recibo e taxas do cartão) ----------
r.get('/config', requirePerm('repairs.view'), wrap((_req, res) => {
  const out = {};
  for (const k of Object.keys(CONFIG_TEXT)) out[k] = getSetting(k) || '';
  out.cell_card_fees = getSettingJSON('cell_card_fees');
  out.cell_debit_fee = Number(getSetting('cell_debit_fee')) || 0;
  out.cell_default_labor_pct = Number(getSetting('cell_default_labor_pct')) || 0;
  res.json(out);
}));

r.put('/config', requirePerm('repairs.config'), wrap((req, res) => {
  const b = req.body || {};
  const set = (k, v) => run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, v);
  for (const [k, [label, max, required]] of Object.entries(CONFIG_TEXT)) {
    if (!(k in b)) continue;
    let v = str(b[k], label, { max, required }) || '';
    if (k === 'cell_instagram') {
      v = v.replace(/^@/, '');
      if (v && !/^[A-Za-z0-9._]+$/.test(v)) throw new HttpError(400, 'Instagram: use só o nome do perfil, sem espaços.');
    }
    set(k, v);
  }
  if ('cell_card_fees' in b) {
    if (!Array.isArray(b.cell_card_fees) || b.cell_card_fees.length !== 12) throw new HttpError(400, 'Informe as taxas de 1x a 12x.');
    const fees = b.cell_card_fees.map((v, i) => round2(num(v === '' || v === null ? 0 : v, `Taxa do crédito ${i + 1}x`)));
    if (fees.some(f => f >= 50)) throw new HttpError(400, 'Taxa do cartão deve ser menor que 50%.');
    set('cell_card_fees', JSON.stringify(fees));
  }
  if ('cell_debit_fee' in b) {
    const f = round2(num(b.cell_debit_fee === '' ? 0 : b.cell_debit_fee, 'Taxa do débito'));
    if (f >= 50) throw new HttpError(400, 'Taxa do cartão deve ser menor que 50%.');
    set('cell_debit_fee', String(f));
  }
  if ('cell_default_labor_pct' in b) {
    const p = round2(num(b.cell_default_labor_pct === '' ? 0 : b.cell_default_labor_pct, '% padrão da mão de obra'));
    if (p > 500) throw new HttpError(400, '% da mão de obra: máximo de 500%.');
    set('cell_default_labor_pct', String(p));
  }
  audit(req.user, 'alterou', 'configuração', null, 'LC Cell: dados e taxas');
  res.json({ ok: true });
}));

// ---------- Serviços e mão de obra ----------
r.get('/services', requirePerm('repairs.view'), wrap((req, res) => {
  const where = req.query.all === '1' ? '' : 'WHERE active = 1';
  res.json(all(`SELECT s.*, (SELECT COUNT(*) FROM repair_items i WHERE i.service_id = s.id) AS uses
    FROM repair_services s ${where} ORDER BY active DESC, sort, name`));
}));

function serviceFields(b) {
  return {
    name: str(b.name, 'Nome do serviço', { required: true, max: 80 }),
    labor: round2(num(b.labor ?? 0, 'Mão de obra mínima')),
    labor_pct: round2(num(b.labor_pct ?? 30, '% da peça')),
    warranty_days: int(b.warranty_days ?? 90, 'Garantia (dias)', { min: 0 }),
  };
}

r.post('/services', requirePerm('repairs.config'), wrap((req, res) => {
  const f = serviceFields(req.body || {});
  if (f.labor_pct > 500) throw new HttpError(400, '% da peça: máximo de 500%.');
  const { n } = one('SELECT IFNULL(MAX(sort), 0) + 1 AS n FROM repair_services');
  const id = Number(run('INSERT INTO repair_services (name, labor, labor_pct, warranty_days, sort, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    f.name, f.labor, f.labor_pct, f.warranty_days, n, nowLocal()).lastInsertRowid);
  audit(req.user, 'criou', 'serviço', id, `${f.name} · ${f.labor_pct}% da peça, mínimo R$ ${f.labor.toFixed(2)}`);
  res.json({ id });
}));

r.put('/services/:id', requirePerm('repairs.config'), wrap((req, res) => {
  const cur = one('SELECT * FROM repair_services WHERE id = ?', req.params.id);
  if (!cur) throw new HttpError(404, 'Serviço não encontrado.');
  const f = serviceFields({ ...cur, ...req.body });
  const active = req.body.active === undefined ? cur.active : (req.body.active ? 1 : 0);
  if (f.labor_pct > 500) throw new HttpError(400, '% da peça: máximo de 500%.');
  run('UPDATE repair_services SET name = ?, labor = ?, labor_pct = ?, warranty_days = ?, active = ? WHERE id = ?', f.name, f.labor, f.labor_pct, f.warranty_days, active, cur.id);
  audit(req.user, 'alterou', 'serviço', cur.id, `${f.name} · ${f.labor_pct}% da peça, mínimo R$ ${f.labor.toFixed(2)} · garantia ${f.warranty_days} dias`);
  res.json({ ok: true });
}));

r.delete('/services/:id', requirePerm('repairs.config'), wrap((req, res) => {
  const cur = one('SELECT * FROM repair_services WHERE id = ?', req.params.id);
  if (!cur) throw new HttpError(404, 'Serviço não encontrado.');
  if (one('SELECT id FROM repair_items WHERE service_id = ? LIMIT 1', cur.id)) {
    run('UPDATE repair_services SET active = 0 WHERE id = ?', cur.id);
    audit(req.user, 'desativou', 'serviço', cur.id, cur.name);
    return res.json({ ok: true, deactivated: true });
  }
  run('DELETE FROM repair_services WHERE id = ?', cur.id);
  audit(req.user, 'excluiu', 'serviço', cur.id, cur.name);
  res.json({ ok: true });
}));

// ---------- Tabela de preços das peças por aparelho ----------
/** Mesma regra da sugestão da tela (cell.js suggestLabor): max(mínimo, peça × %), para cima de R$ 5 em R$ 5. */
export function laborFor(service, partCost) {
  const raw = Math.max(Number(service.labor) || 0, (Number(partCost) || 0) * (Number(service.labor_pct) || 0) / 100);
  return raw > 0 ? Math.ceil(round2(raw) / 5) * 5 : 0;
}

r.get('/prices', requirePerm('repairs.view'), wrap((req, res) => {
  const showCost = can(req.user, 'costs.view');
  const off = new Set(suppliersOff());
  const rows = all(`SELECT p.*, s.name AS service, s.labor AS svc_labor, s.labor_pct AS svc_pct, s.active AS service_active
    FROM repair_prices p JOIN repair_services s ON s.id = p.service_id ORDER BY s.sort, s.name, p.model, p.part_cost`);
  res.json(rows.map(p => {
    const labor = laborFor({ labor: p.svc_labor, labor_pct: p.svc_pct }, p.part_cost);
    const out = { id: p.id, model: p.model, service_id: p.service_id, service: p.service, quality: p.quality, supplier: p.supplier, archived: off.has(p.supplier), url: p.url, checked_at: p.checked_at, price: round2(p.part_cost + labor),
      bot_status: p.bot_status, bot_available: p.bot_available, bot_checked_at: p.bot_checked_at,
      ml_min: p.ml_min, ml_median: p.ml_median, ml_count: p.ml_count, ml_url: p.ml_url, ml_msg: p.ml_msg, ml_checked_at: p.ml_checked_at };
    if (showCost) Object.assign(out, { part_cost: p.part_cost, labor, bot_msg: p.bot_msg, bot_price: p.bot_price });
    return out;
  }));
}));

function priceFields(b) {
  const service_id = int(b.service_id, 'Serviço', { min: 1 });
  if (!one('SELECT id FROM repair_services WHERE id = ?', service_id)) throw new HttpError(400, 'Serviço não encontrado.');
  const url = str(b.url ?? '', 'Link', { max: 400 }) ?? '';
  if (url && !/^https?:\/\//i.test(url)) throw new HttpError(400, 'Link: use um endereço que comece com http:// ou https://.');
  return {
    model: str(b.model, 'Aparelho', { required: true, max: 60 }),
    service_id,
    quality: str(b.quality ?? '', 'Qualidade da peça', { max: 60 }) ?? '',
    part_cost: round2(num(b.part_cost, 'Custo da peça')),
    supplier: str(b.supplier ?? '', 'Fornecedor', { max: 80 }) ?? '',
    url,
    checked_at: normDate(b.checked_at),
  };
}

r.post('/prices', requirePerm('repairs.config'), wrap((req, res) => {
  const f = priceFields(req.body || {});
  if (one('SELECT id FROM repair_prices WHERE model = ? AND service_id = ? AND quality = ?', f.model, f.service_id, f.quality)) {
    throw new HttpError(409, 'Esse aparelho já tem esse serviço com essa qualidade na tabela. Edite a linha existente.');
  }
  const id = Number(run(`INSERT INTO repair_prices (model, service_id, quality, part_cost, supplier, url, checked_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, f.model, f.service_id, f.quality, f.part_cost, f.supplier, f.url, f.checked_at, nowLocal()).lastInsertRowid);
  audit(req.user, 'criou', 'preço de peça', id, `${f.model} · R$ ${f.part_cost.toFixed(2)}`);
  res.json({ id });
}));

r.put('/prices/:id', requirePerm('repairs.config'), wrap((req, res) => {
  const cur = one('SELECT * FROM repair_prices WHERE id = ?', req.params.id);
  if (!cur) throw new HttpError(404, 'Preço não encontrado.');
  const f = priceFields({ ...cur, ...req.body, checked_at: req.body.checked_at ?? (req.body.part_cost !== undefined ? null : cur.checked_at) });
  const dup = one('SELECT id FROM repair_prices WHERE model = ? AND service_id = ? AND quality = ? AND id <> ?', f.model, f.service_id, f.quality, cur.id);
  if (dup) throw new HttpError(409, 'Já existe outra linha igual (aparelho, serviço e qualidade).');
  run('UPDATE repair_prices SET model = ?, service_id = ?, quality = ?, part_cost = ?, supplier = ?, url = ?, checked_at = ? WHERE id = ?',
    f.model, f.service_id, f.quality, f.part_cost, f.supplier, f.url, f.checked_at, cur.id);
  if (f.part_cost !== cur.part_cost) {
    run('INSERT INTO repair_price_history (price_id, old_cost, new_cost, source, created_at) VALUES (?, ?, ?, ?, ?)', cur.id, cur.part_cost, f.part_cost, req.user.name || 'manual', nowLocal());
    run("UPDATE repair_prices SET bot_status = NULL, bot_msg = NULL WHERE id = ? AND bot_status = 'revisar'", cur.id);
  }
  if (f.url !== cur.url) run('UPDATE repair_prices SET bot_status = NULL, bot_msg = NULL, bot_price = NULL, bot_available = NULL, bot_checked_at = NULL WHERE id = ?', cur.id);
  audit(req.user, 'alterou', 'preço de peça', cur.id, `${f.model} · R$ ${cur.part_cost.toFixed(2)} → R$ ${f.part_cost.toFixed(2)}`);
  res.json({ ok: true });
}));

// Preço achado pelo robô que mudou demais: o dono confere e aplica (ou ignora)
r.post('/prices/:id/apply', requirePerm('repairs.config'), wrap((req, res) => {
  const cur = one('SELECT * FROM repair_prices WHERE id = ?', req.params.id);
  if (!cur) throw new HttpError(404, 'Preço não encontrado.');
  if (cur.bot_status !== 'revisar' || !cur.bot_price) throw new HttpError(400, 'Não há preço novo do robô para aplicar.');
  const at = nowLocal();
  if (req.body?.ignore) {
    run("UPDATE repair_prices SET bot_status = 'ignorado', bot_msg = ? WHERE id = ?", `preço do site (R$ ${cur.bot_price.toFixed(2).replace('.', ',')}) ignorado`, cur.id);
    audit(req.user, 'ignorou', 'preço de peça', cur.id, `${cur.model} · robô achou R$ ${cur.bot_price.toFixed(2)}`);
    return res.json({ ok: true });
  }
  run("UPDATE repair_prices SET part_cost = ?, bot_status = 'mudou', bot_msg = ?, checked_at = ? WHERE id = ?", cur.bot_price, `era R$ ${cur.part_cost.toFixed(2).replace('.', ',')}`, at.slice(0, 10), cur.id);
  run('INSERT INTO repair_price_history (price_id, old_cost, new_cost, source, created_at) VALUES (?, ?, ?, ?, ?)', cur.id, cur.part_cost, cur.bot_price, `robô (aplicado por ${req.user.name})`, at);
  audit(req.user, 'aplicou', 'preço de peça', cur.id, `${cur.model} · R$ ${cur.part_cost.toFixed(2)} → R$ ${cur.bot_price.toFixed(2)}`);
  res.json({ ok: true });
}));

r.get('/prices/:id/history', requirePerm('repairs.view'), requirePerm('costs.view'), wrap((req, res) => {
  res.json(all('SELECT old_cost, new_cost, source, created_at FROM repair_price_history WHERE price_id = ? ORDER BY id DESC LIMIT 60', req.params.id));
}));

// ---------- Robô de preços ----------
const botInfo = () => ({
  enabled: getSetting('cell_bot_enabled') === '1', hour: Number(getSetting('cell_bot_hour')) || 0, max_pct: Number(getSetting('cell_bot_max_pct')) || 40,
  last: lastRun(), running: botState.running, done: botState.done, total: botState.total,
  links: one(`SELECT COUNT(*) AS n FROM repair_prices WHERE url <> '' AND ${ACTIVE_SUPPLIER_SQL}`).n, phase: botState.phase || '',
  suppliers_off: suppliersOff(),
  ml: (({ client_id, ...m }) => ({ ...m, client_id: client_id ? `${client_id.slice(0, 4)}…` : '' }))(mlStatus()),
});
r.get('/bot', requirePerm('repairs.view'), wrap((_req, res) => res.json(botInfo())));
r.put('/bot', requirePerm('repairs.config'), wrap((req, res) => {
  const b = req.body || {};
  const set = (k, v) => run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', k, String(v));
  if (b.enabled !== undefined) set('cell_bot_enabled', b.enabled ? '1' : '0');
  if (b.hour !== undefined) {
    const h = int(b.hour, 'Horário', { min: 0 });
    if (h > 23) throw new HttpError(400, 'Horário: de 0 a 23.');
    set('cell_bot_hour', h);
  }
  if (b.max_pct !== undefined) {
    const v = int(b.max_pct, 'Limite de mudança', { min: 5 });
    if (v > 300) throw new HttpError(400, 'Limite de mudança: até 300%.');
    set('cell_bot_max_pct', v);
  }
  audit(req.user, 'alterou', 'robô de preços', null, JSON.stringify(b));
  res.json(botInfo());
}));
// Fornecedores arquivados: continuam guardados (nada é apagado), mas saem da tabela e o robô não consulta mais.
r.put('/suppliers', requirePerm('repairs.config'), wrap((req, res) => {
  const list = req.body?.off;
  if (!Array.isArray(list) || list.length > 200) throw new HttpError(400, 'Lista de fornecedores inválida.');
  const known = new Set(all('SELECT DISTINCT supplier FROM repair_prices').map(x => x.supplier));
  const off = [...new Set(list.map(x => String(x ?? '').slice(0, 80)))].filter(x => known.has(x)).sort();
  const before = suppliersOff();
  run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', 'cell_suppliers_off', JSON.stringify(off));
  const arch = off.filter(x => !before.includes(x)), back = before.filter(x => !off.includes(x));
  if (arch.length || back.length) audit(req.user, 'alterou', 'fornecedores da tabela de preços', null,
    [arch.length ? `arquivou: ${arch.map(x => x || '(sem fornecedor)').join(', ')}` : '', back.length ? `voltou a usar: ${back.map(x => x || '(sem fornecedor)').join(', ')}` : ''].filter(Boolean).join(' · '));
  res.json(botInfo());
}));
// Mercado Livre: chaves do aplicativo do dono (developers.mercadolivre.com.br). A Secret nunca volta ao navegador.
r.put('/bot/ml', requirePerm('repairs.config'), wrap(async (req, res) => {
  const b = req.body || {};
  const id = str(b.client_id, 'Client ID', { required: true, max: 40 });
  if (!/^\d{6,20}$/.test(id)) throw new HttpError(400, 'Client ID: é o número do aplicativo (só dígitos).');
  const secret = str(b.client_secret, 'Secret Key', { max: 80 });
  if (!secret && !mlStatus().configured) throw new HttpError(400, 'Secret Key é obrigatória.');
  const redirect = str(b.redirect_uri, 'URL de redirecionamento', { max: 300 }) || '';
  if (redirect && !/^https:\/\//i.test(redirect)) throw new HttpError(400, 'URL de redirecionamento: use a mesma https:// cadastrada no aplicativo.');
  for (const k of ['ml_access_token', 'ml_refresh_token', 'ml_token_expires', 'ml_error']) setKey(k, '');
  setKey('ml_client_id', id);
  if (secret) setKey('ml_client_secret', secret);
  setKey('ml_redirect_uri', redirect);
  audit(req.user, 'conectou', 'Mercado Livre', null, `aplicativo ${id}`);
  // testa na hora: token do aplicativo + uma busca
  let test;
  try {
    const tok = await accessToken();
    const items = await mlSearch('tela iphone 11', tok);
    test = { ok: true, msg: `Conectado. A busca de teste trouxe ${items.length} anúncios.` };
  } catch (e) {
    setKey('ml_error', e.message);
    test = { ok: false, msg: e.message };
  }
  res.json({ ...botInfo(), test, authorize_url: authorizeUrl() });
}));
r.post('/bot/ml/code', requirePerm('repairs.config'), wrap(async (req, res) => {
  let code = str(req.body?.code, 'Código', { required: true, max: 400 });
  const m = code.match(/[?&]code=([^&\s]+)/); // aceita o endereço inteiro colado
  if (m) code = decodeURIComponent(m[1]);
  try {
    await exchangeCode(code);
    const items = await mlSearch('tela iphone 11', await accessToken());
    audit(req.user, 'autorizou', 'Mercado Livre', null, 'conta conectada');
    res.json({ ...botInfo(), test: { ok: true, msg: `Conta conectada. A busca de teste trouxe ${items.length} anúncios.` } });
  } catch (e) {
    setKey('ml_error', e.message);
    res.json({ ...botInfo(), test: { ok: false, msg: e.message } });
  }
}));
r.delete('/bot/ml', requirePerm('repairs.config'), wrap((req, res) => {
  for (const k of ['ml_client_id', 'ml_client_secret', 'ml_redirect_uri', 'ml_access_token', 'ml_refresh_token', 'ml_token_expires', 'ml_error']) setKey(k, '');
  run('UPDATE repair_prices SET ml_min = NULL, ml_median = NULL, ml_count = NULL, ml_url = NULL, ml_msg = NULL, ml_checked_at = NULL');
  audit(req.user, 'desconectou', 'Mercado Livre', null, '');
  res.json(botInfo());
}));
// Usar o menor preço achado no Mercado Livre como custo da peça
r.post('/prices/:id/use-ml', requirePerm('repairs.config'), wrap((req, res) => {
  const cur = one('SELECT * FROM repair_prices WHERE id = ?', req.params.id);
  if (!cur) throw new HttpError(404, 'Preço não encontrado.');
  if (!cur.ml_min) throw new HttpError(400, 'Ainda não há preço do Mercado Livre para esta peça.');
  const at = nowLocal();
  run("UPDATE repair_prices SET part_cost = ?, checked_at = ?, bot_status = 'mudou', bot_msg = ? WHERE id = ?", cur.ml_min, at.slice(0, 10), `era R$ ${cur.part_cost.toFixed(2).replace('.', ',')} (Mercado Livre)`, cur.id);
  run('INSERT INTO repair_price_history (price_id, old_cost, new_cost, source, created_at) VALUES (?, ?, ?, ?, ?)', cur.id, cur.part_cost, cur.ml_min, `Mercado Livre (${req.user.name})`, at);
  audit(req.user, 'aplicou', 'preço de peça', cur.id, `${cur.model} · Mercado Livre R$ ${cur.ml_min.toFixed(2)}`);
  res.json({ ok: true });
}));

r.post('/bot/run', requirePerm('repairs.config'), wrap((req, res) => {
  if (botState.running) return res.json({ ...botInfo(), started: false });
  runPriceBot({ reason: `manual (${req.user.name})` }).catch(e => console.error('Robô de preços falhou:', e.message));
  res.json({ ...botInfo(), started: true });
}));

r.delete('/prices/:id', requirePerm('repairs.config'), wrap((req, res) => {
  const cur = one('SELECT * FROM repair_prices WHERE id = ?', req.params.id);
  if (!cur) throw new HttpError(404, 'Preço não encontrado.');
  run('DELETE FROM repair_prices WHERE id = ?', cur.id);
  audit(req.user, 'excluiu', 'preço de peça', cur.id, `${cur.model} · R$ ${cur.part_cost.toFixed(2)}`);
  res.json({ ok: true });
}));

// ---------- Ordens de serviço ----------
const LIST = `SELECT o.*, u.name AS user_name, c.code AS customer_code,
    (SELECT GROUP_CONCAT(description, ' + ') FROM repair_items i WHERE i.order_id = o.id) AS items_desc
  FROM repair_orders o LEFT JOIN users u ON u.id = o.user_id LEFT JOIN customers c ON c.id = o.customer_id`;

r.get('/orders', requirePerm('repairs.view'), wrap((req, res) => {
  const where = ['1 = 1'];
  const p = [];
  if (req.query.status === 'abertas') where.push(`o.status IN (${OPEN.map(() => '?').join(',')})`), p.push(...OPEN);
  else if (STATUSES.includes(req.query.status)) { where.push('o.status = ?'); p.push(req.query.status); }
  if (req.query.from || req.query.to) {
    const { from, to } = range(req.query);
    where.push('date(o.created_at) BETWEEN ? AND ?'); p.push(from, to);
  }
  const q = String(req.query.q || '').trim();
  if (q) {
    const like = `%${q}%`;
    where.push(`(IFNULL(o.customer,'') LIKE ? OR o.device_model LIKE ? OR IFNULL(o.imei,'') LIKE ? OR IFNULL(o.customer_phone,'') LIKE ? OR o.id = ?)`);
    p.push(like, like, like, like, /^\d+$/.test(q) ? Number(q) : -1);
  }
  res.json(all(`${LIST} WHERE ${where.join(' AND ')} ORDER BY o.id DESC LIMIT 500`, ...p).map(o => hideProfit(o, req.user)));
}));

function getOrder(id, user) {
  const o = one(`SELECT o.*, u.name AS user_name, c.code AS customer_code, du.name AS delivered_by_name, cu.name AS canceled_by_name
    FROM repair_orders o LEFT JOIN users u ON u.id = o.user_id LEFT JOIN customers c ON c.id = o.customer_id
    LEFT JOIN users du ON du.id = o.delivered_by LEFT JOIN users cu ON cu.id = o.canceled_by WHERE o.id = ?`, id);
  if (!o) throw new HttpError(404, 'Ordem de serviço não encontrada.');
  if (!o.public_token) { o.public_token = newPublicToken(); run('UPDATE repair_orders SET public_token = ? WHERE id = ?', o.public_token, o.id); }
  o.items = all('SELECT i.*, s.name AS service_name FROM repair_items i LEFT JOIN repair_services s ON s.id = i.service_id WHERE i.order_id = ? ORDER BY i.id', o.id);
  return hideProfit(o, user);
}

r.get('/orders/:id', requirePerm('repairs.view'), wrap((req, res) => res.json(getOrder(req.params.id, req.user))));

/** Valida os dados do aparelho e dos serviços e calcula os totais da ordem. */
function orderFields(b) {
  if (!Array.isArray(b.items) || !b.items.length) throw new HttpError(400, 'Adicione pelo menos um serviço.');
  if (b.items.length > 20) throw new HttpError(400, 'Máximo de 20 serviços por ordem.');
  const items = b.items.map((i, n) => {
    const label = `Serviço ${n + 1}`;
    let service = null;
    if (i.service_id) {
      service = one('SELECT * FROM repair_services WHERE id = ?', Number(i.service_id));
      if (!service) throw new HttpError(400, `${label}: serviço inválido.`);
    }
    const description = str(i.description ?? service?.name, `${label} — descrição`, { required: true, max: 120 });
    const part_cost = round2(num(i.part_cost === '' || i.part_cost == null ? 0 : i.part_cost, `${label} — custo da peça`));
    const labor = round2(num(i.labor === '' || i.labor == null ? 0 : i.labor, `${label} — mão de obra`));
    const price = i.price === '' || i.price == null ? round2(part_cost + labor) : round2(num(i.price, `${label} — preço`));
    const warranty_days = i.warranty_days === '' || i.warranty_days == null ? (service?.warranty_days ?? 0) : int(i.warranty_days, `${label} — garantia`, { min: 0 });
    return { service_id: service?.id ?? null, description, part_cost, labor, price, warranty_days };
  });
  const subtotal = round2(items.reduce((s, i) => s + i.price, 0));
  const discount = round2(b.discount ? num(b.discount, 'Desconto') : 0);
  if (discount > subtotal) throw new HttpError(400, 'O desconto não pode ser maior que o valor do conserto.');
  const imei = str(b.imei, 'IMEI / número de série', { max: 30 });
  return {
    customerName: str(b.customer, 'Cliente', { max: 100 }),
    customerId: b.customer_id ? Number(b.customer_id) : null,
    customer_phone: str(b.customer_phone, 'Telefone', { max: 30 }),
    device_model: str(b.device_model, 'Modelo do aparelho', { required: true, max: 80 }),
    device_color: str(b.device_color, 'Cor', { max: 40 }),
    imei,
    defect: str(b.defect, 'Defeito relatado', { required: true, max: 500 }),
    device_condition: str(b.device_condition, 'Estado do aparelho na entrada', { max: 500 }),
    notes: str(b.notes, 'Observações', { max: 1000 }),
    items,
    parts_cost: round2(items.reduce((s, i) => s + i.part_cost, 0)),
    labor: round2(items.reduce((s, i) => s + i.labor, 0)),
    subtotal,
    discount,
    total: round2(subtotal - discount),
    warranty_days: Math.max(0, ...items.map(i => i.warranty_days)),
  };
}

/** Cliente da ordem: o escolhido, um já cadastrado com o mesmo nome ou um novo cadastro. */
function resolveCustomer(f, user) {
  let c = null;
  if (f.customerId) {
    c = one("SELECT id, code, name, phone, active FROM customers WHERE id = ? AND biz = 'cell'", f.customerId);
    if (!c) throw new HttpError(400, 'Cliente não encontrado.');
    if (!c.active) throw new HttpError(400, 'Este cliente está desativado. Reative-o em Clientes.');
  } else if (f.customerName) {
    c = one("SELECT id, code, name, phone FROM customers WHERE biz = 'cell' AND active = 1 AND name = ? COLLATE NOCASE ORDER BY code LIMIT 1", f.customerName)
      ?? createCustomer({ name: f.customerName, phone: f.customer_phone }, user, 'cell');
  }
  if (c && f.customer_phone && !c.phone) run('UPDATE customers SET phone = ? WHERE id = ?', f.customer_phone, c.id);
  return c;
}

function saveItems(orderId, items) {
  run('DELETE FROM repair_items WHERE order_id = ?', orderId);
  for (const i of items) {
    run('INSERT INTO repair_items (order_id, service_id, description, part_cost, labor, price, warranty_days) VALUES (?, ?, ?, ?, ?, ?, ?)',
      orderId, i.service_id, i.description, i.part_cost, i.labor, i.price, i.warranty_days);
  }
}

r.post('/orders', requirePerm('repairs.edit'), wrap((req, res) => {
  const f = orderFields(req.body || {});
  const status = req.body.status && OPEN.includes(req.body.status) ? req.body.status : 'orcamento';
  const id = tx(() => {
    const c = resolveCustomer(f, req.user);
    const oid = Number(run(`INSERT INTO repair_orders (customer_id, customer, customer_phone, device_model, device_color, imei, defect, device_condition, notes,
        status, parts_cost, labor, subtotal, discount, total, warranty_days, user_id, created_at, ready_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    c?.id ?? null, c?.name ?? null, f.customer_phone ?? c?.phone ?? null, f.device_model, f.device_color, f.imei, f.defect, f.device_condition, f.notes,
    status, f.parts_cost, f.labor, f.subtotal, f.discount, f.total, f.warranty_days, req.user.id, nowLocal(), status === 'pronto' ? nowLocal() : null).lastInsertRowid);
    saveItems(oid, f.items);
    audit(req.user, 'abriu', 'ordem de serviço', oid, `${f.device_model} · ${f.items.map(i => i.description).join(' + ')} · R$ ${f.total.toFixed(2)}`);
    return oid;
  });
  res.json(getOrder(id, req.user));
}));

r.put('/orders/:id', requirePerm('repairs.edit'), wrap((req, res) => {
  const cur = one('SELECT * FROM repair_orders WHERE id = ?', req.params.id);
  if (!cur) throw new HttpError(404, 'Ordem de serviço não encontrada.');
  if (!OPEN.includes(cur.status)) throw new HttpError(409, 'Ordem entregue ou cancelada não pode ser alterada.');
  const f = orderFields(req.body || {});
  tx(() => {
    const c = resolveCustomer(f, req.user);
    run(`UPDATE repair_orders SET customer_id = ?, customer = ?, customer_phone = ?, device_model = ?, device_color = ?, imei = ?, defect = ?,
        device_condition = ?, notes = ?, parts_cost = ?, labor = ?, subtotal = ?, discount = ?, total = ?, warranty_days = ?, updated_at = ? WHERE id = ?`,
    c?.id ?? null, c?.name ?? null, f.customer_phone ?? c?.phone ?? null, f.device_model, f.device_color, f.imei, f.defect, f.device_condition, f.notes,
    f.parts_cost, f.labor, f.subtotal, f.discount, f.total, f.warranty_days, nowLocal(), cur.id);
    saveItems(cur.id, f.items);
    audit(req.user, 'alterou', 'ordem de serviço', cur.id, `R$ ${f.total.toFixed(2)}`);
  });
  res.json(getOrder(cur.id, req.user));
}));

const STATUS_LABEL = { orcamento: 'Orçamento', aprovado: 'Aprovado', em_conserto: 'Em conserto', pronto: 'Pronto para retirada', entregue: 'Entregue', cancelado: 'Cancelado' };

r.post('/orders/:id/status', requirePerm('repairs.edit'), wrap((req, res) => {
  const cur = one('SELECT * FROM repair_orders WHERE id = ?', req.params.id);
  if (!cur) throw new HttpError(404, 'Ordem de serviço não encontrada.');
  const status = req.body?.status;
  if (!OPEN.includes(status)) throw new HttpError(400, 'Situação inválida.');
  if (!OPEN.includes(cur.status)) throw new HttpError(409, 'Ordem entregue ou cancelada não muda de situação.');
  run('UPDATE repair_orders SET status = ?, ready_at = ?, updated_at = ?, ready_notified_at = ? WHERE id = ?', status,
    status === 'pronto' ? (cur.ready_at || nowLocal()) : cur.ready_at, nowLocal(),
    status === 'pronto' && cur.status === 'pronto' ? cur.ready_notified_at : null, cur.id); // ficou pronto de novo: avisar de novo
  audit(req.user, 'alterou situação', 'ordem de serviço', cur.id, `${STATUS_LABEL[cur.status]} → ${STATUS_LABEL[status]}`);
  res.json(getOrder(cur.id, req.user));
}));

// Cliente avisado pelo WhatsApp que o aparelho está pronto
r.post('/orders/:id/notified', requirePerm('repairs.edit'), wrap((req, res) => {
  const cur = one('SELECT id, status FROM repair_orders WHERE id = ?', req.params.id);
  if (!cur) throw new HttpError(404, 'Ordem de serviço não encontrada.');
  run('UPDATE repair_orders SET ready_notified_at = ? WHERE id = ?', nowLocal(), cur.id);
  audit(req.user, 'avisou o cliente', 'ordem de serviço', cur.id, 'Aparelho pronto · mensagem pelo WhatsApp');
  res.json(getOrder(cur.id, req.user));
}));

/** Entrega: registra o pagamento. A taxa do cartão pode ser repassada ao cliente ou absorvida. */
r.post('/orders/:id/deliver', requirePerm('repairs.edit'), wrap((req, res) => {
  const cur = one('SELECT * FROM repair_orders WHERE id = ?', req.params.id);
  if (!cur) throw new HttpError(404, 'Ordem de serviço não encontrada.');
  if (!OPEN.includes(cur.status)) throw new HttpError(409, 'Esta ordem já foi entregue ou cancelada.');
  const b = req.body || {};
  const payment = str(b.payment_method, 'Forma de pagamento', { required: true, max: 40 });
  if (!getSettingJSON('payment_methods').includes(payment)) throw new HttpError(400, 'Forma de pagamento inválida.');
  const credit = norm(payment).includes('credito');
  const installments = credit ? int(b.installments ?? 1, 'Parcelas', { min: 1 }) : null;
  if (installments && installments > 12) throw new HttpError(400, 'Máximo de 12 parcelas.');
  const pct = cardFeePct(payment, installments);
  const passFee = b.pass_fee !== false;
  const charged = pct && passFee ? round2(cur.total / (1 - pct / 100)) : cur.total;
  const fee = round2(charged * pct / 100);
  const profit = round2(charged - fee - cur.parts_cost);
  const when = nowLocal();
  run(`UPDATE repair_orders SET status = 'entregue', payment_method = ?, installments = ?, card_fee = ?, amount_charged = ?, profit = ?,
      delivered_at = ?, delivered_by = ?, ready_at = IFNULL(ready_at, ?), updated_at = ? WHERE id = ?`,
  payment, installments, fee, charged, profit, when, req.user.id, when, when, cur.id);
  audit(req.user, 'entregou', 'ordem de serviço', cur.id, `Recebido R$ ${charged.toFixed(2)} (${payment}${installments ? ` ${installments}x` : ''})`);
  res.json(getOrder(cur.id, req.user));
}));

r.post('/orders/:id/cancel', requirePerm('repairs.edit'), wrap((req, res) => {
  const cur = one('SELECT * FROM repair_orders WHERE id = ?', req.params.id);
  if (!cur) throw new HttpError(404, 'Ordem de serviço não encontrada.');
  if (cur.status === 'cancelado') throw new HttpError(409, 'Esta ordem já foi cancelada.');
  const reason = str(req.body?.reason, 'Motivo do cancelamento', { required: true, max: 300 });
  run(`UPDATE repair_orders SET status = 'cancelado', canceled_at = ?, canceled_by = ?, cancel_reason = ?, updated_at = ? WHERE id = ?`,
    nowLocal(), req.user.id, reason, nowLocal(), cur.id);
  audit(req.user, 'cancelou', 'ordem de serviço', cur.id, reason);
  res.json(getOrder(cur.id, req.user));
}));

// ---------- Painel ----------
/** Resultado dos consertos entregues no período (pela data da entrega). */
export function repairPnl(from, to) {
  const s = one(`SELECT COUNT(*) AS orders, IFNULL(SUM(amount_charged), 0) AS revenue, IFNULL(SUM(card_fee), 0) AS card_fees,
      IFNULL(SUM(parts_cost), 0) AS parts_cost, IFNULL(SUM(profit), 0) AS profit, IFNULL(SUM(discount), 0) AS discounts
    FROM repair_orders WHERE status = 'entregue' AND date(delivered_at) BETWEEN ? AND ?`, from, to);
  return {
    orders: s.orders, revenue: round2(s.revenue), card_fees: round2(s.card_fees), parts_cost: round2(s.parts_cost),
    profit: round2(s.profit), discounts: round2(s.discounts),
    avg_ticket: s.orders ? round2(s.revenue / s.orders) : 0,
    margin: s.revenue > 0 ? round2((s.profit / s.revenue) * 100) : 0,
  };
}

r.get('/summary', requirePerm('repairs.view'), wrap((req, res) => {
  const { from, to } = range(req.query);
  const counts = Object.fromEntries(STATUSES.map(s => [s, 0]));
  for (const row of all('SELECT status, COUNT(*) AS n FROM repair_orders GROUP BY status')) counts[row.status] = row.n;
  const open = all(`${LIST} WHERE o.status IN (${OPEN.map(() => '?').join(',')}) ORDER BY
      CASE o.status WHEN 'pronto' THEN 0 WHEN 'em_conserto' THEN 1 WHEN 'aprovado' THEN 2 ELSE 3 END, o.id LIMIT 50`, ...OPEN);
  const cell = repairPnl(from, to);
  const out = { from, to, counts, open: open.map(o => hideProfit(o, req.user)), cell,
    pending_value: round2(open.reduce((s, o) => s + (o.status === 'orcamento' ? 0 : o.total), 0)) };
  if (!can(req.user, 'costs.view')) { delete cell.profit; delete cell.parts_cost; delete cell.card_fees; delete cell.margin; }
  // Resultado somado com a adega (só para quem vê o financeiro)
  if (can(req.user, 'finance.view')) {
    const a = pnl(from, to);
    out.adega = { revenue: a.revenue, gross_profit: a.gross_profit, sales: a.sales };
  }
  res.json(out);
}));

// ---------- Serviço feito (registro rápido) e lucro acumulado ----------
/**
 * Serviço já feito e pago: serviço, custo da peça e quanto foi cobrado.
 * Vira uma ordem entregue; a diferença entre o cobrado e a peça (menos a taxa do cartão) é o lucro.
 */
r.post('/quick', requirePerm('repairs.edit'), wrap((req, res) => {
  const b = req.body || {};
  let service = null;
  if (b.service_id) {
    service = one('SELECT * FROM repair_services WHERE id = ?', Number(b.service_id));
    if (!service) throw new HttpError(400, 'Serviço inválido.');
  }
  const description = str(b.description ?? service?.name, 'Serviço feito', { required: true, max: 120 });
  const part = round2(num(b.part_cost === '' || b.part_cost == null ? 0 : b.part_cost, 'Custo da peça'));
  const charged = round2(num(b.charged, 'Valor cobrado', { allowZero: false }));
  const payment = str(b.payment_method, 'Forma de pagamento', { required: true, max: 40 });
  if (!getSettingJSON('payment_methods').includes(payment)) throw new HttpError(400, 'Forma de pagamento inválida.');
  const credit = norm(payment).includes('credito');
  const installments = credit ? int(b.installments ?? 1, 'Parcelas', { min: 1 }) : null;
  if (installments && installments > 12) throw new HttpError(400, 'Máximo de 12 parcelas.');
  const fee = round2(charged * cardFeePct(payment, installments) / 100);
  const profit = round2(charged - fee - part);
  const when = normDateTime(b.date);
  if (when.slice(0, 10) > nowLocal().slice(0, 10)) throw new HttpError(400, 'A data não pode ser no futuro.');
  const warranty = b.warranty_days === '' || b.warranty_days == null ? (service?.warranty_days ?? 0) : int(b.warranty_days, 'Garantia (dias)', { min: 0 });
  const f = {
    customerName: str(b.customer, 'Cliente', { max: 100 }),
    customerId: b.customer_id ? Number(b.customer_id) : null,
    customer_phone: str(b.customer_phone, 'Telefone', { max: 30 }),
  };
  const device = str(b.device_model, 'Aparelho', { max: 80 }) || '';
  const notes = str(b.notes, 'Observações', { max: 1000 });
  const id = tx(() => {
    const c = resolveCustomer(f, req.user);
    const oid = Number(run(`INSERT INTO repair_orders (customer_id, customer, customer_phone, device_model, defect, notes, status, parts_cost, labor,
        subtotal, discount, total, warranty_days, payment_method, installments, card_fee, amount_charged, profit, user_id, created_at,
        ready_at, delivered_at, delivered_by, source)
        VALUES (?, ?, ?, ?, ?, ?, 'entregue', ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'rapido')`,
    c?.id ?? null, c?.name ?? null, f.customer_phone ?? c?.phone ?? null, device, description, notes,
    part, round2(charged - part), charged, charged, warranty, payment, installments, fee, charged, profit, req.user.id, when,
    when, when, req.user.id).lastInsertRowid);
    run('INSERT INTO repair_items (order_id, service_id, description, part_cost, labor, price, warranty_days) VALUES (?, ?, ?, ?, ?, ?, ?)',
      oid, service?.id ?? null, description, part, round2(charged - part), charged, warranty);
    audit(req.user, 'registrou serviço feito', 'ordem de serviço', oid, `${description} · peça R$ ${part.toFixed(2)} · cobrado R$ ${charged.toFixed(2)} · lucro R$ ${profit.toFixed(2)}`);
    return oid;
  });
  res.json(getOrder(id, req.user));
}));

/** Totais de consertos entregues (todo o período ou um intervalo) e do que já foi separado. */
function ledgerTotals(from = '2000-01-01', to = '2999-12-31') {
  const c = repairPnl(from, to);
  const t = one(`SELECT COUNT(*) AS n, IFNULL(SUM(amount), 0) AS total FROM profit_transfers
    WHERE canceled_at IS NULL AND transfer_date BETWEEN ? AND ?`, from, to);
  return { ...c, transfers: t.n, transferred: round2(t.total) };
}

r.get('/ledger', requirePerm('repairs.view'), requirePerm('costs.view'), wrap((req, res) => {
  const { from, to } = range(req.query);
  const all_ = ledgerTotals();
  const balance = round2(all_.profit - all_.transferred);
  const months = all(`SELECT substr(delivered_at, 1, 7) AS month, COUNT(*) AS orders, IFNULL(SUM(amount_charged), 0) AS revenue,
      IFNULL(SUM(parts_cost), 0) AS parts_cost, IFNULL(SUM(card_fee), 0) AS card_fees, IFNULL(SUM(profit), 0) AS profit
    FROM repair_orders WHERE status = 'entregue' GROUP BY month ORDER BY month DESC LIMIT 24`);
  const tm = Object.fromEntries(all(`SELECT substr(transfer_date, 1, 7) AS month, SUM(amount) AS total FROM profit_transfers
    WHERE canceled_at IS NULL GROUP BY month`).map(x => [x.month, x.total]));
  const done = all(`SELECT o.id, o.delivered_at, o.customer, o.customer_phone, o.device_model, o.payment_method, o.installments, o.source,
      o.parts_cost, o.amount_charged, o.card_fee, o.profit, c.code AS customer_code,
      (SELECT GROUP_CONCAT(description, ' + ') FROM repair_items i WHERE i.order_id = o.id) AS items_desc
    FROM repair_orders o LEFT JOIN customers c ON c.id = o.customer_id
    WHERE o.status = 'entregue' AND date(o.delivered_at) BETWEEN ? AND ? ORDER BY o.delivered_at DESC, o.id DESC LIMIT 500`, from, to);
  const transfers = all(`SELECT t.*, u.name AS user_name FROM profit_transfers t LEFT JOIN users u ON u.id = t.user_id
    ORDER BY t.transfer_date DESC, t.id DESC LIMIT 200`);
  res.json({
    from, to,
    all: { ...all_, balance },
    period: ledgerTotals(from, to),
    months: months.map(m => ({ ...m, revenue: round2(m.revenue), parts_cost: round2(m.parts_cost), card_fees: round2(m.card_fees),
      profit: round2(m.profit), transferred: round2(tm[m.month] || 0) })),
    done,
    transfers,
  });
}));

/** Lucro passado para outra conta. */
r.post('/transfers', requirePerm('repairs.config'), wrap((req, res) => {
  const b = req.body || {};
  const amount = round2(num(b.amount, 'Valor separado', { allowZero: false }));
  const date = normDate(b.date || nowLocal().slice(0, 10));
  if (date > nowLocal().slice(0, 10)) throw new HttpError(400, 'A data não pode ser no futuro.');
  const t = ledgerTotals();
  const balance = round2(t.profit - t.transferred);
  if (amount > balance + 0.004) throw new HttpError(400, `O valor é maior que o lucro ainda não separado (R$ ${balance.toFixed(2).replace('.', ',')}).`);
  const id = Number(run('INSERT INTO profit_transfers (amount, transfer_date, note, user_id, created_at) VALUES (?, ?, ?, ?, ?)',
    amount, date, str(b.note, 'Observação', { max: 200 }), req.user.id, nowLocal()).lastInsertRowid);
  audit(req.user, 'separou lucro', 'LC Cell', id, `R$ ${amount.toFixed(2)} em ${date}`);
  res.json({ id, balance: round2(balance - amount) });
}));

r.post('/transfers/:id/cancel', requirePerm('repairs.config'), wrap((req, res) => {
  const t = one('SELECT * FROM profit_transfers WHERE id = ?', req.params.id);
  if (!t) throw new HttpError(404, 'Separação não encontrada.');
  if (t.canceled_at) throw new HttpError(409, 'Esta separação já foi desfeita.');
  run('UPDATE profit_transfers SET canceled_at = ?, canceled_by = ? WHERE id = ?', nowLocal(), req.user.id, t.id);
  audit(req.user, 'desfez separação de lucro', 'LC Cell', t.id, `R$ ${t.amount.toFixed(2)}`);
  res.json({ ok: true });
}));

export default r;
