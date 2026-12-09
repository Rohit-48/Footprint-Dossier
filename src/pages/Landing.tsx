import { useEffect, useState } from "react";
import {
  RiArrowRightLine,
  RiCheckLine,
  RiDownloadLine,
  RiEyeOffLine,
  RiFingerprintLine,
  RiNodeTree,
  RiRadarLine,
  RiShieldCheckLine,
  RiShieldUserLine,
  RiSparkling2Line,
  RiTimeLine,
  RiToolsLine,
} from "@remixicon/react";
import { ButtonLink } from "@/components/base/buttons/button";
import { Chip } from "@/components/base/badges/chip";
import { Accordion, AccordionItem } from "@/components/base/accordion/accordion";
import { cx } from "@/utils/cx";
import { Link, navigate } from "@/lib/router";
import { useSession } from "@/lib/session";
import { RiskGauge, stagger, useTween } from "@/dossier/Dossier";

const SOURCES = ["GitHub", "GitLab", "Codeberg", "npm", "crates.io", "Docker Hub", "Bluesky", "Mastodon", "Keybase", "Hacker News", "dev.to", "Hashnode", "Chess.com", "Lichess", "Codeforces", "Telegram", "Gravatar", "RDAP / WHOIS", "DNS", "Wayback Machine", "Breach index"];

/* A scripted demo of the collector stream. Clearly labelled as a sample; no real person. */
const DEMO: [string, "ok" | "miss"][] = [
  ["GitHub · profile + repos", "ok"],
  ["GitHub · commit emails", "ok"],
  ["GitLab", "miss"],
  ["npm", "ok"],
  ["Bluesky", "ok"],
  ["Keybase", "miss"],
  ["Gravatar", "ok"],
  ["Domain · jdoe.dev", "ok"],
  ["Breach index", "ok"],
];

function LiveScan() {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setN(DEMO.length + 6);
      return;
    }
    const id = setInterval(() => setN((x) => (x >= DEMO.length + 10 ? 0 : x + 1)), 520);
    return () => clearInterval(id);
  }, []);
  const done = n >= DEMO.length;
  const pct = Math.min(100, (n / DEMO.length) * 100);

  return (
    <div className="pl-tilt w-full max-w-[460px]">
      <div className="pl-panel pl-glow-border overflow-hidden rounded-lg">
        <div className="pl-panel-head flex items-center gap-2 px-4 py-2.5">
          <span className="flex gap-1.5" aria-hidden>
            <span className="size-2.5 rounded-full bg-background-tertiary-default" />
            <span className="size-2.5 rounded-full bg-background-tertiary-default" />
            <span className="size-2.5 rounded-full bg-background-tertiary-default" />
          </span>
          <span className="pl-label ms-2">sample scan · jdoe</span>
          <span className="ms-auto flex items-center gap-1.5 text-caption-1-medium text-text-secondary">
            <span className={cx("inline-block size-1.5 rounded-full", done ? "bg-[#72ca9b]" : "pl-pulse bg-accent-400")} />
            {done ? "complete" : "collecting"}
          </span>
        </div>
        <div className="flex flex-col gap-3 p-4" aria-hidden>
          <div className="h-1 overflow-hidden rounded-full bg-background-tertiary-default">
            <div className="pl-bar h-full rounded-full" style={{ width: `${pct}%`, background: "linear-gradient(90deg, var(--color-accent-700), var(--color-accent-400), #a78bfa)" }} />
          </div>
          <ul className="pl-mono flex min-h-[198px] flex-col gap-1 text-[12px]">
            {DEMO.slice(0, Math.min(n, DEMO.length)).map(([label, st]) => (
              <li key={label} className="pl-type flex items-center gap-2">
                <span className="text-text-tertiary">›</span>
                <span className={st === "ok" ? "text-text-primary" : "text-text-tertiary"}>{label}</span>
                <span className={cx("ms-auto", st === "ok" ? "text-[#72ca9b]" : "text-text-tertiary")}>{st === "ok" ? "hit" : "—"}</span>
              </li>
            ))}
            {!done && (
              <li className="flex items-center gap-2 text-text-tertiary">
                <span>›</span>
                <span className="pl-caret">▍</span>
              </li>
            )}
          </ul>
          <div className={cx("grid grid-cols-[auto_1fr] items-center gap-4 border-t border-separator-border pt-3 transition-opacity duration-500", done ? "opacity-100" : "opacity-0")}>
            {done ? <RiskGauge score={64} size={92} /> : <div className="size-[92px]" />}
            <ul className="flex flex-col gap-1.5 text-caption-1-medium">
              <li className="flex items-center gap-2"><Chip variant="caption" color="orange">HIGH</Chip><span className="text-text-secondary">Personal email in public commits</span></li>
              <li className="flex items-center gap-2"><Chip variant="caption" color="yellow">MED</Chip><span className="text-text-secondary">Domain expires in 41 days</span></li>
              <li className="flex items-center gap-2"><Chip variant="caption" color="blue">LOW</Chip><span className="text-text-secondary">3 dead profile links</span></li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}

