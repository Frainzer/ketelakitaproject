const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { sanitizeText } = require('../security');

const DEFAULT_CONFIG_PATH = path.join(__dirname, '..', 'config', 'payment-methods.json');

function getConfigFilePath() {
  return process.env.KETELA_PAYMENT_CONFIG_PATH || DEFAULT_CONFIG_PATH;
}

function readCustomPaymentMethods() {
  const filePath = getConfigFilePath();
  if (!fs.existsSync(filePath)) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, '[]\n', 'utf8');
    return [];
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function writeCustomPaymentMethods(methods) {
  const filePath = getConfigFilePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(methods, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, filePath);
  return methods;
}

function listCustomPaymentMethods({ includeInactive = true } = {}) {
  const all = readCustomPaymentMethods();
  if (includeInactive) return all;
  return all.filter((m) => m.is_active !== false);
}

function findCustomPaymentMethod(identifier) {
  const all = readCustomPaymentMethods();
  if (!identifier) return null;
  const raw = String(identifier);
  if (raw.startsWith('custom:')) {
    const id = raw.slice('custom:'.length);
    return all.find((m) => m.id === id && m.is_active !== false) || null;
  }
  const byId = all.find((m) => m.id === raw);
  if (byId) return byId;
  if (raw === 'transfer_bank' || raw === 'qris') {
    return all.find((m) => m.type === raw && m.is_active !== false) || null;
  }
  return null;
}

function normalizeMethodInput(payload, existing = null) {
  const type = payload.type === 'qris' ? 'qris' : payload.type === 'transfer_bank' ? 'transfer_bank' : existing?.type;
  if (!['transfer_bank', 'qris'].includes(type)) {
    throw Object.assign(new Error('Tipe metode pembayaran harus transfer_bank atau qris.'), { status: 400 });
  }

  const note = sanitizeText(payload.note !== undefined ? payload.note : existing?.note || '', 300);
  const isActive =
    payload.is_active !== undefined
      ? payload.is_active === true || payload.is_active === 'true' || payload.is_active === '1' || payload.is_active === 1
      : existing
        ? existing.is_active !== false
        : true;

  if (type === 'transfer_bank') {
    const bankName = sanitizeText(payload.bank_name !== undefined ? payload.bank_name : existing?.bank_name || '', 80);
    const accountNumber = sanitizeText(
      payload.account_number !== undefined ? payload.account_number : existing?.account_number || '',
      60
    );
    const accountHolder = sanitizeText(
      payload.account_holder !== undefined ? payload.account_holder : existing?.account_holder || '',
      120
    );

    if (!bankName) throw Object.assign(new Error('Nama bank wajib diisi.'), { status: 400 });
    if (!accountNumber) throw Object.assign(new Error('Nomor rekening wajib diisi.'), { status: 400 });
    if (!accountHolder) throw Object.assign(new Error('Nama pemilik rekening wajib diisi.'), { status: 400 });

    const label = sanitizeText(payload.label || `${bankName} (${accountNumber})`, 140);
    return {
      type: 'transfer_bank',
      label,
      bank_name: bankName,
      account_number: accountNumber,
      account_holder: accountHolder,
      qris_merchant: '',
      qris_nmid: '',
      qris_image: '',
      note,
      is_active: isActive,
    };
  }

  // type === 'qris'
  const qrisMerchant = sanitizeText(
    payload.qris_merchant !== undefined ? payload.qris_merchant : existing?.qris_merchant || '',
    120
  );
  const qrisNmid = sanitizeText(
    payload.qris_nmid !== undefined ? payload.qris_nmid : existing?.qris_nmid || '',
    60
  );
  const qrisImage = sanitizeText(
    payload.qris_image !== undefined ? payload.qris_image : existing?.qris_image || '',
    255
  );

  if (!qrisMerchant) throw Object.assign(new Error('Nama merchant / label QRIS wajib diisi.'), { status: 400 });
  if (!qrisImage) throw Object.assign(new Error('Gambar QR pembayaran wajib diunggah.'), { status: 400 });

  const label = sanitizeText(payload.label || `QRIS — ${qrisMerchant}`, 140);
  return {
    type: 'qris',
    label,
    bank_name: '',
    account_number: '',
    account_holder: '',
    qris_merchant: qrisMerchant,
    qris_nmid: qrisNmid,
    qris_image: qrisImage,
    note,
    is_active: isActive,
  };
}

function createCustomPaymentMethod(payload) {
  const methods = readCustomPaymentMethods();
  const normalized = normalizeMethodInput(payload, null);
  const now = new Date().toISOString();
  const item = {
    id: `pm_${crypto.randomBytes(4).toString('hex')}`,
    ...normalized,
    created_at: now,
    updated_at: now,
  };
  methods.push(item);
  writeCustomPaymentMethods(methods);
  return item;
}

function updateCustomPaymentMethod(id, payload) {
  const methods = readCustomPaymentMethods();
  const idx = methods.findIndex((m) => m.id === id);
  if (idx === -1) {
    throw Object.assign(new Error('Metode pembayaran tidak ditemukan.'), { status: 404 });
  }
  const existing = methods[idx];
  const normalized = normalizeMethodInput(payload, existing);
  const updated = {
    ...existing,
    ...normalized,
    id: existing.id,
    created_at: existing.created_at,
    updated_at: new Date().toISOString(),
  };
  methods[idx] = updated;
  writeCustomPaymentMethods(methods);
  return { updated, previous: existing };
}

function deleteCustomPaymentMethod(id) {
  const methods = readCustomPaymentMethods();
  const idx = methods.findIndex((m) => m.id === id);
  if (idx === -1) {
    throw Object.assign(new Error('Metode pembayaran tidak ditemukan.'), { status: 404 });
  }
  const [removed] = methods.splice(idx, 1);
  writeCustomPaymentMethods(methods);
  return removed;
}

function buildPublicPaymentMethods(settings = {}) {
  const activeCustom = listCustomPaymentMethods({ includeInactive: false }).map((m) => ({
    id: m.id,
    value: `custom:${m.id}`,
    type: m.type,
    label: m.label,
    bank_name: m.bank_name || '',
    account_number: m.account_number || '',
    account_holder: m.account_holder || '',
    qris_merchant: m.qris_merchant || '',
    qris_nmid: m.qris_nmid || '',
    qris_image: m.qris_image || '',
    note: m.note || '',
  }));

  return [
    ...activeCustom,
    {
      id: 'cod',
      value: 'cod',
      type: 'cod',
      label: 'Cash on Delivery (COD — Bayar Tunai di Tempat)',
      bank_name: '',
      account_number: '',
      account_holder: '',
      qris_merchant: '',
      qris_nmid: '',
      qris_image: '',
      note: settings.cod_note || 'Bayar tunai langsung saat pesanan tiba atau saat pengambilan di stand.',
    },
  ];
}

module.exports = {
  getConfigFilePath,
  readCustomPaymentMethods,
  writeCustomPaymentMethods,
  listCustomPaymentMethods,
  findCustomPaymentMethod,
  createCustomPaymentMethod,
  updateCustomPaymentMethod,
  deleteCustomPaymentMethod,
  buildPublicPaymentMethods,
};
