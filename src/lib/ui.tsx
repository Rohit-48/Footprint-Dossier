// Shared page furniture built on BoardUI + the Palantir-style panel classes.
import { useState, type ReactNode } from "react";
import { RiCheckLine, RiFileCopyLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { cx } from "@/utils/cx";
import { stagger } from "@/dossier/Dossier";

export function Page({ eyebrow, title, intro, actions, children, narrow }: { eyebrow?: string; title: string; intro?: ReactNode; actions?: ReactNode; children: ReactNode; narrow?: boolean }) {
  return (
    <div className={cx("mx-auto flex w-full flex-col gap-6 px-6 py-8", narrow ? "max-w-xl" : "max-w-[1200px]")}>
      <header className="pl-rise flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          {eyebrow && <span className="pl-label">{eyebrow}</span>}
          <h1 className="text-title-1-medium text-text-primary">{title}</h1>
          {intro && <p className="max-w-2xl text-body-regular text-text-secondary">{intro}</p>}
        </div>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

export function Card({ title, meta, children, className, i = 1 }: { title?: string; meta?: ReactNode; children: ReactNode; className?: string; i?: number }) {
  return (
    <section className={cx("pl-panel pl-rise flex flex-col", className)} style={stagger(i)}>
      {title && (
        <header className="pl-panel-head flex items-center justify-between gap-3 px-5 py-3">
          <h2 className="pl-label">{title}</h2>
          {meta}
        </header>
      )}
      <div className="flex flex-col gap-4 p-5">{children}</div>
    </section>
  );
}

export function Notice({ tone = "info", children, className }: { tone?: "info" | "error" | "success" | "warning"; children: ReactNode; className?: string }) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cx(
        "pl-panel pl-sev pl-rise px-4 py-3 text-body-regular",
        tone === "error" && "pl-sev-critical text-text-error-primary",
        tone === "success" && "pl-sev-low text-text-primary",
        tone === "warning" && "pl-sev-medium text-text-primary",
        tone === "info" && "pl-sev-info text-text-secondary",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function CopyBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-md border border-border-button-default bg-background-secondary-default py-1.5 ps-3 pe-1.5" dir="ltr">
      <code className="pl-mono min-w-0 flex-1 truncate text-[12.5px] text-text-primary">{text}</code>
      <Button
        size="xs"
        variant="ghost"
        leadingIcon={copied ? RiCheckLine : RiFileCopyLine}
        onClick={() => {
          navigator.clipboard?.writeText(text).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}

export const fmtDate = (s?: string) => (s ? new Date(s).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—");

export function useBusy() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async <T,>(key: string, fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(key);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      return undefined;
    } finally {
      setBusy(null);
    }
  };
  return { busy, error, setError, run };
}
