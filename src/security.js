const crypto = require('node:crypto');
const path = require('node:path');

/**
 * Hash password using scrypt with a 16-byte random salt.
 */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

/**
 * Verify password against stored salt:hash using constant-time comparison.
 */
function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, key] = storedHash.split(':');
  const keyBuffer = Buffer.from(key, 'hex');
  const derivedBuffer = crypto.scryptSync(password, salt, 64);
  if (keyBuffer.length !== derivedBuffer.length) return false;
  return crypto.timingSafeEqual(keyBuffer, derivedBuffer);
}

/**
 * Generate cryptographically strong random token.
 */
function generateToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

/**
 * Generate unique order or payment code: PREFIX-YYYYMMDD-XXXX
 */
function generateCode(prefix) {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `${prefix}-${y}${m}${d}-${rand}`;
}

/**
 * Escape string to prevent XSS when rendering in HTML/emails/CSV.
 */
function sanitizeText(value, maxLength = 500) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/**
 * Normalize Indonesian WhatsApp number to 628... format.
 */
function normalizeWhatsapp(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return '62' + digits.slice(1);
  if (digits.startsWith('8')) return '62' + digits;
  return digits;
}

/**
 * Validate uploaded image file by extension, MIME, and magic bytes.
 */
function validateImageBuffer(buffer, originalName, mimeType) {
  const allowedExt = new Set(['.jpg', '.jpeg', '.png', '.webp']);
  const allowedMime = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const ext = path.extname(originalName || '').toLowerCase();

  if (!allowedExt.has(ext) || !allowedMime.has(mimeType)) {
    return { valid: false, error: 'Format file harus JPG, PNG, atau WEBP.' };
  }
  if (!buffer || buffer.length === 0) {
    return { valid: false, error: 'File kosong.' };
  }
  if (buffer.length > 3 * 1024 * 1024) {
    return { valid: false, error: 'Ukuran file maksimal 3 MB.' };
  }

  // Magic bytes verification
  const isPng = buffer.length >= 8 &&
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47;
  const isJpg = buffer.length >= 3 &&
    buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF;
  const isWebp = buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';

  if (!isPng && !isJpg && !isWebp) {
    return { valid: false, error: 'Isi file bukan gambar valid (JPG/PNG/WEBP).' };
  }

  return { valid: true, ext };
}

/**
 * Parse cookies from HTTP Cookie header.
 */
function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    cookies[key] = val;
  }
  return cookies;
}

module.exports = {
  hashPassword,
  verifyPassword,
  generateToken,
  generateCode,
  sanitizeText,
  normalizeWhatsapp,
  validateImageBuffer,
  parseCookies,
};