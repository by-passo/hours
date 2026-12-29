-- Apply as one transaction. The rename fences concurrent pilot writes until
-- the backfill, round-trip check and compatibility view are all installed.
-- Existing FKs from grants, operations and private PDFs follow the rename.
set local lock_timeout = '5s';
alter table hours.workspaces rename to workspace_accounts;
alter table hours.workspace_accounts rename column data to legacy_data;
alter table hours.workspace_accounts alter column legacy_data drop not null;

-- Preserve the workspace UUID. This is an explicit owner membership, not a
-- team access policy. The local-only actor need not exist in auth.users.
create table hours.memberships (
  workspace_id uuid references hours.workspace_accounts on delete cascade,
  user_id uuid not null,
  role text not null check (role = 'owner'),
  primary key (workspace_id, user_id),
  check (workspace_id = user_id)
);
create table hours.user_preferences (
  workspace_id uuid,
  user_id uuid,
  theme jsonb not null,
  primary key (workspace_id, user_id),
  foreign key (workspace_id, user_id) references hours.memberships on delete cascade
);
create table hours.workspace_settings (
  workspace_id uuid primary key references hours.workspace_accounts on delete cascade,
  version uuid not null default gen_random_uuid(),
  -- Issuer, setup revision, profile and optional billing/presentation settings.
  settings jsonb not null check (jsonb_typeof(settings) = 'object' and settings ? 'issuer'
    and not settings ?| '{clients,projects,entries,invoices,clockify,counters,theme}'::text[])
);

-- Keep optional profile fields and document presentation lossless, including
-- the distinction between an absent field and null on early exports.
create table hours.clients (
  workspace_id uuid references hours.workspace_settings on delete cascade,
  id uuid,
  position bigint not null,
  name text not null,
  currency text,
  revision bigint check (revision >= 0),
  details jsonb not null,
  primary key (workspace_id, id),
  unique (workspace_id, id, currency)
);
create table hours.projects (
  workspace_id uuid references hours.workspace_settings on delete cascade,
  id uuid,
  position bigint not null,
  client_id uuid,
  name text not null,
  revision bigint check (revision >= 0),
  details jsonb not null,
  primary key (workspace_id, id),
  foreign key (workspace_id, client_id) references hours.clients
);
create index projects_by_client on hours.projects (workspace_id, client_id, position);

-- A pilot rate ID already identifies a historical price. Reordering the
-- default changes position, not that ID or price.
create table hours.project_rates (
  workspace_id uuid,
  project_id uuid not null,
  id uuid,
  position int not null,
  name text not null,
  price bigint not null check (price > 0),
  primary key (workspace_id, project_id, id),
  unique (workspace_id, id),
  foreign key (workspace_id, project_id) references hours.projects on delete cascade
);
create table hours.invoice_counters (
  workspace_id uuid references hours.workspace_settings on delete cascade,
  month text check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  sequence bigint not null check (sequence > 0),
  primary key (workspace_id, month)
);
create table hours.invoices (
  workspace_id uuid references hours.workspace_settings on delete cascade,
  id uuid,
  position bigint not null,
  client_id uuid not null,
  currency text not null,
  revision bigint not null check (revision > 0),
  number text,
  issued date,
  total bigint not null check (total > 0),
  balance bigint not null check (balance between 0 and total),
  document jsonb not null,
  primary key (workspace_id, id),
  unique (workspace_id, number),
  unique (workspace_id, id, currency),
  foreign key (workspace_id, client_id, currency) references hours.clients (workspace_id, id, currency),
  check ((number is null) = (issued is null))
);
create index invoices_by_client on hours.invoices (workspace_id, client_id, issued);
create index invoices_by_position on hours.invoices (workspace_id, position);

create table hours.time_entries (
  workspace_id uuid references hours.workspace_settings on delete cascade,
  id uuid,
  member_id uuid not null,
  position bigint not null,
  project_id uuid not null,
  rate_id uuid,
  started bigint not null check (started >= 0),
  stopped bigint check (stopped > started),
  billable boolean not null,
  memo text not null,
  revision bigint not null check (revision > 0),
  invoice_id uuid,
  primary key (workspace_id, id),
  unique (workspace_id, invoice_id, id),
  foreign key (workspace_id, member_id) references hours.memberships deferrable initially deferred,
  foreign key (workspace_id, project_id) references hours.projects,
  foreign key (workspace_id, project_id, rate_id) references hours.project_rates,
  foreign key (workspace_id, invoice_id) references hours.invoices,
  check (not billable or rate_id is not null),
  check (invoice_id is null or (stopped is not null and billable))
);
create unique index one_running_timer on hours.time_entries (workspace_id, member_id) where stopped is null;
create index entries_by_project on hours.time_entries (workspace_id, project_id, started);
create index entries_by_start on hours.time_entries (workspace_id, started);
create index entries_by_stop on hours.time_entries (workspace_id, stopped);
create index entries_by_position on hours.time_entries (workspace_id, position);

