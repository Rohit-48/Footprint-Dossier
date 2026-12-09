// Postgres access. Production talks to Neon through `postgres` (porsager); tests use PGlite
// (Postgres compiled to WASM) with the same SQL. Both sit behind one tiny interface:
// all(sql, params), one(sql, params), run(sql, params), exec(script), tx(fn).
//
// The server connects as the database owner (DATABASE_URL), so it is trusted. Browsers never
// get that connection string.
import crypto from "node:crypto";
import { config } from "./config.mjs";

/** Dates become ISO strings so the rest of the code compares and slices plain strings. */
const fixRow = (row) => {
  for (const k in row) if (row[k] instanceof Date) row[k] = row[k].toISOString();
  return row;
};

function wrap(exec, transaction, script) {
  const db = {
    /** Runs a multi-statement SQL script (migrations). */
    exec: script,
    async all(text, params = []) {
      return (await exec(text, params)).rows.map(fixRow);
    },
    async one(text, params = []) {
      return (await db.all(text, params))[0] ?? null;
    },
    /** Returns the number of rows affected. */
    async run(text, params = []) {
      return (await exec(text, params)).count;
    },
    tx: transaction,
  };
  return db;
}

/** Neon (or any Postgres) from a connection string. */
export async function connectPostgres(rawUrl = config.db.url) {
  if (!rawUrl) throw new Error("DATABASE_URL is not set. See README → Neon setup.");
  const { default: postgres } = await import("postgres");
  // Neon's strings carry sslmode/channel_binding; set TLS ourselves so the driver doesn't
  // forward unknown parameters to the server.
  const u = new URL(rawUrl);
  u.searchParams.delete("sslmode");
  u.searchParams.delete("channel_binding");
  const url = u.toString();
  const local = ["localhost", "127.0.0.1"].includes(u.hostname);
  const sql = postgres(url, {
    max: 10,
    idle_timeout: 30,
    connect_timeout: 15,
    prepare: false, // safe with Neon's PgBouncer pooler (transaction mode)
    ssl: local ? false : "require",
    onnotice: () => {},
  });
  const execWith = (s) => async (text, params) => {
    const rows = await s.unsafe(text, params);
    return { rows: [...rows], count: rows.count ?? rows.length };
  };
  const scriptWith = (s) => (text) => s.unsafe(text).simple();
  const nested = () => Promise.reject(new Error("nested tx"));
  const db = wrap(execWith(sql), (fn) => sql.begin((t) => fn(wrap(execWith(t), nested, scriptWith(t)))), scriptWith(sql));
  db.close = () => sql.end({ timeout: 5 });
  return db;
}

/** PGlite instance (tests, local harness). */
export function fromPglite(pg) {
  const execWith = (p) => async (text, params) => {
    const r = await p.query(text, params);
    return { rows: r.rows, count: r.affectedRows ?? r.rows.length };
  };
  const nested = () => Promise.reject(new Error("nested tx"));
  const db = wrap(execWith(pg), (fn) => pg.transaction((t) => fn(wrap(execWith(t), nested, (text) => t.exec(text)))), (text) => pg.exec(text));
  db.close = () => pg.close();
  db.pg = pg;
  return db;
}

export const now = () => new Date().toISOString();
export const later = (ms) => new Date(Date.now() + ms).toISOString();
export const newId = (prefix) => `${prefix}_${crypto.randomBytes(12).toString("base64url")}`;
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");
export const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
export const month = (d = new Date()) => d.toISOString().slice(0, 7);
export const json = (v) => (v == null ? null : JSON.stringify(v));

export async function audit(db, { userId = null, ip = null, action, target = null, meta = null }) {
  await db.run("insert into audit (user_id, ip, action, target, meta) values ($1, $2, $3, $4, $5::jsonb)", [userId, ip, action, target, json(meta)]);
}

/** Retention: expire tokens and consents, drop reports older than RETENTION_DAYS. */
export async function sweep(db, retentionDays = config.retentionDays) {
  await db.run("delete from tokens where expires_at < now()");
  await db.run("update consents set status = 'expired' where status in ('pending', 'granted') and expires_at < now()");
  const reportsDeleted = await db.run("delete from searches where created_at < now() - make_interval(days => $1::int)", [retentionDays]);
  // Audit entries are kept for one year.
  await db.run("delete from audit where created_at < now() - interval '365 days'");
  await db.run("delete from billing_events where created_at < now() - interval '90 days'");
  // Profiles whose Neon Auth user no longer exists (deleted in the Neon console, say).
  const orphans = await db.run('delete from profiles p where not exists (select 1 from neon_auth."user" u where u.id::text = p.id)').catch(() => 0);
  return { reportsDeleted, orphans };
}
