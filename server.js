const path = require('node:path');
const zlib = require('node:zlib');
const express = require('express');
const { closeDb } = require('./src/db');
const { initDatabase } = require('./src/initDb');
const { attachSession } = require('./src/middleware/auth');
const { createAuthRouter } = require('./src/routes/authRoutes');
const { createPublicRouter } = require('./src/routes/publicRoutes');
const { createAdminRouter } = require('./src/routes/adminRoutes');

function createApp({ dbPath } = {}) {
  const db = initDatabase({ dbPath });
  const app = express();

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

  // Static files with smart cache headers
  app.use(express.static(path.join(__dirname, 'public'), {
    etag: true,
    lastModified: true,
    setHeaders: (res, filePath) => {
      if (filePath.includes(`${path.sep}images${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=86400');
      } else if (filePath.includes(`${path.sep}uploads${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=3600');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
      }
    },
  }));

  // API routes
  app.use('/api/auth', createAuthRouter(db));
  app.use('/api', createPublicRouter(db));
  app.use('/api/admin', createAdminRouter(db));

  // Clean HTML page routes
  app.get('/admin', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'admin.html'));
  });
  app.get('/akun', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'akun.html'));
  });
  app.get('/promo', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'promo.html'));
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

module.exports = { createApp };