create table hours.invoice_lines (
  workspace_id uuid,
  invoice_id uuid,
  position int,
  description text,
  price bigint not null check (price > 0),
  seconds bigint not null check (seconds > 0),
  amount bigint not null check (amount >= 0),
  primary key (workspace_id, invoice_id, position),
  foreign key (workspace_id, invoice_id) references hours.invoices on delete cascade
);
-- Early invoices only had the reservation on the entry. Do not invent
-- source IDs on those documents. New sources must match the reservation.
create table hours.line_sources (
  workspace_id uuid,
  invoice_id uuid not null,
  line int not null,
  position int not null,
  entry_id uuid,
  primary key (workspace_id, entry_id),
  foreign key (workspace_id, invoice_id, line) references hours.invoice_lines on delete cascade,
  -- A whole-workspace deletion cascades via both entries and invoice lines.
  -- Check after both paths, but never permit a missing reservation at commit.
  foreign key (workspace_id, invoice_id, entry_id) references hours.time_entries (workspace_id, invoice_id, id)
    deferrable initially deferred
);
create index sources_by_line on hours.line_sources (workspace_id, invoice_id, line, position);
-- The pilot records one allocation per receipt. Its public id field is the
-- invoice id, not a unique receipt id.
create table hours.receipts (
  workspace_id uuid,
  invoice_id uuid,
  position int,
  revision bigint not null,
  currency text not null,
  amount bigint not null check (amount > 0),
  received date not null,
  method text not null,
  reference text not null,
  primary key (workspace_id, invoice_id, position),
  unique (workspace_id, method, reference),
  foreign key (workspace_id, invoice_id, currency) references hours.invoices (workspace_id, id, currency)
    on delete cascade
);

-- Retain original provider records, including duration-only rows without
-- source IDs. They are neither Passo reservations nor outstanding debt.
create table hours.clockify_archives (
  workspace_id uuid primary key references hours.workspace_settings on delete cascade,
  metadata jsonb not null
);
create table hours.clockify_records (
  workspace_id uuid references hours.clockify_archives on delete cascade,
  kind text,
  position bigint,
  source jsonb not null,
  primary key (workspace_id, kind, position)
);
create index clockify_by_source on hours.clockify_records (workspace_id, kind, (source->>'sourceId'));
create index clockify_by_entry on hours.clockify_records (workspace_id, (source->>'id')) where kind = 'time';
create index operations_recent on hours.operations (owner, created desc);

-- Project the existing contracts from relational rows. Invoker views retain
-- the caller's access checks; none of these objects belong in the public API.
create view hours.client_records with (security_invoker = true) as
select workspace_id, id, position,
       details || jsonb_build_object('id', id, 'name', name, 'currency', currency)
       || jsonb_strip_nulls(jsonb_build_object('revision', revision)) as record
from hours.clients;

create view hours.project_records with (security_invoker = true) as
select p.workspace_id, p.id, p.client_id, p.position, p.details || jsonb_build_object(
  'id', p.id, 'name', p.name, 'client', p.client_id, 'rates', coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'price', r.price) order by r.position)
    from hours.project_rates r where r.workspace_id=p.workspace_id and r.project_id=p.id
  ), '[]')) || jsonb_strip_nulls(jsonb_build_object('revision', p.revision)) as record
from hours.projects p;

create view hours.entry_records with (security_invoker = true) as
select e.*, jsonb_build_object('id', id, 'project', project_id, 'rate', rate_id,
  'start', started, 'end', stopped, 'billable', billable, 'memo', memo, 'revision', revision)
  || case when invoice_id is null then '{}'::jsonb else jsonb_build_object('invoice', invoice_id) end as record
from hours.time_entries e;

