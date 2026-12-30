// Mercado Livre pela API oficial (https://developers.mercadolivre.com.br): busca anúncios de cada peça
// e guarda uma referência de preço (menor e mediana dos anúncios novos que batem com o aparelho e a peça).
// A busca precisa de um token de acesso: o dono cria um aplicativo gratuito no site de desenvolvedores do
// Mercado Livre e cola aqui o "Client ID" e a "Secret Key". As chaves ficam na tabela integrations,
// que nenhuma rota devolve ao navegador.
import { all, one, run, ACTIVE_SUPPLIER_SQL } from './db.js';
import { nowLocal, round2 } from './util.js';

const API = 'https://api.mercadolibre.com';
const AUTH = 'https://auth.mercadolivre.com.br/authorization';

export const getKey = k => one('SELECT value FROM integrations WHERE key = ?', k)?.value || '';
export const setKey = (k, v) => (v === null || v === undefined || v === ''
  ? run('DELETE FROM integrations WHERE key = ?', k)
  : run('INSERT OR REPLACE INTO integrations (key, value) VALUES (?, ?)', k, String(v)));

export function mlStatus() {
  return {
    configured: !!(getKey('ml_client_id') && getKey('ml_client_secret')),
    connected: !!getKey('ml_access_token'),
    mode: getKey('ml_refresh_token') ? 'conta' : getKey('ml_access_token') ? 'aplicativo' : '',
    client_id: getKey('ml_client_id'),
    redirect_uri: getKey('ml_redirect_uri'),
    error: getKey('ml_error'),
  };
}

export function authorizeUrl() {
  const id = getKey('ml_client_id'), redirect = getKey('ml_redirect_uri');
  if (!id || !redirect) return '';
  return `${AUTH}?response_type=code&client_id=${encodeURIComponent(id)}&redirect_uri=${encodeURIComponent(redirect)}`;
}

async function tokenRequest(params) {
  const res = await fetch(`${API}/oauth/token`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params), signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const msg = data.message || data.error_description || data.error || `erro ${res.status}`;
    const pt = /invalid client/i.test(msg) ? 'Client ID ou Secret Key errados (confira no seu aplicativo do Mercado Livre)'
      : /invalid_grant|expired|code/i.test(msg) ? 'o código de autorização expirou ou já foi usado: clique em autorizar de novo'
      : /redirect/i.test(msg) ? 'a URL de redirecionamento não é a mesma cadastrada no aplicativo'
      : /unauthorized_client|client_credentials|not enabled for oauth/i.test(msg) ? 'o aplicativo não aceita acesso só com as chaves: use o botão de autorizar com a sua conta (passos 1 e 2 abaixo)'
      : msg;
    throw new Error(`Mercado Livre recusou: ${pt}`);
  }
  setKey('ml_access_token', data.access_token);
  setKey('ml_token_expires', Date.now() + (Number(data.expires_in) || 21600) * 1000 - 120e3);
  if (data.refresh_token) setKey('ml_refresh_token', data.refresh_token);
  setKey('ml_error', '');
  return data.access_token;
}

/** Troca o código de autorização (colado pelo dono) por token. */
export function exchangeCode(code) {
  return tokenRequest({
    grant_type: 'authorization_code', client_id: getKey('ml_client_id'), client_secret: getKey('ml_client_secret'),
    code: String(code).trim(), redirect_uri: getKey('ml_redirect_uri'),
  });
}

/** Token válido: renova pelo refresh_token (conta) ou pede um token do aplicativo (client_credentials). */
export async function accessToken() {
  const tok = getKey('ml_access_token');
  if (tok && Number(getKey('ml_token_expires')) > Date.now()) return tok;
  const id = getKey('ml_client_id'), secret = getKey('ml_client_secret');
  if (!id || !secret) return '';
  const refresh = getKey('ml_refresh_token');
  if (refresh) return tokenRequest({ grant_type: 'refresh_token', client_id: id, client_secret: secret, refresh_token: refresh });
  return tokenRequest({ grant_type: 'client_credentials', client_id: id, client_secret: secret });
}

