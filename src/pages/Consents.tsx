import { useCallback, useEffect, useState } from "react";
import { RiMailLine, RiSendPlaneLine, RiUserLine } from "@remixicon/react";
import { Input } from "@/components/base/input/input";
import { Textarea } from "@/components/base/textarea/textarea";
import { Button } from "@/components/base/buttons/button";
import { Chip, type ChipColor } from "@/components/base/badges/chip";
import { Spinner } from "@/components/base/spinner/spinner";
import { api, type Consent } from "@/lib/api";
import { useSession } from "@/lib/session";
import { Card, Notice, Page, fmtDate, useBusy } from "@/lib/ui";
import { stagger } from "@/dossier/Dossier";

const STATUS: Record<Consent["status"], ChipColor> = { pending: "yellow", granted: "lime", declined: "rose", revoked: "rose", expired: "neutral", cancelled: "neutral" };

export function Consents() {
  const { user, config } = useSession();
  const [items, setItems] = useState<Consent[] | null>(null);
  const [subjectEmail, setSubjectEmail] = useState("");
  const [subjectName, setSubjectName] = useState("");
  const [reason, setReason] = useState("");
  const [github, setGithub] = useState("");
  const [domain, setDomain] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const { busy, error, run } = useBusy();

  const load = useCallback(() => api<Consent[]>("/api/consents").then(setItems), []);
  useEffect(() => {
    load().catch(() => setItems([]));
  }, [load]);

  const perDay = config?.plans.find((p) => p.id === user?.plan)?.consentsPerDay ?? 1;

  return (
    <Page
      eyebrow="Scope"
      title="Consent requests"
      intro="To search someone else, they must agree. We email them your name and reason; they approve, decline or block, and they can withdraw at any time, which deletes reports made with it."
    >
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[400px_1fr]">
        <Card title="Ask for consent" meta={<span className="pl-label">{perDay} / day on your plan</span>}>
          {sent && <Notice tone="success">Request sent to {sent}. You'll get an email when they respond.</Notice>}
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              run("send", async () => {
                const identifiers = [
                  ...github.split(/[,\s]+/).filter(Boolean).map((value) => ({ kind: "github", value })),
                  ...domain.split(/[,\s]+/).filter(Boolean).map((value) => ({ kind: "domain", value })),
                ];
                await api("/api/consents", { method: "POST", body: { subjectEmail, subjectName, reason, identifiers } });
                setSent(subjectEmail);
                setSubjectEmail("");
                setSubjectName("");
                setReason("");
                setGithub("");
                setDomain("");
                await load();
              });
            }}
          >
            {error && <Notice tone="error">{error}</Notice>}
            <Input label="Their email" type="email" leadingIcon={RiMailLine} value={subjectEmail} onChange={setSubjectEmail} isRequired hint="The request goes here. Approving it verifies this address." />
            <Input label="Their name" leadingIcon={RiUserLine} value={subjectName} onChange={setSubjectName} />
            <Textarea label="Why you're asking" value={reason} onChange={setReason} isRequired minLength={20} maxLength={600} rows={4} hint="They'll see this word for word. At least 20 characters." />
            <Input label="Their GitHub username (optional)" placeholder="username" value={github} onChange={setGithub} inputDir="ltr" hint="They'll prove they own it before you can search it." />
            <Input label="Their domain (optional)" placeholder="example.com" value={domain} onChange={setDomain} inputDir="ltr" />
            <Button type="submit" leadingIcon={RiSendPlaneLine} disabled={busy !== null || !subjectEmail || reason.trim().length < 20}>
              {busy ? "Sending…" : "Send request"}
            </Button>
          </form>
        </Card>

        <Card title="Requests you've sent" i={2}>
          {!items ? (
            <div className="flex justify-center py-8"><Spinner size="sm" /></div>
          ) : !items.length ? (
            <p className="py-6 text-center text-body-regular text-text-tertiary">No requests yet.</p>
          ) : (
            <ul className="-mx-5 -my-5 divide-y divide-separator-border">
              {items.map((c, n) => (
                <li key={c.id} className="pl-row pl-rise flex flex-col gap-2 px-5 py-4" style={stagger(n)}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-body-medium text-text-primary">{c.subjectName || c.subjectEmail}</span>
                    {c.subjectName && <span className="pl-mono text-[12px] text-text-tertiary" dir="ltr">{c.subjectEmail}</span>}
                    <Chip variant="caption" color={STATUS[c.status]}>{c.status}</Chip>
                    <span className="ms-auto pl-mono text-[11px] text-text-tertiary">
                      {c.status === "granted" ? `until ${fmtDate(c.expiresAt)}` : `sent ${fmtDate(c.createdAt)}`}
                    </span>
                  </div>
                  <p className="text-body-regular text-text-secondary">“{c.reason}”</p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {c.scope.map((s) => (
                      <Chip key={s.kind + s.value} variant="caption" color={s.verified ? "lime" : "neutral"} title={s.verified ? "Verified by them" : "Waiting for them to verify"}>
                        {s.kind}: {s.value}
                      </Chip>
                    ))}
                    {(c.status === "pending" || c.status === "granted") && (
                      <Button
                        size="xs"
                        variant="ghost"
                        className="ms-auto"
                        onClick={() => {
                          if (window.confirm("Withdraw this request? Reports made under it will be deleted.")) run("cancel", () => api(`/api/consents/${c.id}/cancel`, { method: "POST" }).then(load));
                        }}
                      >
                        Withdraw
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </Page>
  );
}
