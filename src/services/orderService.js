const fs = require('node:fs');
const path = require('node:path');
const { withTransaction } = require('../db');
const { generateCode, sanitizeText, normalizeWhatsapp } = require('../security');
const { findCustomPaymentMethod } = require('./paymentConfigService');

const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');

function isAvailableImageUrl(url) {
  if (!url || typeof url !== 'string') return false;
  if (!url.startsWith('/uploads/')) return true;
  const candidate = path.resolve(path.join(PUBLIC_DIR, url.replace(/^\/+/, '')));
  if (!candidate.startsWith(path.resolve(PUBLIC_DIR))) return false;
  return fs.existsSync(candidate);
}

function getSettingsMap(db) {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const map = {};
  for (const r of rows) {
    map[r.key] = r.value;
  }
  return map;
}

function buildContactInfo(settings = {}) {
  const waNumber = normalizeWhatsapp(settings.whatsapp_number || '');
  const waMessage = settings.whatsapp_message || '';
  const whatsappUrl = waNumber
    ? `https://wa.me/${waNumber}?text=${encodeURIComponent(
        waMessage || `Halo admin ${settings.brand_name || 'KETELA KITA'}, saya ingin bertanya tentang produk.`
      )}`
    : '';

  const igHandleRaw = (settings.instagram_handle || '').trim();
  const igHandle = igHandleRaw ? (igHandleRaw.startsWith('@') ? igHandleRaw : `@${igHandleRaw}`) : '';
  let igUrl = (settings.instagram_url || '').trim();
  if (!igUrl && igHandle) {
    igUrl = `https://instagram.com/${igHandle.replace(/^@+/, '')}`;
  }

  return {
    contact_intro: settings.contact_intro || '',
    pickup_address: settings.pickup_address || '',
    operating_hours: settings.operating_hours || '',
    whatsapp_number: waNumber,
    whatsapp_message: waMessage,
    whatsapp_url: whatsappUrl,
    instagram_handle: igHandle,
    instagram_url: igUrl,
    email_contact: settings.email_contact || '',
  };
}

function buildBrandingInfo(settings = {}) {
  const brandName = settings.brand_name || 'KETELA KITA';
  const brandSubtitle = settings.brand_subtitle || 'Ketela Mustofa & Teri';
  const rawLogo = settings.brand_logo || '';
  const brandLogo = isAvailableImageUrl(rawLogo) ? rawLogo : '';
  return {
    brand_name: brandName,
    brand_subtitle: brandSubtitle,
    brand_logo: brandLogo,
    is_custom_logo: Boolean(brandLogo),
  };
}

function getAdvantages(db, { includeInactive = false } = {}) {
  const settings = getSettingsMap(db);
  const where = includeInactive ? '' : 'WHERE is_active = 1';
  const rows = db.prepare(`
    SELECT id, badge, title, description, sort_order, is_active, created_at, updated_at
    FROM product_advantages
    ${where}
    ORDER BY sort_order ASC, id ASC
  `).all();
  const meta = {
    kicker: settings.advantages_kicker || '03 — Standar Kualitas',
    title: settings.advantages_title || 'Keunggulan Produk Kami',
    subtitle:
      settings.advantages_subtitle ||
      'Diolah secara higienis dengan bahan baku lokal pilihan sehingga menghasilkan camilan yang pas di lidah dan kantong.',
  };
  return { advantages: rows, meta };
}

