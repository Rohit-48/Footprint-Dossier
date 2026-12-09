// Sign-in is handled by Neon Auth (managed Better Auth). The browser sends the short-lived JWT
// Neon Auth gives it as `Authorization: Bearer <jwt>`; this module checks its signature and
// claims. It also issues the short email codes used to confirm extra identities.
import crypto from "node:crypto";
import { createLocalJWKSet, createRemoteJWKSet, jwtVerify } from "jose";
import { config } from "./config.mjs";
import { json, later, sha256 } from "./db.mjs";

/**
 * Returns verify(token) → { userId, email, emailVerified, name } or null.
 * Neon Auth signs with EdDSA keys published at <NEON_AUTH_URL>/.well-known/jwks.json, and uses
 * the origin of that URL as both issuer and audience.
 */
export function createTokenVerifier({ url = config.neonAuth.url, jwks } = {}) {
  if (!url) return async () => null;
  const origin = new URL(url).origin;
  const keySet = jwks ? createLocalJWKSet(jwks) : createRemoteJWKSet(new URL(`${url}/.well-known/jwks.json`), { cooldownDuration: 30_000, cacheMaxAge: 10 * 60_000 });

  return async function verify(token) {
    if (!token || token.length > 4096) return null;
    try {
      const { payload: p } = await jwtVerify(token, keySet, { issuer: origin, audience: origin, algorithms: ["EdDSA"], requiredClaims: ["exp", "sub"] });
      if (p.role !== "authenticated" || p.banned === true || typeof p.sub !== "string" || typeof p.email !== "string") return null;
      return { userId: p.sub, email: p.email.toLowerCase(), emailVerified: p.emailVerified === true, name: typeof p.name === "string" ? p.name : null };
    } catch {
      return null; // expired, bad signature, wrong issuer…
    }
  };
}

export const bearer = (req) => {
  const h = req.headers.authorization || "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : null;
};

/**
 * Creates or refreshes the profile for a verified token. The sign-in email is kept as the
 * user's primary identity ('account-email'), confirmed when Neon Auth says it is.
 */
export async function syncProfile(db, claims) {
  const verifiedAt = claims.emailVerified ? new Date().toISOString() : null;
  let p = await db.one("select * from profiles where id = $1", [claims.userId]);
  if (!p) {
    // A deleted account's last token stays valid for up to 15 minutes; don't bring it back.
    if (!(await authUserExists(db, claims.userId))) return null;
    await db.tx(async (t) => {
      await t.run(
        `insert into profiles (id, email, name, email_verified_at) values ($1, $2, $3, $4) on conflict (id) do nothing`,
        [claims.userId, claims.email, (claims.name || "").slice(0, 80) || null, verifiedAt],
      );
      await t.run(
        `insert into identities (id, user_id, kind, value, challenge, verified_at) values ($1, $2, 'email', $3, 'account-email', $4)
         on conflict (user_id, kind, value) do update set challenge = 'account-email', verified_at = coalesce(identities.verified_at, excluded.verified_at)`,
        [`idt_${crypto.randomBytes(12).toString("base64url")}`, claims.userId, claims.email, verifiedAt],
      );
    });
    return db.one("select * from profiles where id = $1", [claims.userId]);
  }
  const emailChanged = p.email !== claims.email;
  const newlyVerified = claims.emailVerified && (!p.email_verified_at || emailChanged);
  if (!emailChanged && !newlyVerified) return p;
  await db.tx(async (t) => {
    await t.run("update profiles set email = $2, email_verified_at = $3 where id = $1", [p.id, claims.email, claims.emailVerified ? (emailChanged ? verifiedAt : p.email_verified_at || verifiedAt) : null]);
    if (emailChanged) {
      // Drop an extra identity with the new address, then move the primary one over.
      await t.run("delete from identities where user_id = $1 and kind = 'email' and value = $2 and challenge <> 'account-email'", [p.id, claims.email]);
      await t.run("update identities set value = $2, verified_at = $3 where user_id = $1 and challenge = 'account-email'", [p.id, claims.email, verifiedAt]);
    } else {
      await t.run("update identities set verified_at = coalesce(verified_at, $2) where user_id = $1 and challenge = 'account-email'", [p.id, verifiedAt]);
    }
  });
  return db.one("select * from profiles where id = $1", [p.id]);
}

async function authUserExists(db, userId) {
  try {
    return Boolean(await db.one('select 1 as ok from neon_auth."user" where id::text = $1', [userId]));
  } catch {
    return true; // neon_auth not readable here: rely on the token alone
  }
}

/**
 * Removes the Neon Auth user (and, through Neon's own foreign keys, its sessions and linked
 * accounts) with the server's owner connection. Returns false if Neon doesn't allow it, in
 * which case the browser deletes the sign-in with Neon Auth's deleteUser instead.
 */
export async function deleteAuthUser(db, userId) {
  try {
    await db.run('delete from neon_auth."user" where id::text = $1', [userId]);
    return true;
  } catch (e) {
    console.error("[account] could not delete the Neon Auth user:", e.message);
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Short numeric codes (confirming an extra email address)            */
/* ------------------------------------------------------------------ */

const codeHash = (kind, userId, ref) => sha256(`${kind}:${userId}:${ref}`);

export async function issueCode(db, kind, userId, ref, ttlMs = 15 * 60_000) {
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  const hash = codeHash(kind, userId, ref);
  await db.run(
    `insert into tokens (hash, kind, user_id, data, attempts, expires_at, used_at) values ($1, $2, $3, $4::jsonb, 0, $5, null)
     on conflict (hash) do update set data = excluded.data, attempts = 0, expires_at = excluded.expires_at, used_at = null`,
    [hash, kind, userId, json({ ref, code: sha256(code) }), later(ttlMs)],
  );
  return code;
}

export async function checkCode(db, kind, userId, ref, code) {
  const hash = codeHash(kind, userId, ref);
  const row = await db.one("select * from tokens where hash = $1 and used_at is null and expires_at > now()", [hash]);
  if (!row) return { ok: false, reason: "expired" };
  if (row.attempts >= 5) return { ok: false, reason: "locked" };
  const given = sha256(String(code || "").trim());
  if (!crypto.timingSafeEqual(Buffer.from(given), Buffer.from(row.data.code))) {
    await db.run("update tokens set attempts = attempts + 1 where hash = $1", [hash]);
    return { ok: false, reason: "wrong", left: 4 - row.attempts };
  }
  await db.run("update tokens set used_at = now() where hash = $1", [hash]);
  return { ok: true };
}
