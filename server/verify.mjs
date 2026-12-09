// Proving that a person controls an identifier before it can be searched.
//   email  → a 6-digit code sent to that address
//   github → a challenge string placed in the GitHub profile bio
//   domain → a DNS TXT record at the domain (or _footprint-verify.<domain>)
import crypto from "node:crypto";
import { get } from "./collectors.mjs";
import { EMAIL_RE } from "./http.mjs";

export const KINDS = ["email", "github", "domain"];

const HOST_RE = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;

/** Canonical form of an identifier, or null when it is not valid for its kind. */
export function normalize(kind, value) {
  const v = String(value || "").trim().toLowerCase();
  if (kind === "email") return EMAIL_RE.test(v) && v.length <= 254 ? v : null;
  if (kind === "github") {
    const u = v.replace(/^https?:\/\/(www\.)?github\.com\//, "").replace(/^@/, "").replace(/\/.*$/, "");
    return /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}$/.test(u) ? u : null;
  }
  if (kind === "domain") {
    const d = v.replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "").replace(/\.$/, "");
    return HOST_RE.test(d) ? d : null;
  }
  return null;
}

export const newChallenge = () => `footprint-verify=${crypto.randomBytes(12).toString("hex")}`;

export function instructions(kind, value, challenge) {
  if (kind === "github")
    return `Add this text anywhere in the bio of github.com/${value} (Settings → Public profile → Bio), save, then press Check. You can remove it once verified.\n\n${challenge}`;
  if (kind === "domain")
    return `Add a DNS TXT record on ${value} (or on _footprint-verify.${value}) with this value, wait for it to propagate, then press Check. You can remove it once verified.\n\n${challenge}`;
  return `We emailed a 6-digit code to ${value}. Enter it to confirm you can read that inbox.`;
}

export async function checkGithub(username, challenge) {
  const r = await get(`https://api.github.com/users/${encodeURIComponent(username)}`, { timeout: 10000 });
  if (r.status === 404) return { ok: false, reason: `GitHub user ${username} does not exist.` };
  if (!r.ok) return { ok: false, reason: "GitHub could not be reached. Try again in a minute." };
  const fields = [r.data?.bio, r.data?.blog, r.data?.company].filter(Boolean).join("\n");
  return fields.includes(challenge) ? { ok: true } : { ok: false, reason: "The challenge text isn't in the GitHub bio yet. GitHub can take a minute to update." };
}

async function txt(name) {
  const r = await get(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=TXT`, {
    headers: { Accept: "application/dns-json" },
    timeout: 10000,
  });
  if (!r.ok) return null;
  return (r.data?.Answer || []).map((a) => String(a.data).replace(/"\s*"/g, "").replace(/^"|"$/g, ""));
}

export async function checkDomain(domain, challenge) {
  const [root, sub] = await Promise.all([txt(domain), txt(`_footprint-verify.${domain}`)]);
  if (root === null && sub === null) return { ok: false, reason: "DNS lookup failed. Try again in a minute." };
  const all = [...(root || []), ...(sub || [])];
  return all.some((t) => t.trim() === challenge) ? { ok: true } : { ok: false, reason: "The TXT record wasn't found yet. DNS changes can take a few minutes, sometimes longer." };
}

/** Which identifier kind a search query is, for matching it to verified identifiers. */
export function queryIdentity(query, type) {
  const q = String(query).trim();
  const kind = type && type !== "auto" ? type : EMAIL_RE.test(q) ? "email" : /^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+\/?$/i.test(q) ? "domain" : "username";
  const as = kind === "username" ? "github" : kind;
  const value = normalize(as, q);
  return value ? { kind: as, searchType: kind, value } : null;
}
