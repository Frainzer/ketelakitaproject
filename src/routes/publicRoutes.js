const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');
const { sanitizeText, validateImageBuffer } = require('../security');
const { requireAuth, requireCsrf } = require('../middleware/auth');
const {
  getSettingsMap,
  buildContactInfo,
  buildBrandingInfo,
  getAdvantages,
  getCatalog,
  validatePromo,
  getOrderDetail,
  createOrder,
} = require('../services/orderService');
const { buildPublicPaymentMethods, findCustomPaymentMethod } = require('../services/paymentConfigService');
const { scheduleSupabaseSync } = require('../services/supabaseService');
const { getUploadsRoot } = require('../runtimePaths');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024 },
});

function createPublicRouter(db) {
  const router = express.Router();

  router.get('/branding', (req, res) => {
    const settings = getSettingsMap(db);
    return res.json(buildBrandingInfo(settings));
  });

  router.get('/advantages', (req, res) => {
    return res.json(getAdvantages(db, { includeInactive: false }));
  });

  router.get('/bootstrap', (req, res) => {
    const settings = getSettingsMap(db);
    const catalog = getCatalog(db, { includeInactive: false });
    const today = new Date().toISOString().slice(0, 10);
    const promotions = db.prepare(`
      SELECT id, code, title, description, discount_type, discount_value,
             min_order, max_discount, start_date, end_date, usage_limit, used_count, banner_text
      FROM promotions
      WHERE is_active = 1
        AND (start_date IS NULL OR start_date <= ?)
        AND (end_date IS NULL OR end_date >= ?)
      ORDER BY id ASC
    `).all(today, today);

    const testimonials = db.prepare(`
      SELECT r.id, r.product_id, r.customer_name, r.rating, r.comment,
             r.is_approved, r.is_featured, r.created_at,
             COALESCE(p.name, 'Produk KETELA KITA') AS product_name
      FROM reviews r
      LEFT JOIN products p ON p.id = r.product_id
      WHERE r.is_approved = 1 AND r.is_featured = 1
      ORDER BY r.rating DESC, r.created_at DESC, r.id DESC
      LIMIT 12
    `).all();

    const { advantages, meta: advantagesMeta } = getAdvantages(db, { includeInactive: false });

    return res.json({
      catalog,
      promotions,
      testimonials,
      advantages,
      advantages_meta: advantagesMeta,
      settings,
      contact: buildContactInfo(settings),
      branding: buildBrandingInfo(settings),
      payment_methods: buildPublicPaymentMethods(settings),
    });
  });

  router.get('/products', (req, res) => {
    return res.json({ products: getCatalog(db, { includeInactive: false }) });
  });

  router.post('/promo/validate', (req, res) => {
    const code = req.body?.code || '';
    const subtotal = Number(req.body?.subtotal || 0);
    const result = validatePromo(db, code, subtotal);
    if (!result.valid) {
      return res.status(400).json({ valid: false, error: result.error });
    }
    return res.json({
      valid: true,
      promo: {
        code: result.promo.code,
        title: result.promo.title,
        discount_type: result.promo.discount_type,
        discount_value: result.promo.discount_value,
      },
      discount_amount: result.discount_amount,
      final_total: result.final_total,
    });
  });

  router.post('/orders', (req, res) => {
    try {
      const result = createOrder(db, req.body || {}, req.user);
      scheduleSupabaseSync(db);
      return res.status(201).json(result);
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message || 'Gagal membuat pesanan.' });
    }
  });

  router.get('/orders/:code', (req, res) => {
    const order = getOrderDetail(db, req.params.code);
    if (!order) {
      return res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
    }
    const settings = getSettingsMap(db);
    const matchedMethod = findCustomPaymentMethod(order.payment_method);
    return res.json({
      order,
      payment_info: {
        bank_name: order.payment?.bank_name || matchedMethod?.bank_name || '',
        bank_account_number: order.payment?.account_number || matchedMethod?.account_number || '',
        bank_account_holder: order.payment?.account_holder || matchedMethod?.account_holder || '',
        qris_image: order.payment_method === 'qris' ? (matchedMethod?.qris_image || '') : '',
        qris_merchant: order.payment_method === 'qris' ? (order.payment?.account_holder || matchedMethod?.qris_merchant || '') : '',
        qris_nmid: order.payment_method === 'qris' ? (order.payment?.account_number || matchedMethod?.qris_nmid || '') : '',
        qris_note: matchedMethod?.note || '',
        cod_note: settings.cod_note || 'Bayar tunai langsung saat pesanan tiba atau saat pengambilan di stand.',
      },
    });
  });

  router.post('/orders/:code/payment-proof', upload.single('proof'), (req, res) => {
    const order = getOrderDetail(db, req.params.code);
    if (!order) {
      return res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
    }
    if (order.payment_method === 'cod') {
      return res.status(400).json({ error: 'Pesanan Cash on Delivery (COD) dibayar tunai saat pesanan diterima, tidak memerlukan unggah bukti transfer.' });
    }
    if (order.order_status === 'Dibatalkan') {
      return res.status(400).json({ error: 'Pesanan yang sudah dibatalkan tidak dapat menerima bukti pembayaran.' });
    }
    if (order.payment_status === 'Berhasil') {
      return res.status(400).json({ error: 'Pembayaran pesanan ini sudah terverifikasi berhasil.' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'File bukti pembayaran wajib diunggah.' });
    }
    const check = validateImageBuffer(req.file.buffer, req.file.originalname, req.file.mimetype);
    if (!check.valid) {
      return res.status(400).json({ error: check.error });
    }

    const uploadsDir = path.join(getUploadsRoot(), 'proofs');
    fs.mkdirSync(uploadsDir, { recursive: true });
    const filename = `proof-${order.id}-${crypto.randomBytes(6).toString('hex')}${check.ext}`;
    const diskPath = path.join(uploadsDir, filename);
    fs.writeFileSync(diskPath, req.file.buffer);
    const relPath = `/uploads/proofs/${filename}`;

    const senderName = sanitizeText(req.body?.sender_name || order.customer_name, 120);
    const transferNote = sanitizeText(req.body?.transfer_note || '', 250);

    const payment = db.prepare('SELECT id FROM payments WHERE order_id = ?').get(order.id);
    if (!payment) {
      return res.status(404).json({ error: 'Data pembayaran tidak ditemukan.' });
    }

    db.prepare(`
      INSERT INTO payment_proofs (payment_id, order_id, file_path, original_filename, sender_name, transfer_note)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(payment.id, order.id, relPath, sanitizeText(req.file.originalname, 200), senderName, transferNote);

    db.prepare(`
      UPDATE payments SET status = 'Menunggu Verifikasi', updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(payment.id);

    db.prepare(`
      UPDATE orders SET payment_status = 'Menunggu Verifikasi', updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(order.id);

    db.prepare(`
      INSERT INTO notifications (recipient_role, customer_id, order_id, title, message, type)
      VALUES ('admin', ?, ?, ?, ?, 'payment')
    `).run(
      order.customer_id,
      order.id,
      `Bukti Bayar ${order.order_code}`,
      `${senderName} mengunggah bukti pembayaran untuk pesanan ${order.order_code}.`
    );

    scheduleSupabaseSync(db);
    return res.json({ order: getOrderDetail(db, order.id) });
  });

  router.post('/orders/:code/review', (req, res) => {
    const order = getOrderDetail(db, req.params.code);
    if (!order) {
      return res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
    }
    if (order.order_status !== 'Selesai') {
      return res.status(400).json({ error: 'Ulasan hanya dapat dikirim setelah pesanan berstatus Selesai.' });
    }

    const productId = Number(req.body?.product_id || order.items[0]?.product_id);
    const rating = Math.floor(Number(req.body?.rating || 0));
    const comment = sanitizeText(req.body?.comment || '', 800);

    if (!productId) return res.status(400).json({ error: 'Produk wajib dipilih.' });
    if (rating < 1 || rating > 5) return res.status(400).json({ error: 'Rating harus antara 1 sampai 5.' });
    if (!comment || comment.length < 3) return res.status(400).json({ error: 'Komentar ulasan wajib diisi.' });

    const product = db.prepare('SELECT id FROM products WHERE id = ?').get(productId);
    if (!product) return res.status(404).json({ error: 'Produk tidak ditemukan.' });

    const existingRev = db.prepare('SELECT id FROM reviews WHERE order_id = ? AND product_id = ?').get(order.id, productId);
    if (existingRev) {
      return res.status(409).json({ error: 'Anda sudah mengirim ulasan untuk produk pada pesanan ini.' });
    }

    const ins = db.prepare(`
      INSERT INTO reviews (order_id, product_id, customer_id, customer_name, rating, comment, is_approved, is_featured)
      VALUES (?, ?, ?, ?, ?, ?, 0, 0)
    `).run(order.id, productId, order.customer_id, order.customer_name, rating, comment);

    const review = db.prepare('SELECT * FROM reviews WHERE id = ?').get(Number(ins.lastInsertRowid));

    db.prepare(`
      INSERT INTO notifications (recipient_role, customer_id, order_id, title, message, type)
      VALUES ('admin', ?, ?, 'Ulasan Baru Menunggu Moderasi', ?, 'review')
    `).run(
      order.customer_id,
      order.id,
      `${order.customer_name} mengirim ulasan (${rating}/5) untuk pesanan ${order.order_code}.`
    );

    scheduleSupabaseSync(db);
    return res.status(201).json({ review });
  });

  // Logged-in customer account endpoints
  router.get('/account/orders', requireAuth, (req, res) => {
    const customer = db.prepare('SELECT id FROM customers WHERE user_id = ?').get(req.user.id);
    const rows = customer
      ? db.prepare(`
          SELECT * FROM orders
          WHERE user_id = ? OR customer_id = ?
          ORDER BY created_at DESC, id DESC
        `).all(req.user.id, customer.id)
      : db.prepare(`
          SELECT * FROM orders
          WHERE user_id = ?
          ORDER BY created_at DESC, id DESC
        `).all(req.user.id);

    const orders = rows.map((r) => getOrderDetail(db, r.id));
    return res.json({ orders });
  });

  router.get('/account/notifications', requireAuth, (req, res) => {
    const customer = db.prepare('SELECT id FROM customers WHERE user_id = ?').get(req.user.id);
    const notifications = customer
      ? db.prepare(`
          SELECT * FROM notifications
          WHERE recipient_role = 'customer' AND customer_id = ?
          ORDER BY created_at DESC, id DESC
          LIMIT 30
        `).all(customer.id)
      : [];
    return res.json({ notifications });
  });

  router.post('/account/notifications/read', requireAuth, requireCsrf, (req, res) => {
    const customer = db.prepare('SELECT id FROM customers WHERE user_id = ?').get(req.user.id);
    if (customer) {
      db.prepare(`
        UPDATE notifications SET is_read = 1
        WHERE recipient_role = 'customer' AND customer_id = ?
      `).run(customer.id);
    }
    return res.json({ ok: true });
  });

  return router;
}

module.exports = { createPublicRouter };
