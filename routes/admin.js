const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { db } = require('../database/db');
const { isAuthenticated, isAdmin } = require('../middleware/auth');
const { sendOrderStatusEmail } = require('../utils/mailer');

const sharp = require('sharp');

// Multer config for image uploads
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) cb(null, true);
    else cb(new Error('Format d\'image non supporté'));
  }
});

const optimizeImage = async (req, res, next) => {
  if (!req.file) return next();
  try {
    const filename = Date.now() + '-' + Math.random().toString(36).substring(2, 8) + '.webp';
    const uploadDir = path.join(__dirname, '..', 'public', 'images', 'uploads');
    if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
    
    await sharp(req.file.buffer)
      .resize(1200, 1200, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toFile(path.join(uploadDir, filename));
    
    req.file.filename = filename;
    req.file.path = path.join(uploadDir, filename);
    
    next();
  } catch (err) {
    console.error('Sharp error:', err);
    next(err);
  }
};

const uploadAndOptimize = (fieldName) => {
  return [upload.single(fieldName), optimizeImage];
};

// All admin routes require auth + admin
router.use(isAuthenticated, isAdmin);

// GET /admin - Dashboard
router.get('/', (req, res) => {
  const cogsQuery = `
    SELECT COALESCE(SUM(oi.quantity * COALESCE(pv.purchase_price, p.purchase_price, 0)), 0) as cogs
    FROM order_items oi
    JOIN orders o ON oi.order_id = o.id
    LEFT JOIN product_variants pv ON oi.variant_id = pv.id
    LEFT JOIN products p ON oi.product_id = p.id
    WHERE o.status != 'cancelled'
  `;
  const monthlyCogsQuery = cogsQuery + " AND o.created_at >= date('now', 'start of month')";

  const totalRevenue = db.prepare('SELECT COALESCE(SUM(total_amount), 0) as c FROM orders WHERE status != ?').get('cancelled').c;
  const monthlyRevenue = db.prepare("SELECT COALESCE(SUM(total_amount), 0) as c FROM orders WHERE status != 'cancelled' AND created_at >= date('now', 'start of month')").get().c;
  
  const totalCogs = db.prepare(cogsQuery).get().cogs;
  const monthlyCogs = db.prepare(monthlyCogsQuery).get().cogs;

  const stats = {
    totalProducts: db.prepare('SELECT COUNT(*) as c FROM products').get().c,
    totalOrders: db.prepare('SELECT COUNT(*) as c FROM orders').get().c,
    totalClients: db.prepare('SELECT COUNT(*) as c FROM users WHERE role = ?').get('client').c,
    totalRevenue,
    pendingOrders: db.prepare('SELECT COUNT(*) as c FROM orders WHERE status = ?').get('pending').c,
    lowStock: db.prepare(`
      SELECT pv.*, p.name as product_name
      FROM product_variants pv
      JOIN products p ON pv.product_id = p.id
      WHERE pv.stock < 5 AND pv.is_active = 1
      ORDER BY pv.stock ASC
      LIMIT 10
    `).all(),
    recentOrders: db.prepare('SELECT * FROM orders ORDER BY created_at DESC LIMIT 5').all(),
    monthlyRevenue,
    totalProfit: totalRevenue - totalCogs,
    monthlyProfit: monthlyRevenue - monthlyCogs
  };

  res.render('admin/dashboard', {
    title: 'Dashboard - Admin FiveNutrition',
    user: req.user,
    settings: req.settings,
    cartCount: 0,
    stats
  });
});

// ==================== PRODUCTS ====================

// GET /admin/products
router.get('/products', (req, res) => {
  const products = db.prepare(`
    SELECT p.*, c.name as category_name,
    (SELECT COUNT(*) FROM product_variants pv WHERE pv.product_id = p.id) as variant_count,
    (SELECT COALESCE(SUM(pv.stock), 0) FROM product_variants pv WHERE pv.product_id = p.id) as total_stock
    FROM products p
    LEFT JOIN categories c ON p.category_id = c.id
    ORDER BY p.created_at DESC
  `).all();

  res.render('admin/products', {
    title: 'Gestion Produits - Admin',
    user: req.user,
    settings: req.settings,
    cartCount: 0,
    products
  });
});

// GET /admin/products/add
router.get('/products/add', (req, res) => {
  const categories = db.prepare('SELECT * FROM categories WHERE is_active = 1 ORDER BY sort_order').all();
  
  res.render('admin/product-form', {
    title: 'Ajouter un Produit - Admin',
    user: req.user,
    settings: req.settings,
    cartCount: 0,
    product: null,
    variants: [],
    images: [],
    categories,
    error: null
  });
});

// POST /admin/products/add
router.post('/products/add', uploadAndOptimize('image_main'), (req, res) => {
  const { name, description, short_description, category_id, base_price, compare_price, purchase_price, is_featured, is_active } = req.body;
  const slug = slugify(name);

  try {
    const imagePath = req.file ? '/images/uploads/' + req.file.filename : null;

    const result = db.prepare(`
      INSERT INTO products (name, slug, description, short_description, category_id, base_price, compare_price, purchase_price, image_main, is_featured, is_active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(name, slug, description || null, short_description || null, parseInt(category_id) || null, parseFloat(base_price) || 0, parseFloat(compare_price) || null, parseFloat(purchase_price) || null, imagePath, is_featured ? 1 : 0, is_active !== undefined ? 1 : (is_active === '0' ? 0 : 1));

    res.redirect('/admin/products/edit/' + result.lastInsertRowid);
  } catch (err) {
    console.error('Product add error:', err);
    const categories = db.prepare('SELECT * FROM categories WHERE is_active = 1 ORDER BY sort_order').all();
    res.render('admin/product-form', {
      title: 'Ajouter un Produit - Admin',
      user: req.user,
      settings: req.settings,
      cartCount: 0,
      product: null,
      variants: [],
      images: [],
      categories,
      error: err.message.includes('UNIQUE') ? 'Un produit avec ce nom existe déjà' : 'Erreur lors de l\'ajout'
    });
  }
});

// GET /admin/products/edit/:id
router.get('/products/edit/:id', (req, res) => {
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  if (!product) return res.redirect('/admin/products');

  const variants = db.prepare('SELECT * FROM product_variants WHERE product_id = ? ORDER BY weight, flavor').all(product.id);
  const images = db.prepare('SELECT * FROM product_images WHERE product_id = ? ORDER BY sort_order').all(product.id);
  const categories = db.prepare('SELECT * FROM categories WHERE is_active = 1 ORDER BY sort_order').all();

  res.render('admin/product-form', {
    title: 'Modifier ' + product.name + ' - Admin',
    user: req.user,
    settings: req.settings,
    cartCount: 0,
    product,
    variants,
    images,
    categories,
    error: req.query.error || null,
    success: req.query.success || null
  });
});

// POST /admin/products/edit/:id
router.post('/products/edit/:id', uploadAndOptimize('image_main'), (req, res) => {
  const { name, description, short_description, category_id, base_price, compare_price, purchase_price, is_featured, is_active } = req.body;
  const productId = req.params.id;

  try {
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    if (!existing) return res.redirect('/admin/products');

    const slug = slugify(name);
    const imagePath = req.file ? '/images/uploads/' + req.file.filename : existing.image_main;

    db.prepare(`
      UPDATE products SET name = ?, slug = ?, description = ?, short_description = ?, category_id = ?, 
      base_price = ?, compare_price = ?, purchase_price = ?, image_main = ?, is_featured = ?, is_active = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(name, slug, description || null, short_description || null, parseInt(category_id) || null, parseFloat(base_price) || 0, parseFloat(compare_price) || null, parseFloat(purchase_price) || null, imagePath, is_featured ? 1 : 0, is_active ? 1 : 0, productId);

    res.redirect('/admin/products/edit/' + productId + '?success=Produit mis à jour');
  } catch (err) {
    console.error('Product edit error:', err);
    res.redirect('/admin/products/edit/' + productId + '?error=' + encodeURIComponent(err.message));
  }
});

// POST /admin/products/delete/:id
router.post('/products/delete/:id', (req, res) => {
  try {
    db.prepare('DELETE FROM products WHERE id = ?').run(req.params.id);
    res.redirect('/admin/products');
  } catch (err) {
    console.error('Product delete error:', err);
    res.redirect('/admin/products');
  }
});

// ==================== VARIANTS ====================

// POST /admin/variants/add
router.post('/variants/add', (req, res) => {
  const { product_id, weight, flavor, price, compare_price, purchase_price, stock, sku } = req.body;

  try {
    db.prepare(`
      INSERT INTO product_variants (product_id, weight, flavor, price, compare_price, purchase_price, stock, sku)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(product_id, weight, flavor || null, parseFloat(price), parseFloat(compare_price) || null, parseFloat(purchase_price) || 0, parseInt(stock) || 0, sku || null);

    res.redirect('/admin/products/edit/' + product_id + '?success=Variante ajoutée');
  } catch (err) {
    console.error('Variant add error:', err);
    res.redirect('/admin/products/edit/' + product_id + '?error=Erreur lors de l\'ajout de la variante');
  }
});

// POST /admin/variants/edit/:id
router.post('/variants/edit/:id', (req, res) => {
  const { product_id, weight, flavor, price, compare_price, purchase_price, stock, sku, is_active } = req.body;

  try {
    db.prepare(`
      UPDATE product_variants SET weight = ?, flavor = ?, price = ?, compare_price = ?, purchase_price = ?, stock = ?, sku = ?, is_active = ?
      WHERE id = ?
    `).run(weight, flavor || null, parseFloat(price), parseFloat(compare_price) || null, parseFloat(purchase_price) || 0, parseInt(stock) || 0, sku || null, is_active ? 1 : 0, req.params.id);

    res.redirect('/admin/products/edit/' + product_id + '?success=Variante mise à jour');
  } catch (err) {
    console.error('Variant edit error:', err);
    res.redirect('/admin/products/edit/' + product_id);
  }
});

// POST /admin/variants/delete/:id
router.post('/variants/delete/:id', (req, res) => {
  const { product_id } = req.body;
  try {
    db.prepare('DELETE FROM product_variants WHERE id = ?').run(req.params.id);
    res.redirect('/admin/products/edit/' + product_id + '?success=Variante supprimée');
  } catch (err) {
    res.redirect('/admin/products/edit/' + product_id);
  }
});

// ==================== PRODUCT IMAGES ====================

// POST /admin/products/:id/images
router.post('/products/:id/images', uploadAndOptimize('image'), (req, res) => {
  const productId = req.params.id;
  if (!req.file) return res.redirect('/admin/products/edit/' + productId);

  try {
    const imagePath = '/images/uploads/' + req.file.filename;
    const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM product_images WHERE product_id = ?').get(productId);
    
    db.prepare('INSERT INTO product_images (product_id, image_path, sort_order) VALUES (?, ?, ?)').run(productId, imagePath, maxOrder.m + 1);
    res.redirect('/admin/products/edit/' + productId + '?success=Image ajoutée');
  } catch (err) {
    res.redirect('/admin/products/edit/' + productId);
  }
});

// POST /admin/images/delete/:id
router.post('/images/delete/:id', (req, res) => {
  const { product_id } = req.body;
  try {
    const img = db.prepare('SELECT image_path FROM product_images WHERE id = ?').get(req.params.id);
    if (img) {
      const filePath = path.join(__dirname, '..', 'public', img.image_path);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }
    db.prepare('DELETE FROM product_images WHERE id = ?').run(req.params.id);
    res.redirect('/admin/products/edit/' + product_id);
  } catch (err) {
    res.redirect('/admin/products/edit/' + product_id);
  }
});

// ==================== CATEGORIES ====================

// GET /admin/categories
router.get('/categories', (req, res) => {
  const categories = db.prepare(`
    SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) as product_count
    FROM categories c ORDER BY c.sort_order
  `).all();

  res.render('admin/categories', {
    title: 'Gestion Catégories - Admin',
    user: req.user,
    settings: req.settings,
    cartCount: 0,
    categories,
    editCategory: null,
    error: null,
    success: req.query.success || null
  });
});

// POST /admin/categories/add
router.post('/categories/add', uploadAndOptimize('image'), (req, res) => {
  const { name, description, sort_order } = req.body;
  const slug = slugify(name);

  try {
    const imagePath = req.file ? '/images/uploads/' + req.file.filename : null;
    db.prepare('INSERT INTO categories (name, slug, description, image, sort_order) VALUES (?, ?, ?, ?, ?)').run(name, slug, description || null, imagePath, parseInt(sort_order) || 0);
    res.redirect('/admin/categories?success=Catégorie ajoutée');
  } catch (err) {
    console.error('Category add error:', err);
    res.redirect('/admin/categories');
  }
});

// POST /admin/categories/edit/:id
router.post('/categories/edit/:id', uploadAndOptimize('image'), (req, res) => {
  const { name, description, sort_order, is_active } = req.body;
  const slug = slugify(name);

  try {
    const existing = db.prepare('SELECT * FROM categories WHERE id = ?').get(req.params.id);
    const imagePath = req.file ? '/images/uploads/' + req.file.filename : (existing ? existing.image : null);

    db.prepare('UPDATE categories SET name = ?, slug = ?, description = ?, image = ?, sort_order = ?, is_active = ? WHERE id = ?')
      .run(name, slug, description || null, imagePath, parseInt(sort_order) || 0, is_active ? 1 : 0, req.params.id);
    res.redirect('/admin/categories?success=Catégorie mise à jour');
  } catch (err) {
    res.redirect('/admin/categories');
  }
});

// POST /admin/categories/delete/:id
router.post('/categories/delete/:id', (req, res) => {
  try {
    db.prepare('DELETE FROM categories WHERE id = ?').run(req.params.id);
    res.redirect('/admin/categories?success=Catégorie supprimée');
  } catch (err) {
    res.redirect('/admin/categories');
  }
});

// ==================== ORDERS ====================

// GET /admin/orders
router.get('/orders', (req, res) => {
  const { status } = req.query;
  let query = 'SELECT * FROM orders';
  const params = [];

  if (status) {
    query += ' WHERE status = ?';
    params.push(status);
  }
  query += ' ORDER BY created_at DESC';

  const orders = db.prepare(query).all(...params);

  res.render('admin/orders', {
    title: 'Gestion Commandes - Admin',
    user: req.user,
    settings: req.settings,
    cartCount: 0,
    orders,
    currentStatus: status || ''
  });
});

// GET /admin/orders/export-csv
router.get('/orders/export-csv', (req, res) => {
  const orders = db.prepare('SELECT * FROM orders ORDER BY created_at DESC').all();
  
  let csv = 'Numero Commande,Date,Client,Telephone,Email,Adresse,Ville,Code Postal,Sous-total,Livraison,Total,Methode Paiement,Statut\n';
  
  orders.forEach(o => {
    const row = [
      o.order_number,
      new Date(o.created_at).toLocaleString('fr-FR'),
      `${o.first_name} ${o.last_name}`.replace(/,/g, ' '),
      o.phone.replace(/,/g, ' '),
      o.email.replace(/,/g, ' '),
      (o.address || '').replace(/,/g, ' '),
      (o.city || '').replace(/,/g, ' '),
      (o.zip_code || '').replace(/,/g, ' '),
      o.subtotal.toFixed(2),
      o.shipping_cost.toFixed(2),
      o.total_amount.toFixed(2),
      o.payment_method,
      o.status
    ];
    csv += row.join(',') + '\n';
  });

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="commandes.csv"');
  res.send(csv);
});

// GET /admin/orders/:id
router.get('/orders/:id', (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.redirect('/admin/orders');

  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
  const customer = order.user_id ? db.prepare('SELECT * FROM users WHERE id = ?').get(order.user_id) : null;

  res.render('admin/order-detail', {
    title: 'Commande ' + order.order_number + ' - Admin',
    user: req.user,
    settings: req.settings,
    cartCount: 0,
    order,
    items,
    customer
  });
});

// GET /admin/orders/:id/invoice
router.get('/orders/:id/invoice', (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.redirect('/admin/orders');

  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);

  res.render('admin/invoice', {
    order,
    items
  });
});

// POST /admin/orders/:id/status
router.post('/orders/:id/status', (req, res) => {
  const { status } = req.body;
  const validStatuses = ['pending', 'confirmed', 'processing', 'shipping', 'delivered', 'cancelled'];
  
  if (!validStatuses.includes(status)) return res.redirect('/admin/orders/' + req.params.id);

  try {
    db.prepare('UPDATE orders SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(status, req.params.id);
    
    // If cancelled, restore stock
    if (status === 'cancelled') {
      const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(req.params.id);
      for (const item of items) {
        if (item.variant_id) {
          db.prepare('UPDATE product_variants SET stock = stock + ? WHERE id = ?').run(item.quantity, item.variant_id);
        }
      }
    }

    // Send email notification asynchronously
    const orderObj = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
    if (orderObj && orderObj.email) {
      sendOrderStatusEmail(orderObj, orderObj.email);
    }

    res.redirect('/admin/orders/' + req.params.id);
  } catch (err) {
    res.redirect('/admin/orders/' + req.params.id);
  }
});

// ==================== CUSTOMERS ====================

// GET /admin/customers
router.get('/customers', (req, res) => {
  const customers = db.prepare(`
    SELECT u.*, 
    (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) as order_count,
    (SELECT COALESCE(SUM(total_amount), 0) FROM orders o WHERE o.user_id = u.id AND o.status != 'cancelled') as total_spent
    FROM users u WHERE u.role = 'client' ORDER BY u.created_at DESC
  `).all();

  res.render('admin/customers', {
    title: 'Clients - Admin',
    user: req.user,
    settings: req.settings,
    cartCount: 0,
    customers
  });
});

// ==================== SETTINGS ====================

// GET /admin/settings
router.get('/settings', (req, res) => {
  res.render('admin/settings', {
    title: 'Paramètres - Admin',
    user: req.user,
    settings: req.settings,
    cartCount: 0,
    success: req.query.success || null
  });
});

// POST /admin/settings
router.post('/settings', (req, res) => {
  const fields = ['store_name', 'store_phone', 'store_email', 'store_address', 'shipping_cost', 'free_shipping_threshold', 'currency', 'currency_symbol'];
  
  try {
    const upsert = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    for (const field of fields) {
      if (req.body[field] !== undefined) {
        upsert.run(field, req.body[field]);
      }
    }
    res.redirect('/admin/settings?success=Paramètres sauvegardés');
  } catch (err) {
    res.redirect('/admin/settings');
  }
});

// ==================== COUPONS ====================

// GET /admin/coupons
router.get('/coupons', (req, res) => {
  const coupons = db.prepare('SELECT * FROM coupons ORDER BY created_at DESC').all();
  
  res.render('admin/coupons', {
    title: 'Gestion Codes Promo - Admin',
    user: req.user,
    settings: req.settings,
    cartCount: 0,
    coupons,
    success: req.query.success || null,
    error: req.query.error || null
  });
});

// POST /admin/coupons/add
router.post('/coupons/add', (req, res) => {
  const { code, discount_type, discount_value, min_cart_value, valid_until } = req.body;
  
  try {
    const formattedCode = code.trim().toUpperCase();
    db.prepare(`
      INSERT INTO coupons (code, discount_type, discount_value, min_cart_value, valid_until)
      VALUES (?, ?, ?, ?, ?)
    `).run(formattedCode, discount_type, parseFloat(discount_value), parseFloat(min_cart_value) || 0, valid_until || null);
    
    res.redirect('/admin/coupons?success=Code promo créé');
  } catch (err) {
    console.error('Coupon add error:', err);
    res.redirect('/admin/coupons?error=Erreur de création (Code peut-être déjà existant)');
  }
});

// POST /admin/coupons/toggle/:id
router.post('/coupons/toggle/:id', (req, res) => {
  try {
    const current = db.prepare('SELECT is_active FROM coupons WHERE id = ?').get(req.params.id);
    if (current) {
      db.prepare('UPDATE coupons SET is_active = ? WHERE id = ?').run(current.is_active ? 0 : 1, req.params.id);
    }
    res.redirect('/admin/coupons?success=Statut modifié');
  } catch (err) {
    res.redirect('/admin/coupons');
  }
});

// POST /admin/coupons/delete/:id
router.post('/coupons/delete/:id', (req, res) => {
  try {
    db.prepare('DELETE FROM coupons WHERE id = ?').run(req.params.id);
    res.redirect('/admin/coupons?success=Code promo supprimé');
  } catch (err) {
    res.redirect('/admin/coupons');
  }
});

// ==================== REVIEWS ====================

// GET /admin/reviews
router.get('/reviews', (req, res) => {
  const reviews = db.prepare(`
    SELECT r.*, p.name as product_name, p.slug as product_slug, u.first_name, u.last_name
    FROM reviews r
    JOIN products p ON r.product_id = p.id
    LEFT JOIN users u ON r.user_id = u.id
    ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, r.created_at DESC
  `).all();
  
  res.render('admin/reviews', {
    title: 'Gestion des Avis - Admin',
    user: req.user,
    settings: req.settings,
    cartCount: 0,
    reviews,
    success: req.query.success || null,
    error: req.query.error || null
  });
});

// POST /admin/reviews/update/:id
router.post('/reviews/update/:id', (req, res) => {
  const { status } = req.body;
  if (!['pending', 'approved', 'rejected'].includes(status)) {
    return res.redirect('/admin/reviews?error=Statut invalide');
  }

  try {
    db.prepare('UPDATE reviews SET status = ? WHERE id = ?').run(status, req.params.id);
    res.redirect('/admin/reviews?success=Statut de l\'avis mis à jour');
  } catch (err) {
    res.redirect('/admin/reviews?error=Erreur lors de la mise à jour');
  }
});

// ==================== NEWSLETTERS ====================

// GET /admin/newsletters
router.get('/newsletters', (req, res) => {
  const subscribers = db.prepare('SELECT * FROM newsletters ORDER BY created_at DESC').all();
  res.render('admin/newsletters', {
    title: 'Newsletter - Admin',
    user: req.user,
    settings: req.settings,
    cartCount: 0,
    subscribers
  });
});

// Helper
function slugify(text) {
  return text.toString().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

module.exports = router;
