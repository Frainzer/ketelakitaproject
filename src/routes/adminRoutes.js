const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');
const { withTransaction } = require('../db');
const { hashPassword, sanitizeText, normalizeWhatsapp, validateImageBuffer } = require('../security');
const { requireRole, requireCsrf } = require('../middleware/auth');
const {
  getSettingsMap,
  buildContactInfo,
  buildBrandingInfo,
  getAdvantages,
  getCatalog,
  getOrderDetail,
  restoreOrderStockIfNeeded,
} = require('../services/orderService');
const {
  getBiSummary,
  exportOrdersCsv,
  exportOrdersXlsx,
} = require('../services/reportService');
const {
  listCustomPaymentMethods,
  createCustomPaymentMethod,
  updateCustomPaymentMethod,
  deleteCustomPaymentMethod,
} = require('../services/paymentConfigService');
const {
  getSupabaseStatus,
  saveSupabaseConfig,
  testSupabaseConnection,
  syncAllToSupabase,
  scheduleSupabaseSync,
} = require('../services/supabaseService');
const { getUploadsRoot } = require('../runtimePaths');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024 },
});

function safeUnlinkUpload(relUrl, requiredPrefix) {
  if (!relUrl || typeof relUrl !== 'string' || !relUrl.startsWith(requiredPrefix)) return false;
  const subPath = relUrl.replace(/^\/uploads\//, '');
  const requiredSub = requiredPrefix.replace(/^\/uploads\//, '');
  const uploadsRoot = path.resolve(getUploadsRoot());
  const diskPath = path.resolve(path.join(uploadsRoot, subPath));
  const allowedRoot = path.resolve(path.join(uploadsRoot, requiredSub));
  if (!diskPath.startsWith(allowedRoot)) return false;
  try {
    if (fs.existsSync(diskPath)) {
      fs.unlinkSync(diskPath);
      return true;
    }
  } catch (_) {
    return false;
  }
  return false;
}

function upsertSetting(db, key, value) {
  db.prepare(`
    INSERT INTO settings (key, value, updated_at)
    VALUES (?, ?, datetime('now', 'localtime'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now', 'localtime')
  `).run(key, String(value ?? ''));
}

function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'produk';
}

function getHeroCards(settings) {
  return [
    {
      slot: 1,
      image_url: settings.hero_card1_image || '/images/ketela-original.jpg',
      title: settings.hero_card1_title || 'Varian Original',
      badge: settings.hero_card1_badge || 'Gurih Manis',
      default_image: '/images/ketela-original.jpg',
      is_custom: Boolean(settings.hero_card1_image && settings.hero_card1_image.startsWith('/uploads/hero/')),
    },
    {
      slot: 2,
      image_url: settings.hero_card2_image || '/images/ketela-pedas.jpg',
      title: settings.hero_card2_title || 'Varian Pedas',
      badge: settings.hero_card2_badge || 'Balado Nampol',
      default_image: '/images/ketela-pedas.jpg',
      is_custom: Boolean(settings.hero_card2_image && settings.hero_card2_image.startsWith('/uploads/hero/')),
    },
  ];
}

function getAllReviews(db) {
  return db.prepare(`
    SELECT r.*,
           o.order_code,
           COALESCE(p.name, 'Produk KETELA KITA') AS product_name
    FROM reviews r
    LEFT JOIN orders o ON o.id = r.order_id
    LEFT JOIN products p ON p.id = r.product_id
    ORDER BY r.is_featured DESC, r.created_at DESC, r.id DESC
  `).all();
}

function createAdminRouter(db) {
  const router = express.Router();

  // Require Admin or Staff for all /api/admin/* endpoints, plus CSRF on mutations
  router.use(requireRole('admin', 'staff'));
  router.use(requireCsrf);
  router.use((req, res, next) => {
    const mutating = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
    if (mutating.has(req.method) && !req.path.startsWith('/supabase/')) {
      res.on('finish', () => {
        if (res.statusCode >= 200 && res.statusCode < 400) {
          scheduleSupabaseSync(db);
        }
      });
    }
    next();
  });

  // =========================================================================
  // 1. OVERVIEW (Admin & Staff)
  // =========================================================================
  router.get('/overview', (req, res) => {
    const bi = getBiSummary(db, { period: 'daily', includeSimulated: true });
    const recentOrders = db.prepare(`
      SELECT id, order_code, customer_name, total_amount, payment_method, payment_status, order_status, is_simulated, created_at
      FROM orders
      ORDER BY created_at DESC, id DESC
      LIMIT 8
    `).all();
    const lowStock = db.prepare(`
      SELECT pv.id AS variant_id, p.name AS product_name, pv.name AS variant_name,
             i.stock_qty, i.min_stock_alert
      FROM inventory i
      JOIN product_variants pv ON pv.id = i.variant_id
      JOIN products p ON p.id = pv.product_id
      WHERE pv.is_active = 1 AND i.stock_qty <= i.min_stock_alert
      ORDER BY i.stock_qty ASC
    `).all();
    const pendingReviews = db.prepare('SELECT COUNT(*) AS cnt FROM reviews WHERE is_approved = 0').get().cnt;
    const featuredReviews = db.prepare('SELECT COUNT(*) AS cnt FROM reviews WHERE is_approved = 1 AND is_featured = 1').get().cnt;
    const customerCount = db.prepare('SELECT COUNT(*) AS cnt FROM customers').get().cnt;
    const activeProducts = db.prepare('SELECT COUNT(*) AS cnt FROM products WHERE is_active = 1').get().cnt;
    const notifications = db.prepare(`
      SELECT * FROM notifications
      WHERE recipient_role = 'admin'
      ORDER BY created_at DESC, id DESC
      LIMIT 10
    `).all();

    return res.json({
      summary: bi.summary,
      trend: bi.trend,
      payment_breakdown: bi.payment_breakdown,
      recent_orders: recentOrders,
      low_stock: lowStock,
      counts: {
        pending_reviews: Number(pendingReviews),
        featured_reviews: Number(featuredReviews),
        customers: Number(customerCount),
        active_products: Number(activeProducts),
      },
      notifications,
    });
  });

  // =========================================================================
  // 2. ORDERS & PAYMENTS (Admin & Staff)
  // =========================================================================
  router.get('/orders', (req, res) => {
    const status = sanitizeText(req.query.status || '', 50);
    const paymentStatus = sanitizeText(req.query.payment_status || '', 50);
    const search = sanitizeText(req.query.q || '', 100);

    const clauses = [];
    const params = [];
    if (status) {
      clauses.push('order_status = ?');
      params.push(status);
    }
    if (paymentStatus) {
      clauses.push('payment_status = ?');
      params.push(paymentStatus);
    }
    if (search) {
      clauses.push('(order_code LIKE ? OR customer_name LIKE ? OR customer_whatsapp LIKE ?)');
      const like = `%${search}%`;
      params.push(like, like, like);
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db.prepare(`
      SELECT * FROM orders
      ${whereSql}
      ORDER BY created_at DESC, id DESC
    `).all(...params);

    return res.json({ orders: rows });
  });

  router.get('/orders/:id', (req, res) => {
    const order = getOrderDetail(db, req.params.id);
    if (!order) return res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
    return res.json({ order });
  });

  router.post('/orders/:id/verify-payment', (req, res) => {
    const orderId = Number(req.params.id);
    const action = req.body?.action;
    const rejectionReason = sanitizeText(req.body?.rejection_reason || '', 250);

    if (!['approve', 'reject'].includes(action)) {
      return res.status(400).json({ error: 'Aksi verifikasi harus approve atau reject.' });
    }

    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!order) return res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
    if (order.order_status === 'Dibatalkan') {
      return res.status(400).json({ error: 'Pesanan yang sudah dibatalkan tidak dapat diverifikasi pembayarannya.' });
    }

    withTransaction(db, () => {
      if (action === 'approve') {
        db.prepare(`
          UPDATE payments
          SET status = 'Berhasil', verified_by = ?, verified_at = datetime('now', 'localtime'),
              rejection_reason = NULL, updated_at = datetime('now', 'localtime')
          WHERE order_id = ?
        `).run(req.user.id, orderId);

        const nextOrderStatus = ['Selesai', 'Siap Diambil', 'Dibatalkan'].includes(order.order_status)
          ? order.order_status
          : 'Diproses';

        db.prepare(`
          UPDATE orders
          SET payment_status = 'Berhasil', order_status = ?, updated_at = datetime('now', 'localtime')
          WHERE id = ?
        `).run(nextOrderStatus, orderId);

        db.prepare(`
          INSERT INTO notifications (recipient_role, customer_id, order_id, title, message, type)
          VALUES ('customer', ?, ?, ?, ?, 'payment')
        `).run(
          order.customer_id,
          orderId,
          order.payment_method === 'cod'
            ? `Pembayaran COD ${order.order_code} Dikonfirmasi`
            : `Pembayaran ${order.order_code} Disetujui`,
          order.payment_method === 'cod'
            ? 'Pembayaran tunai Cash on Delivery (COD) Anda telah dikonfirmasi.'
            : 'Pembayaran Anda telah diverifikasi dan pesanan sedang diproses.'
        );
      } else {
        db.prepare(`
          UPDATE payments
          SET status = 'Ditolak', verified_by = ?, verified_at = datetime('now', 'localtime'),
              rejection_reason = ?, updated_at = datetime('now', 'localtime')
          WHERE order_id = ?
        `).run(req.user.id, rejectionReason || 'Bukti pembayaran tidak sesuai.', orderId);

        db.prepare(`
          UPDATE orders
          SET payment_status = 'Ditolak', updated_at = datetime('now', 'localtime')
          WHERE id = ?
        `).run(orderId);

        db.prepare(`
          INSERT INTO notifications (recipient_role, customer_id, order_id, title, message, type)
          VALUES ('customer', ?, ?, ?, ?, 'payment')
        `).run(
          order.customer_id,
          orderId,
          `Pembayaran ${order.order_code} Ditolak`,
          rejectionReason || 'Mohon unggah ulang bukti pembayaran yang valid.'
        );
      }
    });

    return res.json({ order: getOrderDetail(db, orderId) });
  });

  router.patch('/orders/:id/status', (req, res) => {
    const orderId = Number(req.params.id);
    const nextStatus = sanitizeText(req.body?.order_status || '', 50);
    const allowed = ['Pesanan Baru', 'Menunggu Pembayaran', 'Diproses', 'Siap Diambil', 'Selesai', 'Dibatalkan'];
    if (!allowed.includes(nextStatus)) {
      return res.status(400).json({ error: 'Status pesanan tidak valid.' });
    }

    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!order) return res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
    if (order.order_status === 'Dibatalkan' && nextStatus !== 'Dibatalkan') {
      return res.status(400).json({ error: 'Pesanan yang sudah dibatalkan tidak dapat diaktifkan kembali.' });
    }

    withTransaction(db, () => {
      if (nextStatus === 'Dibatalkan') {
        restoreOrderStockIfNeeded(db, orderId, req.user.id, 'Pembatalan pesanan oleh admin');
      }
      if (order.payment_method === 'cod' && nextStatus === 'Selesai' && order.payment_status === 'Belum Dibayar') {
        db.prepare(`
          UPDATE payments
          SET status = 'Berhasil', verified_by = ?, verified_at = datetime('now', 'localtime'),
              updated_at = datetime('now', 'localtime')
          WHERE order_id = ?
        `).run(req.user.id, orderId);
        db.prepare(`
          UPDATE orders SET order_status = ?, payment_status = 'Berhasil', updated_at = datetime('now', 'localtime')
          WHERE id = ?
        `).run(nextStatus, orderId);
      } else {
        db.prepare(`
          UPDATE orders SET order_status = ?, updated_at = datetime('now', 'localtime')
          WHERE id = ?
        `).run(nextStatus, orderId);
      }

      db.prepare(`
        INSERT INTO notifications (recipient_role, customer_id, order_id, title, message, type)
        VALUES ('customer', ?, ?, ?, ?, 'order')
      `).run(
        order.customer_id,
        orderId,
        `Status Pesanan ${order.order_code}: ${nextStatus}`,
        `Pesanan Anda kini berstatus ${nextStatus}.`
      );
    });

    return res.json({ order: getOrderDetail(db, orderId) });
  });

  // =========================================================================
  // 3. INVENTORY (Admin & Staff)
  // =========================================================================
  router.get('/inventory', (req, res) => {
    const items = db.prepare(`
      SELECT pv.id AS variant_id, pv.product_id, p.name AS product_name,
             pv.name AS variant_name, pv.sku, pv.is_active,
             COALESCE(i.stock_qty, 0) AS stock_qty,
             COALESCE(i.min_stock_alert, 10) AS min_stock_alert,
             i.updated_at
      FROM product_variants pv
      JOIN products p ON p.id = pv.product_id
      LEFT JOIN inventory i ON i.variant_id = pv.id
      ORDER BY p.id ASC, pv.id ASC
    `).all();

    const logs = db.prepare(`
      SELECT il.*, pv.name AS variant_name, p.name AS product_name, u.name AS actor_name
      FROM inventory_logs il
      JOIN product_variants pv ON pv.id = il.variant_id
      JOIN products p ON p.id = pv.product_id
      LEFT JOIN users u ON u.id = il.created_by
      ORDER BY il.created_at DESC, il.id DESC
      LIMIT 40
    `).all();

    return res.json({ items, logs });
  });

  router.post('/inventory/:variantId/adjust', (req, res) => {
    const variantId = Number(req.params.variantId);
    const changeType = ['restock', 'adjustment', 'manual_out'].includes(req.body?.change_type)
      ? req.body.change_type
      : 'restock';
    const rawQty = Math.floor(Number(req.body?.qty_change || 0));
    const minAlert = req.body?.min_stock_alert !== undefined ? Math.max(0, Math.floor(Number(req.body.min_stock_alert))) : null;
    const note = sanitizeText(req.body?.note || 'Penyesuaian stok manual', 250);

    const inv = db.prepare('SELECT * FROM inventory WHERE variant_id = ?').get(variantId);
    if (!inv) return res.status(404).json({ error: 'Data stok varian tidak ditemukan.' });

    const before = Number(inv.stock_qty);
    let delta = rawQty;
    if (changeType === 'restock') delta = Math.abs(rawQty);
    if (changeType === 'manual_out') delta = -Math.abs(rawQty);
    const after = before + delta;

    if (after < 0) {
      return res.status(400).json({ error: 'Stok akhir tidak boleh kurang dari 0.' });
    }

    withTransaction(db, () => {
      if (minAlert !== null) {
        db.prepare(`
          UPDATE inventory SET stock_qty = ?, min_stock_alert = ?, updated_at = datetime('now', 'localtime')
          WHERE variant_id = ?
        `).run(after, minAlert, variantId);
      } else {
        db.prepare(`
          UPDATE inventory SET stock_qty = ?, updated_at = datetime('now', 'localtime')
          WHERE variant_id = ?
        `).run(after, variantId);
      }

      if (delta !== 0) {
        db.prepare(`
          INSERT INTO inventory_logs (variant_id, order_id, change_type, qty_change, stock_before, stock_after, note, created_by)
          VALUES (?, NULL, ?, ?, ?, ?, ?, ?)
        `).run(variantId, changeType, delta, before, after, note, req.user.id);
      }
    });

    return res.json({ ok: true, variant_id: variantId, stock_before: before, stock_after: after });
  });

  // =========================================================================
  // 4. CUSTOMERS CRM (Admin & Staff)
  // =========================================================================
  router.get('/customers', (req, res) => {
    const customers = db.prepare(`
      SELECT c.*, u.email AS user_email
      FROM customers c
      LEFT JOIN users u ON u.id = c.user_id
      ORDER BY c.total_spent DESC, c.id DESC
    `).all();
    return res.json({ customers });
  });

  router.patch('/customers/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Pelanggan tidak ditemukan.' });

    const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 120) : existing.name;
    const address = req.body?.address !== undefined ? sanitizeText(req.body.address, 300) : existing.address;
    const notes = req.body?.notes !== undefined ? sanitizeText(req.body.notes, 400) : existing.notes;

    db.prepare(`
      UPDATE customers SET name = ?, address = ?, notes = ?, updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(name || existing.name, address, notes, id);

    return res.json({ customer: db.prepare('SELECT * FROM customers WHERE id = ?').get(id) });
  });

  // =========================================================================
  // 5. REVIEWS — FULL CRUD (Admin & Staff)
  // =========================================================================
  router.get('/reviews', (req, res) => {
    const reviews = getAllReviews(db);
    const products = db.prepare('SELECT id, name, is_bundle, is_active FROM products ORDER BY is_bundle ASC, id ASC').all();
    return res.json({ reviews, products });
  });

  router.post('/reviews', (req, res) => {
    const customerName = sanitizeText(req.body?.customer_name || '', 120);
    const productId = Number(req.body?.product_id || 0);
    const rating = Math.floor(Number(req.body?.rating || 0));
    const comment = sanitizeText(req.body?.comment || '', 800);
    const isApproved = req.body?.is_approved === false || req.body?.is_approved === 0 ? 0 : 1;
    const isFeatured = req.body?.is_featured === false || req.body?.is_featured === 0 ? 0 : 1;

    if (!customerName) return res.status(400).json({ error: 'Nama pelanggan wajib diisi.' });
    if (!productId) return res.status(400).json({ error: 'Produk yang diulas wajib dipilih.' });
    if (rating < 1 || rating > 5) return res.status(400).json({ error: 'Rating harus antara 1 sampai 5.' });
    if (!comment || comment.length < 3) return res.status(400).json({ error: 'Isi ulasan wajib diisi.' });

    const prod = db.prepare('SELECT id FROM products WHERE id = ?').get(productId);
    if (!prod) return res.status(404).json({ error: 'Produk tidak ditemukan.' });

    const finalApproved = isFeatured ? 1 : isApproved;
    const ins = db.prepare(`
      INSERT INTO reviews (
        order_id, product_id, customer_id, customer_name, rating, comment,
        is_approved, is_featured, moderated_by, moderated_at
      ) VALUES (NULL, ?, NULL, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
    `).run(productId, customerName, rating, comment, finalApproved, isFeatured, req.user.id);

    const createdId = Number(ins.lastInsertRowid);
    const reviews = getAllReviews(db);
    const review = reviews.find((r) => r.id === createdId);
    return res.status(201).json({ review, reviews });
  });

  router.patch('/reviews/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM reviews WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Ulasan tidak ditemukan.' });

    const customerName = req.body?.customer_name !== undefined
      ? sanitizeText(req.body.customer_name, 120)
      : existing.customer_name;
    const productId = req.body?.product_id !== undefined ? Number(req.body.product_id) : existing.product_id;
    const rating = req.body?.rating !== undefined ? Math.floor(Number(req.body.rating)) : existing.rating;
    const comment = req.body?.comment !== undefined ? sanitizeText(req.body.comment, 800) : existing.comment;
    let isApproved = req.body?.is_approved !== undefined ? (req.body.is_approved ? 1 : 0) : existing.is_approved;
    let isFeatured = req.body?.is_featured !== undefined ? (req.body.is_featured ? 1 : 0) : existing.is_featured;

    if (!customerName) return res.status(400).json({ error: 'Nama pelanggan wajib diisi.' });
    if (rating < 1 || rating > 5) return res.status(400).json({ error: 'Rating harus antara 1 sampai 5.' });
    if (!comment || comment.length < 3) return res.status(400).json({ error: 'Isi ulasan wajib diisi.' });

    const prod = db.prepare('SELECT id FROM products WHERE id = ?').get(productId);
    if (!prod) return res.status(404).json({ error: 'Produk tidak ditemukan.' });

    // If featured on homepage, ensure approved; if unapproved, cannot be featured
    if (req.body?.is_featured === true || req.body?.is_featured === 1) {
      isApproved = 1;
    }
    if (isApproved === 0) {
      isFeatured = 0;
    }

    db.prepare(`
      UPDATE reviews
      SET customer_name = ?, product_id = ?, rating = ?, comment = ?,
          is_approved = ?, is_featured = ?, moderated_by = ?, moderated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(customerName, productId, rating, comment, isApproved, isFeatured, req.user.id, id);

    const reviews = getAllReviews(db);
    const review = reviews.find((r) => r.id === id);
    return res.json({ review, reviews });
  });

  router.patch('/reviews/:id/moderate', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM reviews WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Ulasan tidak ditemukan.' });

    let isApproved = req.body?.is_approved !== undefined ? (req.body.is_approved ? 1 : 0) : existing.is_approved;
    let isFeatured = req.body?.is_featured !== undefined ? (req.body.is_featured ? 1 : 0) : existing.is_featured;
    if (isApproved === 0) isFeatured = 0;

    db.prepare(`
      UPDATE reviews
      SET is_approved = ?, is_featured = ?, moderated_by = ?, moderated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(isApproved, isFeatured, req.user.id, id);

    const reviews = getAllReviews(db);
    const review = reviews.find((r) => r.id === id);
    return res.json({ review, reviews });
  });

  router.delete('/reviews/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT id FROM reviews WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Ulasan tidak ditemukan.' });

    db.prepare('DELETE FROM reviews WHERE id = ?').run(id);
    return res.json({ ok: true, deleted_id: id, reviews: getAllReviews(db) });
  });

  // =========================================================================
  // 6. PRODUCT ADVANTAGES ("Keunggulan Produk Kami") — FULL CRUD (Admin & Staff)
  // =========================================================================
  router.get('/advantages', (req, res) => {
    return res.json(getAdvantages(db, { includeInactive: true }));
  });

  router.post('/advantages', (req, res) => {
    const badge = sanitizeText(req.body?.badge || '', 60);
    const title = sanitizeText(req.body?.title || '', 120);
    const description = sanitizeText(req.body?.description || '', 500);
    const isActive = req.body?.is_active === false || req.body?.is_active === 0 ? 0 : 1;

    if (!title) return res.status(400).json({ error: 'Judul keunggulan wajib diisi.' });
    if (!description) return res.status(400).json({ error: 'Deskripsi keunggulan wajib diisi.' });

    const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS mx FROM product_advantages').get();
    const sortOrder = req.body?.sort_order !== undefined && req.body?.sort_order !== ''
      ? Math.max(0, Math.floor(Number(req.body.sort_order)))
      : Number(maxRow.mx) + 1;

    const ins = db.prepare(`
      INSERT INTO product_advantages (badge, title, description, sort_order, is_active)
      VALUES (?, ?, ?, ?, ?)
    `).run(badge || 'Keunggulan', title, description, sortOrder, isActive);

    const createdId = Number(ins.lastInsertRowid);
    const data = getAdvantages(db, { includeInactive: true });
    const advantage = data.advantages.find((a) => a.id === createdId);
    return res.status(201).json({ advantage, ...data });
  });

  router.patch('/advantages/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM product_advantages WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Data keunggulan tidak ditemukan.' });

    const badge = req.body?.badge !== undefined ? sanitizeText(req.body.badge, 60) : existing.badge;
    const title = req.body?.title !== undefined ? sanitizeText(req.body.title, 120) : existing.title;
    const description = req.body?.description !== undefined ? sanitizeText(req.body.description, 500) : existing.description;
    const sortOrder = req.body?.sort_order !== undefined && req.body?.sort_order !== ''
      ? Math.max(0, Math.floor(Number(req.body.sort_order)))
      : existing.sort_order;
    const isActive = req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active;

    if (!title) return res.status(400).json({ error: 'Judul keunggulan wajib diisi.' });
    if (!description) return res.status(400).json({ error: 'Deskripsi keunggulan wajib diisi.' });

    db.prepare(`
      UPDATE product_advantages
      SET badge = ?, title = ?, description = ?, sort_order = ?, is_active = ?,
          updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(badge, title, description, sortOrder, isActive, id);

    const data = getAdvantages(db, { includeInactive: true });
    const advantage = data.advantages.find((a) => a.id === id);
    return res.json({ advantage, ...data });
  });

  router.delete('/advantages/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT id FROM product_advantages WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Data keunggulan tidak ditemukan.' });

    db.prepare('DELETE FROM product_advantages WHERE id = ?').run(id);
    return res.json({ ok: true, deleted_id: id, ...getAdvantages(db, { includeInactive: true }) });
  });

  router.put('/advantages-meta', (req, res) => {
    const kicker = sanitizeText(req.body?.kicker ?? '03 — Standar Kualitas', 80);
    const title = sanitizeText(req.body?.title ?? 'Keunggulan Produk Kami', 140);
    const subtitle = sanitizeText(req.body?.subtitle ?? '', 400);

    if (!title) return res.status(400).json({ error: 'Judul seksi keunggulan wajib diisi.' });

    upsertSetting(db, 'advantages_kicker', kicker);
    upsertSetting(db, 'advantages_title', title);
    upsertSetting(db, 'advantages_subtitle', subtitle);

    return res.json(getAdvantages(db, { includeInactive: true }));
  });

  // =========================================================================
  // 7. HERO IMAGES (Admin & Staff)
  // =========================================================================
  router.get('/hero-images', (req, res) => {
    const settings = getSettingsMap(db);
    return res.json({ cards: getHeroCards(settings) });
  });

  router.post('/hero-images/:slot', upload.single('image'), (req, res) => {
    const slot = Number(req.params.slot);
    if (slot !== 1 && slot !== 2) {
      return res.status(400).json({ error: 'Slot hero harus 1 atau 2.' });
    }
    if (!req.file) return res.status(400).json({ error: 'File gambar hero wajib diunggah.' });

    const check = validateImageBuffer(req.file.buffer, req.file.originalname, req.file.mimetype);
    if (!check.valid) return res.status(400).json({ error: check.error });

    const dir = path.join(getUploadsRoot(), 'hero');
    fs.mkdirSync(dir, { recursive: true });
    const filename = `hero-${slot}-${crypto.randomBytes(5).toString('hex')}${check.ext}`;
    fs.writeFileSync(path.join(dir, filename), req.file.buffer);
    const relUrl = `/uploads/hero/${filename}`;

    const key = slot === 1 ? 'hero_card1_image' : 'hero_card2_image';
    const settingsBefore = getSettingsMap(db);
    safeUnlinkUpload(settingsBefore[key], '/uploads/hero/');
    upsertSetting(db, key, relUrl);

    const settingsAfter = getSettingsMap(db);
    return res.json({ image_url: relUrl, cards: getHeroCards(settingsAfter) });
  });

  router.patch('/hero-images/:slot', (req, res) => {
    const slot = Number(req.params.slot);
    if (slot !== 1 && slot !== 2) {
      return res.status(400).json({ error: 'Slot hero harus 1 atau 2.' });
    }
    if (req.body?.title !== undefined) {
      upsertSetting(db, slot === 1 ? 'hero_card1_title' : 'hero_card2_title', sanitizeText(req.body.title, 80));
    }
    if (req.body?.badge !== undefined) {
      upsertSetting(db, slot === 1 ? 'hero_card1_badge' : 'hero_card2_badge', sanitizeText(req.body.badge, 50));
    }
    return res.json({ cards: getHeroCards(getSettingsMap(db)) });
  });

  router.delete('/hero-images/:slot', (req, res) => {
    const slot = Number(req.params.slot);
    if (slot !== 1 && slot !== 2) {
      return res.status(400).json({ error: 'Slot hero harus 1 atau 2.' });
    }
    const key = slot === 1 ? 'hero_card1_image' : 'hero_card2_image';
    const defaultImg = slot === 1 ? '/images/ketela-original.jpg' : '/images/ketela-pedas.jpg';
    const settingsBefore = getSettingsMap(db);
    safeUnlinkUpload(settingsBefore[key], '/uploads/hero/');
    upsertSetting(db, key, defaultImg);

    return res.json({ ok: true, cards: getHeroCards(getSettingsMap(db)) });
  });

  // =========================================================================
  // 8. BRANDING (Admin & Staff)
  // =========================================================================
  router.get('/branding', (req, res) => {
    return res.json({ branding: buildBrandingInfo(getSettingsMap(db)) });
  });

  router.put('/branding', (req, res) => {
    const brandName = sanitizeText(req.body?.brand_name || '', 80);
    const brandSubtitle = sanitizeText(req.body?.brand_subtitle ?? '', 120);
    if (!brandName) {
      return res.status(400).json({ error: 'Nama brand tidak boleh kosong.' });
    }
    upsertSetting(db, 'brand_name', brandName);
    if (req.body?.brand_subtitle !== undefined) {
      upsertSetting(db, 'brand_subtitle', brandSubtitle);
    }
    return res.json({ branding: buildBrandingInfo(getSettingsMap(db)) });
  });

  router.post('/branding/logo', upload.single('logo'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'File logo wajib diunggah.' });
    const check = validateImageBuffer(req.file.buffer, req.file.originalname, req.file.mimetype);
    if (!check.valid) return res.status(400).json({ error: check.error });

    const dir = path.join(getUploadsRoot(), 'brand');
    fs.mkdirSync(dir, { recursive: true });
    const filename = `logo-${crypto.randomBytes(6).toString('hex')}${check.ext}`;
    fs.writeFileSync(path.join(dir, filename), req.file.buffer);
    const relUrl = `/uploads/brand/${filename}`;

    const before = getSettingsMap(db);
    safeUnlinkUpload(before.brand_logo, '/uploads/brand/');
    upsertSetting(db, 'brand_logo', relUrl);

    return res.json({ logo_url: relUrl, branding: buildBrandingInfo(getSettingsMap(db)) });
  });

  router.delete('/branding/logo', (req, res) => {
    const before = getSettingsMap(db);
    safeUnlinkUpload(before.brand_logo, '/uploads/brand/');
    upsertSetting(db, 'brand_logo', '');
    return res.json({ ok: true, branding: buildBrandingInfo(getSettingsMap(db)) });
  });

  // =========================================================================
  // 9. CONTACT INFO (Admin & Staff)
  // =========================================================================
  router.get('/contact-info', (req, res) => {
    return res.json({ contact: buildContactInfo(getSettingsMap(db)) });
  });

  router.put('/contact-info', (req, res) => {
    const body = req.body || {};

    if (body.whatsapp_number !== undefined) {
      const rawWa = String(body.whatsapp_number || '').trim();
      if (rawWa) {
        const normalized = normalizeWhatsapp(rawWa);
        if (normalized.length < 9 || normalized.length > 16) {
          return res.status(400).json({ error: 'Nomor WhatsApp tidak valid (minimal 9 digit).' });
        }
        upsertSetting(db, 'whatsapp_number', normalized);
      } else {
        upsertSetting(db, 'whatsapp_number', '');
      }
    }

    if (body.email_contact !== undefined) {
      const email = sanitizeText(body.email_contact, 160);
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: 'Format alamat email tidak valid.' });
      }
      upsertSetting(db, 'email_contact', email);
    }

    if (body.whatsapp_message !== undefined) {
      upsertSetting(db, 'whatsapp_message', sanitizeText(body.whatsapp_message, 300));
    }
    if (body.contact_intro !== undefined) {
      upsertSetting(db, 'contact_intro', sanitizeText(body.contact_intro, 400));
    }
    if (body.pickup_address !== undefined) {
      upsertSetting(db, 'pickup_address', sanitizeText(body.pickup_address, 300));
    }
    if (body.operating_hours !== undefined) {
      upsertSetting(db, 'operating_hours', sanitizeText(body.operating_hours, 120));
    }

    if (body.instagram_handle !== undefined || body.instagram_url !== undefined) {
      const rawHandle = sanitizeText(body.instagram_handle ?? '', 80);
      const handle = rawHandle ? (rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`) : '';
      let igUrl = sanitizeText(body.instagram_url ?? '', 240);
      if (!igUrl && handle) {
        igUrl = `https://instagram.com/${handle.replace(/^@+/, '')}`;
      }
      if (body.instagram_handle !== undefined) upsertSetting(db, 'instagram_handle', handle);
      if (body.instagram_url !== undefined || handle) upsertSetting(db, 'instagram_url', igUrl);
    }

    return res.json({ contact: buildContactInfo(getSettingsMap(db)) });
  });

  router.delete('/contact-info/:field', (req, res) => {
    const field = req.params.field;
    const allowedSingles = new Set([
      'email_contact',
      'whatsapp_number',
      'whatsapp_message',
      'pickup_address',
      'operating_hours',
      'contact_intro',
    ]);

    if (field === 'instagram') {
      upsertSetting(db, 'instagram_handle', '');
      upsertSetting(db, 'instagram_url', '');
    } else if (field === 'all') {
      for (const k of [
        'contact_intro',
        'pickup_address',
        'operating_hours',
        'whatsapp_number',
        'whatsapp_message',
        'instagram_handle',
        'instagram_url',
        'email_contact',
      ]) {
        upsertSetting(db, k, '');
      }
    } else if (allowedSingles.has(field)) {
      upsertSetting(db, field, '');
    } else {
      return res.status(400).json({ error: 'Field kontak tidak dikenali.' });
    }

    return res.json({ ok: true, contact: buildContactInfo(getSettingsMap(db)) });
  });

  // =========================================================================
  // 10. PRODUCTS & BUNDLING — FULL CRUD (Admin Only)
  // =========================================================================
  router.get('/products', requireRole('admin'), (req, res) => {
    return res.json({ products: getCatalog(db, { includeInactive: true }) });
  });

  router.post('/products', requireRole('admin'), (req, res) => {
    const name = sanitizeText(req.body?.name || '', 140);
    const description = sanitizeText(req.body?.description || '', 1000);
    const basePrice = Math.floor(Number(req.body?.base_price ?? -1));
    const isBundle = req.body?.is_bundle ? 1 : 0;
    const isFeatured = req.body?.is_featured === false || req.body?.is_featured === 0 ? 0 : 1;
    const isActive = req.body?.is_active === false || req.body?.is_active === 0 ? 0 : 1;

    if (!name) return res.status(400).json({ error: 'Nama produk wajib diisi.' });
    if (!description) return res.status(400).json({ error: 'Deskripsi produk wajib diisi.' });
    if (!Number.isFinite(basePrice) || basePrice < 0) {
      return res.status(400).json({ error: 'Harga produk tidak valid.' });
    }

    let slug = slugify(name);
    if (db.prepare('SELECT id FROM products WHERE slug = ?').get(slug)) {
      slug = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
    }

    let newProductId;
    withTransaction(db, () => {
      const prodRes = db.prepare(`
        INSERT INTO products (slug, name, description, base_price, is_bundle, is_active, is_featured)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(slug, name, description, basePrice, isBundle, isActive, isFeatured);
      newProductId = Number(prodRes.lastInsertRowid);

      if (isBundle) {
        const itemCount = Math.max(1, Math.floor(Number(req.body?.item_count || 3)));
        let allowedProdId = Number(req.body?.allowed_product_id || 0);
        if (!allowedProdId) {
          const firstSingle = db.prepare('SELECT id FROM products WHERE is_bundle = 0 ORDER BY id ASC LIMIT 1').get();
          allowedProdId = firstSingle ? firstSingle.id : newProductId;
        }
        db.prepare(`
          INSERT INTO bundles (product_id, name, item_count, bundle_price, description, allowed_product_id, is_active)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(newProductId, name, itemCount, basePrice, description, allowedProdId, isActive);

        db.prepare(`
          INSERT INTO product_images (product_id, image_url, alt_text, is_primary, sort_order)
          VALUES (?, '/images/paket-hemat.jpg', ?, 1, 1)
        `).run(newProductId, name);
      } else {
        const variantName = sanitizeText(req.body?.variant_name || 'Original', 80) || 'Original';
        const initialStock = Math.max(0, Math.floor(Number(req.body?.initial_stock || 0)));
        const sku = `KK-${newProductId}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

        const varRes = db.prepare(`
          INSERT INTO product_variants (product_id, name, sku, price_override, extra_price, is_active)
          VALUES (?, ?, ?, NULL, 0, 1)
        `).run(newProductId, variantName, sku);
        const variantId = Number(varRes.lastInsertRowid);

        db.prepare(`
          INSERT INTO inventory (variant_id, stock_qty, min_stock_alert)
          VALUES (?, ?, 10)
        `).run(variantId, initialStock);

        if (initialStock > 0) {
          db.prepare(`
            INSERT INTO inventory_logs (variant_id, order_id, change_type, qty_change, stock_before, stock_after, note, created_by)
            VALUES (?, NULL, 'restock', ?, 0, ?, ?, ?)
          `).run(variantId, initialStock, initialStock, `Stok awal produk ${name}`, req.user.id);
        }

        db.prepare(`
          INSERT INTO product_images (product_id, image_url, alt_text, is_primary, sort_order)
          VALUES (?, '/images/ketela-original.jpg', ?, 1, 1)
        `).run(newProductId, name);
      }
    });

    const products = getCatalog(db, { includeInactive: true });
    const product = products.find((p) => p.id === newProductId);
    return res.status(201).json({ id: newProductId, product, products });
  });

  router.patch('/products/:id', requireRole('admin'), (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Produk tidak ditemukan.' });

    const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 140) : existing.name;
    const description = req.body?.description !== undefined ? sanitizeText(req.body.description, 1000) : existing.description;
    const basePrice = req.body?.base_price !== undefined ? Math.floor(Number(req.body.base_price)) : existing.base_price;
    const isActive = req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active;
    const isFeatured = req.body?.is_featured !== undefined ? (req.body.is_featured ? 1 : 0) : existing.is_featured;

    if (!name) return res.status(400).json({ error: 'Nama produk tidak boleh kosong.' });
    if (!Number.isFinite(basePrice) || basePrice < 0) {
      return res.status(400).json({ error: 'Harga produk tidak valid.' });
    }

    withTransaction(db, () => {
      db.prepare(`
        UPDATE products
        SET name = ?, description = ?, base_price = ?, is_active = ?, is_featured = ?,
            updated_at = datetime('now', 'localtime')
        WHERE id = ?
      `).run(name, description, basePrice, isActive, isFeatured, id);

      if (existing.is_bundle) {
        const b = db.prepare('SELECT * FROM bundles WHERE product_id = ?').get(id);
        if (b) {
          const itemCount = req.body?.item_count !== undefined
            ? Math.max(1, Math.floor(Number(req.body.item_count)))
            : b.item_count;
          db.prepare(`
            UPDATE bundles
            SET name = ?, description = ?, bundle_price = ?, item_count = ?, is_active = ?,
                updated_at = datetime('now', 'localtime')
            WHERE product_id = ?
          `).run(name, description, basePrice, itemCount, isActive, id);
        }
      }
    });

    const products = getCatalog(db, { includeInactive: true });
    const product = products.find((p) => p.id === id);
    return res.json({ product, products });
  });

  router.delete('/products/:id', requireRole('admin'), (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Produk tidak ditemukan.' });

    const usedInOrders = db.prepare('SELECT COUNT(*) AS cnt FROM order_items WHERE product_id = ?').get(id).cnt;
    const usedInBundles = db.prepare('SELECT COUNT(*) AS cnt FROM bundles WHERE allowed_product_id = ?').get(id).cnt;

    if (usedInOrders > 0 || usedInBundles > 0) {
      db.prepare(`
        UPDATE products SET is_active = 0, updated_at = datetime('now', 'localtime')
        WHERE id = ?
      `).run(id);
      if (existing.is_bundle) {
        db.prepare(`UPDATE bundles SET is_active = 0, updated_at = datetime('now', 'localtime') WHERE product_id = ?`).run(id);
      }
      return res.json({
        ok: true,
        soft_disabled: true,
        message: 'Produk memiliki riwayat pesanan/bundling sehingga dinonaktifkan agar data transaksi tetap aman.',
        products: getCatalog(db, { includeInactive: true }),
      });
    }

    const imgs = db.prepare('SELECT image_url FROM product_images WHERE product_id = ?').all(id);
    db.prepare('DELETE FROM products WHERE id = ?').run(id);
    for (const img of imgs) {
      safeUnlinkUpload(img.image_url, '/uploads/products/');
    }

    return res.json({
      ok: true,
      soft_disabled: false,
      products: getCatalog(db, { includeInactive: true }),
    });
  });

  // Product Variant CRUD
  router.post('/products/:id/variants', requireRole('admin'), (req, res) => {
    const productId = Number(req.params.id);
    const prod = db.prepare('SELECT * FROM products WHERE id = ? AND is_bundle = 0').get(productId);
    if (!prod) return res.status(404).json({ error: 'Produk satuan tidak ditemukan.' });

    const name = sanitizeText(req.body?.name || '', 80);
    const extraPrice = Math.max(0, Math.floor(Number(req.body?.extra_price || 0)));
    const initialStock = Math.max(0, Math.floor(Number(req.body?.initial_stock || 0)));
    if (!name) return res.status(400).json({ error: 'Nama varian wajib diisi.' });

    const sku = sanitizeText(req.body?.sku || '', 40) || `KK-${productId}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const dupSku = db.prepare('SELECT id FROM product_variants WHERE LOWER(sku) = LOWER(?)').get(sku);
    if (dupSku) {
      return res.status(409).json({ error: 'Kode SKU varian sudah digunakan.' });
    }

    withTransaction(db, () => {
      const vr = db.prepare(`
        INSERT INTO product_variants (product_id, name, sku, price_override, extra_price, is_active)
        VALUES (?, ?, ?, NULL, ?, 1)
      `).run(productId, name, sku, extraPrice);
      const vid = Number(vr.lastInsertRowid);
      db.prepare('INSERT INTO inventory (variant_id, stock_qty, min_stock_alert) VALUES (?, ?, 10)').run(vid, initialStock);
      if (initialStock > 0) {
        db.prepare(`
          INSERT INTO inventory_logs (variant_id, order_id, change_type, qty_change, stock_before, stock_after, note, created_by)
          VALUES (?, NULL, 'restock', ?, 0, ?, ?, ?)
        `).run(vid, initialStock, initialStock, `Stok awal varian ${name}`, req.user.id);
      }
    });

    return res.status(201).json({ products: getCatalog(db, { includeInactive: true }) });
  });

  router.patch('/products/:id/variants/:variantId', requireRole('admin'), (req, res) => {
    const productId = Number(req.params.id);
    const variantId = Number(req.params.variantId);
    const v = db.prepare('SELECT * FROM product_variants WHERE id = ? AND product_id = ?').get(variantId, productId);
    if (!v) return res.status(404).json({ error: 'Varian tidak ditemukan.' });

    const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 80) : v.name;
    const extraPrice = req.body?.extra_price !== undefined ? Math.max(0, Math.floor(Number(req.body.extra_price))) : v.extra_price;
    const isActive = req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : v.is_active;

    if (!name) return res.status(400).json({ error: 'Nama varian tidak boleh kosong.' });

    db.prepare(`
      UPDATE product_variants
      SET name = ?, extra_price = ?, is_active = ?, updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(name, extraPrice, isActive, variantId);

    return res.json({ products: getCatalog(db, { includeInactive: true }) });
  });

  router.delete('/products/:id/variants/:variantId', requireRole('admin'), (req, res) => {
    const productId = Number(req.params.id);
    const variantId = Number(req.params.variantId);
    const v = db.prepare('SELECT * FROM product_variants WHERE id = ? AND product_id = ?').get(variantId, productId);
    if (!v) return res.status(404).json({ error: 'Varian tidak ditemukan.' });

    const used = db.prepare('SELECT COUNT(*) AS cnt FROM order_items WHERE variant_id = ?').get(variantId).cnt;
    if (used > 0) {
      db.prepare('UPDATE product_variants SET is_active = 0, updated_at = datetime(\'now\', \'localtime\') WHERE id = ?').run(variantId);
      return res.json({ ok: true, soft_disabled: true, products: getCatalog(db, { includeInactive: true }) });
    }
    db.prepare('DELETE FROM product_variants WHERE id = ?').run(variantId);
    return res.json({ ok: true, soft_disabled: false, products: getCatalog(db, { includeInactive: true }) });
  });

  // Product Image upload & delete
  router.post('/products/:id/image', requireRole('admin'), upload.single('image'), (req, res) => {
    const productId = Number(req.params.id);
    const prod = db.prepare('SELECT id, name FROM products WHERE id = ?').get(productId);
    if (!prod) return res.status(404).json({ error: 'Produk tidak ditemukan.' });
    if (!req.file) return res.status(400).json({ error: 'File gambar produk wajib diunggah.' });

    const check = validateImageBuffer(req.file.buffer, req.file.originalname, req.file.mimetype);
    if (!check.valid) return res.status(400).json({ error: check.error });

    const dir = path.join(getUploadsRoot(), 'products');
    fs.mkdirSync(dir, { recursive: true });
    const filename = `prod-${productId}-${crypto.randomBytes(5).toString('hex')}${check.ext}`;
    fs.writeFileSync(path.join(dir, filename), req.file.buffer);
    const relUrl = `/uploads/products/${filename}`;

    withTransaction(db, () => {
      db.prepare('UPDATE product_images SET is_primary = 0 WHERE product_id = ?').run(productId);
      db.prepare(`
        INSERT INTO product_images (product_id, image_url, alt_text, is_primary, sort_order)
        VALUES (?, ?, ?, 1, 0)
      `).run(productId, relUrl, prod.name);
    });

    const images = db.prepare(`
      SELECT id, product_id, image_url, alt_text, is_primary, sort_order
      FROM product_images WHERE product_id = ?
      ORDER BY is_primary DESC, sort_order ASC, id ASC
    `).all(productId);

    return res.json({ image_url: relUrl, images });
  });

  function deleteProductImageById(productId, imageId) {
    const img = db.prepare('SELECT * FROM product_images WHERE id = ? AND product_id = ?').get(imageId, productId);
    if (!img) return null;

    withTransaction(db, () => {
      db.prepare('DELETE FROM product_images WHERE id = ?').run(imageId);
      if (img.is_primary) {
        const nextImg = db.prepare(`
          SELECT id FROM product_images WHERE product_id = ?
          ORDER BY sort_order ASC, id ASC LIMIT 1
        `).get(productId);
        if (nextImg) {
          db.prepare('UPDATE product_images SET is_primary = 1 WHERE id = ?').run(nextImg.id);
        }
      }
    });

    safeUnlinkUpload(img.image_url, '/uploads/products/');

    const images = db.prepare(`
      SELECT id, product_id, image_url, alt_text, is_primary, sort_order
      FROM product_images WHERE product_id = ?
      ORDER BY is_primary DESC, sort_order ASC, id ASC
    `).all(productId);

    return { ok: true, deleted_id: imageId, images };
  }

  router.delete('/products/:id/images/:imageId', requireRole('admin'), (req, res) => {
    const result = deleteProductImageById(Number(req.params.id), Number(req.params.imageId));
    if (!result) return res.status(404).json({ error: 'Foto produk tidak ditemukan.' });
    return res.json(result);
  });

  router.delete('/products/:id/image', requireRole('admin'), (req, res) => {
    const productId = Number(req.params.id);
    const primary = db.prepare(`
      SELECT id FROM product_images WHERE product_id = ?
      ORDER BY is_primary DESC, sort_order ASC, id ASC LIMIT 1
    `).get(productId);
    if (!primary) return res.status(404).json({ error: 'Produk tidak memiliki foto untuk dihapus.' });
    const result = deleteProductImageById(productId, primary.id);
    return res.json(result);
  });

  // =========================================================================
  // 11. PROMOTIONS (Admin Only)
  // =========================================================================
  router.get('/promotions', requireRole('admin'), (req, res) => {
    const promotions = db.prepare('SELECT * FROM promotions ORDER BY id DESC').all();
    return res.json({ promotions });
  });

  router.post('/promotions', requireRole('admin'), (req, res) => {
    const code = sanitizeText(req.body?.code || '', 40).toUpperCase();
    const title = sanitizeText(req.body?.title || '', 120);
    const description = sanitizeText(req.body?.description || '', 400);
    const discountType = req.body?.discount_type === 'fixed' ? 'fixed' : 'percent';
    const discountValue = Math.floor(Number(req.body?.discount_value || 0));
    const minOrder = Math.max(0, Math.floor(Number(req.body?.min_order || 0)));
    const maxDiscount = req.body?.max_discount ? Math.floor(Number(req.body.max_discount)) : null;
    const startDate = sanitizeText(req.body?.start_date || new Date().toISOString().slice(0, 10), 20);
    const endDate = sanitizeText(req.body?.end_date || '2027-12-31', 20);
    const usageLimit = req.body?.usage_limit ? Math.floor(Number(req.body.usage_limit)) : null;
    const bannerText = sanitizeText(req.body?.banner_text || '', 250);

    if (!code || !title) return res.status(400).json({ error: 'Kode dan judul promo wajib diisi.' });
    if (discountValue <= 0) return res.status(400).json({ error: 'Nilai diskon harus lebih dari 0.' });

    const exists = db.prepare('SELECT id FROM promotions WHERE UPPER(code) = ?').get(code);
    if (exists) return res.status(409).json({ error: 'Kode promo sudah digunakan.' });

    db.prepare(`
      INSERT INTO promotions (
        code, title, description, discount_type, discount_value, min_order, max_discount,
        start_date, end_date, usage_limit, is_active, banner_text
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `).run(code, title, description, discountType, discountValue, minOrder, maxDiscount, startDate, endDate, usageLimit, bannerText);

    return res.status(201).json({ promotions: db.prepare('SELECT * FROM promotions ORDER BY id DESC').all() });
  });

  router.patch('/promotions/:id', requireRole('admin'), (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM promotions WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Promo tidak ditemukan.' });

    const title = req.body?.title !== undefined ? sanitizeText(req.body.title, 120) : existing.title;
    const description = req.body?.description !== undefined ? sanitizeText(req.body.description, 400) : existing.description;
    const discountType = req.body?.discount_type === 'fixed' ? 'fixed' : req.body?.discount_type === 'percent' ? 'percent' : existing.discount_type;
    const discountValue = req.body?.discount_value !== undefined ? Math.floor(Number(req.body.discount_value)) : existing.discount_value;
    const minOrder = req.body?.min_order !== undefined ? Math.max(0, Math.floor(Number(req.body.min_order))) : existing.min_order;
    const maxDiscount = req.body?.max_discount !== undefined ? (req.body.max_discount ? Math.floor(Number(req.body.max_discount)) : null) : existing.max_discount;
    const endDate = req.body?.end_date !== undefined ? sanitizeText(req.body.end_date, 20) : existing.end_date;
    const isActive = req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active;

    db.prepare(`
      UPDATE promotions
      SET title = ?, description = ?, discount_type = ?, discount_value = ?,
          min_order = ?, max_discount = ?, end_date = ?, is_active = ?,
          updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(title, description, discountType, discountValue, minOrder, maxDiscount, endDate, isActive, id);

    return res.json({ promotions: db.prepare('SELECT * FROM promotions ORDER BY id DESC').all() });
  });

  router.delete('/promotions/:id', requireRole('admin'), (req, res) => {
    const id = Number(req.params.id);
    db.prepare('DELETE FROM promotions WHERE id = ?').run(id);
    return res.json({ ok: true, promotions: db.prepare('SELECT * FROM promotions ORDER BY id DESC').all() });
  });

  // =========================================================================
  // 12. REPORTS BI & EXPENSES (Admin Only)
  // =========================================================================
  router.get('/reports/summary', requireRole('admin'), (req, res) => {
    const period = ['daily', 'weekly', 'monthly'].includes(req.query.period) ? req.query.period : 'daily';
    const includeSimulated = req.query.include_simulated !== '0' && req.query.include_simulated !== 'false';
    return res.json(getBiSummary(db, { period, includeSimulated }));
  });

  router.get('/reports/export.csv', requireRole('admin'), (req, res) => {
    const includeSimulated = req.query.include_simulated !== '0' && req.query.include_simulated !== 'false';
    const csvBuf = exportOrdersCsv(db, { includeSimulated });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="laporan-ketela-kita.csv"');
    return res.send(csvBuf);
  });

  router.get('/reports/export.xlsx', requireRole('admin'), (req, res) => {
    const includeSimulated = req.query.include_simulated !== '0' && req.query.include_simulated !== 'false';
    const xlsxBuf = exportOrdersXlsx(db, { includeSimulated });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="laporan-ketela-kita.xlsx"');
    return res.send(xlsxBuf);
  });

  router.get('/expenses', requireRole('admin'), (req, res) => {
    const expenses = db.prepare('SELECT * FROM expenses ORDER BY expense_date DESC, id DESC').all();
    return res.json({ expenses });
  });

  router.post('/expenses', requireRole('admin'), (req, res) => {
    const title = sanitizeText(req.body?.title || '', 160);
    const category = sanitizeText(req.body?.category || 'Operasional', 80);
    const amount = Math.floor(Number(req.body?.amount ?? -1));
    const expenseDate = sanitizeText(req.body?.expense_date || new Date().toISOString().slice(0, 10), 20);
    const notes = sanitizeText(req.body?.notes || '', 300);

    if (!title) return res.status(400).json({ error: 'Nama pengeluaran wajib diisi.' });
    if (!Number.isFinite(amount) || amount < 0) return res.status(400).json({ error: 'Nominal tidak valid.' });

    db.prepare(`
      INSERT INTO expenses (title, category, amount, expense_date, notes, created_by)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(title, category, amount, expenseDate, notes, req.user.id);

    return res.status(201).json({ expenses: db.prepare('SELECT * FROM expenses ORDER BY expense_date DESC, id DESC').all() });
  });

  router.delete('/expenses/:id', requireRole('admin'), (req, res) => {
    const id = Number(req.params.id);
    db.prepare('DELETE FROM expenses WHERE id = ?').run(id);
    return res.json({ ok: true, expenses: db.prepare('SELECT * FROM expenses ORDER BY expense_date DESC, id DESC').all() });
  });

  // =========================================================================
  // 13. SETTINGS (Admin Only)
  // =========================================================================
  router.get('/settings', requireRole('admin'), (req, res) => {
    const settings = getSettingsMap(db);
    return res.json({ settings, contact: buildContactInfo(settings) });
  });

  router.put('/settings', requireRole('admin'), (req, res) => {
    const body = req.body || {};
    const editableKeys = [
      'brand_name',
      'brand_subtitle',
      'slogan',
      'tagline_detail',
      'whatsapp_number',
      'whatsapp_message',
      'contact_intro',
      'instagram_handle',
      'instagram_url',
      'email_contact',
      'pickup_address',
      'operating_hours',
      'site_url',
      'cod_note',
      'promo_banner_active',
      'promo_banner_text',
      'advantages_kicker',
      'advantages_title',
      'advantages_subtitle',
    ];

    for (const key of editableKeys) {
      if (body[key] === undefined) continue;
      if (key === 'whatsapp_number') {
        const raw = String(body[key] || '').trim();
        upsertSetting(db, key, raw ? normalizeWhatsapp(raw) : '');
      } else {
        upsertSetting(db, key, sanitizeText(body[key], 500));
      }
    }

    const settings = getSettingsMap(db);
    scheduleSupabaseSync(db);
    return res.json({ settings, contact: buildContactInfo(settings) });
  });

  // =========================================================================
  // 14. CUSTOM PAYMENT METHODS (Codebase-persisted, Admin Only)
  // =========================================================================
  function saveQrisUpload(file) {
    const check = validateImageBuffer(file.buffer, file.originalname, file.mimetype);
    if (!check.valid) {
      throw Object.assign(new Error(check.error), { status: 400 });
    }
    const dir = path.join(getUploadsRoot(), 'qris');
    fs.mkdirSync(dir, { recursive: true });
    const filename = `qris-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${check.ext}`;
    fs.writeFileSync(path.join(dir, filename), file.buffer);
    return `/uploads/qris/${filename}`;
  }

  router.get('/payment-methods', requireRole('admin'), (req, res) => {
    const settings = getSettingsMap(db);
    return res.json({
      payment_methods: listCustomPaymentMethods({ includeInactive: true }),
      cod_note: settings.cod_note || 'Bayar tunai langsung saat pesanan tiba atau saat pengambilan di stand.',
    });
  });

  router.post('/payment-methods', requireRole('admin'), upload.single('qris_image'), (req, res) => {
    let uploadedUrl = '';
    try {
      const payload = { ...(req.body || {}) };
      if (req.file) {
        uploadedUrl = saveQrisUpload(req.file);
        payload.qris_image = uploadedUrl;
      }
      const method = createCustomPaymentMethod(payload);
      scheduleSupabaseSync(db);
      return res.status(201).json({
        method,
        payment_methods: listCustomPaymentMethods({ includeInactive: true }),
      });
    } catch (err) {
      if (uploadedUrl) safeUnlinkUpload(uploadedUrl, '/uploads/qris/');
      return res.status(err.status || 400).json({ error: err.message || 'Gagal menambah metode pembayaran.' });
    }
  });

  router.put('/payment-methods/:id', requireRole('admin'), upload.single('qris_image'), (req, res) => {
    let uploadedUrl = '';
    try {
      const payload = { ...(req.body || {}) };
      if (req.file) {
        uploadedUrl = saveQrisUpload(req.file);
        payload.qris_image = uploadedUrl;
      }
      const { updated, previous } = updateCustomPaymentMethod(req.params.id, payload);
      if (uploadedUrl && previous.qris_image && previous.qris_image !== uploadedUrl) {
        safeUnlinkUpload(previous.qris_image, '/uploads/qris/');
      }
      scheduleSupabaseSync(db);
      return res.json({
        method: updated,
        payment_methods: listCustomPaymentMethods({ includeInactive: true }),
      });
    } catch (err) {
      if (uploadedUrl) safeUnlinkUpload(uploadedUrl, '/uploads/qris/');
      return res.status(err.status || 400).json({ error: err.message || 'Gagal memperbarui metode pembayaran.' });
    }
  });

  router.delete('/payment-methods/:id', requireRole('admin'), (req, res) => {
    try {
      const removed = deleteCustomPaymentMethod(req.params.id);
      if (removed.qris_image) {
        safeUnlinkUpload(removed.qris_image, '/uploads/qris/');
      }
      scheduleSupabaseSync(db);
      return res.json({
        ok: true,
        payment_methods: listCustomPaymentMethods({ includeInactive: true }),
      });
    } catch (err) {
      return res.status(err.status || 404).json({ error: err.message || 'Metode pembayaran tidak ditemukan.' });
    }
  });

  // =========================================================================
  // 15. SUPABASE DATABASE INTEGRATION (Admin Only)
  // =========================================================================
  router.get('/supabase/status', requireRole('admin'), (req, res) => {
    return res.json({ supabase: getSupabaseStatus() });
  });

  router.put('/supabase/config', requireRole('admin'), (req, res) => {
    try {
      const body = req.body || {};
      const status = saveSupabaseConfig({
        url: body.url,
        service_role_key: body.service_role_key ? body.service_role_key : undefined,
        auto_sync: body.auto_sync,
      });
      return res.json({ supabase: status });
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message || 'Gagal menyimpan konfigurasi Supabase.' });
    }
  });

  router.post('/supabase/test', requireRole('admin'), async (req, res) => {
    const result = await testSupabaseConnection();
    return res.status(result.ok ? 200 : 400).json(result);
  });

  router.post('/supabase/sync', requireRole('admin'), async (req, res) => {
    try {
      const result = await syncAllToSupabase(db);
      return res.json({ ...result, supabase: getSupabaseStatus() });
    } catch (err) {
      return res.status(err.status || 502).json({ error: err.message || 'Gagal sinkronisasi ke Supabase.' });
    }
  });

  // =========================================================================
  // 16. ADMIN & STAFF CREDENTIALS MANAGEMENT (Admin Only)
  // =========================================================================
  function listTeamAccounts() {
    return db.prepare(`
      SELECT id, name, email, role, phone, is_active, created_at, updated_at
      FROM users
      WHERE role IN ('admin', 'staff')
      ORDER BY CASE WHEN role = 'admin' THEN 0 ELSE 1 END, id ASC
    `).all();
  }

  router.get('/team', requireRole('admin'), (req, res) => {
    return res.json({ accounts: listTeamAccounts() });
  });

  router.post('/team', requireRole('admin'), (req, res) => {
    const name = sanitizeText(req.body?.name, 120);
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const role = req.body?.role === 'admin' ? 'admin' : req.body?.role === 'staff' ? 'staff' : '';
    const phone = req.body?.phone ? normalizeWhatsapp(req.body.phone) : '';
    const password = String(req.body?.password || '');

    if (!name) return res.status(400).json({ error: 'Nama akun wajib diisi.' });
    if (!email || !email.includes('@') || !email.includes('.')) {
      return res.status(400).json({ error: 'Format email login tidak valid.' });
    }
    if (!role) return res.status(400).json({ error: 'Role harus admin atau staff.' });
    if (password.length < 8) {
      return res.status(400).json({ error: 'Password minimal 8 karakter.' });
    }

    const dup = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email);
    if (dup) {
      return res.status(409).json({ error: 'Email sudah digunakan oleh akun lain.' });
    }

    const resIns = db.prepare(`
      INSERT INTO users (name, email, password_hash, role, phone, is_active)
      VALUES (?, ?, ?, ?, ?, 1)
    `).run(name, email, hashPassword(password), role, phone || null);

    const created = db.prepare(
      'SELECT id, name, email, role, phone, is_active, created_at, updated_at FROM users WHERE id = ?'
    ).get(Number(resIns.lastInsertRowid));

    scheduleSupabaseSync(db);
    return res.status(201).json({ user: created, accounts: listTeamAccounts() });
  });

  router.put('/team/:id', requireRole('admin'), (req, res) => {
    const userId = Number(req.params.id);
    const target = db.prepare("SELECT * FROM users WHERE id = ? AND role IN ('admin', 'staff')").get(userId);
    if (!target) {
      return res.status(404).json({ error: 'Akun admin/staf tidak ditemukan.' });
    }

    const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 120) : target.name;
    const email = req.body?.email !== undefined ? sanitizeText(req.body.email, 160).toLowerCase() : target.email.toLowerCase();
    const role = req.body?.role !== undefined
      ? (req.body.role === 'admin' ? 'admin' : req.body.role === 'staff' ? 'staff' : '')
      : target.role;
    const phone = req.body?.phone !== undefined
      ? (String(req.body.phone || '').trim() ? normalizeWhatsapp(req.body.phone) : null)
      : target.phone;
    const isActive = req.body?.is_active !== undefined
      ? (req.body.is_active === true || req.body.is_active === 1 || req.body.is_active === '1' || req.body.is_active === 'true' ? 1 : 0)
      : target.is_active;
    const newPassword = req.body?.new_password !== undefined ? String(req.body.new_password || '') : '';

    if (!name) return res.status(400).json({ error: 'Nama akun wajib diisi.' });
    if (!email || !email.includes('@') || !email.includes('.')) {
      return res.status(400).json({ error: 'Format email login tidak valid.' });
    }
    if (!role) return res.status(400).json({ error: 'Role harus admin atau staff.' });
    if (newPassword && newPassword.length < 8) {
      return res.status(400).json({ error: 'Password baru minimal 8 karakter.' });
    }

    if (userId === req.user.id && (isActive === 0 || role !== 'admin')) {
      return res.status(400).json({ error: 'Tidak dapat menonaktifkan atau menurunkan role akun Anda sendiri saat sedang login.' });
    }

    if (target.role === 'admin' && (role !== 'admin' || isActive === 0)) {
      const activeAdmins = db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND is_active = 1").get().cnt;
      if (activeAdmins <= 1) {
        return res.status(400).json({ error: 'Harus ada minimal 1 akun Admin aktif.' });
      }
    }

    const dup = db.prepare('SELECT id FROM users WHERE LOWER(email) = ? AND id != ?').get(email, userId);
    if (dup) {
      return res.status(409).json({ error: 'Email sudah digunakan oleh akun lain.' });
    }

    withTransaction(db, () => {
      if (newPassword) {
        db.prepare(`
          UPDATE users
          SET name = ?, email = ?, password_hash = ?, role = ?, phone = ?, is_active = ?, updated_at = datetime('now', 'localtime')
          WHERE id = ?
        `).run(name, email, hashPassword(newPassword), role, phone, isActive, userId);

        const currentSid = req.session?.id || '';
        db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(userId, currentSid);
      } else {
        db.prepare(`
          UPDATE users
          SET name = ?, email = ?, role = ?, phone = ?, is_active = ?, updated_at = datetime('now', 'localtime')
          WHERE id = ?
        `).run(name, email, role, phone, isActive, userId);
      }

      if (isActive === 0) {
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
      }
    });

    const updated = db.prepare(
      'SELECT id, name, email, role, phone, is_active, created_at, updated_at FROM users WHERE id = ?'
    ).get(userId);

    scheduleSupabaseSync(db);
    return res.json({ user: updated, accounts: listTeamAccounts() });
  });

  router.delete('/team/:id', requireRole('admin'), (req, res) => {
    const userId = Number(req.params.id);
    if (userId === req.user.id) {
      return res.status(400).json({ error: 'Tidak dapat menghapus akun yang sedang digunakan login.' });
    }
    const target = db.prepare("SELECT * FROM users WHERE id = ? AND role IN ('admin', 'staff')").get(userId);
    if (!target) {
      return res.status(404).json({ error: 'Akun admin/staf tidak ditemukan.' });
    }
    if (target.role === 'admin') {
      const adminCount = db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND is_active = 1").get().cnt;
      if (adminCount <= 1) {
        return res.status(400).json({ error: 'Harus ada minimal 1 akun Admin aktif.' });
      }
    }

    db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    scheduleSupabaseSync(db);
    return res.json({ ok: true, accounts: listTeamAccounts() });
  });

  return router;
}

module.exports = { createAdminRouter };
