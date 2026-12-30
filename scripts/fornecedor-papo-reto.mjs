// Fornecedor de Nova Iguaçu: Papo Reto Cell Peças (loja Km 32, Nova Iguaçu; também em Belford Roxo,
// Duque de Caxias e outras cidades do RJ). Lê o sitemap do site, abre a página de cada peça de iPhone que
// interessa ao LC Cell, lê o preço com o mesmo leitor do robô (parseProductPage) e grava em repair_prices.
// Não apaga nem sobrescreve linhas existentes: se o aparelho/serviço/qualidade já existe de outro fornecedor,
// grava como "<qualidade> (Papo Reto)". Depois disso o robô de preços passa a conferir esses links todo dia.
// Uso: node scripts/fornecedor-papo-reto.mjs [--dry]
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { parseProductPage } from '../src/price-bot.js';

const DRY = process.argv.includes('--dry');
const DATA = process.env.DATA_DIR || path.resolve('data');
const SUPPLIER = 'Papo Reto (Nova Iguaçu)';
const BASE = 'https://paporetocellpecas.com.br';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = async u => {
  const r = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xml' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
};

// Pedaço do endereço depois de "iphone-" → aparelhos do sistema
const MODELS = {
  '8g-plus': ['iPhone 8 Plus'], '8g-se-2020': ['iPhone 8', 'iPhone SE (2ª geração)', 'iPhone SE (3ª geração)'], '8g': ['iPhone 8'],
  'x-xs': ['iPhone X', 'iPhone XS'], 'xs-xs-max': ['iPhone XS', 'iPhone XS Max'], 'xs-max': ['iPhone XS Max'], 'xs': ['iPhone XS'], 'xr': ['iPhone XR'], 'x': ['iPhone X'],
  '11-pro-max': ['iPhone 11 Pro Max'], '11-pro': ['iPhone 11 Pro'], '11': ['iPhone 11'],
  '12-12-pro': ['iPhone 12', 'iPhone 12 Pro'], '12-pro-max': ['iPhone 12 Pro Max'], '12-mini': ['iPhone 12 mini'], '12-pro': ['iPhone 12 Pro'], '12': ['iPhone 12'],
  '13-pro-max': ['iPhone 13 Pro Max'], '13-pro': ['iPhone 13 Pro'], '13-mini': ['iPhone 13 mini'], '13': ['iPhone 13'],
  '14-pro-max': ['iPhone 14 Pro Max'], '14-pro': ['iPhone 14 Pro'], '14-plus': ['iPhone 14 Plus'], '14': ['iPhone 14'],
  '15-pro-max': ['iPhone 15 Pro Max'], '15-pro': ['iPhone 15 Pro'], '15-plus': ['iPhone 15 Plus'], '15': ['iPhone 15'],
  '16-pro-max': ['iPhone 16 Pro Max'], '16-pro': ['iPhone 16 Pro'], '16-plus': ['iPhone 16 Plus'], '16': ['iPhone 16'],
  '17-pro-max': ['iPhone 17 Pro Max'], '17-pro': ['iPhone 17 Pro'], '17': ['iPhone 17'],
};
const MODEL_KEYS = Object.keys(MODELS).sort((a, b) => b.length - a.length);
const splitModel = rest => { for (const k of MODEL_KEYS) if (rest === k || rest.startsWith(k + '-')) return [MODELS[k], rest.slice(k.length).replace(/^-/, '')]; return [null, '']; };

// [prefixo do produto, serviço, (resto) => qualidade | null para pular]
const RULES = [
  ['frontal-iphone-', 'Troca de tela', r => ({
    'incell': 'Incell', 'incell-prime': 'Incell Prime', 'jk': 'JK (troca CI)', 'jk-troca-do-ci': 'JK (troca CI)', 'premium': 'LCD Premium',
    'o-china': 'OLED China', 'o-china-troca-de-ci': 'OLED China (troca CI)', 'o-china-preto': 'LCD', // 8 Plus / SE: só a preta
  })[r] ?? null],
  ['bateria-foxconn-iphone-', 'Troca de bateria', r => (r === '' ? 'Foxconn' : null)],
  ['bateria-premium-iphone-', 'Troca de bateria', r => (r === '' ? 'Premium' : null)],
  ['bateria-skaiky-iphone-', 'Troca de bateria', r => (r === '' ? 'Skaiky' : null)],
  ['flex-carga-iphone-', 'Conector de carga', r => ({ '': 'Flex de carga', 'com-ci': 'Flex de carga', 'o-china': 'Flex de carga (China)' })[r] ?? null],
  ['camera-frontal-iphone-', 'Câmera frontal', r => (r === '' ? 'Câmera frontal' : null)],
  ['alto-falante-iphone-', 'Alto-falante', r => (r === 'auricular' ? 'Auricular' : null)],
  ['flex-power-iphone-', 'Botões (power / volume)', r => (r === '' ? 'Flex power' : null)],
  ['vidro-camera-iphone-', 'Lente da câmera', r => (r === 'vidrinho-lente' ? 'Lente (vidro)' : null)],
  // Tampa traseira: uma cor por aparelho (preto, senão branco, senão a primeira); "com aro e lente" é outra qualidade
  ['tampa-iphone-', 'Troca de vidro traseiro', r => (/-?com-aro-e-lente$/.test(r) || /com-aro-e-lente/.test(r) ? 'Tampa com aro e lente' : 'Tampa (vidro traseiro)')],
];
const COLOR_RANK = r => (/preto/.test(r) ? 0 : /branco/.test(r) ? 1 : 2);

