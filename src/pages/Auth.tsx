import { useEffect, useState, type FormEvent } from "react";
import { RiGithubFill, RiGoogleFill, RiLockLine, RiMailLine, RiUserLine } from "@remixicon/react";
import { Input } from "@/components/base/input/input";
import { Button } from "@/components/base/buttons/button";
import { Checkbox } from "@/components/base/checkbox/checkbox";
import { Divider } from "@/components/base/divider/divider";
import { Spinner } from "@/components/base/spinner/spinner";
import { AuthFailure, auth, call, callbackUrl, emailOtp, freshSession } from "@/lib/neonAuth";
import { Link, navigate, useLocation } from "@/lib/router";
import { useSession } from "@/lib/session";
import { Card, Notice, useBusy } from "@/lib/ui";
import { Radar, stagger } from "@/dossier/Dossier";
import { RiEyeOffLine, RiShieldCheckLine, RiShieldUserLine } from "@remixicon/react";
import type { ReactNode } from "react";

function Unavailable() {
  return (
    <Card>
      <Notice tone="warning">Sign-in isn't set up on this server yet. The operator needs to set NEON_AUTH_URL (see README → Neon setup).</Notice>
    </Card>
  );
}

function AuthLayout({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  const { config, authUnavailable } = useSession();
  return (
    <div className="mx-auto grid w-full max-w-[1100px] grid-cols-1 items-center gap-10 px-6 py-12 lg:min-h-[calc(100vh-180px)] lg:grid-cols-2">
      <aside className="relative hidden flex-col gap-8 lg:flex">
        <div className="pl-rise relative w-fit">
          <Radar size={260} />
          <div className="absolute inset-0 -z-10 rounded-full blur-3xl" style={{ background: "radial-gradient(circle, color-mix(in oklab, var(--color-accent-500) 35%, transparent), transparent 70%)" }} aria-hidden />
        </div>
        <div className="flex flex-col gap-3">
          <h2 className="pl-rise text-[30px] leading-tight font-semibold tracking-[-0.02em] text-text-primary" style={stagger(1)}>
            Your footprint, <span className="pl-gradient-text">mapped and fixed.</span>
          </h2>
          <ul className="flex flex-col gap-2.5">
            {[
              { icon: RiShieldUserLine, text: "Only identifiers you own, or people who said yes" },
              { icon: RiEyeOffLine, text: "No phone numbers, addresses or data brokers" },
              { icon: RiShieldCheckLine, text: "Breach names and dates, never leaked contents" },
            ].map((p, i) => (
              <li key={p.text} className="pl-rise flex items-center gap-2.5 text-body-regular text-text-secondary" style={stagger(i + 2)}>
                <span className="grid size-7 place-items-center rounded-md border border-accent-800 bg-accent-950/60"><p.icon className="size-4 text-accent-300" aria-hidden /></span>
                {p.text}
              </li>
            ))}
          </ul>
        </div>
        <p className="pl-label">{config?.appName}</p>
      </aside>
      <div className="flex w-full max-w-md flex-col gap-5 justify-self-center lg:justify-self-end">
        <header className="pl-rise flex flex-col gap-1.5">
          <span className="pl-label">Account</span>
          <h1 className="text-title-1-medium text-text-primary">{title}</h1>
          {intro && <p className="text-body-regular text-text-secondary">{intro}</p>}
        </header>
        <div className="pl-glow-border rounded-[4px]">{authUnavailable ? <Unavailable /> : children}</div>
      </div>
    </div>
  );
}

const safeNext = (n: string | null) => (n && n.startsWith("/") && !n.startsWith("//") ? n : "/console");

/** Google and GitHub sign-in. Sign-up through these counts as accepting the terms shown above the buttons. */
function SocialButtons({ next, busy, run }: { next: string; busy: boolean; run: (key: string, fn: () => Promise<void>) => void }) {
  const go = (provider: "google" | "github") =>
    run(provider, async () => {
      // Neon Auth answers with the provider's URL and the SDK navigates there.
      await call(auth().signIn.social({ provider, callbackURL: callbackUrl(next), errorCallbackURL: `${window.location.origin}/auth/callback` }));
    });
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" variant="secondary" leadingIcon={RiGoogleFill} disabled={busy} onClick={() => go("google")}>Google</Button>
        <Button type="button" variant="secondary" leadingIcon={RiGithubFill} disabled={busy} onClick={() => go("github")}>GitHub</Button>
      </div>
      <p className="text-caption-1-medium text-text-tertiary">
        Continuing with Google or GitHub means you agree to the <Link className="text-accent-300 hover:underline" href="/terms" target="_blank">Terms</Link> and <Link className="text-accent-300 hover:underline" href="/acceptable-use" target="_blank">Acceptable Use Policy</Link>.
      </p>
      <Divider align="center" contentClassName="text-caption-1-medium text-text-tertiary">or with email</Divider>
    </div>
  );
}

