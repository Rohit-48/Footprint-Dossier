import {
  USERNAME_COLLECTORS,
  breaches,
  domain as collectDomain,
  emailDomain,
  get,
  githubByEmail,
  gravatar,
  hostOf,
  isPersonalDomain,
  linkAlive,
  parseProfileLink,
} from "./collectors.mjs";

export const PURPOSES = {
  self: "Self-audit of an identifier the account holder verified they own",
  consent: "Subject gave verified consent",
};

export function detectType(q) {
  const s = q.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return "email";
  if (/^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+\/?$/i.test(s)) return "domain";
  return "username";
}

const key = (platform, handle) => `${platform}:${String(handle).toLowerCase()}`;
const tokens = (n) => (n || "").toLowerCase().normalize("NFKD").replace(/[^a-z\s]/g, " ").split(/\s+/).filter((t) => t.length > 1);

function nameRelation(subjectName, otherName) {
  const a = tokens(subjectName);
  const b = tokens(otherName);
  if (!a.length || !b.length) return "unknown";
  if (a[0] !== b[0] && !b.includes(a[0]) && !a.includes(b[0])) return "different";
  if (a.length >= 2 && b.length >= 2 && a.at(-1) !== b.at(-1)) return "different";
  return "match";
}

export async function runSearch({ query, type, purpose, note }, emit = () => {}) {
  const t0 = Date.now();
  const q = query.trim().replace(/^https?:\/\//, "").replace(/\/$/, "");
  const kind = type && type !== "auto" ? type : detectType(q);

  const sources = [];
  const raw = {};
  const relations = []; // [fromNodeId, toNodeId, kind]
  const accounts = new Map();
  const domains = new Map();
  const emails = new Map();
  const names = [];
  const avatars = [];
  const locations = [];
  let repos;
  let bio;
  let company;
  let lastActive;

  const step = async (label, fn) => {
    emit({ type: "step", label, status: "running" });
    const s0 = Date.now();
    try {
      const out = await fn();
      const status = out === false || out?.exists === false ? "miss" : "ok";
      sources.push({ name: label, status, ms: Date.now() - s0 });
      emit({ type: "step", label, status });
      return out;
    } catch (e) {
      sources.push({ name: label, status: "error", ms: Date.now() - s0, note: String(e.message || e) });
      emit({ type: "step", label, status: "error" });
      return null;
    }
  };

  const addAccount = (a) => {
    const k = key(a.platform, a.handle);
    const prev = accounts.get(k);
    const rank = { confirmed: 4, probable: 3, unverified: 2, "not-you": 1 };
    if (!prev) accounts.set(k, { ...a, evidence: [a.evidence].filter(Boolean) });
    else {
      if (a.evidence && !prev.evidence.includes(a.evidence)) prev.evidence.push(a.evidence);
      if (rank[a.confidence] > rank[prev.confidence]) prev.confidence = a.confidence;
      for (const f of ["name", "created", "url", "bio", "location"]) if (!prev[f] && a[f]) prev[f] = a[f];
    }
    return k;
  };

  const addEmail = (address, source, extra = {}) => {
    const e = address.toLowerCase();
    const prev = emails.get(e) || { address: e, sources: [] };
    if (!prev.sources.includes(source)) prev.sources.push(source);
    Object.assign(prev, extra);
    emails.set(e, prev);
    return `email:${e}`;
  };

  const linkedFrom = (fromId, links, label) => {
    for (const l of links || []) {
      const p = parseProfileLink(l);
      if (p) {
        const k = addAccount({ platform: p.platform, handle: p.handle, url: p.url, confidence: "confirmed", evidence: `Linked from ${label}` });
        relations.push([fromId, k, "plain"]);
        continue;
      }
      const h = hostOf(l);
      if (isPersonalDomain(h) && !domains.has(h) && domains.size < 4) {
        domains.set(h, { name: h, pending: true, from: label });
        relations.push([fromId, `domain:${h}`, "plain"]);
      }
    }
  };

  /* ---------------- Seeds ---------------- */
  const usernames = [];

  if (kind === "email") {
    addEmail(q, "search input");
    const gh = await step("GitHub · commits & users by email", () => githubByEmail(q));
    raw.githubByEmail = gh;
    if (gh) {
      emails.get(q.toLowerCase()).commitCount = gh.commitCount;
      usernames.push(...gh.logins.slice(0, 2));
    }
    const gv = await step("Gravatar", () => gravatar(q));
    raw.gravatar = gv;
    if (gv?.exists) {
      addAccount({ platform: "Gravatar", handle: gv.name || q, url: gv.url, confidence: "confirmed", evidence: "Profile keyed to this email" });
      gv.name && names.push(gv.name);
      gv.avatar && avatars.push(gv.avatar);
      gv.location && locations.push({ value: gv.location, where: "Gravatar" });
      linkedFrom(`email:${q.toLowerCase()}`, gv.links, "Gravatar");
    }
    const ed = emailDomain(q);
    if (ed) domains.set(ed, { name: ed, pending: true, from: "email address" });
  } else if (kind === "domain") {
    domains.set(q.toLowerCase(), { name: q.toLowerCase(), pending: true, from: "search input" });
  } else {
    usernames.push(q);
  }

  /* ---------------- Domain seed first (to learn handles) ---------------- */
  if (kind === "domain") {
    const d = await step(`Domain · ${q}`, () => collectDomain(q.toLowerCase()));
    if (d) {
      domains.set(d.name, d);
      raw[`domain:${d.name}`] = d;
      const gh = d.profiles.find((p) => p.platform === "GitHub");
      if (gh) usernames.push(gh.handle);
      for (const p of d.profiles) {
        const k = addAccount({ platform: p.platform, handle: p.handle, url: p.url, confidence: "confirmed", evidence: `Linked from ${d.name}` });
        relations.push([`domain:${d.name}`, k, "plain"]);
      }
      d.emails.forEach((e) => relations.push([`domain:${d.name}`, addEmail(e, d.name), "plain"]));
    }
  }

  /* ---------------- Username enumeration ---------------- */
  const primary = usernames[0];
  if (primary) {
    const results = await Promise.all(
      Object.entries(USERNAME_COLLECTORS).map(async ([platform, fn]) => [platform, await step(`${platform} · ${primary}`, () => fn(primary))]),
    );
    for (const [platform, r] of results) {
      raw[`${platform}:${primary}`] = r;
      if (!r?.exists) continue;
      const k = addAccount({
        platform,
        handle: r.handle || primary,
        url: r.url,
        confidence: platform === "GitHub" && kind !== "username" ? "confirmed" : "unverified",
        evidence: r.note || "Same handle exists",
        name: r.name,
        created: r.created,
        bio: r.bio,
        location: r.location,
      });
      if (platform === "GitHub") {
        accounts.get(k).confidence = "confirmed";
        accounts.get(k).evidence.unshift(kind === "username" ? "Search seed" : "Found from seed");
        r.name && names.push(r.name);
        r.avatar && avatars.push(r.avatar);
        r.location && locations.push({ value: r.location, where: "GitHub profile" });
        bio = r.bio;
        company = r.company;
        lastActive = r.lastActive;
        repos = r.repos;
        linkedFrom(k, r.links, "GitHub profile");
        linkedFrom(k, r.readmeLinks, "GitHub README");
        for (const ce of r.commitEmails || []) {
          const eid = addEmail(ce.address, "GitHub commit metadata", { commitSample: ce.count });
          relations.push([k, eid, "warn"]);
        }
      } else {
        r.avatar && avatars.push(r.avatar);
        if (r.links?.length) linkedFrom(k, r.links, `${platform} profile`);
      }
    }
  }

  /* ---------------- Enrich linked accounts (one hop) ---------------- */
  const enrichable = [...accounts.entries()]
    .filter(([, a]) => a.confidence === "confirmed" && USERNAME_COLLECTORS[a.platform] && !raw[`${a.platform}:${primary}`]?.exists)
    .slice(0, 6);
  await Promise.all(
    enrichable.map(async ([k, a]) => {
      const r = await step(`${a.platform} · ${a.handle} (linked)`, () => USERNAME_COLLECTORS[a.platform](a.handle));
      raw[`${a.platform}:${a.handle}`] = r;
      if (!r?.exists) return;
      if (r.handle && r.handle.toLowerCase() !== a.handle.toLowerCase()) {
        a.evidence.push(`Now named ${r.handle}`);
        a.handle = `${r.handle} (was ${a.handle})`;
        a.url = r.url;
      }
      for (const f of ["name", "created", "bio", "location"]) if (!a[f] && r[f]) a[f] = r[f];
      r.location && locations.push({ value: r.location, where: `${a.platform} profile` });
      linkedFrom(k, r.links, `${a.platform} profile`);
    }),
  );

  // Name-based corroboration for enumerated accounts.
  const subjectName = [...names].sort((a, b) => tokens(b).length - tokens(a).length)[0];
  for (const [platform, r] of Object.entries(raw)) {
    if (!r?.exists || !r.name || !platform.includes(":")) continue;
    if (tokens(r.name).length >= 2 && tokens(r.name).length > tokens(subjectName).length && nameRelation(subjectName, r.name) === "match") names.push(r.name);
  }
  const fullName = [...names].sort((a, b) => tokens(b).length - tokens(a).length)[0];

  // Accounts that link back to a known domain or handle are confirmed.
  const knownDomains = () => new Set(domains.keys());
  for (const a of accounts.values()) {
    if (a.confidence !== "unverified") continue;
    const r = raw[`${a.platform}:${primary}`];
    const back = (r?.links || []).some((l) => knownDomains().has(hostOf(l)) || (parseProfileLink(l) && accounts.has(key(parseProfileLink(l).platform, parseProfileLink(l).handle))));
    if (back) {
      a.confidence = "confirmed";
      a.evidence.push("Links back to a known profile/domain");
      continue;
    }
    if (a.name && fullName) {
      const rel = nameRelation(fullName, a.name);
      if (rel === "match") {
        a.confidence = "probable";
        a.evidence.push(`Display name '${a.name}' matches`);
      } else if (rel === "different") {
        a.confidence = "not-you";
        a.evidence.push(`Different display name '${a.name}'`);
      }
    }
  }

  /* ---------------- Domains ---------------- */
  for (const [name, d] of [...domains.entries()]) {
    if (!d.pending) continue;
    const full = await step(`Domain · ${name}`, () => collectDomain(name));
    if (!full) continue;
    domains.set(name, { ...full, from: d.from });
    raw[`domain:${name}`] = full;
    full.emails.forEach((e) => relations.push([`domain:${name}`, addEmail(e, name), "plain"]));
    for (const p of full.profiles) {
      const k = addAccount({ platform: p.platform, handle: p.handle, url: p.url, confidence: "confirmed", evidence: `Linked from ${name}` });
      relations.push([`domain:${name}`, k, "plain"]);
    }
  }

  /* ---------------- Link liveness (dangling links) ---------------- */
  const toCheck = [];
  for (const d of domains.values()) {
    for (const p of d.profiles || []) toCheck.push({ url: p.url, from: d.name, acct: key(p.platform, p.handle) });
    for (const r of d.githubRepos || []) toCheck.push({ url: r, from: d.name });
  }
  const dead = [];
  if (toCheck.length) {
    const uniq = [...new Map(toCheck.map((x) => [x.url, x])).values()].slice(0, 20);
    const checks = await step(`Link liveness · ${uniq.length} links`, () => Promise.all(uniq.map(async (x) => ({ ...x, ...(await linkAlive(x.url)) }))));
    for (const c of checks || []) {
      if (c.alive) continue;
      dead.push(c);
      if (c.acct && accounts.has(c.acct)) {
        const a = accounts.get(c.acct);
        a.confidence = "unverified";
        a.dangling = true;
        a.evidence.push(`Link on ${c.from} returns ${c.status}`);
      }
    }
  }

  /* ---------------- Email checks ---------------- */
  const emailList = [...emails.values()].slice(0, 5);
  for (const e of emailList) {
    const b = await step(`Breach index · ${e.address}`, () => breaches(e.address));
    if (b) e.breaches = b;
    const dom = e.address.split("@")[1];
    if (emailDomain(e.address)) {
      const known = domains.get(dom);
      if (known) e.domainLive = known.status !== "dead" || (known.mx?.length ?? 0) > 0;
      else {
        const mx = await get(`https://cloudflare-dns.com/dns-query?name=${dom}&type=MX`, { headers: { accept: "application/dns-json" } });
        const a = await get(`https://cloudflare-dns.com/dns-query?name=${dom}&type=A`, { headers: { accept: "application/dns-json" } });
        e.domainLive = Boolean(mx.data?.Answer?.length || a.data?.Answer?.length);
      }
    }
  }

  for (const d of domains.values()) {
    if (d.registrant) locations.push({ value: d.registrant, where: `${d.name} WHOIS` });
  }

  /* ---------------- Findings ---------------- */
  const findings = [];
  const F = (severity, title, detail, fix) => findings.push({ id: "", severity, title, detail, fix });
  const today = new Date();
  const days = (iso) => Math.round((new Date(iso) - today) / 86400000);

  for (const d of domains.values()) {
    if (d.expires) {
      const n = days(d.expires);
      if (n <= 30) F("critical", `${d.name} expires in ${n} day${n === 1 ? "" : "s"} (${d.expires})`, `If it lapses, anyone can register ${d.name}, serve content under it and receive its mail.`, ["Renew now and turn on auto-renew.", "Turn on registrar lock and 2FA at the registrar."]);
      else if (n <= 90) F("medium", `${d.name} expires in ${n} days`, `Expiry ${d.expires}.`, ["Turn on auto-renew."]);
    }
    if (d.registrant) F("medium", `WHOIS for ${d.name} exposes registrant details`, `Public RDAP shows: ${d.registrant}.`, ["Turn on domain privacy at the registrar and clear the Organization field."]);
  }
  for (const e of emails.values()) {
    if (e.domainLive === false) F("critical", `${e.address} is on a domain that doesn't resolve`, `It's listed by ${e.sources.join(", ")}, but ${e.address.split("@")[1]} has no DNS records. Mail bounces, and whoever registers the domain receives it.`, [`Register ${e.address.split("@")[1]}, or replace the address.`]);
    if (e.sources.includes("GitHub commit metadata")) F("high", `${e.address} exposed in public commit metadata`, `Found on recent public commits. Anyone can harvest it from git history.`, ["GitHub → Settings → Emails → Keep my email private + block CLI pushes exposing it.", "git config --global user.email <id>+<user>@users.noreply.github.com"]);
    if (e.breaches?.count) {
      const pw = e.breaches.breaches.some((b) => /password/i.test(b.dataClasses || ""));
      F(pw ? "critical" : "high", `${e.address} appears in ${e.breaches.count} known breach${e.breaches.count > 1 ? "es" : ""}`, e.breaches.breaches.map((b) => `${b.name} (${b.date || "?"})`).join(", ") + ".", ["Change the password on every listed site and anywhere it was reused.", "Turn on 2FA. Use a password manager."]);
    }
    if (e.breaches?.pastes) F("high", `${e.address} appears in ${e.breaches.pastes} paste(s)`, "Paste sites often carry credential dumps.", ["Rotate passwords, enable 2FA."]);
  }
  for (const c of dead) F("high", `Dead link on ${c.from}`, `${c.url} returns ${c.status}. The handle or repo may not belong to the subject, or it may be free for someone else to claim.`, ["Repoint or remove the link."]);
  const siteEmails = [...emails.values()].filter((e) => e.sources.some((s) => domains.has(s)));
  if (siteEmails.length > 1) F("medium", `${siteEmails.length} different emails published across sites`, siteEmails.map((e) => e.address).join(", "), ["Use one alias per public surface."]);
  const confirmed = [...accounts.values()].filter((a) => a.confidence === "confirmed");
  const handles = new Set(confirmed.map((a) => a.handle.toLowerCase()));
  if (handles.size >= 4) F("medium", `${handles.size} distinct handles cross-link to one identity`, [...handles].join(", "), ["Keep any alias you want separate fully unlinked."]);
  if (locations.length) F("low", "Location signals are public", locations.map((l) => `${l.value} (${l.where})`).join("; "), ["Trim to country level where possible."]);
  const anyBreach = [...emails.values()].some((e) => e.breaches?.count || e.breaches?.pastes);
  if (emails.size && !anyBreach) F("info", "No known breaches or pastes", `Checked ${[...emails.values()].filter((e) => e.breaches).length} email(s) against XposedOrNot.`, ["Also check haveibeenpwned.com and subscribe to alerts."]);

  const order = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
  findings.sort((a, b) => order[a.severity] - order[b.severity]).forEach((f, i) => (f.id = `F-${String(i + 1).padStart(2, "0")}`));

  /* ---------------- Timeline ---------------- */
  const timeline = [];
  for (const a of accounts.values()) if (a.created && a.confidence !== "not-you") timeline.push({ date: a.created, label: `${a.platform} ${a.handle} created`, source: a.platform });
  for (const d of domains.values()) {
    if (d.registered) timeline.push({ date: d.registered, label: `${d.name} registered`, source: "RDAP" });
    if (d.expires) timeline.push({ date: d.expires, label: `${d.name} expires`, source: "RDAP" });
    if (d.wayback?.first) timeline.push({ date: `${d.wayback.first.slice(0, 4)}-${d.wayback.first.slice(4, 6)}-${d.wayback.first.slice(6, 8)}`, label: `First archive snapshot of ${d.name}`, source: "Internet Archive" });
  }
  if (lastActive) timeline.push({ date: lastActive, label: "Latest public code push", source: "GitHub" });
  timeline.sort((a, b) => a.date.localeCompare(b.date));

  /* ---------------- Graph ---------------- */
  const nodes = [{ id: "core", label: fullName || primary || q, kind: "SUBJECT", core: true }];
  const shown = [...accounts.entries()].filter(([, a]) => a.confidence === "confirmed" || a.confidence === "probable" || a.dangling).slice(0, 16);
  for (const [k, a] of shown) nodes.push({ id: k, label: a.handle, kind: a.platform.toUpperCase(), warn: a.dangling });
  for (const d of domains.values()) nodes.push({ id: `domain:${d.name}`, label: d.name, kind: d.status === "dead" ? "DEAD DOMAIN" : "DOMAIN", warn: d.status === "dead" || (d.expires && days(d.expires) <= 30) });
  for (const e of emails.values()) nodes.push({ id: `email:${e.address}`, label: e.address.replace(/^(.{3}).*@/, "$1…@"), kind: "EMAIL", warn: e.domainLive === false || !!e.breaches?.count });
  const ids = new Set(nodes.map((n) => n.id));
  const edges = [];
  for (const n of nodes) if (!n.core && !relations.some(([a, b]) => (a === n.id || b === n.id) && ids.has(a) && ids.has(b))) edges.push(["core", n.id, "hot"]);
  for (const [k, a] of shown) if (a.confidence === "confirmed" && !edges.some((e) => e[1] === k)) edges.push(["core", k, "hot"]);
  for (const [a, b, kind2] of relations) if (ids.has(a) && ids.has(b)) edges.push([a, b, kind2]);

  const report = {
    version: 1,
    query: q,
    type: kind,
    purpose,
    purposeLabel: PURPOSES[purpose],
    note: note || undefined,
    createdAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    subject: {
      label: fullName || primary || q,
      name: fullName,
      primaryHandle: primary,
      avatar: avatars[0],
      bio,
      company,
      location: locations.map((l) => l.value)[0],
      firstSeen: timeline[0]?.date,
      lastActive,
    },
    accounts: [...accounts.values()].map((a) => ({ ...a, evidence: a.evidence.join(" · ") })),
    domains: [...domains.values()],
    emails: [...emails.values()],
    locations,
    repos,
    findings,
    timeline,
    graph: { nodes, edges },
    sources,
    notChecked: [
      ...(process.env.HIBP_API_KEY ? [] : ["Have I Been Pwned (needs an API key; XposedOrNot used instead)"]),
      "X, LinkedIn, Instagram, LeetCode content (login walls)",
      "Phone numbers, home addresses, data-broker people-search (excluded by design)",
      "Leaked record contents (excluded by design)",
    ],
    raw,
  };
  emit({ type: "step", label: "Report assembled", status: "ok" });
  return report;
}
