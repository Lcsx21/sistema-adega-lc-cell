import { Router } from 'express';
import crypto from 'node:crypto';
import { all, db, getSetting, one, run, tx } from '../db.js';
import { ensureSku, skuInUse } from '../sku.js';
import { audit, can, requirePerm } from '../auth.js';
import { HttpError, int, nowLocal, num, round2, str, wrap } from '../util.js';

const r = Router();
const view = requirePerm('products.view');
const edit = requirePerm('products.edit');

// ---------- Categorias ----------
r.get('/categories', view, wrap((_req, res) => {
  res.json(all(`SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) AS products
                FROM categories c ORDER BY c.sort, c.name`));
}));
r.post('/categories', edit, wrap((req, res) => {
  const name = str(req.body.name, 'Nome da categoria', { required: true, max: 60 });
  if (one('SELECT id FROM categories WHERE name = ?', name)) throw new HttpError(409, 'Categoria já existe.');
  const { m } = one('SELECT IFNULL(MAX(sort), 0) + 1 AS m FROM categories');
  const { lastInsertRowid } = run('INSERT INTO categories (name, sort) VALUES (?, ?)', name, m);
  audit(req.user, 'criou', 'categoria', lastInsertRowid, name);
  res.json({ id: lastInsertRowid });
}));
r.put('/categories/:id', edit, wrap((req, res) => {
  const name = str(req.body.name, 'Nome da categoria', { required: true, max: 60 });
  const dup = one('SELECT id FROM categories WHERE name = ? AND id <> ?', name, req.params.id);
  if (dup) throw new HttpError(409, 'Categoria já existe.');
  run('UPDATE categories SET name = ? WHERE id = ?', name, req.params.id);
  audit(req.user, 'renomeou', 'categoria', Number(req.params.id), name);
  res.json({ ok: true });
}));
r.delete('/categories/:id', edit, wrap((req, res) => {
  const c = one('SELECT * FROM categories WHERE id = ?', req.params.id);
  if (!c) throw new HttpError(404, 'Categoria não encontrada.');
  if (one('SELECT id FROM products WHERE category_id = ? LIMIT 1', c.id)) throw new HttpError(409, 'Há produtos nesta categoria. Mova-os ou exclua-os antes.');
  run('DELETE FROM categories WHERE id = ?', c.id);
  audit(req.user, 'excluiu', 'categoria', c.id, c.name);
  res.json({ ok: true });
}));

// ---------- Marcas ----------
r.get('/brands', view, wrap((_req, res) => {
  res.json(all(`SELECT b.*, (SELECT COUNT(*) FROM products p WHERE p.brand_id = b.id) AS products
                FROM brands b ORDER BY b.name`));
}));
r.post('/brands', edit, wrap((req, res) => {
  const name = str(req.body.name, 'Nome da marca', { required: true, max: 60 });
  if (one('SELECT id FROM brands WHERE name = ?', name)) throw new HttpError(409, 'Marca já existe.');
  const { lastInsertRowid } = run('INSERT INTO brands (name) VALUES (?)', name);
  audit(req.user, 'criou', 'marca', lastInsertRowid, name);
  res.json({ id: lastInsertRowid });
}));
r.put('/brands/:id', edit, wrap((req, res) => {
  const name = str(req.body.name, 'Nome da marca', { required: true, max: 60 });
  if (one('SELECT id FROM brands WHERE name = ? AND id <> ?', name, req.params.id)) throw new HttpError(409, 'Marca já existe.');
  run('UPDATE brands SET name = ? WHERE id = ?', name, req.params.id);
  audit(req.user, 'renomeou', 'marca', Number(req.params.id), name);
  res.json({ ok: true });
}));
r.delete('/brands/:id', edit, wrap((req, res) => {
  const b = one('SELECT * FROM brands WHERE id = ?', req.params.id);
  if (!b) throw new HttpError(404, 'Marca não encontrada.');
  if (one('SELECT id FROM products WHERE brand_id = ? LIMIT 1', b.id)) throw new HttpError(409, 'Há produtos desta marca. Exclua-os antes.');
  run('DELETE FROM brands WHERE id = ?', b.id);
  audit(req.user, 'excluiu', 'marca', b.id, b.name);
  res.json({ ok: true });
}));

