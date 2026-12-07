const { parseCookies, generateToken } = require('../security');

const SESSION_COOKIE = 'kk_session';
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days

function createSession(db, userId) {
  const sid = generateToken(32);
  const csrfToken = generateToken(24);
  db.prepare(`
    INSERT INTO sessions (id, user_id, csrf_token, expires_at)
    VALUES (?, ?, ?, datetime('now', 'localtime', '+7 days'))
  `).run(sid, userId, csrfToken);
  return { sid, csrfToken };
}

function deleteSession(db, sid) {
  if (!sid) return;
  db.prepare('DELETE FROM sessions WHERE id = ?').run(sid);
}

function isHttpsRequest(req) {
  if (!req) return false;
  if (req.secure) return true;
  const proto = String(req.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

function setSessionCookie(res, sid, req = null) {
  const secureFlag = isHttpsRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=${encodeURIComponent(sid)}; HttpOnly; Path=/; SameSite=Lax${secureFlag}; Max-Age=${SESSION_MAX_AGE_SECONDS}`
  );
}

function clearSessionCookie(res, req = null) {
  const secureFlag = isHttpsRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax${secureFlag}; Max-Age=0`
  );
}

function attachSession(db) {
  return (req, res, next) => {
    req.user = null;
    req.session = null;
    try {
      const cookies = parseCookies(req.headers.cookie);
      const sid = cookies[SESSION_COOKIE];
      if (!sid) return next();

      const row = db.prepare(`
        SELECT s.id AS session_id, s.csrf_token, s.expires_at,
               u.id, u.name, u.email, u.role, u.phone, u.is_active
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.id = ?
          AND u.is_active = 1
          AND s.expires_at > datetime('now', 'localtime')
      `).get(sid);

      if (row) {
        req.user = {
          id: row.id,
          name: row.name,
          email: row.email,
          role: row.role,
          phone: row.phone,
        };
        req.session = {
          id: row.session_id,
          csrf_token: row.csrf_token,
          expires_at: row.expires_at,
        };
      }
    } catch (err) {
      console.error('Session lookup error:', err);
    }
    return next();
  };
}

function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Silakan masuk terlebih dahulu.' });
  }
  return next();
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Autentikasi diperlukan.' });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin untuk mengakses fitur ini.' });
    }
    return next();
  };
}

function requireCsrf(req, res, next) {
  const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
  if (safeMethods.has(req.method)) return next();

  const token = req.headers['x-csrf-token'];
  if (!req.session || !token || token !== req.session.csrf_token) {
    return res.status(403).json({ error: 'Token CSRF tidak valid atau tidak ditemukan.' });
  }
  return next();
}

module.exports = {
  SESSION_COOKIE,
  createSession,
  deleteSession,
  setSessionCookie,
  clearSessionCookie,
  attachSession,
  requireAuth,
  requireRole,
  requireCsrf,
};