create view hours.invoice_records with (security_invoker = true) as
select i.workspace_id, i.id, i.client_id, i.position, i.issued, i.document || jsonb_build_object(
  'id', i.id, 'client', i.client_id, 'revision', i.revision, 'currency', i.currency,
  'total', i.total, 'balance', i.balance,
  'lines', coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'description', l.description, 'price', l.price, 'amount', l.amount, 'seconds', l.seconds,
      'entryIds', (select jsonb_agg(s.entry_id order by s.position) from hours.line_sources s
        where s.workspace_id=l.workspace_id and s.invoice_id=l.invoice_id and s.line=l.position)
    )) order by l.position)
    from hours.invoice_lines l where l.workspace_id=i.workspace_id and l.invoice_id=i.id
  ), '[]'),
  'receipts', coalesce((
    select jsonb_agg(jsonb_build_object('id', r.invoice_id, 'revision', r.revision,
      'currency', r.currency, 'amount', r.amount, 'date', r.received,
      'method', r.method, 'reference', r.reference) order by r.position)
    from hours.receipts r where r.workspace_id=i.workspace_id and r.invoice_id=i.id
  ), '[]')
) || case when i.number is null then '{}'::jsonb else jsonb_build_object('number', i.number, 'issued', i.issued) end as record
from hours.invoices i;

create function hours.workspace_snapshot(wid uuid) returns jsonb
language sql stable set search_path = '' as $$
  select s.settings || jsonb_build_object(
    'theme', u.theme,
    'clients', coalesce((select jsonb_agg(record order by position) from hours.client_records where workspace_id=wid), '[]'),
    'projects', coalesce((select jsonb_agg(record order by position) from hours.project_records where workspace_id=wid), '[]'),
    'entries', coalesce((select jsonb_agg(record order by position) from hours.entry_records where workspace_id=wid), '[]'),
    'invoices', coalesce((select jsonb_agg(record order by position) from hours.invoice_records where workspace_id=wid), '[]'),
    'counters', coalesce((select jsonb_object_agg(month, sequence) from hours.invoice_counters where workspace_id=wid), '{}')
  ) || coalesce((
    select jsonb_build_object('clockify', a.metadata || coalesce((
      select jsonb_object_agg(kind, records) from (
        select kind, jsonb_agg(source order by position) as records
        from hours.clockify_records where workspace_id=wid group by kind
      ) grouped
    ), '{}')) from hours.clockify_archives a where a.workspace_id=wid
  ), '{}')
  from hours.workspace_settings s join hours.user_preferences u using (workspace_id)
  where s.workspace_id=wid and u.user_id=wid
$$;

-- The command service holds the workspace_accounts row lock. A missing key
-- means "untouched", never "empty". Keep each change set to one round trip.
create function hours.write_records(wid uuid, changes jsonb) returns uuid
language plpgsql set search_path = '' as $$
declare
  base bigint;
  bill jsonb;
  bid uuid;
  next_version uuid;