// ---------- Tamanhos ----------
r.get('/sizes', view, wrap((_req, res) => res.json(all('SELECT * FROM sizes ORDER BY ml'))));
r.post('/sizes', edit, wrap((req, res) => {
  const ml = int(req.body.ml, 'Volume (ml)', { min: 1 });
  if (one('SELECT id FROM sizes WHERE ml = ?', ml)) throw new HttpError(409, 'Este volume já existe.');
  const label = str(req.body.label, 'Rótulo', { max: 20 }) || (ml >= 1000 ? `${String(ml / 1000).replace('.', ',')} litro${ml >= 2000 ? 's' : ''}` : `${ml} ml`);
  const { lastInsertRowid } = run('INSERT INTO sizes (ml, label) VALUES (?, ?)', ml, label);
  audit(req.user, 'criou', 'volume', lastInsertRowid, label);
  res.json({ id: lastInsertRowid });
}));

// ---------- Variantes (produto + volume = item de estoque) ----------
export const VARIANT_SELECT = `
  SELECT v.id, v.product_id, v.size_id, v.sku, v.sale_price, v.min_stock, v.qty, v.avg_cost, v.active,
         p.name AS product, p.active AS product_active, b.id AS brand_id, b.name AS brand,
         c.id AS category_id, c.name AS category, s.ml, s.label AS size,
         b.name || ' ' || p.name || ' ' || s.label AS full_name,
         (SELECT COUNT(*) FROM stock_movements m WHERE m.variant_id = v.id) AS movements,
         (SELECT version FROM product_photos ph WHERE ph.product_id = p.id) AS photo_v
  FROM variants v
  JOIN products p ON p.id = v.product_id
  JOIN brands b ON b.id = p.brand_id
  JOIN categories c ON c.id = p.category_id
  JOIN sizes s ON s.id = v.size_id`;

export function decorateVariant(v, user) {
  // "Baixo" só vale para itens que a loja trabalha (já tiveram movimentação ou têm saldo)
  const out = { ...v, stock_value: round2(v.qty * v.avg_cost), low: (v.movements > 0 || v.qty !== 0) && v.qty <= v.min_stock };
  out.unit_profit = v.sale_price > 0 && v.avg_cost > 0 ? round2(v.sale_price - v.avg_cost) : null;
  out.margin = v.sale_price > 0 && v.avg_cost > 0 ? round2(((v.sale_price - v.avg_cost) / v.sale_price) * 100) : null;
  if (!can(user, 'costs.view')) { delete out.avg_cost; delete out.stock_value; delete out.unit_profit; delete out.margin; }
  return out;
}

r.get('/variants', requirePerm('stock.view'), wrap((req, res) => {
  const where = [];
  const p = [];
  if (req.query.active !== 'all') where.push('v.active = 1 AND p.active = 1');
  if (req.query.category_id) { where.push('c.id = ?'); p.push(Number(req.query.category_id)); }
  if (req.query.brand_id) { where.push('b.id = ?'); p.push(Number(req.query.brand_id)); }
  if (req.query.size_id) { where.push('s.id = ?'); p.push(Number(req.query.size_id)); }
  if (req.query.in_stock === '1') where.push('v.qty > 0');
  const worked = '(v.qty <> 0 OR EXISTS (SELECT 1 FROM stock_movements m WHERE m.variant_id = v.id))';
  if (req.query.low === '1') where.push(`v.qty <= v.min_stock AND ${worked}`);
  if (req.query.worked === '1') where.push(worked);
  if (req.query.q) {
    for (const term of String(req.query.q).trim().split(/\s+/)) {
      where.push(`(b.name || ' ' || p.name || ' ' || s.label || ' ' || IFNULL(v.sku,'') || ' ' || c.name) LIKE ?`);
      p.push(`%${term}%`);
    }
  }
  const sql = `${VARIANT_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.sort, b.name, p.name, s.ml`;
  res.json(all(sql, ...p).map(v => decorateVariant(v, req.user)));
}));

