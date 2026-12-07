const express = require('express');
const { hashPassword, verifyPassword, sanitizeText, normalizeWhatsapp } = require('../security');
const {
  createSession,
  deleteSession,
  setSessionCookie,
  clearSessionCookie,
  requireCsrf,
} = require('../middleware/auth');
const { scheduleSupabaseSync } = require('../services/supabaseService');

function createAuthRouter(db) {
  const router = express.Router();

  router.get('/me', (req, res) => {
    if (!req.user || !req.session) {
      return res.json({ authenticated: false, user: null, csrfToken: null });
    }
    return res.json({
      authenticated: true,
      user: req.user,
      csrfToken: req.session.csrf_token,
    });
  });

  router.post('/register', (req, res) => {
    const name = sanitizeText(req.body?.name, 120);
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const phone = normalizeWhatsapp(req.body?.phone);
    const password = String(req.body?.password || '');

    if (!name) return res.status(400).json({ error: 'Nama lengkap wajib diisi.' });
    if (!email || !email.includes('@') || !email.includes('.')) {
      return res.status(400).json({ error: 'Format email tidak valid.' });
    }
    if (!phone || phone.length < 9) {
      return res.status(400).json({ error: 'Nomor WhatsApp tidak valid.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password minimal 6 karakter.' });
    }

    const exists = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email);
    if (exists) {
      return res.status(409).json({ error: 'Email sudah terdaftar. Silakan masuk ke akun Anda.' });
    }

    const passwordHash = hashPassword(password);
    const insUser = db.prepare(`
      INSERT INTO users (name, email, password_hash, role, phone, is_active)
      VALUES (?, ?, ?, 'customer', ?, 1)
    `).run(name, email, passwordHash, phone);
    const userId = Number(insUser.lastInsertRowid);

    // Link existing guest customer by WhatsApp if present, else create
    const existingCust = db.prepare('SELECT id FROM customers WHERE whatsapp = ? AND user_id IS NULL').get(phone);
    if (existingCust) {
      db.prepare('UPDATE customers SET user_id = ?, name = ?, updated_at = datetime(\'now\', \'localtime\') WHERE id = ?')
        .run(userId, name, existingCust.id);
    } else {
      db.prepare('INSERT INTO customers (user_id, name, whatsapp) VALUES (?, ?, ?)').run(userId, name, phone);
    }

    const { sid, csrfToken } = createSession(db, userId);
    setSessionCookie(res, sid, req);
    scheduleSupabaseSync(db);

    return res.status(201).json({
      user: { id: userId, name, email, role: 'customer', phone },
      csrfToken,
    });
  });

  router.post('/login', (req, res) => {
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Email dan password wajib diisi.' });
    }

    const user = db.prepare('SELECT * FROM users WHERE LOWER(email) = ? AND is_active = 1').get(email);
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Email atau password salah.' });
    }

    const { sid, csrfToken } = createSession(db, user.id);
    setSessionCookie(res, sid, req);

    return res.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        phone: user.phone,
      },
      csrfToken,
    });
  });

  router.post('/logout', requireCsrf, (req, res) => {
    if (req.session) {
      deleteSession(db, req.session.id);
    }
    clearSessionCookie(res, req);
    return res.json({ ok: true });
  });

  return router;
}

module.exports = { createAuthRouter };
