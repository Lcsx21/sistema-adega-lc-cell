// Preços do mercado: compara o preço de venda da loja com preços de outras lojas e adegas.
// Os preços de referência são registrados à mão ou trazidos de uma busca no Google Shopping
// (via SerpApi, com a chave da própria loja). Nada é inventado: sem preço registrado, não há comparação.
import { Router } from 'express';
import { all, one, run, tx } from '../db.js';
import { audit, can, requirePerm } from '../auth.js';
import { HttpError, normDate, num, nowLocal, round2, str, todayLocal, wrap } from '../util.js';
import { VARIANT_SELECT } from './catalog.js';

const r = Router();
const view = requirePerm('market.view');
const edit = requirePerm('market.edit');
const adminOnly = requirePerm('admin.only');

/** Preços mais antigos que isto não entram na média (ficam no histórico como "antigos"). */
export const FRESH_DAYS = 90;
/** Diferença, em %, a partir da qual o preço da loja conta como acima ou abaixo do mercado. */
export const BAND = 5;

const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return todayLocal(d); };
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Resumo do mercado para um item: o preço mais recente de cada loja nos últimos 90 dias. */
export function summarize(refs, salePrice) {
  const since = daysAgo(FRESH_DAYS);
  const byStore = new Map();
  for (const p of refs) {
    if (p.seen_at < since) continue;
    const k = norm(p.store);
    const cur = byStore.get(k);
    if (!cur || p.seen_at > cur.seen_at || (p.seen_at === cur.seen_at && p.id > cur.id)) byStore.set(k, p);
  }
  const prices = [...byStore.values()].map(p => p.price).sort((a, b) => a - b);
  if (!prices.length) return { count: 0, min: null, max: null, avg: null, median: null, diff_pct: null, status: 'sem_dados', last_seen: refs[0]?.seen_at || null };
  const avg = prices.reduce((s, v) => s + v, 0) / prices.length;
  const mid = Math.floor(prices.length / 2);
  const median = prices.length % 2 ? prices[mid] : (prices[mid - 1] + prices[mid]) / 2;
  const diff = salePrice > 0 ? ((salePrice - avg) / avg) * 100 : null;
  const status = diff === null ? 'sem_preco' : diff > BAND ? 'acima' : diff < -BAND ? 'abaixo' : 'na_media';
  return {
    count: prices.length, min: round2(prices[0]), max: round2(prices.at(-1)), avg: round2(avg), median: round2(median),
    diff_pct: diff === null ? null : round2(diff), status, last_seen: refs.reduce((m, p) => (p.seen_at > m ? p.seen_at : m), ''),
  };
}

function withCosts(v, user) {
  const out = { id: v.id, sku: v.sku, full_name: v.full_name, brand: v.brand, product: v.product, size: v.size, ml: v.ml, category: v.category, category_id: v.category_id, sale_price: v.sale_price, qty: v.qty };
  if (can(user, 'costs.view')) out.avg_cost = v.avg_cost;
  return out;
}

// Lista de itens com o resumo do mercado.
r.get('/', view, wrap((req, res) => {
  const where = ['v.active = 1', 'p.active = 1'];
  const p = [];
  const show = req.query.show || 'worked';
  const hasRefs = 'EXISTS (SELECT 1 FROM market_prices mp WHERE mp.variant_id = v.id)';
  if (show === 'compared') where.push(hasRefs);
  else if (show === 'worked') where.push(`(v.qty <> 0 OR v.sale_price > 0 OR EXISTS (SELECT 1 FROM stock_movements m WHERE m.variant_id = v.id) OR ${hasRefs})`);
  if (req.query.category_id) { where.push('c.id = ?'); p.push(Number(req.query.category_id)); }
  if (req.query.q) {
    for (const term of String(req.query.q).trim().split(/\s+/)) {
      where.push(`(b.name || ' ' || p.name || ' ' || s.label || ' ' || IFNULL(v.sku,'') || ' ' || c.name) LIKE ?`);
      p.push(`%${term}%`);
    }
  }
  const variants = all(`${VARIANT_SELECT} WHERE ${where.join(' AND ')} ORDER BY c.sort, b.name, p.name, s.ml`, ...p);
  const refs = all('SELECT id, variant_id, store, price, seen_at FROM market_prices ORDER BY seen_at DESC, id DESC');
  const byVariant = new Map();
  for (const ref of refs) { if (!byVariant.has(ref.variant_id)) byVariant.set(ref.variant_id, []); byVariant.get(ref.variant_id).push(ref); }
  res.json({
    fresh_days: FRESH_DAYS, band: BAND,
    items: variants.map(v => ({ ...withCosts(v, req.user), market: summarize(byVariant.get(v.id) || [], v.sale_price) })),
  });
}));

