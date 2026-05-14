const express = require('express');
const router = express.Router();
const { db } = require('../database/db');
const { optionalAuth } = require('../middleware/auth');

// GET / - Home page
router.get('/', optionalAuth, (req, res) => {
  const featuredProducts = db.prepare(`
    SELECT p.*, c.name as category_name,
    (SELECT MIN(pv.price) FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active = 1) as min_price,
    (SELECT MAX(pv.price) FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active = 1) as max_price
    FROM products p
    LEFT JOIN categories c ON p.category_id = c.id
    WHERE p.is_active = 1 AND p.is_featured = 1
    ORDER BY p.created_at DESC LIMIT 8
  `).all();

  const categories = db.prepare(`
    SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.is_active = 1) as product_count
    FROM categories c WHERE c.is_active = 1 ORDER BY c.sort_order
  `).all();

  const latestProducts = db.prepare(`
    SELECT p.*, c.name as category_name,
    (SELECT MIN(pv.price) FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active = 1) as min_price,
    (SELECT MAX(pv.price) FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active = 1) as max_price
    FROM products p
    LEFT JOIN categories c ON p.category_id = c.id
    WHERE p.is_active = 1
    ORDER BY p.created_at DESC LIMIT 8
  `).all();

  const cartCount = req.user ? getCartCount(req.user.id) : 0;

  // Products grouped by category for sliders
  const productsByCategory = [];
  categories.forEach(cat => {
    const prods = db.prepare(`
      SELECT p.*, c.name as category_name, c.slug as category_slug,
      (SELECT MIN(pv.price) FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active = 1) as min_price,
      (SELECT MAX(pv.price) FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active = 1) as max_price
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      WHERE p.category_id = ? AND p.is_active = 1
      ORDER BY p.created_at DESC LIMIT 10
    `).all(cat.id);
    if (prods.length > 0) {
      productsByCategory.push({ category: cat, products: prods });
    }
  });

  res.render('pages/home', {
    title: 'FiveNutrition - Compléments Alimentaires Sportifs au Maroc',
    user: req.user,
    settings: req.settings,
    cartCount,
    featuredProducts,
    categories,
    latestProducts,
    productsByCategory
  });
});

