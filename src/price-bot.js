// Robô de preços das peças (LC Cell). Uma vez por dia, a partir do horário escolhido, abre o link de cada
// peça da tabela (página do produto no fornecedor), lê o preço publicado na página e atualiza o custo.
// - Lê o preço dos dados estruturados da página (JSON-LD "Product"/"offers", ou itemprop="price").
// - Mudança acima do limite (cell_bot_max_pct) não é aplicada sozinha: fica "revisar" para o dono decidir.
// - Toda mudança aplicada entra no histórico (repair_price_history) e no audit_log como 'Robô de preços'.
// Não manda nenhum dado da loja para os sites: só pede a página pública do produto.
import { ACTIVE_SUPPLIER_SQL, all, getSetting, one, run } from './db.js';
import { nowLocal, round2 } from './util.js';
import { mlStatus, runMl } from './ml.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PAUSE_MS = Number(process.env.PRICE_BOT_PAUSE_MS ?? 1500); // educado com os sites: uma página por vez
const sleep = ms => new Promise(r => setTimeout(r, ms));

export const botState = { running: false, done: 0, total: 0, startedAt: null };

const toPrice = v => {
  if (v === undefined || v === null || v === '') return null;
  const s = String(v).trim();
  const n = Number(/,\d{1,2}$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? round2(n) : null;
};
const availOf = v => {
  const s = String(v || '').toLowerCase();
  if (!s) return null;
  if (/outofstock|soldout|discontinued|no$|false/.test(s)) return 0;
  if (/instock|limitedavailability|preorder|yes|true/.test(s)) return 1;
  return null;
};

/** Pega um array/objeto JSON que começa logo depois de `marker` no HTML (ex.: "LS.variants = [...]"). */
function jsonAfter(html, marker) {
  const i = html.indexOf(marker);
  if (i < 0) return null;
  let j = html.indexOf('[', i);
  const k = html.indexOf('{', i);
  if (j < 0 || (k >= 0 && k < j)) j = k;
  if (j < 0 || j - i > marker.length + 5) return null;
  const open = html[j], close = open === '[' ? ']' : '}';
  let depth = 0, inStr = false;
  for (let p = j; p < html.length && p < j + 2e5; p++) {
    const ch = html[p];
    if (inStr) { if (ch === '\\') p++; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === open) depth++;
    else if (ch === close && --depth === 0) { try { return JSON.parse(html.slice(j, p + 1)); } catch { return null; } }
  }
  return null;
}
const samePage = (a, b) => {
  const n = u => { try { const x = new URL(u); return (x.host.replace(/^www\./i, '') + x.pathname).replace(/\/+$/, '').toLowerCase(); } catch { return ''; } };
  return !!a && !!b && n(a) === n(b);
};
/** Entre várias opções (qualidades/variações), a que tem o preço mais perto do custo atual: acompanha sempre a mesma. */
const closest = (opts, ref) => (ref > 0 ? [...opts].sort((a, b) => Math.abs(a.price - ref) - Math.abs(b.price - ref))[0] : opts[0]);

/**
 * Lê preço e disponibilidade do HTML da página de um produto.
 * pageUrl: endereço final da página (para achar o produto certo quando a página também lista produtos relacionados).
 * ref: custo atual na tabela (para escolher a mesma opção quando a página tem várias qualidades).
 */
export function parseProductPage(html, { pageUrl = '', ref = 0 } = {}) {
  // 1) JSON-LD: o Product desta página (lojas listam produtos relacionados com o mesmo formato)
  const blocks = [...html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]);
  const products = [];
  const walk = o => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) return o.forEach(walk);
    const t = [].concat(o['@type'] || []).map(String);
    if (t.includes('Product') || t.includes('ProductGroup')) products.push(o);
    if (o['@graph']) walk(o['@graph']);
  };
  for (const b of blocks) { try { walk(JSON.parse(b.trim())); } catch { /* bloco inválido: ignora */ } }
  const offersOf = p => [].concat(p.offers || []).flatMap(o => (o && o.offers ? [].concat(o.offers) : [o])).filter(Boolean)
    .map(o => ({ price: toPrice(o.price ?? o.lowPrice ?? o.priceSpecification?.price), available: availOf(o.availability), url: o.url })).filter(o => o.price);
  const own = products.filter(p => samePage(p.mainEntityOfPage?.['@id'] || p.mainEntityOfPage, pageUrl) || samePage(p.url, pageUrl)
    || offersOf(p).some(o => samePage(o.url, pageUrl)));
  // Sem endereço em nenhum lugar, um único Product na página é o dela; com endereço de outra página, é produto relacionado
  const noUrl = p => !p.url && !p.mainEntityOfPage && !offersOf(p).some(o => o.url);
  const pick = own.length ? own : (products.length === 1 && noUrl(products[0]) ? products : []);
  for (const p of pick) {
    const offers = offersOf(p);
    if (offers.length) { const o = closest(offers, ref); return { price: o.price, available: o.available }; }
  }
  // 2) Lojas Nuvemshop (Skytech, JF): variações da página e o preço do produto principal
  const variants = jsonAfter(html, 'LS.variants =');
  if (Array.isArray(variants) && variants.length) {
    const opts = variants.map(v => ({ price: toPrice(v.price_number ?? (v.price_number_raw ? v.price_number_raw / 100 : null)), available: v.available === undefined ? null : (v.available ? 1 : 0) })).filter(o => o.price);
    if (opts.length) {
      const o = closest(opts, ref);
      return { price: o.price, available: o.available, options: opts.length };
    }
  }
  const nuvem = html.match(/<meta[^>]*property=["']nuvemshop:price["'][^>]*content=["']([^"']+)["']/i);
  if (nuvem && toPrice(nuvem[1])) return { price: toPrice(nuvem[1]), available: null };
  // 3) microdados (itemprop) — Loja Integrada (X3): o primeiro da página é o do produto principal
  const meta = html.match(/<meta[^>]*itemprop=["']price["'][^>]*content=["']([^"']+)["']/i) || html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*itemprop=["']price["']/i);
  if (meta && toPrice(meta[1])) {
    const av = html.match(/itemprop=["']availability["'][^>]*(?:content|href)=["']([^"']+)["']/i);
    return { price: toPrice(meta[1]), available: availOf(av?.[1]) };
  }
  // 4) Open Graph de produto
  const og = html.match(/<meta[^>]*property=["'](?:product|og):price:amount["'][^>]*content=["']([^"']+)["']/i);
  if (og && toPrice(og[1])) return { price: toPrice(og[1]), available: null };
  return null;
}

export async function fetchProduct(url, ref = 0) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'pt-BR,pt;q=0.9' },
    redirect: 'follow', signal: AbortSignal.timeout(25000),
  });
  if (res.status === 404 || res.status === 410) return { error: 'a página da peça não existe mais' };
  if (!res.ok) return { error: res.status === 403 ? 'o site bloqueou a consulta' : `o site respondeu com erro ${res.status}` };
  const html = (await res.text()).slice(0, 3e6);
  return parseProductPage(html, { pageUrl: res.url || url, ref }) || { error: 'não achei o preço na página' };
}

/**
 * Confere todos os preços que têm link. Retorna o resumo.
 * fetcher é trocável nos testes.
 */
export async function runPriceBot({ fetcher = fetchProduct, reason = 'automático', mlSearchFn } = {}) {
  if (botState.running) return { busy: true };
  const rows = all(`SELECT * FROM repair_prices WHERE url <> '' AND ${ACTIVE_SUPPLIER_SQL} ORDER BY id`);
  const hasMl = mlStatus().configured;
  if (!rows.length && !hasMl) return { total: 0 };
  Object.assign(botState, { running: true, done: 0, total: rows.length, startedAt: nowLocal() });
  const maxPct = Number(getSetting('cell_bot_max_pct')) || 40;
  const sum = { total: rows.length, ok: 0, changed: 0, review: 0, unavailable: 0, error: 0, up: 0, down: 0 };
  const cache = new Map();
  try {
    for (const p of rows) {
      const key = `${p.url}|${p.part_cost}`;
      let r = cache.get(key);
      if (!r) {
        if (cache.size) await sleep(PAUSE_MS);
        try { r = await fetcher(p.url, p.part_cost); } catch (e) { r = { error: e.name === 'TimeoutError' ? 'o site demorou demais para responder' : 'não consegui abrir o site' }; }
        cache.set(key, r);
      }
      const at = nowLocal();
      if (r.error) {
        sum.error++;
        run('UPDATE repair_prices SET bot_status = ?, bot_msg = ?, bot_checked_at = ? WHERE id = ?', 'erro', r.error, at, p.id);
      } else {
        const diff = round2(r.price - p.part_cost);
        const pct = p.part_cost > 0 ? Math.abs(diff) / p.part_cost * 100 : 100;
        if (r.available === 0) sum.unavailable++;
        if (!diff) {
          sum.ok++;
          run('UPDATE repair_prices SET bot_status = ?, bot_msg = NULL, bot_price = ?, bot_available = ?, bot_checked_at = ?, checked_at = ? WHERE id = ?',
            'ok', r.price, r.available, at, at.slice(0, 10), p.id);
        } else if (pct > maxPct) {
          sum.review++;
          run('UPDATE repair_prices SET bot_status = ?, bot_msg = ?, bot_price = ?, bot_available = ?, bot_checked_at = ? WHERE id = ?',
            'revisar', `mudou ${Math.round(pct)}%: confira antes de aplicar`, r.price, r.available, at, p.id);
        } else {
          sum.changed++; diff > 0 ? sum.up++ : sum.down++;
          run('UPDATE repair_prices SET part_cost = ?, bot_status = ?, bot_msg = ?, bot_price = ?, bot_available = ?, bot_checked_at = ?, checked_at = ? WHERE id = ?',
            r.price, 'mudou', `era R$ ${p.part_cost.toFixed(2).replace('.', ',')}`, r.price, r.available, at, at.slice(0, 10), p.id);
          run('INSERT INTO repair_price_history (price_id, old_cost, new_cost, source, created_at) VALUES (?, ?, ?, ?, ?)', p.id, p.part_cost, r.price, 'robô', at);
        }
      }
      botState.done++;
    }
    // Mercado Livre (API oficial): referência de preço de cada linha, se a conta estiver conectada
    if (mlStatus().configured) {
      botState.phase = 'Mercado Livre';
      const ml = await runMl(mlSearchFn ? { search: mlSearchFn, pause: 0 } : {});
      sum.ml = ml;
    }
    botState.phase = '';
    const at = nowLocal();
    run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', 'cell_bot_last_run', JSON.stringify({ at, reason, ...sum }));
    run("INSERT INTO audit_log (user_id, user_name, action, entity, entity_id, details, created_at) VALUES (NULL, 'Robô de preços', 'conferiu', 'tabela de preços', NULL, ?, ?)",
      `${reason}: ${sum.total} links · ${sum.changed} atualizados · ${sum.review} para revisar · ${sum.unavailable} esgotados · ${sum.error} com erro${sum.ml ? ` · Mercado Livre: ${sum.ml.fatal ? sum.ml.fatal : `${sum.ml.found} com anúncios, ${sum.ml.cheaper} mais baratos que o fornecedor`}` : ''}`, at);
    return sum;
  } finally {
    botState.running = false;
  }
}

export function lastRun() {
  try { return JSON.parse(getSetting('cell_bot_last_run') || 'null'); } catch { return null; }
}

/** Agenda: confere a cada 10 minutos se já passou do horário e se hoje ainda não rodou. */
export function startPriceBot() {
  const tick = () => {
    try {
      if (getSetting('cell_bot_enabled') !== '1' || botState.running) return;
      if (!one('SELECT id FROM repair_prices LIMIT 1')) return;
      const now = nowLocal();
      const hour = Number(getSetting('cell_bot_hour')) || 0;
      if (Number(now.slice(11, 13)) < hour) return;
      if (lastRun()?.at?.slice(0, 10) === now.slice(0, 10)) return;
      runPriceBot({ reason: 'automático' }).then(s => {
        if (s && !s.busy) console.log(`Robô de preços: ${s.total} links · ${s.changed} atualizados · ${s.review} para revisar · ${s.error} com erro`);
      }).catch(e => console.error('Robô de preços falhou:', e.message));
    } catch (e) { console.error('Robô de preços:', e.message); }
  };
  setTimeout(tick, 60e3).unref();
  setInterval(tick, 10 * 60e3).unref();
}
