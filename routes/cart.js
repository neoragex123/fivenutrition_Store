const express = require('express');
const router = express.Router();
const { db } = require('../database/db');
const { isAuthenticated, optionalAuth } = require('../middleware/auth');
const { sendOrderConfirmationEmail } = require('../utils/mailer');
const rateLimit = require('express-rate-limit');

const checkoutLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour window
  max: 5, // Limit each IP to 5 checkout requests per windowMs
  message: 'Trop de commandes passées depuis cette adresse IP, veuillez réessayer dans une heure.'
});

function getGuestCartItems(req) {
  let guestCart = [];
  try { guestCart = JSON.parse(req.cookies.guest_cart || '[]'); } catch(e) {}
  if (guestCart.length === 0) return [];

  const placeholders = guestCart.map(() => '?').join(',');
  const variantIds = guestCart.map(item => item.variant_id);
  
  const variantsInfo = db.prepare(`
    SELECT pv.id as variant_id, pv.weight, pv.flavor, pv.price, pv.stock, pv.product_id,
           p.name as product_name, p.slug as product_slug, p.image_main
    FROM product_variants pv
    JOIN products p ON pv.product_id = p.id
    WHERE pv.id IN (${placeholders}) AND pv.is_active = 1
  `).all(...variantIds);
  
  const cartItems = [];
  for (const item of guestCart) {
    const info = variantsInfo.find(v => v.variant_id === item.variant_id);
    if (info) {
      cartItems.push({
        id: 'guest_' + info.variant_id,
        variant_id: info.variant_id,
        quantity: item.quantity,
        ...info
      });
    }
  }
  return cartItems;
}

function applyCouponToSubtotal(db, req, subtotal) {
  let discountAmount = 0;
  let couponCode = null;
  const code = req.cookies.coupon;
  
  if (code) {
      const coupon = db.prepare('SELECT * FROM coupons WHERE code = ? AND is_active = 1 AND (valid_until IS NULL OR valid_until >= CURRENT_DATE)').get(code);
    if (coupon && subtotal >= coupon.min_cart_value) {
      couponCode = coupon.code;
      if (coupon.discount_type === 'percentage') {
        discountAmount = subtotal * (coupon.discount_value / 100);
      } else {
        discountAmount = coupon.discount_value;
      }
      if (discountAmount > subtotal) discountAmount = subtotal;
    }
  }
  return { couponCode, discountAmount, newSubtotal: subtotal - discountAmount };
}

// GET /cart
router.get('/cart', optionalAuth, (req, res) => {
  let cartItems = [];
  
  if (req.user) {
    cartItems = db.prepare(`
      SELECT ci.*, pv.weight, pv.flavor, pv.price, pv.stock, pv.product_id,
             p.name as product_name, p.slug as product_slug, p.image_main
      FROM cart_items ci
      JOIN product_variants pv ON ci.variant_id = pv.id
      JOIN products p ON pv.product_id = p.id
      WHERE ci.user_id = ?
      ORDER BY ci.created_at DESC
    `).all(req.user.id);
  } else {
    cartItems = getGuestCartItems(req);
  }

  const subtotal = cartItems.reduce((sum, item) => sum + (item.price * item.quantity), 0);
  const { couponCode, discountAmount, newSubtotal } = applyCouponToSubtotal(db, req, subtotal);

  const shippingCost = parseFloat(req.settings.shipping_cost) || 35;
  const freeThreshold = parseFloat(req.settings.free_shipping_threshold) || 500;
  const shipping = newSubtotal >= freeThreshold ? 0 : shippingCost;

  res.render('pages/cart', {
    title: 'Mon Panier - FiveNutrition',
    user: req.user,
    settings: req.settings,
    cartCount: cartItems.reduce((sum, i) => sum + i.quantity, 0),
    cartItems,
    subtotal,
    couponCode,
    discountAmount,
    newSubtotal,
    shipping,
    total: newSubtotal + shipping,
    freeThreshold
  });
});