r.put('/variants/:id', edit, wrap((req, res) => {
  const v = one('SELECT * FROM variants WHERE id = ?', req.params.id);
  if (!v) throw new HttpError(404, 'Item não encontrado.');
  const b = req.body;
  const sale_price = b.sale_price === undefined ? v.sale_price : round2(num(b.sale_price, 'Preço de venda'));
  const min_stock = b.min_stock === undefined ? v.min_stock : int(b.min_stock, 'Estoque mínimo');
  const sku = b.sku === undefined ? v.sku : str(b.sku, 'Código', { max: 40 });
  const active = b.active === undefined ? v.active : (b.active ? 1 : 0);
  checkSku(sku, v.id);
  const changes0 = [];
  run('UPDATE variants SET sale_price = ?, min_stock = ?, sku = ?, active = ? WHERE id = ?', sale_price, min_stock, sku, active, v.id);
  const finalSku = ensureSku(db, v.id);
  if ((finalSku || '') !== (v.sku || '')) changes0.push(`código ${v.sku || '—'} → ${finalSku}`);
  const changes = changes0;
  if (sale_price !== v.sale_price) changes.push(`preço ${v.sale_price} → ${sale_price}`);
  if (min_stock !== v.min_stock) changes.push(`mínimo ${v.min_stock} → ${min_stock}`);
  if (active !== v.active) changes.push(active ? 'reativado' : 'desativado');
  audit(req.user, 'alterou', 'item de estoque', v.id, changes.join(', ') || 'sem alterações');
  res.json({ ok: true, sku: finalSku });
}));

// ---------- Produtos ----------
function productWithVariants(id, user) {
  const p = one(`SELECT p.*, b.name AS brand, c.name AS category FROM products p
                 JOIN brands b ON b.id = p.brand_id JOIN categories c ON c.id = p.category_id WHERE p.id = ?`, id);
  if (!p) return null;
  p.variants = all(`${VARIANT_SELECT} WHERE v.product_id = ? ORDER BY s.ml`, id).map(v => decorateVariant(v, user));
  return p;
}

r.get('/products', view, wrap((req, res) => {
  const where = [];
  const p = [];
  if (req.query.category_id) { where.push('p.category_id = ?'); p.push(Number(req.query.category_id)); }
  if (req.query.brand_id) { where.push('p.brand_id = ?'); p.push(Number(req.query.brand_id)); }
  if (req.query.active === '1') where.push('p.active = 1');
  if (req.query.q) {
    for (const term of String(req.query.q).trim().split(/\s+/)) {
      where.push(`(b.name || ' ' || p.name || ' ' || c.name) LIKE ?`);
      p.push(`%${term}%`);
    }
  }
  const products = all(`SELECT p.*, b.name AS brand, c.name AS category, c.sort AS category_sort,
    (SELECT version FROM product_photos ph WHERE ph.product_id = p.id) AS photo_v FROM products p
    JOIN brands b ON b.id = p.brand_id JOIN categories c ON c.id = p.category_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.sort, b.name, p.name`, ...p);
  const variants = all(`${VARIANT_SELECT} ORDER BY s.ml`);
  const byProduct = new Map();
  for (const v of variants) {
    if (!byProduct.has(v.product_id)) byProduct.set(v.product_id, []);
    byProduct.get(v.product_id).push(decorateVariant(v, req.user));
  }
  res.json(products.map(pr => ({ ...pr, variants: byProduct.get(pr.id) || [] })));
}));

r.get('/products/:id', view, wrap((req, res) => {
  const p = productWithVariants(Number(req.params.id), req.user);
  if (!p) throw new HttpError(404, 'Produto não encontrado.');
  p.photo_v = one('SELECT version FROM product_photos WHERE product_id = ?', p.id)?.version ?? null;
  res.json(p);
}));

function resolveBrand(b) {
  if (b.brand_id) {
    const brand = one('SELECT id FROM brands WHERE id = ?', Number(b.brand_id));
    if (!brand) throw new HttpError(400, 'Marca inválida.');
    return brand.id;
  }
  const name = str(b.brand_name, 'Marca', { required: true, max: 60 });
  const ex = one('SELECT id FROM brands WHERE name = ?', name);
  return ex ? ex.id : Number(run('INSERT INTO brands (name) VALUES (?)', name).lastInsertRowid);
}

