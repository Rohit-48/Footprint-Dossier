// The browser's Neon Auth client, created once the server's /api/config gives us the Auth URL.
// Neon Auth (managed Better Auth) keeps the session in its own cookie and hands out a 15-minute
// JWT, which we send to our API as `Authorization: Bearer …`.
import { createAuthClient } from "@neon/auth";
import { BetterAuthVanillaAdapter } from "@neon/auth/vanilla/adapters";

const make = (url: string) => createAuthClient(url, { adapter: BetterAuthVanillaAdapter() });
type Client = ReturnType<typeof make>;
let client: Client | null = null;

export function initAuth(url: string) {
  if (!client && url) client = make(url);
  return client;
}

/** The SDK puts the JWT for our API on the session object (from Neon's set-auth-jwt header). */
const jwtOf = (session: unknown) => ((session as { token?: string } | null)?.token ?? null);

/** Throws if Neon Auth isn't configured on the server. */
export function auth(): Client {
  if (!client) throw new Error("Sign-in isn't configured on this server yet.");
  return client;
}

export const hasAuth = () => client !== null;

type Result<T> = { data: T | null; error: { message?: string; code?: string; status?: number } | null };

/** Runs a Neon Auth call and throws a readable error, whether the SDK returns or throws it. */
export async function call<T>(p: Promise<Result<T>> | Promise<unknown>): Promise<T> {
  let r: Result<T>;
  try {
    r = (await p) as Result<T>;
  } catch (e) {
    throw new AuthFailure(e);
  }
  if (r?.error) throw new AuthFailure(r.error);
  return r?.data as T;
}

export class AuthFailure extends Error {
  code: string;
  constructor(e: unknown) {
    // Thrown errors are normalised by the SDK; the original Better Auth code is kept in .error.
    const raw = e as { message?: string; code?: string; status?: number; error?: { code?: string; message?: string } } | undefined;
    const code = `${raw?.error?.code ?? ""} ${raw?.code ?? ""}`.trim().toUpperCase();
    super(authErrorText(raw?.message ?? String(e ?? ""), code, raw?.status));
    this.code = code;
  }
  get unverified() {
    return /EMAIL_NOT_VERIFIED|EMAIL_NOT_CONFIRMED/.test(this.code);
  }
}

/** The JWT for our API. Cached by the SDK until shortly before it expires. */
export async function accessToken(): Promise<string | null> {
  if (!client) return null;
  try {
    const { data } = await client.getSession();
    return jwtOf(data?.session);
  } catch {
    return null;
  }
}

/** Skips the SDK's cache, e.g. right after the email was confirmed so the token says so. */
export async function freshSession() {
  if (!client) return null;
  try {
    const { data } = await client.getSession({ fetchOptions: { headers: { "X-Force-Fetch": "1" } } });
    return data?.session ? data : null;
  } catch {
    return null;
  }
}

/** Where Google/GitHub sign-in comes back to. */
export const callbackUrl = (next = "/console") => `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;

function authErrorText(m: string, code: string, status?: number): string {
  const s = `${code} ${m}`;
  if (/INVALID_EMAIL_OR_PASSWORD|INVALID_CREDENTIALS|invalid email or password/i.test(s)) return "Email or password is incorrect.";
  if (/EMAIL_NOT_VERIFIED|EMAIL_NOT_CONFIRMED|not verified/i.test(s)) return "Confirm your email first. We've sent a code to your inbox.";
  if (/USER_ALREADY_EXISTS|already exists/i.test(s)) return "An account with this email already exists. Sign in or reset your password.";
  if (/INVALID_OTP|invalid (otp|code)/i.test(s)) return "That code isn't right. Check the latest email and try again.";
  if (/OTP_EXPIRED|expired/i.test(s)) return "That code has expired. Send a new one.";
  if (/TOO_MANY|rate limit|too many/i.test(s) || status === 429) return "Too many attempts. Wait a few minutes and try again.";
  if (/PASSWORD_TOO_SHORT|WEAK_PASSWORD/i.test(s)) return "Use at least 10 characters.";
  if (/INVALID_PASSWORD/i.test(s)) return "Your current password is incorrect.";
  if (/fetch|network/i.test(s)) return "Can't reach the sign-in service. Check your connection and try again.";
  return m || "Something went wrong.";
}

/**
 * Email codes (Better Auth's email-OTP plugin, which Neon's SDK loads; its types aren't exported).
 * Used for confirming the sign-up email and for password resets.
 */
type EmailOtp = {
  sendVerificationOtp(b: { email: string; type: "email-verification" | "sign-in" | "forget-password" }): Promise<unknown>;
  verifyEmail(b: { email: string; otp: string }): Promise<unknown>;
  requestPasswordReset(b: { email: string }): Promise<unknown>;
  resetPassword(b: { email: string; otp: string; password: string }): Promise<unknown>;
};
export const emailOtp = () => (auth() as unknown as { emailOtp: EmailOtp }).emailOtp;