// GET /api/cart - Fetch cart data for side cart
router.get('/api/cart', optionalAuth, (req, res) => {
  let cartItems = [];
  if (req.user) {
    cartItems = db.prepare(`
      SELECT ci.*, pv.weight, pv.flavor, pv.price, pv.stock, pv.product_id,
             p.name as product_name, p.slug as product_slug, p.image_main
      FROM cart_items ci
      JOIN product_variants pv ON ci.variant_id = pv.id
      JOIN products p ON pv.product_id = p.id
      WHERE ci.user_id = ?
      ORDER BY ci.created_at DESC
    `).all(req.user.id);
  } else {
    cartItems = getGuestCartItems(req);
  }

  const subtotal = cartItems.reduce((sum, item) => sum + (item.price * item.quantity), 0);
  const { couponCode, discountAmount, newSubtotal } = applyCouponToSubtotal(db, req, subtotal);
  const shippingCost = parseFloat(req.settings?.shipping_cost) || 35;
  const freeThreshold = parseFloat(req.settings?.free_shipping_threshold) || 500;
  const shipping = newSubtotal >= freeThreshold ? 0 : shippingCost;

  // Up-Sells
  const inCartIds = cartItems.map(i => i.product_id).join(',') || '0';
  const upsells = db.prepare(`
    SELECT p.id, p.name, p.slug, p.image_main, p.base_price, p.compare_price
    FROM products p
    WHERE p.is_active = 1 AND p.id NOT IN (${inCartIds})
    ORDER BY RANDOM() LIMIT 2
  `).all();

  res.json({
    success: true,
    cartItems,
    subtotal,
    couponCode,
    discountAmount,
    newSubtotal,
    shipping,
    total: newSubtotal + shipping,
    freeThreshold,
    upsells
  });
});

