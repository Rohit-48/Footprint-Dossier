// Fetch wrapper for the same-origin API. Errors carry the server's message and code.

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

export async function api<T = unknown>(path: string, { method = "GET", body }: Options = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body !== undefined || method === "POST" ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : method === "POST" ? "{}" : undefined,
    });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new Event("session:expired"));
    throw new ApiError(res.status, data?.error || `Request failed (${res.status})`, data?.code);
  }
  return data as T;
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

export type Plan = { id: string; name: string; searches: number; consentsPerDay: number; price: string; purchasable: boolean };
export type AppConfig = { appName: string; company: string; support: string; jurisdiction: string; retentionDays: number; billing: boolean; plans: Plan[] };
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