// ---------- Busca e filtro dos anúncios ----------
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

// Palavras da busca e palavras que o título precisa ter, por serviço
const PART = {
  'Troca de tela': { q: 'tela frontal', need: ['tela', 'frontal', 'display'] },
  'Troca de bateria': { q: 'bateria', need: ['bateria'] },
  'Troca de vidro traseiro': { q: 'tampa traseira vidro', need: ['tampa', 'traseir', 'vidro'] },
  'Conector de carga': { q: 'flex conector de carga', need: ['conector', 'carga', 'flex'] },
  'Lente da câmera': { q: 'lente camera traseira', need: ['lente'] },
  'Câmera traseira': { q: 'camera traseira', need: ['camera'] },
  'Câmera frontal': { q: 'camera frontal', need: ['camera'] },
  'Alto-falante': { q: 'alto falante', need: ['falante', 'auricular', 'campainha'] },
  'Face ID': { q: 'flex face id', need: ['face'] },
};
// Anúncios que não são a peça (acessórios, ferramentas, kits de vários itens, aparelho inteiro)
const BAD = /\b(capa|capinha|pelicula|case|suporte|ferramenta|chave|cola|adesivo|kit\s+\d+|lote|caixa|carregador|fonte|cabo usb|smartphone|aparelho|vitrine|seminovo|usado|recondicionado|mostruario|desbloqueado)\b|\d+\s?gb\b/;

/** O título fala exatamente deste modelo? ("iPhone 13" não pode aceitar "13 Pro"). */
export function titleMatchesModel(title, model) {
  const t = ` ${norm(title).replace(/\biphone\s*/g, 'iphone ')} `;
  const m = norm(model).replace(/\(.*?\)/g, '').trim();
  const base = m.match(/iphone (\d+|xs|xr|x|se|air)\b/);
  if (!base) return t.includes(` ${m} `);
  const num = base[1];
  const rest = m.slice(base.index + base[0].length).trim(); // "pro max", "mini", ""...
  if (num === 'se') return /\bse\b/.test(t) && (/2020|2022|2 ger|3 ger|2a|3a/.test(t) || !/\b(2016)\b/.test(t));
  // acha cada ocorrência do número e olha o que vem depois
  const re = new RegExp(`(?:iphone |\\b)${num}\\b(?: ?(pro max|pro|plus|mini|max|e)\\b)?`, 'g');
  let ok = false, other = false;
  for (const x of t.matchAll(re)) {
    const after = x[1] || '';
    if (after === rest) ok = true; else other = true;
  }
  return ok && (!other || rest === '');
}

export function searchQuery(row) {
  const p = PART[row.service] || { q: row.service };
  const model = String(row.model).replace(/\(.*?\)/g, m => (/2/.test(m) ? '2020' : /3/.test(m) ? '2022' : '')).trim();
  const q = /tela/i.test(row.service) && /oled|incell/i.test(row.quality || '') ? `${p.q} ${model} ${/oled/i.test(row.quality) ? 'oled' : 'incell'}` : `${p.q} ${model}`;
  return q.replace(/\s+/g, ' ').trim();
}

