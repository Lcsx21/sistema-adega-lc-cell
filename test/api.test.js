import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-test-'));
process.env.DATA_DIR = dir;
process.env.PRICE_BOT_PAUSE_MS = '0';
const { openDb, closeDb } = await import('../src/db.js');
const { createApp } = await import('../server.js');

const round = n => Math.round(n * 100) / 100;
let server;
let base;
let cookie = '';

async function api(method, url, body, { cookieOverride } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'gestao-bebidas', Cookie: cookieOverride ?? cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.get('set-cookie');
  if (set && cookieOverride === undefined) cookie = set.split(';')[0];
  const type = res.headers.get('content-type') || '';
  return { status: res.status, data: type.includes('json') ? await res.json() : await res.arrayBuffer() };
}

const variantId = async (q, ml) => {
  const { data } = await api('GET', `/api/variants?q=${encodeURIComponent(q)}`);
  const v = data.find(x => x.ml === ml);
  assert.ok(v, `variante ${q} ${ml} encontrada`);
  return v.id;
};

before(async () => {
  openDb();
  server = createApp().listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); closeDb(); fs.rmSync(dir, { recursive: true, force: true }); });

test('configuração inicial e login', async () => {
  let r = await api('GET', '/api/auth/status');
  assert.equal(r.data.needsSetup, true);
  r = await api('GET', '/api/variants');
  assert.equal(r.status, 401);
  r = await api('POST', '/api/auth/setup', { name: 'Dono', username: 'admin', password: 'segredo1' });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.role, 'admin');
  r = await api('POST', '/api/auth/setup', { name: 'X', username: 'y', password: 'segredo1' });
  assert.equal(r.status, 409);
});

test('requisição de alteração sem cabeçalho do app é recusada', async () => {
  const res = await fetch(base + '/api/brands', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: '{"name":"X"}' });
  assert.equal(res.status, 403);
});

test('catálogo inicial tem volumes específicos por produto', async () => {
  const { data } = await api('GET', '/api/products?q=Blue Label');
  assert.equal(data.length, 1);
  assert.deepEqual(data[0].variants.map(v => v.ml), [750]);
});

test('códigos SKU: só números, únicos, gerados em sequência também para produtos novos', async () => {
  let { data: all } = await api('GET', '/api/variants');
  assert.ok(all.length > 50 && all.every(v => v.sku), 'todo item do catálogo inicial tem código');
  assert.equal(new Set(all.map(v => v.sku.toUpperCase())).size, all.length, 'códigos não se repetem');
  assert.ok(all.every(v => /^\d+$/.test(v.sku)), 'códigos só com números');
  const maxSku = Math.max(...all.map(v => Number(v.sku)));
  assert.equal(Math.min(...all.map(v => Number(v.sku))), 10001);
  assert.equal(maxSku, 10000 + all.length);
  const cat = (await api('GET', '/api/categories')).data[0].id;
  const s750 = (await api('GET', '/api/sizes')).data.find(s => s.ml === 750).id;
  // produto novo de marca existente usa o mesmo prefixo
  let r = await api('POST', '/api/products', { category_id: cat, brand_name: 'Johnnie Walker', name: 'Aged 18 anos', variants: [{ size_id: s750 }] });
  assert.equal(r.status, 200);
  assert.equal(r.data.variants[0].sku, String(maxSku + 1));
  // código repetido é recusado
  r = await api('POST', '/api/products', { category_id: cat, brand_name: 'Teste', name: 'X', variants: [{ size_id: s750, sku: '10001' }] });
  assert.equal(r.status, 409);
  // código informado é mantido; apagar o código gera um novo
  const id = all.find(v => v.full_name === 'Johnnie Walker Red Label 1 litro').id;
  r = await api('PUT', `/api/variants/${id}`, { sku: 'MEU-001' });
  assert.equal(r.status, 400, 'símbolo é recusado');
  r = await api('PUT', `/api/variants/${id}`, { sku: 'MEU001' });
  assert.equal(r.data.sku, 'MEU001');
  r = await api('PUT', `/api/variants/${id}`, { sku: '' });
  assert.equal(r.data.sku, String(maxSku + 2));
});

