// HTTP API. createApp() takes its dependencies so tests can inject fakes.
import fs from "node:fs";
import path from "node:path";
import { config, ROOT } from "./config.mjs";
import { audit, later, month, newId, now, randomToken, sha256, tx } from "./db.mjs";
import {
  HttpError,
  RateLimiter,
  assertSameOrigin,
  clientIp,
  cookie,
  email as emailField,
  fail,
  parseCookies,
  readJson,
  readRaw,
  securityHeaders,
  send,
  str,
} from "./http.mjs";
import {
  SESSION_COOKIE,
  checkCode,
  consumeToken,
  createSession,
  destroyAllSessions,
  destroySession,
  hashPassword,
  issueCode,
  issueToken,
  passwordProblem,
  sessionUser,
  verifyPassword,
} from "./auth.mjs";
import { compose, sendMail as realSendMail } from "./mail.mjs";
import { KINDS, checkDomain as realCheckDomain, checkGithub as realCheckGithub, instructions, newChallenge, normalize, queryIdentity } from "./verify.mjs";
import { billingEnabled, checkoutUrl, handleEvent, portalUrl, verifySignature } from "./billing.mjs";
import { runSearch as realRunSearch } from "./search.mjs";

const DAY = 86400000;
const CONSENT_PENDING_DAYS = 14;
const CONSENT_VALID_DAYS = 30;

const publicUser = (u, db) => {
  const plan = config.plans[u.plan] || config.plans.free;
  const used = db.prepare("SELECT searches FROM usage WHERE user_id = ? AND month = ?").get(u.id, month())?.searches || 0;
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    emailVerified: Boolean(u.email_verified_at),
    plan: u.plan,
    planName: plan.name,
    planStatus: u.plan_status,
    hasBillingAccount: Boolean(u.stripe_customer_id),
    usage: { month: month(), searches: used, limit: plan.searches },
    createdAt: u.created_at,
  };
};

function summaryOf(r) {
  return {
    label: r.subject?.label,
    avatar: r.subject?.avatar,
    counts: {
      accounts: r.accounts?.filter((a) => a.confidence === "confirmed").length ?? 0,
      critical: r.findings?.filter((x) => x.severity === "critical" || x.severity === "high").length ?? 0,
    },
  };
}

function consentView(c, { forSubject = false, requester } = {}) {
  const scope = JSON.parse(c.scope);
  return {
    id: c.id,
    subjectEmail: c.subject_email,
    subjectName: c.subject_name,
    reason: c.reason,
    status: c.status,
    createdAt: c.created_at,
    respondedAt: c.responded_at,
    expiresAt: c.expires_at,
    scope: scope.map((s) => ({
      kind: s.kind,
      value: s.value,
      verified: Boolean(s.verifiedAt),
      ...(forSubject && !s.verifiedAt && s.kind !== "email" ? { instructions: instructions(s.kind, s.value, s.challenge) } : {}),
    })),
    ...(requester ? { requester } : {}),
  };
}

