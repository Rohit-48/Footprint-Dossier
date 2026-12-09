// Public-source collectors. Every collector hits a documented public API or a
// public page, with no keys, logins or scraping behind auth walls.
// Breach checks return breach names/dates/data-classes only — never leaked data.

import crypto from "node:crypto";

import { config } from "./config.mjs";

const UA = `${config.appName.replace(/[^\w.-]+/g, "-")}/1.0 (+${config.appUrl})`;

export async function get(url, { json = true, timeout = 12000, headers = {}, method = "GET", body } = {}) {
  const t0 = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const h = new Headers({ "User-Agent": UA, Accept: json ? "application/json" : "text/html,*/*" });
    if (config.sources.githubToken && url.startsWith("https://api.github.com/")) h.set("Authorization", `Bearer ${config.sources.githubToken}`);
    for (const [k, v] of Object.entries(headers)) h.set(k, v); // case-insensitive override
    const res = await fetch(url, { method, body, redirect: "follow", signal: ctl.signal, headers: h });
    const text = await res.text();
    let data = text;
    if (json) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    return { status: res.status, ok: res.ok, data, url: res.url, ms: Date.now() - t0 };
  } catch (e) {
    return { status: 0, ok: false, data: null, error: String(e.name === "AbortError" ? "timeout" : e.message), ms: Date.now() - t0 };
  } finally {
    clearTimeout(timer);
  }
}

const iso = (s) => (s ? new Date(typeof s === "number" ? s * 1000 : s).toISOString().slice(0, 10) : undefined);

/* ------------------------------------------------------------------ */
/* Link parsing: turn profile URLs into (platform, handle) pairs       */
/* ------------------------------------------------------------------ */

const LINK_RULES = [
  [/^(?:www\.)?github\.com\/([A-Za-z0-9-]+)\/?$/, "GitHub"],
  [/^(?:www\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]+)\/?$/, "X / Twitter"],
  [/^(?:[a-z]{2,3}\.)?linkedin\.com\/in\/([A-Za-z0-9-_%]+)\/?$/, "LinkedIn"],
  [/^(?:www\.)?instagram\.com\/([A-Za-z0-9_.]+)\/?$/, "Instagram"],
  [/^codeberg\.org\/([A-Za-z0-9-_.]+)\/?$/, "Codeberg"],
  [/^gitlab\.com\/([A-Za-z0-9-_.]+)\/?$/, "GitLab"],
  [/^discord\.com\/users\/([0-9A-Za-z_.]+)\/?$/, "Discord"],
  [/^cal\.com\/([A-Za-z0-9-_.]+)\/?$/, "Cal.com"],
  [/^leetcode\.com\/(?:u\/)?([A-Za-z0-9-_]+)\/?$/, "LeetCode"],
  [/^bsky\.app\/profile\/([A-Za-z0-9-_.]+)\/?$/, "Bluesky"],
  [/^(?:www\.)?youtube\.com\/@([A-Za-z0-9-_.]+)\/?$/, "YouTube"],
  [/^t\.me\/([A-Za-z0-9_]+)\/?$/, "Telegram"],
  [/^(?:www\.)?buymeacoffee\.com\/([A-Za-z0-9-_]+)\/?$/, "Buy Me a Coffee"],
  [/^dev\.to\/([A-Za-z0-9_]+)\/?$/, "dev.to"],
  [/^(?:www\.)?reddit\.com\/u(?:ser)?\/([A-Za-z0-9-_]+)\/?$/, "Reddit"],
  [/^(?:www\.)?medium\.com\/@([A-Za-z0-9-_.]+)\/?$/, "Medium"],
];

