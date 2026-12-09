// Fetch wrapper for the same-origin API. Sends the Neon Auth JWT; errors carry the
// server's message and code.
import { accessToken } from "./neonAuth";

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type Options = { method?: "GET" | "POST" | "DELETE"; body?: unknown };

async function request(path: string, { method = "GET", body }: Options = {}, signal?: AbortSignal): Promise<Response> {
  const token = await accessToken();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined || method === "POST") headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      signal,
      body: body !== undefined ? JSON.stringify(body) : method === "POST" ? "{}" : undefined,
    });
  } catch (e) {
    if ((e as Error)?.name === "AbortError") throw e;
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    if (res.status === 401 && token) window.dispatchEvent(new Event("session:expired"));
    throw new ApiError(res.status, data?.error || `Request failed (${res.status})`, data?.code);
  }
  return res;
}

export async function api<T = unknown>(path: string, options: Options = {}): Promise<T> {
  const res = await request(path, options);
  return (await res.json().catch(() => null)) as T;
}

/** Downloads an authenticated API response as a file. */
export async function download(path: string, fallbackName: string) {
  const res = await request(path);
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "")?.[1] || fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Reads a server-sent event stream with the auth header (EventSource can't send headers).
 * Resolves when the stream ends; rejects if the connection drops.
 */
export async function streamEvents<T>(path: string, onEvent: (ev: T) => void, signal?: AbortSignal) {
  const res = await request(path, {}, signal);
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    let cut: number;
    while ((cut = buffer.indexOf("\n\n")) >= 0) {
      const chunk = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const data = chunk
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trimStart())
        .join("\n");
      if (data) onEvent(JSON.parse(data) as T);
    }
  }
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

export type Plan = { id: string; name: string; searches: number; consentsPerDay: number; price: string; purchasable: boolean };
export type AppConfig = {
  appName: string;
  company: string;
  support: string;
  jurisdiction: string;
  retentionDays: number;
  billing: boolean;
  neonAuth: { url: string };
  plans: Plan[];
};
export type User = {
  id: string;
  email: string;
  name?: string;
  emailVerified: boolean;
  plan: string;
  planName: string;
  planStatus?: string;
  hasBillingAccount: boolean;
  usage: { month: string; searches: number; limit: number };
  createdAt: string;
};
export type Identity = { id: string; kind: "email" | "github" | "domain"; value: string; verified: boolean; verifiedAt?: string; primary: boolean; instructions: string | null };
export type ScopeEntry = { kind: Identity["kind"]; value: string; basis: "self" | "consent"; consentId?: string; subject?: string; expiresAt?: string };
export type Consent = {
  id: string;
  subjectEmail: string;
  subjectName?: string;
  reason: string;
  status: "pending" | "granted" | "declined" | "revoked" | "expired" | "cancelled";
  createdAt: string;
  respondedAt?: string;
  expiresAt: string;
  scope: { kind: Identity["kind"]; value: string; verified: boolean; instructions?: string }[];
  requester?: { name?: string; email?: string };
  searches?: number;
};
