const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { db } = require('../database/db');
const { isAuthenticated, optionalAuth } = require('../middleware/auth');
const rateLimit = require('express-rate-limit');

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // Limit each IP to 10 login requests per windowMs
  message: 'Trop de tentatives de connexion, veuillez réessayer dans 15 minutes.'
});

// GET /login
router.get('/login', optionalAuth, (req, res) => {
  if (req.user) return res.redirect(req.user.role === 'admin' ? '/admin' : '/');
  res.render('pages/login', {
    title: 'Connexion - FiveNutrition',
    user: null,
    settings: req.settings,
    cartCount: 0,
    error: null,
    redirect: req.query.redirect || ''
  });
});

// POST /login
router.post('/login', loginLimiter, async (req, res) => {
  const { email, password, redirect } = req.body;

  try {
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    
    if (!user || !bcrypt.compareSync(password, user.password_hash)) {
      return res.render('pages/login', {
        title: 'Connexion - FiveNutrition',
        user: null,
        settings: req.settings,
        cartCount: 0,
        error: 'Email ou mot de passe incorrect',
        redirect: redirect || ''
      });
    }

    const token = jwt.sign({ userId: user.id, role: user.role }, process.env.JWT_SECRET, { expiresIn: '7d' });
    res.cookie('token', token, { 
      httpOnly: true, 
      maxAge: 7 * 24 * 60 * 60 * 1000,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict'
    });

    if (redirect) return res.redirect(redirect);
    if (user.role === 'admin') return res.redirect('/admin');
    return res.redirect('/');
  } catch (err) {
    console.error('Login error:', err);
    res.render('pages/login', {
      title: 'Connexion - FiveNutrition',
      user: null,
      settings: req.settings,
      cartCount: 0,
      error: 'Une erreur est survenue',
      redirect: redirect || ''
    });
  }
});

// GET /register
router.get('/register', optionalAuth, (req, res) => {
  if (req.user) return res.redirect('/');
  res.render('pages/register', {
    title: 'Inscription - FiveNutrition',
    user: null,
    settings: req.settings,
    cartCount: 0,
    error: null,
    formData: {}
  });
});

// POST /register
router.post('/register', loginLimiter, async (req, res) => {
  const { first_name, last_name, email, password, password_confirm, phone } = req.body;
  const formData = { first_name, last_name, email, phone };

  // Validation
  if (!first_name || !last_name || !email || !password) {
    return res.render('pages/register', {
      title: 'Inscription - FiveNutrition',
      user: null,
      settings: req.settings,
      cartCount: 0,
      error: 'Tous les champs obligatoires doivent être remplis',
      formData
    });
  }

  if (password.length < 6) {
    return res.render('pages/register', {
      title: 'Inscription - FiveNutrition',
      user: null,
      settings: req.settings,
      cartCount: 0,
      error: 'Le mot de passe doit contenir au moins 6 caractères',
      formData
    });
  }

  if (password !== password_confirm) {
    return res.render('pages/register', {
      title: 'Inscription - FiveNutrition',
      user: null,
      settings: req.settings,
      cartCount: 0,
      error: 'Les mots de passe ne correspondent pas',
      formData
    });
  }

  try {
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      return res.render('pages/register', {
        title: 'Inscription - FiveNutrition',
        user: null,
        settings: req.settings,
        cartCount: 0,
        error: 'Cet email est déjà utilisé',
        formData
      });
    }

    const hash = bcrypt.hashSync(password, 10);
    const result = db.prepare(`
      INSERT INTO users (first_name, last_name, email, password_hash, phone)
      VALUES (?, ?, ?, ?, ?)
    `).run(first_name, last_name, email, hash, phone || null);

    const token = jwt.sign({ userId: result.lastInsertRowid, role: 'client' }, process.env.JWT_SECRET, { expiresIn: '7d' });
    res.cookie('token', token, { 
      httpOnly: true, 
      maxAge: 7 * 24 * 60 * 60 * 1000,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict'
    });
    res.redirect('/');
  } catch (err) {
    console.error('Register error:', err);
    res.render('pages/register', {
      title: 'Inscription - FiveNutrition',
      user: null,
      settings: req.settings,
      cartCount: 0,
      error: 'Une erreur est survenue',
      formData
    });
  }
});

// GET /logout
router.get('/logout', (req, res) => {
  res.clearCookie('token');
  res.redirect('/');
});

// GET /profile
router.get('/profile', isAuthenticated, (req, res) => {
  const orders = db.prepare(`
    SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 10
  `).all(req.user.id);

  res.render('pages/profile', {
    title: 'Mon Profil - FiveNutrition',
    user: req.user,
    settings: req.settings,
    cartCount: getCartCount(req.user.id),
    orders,
    success: req.query.success || null,
    error: null
  });
});

// POST /profile
router.post('/profile', isAuthenticated, (req, res) => {
  const { first_name, last_name, phone, address, city, zip_code, current_password, new_password } = req.body;

  try {
    // Update basic info
    db.prepare(`
      UPDATE users SET first_name = ?, last_name = ?, phone = ?, address = ?, city = ?, zip_code = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(first_name, last_name, phone || null, address || null, city || null, zip_code || null, req.user.id);

    // Update password if provided
    if (current_password && new_password) {
      const user = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
      if (!bcrypt.compareSync(current_password, user.password_hash)) {
        const orders = db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 10').all(req.user.id);
        return res.render('pages/profile', {
          title: 'Mon Profil - FiveNutrition',
          user: { ...req.user, first_name, last_name, phone, address, city, zip_code },
          settings: req.settings,
          cartCount: getCartCount(req.user.id),
          orders,
          success: null,
          error: 'Mot de passe actuel incorrect'
        });
      }
      const hash = bcrypt.hashSync(new_password, 10);
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, req.user.id);
    }

    res.redirect('/profile?success=Profil mis à jour avec succès');
  } catch (err) {
    console.error('Profile update error:', err);
    res.redirect('/profile');
  }
});

function getCartCount(userId) {
  if (!userId) return 0;
  const result = db.prepare('SELECT COALESCE(SUM(quantity), 0) as count FROM cart_items WHERE user_id = ?').get(userId);
  return result.count;
}

module.exports = router;
