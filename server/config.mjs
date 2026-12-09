// All runtime configuration comes from the environment. See .env.example.
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const env = process.env;
const int = (v, d) => (v === undefined || v === "" ? d : Number.parseInt(v, 10));

export const config = {
  env: env.NODE_ENV || "development",
  isProd: env.NODE_ENV === "production",
  host: env.HOST || "127.0.0.1",
  port: int(env.PORT, 4790),
  appUrl: (env.APP_URL || "http://127.0.0.1:5173").replace(/\/$/, ""),
  appName: env.APP_NAME || "Footprint Dossier",
  dataDir: path.resolve(ROOT, env.DATA_DIR || "data"),
  trustProxy: env.TRUST_PROXY === "1" || env.TRUST_PROXY === "true",
  sessionDays: int(env.SESSION_DAYS, 30),
  retentionDays: int(env.RETENTION_DAYS, 90),
  maxConcurrentSearches: int(env.MAX_CONCURRENT_SEARCHES, 3),
  support: env.SUPPORT_EMAIL || "support@example.com",
  company: env.COMPANY_NAME || "Your Company Ltd.",
  jurisdiction: env.JURISDICTION || "India",

  mail: {
    from: env.MAIL_FROM || "Footprint Dossier <no-reply@example.com>",
    resendKey: env.RESEND_API_KEY || "",
  },

  stripe: {
    secret: env.STRIPE_SECRET_KEY || "",
    webhookSecret: env.STRIPE_WEBHOOK_SECRET || "",
    prices: { pro: env.STRIPE_PRICE_PRO || "", team: env.STRIPE_PRICE_TEAM || "" },
  },

  sources: {
    githubToken: env.GITHUB_TOKEN || "",
    hibpKey: env.HIBP_API_KEY || "",
  },

  // Monthly search allowance per plan. Consent requests per day per plan.
  plans: {
    free: { name: "Free", searches: int(env.PLAN_FREE_SEARCHES, 3), consentsPerDay: 1, price: "₹0" },
    pro: { name: "Pro", searches: int(env.PLAN_PRO_SEARCHES, 60), consentsPerDay: 10, price: env.PLAN_PRO_PRICE_LABEL || "₹799 / month" },
    team: { name: "Team", searches: int(env.PLAN_TEAM_SEARCHES, 400), consentsPerDay: 50, price: env.PLAN_TEAM_PRICE_LABEL || "₹3,999 / month" },
  },
};

export function assertProductionConfig() {
  if (!config.isProd) return;
  const missing = [];
  if (!config.appUrl.startsWith("https://")) missing.push("APP_URL must be https:// in production");
  if (!config.mail.resendKey) missing.push("RESEND_API_KEY (emails cannot be delivered without it)");
  if (config.support.endsWith("@example.com")) missing.push("SUPPORT_EMAIL");
  if (config.mail.from.includes("@example.com")) missing.push("MAIL_FROM");
  if (missing.length) {
    console.error("Refusing to start in production. Fix:\n  - " + missing.join("\n  - "));
    process.exit(1);
  }
}
