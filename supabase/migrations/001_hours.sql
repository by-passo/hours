-- Private Worker-only schema. One owner workspace per authenticated user.
create schema if not exists hours;
create table if not exists hours.workspaces (
  owner uuid primary key,
  data jsonb not null
);
create table if not exists hours.operations (
  owner uuid references hours.workspaces,
  operation uuid,
  application text not null,
  action text not null,
  digest text not null,
  result jsonb not null,
  created timestamptz not null default now(),
  primary key(owner,operation)
);
create table if not exists hours.grants (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references hours.workspaces,
  kind text not null check(kind in ('portal','extension','mcp')),
  audience text not null,
  label text not null,
  tools jsonb not null,
  digest text unique not null,
  challenge text,
  redirect text,
  expires timestamptz not null,
  last_used timestamptz
);
revoke all on schema hours from public;
alter table hours.workspaces enable row level security;
alter table hours.operations enable row level security;
alter table hours.grants enable row level security;