test('compra: 10 Red Label 1L a R$ 95 = R$ 950 e entra no estoque', async () => {
  const vid = await variantId('Red Label', 1000);
  const r = await api('POST', '/api/purchases', { purchase_date: '2026-12-01', items: [{ variant_id: vid, qty: 10, unit_price: 95 }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.total, 950);
  assert.equal(r.data.avgPerBottle, 95);
  const v = (await api('GET', '/api/variants?q=Red Label')).data.find(x => x.id === vid);
  assert.equal(v.qty, 10);
  assert.equal(v.avg_cost, 95);
});

test('frete é rateado no custo e o custo médio é ponderado', async () => {
  const vid = await variantId('Red Label', 1000);
  // 10 garrafas a 100 + 20 de frete => custo efetivo 102. Médio: (10*95 + 10*102)/20 = 98.5
  const r = await api('POST', '/api/purchases', { purchase_date: '2026-12-02', freight: 20, items: [{ variant_id: vid, qty: 10, unit_price: 100 }] });
  assert.equal(r.data.total, 1020);
  const v = (await api('GET', '/api/variants?q=Red Label')).data.find(x => x.id === vid);
  assert.equal(v.qty, 20);
  assert.equal(v.avg_cost, 98.5);
});

test('venda: 3 Black Label 1L, custo 150, venda 210 => lucro 180', async () => {
  const vid = await variantId('Black Label', 1000);
  await api('POST', '/api/purchases', { purchase_date: '2026-12-03', items: [{ variant_id: vid, qty: 5, unit_price: 150 }] });
  const r = await api('POST', '/api/sales', { payment_method: 'Pix', sale_date: '2026-12-04T15:30', items: [{ variant_id: vid, qty: 3, unit_price: 210 }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.total, 630);
  assert.equal(r.data.cogs, 450);
  assert.equal(r.data.gross_profit, 180);
  assert.equal(r.data.stockAfter[0].qty, 2);
});

test('lucro usa o custo médio, não o preço da última compra', async () => {
  const vid = await variantId('Red Label', 1000);
  const r = await api('POST', '/api/sales', { payment_method: 'Dinheiro', sale_date: '2026-12-05T10:00', items: [{ variant_id: vid, qty: 2, unit_price: 130 }] });
  assert.equal(r.data.cogs, 197); // 2 × 98,50
  assert.equal(r.data.gross_profit, 63);
});

test('modo "autorizar": venda sem estoque exige autorização de administrador', async () => {
  assert.equal((await api('PUT', '/api/settings', { negative_stock_mode: 'autorizar' })).status, 200);
  const vid = await variantId('Blue Label', 750);
  let r = await api('POST', '/api/sales', { payment_method: 'Pix', items: [{ variant_id: vid, qty: 1, unit_price: 1500 }] });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'ESTOQUE_INSUFICIENTE');
  r = await api('POST', '/api/sales', { payment_method: 'Pix', items: [{ variant_id: vid, qty: 1, unit_price: 1500 }], authorization: { username: 'admin', password: 'errada' } });
  assert.equal(r.status, 409);
  r = await api('POST', '/api/sales', { payment_method: 'Pix', items: [{ variant_id: vid, qty: 1, unit_price: 1500 }], authorization: { username: 'admin', password: 'segredo1' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.stockAfter[0].qty, -1);
  // Cancela para não afetar os demais testes
  r = await api('POST', `/api/sales/${r.data.id}/cancel`, { reason: 'teste' });
  assert.equal(r.status, 200);
  assert.equal((await api('PUT', '/api/settings', { negative_stock_mode: 'auto' })).status, 200);
});

test('modo padrão: venda sem estoque registra a entrada automática e o estoque não fica negativo', async () => {
  const vid = await variantId('Blue Label', 750);
  const r = await api('POST', '/api/sales', { payment_method: 'Pix', items: [{ variant_id: vid, qty: 2, unit_price: 1500, unit_cost: 1000 }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.stockAfter[0].qty, 0);
  assert.deepEqual(r.data.autoEntries.map(e => e.qty), [2]);
  assert.equal(r.data.cogs, 2000);
  assert.equal(r.data.gross_profit, 1000);
  const mov = (await api('GET', `/api/stock/movements?variant_id=${vid}`)).data;
  assert.ok(mov.some(m => m.type === 'entrada_venda' && m.qty === 2 && m.unit_cost === 1000));
  assert.ok(mov.every(m => m.qty_after >= 0 || m.type !== 'entrada_venda'));
  // Cancelar desfaz a venda e a entrada automática: volta ao saldo anterior (zero)
  await api('POST', `/api/sales/${r.data.id}/cancel`, { reason: 'teste' });
  const v = (await api('GET', '/api/variants?q=Blue Label')).data.find(x => x.id === vid);
  assert.equal(v.qty, 0);
});

test('desconto, cancelamento e devolução ao estoque', async () => {
  const vid = await variantId('Black Label', 1000);
  const r = await api('POST', '/api/sales', { payment_method: 'Pix', discount: 20, items: [{ variant_id: vid, qty: 2, unit_price: 210 }] });
  assert.equal(r.data.total, 400);
  assert.equal(r.data.gross_profit, 100);
  let v = (await api('GET', '/api/variants?q=Black Label')).data.find(x => x.id === vid);
  assert.equal(v.qty, 0);
  await api('POST', `/api/sales/${r.data.id}/cancel`, { reason: 'cliente desistiu' });
  v = (await api('GET', '/api/variants?q=Black Label')).data.find(x => x.id === vid);
  assert.equal(v.qty, 2);
  assert.equal(v.avg_cost, 150);
});

test('custo informado na venda define o lucro sem alterar o custo médio do estoque', async () => {
  const vid = await variantId('Black Label', 1000);
  const r = await api('POST', '/api/sales', { payment_method: 'Pix', items: [{ variant_id: vid, qty: 1, unit_price: 210, unit_cost: 120 }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.cogs, 120);
  assert.equal(r.data.gross_profit, 90);
  const sale = (await api('GET', `/api/sales/${r.data.id}`)).data;
  assert.equal(sale.items[0].unit_cost, 120);
  assert.equal(sale.items[0].cost_manual, 1);
  let v = (await api('GET', '/api/variants?q=Black Label')).data.find(x => x.id === vid);
  assert.equal(v.qty, 1);
  assert.equal(v.avg_cost, 150);
  // Cancelada, a garrafa volta pelo custo com que saiu do estoque (150), não pelo informado
  await api('POST', `/api/sales/${r.data.id}/cancel`, { reason: 'teste' });
  v = (await api('GET', '/api/variants?q=Black Label')).data.find(x => x.id === vid);
  assert.equal(v.qty, 2);
  assert.equal(v.avg_cost, 150);
  const bad = await api('POST', '/api/sales', { payment_method: 'Pix', items: [{ variant_id: vid, qty: 1, unit_price: 210, unit_cost: -5 }] });
  assert.equal(bad.status, 400);
});

test('regularização zera estoque negativo deixado por vendas antigas', async () => {
  const vid = await variantId('Gold Label', 750);
  await api('PUT', '/api/settings', { negative_stock_mode: 'autorizar' });
  const s = await api('POST', '/api/sales', { payment_method: 'Pix', items: [{ variant_id: vid, qty: 3, unit_price: 400, unit_cost: 250 }], authorization: { self: true } });
  assert.equal(s.data.stockAfter[0].qty, -3);
  await api('PUT', '/api/settings', { negative_stock_mode: 'auto' });
  const r = await api('POST', '/api/stock/regularize', {});
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.items.map(i => [i.variant_id, i.qty]), [[vid, 3]]);
  let v = (await api('GET', '/api/variants?q=Gold Label')).data.find(x => x.id === vid);
  assert.equal(v.qty, 0);
  assert.equal(v.avg_cost, 250);
  // A venda continua com o mesmo lucro, e cancelá-la desfaz a entrada da regularização
  const sale = (await api('GET', `/api/sales/${s.data.id}`)).data;
  assert.equal(sale.gross_profit, 450);
  await api('POST', `/api/sales/${s.data.id}/cancel`, { reason: 'teste' });
  v = (await api('GET', '/api/variants?q=Gold Label')).data.find(x => x.id === vid);
  assert.equal(v.qty, 0);
});

test('perda e ajuste geram movimentação e entram no resultado', async () => {
  const vid = await variantId('Red Label', 1000);
  let r = await api('POST', '/api/stock/adjust', { variant_id: vid, type: 'perda', qty: 1, reason: 'garrafa quebrada', date: '2026-12-06T09:00' });
  assert.equal(r.status, 200);
  assert.equal(r.data.qty, 17);
  r = await api('POST', '/api/stock/adjust', { variant_id: vid, type: 'perda', qty: 100, reason: 'x' });
  assert.equal(r.status, 409);
  const mov = (await api('GET', `/api/stock/movements?variant_id=${vid}`)).data;
  assert.deepEqual(mov.map(m => m.type), ['perda', 'venda', 'compra', 'compra']);
});

test('financeiro: faturamento, CMV, despesas e lucro líquido', async () => {
  await api('POST', '/api/expenses', { expense_date: '2026-12-10', category: 'Energia', description: 'Conta de luz', amount: 50 });
  const { data } = await api('GET', '/api/finance/summary?from=2026-12-01&to=2026-12-31');
  const p = data.pnl;
  assert.equal(p.revenue, 630 + 260);
  assert.equal(p.cogs, 450 + 197);
  assert.equal(p.gross_profit, 243);
  assert.equal(p.expenses, 50);
  assert.equal(p.losses, 98.5);
  assert.equal(p.net_profit, 243 - 50 - 98.5);
  assert.equal(p.purchased_total, 950 + 1020 + 750);
  assert.ok(data.byBrand.find(b => b.name === 'Johnnie Walker'));
});

test('cancelamento de compra: bloqueado se as garrafas já saíram; senão estorna pelo custo de entrada', async () => {
  const list = (await api('GET', '/api/purchases?from=2026-12-01&to=2026-12-31')).data;
  const black = list.find(p => p.purchase_date === '2026-12-03'); // 5 compradas, 2 em estoque
  let r = await api('POST', `/api/purchases/${black.id}/cancel`, { reason: 'erro' });
  assert.equal(r.status, 409);
  const first = list.find(p => p.purchase_date === '2026-12-01');
  r = await api('POST', `/api/purchases/${first.id}/cancel`, { reason: 'erro' });
  assert.equal(r.status, 200); // há 17 em estoque, cabe estornar 10
  const v = (await api('GET', '/api/variants?q=Red Label')).data.find(x => x.ml === 1000);
  assert.equal(v.qty, 7);
  // Valor restante = 17 × 98,50 − 10 × 95 = 724,50 → 7 garrafas a 103,50
  assert.equal(v.avg_cost, 103.5);
});

test('dashboard e relatórios (JSON, PDF, Excel)', async () => {
  let r = await api('GET', '/api/dashboard');
  assert.equal(r.status, 200);
  assert.equal(r.data.series.month.length, 12);
  r = await api('GET', '/api/reports/dre?from=2026-12-01&to=2026-12-31');
  assert.equal(r.status, 200);
  r = await api('GET', '/api/reports/vendas/export?format=pdf&from=2026-12-01&to=2026-12-31');
  assert.equal(r.status, 200);
  assert.equal(Buffer.from(r.data).subarray(0, 4).toString(), '%PDF');
  r = await api('GET', '/api/reports/estoque/export?format=xlsx');
  assert.equal(r.status, 200);
  assert.equal(Buffer.from(r.data).subarray(0, 2).toString(), 'PK');
});

test('permissões: vendedor vende mas não vê custos nem financeiro', async () => {
  await api('POST', '/api/users', { name: 'Ana', username: 'ana', password: 'senha123', role: 'vendedor' });
  const admin = cookie;
  const res = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'gestao-bebidas' }, body: JSON.stringify({ username: 'ana', password: 'senha123' }) });
  const sc = res.headers.get('set-cookie').split(';')[0];
  const opt = { cookieOverride: sc };
  let r = await api('GET', '/api/finance/summary', null, opt);
  assert.equal(r.status, 403);
  r = await api('GET', '/api/variants?q=Red Label', null, opt);
  assert.equal(r.status, 200);
  assert.equal(r.data[0].avg_cost, undefined);
  r = await api('GET', '/api/users', null, opt);
  assert.equal(r.status, 403);
  cookie = admin;
  const audit = (await api('GET', '/api/audit')).data;
  assert.ok(audit.some(a => a.entity === 'venda' && a.user_name === 'Dono'));
});

test('identidade: estilos de logo e banner, imagem própria validada e servida', async () => {
  let r = await api('PUT', '/api/settings', { logo_style: 'brasao', banner_style: 'barris', logo_initials: 'lc' });
  assert.equal(r.status, 200);
  r = await api('GET', '/api/settings');
  assert.equal(r.data.logo_style, 'brasao');
  assert.equal(r.data.logo_initials, 'LC');
  assert.equal(r.data.logo_v, '');
  assert.equal((await api('PUT', '/api/settings', { logo_style: 'nada' })).status, 400);
  assert.equal((await api('PUT', '/api/settings', { logo_initials: 'ABCD' })).status, 400);
  assert.equal((await api('PUT', '/api/settings', { banner_style: 'imagem' })).status, 400, 'sem foto enviada');
  assert.equal((await api('PUT', '/api/brand/logo', { image: 'data:image/png;base64,' + Buffer.from('<svg/>').toString('base64') })).status, 400, 'conteúdo que não é PNG');
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082', 'hex');
  r = await api('PUT', '/api/brand/logo', { image: 'data:image/png;base64,' + png.toString('base64') });
  assert.equal(r.status, 200);
  const st = await api('GET', '/api/auth/status');
  assert.equal(st.data.brand.logoStyle, 'imagem');
  assert.equal(st.data.brand.logoV, r.data.v);
  const img = await fetch(base + '/api/brand/logo?v=' + r.data.v);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), png);
  assert.equal((await api('GET', '/api/settings')).data.logo_image, undefined, 'imagem não vem nas configurações');
  assert.equal((await api('DELETE', '/api/brand/logo')).status, 200);
  assert.equal((await api('GET', '/api/settings')).data.logo_style, 'garrafa');
  assert.equal((await fetch(base + '/api/brand/logo')).status, 404);
});

test('preços do mercado: média por loja, comparação, permissões e busca na internet', async () => {
  const id = await variantId('Red Label', 1000);
  await api('PUT', `/api/variants/${id}`, { sale_price: 120 });
  const localDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const today = localDay(new Date());
  const old = localDay(new Date(Date.now() - 200 * 864e5));
  let r = await api('POST', `/api/market/variant/${id}/prices`, { items: [
    { store: 'Adega A', price: 100, seen_at: today },
    { store: 'Adega B', price: '110,00', seen_at: today, location: 'Campinas/SP' },
    { store: 'adega a', price: 90, seen_at: old },
    { store: 'Empório C', price: 300, seen_at: old },
  ] });
  assert.equal(r.status, 200);
  assert.equal(r.data.saved, 4);
  r = await api('GET', `/api/market/variant/${id}`);
  assert.equal(r.data.market.count, 2, 'só preços dos últimos 90 dias, um por loja');
  assert.equal(r.data.market.avg, 105);
  assert.equal(r.data.market.min, 100);
  assert.equal(r.data.market.max, 110);
  assert.equal(r.data.market.diff_pct, 14.29);
  assert.equal(r.data.market.status, 'acima');
  assert.equal(r.data.prices.filter(p => p.old).length, 2);
  // mesma loja com preço mais novo substitui o anterior na média
  await api('POST', `/api/market/variant/${id}/prices`, { store: 'ADEGA B', price: 130, seen_at: today });
  r = await api('GET', '/api/market?show=compared');
  const row = r.data.items.find(i => i.id === id);
  assert.equal(row.market.count, 2);
  assert.equal(row.market.status, 'na_media', 'média 115 contra 120: +4,35%');
  assert.equal((await api('POST', `/api/market/variant/${id}/prices`, { store: '', price: 10 })).status, 400);
  assert.equal((await api('POST', `/api/market/variant/${id}/prices`, { store: 'X', price: 0 })).status, 400);
  assert.equal((await api('POST', `/api/market/variant/${id}/prices`, { store: 'X', price: 10, url: 'javascript:alert(1)' })).status, 400);
  assert.equal((await api('POST', `/api/market/variant/${id}/prices`, { store: 'X', price: 10, seen_at: '2999-01-01' })).status, 400);
  const del = (await api('GET', `/api/market/variant/${id}`)).data.prices.find(p => p.store === 'Empório C');
  assert.equal((await api('DELETE', `/api/market/prices/${del.id}`)).status, 200);

  // vendedor não acessa
  const admin = cookie;
  const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'gestao-bebidas' }, body: JSON.stringify({ username: 'ana', password: 'senha123' }) });
  const opt = { cookieOverride: login.headers.get('set-cookie').split(';')[0] };
  assert.equal((await api('GET', '/api/market', null, opt)).status, 403);
  cookie = admin;

  // busca na internet: sem chave, recusa; com chave, lê o Google Shopping (resposta simulada)
  assert.equal((await api('POST', '/api/market/search', { variant_id: id, source: 'google' })).status, 400);
  assert.equal((await api('PUT', '/api/market/config', { serpapi_key: 'abc' })).status, 400);
  assert.equal((await api('PUT', '/api/market/config', { serpapi_key: 'a'.repeat(64) })).status, 200);
  assert.equal((await api('GET', '/api/market/config')).data.masked, '••••••••aaaa');
  const realFetch = globalThis.fetch;
  let asked = null;
  globalThis.fetch = async (url, o) => {
    if (String(url).startsWith('https://serpapi.com/')) {
      asked = new URL(String(url));
      return new Response(JSON.stringify({ shopping_results: [
        { title: 'Whisky Johnnie Walker Red Label 1L', source: 'Loja Um', extracted_price: 99.9, product_link: 'https://exemplo.com/1' },
        { title: 'Johnnie Walker Red Label 1 Litro', source: 'Loja Dois', extracted_price: 104.5, link: 'https://exemplo.com/2' },
        { title: 'Whisky Johnnie Walker Red Label 750ml', source: 'Loja Três', extracted_price: 79.9 },
        { title: 'Kit 2 Whisky Johnnie Walker Red Label 1L', source: 'Loja Quatro', extracted_price: 189.9 },
        { title: 'Johnnie Walker Black Label 1L', source: 'Loja Cinco', extracted_price: 160 },
        { title: 'Sem preço', source: 'Loja Seis' },
      ] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return realFetch(url, o);
  };
  try {
    r = await api('POST', '/api/market/search', { variant_id: id, source: 'google' });
  } finally { globalThis.fetch = realFetch; }
  assert.equal(r.status, 200);
  assert.equal(asked.searchParams.get('engine'), 'google_shopping');
  assert.equal(asked.searchParams.get('gl'), 'br');
  assert.equal(r.data.results.length, 5, 'resultado sem preço fica de fora');
  assert.deepEqual(r.data.results.map(x => x.likely), [true, true, false, false, false], 'marca só o mesmo produto e volume, sem kits');
  assert.equal((await api('PUT', '/api/market/config', { serpapi_key: '' })).status, 200);
  assert.equal((await api('GET', '/api/market/config')).data.configured, false);

  // Buscapé: sem chave, lê os resultados da página de busca (resposta simulada no formato do site)
  const state = { props: { initialReduxState: { search: { hits: { hits: [
    { type: 'product', name: 'WHISKY JOHNNIE WALKER Red Label 1L', price: 74.2, storeCount: 2, bestOffer: { merchantName: 'Amazon' }, merchants: [{ name: 'Amazon' }], url: '/whisky/whisky-johnnie-walker-red-label-1l' },
    { type: 'offer', name: 'Whisky Johnnie Walker Black Label - 1L', price: 144.33, storeCount: 0, merchants: [{ name: 'Magazine Luiza' }], url: '/lead?oid=1' },
    { type: 'offer', name: 'WHISKY JOHNNIE WALKER RED LABEL - 1L', price: 84.9, merchants: [{ name: 'Fast Shop' }], url: '/lead?oid=2' },
  ] } } } } };
  let askedUrl = '';
  globalThis.fetch = async (url, o) => {
    if (String(url).startsWith('https://www.buscape.com.br/')) {
      askedUrl = String(url);
      return new Response(`<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(state)}</script></html>`, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    return realFetch(url, o);
  };
  try {
    r = await api('POST', '/api/market/search', { variant_id: id });
  } finally { globalThis.fetch = realFetch; }
  assert.equal(r.status, 200);
  assert.equal(r.data.source, 'buscape');
  assert.ok(askedUrl.includes('q=Johnnie%20Walker%20Red%20Label'));
  assert.deepEqual(r.data.results.map(x => [x.store, x.price, x.likely]), [['Amazon', 74.2, true], ['Magazine Luiza', 144.33, false], ['Fast Shop', 84.9, true]]);
  assert.equal(r.data.results[0].url, 'https://www.buscape.com.br/whisky/whisky-johnnie-walker-red-label-1l');
});

test('recibo: dados da loja e formato validados', async () => {
  let r = await api('PUT', '/api/settings', { store_document: '12.345.678/0001-90', store_phone: '(11) 99999-0000', store_address: 'Rua A, 10 - Centro', store_instagram: '@adegadolc', receipt_footer: 'Volte sempre!', receipt_format: 'a4' });
  assert.equal(r.status, 200);
  r = await api('GET', '/api/settings');
  assert.equal(r.data.store_instagram, 'adegadolc', 'sem @');
  assert.equal(r.data.receipt_format, 'a4');
  assert.equal(r.data.receipt_footer, 'Volte sempre!');
  assert.equal((await api('PUT', '/api/settings', { receipt_format: 'carta' })).status, 400);
  assert.equal((await api('PUT', '/api/settings', { store_instagram: 'adega do lc' })).status, 400);
  assert.equal((await api('PUT', '/api/settings', { receipt_footer: 'x'.repeat(201) })).status, 400);
});

test('clientes: código por cliente e compras numeradas por cliente', async () => {
  const vid = await variantId('Red Label', 1000);
  const sell = extra => api('POST', '/api/sales', { payment_method: 'Pix', items: [{ variant_id: vid, qty: 1, unit_price: 100 }], ...extra });
  let r = await sell({ customer: 'Maria Souza' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const maria = r.data.customer;
  assert.equal(maria.code, 1, 'primeiro cliente recebe o código 1');
  assert.equal(maria.seq, 1);
  r = await sell({ customer: '  maria souza ' });
  assert.equal(r.data.customer.id, maria.id, 'mesmo nome = mesmo cliente');
  assert.equal(r.data.customer.seq, 2);
  const second = r.data.id;
  r = await sell({ customer: 'João Lima' });
  assert.equal(r.data.customer.code, 2, 'cliente novo recebe o próximo código');
  assert.equal(r.data.customer.seq, 1, 'cada cliente tem a própria numeração');
  r = await sell({});
  assert.equal(r.data.customer, null, 'venda sem cliente continua possível');

  // Cancelar não reaproveita o número da compra
  await api('POST', `/api/sales/${second}/cancel`, { reason: 'teste' });
  r = await sell({ customer_id: maria.id, customer: 'qualquer' });
  assert.equal(r.data.customer.seq, 3);
  assert.equal(r.data.customer.name, 'Maria Souza');
  const sale = (await api('GET', `/api/sales/${r.data.id}`)).data;
  assert.equal(sale.customer_code, 1);
  assert.equal(sale.customer_seq, 3);
  assert.equal(sale.customer, 'Maria Souza');
  r = await api('GET', '/api/sales?q=1');
  assert.ok(r.data.some(x => x.customer_id === maria.id), 'busca pelo código do cliente');

  // Cadastro direto
  assert.equal((await api('POST', '/api/customers', { name: '' })).status, 400);
  assert.equal((await api('POST', '/api/customers', { name: 'Pedro', document: '123' })).status, 400);
  r = await api('POST', '/api/customers', { name: 'Pedro', document: '529.982.247-25', phone: '(19) 90000-0000' });
  assert.equal(r.data.code, 3);
  const pedro = r.data.id;
  const list = (await api('GET', '/api/customers?q=Maria')).data;
  assert.equal(list.length, 1);
  assert.equal(list[0].purchases, 2, 'só compras ativas contam no total');
  assert.equal(list[0].total_spent, 200);
  const det = (await api('GET', `/api/customers/${maria.id}`)).data;
  assert.deepEqual(det.history.map(h => h.customer_seq), [3, 2, 1]);

  // Excluir só sem vendas; desativado não pode comprar
  assert.equal((await api('DELETE', `/api/customers/${maria.id}`)).status, 409);
  assert.equal((await api('PUT', `/api/customers/${maria.id}`, { active: false })).status, 200);
  assert.equal((await sell({ customer_id: maria.id })).status, 400);
  assert.equal((await api('DELETE', `/api/customers/${pedro}`)).status, 200);
});

test('LC Cell: serviços, ordem de serviço, entrega com taxa do cartão e resultado', async () => {
  let r = await api('GET', '/api/repairs/services');
  assert.equal(r.status, 200);
  const tela = r.data.find(x => x.name === 'Troca de tela');
  const bateria = r.data.find(x => x.name === 'Troca de bateria');
  assert.ok(tela && bateria, 'serviços padrão cadastrados');
  assert.equal(tela.labor, 0, 'mão de obra começa em branco para a loja definir');
  assert.equal((await api('PUT', `/api/repairs/services/${tela.id}`, { labor: 150, warranty_days: 90 })).status, 200);
  assert.equal((await api('PUT', `/api/repairs/services/${bateria.id}`, { labor: 80, warranty_days: 180 })).status, 200);
  assert.equal((await api('PUT', `/api/repairs/services/${tela.id}`, { labor: -1 })).status, 400);
  // Mão de obra sugerida: % da peça com mínimo
  assert.equal(tela.labor_pct, 30, 'padrão de 30% da peça');
  assert.equal((await api('PUT', `/api/repairs/services/${tela.id}`, { labor_pct: 40 })).status, 200);
  assert.equal((await api('PUT', `/api/repairs/services/${tela.id}`, { labor_pct: 600 })).status, 400);
  assert.equal((await api('GET', '/api/repairs/services')).data.find(x => x.id === tela.id).labor_pct, 40);
  assert.equal((await api('GET', '/api/repairs/config')).data.cell_default_labor_pct, 30);
  assert.equal((await api('PUT', '/api/repairs/config', { cell_default_labor_pct: 35 })).status, 200);
  assert.equal((await api('GET', '/api/repairs/config')).data.cell_default_labor_pct, 35);
  r = await api('POST', '/api/repairs/services', { name: 'Tampa traseira', labor_pct: 25, labor: 60 });
  assert.equal(r.status, 200);

  // Taxas da maquininha
  const fees = Array(12).fill(0); fees[0] = 4; fees[2] = 6;
  assert.equal((await api('PUT', '/api/repairs/config', { cell_card_fees: fees, cell_debit_fee: 2, cell_instagram: '@lccell' })).status, 200);
  assert.equal((await api('PUT', '/api/repairs/config', { cell_card_fees: [1, 2] })).status, 400);
  r = await api('GET', '/api/repairs/config');
  assert.equal(r.data.cell_card_fees[2], 6);
  assert.equal(r.data.cell_instagram, 'lccell');
  assert.equal(r.data.cell_name, 'LC Cell');

  // Ordem: tela (peça 450 + mão de obra 150) + bateria (peça 120 + 80) = 800, desconto 20 => 780
  assert.equal((await api('POST', '/api/repairs/orders', { device_model: 'iPhone 13', defect: '', items: [{ service_id: tela.id, part_cost: 1 }] })).status, 400);
  assert.equal((await api('POST', '/api/repairs/orders', { device_model: 'iPhone 13', defect: 'x', items: [] })).status, 400);
  r = await api('POST', '/api/repairs/orders', {
    customer: 'Bruna Alves', customer_phone: '(19) 98888-7777', device_model: 'iPhone 13 Pro', imei: '356789012345678', defect: 'Tela quebrada e bateria fraca',
    discount: 20, items: [{ service_id: tela.id, part_cost: 450, labor: 150 }, { service_id: bateria.id, part_cost: 120, labor: 80 }],
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const os = r.data;
  assert.equal(os.status, 'orcamento');
  assert.equal(os.subtotal, 800);
  assert.equal(os.total, 780);
  assert.equal(os.parts_cost, 570);
  assert.equal(os.warranty_days, 180, 'garantia = a maior entre os serviços');
  assert.ok(os.customer_code > 0, 'cliente novo recebe código');
  const cust = (await api('GET', `/api/customers/${os.customer_id}?biz=cell`)).data;
  assert.equal(cust.phone, '(19) 98888-7777', 'telefone vai para o cadastro do cliente');
  // Clientes separados: o do LC Cell não aparece na adega
  assert.equal((await api('GET', `/api/customers/${os.customer_id}`)).status, 404);
  assert.equal((await api('GET', '/api/customers')).data.some(c => c.id === os.customer_id), false);
  assert.equal((await api('GET', '/api/customers?biz=cell')).data.some(c => c.id === os.customer_id), true);
  assert.equal(cust.code, 1, 'o LC Cell tem numeração própria, começando em 0001');
  assert.equal(cust.purchases, 1, 'no LC Cell o cliente conta serviços');
  assert.equal(cust.history[0].id, os.id);

  // Preço ajustado à mão
  r = await api('PUT', `/api/repairs/orders/${os.id}`, { ...os, customer_id: os.customer_id, items: [{ service_id: tela.id, part_cost: 450, labor: 150, price: 590 }, { service_id: bateria.id, part_cost: 120, labor: 80 }] });
  assert.equal(r.data.total, 770);

  // Situação
  assert.equal((await api('POST', `/api/repairs/orders/${os.id}/status`, { status: 'entregue' })).status, 400, 'entrega só pelo fluxo de entrega');
  r = await api('POST', `/api/repairs/orders/${os.id}/status`, { status: 'pronto' });
  assert.equal(r.data.status, 'pronto');
  assert.ok(r.data.ready_at);

  // Entrega no crédito 3x com a taxa (6%) repassada: 770 / 0,94 = 819,15; taxa 49,15; lucro 770 - 570 = 200
  r = await api('POST', `/api/repairs/orders/${os.id}/deliver`, { payment_method: 'Cartão de crédito', installments: 3, pass_fee: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.status, 'entregue');
  assert.equal(r.data.amount_charged, 819.15);
  assert.equal(r.data.card_fee, 49.15);
  assert.equal(r.data.profit, 200);
  assert.equal((await api('PUT', `/api/repairs/orders/${os.id}`, os)).status, 409, 'entregue não pode ser alterada');

  // Segunda ordem no Pix, sem taxa
  r = await api('POST', '/api/repairs/orders', { customer_id: os.customer_id, device_model: 'iPhone 11', defect: 'Não carrega', status: 'em_conserto', items: [{ description: 'Limpeza do conector', part_cost: 0, labor: 60, warranty_days: 30 }] });
  const os2 = r.data;
  assert.equal(os2.status, 'em_conserto');
  r = await api('POST', `/api/repairs/orders/${os2.id}/deliver`, { payment_method: 'Pix' });
  assert.equal(r.data.amount_charged, 60);
  assert.equal(r.data.profit, 60);

  // Débito com a taxa absorvida: lucro diminui
  r = await api('POST', '/api/repairs/orders', { device_model: 'iPhone XR', defect: 'Botão', items: [{ description: 'Botão power', part_cost: 30, labor: 70 }] });
  const os3 = r.data;
  r = await api('POST', `/api/repairs/orders/${os3.id}/deliver`, { payment_method: 'Cartão de débito', pass_fee: false });
  assert.equal(r.data.amount_charged, 100);
  assert.equal(r.data.card_fee, 2);
  assert.equal(r.data.profit, 68);
  r = await api('POST', `/api/repairs/orders/${os3.id}/cancel`, { reason: 'devolvido' });
  assert.equal(r.data.status, 'cancelado');

  // Resultado: só as entregues e não canceladas
  r = await api('GET', '/api/repairs/summary');
  assert.equal(r.status, 200);
  assert.equal(r.data.cell.orders, 2);
  assert.equal(r.data.cell.revenue, 879.15);
  assert.equal(r.data.cell.profit, 260);
  assert.ok(r.data.adega, 'resultado da adega junto para quem vê o financeiro');
  r = await api('GET', '/api/repairs/orders?status=entregue');
  assert.equal(r.data.length, 2);
  r = await api('GET', '/api/repairs/orders?q=356789');
  assert.equal(r.data[0].id, os.id, 'busca pelo IMEI');

  // Serviço usado não é excluído, só desativado
  r = await api('DELETE', `/api/repairs/services/${tela.id}`);
  assert.equal(r.data.deactivated, true);
  assert.ok(!(await api('GET', '/api/repairs/services')).data.some(x => x.id === tela.id));
  await api('PUT', `/api/repairs/services/${tela.id}`, { active: true });

  // Vendedor: abre ordens, mas não vê lucro nem altera serviços
  const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'gestao-bebidas' }, body: JSON.stringify({ username: 'ana', password: 'senha123' }) });
  const opt = { cookieOverride: login.headers.get('set-cookie').split(';')[0] };
  r = await api('GET', `/api/repairs/orders/${os.id}`, null, opt);
  assert.equal(r.status, 200);
  assert.equal(r.data.profit, undefined);
  assert.equal((await api('PUT', `/api/repairs/services/${bateria.id}`, { labor: 1 }, opt)).status, 403);
  assert.equal((await api('POST', '/api/repairs/orders', { device_model: 'iPhone 12', defect: 'Tela', items: [{ service_id: tela.id, part_cost: 300 }] }, opt)).status, 200);
  r = await api('GET', '/api/repairs/summary', null, opt);
  assert.equal(r.data.cell.profit, undefined);
  assert.equal(r.data.adega, undefined);
});

test('LC Cell: serviço feito separa gasto e lucro, acumula e registra o que foi separado', async () => {
  const before = (await api('GET', '/api/repairs/ledger')).data.all;
  const svc = (await api('GET', '/api/repairs/services')).data.find(x => x.name === 'Troca de bateria');
  // Pix: cobrou 250, peça 120 => lucro 130
  let r = await api('POST', '/api/repairs/quick', { service_id: svc.id, part_cost: 120, charged: 250, payment_method: 'Pix', customer: 'Carla Dias', customer_phone: '19 97777-6666', device_model: 'iPhone 12' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.status, 'entregue');
  assert.equal(r.data.source, 'rapido');
  assert.equal(r.data.profit, 130);
  assert.equal(r.data.parts_cost, 120);
  assert.equal(r.data.amount_charged, 250);
  assert.equal(r.data.items[0].description, 'Troca de bateria');
  assert.equal(r.data.warranty_days, svc.warranty_days);
  const first = r.data.id;
  // Crédito 1x (taxa de 4% sai do lucro): cobrou 100, peça 0 => taxa 4, lucro 96
  r = await api('POST', '/api/repairs/quick', { description: 'Película 3D', charged: 100, payment_method: 'Cartão de crédito', installments: 1 });
  assert.equal(r.data.card_fee, 4);
  assert.equal(r.data.profit, 96);
  assert.equal((await api('POST', '/api/repairs/quick', { description: 'x', charged: 0, payment_method: 'Pix' })).status, 400);
  assert.equal((await api('POST', '/api/repairs/quick', { charged: 50, payment_method: 'Pix' })).status, 400, 'serviço obrigatório');
  assert.equal((await api('POST', '/api/repairs/quick', { description: 'x', charged: 50, payment_method: 'Cheque' })).status, 400);
  assert.equal((await api('POST', '/api/repairs/quick', { description: 'x', charged: 50, payment_method: 'Pix', date: '2999-01-01T10:00' })).status, 400);

  r = await api('GET', '/api/repairs/ledger');
  const a = r.data.all;
  assert.equal(round(a.profit - before.profit), 226, 'lucro acumulado soma os dois serviços');
  assert.equal(round(a.parts_cost - before.parts_cost), 120);
  assert.equal(round(a.revenue - before.revenue), 350);
  assert.ok(r.data.done.some(o => o.id === first));
  assert.ok(r.data.months.length >= 1);

  // Separação para a outra conta
  const bal = a.balance;
  assert.equal((await api('POST', '/api/repairs/transfers', { amount: bal + 1 })).status, 400, 'não separa mais do que o lucro');
  r = await api('POST', '/api/repairs/transfers', { amount: 100, note: 'Pix para a poupança' });
  assert.equal(r.status, 200);
  assert.equal(r.data.balance, round(bal - 100));
  const tid = r.data.id;
  r = await api('GET', '/api/repairs/ledger');
  assert.equal(r.data.all.transferred, round(before.transferred + 100));
  assert.equal(r.data.all.balance, round(bal - 100));
  assert.equal(r.data.transfers[0].note, 'Pix para a poupança');
  // Desfazer devolve o valor para "falta separar", e o registro continua
  assert.equal((await api('POST', `/api/repairs/transfers/${tid}/cancel`)).status, 200);
  assert.equal((await api('POST', `/api/repairs/transfers/${tid}/cancel`)).status, 409);
  r = await api('GET', '/api/repairs/ledger');
  assert.equal(r.data.all.balance, bal);
  assert.ok(r.data.transfers.find(x => x.id === tid).canceled_at);

  // Cancelar um serviço feito tira o lucro do acumulado
  await api('POST', `/api/repairs/orders/${first}/cancel`, { reason: 'lançado errado' });
  r = await api('GET', '/api/repairs/ledger');
  assert.equal(r.data.all.balance, round(bal - 130));

  // Vendedor não vê o lucro acumulado nem separa
  const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'gestao-bebidas' }, body: JSON.stringify({ username: 'ana', password: 'senha123' }) });
  const opt = { cookieOverride: login.headers.get('set-cookie').split(';')[0] };
  assert.equal((await api('GET', '/api/repairs/ledger', null, opt)).status, 403);
  assert.equal((await api('POST', '/api/repairs/transfers', { amount: 1 }, opt)).status, 403);
});

test('notificações: alertas separados por negócio e OS pronta no LC Cell', async () => {
  let r = await api('POST', '/api/repairs/orders', { customer: 'Aviso Teste', device_model: 'iPhone 15', defect: 'Tela', items: [{ description: 'Tela', part_cost: 100, labor: 50 }] });
  assert.equal(r.status, 200);
  const id = r.data.id;
  assert.equal((await api('POST', `/api/repairs/orders/${id}/status`, { status: 'pronto' })).status, 200);
  r = await api('GET', '/api/notifications');
  assert.equal(r.status, 200);
  assert.ok(r.data.items.every(it => it.biz === 'adega' || it.biz === 'cell'), 'todo aviso diz de qual negócio é');
  const it = r.data.items.find(x => x.link === `#/ordens?os=${id}`);
  assert.ok(it, 'OS pronta aparece nas notificações');
  assert.equal(it.biz, 'cell');
  assert.equal(it.type, 'ready');
  assert.match(it.text, /Aviso Teste/);
  assert.equal(it.read, false);
  const find = async () => { const x = await api('GET', '/api/notifications'); return { list: x.data, it: x.data.items.find(y => y.key === it.key) }; };

  // marcar como lida
  assert.equal((await api('POST', '/api/notifications/read', { keys: [it.key] })).status, 200);
  assert.equal((await find()).it.read, true);
  // limpar some com o aviso; restaurar traz de volta
  assert.equal((await api('POST', '/api/notifications/clear', { keys: [it.key] })).status, 200);
  let f = await find();
  assert.equal(f.it, undefined);
  assert.ok(f.list.cleared >= 1);
  assert.equal((await api('POST', '/api/notifications/restore', {})).status, 200);
  assert.ok((await find()).it, 'restaurado');
  assert.equal((await api('POST', '/api/notifications/clear', { keys: [] })).status, 400);
  assert.equal((await api('POST', '/api/notifications/apagar', { keys: [it.key] })).status, 404);
  // limpo, mas a situação muda: o aviso novo volta como não lido
  assert.equal((await api('POST', '/api/notifications/clear', { keys: [it.key] })).status, 200);
  assert.equal((await api('POST', `/api/repairs/orders/${id}/status`, { status: 'orcamento' })).status, 200);
  r = await api('GET', '/api/notifications');
  assert.equal(r.data.items.some(x => x.key === it.key), false);
});

test('adega: cartão de crédito com parcelas, taxa repassada ou lançada nas despesas', async () => {
  const fees = Array(12).fill(0); fees[0] = 4; fees[2] = 6;
  assert.equal((await api('PUT', '/api/settings', { card_fees: fees, debit_fee: 2 })).status, 200);
  assert.equal((await api('PUT', '/api/settings', { card_fees: [1, 2] })).status, 400);
  assert.equal((await api('PUT', '/api/settings', { debit_fee: 80 })).status, 400);
  let st = await api('GET', '/api/settings');
  assert.deepEqual(st.data.card_fees.slice(0, 3), [4, 0, 6]);
  assert.equal(st.data.debit_fee, '2');

  const vid = await variantId('Black Label', 1000);
  await api('POST', '/api/purchases', { purchase_date: '2026-12-11', items: [{ variant_id: vid, qty: 6, unit_price: 100 }] });
  const expenses = async () => (await api('GET', '/api/expenses?from=2026-12-01&to=2026-12-31')).data.filter(e => e.category === 'Taxas de cartão');
  const before = (await expenses()).length;

  // Loja paga a taxa: 3x de 6% sobre 200 = 12 vira despesa; total e lucro bruto da venda não mudam
  let r = await api('POST', '/api/sales', { payment_method: 'Cartão de crédito', installments: 3, pass_fee: false, sale_date: '2026-12-12T10:00', items: [{ variant_id: vid, qty: 1, unit_price: 200 }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.total, 200);
  assert.equal(r.data.card_fee, 12);
  assert.equal(r.data.amount_charged, 200);
  assert.equal(r.data.fee_passed, false);
  const s1 = r.data.id;
  let ex = await expenses();
  assert.equal(ex.length, before + 1);
  assert.equal(ex.find(e => e.sale_id === s1).amount, 12);

  // Repassada: cliente paga 200 / (1 - 6%) = 212,77; nenhuma despesa nova
  r = await api('POST', '/api/sales', { payment_method: 'Cartão de crédito', installments: 3, pass_fee: true, sale_date: '2026-12-12T11:00', items: [{ variant_id: vid, qty: 1, unit_price: 200 }] });
  assert.equal(r.data.total, 200);
  assert.equal(r.data.amount_charged, 212.77);
  assert.equal(r.data.card_fee, 12.77);
  assert.equal((await expenses()).length, before + 1);
  let d = await api('GET', `/api/sales/${r.data.id}`);
  assert.equal(d.data.installments, 3);
  assert.equal(d.data.fee_passed, 1);

  // Débito 2% sem repasse; Pix sem taxa
  r = await api('POST', '/api/sales', { payment_method: 'Cartão de débito', sale_date: '2026-12-12T12:00', items: [{ variant_id: vid, qty: 1, unit_price: 100 }] });
  assert.equal(r.data.card_fee, 2);
  assert.equal(r.data.installments, null);
  r = await api('POST', '/api/sales', { payment_method: 'Pix', installments: 5, pass_fee: true, sale_date: '2026-12-12T13:00', items: [{ variant_id: vid, qty: 1, unit_price: 100 }] });
  assert.equal(r.data.card_fee, 0);
  assert.equal(r.data.installments, null);
  assert.equal(r.data.amount_charged, 100);
  assert.equal((await api('POST', '/api/sales', { payment_method: 'Cartão de crédito', installments: 13, sale_date: '2026-12-12T14:00', items: [{ variant_id: vid, qty: 1, unit_price: 100 }] })).status, 400);

  // Cancelar a venda tira a taxa das despesas
  assert.equal((await api('POST', `/api/sales/${s1}/cancel`, { reason: 'teste' })).status, 200);
  ex = await expenses();
  assert.equal(ex.some(e => e.sale_id === s1), false);
  assert.equal((await api('PUT', '/api/settings', { card_fees: Array(12).fill(0), debit_fee: 0 })).status, 200);
});

test('venda agendada: reserva o estoque, remarca, marca pagamento e é entregue', async () => {
  const vid = await variantId('Black Label', 1000);
  await api('POST', '/api/purchases', { purchase_date: '2026-12-13', items: [{ variant_id: vid, qty: 4, unit_price: 100 }] });
  const qty = async () => (await api('GET', '/api/variants')).data.find(v => v.id === vid).qty;
  const q0 = await qty();
  let r = await api('POST', '/api/sales', { payment_method: 'Pix', scheduled: true, paid: false, customer: 'Cliente Agendado',
    sale_date: '2027-01-15T19:30', items: [{ variant_id: vid, qty: 2, unit_price: 180 }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const id = r.data.id;
  assert.equal(r.data.schedule_status, 'agendada');
  assert.equal(r.data.paid, 0);
  assert.equal(r.data.total, 360);
  const profit0 = r.data.gross_profit;
  assert.equal(await qty(), q0 - 2); // garrafas reservadas (saem do estoque)

  let list = (await api('GET', '/api/sales/scheduled')).data;
  assert.ok(list.some(s => s.id === id && s.customer === 'Cliente Agendado'));
  // Venda normal não aparece nas agendadas
  r = await api('POST', '/api/sales', { payment_method: 'Pix', sale_date: '2026-12-13T10:00', items: [{ variant_id: vid, qty: 1, unit_price: 180 }] });
  assert.equal(r.data.schedule_status, null);
  assert.ok(!(await api('GET', '/api/sales/scheduled')).data.some(s => s.id === r.data.id));
  assert.equal((await api('POST', `/api/sales/${r.data.id}/deliver`, {})).status, 409);

  // Remarcar muda a data da venda e da saída do estoque; valores iguais
  r = await api('POST', `/api/sales/${id}/reschedule`, { sale_date: '2027-01-20T18:00' });
  assert.equal(r.status, 200);
  let d = (await api('GET', `/api/sales/${id}`)).data;
  assert.equal(d.sale_date, '2027-01-20 18:00:00');
  assert.equal(d.total, 360);
  assert.equal((await api('POST', `/api/sales/${id}/reschedule`, {})).status, 400);

  // Pagamento antecipado
  assert.equal((await api('POST', `/api/sales/${id}/paid`, { paid: true })).status, 200);
  assert.equal((await api('GET', `/api/sales/${id}`)).data.paid, 1);

  // Entrega: sai das agendadas e, com move_date, passa para hoje
  r = await api('POST', `/api/sales/${id}/deliver`, { move_date: true });
  assert.equal(r.status, 200);
  d = (await api('GET', `/api/sales/${id}`)).data;
  assert.equal(d.schedule_status, 'entregue');
  assert.ok(d.delivered_at);
  assert.equal(d.sale_date.slice(0, 10), r.data.delivered_at.slice(0, 10));
  assert.equal(d.gross_profit, profit0); // lucro não muda
  assert.ok(!(await api('GET', '/api/sales/scheduled')).data.some(s => s.id === id));
  assert.equal((await api('POST', `/api/sales/${id}/deliver`, {})).status, 409);

  // Cancelar uma agendada devolve as garrafas
  r = await api('POST', '/api/sales', { payment_method: 'Pix', scheduled: true, sale_date: '2027-02-01T12:00', items: [{ variant_id: vid, qty: 1, unit_price: 180 }] });
  const q1 = await qty();
  assert.equal((await api('POST', `/api/sales/${r.data.id}/cancel`, { reason: 'cliente desistiu' })).status, 200);
  assert.equal(await qty(), q1 + 1);
  assert.ok(!(await api('GET', '/api/sales/scheduled')).data.some(s => s.id === r.data.id));
});

test('catálogo online: público, sem custos, só com estoque e preço, e servidor próprio só do catálogo', async () => {
  const anon = url => fetch(base + url).then(async r => ({ status: r.status, data: (r.headers.get('content-type') || '').includes('json') ? await r.json() : await r.text() }));
  assert.equal((await api('PUT', '/api/settings', { catalog_whatsapp: '(21) 98888-7777', catalog_mode: 'estoque', catalog_show_qty: '0', catalog_enabled: '1', catalog_message: 'Entregamos no bairro' })).status, 200);
  assert.equal((await api('PUT', '/api/settings', { catalog_whatsapp: '123' })).status, 400);
  assert.equal((await api('PUT', '/api/settings', { catalog_public_url: 'javascript:alert(1)' })).status, 400);
  assert.equal((await api('PUT', '/api/settings', { catalog_mode: 'tudo' })).status, 400);

  const vid = await variantId('Tanqueray', 750);
  await api('PUT', `/api/variants/${vid}`, { sale_price: 150 });
  await api('POST', '/api/purchases', { purchase_date: '2026-12-14', items: [{ variant_id: vid, qty: 3, unit_price: 90 }] });

  let r = await anon('/api/loja'); // sem login
  assert.equal(r.status, 200);
  assert.equal(r.data.enabled, true);
  assert.equal(r.data.whatsapp, '5521988887777');
  assert.equal(r.data.message, 'Entregamos no bairro');
  const it = r.data.items.find(i => i.id === vid);
  assert.ok(it, 'produto com estoque e preço aparece');
  assert.equal(it.price, 150);
  assert.ok(r.data.items.every(i => i.available && i.price > 0));
  const json = JSON.stringify(r.data);
  for (const k of ['avg_cost', 'cost', 'profit', 'supplier', 'min_stock', '"qty"', '"max"']) assert.ok(!json.includes(k), `não expõe ${k}`);

  // Mostrar quantidade e modo "todos"
  await api('PUT', '/api/settings', { catalog_show_qty: '1', catalog_mode: 'todos' });
  r = await anon('/api/loja');
  assert.equal(r.data.items.find(i => i.id === vid).qty, 3);
  assert.ok(r.data.items.some(i => !i.available) || r.data.items.every(i => i.available));
  assert.ok(r.data.items.every(i => i.price > 0));

  // Fora do ar: só o nome da loja
  await api('PUT', '/api/settings', { catalog_enabled: '0' });
  r = await anon('/api/loja');
  assert.equal(r.data.enabled, false);
  assert.equal(r.data.items, undefined);
  await api('PUT', '/api/settings', { catalog_enabled: '1', catalog_mode: 'estoque', catalog_show_qty: '0' });

  // Página do catálogo abre sem login no sistema
  assert.equal((await anon('/loja/')).status, 200);

  // Servidor público só do catálogo: o resto do sistema não existe nele
  const { createStoreApp } = await import('../src/routes/storefront.js');
  const brand = (await import('../src/routes/brand.js')).default;
  const store = createStoreApp(path.resolve('.'), brand).listen(0);
  await new Promise(ok => store.once('listening', ok));
  const sb = `http://127.0.0.1:${store.address().port}`;
  try {
    assert.equal((await fetch(`${sb}/`)).status, 200);
    assert.equal((await fetch(`${sb}/loja.js`)).status, 200);
    assert.equal((await (await fetch(`${sb}/api/loja`)).json()).enabled, true);
    for (const p of ['/api/sales', '/api/settings', '/api/auth/me', '/api/backups', '/js/app.js', '/index.html/../server.js']) {
      assert.equal((await fetch(`${sb}${p}`)).status, 404, `${p} não existe no catálogo público`);
    }
  } finally { store.close(); }
});

test('fotos dos produtos, lista de reposição, aviso de OS pronta e link de acompanhamento', async () => {
  const anon = url => fetch(base + url);
  // ---- Foto do produto ----
  const vid = await variantId('Tanqueray', 750);
  const v = (await api('GET', `/api/variants?q=Tanqueray`)).data.find(x => x.id === vid);
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  assert.equal((await api('PUT', `/api/products/${v.product_id}/photo`, { data: 'data:image/png;base64,AAAA' })).status, 400, 'conteúdo que não é imagem é recusado');
  assert.equal((await api('PUT', `/api/products/${v.product_id}/photo`, { data: 'data:text/html;base64,PGh0bWw+' })).status, 400);
  let r = await api('PUT', `/api/products/${v.product_id}/photo`, { data: png });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const pv = r.data.photo_v;
  assert.ok(pv);
  let res = await anon(`/api/loja/foto/${v.product_id}?v=${pv}`); // pública, sem login
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.equal((await (await anon('/api/loja')).json()).items.find(i => i.id === vid).photo_v, pv, 'catálogo traz a versão da foto');
  assert.equal((await api('DELETE', `/api/products/${v.product_id}/photo`)).status, 200);
  assert.equal((await anon(`/api/loja/foto/${v.product_id}?v=${pv}`)).status, 404);

  // ---- Lista de reposição ----
  await api('PUT', `/api/variants/${vid}`, { min_stock: 6 });
  r = await api('GET', '/api/stock/restock?days=30&lookback=60');
  assert.equal(r.status, 200);
  const it = r.data.items.find(i => i.id === vid);
  assert.ok(it, 'abaixo do mínimo entra na lista');
  assert.equal(it.reason, 'abaixo do mínimo');
  assert.ok(it.suggest >= 6 - Math.max(0, it.qty), 'sugere ao menos o que falta para o mínimo');
  assert.ok('unit_cost' in it, 'admin vê o último custo');
  assert.ok(r.data.items.every(i => i.suggest > 0));

  // ---- OS: link do cliente e aviso de pronto ----
  r = await api('POST', '/api/repairs/orders', {
    customer: 'Carla Souza Lima', customer_phone: '(21) 97777-6666', device_model: 'iPhone 12', imei: '351234567890123', defect: 'Não carrega',
    items: [{ description: 'Troca do conector de carga', part_cost: 60, labor: 120 }],
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const os = r.data;
  assert.match(os.public_token, /^[A-Za-z0-9_-]{8,40}$/);
  res = await anon(`/api/os/${os.public_token}`);
  assert.equal(res.status, 200);
  const pub = await res.json();
  assert.equal(pub.os.first_name, 'Carla');
  assert.equal(pub.os.status, 'orcamento');
  const txt = JSON.stringify(pub);
  for (const k of ['part_cost', 'parts_cost', 'profit', 'imei', '351234567890123', '97777', 'Souza', 'customer_id', 'fee']) assert.ok(!txt.includes(k), `link público não mostra ${k}`);
  assert.equal((await anon('/api/os/nao-existe-123')).status, 404);
  assert.equal((await anon('/api/os/x')).status, 404);

  assert.equal((await api('POST', `/api/repairs/orders/${os.id}/status`, { status: 'pronto' })).status, 200);
  assert.equal((await api('GET', `/api/repairs/orders/${os.id}`)).data.ready_notified_at, null);
  assert.equal((await api('POST', `/api/repairs/orders/${os.id}/notified`, {})).status, 200);
  assert.ok((await api('GET', `/api/repairs/orders/${os.id}`)).data.ready_notified_at, 'aviso fica registrado');
  assert.equal((await (await anon(`/api/os/${os.public_token}`)).json()).os.status, 'pronto');
  // voltou para conserto: o aviso zera para avisar de novo quando ficar pronto
  assert.equal((await api('POST', `/api/repairs/orders/${os.id}/status`, { status: 'em_conserto' })).status, 200);
  assert.equal((await api('GET', `/api/repairs/orders/${os.id}`)).data.ready_notified_at, null);
  assert.equal((await api('PUT', '/api/repairs/config', { cell_ready_msg: 'Oi {nome}, pronto! {link}' })).status, 200);
  assert.equal((await api('GET', '/api/repairs/config')).data.cell_ready_msg, 'Oi {nome}, pronto! {link}');
});

test('LC Cell: tabela de preços por aparelho calcula mão de obra e valor a cobrar', async () => {
  const svcs = (await api('GET', '/api/repairs/services')).data;
  const tela = svcs.find(s => s.name === 'Troca de tela');
  await api('PUT', `/api/repairs/services/${tela.id}`, { labor: 100, labor_pct: 30 });
  assert.equal((await api('POST', '/api/repairs/prices', { model: '', service_id: tela.id, part_cost: 10 })).status, 400);
  assert.equal((await api('POST', '/api/repairs/prices', { model: 'iPhone 13', service_id: 99999, part_cost: 10 })).status, 400);
  assert.equal((await api('POST', '/api/repairs/prices', { model: 'iPhone 13', service_id: tela.id, part_cost: -1 })).status, 400);
  assert.equal((await api('POST', '/api/repairs/prices', { model: 'iPhone 13', service_id: tela.id, part_cost: 10, url: 'javascript:alert(1)' })).status, 400);
  let r = await api('POST', '/api/repairs/prices', { model: 'iPhone 13', service_id: tela.id, quality: 'Incell', part_cost: 125, supplier: 'X3', url: 'https://x3.example/p' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const inc = r.data.id;
  assert.equal((await api('POST', '/api/repairs/prices', { model: 'iPhone 13', service_id: tela.id, quality: 'Incell', part_cost: 1 })).status, 409, 'linha repetida');
  r = await api('POST', '/api/repairs/prices', { model: 'iPhone 13', service_id: tela.id, quality: 'OLED', part_cost: 400 });
  const oled = r.data.id;
  let list = (await api('GET', '/api/repairs/prices')).data;
  const a = list.find(p => p.id === inc), b = list.find(p => p.id === oled);
  assert.equal(a.labor, 100, 'peça barata: vale o mínimo do serviço');
  assert.equal(a.price, 225);
  assert.equal(b.labor, 120, 'peça cara: 30% da peça');
  assert.equal(b.price, 520);
  assert.equal(a.checked_at.length, 10);
  // mudou a regra do serviço: a tabela recalcula
  await api('PUT', `/api/repairs/services/${tela.id}`, { labor_pct: 40 });
  assert.equal((await api('GET', '/api/repairs/prices')).data.find(p => p.id === oled).labor, 160);
  assert.equal((await api('PUT', `/api/repairs/prices/${inc}`, { part_cost: 130 })).status, 200);
  assert.equal((await api('GET', '/api/repairs/prices')).data.find(p => p.id === inc).part_cost, 130);
  assert.equal((await api('DELETE', `/api/repairs/prices/${oled}`)).status, 200);
  assert.equal((await api('GET', '/api/repairs/prices')).data.some(p => p.id === oled), false);
  await api('PUT', `/api/repairs/services/${tela.id}`, { labor: 150, labor_pct: 40 });
});

test('robô de preços: lê o preço da página, atualiza, segura mudança grande e registra histórico', async () => {
  const { parseProductPage, runPriceBot } = await import('../src/price-bot.js');
  // leitura das páginas (formatos dos fornecedores)
  assert.deepEqual(parseProductPage('<script type="application/ld+json">{"@type":"Product","offers":{"price":"167.56","availability":"https://schema.org/InStock"}}</script>'), { price: 167.56, available: 1 });
  assert.deepEqual(parseProductPage('<script type="application/ld+json">{"@graph":[{"@type":"Product","offers":[{"price":99.8,"availability":"YES"}]}]}</script>'), { price: 99.8, available: 1 });
  assert.deepEqual(parseProductPage('<meta itemprop="price" content="285.00"/><meta itemprop="availability" content="http://schema.org/OutOfStock"/>'), { price: 285, available: 0 });
  assert.equal(parseProductPage('<html>sem preço</html>'), null);
  // Papo Reto: o produto é declarado sem www e a página é aberta com www (mesma página)
  assert.deepEqual(parseProductPage('<script type="application/ld+json">{"@type":"Product","offers":{"url":"https://loja.test/produto/frontal-1198","price":"146.00","availability":"https://schema.org/InStock"}}</script><script type="application/ld+json">{"@type":"Product","offers":{"url":"https://loja.test/produto/outro-1","price":"226.00"}}</script>', { pageUrl: 'https://www.loja.test/produto/frontal-1198' }), { price: 146, available: 1 });
  // página que também lista produtos relacionados: usa o da própria página
  assert.equal(parseProductPage('<script type="application/ld+json">{"@type":"Product","url":"https://a.test/outro","offers":{"price":5}}</script><meta property="nuvemshop:price" content="95" />', { pageUrl: 'https://a.test/p/' }).price, 95);
  // várias qualidades na mesma página: acompanha a opção mais perto do custo atual
  assert.equal(parseProductPage('LS.variants = [{"price_number":131,"available":true},{"price_number":167.56,"available":false}];', { ref: 160 }).price, 167.56);

  const tela = (await api('GET', '/api/repairs/services')).data.find(s => s.name === 'Troca de tela');
  const mk = async (model, cost, url) => (await api('POST', '/api/repairs/prices', { model, service_id: tela.id, quality: 'Robô', part_cost: cost, url })).data.id;
  const a = await mk('iPhone 11', 100, 'https://loja.test/a');   // sobe 10% -> aplica
  const b = await mk('iPhone 12', 100, 'https://loja.test/b');   // sobe 80% -> revisar
  const c = await mk('iPhone 14', 100, 'https://loja.test/c');   // erro
  const d = await mk('iPhone 15', 100, 'https://loja.test/d');   // igual, esgotado
  const pages = { 'https://loja.test/a': { price: 110, available: 1 }, 'https://loja.test/b': { price: 180, available: 1 }, 'https://loja.test/c': { error: 'o site bloqueou a consulta' }, 'https://loja.test/d': { price: 100, available: 0 } };
  const urlsSeen = [];
  const sum = await runPriceBot({ fetcher: async u => { urlsSeen.push(u); return pages[u] || { error: 'x' }; }, reason: 'teste' });
  assert.ok(urlsSeen.includes('https://loja.test/a'));
  assert.ok(sum.changed >= 1 && sum.review >= 1 && sum.error >= 1 && sum.unavailable >= 1, JSON.stringify(sum));
  const list = (await api('GET', '/api/repairs/prices')).data;
  const g = id => list.find(p => p.id === id);
  assert.equal(g(a).part_cost, 110); assert.equal(g(a).bot_status, 'mudou');
  assert.equal(g(b).part_cost, 100, 'mudança grande não é aplicada sozinha'); assert.equal(g(b).bot_status, 'revisar'); assert.equal(g(b).bot_price, 180);
  assert.equal(g(c).bot_status, 'erro'); assert.equal(g(c).part_cost, 100);
  assert.equal(g(d).bot_status, 'ok'); assert.equal(g(d).bot_available, 0);
  assert.equal((await api('GET', `/api/repairs/prices/${a}/history`)).data[0].new_cost, 110);
  // aviso no sino para revisar
  let n = (await api('GET', '/api/notifications')).data;
  assert.ok((n.items || n).some(i => i.type === 'priceReview'), 'sino avisa o preço para revisar');
  // aplicar
  assert.equal((await api('POST', `/api/repairs/prices/${a}/apply`, {})).status, 400, 'só aplica o que está para revisar');
  assert.equal((await api('POST', `/api/repairs/prices/${b}/apply`, {})).status, 200);
  assert.equal((await api('GET', '/api/repairs/prices')).data.find(p => p.id === b).part_cost, 180);
  // configuração
  let r = await api('GET', '/api/repairs/bot');
  assert.equal(r.data.last.reason, 'teste');
  assert.equal((await api('PUT', '/api/repairs/bot', { hour: 30 })).status, 400);
  assert.equal((await api('PUT', '/api/repairs/bot', { max_pct: 1 })).status, 400);
  r = await api('PUT', '/api/repairs/bot', { enabled: false, hour: 6, max_pct: 25 });
  assert.equal(r.data.enabled, false); assert.equal(r.data.hour, 6); assert.equal(r.data.max_pct, 25);
  // fornecedores arquivados: guardados, marcados na tabela e fora do robô
  await api('PUT', `/api/repairs/prices/${a}`, { model: 'iPhone 11', service_id: tela.id, quality: 'Robô', part_cost: 110, url: 'https://loja.test/a', supplier: 'Longe' });
  await api('PUT', `/api/repairs/prices/${d}`, { model: 'iPhone 15', service_id: tela.id, quality: 'Robô', part_cost: 100, url: 'https://loja.test/d', supplier: 'Perto' });
  assert.equal((await api('PUT', '/api/repairs/suppliers', { off: 'x' })).status, 400);
  r = await api('PUT', '/api/repairs/suppliers', { off: ['Longe', 'Inexistente'] });
  assert.equal(r.status, 200); assert.deepEqual(r.data.suppliers_off, ['Longe']);
  let pl = (await api('GET', '/api/repairs/prices')).data;
  assert.equal(pl.find(p => p.id === a).archived, true, 'continua guardado, marcado como arquivado');
  assert.equal(pl.find(p => p.id === d).archived, false);
  const seen2 = [];
  await runPriceBot({ fetcher: async u => { seen2.push(u); return { price: 100, available: 1 }; }, reason: 'teste' });
  assert.ok(!seen2.includes('https://loja.test/a'), 'robô não consulta fornecedor arquivado');
  assert.ok(seen2.includes('https://loja.test/d'));
  r = await api('PUT', '/api/repairs/suppliers', { off: [] });
  assert.deepEqual(r.data.suppliers_off, []);
  for (const id of [a, b, c, d]) await api('DELETE', `/api/repairs/prices/${id}`);
});

test('Mercado Livre: filtra anúncios da peça certa e guarda a referência sem mudar o custo', async () => {
  const ml = await import('../src/ml.js');
  const { runPriceBot } = await import('../src/price-bot.js');
  // modelo exato
  assert.equal(ml.titleMatchesModel('Tela Frontal iPhone 13 Incell', 'iPhone 13'), true);
  assert.equal(ml.titleMatchesModel('Tela Frontal iPhone 13 Pro Incell', 'iPhone 13'), false);
  assert.equal(ml.titleMatchesModel('Tela iPhone 13 Pro Max Oled', 'iPhone 13 Pro'), false);
  assert.equal(ml.titleMatchesModel('Tela iPhone 13 Pro Max Oled', 'iPhone 13 Pro Max'), true);
  assert.equal(ml.titleMatchesModel('Bateria iPhone XR', 'iPhone XS'), false);
  assert.equal(ml.titleMatchesModel('Tela iPhone 16e Oled', 'iPhone 16e'), true);
  assert.equal(ml.searchQuery({ service: 'Troca de tela', model: 'iPhone 13', quality: 'Soft OLED' }), 'tela frontal iPhone 13 oled');
  const items = [
    { title: 'Tela Frontal Display iPhone 13 Incell', price: 120, condition: 'new' },
    { title: 'Frontal iPhone 13 Incell Premium', price: 140, condition: 'new' },
    { title: 'Capinha iPhone 13 tela', price: 20, condition: 'new' },
    { title: 'Tela iPhone 13 Pro Incell', price: 90, condition: 'new' },
    { title: 'Tela iPhone 13 Incell', price: 80, condition: 'used' },
    { title: 'Tela iPhone 13 Oled', price: 300, condition: 'new' },
  ];
  const s = ml.summarize(items, { service: 'Troca de tela', model: 'iPhone 13', quality: 'Incell' });
  assert.deepEqual(s, { min: 120, median: 120, count: 2 }, 'só os anúncios novos da tela Incell do 13');
  assert.equal(ml.summarize(items, { service: 'Troca de bateria', model: 'iPhone 13', quality: '' }), null);

  // conexão: chaves ficam fora de /api/settings
  ml.setKey('ml_client_id', '1234567'); ml.setKey('ml_client_secret', 'segredo-teste');
  ml.setKey('ml_access_token', 'APP-token'); ml.setKey('ml_token_expires', Date.now() + 3600e3);
  const st = JSON.stringify((await api('GET', '/api/settings')).data);
  assert.ok(!st.includes('segredo-teste') && !st.includes('APP-token'), 'chaves do Mercado Livre não aparecem nas configurações');
  const bot = (await api('GET', '/api/repairs/bot')).data;
  assert.equal(bot.ml.connected, true);
  assert.ok(!JSON.stringify(bot).includes('segredo-teste'));
  assert.equal((await api('PUT', '/api/repairs/bot/ml', { client_id: 'abc', client_secret: 'x' })).status, 400);

  const tela = (await api('GET', '/api/repairs/services')).data.find(x => x.name === 'Troca de tela');
  const id = (await api('POST', '/api/repairs/prices', { model: 'iPhone 13', service_id: tela.id, quality: 'Incell ML', part_cost: 150 })).data.id;
  const queries = [];
  await runPriceBot({ fetcher: async () => ({ error: 'sem rede no teste' }), reason: 'teste ml', mlSearchFn: async q => { queries.push(q); return items; } });
  assert.ok(queries.includes('tela frontal iPhone 13 incell'));
  let p = (await api('GET', '/api/repairs/prices')).data.find(x => x.id === id);
  assert.equal(p.ml_min, 120); assert.equal(p.ml_count, 2); assert.equal(p.part_cost, 150, 'o Mercado Livre não muda o custo sozinho');
  assert.match(p.ml_url, /^https:\/\/lista\.mercadolivre\.com\.br\//);
  assert.equal((await api('POST', `/api/repairs/prices/${id}/use-ml`, {})).status, 200);
  p = (await api('GET', '/api/repairs/prices')).data.find(x => x.id === id);
  assert.equal(p.part_cost, 120);
  assert.equal((await api('GET', `/api/repairs/prices/${id}/history`)).data[0].source.startsWith('Mercado Livre'), true);
  // desconectar apaga chaves e referências
  assert.equal((await api('DELETE', '/api/repairs/bot/ml')).status, 200);
  assert.equal((await api('GET', '/api/repairs/bot')).data.ml.configured, false);
  assert.equal((await api('GET', '/api/repairs/prices')).data.find(x => x.id === id).ml_min, null);
  await api('DELETE', `/api/repairs/prices/${id}`);
});

test('clientes separados por negócio: adega e LC Cell não se misturam', async () => {
  let r = await api('POST', '/api/customers', { name: 'Mesmo Nome', biz: 'adega' });
  const ad = r.data;
  r = await api('POST', '/api/customers', { name: 'Mesmo Nome', biz: 'cell', phone: '21 90000-0000' });
  const ce = r.data;
  assert.notEqual(ad.id, ce.id);
  const adList = (await api('GET', '/api/customers?biz=adega&q=Mesmo')).data;
  const ceList = (await api('GET', '/api/customers?biz=cell&q=Mesmo')).data;
  assert.deepEqual(adList.map(c => c.id), [ad.id]);
  assert.deepEqual(ceList.map(c => c.id), [ce.id]);
  // Venda com o nome usa o cliente da adega; ordem de serviço usa o do LC Cell
  const vid = await variantId('Black Label', 1000);
  await api('POST', '/api/purchases', { purchase_date: '2026-12-13', items: [{ variant_id: vid, qty: 2, unit_price: 100 }] });
  r = await api('POST', '/api/sales', { payment_method: 'Pix', sale_date: '2026-12-13T10:00', customer: 'mesmo nome', items: [{ variant_id: vid, qty: 1, unit_price: 150 }] });
  assert.equal(r.data.customer.id, ad.id);
  r = await api('POST', '/api/repairs/quick', { description: 'Película', charged: 50, payment_method: 'Pix', customer: 'Mesmo Nome' });
  assert.equal(r.data.customer_id, ce.id);
  // Não dá para usar o cliente de um negócio no outro, nem editar pelo outro
  assert.equal((await api('POST', '/api/sales', { payment_method: 'Pix', sale_date: '2026-12-13T11:00', customer_id: ce.id, items: [{ variant_id: vid, qty: 1, unit_price: 150 }] })).status, 400);
  assert.equal((await api('POST', '/api/repairs/quick', { description: 'Película', charged: 50, payment_method: 'Pix', customer_id: ad.id })).status, 400);
  assert.equal((await api('PUT', `/api/customers/${ce.id}`, { name: 'X', biz: 'adega' })).status, 404);
  assert.equal((await api('DELETE', `/api/customers/${ce.id}?biz=cell`)).status, 409, 'tem ordem de serviço');
});

test('backup gera arquivo SQLite válido', async () => {
  const r = await api('GET', '/api/backup/download');
  assert.equal(r.status, 200);
  assert.equal(Buffer.from(r.data).subarray(0, 15).toString(), 'SQLite format 3');
});

test('robô do WhatsApp: orçamento pela tabela, sem custo nem fornecedor, e chamada do técnico', async () => {
  const { data: services } = await api('GET', '/api/repairs/services');
  const bat = services.find(s => s.name === 'Troca de bateria');
  let r = await api('POST', '/api/repairs/prices', { model: 'iPhone 8 Plus', service_id: bat.id, quality: 'Robô teste', part_cost: 123.45, supplier: 'Fornecedor Robo Teste' });
  assert.equal(r.status, 200);

  await api('POST', '/api/whatsapp/simulate/reset');
  r = await api('POST', '/api/whatsapp/simulate', { text: 'oi' });
  assert.equal(r.status, 200);
  assert.match(r.data.replies.join('\n'), /Escolha o conserto/);
  r = await api('POST', '/api/whatsapp/simulate', { text: 'quanto fica a bateria do 8 plus?' });
  const txt = r.data.replies.join('\n');
  assert.match(txt, /iPhone 8 Plus/);
  assert.match(txt, /A partir de \*R\$ \d/);
  assert.ok(!txt.includes('Robo Teste') && !txt.includes('123'), 'não mostra fornecedor nem custo da peça');
  // valor redondo (múltiplo de R$ 5) e nunca abaixo do custo da peça
  const v = Number(txt.match(/R\$ ([\d.]+)/)[1].replace('.', ''));
  assert.equal(v % 5, 0);
  assert.ok(v >= 123.45);
  // "8" escolhido no menu não vira iPhone 8
  r = await api('POST', '/api/whatsapp/simulate', { text: '1' });
  r = await api('POST', '/api/whatsapp/simulate', { text: '2' });
  assert.match(r.data.replies.join('\n'), /qual é o modelo/);
  // chamar o técnico: o robô fica quieto até "menu"
  r = await api('POST', '/api/whatsapp/simulate', { text: 'quero falar com o atendente' });
  assert.equal(r.data.human, true);
  r = await api('POST', '/api/whatsapp/simulate', { text: 'alô?' });
  assert.deepEqual(r.data.replies, []);
  r = await api('POST', '/api/whatsapp/simulate', { text: 'menu' });
  assert.match(r.data.replies.join('\n'), /Escolha o conserto/);
  // teste não entra nas conversas reais
  r = await api('GET', '/api/whatsapp/conversations');
  assert.deepEqual(r.data, []);
  // configuração
  r = await api('PUT', '/api/whatsapp/config', { number: '123' });
  assert.equal(r.status, 400);
  r = await api('PUT', '/api/whatsapp/config', { number: '(21) 92052-7630', greeting: 'Oi! Aqui é a {loja}.' });
  assert.equal(r.status, 200);
  r = await api('GET', '/api/whatsapp/config');
  assert.equal(r.data.number, '(21) 92052-7630');
  await api('POST', '/api/whatsapp/simulate/reset');
  r = await api('POST', '/api/whatsapp/simulate', { text: 'oi' });
  assert.match(r.data.replies[0], /^Oi! Aqui é a /);
});

test('página do cliente do LC Cell: pública, só o valor do conserto', async () => {
  const r = await api('GET', '/api/lc/', null, { cookieOverride: '' });
  assert.equal(r.status, 200);
  const m = r.data.models.find(x => x.model === 'iPhone 8 Plus');
  assert.ok(m && m.prices['Troca de bateria'], 'aparelho da tabela aparece com valor');
  const v = m.prices['Troca de bateria'].std;
  assert.equal(v % 5, 0);
  assert.ok(v >= 123.45);
  const raw = JSON.stringify(r.data);
  for (const bad of ['part_cost', 'supplier', 'Robo Teste', 'labor', 'url']) assert.ok(!raw.includes(bad), `não expõe ${bad}`);
  assert.ok(r.data.services.some(s => s.label === 'Troca de bateria'));
  // horário de funcionamento entra pela configuração do LC Cell
  let c = await api('PUT', '/api/repairs/config', { cell_hours: 'Seg a sáb, 9h às 18h' });
  assert.equal(c.status, 200);
  c = await api('GET', '/api/lc/', null, { cookieOverride: '' });
  assert.equal(c.data.store.hours, 'Seg a sáb, 9h às 18h');
  assert.equal(c.data.store.phone, '(21) 92052-7630'); // número do robô configurado no teste anterior
});

test('consertos oferecidos: robô e página mostram só os escolhidos', async () => {
  const { data: services } = await api('GET', '/api/repairs/services');
  const con = services.find(s => s.name === 'Conector de carga');
  await api('POST', '/api/repairs/prices', { model: 'iPhone 8 Plus', service_id: con.id, quality: 'Robô teste', part_cost: 50, supplier: 'Fornecedor Robo Teste' });
  let r = await api('PUT', '/api/whatsapp/config', { offered: [] });
  assert.equal(r.status, 400);
  r = await api('PUT', '/api/whatsapp/config', { offered: ['Troca de tela', 'Troca de bateria', 'Troca de vidro traseiro'] });
  assert.equal(r.status, 200);
  r = await api('GET', '/api/whatsapp/config');
  assert.deepEqual(r.data.offered, ['Troca de tela', 'Troca de bateria', 'Troca de vidro traseiro']);
  r = await api('GET', '/api/lc/', null, { cookieOverride: '' });
  assert.ok(!r.data.services.some(s => s.name === 'Conector de carga'));
  assert.ok(!r.data.models.some(m => m.prices['Conector de carga']));
  assert.ok(r.data.models.find(m => m.model === 'iPhone 8 Plus').prices['Troca de bateria']);
  await api('POST', '/api/whatsapp/simulate/reset');
  r = await api('POST', '/api/whatsapp/simulate', { text: 'conector do 8 plus' });
  const txt = r.data.replies.join('\n');
  assert.match(txt, /No momento a .* faz troca de/);
  assert.ok(!/Conector de carga/.test(txt.split('No momento')[1].split('\n').slice(1).join('\n')), 'menu sem o conector');
  assert.equal(r.data.human, false);
  r = await api('POST', '/api/whatsapp/simulate', { text: 'bateria do 8 plus' });
  assert.match(r.data.replies.join('\n'), /iPhone 8 Plus.*Troca de bateria/);
  await api('PUT', '/api/whatsapp/config', { offered: services.map(s => s.name) });
});

test('pedidos da página do cliente: envio público validado, lista, situação e sino', async () => {
  const send = body => fetch(base + '/api/lc/pedido', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'gestao-bebidas' }, body: JSON.stringify(body) });
  let res = await send({ name: 'A', phone: '123', model: 'iPhone 11', service: 'Troca de bateria' });
  assert.equal(res.status, 400);
  res = await send({ name: 'Robô', phone: '(21) 90000-0000', model: 'iPhone 11', service: 'Troca de bateria', website: 'spam.com' });
  assert.equal(res.status, 200); // finge que aceitou, mas não grava
  res = await send({ name: 'Maria Teste', phone: '(21) 98888-7777', model: 'iPhone 13 Pro Max', service: 'Troca de tela', option_label: 'Tela OLED', price: 990, preferred_date: '2099-01-01', notes: 'trincou <b>no canto</b>' });
  assert.equal(res.status, 200);
  let r = await api('GET', '/api/site/requests?status=novo');
  assert.equal(r.status, 200);
  assert.equal(r.data.items.length, 1);
  const p = r.data.items[0];
  assert.equal(p.name, 'Maria Teste');
  assert.equal(p.source, 'local');
  assert.equal(p.price, 990);
  assert.equal(p.preferred_date, '2099-01-01');
  assert.equal(r.data.site.configured, false);
  r = await api('GET', '/api/notifications');
  assert.ok(r.data.items.some(n => n.type === 'siteRequest' && /Maria Teste/.test(n.text)));
  r = await api('PUT', `/api/site/requests/${p.id}`, { status: 'xx' });
  assert.equal(r.status, 400);
  r = await api('PUT', `/api/site/requests/${p.id}`, { status: 'atendido' });
  assert.equal(r.status, 200);
  r = await api('GET', '/api/site/requests?status=novo');
  assert.equal(r.data.items.length, 0);
  assert.equal(r.data.counts.atendido, 1);
  // sem a ligação com o Supabase, "buscar agora" avisa e não quebra
  r = await api('POST', '/api/site/sync');
  assert.equal(r.data.skipped, true);
  r = await api('PUT', '/api/site/config', { public_url: 'http://inseguro' });
  assert.equal(r.status, 400);
  r = await api('PUT', '/api/site/config', { public_url: 'https://lcsx21.github.io/sistema-adega-lc-cell/' });
  assert.equal(r.status, 200);
  // a lista não é pública
  res = await fetch(base + '/api/site/requests');
  assert.equal(res.status, 401);
});
