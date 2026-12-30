// Geração automática de códigos (SKU): só números, em sequência a partir de 10001.
// Novos itens recebem o próximo número livre. Códigos digitados à mão são mantidos.

const FIRST = 10001;

/** Próximo número livre (não grava). */
export function makeSku(db) {
  const r = db.prepare(`SELECT MAX(CAST(sku AS INTEGER)) AS n FROM variants
    WHERE sku <> '' AND sku NOT GLOB '*[^0-9]*'`).get();
  return String(Math.max(FIRST, (r?.n || 0) + 1));
}

/** Preenche o código da variante se estiver vazio. Devolve o código final. */
export function ensureSku(db, variantId) {
  const cur = db.prepare('SELECT sku FROM variants WHERE id = ?').get(variantId);
  if (!cur) return null;
  if (cur.sku && cur.sku.trim()) return cur.sku;
  const sku = makeSku(db);
  db.prepare('UPDATE variants SET sku = ? WHERE id = ?').run(sku, variantId);
  return sku;
}

/** Preenche todos os códigos vazios. Devolve quantos foram criados. */
export function fillMissingSkus(db) {
  const ids = db.prepare("SELECT v.id FROM variants v JOIN products p ON p.id = v.product_id JOIN brands b ON b.id = p.brand_id JOIN categories c ON c.id = p.category_id JOIN sizes s ON s.id = v.size_id WHERE v.sku IS NULL OR trim(v.sku) = '' ORDER BY c.sort, c.name, b.name, p.name, s.ml, v.id").all();
  for (const { id } of ids) ensureSku(db, id);
  return ids.length;
}

/** Erro se outro item já usa o código. */
export function skuInUse(db, sku, exceptId = 0) {
  if (!sku || !String(sku).trim()) return null;
  return db.prepare(`SELECT b.name || ' ' || p.name || ' ' || s.label AS name FROM variants v JOIN products p ON p.id = v.product_id
    JOIN brands b ON b.id = p.brand_id JOIN sizes s ON s.id = v.size_id WHERE v.sku = ? COLLATE NOCASE AND v.id <> ?`).get(String(sku).trim(), exceptId)?.name || null;
}
