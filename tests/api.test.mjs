// End-to-end API tests. The database is PGlite (real Postgres in-process) loaded with the same
// migrations Neon runs, plus a small stand-in for Neon Auth's `neon_auth.user` table. Sign-in
// tokens are real EdDSA JWTs signed with a local key, checked by the same verifier production uses.
// Run: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { SignJWT, exportJWK, generateKeyPair } from "jose";

const AUTH_URL = "https://ep-test-123.neonauth.us-east-2.aws.neon.tech/neondb/auth";
const ORIGIN = new URL(AUTH_URL).origin;
process.env.NEON_AUTH_URL = AUTH_URL;
process.env.PLAN_FREE_SEARCHES = "2";
process.env.POLAR_WEBHOOK_SECRET = "whsec_" + Buffer.from("test-webhook-key-123").toString("base64");
process.env.POLAR_PRODUCT_PRO = "prod-pro-1";
process.env.POLAR_PRODUCT_TEAM = "prod-team-1";
const { fromPglite } = await import("../server/db.mjs");
const { migrate } = await import("../server/migrate.mjs");
const { createApp } = await import("../server/app.mjs");
const { createTokenVerifier } = await import("../server/auth.mjs");
const { handleEvent, verifyWebhook } = await import("../server/billing.mjs");
const { normalize, queryIdentity } = await import("../server/verify.mjs");
const { securityHeaders } = await import("../server/http.mjs");

// The part of Neon Auth's schema the server reads.
const NEON_AUTH_SHIM = `
  create schema neon_auth;
  create table neon_auth."user" (
    id uuid primary key default gen_random_uuid(),
    email text not null,
    name text,
    "emailVerified" boolean not null default false
  );
`;

const outbox = [];
let server, base, pg, db, app, privateKey, otherKey;

const fakeReport = (query, type, purpose) => ({
  version: 1,
  query,
  type,
  purpose,
  createdAt: new Date().toISOString(),
  durationMs: 1,
  subject: { label: query },
  accounts: [],
  domains: [],
  emails: [],
  locations: [],
  findings: [],
  timeline: [],
  graph: { nodes: [], edges: [] },
  sources: [],
  notChecked: [],
});

before(async () => {
  pg = new PGlite();
  await pg.exec(NEON_AUTH_SHIM);
  db = fromPglite(pg);
  assert.deepEqual(await migrate(db), ["001_init.sql"]);
  assert.deepEqual(await migrate(db), [], "migrations run once");

  // Stand-in for Neon Auth's signing key (Neon publishes the public half as JWKS).
  const pair = await generateKeyPair("EdDSA", { extractable: true });
  privateKey = pair.privateKey;
  ({ privateKey: otherKey } = await generateKeyPair("EdDSA"));
  const pub = await exportJWK(pair.publicKey);

  app = createApp({
    db,
    staticDir: "/nonexistent",
    verifyToken: createTokenVerifier({ url: AUTH_URL, jwks: { keys: [{ ...pub, kid: "test", alg: "EdDSA" }] } }),
    sendMail: async (m) => outbox.push(m),
    checkGithub: async (u, challenge) => ({ ok: u === "octo-me" || u === "friend-gh", challenge }),
    checkDomain: async () => ({ ok: false, reason: "TXT not found" }),
    runSearch: async ({ query, type, purpose }, emit) => {
      emit({ type: "step", label: "Fake", status: "ok" });
      await new Promise((r) => setTimeout(r, 20));
      return fakeReport(query, type, purpose);
    },
  });
  server = http.createServer(app.handle);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.close();
  await pg.close();
});

const sign = (claims, { key = privateKey, exp = "15m" } = {}) =>
  new SignJWT({ role: "authenticated", emailVerified: true, ...claims })
    .setProtectedHeader({ alg: "EdDSA", kid: "test" })
    .setIssuer(claims.iss ?? ORIGIN)
    .setAudience(claims.aud ?? ORIGIN)
    .setSubject(claims.sub)
    .setIssuedAt()
    .setExpirationTime(exp)
    .sign(key);

function client(token) {
  const call = async (method, p, body, headers = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: res.status, data };
  };
  return { call, token };
}

/** Simulates a Neon Auth sign-up: a row in neon_auth.user and a session JWT carrying its claims. */
async function signedUp(email, { confirmed = true, name = "Test" } = {}) {
  app.limiter.buckets.clear();
  const { rows } = await pg.query(`insert into neon_auth."user" (email, name, "emailVerified") values ($1, $2, $3) returning id`, [email.toLowerCase(), name, confirmed]);
  const id = rows[0].id;
  const c = client(await sign({ sub: id, email: email.toLowerCase(), name, emailVerified: confirmed }));
  c.id = id;
  c.as = async (claims) => {
    const next = client(await sign({ sub: id, email: email.toLowerCase(), name, emailVerified: confirmed, ...claims }));
    next.id = id;
    return next;
  };
  return c;
}

