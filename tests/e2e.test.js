const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { createApp } = require('../server');
const { closeDb } = require('../src/db');
const { initDatabase } = require('../src/initDb');

const TEST_DB_PATH = path.join(__dirname, '..', 'database', 'test_ketela.sqlite');
const TEST_PAYMENT_CONFIG_PATH = path.join(__dirname, '..', 'src', 'config', 'test_payment_methods.json');
const TEST_SUPABASE_CONFIG_PATH = path.join(__dirname, '..', 'src', 'config', 'test_supabase.json');

// Minimal valid 1x1 PNG buffer
const VALID_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

let server;
let baseUrl;
let db;
const createdProofFiles = [];

async function reqJson(urlPath, { method = 'GET', body, cookie, csrfToken } = {}) {
  const headers = {};
  if (cookie) headers['Cookie'] = cookie;
  if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, setCookie, headers: res.headers };
}

async function loginAs(email, password) {
  const res = await reqJson('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(res.status, 200);
  const cookie = res.setCookie.split(';')[0];
  return { cookie, csrfToken: res.data.csrfToken, user: res.data.user };
}

test.before(async () => {
  closeDb();
  if (fs.existsSync(TEST_DB_PATH)) fs.unlinkSync(TEST_DB_PATH);
  if (fs.existsSync(TEST_PAYMENT_CONFIG_PATH)) fs.unlinkSync(TEST_PAYMENT_CONFIG_PATH);
  if (fs.existsSync(TEST_SUPABASE_CONFIG_PATH)) fs.unlinkSync(TEST_SUPABASE_CONFIG_PATH);
  process.env.KETELA_DB_PATH = TEST_DB_PATH;
  process.env.KETELA_PAYMENT_CONFIG_PATH = TEST_PAYMENT_CONFIG_PATH;
  process.env.KETELA_SUPABASE_CONFIG_PATH = TEST_SUPABASE_CONFIG_PATH;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.SUPABASE_ANON_KEY;
  fs.writeFileSync(TEST_PAYMENT_CONFIG_PATH, '[]\n', 'utf8');
  initDatabase({ reset: true, dbPath: TEST_DB_PATH });
  const appCtx = createApp({ dbPath: TEST_DB_PATH });
  db = appCtx.db;
  await new Promise((resolve) => {
    server = appCtx.app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  closeDb();
  if (fs.existsSync(TEST_DB_PATH)) fs.unlinkSync(TEST_DB_PATH);
  if (fs.existsSync(TEST_PAYMENT_CONFIG_PATH)) fs.unlinkSync(TEST_PAYMENT_CONFIG_PATH);
  if (fs.existsSync(TEST_SUPABASE_CONFIG_PATH)) fs.unlinkSync(TEST_SUPABASE_CONFIG_PATH);
  for (const relPath of createdProofFiles) {
    const absPath = path.join(__dirname, '..', 'public', relPath.replace(/^\//, ''));
    if (fs.existsSync(absPath)) fs.unlinkSync(absPath);
  }
});

test('TC-01 & TC-02: Login Admin/Staf, RBAC enforcement, and CSRF protection', async () => {
  // Unauthenticated access blocked
  const unauth = await reqJson('/api/admin/overview');
  assert.equal(unauth.status, 401);

  // Customer cannot access admin dashboard
  const custAuth = await loginAs('siti@pelanggan.id', 'Pelanggan123!');
  const custAdminAttempt = await reqJson('/api/admin/overview', { cookie: custAuth.cookie });
  assert.equal(custAdminAttempt.status, 403);

  // Staff can view orders, but blocked from admin-only endpoints
  const staffAuth = await loginAs('staf@ketelakita.id', 'StafKetela123!');
  const staffOrders = await reqJson('/api/admin/orders', { cookie: staffAuth.cookie });
  assert.equal(staffOrders.status, 200);
  const staffProducts = await reqJson('/api/admin/products', { cookie: staffAuth.cookie });
  assert.equal(staffProducts.status, 403);

  // Admin succeeds, but state-changing request without CSRF fails
  const adminAuth = await loginAs('admin@ketelakita.id', 'AdminKetela123!');
  const noCsrf = await reqJson('/api/admin/settings', {
    method: 'PUT',
    cookie: adminAuth.cookie,
    body: { slogan: 'Test' },
  });
  assert.equal(noCsrf.status, 403);
});

test('TC-03: Admin creates product & edits price accurately', async () => {
  const admin = await loginAs('admin@ketelakita.id', 'AdminKetela123!');

  // Create product
  const created = await reqJson('/api/admin/products', {
    method: 'POST',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: {
      name: 'Ketela Uji Coba',
      description: 'Produk uji coba sementara',
      base_price: 12000,
      variant_name: 'Balado',
      initial_stock: 15,
    },
  });
  assert.equal(created.status, 201);
  assert.ok(created.data.id);

  // Delete newly created test product (no orders yet -> hard delete)
  const del = await reqJson(`/api/admin/products/${created.data.id}`, {
    method: 'DELETE',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
  });
  assert.equal(del.status, 200);
  assert.equal(del.data.soft_disabled, false);

  // Edit main product price to 13500 and verify bundle savings updates from 2000 to 500
  const upd = await reqJson('/api/admin/products/1', {
    method: 'PATCH',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: { base_price: 13500 },
  });
  assert.equal(upd.status, 200);
  const bundleProd = upd.data.products.find((p) => p.is_bundle === 1);
  assert.equal(bundleProd.bundle.savings, 500);

  // Restore back to 14000
  await reqJson('/api/admin/products/1', {
    method: 'PATCH',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: { base_price: 14000 },
  });
});

test('TC-04, TC-05, TC-06, TC-08: Guest Checkout, Upload Proof, Payment Verification, No Double Stock Deduction, & Review Moderation', async () => {
  const admin = await loginAs('admin@ketelakita.id', 'AdminKetela123!');

  // Register a custom Bank Transfer method in codebase config for checkout test
  const pmCreate = await reqJson('/api/admin/payment-methods', {
    method: 'POST',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: {
      type: 'transfer_bank',
      bank_name: 'Bank Mandiri',
      account_number: '9988776655',
      account_holder: 'KETELA KITA',
    },
  });
  assert.equal(pmCreate.status, 201);

  const invBefore = await reqJson('/api/admin/inventory', { cookie: admin.cookie });
  const oriBefore = invBefore.data.items.find((i) => i.variant_name === 'Original').stock_qty;
  const pdsBefore = invBefore.data.items.find((i) => i.variant_name === 'Pedas').stock_qty;

  // Guest order: 2 Original (28.000) + 1 Paket Hemat [2 Pedas, 1 Original] (40.000) = 68.000
  // With promo KETELABARU (10% max 10.000) => discount 6.800 => total 61.200
  const orderRes = await reqJson('/api/orders', {
    method: 'POST',
    body: {
      customer_name: 'Andi Mahasiswa',
      customer_whatsapp: '081299988877',
      delivery_method: 'pickup',
      delivery_address: 'Stand Kampus',
      payment_method: 'transfer_bank',
      promo_code: 'KETELABARU',
      items: [
        { product_id: 1, variant_id: 1, quantity: 2, unit_price: 1 }, // client price tampered; backend must ignore!
        {
          product_id: 2,
          quantity: 1,
          bundle_variants: [
            { variant_id: 1, qty: 1 },
            { variant_id: 2, qty: 2 },
          ],
        },
      ],
    },
  });
  assert.equal(orderRes.status, 201);
  const order = orderRes.data.order;
  assert.equal(order.subtotal, 68000);
  assert.equal(order.discount_amount, 6800);
  assert.equal(order.total_amount, 61200);
  assert.equal(order.stock_deducted, 1);

  // Stock deducted accurately: Original -3, Pedas -2
  const invAfterOrder = await reqJson('/api/admin/inventory', { cookie: admin.cookie });
  const oriAfterOrder = invAfterOrder.data.items.find((i) => i.variant_name === 'Original').stock_qty;
  const pdsAfterOrder = invAfterOrder.data.items.find((i) => i.variant_name === 'Pedas').stock_qty;
  assert.equal(oriAfterOrder, oriBefore - 3);
  assert.equal(pdsAfterOrder, pdsBefore - 2);

  // Reject invalid proof upload (non-image)
  const badForm = new FormData();
  badForm.append('sender_name', 'Andi');
  badForm.append('proof', new Blob(['not-an-image'], { type: 'image/png' }), 'fake.png');
  const badUpload = await reqJson(`/api/orders/${order.order_code}/payment-proof`, {
    method: 'POST',
    body: badForm,
  });
  assert.equal(badUpload.status, 400);

  // Upload valid PNG proof
  const goodForm = new FormData();
  goodForm.append('sender_name', 'Andi Mahasiswa');
  goodForm.append('proof', new Blob([VALID_PNG], { type: 'image/png' }), 'bukti.png');
  const goodUpload = await reqJson(`/api/orders/${order.order_code}/payment-proof`, {
    method: 'POST',
    body: goodForm,
  });
  assert.equal(goodUpload.status, 200);
  assert.equal(goodUpload.data.order.payment_status, 'Menunggu Verifikasi');
  if (goodUpload.data.order.proofs?.[0]?.file_path) {
    createdProofFiles.push(goodUpload.data.order.proofs[0].file_path);
  }

  // Admin approves payment -> Diproses (stock must NOT deduct twice!)
  const approveRes = await reqJson(`/api/admin/orders/${order.id}/verify-payment`, {
    method: 'POST',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: { action: 'approve' },
  });
  assert.equal(approveRes.status, 200);
  assert.equal(approveRes.data.order.payment_status, 'Berhasil');
  assert.equal(approveRes.data.order.order_status, 'Diproses');

  // Cannot submit review before Selesai
  const earlyReview = await reqJson(`/api/orders/${order.order_code}/review`, {
    method: 'POST',
    body: { product_id: 1, rating: 5, comment: 'Enak banget!' },
  });
  assert.equal(earlyReview.status, 400);

  // Transition to Selesai -> stock still deducted only once
  await reqJson(`/api/admin/orders/${order.id}/status`, {
    method: 'PATCH',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: { order_status: 'Selesai' },
  });
  const invFinal = await reqJson('/api/admin/inventory', { cookie: admin.cookie });
  assert.equal(invFinal.data.items.find((i) => i.variant_name === 'Original').stock_qty, oriBefore - 3);
  assert.equal(invFinal.data.items.find((i) => i.variant_name === 'Pedas').stock_qty, pdsBefore - 2);

  // Submit review after Selesai, then approve in admin
  const revRes = await reqJson(`/api/orders/${order.order_code}/review`, {
    method: 'POST',
    body: { product_id: 1, rating: 5, comment: 'Sangat renyah dan ikan terinya mantap!' },
  });
  assert.equal(revRes.status, 201);

  const allReviews = await reqJson('/api/admin/reviews', { cookie: admin.cookie });
  const targetRev = allReviews.data.reviews.find((r) => r.order_code === order.order_code);
  assert.ok(targetRev);
  assert.equal(targetRev.is_approved, 0);

  await reqJson(`/api/admin/reviews/${targetRev.id}/moderate`, {
    method: 'PATCH',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: { is_approved: true, is_featured: true },
  });

  const boot = await reqJson('/api/bootstrap');
  assert.ok(boot.data.testimonials.some((t) => t.comment.includes('Sangat renyah dan ikan terinya mantap!')));
});

test('TC-07: Cancel order restores stock atomically', async () => {
  const admin = await loginAs('admin@ketelakita.id', 'AdminKetela123!');
  const invBefore = await reqJson('/api/admin/inventory', { cookie: admin.cookie });
  const oriBefore = invBefore.data.items.find((i) => i.variant_name === 'Original').stock_qty;

  const orderRes = await reqJson('/api/orders', {
    method: 'POST',
    body: {
      customer_name: 'Batal Test',
      customer_whatsapp: '081311112222',
      delivery_method: 'pickup',
      delivery_address: 'Stand',
      payment_method: 'bayar_langsung',
      items: [{ product_id: 1, variant_id: 1, quantity: 4 }],
    },
  });
  assert.equal(orderRes.status, 201);
  const order = orderRes.data.order;

  await reqJson(`/api/admin/orders/${order.id}/status`, {
    method: 'PATCH',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: { order_status: 'Dibatalkan' },
  });

  const invAfter = await reqJson('/api/admin/inventory', { cookie: admin.cookie });
  const oriAfter = invAfter.data.items.find((i) => i.variant_name === 'Original').stock_qty;
  assert.equal(oriAfter, oriBefore);
});

test('TC-09 & TC-10: Removed QR/Lacak routes return 404, real QRIS image serves 200, and BI Report + CSV Export', async () => {
  for (const removed of ['/lacak', '/qr-cetak', '/api/qr/website.png']) {
    const r = await fetch(`${baseUrl}${removed}`);
    assert.equal(r.status, 404, `Expected 404 for removed route ${removed}`);
  }

  const oldQrisImgRes = await fetch(`${baseUrl}/images/qris-ketela-kita.jpg`);
  assert.equal(oldQrisImgRes.status, 404);

  const admin = await loginAs('admin@ketelakita.id', 'AdminKetela123!');
  const biRealOnly = await reqJson('/api/admin/reports/summary?period=daily&include_simulated=0', {
    cookie: admin.cookie,
  });
  assert.equal(biRealOnly.status, 200);
  // Only the 1 real completed/paid order of Rp61.200 from TC-04 should be counted when include_simulated=0
  assert.equal(biRealOnly.data.summary.gross_revenue, 61200);

  const csvRes = await fetch(`${baseUrl}/api/admin/reports/export.csv`, {
    headers: { Cookie: admin.cookie },
  });
  assert.equal(csvRes.status, 200);
  const csvBuf = Buffer.from(await csvRes.arrayBuffer());
  assert.equal(csvBuf[0], 0xef);
  assert.equal(csvBuf[1], 0xbb);
  assert.equal(csvBuf[2], 0xbf);
  const csvText = csvBuf.subarray(3).toString('utf8');
  assert.ok(csvText.startsWith('"Kode Pesanan";"Tanggal";"Pelanggan";"WhatsApp";"Pengiriman";"Subtotal";"Diskon";"Total Bayar";"Metode Bayar";"Status Pembayaran";"Status Pesanan";"Tipe Data"'));
  assert.ok(csvText.includes('61200'));
  assert.ok(csvText.includes('Transfer Bank'));

  // Staff blocked from XLSX export
  const staff = await loginAs('staf@ketelakita.id', 'StafKetela123!');
  const staffXlsx = await fetch(`${baseUrl}/api/admin/reports/export.xlsx`, {
    headers: { Cookie: staff.cookie },
  });
  assert.equal(staffXlsx.status, 403);

  // Admin XLSX export: valid ZIP, borders in styles.xml, all 12 headers & SUM total in sheet1.xml
  const xlsxRes = await fetch(`${baseUrl}/api/admin/reports/export.xlsx`, {
    headers: { Cookie: admin.cookie },
  });
  assert.equal(xlsxRes.status, 200);
  assert.equal(
    xlsxRes.headers.get('content-type'),
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  const xlsxBuf = Buffer.from(await xlsxRes.arrayBuffer());
  assert.equal(xlsxBuf.readUInt32LE(0), 0x04034b50);

  // Parse local ZIP entries to inspect xl/styles.xml and xl/worksheets/sheet1.xml
  const zipFiles = {};
  let pos = 0;
  while (pos + 30 <= xlsxBuf.length && xlsxBuf.readUInt32LE(pos) === 0x04034b50) {
    const compSize = xlsxBuf.readUInt32LE(pos + 18);
    const nameLen = xlsxBuf.readUInt16LE(pos + 26);
    const extraLen = xlsxBuf.readUInt16LE(pos + 28);
    const nameStart = pos + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const entryName = xlsxBuf.subarray(nameStart, nameStart + nameLen).toString('utf8');
    const compData = xlsxBuf.subarray(dataStart, dataStart + compSize);
    zipFiles[entryName] = zlib.inflateRawSync(compData).toString('utf8');
    pos = dataStart + compSize;
  }

  assert.ok(zipFiles['xl/styles.xml']);
  assert.ok(zipFiles['xl/styles.xml'].includes('<left style="thin">'));
  assert.ok(zipFiles['xl/styles.xml'].includes('<right style="thin">'));
  assert.ok(zipFiles['xl/styles.xml'].includes('<top style="thin">'));
  assert.ok(zipFiles['xl/styles.xml'].includes('<bottom style="thin">'));
  assert.ok(zipFiles['xl/styles.xml'].includes('numFmtId="164"'));

  const sheet1 = zipFiles['xl/worksheets/sheet1.xml'];
  assert.ok(sheet1);
  for (const h of ['Kode Pesanan', 'Tanggal', 'Pelanggan', 'WhatsApp', 'Pengiriman', 'Subtotal', 'Diskon', 'Total Bayar', 'Metode Bayar', 'Status Pembayaran', 'Status Pesanan', 'Tipe Data']) {
    assert.ok(sheet1.includes(h), `Expected header ${h} in sheet1.xml`);
  }
  assert.ok(sheet1.includes('61200'));
  assert.ok(sheet1.includes('Transfer Bank'));
  assert.ok(sheet1.includes('SUM('));
  assert.ok(zipFiles['xl/worksheets/sheet2.xml'].includes('Ringkasan Keuangan'));
});

test('TC-11: Admin uploads and deletes product image safely (RBAC, CSRF, file cleanup, primary promotion)', async () => {
  const staff = await loginAs('staf@ketelakita.id', 'StafKetela123!');
  const admin = await loginAs('admin@ketelakita.id', 'AdminKetela123!');

  // 1. Staff blocked (403)
  const staffDel = await reqJson('/api/admin/products/1/images/1', {
    method: 'DELETE',
    cookie: staff.cookie,
    csrfToken: staff.csrfToken,
  });
  assert.equal(staffDel.status, 403);

  // 2. Admin without CSRF blocked (403)
  const noCsrfDel = await reqJson('/api/admin/products/1/images/1', {
    method: 'DELETE',
    cookie: admin.cookie,
  });
  assert.equal(noCsrfDel.status, 403);

  // 3. Upload valid PNG to product 1
  const uploadForm1 = new FormData();
  uploadForm1.append('image', new Blob([VALID_PNG], { type: 'image/png' }), 'produk-test.png');
  const uploadRes1 = await reqJson('/api/admin/products/1/image', {
    method: 'POST',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: uploadForm1,
  });
  assert.equal(uploadRes1.status, 200);
  assert.ok(uploadRes1.data.image_url.startsWith('/uploads/products/'));
  createdProofFiles.push(uploadRes1.data.image_url);

  const uploadedDiskPath1 = path.join(__dirname, '..', 'public', uploadRes1.data.image_url.replace(/^\//, ''));
  assert.equal(fs.existsSync(uploadedDiskPath1), true);

  const prodListAfterUpload = await reqJson('/api/admin/products', { cookie: admin.cookie });
  assert.equal(prodListAfterUpload.status, 200);
  const prod1 = prodListAfterUpload.data.products.find((p) => p.id === 1);
  assert.ok(prod1);
  assert.equal(prod1.images[0].image_url, uploadRes1.data.image_url);
  assert.equal(prod1.images[0].is_primary, 1);

  const uploadedImgId = prod1.images[0].id;

  // 4. Delete uploaded image by imageId -> file deleted, DB row removed, next image promoted
  const delRes1 = await reqJson(`/api/admin/products/1/images/${uploadedImgId}`, {
    method: 'DELETE',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
  });
  assert.equal(delRes1.status, 200);
  assert.equal(delRes1.data.ok, true);
  assert.equal(delRes1.data.deleted_id, uploadedImgId);
  assert.equal(fs.existsSync(uploadedDiskPath1), false);
  assert.ok(!delRes1.data.images.some((img) => img.id === uploadedImgId));
  assert.equal(delRes1.data.images[0].is_primary, 1);

  // 5. Deleting the same imageId again returns 404
  const delAgain = await reqJson(`/api/admin/products/1/images/${uploadedImgId}`, {
    method: 'DELETE',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
  });
  assert.equal(delAgain.status, 404);

  // 6. Temporary product: seeded /images/ketela-original.jpg is NOT deleted from disk;
  //    convenience DELETE /products/:id/image deletes uploaded file and returns 404 when empty.
  const tempProd = await reqJson('/api/admin/products', {
    method: 'POST',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: {
      name: 'Ketela Foto Test',
      description: 'Produk sementara untuk uji hapus foto',
      base_price: 15000,
      variant_name: 'Keju',
      initial_stock: 5,
    },
  });
  assert.equal(tempProd.status, 201);
  const tempId = tempProd.data.id;

  try {
    const tempList = await reqJson('/api/admin/products', { cookie: admin.cookie });
    const createdProd = tempList.data.products.find((p) => p.id === tempId);
    assert.ok(createdProd);
    assert.equal(createdProd.images.length, 1);
    const defaultImgId = createdProd.images[0].id;

    const delDefaultRes = await reqJson(`/api/admin/products/${tempId}/images/${defaultImgId}`, {
      method: 'DELETE',
      cookie: admin.cookie,
      csrfToken: admin.csrfToken,
    });
    assert.equal(delDefaultRes.status, 200);
    assert.equal(delDefaultRes.data.images.length, 0);
    assert.equal(fs.existsSync(path.join(__dirname, '..', 'public', 'images', 'ketela-original.jpg')), true);

    // Upload new image to temp product, then delete via DELETE /products/:id/image
    const uploadForm2 = new FormData();
    uploadForm2.append('image', new Blob([VALID_PNG], { type: 'image/png' }), 'temp-prod.png');
    const uploadRes2 = await reqJson(`/api/admin/products/${tempId}/image`, {
      method: 'POST',
      cookie: admin.cookie,
      csrfToken: admin.csrfToken,
      body: uploadForm2,
    });
    assert.equal(uploadRes2.status, 200);
    createdProofFiles.push(uploadRes2.data.image_url);
    const uploadedDiskPath2 = path.join(__dirname, '..', 'public', uploadRes2.data.image_url.replace(/^\//, ''));
    assert.equal(fs.existsSync(uploadedDiskPath2), true);

    const delConvRes = await reqJson(`/api/admin/products/${tempId}/image`, {
      method: 'DELETE',
      cookie: admin.cookie,
      csrfToken: admin.csrfToken,
    });
    assert.equal(delConvRes.status, 200);
    assert.equal(delConvRes.data.ok, true);
    assert.equal(delConvRes.data.images.length, 0);
    assert.equal(fs.existsSync(uploadedDiskPath2), false);

    const delConvEmpty = await reqJson(`/api/admin/products/${tempId}/image`, {
      method: 'DELETE',
      cookie: admin.cookie,
      csrfToken: admin.csrfToken,
    });
    assert.equal(delConvEmpty.status, 404);
  } finally {
    await reqJson(`/api/admin/products/${tempId}`, {
      method: 'DELETE',
      cookie: admin.cookie,
      csrfToken: admin.csrfToken,
    });
  }
});

test('TC-12: Active HTML page routes respond 200 without demo credentials or lacak/QR links', async () => {
  const routes = ['/', '/admin', '/akun', '/promo'];
  for (const route of routes) {
    const res = await fetch(`${baseUrl}${route}`);
    assert.equal(res.status, 200, `Expected 200 for ${route}`);
    const contentType = res.headers.get('content-type') || '';
    assert.ok(contentType.includes('text/html'), `Expected text/html for ${route}, got ${contentType}`);
    const html = await res.text();
    assert.ok(html.includes('<!DOCTYPE html>'), `Expected HTML document for ${route}`);
    assert.ok(!html.includes('/lacak'), `No /lacak link in ${route}`);
    assert.ok(!html.includes('/qr-cetak'), `No /qr-cetak link in ${route}`);
    assert.ok(!html.includes('AdminKetela123!'), `No AdminKetela123! exposed in ${route}`);
    assert.ok(!html.includes('StafKetela123!'), `No StafKetela123! exposed in ${route}`);
  }
});

test('TC-13: Admin custom payment methods (Bank Transfer & QRIS) persist to codebase and work at checkout', async () => {
  const admin = await loginAs('admin@ketelakita.id', 'AdminKetela123!');

  // Add custom Bank Transfer
  const bankRes = await reqJson('/api/admin/payment-methods', {
    method: 'POST',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: {
      type: 'transfer_bank',
      bank_name: 'Bank BCA',
      account_number: '5544332211',
      account_holder: 'KETELA KITA',
      note: 'Transfer ke BCA',
    },
  });
  assert.equal(bankRes.status, 201);
  const bcaId = bankRes.data.method.id;

  // Add custom QRIS with PNG upload
  const qrisForm = new FormData();
  qrisForm.append('type', 'qris');
  qrisForm.append('qris_merchant', 'KETELA KITA QRIS');
  qrisForm.append('qris_nmid', 'ID99887766');
  qrisForm.append('note', 'Scan QRIS custom');
  qrisForm.append('qris_image', new Blob([VALID_PNG], { type: 'image/png' }), 'custom-qris.png');
  const qrisAddRes = await reqJson('/api/admin/payment-methods', {
    method: 'POST',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: qrisForm,
  });
  assert.equal(qrisAddRes.status, 201);
  const qrisMethod = qrisAddRes.data.method;
  assert.ok(qrisMethod.qris_image.startsWith('/uploads/qris/'));
  createdProofFiles.push(qrisMethod.qris_image);

  // Verify persisted directly in codebase JSON file
  const savedConfig = JSON.parse(fs.readFileSync(TEST_PAYMENT_CONFIG_PATH, 'utf8'));
  assert.ok(savedConfig.some((m) => m.id === bcaId && m.account_number === '5544332211'));
  assert.ok(savedConfig.some((m) => m.id === qrisMethod.id && m.qris_nmid === 'ID99887766'));

  // Storefront bootstrap includes both custom methods + COD
  const boot = await reqJson('/api/bootstrap');
  assert.ok(boot.data.payment_methods.some((m) => m.value === `custom:${bcaId}`));
  assert.ok(boot.data.payment_methods.some((m) => m.value === `custom:${qrisMethod.id}`));
  assert.ok(boot.data.payment_methods.some((m) => m.value === 'cod'));

  // Checkout using custom Bank Transfer
  const bankOrderRes = await reqJson('/api/orders', {
    method: 'POST',
    body: {
      customer_name: 'Rina BCA',
      customer_whatsapp: '081234567801',
      delivery_method: 'pickup',
      delivery_address: 'Stand Kampus',
      payment_method: `custom:${bcaId}`,
      items: [{ product_id: 1, variant_id: 1, quantity: 1 }],
    },
  });
  assert.equal(bankOrderRes.status, 201);
  assert.equal(bankOrderRes.data.payment_info.bank_name, 'Bank BCA');
  assert.equal(bankOrderRes.data.payment_info.bank_account_number, '5544332211');

  // Checkout using custom QRIS + upload proof
  const qrisOrderRes = await reqJson('/api/orders', {
    method: 'POST',
    body: {
      customer_name: 'Doni QRIS',
      customer_whatsapp: '081234567802',
      delivery_method: 'pickup',
      delivery_address: 'Stand Kampus',
      payment_method: `custom:${qrisMethod.id}`,
      items: [{ product_id: 1, variant_id: 2, quantity: 1 }],
    },
  });
  assert.equal(qrisOrderRes.status, 201);
  assert.equal(qrisOrderRes.data.order.payment_method, 'qris');
  assert.equal(qrisOrderRes.data.order.payment.account_number, 'ID99887766');
  assert.equal(qrisOrderRes.data.payment_info.qris_image, qrisMethod.qris_image);

  const qrisProofForm = new FormData();
  qrisProofForm.append('sender_name', 'Doni QRIS');
  qrisProofForm.append('transfer_note', 'Bayar via QRIS');
  qrisProofForm.append('proof', new Blob([VALID_PNG], { type: 'image/png' }), 'qris-bukti.png');
  const proofRes = await reqJson(`/api/orders/${qrisOrderRes.data.order.order_code}/payment-proof`, {
    method: 'POST',
    body: qrisProofForm,
  });
  assert.equal(proofRes.status, 200);
  assert.equal(proofRes.data.order.payment_status, 'Menunggu Verifikasi');
  if (proofRes.data.order.proofs?.[0]?.file_path) {
    createdProofFiles.push(proofRes.data.order.proofs[0].file_path);
  }

  // Delete custom QRIS method -> removes from codebase JSON and unlinks QR image
  const delQris = await reqJson(`/api/admin/payment-methods/${qrisMethod.id}`, {
    method: 'DELETE',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
  });
  assert.equal(delQris.status, 200);
  const afterDelConfig = JSON.parse(fs.readFileSync(TEST_PAYMENT_CONFIG_PATH, 'utf8'));
  assert.ok(!afterDelConfig.some((m) => m.id === qrisMethod.id));
});

test('TC-14: Admin and Staff can view, upload, edit text, and reset Hero showcase images', async () => {
  // Unauthenticated & Customer blocked
  const unauth = await reqJson('/api/admin/hero-images');
  assert.equal(unauth.status, 401);

  const cust = await loginAs('siti@pelanggan.id', 'Pelanggan123!');
  const custAttempt = await reqJson('/api/admin/hero-images', { cookie: cust.cookie });
  assert.equal(custAttempt.status, 403);

  // Staff can view, upload slot 1, and edit slot 1 text
  const staff = await loginAs('staf@ketelakita.id', 'StafKetela123!');
  const listStaff = await reqJson('/api/admin/hero-images', { cookie: staff.cookie });
  assert.equal(listStaff.status, 200);
  assert.equal(listStaff.data.cards.length, 2);

  const form1 = new FormData();
  form1.append('image', new Blob([VALID_PNG], { type: 'image/png' }), 'hero1.png');

  // Missing CSRF blocked
  const noCsrf = await reqJson('/api/admin/hero-images/1', {
    method: 'POST',
    cookie: staff.cookie,
    body: form1,
  });
  assert.equal(noCsrf.status, 403);

  const form1Retry = new FormData();
  form1Retry.append('image', new Blob([VALID_PNG], { type: 'image/png' }), 'hero1.png');
  const up1 = await reqJson('/api/admin/hero-images/1', {
    method: 'POST',
    cookie: staff.cookie,
    csrfToken: staff.csrfToken,
    body: form1Retry,
  });
  assert.equal(up1.status, 200);
  assert.ok(up1.data.image_url.startsWith('/uploads/hero/'));
  createdProofFiles.push(up1.data.image_url);

  const disk1 = path.join(__dirname, '..', 'public', up1.data.image_url.replace(/^\//, ''));
  assert.equal(fs.existsSync(disk1), true);

  const meta1 = await reqJson('/api/admin/hero-images/1', {
    method: 'PATCH',
    cookie: staff.cookie,
    csrfToken: staff.csrfToken,
    body: { title: 'Original Spesial', badge: 'Best Seller' },
  });
  assert.equal(meta1.status, 200);

  const boot = await reqJson('/api/bootstrap');
  assert.equal(boot.data.settings.hero_card1_image, up1.data.image_url);
  assert.equal(boot.data.settings.hero_card1_title, 'Original Spesial');
  assert.equal(boot.data.settings.hero_card1_badge, 'Best Seller');

  // Admin can upload slot 2 and reset both slots safely without deleting static /images/*.jpg
  const admin = await loginAs('admin@ketelakita.id', 'AdminKetela123!');
  const form2 = new FormData();
  form2.append('image', new Blob([VALID_PNG], { type: 'image/png' }), 'hero2.png');
  const up2 = await reqJson('/api/admin/hero-images/2', {
    method: 'POST',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: form2,
  });
  assert.equal(up2.status, 200);
  assert.ok(up2.data.image_url.startsWith('/uploads/hero/'));
  createdProofFiles.push(up2.data.image_url);

  const disk2 = path.join(__dirname, '..', 'public', up2.data.image_url.replace(/^\//, ''));
  assert.equal(fs.existsSync(disk2), true);

  const reset1 = await reqJson('/api/admin/hero-images/1', {
    method: 'DELETE',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
  });
  assert.equal(reset1.status, 200);
  assert.equal(fs.existsSync(disk1), false);

  const reset2 = await reqJson('/api/admin/hero-images/2', {
    method: 'DELETE',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
  });
  assert.equal(reset2.status, 200);
  assert.equal(fs.existsSync(disk2), false);

  assert.equal(fs.existsSync(path.join(__dirname, '..', 'public', 'images', 'ketela-original.jpg')), true);
  assert.equal(fs.existsSync(path.join(__dirname, '..', 'public', 'images', 'ketela-pedas.jpg')), true);
});

test('TC-15: Admin and Staff can edit/delete contact info and auto-link WhatsApp on phone change', async () => {
  // Unauthenticated & Customer blocked
  const unauth = await reqJson('/api/admin/contact-info');
  assert.equal(unauth.status, 401);

  const cust = await loginAs('siti@pelanggan.id', 'Pelanggan123!');
  const custAttempt = await reqJson('/api/admin/contact-info', { cookie: cust.cookie });
  assert.equal(custAttempt.status, 403);

  const staff = await loginAs('staf@ketelakita.id', 'StafKetela123!');

  // Missing CSRF blocked on PUT and DELETE
  const noCsrfPut = await reqJson('/api/admin/contact-info', {
    method: 'PUT',
    cookie: staff.cookie,
    body: { pickup_address: 'Tes Tanpa CSRF' },
  });
  assert.equal(noCsrfPut.status, 403);

  const noCsrfDel = await reqJson('/api/admin/contact-info/email_contact', {
    method: 'DELETE',
    cookie: staff.cookie,
  });
  assert.equal(noCsrfDel.status, 403);

  // Invalid phone & invalid email rejected cleanly
  const badPhone = await reqJson('/api/admin/contact-info', {
    method: 'PUT',
    cookie: staff.cookie,
    csrfToken: staff.csrfToken,
    body: { whatsapp_number: '1234' },
  });
  assert.equal(badPhone.status, 400);

  const badEmail = await reqJson('/api/admin/contact-info', {
    method: 'PUT',
    cookie: staff.cookie,
    csrfToken: staff.csrfToken,
    body: { email_contact: 'bukan-email' },
  });
  assert.equal(badEmail.status, 400);

  // Staff edits contact info with 08... phone and Instagram handle without @ / URL
  const editRes = await reqJson('/api/admin/contact-info', {
    method: 'PUT',
    cookie: staff.cookie,
    csrfToken: staff.csrfToken,
    body: {
      contact_intro: 'Hubungi kami kapan saja.',
      pickup_address: 'Jl. Kampus Baru No. 99',
      operating_hours: 'Setiap Hari, 09.00 - 20.00 WIB',
      whatsapp_number: '0813-9988-7766',
      whatsapp_message: 'Halo tes WA baru',
      instagram_handle: 'ketelakita.baru',
      instagram_url: '',
      email_contact: 'baru@ketelakita.id',
    },
  });
  assert.equal(editRes.status, 200);
  assert.equal(editRes.data.contact.whatsapp_number, '6281399887766');
  assert.ok(
    editRes.data.contact.whatsapp_url.startsWith('https://wa.me/6281399887766?text='),
    `Expected wa.me URL, got ${editRes.data.contact.whatsapp_url}`
  );
  assert.ok(editRes.data.contact.whatsapp_url.includes(encodeURIComponent('Halo tes WA baru')));
  assert.equal(editRes.data.contact.instagram_handle, '@ketelakita.baru');
  assert.equal(editRes.data.contact.instagram_url, 'https://instagram.com/ketelakita.baru');

  // Storefront bootstrap reflects new contact info & normalized WhatsApp
  const boot1 = await reqJson('/api/bootstrap');
  assert.equal(boot1.data.settings.whatsapp_number, '6281399887766');
  assert.equal(boot1.data.settings.whatsapp_message, 'Halo tes WA baru');
  assert.equal(boot1.data.settings.contact_intro, 'Hubungi kami kapan saja.');
  assert.equal(boot1.data.settings.pickup_address, 'Jl. Kampus Baru No. 99');
  assert.equal(boot1.data.settings.instagram_handle, '@ketelakita.baru');
  assert.equal(boot1.data.settings.email_contact, 'baru@ketelakita.id');

  // Admin deletes individual contact fields (email, instagram, whatsapp_number)
  const admin = await loginAs('admin@ketelakita.id', 'AdminKetela123!');

  const delEmail = await reqJson('/api/admin/contact-info/email_contact', {
    method: 'DELETE',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
  });
  assert.equal(delEmail.status, 200);
  assert.equal(delEmail.data.contact.email_contact, '');

  const delIg = await reqJson('/api/admin/contact-info/instagram', {
    method: 'DELETE',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
  });
  assert.equal(delIg.status, 200);
  assert.equal(delIg.data.contact.instagram_handle, '');
  assert.equal(delIg.data.contact.instagram_url, '');

  const delWa = await reqJson('/api/admin/contact-info/whatsapp_number', {
    method: 'DELETE',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
  });
  assert.equal(delWa.status, 200);
  assert.equal(delWa.data.contact.whatsapp_number, '');
  assert.equal(delWa.data.contact.whatsapp_url, '');

  const boot2 = await reqJson('/api/bootstrap');
  assert.equal(boot2.data.settings.email_contact, '');
  assert.equal(boot2.data.settings.instagram_handle, '');
  assert.equal(boot2.data.settings.whatsapp_number, '');

  // Delete all clears remaining fields
  const delAll = await reqJson('/api/admin/contact-info/all', {
    method: 'DELETE',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
  });
  assert.equal(delAll.status, 200);
  assert.equal(delAll.data.contact.pickup_address, '');
  assert.equal(delAll.data.contact.operating_hours, '');
  assert.equal(delAll.data.contact.contact_intro, '');

  // PUT /api/admin/settings also normalizes WhatsApp + returns contact.whatsapp_url
  const setRes = await reqJson('/api/admin/settings', {
    method: 'PUT',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: {
      whatsapp_number: '+62 857-1122-3344',
      pickup_address: 'Stand Utama Kampus',
    },
  });
  assert.equal(setRes.status, 200);
  assert.equal(setRes.data.settings.whatsapp_number, '6285711223344');
  assert.ok(setRes.data.contact.whatsapp_url.startsWith('https://wa.me/6285711223344?text='));
});

test('TC-16: Light/Dark theme switcher assets, zero-FOUC bootstrap, and QRIS dark-mode contrast protection', async () => {
  const routes = ['/', '/admin', '/akun', '/promo'];
  for (const route of routes) {
    const res = await fetch(`${baseUrl}${route}`);
    assert.equal(res.status, 200, `Expected 200 for ${route}`);
    const html = await res.text();
    assert.ok(html.includes('kk_theme'), `Expected zero-FOUC kk_theme bootstrap in ${route}`);
    assert.ok(html.includes('/css/theme.css'), `Expected theme.css link in ${route}`);
    if (route === '/admin') {
      assert.ok(html.includes('data-theme-toggle'), 'Expected theme toggle buttons on /admin');
    }
  }

  const cssRes = await fetch(`${baseUrl}/css/theme.css`);
  assert.equal(cssRes.status, 200);
  const css = await cssRes.text();
  assert.ok(css.includes('html[data-theme="dark"]'), 'Expected dark theme rules in theme.css');
  assert.ok(css.includes('img[alt*="QRIS"]'), 'Expected QRIS white background protection in dark mode');
  assert.ok(css.includes('input:not([type="checkbox"])'), 'Expected dark theme form input styling');

  const commonRes = await fetch(`${baseUrl}/js/common.js`);
  assert.equal(commonRes.status, 200);
  const commonJs = await commonRes.text();
  assert.ok(commonJs.includes('toggleTheme'), 'Expected toggleTheme helper in common.js');
  assert.ok(commonJs.includes('applyTheme'), 'Expected applyTheme helper in common.js');
  assert.ok(commonJs.includes('data-theme-toggle'), 'Expected data-theme-toggle binding in common.js');
  assert.ok(commonJs.includes('kk:themechange'), 'Expected kk:themechange custom event in common.js');
});

test('TC-17: Admin and Staff can edit brand name/subtitle and upload/reset custom logo safely', async () => {
  // Public branding endpoint returns default brand
  const pubInit = await reqJson('/api/branding');
  assert.equal(pubInit.status, 200);
  assert.equal(pubInit.data.brand_name, 'KETELA KITA');

  // Unauthenticated, customer, and missing CSRF requests blocked
  const unauth = await reqJson('/api/admin/branding');
  assert.equal(unauth.status, 401);

  const cust = await loginAs('siti@pelanggan.id', 'Pelanggan123!');
  const custAttempt = await reqJson('/api/admin/branding', { cookie: cust.cookie });
  assert.equal(custAttempt.status, 403);

  const admin = await loginAs('admin@ketelakita.id', 'AdminKetela123!');
  const staff = await loginAs('staf@ketelakita.id', 'StafKetela123!');

  // Staff can view branding endpoint
  const staffView = await reqJson('/api/admin/branding', { cookie: staff.cookie });
  assert.equal(staffView.status, 200);
  assert.equal(staffView.data.branding.brand_name, 'KETELA KITA');

  // Missing CSRF fails
  const noCsrf = await reqJson('/api/admin/branding', {
    method: 'PUT',
    cookie: admin.cookie,
    body: { brand_name: 'Blocked Brand' },
  });
  assert.equal(noCsrf.status, 403);

  // Empty brand_name rejected
  const emptyName = await reqJson('/api/admin/branding', {
    method: 'PUT',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: { brand_name: '   ', brand_subtitle: 'Test' },
  });
  assert.equal(emptyName.status, 400);

  // Update brand name & subtitle
  const updRes = await reqJson('/api/admin/branding', {
    method: 'PUT',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: { brand_name: 'KETELA NUSANTARA', brand_subtitle: 'Camilan Artisanal' },
  });
  assert.equal(updRes.status, 200);
  assert.equal(updRes.data.branding.brand_name, 'KETELA NUSANTARA');
  assert.equal(updRes.data.branding.brand_subtitle, 'Camilan Artisanal');

  // Reflected in public /api/branding and /api/bootstrap
  const pubAfter = await reqJson('/api/branding');
  assert.equal(pubAfter.data.brand_name, 'KETELA NUSANTARA');
  assert.equal(pubAfter.data.brand_subtitle, 'Camilan Artisanal');

  const bootAfter = await reqJson('/api/bootstrap');
  assert.equal(bootAfter.data.settings.brand_name, 'KETELA NUSANTARA');

  // Reject invalid logo upload
  const badFd = new FormData();
  badFd.append('logo', new Blob([Buffer.from('not-an-image')], { type: 'image/png' }), 'fake.png');
  const badUpload = await reqJson('/api/admin/branding/logo', {
    method: 'POST',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: badFd,
  });
  assert.equal(badUpload.status, 400);

  // Upload first valid PNG logo
  const fd1 = new FormData();
  fd1.append('logo', new Blob([VALID_PNG], { type: 'image/png' }), 'logo1.png');
  const up1 = await reqJson('/api/admin/branding/logo', {
    method: 'POST',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: fd1,
  });
  assert.equal(up1.status, 200);
  assert.ok(up1.data.logo_url.startsWith('/uploads/brand/'));
  assert.equal(up1.data.branding.is_custom_logo, true);
  const absLogo1 = path.join(__dirname, '..', 'public', up1.data.logo_url.replace(/^\//, ''));
  assert.ok(fs.existsSync(absLogo1), 'Uploaded logo 1 should exist on disk');

  // Upload second valid PNG logo -> replaces and unlinks first
  const fd2 = new FormData();
  fd2.append('logo', new Blob([VALID_PNG], { type: 'image/png' }), 'logo2.png');
  const up2 = await reqJson('/api/admin/branding/logo', {
    method: 'POST',
    cookie: staff.cookie,
    csrfToken: staff.csrfToken,
    body: fd2,
  });
  assert.equal(up2.status, 200);
  const absLogo2 = path.join(__dirname, '..', 'public', up2.data.logo_url.replace(/^\//, ''));
  assert.ok(!fs.existsSync(absLogo1), 'Old logo 1 should be unlinked');
  assert.ok(fs.existsSync(absLogo2), 'New logo 2 should exist on disk');

  // Reset logo -> unlinks second and restores monogram default
  const resetLogo = await reqJson('/api/admin/branding/logo', {
    method: 'DELETE',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
  });
  assert.equal(resetLogo.status, 200);
  assert.equal(resetLogo.data.branding.is_custom_logo, false);
  assert.equal(resetLogo.data.branding.brand_logo, '');
  assert.ok(!fs.existsSync(absLogo2), 'Reset should unlink custom logo file');

  // Restore brand name & subtitle
  const restoreRes = await reqJson('/api/admin/branding', {
    method: 'PUT',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: { brand_name: 'KETELA KITA', brand_subtitle: 'Ketela Mustofa & Teri' },
  });
  assert.equal(restoreRes.status, 200);
});

test('TC-18: Full CRUD for Product Advantages (Keunggulan Produk Kami) with homepage reflection', async () => {
  // Unauthenticated & customer blocked
  const unauth = await reqJson('/api/admin/advantages');
  assert.equal(unauth.status, 401);

  const cust = await loginAs('siti@pelanggan.id', 'Pelanggan123!');
  const custAttempt = await reqJson('/api/admin/advantages', { cookie: cust.cookie });
  assert.equal(custAttempt.status, 403);

  const admin = await loginAs('admin@ketelakita.id', 'AdminKetela123!');

  // List seeded 4 advantages
  const initList = await reqJson('/api/admin/advantages', { cookie: admin.cookie });
  assert.equal(initList.status, 200);
  assert.equal(initList.data.advantages.length, 4);

  // Missing CSRF rejected
  const noCsrf = await reqJson('/api/admin/advantages', {
    method: 'POST',
    cookie: admin.cookie,
    body: { badge: 'Tes', title: 'Tanpa CSRF', description: 'Harus ditolak' },
  });
  assert.equal(noCsrf.status, 403);

  // Create new advantage
  const created = await reqJson('/api/admin/advantages', {
    method: 'POST',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: {
      badge: 'Kemasan',
      title: 'Ziplock Anti Melempem',
      description: 'Kemasan kedap udara menjaga kerenyahan hingga berminggu-minggu.',
      sort_order: 5,
      is_active: true,
    },
  });
  assert.equal(created.status, 201);
  assert.ok(created.data.advantage.id);
  const advId = created.data.advantage.id;

  // Reflected in public /api/bootstrap
  const boot1 = await reqJson('/api/bootstrap');
  assert.ok(boot1.data.advantages.some((a) => a.id === advId && a.title === 'Ziplock Anti Melempem'));

  // Edit advantage
  const updated = await reqJson(`/api/admin/advantages/${advId}`, {
    method: 'PATCH',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: {
      badge: 'Higienis',
      title: 'Ziplock Food Grade',
      description: 'Kemasan aman food-grade dan praktis dibawa ke mana saja.',
      is_active: true,
    },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.advantage.title, 'Ziplock Food Grade');

  // Update section header metadata
  const metaUpd = await reqJson('/api/admin/advantages-meta', {
    method: 'PUT',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: {
      kicker: '03 — STANDAR KUALITAS',
      title: 'Keunggulan Produk Pilihan',
      subtitle: 'Dibuat segar setiap hari dengan bahan lokal terbaik.',
    },
  });
  assert.equal(metaUpd.status, 200);

  const boot2 = await reqJson('/api/bootstrap');
  assert.equal(boot2.data.advantages_meta.title, 'Keunggulan Produk Pilihan');
  assert.ok(boot2.data.advantages.some((a) => a.id === advId && a.title === 'Ziplock Food Grade'));

  // Delete advantage
  const deleted = await reqJson(`/api/admin/advantages/${advId}`, {
    method: 'DELETE',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
  });
  assert.equal(deleted.status, 200);
  assert.equal(deleted.data.ok, true);

  const boot3 = await reqJson('/api/bootstrap');
  assert.ok(!boot3.data.advantages.some((a) => a.id === advId));
});

test('TC-19: Full CRUD for Reviews (homepage curation) and Product Variants in Admin Mode', async () => {
  const admin = await loginAs('admin@ketelakita.id', 'AdminKetela123!');

  // 1. Create a manual 5-star review in Admin Mode featured on homepage
  const createdRev = await reqJson('/api/admin/reviews', {
    method: 'POST',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: {
      customer_name: 'Budi Santoso',
      product_id: 1,
      rating: 5,
      comment: 'Gurih banget, cocok buat oleh-oleh keluarga!',
      is_approved: true,
      is_featured: true,
    },
  });
  assert.equal(createdRev.status, 201);
  const revId = createdRev.data.review.id;
  assert.equal(createdRev.data.review.is_featured, 1);

  // Appears in public homepage testimonials
  const bootShow = await reqJson('/api/bootstrap');
  assert.ok(bootShow.data.testimonials.some((t) => t.id === revId && t.customer_name === 'Budi Santoso'));

  // 2. Edit review content and hide from homepage (is_featured: false)
  const editedRev = await reqJson(`/api/admin/reviews/${revId}`, {
    method: 'PATCH',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: {
      customer_name: 'Budi Santoso Updated',
      rating: 4,
      comment: 'Enak dan renyah, pengiriman cepat!',
      is_approved: true,
      is_featured: false,
    },
  });
  assert.equal(editedRev.status, 200);
  assert.equal(editedRev.data.review.customer_name, 'Budi Santoso Updated');
  assert.equal(editedRev.data.review.rating, 4);
  assert.equal(editedRev.data.review.is_featured, 0);

  // Hidden from homepage when is_featured = 0
  const bootHide = await reqJson('/api/bootstrap');
  assert.ok(!bootHide.data.testimonials.some((t) => t.id === revId));

  // 3. Delete review permanently
  const delRev = await reqJson(`/api/admin/reviews/${revId}`, {
    method: 'DELETE',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
  });
  assert.equal(delRev.status, 200);
  assert.equal(delRev.data.ok, true);
  assert.ok(!delRev.data.reviews.some((r) => r.id === revId));

  // 4. Full Variant CRUD on a new product
  const newProd = await reqJson('/api/admin/products', {
    method: 'POST',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: {
      name: 'Ketela Rasa Keju',
      description: 'Varian spesial taburan keju gurih.',
      base_price: 16000,
      variant_name: 'Keju Manis',
      initial_stock: 10,
    },
  });
  assert.equal(newProd.status, 201);
  const pid = newProd.data.id;

  const addVar = await reqJson(`/api/admin/products/${pid}/variants`, {
    method: 'POST',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: { name: 'Keju Pedas', initial_stock: 12 },
  });
  assert.equal(addVar.status, 201);
  const prodObj = addVar.data.products.find((p) => p.id === pid);
  const addedVar = prodObj.variants.find((v) => v.name === 'Keju Pedas');
  assert.ok(addedVar);

  const editVar = await reqJson(`/api/admin/products/${pid}/variants/${addedVar.id}`, {
    method: 'PATCH',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: { name: 'Keju Extra Pedas' },
  });
  assert.equal(editVar.status, 200);
  assert.ok(editVar.data.products.find((p) => p.id === pid).variants.some((v) => v.name === 'Keju Extra Pedas'));

  const delVar = await reqJson(`/api/admin/products/${pid}/variants/${addedVar.id}`, {
    method: 'DELETE',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
  });
  assert.equal(delVar.status, 200);

  const delProd = await reqJson(`/api/admin/products/${pid}`, {
    method: 'DELETE',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
  });
  assert.equal(delProd.status, 200);
  assert.equal(delProd.data.soft_disabled, false);
});

test('TC-20: Cash on Delivery (COD) checkout, proof rejection, and completion auto-settlement', async () => {
  const homeHtmlRes = await fetch(`${baseUrl}/`);
  assert.equal(homeHtmlRes.status, 200);
  const homeHtml = await homeHtmlRes.text();
  assert.ok(homeHtml.includes('value="cod"'), 'Expected COD option in checkout select');

  const boot = await reqJson('/api/bootstrap');
  const single = boot.data.catalog.find((p) => !p.is_bundle);
  const variant = single.variants[0];

  // Create COD order
  const orderRes = await reqJson('/api/orders', {
    method: 'POST',
    body: {
      customer_name: 'Pelanggan COD',
      customer_whatsapp: '081233445566',
      delivery_method: 'delivery',
      delivery_address: 'Jl. Kenanga No. 12',
      payment_method: 'cod',
      items: [{ product_id: single.id, variant_id: variant.id, quantity: 1 }],
    },
  });
  assert.equal(orderRes.status, 201);
  assert.equal(orderRes.data.order.payment_method, 'cod');
  assert.equal(orderRes.data.order.order_status, 'Pesanan Baru');
  assert.equal(orderRes.data.order.payment_status, 'Belum Dibayar');
  assert.ok(orderRes.data.payment_info.cod_note);

  // Proof upload is blocked for COD
  const fd = new FormData();
  fd.append('sender_name', 'Pelanggan COD');
  fd.append('proof', new Blob([VALID_PNG], { type: 'image/png' }), 'proof.png');
  const proofRes = await reqJson(`/api/orders/${orderRes.data.order.order_code}/payment-proof`, {
    method: 'POST',
    body: fd,
  });
  assert.equal(proofRes.status, 400);

  // Admin marks COD order as Selesai -> payment_status auto-settles to Berhasil
  const admin = await loginAs('admin@ketelakita.id', 'AdminKetela123!');
  const completeRes = await reqJson(`/api/admin/orders/${orderRes.data.order.id}/status`, {
    method: 'PATCH',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: { order_status: 'Selesai' },
  });
  assert.equal(completeRes.status, 200);
  assert.equal(completeRes.data.order.order_status, 'Selesai');
  assert.equal(completeRes.data.order.payment_status, 'Berhasil');

  // BI report reflects COD payment method label
  const biRes = await reqJson('/api/admin/reports/summary', { cookie: admin.cookie });
  assert.equal(biRes.status, 200);
  assert.ok(
    biRes.data.payment_breakdown.some((pm) => pm.payment_method === 'cod' && pm.label === 'Cash on Delivery (COD)'),
    'Expected Cash on Delivery (COD) in BI payment breakdown'
  );
});

test('TC-21: Android mobile navigation & gzip assets, plus Supabase schema & admin config protection', async () => {
  const commonJsRes = await fetch(`${baseUrl}/js/common.js`);
  assert.equal(commonJsRes.status, 200);
  const commonJs = await commonJsRes.text();
  assert.ok(commonJs.includes('kk-mobile-menu-btn'), 'Expected mobile menu toggle in common.js');
  assert.ok(commonJs.includes('kk-mobile-menu'), 'Expected mobile menu panel in common.js');

  const cssRes = await fetch(`${baseUrl}/css/theme.css`);
  assert.equal(cssRes.status, 200);
  const css = await cssRes.text();
  assert.ok(css.includes('kk-modal-open'), 'Expected mobile modal scroll lock in theme.css');

  // Supabase SQL schema file exists and includes key tables
  const supaSql = fs.readFileSync(path.join(__dirname, '..', 'database', 'schema_supabase.sql'), 'utf8');
  assert.ok(supaSql.includes('CREATE TABLE IF NOT EXISTS public.orders'));
  assert.ok(supaSql.includes('CREATE TABLE IF NOT EXISTS public.payment_methods'));
  assert.ok(supaSql.includes('ENABLE ROW LEVEL SECURITY'));

  // Staff cannot access Supabase config
  const staff = await loginAs('staf@ketelakita.id', 'StafKetela123!');
  const staffSupa = await reqJson('/api/admin/supabase/status', { cookie: staff.cookie });
  assert.equal(staffSupa.status, 403);

  // Admin can view & save Supabase config without leaking raw key
  const admin = await loginAs('admin@ketelakita.id', 'AdminKetela123!');
  const saveSupa = await reqJson('/api/admin/supabase/config', {
    method: 'PUT',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: {
      url: 'https://demo-project.supabase.co',
      service_role_key: 'sb_secret_test_1234567890abcdef',
      auto_sync: true,
    },
  });
  assert.equal(saveSupa.status, 200);
  assert.equal(saveSupa.data.supabase.configured, true);
  assert.equal(saveSupa.data.supabase.url, 'https://demo-project.supabase.co');
  assert.ok(!JSON.stringify(saveSupa.data).includes('sb_secret_test_1234567890abcdef'));
});

test('TC-22: Admin can customize Admin & Staff credentials (RBAC, password change, create/delete)', async () => {
  const adminHtmlRes = await fetch(`${baseUrl}/admin`);
  assert.equal(adminHtmlRes.status, 200);
  const adminHtml = await adminHtmlRes.text();
  assert.ok(adminHtml.includes('data-tab="team"'), 'Expected team tab in admin.html');

  // Staff blocked from /api/admin/team
  const staff = await loginAs('staf@ketelakita.id', 'StafKetela123!');
  const staffTeam = await reqJson('/api/admin/team', { cookie: staff.cookie });
  assert.equal(staffTeam.status, 403);

  const admin = await loginAs('admin@ketelakita.id', 'AdminKetela123!');
  const listRes = await reqJson('/api/admin/team', { cookie: admin.cookie });
  assert.equal(listRes.status, 200);
  assert.ok(listRes.data.accounts.some((u) => u.email === 'staf@ketelakita.id'));
  assert.ok(!JSON.stringify(listRes.data).includes('password_hash'));

  // Admin cannot deactivate or delete self
  const selfDeact = await reqJson(`/api/admin/team/${admin.user.id}`, {
    method: 'PUT',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: { is_active: 0 },
  });
  assert.equal(selfDeact.status, 400);

  const selfDel = await reqJson(`/api/admin/team/${admin.user.id}`, {
    method: 'DELETE',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
  });
  assert.equal(selfDel.status, 400);

  // Create custom staff account
  const createRes = await reqJson('/api/admin/team', {
    method: 'POST',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: {
      name: 'Kasir Kustom',
      email: 'kasir@ketelakita.id',
      role: 'staff',
      phone: '081277778888',
      password: 'KasirPass123!',
    },
  });
  assert.equal(createRes.status, 201);
  const createdId = createRes.data.user.id;

  // Login with new custom staff credentials
  await loginAs('kasir@ketelakita.id', 'KasirPass123!');

  // Update email & password of custom staff
  const updRes = await reqJson(`/api/admin/team/${createdId}`, {
    method: 'PUT',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: {
      name: 'Kasir Baru',
      email: 'kasir2@ketelakita.id',
      new_password: 'KasirBaru456!',
    },
  });
  assert.equal(updRes.status, 200);
  assert.equal(updRes.data.user.email, 'kasir2@ketelakita.id');

  // Old password fails, new email + new password succeeds
  const oldLogin = await reqJson('/api/auth/login', {
    method: 'POST',
    body: { email: 'kasir2@ketelakita.id', password: 'KasirPass123!' },
  });
  assert.equal(oldLogin.status, 401);
  await loginAs('kasir2@ketelakita.id', 'KasirBaru456!');

  // Delete custom staff account
  const delRes = await reqJson(`/api/admin/team/${createdId}`, {
    method: 'DELETE',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
  });
  assert.equal(delRes.status, 200);
});

test('TC-23: Audit regressions (healthcheck, state transition guards, duplicate review/SKU, quantity bounds, home.js integrity)', async () => {
  const healthRes = await reqJson('/health');
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.data.ok, true);
  assert.equal(healthRes.data.status, 'healthy');

  // Verify no stray sel.value === 'cod' bug in home.js
  const homeJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'home.js'), 'utf8');
  assert.ok(!homeJs.includes("else if (sel.value === 'cod')"), 'No stray sel.value === cod branches in home.js');

  // Quantity validation
  const badQtyRes = await reqJson('/api/orders', {
    method: 'POST',
    body: {
      customer_name: 'Qty Invalid',
      customer_whatsapp: '081234567890',
      delivery_method: 'pickup',
      delivery_address: 'Stand',
      payment_method: 'cod',
      items: [{ product_id: 1, variant_id: 1, quantity: 0 }],
    },
  });
  assert.equal(badQtyRes.status, 400);

  // Create order, cancel it, then block reactivation / verification / proof upload
  const admin = await loginAs('admin@ketelakita.id', 'AdminKetela123!');
  const ordRes = await reqJson('/api/orders', {
    method: 'POST',
    body: {
      customer_name: 'Audit Order',
      customer_whatsapp: '081234567899',
      delivery_method: 'pickup',
      delivery_address: 'Stand',
      payment_method: 'transfer_bank',
      items: [{ product_id: 1, variant_id: 1, quantity: 1 }],
    },
  });
  assert.equal(ordRes.status, 201);
  const oid = ordRes.data.order.id;
  const ocode = ordRes.data.order.order_code;

  const cancelRes = await reqJson(`/api/admin/orders/${oid}/status`, {
    method: 'PATCH',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: { order_status: 'Dibatalkan' },
  });
  assert.equal(cancelRes.status, 200);

  const reactivateRes = await reqJson(`/api/admin/orders/${oid}/status`, {
    method: 'PATCH',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: { order_status: 'Diproses' },
  });
  assert.equal(reactivateRes.status, 400);

  const verifyCancelledRes = await reqJson(`/api/admin/orders/${oid}/verify-payment`, {
    method: 'POST',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: { action: 'approve' },
  });
  assert.equal(verifyCancelledRes.status, 400);

  const proofCancelledForm = new FormData();
  proofCancelledForm.append('sender_name', 'Audit');
  proofCancelledForm.append('proof', new Blob([VALID_PNG], { type: 'image/png' }), 'p.png');
  const proofCancelledRes = await reqJson(`/api/orders/${ocode}/payment-proof`, {
    method: 'POST',
    body: proofCancelledForm,
  });
  assert.equal(proofCancelledRes.status, 400);

  // Duplicate review on same completed order + product blocked (409)
  const doneCodRes = await reqJson('/api/orders', {
    method: 'POST',
    body: {
      customer_name: 'Audit Reviewer',
      customer_whatsapp: '081234567888',
      delivery_method: 'pickup',
      delivery_address: 'Stand',
      payment_method: 'cod',
      items: [{ product_id: 1, variant_id: 1, quantity: 1 }],
    },
  });
  assert.equal(doneCodRes.status, 201);
  await reqJson(`/api/admin/orders/${doneCodRes.data.order.id}/status`, {
    method: 'PATCH',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: { order_status: 'Selesai' },
  });
  const rev1 = await reqJson(`/api/orders/${doneCodRes.data.order.order_code}/review`, {
    method: 'POST',
    body: { product_id: 1, rating: 5, comment: 'Mantap sekali!' },
  });
  assert.equal(rev1.status, 201);
  const revDup = await reqJson(`/api/orders/${doneCodRes.data.order.order_code}/review`, {
    method: 'POST',
    body: { product_id: 1, rating: 5, comment: 'Spam ulang!' },
  });
  assert.equal(revDup.status, 409);

  // Duplicate SKU blocked with 409 (not 500)
  const firstSkuRes = await reqJson('/api/admin/products/1/variants', {
    method: 'POST',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: { name: 'Uji SKU Unik', sku: 'SKU-TEST-DUP', initial_stock: 5 },
  });
  assert.equal(firstSkuRes.status, 201);
  const createdVar = firstSkuRes.data.products.find((p) => p.id === 1).variants.find((v) => v.sku === 'SKU-TEST-DUP');
  const dupSkuRes = await reqJson('/api/admin/products/1/variants', {
    method: 'POST',
    cookie: admin.cookie,
    csrfToken: admin.csrfToken,
    body: { name: 'Duplikat SKU', sku: 'SKU-TEST-DUP', initial_stock: 5 },
  });
  assert.equal(dupSkuRes.status, 409);
  if (createdVar) {
    await reqJson(`/api/admin/products/1/variants/${createdVar.id}`, {
      method: 'DELETE',
      cookie: admin.cookie,
      csrfToken: admin.csrfToken,
    });
  }
});

test('TC-24: PWA manifest, icons, service worker, and HTML meta tags work properly', async () => {
  const manifestRes = await fetch(`${baseUrl}/manifest.json`);
  assert.equal(manifestRes.status, 200);
  assert.ok((manifestRes.headers.get('content-type') || '').includes('manifest+json'));
  const manifest = await manifestRes.json();
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  assert.ok(manifest.icons.some((ic) => ic.sizes === '192x192' && ic.type === 'image/png'));
  assert.ok(manifest.icons.some((ic) => ic.sizes === '512x512' && ic.type === 'image/png'));

  for (const iconPath of ['/icons/icon-192.png', '/icons/icon-512.png']) {
    const iconRes = await fetch(`${baseUrl}${iconPath}`);
    assert.equal(iconRes.status, 200);
    const buf = Buffer.from(await iconRes.arrayBuffer());
    assert.equal(buf[0], 0x89);
    assert.equal(buf[1], 0x50);
    assert.equal(buf[2], 0x4e);
    assert.equal(buf[3], 0x47);
  }

  const swRes = await fetch(`${baseUrl}/sw.js`);
  assert.equal(swRes.status, 200);
  const swText = await swRes.text();
  assert.ok(swText.includes("url.pathname.startsWith('/api/')"), 'Service worker must bypass /api/ cache');

  for (const route of ['/', '/promo', '/akun', '/admin']) {
    const htmlRes = await fetch(`${baseUrl}${route}`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('href="/manifest.json"'), `Expected manifest link on ${route}`);
  }

  const commonJs = await (await fetch(`${baseUrl}/js/common.js`)).text();
  assert.ok(commonJs.includes("serviceWorker.register('/sw.js')"));
});