const sendVerifyCode = (email: string) => call(emailOtp().sendVerificationOtp({ email, type: "email-verification" }));

/**
 * Enter the 6-digit code Neon Auth emailed. On success, signs in (with the password if we have
 * it) and continues to `next`.
 */
export function ConfirmCode({ email, password, next, sentAlready = true }: { email: string; password?: string; next: string; sentAlready?: boolean }) {
  const { refresh } = useSession();
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(sentAlready);
  const [done, setDone] = useState(false);
  const { busy, error, run } = useBusy();

  useEffect(() => {
    if (!sentAlready) run("send", async () => void (await sendVerifyCode(email)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run("verify", async () => {
      await call(emailOtp().verifyEmail({ email, otp: code.trim() }));
      if (!(await freshSession()) && password) await call(auth().signIn.email({ email, password }));
      if (await refresh()) navigate(next, { replace: true });
      else setDone(true);
    });
  };

  if (done)
    return (
      <Notice tone="success">
        Email confirmed. <Link className="text-accent-300 hover:underline" href={`/signin?next=${encodeURIComponent(next)}`}>Sign in</Link> to continue.
      </Notice>
    );
  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      {error ? <Notice tone="error">{error}</Notice> : <Notice tone="success">We sent a 6-digit code to {email}. It expires in 15 minutes; check spam if it hasn't arrived.</Notice>}
      <Input label="Confirmation code" inputMode="numeric" autoComplete="one-time-code" leadingIcon={RiShieldCheckLine} value={code} onChange={setCode} isRequired maxLength={6} />
      <Button type="submit" disabled={busy !== null || code.trim().length < 6}>{busy === "verify" ? "Confirming…" : "Confirm email"}</Button>
      <Button
        type="button"
        size="small"
        variant="secondary"
        disabled={busy !== null}
        onClick={() =>
          run("send", async () => {
            await sendVerifyCode(email);
            setSent(true);
          })
        }
      >
        {busy === "send" ? "Sending…" : sent ? "Send a new code" : "Send code"}
      </Button>
    </form>
  );
}

export function SignIn() {
  const { query } = useLocation();
  const { refresh } = useSession();
  const next = safeNext(query.get("next"));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirming, setConfirming] = useState(false);
  const { busy, error, run } = useBusy();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run("login", async () => {
      try {
        await call(auth().signIn.email({ email, password }));
      } catch (err) {
        if (err instanceof AuthFailure && err.unverified) {
          setConfirming(true);
          return;
        }
        throw err;
      }
      if (!(await refresh())) throw new Error("Signed in, but your account couldn't be loaded. Try again in a moment.");
      navigate(next, { replace: true });
    });
  };

  if (confirming)
    return (
      <AuthLayout title="Confirm your email">
        <Card>
          <ConfirmCode email={email} password={password} next={next} sentAlready={false} />
        </Card>
      </AuthLayout>
    );

  return (
    <AuthLayout title="Sign in">
      <Card>
        <form className="flex flex-col gap-4" onSubmit={submit}>
          {query.get("reset") === "1" && !error && <Notice tone="success">Password changed. Sign in with the new one.</Notice>}
          {error && <Notice tone="error">{error}</Notice>}
          <SocialButtons next={next} busy={busy !== null} run={run} />
          <Input label="Email" type="email" autoComplete="email" leadingIcon={RiMailLine} value={email} onChange={setEmail} isRequired />
          <Input label="Password" type="password" autoComplete="current-password" leadingIcon={RiLockLine} value={password} onChange={setPassword} isRequired />
          <Button type="submit" disabled={busy !== null}>{busy === "login" ? "Signing in…" : "Sign in"}</Button>
          <div className="flex flex-wrap justify-between gap-2 text-body-regular text-text-secondary">
            <Link className="text-accent-300 hover:underline" href="/forgot">Forgot password?</Link>
            <span>
              New here? <Link className="text-accent-300 hover:underline" href="/signup">Create an account</Link>
            </span>
          </div>
        </form>
      </Card>
    </AuthLayout>
  );
}

export function SignUp() {
  const { config, refresh } = useSession();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [accept, setAccept] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const { busy, error, run } = useBusy();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run("signup", async () => {
      if (password.length < 10) throw new Error("Use at least 10 characters.");
      const res = await call<{ token?: string | null }>(auth().signUp.email({ email, password, name: name.trim() || email.split("@")[0] }));
      // Without "Verify at sign-up" in Neon, the user is signed in straight away.
      if (res?.token && (await refresh())?.emailVerified) navigate("/console", { replace: true });
      else setConfirming(true);
    });
  };

  if (confirming)
    return (
      <AuthLayout title="Confirm your email">
        <Card>
          <ConfirmCode email={email} password={password} next="/console" />
        </Card>
      </AuthLayout>
    );

  return (
    <AuthLayout title="Create your account" intro={`${config?.appName ?? "This service"} shows what's public about identifiers you own, or about people who've agreed to it, and how to reduce it.`}>
      <Card>
        <form className="flex flex-col gap-4" onSubmit={submit}>
          {error && <Notice tone="error">{error}</Notice>}
          <SocialButtons next="/console" busy={busy !== null} run={run} />
          <Input label="Name" autoComplete="name" leadingIcon={RiUserLine} value={name} onChange={setName} hint="Shown to people you ask for consent." />
          <Input label="Email" type="email" autoComplete="email" leadingIcon={RiMailLine} value={email} onChange={setEmail} isRequired hint="We'll email you a code to confirm it." />
          <Input label="Password" type="password" autoComplete="new-password" leadingIcon={RiLockLine} value={password} onChange={setPassword} isRequired minLength={10} hint="At least 10 characters." />
          <Checkbox isSelected={accept} onChange={setAccept}>
            <span className="text-body-regular text-text-secondary">
              I agree to the <Link className="text-accent-300 hover:underline" href="/terms" target="_blank">Terms</Link>, <Link className="text-accent-300 hover:underline" href="/acceptable-use" target="_blank">Acceptable Use Policy</Link> and <Link className="text-accent-300 hover:underline" href="/privacy" target="_blank">Privacy Notice</Link>, and I'll only search people who have consented.
            </span>
          </Checkbox>
          <Button type="submit" disabled={busy !== null || !accept}>{busy === "signup" ? "Creating account…" : "Create account"}</Button>
          <p className="text-body-regular text-text-secondary">
            Already have an account? <Link className="text-accent-300 hover:underline" href="/signin">Sign in</Link>
          </p>
        </form>
      </Card>
    </AuthLayout>
  );
}