const lastMailTo = (to) => [...outbox].reverse().find((m) => m.to === to);
const linkToken = (m, p) => m.text.match(new RegExp(`${p}[?/](?:token=)?([\\w-]+)`))[1];

test("identifier normalisation", () => {
  assert.equal(normalize("github", "https://github.com/Octo-Me/"), "octo-me");
  assert.equal(normalize("github", "bad--name"), null);
  assert.equal(normalize("domain", "https://www.Example.com/path"), "example.com");
  assert.equal(normalize("email", "Not An Email"), null);
  assert.deepEqual(queryIdentity("Octo-Me"), { kind: "github", searchType: "username", value: "octo-me" });
  assert.equal(queryIdentity("jane doe"), null);
});

test("Neon Auth tokens: only valid, unexpired, correctly issued tokens get in", async () => {
  const u = await signedUp("tokens@test.dev");
  const claims = { sub: u.id, email: "tokens@test.dev" };
  assert.equal((await client().call("GET", "/api/me")).status, 401);
  assert.equal((await client("not-a-jwt").call("GET", "/api/me")).status, 401);
  assert.equal((await client(await sign(claims, { key: otherKey })).call("GET", "/api/me")).status, 401, "wrong signing key");
  assert.equal((await client(await sign(claims, { exp: Math.floor(Date.now() / 1000) - 60 })).call("GET", "/api/me")).status, 401, "expired");
  assert.equal((await client(await sign({ ...claims, aud: "https://other.example" })).call("GET", "/api/me")).status, 401, "wrong audience");
  assert.equal((await client(await sign({ ...claims, iss: "https://evil.neonauth.example" })).call("GET", "/api/me")).status, 401, "wrong issuer");
  assert.equal((await client(await sign({ ...claims, role: "anonymous" })).call("GET", "/api/me")).status, 401, "anonymous role");
  assert.equal((await client(await sign({ ...claims, banned: true })).call("GET", "/api/me")).status, 401, "banned");
  const ghost = crypto.randomUUID();
  assert.equal((await client(await sign({ sub: ghost, email: "ghost@test.dev" })).call("GET", "/api/me")).status, 401, "no such Neon Auth user");

  const me = await u.call("GET", "/api/me");
  assert.equal(me.status, 200);
  assert.equal(me.data.user.email, "tokens@test.dev");
  assert.equal(me.data.user.name, "Test");
  assert.equal(me.data.user.emailVerified, true);
  assert.equal(me.data.user.plan, "free");
});

test("first sign-in creates the profile; unconfirmed users are held back until Neon Auth confirms the email", async () => {
  const u = await signedUp("Later@Test.dev", { confirmed: false });
  assert.equal((await u.call("GET", "/api/me")).data.user.email, "later@test.dev");
  assert.equal((await u.call("GET", "/api/me")).data.user.emailVerified, false);
  const blocked = await u.call("POST", "/api/identities", { kind: "github", value: "octo-me" });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.code, "unverified");
  assert.deepEqual((await u.call("GET", "/api/scope")).data, []);

  // After the code is entered, the next token says emailVerified: true.
  const confirmed = await u.as({ emailVerified: true });
  assert.equal((await confirmed.call("GET", "/api/me")).data.user.emailVerified, true);
  assert.deepEqual((await confirmed.call("GET", "/api/scope")).data.map((s) => s.value), ["later@test.dev"]);
  // An older token still in flight doesn't undo it.
  assert.equal((await u.call("GET", "/api/me")).data.user.emailVerified, true);

  // A changed sign-in email moves the primary identity with it.
  const moved = await u.as({ email: "moved@test.dev", emailVerified: true });
  assert.deepEqual((await moved.call("GET", "/api/scope")).data.map((s) => s.value), ["moved@test.dev"]);
  assert.equal((await pg.query("select count(*)::int n from profiles where id = $1", [u.id])).rows[0].n, 1);
});

test("page security policy lets the browser reach Neon Auth and nothing else", () => {
  const h = {};
  securityHeaders({ setHeader: (k, v) => (h[k] = v) }, { html: true });
  assert.match(h["Content-Security-Policy"], /connect-src 'self' https:\/\/ep-test-123\.neonauth\.us-east-2\.aws\.neon\.tech;/);
});