function Stat({ value, suffix, label, i }: { value: number; suffix?: string; label: string; i: number }) {
  const t = useTween(1400, 300 + i * 120);
  return (
    <div className="pl-rise flex flex-col gap-1" style={stagger(i + 5)}>
      <span className="pl-mono text-[28px] leading-none text-text-primary">
        {Math.round(value * t)}
        {suffix}
      </span>
      <span className="text-caption-1-medium text-text-tertiary">{label}</span>
    </div>
  );
}

function MiniGraph() {
  const nodes = [
    [150, 70],
    [60, 30],
    [245, 28],
    [40, 110],
    [258, 112],
    [150, 132],
  ];
  return (
    <svg viewBox="0 0 300 150" className="h-40 w-full" aria-hidden>
      {nodes.slice(1).map(([x, y], i) => (
        <line key={i} x1={150} y1={70} x2={x} y2={y} pathLength={1} className="pl-edge pl-edge-hot pl-draw" style={stagger(i)} />
      ))}
      <line x1={60} y1={30} x2={40} y2={110} className="pl-edge pl-edge-warn" />
      {nodes.map(([x, y], i) => (
        <g key={i} className="pl-pop" style={stagger(i)}>
          {i === 0 && <circle cx={x} cy={y} r={14} className="pl-ping" fill="none" stroke="var(--color-accent-400)" />}
          <circle cx={x} cy={y} r={i === 0 ? 10 : 6} fill={i === 0 ? "var(--color-accent-500)" : "var(--color-background-tertiary-default)"} stroke="var(--color-accent-400)" />
        </g>
      ))}
    </svg>
  );
}

const FEATURES = [
  { icon: RiNodeTree, title: "Entity link graph", body: "Every account, domain and email tied to you, and how they connect.", span: "md:col-span-2", visual: <MiniGraph /> },
  { icon: RiShieldCheckLine, title: "Breach exposure", body: "Which known breaches list your email, by name and date. Never the leaked data." },
  { icon: RiToolsLine, title: "Remediation plan", body: "Each finding ranked by severity, with exact steps to fix it." },
  { icon: RiTimeLine, title: "Footprint timeline", body: "When each account appeared, from first commit to last activity." },
  { icon: RiDownloadLine, title: "Export anything", body: "Full JSON reports, and one-click export or deletion of your account." },
];

const FAQ = [
  ["Can I look up anyone?", "No. You can search identifiers you prove you own, and other people only after they approve a consent request we email them. Names can't be searched at all."],
  ["What do you collect?", "Only what's already public: profiles on code and community sites, DNS and WHOIS records, web archives, and which known breaches list an email. No phone numbers, home addresses or data-broker records."],
  ["Do you show leaked passwords?", "Never. Breach checks return the breach name, date and the kinds of data exposed, so you know what to change. No records are fetched or stored."],
  ["How long do you keep reports?", "They're deleted automatically after the retention period shown on your account, or immediately when you delete them. Withdrawn consent deletes every report made with it."],
] as const;