// Um item com todos os preços registrados.
r.get('/variant/:id', view, wrap((req, res) => {
  const v = one(`${VARIANT_SELECT} WHERE v.id = ?`, Number(req.params.id));
  if (!v) throw new HttpError(404, 'Item não encontrado.');
  const refs = all(`SELECT mp.*, u.name AS user_name FROM market_prices mp LEFT JOIN users u ON u.id = mp.created_by
    WHERE mp.variant_id = ? ORDER BY mp.seen_at DESC, mp.id DESC`, v.id);
  const since = daysAgo(FRESH_DAYS);
  res.json({
    fresh_days: FRESH_DAYS, band: BAND, item: withCosts(v, req.user), market: summarize(refs, v.sale_price),
    prices: refs.map(x => ({ ...x, old: x.seen_at < since })), google_enabled: !!serpKey(),
  });
}));

function parsePrice(b) {
  const store = str(b.store, 'Loja', { required: true, max: 80 });
  const price = round2(num(b.price, 'Preço', { min: 0.01 }));
  if (price > 100000) throw new HttpError(400, 'Preço: valor alto demais.');
  let url = str(b.url, 'Link', { max: 600 });
  if (url && !/^https?:\/\//i.test(url)) throw new HttpError(400, 'O link deve começar com http:// ou https://');
  const seen = normDate(b.seen_at);
  if (seen > todayLocal()) throw new HttpError(400, 'A data do preço não pode ser no futuro.');
  return {
    store, price, url, seen_at: seen,
    location: str(b.location, 'Cidade/UF', { max: 80 }),
    note: str(b.note, 'Observação', { max: 200 }),
    origin: b.origin === 'internet' ? 'internet' : 'manual',
  };
}

// Registra um ou vários preços de referência para um item.
r.post('/variant/:id/prices', edit, wrap((req, res) => {
  const v = one('SELECT v.id, b.name || \' \' || p.name || \' \' || s.label AS name FROM variants v JOIN products p ON p.id = v.product_id JOIN brands b ON b.id = p.brand_id JOIN sizes s ON s.id = v.size_id WHERE v.id = ?', Number(req.params.id));
  if (!v) throw new HttpError(404, 'Item não encontrado.');
  const list = Array.isArray(req.body?.items) ? req.body.items : [req.body || {}];
  if (!list.length || list.length > 50) throw new HttpError(400, 'Envie de 1 a 50 preços por vez.');
  const rows = list.map(parsePrice);
  const now = nowLocal();
  tx(() => {
    for (const x of rows) {
      run(`INSERT INTO market_prices (variant_id, store, location, price, url, origin, note, seen_at, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, v.id, x.store, x.location, x.price, x.url, x.origin, x.note, x.seen_at, req.user.id, now);
    }
  });
  audit(req.user, 'registrou', 'preço do mercado', v.id, `${v.name}: ${rows.map(x => `${x.store} R$ ${x.price.toFixed(2).replace('.', ',')}`).join('; ')}`);
  res.json({ ok: true, saved: rows.length });
}));

r.delete('/prices/:id', edit, wrap((req, res) => {
  const x = one('SELECT * FROM market_prices WHERE id = ?', Number(req.params.id));
  if (!x) throw new HttpError(404, 'Preço não encontrado.');
  run('DELETE FROM market_prices WHERE id = ?', x.id);
  audit(req.user, 'excluiu', 'preço do mercado', x.variant_id, `${x.store} R$ ${x.price.toFixed(2).replace('.', ',')} (${x.seen_at})`);
  res.json({ ok: true });
}));

// ---------- Busca na internet (Google Shopping via SerpApi) ----------
const serpKey = () => one("SELECT value FROM settings WHERE key = 'serpapi_key'")?.value || '';

r.get('/config', view, wrap((_req, res) => {
  const k = serpKey();
  res.json({ configured: !!k, masked: k ? `••••••••${k.slice(-4)}` : '' });
}));

r.put('/config', adminOnly, wrap((req, res) => {
  const key = String(req.body?.serpapi_key ?? '').trim();
  if (key && !/^[A-Za-z0-9]{20,100}$/.test(key)) throw new HttpError(400, 'Chave inválida: copie a "API Key" do painel da SerpApi.');
  if (key) run("INSERT INTO settings (key, value) VALUES ('serpapi_key', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key);
  else run("DELETE FROM settings WHERE key = 'serpapi_key'");
  audit(req.user, key ? 'configurou' : 'removeu', 'busca de preços na internet', null, key ? 'chave da SerpApi' : '');
  res.json({ ok: true });
}));

/** Padrões do volume no título de um anúncio: 1000 ml -> "1 l", "1 litro", "1000 ml". */
function volumeRegex(ml) {
  const alts = [`${ml}\\s*ml`];
  const l = ml / 1000;
  const ls = String(l).replace('.', '[.,]');
  alts.push(`${ls}\\s*(l|lt|lts|litros?)\\b`);
  if (l < 1) alts.push(`0?${String(l).replace('0.', '[.,]')}\\s*(l|lt|litros?)\\b`);
  if (ml === 1000) alts.push('\\b1\\s*(l|lt|litro)\\b', '1[.,]0\\s*l\\b');
  return new RegExp(`(^|[^0-9.,])(${alts.join('|')})`, 'i');
}
const KIT = /\b(kit|combo|caixa|pack|cx|c\/\s*\d|\d+\s*(un|und|unid|unidades)\b|\d+\s*x\s*\d)/i;
const GENERIC = new Set(['whisky', 'whiskey', 'uisque', 'vodka', 'gin', 'rum', 'tequila', 'cachaca', 'licor', 'cerveja', 'vinho', 'anos', 'year', 'old']);

/** O anúncio parece ser o mesmo item? (marca, nome do produto e volume no título, e não é kit) */
export function likelySame(title, item) {
  const t = norm(title);
  if (KIT.test(t)) return false;
  // Sem apóstrofos e pontuação: "Jack Daniel's" = "Jack Daniels", "Old No. 7" = "Old No 7"
  const clean = x => ` ${norm(x).replace(/['’\u0060´]/g, '').replace(/[^a-z0-9]+/g, ' ').replace(/\bn(?:o|r)?\s*0*(\d+)\b/g, 'no $1').trim()} `;
  const ct = clean(title);
  const brandOk = clean(item.brand).trim().split(' ').filter(w => w.length > 2 && !GENERIC.has(w)).every(w => ct.includes(w));
  const words = clean(item.product).trim().split(' ').filter(w => w.length > 1 && !GENERIC.has(w));
  const productOk = words.filter(w => ct.includes(w)).length >= Math.ceil(words.length * 0.75);
  return brandOk && productOk && volumeRegex(item.ml).test(t);
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

/** Busca com tempo limite e mensagens de erro em português. */
async function getUrl(url, opts = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } catch (e) {
    throw new HttpError(502, e.name === 'AbortError' ? 'A busca demorou demais. Tente de novo.' : 'Não foi possível acessar a internet. Verifique a conexão.');
  } finally { clearTimeout(timer); }
}

/** Procura a lista de resultados ("hits") dentro dos dados da página do Buscapé. */
function findHits(o, depth = 0) {
  if (!o || typeof o !== 'object' || depth > 12) return null;
  if (o.hits && Array.isArray(o.hits.hits)) return o.hits.hits;
  for (const k of Object.keys(o)) {
    const r = findHits(o[k], depth + 1);
    if (r) return r;
  }
  return null;
}

/** Buscapé: comparador de preços brasileiro, consultado como uma pessoa faria no navegador (uma página por busca). */
export function parseBuscape(html) {
  const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new HttpError(502, 'Não foi possível ler os resultados do Buscapé. Tente de novo mais tarde.');
  let data;
  try { data = JSON.parse(m[1]); } catch { throw new HttpError(502, 'Não foi possível ler os resultados do Buscapé. Tente de novo mais tarde.'); }
  const hits = findHits(data) || [];
  return hits.map(x => {
    const store = x.bestOffer?.merchantName || x.merchants?.[0]?.name || '';
    const others = x.storeCount > 1 ? ` · menor preço entre ${x.storeCount} lojas` : '';
    return {
      title: String(x.name || x.shortName || '').slice(0, 200),
      store: String(store).slice(0, 80),
      price: typeof x.price === 'number' ? round2(x.price) : null,
      url: typeof x.url === 'string' && x.url.startsWith('/') ? `https://www.buscape.com.br${x.url}`.slice(0, 600) : null,
      delivery: `via Buscapé${others}`,
    };
  });
}

async function searchBuscape(q) {
  const resp = await getUrl(`https://www.buscape.com.br/search?q=${encodeURIComponent(q)}`, { headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9', Accept: 'text/html' } });
  if (resp.status === 404) return [];
  if (!resp.ok) throw new HttpError(502, `O Buscapé não respondeu (erro ${resp.status}). Tente de novo mais tarde.`);
  return parseBuscape(await resp.text());
}

async function searchGoogle(q, key) {
  const url = new URL('https://serpapi.com/search.json');
  Object.entries({ engine: 'google_shopping', q, gl: 'br', hl: 'pt-br', google_domain: 'google.com.br', location: 'Brazil', api_key: key })
    .forEach(([k, val]) => url.searchParams.set(k, val));
  const resp = await getUrl(url);
  const data = await resp.json().catch(() => ({}));
  if (resp.status === 401 || /invalid api key/i.test(data.error || '')) throw new HttpError(400, 'A chave da SerpApi foi recusada. Confira a chave em Configurações.');
  if (resp.status === 429 || /run out of searches|plan/i.test(data.error || '')) throw new HttpError(400, 'Acabaram as buscas do seu plano da SerpApi neste mês.');
  if (!resp.ok && !/hasn't returned any results/i.test(data.error || '')) throw new HttpError(502, `A busca falhou (${data.error || `erro ${resp.status}`}).`);
  return (data.shopping_results || []).map(x => ({
    title: String(x.title || '').slice(0, 200),
    store: String(x.source || '').slice(0, 80),
    price: typeof x.extracted_price === 'number' ? round2(x.extracted_price) : null,
    url: /^https?:\/\//.test(x.product_link || x.link || '') ? String(x.product_link || x.link).slice(0, 600) : null,
    delivery: x.delivery ? String(x.delivery).slice(0, 80) : null,
  }));
}

const SOURCES = { buscape: 'Buscapé', google: 'Google Shopping' };

r.post('/search', edit, wrap(async (req, res) => {
  const source = req.body?.source === 'google' ? 'google' : 'buscape';
  const key = serpKey();
  if (source === 'google' && !key) throw new HttpError(400, 'A busca no Google Shopping não está configurada. Um administrador pode ativá-la em Configurações.');
  const v = one(`${VARIANT_SELECT} WHERE v.id = ?`, Number(req.body?.variant_id));
  if (!v) throw new HttpError(404, 'Item não encontrado.');
  const q = str(req.body.q, 'Busca', { max: 120 }) || `${v.brand} ${v.product} ${v.size}`;
  const raw = source === 'google' ? await searchGoogle(q, key) : await searchBuscape(q);
  const results = raw
    .filter(x => x.price > 0 && x.store)
    .map(x => ({ ...x, likely: likelySame(x.title, v) }))
    .slice(0, 40);
  audit(req.user, 'pesquisou', 'preço do mercado', v.id, `${SOURCES[source]}: "${q}" (${results.length} resultados)`);
  res.json({ q, source, results });
}));

export default r;
