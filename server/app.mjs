// HTTP API. createApp() takes its dependencies so tests can inject fakes.
//
// Sign-in, sign-up, email confirmation and password reset happen in the browser with Neon Auth.
// Every API call carries the Neon Auth JWT (Authorization: Bearer …), which is verified here;
// the user's row in `profiles` (created on first use) holds their plan and confirmation state.
import fs from "node:fs";
import path from "node:path";
import { config, ROOT } from "./config.mjs";
import { audit, json, later, month, newId, now, randomToken, sha256 } from "./db.mjs";
import { HttpError, RateLimiter, assertSameOrigin, clientIp, email as emailField, fail, readJson, readRaw, securityHeaders, send, str } from "./http.mjs";
import { bearer, checkCode, createTokenVerifier, deleteAuthUser as realDeleteAuthUser, issueCode, syncProfile } from "./auth.mjs";
import { compose, sendMail as realSendMail } from "./mail.mjs";
import { KINDS, checkDomain as realCheckDomain, checkGithub as realCheckGithub, instructions, newChallenge, normalize, queryIdentity } from "./verify.mjs";
import { billingEnabled, checkoutUrl, handleEvent, portalUrl, verifyWebhook } from "./billing.mjs";
import { runSearch as realRunSearch } from "./search.mjs";

const DAY = 86400000;
const CONSENT_PENDING_DAYS = 14;
const CONSENT_VALID_DAYS = 30;

