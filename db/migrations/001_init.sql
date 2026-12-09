-- Footprint Dossier schema for Neon Postgres.
--
-- Sign-in lives in Neon Auth, which keeps its users in the `neon_auth` schema of this same
-- database (managed by Neon; we only read it). A profile row here is created the first time
-- a signed-in user calls the API (server/app.mjs → currentUser).
--
-- Only the Node server touches these tables, connected as the database owner. Row-level
-- security is switched on with NO policies, so if Neon's Data API (or any other role) is ever
-- given access, it sees nothing until you deliberately add a policy.
--
-- Apply with: npm run migrate

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table profiles (
  id text primary key, -- the Neon Auth user id (JWT `sub`)
  email text not null,
  name text,
  email_verified_at timestamptz,
  plan text not null default 'free' check (plan in ('free', 'pro', 'team')),
  plan_status text,
  billing_customer_id text unique,
  billing_synced_at timestamptz, -- time of the last billing webhook applied (older ones are ignored)
  accepted_terms_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index profiles_email on profiles (lower(email));

-- One-time codes (confirming extra email addresses). Only hashes are stored.
create table tokens (
  hash text primary key,
  kind text not null,
  user_id text references profiles (id) on delete cascade,
  data jsonb,
  attempts integer not null default 0,
  expires_at timestamptz not null,
  used_at timestamptz
);

-- Identifiers a user has proved they own (email, GitHub username, domain).
create table identities (
  id text primary key,
  user_id text not null references profiles (id) on delete cascade,
  kind text not null check (kind in ('email', 'github', 'domain')),
  value text not null,
  challenge text not null, -- 'account-email' marks the sign-in email
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, kind, value)
);

create table consents (
  id text primary key,
  requester_id text not null references profiles (id) on delete cascade,
  subject_email text not null,
  subject_name text,
  reason text not null,
  status text not null check (status in ('pending', 'granted', 'declined', 'revoked', 'cancelled', 'expired')),
  token_hash text not null unique,
  scope jsonb not null,
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  expires_at timestamptz not null
);
create index consents_requester on consents (requester_id, created_at desc);

-- People who asked never to receive consent requests (sha256 of their email).
create table subject_blocks (
  email_hash text primary key,
  created_at timestamptz not null default now()
);

create table searches (
  id text primary key,
  user_id text not null references profiles (id) on delete cascade,
  query text not null,
  type text not null,
  basis text not null check (basis in ('self', 'consent')),
  consent_id text references consents (id) on delete cascade,
  note text,
  summary jsonb not null,
  report jsonb not null,
  created_at timestamptz not null default now()
);
create index searches_user on searches (user_id, created_at desc);
create index searches_created on searches (created_at);

create table usage (
  user_id text not null references profiles (id) on delete cascade,
  month text not null,
  searches integer not null default 0 check (searches >= 0),
  primary key (user_id, month)
);

-- Kept after account deletion with the user id and IP removed, so no foreign key.
create table audit (
  id bigint generated always as identity primary key,
  user_id text,
  ip text,
  action text not null,
  target text,
  meta jsonb,
  created_at timestamptz not null default now()
);
create index audit_user on audit (user_id, created_at);
create index audit_created on audit (created_at);

-- Webhook deliveries already processed (Polar retries; handle each once).
create table billing_events (
  id text primary key,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Lock down: owner-only access
-- ---------------------------------------------------------------------------

alter table profiles enable row level security;
alter table tokens enable row level security;
alter table identities enable row level security;
alter table consents enable row level security;
alter table subject_blocks enable row level security;
alter table searches enable row level security;
alter table usage enable row level security;
alter table audit enable row level security;
alter table billing_events enable row level security;

revoke all on all tables in schema public from public;
revoke all on all sequences in schema public from public;
