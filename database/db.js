const Database = require('better-sqlite3');
const path = require('path');
const bcrypt = require('bcryptjs');

const dbPath = path.join(__dirname, 'fivenutrition.db');
const db = new Database(dbPath);

// Enable WAL mode for better performance
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

function initDatabase() {
  db.exec(`
    -- Users table
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      phone TEXT,
      address TEXT,
      city TEXT,
      zip_code TEXT,
      role TEXT DEFAULT 'client' CHECK(role IN ('client', 'admin')),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Categories table
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      description TEXT,
      image TEXT,
      sort_order INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Products table
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      description TEXT,
      short_description TEXT,
      category_id INTEGER,
      base_price REAL NOT NULL DEFAULT 0,
      image_main TEXT,
      is_active INTEGER DEFAULT 1,
      is_featured INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL
    );

    -- Product variants (weight + flavor combinations)
    CREATE TABLE IF NOT EXISTS product_variants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      weight TEXT NOT NULL,
      flavor TEXT,
      price REAL NOT NULL,
      compare_price REAL,
      stock INTEGER DEFAULT 0,
      sku TEXT,
      is_active INTEGER DEFAULT 1,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    -- Product images
    CREATE TABLE IF NOT EXISTS product_images (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      image_path TEXT NOT NULL,
      sort_order INTEGER DEFAULT 0,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    -- Orders table
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      order_number TEXT UNIQUE NOT NULL,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      address TEXT NOT NULL,
      city TEXT NOT NULL,
      zip_code TEXT,
      notes TEXT,
      subtotal REAL NOT NULL,
      shipping_cost REAL DEFAULT 0,
      total_amount REAL NOT NULL,
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'confirmed', 'processing', 'shipping', 'delivered', 'cancelled')),
      payment_method TEXT DEFAULT 'cash_on_delivery',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    -- Order items
    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      product_id INTEGER,
      variant_id INTEGER,
      product_name TEXT NOT NULL,
      variant_info TEXT,
      quantity INTEGER NOT NULL,
      unit_price REAL NOT NULL,
      total_price REAL NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL,
      FOREIGN KEY (variant_id) REFERENCES product_variants(id) ON DELETE SET NULL
    );

    -- Cart table (for logged in users)
    CREATE TABLE IF NOT EXISTS cart_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      variant_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (variant_id) REFERENCES product_variants(id) ON DELETE CASCADE,
      UNIQUE(user_id, variant_id)
    );

    -- Site settings
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );

    -- Coupons table
    CREATE TABLE IF NOT EXISTS coupons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      discount_type TEXT DEFAULT 'percentage' CHECK(discount_type IN ('percentage', 'fixed')),
      discount_value REAL NOT NULL,
      min_cart_value REAL DEFAULT 0,
      valid_until DATETIME,
      is_active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Reviews table
    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      user_id INTEGER,
      rating INTEGER NOT NULL CHECK(rating >= 1 AND rating <= 5),
      comment TEXT,
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    -- Newsletters table
    CREATE TABLE IF NOT EXISTS newsletters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE,
      phone TEXT UNIQUE,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Safely add new columns to existing tables
  try { db.exec("ALTER TABLE orders ADD COLUMN coupon_code TEXT;"); } catch (e) {}
  try { db.exec("ALTER TABLE orders ADD COLUMN discount_amount REAL DEFAULT 0;"); } catch (e) {}
  try { db.exec("ALTER TABLE products ADD COLUMN objective TEXT;"); } catch (e) {}
  try { db.exec("ALTER TABLE products ADD COLUMN compare_price REAL;"); } catch (e) {}
  try { db.exec("ALTER TABLE products ADD COLUMN purchase_price REAL;"); } catch (e) {}
  try { db.exec("ALTER TABLE reviews ADD COLUMN guest_name TEXT;"); } catch (e) {}
  try { db.exec("ALTER TABLE product_variants ADD COLUMN purchase_price REAL DEFAULT 0;"); } catch (e) {}

  // Force update address if it's still default
  try { db.exec("UPDATE settings SET value = 'Immeuble Borj Agadir, Agadir 80000' WHERE key = 'store_address' AND value = 'Casablanca, Maroc'"); } catch (e) {}

  // Create default admin user
  const adminExists = db.prepare('SELECT id FROM users WHERE role = ?').get('admin');
  if (!adminExists) {
    const hash = bcrypt.hashSync(process.env.ADMIN_PASSWORD || 'Admin123!', 10);
    db.prepare(`
      INSERT INTO users (first_name, last_name, email, password_hash, role)
      VALUES (?, ?, ?, ?, ?)
    `).run('Admin', 'FiveNutrition', process.env.ADMIN_EMAIL || 'admin@fivenutrition.com', hash, 'admin');
    console.log('✅ Admin account created');
  }

  // Insert default categories
  const catCount = db.prepare('SELECT COUNT(*) as count FROM categories').get();
  if (catCount.count === 0) {
    const categories = [
      { name: 'Protéines', slug: 'proteines', description: 'Whey, Caséine, Isolate, Protéines végétales', sort_order: 1 },
      { name: 'Créatine', slug: 'creatine', description: 'Créatine Monohydrate, HCL et mélanges', sort_order: 2 },
      { name: 'Brûleurs de Graisse', slug: 'bruleurs', description: 'L-Carnitine, CLA, Thermogéniques', sort_order: 3 },
      { name: 'Pre-Workout', slug: 'pre-workout', description: 'Boosters d\'énergie et performance', sort_order: 4 },
      { name: 'BCAA & Acides Aminés', slug: 'bcaa', description: 'BCAA, EAA, Glutamine', sort_order: 5 },
      { name: 'Vitamines & Minéraux', slug: 'vitamines', description: 'Multivitamines, Oméga-3, Zinc, Magnésium', sort_order: 6 },
      { name: 'Snacks & Barres', slug: 'snacks', description: 'Barres protéinées, snacks sains', sort_order: 7 },
      { name: 'Gainers', slug: 'gainers', description: 'Mass gainers pour la prise de masse', sort_order: 8 },
    ];

    const insertCat = db.prepare('INSERT INTO categories (name, slug, description, sort_order) VALUES (?, ?, ?, ?)');
    for (const cat of categories) {
      insertCat.run(cat.name, cat.slug, cat.description, cat.sort_order);
    }
    console.log('✅ Default categories created');
  }

  // Insert default settings
  const settingsCount = db.prepare('SELECT COUNT(*) as count FROM settings').get();
  if (settingsCount.count === 0) {
    const defaultSettings = [
      { key: 'store_name', value: 'FiveNutrition' },
      { key: 'store_phone', value: '+212 6XX-XXXXXX' },
      { key: 'store_email', value: 'contact@fivenutrition.com' },
      { key: 'store_address', value: 'Immeuble Borj Agadir, Agadir 80000' },
      { key: 'shipping_cost', value: '35' },
      { key: 'free_shipping_threshold', value: '500' },
      { key: 'currency', value: 'MAD' },
      { key: 'currency_symbol', value: 'DH' },
    ];

    const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
    for (const s of defaultSettings) {
      insertSetting.run(s.key, s.value);
    }
    console.log('✅ Default settings created');
  }

  // Insert sample products if none exist
  const prodCount = db.prepare('SELECT COUNT(*) as count FROM products').get();
  if (prodCount.count === 0) {
    seedSampleProducts();
  }
}

function seedSampleProducts() {
  const products = [
    {
      name: 'Whey Protein Gold Standard',
      slug: 'whey-protein-gold-standard',
      description: 'La référence mondiale en matière de protéine whey. Formule riche en protéines de lactosérum isolées, avec une faible teneur en graisses et en sucres. Idéale pour la récupération musculaire après l\'entraînement.',
      short_description: 'Protéine whey premium pour la récupération musculaire',
      category_id: 1,
      base_price: 450,
      is_featured: 1,
      variants: [
        { weight: '900g', flavor: 'Chocolat', price: 450, stock: 50 },
        { weight: '900g', flavor: 'Vanille', price: 450, stock: 40 },
        { weight: '900g', flavor: 'Fraise', price: 450, stock: 30 },
        { weight: '2.27kg', flavor: 'Chocolat', price: 950, stock: 25 },
        { weight: '2.27kg', flavor: 'Vanille', price: 950, stock: 20 },
        { weight: '2.27kg', flavor: 'Cookies & Cream', price: 970, stock: 15 },
      ]
    },
    {
      name: 'Créatine Monohydrate Pure',
      slug: 'creatine-monohydrate-pure',
      description: 'Créatine monohydrate micronisée de haute pureté (99.9%). Augmente la force, la puissance et le volume musculaire. Sans goût, facile à mélanger.',
      short_description: 'Créatine monohydrate micronisée 99.9% pure',
      category_id: 2,
      base_price: 180,
      is_featured: 1,
      variants: [
        { weight: '250g', flavor: 'Sans goût', price: 180, stock: 60 },
        { weight: '500g', flavor: 'Sans goût', price: 320, stock: 45 },
        { weight: '1kg', flavor: 'Sans goût', price: 550, stock: 30 },
      ]
    },
    {
      name: 'BCAA 2:1:1 Energy',
      slug: 'bcaa-211-energy',
      description: 'Acides aminés branchés dans un ratio optimal 2:1:1 (Leucine, Isoleucine, Valine). Favorise la récupération et réduit la fatigue musculaire pendant l\'entraînement.',
      short_description: 'BCAA ratio 2:1:1 pour la récupération',
      category_id: 5,
      base_price: 250,
      is_featured: 1,
      variants: [
        { weight: '300g', flavor: 'Pastèque', price: 250, stock: 35 },
        { weight: '300g', flavor: 'Citron Vert', price: 250, stock: 30 },
        { weight: '300g', flavor: 'Fruits Rouges', price: 250, stock: 25 },
        { weight: '600g', flavor: 'Pastèque', price: 420, stock: 20 },
        { weight: '600g', flavor: 'Mangue', price: 420, stock: 15 },
      ]
    },
    {
      name: 'Pre-Workout Explosive',
      slug: 'pre-workout-explosive',
      description: 'Booster pré-entraînement puissant avec caféine, bêta-alanine, citrulline et taurine. Énergie explosive, concentration accrue et pump maximal.',
      short_description: 'Booster pré-entraînement haute performance',
      category_id: 4,
      base_price: 290,
      is_featured: 1,
      variants: [
        { weight: '300g', flavor: 'Fruit Punch', price: 290, stock: 40 },
        { weight: '300g', flavor: 'Blue Raspberry', price: 290, stock: 35 },
        { weight: '300g', flavor: 'Orange', price: 290, stock: 30 },
      ]
    },
    {
      name: 'L-Carnitine Liquid 3000',
      slug: 'l-carnitine-liquid-3000',
      description: 'L-Carnitine liquide hautement dosée (3000mg par dose). Favorise la transformation des graisses en énergie. Idéale pour la sèche et la définition musculaire.',
      short_description: 'L-Carnitine liquide 3000mg brûleur de graisses',
      category_id: 3,
      base_price: 220,
      is_featured: 0,
      variants: [
        { weight: '500ml', flavor: 'Ananas', price: 220, stock: 25 },
        { weight: '500ml', flavor: 'Citron', price: 220, stock: 20 },
        { weight: '1L', flavor: 'Ananas', price: 380, stock: 15 },
      ]
    },
    {
      name: 'Mass Gainer Extreme',
      slug: 'mass-gainer-extreme',
      description: 'Formule hypercalorique pour la prise de masse. Riche en protéines, glucides complexes et BCAA. Jusqu\'à 1250 calories par shake.',
      short_description: 'Gainer hypercalorique pour prise de masse',
      category_id: 8,
      base_price: 380,
      is_featured: 0,
      variants: [
        { weight: '2.5kg', flavor: 'Chocolat', price: 380, stock: 20 },
        { weight: '2.5kg', flavor: 'Vanille', price: 380, stock: 15 },
        { weight: '5kg', flavor: 'Chocolat', price: 680, stock: 10 },
      ]
    },
  ];

  const insertProduct = db.prepare(`
    INSERT INTO products (name, slug, description, short_description, category_id, base_price, is_featured)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const insertVariant = db.prepare(`
    INSERT INTO product_variants (product_id, weight, flavor, price, stock)
    VALUES (?, ?, ?, ?, ?)
  `);

  for (const p of products) {
    const result = insertProduct.run(p.name, p.slug, p.description, p.short_description, p.category_id, p.base_price, p.is_featured);
    const productId = result.lastInsertRowid;
    for (const v of p.variants) {
      insertVariant.run(productId, v.weight, v.flavor, v.price, v.stock);
    }
  }
  console.log('✅ Sample products created');
}

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const settings = {};
  for (const row of rows) {
    settings[row.key] = row.value;
  }
  return settings;
}

module.exports = { db, initDatabase, getSettings };
