const fs = require('node:fs');
const path = require('node:path');
const { getDb, withTransaction } = require('./db');
const { hashPassword } = require('./security');

function initDatabase({ reset = false, dbPath } = {}) {
  const db = getDb(dbPath);

  if (reset) {
    const tables = [
      'notifications', 'settings', 'expenses', 'product_advantages', 'reviews', 'promotions',
      'inventory_logs', 'inventory', 'payment_proofs', 'payments',
      'order_items', 'orders', 'bundles', 'product_images',
      'product_variants', 'products', 'customers', 'sessions', 'users',
    ];
    db.exec('PRAGMA foreign_keys = OFF;');
    for (const t of tables) {
      db.exec(`DROP TABLE IF EXISTS ${t};`);
    }
    db.exec('PRAGMA foreign_keys = ON;');
  }

  const schemaSql = fs.readFileSync(
    path.join(__dirname, '..', 'database', 'schema_sqlite.sql'),
    'utf8'
  );
  db.exec(schemaSql);

  const userCount = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  if (userCount === 0) {
    seedInitialData(db);
  }

  ensureSchemaMigrations(db);

  return db;
}

function ensureSchemaMigrations(db) {
  // 1. Ensure reviews.order_id and reviews.customer_id are nullable for manual admin reviews
  const revCols = db.prepare('PRAGMA table_info(reviews)').all();
  const orderCol = revCols.find((c) => c.name === 'order_id');
  const custCol = revCols.find((c) => c.name === 'customer_id');
  if ((orderCol && orderCol.notnull === 1) || (custCol && custCol.notnull === 1)) {
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      withTransaction(db, () => {
        db.exec(`
          CREATE TABLE reviews_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_id INTEGER,
            product_id INTEGER NOT NULL,
            customer_id INTEGER,
            customer_name TEXT NOT NULL,
            rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
            comment TEXT NOT NULL,
            is_approved INTEGER NOT NULL DEFAULT 0,
            is_featured INTEGER NOT NULL DEFAULT 0,
            moderated_by INTEGER,
            moderated_at TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
            FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL,
            FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL,
            FOREIGN KEY (moderated_by) REFERENCES users(id) ON DELETE SET NULL
          );
          INSERT INTO reviews_new (
            id, order_id, product_id, customer_id, customer_name,
            rating, comment, is_approved, is_featured, moderated_by, moderated_at, created_at
          )
          SELECT
            id, order_id, product_id, customer_id, customer_name,
            rating, comment, is_approved, is_featured, moderated_by, moderated_at, created_at
          FROM reviews;
          DROP TABLE reviews;
          ALTER TABLE reviews_new RENAME TO reviews;
        `);
      });
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // 2. Seed default product advantages once (so admin can later delete all without re-seeding)
  const seededRow = db.prepare("SELECT value FROM settings WHERE key = 'advantages_seeded'").get();
  if (!seededRow) {
    withTransaction(db, () => {
      const existingAdvCount = db.prepare('SELECT COUNT(*) AS cnt FROM product_advantages').get().cnt;
      if (existingAdvCount === 0) {
        const insAdv = db.prepare(`
          INSERT INTO product_advantages (badge, title, description, sort_order, is_active)
          VALUES (?, ?, ?, ?, 1)
        `);
        insAdv.run(
          'Tekstur',
          'Renyah Tahan Lama',
          'Ketela diiris tipis merata dan digoreng kering tanpa minyak berlebih, dikemas rapat dalam pouch ziplock.',
          1
        );
        insAdv.run(
          'Komposisi',
          'Ikan Teri Melimpah',
          'Menggunakan ikan teri krispi pilihan yang gurih dan kaya protein, seimbang di setiap suapan.',
          2
        );
        insAdv.run(
          'Racikan',
          'Bumbu Karamel Autentik',
          'Racikan rempah lokal tanpa pengawet buatan dengan pilihan varian Original gurih manis dan Pedas nampol.',
          3
        );
        insAdv.run(
          'Nilai',
          'Harga Ramah Pelanggan',
          'Mulai Rp14.000/pcs dan lebih irit dengan Paket Hemat 3 pcs hanya Rp40.000.',
          4
        );
      }
      const upsertSetting = db.prepare(`
        INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)
      `);
      upsertSetting.run('advantages_seeded', '1');
      upsertSetting.run('advantages_kicker', '03 — Standar Kualitas');
      upsertSetting.run('advantages_title', 'Keunggulan Produk Kami');
      upsertSetting.run(
        'advantages_subtitle',
        'Diolah secara higienis dengan bahan baku lokal pilihan sehingga menghasilkan camilan yang pas di lidah dan kantong.'
      );
    });
  }

  // 3. Ensure orders.payment_method and payments.method allow 'cod' (Cash on Delivery)
  const ordersTableRow = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'orders'").get();
  const paymentsTableRow = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'payments'").get();
  const needsOrdersCod = ordersTableRow && ordersTableRow.sql && !ordersTableRow.sql.includes("'cod'");
  const needsPaymentsCod = paymentsTableRow && paymentsTableRow.sql && !paymentsTableRow.sql.includes("'cod'");

  if (needsOrdersCod || needsPaymentsCod) {
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      withTransaction(db, () => {
        if (needsOrdersCod) {
          db.exec(`
            CREATE TABLE orders_new (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              order_code TEXT NOT NULL UNIQUE,
              customer_id INTEGER NOT NULL,
              user_id INTEGER,
              customer_name TEXT NOT NULL,
              customer_whatsapp TEXT NOT NULL,
              delivery_method TEXT NOT NULL CHECK (delivery_method IN ('pickup', 'delivery')),
              delivery_address TEXT NOT NULL,
              notes TEXT,
              subtotal INTEGER NOT NULL CHECK (subtotal >= 0),
              discount_amount INTEGER NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
              promo_code TEXT,
              total_amount INTEGER NOT NULL CHECK (total_amount >= 0),
              order_status TEXT NOT NULL DEFAULT 'Pesanan Baru'
                CHECK (order_status IN ('Pesanan Baru', 'Menunggu Pembayaran', 'Diproses', 'Siap Diambil', 'Selesai', 'Dibatalkan')),
              payment_status TEXT NOT NULL DEFAULT 'Belum Dibayar'
                CHECK (payment_status IN ('Belum Dibayar', 'Menunggu Verifikasi', 'Berhasil', 'Ditolak', 'Kedaluwarsa', 'Dikembalikan')),
              payment_method TEXT NOT NULL CHECK (payment_method IN ('transfer_bank', 'qris', 'bayar_langsung', 'cod')),
              stock_deducted INTEGER NOT NULL DEFAULT 0,
              is_simulated INTEGER NOT NULL DEFAULT 0,
              created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
              updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
              FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT,
              FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
            );
            INSERT INTO orders_new (
              id, order_code, customer_id, user_id, customer_name, customer_whatsapp,
              delivery_method, delivery_address, notes, subtotal, discount_amount,
              promo_code, total_amount, order_status, payment_status, payment_method,
              stock_deducted, is_simulated, created_at, updated_at
            )
            SELECT
              id, order_code, customer_id, user_id, customer_name, customer_whatsapp,
              delivery_method, delivery_address, notes, subtotal, discount_amount,
              promo_code, total_amount, order_status, payment_status, payment_method,
              stock_deducted, is_simulated, created_at, updated_at
            FROM orders;
            DROP TABLE orders;
            ALTER TABLE orders_new RENAME TO orders;
            CREATE INDEX IF NOT EXISTS idx_orders_code ON orders(order_code);
            CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(order_status, payment_status);
          `);
        }

        if (needsPaymentsCod) {
          db.exec(`
            CREATE TABLE payments_new (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              order_id INTEGER NOT NULL UNIQUE,
              payment_code TEXT NOT NULL UNIQUE,
              method TEXT NOT NULL CHECK (method IN ('transfer_bank', 'qris', 'bayar_langsung', 'cod')),
              amount INTEGER NOT NULL CHECK (amount >= 0),
              status TEXT NOT NULL DEFAULT 'Belum Dibayar'
                CHECK (status IN ('Belum Dibayar', 'Menunggu Verifikasi', 'Berhasil', 'Ditolak', 'Kedaluwarsa', 'Dikembalikan')),
              bank_name TEXT,
              account_number TEXT,
              account_holder TEXT,
              is_simulated INTEGER NOT NULL DEFAULT 0,
              verified_by INTEGER,
              verified_at TEXT,
              rejection_reason TEXT,
              expires_at TEXT,
              created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
              updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
              FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
              FOREIGN KEY (verified_by) REFERENCES users(id) ON DELETE SET NULL
            );
            INSERT INTO payments_new (
              id, order_id, payment_code, method, amount, status, bank_name, account_number,
              account_holder, is_simulated, verified_by, verified_at, rejection_reason,
              expires_at, created_at, updated_at
            )
            SELECT
              id, order_id, payment_code, method, amount, status, bank_name, account_number,
              account_holder, is_simulated, verified_by, verified_at, rejection_reason,
              expires_at, created_at, updated_at
            FROM payments;
            DROP TABLE payments;
            ALTER TABLE payments_new RENAME TO payments;
          `);
        }
      });
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // 4. Remove legacy hardcoded BRI bank account & old QRIS image from existing databases
  const legacyCleaned = db.prepare("SELECT value FROM settings WHERE key = 'legacy_payment_cleared'").get();
  if (!legacyCleaned) {
    withTransaction(db, () => {
      db.prepare("UPDATE settings SET value = '' WHERE key IN ('bank_name', 'bank_account_number', 'bank_account_holder', 'bank_secondary', 'qris_image', 'qris_merchant', 'qris_nmid', 'qris_note')").run();
      db.prepare("UPDATE payments SET bank_name = CASE WHEN method = 'transfer_bank' THEN 'Transfer Bank' WHEN method = 'qris' THEN 'QRIS' ELSE bank_name END, account_number = NULL, account_holder = NULL WHERE is_simulated = 1").run();
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('legacy_payment_cleared', '1')").run();
    });
  }
}

function seedInitialData(db) {
  withTransaction(db, () => {
    // 1. Users (Admin, Staff, Demo Customer)
    const insertUser = db.prepare(`
      INSERT INTO users (name, email, password_hash, role, phone, is_active)
      VALUES (?, ?, ?, ?, ?, 1)
    `);
    const adminRes = insertUser.run(
      'Administrator KETELA KITA',
      'admin@ketelakita.id',
      hashPassword('AdminKetela123!'),
      'admin',
      '6281234567890'
    );
    const staffRes = insertUser.run(
      'Staf Operasional',
      'staf@ketelakita.id',
      hashPassword('StafKetela123!'),
      'staff',
      '6281234567891'
    );
    const custUserRes = insertUser.run(
      'Siti Aminah',
      'siti@pelanggan.id',
      hashPassword('Pelanggan123!'),
      'customer',
      '6285678901234'
    );

    const adminId = Number(adminRes.lastInsertRowid);
    const custUserId = Number(custUserRes.lastInsertRowid);

    // 2. Customers
    const insertCust = db.prepare(`
      INSERT INTO customers (user_id, name, whatsapp, address, notes, total_orders, total_spent, last_order_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const cust1 = Number(
      insertCust.run(
        custUserId,
        'Siti Aminah',
        '6285678901234',
        'Jl. Melati No. 15, Dekat Kampus',
        'Pelanggan setia varian Pedas',
        2,
        68000,
        "2026-12-02 14:20:00"
      ).lastInsertRowid
    );
    const cust2 = Number(
      insertCust.run(
        null,
        'Rizky Pratama',
        '6281987654321',
        'Asrama Mahasiswa Blok B-04',
        'Ambil langsung di stand',
        1,
        40000,
        "2026-12-03 10:15:00"
      ).lastInsertRowid
    );
    const cust3 = Number(
      insertCust.run(
        null,
        'Dewi Lestari',
        '6282112233445',
        'Perumahan Griya Asri No. 8',
        'Suka Original untuk keluarga',
        1,
        28000,
        "2026-12-01 16:00:00"
      ).lastInsertRowid
    );

    // 3. Products (2 Main Products per spec)
    const insertProd = db.prepare(`
      INSERT INTO products (slug, name, description, base_price, is_bundle, is_active, is_featured)
      VALUES (?, ?, ?, ?, ?, 1, ?)
    `);
    const prodSingleId = Number(
      insertProd.run(
        'ketela-mustofa-teri',
        'Ketela Mustofa + Teri',
        'Camilan renyah dari irisan tipis ketela pilihan yang digoreng garing dengan balutan bumbu karamel gurih manis dan taburan ikan teri krispi berkualitas. Cocok untuk teman belajar, kerja, dan kumpul keluarga.',
        14000,
        0,
        1
      ).lastInsertRowid
    );
    const prodBundleId = Number(
      insertProd.run(
        'paket-hemat-ketela-kita',
        'Paket Hemat KETELA KITA',
        'Paket bundling berisi 3 pcs Ketela Mustofa + Teri dengan kebebasan memilih kombinasi varian Original dan Pedas. Lebih hemat untuk dinikmati bersama teman dan keluarga!',
        40000,
        1,
        1
      ).lastInsertRowid
    );

    // 4. Product Variants
    const insertVar = db.prepare(`
      INSERT INTO product_variants (product_id, name, sku, price_override, extra_price, is_active)
      VALUES (?, ?, ?, NULL, 0, 1)
    `);
    const varOriId = Number(insertVar.run(prodSingleId, 'Original', 'KK-MUSTOFA-ORI').lastInsertRowid);
    const varPdsId = Number(insertVar.run(prodSingleId, 'Pedas', 'KK-MUSTOFA-PDS').lastInsertRowid);

    // 5. Product Images
    const insertImg = db.prepare(`
      INSERT INTO product_images (product_id, image_url, alt_text, is_primary, sort_order)
      VALUES (?, ?, ?, ?, ?)
    `);
    insertImg.run(prodSingleId, '/images/ketela-original.jpg', 'Ketela Mustofa + Teri Varian Original', 1, 1);
    insertImg.run(prodSingleId, '/images/ketela-pedas.jpg', 'Ketela Mustofa + Teri Varian Pedas', 0, 2);
    insertImg.run(prodBundleId, '/images/paket-hemat.jpg', 'Paket Hemat KETELA KITA 3 pcs', 1, 1);

    // 6. Bundle config
    const bundleRes = db.prepare(`
      INSERT INTO bundles (product_id, name, item_count, bundle_price, description, allowed_product_id, is_active)
      VALUES (?, 'Paket Hemat KETELA KITA', 3, 40000, 'Pilih kombinasi 3 pcs varian Original dan Pedas.', ?, 1)
    `).run(prodBundleId, prodSingleId);
    const bundleId = Number(bundleRes.lastInsertRowid);

    // 7. Inventory & Initial Logs
    const insertInv = db.prepare(`
      INSERT INTO inventory (variant_id, stock_qty, min_stock_alert)
      VALUES (?, ?, ?)
    `);
    insertInv.run(varOriId, 45, 10);
    insertInv.run(varPdsId, 38, 10);

    const insertInvLog = db.prepare(`
      INSERT INTO inventory_logs (variant_id, order_id, change_type, qty_change, stock_before, stock_after, note, created_by)
      VALUES (?, NULL, 'restock', ?, 0, ?, ?, ?)
    `);
    insertInvLog.run(varOriId, 45, 45, 'Stok awal batch produksi #1 (Original)', adminId);
    insertInvLog.run(varPdsId, 38, 38, 'Stok awal batch produksi #1 (Pedas)', adminId);

    // 8. Promotions
    const insertPromo = db.prepare(`
      INSERT INTO promotions (code, title, description, discount_type, discount_value, min_order, max_discount, start_date, end_date, usage_limit, used_count, is_active, banner_text)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);
    insertPromo.run(
      'KETELABARU',
      'Diskon Pelanggan Baru 10%',
      'Potongan 10% untuk minimal belanja Rp28.000 (maksimal diskon Rp10.000).',
      'percent',
      10,
      28000,
      10000,
      '2026-01-01',
      '2027-12-31',
      100,
      1,
      'Pakai kode KETELABARU untuk diskon 10% minimal belanja Rp28.000!'
    );
    insertPromo.run(
      'HEMAT5RB',
      'Potongan Langsung Rp5.000',
      'Diskon Rp5.000 untuk transaksi minimal Rp50.000.',
      'fixed',
      5000,
      50000,
      5000,
      '2026-01-01',
      '2027-12-31',
      50,
      0,
      'Belanja min. Rp50.000 lebih hemat dengan kode HEMAT5RB!'
    );

    // 9. Simulated Demo Orders (Clearly flagged is_simulated = 1 so academic rule is honored!)
    const insertOrder = db.prepare(`
      INSERT INTO orders (
        order_code, customer_id, user_id, customer_name, customer_whatsapp,
        delivery_method, delivery_address, notes, subtotal, discount_amount,
        promo_code, total_amount, order_status, payment_status, payment_method,
        stock_deducted, is_simulated, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)
    `);

    const ord1Id = Number(
      insertOrder.run(
        'KK-DEMO-001', cust1, custUserId, 'Siti Aminah', '6285678901234',
        'pickup', 'Stand KETELA KITA - Kantin Kewirausahaan', '[Simulasi Demo] Ambil jam 13.00',
        28000, 0, null, 28000, 'Selesai', 'Berhasil', 'transfer_bank',
        '2026-12-01 11:00:00', '2026-12-01 14:00:00'
      ).lastInsertRowid
    );
    const ord2Id = Number(
      insertOrder.run(
        'KK-DEMO-002', cust1, custUserId, 'Siti Aminah', '6285678901234',
        'delivery', 'Jl. Melati No. 15, Dekat Kampus', '[Simulasi Demo] Titip di pos satpam',
        40000, 0, null, 40000, 'Selesai', 'Berhasil', 'bayar_langsung',
        '2026-12-02 14:20:00', '2026-12-02 16:00:00'
      ).lastInsertRowid
    );
    const ord3Id = Number(
      insertOrder.run(
        'KK-DEMO-003', cust2, null, 'Rizky Pratama', '6281987654321',
        'pickup', 'Stand KETELA KITA - Kantin Kewirausahaan', '[Simulasi Demo] Paket 2 Pedas 1 Original',
        40000, 0, null, 40000, 'Diproses', 'Berhasil', 'qris',
        '2026-12-03 10:15:00', '2026-12-03 10:30:00'
      ).lastInsertRowid
    );
    const ord4Id = Number(
      insertOrder.run(
        'KK-DEMO-004', cust3, null, 'Dewi Lestari', '6282112233445',
        'pickup', 'Stand KETELA KITA - Kantin Kewirausahaan', '[Simulasi Demo] Pesanan keluarga',
        28000, 0, null, 28000, 'Selesai', 'Berhasil', 'transfer_bank',
        '2026-12-01 16:00:00', '2026-12-01 17:30:00'
      ).lastInsertRowid
    );

    const insertItem = db.prepare(`
      INSERT INTO order_items (
        order_id, product_id, variant_id, bundle_id, item_name, variant_summary,
        quantity, unit_price, subtotal, bundle_breakdown_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertItem.run(ord1Id, prodSingleId, varPdsId, null, 'Ketela Mustofa + Teri', 'Pedas', 2, 14000, 28000, null);
    insertItem.run(
      ord2Id, prodBundleId, null, bundleId, 'Paket Hemat KETELA KITA',
      '2x Pedas, 1x Original', 1, 40000, 40000,
      JSON.stringify([{ variant_id: varPdsId, variant_name: 'Pedas', qty: 2 }, { variant_id: varOriId, variant_name: 'Original', qty: 1 }])
    );
    insertItem.run(
      ord3Id, prodBundleId, null, bundleId, 'Paket Hemat KETELA KITA',
      '2x Pedas, 1x Original', 1, 40000, 40000,
      JSON.stringify([{ variant_id: varPdsId, variant_name: 'Pedas', qty: 2 }, { variant_id: varOriId, variant_name: 'Original', qty: 1 }])
    );
    insertItem.run(ord4Id, prodSingleId, varOriId, null, 'Ketela Mustofa + Teri', 'Original', 2, 14000, 28000, null);

    const insertPay = db.prepare(`
      INSERT INTO payments (
        order_id, payment_code, method, amount, status, bank_name, account_number,
        account_holder, is_simulated, verified_by, verified_at, created_at
      ) VALUES (?, ?, ?, ?, 'Berhasil', ?, ?, ?, 1, ?, ?, ?)
    `);
    insertPay.run(ord1Id, 'PAY-DEMO-001', 'transfer_bank', 28000, 'Transfer Bank', null, null, adminId, '2026-12-01 11:30:00', '2026-12-01 11:00:00');
    insertPay.run(ord2Id, 'PAY-DEMO-002', 'bayar_langsung', 40000, null, null, null, adminId, '2026-12-02 15:45:00', '2026-12-02 14:20:00');
    insertPay.run(ord3Id, 'PAY-DEMO-003', 'qris', 40000, 'QRIS', null, null, adminId, '2026-12-03 10:16:00', '2026-12-03 10:15:00');
    insertPay.run(ord4Id, 'PAY-DEMO-004', 'transfer_bank', 28000, 'Transfer Bank', null, null, adminId, '2026-12-01 16:20:00', '2026-12-01 16:00:00');

    // 10. Reviews (3 approved testimonials + 1 pending for moderation demo)
    const insertRev = db.prepare(`
      INSERT INTO reviews (order_id, product_id, customer_id, customer_name, rating, comment, is_approved, is_featured, moderated_by, moderated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertRev.run(
      ord1Id, prodSingleId, cust1, 'Siti Aminah', 5,
      'Ketelanya renyah banget dan terinya nggak pelit! Varian pedasnya pas buat teman nugas malam.',
      1, 1, adminId, '2026-12-01 15:00:00'
    );
    insertRev.run(
      ord4Id, prodSingleId, cust3, 'Dewi Lestari', 5,
      'Rasa originalnya gurih manis, anak-anak dan orang tua di rumah suka semua. Harganya juga ramah di kantong.',
      1, 1, adminId, '2026-12-01 18:00:00'
    );
    insertRev.run(
      ord2Id, prodBundleId, cust1, 'Siti Aminah', 5,
      'Ambil Paket Hemat 3 pcs jadi lebih murah dan bisa mix Original sama Pedas. Kemasannya rapi!',
      1, 1, adminId, '2026-12-02 17:00:00'
    );
    insertRev.run(
      ord3Id, prodBundleId, cust2, 'Rizky Pratama', 4,
      'Mantap porsinya pas, QR Code di kemasan gampang banget buat pesan ulang.',
      0, 0, null, null
    );

    // 11. Operational Expenses (for BI net profit estimation)
    const insertExp = db.prepare(`
      INSERT INTO expenses (title, category, amount, expense_date, notes, created_by)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    insertExp.run('Pembelian Ketela & Ikan Teri Medan (Batch 1)', 'Bahan Baku', 45000, '2026-12-01', 'Data contoh biaya bahan baku batch demo', adminId);
    insertExp.run('Kemasan Pouch Ziplock & Stiker QR', 'Kemasan', 15000, '2026-12-01', 'Data contoh biaya kemasan dan cetak stiker QR', adminId);
    insertExp.run('Minyak Goreng & Bumbu Rempah', 'Bahan Baku', 18000, '2026-12-02', 'Data contoh operasional dapur', adminId);

    // 12. Settings
    const insertSetting = db.prepare(`
      INSERT INTO settings (key, value) VALUES (?, ?)
    `);
    const defaultSettings = {
      brand_name: 'KETELA KITA',
      brand_subtitle: 'Ketela Mustofa & Teri',
      brand_logo: '',
      slogan: 'Renyahnya Ketela, Nikmatnya Kebersamaan.',
      tagline_detail: 'Camilan Ketela Mustofa + Ikan Teri renyah dengan cita rasa lokal modern untuk segala suasana.',
      whatsapp_number: '6281234567890',
      whatsapp_message: 'Halo admin KETELA KITA, saya ingin bertanya tentang Ketela Mustofa + Teri.',
      contact_intro: 'Punya pertanyaan seputar stok, pemesanan dalam jumlah besar untuk acara kampus, atau kerja sama reseller?',
      instagram_handle: '@ketelakita.umkm',
      instagram_url: 'https://instagram.com/ketelakita.umkm',
      email_contact: 'halo@ketelakita.id',
      pickup_address: 'Stand UMKM KETELA KITA, Kantin Kewirausahaan Kampus, Jl. Merdeka No. 12',
      operating_hours: 'Senin - Sabtu, 08.00 - 17.00 WIB',
      bank_name: '',
      bank_account_number: '',
      bank_account_holder: '',
      bank_secondary: '',
      site_url: 'http://localhost:3000',
      qris_image: '',
      qris_merchant: '',
      qris_nmid: '',
      qris_mode: 'static',
      qris_note: '',
      legacy_payment_cleared: '1',
      promo_banner_active: '1',
      promo_banner_text: 'Promo Mahasiswa! Gunakan kode KETELABARU untuk diskon 10% atau pilih Paket Hemat 3 pcs hanya Rp40.000.',
      hero_card1_image: '/images/ketela-original.jpg',
      hero_card1_title: 'Varian Original',
      hero_card1_badge: 'Gurih Manis',
      hero_card2_image: '/images/ketela-pedas.jpg',
      hero_card2_title: 'Varian Pedas',
      hero_card2_badge: 'Balado Nampol',
    };
    for (const [k, v] of Object.entries(defaultSettings)) {
      insertSetting.run(k, v);
    }

    // 13. Initial Notifications
    const insertNotif = db.prepare(`
      INSERT INTO notifications (recipient_role, customer_id, order_id, title, message, type, is_read)
      VALUES (?, ?, ?, ?, ?, ?, 0)
    `);
    insertNotif.run(
      'admin', null, ord3Id,
      'Ulasan Baru Menunggu Moderasi',
      'Rizky Pratama mengirim ulasan untuk pesanan KK-DEMO-003. Silakan tinjau di menu Ulasan.',
      'review'
    );
    insertNotif.run(
      'customer', cust1, ord2Id,
      'Pesanan KK-DEMO-002 Selesai',
      'Terima kasih telah berbelanja di KETELA KITA! Anda dapat memberikan ulasan pada pesanan ini.',
      'order'
    );
  });
}

if (require.main === module) {
  const reset = process.argv.includes('--reset');
  initDatabase({ reset });
  console.log('Database KETELA KITA siap digunakan.');
}

module.exports = { initDatabase };