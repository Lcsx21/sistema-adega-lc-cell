import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { seedCatalog } from './seed.js';
import { fillMissingSkus } from './sku.js';
import { nowLocal } from './util.js';

export const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));
export const DB_FILE = path.join(DATA_DIR, 'gestao.db');
export const BACKUP_DIR = path.join(DATA_DIR, 'backups');

/** Conexão ativa. É uma "live binding": após restaurar um backup ela é reaberta. */
export let db = null;

const MOV_TYPES_SQL = "'compra','venda','ajuste_entrada','ajuste_saida','perda','estorno_venda','estorno_compra','entrada_venda','estorno_entrada_venda'";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','gerente','vendedor')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS brands (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
);

CREATE TABLE IF NOT EXISTS sizes (
  id INTEGER PRIMARY KEY,
  ml INTEGER NOT NULL UNIQUE CHECK (ml > 0),
  label TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  brand_id INTEGER NOT NULL REFERENCES brands(id),
  name TEXT NOT NULL,
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE (brand_id, name)
);

-- Cada combinação produto + volume tem seu próprio estoque e custo médio
CREATE TABLE IF NOT EXISTS variants (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  size_id INTEGER NOT NULL REFERENCES sizes(id),
  sku TEXT,
  sale_price REAL NOT NULL DEFAULT 0 CHECK (sale_price >= 0),
  min_stock INTEGER NOT NULL DEFAULT 2 CHECK (min_stock >= 0),
  qty INTEGER NOT NULL DEFAULT 0,
  avg_cost REAL NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE (product_id, size_id)
);

CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  cnpj TEXT,
  email TEXT,
  address TEXT,
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY,
  supplier_id INTEGER REFERENCES suppliers(id),
  purchase_date TEXT NOT NULL,
  items_total REAL NOT NULL,
  freight REAL NOT NULL DEFAULT 0,
  other_costs REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa','cancelada')),
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  canceled_at TEXT,
  canceled_by INTEGER REFERENCES users(id),
  cancel_reason TEXT
);

CREATE TABLE IF NOT EXISTS purchase_items (
  id INTEGER PRIMARY KEY,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id),
  variant_id INTEGER NOT NULL REFERENCES variants(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price REAL NOT NULL CHECK (unit_price >= 0),
  extra_alloc REAL NOT NULL DEFAULT 0,
  unit_cost REAL NOT NULL,
  total REAL NOT NULL
);

-- Clientes separados por negócio (adega / LC Cell), cada um com a própria numeração
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY,
  biz TEXT NOT NULL DEFAULT 'adega' CHECK (biz IN ('adega','cell')),
  code INTEGER NOT NULL,
  name TEXT NOT NULL,
  phone TEXT,
  document TEXT,
  email TEXT,
  address TEXT,
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE (biz, code)
);

