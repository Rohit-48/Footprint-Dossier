import { useState } from "react";
import { RiBankCardLine, RiDeleteBin6Line, RiDownloadLine, RiLockLine, RiLogoutBoxRLine } from "@remixicon/react";
import { Input } from "@/components/base/input/input";
import { Button } from "@/components/base/buttons/button";
import { Chip } from "@/components/base/badges/chip";
import { Meter } from "@/components/base/meter/meter";
import { api } from "@/lib/api";
import { navigate, useLocation } from "@/lib/router";
import { useSession } from "@/lib/session";
import { Card, Notice, Page, fmtDate, useBusy } from "@/lib/ui";
import { Field } from "@/dossier/Dossier";

export function Account() {
  const { user, config, refresh, setUser } = useSession();
  const { query } = useLocation();
  const billing = useBusy();
  const pw = useBusy();
  const del = useBusy();
  const verify = useBusy();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [pwDone, setPwDone] = useState(false);
  const [delPassword, setDelPassword] = useState("");
  const [resent, setResent] = useState(false);

  if (!user || !config) return null;
  const { usage } = user;
  const pct = Math.min(100, Math.round((usage.searches / Math.max(1, usage.limit)) * 100));

  const go = (path: string, body?: unknown) =>
    billing.run(path, async () => {
      const { url } = await api<{ url: string }>(path, { method: "POST", body });
      window.location.assign(url);
    });

  return (
    <Page
      eyebrow="Account"
      title={user.name || user.email}
      actions={
        <Button
          variant="secondary"
          leadingIcon={RiLogoutBoxRLine}
          onClick={async () => {
            await api("/api/auth/logout", { method: "POST" }).catch(() => {});
            setUser(null);
            navigate("/");
          }}
        >
          Sign out
        </Button>
      }
    >
      {query.get("billing") === "success" && <Notice tone="success">Thanks! Your plan updates as soon as the payment provider confirms it, usually within seconds.</Notice>}
      {query.get("billing") === "cancelled" && <Notice>Checkout cancelled. Nothing was charged.</Notice>}
      {!user.emailVerified && (
        <Notice tone="warning">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>Confirm {user.email} to start searching. Check your inbox and spam folder.</span>
            <Button size="small" variant="secondary" disabled={verify.busy !== null || resent} onClick={() => verify.run("r", () => api("/api/auth/resend-verification", { method: "POST" }).then(() => setResent(true)))}>
              {resent ? "Sent" : "Resend link"}
            </Button>
          </div>
          {verify.error && <p className="mt-2 text-text-error-primary">{verify.error}</p>}
        </Notice>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card title="Plan and usage" meta={<Chip variant="caption" color={user.plan === "free" ? "neutral" : "lime"}>{user.planName}</Chip>}>
          <Meter label={`Searches in ${new Date(usage.month + "-01").toLocaleDateString(undefined, { month: "long", year: "numeric" })}`} value={pct} valueLabel={`${usage.searches} of ${usage.limit}`} tone={pct >= 100 ? "error" : pct >= 80 ? "warning" : "accent"} />
          {billing.error && <Notice tone="error">{billing.error}</Notice>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {config.plans.map((p) => {
              const currentPlan = p.id === user.plan;
              return (
                <div key={p.id} className={currentPlan ? "flex flex-col gap-2 rounded-md border border-accent-500 bg-accent-950/40 p-3" : "flex flex-col gap-2 rounded-md border border-border-button-default p-3"}>
                  <span className="text-body-medium text-text-primary">{p.name}</span>
                  <span className="pl-mono text-[12px] text-text-secondary">{p.price}</span>
                  <span className="text-caption-1-medium text-text-tertiary">{p.searches} searches / month · {p.consentsPerDay} consent request{p.consentsPerDay === 1 ? "" : "s"} / day</span>
                  {!currentPlan && p.purchasable && user.plan === "free" && (
                    <Button size="small" disabled={billing.busy !== null} onClick={() => go("/api/billing/checkout", { plan: p.id })}>Upgrade</Button>
                  )}
                </div>
              );
            })}
          </div>
          {user.hasBillingAccount ? (
            <div>
              <Button variant="secondary" leadingIcon={RiBankCardLine} disabled={billing.busy !== null} onClick={() => go("/api/billing/portal")}>Manage billing, invoices and cancellation</Button>
            </div>
          ) : (
            !config.billing && <p className="text-caption-1-medium text-text-tertiary">Paid plans aren't available on this server yet.</p>
          )}
        </Card>

        <Card title="Profile" i={2}>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Email" value={user.email} mono />
            <Field label="Status" value={user.emailVerified ? "Confirmed" : "Not confirmed"} />
            <Field label="Member since" value={fmtDate(user.createdAt)} />
            <Field label="Report retention" value={`${config.retentionDays} days`} />
          </div>
        </Card>

        <Card title="Change password" i={3}>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              pw.run("pw", async () => {
                await api("/api/me/password", { method: "POST", body: { current, next } });
                setCurrent("");
                setNext("");
                setPwDone(true);
              });
            }}
          >
            {pwDone && <Notice tone="success">Password changed. Other devices were signed out.</Notice>}
            {pw.error && <Notice tone="error">{pw.error}</Notice>}
            <Input label="Current password" type="password" autoComplete="current-password" leadingIcon={RiLockLine} value={current} onChange={setCurrent} isRequired />
            <Input label="New password" type="password" autoComplete="new-password" leadingIcon={RiLockLine} value={next} onChange={setNext} isRequired minLength={10} />
            <div>
              <Button type="submit" variant="secondary" disabled={pw.busy !== null}>Change password</Button>
            </div>
          </form>
        </Card>

        <Card title="Your data" i={4}>
          <p className="text-body-regular text-text-secondary">Download everything we hold about your account: identities, consent requests, reports and activity log.</p>
          <div>
            <Button variant="secondary" leadingIcon={RiDownloadLine} onClick={() => window.location.assign("/api/me/export")}>Export my data (JSON)</Button>
          </div>
          <div className="mt-2 flex flex-col gap-3 border-t border-separator-border pt-4">
            <p className="text-body-medium text-text-primary">Delete account</p>
            <p className="text-body-regular text-text-secondary">Permanently deletes your account, identities, consent requests and every report. This can't be undone.{user.plan !== "free" && " Cancel your subscription first."}</p>
            {del.error && <Notice tone="error">{del.error}</Notice>}
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!window.confirm("Delete your account and all reports permanently?")) return;
                del.run("del", async () => {
                  await api("/api/me/delete", { method: "POST", body: { password: delPassword } });
                  await refresh();
                  navigate("/");
                });
              }}
            >
              <Input aria-label="Password to confirm" placeholder="Password to confirm" type="password" autoComplete="current-password" value={delPassword} onChange={setDelPassword} className="min-w-56 flex-1" />
              <Button type="submit" variant="danger" leadingIcon={RiDeleteBin6Line} disabled={!delPassword || del.busy !== null}>Delete account</Button>
            </form>
          </div>
        </Card>
      </div>
    </Page>
  );
}
