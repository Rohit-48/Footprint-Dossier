import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RiDeleteBin6Line, RiDownloadLine, RiGithubLine, RiGlobalLine, RiHistoryLine, RiMailLine, RiSearchLine, RiShieldUserLine } from "@remixicon/react";
import { Input } from "@/components/base/input/input";
import { Button } from "@/components/base/buttons/button";
import { Chip } from "@/components/base/badges/chip";
import { Counter } from "@/components/base/badges/counter";
import { Avatar } from "@/components/base/avatar/avatar";
import { Spinner } from "@/components/base/spinner/spinner";
import { cx } from "@/utils/cx";
import { api, errorText, streamEvents, type ScopeEntry } from "@/lib/api";
import { Link, useLocation } from "@/lib/router";
import { useSession } from "@/lib/session";
import { Notice } from "@/lib/ui";
import { Dossier, Empty, Panel, Radar, stagger } from "@/dossier/Dossier";
import type { Report, SearchSummary } from "@/report";

/* ------------------------------------------------------------------ */
/* Search console, progress and history                                */
/* ------------------------------------------------------------------ */

type StepEvent = { label: string; status: "running" | "ok" | "miss" | "error" };

function Progress({ steps, query }: { steps: StepEvent[]; query: string }) {
  const done = steps.filter((s) => s.status !== "running").length;
  const hits = steps.filter((s) => s.status === "ok").length;
  const pct = steps.length ? Math.max(4, (done / steps.length) * 100) : 4;
  return (
    <Panel className="pl-scan" title={`Collecting · ${query}`} meta={<span className="pl-mono text-[11px] text-text-secondary">{hits} hits · {done}/{steps.length}</span>}>
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-4">
          <Radar size={44} blips={false} />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <span className="text-body-medium text-text-primary">Querying public sources… this usually takes 20–60 s.</span>
            <div className="h-1 overflow-hidden rounded-full bg-background-tertiary-default">
              <div className="pl-bar h-full rounded-full" style={{ width: `${pct}%`, background: "linear-gradient(90deg, var(--color-accent-700), var(--color-accent-400))" }} />
            </div>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-x-6 gap-y-1.5 md:grid-cols-2 xl:grid-cols-3">
          {steps.map((s) => (
            <div key={s.label} className="pl-rise flex items-center justify-between gap-3">
              <span className={cx("pl-mono truncate text-[12px] transition-colors duration-300", s.status === "ok" ? "text-text-primary" : "text-text-tertiary")}>{s.label}</span>
              {s.status === "running" ? (
                <Spinner size="sm" />
              ) : (
                <Chip className="pl-fade" variant="caption" color={s.status === "ok" ? "lime" : s.status === "error" ? "rose" : "neutral"}>{s.status}</Chip>
              )}
            </div>
          ))}
        </div>
      </div>
    </Panel>
  );
}

