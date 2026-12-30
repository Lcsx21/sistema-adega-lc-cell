// Preços de peças de iPhone pesquisados nos sites das distribuidoras (29/12/2026) e mínimos de mão de obra
// sugeridos para o LC Cell. Grava em repair_prices (não apaga nem sobrescreve linhas que já existem).
// Uso: node scripts/precos-pecas-iphone.mjs        (com o sistema parado ou rodando, tanto faz)
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

const DATA = process.env.DATA_DIR || path.resolve('data');
const db = new DatabaseSync(path.join(DATA, 'gestao.db'));
db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
const CHECKED = '2026-12-29';
const X3 = s => `https://www.x3distribuidoraloja.com.br/${s}`;
const SKY = s => `https://www.skytechsolutions.com.br/${s}`;
const JF = s => `https://www.jfdistribuidora.app.br/produtos/${s}/`;

// [aparelho, serviço, qualidade, custo da peça, fornecedor, link]
const T = 'Troca de tela', B = 'Troca de bateria', V = 'Troca de vidro traseiro', C = 'Conector de carga', L = 'Lente da câmera';
const P = [
  // ---- Telas (frontal completa) ----
  ['iPhone 8', T, 'LCD Repart', 80, 'X3 Distribuidora', X3('frontal-tela-display-iphone-8-repart')],
  ['iPhone 8 Plus', T, 'LCD Vivid', 100, 'X3 Distribuidora', X3('frontal-tela-display-lcd-iphone-8-plus-vivid-1-linha')],
  ['iPhone SE (2ª geração)', T, 'LCD (mesma do 8)', 72.9, 'Skytech', SKY('produtos/tela-apple-iphone-8-se-2020-sem-aro/')],
  ['iPhone SE (3ª geração)', T, 'LCD (mesma do 8)', 72.9, 'Skytech', SKY('produtos/tela-apple-iphone-8-se-2020-sem-aro/')],
  ['iPhone X', T, 'Incell', 75, 'X3 Distribuidora', X3('produto/frontal-completa-tela-touch-display-lcd-iphone-x-a1865-a1901-a1902-1-linha-incell.html')],
  ['iPhone X', T, 'OLED', 150, 'X3 Distribuidora', X3('produto/frontal-completa-tela-touch-display-lcd-iphone-x-a1865-a1901-a1902-1-linha-oled.html')],
  ['iPhone XR', T, 'LCD JH', 85, 'X3 Distribuidora', X3('produto/frontal-completa-tela-touch-display-lcd-iphone-xr-a1984-a2105-a2106-a2107-a2108-1-linha.html')],
  ['iPhone XR', T, 'LCD Diamonds', 95, 'X3 Distribuidora', X3('frontal-tela-display-iphone-xr-diamonds')],
  ['iPhone XS', T, 'Incell', 75, 'X3 Distribuidora', X3('frontal-tela-display-iphone-xs-1-linha-incell')],
  ['iPhone XS Max', T, 'Incell Vivid', 120, 'X3 Distribuidora', X3('produto/frontal-completa-tela-touch-display-lcd-iphone-xs-max-a1921a2101a2102a2103a2104-1-linha-incell.html')],
  ['iPhone XS Max', T, 'OLED', 240, 'X3 Distribuidora', X3('produto/frontal-completa-tela-touch-display-lcd-iphone-xs-max-a1921a2101a2102a2103a2104-1-linha-amoled.html')],
  ['iPhone 11', T, 'LCD FHD JH (troca CI)', 90, 'X3 Distribuidora', X3('frontal-tela-display-iphone-11-troca-ci-jk')],
  ['iPhone 11', T, 'LCD Repart (troca CI)', 125, 'X3 Distribuidora', X3('frontal-tela-display-iphone-11-troca-ci-repart')],
  ['iPhone 11 Pro', T, 'Incell Diamonds (troca CI)', 110, 'X3 Distribuidora', X3('frontal-tela-display-iphone-11-pro-incell-troca-ci-diamonds')],
  ['iPhone 11 Pro', T, 'OLED Repart (troca CI)', 215, 'X3 Distribuidora', X3('frontal-tela-display-iphone-11-pro-hard-oled-repart-troca-ci')],
  ['iPhone 11 Pro Max', T, 'Incell JH (troca CI)', 110, 'X3 Distribuidora', X3('frontal-tela-display-iphone-11-pro-max-incell-jh-troca-ci')],
  ['iPhone 11 Pro Max', T, 'Soft OLED Diamonds (troca CI)', 285, 'X3 Distribuidora', X3('frontal-tela-display-iphone-11-pro-max-soft-oled-diamonds-troca-ci')],
  ['iPhone 12', T, 'Incell JH Vivid (troca CI)', 110, 'X3 Distribuidora', X3('produto/frontal-tela-display-lcd-iphone-12-iphone-12-pro-incell-prime-sem-ci')],
  ['iPhone 12', T, 'OLED Diamonds (troca CI)', 295, 'X3 Distribuidora', X3('frontal-tela-display-iphone-12-iphone-12-pro-oled-troca-ci-diamonds')],
  ['iPhone 12 Pro', T, 'Incell JH Vivid (troca CI)', 110, 'X3 Distribuidora', X3('produto/frontal-tela-display-lcd-iphone-12-iphone-12-pro-incell-prime-sem-ci')],
  ['iPhone 12 Pro', T, 'OLED Diamonds (troca CI)', 295, 'X3 Distribuidora', X3('frontal-tela-display-iphone-12-iphone-12-pro-oled-troca-ci-diamonds')],
  ['iPhone 12 mini', T, 'Vivid (troca CI)', 165, 'X3 Distribuidora', X3('frontal-tela-display-iphone-12-mini-vivid-nao-aceita-transplante')],
  ['iPhone 12 mini', T, 'OLED (troca CI)', 335, 'X3 Distribuidora', X3('produto/frontal-tela-display-lcd-iphone-12-mini-oled-1-linha.html')],
  ['iPhone 12 Pro Max', T, 'Incell Diamonds (troca CI)', 135, 'X3 Distribuidora', X3('frontal-tela-display-iphone-12-pro-max-incell-diamonds-troca-ci')],
  ['iPhone 12 Pro Max', T, 'Soft OLED Diamonds (troca CI)', 350, 'X3 Distribuidora', X3('frontal-tela-display-iphone-12-pro-max-soft-oled-diamonds-troca-ci')],
  ['iPhone 13', T, 'Incell JH Vivid (troca CI)', 125, 'X3 Distribuidora', X3('produto/frontal-completa-tela-touch-display-lcd-apple-iphone-13-incell-1-linha.html')],
  ['iPhone 13', T, 'Soft OLED Diamonds (troca CI)', 299, 'X3 Distribuidora', X3('frontal-tela-display-iphone-13-soft-oled-diamonds-troca-ci')],
  ['iPhone 13 mini', T, 'Incell', 150.3, 'Skytech', SKY('produtos/tela-apple-iphone-13-mini-sem-aro/')],
  ['iPhone 13 Pro', T, 'Incell Diamonds (troca CI)', 165, 'X3 Distribuidora', X3('frontal-tela-display-iphone-13-pro-incell-diamonds-troca-ci')],
  ['iPhone 13 Pro', T, 'Soft OLED Repart (troca CI)', 435, 'X3 Distribuidora', X3('frontal-tela-display-iphone-13-pro-soft-oled-repart-troca-ci')],
  ['iPhone 13 Pro Max', T, 'Incell Vivid (troca CI)', 220, 'X3 Distribuidora', X3('frontal-tela-display-iphone-13-pro-max-incell-vivid-nao-aceita-transplante')],
  ['iPhone 13 Pro Max', T, 'Soft OLED Diamonds (troca CI)', 350, 'X3 Distribuidora', X3('frontal-tela-display-iphone-13-pro-max-soft-oled-diamonds-troca-ci')],
  ['iPhone 14', T, 'Incell JH Vivid (troca CI)', 120, 'X3 Distribuidora', X3('frontal-tela-display-iphone-14-incell-jh-vivid-troca-ci')],
  ['iPhone 14', T, 'OLED (troca CI)', 285, 'X3 Distribuidora', X3('frontal-tela-display-iphone-14-oled-troca-ci')],
  ['iPhone 14 Plus', T, 'Incell HD (troca CI)', 195, 'X3 Distribuidora', X3('frontal-tela-display-iphone-14-plus-incell-prime-troca-ci')],
  ['iPhone 14 Plus', T, 'OLED (troca CI)', 320, 'X3 Distribuidora', X3('frontal-tela-display-iphone-14-plus-oled-troca-ci')],
  ['iPhone 14 Pro', T, 'Incell Repart (troca CI)', 220, 'X3 Distribuidora', X3('frontal-tela-display-iphone-14-pro-incell-repart-troca-ci')],
  ['iPhone 14 Pro', T, 'OLED Prime (troca CI)', 349, 'X3 Distribuidora', X3('frontal-tela-display-iphone-14-pro-oled-prime-troca-ci')],
  ['iPhone 14 Pro Max', T, 'Incell', 175.11, 'Skytech', SKY('produtos/tela-iphone-14-pro-max-sem-aro/')],
  ['iPhone 14 Pro Max', T, 'Soft OLED Diamonds (troca CI)', 375, 'X3 Distribuidora', X3('frontal-tela-display-iphone-14-pro-max-soft-oled-diamonds-troca-ci')],
  ['iPhone 15', T, 'Incell', 150.8, 'Skytech', SKY('produtos/tela-iphone-15-sem-aro/')],
  ['iPhone 15', T, 'Soft OLED Prime (troca CI)', 379, 'X3 Distribuidora', X3('frontal-tela-display-iphone-15-soft-oled-prime')],
  ['iPhone 15 Plus', T, 'Incell HD', 150, 'X3 Distribuidora', X3('frontal-tela-display-iphone-15-plus-incell-hd')],
  ['iPhone 15 Plus', T, 'OLED (troca CI)', 399, 'X3 Distribuidora', X3('frontal-tela-display-iphone-15-plus-soft-oled-prime')],
  ['iPhone 15 Pro', T, 'Incell', 153.9, 'Skytech', SKY('produtos/tela-iphone-15-pro-sem-aro/')],
  ['iPhone 15 Pro', T, 'Soft OLED Repart (troca CI)', 499, 'X3 Distribuidora', X3('frontal-tela-display-iphone-15-pro-soft-oled-repart-troca-ci')],
  ['iPhone 15 Pro Max', T, 'Incell', 186.72, 'Skytech', SKY('produtos/tela-apple-iphone-15-pro-max-sem-aro/')],
  ['iPhone 15 Pro Max', T, 'Soft OLED Repart (troca CI)', 450, 'X3 Distribuidora', X3('frontal-tela-display-iphone-15-pro-max-soft-oled-repart-troca-ci')],
  ['iPhone 16', T, 'Incell', 132.3, 'Skytech', SKY('produtos/tela-apple-iphone-16-sem-aro/')],
  ['iPhone 16', T, 'Soft OLED (troca CI)', 599, 'X3 Distribuidora', X3('frontal-tela-display-iphone-16-soft-oled-troca-ci')],
  ['iPhone 16 Plus', T, 'Incell HD', 179, 'X3 Distribuidora', X3('frontal-tela-display-iphone-16-plus-incell-hd')],
  ['iPhone 16e', T, 'OLED (troca CI)', 299, 'X3 Distribuidora', X3('frontal-tela-display-iphone-16e-oled-troca-ci')],
  ['iPhone 16 Pro', T, 'Incell', 184.5, 'Skytech', SKY('produtos/tela-apple-iphone-16-pro-sem-aro/')],
  ['iPhone 16 Pro', T, 'Soft OLED Repart (troca CI)', 579, 'X3 Distribuidora', X3('frontal-tela-display-iphone-16-pro-soft-oled-repart-troca-ci')],
  ['iPhone 16 Pro Max', T, 'Soft OLED Repart (troca CI)', 750, 'X3 Distribuidora', X3('frontal-tela-display-iphone-16-pro-max-soft-oled-repart-troca-ci')],
  ['iPhone 17', T, 'Soft OLED (troca CI)', 699, 'X3 Distribuidora', X3('frontal-tela-display-iphone-17-soft-oled-troca-ci')],
  ['iPhone 17 Pro', T, 'Soft OLED Repart (troca CI)', 579, 'X3 Distribuidora', X3('frontal-tela-display-iphone-17-pro-soft-oled-repart-troca-ci')],
  ['iPhone 17 Pro Max', T, 'Soft OLED Diamonds (troca CI)', 699, 'X3 Distribuidora', X3('frontal-tela-display-iphone-17-pro-max-soft-oled-diamonds-troca-ci')],
  // ---- Baterias ----
  ['iPhone 8 Plus', B, 'Wefix', 85, 'JF Distribuidora', JF('bateria-iphone-8-plus-2691mah-wefix-1cp96')],
  ['iPhone X', B, 'Mechanic', 120, 'Shopcel', 'http://shopceldistribuidor.com.br/produto/bateria-apple-iphone-x-mechanic'],
  ['iPhone XR', B, 'Wefix', 95, 'JF Distribuidora', JF('bateria-iphone-xr-2942mah-wefix-1t9xj')],
  ['iPhone 11', B, 'Foxconn', 65, 'JF Distribuidora', JF('bateria-iphone-11-3046mah-foxconn-1lwlt')],
  ['iPhone 11 Pro Max', B, 'Deji (sem flex)', 90, 'JF Distribuidora', JF('bateria-iphone-11-pro-max-3969mah-deji-sem-flex-1b88o')],
  ['iPhone 12', B, 'Wefix', 110, 'JF Distribuidora', JF('bateria-iphone-12-12-pro-2815mah-wefix-djj35')],
  ['iPhone 12 Pro', B, 'Wefix', 110, 'JF Distribuidora', JF('bateria-iphone-12-12-pro-2815mah-wefix-djj35')],
  ['iPhone 13', B, 'Wefix', 125, 'JF Distribuidora', JF('bateria-iphone-13-3227mah-wefix-171il')],
  ['iPhone 13 Pro', B, 'Célula sem flex', 95, 'JF Distribuidora', JF('celula-de-bateria-iphone-13-pro-sem-flex-3095mah')],
  ['iPhone 14 Pro', B, 'Deji', 130, 'JF Distribuidora', JF('bateria-iphone-14-pro-3279mah-deji-1ksv4')],
  ['iPhone 14 Pro Max', B, 'Deji', 150, 'JF Distribuidora', JF('bateria-iphone-14-pro-max-4323mah-deji-9uclp')],
  ['iPhone 15', B, 'Foxconn', 99.8, 'Central Selling', 'https://www.centralselling.com.br/baterias/apple/bateria-iphone-15-foxconn'],
  // ---- Vidro traseiro (tampa) ----
  ...[['iPhone 8', 25, 'produto/tampa-traseira-apple-iphone-8-furo-maior.html'], ['iPhone 8 Plus', 25, 'produto/tampa-traseira-apple-iphone-8-plus-furo-maior.html'],
    ['iPhone X', 30, 'produto/tampa-traseira-apple-iphone-x.html'], ['iPhone XR', 25, 'produto/tampa-traseira-apple-iphone-xr-furo-maior.html'],
    ['iPhone XS', 30, 'produto/tampa-traseira-apple-iphone-xs-furo-maior.html'], ['iPhone XS Max', 25, 'produto/tampa-traseira-apple-iphone-xs-max-furo-maior.html'],
    ['iPhone 11', 30, 'produto/tampa-traseira-apple-iphone-11-furo-maior.html'], ['iPhone 11 Pro', 35, 'produto/tampa-traseira-apple-iphone-11-pro-furo-maior'],
    ['iPhone 12', 30, 'produto/tampa-traseira-apple-iphone-12-furo-maior.html'], ['iPhone 12 mini', 35, 'produto/tampa-traseira-apple-iphone-12-mini-furo-maior.html'],
    ['iPhone 12 Pro', 35, 'produto/tampa-traseira-apple-iphone-12-pro-furo-maior.html'], ['iPhone 13', 35, 'produto/tampa-traseira-apple-iphone-13-furo-maior.html'],
    ['iPhone 13 mini', 35, 'produto/tampa-traseira-apple-iphone-13-mini-furo-maior.html'], ['iPhone 13 Pro', 40, 'produto/tampa-traseira-apple-iphone-13-pro-furo-maior.html'],
    ['iPhone 14', 40, 'tampa-traseira-apple-iphone-14-furo-maior'], ['iPhone 14 Plus', 35, 'produto/tampa-traseira-apple-iphone-14-plus-furo-maior.html'],
    ['iPhone 14 Pro', 40, 'tampa-traseira-apple-iphone-14-pro-furo-maior'], ['iPhone 15', 45, 'tampa-traseira-apple-iphone-15'],
    ['iPhone 15 Plus', 40, 'tampa-traseira-apple-iphone-15-plus'], ['iPhone 15 Pro', 40, 'tampa-traseira-apple-iphone-15-pro'],
  ].map(([m, c, s]) => [m, V, 'Vidro (furo maior)', c, 'X3 Distribuidora', X3(s)]),
  ...[['iPhone 16', 80, 'tampa-traseira-apple-iphone-16-com-lente-aro-e-anel-magnetico'], ['iPhone 16 Plus', 110, 'tampa-traseira-iphone-16-plus-completa'],
    ['iPhone 16 Pro', 90, 'tampa-traseira-apple-iphone-16-pro-com-lente-aro-e-anel-magnetico'], ['iPhone 17 Pro', 65, 'tampa-traseira-iphone-17-pro-completa'],
  ].map(([m, c, s]) => [m, V, 'Tampa completa', c, 'X3 Distribuidora', X3(s)]),
  ['iPhone 17', V, 'Tampa completa OEM', 135, 'X3 Distribuidora', X3('tampa-traseira-iphone-17-completa-oem')],
  // ---- Conector de carga (flex) ----
  ...[['iPhone 8', 29, 'produto/flex-conector-de-carga-apple-iphone-8-a1863-a1905-a1906-1-linha.html'], ['iPhone 8 Plus', 29, 'produto/flex-conector-de-carga-apple-iphone-8-plus-a1864-a1897-a1898-1-linha.html'],
    ['iPhone X', 29, 'produto/flex-conector-de-carga-apple-iphone-x-a1865-a1901-a1902-1-linha.html'], ['iPhone XR', 25, 'produto/flex-conector-de-carga-apple-iphone-xr-1-linha.html'],
    ['iPhone XS', 25, 'produto/flex-conector-de-carga-apple-iphone-xs-a1920-a2097-a2098-a2099-a2100-1-linha.html'], ['iPhone XS Max', 29, 'produto/flex-conector-de-carga-apple-iphone-xs-max-a1921-a2101-a2102-a2103-a2104-1-linha.html'],
    ['iPhone 11', 39, 'produto/flex-conector-de-carga-apple-iphone-11-a2111-a2223-a2221-original.html'], ['iPhone 11 Pro Max', 199, 'produto/flex-conector-de-carga-apple-iphone-11-pro-max-2023-02-14-15-28-48.html'],
    ['iPhone 12', 55, 'produto/flex-conector-de-carga-apple-iphone-12-1-linha.html'], ['iPhone 12 Pro', 55, 'produto/flex-conector-de-carga-apple-iphone-12-1-linha.html'],
    ['iPhone 12 Pro Max', 79, 'flex-conector-de-carga-iphone-12-pro-max'], ['iPhone 13', 55, 'flex-conector-de-carga-iphone-13'],
    ['iPhone 13 Pro', 99, 'flex-conector-de-carga-iphone-13-pro'], ['iPhone 13 Pro Max', 65, 'produto/flex-conector-de-carga-apple-iphone-13-pro-max.html'],
    ['iPhone 14 Plus', 75, 'flex-conector-de-carga-iphone-14-plus'], ['iPhone 15', 169, 'flex-conector-de-carga-iphone-15'],
    ['iPhone 15 Plus', 139, 'flex-conector-de-carga-iphone-15-plus'], ['iPhone 15 Pro', 150, 'flex-conector-de-carga-iphone-15-pro'],
    ['iPhone 15 Pro Max', 159, 'flex-conector-de-carga-iphone-15-pro-max'], ['iPhone 16 Plus', 139, 'flex-conector-de-carga-iphone-16-plus'],
    ['iPhone 16 Pro', 179, 'flex-conector-de-carga-iphone-16-pro'], ['iPhone 16 Pro Max', 150, 'flex-conector-de-carga-iphone-16-pro-max'],
  ].map(([m, c, s]) => [m, C, 'Flex de carga', c, 'X3 Distribuidora', X3(s)]),
  // ---- Lente da câmera traseira ----
  ...[['iPhone 8 Plus', 15, 'produto/lente-da-camera-iphone-7-plus-8-plus.html'], ['iPhone X', 15, 'produto/lente-de-camera-iphone-x-orig-chi.html'],
    ['iPhone XR', 15, 'produto/lente-de-camera-iphone-xr-orig-chi.html'], ['iPhone XS', 15, 'produto/lente-de-camera-iphone-xs-xs-max.html'],
    ['iPhone XS Max', 15, 'produto/lente-de-camera-iphone-xs-xs-max.html'], ['iPhone 11 Pro', 20, 'produto/lente-de-camera-iphone-11-pro-11-pro-max.html'],
    ['iPhone 11 Pro Max', 20, 'produto/lente-de-camera-iphone-11-pro-11-pro-max.html'], ['iPhone 12', 20, 'produto/lente-de-camera-iphone-12-orig-chi.html'],
    ['iPhone 12 mini', 20, 'produto/lente-de-camera-iphone-12-orig-chi.html'], ['iPhone 12 Pro', 20, 'lente-da-camera-traseira-iphone-12-pro'],
    ['iPhone 13 mini', 25, 'lente-da-camera-traseira-iphone-13-mini'], ['iPhone 13 Pro', 25, 'lente-da-camera-traseira-iphone-13-pro'],
    ['iPhone 14', 30, 'lente-da-camera-traseira-iphone-14-iphone-14-plus'], ['iPhone 14 Plus', 30, 'lente-da-camera-traseira-iphone-14-iphone-14-plus'],
    ['iPhone 14 Pro', 30, 'lente-da-camera-traseira-iphone-14-pro'], ['iPhone 14 Pro Max', 30, 'lente-da-camera-traseira-iphone-14-pro-max'],
    ['iPhone 15', 30, 'lente-da-camera-traseira-iphone-15'], ['iPhone 15 Plus', 30, 'lente-da-camera-traseira-iphone-15-plus'],
    ['iPhone 15 Pro', 30, 'lente-da-camera-traseira-iphone-15-pro'], ['iPhone 15 Pro Max', 30, 'lente-da-camera-traseira-iphone-15-pro-max'],
    ['iPhone 16', 35, 'lente-da-camera-traseira-iphone-16'], ['iPhone 16 Plus', 35, 'lente-da-camera-traseira-iphone-16-plus'],
    ['iPhone 16 Pro', 35, 'lente-da-camera-traseira-iphone-16-pro'], ['iPhone 16 Pro Max', 35, 'lente-da-camera-traseira-iphone-16-pro-max'],
  ].map(([m, c, s]) => [m, L, 'Lente (vidro)', c, 'X3 Distribuidora', X3(s)]),
];

