import { useCallback, useEffect, useState } from "react";
import { RiAddLine, RiDeleteBin6Line, RiGithubLine, RiGlobalLine, RiMailLine, RiRefreshLine, RiShieldCheckLine } from "@remixicon/react";
import { Input } from "@/components/base/input/input";
import { Button } from "@/components/base/buttons/button";
import { Chip } from "@/components/base/badges/chip";
import { PillTab, PillTabList } from "@/components/base/tabs/pill-tab";
import { Spinner } from "@/components/base/spinner/spinner";
import { api, type Identity } from "@/lib/api";
import { Card, CopyBlock, Notice, Page, fmtDate, useBusy } from "@/lib/ui";
import { stagger } from "@/dossier/Dossier";

const KINDS = [
  { id: "github", label: "GitHub", icon: RiGithubLine, placeholder: "your-github-username" },
  { id: "domain", label: "Domain", icon: RiGlobalLine, placeholder: "example.com" },
  { id: "email", label: "Email", icon: RiMailLine, placeholder: "another@address.com" },
] as const;

const ICON = { email: RiMailLine, github: RiGithubLine, domain: RiGlobalLine };

function IdentityRow({ i, onChange, index }: { i: Identity; onChange: () => void; index: number }) {
  const [code, setCode] = useState("");
  const { busy, error, run } = useBusy();
  const [note, setNote] = useState<string | null>(null);
  const Icon = ICON[i.kind];
  const [challenge, ...rest] = (i.instructions || "").split("\n\n").reverse();

  return (
    <li className="pl-row pl-rise flex flex-col gap-3 px-5 py-4" style={stagger(index)}>
      <div className="flex flex-wrap items-center gap-3">
        <Icon className="size-5 text-foreground-icon-secondary" aria-hidden />
        <span className="pl-mono min-w-0 flex-1 truncate text-[13px] text-text-primary" dir="ltr">{i.value}</span>
        {i.primary && <Chip variant="caption" color="neutral">sign-in email</Chip>}
        {i.verified ? (
          <Chip variant="caption" color="lime">verified {fmtDate(i.verifiedAt)}</Chip>
        ) : (
          <Chip variant="caption" color="yellow">unverified</Chip>
        )}
        {!i.primary && (
          <Button
            size="xs"
            variant="ghost"
            iconOnly
            leadingIcon={RiDeleteBin6Line}
            aria-label={`Remove ${i.value}`}
            onClick={() => {
              if (window.confirm(`Remove ${i.value}? You'll need to verify it again to search it.`)) run("del", () => api(`/api/identities/${i.id}`, { method: "DELETE" }).then(onChange));
            }}
          />
        )}
      </div>

      {!i.verified && !i.primary && (
        <div className="flex flex-col gap-3 rounded-md border border-separator-border bg-background-secondary-default p-4">
          {i.kind === "email" ? (
            <>
              <p className="text-body-regular text-text-secondary">{i.instructions}</p>
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  run("check", () => api(`/api/identities/${i.id}/check`, { method: "POST", body: { code } }).then(onChange));
                }}
              >
                <Input aria-label="6-digit code" placeholder="123456" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={setCode} className="w-36" inputDir="ltr" />
                <Button type="submit" size="small" disabled={code.length !== 6 || busy !== null}>Verify</Button>
                <Button
                  size="small"
                  variant="ghost"
                  disabled={busy !== null}
                  onClick={() => run("resend", () => api(`/api/identities/${i.id}/resend`, { method: "POST" }).then(() => setNote("A new code is on its way.")))}
                >
                  Send a new code
                </Button>
              </form>
            </>
          ) : (
            <>
              <p className="whitespace-pre-line text-body-regular text-text-secondary">{rest.reverse().join("\n\n")}</p>
              <CopyBlock text={challenge} />
              <div>
                <Button size="small" leadingIcon={busy === "check" ? undefined : RiRefreshLine} disabled={busy !== null} onClick={() => run("check", () => api(`/api/identities/${i.id}/check`, { method: "POST" }).then(onChange))}>
                  {busy === "check" ? "Checking…" : "Check now"}
                </Button>
              </div>
            </>
          )}
          {note && !error && <p className="text-caption-1-medium text-text-secondary">{note}</p>}
          {error && <p className="text-caption-1-medium text-text-error-primary">{error}</p>}
        </div>
      )}
    </li>
  );
}

export function Identities() {
  const [items, setItems] = useState<Identity[] | null>(null);
  const [kind, setKind] = useState<(typeof KINDS)[number]["id"]>("github");
  const [value, setValue] = useState("");
  const { busy, error, run } = useBusy();

  const load = useCallback(() => api<Identity[]>("/api/identities").then(setItems), []);
  useEffect(() => {
    load().catch(() => setItems([]));
  }, [load]);

  const current = KINDS.find((k) => k.id === kind)!;

  return (
    <Page
      eyebrow="Scope"
      title="Your identities"
      intro="You can search anything you prove you own. Verification is one step per identifier and the proof can be removed afterwards."
    >
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_360px]">
        <Card title="Identifiers" meta={items && <Chip variant="caption" color="neutral">{items.filter((i) => i.verified).length} verified</Chip>} className="p-0">
          {!items ? (
            <div className="flex justify-center py-8"><Spinner size="sm" /></div>
          ) : (
            <ul className="-m-5 divide-y divide-separator-border">
              {items.map((i, n) => (
                <IdentityRow key={i.id} i={i} index={n} onChange={load} />
              ))}
            </ul>
          )}
        </Card>

        <div className="flex flex-col gap-6">
          <Card title="Add an identifier" i={2}>
            <PillTabList>
              {KINDS.map((k) => (
                <PillTab key={k.id} variant={kind === k.id ? "blue" : "gray"} isSelected={kind === k.id} onSelect={() => setKind(k.id)}>{k.label}</PillTab>
              ))}
            </PillTabList>
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                run("add", async () => {
                  await api("/api/identities", { method: "POST", body: { kind, value } });
                  setValue("");
                  await load();
                });
              }}
            >
              <Input aria-label={current.label} placeholder={current.placeholder} leadingIcon={current.icon} value={value} onChange={setValue} inputDir="ltr" />
              {error && <p className="text-caption-1-medium text-text-error-primary">{error}</p>}
              <Button type="submit" leadingIcon={RiAddLine} disabled={!value.trim() || busy !== null}>Add and get instructions</Button>
            </form>
          </Card>
          <Card title="How verification works" i={3}>
            <ul className="flex flex-col gap-3 text-body-regular text-text-secondary">
              <li className="flex gap-2"><RiMailLine className="mt-0.5 size-4 shrink-0 text-accent-400" /> Email: a 6-digit code sent to that inbox.</li>
              <li className="flex gap-2"><RiGithubLine className="mt-0.5 size-4 shrink-0 text-accent-400" /> GitHub: a short text in your profile bio. A verified GitHub username also covers that username on other sites; results there are labelled by how well they match.</li>
              <li className="flex gap-2"><RiGlobalLine className="mt-0.5 size-4 shrink-0 text-accent-400" /> Domain: a DNS TXT record.</li>
              <li className="flex gap-2"><RiShieldCheckLine className="mt-0.5 size-4 shrink-0 text-accent-400" /> For someone else, ask for consent instead. They verify on their side.</li>
            </ul>
          </Card>
          <Notice>Removing an identifier stops new searches of it. Past reports stay until you delete them or they reach the retention limit.</Notice>
        </div>
      </div>
    </Page>
  );
}
