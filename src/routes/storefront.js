// Catálogo online da adega: página pública (sem login) com o que tem no estoque e os preços.
// O cliente monta o pedido e envia pelo WhatsApp da loja. Nada é gravado: a rota só lê.
// Nunca expõe custo, lucro, fornecedor ou dados de clientes.
import { Router } from 'express';
import express from 'express';
import path from 'node:path';
import { all, getSetting, getSettingJSON, one } from '../db.js';
import { publicBrand } from './brand.js';
import { wrap } from '../util.js';
import { modelRank, priceBook, serviceLabel } from '../wa-bot.js';

/** Só os dígitos do WhatsApp, com o 55 do Brasil quando faltar (formato do wa.me). */
export function waNumber(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (!d) return '';
  return d.length === 10 || d.length === 11 ? `55${d}` : d;
}

export function catalogData() {
  const store = {
    name: getSetting('store_name') || 'Adega',
    tagline: getSetting('store_tagline') || '',
    instagram: getSetting('store_instagram') || '',
    address: getSetting('store_address') || '',
    brand: publicBrand(),
  };
  if (getSetting('catalog_enabled') !== '1') return { enabled: false, store };
  const mode = getSetting('catalog_mode') === 'todos' ? 'todos' : 'estoque';
  const showQty = getSetting('catalog_show_qty') === '1';
  const rows = all(`SELECT v.id, p.id AS product_id, (SELECT version FROM product_photos ph WHERE ph.product_id = p.id) AS photo_v, b.name AS brand, p.name AS product, s.label AS size, s.ml, c.name AS category, c.sort AS csort,
      v.sale_price AS price, v.qty
    FROM variants v JOIN products p ON p.id = v.product_id JOIN brands b ON b.id = p.brand_id
    JOIN sizes s ON s.id = v.size_id JOIN categories c ON c.id = p.category_id
    WHERE v.active = 1 AND p.active = 1 AND v.sale_price > 0 ${mode === 'estoque' ? 'AND v.qty > 0' : ''}
    ORDER BY c.sort, c.name, b.name, p.name, s.ml`);
  const items = rows.map(r => {
    const available = r.qty > 0;
    return {
      id: r.id, product_id: r.product_id, photo_v: r.photo_v || null, brand: r.brand, product: r.product, size: r.size, category: r.category, price: r.price, available,
      low: available && r.qty <= 2, ...(showQty && available ? { qty: r.qty } : {}),
      ...(showQty && available ? { max: r.qty } : {}),
    };
  });
  return {
    enabled: true,
    store,
    whatsapp: waNumber(getSetting('catalog_whatsapp') || getSetting('store_phone')),
    message: getSetting('catalog_message') || '',
    delivery: getSetting('catalog_delivery') || 'ambos',
    payments: getSettingJSON('payment_methods') || [],
    mode,
    items,
    updated_at: new Date().toISOString(),
  };
}

/** Rota JSON do catálogo (montada antes do login no sistema e também no servidor público). */
export const catalogApi = Router();
catalogApi.get('/', wrap((_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(catalogData());
}));
// Foto do produto (pública: aparece no catálogo). ?v= muda quando a foto muda, então pode ficar em cache.
catalogApi.get('/foto/:id', wrap((req, res) => {
  const ph = one('SELECT mime, data, version FROM product_photos WHERE product_id = ?', Number(req.params.id));
  if (!ph) return res.status(404).end();
  res.set('Cache-Control', req.query.v === ph.version ? 'public, max-age=31536000, immutable' : 'no-cache');
  res.type(ph.mime).send(Buffer.from(ph.data));
}));

// ---------- Página do cliente do LC Cell (consulta de preço, WhatsApp, acompanhamento) ----------
/** Só o valor do conserto ("a partir de", igual ao robô do WhatsApp). Nunca custo, fornecedor ou mão de obra. */
export function cellSiteData() {
  const { book, services } = priceBook();
  const models = [...book.values()].sort((a, b) => modelRank(a.model) - modelRank(b.model)).map(e => ({
    model: e.model,
    prices: Object.fromEntries([...e.svcs.entries()].map(([svc, v]) => [svc, { std: v.std, oled: v.oled }])),
  }));
  const warranty = Math.max(0, ...[...book.values()].flatMap(e => [...e.svcs.values()].map(v => Number(v.warranty) || 0))) || null;
  return {
    store: {
      name: getSetting('cell_name') || 'LC Cell', tagline: getSetting('cell_tagline') || '', address: getSetting('cell_address') || '',
      phone: getSetting('cell_wa_number') || getSetting('cell_phone') || '',
      whatsapp: waNumber(getSetting('cell_wa_number') || getSetting('cell_phone')),
      instagram: getSetting('cell_instagram') || '', hours: getSetting('cell_hours') || '',
    },
    warranty_days: warranty,
    services: services.map(name => ({ name, label: serviceLabel(name) })),
    models,
    updated_at: new Date().toISOString(),
  };
}
export const cellSiteApi = Router();
cellSiteApi.get('/', wrap((_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(cellSiteData());
}));
// Pedido feito na página local (no site online o pedido vai para o Supabase e o sistema busca de lá).
const hits = new Map(); // ip -> [horários]: no máximo 8 pedidos a cada 10 minutos por endereço
cellSiteApi.post('/pedido', express.json({ limit: '16kb' }), wrap(async (req, res) => {
  const ip = req.ip || '';
  const now = Date.now();
  const list = (hits.get(ip) || []).filter(t => now - t < 10 * 60e3);
  if (list.length >= 8) return res.status(429).json({ error: 'Muitos pedidos seguidos. Tente de novo em alguns minutos.' });
  if (req.body?.website) return res.json({ ok: true }); // campo escondido: robô de spam
  const { cleanRequest, saveRequest } = await import('../site-sync.js');
  const r = cleanRequest(req.body || {});
  if (!r) return res.status(400).json({ error: 'Confira o nome, o WhatsApp (com DDD), o modelo e o conserto.' });
  list.push(now); hits.set(ip, list);
  saveRequest(r, { source: 'local' });
  res.json({ ok: true });
}));