begin
  -- Do not update the account row: even a check on legacy_data can detoast
  -- the entire pre-migration document.
  if changes ? 'settings' then
    insert into hours.workspace_settings(workspace_id, settings) values (wid, changes->'settings')
    on conflict (workspace_id) do update set settings=excluded.settings, version=excluded.version
    returning version into strict next_version;
  else
    update hours.workspace_settings set version=gen_random_uuid() where workspace_id=wid
      returning version into strict next_version;
  end if;
  if changes ? 'theme' then
    insert into hours.user_preferences values (wid, wid, changes->'theme')
    on conflict (workspace_id, user_id) do update set theme=excluded.theme;
  end if;
  if changes ? 'clients' then
    select coalesce(max(position),0) into base from hours.clients where workspace_id=wid;
    insert into hours.clients
    select wid, (c->>'id')::uuid, base+n, c->>'name', c->>'currency', (c->>'revision')::bigint,
      c - '{id,name,currency,revision}'::text[]
    from jsonb_array_elements(changes->'clients') with ordinality as rows(c,n)
    on conflict (workspace_id,id) do update set
      name=excluded.name, currency=excluded.currency, revision=excluded.revision, details=excluded.details;
  end if;
  if changes ? 'projects' then
    select coalesce(max(position),0) into base from hours.projects where workspace_id=wid;
    insert into hours.projects
    select wid, (p->>'id')::uuid, base+n, (p->>'client')::uuid, p->>'name', (p->>'revision')::bigint,
      p - '{id,client,name,rates,revision}'::text[]
    from jsonb_array_elements(changes->'projects') with ordinality as rows(p,n)
    on conflict (workspace_id,id) do update set name=excluded.name, revision=excluded.revision, details=excluded.details;

    insert into hours.project_rates
    select wid, (p->>'id')::uuid, (r->>'id')::uuid, n, r->>'name', (r->>'price')::bigint
    from jsonb_array_elements(changes->'projects') p,
      jsonb_array_elements(p->'rates') with ordinality as rates(r,n)
    on conflict (workspace_id,project_id,id) do update set position=excluded.position, name=excluded.name;
  end if;
  if changes ? 'counters' then
    insert into hours.invoice_counters
    select wid, key, value::bigint from jsonb_each_text(changes->'counters')
    on conflict (workspace_id,month) do update set sequence=excluded.sequence;
  end if;

  -- Release old line sources before changing a draft's reservations. Never
  -- rewrite the lines of an issued document when acknowledging a receipt.
  if changes ? 'discard' then
    delete from hours.invoice_lines where workspace_id=wid and invoice_id=(changes->>'discard')::uuid;
  end if;
  if changes ? 'invoices' then
    select coalesce(min(position),0)-jsonb_array_length(changes->'invoices')-1 into base
      from hours.invoices where workspace_id=wid;
    delete from hours.invoice_lines l using hours.invoices i
    where l.workspace_id=wid and i.workspace_id=wid and i.id=l.invoice_id and i.number is null
      and i.id in (select (v->>'id')::uuid from jsonb_array_elements(changes->'invoices') v);
    insert into hours.invoices as saved
    select wid, (i->>'id')::uuid, base+n, (i->>'client')::uuid, i->>'currency',
      (i->>'revision')::bigint, i->>'number', (i->>'issued')::date, (i->>'total')::bigint,
      (i->>'balance')::bigint, i - '{id,client,currency,revision,number,issued,total,balance,lines,receipts}'::text[]
    from jsonb_array_elements(changes->'invoices') with ordinality as rows(i,n)
    on conflict (workspace_id,id) do update set
      revision=excluded.revision, balance=excluded.balance,
      total=case when saved.number is null then excluded.total else saved.total end,
      number=coalesce(saved.number,excluded.number), issued=coalesce(saved.issued,excluded.issued),
      document=case when saved.number is null then excluded.document else saved.document end;
  end if;
  if changes ? 'entries' then
    -- Interactive additions go first, released imports append. Preserve the
    -- position of existing rows, including both halves of a timer switch.
    if changes->>'prepend' = 'true' then
      select coalesce(min(position),0)-jsonb_array_length(changes->'entries')-1 into base
        from hours.time_entries where workspace_id=wid;
    else
      select coalesce(max(position),0) into base from hours.time_entries where workspace_id=wid;
    end if;
    insert into hours.time_entries
    select wid, (e->>'id')::uuid, wid, base+n, (e->>'project')::uuid, (e->>'rate')::uuid,
      (e->>'start')::bigint, (e->>'end')::bigint, (e->>'billable')::boolean, e->>'memo',
      (e->>'revision')::bigint, (e->>'invoice')::uuid
    from jsonb_array_elements(changes->'entries') with ordinality as rows(e,n)
    order by (e->>'end') is null
    on conflict (workspace_id,id) do update set
      project_id=excluded.project_id, rate_id=excluded.rate_id, started=excluded.started,
      stopped=excluded.stopped, billable=excluded.billable, memo=excluded.memo,
      revision=excluded.revision, invoice_id=excluded.invoice_id;
  end if;
  if changes ? 'discard' then
    delete from hours.invoices where workspace_id=wid and id=(changes->>'discard')::uuid and number is null;
    if not found then raise exception 'Draft unavailable'; end if;
  end if;
  for bill in select value from jsonb_array_elements(changes->'invoices') loop
    bid := (bill->>'id')::uuid;
    if not exists (select from hours.invoice_lines where workspace_id=wid and invoice_id=bid) then
      insert into hours.invoice_lines
      select wid, bid, n, l->>'description', (l->>'price')::bigint, (l->>'seconds')::bigint, (l->>'amount')::bigint
      from jsonb_array_elements(bill->'lines') with ordinality as lines(l,n);
      insert into hours.line_sources
      select wid, bid, n, pos, entry::uuid
      from jsonb_array_elements(bill->'lines') with ordinality as lines(l,n),
        jsonb_array_elements_text(l->'entryIds') with ordinality as entries(entry,pos);
    end if;
    insert into hours.receipts
    select wid, bid, n, (r->>'revision')::bigint, r->>'currency', (r->>'amount')::bigint,
      (r->>'date')::date, r->>'method', r->>'reference'
    from jsonb_array_elements(bill->'receipts') with ordinality as rows(r,n)
    on conflict (workspace_id,invoice_id,position) do nothing;
  end loop;
  if changes ? 'clockify' then
    -- Preserve absent vs empty optional collections. Archive records are
    -- append-only apart from review decisions and newest-first batch order.
    insert into hours.clockify_archives
    select wid, jsonb_object_agg(key, case when jsonb_typeof(value)='array' then '[]'::jsonb else value end)
    from jsonb_each(changes->'clockify')
    on conflict (workspace_id) do update set metadata=excluded.metadata;
    insert into hours.clockify_records as saved
    select wid, key, n, item from jsonb_each(changes->'clockify'),
      jsonb_array_elements(case when jsonb_typeof(value)='array' then value end) with ordinality as records(item,n)
    on conflict (workspace_id,kind,position) do update set source=excluded.source
    where saved.source is distinct from excluded.source;
  end if;
  return next_version;
