import { useEffect, useMemo, useState } from "react";
import {
  RiAlarmWarningLine,
  RiAtLine,
  RiExternalLinkLine,
  RiFileList3Line,
  RiFingerprintLine,
  RiGlobalLine,
  RiNodeTree,
  RiShieldCheckLine,
  RiTimeLine,
  RiToolsLine,
  RiUserSearchLine,
} from "@remixicon/react";
import { Tabs, TabList, Tab, TabPanel } from "@/components/base/tabs/tabs";
import { StatCards, type Stat } from "@/components/application/dashboard/stat-cards";
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from "@/components/base/table/table";
import { Chip, type ChipColor } from "@/components/base/badges/chip";
import { Counter } from "@/components/base/badges/counter";
import { StatusDot } from "@/components/base/badges/status-dot";
import { Meter } from "@/components/base/meter/meter";
import { Avatar } from "@/components/base/avatar/avatar";
import { Accordion, AccordionItem } from "@/components/base/accordion/accordion";
import { PillTab, PillTabList } from "@/components/base/tabs/pill-tab";
import { cx } from "@/utils/cx";
import type { Confidence, Report, Severity } from "@/report";

const SEV_CHIP: Record<Severity, ChipColor> = { critical: "rose", high: "orange", medium: "yellow", low: "blue", info: "neutral" };
const CONF_CHIP: Record<Confidence, ChipColor> = { confirmed: "lime", probable: "cyan", unverified: "yellow", "not-you": "neutral" };
const today = new Date().toISOString().slice(0, 10);

/** Stagger index for the CSS entrance animations. */
export const stagger = (i: number) => ({ "--i": i }) as React.CSSProperties;

