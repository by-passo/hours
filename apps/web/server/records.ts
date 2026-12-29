import { empty, requireValid, type Command, type Entry, type Workspace } from "../../../packages/contracts/index.ts";
import { standardName } from "../../../packages/billing/rates.ts";
import { fillImportedTasks } from "../../../packages/import/archive.ts";
import type { McpRead } from "../../../packages/mcp/index.ts";
import type { Query } from "./service.ts";

// Resolve the pilot membership only from Auth or the validated grant owner.
// Serialize mutations at a small identity row, not at the history document.
export async function openWorkspace(
  query: Query,
  owner: string,
  write: boolean,
  verifyCreation?: () => Promise<boolean>
) {
  if (verifyCreation) {
    const [created] = await query(
      "insert into hours.workspace_accounts(owner) values($1) on conflict do nothing returning owner",
      [owner]
    );
    if (created) {
      // A request authenticated before account deletion can wait behind it.
      requireValid(await verifyCreation(), "Account unavailable. Sign in again.");
      await query("select hours.seed_workspace($1,$2)", [owner, empty()]);
    }
  }
  const [row] = await query(
    `select s.version from hours.workspace_accounts a
     join hours.memberships m on m.workspace_id=a.owner and m.user_id=$1 and m.role='owner'
     join hours.workspace_settings s on s.workspace_id=a.owner
     where a.owner=$1 ${write ? "for update of a, s" : ""}`,
    [owner]
  );
  requireValid(row, "Workspace unavailable.");
  return String(row.version);
}

function normalize(w: Workspace) {
  if (w.clockify) {
    fillImportedTasks(w);
    for (const project of w.projects) {
      // Early imports used source-branded names containing a private price.
      for (const rate of project.rates) {
        if (/^Clockify · [A-Z]{3} \d+\.\d{2}$/.test(rate.name)) rate.name = standardName(project.rates);
      }
    }
  }
  return w;
}

// The catalog includes archive metadata, not the original time logs. Recover
// only the task names needed by this window or reservation change. Otherwise
// releasing an old draft could advance a blank entry past the recovery rule.
async function normalizeScoped(query: Query, owner: string, w: Workspace) {
  if (w.clockify) {
    const ids = w.entries.filter((e) => !e.memo).map((e) => e.id);
    if (ids.length) {
      const [row] = await query(
        `select jsonb_agg(source) as logs from hours.clockify_records where workspace_id=$1
           and kind='time' and source ? 'task' and source->>'id' in (
             select value from jsonb_array_elements_text($2::jsonb->'ids')
           )`,
        [owner, { ids }]
      );
      w.clockify.time = (row.logs ?? []) as typeof w.clockify.time;
    }
  }
  return normalize(w);
}

// Full snapshots are for initial/changed member views, restore and imports.
// Read the version in the same statement so a poll cannot label old data new.
export async function snapshot(query: Query, owner: string) {
  const [row] = await query(
    "select version, hours.workspace_snapshot(workspace_id) as data from hours.workspace_settings where workspace_id=$1",
    [owner]
  );
  requireValid(row?.data, "Workspace unavailable.");
  return { workspace: normalize(row.data as Workspace), version: String(row.version) };
}

const catalog = `
  select s.settings || jsonb_build_object('theme', u.theme,
    'clients', coalesce((select jsonb_agg(record order by position) from hours.client_records
      where workspace_id=$1), '[]'),
    'projects', coalesce((select jsonb_agg(record order by position) from hours.project_records
      where workspace_id=$1), '[]')
  ) || case when a.metadata is null then '{}'::jsonb else jsonb_build_object('clockify', a.metadata) end as data
  from hours.workspace_settings s join hours.user_preferences u using (workspace_id)
  left join hours.clockify_archives a using (workspace_id)
  where s.workspace_id=$1 and u.user_id=$1`;

type Tracking = Extract<
  Command,
  { action: "start_timer" | "switch_timer" | "stop_timer" | "add_entry" | "edit_entry" }
>;