export function createApp({
  db,
  runSearch = realRunSearch,
  sendMail = realSendMail,
  checkGithub = realCheckGithub,
  checkDomain = realCheckDomain,
  staticDir = path.join(ROOT, "dist"),
} = {}) {
  const limiter = new RateLimiter();
  const jobs = new Map();
  let running = 0;

  const mail = async (to, subject, body) => {
    try {
      await sendMail({ to, subject, ...compose(body) });
    } catch (e) {
      console.error("[mail] failed:", e.message);
      fail(502, "We couldn't send the email. Try again in a few minutes.");
    }
  };

  async function sendVerification(user) {
    const raw = issueToken(db, "verify_email", user.id, { ttlMs: 2 * DAY, data: { email: user.email } });
    await mail(user.email, "Confirm your email address", {
      title: "Confirm your email",
      lines: [`Hi${user.name ? " " + user.name : ""}, confirm this address to start using ${config.appName}. The link expires in 48 hours.`],
      action: { label: "Confirm email", url: `${config.appUrl}/verify-email?token=${raw}` },
    });
  }

  /* ---------------------------------------------------------------- */
  /* Scope: what this user may search                                  */
  /* ---------------------------------------------------------------- */

  function scopeFor(userId) {
    const out = [];
    for (const i of db.prepare("SELECT kind, value FROM identities WHERE user_id = ? AND verified_at IS NOT NULL ORDER BY created_at").all(userId))
      out.push({ kind: i.kind, value: i.value, basis: "self" });
    for (const c of db.prepare("SELECT * FROM consents WHERE requester_id = ? AND status = 'granted' AND expires_at > ?").all(userId, now())) {
      for (const s of JSON.parse(c.scope))
        if (s.verifiedAt) out.push({ kind: s.kind, value: s.value, basis: "consent", consentId: c.id, subject: c.subject_name || c.subject_email, expiresAt: c.expires_at });
    }
    return out;
  }

  function authorize(userId, query, type) {
    const id = queryIdentity(query, type);
    if (!id) fail(400, "Enter an exact username, email address or domain. Names with spaces can't be searched.");
    const match = scopeFor(userId).find((s) => s.kind === id.kind && s.value === id.value);
    if (!match)
      fail(403, `${id.value} isn't in your verified scope. Verify you own it under Identities, or get the person's consent under Consents.`, {
        code: "out_of_scope",
      });
    return { ...id, ...match };
  }

  /* ---------------------------------------------------------------- */
  /* Routes                                                            */
  /* ---------------------------------------------------------------- */

  const routes = [];
  const route = (method, pattern, handler, opts = {}) => routes.push({ method, pattern, handler, ...opts });

  route("GET", /^\/api\/health$/, () => ({ ok: true, time: now() }), { public: true });

  route(
    "GET",
    /^\/api\/config$/,
    () => ({
      appName: config.appName,
      company: config.company,
      support: config.support,
      jurisdiction: config.jurisdiction,
      retentionDays: config.retentionDays,
      billing: billingEnabled(),
      plans: Object.entries(config.plans).map(([id, p]) => ({ id, ...p, purchasable: id !== "free" && Boolean(config.stripe.prices[id]) })),
    }),
    { public: true },
  );

  // ---- Accounts ----

  route(
    "POST",
    /^\/api\/auth\/signup$/,
    async ({ req, body, ip, res }) => {
      limiter.check(`signup:${ip}`, 5, 3600_000, "Too many sign-ups from this network. Try again later.");
      const email = emailField(body.email);
      const name = body.name ? str(body.name, { max: 80, name: "Name" }) : null;
      if (body.acceptTerms !== true) fail(400, "You must accept the Terms and Acceptable Use Policy.");
      const problem = passwordProblem(body.password, email);
      if (problem) fail(400, problem);
      if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) fail(409, "An account with this email already exists. Sign in or reset your password.");
      const pass = await hashPassword(body.password);
      const id = newId("usr");
      tx(db, () => {
        db.prepare("INSERT INTO users (id, email, pass_hash, name, accepted_terms_at, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, email, pass, name, now(), now());
        db.prepare("INSERT INTO identities (id, user_id, kind, value, challenge, created_at) VALUES (?, ?, 'email', ?, 'account-email', ?)").run(newId("idn"), id, email, now());
      });
      audit(db, { userId: id, ip, action: "account.created" });
      const user = db.prepare("SELECT * FROM users WHERE id = ?").get(id);
      await sendVerification(user).catch(() => {});
      const raw = createSession(db, id, { ip, ua: req.headers["user-agent"] });
      res.setHeader("Set-Cookie", cookie(SESSION_COOKIE, raw, { maxAge: config.sessionDays * 86400 }));
      return { user: publicUser(user, db) };
    },
    { public: true },
  );

  route(
    "POST",
    /^\/api\/auth\/login$/,
    async ({ req, body, ip, res }) => {
      limiter.check(`login:${ip}`, 20, 15 * 60_000, "Too many sign-in attempts. Wait 15 minutes.");
      const email = emailField(body.email);
      limiter.check(`login-acct:${email}`, 8, 15 * 60_000, "Too many sign-in attempts for this account. Wait 15 minutes or reset your password.");
      const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
      const ok = await verifyPassword(String(body.password || ""), user?.pass_hash);
      if (!user || !ok) {
        audit(db, { userId: user?.id, ip, action: "auth.login_failed", target: user ? null : sha256(email).slice(0, 16) });
        fail(401, "Email or password is incorrect.");
      }
      const raw = createSession(db, user.id, { ip, ua: req.headers["user-agent"] });
      audit(db, { userId: user.id, ip, action: "auth.login" });
      res.setHeader("Set-Cookie", cookie(SESSION_COOKIE, raw, { maxAge: config.sessionDays * 86400 }));
      return { user: publicUser(user, db) };
    },
    { public: true },
  );

  route(
    "POST",
    /^\/api\/auth\/logout$/,
    ({ cookies, res }) => {
      destroySession(db, cookies[SESSION_COOKIE]);
      res.setHeader("Set-Cookie", cookie(SESSION_COOKIE, "", { maxAge: 0 }));
      return { ok: true };
    },
    { public: true },
  );

  route(
    "POST",
    /^\/api\/auth\/verify-email$/,
    ({ body, ip }) => {
      const t = consumeToken(db, "verify_email", body.token);
      if (!t) fail(400, "This link is invalid or has expired. Sign in and send a new one.");
      const user = db.prepare("SELECT * FROM users WHERE id = ?").get(t.user_id);
      if (!user || user.email !== t.data?.email) fail(400, "This link no longer matches your account email.");
      tx(db, () => {
        db.prepare("UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?").run(now(), user.id);
        db.prepare("UPDATE identities SET verified_at = COALESCE(verified_at, ?) WHERE user_id = ? AND kind = 'email' AND value = ?").run(now(), user.id, user.email);
      });
      audit(db, { userId: user.id, ip, action: "account.email_verified" });
      return { ok: true };
    },
    { public: true },
  );

  route("POST", /^\/api\/auth\/resend-verification$/, async ({ user }) => {
    if (user.email_verified_at) return { ok: true, already: true };
    limiter.check(`resend:${user.id}`, 3, 3600_000, "You've asked for several emails already. Check spam, or try again in an hour.");
    await sendVerification(user);
    return { ok: true };
  });

  route(
    "POST",
    /^\/api\/auth\/forgot$/,
    async ({ body, ip }) => {
      limiter.check(`forgot:${ip}`, 5, 3600_000);
      const email = emailField(body.email);
      const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
      if (user && !limiter.hit(`forgot-acct:${user.id}`, 3, 3600_000)) {
        const raw = issueToken(db, "reset_password", user.id, { ttlMs: 3600_000 });
        await mail(user.email, "Reset your password", {
          title: "Reset your password",
          lines: ["Someone asked to reset the password for this account. If it was you, use the link below within an hour. If not, ignore this email; nothing changes."],
          action: { label: "Choose a new password", url: `${config.appUrl}/reset-password?token=${raw}` },
        }).catch(() => {});
        audit(db, { userId: user.id, ip, action: "auth.reset_requested" });
      }
      return { ok: true }; // same answer whether or not the account exists
    },
    { public: true },
  );

  route(
    "POST",
    /^\/api\/auth\/reset$/,
    async ({ body, ip }) => {
      const t = consumeToken(db, "reset_password", body.token);
      if (!t) fail(400, "This reset link is invalid or has expired. Request a new one.");
      const user = db.prepare("SELECT * FROM users WHERE id = ?").get(t.user_id);
      const problem = passwordProblem(body.password, user.email);
      if (problem) fail(400, problem);
      db.prepare("UPDATE users SET pass_hash = ?, email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?").run(await hashPassword(body.password), now(), user.id);
      db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id);
      audit(db, { userId: user.id, ip, action: "auth.password_reset" });
      return { ok: true };
    },
    { public: true },
  );

  route("GET", /^\/api\/me$/, ({ user }) => ({ user: publicUser(user, db) }));

  route("POST", /^\/api\/me\/password$/, async ({ user, body, ip }) => {
    if (!(await verifyPassword(String(body.current || ""), user.pass_hash))) fail(400, "Current password is incorrect.");
    const problem = passwordProblem(body.next, user.email);
    if (problem) fail(400, problem);
    db.prepare("UPDATE users SET pass_hash = ? WHERE id = ?").run(await hashPassword(body.next), user.id);
    destroyAllSessions(db, user.id, user.session_hash);
    audit(db, { userId: user.id, ip, action: "account.password_changed" });
    return { ok: true };
  });

  route("GET", /^\/api\/me\/export$/, ({ user, res, ip }) => {
    const { pass_hash: _p, session_hash: _s, ...account } = user;
    const data = {
      exportedAt: now(),
      account,
      identities: db.prepare("SELECT kind, value, verified_at, created_at FROM identities WHERE user_id = ?").all(user.id),
      consentsRequested: db.prepare("SELECT * FROM consents WHERE requester_id = ?").all(user.id).map((c) => consentView(c)),
      searches: db
        .prepare("SELECT id, query, type, basis, note, created_at, report FROM searches WHERE user_id = ?")
        .all(user.id)
        .map((s) => ({ ...s, report: JSON.parse(s.report) })),
      activity: db.prepare("SELECT action, target, ip, created_at FROM audit WHERE user_id = ? ORDER BY id").all(user.id),
    };
    audit(db, { userId: user.id, ip, action: "account.exported" });
    send(res, 200, data, { "Content-Disposition": `attachment; filename="footprint-export-${now().slice(0, 10)}.json"` });
  });

  route("POST", /^\/api\/me\/delete$/, async ({ user, body, res }) => {
    if (!(await verifyPassword(String(body.password || ""), user.pass_hash))) fail(400, "Password is incorrect.");
    if (user.stripe_subscription_id && user.plan !== "free")
      fail(409, "Cancel your subscription first (Account → Manage billing), then delete the account.");
    db.prepare("DELETE FROM users WHERE id = ?").run(user.id); // cascades to sessions, identities, consents, searches
    db.prepare("DELETE FROM usage WHERE user_id = ?").run(user.id);
    db.prepare("UPDATE audit SET user_id = NULL, ip = NULL WHERE user_id = ?").run(user.id);
    audit(db, { action: "account.deleted", target: sha256(user.email).slice(0, 16) });
    res.setHeader("Set-Cookie", cookie(SESSION_COOKIE, "", { maxAge: 0 }));
    return { ok: true };
  });

  // ---- Identities (things the user owns) ----

  const identityView = (i) => ({
    id: i.id,
    kind: i.kind,
    value: i.value,
    verified: Boolean(i.verified_at),
    verifiedAt: i.verified_at,
    primary: i.challenge === "account-email",
    instructions: i.verified_at ? null : instructions(i.kind, i.value, i.challenge),
  });

  route("GET", /^\/api\/identities$/, ({ user }) => db.prepare("SELECT * FROM identities WHERE user_id = ? ORDER BY created_at").all(user.id).map(identityView));

  route(
    "POST",
    /^\/api\/identities$/,
    async ({ user, body, ip }) => {
      if (!KINDS.includes(body.kind)) fail(400, "Kind must be email, github or domain.");
      const value = normalize(body.kind, body.value);
      if (!value) fail(400, `That isn't a valid ${body.kind === "github" ? "GitHub username" : body.kind}.`);
      if (db.prepare("SELECT COUNT(*) n FROM identities WHERE user_id = ?").get(user.id).n >= 25) fail(400, "You can add up to 25 identities.");
      limiter.check(`identity-add:${user.id}`, 20, DAY);
      const existing = db.prepare("SELECT * FROM identities WHERE user_id = ? AND kind = ? AND value = ?").get(user.id, body.kind, value);
      if (existing) return identityView(existing);
      const row = { id: newId("idn"), challenge: body.kind === "email" ? "email-code" : newChallenge() };
      db.prepare("INSERT INTO identities (id, user_id, kind, value, challenge, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(row.id, user.id, body.kind, value, row.challenge, now());
      audit(db, { userId: user.id, ip, action: "identity.added", target: `${body.kind}:${value}` });
      if (body.kind === "email") await sendIdentityCode(user, row.id, value);
      return identityView(db.prepare("SELECT * FROM identities WHERE id = ?").get(row.id));
    },
    { verified: true },
  );

  async function sendIdentityCode(user, identityId, address) {
    limiter.check(`code:${user.id}`, 6, 3600_000, "Too many codes requested. Try again in an hour.");
    const code = issueCode(db, "identity_code", user.id, { ref: identityId });
    await mail(address, `${code} is your verification code`, {
      title: "Confirm you own this address",
      lines: [
        `${user.email} wants to add ${address} to their ${config.appName} account so they can review what's public about it.`,
        `Code: ${code}`,
        "It expires in 15 minutes. If you don't know this person, ignore this email; nothing is searched without the code.",
      ],
    });
  }

  route(
    "POST",
    /^\/api\/identities\/([\w-]+)\/resend$/,
    async ({ user, params }) => {
      const i = db.prepare("SELECT * FROM identities WHERE id = ? AND user_id = ?").get(params[0], user.id);
      if (!i) fail(404, "Not found");
      if (i.kind !== "email" || i.verified_at) fail(400, "Nothing to resend.");
      await sendIdentityCode(user, i.id, i.value);
      return { ok: true };
    },
    { verified: true },
  );

  route(
    "POST",
    /^\/api\/identities\/([\w-]+)\/check$/,
    async ({ user, params, body, ip }) => {
      const i = db.prepare("SELECT * FROM identities WHERE id = ? AND user_id = ?").get(params[0], user.id);
      if (!i) fail(404, "Not found");
      if (i.verified_at) return identityView(i);
      limiter.check(`check:${user.id}`, 30, 3600_000, "Too many checks. Wait a few minutes.");
      let result;
      if (i.kind === "email") {
        const r = checkCode(db, "identity_code", user.id, i.id, body.code);
        result = r.ok
          ? { ok: true }
          : { ok: false, reason: r.reason === "wrong" ? `That code is wrong. ${r.left} tries left.` : r.reason === "locked" ? "Too many wrong codes. Send a new one." : "The code expired. Send a new one." };
      } else if (i.kind === "github") result = await checkGithub(i.value, i.challenge);
      else result = await checkDomain(i.value, i.challenge);
      if (!result.ok) fail(422, result.reason);
      db.prepare("UPDATE identities SET verified_at = ? WHERE id = ?").run(now(), i.id);
      audit(db, { userId: user.id, ip, action: "identity.verified", target: `${i.kind}:${i.value}` });
      return identityView(db.prepare("SELECT * FROM identities WHERE id = ?").get(i.id));
    },
    { verified: true },
  );

  route("DELETE", /^\/api\/identities\/([\w-]+)$/, ({ user, params, ip }) => {
    const i = db.prepare("SELECT * FROM identities WHERE id = ? AND user_id = ?").get(params[0], user.id);
    if (!i) fail(404, "Not found");
    if (i.challenge === "account-email") fail(400, "Your sign-in email can't be removed.");
    db.prepare("DELETE FROM identities WHERE id = ?").run(i.id);
    audit(db, { userId: user.id, ip, action: "identity.removed", target: `${i.kind}:${i.value}` });
    return { ok: true };
  });

  // ---- Consent: requester side ----

  route("GET", /^\/api\/consents$/, ({ user }) => db.prepare("SELECT * FROM consents WHERE requester_id = ? ORDER BY created_at DESC").all(user.id).map((c) => consentView(c)));

  route(
    "POST",
    /^\/api\/consents$/,
    async ({ user, body, ip }) => {
      const plan = config.plans[user.plan] || config.plans.free;
      const subjectEmail = emailField(body.subjectEmail, "The person's email");
      if (subjectEmail === user.email) fail(400, "That's your own email. Add it under Identities instead.");
      const subjectName = body.subjectName ? str(body.subjectName, { max: 80, name: "Name" }) : null;
      const reason = str(body.reason, { min: 20, max: 600, name: "Reason" });
      const extra = Array.isArray(body.identifiers) ? body.identifiers.slice(0, 6) : [];
      const scope = [{ kind: "email", value: subjectEmail }];
      for (const x of extra) {
        if (!["github", "domain"].includes(x?.kind)) fail(400, "Extra identifiers can be GitHub usernames or domains.");
        const v = normalize(x.kind, x.value);
        if (!v) fail(400, `${x.value} isn't a valid ${x.kind === "github" ? "GitHub username" : "domain"}.`);
        if (!scope.some((s) => s.kind === x.kind && s.value === v)) scope.push({ kind: x.kind, value: v, challenge: newChallenge() });
      }
      if (db.prepare("SELECT 1 FROM subject_blocks WHERE email_hash = ?").get(sha256(subjectEmail)))
        fail(403, "This person has asked not to receive consent requests from this service.");
      const recent = db
        .prepare("SELECT 1 FROM consents WHERE requester_id = ? AND subject_email = ? AND created_at > ? AND status IN ('pending','declined')")
        .get(user.id, subjectEmail, new Date(Date.now() - 7 * DAY).toISOString());
      if (recent) fail(429, "You already asked this person in the last 7 days.");
      limiter.check(`consent-day:${user.id}`, plan.consentsPerDay, DAY, `Your plan allows ${plan.consentsPerDay} consent request${plan.consentsPerDay === 1 ? "" : "s"} a day.`);
      limiter.check(`consent-subject:${subjectEmail}`, 3, 7 * DAY, "This person has received several requests this week. Try again later.");

      const raw = randomToken(32);
      const id = newId("cns");
      db.prepare(
        "INSERT INTO consents (id, requester_id, subject_email, subject_name, reason, status, token_hash, scope, created_at, expires_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)",
      ).run(id, user.id, subjectEmail, subjectName, reason, sha256(raw), JSON.stringify(scope), now(), later(CONSENT_PENDING_DAYS * DAY));
      const who = user.name ? `${user.name} (${user.email})` : user.email;
      await mail(subjectEmail, `${who} is asking to review your public footprint`, {
        title: "A consent request about you",
        lines: [
          `${who} asked ${config.appName} for permission to compile a report of public information linked to: ${scope.map((s) => s.value).join(", ")}.`,
          `Their reason: "${reason}"`,
          "Nothing is searched unless you approve. If you approve, the permission lasts 30 days and you can withdraw it at any time with the same link, which also deletes any reports made with it.",
          "If you don't recognise this, decline. You can also block all future requests to this address.",
        ],
        action: { label: "Review the request", url: `${config.appUrl}/consent/${raw}` },
        footer: `Sent on behalf of ${user.email} by ${config.appName} (${config.company}). Contact: ${config.support}`,
      });
      audit(db, { userId: user.id, ip, action: "consent.requested", target: subjectEmail, meta: { id, scope: scope.map((s) => `${s.kind}:${s.value}`) } });
      return consentView(db.prepare("SELECT * FROM consents WHERE id = ?").get(id));
    },
    { verified: true },
  );

  route("POST", /^\/api\/consents\/([\w-]+)\/cancel$/, ({ user, params, ip }) => {
    const c = db.prepare("SELECT * FROM consents WHERE id = ? AND requester_id = ?").get(params[0], user.id);
    if (!c) fail(404, "Not found");
    tx(db, () => {
      db.prepare("UPDATE consents SET status = 'cancelled', responded_at = COALESCE(responded_at, ?) WHERE id = ?").run(now(), c.id);
      db.prepare("DELETE FROM searches WHERE consent_id = ?").run(c.id);
    });
    audit(db, { userId: user.id, ip, action: "consent.cancelled", target: c.subject_email });
    return { ok: true };
  });

  // ---- Consent: subject side (token in the emailed link, no account needed) ----

  const byToken = (raw) => {
    if (typeof raw !== "string" || raw.length > 100) fail(404, "This link is invalid.");
    const c = db.prepare("SELECT * FROM consents WHERE token_hash = ?").get(sha256(raw));
    if (!c) fail(404, "This link is invalid.");
    return c;
  };
  const requesterOf = (c) => {
    const r = db.prepare("SELECT name, email FROM users WHERE id = ?").get(c.requester_id);
    return { name: r?.name, email: r?.email };
  };

  route("GET", /^\/api\/consent\/([\w-]+)$/, ({ params }) => {
    const c = byToken(params[0]);
    return { ...consentView(c, { forSubject: true, requester: requesterOf(c) }), searches: db.prepare("SELECT COUNT(*) n FROM searches WHERE consent_id = ?").get(c.id).n };
  }, { public: true });

  route(
    "POST",
    /^\/api\/consent\/([\w-]+)\/(grant|decline|revoke)$/,
    async ({ params, body, ip }) => {
      const c = byToken(params[0]);
      const action = params[1];
      limiter.check(`consent-act:${ip}`, 30, 3600_000);
      if (action === "grant") {
        if (c.status !== "pending") fail(409, `This request is already ${c.status}.`);
        if (c.expires_at < now()) fail(410, "This request has expired.");
        const scope = JSON.parse(c.scope).map((s) => (s.kind === "email" ? { ...s, verifiedAt: now() } : s));
        db.prepare("UPDATE consents SET status = 'granted', responded_at = ?, scope = ?, expires_at = ? WHERE id = ?").run(
          now(),
          JSON.stringify(scope),
          later(CONSENT_VALID_DAYS * DAY),
          c.id,
        );
      } else if (action === "decline") {
        if (c.status !== "pending") fail(409, `This request is already ${c.status}.`);
        db.prepare("UPDATE consents SET status = 'declined', responded_at = ? WHERE id = ?").run(now(), c.id);
        if (body.block === true) db.prepare("INSERT OR IGNORE INTO subject_blocks (email_hash, created_at) VALUES (?, ?)").run(sha256(c.subject_email), now());
      } else {
        if (!["granted", "pending"].includes(c.status)) fail(409, `This request is already ${c.status}.`);
        tx(db, () => {
          db.prepare("UPDATE consents SET status = 'revoked', responded_at = ? WHERE id = ?").run(now(), c.id);
          db.prepare("DELETE FROM searches WHERE consent_id = ?").run(c.id);
        });
        if (body.block === true) db.prepare("INSERT OR IGNORE INTO subject_blocks (email_hash, created_at) VALUES (?, ?)").run(sha256(c.subject_email), now());
      }
      const verb = { grant: "granted", decline: "declined", revoke: "revoked" }[action];
      audit(db, { userId: c.requester_id, ip, action: `consent.${verb}`, target: c.subject_email });
      const updated = db.prepare("SELECT * FROM consents WHERE id = ?").get(c.id);
      const requester = requesterOf(c);
      if (requester.email)
        await mail(requester.email, `Consent ${updated.status}: ${c.subject_name || c.subject_email}`, {
          title: `Your consent request was ${updated.status}`,
          lines: [
            `${c.subject_name || c.subject_email} ${updated.status} your request.`,
            ...(updated.status === "revoked" ? ["Reports made under this consent have been deleted."] : []),
            ...(updated.status === "granted" ? ["You can search the approved identifiers for the next 30 days."] : []),
          ],
          action: { label: "Open consents", url: `${config.appUrl}/consents` },
        }).catch(() => {});
      return { ...consentView(updated, { forSubject: true, requester }), searches: 0 };
    },
    { public: true },
  );

  route(
    "POST",
    /^\/api\/consent\/([\w-]+)\/check$/,
    async ({ params, body, ip }) => {
      const c = byToken(params[0]);
      if (c.status !== "granted") fail(409, "Approve the request first.");
      limiter.check(`consent-check:${ip}`, 30, 3600_000);
      const scope = JSON.parse(c.scope);
      const s = scope.find((x) => x.kind === body.kind && x.value === body.value);
      if (!s || s.kind === "email") fail(404, "Not part of this request.");
      if (!s.verifiedAt) {
        const r = s.kind === "github" ? await checkGithub(s.value, s.challenge) : await checkDomain(s.value, s.challenge);
        if (!r.ok) fail(422, r.reason);
        s.verifiedAt = now();
        db.prepare("UPDATE consents SET scope = ? WHERE id = ?").run(JSON.stringify(scope), c.id);
        audit(db, { userId: c.requester_id, ip, action: "consent.identifier_verified", target: `${s.kind}:${s.value}` });
      }
      return { ...consentView(db.prepare("SELECT * FROM consents WHERE id = ?").get(c.id), { forSubject: true, requester: requesterOf(c) }), searches: 0 };
    },
    { public: true },
  );

  // ---- Searches ----

  route("GET", /^\/api\/scope$/, ({ user }) => scopeFor(user.id));

  route("GET", /^\/api\/searches$/, ({ user }) =>
    db
      .prepare("SELECT id, query, type, basis, created_at, summary FROM searches WHERE user_id = ? ORDER BY created_at DESC LIMIT 200")
      .all(user.id)
      .map((s) => ({ id: s.id, query: s.query, type: s.type, purpose: s.basis, createdAt: s.created_at, ...JSON.parse(s.summary) })),
  );

  route("GET", /^\/api\/searches\/([\w-]+)$/, ({ user, params }) => {
    const s = db.prepare("SELECT report FROM searches WHERE id = ? AND user_id = ?").get(params[0], user.id);
    if (!s) fail(404, "Not found");
    return JSON.parse(s.report);
  });

  route("DELETE", /^\/api\/searches\/([\w-]+)$/, ({ user, params, ip }) => {
    const r = db.prepare("DELETE FROM searches WHERE id = ? AND user_id = ?").run(params[0], user.id);
    if (!r.changes) fail(404, "Not found");
    audit(db, { userId: user.id, ip, action: "search.deleted", target: params[0] });
    return { ok: true };
  });

  route(
    "POST",
    /^\/api\/searches$/,
    ({ user, body, ip }) => {
      const query = str(body.query, { name: "Query", min: 1 });
      const type = ["auto", "username", "email", "domain"].includes(body.type) ? body.type : "auto";
      const note = body.note ? str(body.note, { max: 300, name: "Note" }) : undefined;
      const scope = authorize(user.id, query, type);
      const plan = config.plans[user.plan] || config.plans.free;
      if ([...jobs.values()].some((j) => j.userId === user.id && !j.done)) fail(429, "You already have a search running.");
      if (running >= config.maxConcurrentSearches) fail(503, "The service is busy. Try again in a minute.", { retryAfter: 30 });

      // Reserve one search from this month's allowance (atomic).
      const m = month();
      const reserved = tx(db, () => {
        db.prepare("INSERT OR IGNORE INTO usage (user_id, month, searches) VALUES (?, ?, 0)").run(user.id, m);
        return db.prepare("UPDATE usage SET searches = searches + 1 WHERE user_id = ? AND month = ? AND searches < ?").run(user.id, m, plan.searches).changes;
      });
      if (!reserved) fail(402, `You've used all ${plan.searches} searches on the ${plan.name} plan this month.`, { code: "quota" });

      const job = { id: randomToken(16), userId: user.id, events: [], listeners: new Set(), done: false };
      jobs.set(job.id, job);
      running++;
      const emit = (ev) => {
        job.events.push(ev);
        for (const l of job.listeners) l(ev);
      };
      audit(db, { userId: user.id, ip, action: "search.started", target: `${scope.kind}:${scope.value}`, meta: { basis: scope.basis, consentId: scope.consentId } });

      (async () => {
        try {
          const report = await runSearch({ query: scope.value, type: scope.searchType, purpose: scope.basis, note }, emit);
          const id = newId("srch");
          report.id = id;
          report.purposeLabel = scope.basis === "self" ? "Self-audit of a verified identifier" : `Consent from ${scope.subject} (valid until ${scope.expiresAt.slice(0, 10)})`;
          // The consent may have been withdrawn while the search ran.
          if (scope.consentId && !db.prepare("SELECT 1 FROM consents WHERE id = ? AND status = 'granted'").get(scope.consentId)) throw new Error("Consent was withdrawn during the search.");
          db.prepare("INSERT INTO searches (id, user_id, query, type, basis, consent_id, note, summary, report, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
            id,
            user.id,
            report.query,
            report.type,
            scope.basis,
            scope.consentId || null,
            note || null,
            JSON.stringify(summaryOf(report)),
            JSON.stringify(report),
            report.createdAt,
          );
          audit(db, { userId: user.id, action: "search.completed", target: id });
          emit({ type: "done", id });
        } catch (e) {
          db.prepare("UPDATE usage SET searches = MAX(0, searches - 1) WHERE user_id = ? AND month = ?").run(user.id, m); // refund
          console.error("[search] failed:", e);
          emit({ type: "error", message: e.message?.startsWith("Consent") ? e.message : "The search failed. It wasn't counted against your allowance." });
        } finally {
          running--;
          job.done = true;
          for (const l of job.listeners) l(null);
          setTimeout(() => jobs.delete(job.id), 10 * 60_000).unref?.();
        }
      })();

      return { jobId: job.id };
    },
    { verified: true },
  );

  route("GET", /^\/api\/jobs\/([\w-]+)\/events$/, ({ user, params, req, res }) => {
    const job = jobs.get(params[0]);
    if (!job || job.userId !== user.id) fail(404, "Not found");
    securityHeaders(res);
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    const write = (ev) => (ev ? res.write(`data: ${JSON.stringify(ev)}\n\n`) : res.end());
    for (const ev of job.events) write(ev);
    if (job.done) return res.end();
    job.listeners.add(write);
    const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
    req.on("close", () => {
      clearInterval(ping);
      job.listeners.delete(write);
    });
  });

  // ---- Billing ----

  route("POST", /^\/api\/billing\/checkout$/, async ({ user, body, ip }) => {
    if (!["pro", "team"].includes(body.plan)) fail(400, "Unknown plan");
    audit(db, { userId: user.id, ip, action: "billing.checkout", meta: { plan: body.plan } });
    return { url: await checkoutUrl(user, body.plan) };
  }, { verified: true });

  route("POST", /^\/api\/billing\/portal$/, async ({ user }) => ({ url: await portalUrl(user) }));

  route(
    "POST",
    /^\/api\/billing\/webhook$/,
    async ({ req, res }) => {
      const raw = await readRaw(req);
      if (!verifySignature(raw, req.headers["stripe-signature"])) fail(400, "Bad signature");
      const result = handleEvent(db, JSON.parse(raw.toString("utf8")));
      send(res, 200, { received: true, result });
    },
    { public: true, raw: true, crossSite: true },
  );

  /* ---------------------------------------------------------------- */
  /* Static SPA (production build)                                     */
  /* ---------------------------------------------------------------- */

  const TYPES = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2", ".json": "application/json", ".txt": "text/plain", ".html": "text/html; charset=utf-8" };

  function serveStatic(req, res, pathname) {
    if (!fs.existsSync(staticDir)) return false;
    let file = path.normalize(path.join(staticDir, decodeURIComponent(pathname)));
    if (!file.startsWith(staticDir)) return false;
    let isIndex = false;
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      if (path.extname(pathname)) return false;
      file = path.join(staticDir, "index.html");
      isIndex = true;
    }
    const ext = path.extname(file);
    securityHeaders(res, { html: ext === ".html" });
    res.writeHead(200, {
      "Content-Type": TYPES[ext] || "application/octet-stream",
      "Cache-Control": pathname.startsWith("/assets/") && !isIndex ? "public, max-age=31536000, immutable" : "no-cache",
    });
    if (req.method === "HEAD") return res.end(), true;
    fs.createReadStream(file).pipe(res);
    return true;
  }

  /* ---------------------------------------------------------------- */
  /* Dispatcher                                                        */
  /* ---------------------------------------------------------------- */

  async function handle(req, res) {
    const url = new URL(req.url, "http://x");
    const ip = clientIp(req);
    try {
      if (!url.pathname.startsWith("/api/")) {
        if ((req.method === "GET" || req.method === "HEAD") && serveStatic(req, res, url.pathname)) return;
        return send(res, 404, { error: "Not found" });
      }
      limiter.check(`api:${ip}`, 600, 60_000);
      let match;
      const r = routes.find((x) => x.method === req.method && (match = url.pathname.match(x.pattern)));
      if (!r) return send(res, routes.some((x) => x.pattern.test(url.pathname)) ? 405 : 404, { error: "Not found" });
      if (req.method !== "GET" && !r.crossSite) assertSameOrigin(req);
      const cookies = parseCookies(req);
      const user = sessionUser(db, cookies[SESSION_COOKIE]);
      if (!r.public && !user) fail(401, "Sign in to continue.");
      if (r.verified && !user.email_verified_at) fail(403, "Confirm your email address first. Check your inbox or resend the link from Account.", { code: "unverified" });
      const body = req.method === "POST" && !r.raw ? await readJson(req) : {};
      const out = await r.handler({ req, res, url, ip, cookies, user, body, params: match.slice(1) });
      if (!res.headersSent && !res.writableEnded) send(res, 200, out ?? { ok: true });
    } catch (e) {
      if (res.headersSent) return res.end();
      if (e instanceof HttpError) {
        const headers = e.extra?.retryAfter ? { "Retry-After": String(e.extra.retryAfter) } : {};
        return send(res, e.status, { error: e.message, ...(e.extra?.code ? { code: e.extra.code } : {}) }, headers);
      }
      console.error("[api]", req.method, url.pathname, e);
      send(res, 500, { error: "Something went wrong on our side. Try again." });
    }
  }

  return { handle, jobs, limiter, scopeFor };
}
