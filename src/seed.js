// Catálogo inicial. Os volumes listados são as apresentações usuais de cada
// produto; podem ser ajustados na tela de Produtos. Preços não são pré-cadastrados:
// o preço de venda é definido pelo usuário e o custo vem das compras registradas.

export const SIZES = [
  [50, '50 ml'], [100, '100 ml'], [180, '180 ml'], [200, '200 ml'], [250, '250 ml'],
  [350, '350 ml'], [375, '375 ml'], [500, '500 ml'], [600, '600 ml'], [700, '700 ml'],
  [750, '750 ml'], [980, '980 ml'], [1000, '1 litro'], [1500, '1,5 litro'], [1750, '1,75 litro'],
  [3000, '3 litros'], [4500, '4,5 litros'],
];

export const CATEGORIES = [
  'Uísques', 'Vodkas', 'Gins', 'Runs', 'Tequilas', 'Conhaques', 'Licores', 'Cachaças',
  'Espumantes', 'Vinhos', 'Energéticos', 'Cervejas', 'Bebidas prontas',
];

// [categoria, marca, [[linha, [volumes em ml]], ...]]
const CATALOG = [
  ['Uísques', 'Johnnie Walker', [
    ['Red Label', [200, 500, 750, 1000]],
    ['Black Label', [200, 750, 1000]],
    ['Double Black', [750, 1000]],
    ['Gold Label Reserve', [750]],
    ['Green Label', [750]],
    ['Blue Label', [750]],
    ['Swing', [750]],
    ['Blonde', [750]],
  ]],
  ['Uísques', 'Chivas Regal', [
    ['12 anos', [750, 1000]],
    ['15 anos', [750]],
    ['18 anos', [750]],
    ['25 anos', [700]],
    ['Extra 13 anos', [750]],
    ['Mizunara', [700]],
  ]],
  ['Uísques', "Jack Daniel's", [
    ['Tradicional Old No. 7', [200, 375, 700, 1000]],
    ['Tennessee Honey', [375, 1000]],
    ['Tennessee Apple', [1000]],
    ['Tennessee Fire', [1000]],
    ['Gentleman Jack', [1000]],
    ['Single Barrel Select', [750]],
    ['Sinatra Select', [1000]],
    ['Bonded', [700]],
  ]],
  ['Uísques', "Ballantine's", [
    ['Finest', [750, 1000]],
    ['7 anos', [1000]],
    ['10 anos', [1000]],
    ['12 anos', [750]],
    ['17 anos', [750]],
    ['21 anos', [700]],
    ['30 anos', [700]],
  ]],
  ['Uísques', 'Old Parr', [
    ['12 anos', [750, 1000]],
    ['18 anos', [750]],
    ['Silver', [1000]],
    ['Tribute', [1000]],
  ]],
  ['Uísques', "Buchanan's", [
    ['Deluxe 12 anos', [750, 1000]],
    ['Master', [750]],
    ['Special Reserve 18 anos', [750]],
    ['Red Seal', [750]],
  ]],
  ['Uísques', 'White Horse', [['White Horse', [500, 1000]]]],
  ['Uísques', 'Black & White', [['Black & White', [1000]]]],
  ['Uísques', "Teacher's", [['Highland Cream', [1000]]]],
  ['Uísques', "Grant's", [['Triple Wood', [1000]]]],
  ['Uísques', "Dewar's", [['White Label', [750, 1000]], ['12 anos', [750]]]],
  ['Uísques', 'Jim Beam', [['White', [1000]], ['Honey', [1000]]]],
  ['Uísques', "Maker's Mark", [['Bourbon', [750, 1000]]]],
  ['Uísques', 'Wild Turkey', [['101', [1000]]]],
  ['Uísques', 'Woodford Reserve', [["Distiller's Select", [750, 1000]]]],
  ['Uísques', 'Four Roses', [['Bourbon', [700, 1000]]]],
  ['Uísques', 'Evan Williams', [['Black Label', [750, 1000]]]],
  ['Uísques', 'Jameson', [['Original', [750, 1000]]]],
  ['Uísques', 'The Glenlivet', [['12 anos', [750]], ['Founder\'s Reserve', [750]]]],
  ['Uísques', 'Glenfiddich', [['12 anos', [750]], ['15 anos', [750]]]],
  ['Uísques', 'Macallan', [['12 anos Double Cask', [700]], ['12 anos Sherry Oak', [700]]]],
  ['Uísques', 'The Singleton', [['12 anos', [750]]]],
  ['Uísques', 'Royal Salute', [['21 anos', [700]]]],
  ['Uísques', 'Crown Royal', [['Deluxe', [750, 1000]]]],
  ['Uísques', 'Buffalo Trace', [['Bourbon', [750, 1000]]]],
  ['Uísques', 'Aberlour', [['12 anos', [700]]]],
  ['Uísques', 'Laphroaig', [['10 anos', [750]]]],
  ['Uísques', 'Ardbeg', [['10 anos', [750]]]],
  ['Uísques', 'Hibiki', [['Japanese Harmony', [700]]]],
  ['Uísques', 'Suntory', [['Toki', [700]]]],

  ['Vodkas', 'Absolut', [['Original', [750, 1000]]]],
  ['Vodkas', 'Smirnoff', [['Nº 21', [600, 1000]]]],
  ['Vodkas', 'Grey Goose', [['Original', [750]]]],
  ['Vodkas', 'Ketel One', [['Original', [1000]]]],
  // Gins: volumes conferidos em anúncios de lojas brasileiras (dezembro de 2026)
  ['Gins', 'Tanqueray', [['London Dry', [375, 750]], ['Nº Ten', [750]], ['Flor de Sevilla', [700]], ['Rangpur', [700]]]],
  ['Gins', 'Beefeater', [['London Dry', [700, 750]], ['Pink Strawberry', [700, 750]], ['24', [750]]]],
  ['Gins', "Gordon's", [['London Dry', [750, 1000]], ['Pink', [700]]]],
  ['Gins', 'Bombay', [['Sapphire', [750, 1750]], ['Bramble', [700]]]],
  ['Gins', "Hendrick's", [['Original', [750]]]],
  ['Gins', 'Seagers', [['Dry', [980]], ['Silver', [750]]]],
  ['Gins', 'Rocks', [['Seco', [1000]], ['Strawberry', [1000]]]],
  ['Gins', 'Amázzoni', [['Original', [750]]]],
  ['Gins', 'Monkey 47', [['Schwarzwald Dry', [500]]]],
  ['Gins', 'Roku', [['Original', [700]]]],
  ['Gins', 'The Botanist', [['Islay Dry', [700]]]],
  ['Gins', 'Bulldog', [['London Dry', [750]]]],
  ['Gins', 'Gin Mare', [['Mediterranean', [700]]]],
  ['Gins', 'Larios', [['Original', [700]], ['Rosé', [700]]]],
  ['Gins', 'Citadelle', [['Original', [750]]]],
  ['Gins', "Gilbey's", [['London Dry', [700]]]],
  ['Gins', 'Harpoon', [['Original', [700]]]],
  ['Gins', 'Villa Ascenti', [['Original', [700]]]],
  ['Gins', 'Theros', [['Original', [1000]]]],
  ['Runs', 'Bacardi', [['Carta Blanca', [1000]], ['Carta Oro', [1000]]]],
  ['Runs', 'Havana Club', [['Añejo 3 años', [700]], ['Añejo 7 años', [700]]]],
  ['Runs', 'Captain Morgan', [['Spiced Gold', [750]]]],
  ['Tequilas', 'José Cuervo', [['Especial Silver', [750]], ['Especial Reposado', [750]]]],
  ['Tequilas', 'Patrón', [['Silver', [750]]]],
  ['Conhaques', 'Hennessy', [['V.S', [700]]]],
  ['Conhaques', 'Rémy Martin', [['V.S.O.P', [700]]]],
  ['Licores', 'Baileys', [['Original', [750]]]],
  ['Licores', 'Jägermeister', [['Original', [700, 1000]]]],
  ['Licores', 'Licor 43', [['Original', [700]]]],
  ['Cachaças', 'Ypióca', [['Prata', [1000]], ['Ouro', [1000]]]],
  ['Cachaças', 'Salinas', [['Tradicional', [600]]]],
  ['Espumantes', 'Chandon', [['Brut', [750]], ['Rosé', [750]]]],
  ['Vinhos', 'Casillero del Diablo', [['Cabernet Sauvignon', [750]]]],
  ['Energéticos', 'Red Bull', [['Energy Drink', [250, 350]]]],
  ['Energéticos', 'Monster', [['Energy', [500]]]],
  ['Cervejas', 'Heineken', [['Long Neck', [350]], ['Garrafa', [600]]]],
  ['Bebidas prontas', 'Smirnoff Ice', [['Original', [250]]]],
];

