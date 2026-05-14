require('dotenv').config();
const express = require('express');
const path = require('path');
const cookieParser = require('cookie-parser');
const { initDatabase, getSettings } = require('./database/db');
const helmet = require('helmet');

const app = express();
const PORT = process.env.PORT || 3000;

// Initialize database
initDatabase();

// View engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Middleware
app.use(helmet({
  contentSecurityPolicy: false, // Disabling CSP for now to not break inline scripts/Lucide
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

// Global middleware: inject settings into all requests/views
app.use((req, res, next) => {
  req.settings = getSettings();
  res.locals.settings = req.settings;
  next();
});

// Routes
app.use('/', require('./routes/auth'));
app.use('/', require('./routes/products'));
app.use('/', require('./routes/cart'));
app.use('/', require('./routes/blog'));
app.use('/admin', require('./routes/admin'));

// Pages statiques
app.get('/legal/terms', (req, res) => {
  res.render('pages/legal-terms', { title: 'Conditions Générales de Vente - FiveNutrition', user: req.user, settings: req.settings, cartCount: 0 });
});
app.get('/legal/privacy', (req, res) => {
  res.render('pages/legal-privacy', { title: 'Politique de Confidentialité - FiveNutrition', user: req.user, settings: req.settings, cartCount: 0 });
});
// Suivi de commande
app.get('/track', (req, res) => {
  res.render('pages/track-order', { title: 'Suivre ma commande - FiveNutrition', user: req.user, settings: req.settings, cartCount: 0, order: null, error: null });
});
app.post('/track', (req, res) => {
  const { order_number } = req.body;
  try {
    const { db } = require('./database/db');
    const order = db.prepare('SELECT * FROM orders WHERE order_number = ?').get(order_number);
    if (!order) {
      return res.render('pages/track-order', { title: 'Suivre ma commande - FiveNutrition', user: req.user, settings: req.settings, cartCount: 0, order: null, error: 'Commande introuvable. Vérifiez le numéro.' });
    }
    const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
    order.items = items;
    res.render('pages/track-order', { title: 'Suivre ma commande - FiveNutrition', user: req.user, settings: req.settings, cartCount: 0, order, error: null });
  } catch (e) {
    res.render('pages/track-order', { title: 'Suivre ma commande - FiveNutrition', user: req.user, settings: req.settings, cartCount: 0, order: null, error: 'Une erreur est survenue.' });
  }
});

app.get('/contact', (req, res) => {
  res.render('pages/contact', { title: 'Contactez-nous - FiveNutrition', user: req.user, settings: req.settings, cartCount: 0 });
});

// Newsletter Route
app.post('/newsletter', (req, res) => {
  const { email } = req.body;
  if (!email) return res.json({ success: false });
  try {
    const { db } = require('./database/db');
    db.prepare('INSERT OR IGNORE INTO newsletters (email) VALUES (?)').run(email);
    res.json({ success: true });
  } catch(e) { 
    console.error(e); 
    res.json({ success: false });
  }
});

// SEO Routes
app.get('/sitemap.xml', (req, res) => {
  const products = db.prepare('SELECT slug, updated_at FROM products WHERE is_active = 1').all();
  const categories = db.prepare('SELECT slug FROM categories WHERE is_active = 1').all();
  
  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
  
  const baseUrl = req.settings?.site_url || 'https://fivenutrition.com';
  
  xml += `  <url><loc>${baseUrl}</loc><priority>1.0</priority></url>\n`;
  xml += `  <url><loc>${baseUrl}/shop</loc><priority>0.9</priority></url>\n`;
  
  categories.forEach(c => {
    xml += `  <url><loc>${baseUrl}/shop?category=${c.slug}</loc><priority>0.8</priority></url>\n`;
  });
  
  products.forEach(p => {
    const date = p.updated_at ? new Date(p.updated_at).toISOString().split('T')[0] : new Date().toISOString().split('T')[0];
    xml += `  <url><loc>${baseUrl}/product/${p.slug}</loc><lastmod>${date}</lastmod><priority>0.9</priority></url>\n`;
  });
  
  xml += '</urlset>';
  
  res.header('Content-Type', 'application/xml');
  res.send(xml);
});

app.get('/robots.txt', (req, res) => {
  const baseUrl = req.settings?.site_url || 'https://fivenutrition.com';
  const txt = `User-agent: *\nAllow: /\nDisallow: /admin/\nDisallow: /profile/\nDisallow: /cart\nDisallow: /checkout\n\nSitemap: ${baseUrl}/sitemap.xml`;
  res.header('Content-Type', 'text/plain');
  res.send(txt);
});

// 404 handler
app.use((req, res) => {
  res.status(404).render('pages/error', {
    title: 'Page non trouvée',
    message: 'La page que vous recherchez n\'existe pas.',
    user: null,
    settings: req.settings || {},
    cartCount: 0
  });
});

// Error handler
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).render('pages/error', {
    title: 'Erreur serveur',
    message: err.stack,
    user: null,
    settings: req.settings || {},
    cartCount: 0
  });
});

app.listen(PORT, () => {
  console.log(`
  ╔══════════════════════════════════════════════╗
  ║                                              ║
  ║   🏋️  FiveNutrition Store                    ║
  ║                                              ║
  ║   🌐 http://localhost:${PORT}                  ║
  ║   👤 Admin: admin@fivenutrition.com          ║
  ║   🔑 Pass:  Admin123!                        ║
  ║                                              ║
  ╚══════════════════════════════════════════════╝
  `);
});
