import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";
import { billing } from "../packages/billing/index.ts";
import { portalData } from "../packages/billing/portal.ts";
import { digest } from "../packages/contracts/digest.ts";
import { empty, type Workspace } from "../packages/contracts/index.ts";
import { exportWorkspace } from "../packages/import/workspace.ts";
import { readPortal } from "../apps/web/server/portal.ts";
import { extensionRecords, openWorkspace, snapshot } from "../apps/web/server/records.ts";
import { execute, type Database, type Query } from "../apps/web/server/service.ts";

const pg = new PGlite();
const db: Database = (fn) =>
  pg.transaction((tx) => fn(async (sql, args) => (await tx.query<Record<string, unknown>>(sql, args)).rows));
const query: Query = async (sql, args) => (await pg.query<Record<string, unknown>>(sql, args)).rows;
const migration = (file: string) => readFile(`supabase/migrations/${file}.sql`, "utf8");
const owner = crypto.randomUUID();
const other = crypto.randomUUID();
const client = crypto.randomUUID();
const project = crypto.randomUUID();
const rate = crypto.randomUUID();
const origin = "https://hours.example";
const replay = crypto.randomUUID();
const permission = crypto.randomUUID();

function pilot(): Workspace {
  const w = empty();
  w.profile = { name: "Test" };
  w.issuer = { name: "Test", zone: "UTC", prefix: "TEST" };
  w.clients.push({ id: client, name: "Client", currency: "USD", address: "Office" });
  w.projects.push({
    id: project,
    name: "Project",
    color: "#eeeeee",
    budget: null,
    client,
    rates: [
      { id: crypto.randomUUID(), name: "Current", price: 9900 },
      { id: rate, name: "Historical", price: 1800 }
    ]
  });
  const now = 1704067200;
  for (const start of [100, 5000]) {
    const entry = {
      id: crypto.randomUUID(),
      revision: 1,
      project,
      rate,
      start,
      end: start + 3600,
      memo: "",
      billable: true
    };
    w.entries.push(entry);
    billing(
      w,
      {
        action: "save_invoice_draft",
        input: {
          client,
          description: "Work",
          entries: [{ id: entry.id, revision: 1 }],
          due: "2024-01-31",
          instructions: "Manual"
        }
      },
      now
    );
  }
  const issued = w.invoices[1];
  billing(w, { action: "issue_invoice", input: { id: issued.id, revision: 1 } }, now);
  billing(
    w,
    {
      action: "record_payment",
      input: {
        id: issued.id,
        revision: 2,
        method: "Transfer",
        reference: "one",
        currency: "USD",
        date: "2024-01-01",
        amount: 400
      }
    },
    now
  );
  // Original invoices had neither entryIds nor public line descriptions.
  delete issued.lines[0].entryIds;
  delete issued.lines[0].description;
  w.clockify = {
    source: "Imported",
    account: { workspaceId: "test", userId: "user" },
    projects: [],
    time: [],
    invoices: [
      {
        kind: "invoices",
        line: 1,
        sourceId: "previous",
        number: "INV-999",
        client: "Client",
        currency: "USD",
        issued: "2023-01-01",
        total: 500,
        balance: 0,
        status: "PAID"
      }
    ],
    batches: [{ id: crypto.randomUUID(), created: now, projects: 0, time: 0, invoices: 1, skipped: 0 }]
  };
  return w;
}

const original = pilot();
const running = {
  id: crypto.randomUUID(),
  revision: 1,
  project,
  rate,
  billable: true,
  memo: "",
  start: 10000,
  end: null
};
async function createPilotSchema(database: PGlite) {
  for (const file of ["001_hours", "002_jsonb_shapes", "003_extension_devices", "004_clockify_invoice_pdfs"]) {
    await database.exec(await migration(file));
  }
}