function parseVariants(list) {
  if (!Array.isArray(list) || !list.length) throw new HttpError(400, 'Selecione pelo menos um volume disponível para o produto.');
  const seen = new Set();
  const skus = new Set();
  const defMin = Number(getSetting('default_min_stock')) || 0;
  return list.map(v => {
    const size_id = Number(v.size_id);
    if (!one('SELECT id FROM sizes WHERE id = ?', size_id)) throw new HttpError(400, 'Volume inválido.');
    if (seen.has(size_id)) throw new HttpError(400, 'Volume repetido.');
    seen.add(size_id);
    return {
      size_id,
      sale_price: v.sale_price === '' || v.sale_price == null ? 0 : round2(num(v.sale_price, 'Preço de venda')),
      min_stock: v.min_stock === '' || v.min_stock == null ? defMin : int(v.min_stock, 'Estoque mínimo'),
      sku: (() => {
        const s = str(v.sku, 'Código', { max: 40 });
        if (s) { if (skus.has(s.toUpperCase())) throw new HttpError(400, `Código ${s} repetido.`); skus.add(s.toUpperCase()); }
        return s;
      })(),
    };
  });
}

function checkSku(sku, exceptId) {
  if (sku && !/^[A-Za-z0-9]+$/.test(sku)) throw new HttpError(400, `O código ${sku} deve ter só letras e números, sem espaços ou símbolos.`);
  const other = skuInUse(db, sku, exceptId);
  if (other) throw new HttpError(409, `O código ${sku} já é usado por ${other}.`);
}

