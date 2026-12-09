// Terms, Privacy Notice and Acceptable Use Policy.
// These are starting drafts written for this product's actual behaviour. Have a lawyer
// in your jurisdiction review them before launch; they are not legal advice.
import type { ReactNode } from "react";
import { useSession } from "@/lib/session";
import { Card, Page } from "@/lib/ui";

const UPDATED = "9 December 2026";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-title-3-semibold text-text-primary">{title}</h2>
      <div className="flex flex-col gap-2 text-body-regular text-text-secondary [&_li]:ms-5 [&_li]:list-disc">{children}</div>
    </section>
  );
}

export function Terms() {
  const { config } = useSession();
  const c = config;
  return (
    <Page narrow eyebrow={`Last updated ${UPDATED}`} title="Terms of Service">
      <Card>
        <Section title="1. Who we are">
          <p>{c?.appName} (the “Service”) is provided by {c?.company} (“we”). By creating an account you agree to these Terms, the Acceptable Use Policy and the Privacy Notice.</p>
        </Section>
        <Section title="2. What the Service does">
          <p>The Service compiles information that is already publicly available about identifiers (email addresses, usernames, domains) into a report with remediation advice. It does not access private accounts, bypass logins, or return leaked passwords or breach contents.</p>
        </Section>
        <Section title="3. Who you may search">
          <ul>
            <li>Identifiers you have verified you control, through the checks the Service provides.</li>
            <li>Another person's identifiers only with that person's consent, collected and verified through the Service's consent flow.</li>
          </ul>
          <p>You must not use the Service to locate, monitor, harass, intimidate, discriminate against or make decisions about anyone (including employment, housing, credit or insurance decisions).</p>
        </Section>
        <Section title="4. Your account">
          <p>You must be at least 18. Keep your password secure; you are responsible for activity on your account. Tell us at {c?.support} if you suspect misuse.</p>
        </Section>
        <Section title="5. Plans and payment">
          <p>Paid plans renew monthly until cancelled. Payments are processed by our payment provider. You can cancel any time from Account; access continues until the end of the paid period. Unused searches don't carry over. Fees are non-refundable except where the law requires otherwise.</p>
        </Section>
        <Section title="6. Accuracy">
          <p>Reports are automated and based on third-party public sources that may be incomplete, out of date or wrong. Matches are labelled by confidence; treat them as leads to check, not facts. The Service is provided “as is”.</p>
        </Section>
        <Section title="7. Suspension">
          <p>We may suspend or close accounts that breach these Terms or the Acceptable Use Policy, and may report unlawful use to the authorities.</p>
        </Section>
        <Section title="8. Liability">
          <p>To the extent the law allows, our total liability for any claim is limited to the fees you paid in the 12 months before the claim, and we are not liable for indirect or consequential loss.</p>
        </Section>
        <Section title="9. Changes and law">
          <p>We'll give notice of material changes by email. These Terms are governed by the laws of {c?.jurisdiction}.</p>
        </Section>
      </Card>
    </Page>
  );
}

export function Privacy() {
  const { config: c } = useSession();
  return (
    <Page narrow eyebrow={`Last updated ${UPDATED}`} title="Privacy Notice">
      <Card>
        <Section title="Controller and contact">
          <p>{c?.company} is responsible for personal data processed by {c?.appName}. Contact: {c?.support}.</p>
        </Section>
        <Section title="Account holders">
          <ul>
            <li>What: email, name (optional), how you sign in (password, Google or GitHub), verified identifiers, plan and billing references, usage counts, and an activity log (searches, consent actions and account changes, with IP address).</li>
            <li>Why: to provide the Service under our contract with you, prevent abuse, and meet legal obligations.</li>
            <li>Payments: handled by Polar (polar.sh), which acts as merchant of record and handles tax; we don't receive or store card numbers.</li>
          </ul>
        </Section>
        <Section title="People who are searched">
          <ul>
            <li>Reports contain only information that was already public, about identifiers the account holder verified as their own or that you consented to.</li>
            <li>If you receive a consent request, we process your email address and your response to record and honour your decision. If you ask us to block future requests, we keep a one-way hash of your email address so we can recognise it without storing it.</li>
            <li>You can withdraw consent at any time from the link in the email. Withdrawing deletes reports made with your consent.</li>
          </ul>
        </Section>
        <Section title="Service providers">
          <ul>
            <li>Neon: sign-in (Neon Auth) and database hosting. Passwords are stored by Neon Auth as one-way hashes.</li>
            <li>Polar: payments and subscriptions.</li>
            <li>Resend: sending email (confirmations, consent requests, codes).</li>
            <li>If you choose Google or GitHub sign-in, that provider tells us your email address and name.</li>
          </ul>
        </Section>
        <Section title="Sources we query">
          <p>Public APIs and pages of code-hosting and developer sites (e.g. GitHub, GitLab, npm), public DNS, RDAP/WHOIS, the Internet Archive, Gravatar, and a breach index (breach names, dates and data types only). The searched identifier is sent to these services to perform the lookup.</p>
        </Section>
        <Section title="Retention">
          <ul>
            <li>Reports: deleted automatically after {c?.retentionDays} days, or earlier when you delete them.</li>
            <li>Activity log: kept 12 months for security, then deleted.</li>
            <li>Account data: until you delete your account. Deletion is immediate; log entries are detached from your identity.</li>
          </ul>
        </Section>
        <Section title="Your rights">
          <p>You can access and export your data (Account → Export), correct it, delete your account, and withdraw consent. Depending on where you live (e.g. GDPR, UK GDPR, CCPA/CPRA, India's DPDP Act) you may have further rights, including to complain to your data-protection authority. Write to {c?.support}; we answer within 30 days.</p>
        </Section>
        <Section title="Cookies">
          <p>Neon Auth keeps your sign-in session in a secure cookie, which is strictly necessary to keep you signed in. No advertising or analytics cookies or trackers.</p>
        </Section>
        <Section title="Security">
          <p>Passwords are hashed by Neon Auth and never reach our servers' storage. Sign-in tokens last 15 minutes and are checked on every request. Browsers never connect to the database; only our server does. All traffic is encrypted in transit, and access to production data is restricted.</p>
        </Section>
      </Card>
    </Page>
  );
}

export function AcceptableUse() {
  const { config: c } = useSession();
  return (
    <Page narrow eyebrow={`Last updated ${UPDATED}`} title="Acceptable Use Policy">
      <Card>
        <Section title="You may">
          <ul>
            <li>Audit your own online footprint.</li>
            <li>Audit someone else who has given consent through the Service, for the reason you stated to them.</li>
          </ul>
        </Section>
        <Section title="You must not">
          <ul>
            <li>Search, or try to search, anyone without their verified consent, including by creating accounts in other people's names or tricking them into approving.</li>
            <li>Use reports to stalk, harass, dox, threaten, discriminate against or physically locate anyone.</li>
            <li>Use reports for employment, tenancy, credit, insurance or similar eligibility decisions.</li>
            <li>Resell, publish or bulk-export reports about other people.</li>
            <li>Automate the Service, probe its security, or exceed rate limits.</li>
          </ul>
        </Section>
        <Section title="Enforcement">
          <p>We review activity logs for misuse. Breaches lead to suspension, deletion of reports and, where appropriate, reports to the authorities. Report abuse to {c?.support}.</p>
        </Section>
      </Card>
    </Page>
  );
}