// ---------- Acompanhamento da OS pelo cliente (link com código secreto) ----------
const OS_STEPS = ['orcamento', 'aprovado', 'em_conserto', 'pronto', 'entregue'];
const OS_LABEL = { orcamento: 'Orçamento', aprovado: 'Aprovado', em_conserto: 'Em conserto', pronto: 'Pronto para retirada', entregue: 'Entregue', cancelado: 'Cancelado' };

/** Dados da OS que o cliente pode ver: sem custo da peça, lucro, IMEI, telefone ou sobrenome. */
export function osPublicData(token) {
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(String(token || ''))) return null;
  const o = one(`SELECT id, customer, device_model, device_color, defect, status, source, subtotal, discount, total, amount_charged,
      payment_method, installments, warranty_days, created_at, updated_at, ready_at, delivered_at, canceled_at
    FROM repair_orders WHERE public_token = ?`, token);
  if (!o) return null;
  const items = all('SELECT description, price, warranty_days FROM repair_items WHERE order_id = ? ORDER BY id', o.id);
  let warrantyUntil = null;
  if (o.status === 'entregue' && o.delivered_at && o.warranty_days) {
    const d = new Date(`${o.delivered_at.slice(0, 10)}T12:00:00`);
    d.setDate(d.getDate() + o.warranty_days);
    warrantyUntil = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  return {
    store: {
      name: getSetting('cell_name') || 'LC Cell', tagline: getSetting('cell_tagline') || '', address: getSetting('cell_address') || '',
      phone: getSetting('cell_phone') || '', whatsapp: waNumber(getSetting('cell_phone')), instagram: getSetting('cell_instagram') || '',
      terms: getSetting('cell_terms') || '',
    },
    os: {
      number: String(o.id).padStart(6, '0'), status: o.status, status_label: OS_LABEL[o.status] || o.status,
      steps: OS_STEPS.map(s => ({ key: s, label: OS_LABEL[s] })),
      first_name: String(o.customer || '').trim().split(/\s+/)[0] || '',
      device_model: o.device_model, device_color: o.device_color, defect: o.defect, quick: o.source === 'rapido',
      items, subtotal: o.subtotal, discount: o.discount, total: o.total,
      paid: o.status === 'entregue' ? (o.amount_charged ?? o.total) : null,
      payment: o.status === 'entregue' ? `${o.payment_method || ''}${o.installments > 1 ? ` ${o.installments}x` : ''}` : null,
      warranty_days: o.warranty_days, warranty_until: warrantyUntil,
      created_at: o.created_at, updated_at: o.updated_at || o.created_at, ready_at: o.ready_at, delivered_at: o.delivered_at, canceled_at: o.canceled_at,
    },
  };
}
export const osApi = Router();
osApi.get('/:token', wrap((req, res) => {
  res.set('Cache-Control', 'no-store');
  const data = osPublicData(req.params.token);
  if (!data) return res.status(404).json({ error: 'Ordem de serviço não encontrada. Confira o link que você recebeu.' });
  res.json(data);
}));

const SECURITY = (_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self'; connect-src 'self'; frame-ancestors 'none'");
  next();
};

/**
 * Servidor só do catálogo (porta própria). É este que pode ir para a internet: ele não tem login,
 * vendas, custos nem nenhuma outra rota do sistema.
 */
export function createStoreApp(root, brandRouter) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use(SECURITY);
  app.use('/api/loja', catalogApi);
  app.use('/api/os', osApi);
  app.use('/api/lc', cellSiteApi);
  // Só o logo (GET) da marca
  app.get('/api/brand/logo', (req, res, next) => { req.url = '/logo'; brandRouter(req, res, next); });
  app.use('/vendor/fonts', express.static(path.join(root, 'node_modules/@fontsource-variable/plus-jakarta-sans/files')));
  const dir = path.join(root, 'public/loja');
  app.get(['/loja.css', '/loja.js'], (req, res) => res.sendFile(path.join(dir, req.path)));
  // Acompanhamento da OS: /os/<código>
  const osDir = path.join(root, 'public/acompanhar');
  app.get(['/acompanhar/acompanhar.css', '/acompanhar/acompanhar.js'], (req, res) => res.sendFile(path.join(osDir, path.basename(req.path))));
  // Página do cliente do LC Cell: /lc/
  const lcDir = path.join(root, 'public/lc');
  app.get(['/lc/lc.css', '/lc/lc.js'], (req, res) => res.sendFile(path.join(lcDir, path.basename(req.path))));
  app.get(['/lc', '/lc/'], (_req, res) => res.sendFile(path.join(lcDir, 'index.html')));
  app.get('/js/brand.js', (_req, res) => res.sendFile(path.join(root, 'public/js/brand.js')));
  app.get(['/os/:token', '/acompanhar/', '/acompanhar'], (_req, res) => res.sendFile(path.join(osDir, 'index.html')));
  app.get(['/', '/index.html'], (_req, res) => res.sendFile(path.join(dir, 'index.html')));
  app.use((_req, res) => res.status(404).type('text').send('Página não encontrada.'));
  return app;
}