// The domain transition only needs the requested project, the current timer
// and intervals which could collide. A switch must include the old project too.
async function trackingRecords(query: Query, owner: string, command: Tracking, now: number) {
  const input = command.input;
  const [row] = await query(
    `with relevant as (
       select * from hours.entry_records where workspace_id=$1 and
         (stopped is null or id=$2 or (stopped>$3 and ($4::bigint is null or started<$4)))
     )
     select coalesce((select jsonb_agg(record order by position) from relevant), '[]') as entries,
       coalesce((select jsonb_agg(record) from hours.project_records where workspace_id=$1
         and (id=$5 or id in (select project_id from relevant where stopped is null))), '[]') as projects`,
    [
      owner,
      "id" in input ? input.id : null,
      "start" in input ? input.start : now,
      "end" in input ? input.end : null,
      "project" in input ? input.project : null
    ]
  );
  return { ...empty(), entries: row.entries as Entry[], projects: row.projects as Workspace["projects"] };
}

export async function commandRecords(query: Query, owner: string, command: Command, now: number) {
  switch (command.action) {
    case "import_clockify":
    case "confirm_unbilled":
    case "restore_workspace":
      return (await snapshot(query, owner)).workspace;
    case "start_timer":
    case "switch_timer":
    case "stop_timer":
    case "add_entry":
    case "edit_entry":
      return trackingRecords(query, owner, command, now);
  }
  const [row] = await query(catalog, [owner]);
  const w = { ...empty(), ...(row.data as Partial<Workspace>) };
  switch (command.action) {
    case "save_invoice_draft":
    case "discard_draft":
    case "issue_invoice":
    case "record_payment": {
      const draft = command.action === "save_invoice_draft";
      const invoice = draft ? command.input.draft?.id : command.input.id;
      const receipt = command.action === "record_payment" ? command.input : undefined;
      // Include all previous reservations, even when the edited selection is
      // empty for a particular project. Payment references span all clients.
      const [billing] = await query(
        `select
           (select jsonb_agg(record order by position) from hours.invoice_records
            where workspace_id=$1 and (id=$2 or id in (
              select invoice_id from hours.receipts where workspace_id=$1 and method=$3 and reference=$4
            ))) as invoices,
           (select jsonb_agg(record order by position) from hours.entry_records
            where workspace_id=$1 and $3::text is null and (invoice_id=$2 or id in (
              select value::uuid from jsonb_array_elements_text($5::jsonb->'ids')
            ))) as entries,
           (select jsonb_object_agg(month, sequence) from hours.invoice_counters where workspace_id=$1) as counters,
           (select jsonb_agg(source) from hours.clockify_records
            where workspace_id=$1 and kind='invoices' and $6::boolean) as archived`,
        [
          owner,
          invoice ?? null,
          receipt?.method ?? null,
          receipt?.reference ?? null,
          { ids: draft ? command.input.entries.map((e) => e.id) : [] },
          command.action === "issue_invoice"
        ]
      );
      w.invoices = (billing.invoices ?? []) as Workspace["invoices"];
      w.entries = (billing.entries ?? []) as Entry[];
      w.counters = (billing.counters ?? {}) as Workspace["counters"];
      if (w.clockify && billing.archived) w.clockify.invoices = billing.archived as typeof w.clockify.invoices;
    }
  }
  return normalizeScoped(query, owner, w);
}

function settings(w: Workspace) {
  const { issuer, setupRevision, profile, billingProfile, invoiceDescriptions } = w;
  return { issuer, setupRevision, profile, billingProfile, invoiceDescriptions };
}

// Transitions mutate records in place. Keep only the original revisions, not
// a second serialized workspace. Imported clients/projects can lack revisions.
function revisions(records: { id: string; revision?: number }[]) {
  const before = new Map(records.map(({ id, revision }) => [id, revision ?? 0]));
  return ({ id, revision }: { id: string; revision?: number }) => before.get(id) !== (revision ?? 0);
}