r.post('/products', edit, wrap((req, res) => {
  const b = req.body;
  const id = tx(() => {
    const category_id = Number(b.category_id);
    if (!one('SELECT id FROM categories WHERE id = ?', category_id)) throw new HttpError(400, 'Categoria inválida.');
    const brand_id = resolveBrand(b);
    const name = str(b.name, 'Nome / versão do produto', { required: true, max: 100 });
    if (one('SELECT id FROM products WHERE brand_id = ? AND name = ?', brand_id, name)) throw new HttpError(409, 'Já existe um produto com esta marca e nome.');
    const variants = parseVariants(b.variants);
    const now = nowLocal();
    const pid = Number(run('INSERT INTO products (category_id, brand_id, name, notes, created_at) VALUES (?, ?, ?, ?, ?)',
      category_id, brand_id, name, str(b.notes, 'Observações', { max: 1000 }), now).lastInsertRowid);
    for (const v of variants) {
      checkSku(v.sku, 0);
      run('INSERT INTO variants (product_id, size_id, sale_price, min_stock, sku, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        pid, v.size_id, v.sale_price, v.min_stock, v.sku, now);
    }
    for (const { id: vid } of all('SELECT id FROM variants WHERE product_id = ?', pid)) ensureSku(db, vid);
    audit(req.user, 'criou', 'produto', pid, `${name} (${variants.length} volume(s))`);
    return pid;
  });
  res.json(productWithVariants(id, req.user));
}));

r.put('/products/:id', edit, wrap((req, res) => {
  const b = req.body;
  const id = Number(req.params.id);
  tx(() => {
    const cur = one('SELECT * FROM products WHERE id = ?', id);
    if (!cur) throw new HttpError(404, 'Produto não encontrado.');
    const category_id = Number(b.category_id ?? cur.category_id);
    if (!one('SELECT id FROM categories WHERE id = ?', category_id)) throw new HttpError(400, 'Categoria inválida.');
    const brand_id = b.brand_id || b.brand_name ? resolveBrand(b) : cur.brand_id;
    const name = str(b.name ?? cur.name, 'Nome / versão do produto', { required: true, max: 100 });
    if (one('SELECT id FROM products WHERE brand_id = ? AND name = ? AND id <> ?', brand_id, name, id)) throw new HttpError(409, 'Já existe um produto com esta marca e nome.');
    const active = b.active === undefined ? cur.active : (b.active ? 1 : 0);
    run('UPDATE products SET category_id = ?, brand_id = ?, name = ?, notes = ?, active = ? WHERE id = ?',
      category_id, brand_id, name, b.notes === undefined ? cur.notes : str(b.notes, 'Observações', { max: 1000 }), active, id);

    const log = [];
    if (b.variants !== undefined) {
      const wanted = parseVariants(b.variants);
      const existing = all('SELECT v.*, (SELECT COUNT(*) FROM stock_movements m WHERE m.variant_id = v.id) AS movs FROM variants v WHERE product_id = ?', id);
      const wantedIds = new Set(wanted.map(w => w.size_id));
      for (const w of wanted) {
        const ex = existing.find(e => e.size_id === w.size_id);
        checkSku(w.sku, ex?.id ?? 0);
        if (ex) {
          run('UPDATE variants SET sale_price = ?, min_stock = ?, sku = ?, active = 1 WHERE id = ?', w.sale_price, w.min_stock, w.sku, ex.id);
        } else {
          run('INSERT INTO variants (product_id, size_id, sale_price, min_stock, sku, created_at) VALUES (?, ?, ?, ?, ?, ?)',
            id, w.size_id, w.sale_price, w.min_stock, w.sku, nowLocal());
          log.push(`+volume ${w.size_id}`);
        }
      }
      for (const ex of existing.filter(e => !wantedIds.has(e.size_id))) {
        if (ex.qty !== 0) throw new HttpError(409, 'Não é possível remover um volume que ainda tem estoque. Zere o estoque com um ajuste antes.');
        // Com histórico, apenas desativa para preservar relatórios
        const hasMarket = one('SELECT 1 FROM market_prices WHERE variant_id = ? LIMIT 1', ex.id);
        if (ex.movs > 0 || hasMarket) run('UPDATE variants SET active = 0 WHERE id = ?', ex.id);
        else run('DELETE FROM variants WHERE id = ?', ex.id);
        log.push(`-volume ${ex.size_id}`);
      }
    }
    for (const { id: vid } of all('SELECT id FROM variants WHERE product_id = ?', id)) ensureSku(db, vid);
    audit(req.user, 'alterou', 'produto', id, [name, ...log].join(' '));
  });
  res.json(productWithVariants(id, req.user));
}));

r.delete('/products/:id', edit, wrap((req, res) => {
  const id = Number(req.params.id);
  const p = one('SELECT * FROM products WHERE id = ?', id);
  if (!p) throw new HttpError(404, 'Produto não encontrado.');
  const used = one('SELECT COUNT(*) AS n FROM stock_movements m JOIN variants v ON v.id = m.variant_id WHERE v.product_id = ?', id).n;
  if (used > 0) {
    throw new HttpError(409, 'Este produto possui movimentações registradas e não pode ser excluído. Desative-o para escondê-lo das telas de venda e compra.');
  }
  tx(() => {
    run('DELETE FROM market_prices WHERE variant_id IN (SELECT id FROM variants WHERE product_id = ?)', id);
    run('DELETE FROM variants WHERE product_id = ?', id);
    run('DELETE FROM product_photos WHERE product_id = ?', id);
    run('DELETE FROM products WHERE id = ?', id);
  });
  audit(req.user, 'excluiu', 'produto', id, p.name);
  res.json({ ok: true });
}));

// ---------- Foto do produto (o navegador já reduz a imagem antes de enviar) ----------
const PHOTO_TYPES = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
r.put('/products/:id/photo', edit, wrap((req, res) => {
  const id = Number(req.params.id);
  const p = one('SELECT id, name FROM products WHERE id = ?', id);
  if (!p) throw new HttpError(404, 'Produto não encontrado.');
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body?.data || ''));
  if (!m) throw new HttpError(400, 'Envie uma foto PNG, JPG ou WebP.');
  const buf = Buffer.from(m[2], 'base64');
  const ok = m[1] === 'png' ? buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    : m[1] === 'jpeg' ? buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
      : buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP';
  if (!ok) throw new HttpError(400, 'O arquivo enviado não é uma imagem válida.');
  if (buf.length > 700 * 1024) throw new HttpError(400, 'Foto grande demais (máximo de 700 KB).');
  const version = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 10);
  run(`INSERT INTO product_photos (product_id, mime, data, version, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(product_id) DO UPDATE SET mime = excluded.mime, data = excluded.data, version = excluded.version, updated_at = excluded.updated_at`,
  id, PHOTO_TYPES[m[1]], buf, version, nowLocal());
  audit(req.user, 'enviou foto', 'produto', id, p.name);
  res.json({ ok: true, photo_v: version });
}));
r.delete('/products/:id/photo', edit, wrap((req, res) => {
  const id = Number(req.params.id);
  if (run('DELETE FROM product_photos WHERE product_id = ?', id).changes) audit(req.user, 'removeu foto', 'produto', id, '');
  res.json({ ok: true });
}));

export default r;
