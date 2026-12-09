import { useEffect, type ReactNode } from "react";
import { RiCommandLine, RiRadarLine } from "@remixicon/react";
import { ButtonLink } from "@/components/base/buttons/button";
import { Spinner } from "@/components/base/spinner/spinner";
import { cx } from "@/utils/cx";
import { Link, navigate, useLocation } from "@/lib/router";
import { SessionProvider, useSession } from "@/lib/session";
import { Page } from "@/lib/ui";
import { CommandPalette } from "@/lib/palette";
import { Landing } from "@/pages/Landing";
import { AuthCallback, Forgot, SignIn, SignUp } from "@/pages/Auth";
import { Console } from "@/pages/Console";
import { Identities } from "@/pages/Identities";
import { Consents } from "@/pages/Consents";
import { ConsentRespond } from "@/pages/ConsentRespond";
import { Account } from "@/pages/Account";
import { AcceptableUse, Privacy, Terms } from "@/pages/Legal";

const NAV = [
  { href: "/console", label: "Console" },
  { href: "/identities", label: "Identities" },
  { href: "/consents", label: "Consents" },
  { href: "/account", label: "Account" },
];

const TITLES: Record<string, string> = {
  "/": "Digital footprint audit",
  "/console": "Console",
  "/identities": "Identities",
  "/consents": "Consents",
  "/account": "Account",
  "/signin": "Sign in",
  "/signup": "Create account",
  "/terms": "Terms",
  "/privacy": "Privacy",
  "/acceptable-use": "Acceptable use",
  "/forgot": "Reset password",
  "/reset-password": "Choose a new password",
  "/auth/callback": "Signing in",
};