const publicUser = async (u, db) => {
  const plan = config.plans[u.plan] || config.plans.free;
  const used = (await db.one("select searches from usage where user_id = $1 and month = $2", [u.id, month()]))?.searches || 0;
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    emailVerified: Boolean(u.email_verified_at),
    plan: u.plan,
    planName: plan.name,
    planStatus: u.plan_status,
    hasBillingAccount: Boolean(u.billing_customer_id),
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
  return {
    id: c.id,
    subjectEmail: c.subject_email,
    subjectName: c.subject_name,
    reason: c.reason,
    status: c.status,
    createdAt: c.created_at,
    respondedAt: c.responded_at,
    expiresAt: c.expires_at,
    scope: c.scope.map((s) => ({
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
  verifyToken = createTokenVerifier(),
  deleteAuthUser = realDeleteAuthUser,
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

  /* ---------------------------------------------------------------- */
  /* Scope: what this user may search                                  */
  /* ---------------------------------------------------------------- */

  async function scopeFor(userId) {
    const out = [];
    for (const i of await db.all("select kind, value from identities where user_id = $1 and verified_at is not null order by created_at", [userId]))
      out.push({ kind: i.kind, value: i.value, basis: "self" });
    for (const c of await db.all("select * from consents where requester_id = $1 and status = 'granted' and expires_at > now()", [userId])) {
      for (const s of c.scope)
        if (s.verifiedAt) out.push({ kind: s.kind, value: s.value, basis: "consent", consentId: c.id, subject: c.subject_name || c.subject_email, expiresAt: c.expires_at });
    }
    return out;
  }

  async function authorize(userId, query, type) {
    const id = queryIdentity(query, type);
    if (!id) fail(400, "Enter an exact username, email address or domain. Names with spaces can't be searched.");
    const match = (await scopeFor(userId)).find((s) => s.kind === id.kind && s.value === id.value);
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

  route("GET", /^\/api\/health$/, async () => {
    await db.one("select 1 as ok");
    return { ok: true, time: now() };
  }, { public: true });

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
      // Public values only: the browser signs in with these.
      neonAuth: { url: config.neonAuth.url },
      plans: Object.entries(config.plans).map(([id, p]) => ({ id, ...p, purchasable: id !== "free" && billingEnabled() && Boolean(config.polar.products[id]) })),
    }),
    { public: true },
  );

  // ---- Account ----

  route("GET", /^\/api\/me$/, async ({ user }) => ({ user: await publicUser(user, db) }));

  route("GET", /^\/api\/me\/export$/, async ({ user, res, ip }) => {
    const { billing_synced_at: _b, ...account } = user;
    const data = {
      exportedAt: now(),
      account,
      identities: await db.all("select kind, value, verified_at, created_at from identities where user_id = $1", [user.id]),
      consentsRequested: (await db.all("select * from consents where requester_id = $1", [user.id])).map((c) => consentView(c)),
      searches: await db.all("select id, query, type, basis, note, created_at, report from searches where user_id = $1", [user.id]),
      activity: await db.all("select action, target, ip, created_at from audit where user_id = $1 order by id", [user.id]),
    };
    await audit(db, { userId: user.id, ip, action: "account.exported" });
    send(res, 200, data, { "Content-Disposition": `attachment; filename="footprint-export-${now().slice(0, 10)}.json"` });
  });

  route("POST", /^\/api\/me\/delete$/, async ({ user, body }) => {
    if (body.confirm !== "DELETE") fail(400, "Type DELETE to confirm.");
    if (user.plan !== "free" && user.billing_customer_id) fail(409, "Cancel your subscription first (Account → Manage billing), then delete the account.");
    limiter.check(`delete:${user.id}`, 3, 3600_000);
    // Deleting the profile cascades to identities, consents, searches, usage and codes.
    await db.tx(async (t) => {
      await t.run("update audit set user_id = null, ip = null where user_id = $1", [user.id]);
      await t.run("delete from profiles where id = $1", [user.id]);
    });
    const signInRemoved = await deleteAuthUser(db, user.id);
    await audit(db, { action: "account.deleted", target: sha256(user.email).slice(0, 16) });
    return { ok: true, signInRemoved };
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
  const identityOf = (id, userId) => db.one("select * from identities where id = $1 and user_id = $2", [id, userId]);

  route("GET", /^\/api\/identities$/, async ({ user }) => (await db.all("select * from identities where user_id = $1 order by created_at", [user.id])).map(identityView));

  route(
    "POST",
    /^\/api\/identities$/,
    async ({ user, body, ip }) => {
      if (!KINDS.includes(body.kind)) fail(400, "Kind must be email, github or domain.");
      const value = normalize(body.kind, body.value);
      if (!value) fail(400, `That isn't a valid ${body.kind === "github" ? "GitHub username" : body.kind}.`);
      if ((await db.one("select count(*)::int as n from identities where user_id = $1", [user.id])).n >= 25) fail(400, "You can add up to 25 identities.");
      limiter.check(`identity-add:${user.id}`, 20, DAY);
      const existing = await db.one("select * from identities where user_id = $1 and kind = $2 and value = $3", [user.id, body.kind, value]);
      if (existing) return identityView(existing);
      const id = newId("idn");
      const challenge = body.kind === "email" ? "email-code" : newChallenge();
      await db.run("insert into identities (id, user_id, kind, value, challenge) values ($1, $2, $3, $4, $5)", [id, user.id, body.kind, value, challenge]);
      await audit(db, { userId: user.id, ip, action: "identity.added", target: `${body.kind}:${value}` });
      if (body.kind === "email") await sendIdentityCode(user, id, value);
      return identityView(await identityOf(id, user.id));
    },
    { verified: true },
  );

  async function sendIdentityCode(user, identityId, address) {
    limiter.check(`code:${user.id}`, 6, 3600_000, "Too many codes requested. Try again in an hour.");
    const code = await issueCode(db, "identity_code", user.id, identityId);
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
      const i = await identityOf(params[0], user.id);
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
      const i = await identityOf(params[0], user.id);
      if (!i) fail(404, "Not found");
      if (i.verified_at) return identityView(i);
      limiter.check(`check:${user.id}`, 30, 3600_000, "Too many checks. Wait a few minutes.");
      let result;
      if (i.kind === "email") {
        const r = await checkCode(db, "identity_code", user.id, i.id, body.code);
        result = r.ok
          ? { ok: true }
          : { ok: false, reason: r.reason === "wrong" ? `That code is wrong. ${r.left} tries left.` : r.reason === "locked" ? "Too many wrong codes. Send a new one." : "The code expired. Send a new one." };
      } else if (i.kind === "github") result = await checkGithub(i.value, i.challenge);
      else result = await checkDomain(i.value, i.challenge);
      if (!result.ok) fail(422, result.reason);
      await db.run("update identities set verified_at = now() where id = $1", [i.id]);
      await audit(db, { userId: user.id, ip, action: "identity.verified", target: `${i.kind}:${i.value}` });
      return identityView(await identityOf(i.id, user.id));
    },
    { verified: true },
  );

  route("DELETE", /^\/api\/identities\/([\w-]+)$/, async ({ user, params, ip }) => {
    const i = await identityOf(params[0], user.id);
    if (!i) fail(404, "Not found");
    if (i.challenge === "account-email") fail(400, "Your sign-in email can't be removed.");
    await db.run("delete from identities where id = $1", [i.id]);
    await audit(db, { userId: user.id, ip, action: "identity.removed", target: `${i.kind}:${i.value}` });
    return { ok: true };
  });

  // ---- Consent: requester side ----

  const consentById = (id) => db.one("select * from consents where id = $1", [id]);

  route("GET", /^\/api\/consents$/, async ({ user }) => (await db.all("select * from consents where requester_id = $1 order by created_at desc", [user.id])).map((c) => consentView(c)));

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
      if (await db.one("select 1 from subject_blocks where email_hash = $1", [sha256(subjectEmail)]))
        fail(403, "This person has asked not to receive consent requests from this service.");
      const recent = await db.one(
        "select 1 from consents where requester_id = $1 and subject_email = $2 and created_at > now() - interval '7 days' and status in ('pending', 'declined')",
        [user.id, subjectEmail],
      );
      if (recent) fail(429, "You already asked this person in the last 7 days.");
      limiter.check(`consent-day:${user.id}`, plan.consentsPerDay, DAY, `Your plan allows ${plan.consentsPerDay} consent request${plan.consentsPerDay === 1 ? "" : "s"} a day.`);
      limiter.check(`consent-subject:${subjectEmail}`, 3, 7 * DAY, "This person has received several requests this week. Try again later.");

      const raw = randomToken(32);
      const id = newId("cns");
      await db.run(
        "insert into consents (id, requester_id, subject_email, subject_name, reason, status, token_hash, scope, expires_at) values ($1, $2, $3, $4, $5, 'pending', $6, $7::jsonb, $8)",
        [id, user.id, subjectEmail, subjectName, reason, sha256(raw), json(scope), later(CONSENT_PENDING_DAYS * DAY)],
      );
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
      await audit(db, { userId: user.id, ip, action: "consent.requested", target: subjectEmail, meta: { id, scope: scope.map((s) => `${s.kind}:${s.value}`) } });
      return consentView(await consentById(id));
    },
    { verified: true },
  );

  route("POST", /^\/api\/consents\/([\w-]+)\/cancel$/, async ({ user, params, ip }) => {
    const c = await db.one("select * from consents where id = $1 and requester_id = $2", [params[0], user.id]);
    if (!c) fail(404, "Not found");
    await db.tx(async (t) => {
      await t.run("update consents set status = 'cancelled', responded_at = coalesce(responded_at, now()) where id = $1", [c.id]);
      await t.run("delete from searches where consent_id = $1", [c.id]);
    });
    await audit(db, { userId: user.id, ip, action: "consent.cancelled", target: c.subject_email });
    return { ok: true };
  });

  // ---- Consent: subject side (token in the emailed link, no account needed) ----

  const byToken = async (raw) => {
    if (typeof raw !== "string" || raw.length > 100) fail(404, "This link is invalid.");
    const c = await db.one("select * from consents where token_hash = $1", [sha256(raw)]);
    if (!c) fail(404, "This link is invalid.");
    return c;
  };
  const requesterOf = async (c) => {
    const r = await db.one("select name, email from profiles where id = $1", [c.requester_id]);
    return { name: r?.name, email: r?.email };
  };
  const block = (email) => db.run("insert into subject_blocks (email_hash) values ($1) on conflict do nothing", [sha256(email)]);

  route(
    "GET",
    /^\/api\/consent\/([\w-]+)$/,
    async ({ params }) => {
      const c = await byToken(params[0]);
      const n = (await db.one("select count(*)::int as n from searches where consent_id = $1", [c.id])).n;
      return { ...consentView(c, { forSubject: true, requester: await requesterOf(c) }), searches: n };
    },
    { public: true },
  );

  route(
    "POST",
    /^\/api\/consent\/([\w-]+)\/(grant|decline|revoke)$/,
    async ({ params, body, ip }) => {
      const c = await byToken(params[0]);
      const action = params[1];
      limiter.check(`consent-act:${ip}`, 30, 3600_000);
      if (action === "grant") {
        if (c.status !== "pending") fail(409, `This request is already ${c.status}.`);
        if (c.expires_at < now()) fail(410, "This request has expired.");
        // Approving through the emailed link proves the subject controls the email address.
        const scope = c.scope.map((s) => (s.kind === "email" ? { ...s, verifiedAt: now() } : s));
        await db.run("update consents set status = 'granted', responded_at = now(), scope = $2::jsonb, expires_at = $3 where id = $1", [c.id, json(scope), later(CONSENT_VALID_DAYS * DAY)]);
      } else if (action === "decline") {
        if (c.status !== "pending") fail(409, `This request is already ${c.status}.`);
        await db.run("update consents set status = 'declined', responded_at = now() where id = $1", [c.id]);
        if (body.block === true) await block(c.subject_email);
      } else {
        if (!["granted", "pending"].includes(c.status)) fail(409, `This request is already ${c.status}.`);
        await db.tx(async (t) => {
          await t.run("update consents set status = 'revoked', responded_at = now() where id = $1", [c.id]);
          await t.run("delete from searches where consent_id = $1", [c.id]);
        });
        if (body.block === true) await block(c.subject_email);
      }
      const verb = { grant: "granted", decline: "declined", revoke: "revoked" }[action];
      await audit(db, { userId: c.requester_id, ip, action: `consent.${verb}`, target: c.subject_email });
      const updated = await consentById(c.id);
      const requester = await requesterOf(c);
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
      const c = await byToken(params[0]);
      if (c.status !== "granted") fail(409, "Approve the request first.");
      limiter.check(`consent-check:${ip}`, 30, 3600_000);
      const scope = c.scope;
      const s = scope.find((x) => x.kind === body.kind && x.value === body.value);
      if (!s || s.kind === "email") fail(404, "Not part of this request.");
      if (!s.verifiedAt) {
        const r = s.kind === "github" ? await checkGithub(s.value, s.challenge) : await checkDomain(s.value, s.challenge);
        if (!r.ok) fail(422, r.reason);
        s.verifiedAt = now();
        await db.run("update consents set scope = $2::jsonb where id = $1", [c.id, json(scope)]);
        await audit(db, { userId: c.requester_id, ip, action: "consent.identifier_verified", target: `${s.kind}:${s.value}` });
      }
      return { ...consentView(await consentById(c.id), { forSubject: true, requester: await requesterOf(c) }), searches: 0 };
    },
    { public: true },
  );

  // ---- Searches ----

  route("GET", /^\/api\/scope$/, ({ user }) => scopeFor(user.id));

  route("GET", /^\/api\/searches$/, async ({ user }) =>
    (await db.all("select id, query, type, basis, created_at, summary from searches where user_id = $1 order by created_at desc limit 200", [user.id])).map((s) => ({
      id: s.id,
      query: s.query,
      type: s.type,
      purpose: s.basis,
      createdAt: s.created_at,
      ...s.summary,
    })),
  );

  route("GET", /^\/api\/searches\/([\w-]+)$/, async ({ user, params }) => {
    const s = await db.one("select report from searches where id = $1 and user_id = $2", [params[0], user.id]);
    if (!s) fail(404, "Not found");
    return s.report;
  });

  route("DELETE", /^\/api\/searches\/([\w-]+)$/, async ({ user, params, ip }) => {
    if (!(await db.run("delete from searches where id = $1 and user_id = $2", [params[0], user.id]))) fail(404, "Not found");
    await audit(db, { userId: user.id, ip, action: "search.deleted", target: params[0] });
    return { ok: true };
  });

  route(
    "POST",
    /^\/api\/searches$/,
    async ({ user, body, ip }) => {
      const query = str(body.query, { name: "Query", min: 1 });
      const type = ["auto", "username", "email", "domain"].includes(body.type) ? body.type : "auto";
      const note = body.note ? str(body.note, { max: 300, name: "Note" }) : undefined;
      const scope = await authorize(user.id, query, type);
      const plan = config.plans[user.plan] || config.plans.free;
      if ([...jobs.values()].some((j) => j.userId === user.id && !j.done)) fail(429, "You already have a search running.");
      if (running >= config.maxConcurrentSearches) fail(503, "The service is busy. Try again in a minute.", { retryAfter: 30 });

      // Reserve one search from this month's allowance. The conditional UPDATE is atomic.
      const m = month();
      await db.run("insert into usage (user_id, month, searches) values ($1, $2, 0) on conflict do nothing", [user.id, m]);
      const reserved = await db.run("update usage set searches = searches + 1 where user_id = $1 and month = $2 and searches < $3", [user.id, m, plan.searches]);
      if (!reserved) fail(402, `You've used all ${plan.searches} searches on the ${plan.name} plan this month.`, { code: "quota" });

      const job = { id: randomToken(16), userId: user.id, events: [], listeners: new Set(), done: false };
      jobs.set(job.id, job);
      running++;
      const emit = (ev) => {
        job.events.push(ev);
        for (const l of job.listeners) l(ev);
      };
      await audit(db, { userId: user.id, ip, action: "search.started", target: `${scope.kind}:${scope.value}`, meta: { basis: scope.basis, consentId: scope.consentId } });

      (async () => {
        try {
          const report = await runSearch({ query: scope.value, type: scope.searchType, purpose: scope.basis, note }, emit);
          const id = newId("srch");
          report.id = id;
          report.purposeLabel = scope.basis === "self" ? "Self-audit of a verified identifier" : `Consent from ${scope.subject} (valid until ${scope.expiresAt.slice(0, 10)})`;
          await db.tx(async (t) => {
            // The consent may have been withdrawn while the search ran.
            if (scope.consentId && !(await t.one("select 1 from consents where id = $1 and status = 'granted' for update", [scope.consentId])))
              throw new Error("Consent was withdrawn during the search.");
            await t.run(
              "insert into searches (id, user_id, query, type, basis, consent_id, note, summary, report, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10)",
              [id, user.id, report.query, report.type, scope.basis, scope.consentId || null, note || null, json(summaryOf(report)), json(report), report.createdAt],
            );
          });
          await audit(db, { userId: user.id, action: "search.completed", target: id });
          emit({ type: "done", id });
        } catch (e) {
          await db.run("update usage set searches = greatest(0, searches - 1) where user_id = $1 and month = $2", [user.id, m]).catch(() => {}); // refund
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

  // ---- Billing (Polar) ----

  route(
    "POST",
    /^\/api\/billing\/checkout$/,
    async ({ user, body, ip }) => {
      if (!["pro", "team"].includes(body.plan)) fail(400, "Unknown plan");
      await audit(db, { userId: user.id, ip, action: "billing.checkout", meta: { plan: body.plan } });
      return { url: await checkoutUrl(user, body.plan) };
    },
    { verified: true },
  );

  route("POST", /^\/api\/billing\/portal$/, async ({ user }) => ({ url: await portalUrl(user) }));

  route(
    "POST",
    /^\/api\/billing\/webhook$/,
    async ({ req, res }) => {
      const raw = await readRaw(req);
      if (!verifyWebhook(raw, req.headers)) fail(403, "Bad signature");
      const result = await handleEvent(db, req.headers["webhook-id"], Number(req.headers["webhook-timestamp"]), JSON.parse(raw.toString("utf8")));
      send(res, 202, { received: true, result });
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

  async function currentUser(req) {
    const token = bearer(req);
    if (!token) return null;
    const claims = await verifyToken(token);
    if (!claims) return null;
    return syncProfile(db, claims);
  }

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
      const user = r.public ? null : await currentUser(req);
      if (!r.public && !user) fail(401, "Sign in to continue.");
      if (r.verified && !user.email_verified_at) fail(403, "Confirm your email address first. Check your inbox for the code.", { code: "unverified" });
      const body = req.method === "POST" && !r.raw ? await readJson(req) : {};
      const out = await r.handler({ req, res, url, ip, user, body, params: match.slice(1) });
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