-- LC Cell: assistência técnica (consertos de celular)
CREATE TABLE IF NOT EXISTS repair_services (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  labor REAL NOT NULL DEFAULT 0 CHECK (labor >= 0),
  labor_pct REAL NOT NULL DEFAULT 30 CHECK (labor_pct >= 0),
  warranty_days INTEGER NOT NULL DEFAULT 90 CHECK (warranty_days >= 0),
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS repair_orders (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER REFERENCES customers(id),
  customer TEXT,
  customer_phone TEXT,
  device_model TEXT NOT NULL,
  device_color TEXT,
  imei TEXT,
  defect TEXT NOT NULL,
  device_condition TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'orcamento' CHECK (status IN ('orcamento','aprovado','em_conserto','pronto','entregue','cancelado')),
  parts_cost REAL NOT NULL DEFAULT 0,
  labor REAL NOT NULL DEFAULT 0,
  subtotal REAL NOT NULL DEFAULT 0,
  discount REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  warranty_days INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT,
  installments INTEGER,
  card_fee REAL NOT NULL DEFAULT 0,
  amount_charged REAL,
  profit REAL,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT,
  ready_at TEXT,
  delivered_at TEXT,
  delivered_by INTEGER REFERENCES users(id),
  canceled_at TEXT,
  canceled_by INTEGER REFERENCES users(id),
  cancel_reason TEXT
);

CREATE TABLE IF NOT EXISTS repair_items (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES repair_orders(id),
  service_id INTEGER REFERENCES repair_services(id),
  description TEXT NOT NULL,
  part_cost REAL NOT NULL DEFAULT 0 CHECK (part_cost >= 0),
  labor REAL NOT NULL DEFAULT 0 CHECK (labor >= 0),
  price REAL NOT NULL CHECK (price >= 0),
  warranty_days INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_repair_items_order ON repair_items(order_id);

-- LC Cell: lucro separado para outra conta (cada transferência registrada)
CREATE TABLE IF NOT EXISTS profit_transfers (
  id INTEGER PRIMARY KEY,
  amount REAL NOT NULL CHECK (amount > 0),
  transfer_date TEXT NOT NULL,
  note TEXT,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  canceled_at TEXT,
  canceled_by INTEGER REFERENCES users(id)
);
-- Avisos lidos ou limpos por usuário (a chave muda quando a situação muda, e o aviso volta)
CREATE TABLE IF NOT EXISTS notification_state (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('read','cleared')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);
CREATE INDEX IF NOT EXISTS idx_repair_status ON repair_orders(status);
CREATE INDEX IF NOT EXISTS idx_repair_customer ON repair_orders(customer_id);

CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY,
  sale_date TEXT NOT NULL,
  customer TEXT,
  payment_method TEXT NOT NULL,
  subtotal REAL NOT NULL,
  discount REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL,
  cogs REAL NOT NULL,
  gross_profit REAL NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa','cancelada')),
  negative_authorized_by INTEGER REFERENCES users(id),
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  canceled_at TEXT,
  canceled_by INTEGER REFERENCES users(id),
  cancel_reason TEXT
);

CREATE TABLE IF NOT EXISTS sale_items (
  id INTEGER PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sales(id),
  variant_id INTEGER NOT NULL REFERENCES variants(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price REAL NOT NULL CHECK (unit_price >= 0),
  discount REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL,
  unit_cost REAL NOT NULL,
  cogs REAL NOT NULL,
  profit REAL NOT NULL,
  cost_manual INTEGER NOT NULL DEFAULT 0
);

-- Histórico imutável de toda entrada e saída de estoque
CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY,
  variant_id INTEGER NOT NULL REFERENCES variants(id),
  type TEXT NOT NULL CHECK (type IN (${MOV_TYPES_SQL})),
  qty INTEGER NOT NULL,
  unit_cost REAL NOT NULL,
  total_cost REAL NOT NULL,
  qty_before INTEGER NOT NULL,
  qty_after INTEGER NOT NULL,
  avg_before REAL NOT NULL,
  avg_after REAL NOT NULL,
  ref_type TEXT,
  ref_id INTEGER,
  reason TEXT,
  movement_date TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY,
  expense_date TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  user_id INTEGER,
  user_name TEXT,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id INTEGER,
  details TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS market_prices (
  id INTEGER PRIMARY KEY,
  variant_id INTEGER NOT NULL REFERENCES variants(id),
  store TEXT NOT NULL,
  location TEXT,
  price REAL NOT NULL CHECK (price > 0),
  url TEXT,
  origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual', 'internet')),
  note TEXT,
  seen_at TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_market_variant ON market_prices(variant_id, seen_at);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mov_variant ON stock_movements(variant_id, id);
CREATE INDEX IF NOT EXISTS idx_mov_date ON stock_movements(movement_date);
CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(sale_date);
CREATE INDEX IF NOT EXISTS idx_purch_date ON purchases(purchase_date);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_variant ON sale_items(variant_id);
CREATE INDEX IF NOT EXISTS idx_purch_items_purchase ON purchase_items(purchase_id);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);
CREATE INDEX IF NOT EXISTS idx_audit_date ON audit_log(created_at);
`;

export const REPAIR_SERVICES = [
  'Troca de tela', 'Troca de bateria', 'Troca de vidro traseiro', 'Conector de carga', 'Câmera traseira', 'Câmera frontal',
  'Lente da câmera', 'Alto-falante', 'Microfone', 'Botões (power / volume)', 'Face ID', 'Reparo de placa',
  'Desoxidação (contato com líquido)', 'Software / atualização',
];

export const DEFAULT_SETTINGS = {
  store_name: 'Minha Adega',
  store_tagline: 'Gestão de bebidas',
  banner_message: '',
  logo_style: 'garrafa',
  logo_initials: '',
  banner_style: 'garrafas',
  store_document: '',
  store_address: '',
  store_phone: '',
  store_instagram: '',
  receipt_footer: 'Obrigado pela preferência! Volte sempre.',
  receipt_format: '80mm',
  // LC Cell (assistência técnica)
  cell_name: 'LC Cell',
  cell_tagline: 'Especialista em iPhone',
  cell_document: '',
  cell_address: '',
  cell_phone: '',
  cell_instagram: '',
  cell_footer: 'Obrigado pela confiança!',
  // Aviso de aparelho pronto (WhatsApp). {nome} {aparelho} {os} {valor} {link} {loja} {endereco}
  cell_ready_msg: 'Olá, {nome}! Seu {aparelho} está pronto para retirada na {loja}. Valor: {valor}.\nAcompanhe a ordem de serviço {os}: {link}',
  cell_terms: 'A garantia cobre o serviço realizado e a peça trocada. Não cobre quedas, trincas, contato com líquido ou aparelho aberto por terceiros.',
  // Taxa da maquininha no crédito, de 1x a 12x (em %). Zero = não mostra o valor no cartão.
  cell_card_fees: JSON.stringify(Array(12).fill(0)),
  cell_debit_fee: '0',
  // Adega: taxa da maquininha no crédito (1x a 12x) e no débito, em %
  card_fees: JSON.stringify(Array(12).fill(0)),
  debit_fee: '0',
  // Mão de obra sugerida para serviços digitados à mão ("Outro serviço"), em % do valor da peça
  cell_default_labor_pct: '30',
  default_min_stock: '2',
  payment_methods: JSON.stringify(['Dinheiro', 'Pix', 'Cartão de débito', 'Cartão de crédito', 'Transferência']),
  expense_categories: JSON.stringify(['Aluguel', 'Energia', 'Internet', 'Embalagens', 'Marketing', 'Taxas de cartão', 'Transporte', 'Salários', 'Impostos', 'Outros']),
  auto_backup_keep: '15',
  // Venda sem estoque: 'auto' registra a entrada das garrafas que faltam; 'autorizar' exige um administrador.
  negative_stock_mode: 'auto',
  // Catálogo online (link para clientes): o que tem no estoque, com pedido pelo WhatsApp
  catalog_enabled: '1',
  catalog_whatsapp: '',
  catalog_message: '',
  catalog_mode: 'estoque', // 'estoque' = só com estoque; 'todos' = todos com preço (sem estoque: "sob consulta")
  catalog_show_qty: '0',
  catalog_delivery: 'ambos', // 'ambos' | 'entrega' | 'retirada'
  catalog_public_url: '',
  // Robô de preços das peças (LC Cell): confere todo dia o link de cada peça da tabela
  cell_bot_enabled: '1',
  cell_bot_hour: '7',
  cell_bot_max_pct: '40',
  cell_bot_last_run: '',
  cell_suppliers_off: '[]',
  // Robô do WhatsApp do LC Cell (orçamentos com os valores da tabela de preços)
  cell_wa_number: '',
  cell_hours: '',
  cell_public_services: '[]',
  site_public_url: '', // endereço da página do cliente online (GitHub Pages)
  site_last_sync: '',
  site_last_error: '', // consertos oferecidos no robô do WhatsApp e na página do cliente ([] = todos)
  cell_wa_greeting: '',
  cell_wa_handoff: '',
};

/** Código aleatório do link público de uma OS (72 bits; não dá para adivinhar). */
export const newPublicToken = () => crypto.randomBytes(9).toString('base64url');

export function openDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  db = new DatabaseSync(DB_FILE);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  migrate();
  const ins = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, v);
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM categories').get();
  if (n === 0) tx(() => { seedCatalog(db); fillMissingSkus(db); });
  // Serviços do LC Cell: só os nomes; a mão de obra de cada um é definida pela loja.
  if (db.prepare('SELECT COUNT(*) AS n FROM repair_services').get().n === 0) {
    const insS = db.prepare('INSERT INTO repair_services (name, labor, warranty_days, sort, created_at) VALUES (?, 0, 90, ?, ?)');
    const now = nowLocal();
    REPAIR_SERVICES.forEach((name, i) => insS.run(name, i + 1, now));
  }
  return db;
}

/** Ajustes de esquema em bancos criados por versões anteriores (só acrescenta, nunca apaga). */
function migrate() {
  // Clientes: cada cliente tem um código e cada venda guarda o número da compra daquele cliente.
  const saleCols = db.prepare('PRAGMA table_info(sales)').all().map(c => c.name);
  if (!saleCols.includes('customer_id')) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec('ALTER TABLE sales ADD COLUMN customer_id INTEGER REFERENCES customers(id)');
      db.exec('ALTER TABLE sales ADD COLUMN customer_seq INTEGER');
      // Nomes já digitados em vendas anteriores viram clientes cadastrados, na ordem da primeira compra.
      const sales = db.prepare("SELECT id, customer, created_at FROM sales WHERE TRIM(IFNULL(customer, '')) <> '' ORDER BY sale_date, id").all();
      const byName = new Map();
      const insC = db.prepare('INSERT INTO customers (code, name, created_at) VALUES (?, ?, ?)');
      const link = db.prepare('UPDATE sales SET customer_id = ?, customer_seq = ? WHERE id = ?');
      for (const s of sales) {
        const name = s.customer.trim();
        const key = name.toLocaleLowerCase('pt-BR');
        let c = byName.get(key);
        if (!c) {
          const code = byName.size + 1;
          c = { id: Number(insC.run(code, name, s.created_at).lastInsertRowid), seq: 0 };
          byName.set(key, c);
        }
        c.seq += 1;
        link.run(c.id, c.seq, s.id);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales(customer_id, customer_seq)');

  // LC Cell: mão de obra sugerida = % do valor da peça (com o mínimo do serviço)
  const svcCols = db.prepare('PRAGMA table_info(repair_services)').all().map(c => c.name);
  const roCols = db.prepare('PRAGMA table_info(repair_orders)').all().map(c => c.name);
  // Origem da ordem: 'os' (ordem de serviço completa) ou 'rapido' (serviço feito, registrado direto)
  if (roCols.length && !roCols.includes('source')) db.exec("ALTER TABLE repair_orders ADD COLUMN source TEXT NOT NULL DEFAULT 'os'");
  // Link para o cliente acompanhar a OS (código aleatório, impossível de adivinhar) e quando o cliente foi avisado que ficou pronto
  if (roCols.length && !roCols.includes('public_token')) db.exec('ALTER TABLE repair_orders ADD COLUMN public_token TEXT');
  if (roCols.length && !roCols.includes('ready_notified_at')) db.exec('ALTER TABLE repair_orders ADD COLUMN ready_notified_at TEXT');
  if (roCols.length) {
    const setTok = db.prepare('UPDATE repair_orders SET public_token = ? WHERE id = ?');
    for (const o of db.prepare('SELECT id FROM repair_orders WHERE public_token IS NULL').all()) setTok.run(newPublicToken(), o.id);
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_repair_orders_token ON repair_orders(public_token)');
  }
  // LC Cell: tabela de preços das peças por aparelho (custo pesquisado no fornecedor)
  db.exec(`CREATE TABLE IF NOT EXISTS repair_prices (
    id INTEGER PRIMARY KEY,
    model TEXT NOT NULL,
    service_id INTEGER NOT NULL REFERENCES repair_services(id) ON DELETE CASCADE,
    quality TEXT NOT NULL DEFAULT '',
    part_cost REAL NOT NULL CHECK (part_cost >= 0),
    supplier TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '',
    checked_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (model, service_id, quality)
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_repair_prices_model ON repair_prices(model)');
  // Robô de preços: resultado da última conferência de cada link e histórico de mudanças
  const rpCols = db.prepare('PRAGMA table_info(repair_prices)').all().map(c => c.name);
  for (const [c, def] of [['bot_status', 'TEXT'], ['bot_msg', 'TEXT'], ['bot_price', 'REAL'], ['bot_available', 'INTEGER'], ['bot_checked_at', 'TEXT']]) {
    if (!rpCols.includes(c)) db.exec(`ALTER TABLE repair_prices ADD COLUMN ${c} ${def}`);
  }
  db.exec(`CREATE TABLE IF NOT EXISTS repair_price_history (
    id INTEGER PRIMARY KEY,
    price_id INTEGER NOT NULL REFERENCES repair_prices(id) ON DELETE CASCADE,
    old_cost REAL NOT NULL,
    new_cost REAL NOT NULL,
    source TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_rph_price ON repair_price_history(price_id)');
  // Robô de preços: referência do Mercado Livre por linha da tabela
  const rpCols2 = db.prepare('PRAGMA table_info(repair_prices)').all().map(c => c.name);
  for (const [c, def] of [['ml_min', 'REAL'], ['ml_median', 'REAL'], ['ml_count', 'INTEGER'], ['ml_url', 'TEXT'], ['ml_msg', 'TEXT'], ['ml_checked_at', 'TEXT']]) {
    if (!rpCols2.includes(c)) db.exec(`ALTER TABLE repair_prices ADD COLUMN ${c} ${def}`);
  }
  // Chaves de integrações (Mercado Livre). Fica fora de settings porque /api/settings é lido por todos os usuários.
  db.exec('CREATE TABLE IF NOT EXISTS integrations (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  // Robô do WhatsApp: conversa de cada telefone (etapa do orçamento) e mensagens trocadas
  db.exec(`CREATE TABLE IF NOT EXISTS wa_sessions (
    phone TEXT PRIMARY KEY,
    name TEXT,
    state TEXT NOT NULL DEFAULT '{}',
    human_until TEXT,
    updated_at TEXT NOT NULL,
    sim INTEGER NOT NULL DEFAULT 0
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS wa_messages (
    id INTEGER PRIMARY KEY,
    phone TEXT NOT NULL,
    dir TEXT NOT NULL CHECK (dir IN ('in', 'out')),
    body TEXT NOT NULL,
    created_at TEXT NOT NULL,
    sim INTEGER NOT NULL DEFAULT 0
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_wa_messages_phone ON wa_messages(phone, id)');
  // Pedidos da página do cliente do LC Cell (vindos do site online pelo Supabase, ou da página local)
  db.exec(`CREATE TABLE IF NOT EXISTS site_requests (
    id INTEGER PRIMARY KEY,
    remote_id INTEGER UNIQUE,
    source TEXT NOT NULL DEFAULT 'site',
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    model TEXT NOT NULL,
    service TEXT NOT NULL,
    option_label TEXT,
    price REAL,
    preferred_date TEXT,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'novo' CHECK (status IN ('novo', 'atendido', 'descartado')),
    sent_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT
  )`);
  // Fotos dos produtos (aparecem no cadastro e no catálogo online)
  db.exec(`CREATE TABLE IF NOT EXISTS product_photos (
    product_id INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
    mime TEXT NOT NULL,
    data BLOB NOT NULL,
    version TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  // Adega: cartão na venda (parcelas, taxa da maquininha, valor cobrado) e despesa da taxa ligada à venda
  const sCols = db.prepare('PRAGMA table_info(sales)').all().map(c => c.name);
  if (sCols.length && !sCols.includes('installments')) db.exec('ALTER TABLE sales ADD COLUMN installments INTEGER');
  if (sCols.length && !sCols.includes('card_fee')) db.exec('ALTER TABLE sales ADD COLUMN card_fee REAL NOT NULL DEFAULT 0');
  if (sCols.length && !sCols.includes('fee_passed')) db.exec('ALTER TABLE sales ADD COLUMN fee_passed INTEGER NOT NULL DEFAULT 0');
  if (sCols.length && !sCols.includes('amount_charged')) db.exec('ALTER TABLE sales ADD COLUMN amount_charged REAL');
  // Adega: venda agendada (entrega/retirada marcada para uma data). O estoque sai na hora (fica reservado).
  if (sCols.length && !sCols.includes('schedule_status')) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec("ALTER TABLE sales ADD COLUMN schedule_status TEXT CHECK (schedule_status IN ('agendada','entregue'))");
      db.exec('ALTER TABLE sales ADD COLUMN delivered_at TEXT');
      db.exec('ALTER TABLE sales ADD COLUMN paid INTEGER NOT NULL DEFAULT 1');
      // Vendas já lançadas com data futura (data da venda depois do dia em que foi registrada) viram agendadas.
      const future = db.prepare("SELECT id, sale_date FROM sales WHERE status = 'ativa' AND date(sale_date) > date(created_at)").all();
      const now = new Date();
      const p2 = n => String(n).padStart(2, '0');
      const stamp = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())} ${p2(now.getHours())}:${p2(now.getMinutes())}:${p2(now.getSeconds())}`;
      for (const s of future) {
        db.prepare("UPDATE sales SET schedule_status = 'agendada', paid = 0 WHERE id = ?").run(s.id);
        db.prepare(`INSERT INTO audit_log (user_id, user_name, action, entity, entity_id, details, created_at) VALUES (NULL, 'Sistema', 'agendou', 'venda', ?, ?, ?)`)
          .run(s.id, `Venda com data futura (${s.sale_date}) passou para Vendas agendadas · pagamento marcado como "na entrega"`, stamp);
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  const eCols = db.prepare('PRAGMA table_info(expenses)').all().map(c => c.name);
  if (eCols.length && !eCols.includes('sale_id')) db.exec('ALTER TABLE expenses ADD COLUMN sale_id INTEGER REFERENCES sales(id)');
  if (svcCols.length && !svcCols.includes('labor_pct')) db.exec('ALTER TABLE repair_services ADD COLUMN labor_pct REAL NOT NULL DEFAULT 30 CHECK (labor_pct >= 0)');

  const cols = db.prepare('PRAGMA table_info(sale_items)').all().map(c => c.name);
  if (!cols.includes('cost_manual')) db.exec('ALTER TABLE sale_items ADD COLUMN cost_manual INTEGER NOT NULL DEFAULT 0');

  // Novos tipos de movimentação: o SQLite não altera CHECK, então a tabela é recriada com todos os registros.
  const movSql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'stock_movements'").get().sql;
  if (!movSql.includes("'entrada_venda'")) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    db.exec(`VACUUM INTO '${path.join(BACKUP_DIR, `antes-da-atualizacao-${stamp}.db`).replace(/'/g, "''")}'`);
    const cols = 'id, variant_id, type, qty, unit_cost, total_cost, qty_before, qty_after, avg_before, avg_after, ref_type, ref_id, reason, movement_date, user_id, created_at';
    const create = movSql.replace(/CREATE TABLE (IF NOT EXISTS )?"?stock_movements"?/, 'CREATE TABLE stock_movements_new')
      .replace(/CHECK \(type IN \([^)]*\)\)/, `CHECK (type IN (${MOV_TYPES_SQL}))`);
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(create);
      db.exec(`INSERT INTO stock_movements_new (${cols}) SELECT ${cols} FROM stock_movements`);
      db.exec('DROP TABLE stock_movements');
      db.exec('ALTER TABLE stock_movements_new RENAME TO stock_movements');
      db.exec('CREATE INDEX IF NOT EXISTS idx_mov_variant ON stock_movements(variant_id, id)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_mov_date ON stock_movements(movement_date)');
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON');
    }
  }

  // Clientes separados por negócio: a tabela ganha "biz" e o código passa a ser único dentro de cada negócio.
  // Quem só tem ordens de serviço vira cliente do LC Cell; quem tem vendas fica na adega; quem tem os dois ganha um cadastro em cada.
  const cusCols = db.prepare('PRAGMA table_info(customers)').all().map(c => c.name);
  if (!cusCols.includes('biz')) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    db.exec(`VACUUM INTO '${path.join(BACKUP_DIR, `antes-de-separar-clientes-${stamp}.db`).replace(/'/g, "''")}'`);
    const cols = 'id, code, name, phone, document, email, address, notes, active, created_at';
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`CREATE TABLE customers_new (
  id INTEGER PRIMARY KEY,
  biz TEXT NOT NULL DEFAULT 'adega' CHECK (biz IN ('adega','cell')),
  code INTEGER NOT NULL,
  name TEXT NOT NULL,
  phone TEXT,
  document TEXT,
  email TEXT,
  address TEXT,
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE (biz, code)
)`);
      const hasRepairs = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'repair_orders'").get();
      const cellExpr = hasRepairs
        ? "CASE WHEN EXISTS (SELECT 1 FROM repair_orders o WHERE o.customer_id = c.id) AND NOT EXISTS (SELECT 1 FROM sales s WHERE s.customer_id = c.id) THEN 'cell' ELSE 'adega' END"
        : "'adega'";
      db.exec(`INSERT INTO customers_new (biz, ${cols}) SELECT ${cellExpr}, ${cols.split(', ').map(x => `c.${x}`).join(', ')} FROM customers c`);
      if (hasRepairs) {
        // Cliente com vendas e com ordens de serviço: cópia do cadastro no LC Cell, e as ordens passam para ela
        const both = db.prepare(`SELECT c.* FROM customers c WHERE EXISTS (SELECT 1 FROM repair_orders o WHERE o.customer_id = c.id)
          AND EXISTS (SELECT 1 FROM sales s WHERE s.customer_id = c.id) ORDER BY c.code`).all();
        const ins = db.prepare(`INSERT INTO customers_new (biz, code, name, phone, document, email, address, notes, active, created_at)
          VALUES ('cell', ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        for (const c of both) {
          const next = db.prepare("SELECT IFNULL(MAX(code), 0) + 1 AS n FROM customers_new WHERE biz = 'cell'").get().n + 100000;
          const nid = Number(ins.run(next, c.name, c.phone, c.document, c.email, c.address, c.notes, c.active, c.created_at).lastInsertRowid);
          db.prepare('UPDATE repair_orders SET customer_id = ? WHERE customer_id = ?').run(nid, c.id);
        }
        // Numeração própria do LC Cell, a partir de 0001, na ordem dos códigos antigos
        const cell = db.prepare("SELECT id FROM customers_new WHERE biz = 'cell' ORDER BY code, id").all();
        cell.forEach((c, i) => db.prepare('UPDATE customers_new SET code = ? WHERE id = ?').run(-(i + 1), c.id));
        db.exec("UPDATE customers_new SET code = -code WHERE biz = 'cell'");
      }
      db.exec('DROP TABLE customers');
      db.exec('ALTER TABLE customers_new RENAME TO customers');
      db.exec('CREATE INDEX IF NOT EXISTS idx_customers_biz ON customers(biz, active)');
      const bad = db.prepare('PRAGMA foreign_key_check').all();
      if (bad.length) throw new Error(`Separação de clientes: referências inválidas (${bad.length}).`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON');
    }
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_customers_biz ON customers(biz, active)');
}

export function closeDb() {
  if (db) { db.close(); db = null; }
}

/** Executa fn dentro de uma transação; desfaz tudo se lançar erro. */
export function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export const one = (sql, ...p) => db.prepare(sql).get(...p);
export const all = (sql, ...p) => db.prepare(sql).all(...p);
export const run = (sql, ...p) => db.prepare(sql).run(...p);

export function getSetting(key) {
  const row = one('SELECT value FROM settings WHERE key = ?', key);
  return row ? row.value : DEFAULT_SETTINGS[key];
}
export function getSettingJSON(key) {
  try { return JSON.parse(getSetting(key)); } catch { return []; }
}

/** Tabela de preços do LC Cell: fornecedores arquivados (cell_suppliers_off, lista JSON) ficam guardados,
 *  mas saem da tabela, do robô, do Mercado Livre e do sino. Use em WHERE de repair_prices. */
export const ACTIVE_SUPPLIER_SQL = "supplier NOT IN (SELECT value FROM json_each(COALESCE((SELECT value FROM settings WHERE key = 'cell_suppliers_off'), '[]')))";
export function suppliersOff() {
  try { const v = JSON.parse(getSetting('cell_suppliers_off') || '[]'); return Array.isArray(v) ? v.map(String) : []; } catch { return []; }
}
