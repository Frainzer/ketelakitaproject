const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT_DIR = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const BUNDLED_UPLOADS_DIR = path.join(PUBLIC_DIR, 'uploads');
const BUNDLED_CONFIG_DIR = path.join(__dirname, 'config');
const BUNDLED_DB_DIR = path.join(ROOT_DIR, 'database');

function isServerlessRuntime() {
  return Boolean(
    process.env.VERCEL ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.KETELA_EPHEMERAL_STORAGE === '1'
  );
}

function getEphemeralBaseDir() {
  return process.env.KETELA_TMP_DIR || path.join(os.tmpdir(), 'ketela-kita-data');
}

function getPublicDir() {
  return PUBLIC_DIR;
}

function getUploadsRoot() {
  if (process.env.KETELA_UPLOADS_DIR) {
    return process.env.KETELA_UPLOADS_DIR;
  }
  return isServerlessRuntime()
    ? path.join(getEphemeralBaseDir(), 'uploads')
    : BUNDLED_UPLOADS_DIR;
}

function getDefaultDbPath() {
  if (process.env.KETELA_DB_PATH) {
    return process.env.KETELA_DB_PATH;
  }
  return isServerlessRuntime()
    ? path.join(getEphemeralBaseDir(), 'ketela_kita.sqlite')
    : path.join(BUNDLED_DB_DIR, 'ketela_kita.sqlite');
}

function ensureSeededConfigFile(targetPath, bundledFileName, fallbackContent) {
  if (fs.existsSync(targetPath)) return targetPath;
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const bundledPath = path.join(BUNDLED_CONFIG_DIR, bundledFileName);
  if (fs.existsSync(bundledPath)) {
    fs.copyFileSync(bundledPath, targetPath);
  } else if (fallbackContent !== undefined) {
    fs.writeFileSync(targetPath, fallbackContent, 'utf8');
  }
  return targetPath;
}

function getPaymentConfigPath() {
  if (process.env.KETELA_PAYMENT_CONFIG_PATH) {
    return process.env.KETELA_PAYMENT_CONFIG_PATH;
  }
  if (isServerlessRuntime()) {
    const tmpFile = path.join(getEphemeralBaseDir(), 'config', 'payment-methods.json');
    return ensureSeededConfigFile(tmpFile, 'payment-methods.json', '[]\n');
  }
  return path.join(BUNDLED_CONFIG_DIR, 'payment-methods.json');
}

function getSupabaseConfigPath() {
  if (process.env.KETELA_SUPABASE_CONFIG_PATH) {
    return process.env.KETELA_SUPABASE_CONFIG_PATH;
  }
  if (isServerlessRuntime()) {
    return path.join(getEphemeralBaseDir(), 'config', 'supabase.json');
  }
  return path.join(BUNDLED_CONFIG_DIR, 'supabase.json');
}

function resolveUploadDiskPath(relUrl) {
  if (!relUrl || typeof relUrl !== 'string' || !relUrl.startsWith('/uploads/')) {
    return null;
  }
  const subPath = relUrl.slice('/uploads/'.length);
  if (!subPath) return null;

  const writableRoot = path.resolve(getUploadsRoot());
  const writableCandidate = path.resolve(path.join(writableRoot, subPath));
  if (writableCandidate.startsWith(writableRoot) && fs.existsSync(writableCandidate)) {
    return writableCandidate;
  }

  const bundledRoot = path.resolve(BUNDLED_UPLOADS_DIR);
  const bundledCandidate = path.resolve(path.join(bundledRoot, subPath));
  if (bundledCandidate.startsWith(bundledRoot) && fs.existsSync(bundledCandidate)) {
    return bundledCandidate;
  }

  return null;
}

module.exports = {
  ROOT_DIR,
  PUBLIC_DIR,
  BUNDLED_UPLOADS_DIR,
  isServerlessRuntime,
  getPublicDir,
  getUploadsRoot,
  getDefaultDbPath,
  getPaymentConfigPath,
  getSupabaseConfigPath,
  resolveUploadDiskPath,
};