// POST /cart/add
router.post('/cart/add', optionalAuth, (req, res) => {
  const { variant_id, quantity } = req.body;
  const qty = parseInt(quantity) || 1;

  try {
    const variant = db.prepare('SELECT * FROM product_variants WHERE id = ? AND is_active = 1').get(variant_id);
    if (!variant) return res.status(404).json({ error: 'Variante non trouvée' });
    if (variant.stock < qty) return res.status(400).json({ error: 'Stock insuffisant' });

    let cartCount = 0;

    if (req.user) {
      const existing = db.prepare('SELECT * FROM cart_items WHERE user_id = ? AND variant_id = ?').get(req.user.id, variant_id);
      if (existing) {
        const newQty = existing.quantity + qty;
        if (newQty > variant.stock) return res.status(400).json({ error: 'Stock insuffisant' });
        db.prepare('UPDATE cart_items SET quantity = ? WHERE id = ?').run(newQty, existing.id);
      } else {
        db.prepare('INSERT INTO cart_items (user_id, variant_id, quantity) VALUES (?, ?, ?)').run(req.user.id, variant_id, qty);
      }
      cartCount = db.prepare('SELECT COALESCE(SUM(quantity), 0) as count FROM cart_items WHERE user_id = ?').get(req.user.id).count;
    } else {
      let guestCart = [];
      try { guestCart = JSON.parse(req.cookies.guest_cart || '[]'); } catch(e) {}
      
      const existingIdx = guestCart.findIndex(item => item.variant_id === parseInt(variant_id));
      if (existingIdx >= 0) {
        const newQty = guestCart[existingIdx].quantity + qty;
        if (newQty > variant.stock) return res.status(400).json({ error: 'Stock insuffisant' });
        guestCart[existingIdx].quantity = newQty;
      } else {
        guestCart.push({ variant_id: parseInt(variant_id), quantity: qty });
      }
      res.cookie('guest_cart', JSON.stringify(guestCart), { maxAge: 30*24*60*60*1000 });
      cartCount = guestCart.reduce((sum, item) => sum + item.quantity, 0);
    }

    res.json({ success: true, cartCount, message: 'Produit ajouté au panier' });
  } catch (err) {
    console.error('Cart add error:', err);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// POST /cart/update
router.post('/cart/update', optionalAuth, (req, res) => {
  const { item_id, quantity } = req.body;
  const qty = parseInt(quantity);

  try {
    if (!req.user) {
      let guestCart = [];
      try { guestCart = JSON.parse(req.cookies.guest_cart || '[]'); } catch(e) {}
      const varId = parseInt(item_id.toString().replace('guest_', ''));
      
      if (qty <= 0) {
        guestCart = guestCart.filter(item => item.variant_id !== varId);
      } else {
        const idx = guestCart.findIndex(item => item.variant_id === varId);
        if (idx >= 0) {
          const variant = db.prepare('SELECT stock FROM product_variants WHERE id = ?').get(varId);
          if (variant && qty > variant.stock) return res.status(400).json({ error: 'Stock insuffisant' });
          guestCart[idx].quantity = qty;
        }
      }
      res.cookie('guest_cart', JSON.stringify(guestCart), { maxAge: 30*24*60*60*1000 });
      return res.json({ success: true });
    }

    if (qty <= 0) {
      db.prepare('DELETE FROM cart_items WHERE id = ? AND user_id = ?').run(item_id, req.user.id);
    } else {
      const item = db.prepare(`
        SELECT ci.*, pv.stock FROM cart_items ci
        JOIN product_variants pv ON ci.variant_id = pv.id
        WHERE ci.id = ? AND ci.user_id = ?
      `).get(item_id, req.user.id);

      if (!item) return res.status(404).json({ error: 'Article non trouvé' });
      if (qty > item.stock) return res.status(400).json({ error: 'Stock insuffisant' });

      db.prepare('UPDATE cart_items SET quantity = ? WHERE id = ?').run(qty, item_id);
    }

    res.json({ success: true });
  } catch (err) {
    console.error('Cart update error:', err);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// POST /cart/remove
router.post('/cart/remove', optionalAuth, (req, res) => {
  const { item_id } = req.body;
  
  try {
    if (!req.user) {
      let guestCart = [];
      try { guestCart = JSON.parse(req.cookies.guest_cart || '[]'); } catch(e) {}
      const varId = parseInt(item_id.toString().replace('guest_', ''));
      guestCart = guestCart.filter(item => item.variant_id !== varId);
      res.cookie('guest_cart', JSON.stringify(guestCart), { maxAge: 30*24*60*60*1000 });
      return res.json({ success: true });
    }

    db.prepare('DELETE FROM cart_items WHERE id = ? AND user_id = ?').run(item_id, req.user.id);
    res.json({ success: true });
  } catch (err) {
    console.error('Cart remove error:', err);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// POST /cart/coupon
router.post('/cart/coupon', (req, res) => {
  const { code, action } = req.body;
  if (action === 'remove') {
    res.clearCookie('coupon');
    return res.json({ success: true });
  }
  
  if (!code || typeof code !== 'string') return res.status(400).json({ error: 'Code promo requis' });
  
  const formattedCode = code.trim().toUpperCase();
  const coupon = db.prepare('SELECT * FROM coupons WHERE code = ? AND is_active = 1 AND (valid_until IS NULL OR valid_until >= CURRENT_DATE)').get(formattedCode);
  
  if (!coupon) return res.status(400).json({ error: 'Code promo invalide ou expiré' });
  
  res.cookie('coupon', formattedCode, { maxAge: 24*60*60*1000 });
  res.json({ success: true });
});

// GET /checkout
router.get('/checkout', optionalAuth, (req, res) => {
  let cartItems = [];
  
  if (req.user) {
    cartItems = db.prepare(`
      SELECT ci.*, pv.weight, pv.flavor, pv.price, pv.stock, pv.product_id,
             p.name as product_name, p.slug as product_slug, p.image_main
      FROM cart_items ci
      JOIN product_variants pv ON ci.variant_id = pv.id
      JOIN products p ON pv.product_id = p.id
      WHERE ci.user_id = ?
    `).all(req.user.id);
  } else {
    cartItems = getGuestCartItems(req);
  }

  if (cartItems.length === 0) return res.redirect('/cart');

  const subtotal = cartItems.reduce((sum, item) => sum + (item.price * item.quantity), 0);
  const { couponCode, discountAmount, newSubtotal } = applyCouponToSubtotal(db, req, subtotal);

  const shippingCost = parseFloat(req.settings.shipping_cost) || 35;
  const freeThreshold = parseFloat(req.settings.free_shipping_threshold) || 500;
  const shipping = newSubtotal >= freeThreshold ? 0 : shippingCost;

  res.render('pages/checkout', {
    title: 'Finaliser la Commande - FiveNutrition',
    user: req.user || null,
    settings: req.settings,
    cartCount: cartItems.reduce((sum, i) => sum + i.quantity, 0),
    cartItems,
    subtotal,
    couponCode,
    discountAmount,
    newSubtotal,
    shipping,
    total: newSubtotal + shipping,
    error: null
  });
});

// POST /checkout
router.post('/checkout', optionalAuth, checkoutLimiter, (req, res) => {
  const { first_name, last_name, email, phone, address, city, zip_code, notes } = req.body;

  try {
    let cartItems = [];
    if (req.user) {
      cartItems = db.prepare(`
        SELECT ci.*, pv.weight, pv.flavor, pv.price, pv.stock, pv.product_id,
               p.name as product_name
        FROM cart_items ci
        JOIN product_variants pv ON ci.variant_id = pv.id
        JOIN products p ON pv.product_id = p.id
        WHERE ci.user_id = ?
      `).all(req.user.id);
    } else {
      cartItems = getGuestCartItems(req);
    }

    if (cartItems.length === 0) return res.redirect('/cart');

    // Validate stock
    for (const item of cartItems) {
      if (item.quantity > item.stock) {
        const subtotal = cartItems.reduce((sum, item) => sum + (item.price * item.quantity), 0);
        const { couponCode, discountAmount, newSubtotal } = applyCouponToSubtotal(db, req, subtotal);
        return res.render('pages/checkout', {
          title: 'Finaliser la Commande - FiveNutrition',
          user: req.user || { first_name, last_name, email, phone, address, city, zip_code },
          settings: req.settings,
          cartCount: cartItems.reduce((sum, i) => sum + i.quantity, 0),
          cartItems,
          subtotal,
          couponCode,
          discountAmount,
          newSubtotal,
          shipping: 0,
          total: 0,
          error: `Stock insuffisant pour ${item.product_name} (${item.weight} - ${item.flavor})`
        });
      }
    }

    const subtotal = cartItems.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    const { couponCode, discountAmount, newSubtotal } = applyCouponToSubtotal(db, req, subtotal);

    const shippingCost = parseFloat(req.settings.shipping_cost) || 35;
    const freeThreshold = parseFloat(req.settings.free_shipping_threshold) || 500;
    const shipping = newSubtotal >= freeThreshold ? 0 : shippingCost;
    const total = newSubtotal + shipping;

    // Generate order number
    const orderNumber = 'FN-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).substring(2, 6).toUpperCase();

    const userId = req.user ? req.user.id : null;

    // Create order
    const orderResult = db.prepare(`
      INSERT INTO orders (user_id, order_number, first_name, last_name, email, phone, address, city, zip_code, notes, subtotal, shipping_cost, total_amount, payment_method, coupon_code, discount_amount)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'cash_on_delivery', ?, ?)
    `).run(userId, orderNumber, first_name, last_name, email, phone, address, city, zip_code || null, notes || null, subtotal, shipping, total, couponCode, discountAmount);

    const orderId = orderResult.lastInsertRowid;

    // Create order items + update stock
    const insertItem = db.prepare(`
      INSERT INTO order_items (order_id, product_id, variant_id, product_name, variant_info, quantity, unit_price, total_price)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const updateStock = db.prepare('UPDATE product_variants SET stock = stock - ? WHERE id = ?');

    for (const item of cartItems) {
      const variantInfo = `${item.weight}${item.flavor ? ' - ' + item.flavor : ''}`;
      insertItem.run(orderId, item.product_id, item.variant_id, item.product_name, variantInfo, item.quantity, item.price, item.price * item.quantity);
      updateStock.run(item.quantity, item.variant_id);
    }

    // Clear cart
    if (req.user) {
      db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(req.user.id);
    } else {
      res.clearCookie('guest_cart');
    }
    res.clearCookie('coupon');

    // Send confirmation email asynchronously (do not await so it doesn't block the UI)
    const orderObj = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    sendOrderConfirmationEmail(orderObj, cartItems, email);

    res.redirect('/order-success/' + orderNumber);
  } catch (err) {
    console.error('Checkout error:', err);
    res.redirect('/cart');
  }
});

// GET /order-success/:orderNumber
router.get('/order-success/:orderNumber', optionalAuth, (req, res) => {
  let order;
  if (req.user) {
    order = db.prepare('SELECT * FROM orders WHERE order_number = ? AND user_id = ?').get(req.params.orderNumber, req.user.id);
  } else {
    order = db.prepare('SELECT * FROM orders WHERE order_number = ? AND user_id IS NULL').get(req.params.orderNumber);
  }
  
  if (!order) return res.redirect('/');

  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);

  res.render('pages/order-success', {
    title: 'Commande Confirmée - FiveNutrition',
    user: req.user,
    settings: req.settings,
    cartCount: 0,
    order,
    items
  });
});

// GET /orders (client order history)
router.get('/orders', isAuthenticated, (req, res) => {
  const orders = db.prepare(`
    SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC
  `).all(req.user.id);

  res.render('pages/orders', {
    title: 'Mes Commandes - FiveNutrition',
    user: req.user,
    settings: req.settings,
    cartCount: 0,
    orders
  });
});

// GET /orders/:id
router.get('/orders/:orderNumber', isAuthenticated, (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE order_number = ? AND user_id = ?').get(req.params.orderNumber, req.user.id);
  
  if (!order) return res.redirect('/orders');

  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);

  res.render('pages/order-detail', {
    title: `Commande ${order.order_number} - FiveNutrition`,
    user: req.user,
    settings: req.settings,
    cartCount: 0,
    order,
    items
  });
});

// POST /checkout/express (One-Click Buy)
router.post('/checkout/express', optionalAuth, (req, res) => {
  const { variant_id, quantity, first_name, last_name, phone, city, address } = req.body;
  const qty = parseInt(quantity) || 1;

  try {
    const variant = db.prepare(`
      SELECT pv.*, p.name as product_name, p.id as product_id
      FROM product_variants pv
      JOIN products p ON pv.product_id = p.id
      WHERE pv.id = ? AND pv.is_active = 1
    `).get(variant_id);

    if (!variant || variant.stock < qty) return res.status(400).send('Variant not found or out of stock: ' + variant_id + ', stock: ' + (variant?variant.stock:'none'));

    const subtotal = variant.price * qty;
    const shipping = subtotal >= (parseFloat(req.settings?.free_shipping_threshold) || 500) ? 0 : (parseFloat(req.settings?.shipping_cost) || 35);
    const total = subtotal + shipping;

    const orderNumber = 'FN-' + Date.now().toString().slice(-6) + '-' + Math.floor(Math.random() * 1000);
    const userId = req.user ? req.user.id : null;

    const insertOrder = db.prepare(`
      INSERT INTO orders (order_number, user_id, subtotal, shipping_cost, total_amount, status, first_name, last_name, email, phone, city, address)
      VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)
    `);
    const orderResult = insertOrder.run(orderNumber, userId, subtotal, shipping, total, first_name, last_name, req.user ? req.user.email : '', phone, city, address);

    db.prepare(`
      INSERT INTO order_items (order_id, product_id, variant_id, product_name, variant_info, quantity, unit_price, total_price)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(orderResult.lastInsertRowid, variant.product_id, variant.id, variant.product_name, `${variant.weight} - ${variant.flavor}`, qty, variant.price, subtotal);

    db.prepare('UPDATE product_variants SET stock = stock - ? WHERE id = ?').run(qty, variant.id);

    res.redirect('/order-success/' + orderNumber);
  } catch (e) {
    console.error('Express checkout error:', e);
    res.status(500).send('Express checkout error: ' + e.message);
  }
});

module.exports = router;
