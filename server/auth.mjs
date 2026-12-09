// Passwords (scrypt), sessions (random token, only its hash stored) and one-time tokens.
import crypto from "node:crypto";
import { promisify } from "node:util";
import { config } from "./config.mjs";
import { later, now, randomToken, sha256 } from "./db.mjs";

const scrypt = promisify(crypto.scrypt);
const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 64;

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password.normalize("NFKC"), salt, KEYLEN, { N, r: R, p: P, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

const DUMMY = "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA$" + "A".repeat(86);

/** Constant-ish time: always runs scrypt, even for unknown users. */
export async function verifyPassword(password, stored = DUMMY) {
  const [alg, n, r, p, salt, hash] = String(stored).split("$");
  if (alg !== "scrypt") return false;
  const expected = Buffer.from(hash, "base64url");
  const key = await scrypt(password.normalize("NFKC"), Buffer.from(salt, "base64url"), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: 64 * 1024 * 1024,
  });
  return key.length === expected.length && crypto.timingSafeEqual(key, expected) && stored !== DUMMY;
}

export function passwordProblem(pw, email = "") {
  if (typeof pw !== "string" || pw.length < 10) return "Use at least 10 characters.";
  if (pw.length > 200) return "Use at most 200 characters.";
  if (email && pw.toLowerCase().includes(email.split("@")[0].toLowerCase())) return "Don't include your email name in the password.";
  if (/^(.)\1+$/.test(pw) || /^(?:0123456789|1234567890|password\d*|qwertyuiop)$/i.test(pw)) return "That password is too easy to guess.";
  return null;
}

export const SESSION_COOKIE = "fd_session";

export function createSession(db, userId, { ip, ua }) {
  const raw = randomToken(32);
  db.prepare("INSERT INTO sessions (id_hash, user_id, created_at, expires_at, ip, ua) VALUES (?, ?, ?, ?, ?, ?)").run(
    sha256(raw),
    userId,
    now(),
    later(config.sessionDays * 86400000),
    ip,
    String(ua || "").slice(0, 200),
  );
  return raw;
}

export function sessionUser(db, raw) {
  if (!raw || raw.length > 100) return null;
  const row = db
    .prepare(
      `SELECT u.*, s.id_hash AS session_hash FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id_hash = ? AND s.expires_at > ?`,
    )
    .get(sha256(raw), now());
  return row || null;
}

export function destroySession(db, raw) {
  if (raw) db.prepare("DELETE FROM sessions WHERE id_hash = ?").run(sha256(raw));
}

export function destroyAllSessions(db, userId, exceptHash) {
  db.prepare("DELETE FROM sessions WHERE user_id = ? AND id_hash != ?").run(userId, exceptHash || "");
}

/** One-time token (email verification, password reset). Only the hash is stored. */
export function issueToken(db, kind, userId, { data = null, ttlMs, raw = randomToken(32) } = {}) {
  db.prepare("DELETE FROM tokens WHERE kind = ? AND user_id = ? AND used_at IS NULL").run(kind, userId);
  db.prepare("INSERT INTO tokens (hash, kind, user_id, data, expires_at) VALUES (?, ?, ?, ?, ?)").run(
    sha256(`${kind}:${raw}`),
    kind,
    userId,
    data ? JSON.stringify(data) : null,
    later(ttlMs),
  );
  return raw;
}

export function consumeToken(db, kind, raw) {
  if (!raw || typeof raw !== "string" || raw.length > 100) return null;
  const hash = sha256(`${kind}:${raw}`);
  const row = db.prepare("SELECT * FROM tokens WHERE hash = ? AND kind = ? AND used_at IS NULL AND expires_at > ?").get(hash, kind, now());
  if (!row) return null;
  db.prepare("UPDATE tokens SET used_at = ? WHERE hash = ?").run(now(), hash);
  return { ...row, data: row.data ? JSON.parse(row.data) : null };
}

/** Short numeric code tied to a user (email ownership). Limited attempts. */
export function issueCode(db, kind, userId, data, ttlMs = 15 * 60000) {
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  issueToken(db, kind, userId, { data: { ...data, code: sha256(code) }, ttlMs, raw: `${userId}:${data.ref}` });
  return code;
}

export function checkCode(db, kind, userId, ref, code) {
  const hash = sha256(`${kind}:${userId}:${ref}`);
  const row = db.prepare("SELECT * FROM tokens WHERE hash = ? AND used_at IS NULL AND expires_at > ?").get(hash, now());
  if (!row) return { ok: false, reason: "expired" };
  if (row.attempts >= 5) return { ok: false, reason: "locked" };
  const data = JSON.parse(row.data);
  const given = sha256(String(code || "").trim());
  if (!crypto.timingSafeEqual(Buffer.from(given), Buffer.from(data.code))) {
    db.prepare("UPDATE tokens SET attempts = attempts + 1 WHERE hash = ?").run(hash);
    return { ok: false, reason: "wrong", left: 4 - row.attempts };
  }
  db.prepare("UPDATE tokens SET used_at = ? WHERE hash = ?").run(now(), hash);
  return { ok: true, data };
}
