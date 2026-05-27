-- Run this in Supabase SQL Editor before starting the app.
-- After running it, add bandeiras_conecta to Settings > API > Exposed schemas.

create schema if not exists bandeiras_conecta;

create table if not exists bandeiras_conecta.events (
  id uuid primary key,
  name text not null,
  status text not null default 'draft' check (status in ('draft', 'live', 'finished')),
  total_rounds integer not null default 3,
  current_round integer not null default 1,
  max_tables integer not null default 10,
  seats_per_table integer not null default 6,
  min_partial_table_size integer not null default 3,
  min_lock_score integer not null default 75,
  starts_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists bandeiras_conecta.event_companies (
  id uuid primary key,
  event_id uuid not null references bandeiras_conecta.events(id) on delete cascade,
  source_company_id text,
  canonical_company_id text not null,
  company_name text not null,
  status text not null default 'expected' check (status in ('expected', 'checked_in', 'late', 'no_show', 'excluded')),
  category text,
  confidence text,
  strategic_weight integer,
  company_size_score integer,
  icp text,
  offer_tags jsonb not null default '[]'::jsonb,
  buyer_tags jsonb not null default '[]'::jsonb,
  duplicate_group_id text,
  summary text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, canonical_company_id)
);

create index if not exists event_companies_event_status_idx on bandeiras_conecta.event_companies (event_id, status);
create index if not exists event_companies_event_name_idx on bandeiras_conecta.event_companies (event_id, company_name);

create table if not exists bandeiras_conecta.checkin_actions (
  id bigserial primary key,
  event_id uuid not null references bandeiras_conecta.events(id) on delete cascade,
  event_company_id uuid,
  company_identifier text not null,
  round_number integer not null,
  action text not null check (action in ('checked_in', 'late', 'no_show', 'undo_no_show', 'undo_checkin')),
  source text not null default 'front',
  happened_at timestamptz not null default now(),
  payload jsonb not null default '{}'::jsonb
);

create index if not exists checkin_actions_event_round_idx on bandeiras_conecta.checkin_actions (event_id, round_number, happened_at desc);

create table if not exists bandeiras_conecta.round_snapshots (
  id bigserial primary key,
  event_id uuid not null references bandeiras_conecta.events(id) on delete cascade,
  round_number integer not null,
  mode text not null check (mode in ('draft', 'locked')),
  focus text not null,
  checked_in_count integer not null,
  waiting_count integer not null,
  generated_at timestamptz not null default now(),
  snapshot jsonb not null
);

create index if not exists round_snapshots_event_round_idx on bandeiras_conecta.round_snapshots (event_id, round_number, generated_at desc);

create table if not exists bandeiras_conecta.table_assignments (
  id bigserial primary key,
  snapshot_id bigint not null references bandeiras_conecta.round_snapshots(id) on delete cascade,
  table_number integer not null,
  table_score numeric(5,2) not null,
  seats_filled integer not null,
  locked boolean not null default false,
  explanation text,
  unique (snapshot_id, table_number)
);

create table if not exists bandeiras_conecta.table_seats (
  id bigserial primary key,
  table_assignment_id bigint not null references bandeiras_conecta.table_assignments(id) on delete cascade,
  seat_number integer not null,
  event_company_id uuid not null references bandeiras_conecta.event_companies(id) on delete cascade,
  role_at_table text,
  strongest_edge jsonb,
  unique (table_assignment_id, seat_number)
);

create index if not exists table_seats_company_idx on bandeiras_conecta.table_seats (event_company_id);

grant usage on schema bandeiras_conecta to service_role;
grant select, insert, update, delete on all tables in schema bandeiras_conecta to service_role;
grant usage, select on all sequences in schema bandeiras_conecta to service_role;

alter default privileges in schema bandeiras_conecta grant select, insert, update, delete on tables to service_role;
alter default privileges in schema bandeiras_conecta grant usage, select on sequences to service_role;