export function collectChanges(w: Workspace) {
  const client = revisions(w.clients);
  const project = revisions(w.projects);
  const entry = revisions(w.entries);
  const invoice = revisions(w.invoices);
  const previousSettings = JSON.stringify(settings(w));
  const theme = w.theme.revision;
  const counters = { ...w.counters };
  return (command: Command) => {
    const clients = w.clients.filter(client);
    const projects = w.projects.filter(project);
    const entries = w.entries.filter(entry);
    const invoices = w.invoices.filter(invoice);
    const changedCounters = Object.entries(w.counters).filter(([month, number]) => counters[month] !== number);
    const archive = ["import_clockify", "confirm_unbilled", "restore_workspace"].includes(command.action);
    return {
      ...(previousSettings !== JSON.stringify(settings(w)) && { settings: settings(w) }),
      ...(theme !== w.theme.revision && { theme: w.theme }),
      ...(clients.length && { clients }),
      ...(projects.length && { projects }),
      ...(entries.length && { entries, prepend: !archive }),
      ...(invoices.length && { invoices }),
      ...(changedCounters.length && { counters: Object.fromEntries(changedCounters) }),
      ...(archive && w.clockify && { clockify: w.clockify }),
      ...(command.action === "discard_draft" && { discard: command.input.id })
    };
  };
}

export async function extensionRecords(
  query: Query,
  owner: string,
  history?: { from: number; until: number },
  monday?: number
) {
  const [row] = await query(
    `with catalog as (${catalog})
     select data, exists(select from hours.time_entries where workspace_id=$1 and started<$2) as earlier,
       (select jsonb_agg(record order by started desc) from (
         select record, started from hours.entry_records where workspace_id=$1 and
           (stopped is null or (($2::bigint is null or stopped>$2) and ($3::bigint is null or started<$3)))
         order by stopped is null desc, started desc limit $4
       ) scoped) as entries from catalog`,
    [owner, history?.from ?? monday ?? null, history?.until ?? null, !history && monday === undefined ? 21 : null]
  );
  const w = await normalizeScoped(query, owner, {
    ...empty(),
    ...(row.data as Partial<Workspace>),
    entries: (row.entries ?? []) as Entry[]
  });
  return { w, hasEarlier: row.earlier === true };
}

export async function mcpRecords(query: Query, owner: string, scope: McpRead) {
  if (scope.name === "get_timer") {
    const [row] = await query("select record from hours.entry_records where workspace_id=$1 and stopped is null", [
      owner
    ]);
    return { ...empty(), entries: row ? [row.record as Entry] : [] };
  }
  if (scope.name !== "get_billing_summary") {
    const [key, view] = {
      list_clients: ["clients", "client_records"],
      list_projects: ["projects", "project_records"],
      list_time_entries: ["entries", "entry_records"],
      list_invoices: ["invoices", "invoice_records"]
    }[scope.name];
    const [row] = await query(
      `select (select metadata from hours.clockify_archives where workspace_id=$1) as archive,
         (select jsonb_agg(record order by position) from (
           select record, position from hours.${view} where workspace_id=$1 order by position limit $2 offset $3
         ) page) as records`,
      [owner, scope.limit, scope.offset]
    );
    return normalize({ ...empty(), clockify: row.archive as Workspace["clockify"], [key]: row.records ?? [] });
  }
  const [row] = await query(
    `select
       (select jsonb_agg(record) from hours.client_records where workspace_id=$1 and id=$2) as clients,
       (select jsonb_agg(record) from hours.project_records where workspace_id=$1 and client_id=$2) as projects,
       (select jsonb_agg(e.record) from hours.entry_records e join hours.projects p
          on p.workspace_id=e.workspace_id and p.id=e.project_id
        where e.workspace_id=$1 and p.client_id=$2 and e.stopped is not null and e.billable and e.invoice_id is null) as entries,
       (select jsonb_agg(record) from hours.invoice_records where workspace_id=$1 and client_id=$2) as invoices`,
    [owner, scope.client]
  );
  return {
    ...empty(),
    clients: (row.clients ?? []) as Workspace["clients"],
    projects: (row.projects ?? []) as Workspace["projects"],
    entries: (row.entries ?? []) as Entry[],
    invoices: (row.invoices ?? []) as Workspace["invoices"]
  };
}
