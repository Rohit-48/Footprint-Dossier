// Public page the subject lands on from the emailed link. No account needed.
import { useCallback, useEffect, useState } from "react";
import { RiCheckLine, RiCloseLine, RiRefreshLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Checkbox } from "@/components/base/checkbox/checkbox";
import { Chip } from "@/components/base/badges/chip";
import { Spinner } from "@/components/base/spinner/spinner";
import { api, type Consent } from "@/lib/api";
import { useSession } from "@/lib/session";
import { Card, CopyBlock, Notice, Page, fmtDate, useBusy } from "@/lib/ui";

export function ConsentRespond({ token }: { token: string }) {
  const { config } = useSession();
  const [c, setC] = useState<Consent | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [block, setBlock] = useState(false);
  const { busy, error, run } = useBusy();

  const load = useCallback(
    () =>
      api<Consent>(`/api/consent/${token}`)
        .then(setC)
        .catch((e) => setLoadError(e.message)),
    [token],
  );
  useEffect(() => {
    load();
  }, [load]);

  const act = (action: "grant" | "decline" | "revoke") => run(action, () => api<Consent>(`/api/consent/${token}/${action}`, { method: "POST", body: { block } }).then(setC));

  if (loadError) return <Page narrow title="Consent request"><Notice tone="error">{loadError}</Notice></Page>;
  if (!c) return <div className="flex justify-center py-24"><Spinner /></div>;

  const who = c.requester?.name ? `${c.requester.name} (${c.requester.email})` : c.requester?.email;

  return (
    <Page narrow eyebrow="Consent request" title={c.status === "pending" ? "Someone wants to review your public footprint" : `This request is ${c.status}`}>
      <Card>
        <dl className="grid grid-cols-[120px_1fr] gap-x-4 gap-y-3 text-body-regular">
          <dt className="pl-label pt-0.5">Requested by</dt>
          <dd className="text-text-primary">{who}</dd>
          <dt className="pl-label pt-0.5">Their reason</dt>
          <dd className="text-text-primary">“{c.reason}”</dd>
          <dt className="pl-label pt-0.5">Covers</dt>
          <dd className="flex flex-wrap gap-1.5">
            {c.scope.map((s) => (
              <Chip key={s.kind + s.value} variant="caption" color={s.verified ? "lime" : "neutral"}>{s.kind}: {s.value}</Chip>
            ))}
          </dd>
          <dt className="pl-label pt-0.5">Status</dt>
          <dd className="text-text-primary">
            {c.status}
            {c.status === "granted" && ` · expires ${fmtDate(c.expiresAt)}`}
          </dd>
        </dl>
      </Card>

      {error && <Notice tone="error">{error}</Notice>}

      {c.status === "pending" && (
        <Card title="What approving means" i={2}>
          <ul className="flex list-disc flex-col gap-2 ps-5 text-body-regular text-text-secondary">
            <li>They can run reports on the identifiers above for 30 days, using public sources only: public profiles, code-hosting metadata, DNS/WHOIS, web archives, and which known breaches list the email. No passwords or leaked contents, no phone numbers or home addresses.</li>
            <li>GitHub usernames or domains are only searchable after you prove they're yours, on this page after approving.</li>
            <li>You can withdraw at any time with this same link. Withdrawing deletes every report made with your consent.</li>
          </ul>
          <Checkbox isSelected={block} onChange={setBlock}>
            <span className="text-body-regular text-text-secondary">If I decline, block all future requests to this address</span>
          </Checkbox>
          <div className="flex flex-wrap gap-2">
            <Button leadingIcon={RiCheckLine} disabled={busy !== null} onClick={() => act("grant")}>Approve for 30 days</Button>
            <Button variant="secondary" leadingIcon={RiCloseLine} disabled={busy !== null} onClick={() => act("decline")}>Decline</Button>
          </div>
        </Card>
      )}

      {c.status === "granted" && (
        <>
          {c.scope
            .filter((s) => s.kind !== "email" && !s.verified)
            .map((s, n) => {
              const parts = (s.instructions || "").split("\n\n");
              return (
                <Card key={s.kind + s.value} title={`Prove you own ${s.value}`} i={n + 2}>
                  <p className="text-body-regular text-text-secondary">{parts.slice(0, -1).join("\n\n")}</p>
                  <CopyBlock text={parts.at(-1) || ""} />
                  <div>
                    <Button
                      size="small"
                      leadingIcon={RiRefreshLine}
                      disabled={busy !== null}
                      onClick={() => run("check", () => api<Consent>(`/api/consent/${token}/check`, { method: "POST", body: { kind: s.kind, value: s.value } }).then(setC))}
                    >
                      {busy === "check" ? "Checking…" : "Check now"}
                    </Button>
                  </div>
                </Card>
              );
            })}
          <Card title="Withdraw consent" i={5}>
            <p className="text-body-regular text-text-secondary">
              Stops any further searches and deletes {c.searches ? `the ${c.searches} report${c.searches === 1 ? "" : "s"}` : "every report"} made with your consent.
            </p>
            <Checkbox isSelected={block} onChange={setBlock}>
              <span className="text-body-regular text-text-secondary">Also block future requests to this address</span>
            </Checkbox>
            <div>
              <Button variant="danger" disabled={busy !== null} onClick={() => window.confirm("Withdraw consent and delete the reports?") && act("revoke")}>Withdraw consent</Button>
            </div>
          </Card>
        </>
      )}

      {(c.status === "declined" || c.status === "revoked") && <Notice tone="success">Done. {c.requester?.email} has been told. Nothing more will be searched under this request.</Notice>}

      <p className="text-caption-1-medium text-text-tertiary">
        {config?.appName} is operated by {config?.company}. Questions or a data request: {config?.support}
      </p>
    </Page>
  );
}
