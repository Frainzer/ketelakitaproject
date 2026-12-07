const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { sanitizeText } = require('../security');
const { listCustomPaymentMethods } = require('./paymentConfigService');

const DEFAULT_SUPABASE_CONFIG_PATH = path.join(__dirname, '..', 'config', 'supabase.json');

function getConfigPath() {
  return process.env.KETELA_SUPABASE_CONFIG_PATH || DEFAULT_SUPABASE_CONFIG_PATH;
}

function readStoredConfig() {
  const filePath = getConfigPath();
  if (!fs.existsSync(filePath)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    return {};
  }
}

function writeStoredConfig(obj) {
  const filePath = getConfigPath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, filePath);
  return obj;
}

function normalizeSupabaseUrl(raw) {
  return String(raw || '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/rest\/v1$/i, '');
}

function getEffectiveConfig() {
  const stored = readStoredConfig();
  const envUrl = normalizeSupabaseUrl(process.env.SUPABASE_URL || '');
  const envKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim();

  const url = envUrl || normalizeSupabaseUrl(stored.url || '');
  const key = envKey || String(stored.service_role_key || '').trim();
  const source = envUrl && envKey ? 'env' : stored.url && stored.service_role_key ? 'admin_config' : 'unconfigured';

  return {
    url,
    key,
    source,
    auto_sync: stored.auto_sync !== false,
    last_sync_at: stored.last_sync_at || null,
    last_sync_error: stored.last_sync_error || null,
  };
}

function maskKey(key) {
  if (!key) return '';
  if (key.length <= 12) return '••••';
  return `${key.slice(0, 6)}••••••${key.slice(-4)}`;
}

function getSupabaseStatus() {
  const cfg = getEffectiveConfig();
  return {
    configured: Boolean(cfg.url && cfg.key),
    source: cfg.source,
    url: cfg.url,
    has_key: Boolean(cfg.key),
    masked_key: maskKey(cfg.key),
    auto_sync: cfg.auto_sync,
    last_sync_at: cfg.last_sync_at,
    last_sync_error: cfg.last_sync_error,
    schema_file: 'database/schema_supabase.sql',
  };
}

function saveSupabaseConfig(payload = {}) {
  const existing = readStoredConfig();
  const rawUrl = payload.url !== undefined ? normalizeSupabaseUrl(payload.url) : normalizeSupabaseUrl(existing.url || '');
  if (rawUrl && !/^https?:\/\/[a-z0-9.-]+(:\d+)?/i.test(rawUrl)) {
    throw Object.assign(new Error('URL Supabase harus diawali http:// atau https://'), { status: 400 });
  }

  const rawKey = payload.service_role_key !== undefined
    ? String(payload.service_role_key || '').trim()
    : (existing.service_role_key || '');

  const autoSync = payload.auto_sync !== undefined
    ? payload.auto_sync === true || payload.auto_sync === 'true' || payload.auto_sync === '1' || payload.auto_sync === 1
    : existing.auto_sync !== false;

  writeStoredConfig({
    ...existing,
    url: sanitizeText(rawUrl, 300),
    service_role_key: rawKey,
    auto_sync: autoSync,
    updated_at: new Date().toISOString(),
  });

  return getSupabaseStatus();
}

function buildHeaders(key, extra = {}) {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

async function testSupabaseConnection() {
  const cfg = getEffectiveConfig();
  if (!cfg.url || !cfg.key) {
    return {
      ok: false,
      status: 400,
      message: 'SUPABASE_URL dan Service Role Key belum dikonfigurasi.',
    };
  }

  try {
    const res = await fetch(`${cfg.url}/rest/v1/products?select=id&limit=1`, {
      method: 'GET',
      headers: buildHeaders(cfg.key),
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      return {
        ok: true,
        status: res.status,
        message: 'Koneksi Supabase berhasil dan tabel schema_supabase.sql terdeteksi.',
      };
    }
    const errText = await res.text().catch(() => '');
    const hintMsg = res.status === 403 && errText.includes('42501')
      ? 'Hak akses role service_role belum diberikan. Jalankan bagian GRANT di bagian bawah database/schema_supabase.sql pada Supabase SQL Editor.'
      : `Supabase merespons status ${res.status}. Pastikan schema_supabase.sql sudah dijalankan. ${errText.slice(0, 140)}`.trim();
    return {
      ok: false,
      status: res.status,
      message: hintMsg,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      message: `Gagal menghubungi Supabase: ${err.message}`,
    };
  }
}

async function upsertTableRows(cfg, table, rows, conflictCol = 'id') {
  if (!rows || !rows.length) return 0;
  const res = await fetch(`${cfg.url}/rest/v1/${table}?on_conflict=${encodeURIComponent(conflictCol)}`, {
    method: 'POST',
    headers: buildHeaders(cfg.key, {
      Prefer: 'resolution=merge-duplicates,return=minimal',
    }),
    body: JSON.stringify(rows),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Sync tabel ${table} gagal (${res.status}): ${text.slice(0, 180)}`);
  }
  return rows.length;
}

const SYNC_PLAN = [
  { table: 'users', conflict: 'id', query: 'SELECT * FROM users ORDER BY id ASC' },
  { table: 'customers', conflict: 'id', query: 'SELECT * FROM customers ORDER BY id ASC' },
  { table: 'products', conflict: 'id', query: 'SELECT * FROM products ORDER BY id ASC' },
  { table: 'product_variants', conflict: 'id', query: 'SELECT * FROM product_variants ORDER BY id ASC' },
  { table: 'product_images', conflict: 'id', query: 'SELECT * FROM product_images ORDER BY id ASC' },
  { table: 'bundles', conflict: 'id', query: 'SELECT * FROM bundles ORDER BY id ASC' },
  { table: 'inventory', conflict: 'id', query: 'SELECT * FROM inventory ORDER BY id ASC' },
  { table: 'promotions', conflict: 'id', query: 'SELECT * FROM promotions ORDER BY id ASC' },
  { table: 'orders', conflict: 'id', query: 'SELECT * FROM orders ORDER BY id ASC' },
  { table: 'order_items', conflict: 'id', query: 'SELECT * FROM order_items ORDER BY id ASC' },
  { table: 'payments', conflict: 'id', query: 'SELECT * FROM payments ORDER BY id ASC' },
  { table: 'payment_proofs', conflict: 'id', query: 'SELECT * FROM payment_proofs ORDER BY id ASC' },
  { table: 'inventory_logs', conflict: 'id', query: 'SELECT * FROM inventory_logs ORDER BY id ASC' },
  { table: 'reviews', conflict: 'id', query: 'SELECT * FROM reviews ORDER BY id ASC' },
  { table: 'product_advantages', conflict: 'id', query: 'SELECT * FROM product_advantages ORDER BY id ASC' },
  { table: 'expenses', conflict: 'id', query: 'SELECT * FROM expenses ORDER BY id ASC' },
  { table: 'settings', conflict: 'key', query: 'SELECT * FROM settings ORDER BY key ASC' },
  { table: 'notifications', conflict: 'id', query: 'SELECT * FROM notifications ORDER BY id ASC' },
];

async function syncAllToSupabase(db) {
  const cfg = getEffectiveConfig();
  if (!cfg.url || !cfg.key) {
    throw Object.assign(new Error('Konfigurasi Supabase belum diisi.'), { status: 400 });
  }

  const syncedCounts = {};
  const existing = readStoredConfig();

  try {
    for (const step of SYNC_PLAN) {
      const rows = db.prepare(step.query).all();
      syncedCounts[step.table] = await upsertTableRows(cfg, step.table, rows, step.conflict);
    }

    const customMethods = listCustomPaymentMethods({ includeInactive: true });
    syncedCounts.payment_methods = await upsertTableRows(cfg, 'payment_methods', customMethods, 'id');

    const now = new Date().toISOString();
    writeStoredConfig({
      ...existing,
      last_sync_at: now,
      last_sync_error: null,
    });

    return {
      ok: true,
      synced_at: now,
      counts: syncedCounts,
    };
  } catch (err) {
    writeStoredConfig({
      ...existing,
      last_sync_error: err.message,
    });
    throw Object.assign(err, { status: err.status || 502 });
  }
}

let autoSyncTimer = null;
function scheduleSupabaseSync(db) {
  const cfg = getEffectiveConfig();
  if (!cfg.url || !cfg.key || !cfg.auto_sync) return;
  if (autoSyncTimer) clearTimeout(autoSyncTimer);
  autoSyncTimer = setTimeout(() => {
    syncAllToSupabase(db).catch(() => {});
  }, 500);
}

module.exports = {
  getSupabaseStatus,
  saveSupabaseConfig,
  testSupabaseConnection,
  syncAllToSupabase,
  scheduleSupabaseSync,
};