/** Escolhe os anúncios que são mesmo a peça deste aparelho e resume os preços. */
export function summarize(results, row) {
  const p = PART[row.service];
  const wantOled = /tela/i.test(row.service) ? (/oled/i.test(row.quality || '') ? true : /incell|lcd/i.test(row.quality || '') ? false : null) : null;
  const ok = results.filter(r => {
    const t = norm(r.title);
    if (!r.price || r.price <= 0 || (r.condition && r.condition !== 'new')) return false;
    if (BAD.test(t)) return false;
    if (p && !p.need.some(w => t.includes(w))) return false;
    if (wantOled === true && !/oled/.test(t)) return false;
    if (wantOled === false && /\boled\b/.test(t) && !/incell/.test(t)) return false;
    return titleMatchesModel(r.title, row.model);
  });
  if (!ok.length) return null;
  const prices = ok.map(r => r.price).sort((a, b) => a - b);
  // tira os extremos (anúncio "isca" barato demais ou peça original cara) quando há anúncios suficientes
  const cut = prices.length >= 8 ? Math.floor(prices.length * 0.1) : 0;
  const core = prices.slice(cut, prices.length - cut);
  const median = core[Math.floor((core.length - 1) / 2)];
  return { min: round2(core[0]), median: round2(median), count: ok.length };
}

export async function mlSearch(q, token) {
  const url = `${API}/sites/MLB/search?q=${encodeURIComponent(q)}&condition=new&limit=50`;
  const res = await fetch(url, { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) });
  if (res.status === 401) { setKey('ml_token_expires', 0); throw new Error('token do Mercado Livre expirou'); }
  if (!res.ok) throw new Error(res.status === 403 ? 'o Mercado Livre não liberou a busca para este aplicativo' : `Mercado Livre respondeu com erro ${res.status}`);
  const data = await res.json();
  return (data.results || []).map(r => ({ title: r.title, price: Number(r.price), condition: r.condition, permalink: r.permalink }));
}

export const searchLink = q => `https://lista.mercadolivre.com.br/${encodeURIComponent(norm(q).replace(/ /g, '-'))}`;

/**
 * Atualiza a referência do Mercado Livre de todas as linhas da tabela. Não muda o custo da peça.
 * search é trocável nos testes.
 */
export async function runMl({ search = mlSearch, pause = 1000 } = {}) {
  const out = { searched: 0, found: 0, none: 0, error: 0, cheaper: 0 };
  let token;
  try { token = await accessToken(); } catch (e) { setKey('ml_error', e.message); return { ...out, fatal: e.message }; }
  if (!token) return { ...out, skipped: true };
  const rows = all(`SELECT p.*, s.name AS service FROM repair_prices p JOIN repair_services s ON s.id = p.service_id WHERE ${ACTIVE_SUPPLIER_SQL} ORDER BY p.id`);
  const cache = new Map();
  for (const row of rows) {
    const q = searchQuery(row);
    let res = cache.get(q);
    if (!res) {
      if (cache.size) await new Promise(r => setTimeout(r, pause));
      try { res = { items: await search(q, token) }; } catch (e) { res = { error: e.message }; }
      cache.set(q, res);
      out.searched++;
      if (res.error && /expirou/.test(res.error)) {
        try { token = await accessToken(); res = { items: await search(q, token) }; cache.set(q, res); } catch (e) { res = { error: e.message }; }
      }
      if (res.error && /não liberou/.test(res.error)) { setKey('ml_error', res.error); out.error++; out.fatal = res.error; break; }
    }
    const at = nowLocal();
    if (res.error) {
      out.error++;
      run('UPDATE repair_prices SET ml_msg = ?, ml_url = ?, ml_checked_at = ? WHERE id = ?', res.error, searchLink(q), at, row.id);
      continue;
    }
    const s = summarize(res.items, row);
    if (!s) {
      out.none++;
      run('UPDATE repair_prices SET ml_min = NULL, ml_median = NULL, ml_count = 0, ml_msg = ?, ml_url = ?, ml_checked_at = ? WHERE id = ?', 'nenhum anúncio igual encontrado', searchLink(q), at, row.id);
      continue;
    }
    out.found++;
    if (s.min < row.part_cost) out.cheaper++;
    run('UPDATE repair_prices SET ml_min = ?, ml_median = ?, ml_count = ?, ml_msg = NULL, ml_url = ?, ml_checked_at = ? WHERE id = ?', s.min, s.median, s.count, searchLink(q), at, row.id);
  }
  if (!out.fatal) setKey('ml_error', '');
  return out;
}
