-- MagnetForge Level 15 schema starter
-- Enterprise / franchise control center + hardening

create extension if not exists pgcrypto;

create table if not exists organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  segment text,
  plan text,
  contract_value_cents integer default 0,
  created_at timestamptz not null default now()
);

create table if not exists organization_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  user_id uuid,
  email text not null,
  role text not null,
  regions text[] default '{}',
  permissions text[] default '{}',
  created_at timestamptz not null default now()
);

create table if not exists brands (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  owner_name text,
  benchmark_score integer,
  renewal_risk text,
  expansion_score integer,
  mrr_cents integer default 0,
  created_at timestamptz not null default now()
);

create table if not exists locations (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  name text not null,
  city text,
  state text,
  region text,
  created_at timestamptz not null default now()
);

create table if not exists landing_pages (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  location_id uuid references locations(id) on delete set null,
  slug text unique not null,
  title text not null,
  headline text,
  subhead text,
  booking_url text,
  theme text,
  published boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists share_artifacts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  brand_id uuid references brands(id) on delete set null,
  artifact_type text not null,
  title text not null,
  token text unique not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists connectors (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  source text not null,
  status text not null default 'ok',
  freshness_hours integer default 0,
  owner_name text,
  created_at timestamptz not null default now()
);

create table if not exists policy_controls (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  owner_name text,
  status text not null default 'active',
  rule_text text,
  last_reviewed_on date,
  created_at timestamptz not null default now()
);

create table if not exists feature_flags (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  key text unique not null,
  enabled boolean not null default false,
  scope text default 'organization',
  owner_name text,
  created_at timestamptz not null default now()
);

create table if not exists incidents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  brand_id uuid references brands(id) on delete set null,
  severity text not null,
  status text not null default 'open',
  title text not null,
  impact text,
  runbook text,
  owner_name text,
  opened_at timestamptz not null default now()
);

create table if not exists backup_snapshots (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  label text not null,
  snapshot_type text not null,
  checksum text not null,
  size_kb integer default 0,
  status text not null default 'verified',
  created_at timestamptz not null default now()
);

create table if not exists audit_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  brand_id uuid references brands(id) on delete set null,
  actor_label text not null,
  event_type text not null,
  summary text not null,
  created_at timestamptz not null default now()
);

create table if not exists health_checks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  status text not null,
  detail text,
  latency_ms integer default 0,
  created_at timestamptz not null default now()
);

create table if not exists lead_captures (
  id uuid primary key default gen_random_uuid(),
  landing_page_id uuid not null references landing_pages(id) on delete cascade,
  brand_id uuid not null references brands(id) on delete cascade,
  name text,
  email text,
  phone text,
  source text,
  message text,
  created_at timestamptz not null default now()
);

-- Example ownership column if you wire auth:
alter table organizations add column if not exists owner_user_id uuid;
alter table brands add column if not exists owner_user_id uuid;

alter table organizations enable row level security;
alter table organization_members enable row level security;
alter table brands enable row level security;
alter table locations enable row level security;
alter table landing_pages enable row level security;
alter table share_artifacts enable row level security;
alter table connectors enable row level security;
alter table policy_controls enable row level security;
alter table feature_flags enable row level security;
alter table incidents enable row level security;
alter table backup_snapshots enable row level security;
alter table audit_events enable row level security;
alter table health_checks enable row level security;
alter table lead_captures enable row level security;

-- Starter owner policy examples.
create policy if not exists organizations_owner_read on organizations
for select using (auth.uid() = owner_user_id);

create policy if not exists brands_owner_read on brands
for select using (auth.uid() = owner_user_id);

-- Expand with workspace / org membership policies once real auth is connected.