function getCatalog(db, { includeInactive = false } = {}) {
  const whereProd = includeInactive ? '' : 'WHERE is_active = 1';
  const products = db.prepare(`
    SELECT id, slug, name, description, base_price, is_bundle, is_active, is_featured, created_at, updated_at
    FROM products
    ${whereProd}
    ORDER BY is_bundle ASC, id ASC
  `).all();

  const whereVar = includeInactive ? '' : 'WHERE pv.is_active = 1';
  const variants = db.prepare(`
    SELECT pv.id, pv.product_id, pv.name, pv.sku, pv.price_override, pv.extra_price, pv.is_active,
           COALESCE(i.stock_qty, 0) AS stock_qty,
           COALESCE(i.min_stock_alert, 10) AS min_stock_alert
    FROM product_variants pv
    LEFT JOIN inventory i ON i.variant_id = pv.id
    ${whereVar}
    ORDER BY pv.id ASC
  `).all();

  const images = db.prepare(`
    SELECT id, product_id, image_url, alt_text, is_primary, sort_order
    FROM product_images
    ORDER BY is_primary DESC, sort_order ASC, id ASC
  `).all();

  const bundles = db.prepare(`
    SELECT id, product_id, name, item_count, bundle_price, description, allowed_product_id, is_active
    FROM bundles
  `).all();

  const prodById = new Map(products.map((p) => [p.id, p]));
  const varsByProd = new Map();
  for (const v of variants) {
    if (!varsByProd.has(v.product_id)) varsByProd.set(v.product_id, []);
    varsByProd.get(v.product_id).push(v);
  }
  const imgsByProd = new Map();
  for (const img of images) {
    if (!imgsByProd.has(img.product_id)) imgsByProd.set(img.product_id, []);
    imgsByProd.get(img.product_id).push(img);
  }
  const bundleByProd = new Map(bundles.map((b) => [b.product_id, b]));

  return products.map((p) => {
    const pVars = varsByProd.get(p.id) || [];
    const pImgs = imgsByProd.get(p.id) || [];
    const rawBundle = bundleByProd.get(p.id) || null;
    let bundle = null;
    if (rawBundle) {
      let allowedProd = prodById.get(rawBundle.allowed_product_id);
      if (!allowedProd) {
        allowedProd = db.prepare('SELECT id, name, base_price FROM products WHERE id = ?').get(rawBundle.allowed_product_id);
      }
      const singlePrice = allowedProd ? Number(allowedProd.base_price) : 0;
      const normalTotal = singlePrice * Number(rawBundle.item_count);
      const bundlePrice = Number(rawBundle.bundle_price);
      const savings = Math.max(0, normalTotal - bundlePrice);
      const allowedVariants = varsByProd.get(rawBundle.allowed_product_id) || [];
      bundle = {
        ...rawBundle,
        normal_total: normalTotal,
        savings,
        allowed_variants: allowedVariants,
      };
    }

    const totalStock = p.is_bundle
      ? (bundle ? bundle.allowed_variants.reduce((acc, v) => acc + Number(v.stock_qty || 0), 0) : 0)
      : pVars.reduce((acc, v) => acc + Number(v.stock_qty || 0), 0);

    const availablePrimary = pImgs.find((img) => isAvailableImageUrl(img.image_url));
    const defaultImg = p.is_bundle ? '/images/paket-hemat.jpg' : '/images/ketela-original.jpg';
    const resolvedImages = includeInactive
      ? pImgs.map((img) => (isAvailableImageUrl(img.image_url) ? img : { ...img, image_url: defaultImg }))
      : pImgs.filter((img) => isAvailableImageUrl(img.image_url));

    return {
      ...p,
      variants: pVars,
      images: resolvedImages,
      primary_image: availablePrimary?.image_url || defaultImg,
      bundle,
      total_stock: totalStock,
    };
  });
}

function validatePromo(db, rawCode, subtotal) {
  const code = sanitizeText(rawCode, 40).toUpperCase();
  if (!code) return { valid: false, error: 'Kode promo tidak boleh kosong.' };

  const promo = db.prepare('SELECT * FROM promotions WHERE UPPER(code) = ?').get(code);
  if (!promo || !promo.is_active) {
    return { valid: false, error: 'Kode promo tidak ditemukan atau tidak aktif.' };
  }

  const today = new Date().toISOString().slice(0, 10);
  if (promo.start_date && today < promo.start_date) {
    return { valid: false, error: 'Kode promo belum berlaku.' };
  }
  if (promo.end_date && today > promo.end_date) {
    return { valid: false, error: 'Kode promo sudah kedaluwarsa.' };
  }
  if (promo.usage_limit !== null && promo.usage_limit !== undefined && Number(promo.used_count) >= Number(promo.usage_limit)) {
    return { valid: false, error: 'Kuota kode promo sudah habis.' };
  }

  const sub = Math.max(0, Math.round(Number(subtotal) || 0));
  if (sub < Number(promo.min_order || 0)) {
    return {
      valid: false,
      error: `Minimal belanja untuk kode ${promo.code} adalah Rp${Number(promo.min_order).toLocaleString('id-ID')}.`,
    };
  }

  let discount = 0;
  if (promo.discount_type === 'percent') {
    discount = Math.round((sub * Number(promo.discount_value)) / 100);
    if (promo.max_discount !== null && promo.max_discount !== undefined && Number(promo.max_discount) > 0) {
      discount = Math.min(discount, Number(promo.max_discount));
    }
  } else {
    discount = Math.min(sub, Number(promo.discount_value));
  }

  return {
    valid: true,
    promo,
    discount_amount: Math.max(0, discount),
    final_total: Math.max(0, sub - discount),
  };
}