beforeAll(async () => {
  await createPilotSchema(pg);
  // Restoring a file to another owner legitimately duplicates every record ID.
  await query("insert into hours.workspaces values ($1,$2), ($3,$4)", [
    owner,
    original,
    other,
    { ...original, entries: [running, ...original.entries] }
  ]);
  await query("insert into hours.clockify_invoice_pdfs values ($1,'test','previous',decode('010203','hex'))", [owner]);
  await query(
    `insert into hours.grants(owner,kind,audience,label,tools,digest,expires)
     values ($1,'portal',$2,$3,'["project_progress"]',$4,now() + interval '1 hour')`,
    [owner, origin, client, permission]
  );
  await query(
    `insert into hours.operations(owner,operation,application,action,digest,result)
     values ($1,$2,'web','set_theme',$3,'{"mode":"light","revision":1}')`,
    [owner, replay, await digest(JSON.stringify(["web", "set_theme", { mode: "light", revision: 0 }]))]
  );
  const sql = await migration("005_relational_workspace");
  await pg.transaction((tx) => tx.exec(sql));
});
afterAll(() => pg.close());

test("an unrecognized historical field aborts the whole upgrade, including the table rename", async () => {
  const copy = new PGlite();
  try {
    await createPilotSchema(copy);
    const broken = { ...empty(), projects: [{ ...original.projects[0], client: null, rates: [] }] };
    const entry = { ...running, rate: null, billable: false, unknownField: "do not lose" };
    const doc = { ...broken, entries: [entry] };
    await copy.query("insert into hours.workspaces values ($1,$2), ($3,$4)", [owner, original, other, doc]);
    const sql = await migration("005_relational_workspace");
    await expect(copy.transaction((tx) => tx.exec(sql))).rejects.toThrow(/reconciliation/);
    expect((await copy.query("select data from hours.workspaces where owner=$1", [owner])).rows).toEqual([
      { data: original }
    ]);
    expect((await copy.query("select data from hours.workspaces where owner=$1", [other])).rows).toEqual([
      { data: doc }
    ]);
    expect((await copy.query("select to_regclass('hours.time_entries') as relation")).rows).toEqual([
      { relation: null }
    ]);
  } finally {
    await copy.close();
  }
});

test("004 to 005 preserves exports, order, historical invoices, payments, grants, files and replay results", async () => {
  const { workspace } = await snapshot(query, owner);
  expect(workspace).toEqual(original);
  expect(JSON.parse(exportWorkspace(workspace)).workspace).toEqual(original);
  expect((await snapshot(query, other)).workspace.entries).toEqual([running, ...original.entries]);
  expect(
    await query("select encode(content,'hex') as bytes from hours.clockify_invoice_pdfs where owner=$1", [owner])
  ).toEqual([{ bytes: "010203" }]);
  expect(await readPortal(query, permission, origin)).toEqual(
    portalData(original, client, Math.floor(Date.now() / 1000), true)
  );
  await db(async (q) => {
    await openWorkspace(q, owner, true);
    const saved = await execute(q, owner, "web", "set_theme", { mode: "light", revision: 0 }, replay);
    expect(saved.result).toEqual({ mode: "light", revision: 1 });
  });
  await query("select hours.seed_workspace($1,$2)", [owner, original]);
  expect((await snapshot(query, owner)).workspace).toEqual(original);
});

test("an old Worker can resume after a new write, but neither a stale update nor reseed can erase it", async () => {
  const id = crypto.randomUUID();
  await query("insert into hours.workspaces values($1,$2) on conflict do nothing returning owner", [id, original]);
  const [before] = await query("select data from hours.workspaces where owner=$1 for update", [id]);
  await db(async (q) => {
    await openWorkspace(q, id, true);
    await execute(q, id, "web", "start_timer", { project, rate, billable: true, memo: "" }, crypto.randomUUID());
  });
  await expect(
    query("update hours.workspaces set data=$2 where owner=$1", [id, before.data as Workspace])
  ).rejects.toThrow(/Stale workspace/);
  await expect(query("select hours.seed_workspace($1,$2)", [id, original])).rejects.toThrow(/reconciliation/);
  const [later] = await query("select data from hours.workspaces where owner=$1 for update", [id]);
  const doc = later.data as Workspace;
  expect(doc.entries[0].end).toBeNull();
  doc.theme = { mode: "dark", revision: 1 };
  await query("update hours.workspaces set data=$2 where owner=$1", [id, doc]);
  expect((await snapshot(query, id)).workspace).toEqual({ ...original, theme: doc.theme, entries: doc.entries });
  await query("delete from hours.operations where owner=$1", [id]);
  await query("delete from hours.workspaces where owner=$1", [id]);
  expect(await query("select id from hours.time_entries where workspace_id=$1", [id])).toEqual([]);
});