const db = new DatabaseSync(path.join(DATA, 'gestao.db'));
db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
const svcId = Object.fromEntries(db.prepare('SELECT id, name FROM repair_services').all().map(s => [s.name, s.id]));
const wanted = new Set(db.prepare('SELECT DISTINCT model FROM repair_prices').all().map(r => r.model));

const xml = await get(`${BASE}/sitemap.xml`);
const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]).filter(u => u.includes('/produto/'));
const picks = new Map(); // chave aparelho|serviço|qualidade → { url, rank }
for (const url of urls) {
  const slug = url.split('/produto/')[1].replace(/-\d+\/?$/, '');
  const rule = RULES.find(([p]) => slug.startsWith(p));
  if (!rule) continue;
  const [prefix, service] = rule;
  const [models, rest0] = splitModel(slug.slice(prefix.length));
  if (!models || !svcId[service]) continue;
  let rest = rest0, rank = 0;
  if (prefix === 'tampa-iphone-') { rank = COLOR_RANK(rest); }
  const quality = rule[2](rest);
  if (!quality) continue;
  for (const model of models) {
    if (!wanted.has(model)) continue;
    const key = `${model}|${service}|${quality}`;
    const cur = picks.get(key);
    if (!cur || rank < cur.rank) picks.set(key, { model, service, quality, url, rank });
  }
}

const pages = new Map(); // url → { price, available }
const list = [...picks.values()];
console.log(`${list.length} combinações de aparelho/serviço/qualidade encontradas; lendo os preços...`);
for (const url of new Set(list.map(p => p.url))) {
  try {
    const r = parseProductPage(await get(url), { pageUrl: url, ref: 0 });
    if (r?.price > 0) pages.set(url, r);
    else console.log('  sem preço legível:', url);
  } catch (e) { console.log('  erro', e.message, url); }
  await sleep(800);
}

const today = new Date().toLocaleDateString('sv-SE'); // AAAA-MM-DD no fuso local
const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
const exists = db.prepare('SELECT supplier FROM repair_prices WHERE model = ? AND service_id = ? AND quality = ?');
const sameUrl = db.prepare('SELECT 1 FROM repair_prices WHERE url = ? AND model = ? AND service_id = ?');
const ins = db.prepare(`INSERT OR IGNORE INTO repair_prices (model, service_id, quality, part_cost, supplier, url, checked_at, created_at, bot_available)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
let added = 0, skipped = 0;
const lines = [];
db.exec('BEGIN');
try {
  for (const p of list) {
    const pg = pages.get(p.url);
    if (!pg) { skipped++; continue; }
    const sid = svcId[p.service];
    if (sameUrl.get(p.url, p.model, sid)) { skipped++; continue; }
    let quality = p.quality;
    const other = exists.get(p.model, sid, quality);
    if (other && other.supplier !== SUPPLIER) quality = `${quality} (Papo Reto)`;
    if (DRY) { lines.push(`${p.model} · ${p.service} · ${quality}: R$ ${pg.price}${pg.available === 0 ? ' (esgotado)' : ''}`); added++; continue; }
    const r = ins.run(p.model, sid, quality, pg.price, SUPPLIER, p.url, today, now, pg.available ?? null);
    if (r.changes) { added++; lines.push(`${p.model} · ${p.service} · ${quality}: R$ ${pg.price}`); } else skipped++;
  }
  if (!DRY && added) {
    db.prepare(`INSERT INTO audit_log (user_id, user_name, action, entity, entity_id, details, created_at) VALUES (NULL, 'Sistema', 'adicionou', 'tabela de preços', NULL, ?, ?)`)
      .run(`Fornecedor de Nova Iguaçu "${SUPPLIER}": ${added} preços de peças lidos do site (${BASE}); o robô passa a conferir esses links todo dia.`, now);
  }
  db.exec(DRY ? 'ROLLBACK' : 'COMMIT');
} catch (e) { db.exec('ROLLBACK'); throw e; }
console.log(lines.join('\n'));
console.log(`\n${DRY ? '[simulação] ' : ''}${added} preços ${DRY ? 'seriam adicionados' : 'adicionados'}; ${skipped} pulados.`);