function Shell({ children }: { children: ReactNode }) {
  const { user, config } = useSession();
  const { path } = useLocation();
  const name = config?.appName ?? "Footprint Dossier";

  useEffect(() => {
    const page = TITLES[path] ?? (path.startsWith("/consent/") ? "Consent request" : null);
    document.title = page ? `${page} · ${name}` : name;
  }, [path, name]);

  return (
    <div className="pl-grid flex min-h-screen flex-col text-text-primary">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded focus:bg-background-primary-default focus:px-3 focus:py-2">Skip to content</a>
      <div className="pl-banner py-1 text-center">PUBLIC SOURCES ONLY // VERIFIED OWNERSHIP OR CONSENT</div>
      <header className="sticky top-0 z-40 border-b border-separator-border bg-background-full/85 backdrop-blur">
        <nav className="mx-auto flex max-w-[1600px] items-center gap-6 px-6 py-3" aria-label="Main">
          <Link href={user ? "/console" : "/"} className="flex items-center gap-2.5 rounded outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">
            <span className="relative grid size-7 place-items-center">
              <span className="pl-sweep absolute inset-0 opacity-70" aria-hidden />
              <RiRadarLine className="relative size-5 text-accent-400" aria-hidden />
            </span>
            <span className="pl-mono text-[13px] font-semibold tracking-[0.18em] text-text-primary uppercase">
              {name}
              <span className="pl-caret ms-0.5 text-accent-400" aria-hidden>_</span>
            </span>
          </Link>
          {user && (
            <ul className="hidden items-center gap-1 md:flex">
              {NAV.map((n) => (
                <li key={n.href}>
                  <Link
                    href={n.href}
                    aria-current={path === n.href ? "page" : undefined}
                    className={cx(
                      "relative rounded-md px-3 py-1.5 text-body-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                      path === n.href ? "text-text-primary" : "text-text-secondary hover:text-text-primary",
                    )}
                  >
                    {n.label}
                    <span aria-hidden className={cx("absolute inset-x-3 -bottom-[13px] h-0.5 rounded-full bg-accent-400 transition-transform duration-300", path === n.href ? "scale-x-100" : "scale-x-0")} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <div className="ms-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event("palette:open"))}
              className="hidden items-center gap-2 rounded-md border border-border-button-default bg-background-secondary-default/60 py-1 ps-2.5 pe-1.5 text-caption-1-medium text-text-tertiary outline-none transition-colors hover:border-accent-600 hover:text-text-secondary focus-visible:ring-2 focus-visible:ring-border-focus-ring sm:flex"
              aria-label="Open command palette"
            >
              <RiCommandLine className="size-3.5" aria-hidden /> Jump to…
              <kbd className="pl-mono rounded border border-border-button-default px-1 text-[10px]">⌘K</kbd>
            </button>
            {user ? (
              <span className="pl-mono hidden text-[11px] text-text-tertiary sm:inline" dir="ltr">{user.email}</span>
            ) : (
              <>
                <ButtonLink size="small" variant="ghost" href="/signin" onClick={(e) => (e.preventDefault(), navigate("/signin"))}>Sign in</ButtonLink>
                <ButtonLink size="small" href="/signup" onClick={(e) => (e.preventDefault(), navigate("/signup"))}>Start free</ButtonLink>
              </>
            )}
          </div>
        </nav>
        {user && (
          <ul className="flex gap-1 overflow-x-auto px-4 pb-2 md:hidden">
            {NAV.map((n) => (
              <li key={n.href}>
                <Link href={n.href} aria-current={path === n.href ? "page" : undefined} className={cx("block rounded-md px-3 py-1 text-body-medium", path === n.href ? "bg-background-tertiary-default text-text-primary" : "text-text-secondary")}>
                  {n.label}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </header>

      <main id="main" className="flex-1">
        <div key={path} className="pl-page">{children}</div>
      </main>
      <CommandPalette />
      <div className="pl-grain" aria-hidden />

      <footer className="border-t border-separator-border">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-6 py-5 text-caption-1-medium text-text-tertiary">
          <span>© {new Date().getFullYear()} {config?.company}</span>
          <nav aria-label="Legal" className="flex flex-wrap gap-4">
            <Link href="/terms" className="hover:text-text-secondary">Terms</Link>
            <Link href="/privacy" className="hover:text-text-secondary">Privacy</Link>
            <Link href="/acceptable-use" className="hover:text-text-secondary">Acceptable use</Link>
            {config?.support && <a href={`mailto:${config.support}`} className="hover:text-text-secondary">Contact</a>}
          </nav>
        </div>
      </footer>
    </div>
  );
}

const PRIVATE = new Set(["/console", "/identities", "/consents", "/account"]);

function Routes() {
  const { user, loading } = useSession();
  const { path } = useLocation();

  useEffect(() => {
    if (loading) return;
    if (PRIVATE.has(path) && !user) navigate(`/signin?next=${encodeURIComponent(path + location.search)}`, { replace: true });
    if ((path === "/signin" || path === "/signup") && user) navigate("/console", { replace: true });
  }, [loading, user, path]);

  if (loading || (PRIVATE.has(path) && !user))
    return (
      <div className="flex justify-center py-32">
        <Spinner />
      </div>
    );

  const consent = path.match(/^\/consent\/([\w-]+)$/);
  if (consent) return <ConsentRespond token={consent[1]} />;

  switch (path) {
    case "/":
      return <Landing />;
    case "/signin":
      return <SignIn />;
    case "/signup":
      return <SignUp />;
    case "/forgot":
      return <Forgot />;
    case "/reset-password":
      return <Forgot />;
    case "/auth/callback":
    case "/verify-email":
      return <AuthCallback />;
    case "/console":
      return <Console />;
    case "/identities":
      return <Identities />;
    case "/consents":
      return <Consents />;
    case "/account":
      return <Account />;
    case "/terms":
      return <Terms />;
    case "/privacy":
      return <Privacy />;
    case "/acceptable-use":
      return <AcceptableUse />;
    default:
      return (
        <Page narrow title="Page not found" intro="That address doesn't exist.">
          <div>
            <ButtonLink href="/" onClick={(e) => (e.preventDefault(), navigate("/"))}>Go home</ButtonLink>
          </div>
        </Page>
      );
  }
}

export default function App() {
  return (
    <SessionProvider>
      <Shell>
        <Routes />
      </Shell>
    </SessionProvider>
  );
}