function History({ items, activeId, onOpen, onDelete }: { items: SearchSummary[]; activeId?: string; onOpen: (id: string) => void; onDelete: (id: string) => void }) {
  return (
    <aside className="pl-panel pl-rise flex h-fit flex-col lg:sticky lg:top-4">
      <header className="pl-panel-head flex items-center justify-between px-4 py-2.5">
        <h2 className="pl-label flex items-center gap-1.5"><RiHistoryLine className="size-3.5" /> Reports</h2>
        <Counter>{items.length}</Counter>
      </header>
      {items.length ? (
        <ul className="flex max-h-[70vh] flex-col overflow-auto p-1.5">
          {items.map((s, i) => (
            <li key={s.id} className="pl-rise group relative" style={stagger(i + 1)}>
              <span
                aria-hidden
                className={cx("absolute inset-y-2 start-0 w-0.5 origin-center rounded-full bg-accent-400 transition-transform duration-300", s.id === activeId ? "scale-y-100" : "scale-y-0")}
              />
              <button
                type="button"
                onClick={() => onOpen(s.id)}
                className={cx(
                  "flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-start outline-none transition-[background-color,transform] duration-200 focus-visible:ring-2 focus-visible:ring-border-focus-ring active:scale-[0.98]",
                  s.id === activeId ? "bg-background-tertiary-default" : "hover:translate-x-0.5 hover:bg-background-secondary-hover",
                )}
              >
                <Avatar size="sm" src={s.avatar} initials={(s.label || s.query).slice(0, 1).toUpperCase()} className="rounded-sm" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-body-medium text-text-primary">{s.label || s.query}</span>
                  <span className="pl-mono truncate text-[10.5px] text-text-tertiary">{s.type} · {s.createdAt.slice(0, 10)} · {s.counts.accounts} acct</span>
                </span>
                {s.counts.critical > 0 && <Chip variant="caption" color="rose">{s.counts.critical}</Chip>}
              </button>
              <button
                type="button"
                aria-label={`Delete saved search ${s.query}`}
                onClick={() => onDelete(s.id)}
                className="absolute end-1 top-1 hidden rounded p-1 text-text-tertiary outline-none hover:text-text-error-primary focus-visible:block focus-visible:ring-2 focus-visible:ring-border-focus-ring group-hover:block"
              >
                <RiDeleteBin6Line className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No reports yet.</Empty>
      )}
    </aside>
  );
}

const KIND_ICON = { email: RiMailLine, github: RiGithubLine, domain: RiGlobalLine };

export function Console() {
  const { user, refresh } = useSession();
  const { query: params } = useLocation();
  const [query, setQuery] = useState(() => params.get("q") ?? "");
  const qParam = params.get("q");
  const [lastParam, setLastParam] = useState(qParam);
  if (qParam !== lastParam) {
    // The command palette navigated here with a new identifier.
    setLastParam(qParam);
    if (qParam) setQuery(qParam);
  }
  const [note, setNote] = useState("");
  const [scope, setScope] = useState<ScopeEntry[] | null>(null);
  const [history, setHistory] = useState<SearchSummary[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const [steps, setSteps] = useState<StepEvent[] | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);
  const streamRef = useRef<AbortController | null>(null);

  const loadHistory = useCallback(async () => {
    const list = await api<SearchSummary[]>("/api/searches");
    setHistory(list);
    return list;
  }, []);

  const open = useCallback(async (id: string) => {
    try {
      setReport(await api<Report>(`/api/searches/${id}`));
      setSteps(null);
      setError(null);
    } catch (e) {
      setError({ message: errorText(e) });
    }
  }, []);

  useEffect(() => {
    api<ScopeEntry[]>("/api/scope").then(setScope).catch(() => setScope([]));
    loadHistory()
      .then((list) => list[0] && open(list[0].id))
      .catch(() => {});
    return () => streamRef.current?.abort();
  }, [loadHistory, open]);

  // "/" focuses the search box, unless the user is already typing somewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      const box = document.querySelector<HTMLInputElement>('input[aria-label="Identifier to search"]');
      if (!box) return;
      e.preventDefault();
      box.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const normalized = query.trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/^github\.com\//, "").replace(/\/$/, "");
  const match = useMemo(() => scope?.find((s) => s.value === normalized), [scope, normalized]);
  const looksLikeName = /\s/.test(query.trim());
  const quotaLeft = user ? user.usage.limit - user.usage.searches : 0;
  const canRun = Boolean(normalized && match && !steps && !looksLikeName && quotaLeft > 0 && user?.emailVerified);

  const run = async () => {
    if (!canRun) return;
    setError(null);
    setSteps([]);
    setRunning(normalized);
    try {
      const { jobId } = await api<{ jobId: string }>("/api/searches", { method: "POST", body: { query: normalized, type: match?.kind === "github" ? "username" : match?.kind, note } });
      refresh();
      const ctrl = new AbortController();
      streamRef.current = ctrl;
      let finished = false;
      streamEvents<{ type: string; id?: string; message?: string } & StepEvent>(
        `/api/jobs/${jobId}/events`,
        (ev) => {
          if (ev.type === "step") {
            setSteps((prev) => {
              const list = [...(prev ?? [])];
              const i = list.findIndex((s) => s.label === ev.label);
              if (i >= 0) list[i] = ev;
              else list.push(ev);
              return list;
            });
          } else if (ev.type === "done") {
            finished = true;
            setSteps(null);
            setRunning(null);
            setNote("");
            loadHistory().then(() => { if (ev.id) open(ev.id); });
          } else if (ev.type === "error") {
            finished = true;
            setSteps(null);
            setRunning(null);
            setError({ message: ev.message || "The search failed." });
            refresh();
          }
        },
        ctrl.signal,
      )
        .catch((e) => {
          if ((e as Error)?.name === "AbortError") return;
          if (!finished) setError({ message: "Lost the live connection. The search keeps running; its report will appear under Reports when it's done." });
        })
        .finally(() => {
          if (finished || ctrl.signal.aborted) return;
          setSteps(null);
          setRunning(null);
          setTimeout(() => loadHistory(), 15000);
        });
    } catch (e) {
      setSteps(null);
      setRunning(null);
      setError({ message: errorText(e), code: (e as { code?: string }).code });
    }
  };

  const del = async (id: string) => {
    const item = history.find((h) => h.id === id);
    if (!window.confirm(`Delete the report for "${item?.query}"? This can't be undone.`)) return;
    try {
      await api(`/api/searches/${id}`, { method: "DELETE" });
      if (report?.id === id) setReport(null);
      loadHistory();
    } catch (e) {
      setError({ message: errorText(e) });
    }
  };

  const download = () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${report.id}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="mx-auto flex max-w-[1600px] flex-col gap-4 px-6 py-5">
      <div className="pl-panel pl-rise flex flex-col gap-3 px-4 py-3">
        <form
          className="grid grid-cols-1 items-end gap-3 lg:grid-cols-[1fr_260px_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            run();
          }}
        >
          <Input aria-label="Identifier to search" placeholder="Pick from your scope below, or type a verified identifier" leadingIcon={RiSearchLine} value={query} onChange={setQuery} isDisabled={Boolean(steps)} inputDir="ltr" />
          <Input aria-label="Case note" placeholder="Note (optional, saved with the report)" value={note} onChange={setNote} maxLength={300} />
          <Button type="submit" variant="primary" leadingIcon={RiSearchLine} disabled={!canRun}>
            {steps ? "Searching…" : "Run search"}
          </Button>
        </form>

        <div className="flex flex-wrap items-center gap-2">
          <span className="pl-label me-1">Your scope</span>
          {scope === null ? (
            <Spinner size="sm" />
          ) : scope.length ? (
            scope.map((s, i) => {
              const Icon = KIND_ICON[s.kind];
              const active = s.value === normalized;
              return (
                <button
                  key={s.basis + s.kind + s.value}
                  type="button"
                  onClick={() => setQuery(s.value)}
                  title={s.basis === "consent" ? `Consent from ${s.subject}, until ${s.expiresAt?.slice(0, 10)}` : "Verified as yours"}
                  className={cx(
                    "pl-fade inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-caption-1-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                    active ? "border-accent-500 bg-accent-950 text-text-primary" : "border-border-button-default text-text-secondary hover:border-accent-500 hover:text-text-primary",
                  )}
                  style={stagger(i)}
                >
                  <Icon className="size-3.5" aria-hidden />
                  <span className="pl-mono" dir="ltr">{s.value}</span>
                  {s.basis === "consent" && <RiShieldUserLine className="size-3.5 text-accent-300" aria-label="by consent" />}
                </button>
              );
            })
          ) : (
            <span className="text-caption-1-medium text-text-tertiary">Nothing yet.</span>
          )}
          <span className="ms-auto flex items-center gap-3 text-caption-1-medium">
            <Link href="/identities" className="text-accent-300 hover:underline">+ Verify an identifier</Link>
            <Link href="/consents" className="text-accent-300 hover:underline">+ Ask for consent</Link>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-caption-1-medium">
          {looksLikeName ? (
            <span className="pl-rise text-text-error-primary">Names can't be searched. Use an exact username, email or domain from your scope.</span>
          ) : normalized && scope && !match ? (
            <span className="pl-rise text-text-error-primary">
              {normalized} isn't in your scope. <Link href="/identities" className="underline">Verify it</Link> if it's yours, or <Link href="/consents" className="underline">ask the person for consent</Link>.
            </span>
          ) : match ? (
            <span className="pl-rise text-text-secondary">{match.basis === "self" ? "Verified as yours." : `Searching with ${match.subject}'s consent.`}</span>
          ) : (
            <span className="text-text-tertiary">
              Press <kbd className="pl-mono rounded border border-border-button-default bg-background-secondary-default px-1.5 py-0.5 text-[10.5px] text-text-secondary">/</kbd> to focus search
            </span>
          )}
          {user && (
            <span className={cx("ms-auto pl-mono text-[11px]", quotaLeft <= 0 ? "text-text-error-primary" : "text-text-tertiary")}>
              {user.usage.searches}/{user.usage.limit} searches this month{quotaLeft <= 0 && " · "}
              {quotaLeft <= 0 && <Link href="/account" className="underline">upgrade</Link>}
            </span>
          )}
        </div>
      </div>

      {user && !user.emailVerified && (
        <Notice tone="warning">Confirm your email to start searching. <Link href="/account" className="underline">Resend the link</Link></Notice>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[280px_1fr]">
        <History items={history} activeId={report?.id} onOpen={open} onDelete={del} />

        <main className="flex min-w-0 flex-col gap-4">
          {error && (
            <Notice tone="error">
              {error.message} {error.code === "quota" && <Link href="/account" className="underline">See plans</Link>}
              {error.code === "out_of_scope" && <Link href="/identities" className="underline">Open identities</Link>}
            </Notice>
          )}
          {steps && <Progress steps={steps} query={running || normalized} />}
          {!steps && report && (
            <>
              <div key={report.id} className="pl-fade flex flex-wrap items-center justify-between gap-2">
                <span className="pl-mono text-[11px] text-text-tertiary">{report.id} · {report.purposeLabel}</span>
                <Button variant="secondary" size="small" leadingIcon={RiDownloadLine} onClick={download}>Export JSON</Button>
              </div>
              <Dossier key={report.id} r={report} />
            </>
          )}
          {!steps && !report && (
            <Panel title="No report loaded" bodyClassName="flex flex-col items-center gap-6 px-6 py-12 text-center">
              <Radar size={180} />
              <div className="flex max-w-md flex-col gap-2">
                <p className="text-title-3-semibold text-text-primary">Awaiting target</p>
                <p className="text-body-regular text-text-secondary">
                  {user?.emailVerified
                    ? "Pick an identifier from your scope and run a search. Add your GitHub username or domain under Identities to widen it."
                    : "Confirm your sign-in email first; it then becomes the first identifier in your scope."}
                </p>
              </div>
            </Panel>
          )}
        </main>
      </div>
    </div>
  );
}
