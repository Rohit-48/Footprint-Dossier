import { useEffect, useRef, useState, type FormEvent } from "react";
import { RiLockLine, RiMailLine, RiUserLine } from "@remixicon/react";
import { Input } from "@/components/base/input/input";
import { Button } from "@/components/base/buttons/button";
import { Checkbox } from "@/components/base/checkbox/checkbox";
import { Spinner } from "@/components/base/spinner/spinner";
import { api, type User } from "@/lib/api";
import { Link, navigate, useLocation } from "@/lib/router";
import { useSession } from "@/lib/session";
import { Card, Notice, useBusy } from "@/lib/ui";
import { Radar, stagger } from "@/dossier/Dossier";
import { RiEyeOffLine, RiShieldCheckLine, RiShieldUserLine } from "@remixicon/react";
import type { ReactNode } from "react";

function AuthLayout({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  const { config } = useSession();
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
        <div className="pl-glow-border rounded-[4px]">{children}</div>
      </div>
    </div>
  );
}

const safeNext = (n: string | null) => (n && n.startsWith("/") && !n.startsWith("//") ? n : "/console");

export function SignIn() {
  const { query } = useLocation();
  const { setUser } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { busy, error, run } = useBusy();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run("login", async () => {
      const { user } = await api<{ user: User }>("/api/auth/login", { method: "POST", body: { email, password } });
      setUser(user);
      navigate(safeNext(query.get("next")), { replace: true });
    });
  };

  return (
    <AuthLayout title="Sign in">
      <Card>
        <form className="flex flex-col gap-4" onSubmit={submit}>
          {query.get("reset") && <Notice tone="success">Password changed. Sign in with the new one.</Notice>}
          {error && <Notice tone="error">{error}</Notice>}
          <Input label="Email" type="email" autoComplete="email" leadingIcon={RiMailLine} value={email} onChange={setEmail} isRequired />
          <Input label="Password" type="password" autoComplete="current-password" leadingIcon={RiLockLine} value={password} onChange={setPassword} isRequired />
          <Button type="submit" disabled={busy !== null}>{busy ? "Signing in…" : "Sign in"}</Button>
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
  const { setUser, config } = useSession();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [accept, setAccept] = useState(false);
  const { busy, error, run } = useBusy();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run("signup", async () => {
      const { user } = await api<{ user: User }>("/api/auth/signup", { method: "POST", body: { name, email, password, acceptTerms: accept } });
      setUser(user);
      navigate("/console", { replace: true });
    });
  };

  return (
    <AuthLayout title="Create your account" intro={`${config?.appName ?? "This service"} shows what's public about identifiers you own, or about people who've agreed to it, and how to reduce it.`}>
      <Card>
        <form className="flex flex-col gap-4" onSubmit={submit}>
          {error && <Notice tone="error">{error}</Notice>}
          <Input label="Name" autoComplete="name" leadingIcon={RiUserLine} value={name} onChange={setName} hint="Shown to people you ask for consent." />
          <Input label="Email" type="email" autoComplete="email" leadingIcon={RiMailLine} value={email} onChange={setEmail} isRequired hint="We'll send a confirmation link." />
          <Input label="Password" type="password" autoComplete="new-password" leadingIcon={RiLockLine} value={password} onChange={setPassword} isRequired minLength={10} hint="At least 10 characters." />
          <Checkbox isSelected={accept} onChange={setAccept}>
            <span className="text-body-regular text-text-secondary">
              I agree to the <Link className="text-accent-300 hover:underline" href="/terms" target="_blank">Terms</Link>, <Link className="text-accent-300 hover:underline" href="/acceptable-use" target="_blank">Acceptable Use Policy</Link> and <Link className="text-accent-300 hover:underline" href="/privacy" target="_blank">Privacy Notice</Link>, and I'll only search people who have consented.
            </span>
          </Checkbox>
          <Button type="submit" disabled={busy !== null || !accept}>{busy ? "Creating account…" : "Create account"}</Button>
          <p className="text-body-regular text-text-secondary">
            Already have an account? <Link className="text-accent-300 hover:underline" href="/signin">Sign in</Link>
          </p>
        </form>
      </Card>
    </AuthLayout>
  );
}

export function Forgot() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useBusy();
  return (
    <AuthLayout title="Reset your password">
      <Card>
        {sent ? (
          <Notice tone="success">If an account exists for {email}, we've sent a reset link. It expires in an hour.</Notice>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              run("forgot", async () => {
                await api("/api/auth/forgot", { method: "POST", body: { email } });
                setSent(true);
              });
            }}
          >
            {error && <Notice tone="error">{error}</Notice>}
            <Input label="Email" type="email" autoComplete="email" leadingIcon={RiMailLine} value={email} onChange={setEmail} isRequired />
            <Button type="submit" disabled={busy !== null}>{busy ? "Sending…" : "Send reset link"}</Button>
          </form>
        )}
      </Card>
    </AuthLayout>
  );
}

export function ResetPassword() {
  const { query } = useLocation();
  const [password, setPassword] = useState("");
  const { busy, error, run } = useBusy();
  return (
    <AuthLayout title="Choose a new password">
      <Card>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            run("reset", async () => {
              await api("/api/auth/reset", { method: "POST", body: { token: query.get("token"), password } });
              navigate("/signin?reset=1", { replace: true });
            });
          }}
        >
          {error && <Notice tone="error">{error}</Notice>}
          <Input label="New password" type="password" autoComplete="new-password" leadingIcon={RiLockLine} value={password} onChange={setPassword} isRequired minLength={10} hint="At least 10 characters. You'll be signed out everywhere." />
          <Button type="submit" disabled={busy !== null}>{busy ? "Saving…" : "Save password"}</Button>
        </form>
      </Card>
    </AuthLayout>
  );
}

export function VerifyEmail() {
  const { query } = useLocation();
  const { refresh } = useSession();
  const [state, setState] = useState<"working" | "ok" | string>("working");
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    api("/api/auth/verify-email", { method: "POST", body: { token: query.get("token") } })
      .then(() => refresh())
      .then(() => setState("ok"))
      .catch((e) => setState(e.message));
  }, [query, refresh]);
  return (
    <AuthLayout title="Confirm email">
      <Card>
        {state === "working" ? (
          <div className="flex items-center gap-3 text-body-regular text-text-secondary">
            <Spinner size="sm" /> Confirming…
          </div>
        ) : state === "ok" ? (
          <>
            <Notice tone="success">Email confirmed. Your sign-in address is now a verified identity you can search.</Notice>
            <Button onClick={() => navigate("/console")}>Open the console</Button>
          </>
        ) : (
          <Notice tone="error">{state}</Notice>
        )}
      </Card>
    </AuthLayout>
  );
}
