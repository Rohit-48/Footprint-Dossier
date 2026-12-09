// Polar (polar.sh) subscriptions over the REST API, no SDK. Disabled until POLAR_ACCESS_TOKEN is set.
//
// Flow: Account → "Choose plan" → Polar checkout (our user id is the Polar external customer id)
// → Polar sends `customer.state_changed` webhooks → we set the user's plan from the customer's
// active subscriptions. Changing or cancelling happens in Polar's customer portal.
import crypto from "node:crypto";
import { config } from "./config.mjs";
import { audit } from "./db.mjs";
import { fail } from "./http.mjs";

export const billingEnabled = () => Boolean(config.polar.token);
const base = () => (config.polar.sandbox ? "https://sandbox-api.polar.sh" : "https://api.polar.sh");

async function polar(path, body) {
  const res = await fetch(`${base()}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.polar.token}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    console.error("[polar]", res.status, JSON.stringify(data?.detail ?? data)?.slice(0, 500));
    fail(502, "The payment provider returned an error. Try again shortly.");
  }
  return data;
}

export async function checkoutUrl(user, plan) {
  if (!billingEnabled()) fail(501, "Billing isn't configured on this server yet.");
  const product = config.polar.products[plan];
  if (!product) fail(400, "That plan isn't available.");
  if (user.plan !== "free" && user.billing_customer_id) fail(409, "You already have a subscription. Change plans from Manage billing.");
  const c = await polar("/v1/checkouts/", {
    products: [product],
    external_customer_id: user.id,
    customer_email: user.email,
    ...(user.name ? { customer_name: user.name } : {}),
    success_url: `${config.appUrl}/account?billing=success`,
    return_url: `${config.appUrl}/account`,
    metadata: { plan, user_id: user.id },
  });
  return c.url;
}

export async function portalUrl(user) {
  if (!billingEnabled()) fail(501, "Billing isn't configured on this server yet.");
  if (!user.billing_customer_id) fail(400, "No subscription to manage yet.");
  const s = await polar("/v1/customer-sessions/", { external_customer_id: user.id, return_url: `${config.appUrl}/account` });
  return s.customer_portal_url;
}

/**
 * Standard Webhooks signature check (what Polar uses).
 * Signed content: `${webhook-id}.${webhook-timestamp}.${raw body}`, HMAC-SHA256, base64.
 * Header `webhook-signature` holds one or more space-separated `v1,<base64>` entries.
 * Secret: Standard Webhooks keys are `whsec_<base64>`; Polar endpoints created before
 * September 2026 used the UTF-8 bytes of the whole secret string instead. Both are accepted.
 */
export function verifyWebhook(raw, headers, secret = config.polar.webhookSecret, toleranceSec = 300) {
  const id = headers["webhook-id"];
  const ts = headers["webhook-timestamp"];
  const sig = headers["webhook-signature"];
  if (!secret || !id || !ts || !sig) return false;
  const t = Number(ts);
  if (!Number.isFinite(t) || Math.abs(Date.now() / 1000 - t) > toleranceSec) return false;

  const keys = [Buffer.from(secret, "utf8")];
  if (secret.startsWith("whsec_")) keys.unshift(Buffer.from(secret.slice(6), "base64"));
  const content = Buffer.concat([Buffer.from(`${id}.${ts}.`), Buffer.isBuffer(raw) ? raw : Buffer.from(raw)]);
  const given = String(sig)
    .split(" ")
    .map((s) => s.split(","))
    .filter(([v, s]) => v === "v1" && s)
    .map(([, s]) => Buffer.from(s));
  return keys.some((key) => {
    const expected = Buffer.from(crypto.createHmac("sha256", key).update(content).digest("base64"));
    return given.some((g) => g.length === expected.length && crypto.timingSafeEqual(g, expected));
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RANK = { free: 0, pro: 1, team: 2 };

/** Plan from a list of active subscriptions: the highest tier whose product we sell. */
export function planFrom(subscriptions = []) {
  let best = { plan: "free", status: null };
  for (const s of subscriptions) {
    const plan = Object.entries(config.polar.products).find(([, id]) => id && id === s.product_id)?.[0];
    if (plan && RANK[plan] > RANK[best.plan]) best = { plan, status: s.status || "active" };
  }
  return best;
}

/**
 * Handles one verified delivery. Idempotent on webhook-id. Out-of-order safe: a state older
 * than the one already applied is ignored.
 */
export async function handleEvent(db, deliveryId, sentAt, event) {
  const fresh = await db.run("insert into billing_events (id) values ($1) on conflict (id) do nothing", [deliveryId]);
  if (!fresh) return "duplicate";
  if (event.type !== "customer.state_changed") return "ignored";

  const c = event.data || {};
  const userId = c.external_id;
  if (!userId || !UUID.test(userId)) return "no-external-id";
  const { plan, status } = planFrom(c.active_subscriptions);
  const changed = await db.run(
    `update profiles set plan = $2, plan_status = $3, billing_customer_id = coalesce($4, billing_customer_id), billing_synced_at = $5
      where id = $1 and (billing_synced_at is null or billing_synced_at <= $5)`,
    [userId, plan, status, c.id || null, new Date(sentAt * 1000).toISOString()],
  );
  if (!changed) return "stale-or-unknown";
  await audit(db, { userId, action: "billing.updated", meta: { plan, status } });
  return plan === "free" ? "free" : "subscribed";
}
