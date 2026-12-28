-- Keep private provider documents out of the workspace JSON, operation
-- results, client projections and routine tracker refreshes.
create table hours.clockify_invoice_pdfs (
  owner uuid not null references hours.workspaces(owner) on delete cascade,
  workspace_id text not null,
  invoice_id text not null,
  content bytea not null check (octet_length(content) between 1 and 4194304),
  primary key (owner, workspace_id, invoice_id)
);
alter table hours.clockify_invoice_pdfs enable row level security;
revoke all on hours.clockify_invoice_pdfs from public;