export function Landing() {
  const { user, config } = useSession();
  const cta = user ? { href: "/console", label: "Open the console" } : { href: "/signup", label: "Start free" };
  const go = (href: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    navigate(href);
  };

  return (
    <div className="relative isolate flex flex-col overflow-x-clip">
      <div className="pl-aurora" aria-hidden>
        <span />
        <span />
        <span />
      </div>

      {/* Hero */}
      <section className="mx-auto grid w-full max-w-[1200px] grid-cols-1 items-center gap-12 px-6 pt-16 pb-12 lg:grid-cols-[1.1fr_1fr] lg:pt-24">
        <div className="flex flex-col gap-6">
          <span className="pl-rise inline-flex w-fit items-center gap-2 rounded-full border border-accent-700 bg-accent-950/60 py-1 ps-1 pe-3 text-caption-1-medium text-accent-200">
            <span className="rounded-full bg-accent-500 px-2 py-0.5 text-[11px] font-semibold text-white">NEW</span>
            Consent-verified search for teams
          </span>
          <h1 className="pl-rise text-[40px] leading-[1.05] font-semibold tracking-[-0.03em] text-text-primary sm:text-[60px]" style={stagger(1)}>
            See what the internet <span className="pl-gradient-text">knows about you.</span>
          </h1>
          <p className="pl-rise max-w-xl text-[17px] leading-7 text-text-secondary" style={stagger(2)}>
            {config?.appName} maps the accounts, domains, emails and breach exposure tied to identifiers you own, scores your exposure, and hands you a plan to shrink it.
          </p>
          <div className="pl-rise flex flex-wrap gap-3" style={stagger(3)}>
            <ButtonLink href={cta.href} trailingIcon={RiArrowRightLine} className="pl-cta-glow" onClick={go(cta.href)}>
              {cta.label}
            </ButtonLink>
            <ButtonLink variant="secondary" href="#how">How it works</ButtonLink>
          </div>
          <div className="grid max-w-lg grid-cols-3 gap-6 border-t border-separator-border pt-6">
            <Stat i={0} value={21} suffix="+" label="public sources" />
            <Stat i={1} value={60} suffix="s" label="typical report" />
            <Stat i={2} value={0} label="leaked records stored" />
          </div>
        </div>
        <div className="pl-rise flex justify-center lg:justify-end" style={stagger(3)}>
          <LiveScan />
        </div>
      </section>

      {/* Sources marquee */}
      <section className="pl-marquee border-y border-separator-border py-4" aria-label="Sources we check">
        <div>
          {[...SOURCES, ...SOURCES].map((s, i) => (
            <span key={i} className="pl-mono flex items-center gap-3 px-5 text-[12px] tracking-[0.12em] text-text-tertiary uppercase" aria-hidden={i >= SOURCES.length}>
              <RiRadarLine className="size-3.5 text-accent-500" aria-hidden /> {s}
            </span>
          ))}
        </div>
      </section>

      {/* How it works */}
      <section id="how" className="mx-auto flex w-full max-w-[1200px] scroll-mt-24 flex-col gap-8 px-6 py-20">
        <div className="flex max-w-2xl flex-col gap-3">
          <span className="pl-label">How it works</span>
          <h2 className="text-[32px] leading-tight font-semibold tracking-[-0.02em] text-text-primary">Three steps. Ownership first.</h2>
        </div>
        <ol className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {[
            { icon: RiFingerprintLine, title: "Prove it's yours", body: "Confirm your email. Add a GitHub username or domain with a one-time check. Someone else? They approve and verify on their side." },
            { icon: RiRadarLine, title: "Run the scan", body: "We query 20+ public sources in parallel and correlate the results into one dossier, usually in under a minute." },
            { icon: RiToolsLine, title: "Shrink it", body: "Work through findings ranked by severity: scrub commit emails, fix dead links, redact WHOIS, renew domains." },
          ].map((s, i) => (
            <li key={s.title} className="pl-panel pl-rise group relative flex flex-col gap-4 overflow-hidden p-6" style={stagger(i)}>
              <span className="pl-mono absolute -end-2 -top-6 text-[110px] leading-none font-bold text-background-tertiary-default transition-colors duration-500 select-none group-hover:text-accent-950" aria-hidden>
                {i + 1}
              </span>
              <span className="relative grid size-10 place-items-center rounded-md border border-accent-700 bg-accent-950/60">
                <s.icon className="size-5 text-accent-300" aria-hidden />
              </span>
              <h3 className="relative text-title-3-semibold text-text-primary">{s.title}</h3>
              <p className="relative text-body-regular text-text-secondary">{s.body}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* Bento */}
      <section className="mx-auto flex w-full max-w-[1200px] flex-col gap-8 px-6 pb-20">
        <div className="flex max-w-2xl flex-col gap-3">
          <span className="pl-label">Inside a report</span>
          <h2 className="text-[32px] leading-tight font-semibold tracking-[-0.02em] text-text-primary">Intelligence-grade, built for one person.</h2>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {FEATURES.map((f, i) => (
            <div key={f.title} className={cx("pl-panel pl-rise flex flex-col gap-3 p-6", f.span)} style={stagger(i)}>
              <f.icon className="size-5 text-accent-400" aria-hidden />
              <h3 className="text-title-3-semibold text-text-primary">{f.title}</h3>
              <p className="text-body-regular text-text-secondary">{f.body}</p>
              {f.visual && <div className="mt-auto pt-2">{f.visual}</div>}
            </div>
          ))}
          <div className="pl-panel pl-rise flex flex-col gap-4 p-6 md:col-span-3 md:flex-row md:items-center md:justify-between" style={stagger(5)}>
            <span className="flex items-center gap-3">
              <RiSparkling2Line className="size-5 text-accent-400" aria-hidden />
              <span className="text-title-3-semibold text-text-primary">Privacy by design</span>
            </span>
            <ul className="flex flex-col gap-2.5 text-body-regular text-text-secondary md:flex-row md:gap-8">
              {[
                { icon: RiShieldUserLine, text: "Verified ownership or consent" },
                { icon: RiEyeOffLine, text: "No addresses, phones or brokers" },
                { icon: RiShieldCheckLine, text: "Breach names, never contents" },
              ].map((p) => (
                <li key={p.text} className="flex items-center gap-2">
                  <p.icon className="size-4 text-accent-400" aria-hidden /> {p.text}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="mx-auto flex w-full max-w-[1200px] scroll-mt-24 flex-col gap-8 px-6 pb-20">
        <div className="flex max-w-2xl flex-col gap-3">
          <span className="pl-label">Pricing</span>
          <h2 className="text-[32px] leading-tight font-semibold tracking-[-0.02em] text-text-primary">Start free. Upgrade when you audit more.</h2>
        </div>
        <div className="grid grid-cols-1 items-stretch gap-4 md:grid-cols-3">
          {(config?.plans ?? []).map((p, i) => {
            const featured = i === 1;
            return (
              <div key={p.id} className={cx("pl-panel pl-rise flex flex-col gap-5 p-6", featured && "pl-glow-border md:-translate-y-2")} style={stagger(i)}>
                <div className="flex items-center justify-between">
                  <h3 className="text-title-3-semibold text-text-primary">{p.name}</h3>
                  {featured && <Chip variant="caption" color="blue">Most popular</Chip>}
                </div>
                <p className="flex items-baseline gap-1">
                  <span className="text-[34px] leading-none font-semibold tracking-[-0.02em] text-text-primary">{p.price.split("/")[0].trim()}</span>
                  {p.price.includes("/") && <span className="text-body-regular text-text-tertiary">/ {p.price.split("/")[1].trim()}</span>}
                </p>
                <ul className="flex flex-col gap-2.5 text-body-regular text-text-secondary">
                  {[`${p.searches} full reports a month`, `${p.consentsPerDay} consent request${p.consentsPerDay === 1 ? "" : "s"} a day`, "Exposure score and fix plan", `Reports kept ${config?.retentionDays} days`].map((x) => (
                    <li key={x} className="flex gap-2">
                      <RiCheckLine className="mt-0.5 size-4 shrink-0 text-accent-400" aria-hidden /> {x}
                    </li>
                  ))}
                </ul>
                <ButtonLink
                  className={cx("mt-auto", featured && "pl-cta-glow")}
                  variant={featured ? "primary" : "secondary"}
                  href={user ? "/account" : "/signup"}
                  onClick={go(user ? "/account" : "/signup")}
                >
                  {user ? (user.plan === p.id ? "Current plan" : "Choose plan") : p.id === "free" ? "Start free" : `Get ${p.name}`}
                </ButtonLink>
              </div>
            );
          })}
        </div>
        <p className="text-caption-1-medium text-text-tertiary">Prices include applicable taxes where required. Cancel any time; access continues to the end of the billing period.</p>
      </section>

      {/* FAQ */}
      <section className="mx-auto grid w-full max-w-[1200px] grid-cols-1 gap-8 px-6 pb-20 lg:grid-cols-[1fr_1.4fr]">
        <div className="flex flex-col gap-3">
          <span className="pl-label">Questions</span>
          <h2 className="text-[32px] leading-tight font-semibold tracking-[-0.02em] text-text-primary">Built to be used on yourself.</h2>
          <p className="text-body-regular text-text-secondary">
            Something else? <a className="text-accent-300 hover:underline" href={`mailto:${config?.support}`}>Email us</a>.
          </p>
        </div>
        <div className="pl-panel p-2">
          <Accordion variant="divided">
            {FAQ.map(([q, a]) => (
              <AccordionItem key={q} id={q} title={q}>
                <p className="text-body-regular text-text-secondary">{a}</p>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </section>

      {/* Final CTA */}
      <section className="mx-auto w-full max-w-[1200px] px-6 pb-24">
        <div className="pl-panel pl-glow-border relative flex flex-col items-center gap-5 overflow-hidden px-6 py-14 text-center">
          <div
            className="absolute inset-0 -z-10"
            aria-hidden
            style={{
              backgroundImage: "linear-gradient(var(--color-separator-border) 1px, transparent 1px), linear-gradient(90deg, var(--color-separator-border) 1px, transparent 1px)",
              backgroundSize: "28px 28px",
              maskImage: "radial-gradient(ellipse 60% 70% at 50% 100%, #000, transparent)",
            }}
          />
          <div className="absolute inset-x-0 bottom-0 -z-10 h-2/3" aria-hidden style={{ background: "radial-gradient(ellipse 50% 80% at 50% 100%, color-mix(in oklab, var(--color-accent-500) 22%, transparent), transparent)" }} />
          <h2 className="max-w-2xl text-[30px] leading-tight font-semibold tracking-[-0.02em] text-text-primary sm:text-[38px]">
            Find out before <span className="pl-gradient-text">someone else does.</span>
          </h2>
          <p className="max-w-lg text-body-regular text-text-secondary">Your first {config?.plans.find((p) => p.id === "free")?.searches ?? 3} reports every month are free. No card required.</p>
          <ButtonLink href={cta.href} trailingIcon={RiArrowRightLine} className="pl-cta-glow" onClick={go(cta.href)}>
            {cta.label}
          </ButtonLink>
          <Link href="/privacy" className="text-caption-1-medium text-text-tertiary hover:text-text-secondary">How we handle data →</Link>
        </div>
      </section>
    </div>
  );
}
