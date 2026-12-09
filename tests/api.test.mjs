// End-to-end API tests against an in-memory database with fake collectors and mail.
// Run: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";

process.env.PLAN_FREE_SEARCHES = "2";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
const { openDb } = await import("../server/db.mjs");
const { createApp } = await import("../server/app.mjs");
const { verifySignature } = await import("../server/billing.mjs");
const { normalize, queryIdentity } = await import("../server/verify.mjs");

const outbox = [];
let server;
let base;
let db;
let app;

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
  db = openDb(":memory:");
  app = createApp({
    db,
    staticDir: "/nonexistent",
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

after(() => {
  server.close();
  db.close();
});

function client() {
  let cookie = "";
  const call = async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: res.status, data };
  };
  return { call };
}

const lastMailTo = (to) => [...outbox].reverse().find((m) => m.to === to);
const linkToken = (m, path) => m.text.match(new RegExp(`${path}[?/](?:token=)?([\\w-]+)`))[1];

async function signedUp(email) {
  app.limiter.buckets.clear(); // sign-up limit is per IP; every test user shares 127.0.0.1
  const c = client();
  const r = await c.call("POST", "/api/auth/signup", { email, password: "correct horse battery", acceptTerms: true, name: "Test" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const token = linkToken(lastMailTo(email), "/verify-email");
  assert.equal((await c.call("POST", "/api/auth/verify-email", { token })).status, 200);
  return c;
}

test("identifier normalisation", () => {
  assert.equal(normalize("github", "https://github.com/Octo-Me/"), "octo-me");
  assert.equal(normalize("github", "bad--name"), null);
  assert.equal(normalize("domain", "https://www.Example.com/path"), "example.com");
  assert.equal(normalize("email", "Not An Email"), null);
  assert.deepEqual(queryIdentity("Octo-Me"), { kind: "github", searchType: "username", value: "octo-me" });
  assert.equal(queryIdentity("jane doe"), null);
});

test("signup validation, login and rate-safe errors", async () => {
  const c = client();
  assert.equal((await c.call("POST", "/api/auth/signup", { email: "a@b.co", password: "short", acceptTerms: true })).status, 400);
  assert.equal((await c.call("POST", "/api/auth/signup", { email: "a@b.co", password: "long enough password", acceptTerms: false })).status, 400);
  await signedUp("login@test.dev");
  const bad = await client().call("POST", "/api/auth/login", { email: "login@test.dev", password: "wrong password!!" });
  assert.equal(bad.status, 401);
  const good = await client().call("POST", "/api/auth/login", { email: "LOGIN@test.dev", password: "correct horse battery" });
  assert.equal(good.status, 200);
  assert.equal(good.data.user.emailVerified, true);
});

test("unauthenticated and cross-site requests are refused", async () => {
  assert.equal((await client().call("GET", "/api/searches")).status, 401);
  const res = await fetch(base + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
    body: JSON.stringify({ email: "x@y.zz", password: "x" }),
  });
  assert.equal(res.status, 403);
});

test("search is limited to verified scope, quota is enforced", async () => {
  const c = await signedUp("owner@test.dev");
  // Account email is verified on signup confirmation, so it is in scope.
  const scope = (await c.call("GET", "/api/scope")).data;
  assert.deepEqual(scope.map((s) => s.value), ["owner@test.dev"]);

  const out = await c.call("POST", "/api/searches", { query: "someone-else" });
  assert.equal(out.status, 403);
  assert.equal(out.data.code, "out_of_scope");
  assert.equal((await c.call("POST", "/api/searches", { query: "jane doe" })).status, 400);

  const idn = await c.call("POST", "/api/identities", { kind: "github", value: "octo-me" });
  assert.match(idn.data.instructions, /footprint-verify=/);
  assert.equal((await c.call("POST", `/api/identities/${idn.data.id}/check`, {})).data.verified, true);

  const start = await c.call("POST", "/api/searches", { query: "Octo-Me" });
  assert.equal(start.status, 200, JSON.stringify(start.data));
  await new Promise((r) => setTimeout(r, 80));
  const list = (await c.call("GET", "/api/searches")).data;
  assert.equal(list.length, 1);
  assert.equal(list[0].purpose, "self");
  const report = (await c.call("GET", `/api/searches/${list[0].id}`)).data;
  assert.equal(report.query, "octo-me");

  await c.call("POST", "/api/searches", { query: "owner@test.dev" });
  await new Promise((r) => setTimeout(r, 80));
  const third = await c.call("POST", "/api/searches", { query: "octo-me" });
  assert.equal(third.status, 402);
  assert.equal(third.data.code, "quota");

  // Another user cannot read it.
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
  // Email is in scope after approval; GitHub only after the subject proves ownership.
  assert.deepEqual((await c.call("GET", "/api/scope")).data.filter((s) => s.basis === "consent").map((s) => s.value), ["friend@test.dev"]);
  const checked = await subject.call("POST", `/api/consent/${token}/check`, { kind: "github", value: "friend-gh" });
  assert.equal(checked.status, 200);

  assert.equal((await c.call("POST", "/api/searches", { query: "friend-gh" })).status, 200);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal((await c.call("GET", "/api/searches")).data.length, 1);

  assert.equal((await subject.call("POST", `/api/consent/${token}/revoke`, { block: true })).data.status, "revoked");
  assert.equal((await c.call("GET", "/api/searches")).data.length, 0);
  assert.equal((await c.call("POST", "/api/searches", { query: "friend-gh" })).status, 403);

  // Blocked subject can't be asked again.
  const again = await c.call("POST", "/api/consents", { subjectEmail: "friend@test.dev", reason: "Trying again after they said no, which should fail." });
  assert.equal(again.status, 403);
});

test("account export and deletion", async () => {
  const c = await signedUp("leaver@test.dev");
  const exp = await c.call("GET", "/api/me/export");
  assert.equal(exp.data.account.email, "leaver@test.dev");
  assert.equal(exp.data.account.pass_hash, undefined);
  assert.equal((await c.call("POST", "/api/me/delete", { password: "nope nope nope" })).status, 400);
  assert.equal((await c.call("POST", "/api/me/delete", { password: "correct horse battery" })).status, 200);
  assert.equal((await c.call("GET", "/api/me")).status, 401);
});

test("stripe webhook signature", () => {
  const raw = Buffer.from('{"id":"evt_1"}');
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", "whsec_test").update(`${t}.${raw}`).digest("hex");
  assert.equal(verifySignature(raw, `t=${t},v1=${sig}`, "whsec_test"), true);
  assert.equal(verifySignature(raw, `t=${t},v1=${"0".repeat(64)}`, "whsec_test"), false);
  assert.equal(verifySignature(raw, `t=${t - 1000},v1=${sig}`, "whsec_test"), false);
});