export function seedCatalog(db) {
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const insSize = db.prepare('INSERT OR IGNORE INTO sizes (ml, label) VALUES (?, ?)');
  for (const [ml, label] of SIZES) insSize.run(ml, label);

  const insCat = db.prepare('INSERT OR IGNORE INTO categories (name, sort) VALUES (?, ?)');
  CATEGORIES.forEach((c, i) => insCat.run(c, i));

  const catId = name => db.prepare('SELECT id FROM categories WHERE name = ?').get(name).id;
  const sizeId = ml => db.prepare('SELECT id FROM sizes WHERE ml = ?').get(ml).id;
  const insBrand = db.prepare('INSERT OR IGNORE INTO brands (name) VALUES (?)');
  const getBrand = db.prepare('SELECT id FROM brands WHERE name = ?');
  const insProd = db.prepare('INSERT INTO products (category_id, brand_id, name, created_at) VALUES (?, ?, ?, ?)');
  const insVar = db.prepare('INSERT INTO variants (product_id, size_id, created_at) VALUES (?, ?, ?)');

  for (const [cat, brand, lines] of CATALOG) {
    insBrand.run(brand);
    const brandId = getBrand.get(brand).id;
    for (const [name, volumes] of lines) {
      const { lastInsertRowid } = insProd.run(catId(cat), brandId, name, now);
      for (const ml of new Set(volumes)) insVar.run(lastInsertRowid, sizeId(ml), now);
    }
  }
}
