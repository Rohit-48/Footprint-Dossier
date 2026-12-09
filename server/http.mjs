// Small HTTP helpers: JSON bodies, cookies, client IP, security headers, rate limiting.
import { config } from "./config.mjs";

export class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const fail = (status, message, extra) => {
  throw new HttpError(status, message, extra);
};

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

export function securityHeaders(res, { html = false } = {}) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  if (config.appUrl.startsWith("https://")) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  if (html) res.setHeader("Content-Security-Policy", CSP);
}

export function send(res, status, body, headers = {}) {
  securityHeaders(res);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
  res.end(JSON.stringify(body));
}

export async function readJson(req, limit = 64 * 1024) {
  const type = req.headers["content-type"] || "";
  if (!type.startsWith("application/json")) fail(415, "Expected application/json");
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) fail(413, "Request body too large");
    chunks.push(c);
  }
  if (!size) return {};
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!v || typeof v !== "object" || Array.isArray(v)) fail(400, "Body must be a JSON object");
    return v;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    fail(400, "Malformed JSON");
  }
}

export async function readRaw(req, limit = 512 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) fail(413, "Request body too large");
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

export function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (k) out[k] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function cookie(name, value, { maxAge, httpOnly = true } = {}) {
  const secure = config.appUrl.startsWith("https://");
  const parts = [`${name}=${encodeURIComponent(value)}`, "Path=/", "SameSite=Lax"];
  if (httpOnly) parts.push("HttpOnly");
  if (secure) parts.push("Secure");
  if (maxAge !== undefined) parts.push(`Max-Age=${Math.floor(maxAge)}`);
  return parts.join("; ");
}

export function clientIp(req) {
  if (config.trustProxy) {
    const fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    if (fwd) return fwd;
  }
  return req.socket.remoteAddress || "unknown";
}

/**
 * Cross-site request guard for state-changing requests. Cookies are SameSite=Lax,
 * and on top of that the Origin (or Referer) must be this app.
 */
export function assertSameOrigin(req) {
  let origin = req.headers.origin || "";
  if (!origin && req.headers.referer) {
    try {
      origin = new URL(req.headers.referer).origin;
    } catch {
      fail(403, "Cross-site request refused");
    }
  }
  if (!origin) return; // non-browser clients (curl, tests) send neither
  const allowed = new Set([new URL(config.appUrl).origin]);
  if (!config.isProd) {
    allowed.add("http://127.0.0.1:5173");
    allowed.add("http://localhost:5173");
    allowed.add("http://127.0.0.1:4173");
  }
  if (!allowed.has(origin)) fail(403, "Cross-site request refused");
}

/** Fixed-window limiter kept in memory. Good for a single instance. */
export class RateLimiter {
  constructor() {
    this.buckets = new Map();
    this.timer = setInterval(() => {
      const t = Date.now();
      for (const [k, b] of this.buckets) if (b.reset < t) this.buckets.delete(k);
    }, 60_000);
    this.timer.unref?.();
  }
  /** Returns seconds to wait, or 0 if allowed. */
  hit(key, limit, windowMs) {
    const t = Date.now();
    let b = this.buckets.get(key);
    if (!b || b.reset < t) {
      b = { count: 0, reset: t + windowMs };
      this.buckets.set(key, b);
    }
    b.count++;
    return b.count > limit ? Math.ceil((b.reset - t) / 1000) : 0;
  }
  check(key, limit, windowMs, message = "Too many requests. Try again later.") {
    const wait = this.hit(key, limit, windowMs);
    if (wait) fail(429, message, { retryAfter: wait });
  }
}

export const str = (v, { max = 254, min = 0, name = "value" } = {}) => {
  if (typeof v !== "string") fail(400, `${name} is required`);
  const s = v.trim();
  if (s.length < min) fail(400, `${name} is too short`);
  if (s.length > max) fail(400, `${name} is too long`);
  return s;
};

export const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/;
export const email = (v, name = "Email") => {
  const s = str(v, { name }).toLowerCase();
  if (!EMAIL_RE.test(s)) fail(400, `${name} is not a valid email address`);
  return s;
};