export function parseProfileLink(raw) {
  if (!raw) return null;
  const s = String(raw).trim().replace(/\\+$/, "").replace(/^https?:\/\//, "").replace(/[?#].*$/, "");
  for (const [re, platform] of LINK_RULES) {
    const m = s.match(re);
    if (m) return { platform, handle: decodeURIComponent(m[1]), url: "https://" + s };
  }
  return null;
}

export function hostOf(raw) {
  try {
    const u = new URL(/^https?:\/\//.test(raw) ? raw : "https://" + raw);
    return u.hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

const SOCIAL_HOSTS = /(github|gitlab|codeberg|x|twitter|linkedin|instagram|discord|cal|leetcode|bsky|youtube|t|buymeacoffee|dev|reddit|medium|vercel|netlify|google|gstatic|googleapis|cloudflare|schema|w3|fonts|skillicons)\./;

export function isPersonalDomain(host) {
  if (!host) return false;
  if (SOCIAL_HOSTS.test(host + ".")) return false;
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host);
}

/* ------------------------------------------------------------------ */
/* Username collectors                                                 */
/* ------------------------------------------------------------------ */

async function github(u) {
  const r = await get(`https://api.github.com/users/${encodeURIComponent(u)}`);
  if (r.status !== 200 || !r.data?.login) return { exists: false, status: r.status };
  const d = r.data;
  const [social, repos] = await Promise.all([
    get(`https://api.github.com/users/${d.login}/social_accounts`),
    get(`https://api.github.com/users/${d.login}/repos?per_page=100&sort=pushed`),
  ]);
  const repoList = Array.isArray(repos.data) ? repos.data : [];

  // Commit-author emails on the user's most recent own repos (a common leak).
  const commitEmails = new Map();
  const own = repoList.filter((x) => !x.fork).slice(0, 4);
  await Promise.all(
    own.map(async (repo) => {
      const c = await get(`https://api.github.com/repos/${d.login}/${repo.name}/commits?per_page=30`);
      if (!Array.isArray(c.data)) return;
      for (const cm of c.data) {
        const a = cm.commit?.author;
        if (!a?.email || /noreply/i.test(a.email)) continue;
        if (cm.author && cm.author.login?.toLowerCase() !== d.login.toLowerCase()) continue;
        const e = a.email.toLowerCase();
        commitEmails.set(e, (commitEmails.get(e) || 0) + 1);
      }
    }),
  );

  const langs = {};
  const byYear = {};
  for (const x of repoList) {
    const l = x.language || "None";
    langs[l] = (langs[l] || 0) + 1;
    const y = (x.pushed_at || x.updated_at || "").slice(0, 4);
    if (y) byYear[y] = (byYear[y] || 0) + 1;
  }

  const links = [];
  if (d.blog) links.push(d.blog);
  if (d.twitter_username) links.push(`https://x.com/${d.twitter_username}`);
  if (Array.isArray(social.data)) social.data.forEach((s) => links.push(s.url));
  // Profile README links (self-declared, but less curated than profile fields)
  const readmeLinks = [];
  const readme = await get(`https://raw.githubusercontent.com/${d.login}/${d.login}/HEAD/README.md`, { json: false });
  if (readme.status === 200 && typeof readme.data === "string") {
    for (const m of readme.data.matchAll(/https?:\/\/[^\s"')<>\]]+/g)) if (!/skillicons|shields\.io|githubusercontent|github-readme|komarev/.test(m[0])) readmeLinks.push(m[0]);
  }

  return {
    exists: true,
    url: d.html_url,
    handle: d.login,
    name: d.name?.trim() || undefined,
    avatar: d.avatar_url,
    bio: d.bio || undefined,
    location: d.location || undefined,
    company: d.company || undefined,
    created: iso(d.created_at),
    lastActive: iso(repoList[0]?.pushed_at || d.updated_at),
    links,
    readmeLinks,
    meta: { publicRepos: d.public_repos, followers: d.followers, following: d.following },
    repos: {
      total: repoList.length,
      forks: repoList.filter((x) => x.fork).length,
      stars: repoList.reduce((s, x) => s + x.stargazers_count, 0),
      languages: Object.entries(langs).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
      byYear,
      recent: repoList.slice(0, 8).map((x) => ({ name: x.name, language: x.language, pushed: iso(x.pushed_at), homepage: x.homepage || undefined })),
    },
    commitEmails: [...commitEmails.entries()].map(([address, count]) => ({ address, count })),
  };
}

async function gitlab(u) {
  const r = await get(`https://gitlab.com/api/v4/users?username=${encodeURIComponent(u)}`);
  const d = Array.isArray(r.data) ? r.data[0] : null;
  if (!d) return { exists: false, status: r.status };
  return { exists: true, url: d.web_url, handle: d.username, name: d.name, avatar: d.avatar_url };
}

async function codeberg(u) {
  const r = await get(`https://codeberg.org/api/v1/users/${encodeURIComponent(u)}`);
  if (r.status !== 200 || !r.data?.login) return { exists: false, status: r.status };
  const d = r.data;
  return {
    exists: true,
    url: `https://codeberg.org/${d.login}`,
    handle: d.login,
    name: d.full_name?.trim() || undefined,
    bio: d.description || undefined,
    location: d.location || undefined,
    created: iso(d.created),
    links: d.website ? [d.website] : [],
    note: d.login.toLowerCase() !== u.toLowerCase() ? `renamed: ${u} → ${d.login}` : undefined,
  };
}

async function crates(u) {
  const r = await get(`https://crates.io/api/v1/users/${encodeURIComponent(u)}`);
  const d = r.data?.user;
  if (!d) return { exists: false, status: r.status };
  return { exists: true, url: `https://crates.io/users/${d.login}`, handle: d.login, name: d.name || undefined, avatar: d.avatar };
}

async function bluesky(u) {
  const actor = u.includes(".") ? u : `${u.toLowerCase()}.bsky.social`;
  const r = await get(`https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(actor)}`);
  if (r.status !== 200 || !r.data?.did) return { exists: false, status: r.status };
  const d = r.data;
  return { exists: true, url: `https://bsky.app/profile/${d.handle}`, handle: d.handle, name: d.displayName || undefined, bio: d.description || undefined, created: iso(d.createdAt), avatar: d.avatar };
}

async function chess(u) {
  const r = await get(`https://api.chess.com/pub/player/${encodeURIComponent(u.toLowerCase())}`);
  if (r.status !== 200 || !r.data?.username) return { exists: false, status: r.status };
  const d = r.data;
  return { exists: true, url: d.url, handle: d.username, name: d.name || undefined, location: d.country?.split("/").pop(), created: iso(d.joined), avatar: d.avatar };
}

async function lichess(u) {
  const r = await get(`https://lichess.org/api/user/${encodeURIComponent(u)}`);
  if (r.status !== 200 || !r.data?.id || r.data.disabled) return { exists: false, status: r.status };
  const d = r.data;
  return { exists: true, url: d.url, handle: d.username, name: [d.profile?.firstName, d.profile?.lastName].filter(Boolean).join(" ") || undefined, bio: d.profile?.bio, location: d.profile?.location, created: iso(d.createdAt / 1000) };
}

async function devto(u) {
  const r = await get(`https://dev.to/api/users/by_username?url=${encodeURIComponent(u)}`);
  if (r.status !== 200 || !r.data?.username) return { exists: false, status: r.status };
  const d = r.data;
  return { exists: true, url: `https://dev.to/${d.username}`, handle: d.username, name: d.name, bio: d.summary || undefined, location: d.location || undefined, created: iso(d.joined_at), links: [d.website_url, d.github_username && `https://github.com/${d.github_username}`, d.twitter_username && `https://x.com/${d.twitter_username}`].filter(Boolean) };
}

async function hackernews(u) {
  const r = await get(`https://hacker-news.firebaseio.com/v0/user/${encodeURIComponent(u)}.json`);
  if (!r.data?.id) return { exists: false, status: r.status };
  const d = r.data;
  return { exists: true, url: `https://news.ycombinator.com/user?id=${d.id}`, handle: d.id, bio: d.about ? d.about.replace(/<[^>]+>/g, " ").slice(0, 200) : undefined, created: iso(d.created), meta: { karma: d.karma } };
}

async function keybase(u) {
  const r = await get(`https://keybase.io/_/api/1.0/user/lookup.json?usernames=${encodeURIComponent(u)}`);
  const d = r.data?.them?.[0];
  if (!d) return { exists: false, status: r.status };
  return { exists: true, url: `https://keybase.io/${d.basics?.username}`, handle: d.basics?.username, name: d.profile?.full_name, bio: d.profile?.bio, location: d.profile?.location };
}

async function dockerhub(u) {
  const r = await get(`https://hub.docker.com/v2/users/${encodeURIComponent(u.toLowerCase())}/`);
  if (r.status !== 200 || !r.data?.username) return { exists: false, status: r.status };
  const d = r.data;
  return { exists: true, url: `https://hub.docker.com/u/${d.username}`, handle: d.username, name: d.full_name || undefined, location: d.location || undefined, created: iso(d.date_joined) };
}

async function codeforces(u) {
  const r = await get(`https://codeforces.com/api/user.info?handles=${encodeURIComponent(u)}`);
  const d = r.data?.status === "OK" ? r.data.result?.[0] : null;
  if (!d) return { exists: false, status: r.status };
  return { exists: true, url: `https://codeforces.com/profile/${d.handle}`, handle: d.handle, name: [d.firstName, d.lastName].filter(Boolean).join(" ") || undefined, location: [d.city, d.country].filter(Boolean).join(", ") || undefined, created: iso(d.registrationTimeSeconds), meta: { org: d.organization } };
}

async function npm(u) {
  const r = await get(`https://registry.npmjs.org/-/v1/search?text=maintainer:${encodeURIComponent(u.toLowerCase())}&size=20`);
  const objs = r.data?.objects || [];
  if (!objs.length) return { exists: false, status: r.status };
  return { exists: true, url: `https://www.npmjs.com/~${u.toLowerCase()}`, handle: u.toLowerCase(), meta: { packages: objs.map((o) => o.package.name) } };
}

async function mastodon(u) {
  const r = await get(`https://mastodon.social/api/v1/accounts/lookup?acct=${encodeURIComponent(u)}`);
  if (r.status !== 200 || !r.data?.id) return { exists: false, status: r.status };
  const d = r.data;
  return { exists: true, url: d.url, handle: d.acct, name: d.display_name || undefined, bio: d.note?.replace(/<[^>]+>/g, " ").trim().slice(0, 200), created: iso(d.created_at) };
}

async function telegram(u) {
  const r = await get(`https://t.me/${encodeURIComponent(u)}`, { json: false });
  const h = typeof r.data === "string" ? r.data : "";
  const title = h.match(/<div class="tgme_page_title"[^>]*><span[^>]*>([^<]+)/)?.[1];
  if (!title) return { exists: false, status: r.status };
  return { exists: true, url: `https://t.me/${u}`, handle: u, name: title.trim() };
}

async function hashnode(u) {
  const r = await get(`https://hashnode.com/@${encodeURIComponent(u)}`, { json: false });
  const h = typeof r.data === "string" ? r.data : "";
  const title = h.match(/<title>([^<]*)/)?.[1] || "";
  if (r.status !== 200 || /not found/i.test(title) || !title) return { exists: false, status: r.status };
  return { exists: true, url: `https://hashnode.com/@${u}`, handle: u, name: title.split(/[-|—]/)[0].trim() || undefined };
}

export const USERNAME_COLLECTORS = {
  GitHub: github,
  GitLab: gitlab,
  Codeberg: codeberg,
  "crates.io": crates,
  Bluesky: bluesky,
  "Chess.com": chess,
  Lichess: lichess,
  "dev.to": devto,
  "Hacker News": hackernews,
  Keybase: keybase,
  "Docker Hub": dockerhub,
  Codeforces: codeforces,
  npm,
  Mastodon: mastodon,
  Telegram: telegram,
  Hashnode: hashnode,
};

/* ------------------------------------------------------------------ */
/* Email collectors                                                    */
/* ------------------------------------------------------------------ */

const FREEMAIL = /^(gmail|googlemail|yahoo|outlook|hotmail|live|icloud|me|proton|protonmail|pm|aol|gmx|yandex|zoho|mail|rediffmail|tutanota)\./;

export function emailDomain(email) {
  const d = email.split("@")[1]?.toLowerCase();
  return d && !FREEMAIL.test(d + ".") ? d : null;
}

export async function breaches(email) {
  // Have I Been Pwned is the provider to use commercially (paid key). XposedOrNot is the keyless fallback.
  if (config.sources.hibpKey) {
    const headers = { "hibp-api-key": config.sources.hibpKey };
    const [b, p] = await Promise.all([
      get(`https://haveibeenpwned.com/api/v3/breachedaccount/${encodeURIComponent(email)}?truncateResponse=false`, { headers, timeout: 20000 }),
      get(`https://haveibeenpwned.com/api/v3/pasteaccount/${encodeURIComponent(email)}`, { headers, timeout: 20000 }),
    ]);
    const list = Array.isArray(b.data) ? b.data : [];
    return {
      ok: b.status === 200 || b.status === 404,
      provider: "Have I Been Pwned",
      count: list.length,
      pastes: Array.isArray(p.data) ? p.data.length : 0,
      breaches: list.map((x) => ({ name: x.Title || x.Name, date: x.BreachDate, dataClasses: (x.DataClasses || []).join(";"), domain: x.Domain })),
    };
  }
  const r = await get(`https://api.xposedornot.com/v1/breach-analytics?email=${encodeURIComponent(email)}`, { timeout: 20000 });
  const details = r.data?.ExposedBreaches?.breaches_details || [];
  return {
    ok: r.status === 200 || r.status === 404,
    provider: "XposedOrNot",
    count: details.length,
    pastes: Number(r.data?.PastesSummary?.cnt || 0),
    // Names, dates and data classes only. No leaked records.
    breaches: details.map((b) => ({ name: b.breach, date: b.xposed_date, dataClasses: b.xposed_data, domain: b.domain })),
  };
}

export async function githubByEmail(email) {
  const [commits, users] = await Promise.all([
    get(`https://api.github.com/search/commits?q=author-email:${encodeURIComponent(email)}&per_page=50`, { headers: { Accept: "application/vnd.github+json" } }),
    get(`https://api.github.com/search/users?q=${encodeURIComponent(email)}+in:email`),
  ]);
  const logins = new Map();
  const repos = new Map();
  for (const it of commits.data?.items || []) {
    if (it.author?.login) logins.set(it.author.login, (logins.get(it.author.login) || 0) + 1);
    repos.set(it.repository.full_name, (repos.get(it.repository.full_name) || 0) + 1);
  }
  for (const u of users.data?.items || []) logins.set(u.login, (logins.get(u.login) || 0) + 100);
  return {
    commitCount: commits.data?.total_count || 0,
    logins: [...logins.entries()].sort((a, b) => b[1] - a[1]).map(([l]) => l),
    repos: [...repos.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name, count]) => ({ name, count })),
  };
}

export async function gravatar(email) {
  const sha = crypto.createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
  const r = await get(`https://api.gravatar.com/v3/profiles/${sha}`);
  if (r.status !== 200 || !r.data) return { exists: false };
  const d = r.data;
  return {
    exists: true,
    url: d.profile_url,
    name: d.display_name,
    location: d.location || undefined,
    bio: d.description || undefined,
    avatar: d.avatar_url,
    links: (d.verified_accounts || []).map((a) => a.url).filter(Boolean),
  };
}

/* ------------------------------------------------------------------ */
/* Domain collector                                                    */
/* ------------------------------------------------------------------ */

async function doh(name, type) {
  const r = await get(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`, { headers: { Accept: "application/dns-json" } });
  return (r.data?.Answer || []).map((a) => String(a.data).replace(/\.$/, "").replace(/^"|"$/g, ""));
}

export async function domain(name) {
  const fetchSite = async () => {
    const first = await get(`https://${name}`, { json: false, timeout: 15000 });
    if (first.status >= 200 && first.status < 400 && !/NOT_FOUND|DEPLOYMENT_NOT_FOUND/.test(String(first.data).slice(0, 400))) return first;
    if (name.startsWith("www.")) return first;
    const www = await get(`https://www.${name}`, { json: false, timeout: 15000 });
    return www.status >= 200 && www.status < 400 ? www : first;
  };
  const [A, MX, TXT, NS, rdap, site, wb] = await Promise.all([
    doh(name, "A"),
    doh(name, "MX"),
    doh(name, "TXT"),
    doh(name, "NS"),
    get(`https://rdap.org/domain/${name}`, { timeout: 15000 }),
    fetchSite(),
    get(`https://web.archive.org/cdx/search/cdx?url=${name}&output=json&fl=timestamp&limit=2000`, { timeout: 20000 }),
  ]);

  const events = Object.fromEntries((rdap.data?.events || []).map((e) => [e.eventAction, iso(e.eventDate)]));
  let registrar;
  let registrant;
  for (const ent of rdap.data?.entities || []) {
    const v = ent.vcardArray?.[1] || [];
    const fn = v.find((x) => x[0] === "fn")?.[3];
    const org = v.find((x) => x[0] === "org")?.[3];
    const adr = v.find((x) => x[0] === "adr")?.[3];
    if (ent.roles?.includes("registrar")) registrar = fn || org;
    if (ent.roles?.includes("registrant")) {
      const parts = [fn, org, ...(Array.isArray(adr) ? adr.filter((x) => typeof x === "string" && x.trim()) : [])].filter(
        (x) => x && !/redacted|privacy|withheld|not disclosed|data protected/i.test(x),
      );
      if (parts.length) registrant = [...new Set(parts)].join(", ");
    }
  }

  const html = typeof site.data === "string" ? site.data : "";
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim().replace(/&amp;/g, "&");
  const description = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)/i)?.[1];
  const emails = [...new Set([...html.matchAll(/(?:mailto:)?([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g)].map((m) => m[1].toLowerCase()))].filter(
    (e) => !/\.(png|jpe?g|webp|svg|gif)$/.test(e) && !/example\.|sentry|wixpress|@2x/.test(e),
  );
  const links = [...new Set([...html.matchAll(/https?:\/\/[^\s"'<>)\\]+/g)].map((m) => m[0].replace(/[\\.,]+$/, "")))];
  const profileLinks = links.map(parseProfileLink).filter(Boolean);
  const uniqProfiles = [...new Map(profileLinks.map((p) => [p.platform + p.handle.toLowerCase(), p])).values()];

  const snaps = Array.isArray(wb.data) ? wb.data.slice(1).map((x) => x[0]) : [];

  return {
    name,
    status: A.length || site.status ? (site.status >= 200 && site.status < 500 ? "live" : A.length ? "resolves" : "dead") : "dead",
    a: A,
    mx: MX,
    ns: NS,
    txt: TXT.filter((t) => /v=spf|verification|google-site|_domainkey|dmarc/i.test(t)).slice(0, 6),
    httpStatus: site.status || undefined,
    registrar,
    registrant,
    registered: events.registration,
    expires: events.expiration,
    title,
    description,
    emails,
    profiles: uniqProfiles,
    githubRepos: [...new Set(links.filter((l) => /^https?:\/\/(?:www\.)?github\.com\/[^/]+\/[^/?#]+$/.test(l)).map((l) => l.replace(/\.git$/, "")))].filter((l) => !/\/(lazy\.nvim|sponsors|features|topics)$/.test(l)).slice(0, 12),
    wayback: snaps.length ? { count: snaps.length, first: snaps[0]?.slice(0, 8), last: snaps.at(-1)?.slice(0, 8) } : undefined,
  };
}

export async function linkAlive(url) {
  const p = parseProfileLink(url);
  if (p?.platform === "GitHub") {
    const r = await get(`https://api.github.com/users/${p.handle}`);
    return { url, status: r.status, alive: r.status === 200 };
  }
  const m = url.match(/^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/?#]+)/);
  if (m) {
    const r = await get(`https://api.github.com/repos/${m[1]}/${m[2].replace(/\.git$/, "")}`);
    return { url, status: r.status, alive: r.status === 200 };
  }
  const r = await get(url, { json: false, timeout: 10000 });
  // Many social sites return 403/999 to bots: only a hard 404/410 counts as dead.
  return { url, status: r.status, alive: !(r.status === 404 || r.status === 410) };
}
