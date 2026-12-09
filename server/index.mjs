// Entry point: opens the database, serves the API (and the built SPA in production).
import http from "node:http";
import { assertProductionConfig, config } from "./config.mjs";
import { openDb, sweep } from "./db.mjs";
import { createApp } from "./app.mjs";

assertProductionConfig();

const db = openDb();
const app = createApp({ db });

const runSweep = () => {
  try {
    const r = sweep(db);
    if (r.reportsDeleted) console.log(`[retention] deleted ${r.reportsDeleted} reports older than ${config.retentionDays} days`);
  } catch (e) {
    console.error("[retention]", e);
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
  if (!config.mail.resendKey) console.log("  mail: development mode, messages are written to data/outbox/");
  if (!config.stripe.secret) console.log("  billing: disabled (set STRIPE_SECRET_KEY to enable)");
  if (!config.sources.githubToken) console.log("  github: unauthenticated (60 requests/hour). Set GITHUB_TOKEN for production.");
});

const shutdown = (sig) => {
  console.log(`${sig} received, closing…`);
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 10_000).unref();
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
