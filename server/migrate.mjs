// Applies db/migrations/*.sql in order, once each, recording them in schema_migrations.
// Run: npm run migrate   (uses DATABASE_URL_UNPOOLED if set, else DATABASE_URL)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, config } from "./config.mjs";

export const MIGRATIONS_DIR = path.join(ROOT, "db", "migrations");

export async function migrate(db, dir = MIGRATIONS_DIR, log = () => {}) {
  await db.run("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
  await db.run("alter table schema_migrations enable row level security");
  const done = new Set((await db.all("select name from schema_migrations")).map((r) => r.name));
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const applied = [];
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), "utf8");
    await db.tx(async (t) => {
      await t.exec(sql);
      await t.run("insert into schema_migrations (name) values ($1)", [f]);
    });
    applied.push(f);
    log(`applied ${f}`);
  }
  return applied;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { connectPostgres } = await import("./db.mjs");
  const db = await connectPostgres(config.db.unpooledUrl || config.db.url);
  try {
    const applied = await migrate(db, MIGRATIONS_DIR, console.log);
    console.log(applied.length ? `Done: ${applied.length} migration(s) applied.` : "Up to date.");
  } catch (e) {
    console.error("Migration failed:", e.message);
    process.exitCode = 1;
  } finally {
    await db.close();
  }
}