/** Password reset by emailed code: ask for the email, then the code and a new password. */
export function Forgot() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const { busy, error, run } = useBusy();
  return (
    <AuthLayout title={sent ? "Choose a new password" : "Reset your password"}>
      <Card>
        {!sent ? (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              run("forgot", async () => {
                await call(emailOtp().requestPasswordReset({ email }));
                setSent(true);
              });
            }}
          >
            {error && <Notice tone="error">{error}</Notice>}
            <Input label="Email" type="email" autoComplete="email" leadingIcon={RiMailLine} value={email} onChange={setEmail} isRequired />
            <Button type="submit" disabled={busy !== null}>{busy ? "Sending…" : "Send reset code"}</Button>
          </form>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              run("reset", async () => {
                if (password.length < 10) throw new Error("Use at least 10 characters.");
                await call(emailOtp().resetPassword({ email, otp: code.trim(), password }));
                navigate("/signin?reset=1", { replace: true });
              });
            }}
          >
            {error ? <Notice tone="error">{error}</Notice> : <Notice tone="success">If an account exists for {email}, we've sent a 6-digit code. It expires in 15 minutes.</Notice>}
            <Input label="Reset code" inputMode="numeric" autoComplete="one-time-code" leadingIcon={RiShieldCheckLine} value={code} onChange={setCode} isRequired maxLength={6} />
            <Input label="New password" type="password" autoComplete="new-password" leadingIcon={RiLockLine} value={password} onChange={setPassword} isRequired minLength={10} hint="At least 10 characters." />
            <Button type="submit" disabled={busy !== null}>{busy === "reset" ? "Saving…" : "Save password"}</Button>
            <Button type="button" size="small" variant="secondary" disabled={busy !== null} onClick={() => run("forgot", async () => void (await call(emailOtp().requestPasswordReset({ email }))))}>
              Send a new code
            </Button>
          </form>
        )}
      </Card>
    </AuthLayout>
  );
}

/** Where Google/GitHub sign-in comes back to. The SDK finishes the session on load; we wait for it. */
export function AuthCallback() {
  const { query } = useLocation();
  const { user, loading, refresh } = useSession();
  const next = safeNext(query.get("next"));
  const linkError = query.get("error_description") || query.get("error");
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    if (user) navigate(next, { replace: true });
  }, [user, next]);

  useEffect(() => {
    if (loading || user || linkError) return;
    // The session can land a moment after load; check once more, then give up.
    const t = setTimeout(async () => {
      if ((await freshSession()) && (await refresh())) return;
      setTimedOut(true);
    }, 2500);
    return () => clearTimeout(t);
  }, [loading, user, linkError, refresh]);

  return (
    <AuthLayout title="Signing you in">
      <Card>
        {linkError || timedOut ? (
          <>
            <Notice tone="error">{linkError ? `Sign-in didn't complete (${linkError.replace(/_/g, " ")}).` : "Sign-in didn't complete."} Try again.</Notice>
            <Button onClick={() => navigate("/signin", { replace: true })}>Go to sign in</Button>
          </>
        ) : (
          <div className="flex items-center gap-3 text-body-regular text-text-secondary">
            <Spinner size="sm" /> Finishing sign-in…
          </div>
        )}
      </Card>
    </AuthLayout>
  );
}
