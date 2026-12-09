// Stripe subscriptions over the REST API (no SDK). Disabled until STRIPE_SECRET_KEY is set.
import crypto from "node:crypto";
import { config } from "./config.mjs";
import { audit, now } from "./db.mjs";
import { fail } from "./http.mjs";

export const billingEnabled = () => Boolean(config.stripe.secret);

async function stripe(path, params) {
  const body = new URLSearchParams();
  const add = (prefix, v) => {
    if (v === undefined || v === null) return;
    if (typeof v === "object") for (const [k, x] of Object.entries(v)) add(`${prefix}[${k}]`, x);
    else body.append(prefix, String(v));
  };
  for (const [k, v] of Object.entries(params)) add(k, v);
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.stripe.secret}`, "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    console.error("[stripe]", res.status, data?.error?.message);
    fail(502, "The payment provider returned an error. Try again shortly.");
  }
  return data;
}

export async function checkoutUrl(user, plan) {
  if (!billingEnabled()) fail(501, "Billing isn't configured on this server yet.");
  const price = config.stripe.prices[plan];
  if (!price) fail(400, "Unknown plan");
  const s = await stripe("checkout/sessions", {
    mode: "subscription",
    "line_items[0][price]": price,
    "line_items[0][quantity]": 1,
    client_reference_id: user.id,
    ...(user.stripe_customer_id ? { customer: user.stripe_customer_id } : { customer_email: user.email }),
    "metadata[plan]": plan,
    "subscription_data[metadata][user_id]": user.id,
    "subscription_data[metadata][plan]": plan,
    success_url: `${config.appUrl}/account?billing=success`,
    cancel_url: `${config.appUrl}/account?billing=cancelled`,
    allow_promotion_codes: "true",
  });
  return s.url;
}

export async function portalUrl(user) {
  if (!billingEnabled()) fail(501, "Billing isn't configured on this server yet.");
  if (!user.stripe_customer_id) fail(400, "No subscription to manage yet.");
  const s = await stripe("billing_portal/sessions", { customer: user.stripe_customer_id, return_url: `${config.appUrl}/account` });
  return s.url;
}

/** Verify the Stripe-Signature header (t=…,v1=…) against the raw body. */
export function verifySignature(raw, header, secret = config.stripe.webhookSecret, toleranceSec = 300) {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(
    String(header)
      .split(",")
      .map((p) => p.split("="))
      .filter((p) => p.length === 2),
  );
  const sigs = String(header)
    .split(",")
    .filter((p) => p.startsWith("v1="))
    .map((p) => p.slice(3));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > toleranceSec) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${t}.${raw.toString("utf8")}`).digest("hex");
  return sigs.some((s) => s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
}

const ACTIVE = new Set(["active", "trialing", "past_due"]);

export function handleEvent(db, event) {
  if (db.prepare("SELECT 1 FROM stripe_events WHERE id = ?").get(event.id)) return "duplicate";
  db.prepare("INSERT INTO stripe_events (id, created_at) VALUES (?, ?)").run(event.id, now());
  const o = event.data?.object || {};
  if (event.type === "checkout.session.completed" && o.client_reference_id) {
    const plan = o.metadata?.plan in config.plans ? o.metadata.plan : "pro";
    db.prepare("UPDATE users SET plan = ?, plan_status = 'active', stripe_customer_id = ?, stripe_subscription_id = ? WHERE id = ?").run(
      plan,
      o.customer,
      o.subscription,
      o.client_reference_id,
    );
    audit(db, { userId: o.client_reference_id, action: "billing.subscribed", meta: { plan } });
    return "subscribed";
  }
  if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
    const user = db.prepare("SELECT id FROM users WHERE stripe_customer_id = ?").get(o.customer);
    if (!user) return "unknown-customer";
    const live = event.type === "customer.subscription.updated" && ACTIVE.has(o.status);
    const plan = live ? (o.metadata?.plan in config.plans ? o.metadata.plan : "pro") : "free";
    db.prepare("UPDATE users SET plan = ?, plan_status = ?, stripe_subscription_id = ? WHERE id = ?").run(plan, o.status, live ? o.id : null, user.id);
    audit(db, { userId: user.id, action: "billing.updated", meta: { plan, status: o.status } });
    return live ? "updated" : "downgraded";
  }
  return "ignored";
}