function getOrderDetail(db, idOrCode) {
  const isNumericId = typeof idOrCode === 'number' || /^\d+$/.test(String(idOrCode));
  const order = isNumericId
    ? db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(idOrCode))
    : db.prepare('SELECT * FROM orders WHERE UPPER(order_code) = UPPER(?)').get(String(idOrCode));

  if (!order) return null;

  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC').all(order.id);
  const payment = db.prepare('SELECT * FROM payments WHERE order_id = ?').get(order.id) || null;
  const proofs = db.prepare('SELECT * FROM payment_proofs WHERE order_id = ? ORDER BY uploaded_at DESC, id DESC').all(order.id);

  return {
    ...order,
    items: items.map((it) => ({
      ...it,
      bundle_breakdown: it.bundle_breakdown_json ? JSON.parse(it.bundle_breakdown_json) : null,
    })),
    payment,
    proofs,
  };
}

function createOrder(db, payload, sessionUser = null) {
  const customerName = sanitizeText(payload.customer_name, 120);
  const customerWa = normalizeWhatsapp(payload.customer_whatsapp);
  const deliveryMethod = payload.delivery_method === 'delivery' ? 'delivery' : 'pickup';
  const deliveryAddress = sanitizeText(payload.delivery_address, 300);
  const notes = sanitizeText(payload.notes || '', 300);
  const rawPaymentSelector = String(payload.payment_method_id || payload.payment_method || '').trim();
  let paymentMethod = '';
  let selectedCustomMethod = null;
  if (rawPaymentSelector === 'cod' || rawPaymentSelector === 'bayar_langsung') {
    paymentMethod = rawPaymentSelector;
  } else {
    selectedCustomMethod = findCustomPaymentMethod(rawPaymentSelector);
    if (!selectedCustomMethod) {
      throw Object.assign(new Error('Metode pembayaran tidak tersedia atau belum dikonfigurasi oleh admin.'), { status: 400 });
    }
    paymentMethod = selectedCustomMethod.type;
  }
  const rawItems = Array.isArray(payload.items) ? payload.items : [];

  if (!customerName) throw Object.assign(new Error('Nama pemesan wajib diisi.'), { status: 400 });
  if (!customerWa || customerWa.length < 9) {
    throw Object.assign(new Error('Nomor WhatsApp tidak valid.'), { status: 400 });
  }
  if (!deliveryAddress) {
    throw Object.assign(new Error('Alamat atau lokasi pengambilan wajib diisi.'), { status: 400 });
  }
  if (rawItems.length === 0) {
    throw Object.assign(new Error('Keranjang belanja tidak boleh kosong.'), { status: 400 });
  }

  return withTransaction(db, () => {
    const settings = getSettingsMap(db);
    const preparedItems = [];
    const variantDeductions = new Map(); // variant_id -> total qty to deduct
    let subtotal = 0;

    for (const reqItem of rawItems) {
      const productId = Number(reqItem.product_id);
      const rawQty = Number(reqItem.quantity);
      if (!Number.isFinite(rawQty) || rawQty < 1 || rawQty > 999) {
        throw Object.assign(new Error('Jumlah produk harus antara 1 sampai 999 pcs.'), { status: 400 });
      }
      const quantity = Math.floor(rawQty);
      const product = db.prepare('SELECT * FROM products WHERE id = ? AND is_active = 1').get(productId);
      if (!product) {
        throw Object.assign(new Error('Produk tidak ditemukan atau sedang nonaktif.'), { status: 400 });
      }

      if (product.is_bundle) {
        const bundle = db.prepare('SELECT * FROM bundles WHERE product_id = ? AND is_active = 1').get(product.id);
        if (!bundle) {
          throw Object.assign(new Error('Konfigurasi paket bundling tidak ditemukan.'), { status: 400 });
        }

        const rawBreakdown = Array.isArray(reqItem.bundle_variants) ? reqItem.bundle_variants : [];
        const breakdown = [];
        let sumPerBundle = 0;

        for (const bv of rawBreakdown) {
          const vid = Number(bv.variant_id);
          const vqty = Math.floor(Number(bv.qty) || 0);
          if (vqty <= 0) continue;
          const variant = db
            .prepare('SELECT * FROM product_variants WHERE id = ? AND product_id = ? AND is_active = 1')
            .get(vid, bundle.allowed_product_id);
          if (!variant) {
            throw Object.assign(new Error('Varian bundling tidak valid.'), { status: 400 });
          }
          sumPerBundle += vqty;
          breakdown.push({
            variant_id: variant.id,
            variant_name: variant.name,
            qty: vqty,
          });
        }

        const expectedCount = Number(bundle.item_count);
        let multiplier = quantity;
        if (sumPerBundle === expectedCount * quantity) {
          // Client already sent total breakdown across all bundle qty
          multiplier = 1;
        } else if (sumPerBundle !== expectedCount) {
          throw Object.assign(
            new Error(`Kombinasi varian untuk ${bundle.name} harus berjumlah tepat ${expectedCount} pcs.`),
            { status: 400 }
          );
        }

        const finalBreakdown = breakdown.map((b) => ({
          variant_id: b.variant_id,
          variant_name: b.variant_name,
          qty: b.qty * multiplier,
        }));

        for (const b of finalBreakdown) {
          variantDeductions.set(b.variant_id, (variantDeductions.get(b.variant_id) || 0) + b.qty);
        }

        const unitPrice = Number(bundle.bundle_price);
        const lineSubtotal = unitPrice * quantity;
        subtotal += lineSubtotal;

        preparedItems.push({
          product_id: product.id,
          variant_id: null,
          bundle_id: bundle.id,
          item_name: product.name,
          variant_summary: finalBreakdown.map((b) => `${b.qty}x ${b.variant_name}`).join(', '),
          quantity,
          unit_price: unitPrice,
          subtotal: lineSubtotal,
          bundle_breakdown_json: JSON.stringify(finalBreakdown),
        });
      } else {
        let variant;
        if (reqItem.variant_id) {
          variant = db
            .prepare('SELECT * FROM product_variants WHERE id = ? AND product_id = ? AND is_active = 1')
            .get(Number(reqItem.variant_id), product.id);
        } else {
          variant = db
            .prepare('SELECT * FROM product_variants WHERE product_id = ? AND is_active = 1 ORDER BY id ASC LIMIT 1')
            .get(product.id);
        }
        if (!variant) {
          throw Object.assign(new Error(`Varian untuk ${product.name} tidak ditemukan.`), { status: 400 });
        }

        variantDeductions.set(variant.id, (variantDeductions.get(variant.id) || 0) + quantity);
        const unitPrice =
          variant.price_override !== null && variant.price_override !== undefined
            ? Number(variant.price_override)
            : Number(product.base_price) + Number(variant.extra_price || 0);
        const lineSubtotal = unitPrice * quantity;
        subtotal += lineSubtotal;

        preparedItems.push({
          product_id: product.id,
          variant_id: variant.id,
          bundle_id: null,
          item_name: product.name,
          variant_summary: variant.name,
          quantity,
          unit_price: unitPrice,
          subtotal: lineSubtotal,
          bundle_breakdown_json: null,
        });
      }
    }

    // Verify stock availability atomically before deducting
    const invSnapshots = [];
    for (const [variantId, qtyNeeded] of variantDeductions.entries()) {
      const inv = db
        .prepare(`
          SELECT i.id, i.variant_id, i.stock_qty, pv.name AS variant_name
          FROM inventory i
          JOIN product_variants pv ON pv.id = i.variant_id
          WHERE i.variant_id = ?
        `)
        .get(variantId);
      if (!inv || Number(inv.stock_qty) < qtyNeeded) {
        const avail = inv ? Number(inv.stock_qty) : 0;
        const vName = inv ? inv.variant_name : `#${variantId}`;
        throw Object.assign(
          new Error(`Stok varian ${vName} tidak mencukupi (tersedia ${avail}, dibutuhkan ${qtyNeeded}).`),
          { status: 400 }
        );
      }
      invSnapshots.push({ variantId, qtyNeeded, stockBefore: Number(inv.stock_qty) });
    }

    // Promo validation
    let discountAmount = 0;
    let appliedPromoCode = null;
    if (payload.promo_code && String(payload.promo_code).trim()) {
      const promoCheck = validatePromo(db, payload.promo_code, subtotal);
      if (!promoCheck.valid) {
        throw Object.assign(new Error(promoCheck.error), { status: 400 });
      }
      discountAmount = promoCheck.discount_amount;
      appliedPromoCode = promoCheck.promo.code;
      db.prepare('UPDATE promotions SET used_count = used_count + 1, updated_at = datetime(\'now\', \'localtime\') WHERE id = ?')
        .run(promoCheck.promo.id);
    }

    const totalAmount = Math.max(0, subtotal - discountAmount);

    // Upsert customer
    let customer = null;
    if (sessionUser && sessionUser.role === 'customer') {
      customer = db.prepare('SELECT * FROM customers WHERE user_id = ?').get(sessionUser.id);
    }
    if (!customer) {
      customer = db.prepare('SELECT * FROM customers WHERE whatsapp = ?').get(customerWa);
    }
    let customerId;
    if (customer) {
      customerId = customer.id;
      db.prepare(`
        UPDATE customers
        SET name = ?, address = ?, total_orders = total_orders + 1,
            total_spent = total_spent + ?, last_order_at = datetime('now', 'localtime'),
            updated_at = datetime('now', 'localtime')
        WHERE id = ?
      `).run(customerName, deliveryAddress, totalAmount, customerId);
    } else {
      const cRes = db.prepare(`
        INSERT INTO customers (user_id, name, whatsapp, address, total_orders, total_spent, last_order_at)
        VALUES (?, ?, ?, ?, 1, ?, datetime('now', 'localtime'))
      `).run(
        sessionUser && sessionUser.role === 'customer' ? sessionUser.id : null,
        customerName,
        customerWa,
        deliveryAddress,
        totalAmount
      );
      customerId = Number(cRes.lastInsertRowid);
    }

    const orderCode = generateCode('KK');
    const initialOrderStatus = ['bayar_langsung', 'cod'].includes(paymentMethod)
      ? 'Pesanan Baru'
      : 'Menunggu Pembayaran';

    const orderRes = db.prepare(`
      INSERT INTO orders (
        order_code, customer_id, user_id, customer_name, customer_whatsapp,
        delivery_method, delivery_address, notes, subtotal, discount_amount,
        promo_code, total_amount, order_status, payment_status, payment_method,
        stock_deducted, is_simulated
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Belum Dibayar', ?, 1, 0)
    `).run(
      orderCode,
      customerId,
      sessionUser ? sessionUser.id : null,
      customerName,
      customerWa,
      deliveryMethod,
      deliveryAddress,
      notes,
      subtotal,
      discountAmount,
      appliedPromoCode,
      totalAmount,
      initialOrderStatus,
      paymentMethod
    );
    const orderId = Number(orderRes.lastInsertRowid);

    const insItem = db.prepare(`
      INSERT INTO order_items (
        order_id, product_id, variant_id, bundle_id, item_name, variant_summary,
        quantity, unit_price, subtotal, bundle_breakdown_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const it of preparedItems) {
      insItem.run(
        orderId,
        it.product_id,
        it.variant_id,
        it.bundle_id,
        it.item_name,
        it.variant_summary,
        it.quantity,
        it.unit_price,
        it.subtotal,
        it.bundle_breakdown_json
      );
    }

    // Deduct stock atomically once
    const updInv = db.prepare(`
      UPDATE inventory SET stock_qty = stock_qty - ?, updated_at = datetime('now', 'localtime')
      WHERE variant_id = ?
    `);
    const insLog = db.prepare(`
      INSERT INTO inventory_logs (variant_id, order_id, change_type, qty_change, stock_before, stock_after, note, created_by)
      VALUES (?, ?, 'sale', ?, ?, ?, ?, ?)
    `);
    for (const snap of invSnapshots) {
      updInv.run(snap.qtyNeeded, snap.variantId);
      insLog.run(
        snap.variantId,
        orderId,
        -snap.qtyNeeded,
        snap.stockBefore,
        snap.stockBefore - snap.qtyNeeded,
        `Penjualan pesanan ${orderCode}`,
        sessionUser ? sessionUser.id : null
      );
    }

    // Create payment record
    const paymentCode = generateCode('PAY');
    let payBankName = null;
    let payAccNum = null;
    let payAccHolder = null;
    if (selectedCustomMethod && paymentMethod === 'transfer_bank') {
      payBankName = selectedCustomMethod.bank_name;
      payAccNum = selectedCustomMethod.account_number;
      payAccHolder = selectedCustomMethod.account_holder;
    } else if (selectedCustomMethod && paymentMethod === 'qris') {
      payBankName = `QRIS (${selectedCustomMethod.qris_merchant})`;
      payAccNum = selectedCustomMethod.qris_nmid || null;
      payAccHolder = selectedCustomMethod.qris_merchant;
    } else if (paymentMethod === 'cod') {
      payBankName = 'Cash on Delivery (COD)';
      payAccNum = null;
      payAccHolder = 'Bayar Tunai saat Pesanan Diterima';
    }

    db.prepare(`
      INSERT INTO payments (
        order_id, payment_code, method, amount, status, bank_name, account_number,
        account_holder, is_simulated, expires_at
      ) VALUES (?, ?, ?, ?, 'Belum Dibayar', ?, ?, ?, 0, datetime('now', 'localtime', '+24 hours'))
    `).run(orderId, paymentCode, paymentMethod, totalAmount, payBankName, payAccNum, payAccHolder);

    // Notify admin
    db.prepare(`
      INSERT INTO notifications (recipient_role, customer_id, order_id, title, message, type)
      VALUES ('admin', ?, ?, ?, ?, 'order')
    `).run(
      customerId,
      orderId,
      `Pesanan Baru ${orderCode}`,
      `${customerName} membuat pesanan senilai Rp${totalAmount.toLocaleString('id-ID')} (${paymentMethod}).`
    );

    const fullOrder = getOrderDetail(db, orderId);
    const paymentInfo = {
      method_id: selectedCustomMethod ? selectedCustomMethod.id : paymentMethod,
      label: selectedCustomMethod
        ? selectedCustomMethod.label
        : paymentMethod === 'cod'
          ? 'Cash on Delivery (COD)'
          : paymentMethod,
      bank_name: selectedCustomMethod?.bank_name || '',
      bank_account_number: selectedCustomMethod?.account_number || '',
      bank_account_holder: selectedCustomMethod?.account_holder || '',
      bank_secondary: '',
      qris_image: selectedCustomMethod?.qris_image || '',
      qris_merchant: selectedCustomMethod?.qris_merchant || '',
      qris_nmid: selectedCustomMethod?.qris_nmid || '',
      qris_note: selectedCustomMethod?.note || '',
      note: selectedCustomMethod?.note || '',
      cod_note: settings.cod_note || 'Bayar tunai langsung saat pesanan tiba atau saat pengambilan di stand.',
    };

    return { order: fullOrder, payment_info: paymentInfo };
  });
}

function restoreOrderStockIfNeeded(db, orderId, actorId = null, note = 'Pembatalan pesanan') {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!order || Number(order.stock_deducted) !== 1) return false;

  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);
  const restores = new Map();

  for (const it of items) {
    if (it.bundle_breakdown_json) {
      const breakdown = JSON.parse(it.bundle_breakdown_json);
      for (const b of breakdown) {
        restores.set(Number(b.variant_id), (restores.get(Number(b.variant_id)) || 0) + Number(b.qty));
      }
    } else if (it.variant_id) {
      restores.set(Number(it.variant_id), (restores.get(Number(it.variant_id)) || 0) + Number(it.quantity));
    }
  }

  const updInv = db.prepare(`
    UPDATE inventory SET stock_qty = stock_qty + ?, updated_at = datetime('now', 'localtime')
    WHERE variant_id = ?
  `);
  const insLog = db.prepare(`
    INSERT INTO inventory_logs (variant_id, order_id, change_type, qty_change, stock_before, stock_after, note, created_by)
    VALUES (?, ?, 'cancel_restore', ?, ?, ?, ?, ?)
  `);

  for (const [variantId, qty] of restores.entries()) {
    const inv = db.prepare('SELECT stock_qty FROM inventory WHERE variant_id = ?').get(variantId);
    if (!inv) continue;
    const before = Number(inv.stock_qty);
    updInv.run(qty, variantId);
    insLog.run(variantId, orderId, qty, before, before + qty, `${note} (${order.order_code})`, actorId);
  }

  db.prepare(`
    UPDATE orders SET stock_deducted = 0, updated_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(orderId);

  return true;
}

module.exports = {
  getSettingsMap,
  buildContactInfo,
  buildBrandingInfo,
  getAdvantages,
  getCatalog,
  validatePromo,
  getOrderDetail,
  createOrder,
  restoreOrderStockIfNeeded,
};
