# Footprint Dossier

A hosted digital-footprint audit. Users see what's public about identifiers they **prove they own**, or about people who **consent through the app**, and get a prioritised plan to reduce it.

- **Frontend:** React 19, BoardUI components, Tailwind v4 (`src/`)
- **Backend:** Node 22, no runtime npm dependencies, SQLite through `node:sqlite` (`server/`)
- **Email:** Resend HTTP API. In development, messages are written to `data/outbox/`.
- **Billing:** Stripe Checkout and Customer Portal over the REST API

## Run locally

```bash
npm install
npm run dev          # API on :4790 (restarts when server/ changes) + Vite on :5173
```

Open http://127.0.0.1:5173 and create an account. The confirmation link is printed in the API console and saved under `data/outbox/`.

```bash
npm test             # API tests (in-memory DB, fake sources)
npm run check        # lint + tests + production build
```

## Deploy

1. `cp .env.example .env` and fill it in. In production the server refuses to start without an `https://` `APP_URL`, `RESEND_API_KEY`, `MAIL_FROM` and `SUPPORT_EMAIL`.
2. `docker compose up -d --build`. The app serves the API and the built SPA on port 4790. SQLite lives in the `footprint-data` volume; back up `/data/app.db`.
3. Put a TLS-terminating reverse proxy in front (Caddy: `footprint.example.com { reverse_proxy 127.0.0.1:4790 }`). Set `TRUST_PROXY=1`.
4. Stripe: create Pro and Team recurring prices and set `STRIPE_PRICE_PRO` / `STRIPE_PRICE_TEAM`. Add a webhook to `https://<host>/api/billing/webhook` for `checkout.session.completed`, `customer.subscription.updated` and `customer.subscription.deleted`, then set `STRIPE_WEBHOOK_SECRET`. Turn on the Customer Portal.
5. Set `GITHUB_TOKEN` (any token, no scopes). Without it GitHub allows 60 requests an hour for the whole server.

Run a single instance. Rate limits and live search progress are held in memory.

## How access control works

| Who can be searched | How it's proven |
|---|---|
| Your sign-in email | Clicking the confirmation link |
| Another email you own | A 6-digit code sent to it |
| Your GitHub username | A challenge string in your GitHub bio |
| Your domain | A DNS TXT record |
| Someone else | They approve an emailed consent request. The email is verified by the click; their GitHub or domain needs the same proof, done on their side. Consent lasts 30 days. Withdrawing it deletes every report made with it, and they can block future requests. |

The server checks scope on every search (`authorize()` in `server/app.mjs`). Free-text names are rejected.

Other safeguards:
- Plan quotas are reserved atomically and refunded if a search fails.
- One running search per user, and a global concurrency cap.
- Rate limits on sign-up, login, codes, consent requests (per requester and per recipient) and the API overall.
- scrypt password hashes; sessions are random tokens stored only as hashes in `HttpOnly`, `SameSite=Lax` (`Secure` on https) cookies.
- An Origin check on every state-changing request.
- CSP, HSTS, frame denial and nosniff headers.
- Reports are deleted after `RETENTION_DAYS`. The audit log is kept for 12 months.
- Users can export or delete their own data.

## Before you launch: things only you can do

- **Legal review.** `src/pages/Legal.tsx` holds Terms, Privacy Notice and an Acceptable Use Policy written for how this app actually behaves. They're drafts, not legal advice. Have a lawyer in your jurisdiction review them (GDPR/UK GDPR if you serve the EU or UK, CCPA/CPRA for California, India's DPDP Act 2023). You may need a DPO or grievance officer and a registered address.
- **Data-source terms.** Check that each source allows commercial use at your volume. Use a paid Have I Been Pwned key (`HIBP_API_KEY`) rather than the free XposedOrNot fallback. Review GitHub's API terms, the Internet Archive's, and those of Gravatar, Chess.com, Lichess and the other public APIs in `server/collectors.mjs`. Remove any source whose terms don't fit.
- **BoardUI licence.** Confirm your BoardUI plan covers commercial SaaS use.
- **Email deliverability.** Verify your sending domain in Resend (SPF, DKIM, DMARC). Consent requests go to people who didn't sign up, so watch bounce and complaint rates.
- **Abuse handling.** Someone has to read reports sent to `SUPPORT_EMAIL` and act on them. The `audit` table records every search, consent action and sign-in with its IP address.
- **Backups and monitoring.** Back up the SQLite file daily. Monitor `/api/health` and the error logs.
