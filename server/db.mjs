// SQLite storage (node:sqlite, no native dependencies). One file under DATA_DIR.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.mjs";

const MIGRATIONS = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    pass_hash TEXT NOT NULL,
    name TEXT,
    email_verified_at TEXT,
    plan TEXT NOT NULL DEFAULT 'free',
    stripe_customer_id TEXT,
    stripe_subscription_id TEXT,
    plan_status TEXT,
    accepted_terms_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE sessions (
    id_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    ip TEXT,
    ua TEXT
  );
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE TABLE tokens (
    hash TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    data TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT NOT NULL,
    used_at TEXT
  );
  CREATE TABLE identities (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    value TEXT NOT NULL COLLATE NOCASE,
    challenge TEXT NOT NULL,
    verified_at TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(user_id, kind, value)
  );
  CREATE TABLE consents (
    id TEXT PRIMARY KEY,
    requester_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subject_email TEXT NOT NULL COLLATE NOCASE,
    subject_name TEXT,
    reason TEXT NOT NULL,
    status TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    scope TEXT NOT NULL,
    created_at TEXT NOT NULL,
    responded_at TEXT,
    expires_at TEXT NOT NULL
  );
  CREATE INDEX consents_requester ON consents(requester_id);
  CREATE TABLE subject_blocks (
    email_hash TEXT PRIMARY KEY,
    created_at TEXT NOT NULL
  );
  CREATE TABLE searches (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    query TEXT NOT NULL,
    type TEXT NOT NULL,
    basis TEXT NOT NULL,
    consent_id TEXT REFERENCES consents(id) ON DELETE CASCADE,
    note TEXT,
    summary TEXT NOT NULL,
    report TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX searches_user ON searches(user_id, created_at);
  CREATE TABLE usage (
    user_id TEXT NOT NULL,
    month TEXT NOT NULL,
    searches INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, month)
  );
  CREATE TABLE audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT,
    ip TEXT,
    action TEXT NOT NULL,
    target TEXT,
    meta TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX audit_user ON audit(user_id, created_at);
  CREATE TABLE stripe_events (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL
  );
  `,
];

export function openDb(file = path.join(config.dataDir, "app.db")) {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)");
  const row = db.prepare("SELECT value FROM meta WHERE key = 'schema'").get();
  let version = row ? Number(row.value) : 0;
  for (; version < MIGRATIONS.length; version++) {
    db.exec("BEGIN");
    try {
      db.exec(MIGRATIONS[version]);
      db.prepare("INSERT INTO meta (key, value) VALUES ('schema', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(version + 1));
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  return db;
}

export const now = () => new Date().toISOString();
export const later = (ms) => new Date(Date.now() + ms).toISOString();
export const newId = (prefix) => `${prefix}_${crypto.randomBytes(12).toString("base64url")}`;
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");
export const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
export const month = (d = new Date()) => d.toISOString().slice(0, 7);

export function tx(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function audit(db, { userId = null, ip = null, action, target = null, meta = null }) {
  db.prepare("INSERT INTO audit (user_id, ip, action, target, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    userId,
    ip,
    action,
    target,
    meta ? JSON.stringify(meta) : null,
    now(),
  );
}

/** Retention: drop expired sessions/tokens and reports older than RETENTION_DAYS. */
export function sweep(db, retentionDays = config.retentionDays) {
  const t = now();
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(t);
  db.prepare("DELETE FROM tokens WHERE expires_at < ?").run(t);
  db.prepare("UPDATE consents SET status = 'expired' WHERE status IN ('pending', 'granted') AND expires_at < ?").run(t);
  const cutoff = new Date(Date.now() - retentionDays * 86400000).toISOString();
  const r = db.prepare("DELETE FROM searches WHERE created_at < ?").run(cutoff);
  // Audit entries are kept for one year, then dropped.
  db.prepare("DELETE FROM audit WHERE created_at < ?").run(new Date(Date.now() - 365 * 86400000).toISOString());
  return { reportsDeleted: Number(r.changes) };
}
