const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { getDefaultDbPath } = require('./runtimePaths');

const DB_DIR = path.join(__dirname, '..', 'database');
const DEFAULT_DB_PATH = path.join(DB_DIR, 'ketela_kita.sqlite');

let dbInstance = null;

function getDb(dbPath = getDefaultDbPath()) {
  if (dbInstance) return dbInstance;
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  dbInstance = new DatabaseSync(dbPath);
  dbInstance.exec('PRAGMA foreign_keys = ON;');
  try {
    dbInstance.exec('PRAGMA journal_mode = WAL;');
  } catch (_) {
    // Fallback to default journal mode if WAL is unsupported on ephemeral FS
  }
  return dbInstance;
}

function closeDb() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

/**
 * Execute callback inside an atomic SQLite transaction.
 */
function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch (_) {
      // ignore rollback failure if already rolled back
    }
    throw err;
  }
}

module.exports = {
  getDb,
  closeDb,
  withTransaction,
  DEFAULT_DB_PATH,
};