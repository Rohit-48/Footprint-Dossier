# Footprint Dossier

A hosted digital-footprint audit. Users see what's public about identifiers they **prove they own**, or about people who **consent through the app**, and get a prioritised plan to reduce it.

- **Frontend:** React 19, BoardUI components, Tailwind v4 (`src/`)
- **Sign-in:** Neon Auth (managed Better Auth): email and password with emailed codes, Google, GitHub (`src/lib/neonAuth.ts`)
- **Database:** Neon Postgres (`db/migrations/`, applied with `npm run migrate`)
- **Backend:** Node 22 (`server/`): searches, consent emails, quotas, billing. Checks the Neon Auth token on every request.
- **Email:** Neon Auth sends sign-up and password-reset codes; the server sends consent requests and identity codes through Resend. In development, server emails are written to `data/outbox/`.
- **Billing:** Polar (merchant of record, handles tax) over its REST API

```
Browser ── Neon Auth (sign-in, 15-minute JWTs) ──┐ users live in neon_auth.*
   │                                              ▼
   └─ /api/* + Bearer JWT ──> Node server ──> Neon Postgres (owner connection)
                                    ├─> public sources (GitHub, DNS, …)
                                    ├─> Resend (consent emails)
                                    └─> Polar (checkout, portal) <── webhooks
```

## Neon setup (once per environment)

