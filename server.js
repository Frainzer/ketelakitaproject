const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const express = require('express');
const { closeDb } = require('./src/db');
const { initDatabase } = require('./src/initDb');
const { attachSession } = require('./src/middleware/auth');
const { createAuthRouter } = require('./src/routes/authRoutes');
const { createPublicRouter } = require('./src/routes/publicRoutes');
const { createAdminRouter } = require('./src/routes/adminRoutes');
const { getUploadsRoot, BUNDLED_UPLOADS_DIR } = require('./src/runtimePaths');

function loadEnvFileIfPresent() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  try {
    if (typeof process.loadEnvFile === 'function') {
      process.loadEnvFile(envPath);
      return;
    }
  } catch (_) {}
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const k = trimmed.slice(0, eqIdx).trim();
    const v = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    if (k && process.env[k] === undefined) process.env[k] = v;
  }
}

loadEnvFileIfPresent();

function sendCompressedAsset(req, res, absPath, contentType, cacheControl) {
  if (!fs.existsSync(absPath)) return false;
  const stat = fs.statSync(absPath);
  if (!stat.isFile()) return false;
  const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', cacheControl);
  if (req.headers['if-none-match'] === etag) {
    res.status(304).end();
    return true;
  }
  const raw = fs.readFileSync(absPath);
  res.setHeader('Content-Type', contentType);
  const accept = String(req.headers['accept-encoding'] || '');
  if (accept.includes('gzip') && raw.length >= 1024) {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.send(zlib.gzipSync(raw));
  } else {
    res.send(raw);
  }
  return true;
}

function createApp({ dbPath } = {}) {
  const db = initDatabase({ dbPath });
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });

  app.use(express.json({ limit: '1mb' }));
  app.use((req, res, next) => {
    const accept = String(req.headers['accept-encoding'] || '');
    if (!accept.includes('gzip')) return next();
    const origJson = res.json.bind(res);
    res.json = (body) => {
      const json = JSON.stringify(body);
      if (!json || json.length < 1024 || res.headersSent) {
        return origJson(body);
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      return res.send(zlib.gzipSync(json));
    };
    next();
  });
  app.use(attachSession(db));

  // Gzipped HTML, CSS, & JS assets for fast mobile/Android loading
  const publicDir = path.join(__dirname, 'public');
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const extMap = {
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
    };
    const ext = path.extname(req.path);
    if (!extMap[ext]) return next();
    const candidate = path.resolve(path.join(publicDir, req.path.replace(/^\/+/, '')));
    if (!candidate.startsWith(path.resolve(publicDir))) return next();
    if (sendCompressedAsset(req, res, candidate, extMap[ext], 'public, max-age=0, must-revalidate')) return;
    next();
  });

  // Serve writable uploads directory first (for serverless/Vercel /tmp uploads)
  const uploadsRoot = getUploadsRoot();
  if (path.resolve(uploadsRoot) !== path.resolve(BUNDLED_UPLOADS_DIR)) {
    const uploadMimeMap = {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.svg': 'image/svg+xml',
    };
    app.use('/uploads', (req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      const rel = String(req.path || '').replace(/^\/+/, '');
      if (!rel) return next();
      const rootResolved = path.resolve(uploadsRoot);
      const candidate = path.resolve(path.join(rootResolved, rel));
      if (!candidate.startsWith(rootResolved)) return next();
      if (!fs.existsSync(candidate)) return next();
      const stat = fs.statSync(candidate);
      if (!stat.isFile()) return next();
      const mime = uploadMimeMap[path.extname(candidate).toLowerCase()] || 'application/octet-stream';
      res.setHeader('Content-Type', mime);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.send(fs.readFileSync(candidate));
    });
  }

  // Static files with smart cache headers (index: false so GET / uses gzipped app.get('/') cleanly on Vercel)
  app.use(express.static(publicDir, {
    index: false,
    etag: true,
    lastModified: true,
    setHeaders: (res, filePath) => {
      if (filePath.endsWith(`${path.sep}manifest.json`)) {
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=3600');
      } else if (filePath.includes(`${path.sep}images${path.sep}`) || filePath.includes(`${path.sep}icons${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=86400');
      } else if (filePath.includes(`${path.sep}uploads${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=3600');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
      }
    },
  }));

  // Healthcheck endpoint for hosting/load balancers
  app.get('/health', (req, res) => {
    try {
      db.prepare('SELECT 1').get();
      return res.json({ ok: true, status: 'healthy', timestamp: new Date().toISOString() });
    } catch (err) {
      return res.status(503).json({ ok: false, status: 'unhealthy' });
    }
  });

  // API routes
  app.use('/api/auth', createAuthRouter(db));
  app.use('/api', createPublicRouter(db));
  app.use('/api/admin', createAdminRouter(db));

  // Clean HTML page routes (gzipped)
  app.get('/', (req, res) => {
    if (!sendCompressedAsset(req, res, path.join(publicDir, 'index.html'), 'text/html; charset=utf-8', 'public, max-age=0, must-revalidate')) {
      res.status(404).send('Not Found');
    }
  });
  app.get('/admin', (req, res) => {
    if (!sendCompressedAsset(req, res, path.join(publicDir, 'admin.html'), 'text/html; charset=utf-8', 'public, max-age=0, must-revalidate')) {
      res.status(404).send('Not Found');
    }
  });
  app.get('/akun', (req, res) => {
    if (!sendCompressedAsset(req, res, path.join(publicDir, 'akun.html'), 'text/html; charset=utf-8', 'public, max-age=0, must-revalidate')) {
      res.status(404).send('Not Found');
    }
  });
  app.get('/promo', (req, res) => {
    if (!sendCompressedAsset(req, res, path.join(publicDir, 'promo.html'), 'text/html; charset=utf-8', 'public, max-age=0, must-revalidate')) {
      res.status(404).send('Not Found');
    }
  });

  // Fallback error handler
  app.use((err, req, res, next) => {
    if (err && err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'Ukuran file maksimal 3 MB.' });
    }
    console.error(err);
    return res.status(500).json({ error: 'Terjadi kesalahan pada server.' });
  });

  return { app, db };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const { app } = createApp();
  const server = app.listen(port, () => {
    console.log(`KETELA KITA berjalan di http://localhost:${port}`);
    console.log(`Admin Dashboard: http://localhost:${port}/admin`);
  });

  server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE') {
      console.error(`Port ${port} sedang digunakan. Jika server KETELA KITA sudah berjalan, buka http://localhost:${port} atau jalankan dengan PORT lain.`);
      process.exit(1);
    }
    console.error('Gagal menjalankan server:', err);
    process.exit(1);
  });

  const shutdown = () => {
    server.close(() => {
      closeDb();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

let cachedServerlessApp = null;
function serverlessHandler(req, res) {
  if (!cachedServerlessApp) {
    cachedServerlessApp = createApp().app;
  }
  return cachedServerlessApp(req, res);
}
serverlessHandler.createApp = createApp;

module.exports = serverlessHandler;