export const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Eased 0→1 over `ms`, once per mount. Instant when reduced motion is on. */
export function useTween(ms = 1000, delay = 150) {
  const [t, setT] = useState(() => (reducedMotion() ? 1 : 0));
  useEffect(() => {
    if (reducedMotion()) return;
    let raf = 0;
    const start = performance.now() + delay;
    const tick = (now: number) => {
      const p = Math.min(1, Math.max(0, (now - start) / ms));
      setT(1 - Math.pow(1 - p, 3));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [ms, delay]);
  return t;
}

/** Small rotating radar used in the header and empty state. */
export function Radar({ size = 160, blips = true }: { size?: number; blips?: boolean }) {
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} aria-hidden>
      <div className="pl-radar-ring absolute inset-0" />
      <div className="pl-radar-ring absolute inset-[18%]" />
      <div className="pl-radar-ring absolute inset-[36%]" />
      <div className="absolute inset-y-0 start-1/2 w-px bg-separator-border" />
      <div className="absolute inset-x-0 top-1/2 h-px bg-separator-border" />
      <div className="pl-sweep absolute inset-0" />
      {blips &&
        [
          [28, 30, 0],
          [68, 22, 0.9],
          [74, 66, 1.7],
          [36, 72, 2.4],
        ].map(([x, y, d]) => (
          <span key={`${x}-${y}`} className="pl-blip absolute size-1.5 rounded-full bg-accent-300" style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${d}s` }} />
        ))}
      <span className="absolute start-1/2 top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent-400" />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Layout primitives                                                   */
/* ------------------------------------------------------------------ */

export function Panel({ title, meta, children, className, bodyClassName, i = 0 }: { title: string; meta?: React.ReactNode; children: React.ReactNode; className?: string; bodyClassName?: string; i?: number }) {
  return (
    <section className={cx("pl-panel pl-rise flex min-w-0 flex-col", className)} style={stagger(i)}>
      <header className="pl-panel-head flex items-center justify-between gap-3 px-4 py-2.5">
        <h2 className="pl-label">{title}</h2>
        {meta && <div className="flex items-center gap-2">{meta}</div>}
      </header>
      <div className={cx("p-4", bodyClassName)}>{children}</div>
    </section>
  );
}

export function Field({ label, value, mono }: { label: string; value?: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="pl-label">{label}</span>
      <span className={cx("truncate text-body-regular text-text-primary", mono && "pl-mono text-[12.5px]")}>{value || <span className="text-text-tertiary">—</span>}</span>
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-4 py-6 text-center text-body-regular text-text-tertiary">{children}</p>;
}

/* ------------------------------------------------------------------ */
/* Entity graph: radial layout of whatever the report contains         */
/* ------------------------------------------------------------------ */

function EntityGraph({ graph }: { graph: Report["graph"] }) {
  const [hover, setHover] = useState<string | null>(null);
  const W = 820;
  const H = 440;
  const placed = useMemo(() => {
    const others = graph.nodes.filter((n) => !n.core);
    const pos: Record<string, { x: number; y: number }> = {};
    const core = graph.nodes.find((n) => n.core);
    if (core) pos[core.id] = { x: W / 2, y: H / 2 };
    const inner = others.filter((_, i) => others.length <= 10 || i % 2 === 0);
    const outer = others.filter((n) => !inner.includes(n));
    const ring = (list: typeof others, rx: number, ry: number, offset: number) =>
      list.forEach((n, i) => {
        const a = offset + (i / list.length) * Math.PI * 2 - Math.PI / 2;
        pos[n.id] = { x: W / 2 + Math.cos(a) * rx, y: H / 2 + Math.sin(a) * ry };
      });
    ring(inner, outer.length ? 230 : 320, outer.length ? 120 : 165, 0);
    ring(outer, 340, 185, Math.PI / Math.max(outer.length, 1));
    return pos;
  }, [graph]);

  const linked = useMemo(() => {
    if (!hover) return null;
    const s = new Set([hover]);
    graph.edges.forEach(([a, b]) => {
      if (a === hover) s.add(b);
      if (b === hover) s.add(a);
    });
    return s;
  }, [hover, graph]);

  if (graph.nodes.length <= 1) return <Empty>No linked entities found.</Empty>;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Link graph of accounts, domains and emails">
      {graph.edges.map(([a, b, kind], i) => {
        const A = placed[a];
        const B = placed[b];
        if (!A || !B) return null;
        const dim = linked && !(linked.has(a) && linked.has(b));
        return (
          <g key={i} style={{ opacity: dim ? 0.1 : kind === "hot" ? 0.75 : 1, transition: "opacity .2s" }}>
            <line
              x1={A.x}
              y1={A.y}
              x2={B.x}
              y2={B.y}
              pathLength={kind === "warn" ? undefined : 1}
              className={cx("pl-edge", kind === "hot" && "pl-edge-hot", kind === "warn" ? "pl-edge-warn pl-fade" : "pl-draw")}
              style={stagger(i)}
            />
          </g>
        );
      })}
      {graph.nodes.map((n, i) => {
        const p = placed[n.id];
        if (!p) return null;
        const w = n.core ? 160 : 124;
        const dim = linked && !linked.has(n.id);
        const label = n.label.length > 19 ? n.label.slice(0, 18) + "…" : n.label;
        return (
          <g key={n.id} className="pl-node cursor-default" transform={`translate(${p.x - w / 2}, ${p.y - 17})`} onMouseEnter={() => setHover(n.id)} onMouseLeave={() => setHover(null)} style={{ opacity: dim ? 0.22 : 1, transition: "opacity .2s" }}>
            <title>{`${n.kind}: ${n.label}`}</title>
            <g className="pl-pop" style={stagger(n.core ? 0 : i + 1)}>
              {n.core && <rect width={w} height={34} rx={3} className="pl-ping" style={{ fill: "none", stroke: "var(--color-accent-400)" }} />}
              <rect width={w} height={34} rx={3} style={n.core ? { stroke: "var(--color-accent-500)", fill: "var(--color-accent-950)" } : n.warn ? { stroke: "#e76a6e" } : undefined} />
              <rect width={3} height={34} rx={1} style={{ fill: n.core ? "var(--color-accent-400)" : n.warn ? "#e76a6e" : "var(--color-chart-1)", stroke: "none" }} />
              <text x={10} y={14} className="pl-node-sub">{n.kind.slice(0, 22)}</text>
              <text x={10} y={27}>{label}</text>
            </g>
          </g>
        );
      })}
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Dossier tabs                                                        */
/* ------------------------------------------------------------------ */

function OverviewStats({ confirmed, possible, urgent, emails, domains, breachCount, pasteCount, checked }: { confirmed: number; possible: number; urgent: number; emails: number; domains: number; breachCount: number; pasteCount: number; checked: number }) {
  const t = useTween(900);
  const n = (v: number) => String(Math.round(v * t));
  const stats: Stat[] = [
    { icon: RiUserSearchLine, label: "Confirmed accounts", value: n(confirmed), delta: `+${possible} possible`, deltaColor: "neutral" },
    { icon: RiAlarmWarningLine, label: "Critical / high findings", value: n(urgent), delta: urgent ? "act now" : "clear", deltaColor: urgent ? "rose" : "lime" },
    { icon: RiAtLine, label: "Emails found", value: n(emails), delta: `${domains} domain${domains === 1 ? "" : "s"}`, deltaColor: "neutral" },
    { icon: RiShieldCheckLine, label: "Breaches · pastes", value: `${n(breachCount)} · ${n(pasteCount)}`, delta: checked ? `${checked} checked` : "not checked", deltaColor: breachCount || pasteCount ? "rose" : "lime" },
  ];
  return (
    <div className="pl-rise">
      <StatCards variant="plain" stats={stats} columns={4} />
    </div>
  );
}

function Posture({ linkability, locationScore, locations, contact, leak }: { linkability: number; locationScore: number; locations: number; contact: number; leak: number }) {
  // Meters ease between values on their own; start them at 0 so they fill on mount.
  const [on, setOn] = useState(reducedMotion);
  useEffect(() => {
    const id = window.setTimeout(() => setOn(true), 350);
    return () => window.clearTimeout(id);
  }, []);
  const v = (x: number) => (on ? x : 0);
  return (
    <div className="flex flex-col gap-4">
      <Meter label="Identity linkability" value={v(linkability)} tone={linkability > 60 ? "error" : "warning"} description="Distinct confirmed handles tied together" />
      <Meter label="Location signals" value={v(locationScore)} tone={locationScore > 50 ? "warning" : "accent"} description={`${locations} public location clue${locations === 1 ? "" : "s"}`} />
      <Meter label="Contact surface" value={v(contact)} tone={contact > 60 ? "warning" : "accent"} description="Emails and direct-contact handles" />
      <Meter label="Credential leak exposure" value={v(leak)} tone={leak ? "error" : "success"} description={leak ? "Appears in breaches or pastes" : "No known breaches or pastes"} />
    </div>
  );
}

function Overview({ r }: { r: Report }) {
  const confirmed = r.accounts.filter((a) => a.confidence === "confirmed").length;
  const possible = r.accounts.filter((a) => a.confidence === "probable" || a.confidence === "unverified").length;
  const urgent = r.findings.filter((f) => f.severity === "critical" || f.severity === "high").length;
  const breachCount = r.emails.reduce((s, e) => s + (e.breaches?.count || 0), 0);
  const pasteCount = r.emails.reduce((s, e) => s + (e.breaches?.pastes || 0), 0);
  const checked = r.emails.filter((e) => e.breaches).length;

  const langs = r.repos?.languages.slice(0, 7) ?? [];
  const maxLang = Math.max(1, ...langs.map((l) => l.count));
  const years = Object.entries(r.repos?.byYear ?? {}).sort().slice(-4);
  const maxYear = Math.max(1, ...years.map(([, v]) => v));

  const linkability = Math.min(100, new Set(r.accounts.filter((a) => a.confidence === "confirmed").map((a) => a.handle.toLowerCase())).size * 16);
  const locationScore = Math.min(100, r.locations.length * 25);
  const contact = Math.min(100, r.emails.length * 25 + r.accounts.filter((a) => /Discord|Cal\.com|Telegram/.test(a.platform)).length * 15);
  const leak = Math.min(100, breachCount * 20 + pasteCount * 20);

  return (
    <div className="flex flex-col gap-4">
      <OverviewStats confirmed={confirmed} possible={possible} urgent={urgent} emails={r.emails.length} domains={r.domains.length} breachCount={breachCount} pasteCount={pasteCount} checked={checked} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_380px]">
        <Panel i={1} title="Entity link analysis" meta={<><span className="pl-label">hover a node</span><Counter color="primary">{r.graph.nodes.length} nodes</Counter></>} bodyClassName="p-2">
          <EntityGraph graph={r.graph} />
          <div className="flex flex-wrap items-center gap-4 px-3 pb-2 text-caption-1-medium text-text-secondary">
            <span className="flex items-center gap-2"><span className="inline-block h-px w-6" style={{ background: "var(--color-accent-500)" }} /> direct attribution</span>
            <span className="flex items-center gap-2"><span className="inline-block h-px w-6" style={{ background: "var(--color-border-button-default)" }} /> cross-link</span>
            <span className="flex items-center gap-2"><span className="inline-block w-6 border-t border-dashed" style={{ borderColor: "#e76a6e" }} /> exposure / dangling</span>
          </div>
        </Panel>

        <Panel i={2} title="Priority intelligence" meta={<Chip variant="caption" color={urgent ? "rose" : "lime"}>{urgent} urgent</Chip>} bodyClassName="p-0">
          {r.findings.length ? (
            <ul className="divide-y divide-separator-border">
              {r.findings.slice(0, 7).map((f, i) => (
                <li key={f.id} className={cx("pl-sev pl-row pl-rise flex flex-col gap-1 px-4 py-3", `pl-sev-${f.severity}`)} style={stagger(i + 3)}>
                  <div className="flex items-center gap-2">
                    <span className="pl-mono text-[11px] text-text-tertiary">{f.id}</span>
                    <Chip variant="caption" color={SEV_CHIP[f.severity]}>{f.severity.toUpperCase()}</Chip>
                  </div>
                  <p className="text-body-medium text-text-primary">{f.title}</p>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No findings.</Empty>
          )}
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Panel i={3} title={r.repos ? `Code footprint · ${r.repos.total} public repos` : "Code footprint"}>
          {langs.length ? (
            <div className="flex flex-col gap-2.5">
              {langs.map((l, i) => (
                <div key={l.name} className="group grid grid-cols-[110px_1fr_28px] items-center gap-3">
                  <span className="pl-mono truncate text-[12px] text-text-secondary transition-colors group-hover:text-text-primary">{l.name}</span>
                  <div className="h-1.5 rounded-sm bg-background-tertiary-default">
                    <div className="pl-grow-x h-full rounded-sm transition-[filter] group-hover:brightness-125" style={{ ...stagger(i), width: `${(l.count / maxLang) * 100}%`, background: "linear-gradient(90deg, var(--color-accent-700), var(--color-accent-400))" }} />
                  </div>
                  <span className="pl-mono text-end text-[12px] text-text-primary">{l.count}</span>
                </div>
              ))}
            </div>
          ) : (
            <Empty>No GitHub code footprint.</Empty>
          )}
        </Panel>

        <Panel i={4} title="Activity tempo · repos by last push">
          {years.length ? (
            <div className="flex h-40 items-end gap-6 px-4">
              {years.map(([y, v], i) => {
                const last = i === years.length - 1;
                return (
                  <div key={y} className="group flex flex-1 flex-col items-center gap-2">
                    <span className="pl-mono pl-fade text-[12px] text-text-primary" style={stagger(i + 6)}>{v}</span>
                    <div
                      className="pl-grow-y w-full rounded-sm transition-[filter] group-hover:brightness-125"
                      style={{ ...stagger(i), height: `${(v / maxYear) * 100}px`, background: last ? "linear-gradient(180deg, var(--color-accent-400), var(--color-accent-700))" : "var(--color-background-tertiary-default)", boxShadow: last ? "0 0 18px -4px var(--color-accent-500)" : undefined }}
                    />
                    <span className="pl-label">{y}</span>
                  </div>
                );
              })}
            </div>
          ) : (
            <Empty>No activity data.</Empty>
          )}
        </Panel>

        <Panel i={5} title="Exposure posture">
          <Posture linkability={linkability} locationScore={locationScore} locations={r.locations.length} contact={contact} leak={leak} />
        </Panel>
      </div>
    </div>
  );
}

function Footprint({ r }: { r: Report }) {
  const [filter, setFilter] = useState<"all" | Confidence>("all");
  const rows = r.accounts.filter((a) => filter === "all" || a.confidence === filter);
  const count = (c: Confidence) => r.accounts.filter((a) => a.confidence === c).length;

  return (
    <div className="flex flex-col gap-4">
      <Panel
        title="Account registry"
        meta={
          <PillTabList>
            <PillTab variant="gray" isSelected={filter === "all"} onSelect={() => setFilter("all")}>All {r.accounts.length}</PillTab>
            {(["confirmed", "probable", "unverified", "not-you"] as Confidence[]).map((c) => (
              <PillTab key={c} variant="gray" isSelected={filter === c} onSelect={() => setFilter(c)}>{c} {count(c)}</PillTab>
            ))}
          </PillTabList>
        }
        bodyClassName="p-0"
      >
        {rows.length ? (
          <Table size="sm" aria-label="Accounts">
            <TableHeader>
              <TableColumn isRowHeader>Platform</TableColumn>
              <TableColumn>Handle</TableColumn>
              <TableColumn>Attribution</TableColumn>
              <TableColumn>Name shown</TableColumn>
              <TableColumn>Created</TableColumn>
              <TableColumn>Evidence</TableColumn>
            </TableHeader>
            <TableBody>
              {rows.map((a) => (
                <TableRow key={a.platform + a.handle}>
                  <TableCell><span className="text-body-medium text-text-primary">{a.platform}</span></TableCell>
                  <TableCell>
                    {a.url ? (
                      <a href={a.url} target="_blank" rel="noreferrer noopener" className="pl-mono inline-flex items-center gap-1 text-[12px] text-accent-300 hover:underline">
                        {a.handle} <RiExternalLinkLine className="size-3" />
                      </a>
                    ) : (
                      <span className="pl-mono text-[12px]">{a.handle}</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <span className="inline-flex items-center gap-1.5">
                      <Chip variant="caption" color={CONF_CHIP[a.confidence]}>{a.confidence}</Chip>
                      {a.dangling && <Chip variant="caption" color="rose">dead link</Chip>}
                    </span>
                  </TableCell>
                  <TableCell><span className="text-caption-1-medium text-text-secondary">{a.name || "—"}</span></TableCell>
                  <TableCell><span className="pl-mono text-[12px] text-text-secondary">{a.created ?? "—"}</span></TableCell>
                  <TableCell><span className="text-caption-1-medium text-text-secondary">{a.evidence}</span></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <Empty>No accounts in this group.</Empty>
        )}
      </Panel>

      <Panel i={1} title="Infrastructure · domains" bodyClassName="p-0">
        {r.domains.length ? (
          <Table size="sm" aria-label="Domains">
            <TableHeader>
              <TableColumn isRowHeader>Domain</TableColumn>
              <TableColumn>Status</TableColumn>
              <TableColumn>A / MX</TableColumn>
              <TableColumn>Registrar</TableColumn>
              <TableColumn>Expires</TableColumn>
              <TableColumn>WHOIS exposure</TableColumn>
              <TableColumn>Site title</TableColumn>
            </TableHeader>
            <TableBody>
              {r.domains.map((d) => {
                const exp = d.expires ? Math.round((new Date(d.expires).getTime() - Date.now()) / 86400000) : null;
                return (
                  <TableRow key={d.name}>
                    <TableCell><span className="pl-mono text-[12px] text-text-primary">{d.name}</span></TableCell>
                    <TableCell>
                      <span className="inline-flex items-center gap-1.5 text-caption-1-medium text-text-secondary">
                        <StatusDot color={d.status === "live" ? "green" : "yellow"} halo={false} /> {d.status}{d.httpStatus ? ` · ${d.httpStatus}` : ""}
                      </span>
                    </TableCell>
                    <TableCell><span className="pl-mono text-[11px] text-text-secondary">{[d.a?.[0], d.mx?.[0]?.split(" ").pop()].filter(Boolean).join(" · ") || "—"}</span></TableCell>
                    <TableCell><span className="text-caption-1-medium text-text-secondary">{d.registrar || "—"}</span></TableCell>
                    <TableCell>{d.expires ? <Chip variant="caption" color={exp !== null && exp <= 30 ? "rose" : exp !== null && exp <= 90 ? "yellow" : "neutral"}>{d.expires}</Chip> : <span className="text-text-tertiary">—</span>}</TableCell>
                    <TableCell><span className="text-caption-1-medium text-text-secondary">{d.registrant || "Redacted / none"}</span></TableCell>
                    <TableCell><span className="text-caption-1-medium text-text-secondary">{d.title || "—"}</span></TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : (
          <Empty>No domains found.</Empty>
        )}
      </Panel>
    </div>
  );
}

function Exposure({ r }: { r: Report }) {
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_360px]">
      <div className="flex flex-col gap-4">
        <Panel title="Emails" bodyClassName="p-0">
          {r.emails.length ? (
            <Table size="sm" aria-label="Emails">
              <TableHeader>
                <TableColumn isRowHeader>Address</TableColumn>
                <TableColumn>Exposed by</TableColumn>
                <TableColumn>Domain</TableColumn>
                <TableColumn>Breaches</TableColumn>
              </TableHeader>
              <TableBody>
                {r.emails.map((e) => (
                  <TableRow key={e.address}>
                    <TableCell><span className="pl-mono text-[12px] text-text-primary">{e.address}</span></TableCell>
                    <TableCell><span className="text-caption-1-medium text-text-secondary">{e.sources.join(", ")}{e.commitCount ? ` · ${e.commitCount} commits` : ""}</span></TableCell>
                    <TableCell>{e.domainLive === false ? <Chip variant="caption" color="rose">dead domain</Chip> : e.domainLive ? <Chip variant="caption" color="lime">live</Chip> : <Chip variant="caption" color="neutral">freemail</Chip>}</TableCell>
                    <TableCell>
                      {e.breaches ? (
                        e.breaches.count || e.breaches.pastes ? (
                          <span className="text-caption-1-medium text-text-error-primary">{e.breaches.breaches.map((b) => b.name).join(", ") || `${e.breaches.pastes} pastes`}</span>
                        ) : (
                          <Chip variant="caption" color="lime">0 hits</Chip>
                        )
                      ) : (
                        <span className="text-text-tertiary">not checked</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <Empty>No emails found.</Empty>
          )}
        </Panel>

        <Panel i={1} title="Location signals" bodyClassName="p-0">
          {r.locations.length ? (
            <ul className="divide-y divide-separator-border">
              {r.locations.map((l, i) => (
                <li key={l.value + l.where} className="pl-row pl-rise flex items-center justify-between gap-4 px-4 py-2.5" style={stagger(i + 2)}>
                  <span className="text-body-medium text-text-primary">{l.value}</span>
                  <span className="pl-label">{l.where}</span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No public location clues.</Empty>
          )}
        </Panel>
      </div>

      <div className="flex flex-col gap-4">
        <Panel i={2} title="Profile text exposed">
          <div className="flex flex-col gap-3">
            <Field label="Display name" value={r.subject.name} />
            <Field label="Bio" value={r.subject.bio} />
            <Field label="Organization" value={r.subject.company} />
            <Field label="First seen" value={r.subject.firstSeen} mono />
            <Field label="Last active" value={r.subject.lastActive} mono />
          </div>
        </Panel>
        <Panel i={3} title="Collector results">
          <div className="flex flex-wrap gap-1.5">
            {r.sources.map((s, i) => (
              <Chip key={s.name} className="pl-fade" style={stagger(i + 6)} variant="caption" color={s.status === "ok" ? "lime" : s.status === "error" ? "rose" : "neutral"} title={`${s.ms} ms${s.note ? " · " + s.note : ""}`}>
                {s.name}
              </Chip>
            ))}
          </div>
        </Panel>
      </div>
    </div>
  );
}

function Timeline({ r }: { r: Report }) {
  if (!r.timeline.length) return <Panel title="Chronology"><Empty>No dated events.</Empty></Panel>;
  return (
    <Panel title="Chronology · first-seen and key events" bodyClassName="px-6 py-5">
      <ol className="relative flex flex-col gap-5 border-s border-separator-border ps-6">
        {r.timeline.map((t, i) => {
          const future = t.date > today;
          return (
            <li key={t.date + t.label} className="pl-rise relative" style={stagger(i + 2)}>
              <span className={cx("absolute -start-[29px] top-1.5 size-2.5 rounded-full border", future && "pl-pulse")} style={{ background: future ? "#e76a6e" : "var(--color-background-full)", borderColor: future ? "#e76a6e" : "var(--color-accent-500)" }} />
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <span className="pl-mono w-24 text-[12px] text-text-tertiary">{t.date}</span>
                <span className={cx("text-body-medium", future ? "text-text-error-primary" : "text-text-primary")}>{t.label}</span>
                <span className="pl-label">{t.source}</span>
              </div>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

function Management({ r }: { r: Report }) {
  return (
    <Panel title="Footprint management · action plan" meta={<Counter color="primary">{r.findings.length}</Counter>} bodyClassName="p-2">
      {r.findings.length ? (
        <Accordion variant="divided" defaultExpandedKeys={r.findings.filter((f) => f.severity === "critical").map((f) => f.id)} allowsMultipleExpanded>
          {r.findings.map((f) => (
            <AccordionItem
              key={f.id}
              id={f.id}
              title={
                <span className="flex flex-wrap items-center gap-2">
                  <span className="pl-mono text-[11px] text-text-tertiary">{f.id}</span>
                  <Chip variant="caption" color={SEV_CHIP[f.severity]}>{f.severity.toUpperCase()}</Chip>
                  <span>{f.title}</span>
                </span>
              }
            >
              <div className="flex flex-col gap-3">
                <p className="text-body-regular text-text-secondary">{f.detail}</p>
                <div className="flex flex-col gap-1.5">
                  <span className="pl-label">Action</span>
                  <ul className="flex flex-col gap-1.5">
                    {f.fix.map((x) => (
                      <li key={x} className="flex gap-2 text-body-regular text-text-primary">
                        <span className="pl-mono text-accent-400">›</span>
                        <span className={x.startsWith("git ") ? "pl-mono text-[12.5px]" : undefined}>{x}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </AccordionItem>
          ))}
        </Accordion>
      ) : (
        <Empty>Nothing to fix.</Empty>
      )}
    </Panel>
  );
}

function Sources({ r }: { r: Report }) {
  const ok = r.sources.filter((s) => s.status === "ok").length;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel title={`Collectors · ${ok} hit / ${r.sources.length} run`} bodyClassName="p-0">
        <ul className="max-h-[420px] divide-y divide-separator-border overflow-auto">
          {r.sources.map((s, i) => (
            <li key={s.name} className="pl-row pl-fade flex items-center justify-between gap-3 px-4 py-2" style={stagger(i)}>
              <span className="flex items-center gap-2 text-body-regular text-text-primary">
                <StatusDot color={s.status === "ok" ? "green" : s.status === "error" ? "yellow" : "indigo"} halo={false} /> {s.name}
              </span>
              <span className="pl-mono text-[11px] text-text-tertiary">{s.status} · {s.ms}ms</span>
            </li>
          ))}
        </ul>
      </Panel>
      <div className="flex flex-col gap-4">
        <Panel i={1} title="Gaps · not collected">
          <ul className="flex flex-col gap-2">
            {r.notChecked.map((s) => (
              <li key={s} className="flex items-center gap-2 text-body-regular text-text-secondary"><StatusDot color="yellow" halo={false} /> {s}</li>
            ))}
          </ul>
        </Panel>
        <Panel i={2} title="Record">
          <div className="grid grid-cols-2 gap-4">
            <Field label="Query" value={r.query} mono />
            <Field label="Type" value={r.type} />
            <Field label="Purpose" value={r.purposeLabel || r.purpose} />
            <Field label="Run" value={`${r.createdAt.replace("T", " ").slice(0, 19)} · ${(r.durationMs / 1000).toFixed(1)}s`} mono />
            <Field label="Report ID" value={r.id} mono />
            <Field label="Note" value={r.note} />
          </div>
        </Panel>
      </div>
    </div>
  );
}

/** Exposure score 0–100 from findings and breach hits. */
export function riskScore(r: Report) {
  const w = { critical: 30, high: 18, medium: 8, low: 3, info: 0 } as const;
  const f = r.findings.reduce((s, x) => s + w[x.severity], 0);
  // Diminishing returns: the first breaches matter most; caps at 35.
  const hits = r.emails.reduce((s, e) => s + (e.breaches?.count || 0) + (e.breaches?.pastes || 0), 0);
  const b = Math.min(35, Math.round(9 * Math.log2(1 + hits)));
  const spread = Math.min(20, r.accounts.filter((a) => a.confidence === "confirmed").length * 2);
  return Math.min(100, Math.round(f + b + spread));
}

/** Animated ring gauge. */
export function RiskGauge({ score, size = 112, label = "Exposure" }: { score: number; size?: number; label?: string }) {
  const [shown, setShown] = useState(() => (reducedMotion() ? score : 0));
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(score));
    return () => cancelAnimationFrame(id);
  }, [score]);
  const t = useTween(1200, 100);
  const R = 44;
  const C = 2 * Math.PI * R;
  const arc = 0.75; // 270° sweep
  const tone = score >= 70 ? "#e76a6e" : score >= 40 ? "#ec9a3c" : "#72ca9b";
  const word = score >= 70 ? "High" : score >= 40 ? "Moderate" : "Low";
  return (
    <div className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }} role="img" aria-label={`${label} score ${score} of 100, ${word}`}>
      <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-[225deg]" aria-hidden>
        <defs>
          <linearGradient id="pl-gauge" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="var(--color-accent-400)" />
            <stop offset="100%" stopColor={tone} />
          </linearGradient>
        </defs>
        <circle cx="50" cy="50" r={R} fill="none" stroke="var(--color-background-tertiary-default)" strokeWidth="6" strokeLinecap="round" strokeDasharray={`${C * arc} ${C}`} />
        <circle
          className="pl-gauge-arc"
          cx="50"
          cy="50"
          r={R}
          fill="none"
          stroke="url(#pl-gauge)"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={`${C * arc} ${C}`}
          strokeDashoffset={C * arc * (1 - shown / 100)}
          style={{ filter: `drop-shadow(0 0 6px ${tone})` }}
        />
      </svg>
      <div className="flex flex-col items-center">
        <span className="pl-mono text-[26px] leading-none text-text-primary">{Math.round(score * t)}</span>
        <span className="pl-label mt-1" style={{ color: tone }}>{word}</span>
      </div>
    </div>
  );
}

export function Dossier({ r }: { r: Report }) {
  const urgent = r.findings.filter((f) => f.severity === "critical").length;
  const high = r.findings.filter((f) => f.severity === "high").length;
  const level = urgent ? `ELEVATED · ${urgent} CRITICAL` : high ? `GUARDED · ${high} HIGH` : "LOW";
  return (
    <div className="flex flex-col gap-4">
      <div className="pl-panel pl-hero pl-rise grid grid-cols-1 items-center gap-6 p-5 md:grid-cols-[auto_1fr_auto]">
        <div className="flex items-center gap-4">
          <div className="relative">
            <Avatar size="lg" src={r.subject.avatar} initials={r.subject.label.slice(0, 1).toUpperCase()} alt="" className="size-16 rounded-md" />
            <span className="pointer-events-none absolute -inset-1 rounded-lg border border-accent-500/40" aria-hidden />
            <span className={cx("absolute -end-1 -bottom-1 size-3 rounded-full border-2 border-background-primary-default", urgent && "pl-pulse")} style={{ background: urgent ? "#e76a6e" : high ? "#ec9a3c" : "#72ca9b" }} aria-hidden />
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <span className="pl-label">{r.type} · {r.query}</span>
            <span className="text-title-2-medium text-text-primary">{r.subject.label}</span>
            {r.subject.primaryHandle && <span className="pl-mono text-[12px] text-accent-300">@{r.subject.primaryHandle}</span>}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
          {(
            [
              ["Bio", r.subject.bio],
              ["Organization", r.subject.company],
              ["Location", r.subject.location],
              ["First seen", r.subject.firstSeen, true],
              ["Last active", r.subject.lastActive, true],
              ["Threat level", <Chip key="lvl" variant="caption" color={urgent ? "rose" : high ? "orange" : "lime"}>{level}</Chip>],
            ] as [string, React.ReactNode, boolean?][]
          ).map(([label, value, mono], i) => (
            <div key={label} className="pl-fade min-w-0" style={stagger(i + 3)}>
              <Field label={label} value={value} mono={mono} />
            </div>
          ))}
        </div>
        <div className="flex items-center gap-3 md:border-s md:border-separator-border md:ps-6">
          <RiskGauge score={riskScore(r)} />
        </div>
      </div>

      <Tabs defaultSelectedKey="overview">
        <TabList aria-label="Dossier sections">
          <Tab id="overview" icon={RiNodeTree}>Overview</Tab>
          <Tab id="footprint" icon={RiGlobalLine} count={r.accounts.length}>Footprint</Tab>
          <Tab id="exposure" icon={RiFingerprintLine} count={r.emails.length + r.locations.length}>Exposure</Tab>
          <Tab id="timeline" icon={RiTimeLine}>Timeline</Tab>
          <Tab id="management" icon={RiToolsLine} count={r.findings.length}>Management</Tab>
          <Tab id="sources" icon={RiFileList3Line}>Sources</Tab>
        </TabList>
        <TabPanel id="overview" className="pl-fade pt-4 outline-none"><Overview r={r} /></TabPanel>
        <TabPanel id="footprint" className="pl-fade pt-4 outline-none"><Footprint r={r} /></TabPanel>
        <TabPanel id="exposure" className="pl-fade pt-4 outline-none"><Exposure r={r} /></TabPanel>
        <TabPanel id="timeline" className="pl-fade pt-4 outline-none"><Timeline r={r} /></TabPanel>
        <TabPanel id="management" className="pl-fade pt-4 outline-none"><Management r={r} /></TabPanel>
        <TabPanel id="sources" className="pl-fade pt-4 outline-none"><Sources r={r} /></TabPanel>
      </Tabs>
    </div>
  );
}