end
$$;

-- A repeat run must compare against the current records, never replay a
-- stale backup over new work. Abort the transaction on any loss, including
-- optional fields, historical prices, ordering or receipt identities.
create function hours.seed_workspace(wid uuid, doc jsonb) returns void
language plpgsql set search_path = '' as $$
declare
  collections text[] := '{clients,projects,entries,invoices,clockify,counters,theme}'::text[];
begin
  perform from hours.workspace_accounts where owner=wid for update;
  insert into hours.memberships values (wid,wid,'owner') on conflict do nothing;
  if not exists (select from hours.workspace_settings where workspace_id=wid) then
    perform hours.write_records(wid, doc || jsonb_build_object('settings', doc - collections));
  end if;
  if hours.workspace_snapshot(wid) is distinct from doc then
    raise exception 'Workspace reconciliation failed';
  end if;
end
$$;

-- Releases apply migrations BEFORE deploying the Worker. Keep the prior
-- INSERT ... ON CONFLICT, SELECT FOR UPDATE, UPDATE and DELETE interface
-- working even on rollback. No second writable copy: reads reconstruct the
-- current records; legacy writes must echo the version they actually read.
create view hours.workspaces with (security_invoker = true) as
select owner, hours.workspace_snapshot(owner) || jsonb_build_object('storageVersion',
  (select version from hours.workspace_settings where workspace_id=owner)) as data
from hours.workspace_accounts;

create function hours.legacy_workspace_write() returns trigger
language plpgsql set search_path = '' as $$
declare
  current_version uuid;
begin
  if tg_op='INSERT' then
    insert into hours.workspace_accounts(owner) values (new.owner) on conflict do nothing;
    if not found then return null; end if;
  else
    perform from hours.workspace_accounts where owner=old.owner for update;
    select version into strict current_version from hours.workspace_settings where workspace_id=old.owner for update;
    if old.owner <> new.owner or new.data->>'storageVersion' is distinct from current_version::text then
      raise exception 'Stale workspace version' using errcode='40001';
    end if;
    delete from hours.workspace_settings where workspace_id=new.owner;
  end if;
  perform hours.seed_workspace(new.owner, new.data - 'storageVersion');
  return new;
end
$$;
create trigger legacy_workspace_write instead of insert or update on hours.workspaces
  for each row execute function hours.legacy_workspace_write();

alter table hours.memberships enable row level security;
alter table hours.user_preferences enable row level security;
alter table hours.workspace_settings enable row level security;
alter table hours.clients enable row level security;
alter table hours.projects enable row level security;
alter table hours.project_rates enable row level security;
alter table hours.time_entries enable row level security;
alter table hours.invoice_counters enable row level security;
alter table hours.invoices enable row level security;
alter table hours.invoice_lines enable row level security;
alter table hours.line_sources enable row level security;
alter table hours.receipts enable row level security;
alter table hours.clockify_archives enable row level security;
alter table hours.clockify_records enable row level security;
revoke all on all tables in schema hours from public;
revoke all on all functions in schema hours from public;

-- Run after DDL: reservation checks may remain pending until commit.
do $$
declare
  account record;
begin
  for account in select owner, legacy_data from hours.workspace_accounts loop
    perform hours.seed_workspace(account.owner, account.legacy_data);
  end loop;
end
$$;

-- Keep the exact tokens and audiences. Only a portal grant's label is a
-- client UUID. Defer the FK so the previous Worker can reseed atomically.
alter table hours.grants add column portal_client_id uuid generated always as
  (case when kind='portal' then label::uuid end) stored;
alter table hours.grants add foreign key (owner, portal_client_id)
  references hours.clients (workspace_id, id) deferrable initially deferred;