test("cross-site writes are refused", async () => {
  const u = await signedUp("csrf@test.dev");
  const r = await u.call("POST", "/api/identities", { kind: "github", value: "octo-me" }, { Origin: "https://evil.example" });
  assert.equal(r.status, 403);
});

test("search is limited to verified scope, quota is enforced", async () => {
  const c = await signedUp("owner@test.dev");
  assert.deepEqual((await c.call("GET", "/api/scope")).data.map((s) => s.value), ["owner@test.dev"]);

  const out = await c.call("POST", "/api/searches", { query: "someone-else" });
  assert.equal(out.status, 403);
  assert.equal(out.data.code, "out_of_scope");
  assert.equal((await c.call("POST", "/api/searches", { query: "jane doe" })).status, 400);

  const idn = await c.call("POST", "/api/identities", { kind: "github", value: "octo-me" });
  assert.match(idn.data.instructions, /footprint-verify=/);
  assert.equal((await c.call("POST", `/api/identities/${idn.data.id}/check`, {})).data.verified, true);

  const start = await c.call("POST", "/api/searches", { query: "Octo-Me" });
  assert.equal(start.status, 200, JSON.stringify(start.data));
  await new Promise((r) => setTimeout(r, 120));
  const list = (await c.call("GET", "/api/searches")).data;
  assert.equal(list.length, 1);
  assert.equal(list[0].purpose, "self");
  assert.equal(list[0].label, "octo-me");
  const report = (await c.call("GET", `/api/searches/${list[0].id}`)).data;
  assert.equal(report.query, "octo-me");

  await c.call("POST", "/api/searches", { query: "owner@test.dev" });
  await new Promise((r) => setTimeout(r, 120));
  const third = await c.call("POST", "/api/searches", { query: "octo-me" });
  assert.equal(third.status, 402);
  assert.equal(third.data.code, "quota");
  assert.equal((await c.call("GET", "/api/me")).data.user.usage.searches, 2);

  const other = await signedUp("other@test.dev");
  assert.equal((await other.call("GET", `/api/searches/${list[0].id}`)).status, 404);
});

test("email identity needs the emailed code", async () => {
  const c = await signedUp("codes@test.dev");
  const idn = (await c.call("POST", "/api/identities", { kind: "email", value: "second@test.dev" })).data;
  const code = lastMailTo("second@test.dev").text.match(/Code: (\d{6})/)[1];
  const wrong = await c.call("POST", `/api/identities/${idn.id}/check`, { code: code === "000000" ? "111111" : "000000" });
  assert.equal(wrong.status, 422);
  assert.equal((await c.call("POST", `/api/identities/${idn.id}/check`, { code })).data.verified, true);
});