test("the side panel and a released reservation recover an untouched legacy task without reading every log", async () => {
  const id = crypto.randomUUID();
  const w = structuredClone(original);
  const entry = w.entries[1];
  const history = w.clockify!;
  history.batches[0].time = 1;
  history.time.push({
    id: entry.id,
    kind: "time",
    batch: history.batches[0].id,
    revision: 2,
    line: 2,
    sourceId: "archived-session",
    client: "Client",
    project: "Project",
    currency: "USD",
    start: entry.start,
    end: entry.end!,
    seconds: 3600,
    billable: true,
    billing: "unbilled",
    confirmed: true,
    price: 1800,
    memo: "",
    task: "Planning"
  });
  await query("insert into hours.workspaces values ($1,$2)", [id, w]);
  const panel = await extensionRecords(query, id, { from: entry.start, until: entry.end! });
  expect(panel.w.entries.map((t) => t.memo)).toEqual(["Planning"]);
  await db(async (q) => {
    await openWorkspace(q, id, true);
    await execute(q, id, "web", "discard_draft", { id: entry.invoice, revision: 1 }, crypto.randomUUID());
  });
  const { workspace } = await snapshot(query, id);
  expect(workspace.entries[1]).toMatchObject({ memo: "Planning", revision: 3 });
  expect(workspace.entries[1].invoice).toBeUndefined();
});

test("foreign owner and project references, extra timers and mismatched line reservations fail in Postgres", async () => {
  const id = crypto.randomUUID();
  await query("insert into hours.workspaces values($1,$2)", [id, empty()]);
  await expect(
    query(
      `insert into hours.grants(owner,kind,audience,label,tools,digest,expires)
     values ($1,'portal',$2,$3,'[]',$4,now()+interval '1 hour')`,
      [id, origin, client, crypto.randomUUID()]
    )
  ).rejects.toThrow(/foreign key/);
  await expect(query("select hours.write_records($1,$2)", [id, { entries: [running] }])).rejects.toThrow(/foreign key/);
  const personal = {
    id: crypto.randomUUID(),
    name: "Personal",
    client: null,
    rates: [],
    budget: null,
    color: "#aaaaaa"
  };
  await expect(
    query("select hours.write_records($1,$2)", [
      owner,
      {
        projects: [personal],
        entries: [{ ...running, project: personal.id }]
      }
    ])
  ).rejects.toThrow(/foreign key/);
  await expect(
    query("select hours.write_records($1,$2)", [
      other,
      {
        entries: [{ ...running, id: crypto.randomUUID() }]
      }
    ])
  ).rejects.toThrow(/one_running_timer/);
  await expect(
    query("update hours.time_entries set invoice_id=null where workspace_id=$1 and id=$2", [
      owner,
      original.entries[1].id
    ])
  ).rejects.toThrow(/foreign key/);
  expect((await snapshot(query, owner)).workspace).toEqual(original);
});

test("read access to the private schema alone cannot expose records through views or functions", async () => {
  await pg.exec(`create role migration_reader;
    grant usage on schema hours to migration_reader;
    grant select on all tables in schema hours to migration_reader;
    set role migration_reader`);
  try {
    for (const table of ["workspace_accounts", "invoice_records", "entry_records", "clockify_records", "receipts"]) {
      expect(await query(`select * from hours.${table}`)).toEqual([]);
    }
    await expect(query("select hours.workspace_snapshot($1)", [owner])).rejects.toThrow(/permission denied/);
    await expect(query("select hours.write_records($1,'{}')", [owner])).rejects.toThrow(/permission denied/);
  } finally {
    await pg.exec("reset role");
  }
});
