// Entry point: connects to Neon Postgres, serves the API (and the built SPA in production).
import http from "node:http";
import { assertProductionConfig, config } from "./config.mjs";
import { connectPostgres, sweep } from "./db.mjs";
import { createApp } from "./app.mjs";

assertProductionConfig();

if (!config.db.url || !config.neonAuth.url) {
  console.error('Neon isn\'t configured. Set DATABASE_URL and NEON_AUTH_URL in .env.\nSee README.md → "Neon setup".');
  process.exit(1);
}

const db = await connectPostgres();
try {
  await db.one("select 1 from profiles limit 1");
} catch (e) {
  console.error(`Can't use the database: ${e.message}\nRun \`npm run migrate\` first (README → "Neon setup").`);
  process.exit(1);
}
const app = createApp({ db });

const runSweep = async () => {
  try {
    const r = await sweep(db);
    if (r.reportsDeleted) console.log(`[retention] deleted ${r.reportsDeleted} reports older than ${config.retentionDays} days`);
  } catch (e) {
    console.error("[retention]", e.message);
  }
};
runSweep();
setInterval(runSweep, 3600_000).unref();

const server = http.createServer(app.handle);
server.headersTimeout = 20_000;
server.requestTimeout = 30_000; // SSE responses are exempt once headers are sent
server.keepAliveTimeout = 65_000;

server.listen(config.port, config.host, () => {
  console.log(`${config.appName} API listening on http://${config.host}:${config.port} (${config.env})`);
  console.log(`  neon auth: ${config.neonAuth.url}`);
  if (!config.mail.resendKey) console.log("  mail: development mode, messages are written to data/outbox/");
  if (!config.polar.token) console.log("  billing: disabled (set POLAR_ACCESS_TOKEN to enable)");
  else if (config.polar.sandbox) console.log("  billing: Polar SANDBOX");
  if (!config.sources.githubToken) console.log("  github: unauthenticated (60 requests/hour). Set GITHUB_TOKEN for production.");
});

const shutdown = (sig) => {
  console.log(`${sig} received, closing…`);
  server.close(async () => {
    await db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 10_000).unref();
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