test("consent: subject approves, verifies GitHub, then revokes and reports are deleted", async () => {
  const c = await signedUp("requester@test.dev");
  const created = await c.call("POST", "/api/consents", {
    subjectEmail: "friend@test.dev",
    subjectName: "Friend",
    reason: "Auditing my friend's public footprint at their request.",
    identifiers: [{ kind: "github", value: "friend-gh" }],
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  assert.equal((await c.call("POST", "/api/searches", { query: "friend-gh" })).status, 403);

  const token = linkToken(lastMailTo("friend@test.dev"), "/consent");
  const subject = client();
  const view = (await subject.call("GET", `/api/consent/${token}`)).data;
  assert.equal(view.requester.email, "requester@test.dev");
  assert.equal(view.status, "pending");

  assert.equal((await subject.call("POST", `/api/consent/${token}/grant`, {})).data.status, "granted");
  assert.deepEqual((await c.call("GET", "/api/scope")).data.filter((s) => s.basis === "consent").map((s) => s.value), ["friend@test.dev"]);
  assert.equal((await subject.call("POST", `/api/consent/${token}/check`, { kind: "github", value: "friend-gh" })).status, 200);

  assert.equal((await c.call("POST", "/api/searches", { query: "friend-gh" })).status, 200);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal((await c.call("GET", "/api/searches")).data.length, 1);

  assert.equal((await subject.call("POST", `/api/consent/${token}/revoke`, { block: true })).data.status, "revoked");
  assert.equal((await c.call("GET", "/api/searches")).data.length, 0);
  assert.equal((await c.call("POST", "/api/searches", { query: "friend-gh" })).status, 403);

  const again = await c.call("POST", "/api/consents", { subjectEmail: "friend@test.dev", reason: "Trying again after they said no, which should fail." });
  assert.equal(again.status, 403);
});

test("every table has row-level security on, so no other database role can read it", async () => {
  const { rows } = await pg.query("select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity");
  assert.deepEqual(rows, []);
  await pg.exec("create role outsider nologin; grant usage on schema public to outsider; grant select on profiles to outsider;");
  await pg.exec("set role outsider");
  try {
    assert.equal((await pg.query("select * from profiles")).rows.length, 0, "no policies → no rows");
    await assert.rejects(pg.query("select * from searches"), /permission denied/);
  } finally {
    await pg.exec("reset role");
  }
});

test("account export and deletion", async () => {
  const c = await signedUp("leaver@test.dev");
  const exp = await c.call("GET", "/api/me/export");
  assert.equal(exp.data.account.email, "leaver@test.dev");
  assert.equal((await c.call("POST", "/api/me/delete", {})).status, 400);
  const del = await c.call("POST", "/api/me/delete", { confirm: "DELETE" });
  assert.equal(del.status, 200);
  assert.equal(del.data.signInRemoved, true);
  assert.equal((await pg.query(`select count(*)::int n from neon_auth."user" where id = $1`, [c.id])).rows[0].n, 0);
  assert.equal((await c.call("GET", "/api/me")).status, 401, "the still-unexpired token doesn't recreate the account");
  assert.equal((await pg.query("select count(*)::int n from profiles where id = $1", [c.id])).rows[0].n, 0);
  assert.equal((await pg.query("select count(*)::int n from audit where user_id = $1", [c.id])).rows[0].n, 0);
});

test("Polar webhooks: signature, plan changes, duplicates and late deliveries", async () => {
  const secret = process.env.POLAR_WEBHOOK_SECRET;
  const deliver = (id, ts, payload, key = Buffer.from(secret.slice(6), "base64")) => {
    const raw = Buffer.from(JSON.stringify(payload));
    const sig = crypto.createHmac("sha256", key).update(`${id}.${ts}.${raw}`).digest("base64");
    return { raw, headers: { "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": `v1,${sig}` } };
  };
  const nowS = Math.floor(Date.now() / 1000);
  const ok = deliver("msg_1", nowS, { type: "x" });
  assert.equal(verifyWebhook(ok.raw, ok.headers), true);
  assert.equal(verifyWebhook(Buffer.from('{"type":"y"}'), ok.headers), false, "tampered body");
  const old = deliver("msg_2", nowS - 3600, { type: "x" });
  assert.equal(verifyWebhook(old.raw, old.headers), false, "too old");
  const legacy = deliver("msg_3", nowS, { type: "x" }, Buffer.from(secret, "utf8"));
  assert.equal(verifyWebhook(legacy.raw, legacy.headers), true, "pre-Sept-2026 secret scheme");

  const u = await signedUp("payer@test.dev");
  await u.call("GET", "/api/me"); // first visit creates the profile Polar's external id points at
  const state = (subs) => ({ type: "customer.state_changed", data: { id: "cus_1", external_id: u.id, active_subscriptions: subs } });

  // Through the HTTP route.
  const d = deliver("msg_10", nowS, state([{ product_id: "prod-pro-1", status: "active" }]));
  const res = await fetch(base + "/api/billing/webhook", { method: "POST", headers: { ...d.headers, "Content-Type": "application/json" }, body: d.raw });
  assert.equal(res.status, 202);
  let me = (await u.call("GET", "/api/me")).data.user;
  assert.equal(me.plan, "pro");
  assert.equal(me.hasBillingAccount, true);
  const bad = await fetch(base + "/api/billing/webhook", { method: "POST", headers: { ...d.headers, "webhook-signature": "v1,AAAA" }, body: d.raw });
  assert.equal(bad.status, 403);

  assert.equal(await handleEvent(db, "msg_10", nowS, state([])), "duplicate");
  assert.equal(await handleEvent(db, "msg_11", nowS + 5, state([{ product_id: "prod-team-1", status: "active" }, { product_id: "prod-pro-1", status: "active" }])), "subscribed");
  assert.equal((await u.call("GET", "/api/me")).data.user.plan, "team");
  assert.equal(await handleEvent(db, "msg_12", nowS - 100, state([])), "stale-or-unknown", "an older state arriving late is ignored");
  assert.equal(await handleEvent(db, "msg_13", nowS + 10, state([])), "free");
  me = (await u.call("GET", "/api/me")).data.user;
  assert.equal(me.plan, "free");
  assert.equal(await handleEvent(db, "msg_14", nowS, { type: "customer.state_changed", data: { external_id: "not-a-uuid" } }), "no-external-id");
});