// GET /api/search - Predictive search
router.get('/api/search', (req, res) => {
  const { q } = req.query;
  if (!q || q.length < 2) return res.json({ products: [] });

  try {
    const products = db.prepare(`
      SELECT p.id, p.name, p.slug, p.image_main, p.base_price,
      (SELECT MIN(pv.price) FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active = 1) as min_price
      FROM products p
      WHERE p.is_active = 1 AND (p.name LIKE ? OR p.description LIKE ?)
      ORDER BY p.name ASC
      LIMIT 5
    `).all(`%${q}%`, `%${q}%`);
    
    res.json({ products });
  } catch (err) {
    console.error('Search API error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /shop - Shop page
router.get('/shop', optionalAuth, (req, res) => {
  const { category, search, sort, page } = req.query;
  const currentPage = parseInt(page) || 1;
  const perPage = 12;
  const offset = (currentPage - 1) * perPage;

  let where = 'WHERE p.is_active = 1';
  const params = [];

  if (category) {
    where += ' AND c.slug = ?';
    params.push(category);
  }
  if (search) {
    where += ' AND (p.name LIKE ? OR p.description LIKE ?)';
    params.push(`%${search}%`, `%${search}%`);
  }
  const objective = req.query.objective;
  if (objective) {
    where += ' AND p.objective = ?';
    params.push(objective);
  }

  let orderBy = 'ORDER BY p.created_at DESC';
  if (sort === 'price_asc') orderBy = 'ORDER BY min_price ASC';
  else if (sort === 'price_desc') orderBy = 'ORDER BY min_price DESC';
  else if (sort === 'name_asc') orderBy = 'ORDER BY p.name ASC';
  else if (sort === 'name_desc') orderBy = 'ORDER BY p.name DESC';

  const countQuery = `SELECT COUNT(*) as total FROM products p LEFT JOIN categories c ON p.category_id = c.id ${where}`;
  const totalResult = db.prepare(countQuery).get(...params);
  const totalPages = Math.ceil(totalResult.total / perPage);

  const products = db.prepare(`
    SELECT p.*, c.name as category_name, c.slug as category_slug,
    (SELECT MIN(pv.price) FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active = 1) as min_price,
    (SELECT MAX(pv.price) FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active = 1) as max_price
    FROM products p
    LEFT JOIN categories c ON p.category_id = c.id
    ${where}
    ${orderBy}
    LIMIT ? OFFSET ?
  `).all(...params, perPage, offset);

  const categories = db.prepare(`
    SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.is_active = 1) as product_count
    FROM categories c WHERE c.is_active = 1 ORDER BY c.sort_order
  `).all();

  const cartCount = req.user ? getCartCount(req.user.id) : 0;

  res.render('pages/shop', {
    title: 'Boutique - FiveNutrition',
    user: req.user,
    settings: req.settings,
    cartCount,
    products,
    categories,
    currentCategory: category || '',
    searchQuery: search || '',
    currentObjective: objective || '',
    currentSort: sort || '',
    currentPage,
    totalPages,
    total: totalResult.total
  });
});

// GET /product/:slug - Product detail page
router.get('/product/:slug', optionalAuth, (req, res) => {
  const product = db.prepare(`
    SELECT p.*, c.name as category_name, c.slug as category_slug
    FROM products p
    LEFT JOIN categories c ON p.category_id = c.id
    WHERE p.slug = ? AND p.is_active = 1
  `).get(req.params.slug);

  if (!product) {
    return res.status(404).render('pages/error', {
      title: 'Produit non trouvé',
      message: 'Le produit que vous recherchez n\'existe pas.',
      user: req.user,
      settings: req.settings,
      cartCount: req.user ? getCartCount(req.user.id) : 0
    });
  }

  const variants = db.prepare(`
    SELECT * FROM product_variants WHERE product_id = ? AND is_active = 1 ORDER BY weight, flavor
  `).all(product.id);

  const images = db.prepare(`
    SELECT * FROM product_images WHERE product_id = ? ORDER BY sort_order
  `).all(product.id);

  // Get unique weights and flavors
  const weights = [...new Set(variants.map(v => v.weight))];
  const flavors = [...new Set(variants.filter(v => v.flavor).map(v => v.flavor))];

  // Related products
  const relatedProducts = db.prepare(`
    SELECT p.*, c.name as category_name,
    (SELECT MIN(pv.price) FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active = 1) as min_price,
    (SELECT MAX(pv.price) FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active = 1) as max_price
    FROM products p
    LEFT JOIN categories c ON p.category_id = c.id
    WHERE p.category_id = ? AND p.id != ? AND p.is_active = 1
    ORDER BY RANDOM() LIMIT 4
  `).all(product.category_id, product.id);

  const cartCount = req.user ? getCartCount(req.user.id) : 0;

  // Fetch reviews for this product
  const reviews = db.prepare(`
    SELECT r.*, u.first_name, u.last_name
    FROM reviews r
    LEFT JOIN users u ON r.user_id = u.id
    WHERE r.product_id = ? AND r.status = 'approved'
    ORDER BY r.created_at DESC
  `).all(product.id);

  // Calculate average rating
  const avgRating = reviews.length > 0 ? (reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length).toFixed(1) : 0;
  const ratingCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  reviews.forEach(r => ratingCounts[r.rating]++);

  res.render('pages/product', {
    title: `${product.name} - FiveNutrition`,
    user: req.user,
    settings: req.settings,
    cartCount,
    product,
    variants,
    images,
    weights,
    flavors,
    relatedProducts,
    reviews,
    avgRating,
    ratingCounts,
    success: req.query.success || null,
    error: req.query.error || null
  });
});

// POST /product/:id/review - Submit a review
router.post('/product/:id/review', optionalAuth, (req, res) => {
  const { rating, comment, guest_name } = req.body;
  const productId = req.params.id;
  const userId = req.user ? req.user.id : null;
  
  if (!rating || rating < 1 || rating > 5) {
    return res.redirect('/');
  }

  try {
    const product = db.prepare('SELECT slug FROM products WHERE id = ?').get(productId);
    
    db.prepare(`
      INSERT INTO reviews (product_id, user_id, guest_name, rating, comment, status)
      VALUES (?, ?, ?, ?, ?, 'pending')
    `).run(productId, userId, guest_name || null, rating, comment || null);
    
    if (product) {
      res.redirect(`/product/${product.slug}?success=Votre avis a été soumis avec succès et est en attente de modération.`);
    } else {
      res.redirect('/');
    }
  } catch (err) {
    console.error('Review error:', err);
    res.redirect('/');
  }
});

// API endpoint - Get variant by weight + flavor
router.get('/api/variant', (req, res) => {
  const { product_id, weight, flavor } = req.query;
  let query = 'SELECT * FROM product_variants WHERE product_id = ? AND weight = ? AND is_active = 1';
  const params = [product_id, weight];
  
  if (flavor) {
    query += ' AND flavor = ?';
    params.push(flavor);
  }

  const variant = db.prepare(query).get(...params);
  if (!variant) return res.status(404).json({ error: 'Variante non trouvée' });
  res.json(variant);
});

function getCartCount(userId) {
  if (!userId) return 0;
  const result = db.prepare('SELECT COALESCE(SUM(quantity), 0) as count FROM cart_items WHERE user_id = ?').get(userId);
  return result.count;
}

// POST /product/:id/review
router.post('/product/:id/review', (req, res) => {
  const productId = req.params.id;
  const { rating, comment, guest_name } = req.body;
  const userId = req.user ? req.user.id : null;
  const gName = !req.user ? guest_name : null;
  
  try {
    db.prepare(`
      INSERT INTO reviews (product_id, user_id, guest_name, rating, comment, status)
      VALUES (?, ?, ?, ?, ?, 'pending')
    `).run(productId, userId, gName, parseInt(rating) || 5, comment || null);
    // Could set a flash message here, but redirecting is fine
    res.redirect('back');
  } catch(e) {
    console.error('Review error:', e);
    res.redirect('back');
  }
});

// ==================== WISHLIST ====================

// GET /wishlist
router.get('/wishlist', (req, res) => {
  let wishlistIds = [];
  try { wishlistIds = JSON.parse(req.cookies.wishlist || '[]'); } catch(e) {}
  
  let products = [];
  if (wishlistIds.length > 0) {
    const placeholders = wishlistIds.map(() => '?').join(',');
    products = db.prepare(`
      SELECT p.*, c.name as category_name, c.slug as category_slug,
      (SELECT MIN(pv.price) FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active = 1) as min_price,
      (SELECT MAX(pv.price) FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active = 1) as max_price
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      WHERE p.id IN (${placeholders}) AND p.is_active = 1
    `).all(...wishlistIds);
  }

  res.render('pages/wishlist', {
    title: 'Ma Liste d\'Envies - FiveNutrition',
    user: req.user,
    settings: req.settings,
    cartCount: req.user ? getCartCount(req.user.id) : 0,
    products
  });
});

// POST /wishlist/toggle
router.post('/wishlist/toggle', (req, res) => {
  const productId = parseInt(req.body.product_id);
  if (!productId) return res.json({ success: false });

  let wishlistIds = [];
  try { wishlistIds = JSON.parse(req.cookies.wishlist || '[]'); } catch(e) {}

  const index = wishlistIds.indexOf(productId);
  let added = false;
  if (index >= 0) {
    wishlistIds.splice(index, 1);
  } else {
    wishlistIds.push(productId);
    added = true;
  }

  res.cookie('wishlist', JSON.stringify(wishlistIds), { maxAge: 365*24*60*60*1000 });
  res.json({ success: true, added, count: wishlistIds.length });
});

module.exports = router;