1. **Create a project** at [neon.com](https://neon.com) in an AWS region near your users (Neon Auth is AWS-only).
2. **Turn on Neon Auth.** In the project, open *Auth* and enable it. Copy the **Auth URL** (`https://ep-….neonauth.…/neondb/auth`) → `NEON_AUTH_URL`.
3. **Connection strings.** *Connect*: copy the pooled string (host has `-pooler`) → `DATABASE_URL`, and the direct one → `DATABASE_URL_UNPOOLED`.
4. **Create the tables:** `npm run migrate`. It applies `db/migrations/*.sql` once each and records them in `schema_migrations`.
5. **Email sign-in.** *Auth → Configuration*: enable *Sign-up with email*, turn on *Verify at sign-up* and choose **code** verification. The app confirms emails and resets passwords with 6-digit codes.
6. **Email sending.** Neon's shared sender is for development and is rate-limited. Before launch, set a custom SMTP provider in Neon Auth's settings with Resend: host `smtp.resend.com`, port `465`, user `resend`, password = your Resend API key, sender on your verified domain.
7. **Domains.** *Auth → Configuration → Domains*: add your production origin, e.g. `https://footprint.example.com` (no trailing slash). Localhost is allowed by default for development; switch *Allow localhost* off in production.
8. **Google and GitHub** (optional). Google works in development with Neon's shared credentials. For production, and for GitHub always, create an OAuth app with each provider using the redirect URI `<NEON_AUTH_URL>/callback/google` (or `/callback/github`) and paste the client ID and secret into Neon Auth's provider settings.

`DATABASE_URL` is the database owner's password: keep it on the server only, never in frontend code or `VITE_*` variables. `NEON_AUTH_URL` is public.

Row-level security is on for every table with no policies, so if you ever enable Neon's Data API, browsers see nothing until you add policies on purpose.

## Run locally

```bash
npm install
cp .env.example .env   # fill in the Neon values; remove NODE_ENV and set APP_URL=http://127.0.0.1:5173
npm run migrate
npm run dev            # API on :4790 (restarts when server/ changes) + Vite on :5173
```

Open http://127.0.0.1:5173 and create an account. Neon Auth emails the confirmation code. Use a Neon branch for development so test accounts stay out of production.

```bash
npm test               # API tests on PGlite (real Postgres in-process) with the same migrations
npm run check          # lint + tests + production build
```

## Polar setup (when you start charging)

1. In [Polar](https://polar.sh) (use [sandbox.polar.sh](https://sandbox.polar.sh) and `POLAR_SANDBOX=1` while testing), create two monthly subscription products, Pro and Team. Put their IDs in `POLAR_PRODUCT_PRO` and `POLAR_PRODUCT_TEAM`.
2. Create an organization access token with checkout and customer-session permissions → `POLAR_ACCESS_TOKEN`.
3. Add a webhook endpoint `https://<your domain>/api/billing/webhook` with the event **`customer.state_changed`**, and copy its secret → `POLAR_WEBHOOK_SECRET`.

Our user ID is sent to Polar as the external customer ID. Each `customer.state_changed` sets the user's plan from their active subscriptions. Deliveries are processed once each, and an older state that arrives late is ignored. Upgrades, downgrades and cancellations happen in Polar's customer portal (Account → Manage billing).

## Deploy

1. Fill in `.env` (see `.env.example`). In production the server refuses to start without an `https://` `APP_URL`, `DATABASE_URL`, `NEON_AUTH_URL`, `RESEND_API_KEY`, `MAIL_FROM` and `SUPPORT_EMAIL`.
2. `npm run migrate` against production, then `docker compose up -d --build`. The app serves the API and the built SPA on port 4790. It keeps no local state; Neon keeps the database history (set the restore window you need on your plan).
3. Put a TLS-terminating reverse proxy in front (Caddy: `footprint.example.com { reverse_proxy 127.0.0.1:4790 }`). Set `TRUST_PROXY=1`.
4. Set `GITHUB_TOKEN` (any token, no scopes). Without it GitHub allows 60 requests an hour for the whole server.

Run a single instance. Rate limits and live search progress are held in memory.

## How access control works

| Who can be searched | How it's proven |
|---|---|
| Your sign-in email | Neon Auth confirms it (emailed code, or Google/GitHub) |
| Another email you own | A 6-digit code sent to it |
| Your GitHub username | A challenge string in your GitHub bio |
| Your domain | A DNS TXT record |
| Someone else | They approve an emailed consent request. The email is verified by the click; their GitHub or domain needs the same proof, done on their side. Consent lasts 30 days. Withdrawing it deletes every report made with it, and they can block future requests. |

The server checks scope on every search (`authorize()` in `server/app.mjs`). Free-text names are rejected.

Other safeguards:
- Every API call carries a Neon Auth JWT. The server checks its EdDSA signature against Neon's published keys, the issuer, audience, role, ban flag and expiry (`server/auth.mjs`).
- The profile is created on the first API call after sign-in, and its email and confirmation follow what the token says. A deleted account's still-unexpired token can't bring it back.
- Browsers never connect to the database. Only the server does; row-level security with no policies blocks any other role.
- Plan quotas are reserved atomically and refunded if a search fails.
- One running search per user, and a global concurrency cap.
- Rate limits on codes, consent requests (per requester and per recipient) and the API overall. Neon Auth rate-limits sign-in and sign-up.
- An Origin check on every state-changing request.
- CSP, HSTS, frame denial and nosniff headers.
- Reports are deleted after `RETENTION_DAYS`. The audit log is kept for 12 months.
- Users can export or delete their own data. Deleting removes the profile (everything else cascades) and the Neon Auth user.

## Before you launch: things only you can do

- **Legal review.** `src/pages/Legal.tsx` holds Terms, Privacy Notice and an Acceptable Use Policy written for how this app actually behaves. They're drafts, not legal advice. Have a lawyer in your jurisdiction review them (GDPR/UK GDPR if you serve the EU or UK, CCPA/CPRA for California, India's DPDP Act 2023). You may need a DPO or grievance officer and a registered address.
- **Polar approval.** Polar reviews what you sell. Check that its acceptable-use rules allow this product before you rely on it.
- **Data-source terms.** Check that each source allows commercial use at your volume. Use a paid Have I Been Pwned key (`HIBP_API_KEY`) rather than the free XposedOrNot fallback. Review GitHub's API terms, the Internet Archive's, and those of Gravatar, Chess.com, Lichess and the other public APIs in `server/collectors.mjs`. Remove any source whose terms don't fit.
- **BoardUI licence.** Confirm your BoardUI plan covers commercial SaaS use, and that your repository's visibility fits its terms.
- **Email deliverability.** Verify your sending domain in Resend (SPF, DKIM, DMARC). Consent requests go to people who didn't sign up, so watch bounce and complaint rates.
- **Abuse handling.** Someone has to read reports sent to `SUPPORT_EMAIL` and act on them. The `audit` table records every search, consent action and account change with its IP address.
- **Monitoring.** Monitor `/api/health` (it checks the database too) and the error logs.