// Mão de obra mínima sugerida (só preenche se o serviço ainda estiver sem mínimo; a % de cada serviço não muda).
const MIN_LABOR = {
  'Troca de tela': 100, 'Troca de bateria': 80, 'Troca de vidro traseiro': 150, 'Conector de carga': 90, 'Câmera traseira': 100,
  'Câmera frontal': 100, 'Lente da câmera': 50, 'Alto-falante': 70, 'Microfone': 70, 'Botões (power / volume)': 80, 'Face ID': 150,
  'Reparo de placa': 200, 'Desoxidação (contato com líquido)': 150, 'Software / atualização': 60,
};

const now = new Date();
const ts = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${now.toTimeString().slice(0, 8)}`;
const svc = Object.fromEntries(db.prepare('SELECT id, name, labor FROM repair_services').all().map(s => [s.name, s]));
if (!db.prepare("SELECT name FROM sqlite_master WHERE name = 'repair_prices'").get()) {
  console.error('A tabela de preços ainda não existe: inicie o sistema uma vez (ele cria a tabela) e rode de novo.');
  process.exit(1);
}
const ins = db.prepare(`INSERT OR IGNORE INTO repair_prices (model, service_id, quality, part_cost, supplier, url, checked_at, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
const audit = db.prepare("INSERT INTO audit_log (user_id, user_name, action, entity, entity_id, details, created_at) VALUES (NULL, 'Sistema', ?, ?, NULL, ?, ?)");
let added = 0, minSet = [];
db.exec('BEGIN');
try {
  for (const [model, sname, quality, cost, supplier, url] of P) {
    const s = svc[sname];
    if (!s) { console.warn(`Serviço não encontrado: ${sname} (linha de ${model} ignorada)`); continue; }
    added += Number(ins.run(model, s.id, quality, cost, supplier, url, CHECKED, ts).changes);
  }
  const setMin = db.prepare('UPDATE repair_services SET labor = ? WHERE id = ? AND labor = 0');
  for (const [name, v] of Object.entries(MIN_LABOR)) {
    if (svc[name] && Number(setMin.run(v, svc[name].id).changes)) minSet.push(`${name} R$ ${v}`);
  }
  audit.run('importou', 'tabela de preços', `${added} preços de peças pesquisados em ${CHECKED} (X3, Skytech, JF, Central Selling, Shopcel)`, ts);
  if (minSet.length) audit.run('alterou', 'serviço', `Mão de obra mínima sugerida: ${minSet.join(', ')}`, ts);
  db.exec('COMMIT');
} catch (e) { db.exec('ROLLBACK'); throw e; }
console.log(`${added} preços gravados (de ${P.length}). Mínimos de mão de obra preenchidos: ${minSet.length ? minSet.join(', ') : 'nenhum (já estavam definidos)'}.`);
db.close();
