const jwt = require('jsonwebtoken');
const { db } = require('../database/db');

// Middleware to check if user is authenticated
function isAuthenticated(req, res, next) {
  const token = req.cookies.token || req.headers.authorization?.split(' ')[1];
  
  if (!token) {
    if (req.xhr || req.headers.accept?.includes('application/json')) {
      return res.status(401).json({ error: 'Non authentifié' });
    }
    return res.redirect('/login?redirect=' + encodeURIComponent(req.originalUrl));
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = db.prepare('SELECT id, first_name, last_name, email, phone, address, city, zip_code, role FROM users WHERE id = ?').get(decoded.userId);
    
    if (!user) {
      res.clearCookie('token');
      return res.redirect('/login');
    }
    
    req.user = user;
    next();
  } catch (err) {
    res.clearCookie('token');
    if (req.xhr || req.headers.accept?.includes('application/json')) {
      return res.status(401).json({ error: 'Token invalide' });
    }
    return res.redirect('/login');
  }
}

// Middleware to check if user is admin
function isAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    if (req.xhr || req.headers.accept?.includes('application/json')) {
      return res.status(403).json({ error: 'Accès refusé' });
    }
    return res.status(403).render('pages/error', {
      title: 'Accès refusé',
      message: 'Vous n\'avez pas les permissions nécessaires.',
      user: req.user,
      settings: req.settings,
      cartCount: 0
    });
  }
  next();
}

// Optional auth - doesn't redirect, just sets req.user if logged in
function optionalAuth(req, res, next) {
  const token = req.cookies.token;
  
  if (!token) {
    req.user = null;
    return next();
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = db.prepare('SELECT id, first_name, last_name, email, phone, address, city, zip_code, role FROM users WHERE id = ?').get(decoded.userId);
    req.user = user || null;
  } catch (err) {
    req.user = null;
    res.clearCookie('token');
  }
  
  next();
}

module.exports = { isAuthenticated, isAdmin, optionalAuth };
