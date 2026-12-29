import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";
import { api } from "../apps/web/server/api.ts";
import type { Database, Query } from "../apps/web/server/service.ts";
import { digest } from "../packages/contracts/digest.ts";
import worker from "../apps/web/server/worker.ts";
import { lineAmount } from "../packages/billing/index.ts";
import { portalData } from "../packages/billing/portal.ts";
import { empty } from "../packages/contracts/index.ts";
import { exportWorkspace, readWorkspaceFile, restoreTarget } from "../packages/import/workspace.ts";

const pg = new PGlite();
const db: Database = (fn) =>
  pg.transaction((tx) => fn(async (sql, args) => (await tx.query<Record<string, unknown>>(sql, args)).rows));
beforeAll(async () => {
  const migrations = await readdir("supabase/migrations");
  for (const file of migrations.filter((name) => name.endsWith(".sql")).sort()) {
    await pg.exec(await readFile(`supabase/migrations/${file}`, "utf8"));
  }
});
afterAll(() => pg.close());
const origin = "https://hours.example";
const redirect_uri = "https://assistant.example/callback";
const config = {
  origin,
  clients: { example: redirect_uri },
  user: async (token: string) => (token ? { id: token } : null)
};
const call = (path: string, token: string, body: unknown) =>
  api(
    new Request(origin + path, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(body)
    }),
    db,
    config
  );
const member = (owner: string, action?: string, input?: unknown, operation = crypto.randomUUID()) =>
  call("/api/member", owner, { action, input, operation });
const grant = async (owner: string, input: unknown) => (await (await member(owner, "grant", input)).json()).token;
const rpc = (token: string, name: string, args: unknown) =>
  call("/mcp", token, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });

test("a local owner only grants member access; the deployed Worker still requires sign-in", async () => {
  const owner = crypto.randomUUID();
  const local = { ...config, user: async () => ({ id: owner }) };
  const post = (path: string) => new Request(origin + path, { method: "POST", body: "{}" });
  expect((await api(post("/api/member"), db, local)).status).toBe(200);
  for (const path of ["/api/portal", "/api/extension", "/mcp"]) {
    expect((await api(post(path), db, local)).status).toBe(401);
  }
  const hosted = await worker.fetch(post("/api/member"), {
    ORIGIN: origin,
    SUPABASE_URL: "https://supabase.example",
    SUPABASE_PUBLISHABLE_KEY: "",
    HYPERDRIVE: { connectionString: "" },
    ASSETS: { fetch: async () => new Response(null, { status: 404 }) }
  });
  expect(hosted.status).toBe(401);
});

test("portal refreshes read only the shared client snapshot, regardless of private archive size", async () => {
  const owner = crypto.randomUUID();
  const client = crypto.randomUUID();
  const other = crypto.randomUUID();
  const project = crypto.randomUUID();
  const rate = crypto.randomUUID();
  const w = empty();
  w.clients.push(
    { id: client, name: "Studio", currency: "USD", address: "" },
    { id: other, name: "Unrelated client", currency: "USD", address: "" }
  );
  w.projects.push({
    id: project,
    client,
    name: "Design",
    color: "#eeeeee",
    budget: null,
    rates: [{ id: rate, name: "Rate", price: 3000 }]
  });
  w.entries.push({
    id: crypto.randomUUID(),
    project,
    rate,
    start: 100,
    end: 3700,
    billable: true,
    memo: "Internal note",
    revision: 1
  });
  const archive = Array.from({ length: 1000 }, (_, i) => ({ id: String(i), memo: "Archive only ".repeat(30) }));
  await pg.query("insert into hours.workspaces values ($1,$2)", [
    owner,
    { ...w, clockify: { time: archive, invoices: [] } }
  ]);
  const refresh = async (token: string, progress: boolean) => {
    // Check the database boundary as well as the HTTP response. Filtering in
    // the Worker after parsing the archive still exhausts its CPU budget.
    const reads: string[] = [];
    const inspect: Query = async (sql, args) => {
      const { rows } = await pg.query<Record<string, unknown>>(sql, args);
      reads.push(JSON.stringify(rows));
      return rows;
    };
    const response = await api(
      new Request(origin + "/api/portal", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ client: other, progress: true })
      }),
      async () => {
        throw new Error("Portal reads must not leave a transaction open in the Worker.");
      },
      config,
      inspect
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toEqual(
      JSON.parse(JSON.stringify(portalData(w, client, Math.floor(Date.now() / 1000), progress)))
    );
    expect(reads).toHaveLength(1);
    expect(reads[0].length).toBeLessThan(2000);
    expect(reads[0]).not.toMatch(/Archive only|Unrelated client|Internal note/);
    if (!progress) expect(reads[0]).not.toContain("Design");
  };
  const first = await grant(owner, { kind: "portal", client });
  await refresh(first, false);
  await pg.query("update hours.grants set audience='https://other.example' where owner=$1", [owner]);
  expect((await call("/api/portal", first, {})).status).toBe(401);
  await pg.query("update hours.grants set audience=$2 where owner=$1", [owner, origin]);
  const shared = await grant(owner, { kind: "portal", client, progress: true });
  expect((await call("/api/portal", first, {})).status).toBe(401);
  await refresh(shared, true);
  await pg.query("update hours.grants set expires = now() where owner=$1", [owner]);
  expect((await call("/api/portal", shared, {})).status).toBe(401);
});

test("round only after adding exact seconds", () => {
  expect(lineAmount(3 * 3600 + 122, 2700)).toBe(8192);
  expect(lineAmount(1, 1800)).toBe(1);
});

test("current polls and timer commands skip history, stale clients recover the authoritative snapshot", async () => {
  const owner = crypto.randomUUID();
  const initial = await (
    await member(owner, "start_workspace", { name: "Studio", zone: "UTC", project: "Personal" })
  ).json();
  const project = initial.projects[0].id;
  const work = { project, rate: null, memo: "", billable: false };
  const before = await (await member(owner, "add_entry", { ...work, memo: "Older", start: 100, end: 200 })).json();
  const since = before.storageVersion;
  const operation = crypto.randomUUID();
  const inspect: Database = (fn) =>
    db((q) =>
      fn(async (sql, args) => {
        expect(sql).not.toMatch(/workspace_snapshot|hours\.workspaces\b|legacy_data|hours\.invoice|hours\.clockify/);
        const rows = await q(sql, args);
        expect(JSON.stringify([rows, args])).not.toContain("Older");
        return rows;
      })
    );
  const compact = async (body: object) => {
    const response = await api(
      new Request(origin + "/api/member", {
        method: "POST",
        headers: { Authorization: `Bearer ${owner}` },
        body: JSON.stringify(body)
      }),
      inspect,
      config
    );
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data).not.toHaveProperty("invoices");
    expect(data).not.toHaveProperty("entries");
    return data;
  };
  expect((await compact({ since })).changedEntries).toEqual([]);
  const command = { action: "start_timer", input: work, operation };
  const started = await compact({ since, ...command });
  expect(started.storageVersion).not.toBe(since);
  expect(started.changedEntries).toMatchObject([{ end: null, revision: 1 }]);
  const retried = await compact({ since: started.storageVersion, ...command });
  expect(retried.changedEntries).toEqual([]);
  expect(retried.storageVersion).toBe(started.storageVersion);
  const fresh = await (await call("/api/member", owner, { since, ...command })).json();
  expect(fresh.entries).toEqual([...started.changedEntries, ...before.entries]);
  expect(fresh.storageVersion).toBe(started.storageVersion);
  expect((await member(owner, "add_entry", { ...work, start: 199, end: 201 })).status).toBe(400);
  const [row] = (await pg.query("select legacy_data from hours.workspace_accounts where owner=$1", [owner])).rows;
  expect(row).toEqual({ legacy_data: null });
});

test("historical PDFs are immutable owner downloads, separate from workspace records and retries", async () => {
  const owner = crypto.randomUUID();
  const source = { source: "Archive", account: { workspaceId: "w", userId: "u" } };
  const invoice = {
    kind: "invoices",
    line: 1,
    sourceId: "bill",
    number: "PRE-1",
    client: "Example",
    currency: "USD",
    issued: "2024-01-01",
    total: 2500,
    balance: 0,
    status: "PAID"
  };
  const data = btoa("%PDF-1.7\n%private file\n%%EOF\n");
  const file = { sourceId: "bill", data };
  const input = { ...source, rows: [invoice], pdfs: [file] };
  const download = (id: string) => member(id, "download_invoice_pdf", "bill");
  const operation = crypto.randomUUID();
  const send = (args: unknown, key = crypto.randomUUID()) => member(owner, "import_clockify", args, key);
  for (const bad of [{ ...file, data: btoa("not a pdf") }, { ...file, sourceId: "wrong" }, file.data]) {
    expect((await send({ ...input, pdfs: [bad] })).status).toBe(400);
  }
  expect((await (await member(owner)).json()).clockify).toBeUndefined();
  expect((await send({ ...input, pdfs: [file, file] })).status).toBe(400);
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await send(input, operation);
    expect(result.status).toBe(200);
    const w = await result.json();
    expect(w.invoicePdfIds).toEqual(["bill"]);
    expect(w.clockify.invoices).toEqual([invoice]);
    expect(w.invoices).toEqual([]);
    expect(JSON.stringify(w)).not.toContain(data);
    expect(exportWorkspace(w)).not.toMatch(/invoicePdfIds|JVBER/);
  }
  expect((await send({ ...input, pdfs: [] }, operation)).status).toBe(400);
  const existing = { ...input, rows: [] };
  expect((await send({ ...existing, account: { workspaceId: "x", userId: "u" } })).status).toBe(400);
  expect((await send({ ...existing, pdfs: [{ ...file, data: btoa("%PDF-1.7\n%replacement\n%%EOF") }] })).status).toBe(
    200
  );
  const response = await download(owner);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toEqual({ data });
  const operations = await pg.query("select result from hours.operations where owner=$1", [owner]);
  expect(JSON.stringify(operations.rows)).not.toContain(data);
  const extension = await grant(owner, { kind: "extension" });
  const history = await call("/api/extension", extension, {});
  expect(history.status).toBe(200);
  expect(await history.text()).not.toMatch(/invoicePdfIds|JVBER/);
  expect((await download("")).status).toBe(401);
  const second = crypto.randomUUID();
  expect((await member(second, "import_clockify", existing)).status).toBe(400);
  await member(second, "import_clockify", { ...source, rows: [invoice] });
  expect((await download(second)).status).toBe(400);
  const backfilled = await (await member(second, "import_clockify", existing)).json();
  expect(backfilled.clockify.batches).toHaveLength(1);
  expect(backfilled.clockify.invoices).toEqual([invoice]);
  expect(backfilled.invoicePdfIds).toEqual(["bill"]);
  expect(await (await download(second)).json()).toEqual({ data });
});

test("configuration returns only a coarse country hint from the current Worker request", async () => {
  const env = {
    ORIGIN: origin,
    SUPABASE_URL: "https://supabase.example",
    SUPABASE_PUBLISHABLE_KEY: "",
    HYPERDRIVE: { connectionString: "" },
    ASSETS: { fetch: async () => new Response(null, { status: 404 }) }
  };
  const request = () => new Request(origin + "/api/config", { headers: { "CF-IPCountry": "FR" } });
  const hosted = await worker.fetch(Object.assign(request(), { cf: { country: "BR", city: "Unknown" } }), env);
  expect(await hosted.json()).toEqual({ clients: {}, country: "BR" });
  expect(hosted.headers.get("cache-control")).toBe("no-store");
  expect(await (await worker.fetch(request(), env)).json()).toEqual({ clients: {} });
});

const restore = (owner: string, input: unknown, operation = crypto.randomUUID()) =>
  api(
    new Request(origin + "/api/member", {
      method: "POST",
      headers: { Authorization: `Bearer ${owner}` },
      body: JSON.stringify({ action: "restore_workspace", input, operation })
    }),
    db,
    { ...config, user: async (id) => ({ id, email: "destination@example.test" }) }
  );

test("workspace restore copies records once, never the account, grants or operation history", async () => {
  const source = crypto.randomUUID();
  const destination = crypto.randomUUID();
  await member(source, "start_workspace", { name: "Example", zone: "UTC", context: { goal: "invoicing" } });
  await member(source, "set_issuer", { name: "Business", zone: "UTC" });
  const imported = await (
    await member(source, "import_clockify", {
      source: "History",
      account: { workspaceId: "source-workspace", userId: "source-user" },
      rows: [1, 2].map((line) => ({
        kind: "time",
        line,
        sourceId: `time-${line}`,
        client: "Client",
        project: "Work",
        currency: "USD",
        memo: "Private",
        billable: true,
        billing: "unbilled",
        confirmed: true,
        price: 3600,
        start: line * 3600,
        end: (line + 1) * 3600,
        seconds: 3600
      }))
    })
  ).json();
  const client = imported.clients[0].id;
  await grant(source, { kind: "portal", client });
  for (const entry of imported.entries) {
    await member(source, "save_invoice_draft", {
      client,
      entries: [{ id: entry.id, revision: entry.revision }],
      address: "Office",
      description: "Public",
      due: "2099-01-01",
      instructions: "Transfer"
    });
  }
  const [draft, bill] = (await (await member(source)).json()).invoices;
  const issued = await (await member(source, "issue_invoice", { id: bill.id, revision: bill.revision })).json();
  const invoice = issued.invoices[1];
  await member(source, "record_payment", {
    id: bill.id,
    revision: invoice.revision,
    date: invoice.issued,
    amount: 100,
    method: "Transfer",
    reference: "Receipt",
    currency: "USD"
  });
  const original = await (await member(source)).json();
  expect(original.grants).toHaveLength(1);
  const file = readWorkspaceFile(exportWorkspace(original));
  expect(file.workspace.invoices[1].balance).toBe(3500);
  const input = { file, target: restoreTarget(empty()), confirm: true };
  const operation = crypto.randomUUID();
  const response = await restore(destination, input, operation);
  expect(response.status).toBe(200);
  const copy = await response.json();
  expect(copy).toMatchObject({
    accountId: destination,
    accountEmail: "destination@example.test",
    grants: [],
    activity: [{ action: "restore_workspace" }],
    profile: original.profile,
    issuer: original.issuer,
    clockify: original.clockify,
    counters: original.counters,
    invoices: original.invoices,
    projects: original.projects,
    clients: original.clients,
    entries: original.entries
  });
  expect((await restore(destination, input, operation)).status).toBe(200);
  expect((await restore(destination, input)).status).toBe(400);
  const second = await (await member(destination, "issue_invoice", { id: draft.id, revision: draft.revision })).json();
  expect(second.invoices[0].number).toMatch(/-002$/);
  expect((await (await restore(destination, input, operation)).json()).invoices).toEqual(second.invoices);
  expect((await (await member(source)).json()).invoices).toEqual(original.invoices);
  const ledger = await pg.query("select result from hours.operations where owner=$1 and operation=$2", [
    destination,
    operation
  ]);
  expect(ledger.rows).toEqual([{ result: { restored: true } }]);
});

test("workspace restore fails closed on stale setup, occupied accounts, active grants and invalid files", async () => {
  const owner = crypto.randomUUID();
  const data = { ...empty(), profile: { name: "Imported" } };
  const file = readWorkspaceFile(exportWorkspace(data));
  const input = { file, target: restoreTarget(empty()), confirm: true };
  expect((await member(owner, "restore_workspace", input)).status).toBe(400);
  expect((await call("/api/member", "", { action: "restore_workspace", input })).status).toBe(401);
  expect((await restore(owner, { ...input, confirm: false })).status).toBe(400);
  expect((await restore(owner, { ...input, file: { ...file, version: 2 } })).status).toBe(400);
  for (const change of [{ grants: [] }, { accountId: owner }, { issuer: { ...data.issuer, zone: "Invalid/Zone" } }]) {
    expect((await restore(owner, { ...input, file: { ...file, workspace: { ...data, ...change } } })).status).toBe(400);
  }
  const fresh = await (await member(owner)).json();
  expect(fresh.activity).toEqual([]);
  expect(fresh.profile).toBeUndefined();
  const shell = await (await member(owner, "start_workspace", { name: "Current", zone: "UTC" })).json();
  expect((await restore(owner, input)).status).toBe(400);
  const approved = { ...input, target: restoreTarget(shell) };
  const extension = await grant(owner, { kind: "extension" });
  expect(
    (
      await call("/api/extension", extension, {
        action: "restore_workspace",
        input: approved,
        operation: crypto.randomUUID()
      })
    ).status
  ).toBe(400);
  expect((await restore(owner, approved)).status).toBe(400);
  const connected = await (await member(owner)).json();
  await member(owner, "revoke", connected.grants[0].id);
  expect((await restore(owner, approved)).status).toBe(200);
  const after = await (await member(owner, "create_client", { name: "Existing", address: "", currency: "USD" })).json();
  expect((await restore(owner, { ...input, target: restoreTarget(after) })).status).toBe(400);
  expect(await (await member(owner)).json()).toMatchObject({ profile: data.profile, clients: after.clients });
});

test("a session crossing weeks is billed once in the period where it started", async () => {
  const owner = crypto.randomUUID();
  await member(owner, "start_workspace", {
    name: "Test",
    zone: "UTC",
    client: "Client",
    project: "Project",
    currency: "USD",
    price: 6000
  });
  await member(owner, "set_issuer", { name: "Test", zone: "UTC" });
  const w = await (await member(owner)).json();
  const start = Date.parse("2024-01-07T23:50:00Z") / 1000;
  const end = Date.parse("2024-01-08T00:20:00Z") / 1000;
  const added = await (
    await member(owner, "add_entry", {
      project: w.projects[0].id,
      rate: w.projects[0].rates[0].id,
      memo: "Private",
      billable: true,
      start,
      end
    })
  ).json();
  const entry = added.entries[0];
  const base = {
    client: w.clients[0].id,
    address: "Office",
    description: "Work",
    due: "2099-01-01",
    instructions: "Transfer",
    entries: [{ id: entry.id, revision: entry.revision, description: "Work" }]
  };
  const later = { ...base, from: "2024-01-08", through: "2024-01-14" };
  const earlier = { ...base, from: "2024-01-01", through: "2024-01-07" };
  expect((await member(owner, "save_invoice_draft", later)).status).toBe(400);
  const saved = await member(owner, "save_invoice_draft", earlier);
  expect(saved.status).toBe(200);
  const state = await saved.json();
  expect(state.invoices[0]).toMatchObject({
    from: earlier.from,
    through: earlier.through,
    total: 3000,
    lines: [{ seconds: 1800, amount: 3000 }]
  });
  expect(state.entries[0]).toMatchObject({ start, end, invoice: state.invoices[0].id });
  const reserved = { ...base, entries: [{ ...base.entries[0], revision: state.entries[0].revision }] };
  expect(
    (await member(owner, "save_invoice_draft", { ...reserved, from: earlier.from, through: earlier.through })).status
  ).toBe(400);
  expect((await member(owner, "issue_invoice", { id: state.invoices[0].id, revision: 1 })).status).toBe(200);
});

test("autosaved work stays private and unnumbered until payment details and link review are complete", async () => {
  const owner = crypto.randomUUID();
  const setup = await member(owner, "start_workspace", {
    name: "Workspace",
    zone: "UTC",
    client: "Client",
    project: "Design",
    currency: "USD",
    price: 6000
  });
  const { clients, projects } = await setup.json();
  const client = clients[0].id;
  await member(owner, "set_issuer", { name: "Issuer", zone: "UTC" });
  const portal = await grant(owner, { kind: "portal", client });
  const work = await member(owner, "add_entry", {
    project: projects[0].id,
    rate: projects[0].rates[0].id,
    start: 100,
    end: 3700,
    memo: "Private",
    billable: true
  });
  const [entry] = (await work.json()).entries;
  const input = {
    client,
    entries: [{ id: entry.id, revision: entry.revision }],
    address: "",
    description: "",
    instructions: "",
    due: "2099-01-01"
  };
  const operation = crypto.randomUUID();
  const save = () => member(owner, "save_invoice_draft", input, operation);
  expect((await save()).status).toBe(200);
  const first = await (await save()).json();
  expect(first.invoices).toHaveLength(1);
  expect(first.savedDraft).toMatchObject({ id: first.invoices[0].id, revision: 1 });
  expect(first.entries[0].invoice).toBe(first.savedDraft.id);
  expect(first.counters).toEqual({});
  expect(readWorkspaceFile(exportWorkspace(first)).workspace.invoices[0]).toEqual(first.invoices[0]);
  expect((await member(owner, "issue_invoice", first.savedDraft)).status).toBe(400);
  const draft = {
    ...input,
    draft: first.savedDraft,
    address: "Office",
    description: "Web design",
    entries: [{ id: entry.id, revision: first.entries[0].revision }]
  };
  const partial = await (await member(owner, "save_invoice_draft", draft)).json();
  expect((await member(owner, "issue_invoice", partial.savedDraft)).status).toBe(400);
  const complete = { ...draft, draft: partial.savedDraft, instructions: "https://pay.example.test/invoice" };
  const flagged = await (await member(owner, "save_invoice_draft", { ...complete, checkLinks: true })).json();
  expect(readWorkspaceFile(exportWorkspace(flagged)).workspace.invoices[0].checkLinks).toBe(true);
  expect((await member(owner, "issue_invoice", flagged.savedDraft)).status).toBe(400);
  expect((await (await call("/api/portal", portal, {})).json()).invoices).toEqual([]);
  expect((await member(owner, "save_invoice_draft", complete)).status).toBe(400);
  const ready = await (await member(owner, "save_invoice_draft", { ...complete, draft: flagged.savedDraft })).json();
  const issued = await (await member(owner, "issue_invoice", ready.savedDraft)).json();
  expect(issued.invoices).toHaveLength(1);
  expect(issued.invoices[0].number).toMatch(/-001$/);
});

test("a poll authenticated before deletion cannot recreate a missing workspace", async () => {
  const owner = crypto.randomUUID();
  let verified = false;
  const response = await api(new Request(origin + "/api/member", { method: "POST", body: "{}" }), db, {
    ...config,
    user: async () => {
      if (verified) return null;
      verified = true;
      return { id: owner, email: "sample@example.test" };
    }
  });
  expect(response.status).toBe(400);
  expect((await pg.query("select owner from hours.workspaces where owner=$1", [owner])).rows).toEqual([]);
});

test("deletion requires the signed-in owner, erases only their account and invalidates all grants", async () => {
  const owner = crypto.randomUUID();
  const other = crypto.randomUUID();
  const email = "test-owner@example.test";
  // Model just the Auth columns the transaction touches, never a live account.
  await pg.exec("create schema auth; create table auth.users(id uuid primary key,email text not null)");
  await pg.query("insert into auth.users values ($1,$2),($3,'other@example.test')", [owner, email, other]);
  await member(owner, "start_workspace", { name: "Test", zone: "UTC", project: "Studying" });
  await member(other, "start_workspace", { name: "Other", zone: "UTC" });
  await pg.query("insert into hours.clockify_invoice_pdfs values ($1, 'w', 'bill', decode($2, 'base64'))", [
    owner,
    btoa("%PDF-1.7\n%%EOF")
  ]);
  const extension = await grant(owner, { kind: "extension" });
  const confirmation = { email, confirmation: "DELETE" };
  const remove = (input: unknown, token = owner) =>
    api(
      new Request(origin + "/api/member", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: "delete_account", input })
      }),
      db,
      { ...config, user: async (key) => (key === owner ? { id: owner, email } : null) }
    );
  expect((await member(owner, "delete_account", confirmation)).status).toBe(400);
  expect((await remove(confirmation, extension)).status).toBe(401);
  expect((await remove({ ...confirmation, owner: other })).status).toBe(400);
  expect((await remove({ ...confirmation, email: "other@example.test" })).status).toBe(400);
  expect((await remove({ ...confirmation, confirmation: "" })).status).toBe(400);
  const w = await (await member(owner)).json();
  await member(owner, "start_timer", { project: w.projects[0].id, rate: null, memo: "", billable: false });
  expect((await remove(confirmation)).status).toBe(400);
  await pg.query("delete from hours.time_entries where workspace_id=$1", [owner]);
  const client = crypto.randomUUID();
  await pg.query(
    "insert into hours.clients (workspace_id,id,position,name,currency,details) values ($1,$2,1,'Client','USD','{}')",
    [owner, client]
  );
  await pg.query(
    `insert into hours.invoices values ($1,gen_random_uuid(),1,$2,'USD',1,'ISSUED-001',current_date,100,100,'{}')`,
    [owner, client]
  );
  expect((await remove(confirmation)).status).toBe(400);
  await pg.query("delete from hours.invoices where workspace_id=$1", [owner]);
  // A failed identity deletion must roll back workspace changes as well.
  await pg.query("update auth.users set email='changed@example.test' where id=$1", [owner]);
  expect((await remove(confirmation)).status).toBe(400);
  expect((await pg.query("select owner from hours.clockify_invoice_pdfs where owner=$1", [owner])).rows).toHaveLength(
    1
  );
  expect((await call("/api/extension", extension, {})).status).toBe(200);
  await pg.query("update auth.users set email=$2 where id=$1", [owner, email]);
  expect(await (await remove(confirmation)).json()).toEqual({ deleted: true });
  expect((await call("/api/extension", extension, {})).status).toBe(401);
  for (const table of ["grants", "operations", "clockify_invoice_pdfs", "workspaces"]) {
    expect((await pg.query(`select owner from hours.${table} where owner=$1`, [owner])).rows).toEqual([]);
  }
  expect((await pg.query("select id from auth.users")).rows).toEqual([{ id: other }]);
  expect(await (await member(other)).json()).toMatchObject({ profile: { name: "Other" } });
});

test("setup can stop after workspace details or create a personal project without fake billing data", async () => {
  const base = { name: "Studio", zone: "America/Sao_Paulo" };
  const blank = crypto.randomUUID();
  const skipped = await member(blank, "start_workspace", base);
  expect(skipped.status).toBe(200);
  expect(await skipped.json()).toMatchObject({
    profile: { name: base.name },
    issuer: { name: "", zone: base.zone },
    clients: [],
    projects: []
  });
  const owner = crypto.randomUUID();
  const setup = { ...base, project: "Studying" };
  expect((await member(owner, "start_workspace", { ...setup, price: 2500, currency: "USD" })).status).toBe(400);
  const result = await member(owner, "start_workspace", setup);
  expect(result.status).toBe(200);
  const { projects, clients } = await result.json();
  expect(clients).toEqual([]);
  expect(projects).toMatchObject([{ name: "Studying", client: null, rates: [], billableByDefault: false }]);
  const project = projects[0].id;
  const input = { project, start: 100, end: 500, memo: "Math", billable: false, rate: null };
  expect((await member(owner, "add_entry", { ...input, billable: true })).status).toBe(400);
  expect((await member(owner, "add_rate", { project, name: "First", price: 4500 })).status).toBe(400);
  const data = await (await member(owner, "add_entry", input)).json();
  expect(data.entries).toMatchObject([input]);
  const token = await grant(owner, { kind: "extension" });
  const popup = await (await call("/api/extension", token, {})).json();
  expect(popup.projects[0]).toMatchObject({ billableByDefault: false, rates: [] });
  expect(popup.projects[0]).not.toHaveProperty("client");
  expect(popup.projects[0]).not.toHaveProperty("price");
  const timer = { project, rate: null, billable: false, memo: "Study" };
  expect(
    (await call("/api/extension", token, { action: "start_timer", input: timer, operation: crypto.randomUUID() }))
      .status
  ).toBe(200);
});

test("a client project can start unpriced, later accept a rate and still default to non-billable", async () => {
  const owner = crypto.randomUUID();
  const input = { name: "Studio", zone: "UTC", project: "Trial", client: "Example" };
  const res = await member(owner, "start_workspace", input);
  expect(res.status).toBe(200);
  const { projects, clients } = await res.json();
  const project = projects[0].id;
  expect(projects[0]).toMatchObject({ client: clients[0].id, billableByDefault: false, rates: [] });
  expect(clients[0].currency).toBeNull();
  const row = { project, rate: null, memo: "Research", start: 500, end: 600, billable: false };
  expect((await member(owner, "add_entry", row)).status).toBe(200);
  const rate = { project, name: "Standard", price: 5000 };
  expect((await member(owner, "add_rate", rate)).status).toBe(400);
  const w = await (await member(owner, "add_rate", { ...rate, currency: "GBP" })).json();
  expect(w.clients[0].currency).toBe("GBP");
  expect(w.projects[0].billableByDefault).toBe(false);
  expect(w.entries[0]).toMatchObject({ rate: null, billable: false });
  expect(
    (
      await member(owner, "add_entry", {
        ...row,
        start: 700,
        end: 800,
        billable: true,
        rate: w.projects[0].rates[0].id
      })
    ).status
  ).toBe(200);
  expect((await member(owner, "add_rate", { ...rate, name: "Other", currency: "EUR" })).status).toBe(400);
});

test("a name-only client has no billing details and can set a currency once", async () => {
  const owner = crypto.randomUUID();
  const create = { name: "Volunteer", currency: null, address: "" };
  const operation = crypto.randomUUID();
  const send = () => member(owner, "create_client", create, operation);
  expect((await send()).status).toBe(200);
  const { clients } = await (await send()).json();
  expect(clients).toEqual([{ ...create, id: expect.any(String), revision: 1 }]);
  const bill = { ...clients[0], currency: "EUR", terms: 7 };
  expect((await member(owner, "update_client", bill)).status).toBe(400);
  const enable = { ...bill, enableBilling: true };
  expect((await member(owner, "update_client", enable)).status).toBe(200);
  expect((await member(owner, "update_client", enable)).status).toBe(400);
  expect((await member(owner, "update_client", { ...enable, revision: 2, currency: "USD" })).status).toBe(400);
  for (const currency of [null, "USD"])
    expect((await member(owner, "update_client", { ...bill, revision: 2, currency })).status).toBe(400);
  expect((await (await member(owner)).json()).clients).toEqual([{ ...bill, revision: 2 }]);
});

test("issuing remembers only a single project's public description, separate from drafts and issued copies", async () => {
  const owner = crypto.randomUUID();
  const created = await (
    await member(owner, "start_workspace", {
      name: "Studio",
      zone: "UTC",
      client: "Customer",
      project: "Alpha",
      currency: "USD",
      price: 1500
    })
  ).json();
  await member(owner, "set_issuer", { name: "Studio", zone: "UTC" });
  const client = created.clients[0].id;
  const project = created.projects[0].id;
  const portal = await grant(owner, { kind: "portal", client });
  async function add(start: number) {
    const w = await (
      await member(owner, "add_entry", {
        project,
        rate: created.projects[0].rates[0].id,
        memo: "Private memo",
        start,
        end: start + 3600,
        billable: true
      })
    ).json();
    return w.entries.find((row: { start: number }) => row.start === start).id;
  }
  const parts = [
    "Maintenance for ",
    { field: "project" },
    " · ",
    { field: "client", visible: false },
    " · ",
    { field: "time" }
  ];
  const input = {
    client,
    entries: [{ id: await add(100), revision: 1 }],
    address: "Office",
    description: "Maintenance for Alpha · 01:00:00",
    descriptionParts: parts,
    instructions: "This payment only",
    note: "One-time note",
    due: "2024-12-31",
    issueDate: "2024-12-10"
  };
  const saved = await (await member(owner, "save_invoice_draft", input)).json();
  expect(saved.invoiceDescriptions).toBeUndefined();
  const first = { id: saved.invoices[0].id, revision: 1 };
  const operation = crypto.randomUUID();
  const issueFirst = () => member(owner, "issue_invoice", first, operation);
  const issued = await (await issueFirst()).json();
  expect(issued.invoiceDescriptions).toEqual({ [project]: parts });
  expect(issued.invoices[0].descriptionParts).toBeUndefined();
  expect(await (await call("/api/portal", portal, {})).text()).not.toMatch(/invoiceDescriptions|descriptionParts/);
  expect(readWorkspaceFile(exportWorkspace(issued)).workspace.invoiceDescriptions).toEqual({ [project]: parts });
  expect(() => exportWorkspace({ ...issued, invoiceDescriptions: { [crypto.randomUUID()]: parts } })).toThrow();
  const next = await (
    await member(owner, "save_invoice_draft", {
      ...input,
      entries: [{ id: await add(4000), revision: 1 }],
      description: "Replacement text",
      descriptionParts: ["Unreviewed", { field: "time" }],
      issueDate: "2024-12-01"
    })
  ).json();
  expect(next.invoiceDescriptions).toEqual(issued.invoiceDescriptions);
  await member(owner, "issue_invoice", { id: next.invoices[0].id, revision: 1 });
  const replay = await (await issueFirst()).json();
  expect(replay.invoiceDescriptions).toEqual({ [project]: ["Replacement text"] });
  expect(replay.invoices[1]).toEqual(issued.invoices[0]);
  expect((await (await member(crypto.randomUUID())).json()).invoiceDescriptions).toBeUndefined();
});

test("client profiles are owner-scoped replacements, with immutable currency and replay-safe renames", async () => {
  const owner = crypto.randomUUID();
  const base = { name: "Studio", currency: "BRL", address: "Office" };
  const profile = {
    ...base,
    country: "Brasil",
    contact: "Contact",
    email: "contact@example.test",
    language: "Português",
    terms: 0,
    methods: ["Pix", "Bank transfer"]
  };
  for (const invalid of [
    { currency: null },
    { currency: undefined },
    { id: crypto.randomUUID() },
    { accountId: owner },
    { email: "not an email" },
    { terms: -1 },
    { terms: 1.5 },
    { terms: 366 },
    { methods: [{ name: "Pix", account: "example" }] },
    { methods: ["https://example.test/pay"] }
  ])
    expect((await member(owner, "create_client", { ...profile, ...invalid })).status).toBe(400);
  const { clients } = await (await member(owner, "create_client", profile)).json();
  expect(clients).toMatchObject([profile]);
  const { id, revision } = clients[0];
  await member(owner, "create_client", { ...base, name: "Another" });
  const edit = { ...profile, name: "Renamed", id, revision, terms: 365, language: "English" };
  for (const invalid of [
    { name: "  ANOTHER  " },
    { currency: "EUR" },
    { currency: null },
    { owner },
    { revision: undefined }
  ])
    expect((await member(owner, "update_client", { ...edit, ...invalid })).status).toBe(400);
  expect((await member(crypto.randomUUID(), "update_client", edit)).status).toBe(400);
  const operation = crypto.randomUUID();
  const save = () => member(owner, "update_client", edit, operation);
  expect((await save()).status).toBe(200);
  const updated = await (await save()).json();
  expect(updated.clients[0]).toEqual({ ...edit, revision: revision + 1 });
  expect((await member(owner, "update_client", edit)).status).toBe(400);
  const clear = { ...base, id, revision: revision + 1 };
  expect((await member(owner, "update_client", clear, operation)).status).toBe(400);
  expect((await member(owner, "update_client", clear)).status).toBe(200);
  expect((await save()).status).toBe(200);
  const reloaded = await (await member(owner)).json();
  expect(reloaded.clients[0]).toEqual({ ...clear, revision: revision + 2 });
  expect(reloaded.clients[1]).toEqual(updated.clients[1]);
});

test("structured client addresses generate invoice text without changing issued snapshots", async () => {
  const owner = crypto.randomUUID();
  const address = {
    street: "  8160 S State St  ",
    unit: "Suite 200",
    district: "",
    city: "Midvale",
    region: "UT",
    postalCode: "84047"
  };
  const input = {
    name: "Client",
    currency: "USD",
    country: "United States",
    address: "Do not trust this stale representation",
    billingAddress: address
  };
  const created = await (await member(owner, "create_client", input)).json();
  expect(created.clients[0].address).toBe("8160 S State St\nSuite 200\nMidvale, UT 84047\nUnited States");
  expect(created.clients[0].billingAddress.street).toBe("8160 S State St");
  const id = created.clients[0].id;
  const original = {
    id: crypto.randomUUID(),
    revision: 1,
    client: id,
    currency: "USD",
    number: "OLD-1",
    issued: "2026-01-01",
    due: "2026-01-31",
    address: "Issued address must remain unchanged",
    description: "Work",
    instructions: "Transfer",
    total: 100,
    balance: 100,
    lines: [],
    receipts: []
  };
  await pg.query("select hours.write_records($1,$2)", [owner, { invoices: [original] }]);
  const edit = { ...input, id, revision: 1, billingAddress: { ...address, city: "New city" } };
  const operation = crypto.randomUUID();
  const saved = await (await member(owner, "update_client", edit, operation)).json();
  expect(saved.clients[0].address).toBe("8160 S State St\nSuite 200\nNew city, UT 84047\nUnited States");
  expect(saved.invoices[0]).toEqual(original);
  expect((await member(owner, "update_client", edit, operation)).status).toBe(200);
  expect((await member(owner, "update_client", edit)).status).toBe(400);
  expect((await member(crypto.randomUUID(), "update_client", edit)).status).toBe(400);
  expect(
    (
      await member(owner, "create_client", {
        ...input,
        name: "Invalid",
        billingAddress: { ...address, note: "private" }
      })
    ).status
  ).toBe(400);
  expect(
    (
      await member(owner, "create_client", {
        ...input,
        name: "Too long",
        billingAddress: {
          ...address,
          street: "x".repeat(160),
          unit: "x".repeat(160),
          district: "x".repeat(160),
          city: "x".repeat(160)
        }
      })
    ).status
  ).toBe(400);
});

test("onboarding answers persist across setup edits without changing existing work", async () => {
  const owner = crypto.randomUUID();
  const context = { teamSize: "2-9", industry: "design", discovery: "colleague", goal: "invoicing" };
  const input = { name: "Studio", zone: "UTC", context };
  for (const invalid of [
    { ...context, teamSize: "unlimited" },
    { ...context, goal: "payroll" },
    { ...context, email: "private@example.test" }
  ])
    expect((await member(owner, "start_workspace", { ...input, context: invalid })).status).toBe(400);
  const operation = crypto.randomUUID();
  const start = () => member(owner, "start_workspace", input, operation);
  const created = await (await start()).json();
  expect(created.profile.context).toEqual(context);
  expect((await start()).status).toBe(200);
  const edit = { name: "Renamed", zone: "UTC", revision: created.setupRevision ?? 0 };
  const updated = await (await member(owner, "upsert_setup", edit)).json();
  expect(updated.profile.context).toEqual(context);
  expect((await member(owner, "upsert_setup", { ...edit, context: {} })).status).toBe(400);
  const cleared = await (
    await member(owner, "upsert_setup", { ...edit, revision: updated.setupRevision, context: {} })
  ).json();
  expect(cleared.profile.context).toEqual({});
  expect(cleared.projects).toEqual(created.projects);
  expect(cleared.invoices).toEqual(created.invoices);
});

test("project settings persist independently of rates and historical time", async () => {
  const owner = crypto.randomUUID();
  const { clients } = await (
    await member(owner, "create_client", { name: "Studio", address: "", currency: "USD" })
  ).json();
  const client = clients[0].id;
  const fields = { name: "Design", budget: 7200, color: "#123abc" };
  const input = { ...fields, client, price: 4500, cost: 2300, cycle: "fortnightly", cycleAnchor: "2026-05-11" };
  for (const invalid of [
    { cycleAnchor: undefined },
    { cycleAnchor: "2026-02-29" },
    { cycle: "daily" },
    { cost: -1 },
    { cost: 2.5 },
    { budget: 1.5 },
    { owner },
    { id: crypto.randomUUID() }
  ])
    expect((await member(owner, "create_project", { ...input, ...invalid })).status).toBe(400);
  const { projects } = await (await member(owner, "create_project", input)).json();
  const { id, revision, rates } = projects[0];
  expect(projects[0]).toMatchObject({
    ...fields,
    client,
    cost: 2300,
    cycle: input.cycle,
    cycleAnchor: input.cycleAnchor
  });
  expect(rates).toMatchObject([{ price: input.price }]);
  await member(owner, "create_project", { ...fields, name: "Other", client, price: 4000 });
  const entry = { project: id, rate: rates[0].id, memo: "", billable: true, start: 100, end: 3700 };
  const before = await (await member(owner, "add_entry", entry)).json();
  expect(before.projects[1].cycle).toBe("weekly");
  const edit = {
    id,
    revision,
    name: "Review",
    color: "#ee00ff",
    budget: null,
    cycle: "monthly",
    billableByDefault: false
  };
  for (const invalid of [
    { client: null },
    { price: 1 },
    { rates: [] },
    { currency: "EUR" },
    { cycle: "fortnightly" },
    { cycle: undefined },
    { name: "other" },
    { accountId: owner }
  ])
    expect((await member(owner, "update_project", { ...edit, ...invalid })).status).toBe(400);
  expect((await member(crypto.randomUUID(), "update_project", edit)).status).toBe(400);
  const key = crypto.randomUUID();
  const save = () => member(owner, "update_project", edit, key);
  expect((await save()).status).toBe(200);
  expect((await save()).status).toBe(200);
  expect((await member(owner, "update_project", edit)).status).toBe(400);
  const w = await (await member(owner)).json();
  expect(w.projects[0]).toEqual({ ...edit, revision: revision + 1, client, rates });
  expect(w.entries).toEqual(before.entries);
  expect(w.invoices).toEqual([]);
  expect(w.setupRevision).toBe((before.setupRevision ?? 0) + 1);
});

test("legacy unpriced records start at revision zero; setting a first rate invalidates open editors", async () => {
  const owner = crypto.randomUUID();
  const client = { id: crypto.randomUUID(), name: "Client", currency: null, address: "" };
  const project = { id: crypto.randomUUID(), name: "Research", color: "#ffeedd", budget: null };
  const w = empty();
  w.clients.push(client);
  w.projects.push({ ...project, client: client.id, rates: [], billableByDefault: false });
  await pg.query("insert into hours.workspaces values($1,$2)", [owner, w]);
  const setup = {
    name: "Studio",
    zone: "UTC",
    client: client.name,
    clientId: client.id,
    project: project.name,
    projectId: project.id
  };
  const profile = { ...client, revision: 0, contact: "New contact" };
  expect((await member(owner, "update_client", { ...profile, currency: "USD" })).status).toBe(400);
  const saved = await (await member(owner, "update_client", profile)).json();
  expect(saved.clients[0]).toEqual({ ...profile, revision: 1 });
  expect((await member(owner, "upsert_setup", { ...setup, revision: 0 })).status).toBe(400);
  const edit = { ...project, revision: 0, cycle: "off" };
  expect((await member(owner, "update_project", { ...edit, cost: 100 })).status).toBe(400);
  expect((await member(owner, "update_project", { ...edit, billableByDefault: true })).status).toBe(400);
  const updated = await (await member(owner, "update_project", edit)).json();
  expect(updated.projects[0].revision).toBe(1);
  expect((await member(owner, "upsert_setup", { ...setup, revision: saved.setupRevision })).status).toBe(400);
  // A failed project must roll back its proposed first currency and revision.
  const invalid = {
    client: client.id,
    name: "Trial",
    color: project.color,
    budget: null,
    price: 2000,
    currency: "EUR",
    cycle: "fortnightly"
  };
  expect((await member(owner, "create_project", invalid)).status).toBe(400);
  const rate = { project: project.id, name: "Standard", price: 3000, currency: "GBP" };
  const priced = await (await member(owner, "add_rate", rate)).json();
  expect(priced.setupRevision).toBe(updated.setupRevision + 1);
  expect(priced.clients[0]).toEqual({ ...profile, revision: 2, currency: "GBP" });
  expect(priced.projects[0]).toMatchObject({ revision: 2, cycle: "off", billableByDefault: false });
  expect((await member(owner, "upsert_setup", { ...setup, revision: updated.setupRevision })).status).toBe(400);
  expect((await member(owner, "update_client", { ...priced.clients[0], revision: 1 })).status).toBe(400);
  expect((await member(owner, "update_project", { ...edit, revision: 1 })).status).toBe(400);
  const final = await (await member(owner, "update_project", { ...edit, cost: 0, revision: 2 })).json();
  expect(final.projects[0]).toMatchObject({ cost: 0, revision: 3, billableByDefault: false });
});

test("personal projects cannot have cycles, costs or billable defaults", async () => {
  const owner = crypto.randomUUID();
  const fields = { name: "Study", budget: null, color: "#abcdef" };
  const create = { ...fields, client: null };
  const { projects } = await (await member(owner, "create_project", create)).json();
  expect(projects[0].cycle).toBe("off");
  const edit = { ...fields, id: projects[0].id, revision: projects[0].revision, cycle: "off" };
  for (const invalid of [{ cycle: "weekly" }, { cost: 0 }, { billableByDefault: true }]) {
    expect((await member(owner, "create_project", { ...create, name: "Other", ...invalid })).status).toBe(400);
    expect((await member(owner, "update_project", { ...edit, ...invalid })).status).toBe(400);
  }
  expect((await member(owner, "update_project", { ...edit, budget: 9000 })).status).toBe(200);
});

test("first project setup commits once, without assuming a workspace name is a billing identity", async () => {
  const owner = crypto.randomUUID();
  const operation = crypto.randomUUID();
  const input = {
    name: "My workspace",
    zone: "America/Sao_Paulo",
    currency: "BRL",
    client: "Example",
    project: "Website",
    price: 3000
  };
  expect((await member(owner, "start_workspace", { ...input, zone: "Invalid" })).status).toBe(400);
  expect((await (await member(owner)).json()).clients).toEqual([]);
  const start = () => member(owner, "start_workspace", input, operation);
  expect((await start()).status).toBe(200);
  const w = await (await start()).json();
  expect(w).toMatchObject({
    profile: { name: input.name, currency: "BRL" },
    issuer: { name: "", prefix: "", zone: input.zone },
    clients: [{ name: input.client, address: "", currency: "BRL" }],
    projects: [{ name: input.project, client: w.clients[0].id, rates: [{ price: 3000 }] }]
  });
  expect((await member(owner, "start_workspace", input)).status).toBe(400);
  const existing = crypto.randomUUID();
  await member(existing, "set_issuer", { name: "Old workspace", zone: "UTC" });
  expect((await member(existing, "start_workspace", input)).status).toBe(400);
});

test("editing setup saves workspace and project defaults once, without repricing any time", async () => {
  const owner = crypto.randomUUID();
  const initial = { name: "Studio", zone: "UTC", project: "Design", client: "Example", price: 3000, currency: "USD" };
  const first = await (await member(owner, "start_workspace", initial)).json();
  const clientId = first.clients[0].id;
  const projectId = first.projects[0].id;
  const rate = first.projects[0].rates[0];
  await member(owner, "set_issuer", { name: "Printed name", prefix: "PRINT", zone: "UTC" });
  const entry = { project: projectId, rate: rate.id, memo: "Work", billable: true, start: 100, end: 3700 };
  const before = await (await member(owner, "add_entry", entry)).json();
  const key = crypto.randomUUID();
  const edit = {
    ...initial,
    name: "New studio",
    zone: "Europe/London",
    client: "Renamed client",
    project: "Redesign",
    price: 4500,
    clientId,
    projectId,
    revision: before.setupRevision ?? 0
  };
  const save = () => member(owner, "upsert_setup", edit, key);
  expect((await save()).status).toBe(200);
  const w = await (await save()).json();
  expect(w.issuer).toEqual({ name: "Printed name", prefix: "PRINT", zone: "Europe/London" });
  expect(w.profile).toMatchObject({ name: edit.name, currency: "USD" });
  expect(w.clients).toEqual([{ ...first.clients[0], name: edit.client, revision: first.clients[0].revision + 1 }]);
  expect(w.projects).toHaveLength(1);
  expect(w.projects[0]).toMatchObject({
    id: projectId,
    revision: first.projects[0].revision + 1,
    name: edit.project,
    client: clientId,
    rates: [{ price: 4500 }, rate]
  });
  expect(w.entries).toEqual(before.entries);
  expect((await member(owner, "update_client", first.clients[0])).status).toBe(400);
  const { id, revision, name, color, budget, cycle } = first.projects[0];
  expect((await member(owner, "update_project", { id, revision, name, color, budget, cycle })).status).toBe(400);
  expect((await member(owner, "upsert_setup", edit)).status).toBe(400);
  const reset = await (await member(owner, "upsert_setup", { ...edit, price: 3000, revision: w.setupRevision })).json();
  expect(reset.projects[0].rates).toEqual([rate, w.projects[0].rates[0]]);
  const off = await (
    await member(owner, "upsert_setup", {
      ...edit,
      price: undefined,
      currency: undefined,
      revision: reset.setupRevision
    })
  ).json();
  expect(off.projects[0]).toEqual({
    ...reset.projects[0],
    revision: reset.projects[0].revision + 1,
    billableByDefault: false
  });
  expect(off.entries).toEqual(before.entries);
  expect(off.clients).toEqual(w.clients);
});

test("a setup edit preserves issued identities, running rates, history and grants", async () => {
  const owner = crypto.randomUUID();
  const base = { name: "Studio", zone: "UTC", client: "Customer", project: "Original", currency: "USD", price: 5000 };
  const w = await (await member(owner, "start_workspace", base)).json();
  await member(owner, "set_issuer", { name: "Issuer", zone: base.zone });
  const client = w.clients[0].id;
  const project = w.projects[0];
  const work = { project: project.id, rate: project.rates[0].id, memo: "", billable: true };
  const { entries } = await (await member(owner, "add_entry", { ...work, start: 100, end: 3700 })).json();
  const { invoices } = await (
    await member(owner, "save_invoice_draft", {
      client,
      description: "Services",
      instructions: "Transfer",
      address: "Office",
      due: "2099-01-01",
      entries: [{ id: entries[0].id, revision: 1 }]
    })
  ).json();
  await member(owner, "issue_invoice", { id: invoices[0].id, revision: 1 });
  const portal = await grant(owner, { kind: "portal", client });
  const before = await (await member(owner, "start_timer", work)).json();
  expect(before.invoices[0].number).toBeTruthy();
  const change = { ...base, projectId: project.id, clientId: client, client: "New name", price: 6500, revision: 0 };
  const stale = await member(owner, "upsert_setup", { ...change, theme: { mode: "light", revision: 1 } });
  expect(stale.status).toBe(400);
  const result = await member(owner, "upsert_setup", { ...change, theme: { mode: "dark", revision: 0 } });
  expect(result.status).toBe(200);
  const saved = await result.json();
  expect(saved.theme).toEqual({ mode: "dark", revision: 1 });
  expect(saved.entries).toEqual(before.entries);
  expect(saved.counters).toEqual(before.counters);
  expect(saved.invoices).toEqual(before.invoices);
  expect(saved.projects[0].rates[0].price).toBe(6500);
  expect(saved.clients[0].name).toBe("New name");
  const updated = await (
    await member(owner, "update_client", {
      ...saved.clients[0],
      name: "Another name",
      address: "New office",
      contact: "Private"
    })
  ).json();
  expect(updated.invoices).toEqual(before.invoices);
  const published = await (await call("/api/portal", portal, {})).json();
  expect(published.invoices[0]).toMatchObject({ recipient: "Customer", total: 5000 });
  expect(JSON.stringify(published)).not.toMatch(/New office|Private/);
});

test("setup edits require explicit targets, can add to a skipped setup, and leave skipped records alone", async () => {
  const owner = crypto.randomUUID();
  const base = { name: "Studio", zone: "UTC" };
  const update = (input: unknown) => member(owner, "upsert_setup", input);
  expect((await update({ ...base, revision: 0 })).status).toBe(400);
  await member(owner, "start_workspace", base);
  const initial = { ...base, project: "Demo", client: "Client", revision: 0 };
  const created = await (await update(initial)).json();
  const clientId = created.clients[0].id;
  const projectId = created.projects[0].id;
  const change = { ...initial, revision: created.setupRevision };
  for (const invalid of [
    change,
    { ...change, clientId },
    { ...change, projectId, client: undefined },
    { ...change, clientId: crypto.randomUUID() },
    { ...change, projectId: crypto.randomUUID(), clientId },
    { ...change, projectId, clientId, price: 1500 },
    { ...change, clientId, project: undefined }
  ])
    expect((await update(invalid)).status).toBe(400);
  const extra = await (
    await update({ ...change, clientId, project: "Another project", price: 1500, currency: "EUR" })
  ).json();
  expect(extra.clients).toHaveLength(1);
  expect(extra.projects).toHaveLength(2);
  expect(extra.projects[1].client).toBe(clientId);
  const next = { ...change, clientId, projectId, currency: "GBP", price: 1000, revision: extra.setupRevision };
  expect((await update(next)).status).toBe(400);
  const skipped = await (await update({ ...base, name: "Another studio", revision: extra.setupRevision })).json();
  expect(skipped.clients).toEqual(extra.clients);
  expect(skipped.projects).toEqual(extra.projects);
  const personal = await (await update({ ...base, project: "Studying", revision: skipped.setupRevision })).json();
  expect(personal.projects[2]).toMatchObject({ client: null, rates: [], name: "Studying" });
  expect(personal.clients).toEqual(extra.clients);
  await member(owner, "set_issuer", { name: "Studio", zone: "America/Sao_Paulo" });
  expect((await update({ ...base, revision: personal.setupRevision })).status).toBe(400);
  const extension = await grant(owner, { kind: "extension" });
  expect(
    (await call("/api/extension", extension, { action: "upsert_setup", input: base, operation: crypto.randomUUID() }))
      .status
  ).toBe(400);
});

test("two invoices from Clockify stay separate, survive retries and freeze public details", async () => {
  const owner = crypto.randomUUID();
  await member(owner, "set_issuer", { name: "Test Studio", zone: "UTC" });
  const time = {
    kind: "time",
    client: "Client A",
    project: "Work",
    memo: "Internal",
    person: "Test",
    currency: "USD",
    billable: true,
    billing: "unknown",
    confirmed: true
  };
  const rows = [
    { ...time, line: 2, start: 1704067200, end: 1704078122, seconds: 10922, price: 2700 },
    { ...time, line: 3, start: 1704078122, end: 1704079922, seconds: 1800, price: 3000 },
    { ...time, line: 4, start: 1704672000, end: 1704673800, seconds: 1800, price: 3000 }
  ];
  const imported = await member(owner, "import_clockify", {
    source: "Original",
    account: { workspaceId: "workspace", userId: "user" },
    rows: rows.map((row) => ({ ...row, sourceId: `entry-${row.line}` }))
  });
  expect(imported.status).toBe(200);
  const { clients, entries: work } = await imported.json();
  function source(start: number, description: string) {
    const { id, revision } = work.find((e: { start: number }) => e.start === start);
    return { id, revision, description };
  }
  const client = clients[0].id;
  const portal = await grant(owner, { kind: "portal", client });
  const published = async () => (await (await call("/api/portal", portal, {})).json()).invoices;
  const draft = {
    client,
    address: "Example address",
    description: "Consulting",
    due: "2099-01-01",
    instructions: "Manual payment\nInclude the invoice number",
    instructionLanguage: "pt",
    issuerDetails: "Test Street",
    note: "Thank you",
    from: "2024-01-01",
    through: "2024-01-07",
    entries: [source(rows[0].start, "Implementation"), source(rows[1].start, "Design")]
  };
  const save = (input: unknown, key?: ReturnType<typeof crypto.randomUUID>) =>
    member(owner, "save_invoice_draft", input, key);
  expect((await save({ ...draft, through: "2023-12-01" })).status).toBe(400);
  expect((await save({ ...draft, instructions: `${origin}/portal#private` })).status).toBe(400);
  expect((await save({ ...draft, note: `${origin}/portal#private` })).status).toBe(400);
  expect((await save({ ...draft, description: `${origin}/portal#private` })).status).toBe(400);
  expect((await save({ ...draft, descriptionParts: [{ field: "memo" }] })).status).toBe(400);
  expect((await save({ ...draft, entries: [] })).status).toBe(400);
  expect((await save({ ...draft, entries: [{ ...draft.entries[0], amount: 1 }] })).status).toBe(400);
  const key = crypto.randomUUID();
  expect((await save(draft, key)).status).toBe(200);
  const { invoices, entries, counters } = await (await save(draft, key)).json();
  expect(invoices).toHaveLength(1);
  expect(entries).toHaveLength(3);
  expect(counters).toEqual({});
  const first = { id: invoices[0].id, revision: 1 };
  expect(invoices[0].total).toBe(9692);
  const edit = { ...draft, draft: first, entries: [{ ...draft.entries[0], revision: 2 }] };
  expect((await save(edit)).status).toBe(200);
  expect((await save(edit)).status).toBe(400);
  const second = { ...draft, from: "2024-01-08", through: "2024-01-14", entries: [source(rows[2].start, "Design")] };
  const { invoices: pending } = await (await save(second)).json();
  expect(pending).toHaveLength(2);
  expect(await published()).toEqual([]);
  expect((await member(owner, "issue_invoice", first)).status).toBe(400);
  const month = new Date().toISOString().slice(0, 7);
  const expectedNumber = `TEST-${month}-001`;
  expect(
    (await member(owner, "issue_invoice", { ...first, revision: 2, expectedNumber: `TEST-${month}-008` })).status
  ).toBe(400);
  const issueKey = crypto.randomUUID();
  const issue = () => member(owner, "issue_invoice", { ...first, revision: 2, expectedNumber }, issueKey);
  expect((await issue()).status).toBe(200);
  await issue();
  expect((await published()).length).toBe(1);
  expect((await save({ ...edit, draft: { ...first, revision: 3 } })).status).toBe(400);
  expect((await member(owner, "issue_invoice", { id: pending[0].id, revision: 1 })).status).toBe(200);
  await member(owner, "set_issuer", { name: "Different Name", zone: "UTC" });
  const visible = await published();
  expect(visible).toHaveLength(2);
  expect(JSON.stringify(visible)).not.toMatch(/Internal|clockify|Original/);
  expect(visible[0]).toMatchObject({
    number: expect.stringMatching(/^TEST-\d{4}-\d{2}-002$/),
    total: 1500,
    balance: 1500
  });
  expect(visible[1]).toMatchObject({
    issuer: "Test Studio",
    issuerDetails: "Test Street",
    recipient: "Client A",
    address: "Example address",
    number: expectedNumber,
    from: "2024-01-01",
    through: "2024-01-07",
    note: draft.note,
    instructions: draft.instructions,
    instructionLanguage: draft.instructionLanguage,
    lines: [{ description: "Implementation", amount: 8192 }],
    total: 8192,
    balance: 8192
  });
});

test("Clockify retries skip duplicates, keep prior bills private and require unbilled review", async () => {
  const owner = crypto.randomUUID();
  await member(owner, "set_issuer", { name: "Test", zone: "UTC" });
  const base = { client: "Example", currency: "USD", project: "Site" };
  const time = {
    ...base,
    kind: "time",
    line: 2,
    sourceId: "clockify-id",
    memo: "Private",
    billable: true,
    billing: "unknown",
    start: 100,
    end: 3700,
    seconds: 3600,
    price: 2700
  };
  const history = {
    kind: "invoices",
    sourceId: "invoice-id",
    client: "Example",
    currency: "USD",
    line: 2,
    number: "OLD-7",
    issued: "2024-01-01",
    status: "Partial",
    total: 10000,
    balance: 7500
  };
  const account = { workspaceId: "workspace", userId: "user" };
  const run = (rows: unknown[]) => member(owner, "import_clockify", { source: "Original", account, rows });
  const rows = [time, { ...base, kind: "projects", sourceId: "project-id", line: 2, price: 2700 }, history];
  expect((await member(owner, "import_clockify", { source: "Original", rows })).status).toBe(400);
  expect((await run([{ ...time, fileHash: "c".repeat(64) }])).status).toBe(400);
  expect((await run([{ ...time, sourceId: undefined }])).status).toBe(400);
  expect((await run([{ ...time, start: undefined, end: undefined }])).status).toBe(400);
  expect((await run(rows)).status).toBe(200);
  const data = await (await run(rows)).json();
  expect(data.entries).toHaveLength(0);
  expect(data.clockify.time).toHaveLength(1);
  expect(data.projects).toHaveLength(1);
  expect(data.invoices).toEqual([]);
  expect(data.clockify.invoices).toHaveLength(1);
  expect(data.clockify.invoices[0].balance).toBe(7500);
  const client = data.clients[0].id;
  const { id, revision } = data.clockify.time[0];
  const draft = {
    client,
    description: "Review",
    entries: [{ id, revision }],
    due: "2099-01-01",
    instructions: "Transfer",
    address: "Test"
  };
  expect((await member(owner, "save_invoice_draft", draft)).status).toBe(400);
  const token = await grant(owner, { kind: "portal", client });
  expect((await (await call("/api/portal", token, {})).json()).invoices).toEqual([]);
  expect((await run([{ ...time, price: 1200 }])).status).toBe(400);
  expect((await run([{ ...time, sourceId: "another", confirmed: true }])).status).toBe(400);
  expect(
    (await run([{ ...time, start: 4000, end: 7600, sourceId: "billed", billing: "billed", confirmed: true }])).status
  ).toBe(400);
  expect((await run([{ ...time, start: 4000, end: 7600, sourceId: "wrong-duration", seconds: 50 }])).status).toBe(400);
  const released = await member(owner, "confirm_unbilled", { entries: [{ id, revision }] });
  expect(released.status).toBe(200);
  expect((await member(owner, "save_invoice_draft", draft)).status).toBe(200);
  const after = await (await run(rows)).json();
  expect(after.entries).toHaveLength(1);
  expect(after.entries[0].invoice).toBeTruthy();
});

test("reviewed import choices preserve both originals and cannot override tracked time or a retry", async () => {
  const owner = crypto.randomUUID();
  const first = {
    kind: "time",
    sourceId: "one",
    line: 1,
    project: "Site",
    client: "Example",
    currency: "USD",
    billable: true,
    price: 5000,
    billing: "unknown",
    memo: "",
    start: 0,
    end: 632,
    seconds: 632,
    confirmed: true
  };
  const second = { ...first, sourceId: "two", line: 2, start: 600, end: 1200, seconds: 600, confirmed: false };
  const input = {
    source: "Studio",
    account: { workspaceId: "workspace", userId: "user" },
    rows: [first, second],
    reviewedOverlaps: ["one"]
  };
  const run = (data: unknown, operation = crypto.randomUUID()) => member(owner, "import_clockify", data, operation);
  expect((await run({ ...input, reviewedOverlaps: ["two"] })).status).toBe(400);
  expect(
    (await run({ ...input, reviewedOverlaps: ["one", "two"], rows: [first, { ...second, confirmed: true }] })).status
  ).toBe(400);
  expect((await (await member(owner)).json()).clockify).toBeUndefined();
  const operation = crypto.randomUUID();
  expect((await run(input, operation)).status).toBe(200);
  const replay = await (await run(input, operation)).json();
  expect(replay.entries).toMatchObject([{ start: 0, end: 632 }]);
  expect(replay.clockify.time).toMatchObject([first, second]);
  expect(replay.clockify.batches).toHaveLength(1);
  expect((await run({ ...input, rows: [second] }, operation)).status).toBe(400);
  expect((await run({ ...input, rows: [{ ...first, sourceId: "late" }], reviewedOverlaps: ["late"] })).status).toBe(
    400
  );
  const held = replay.clockify.time[1];
  expect(
    (await member(owner, "confirm_unbilled", { entries: [{ id: held.id, revision: held.revision }] })).status
  ).toBe(400);
  const pair = {
    ...input,
    rows: [first, { ...second, confirmed: true }],
    reviewedOverlaps: ["one", "two"],
    joinedOverlaps: [["one", "two"]]
  };
  const another = crypto.randomUUID();
  const retry = crypto.randomUUID();
  for (let i = 0; i < 2; i++) {
    const response = await member(another, "import_clockify", pair, retry);
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.entries).toMatchObject([
      { start: 0, end: 600 },
      { start: 600, end: 1200 }
    ]);
    expect(result.clockify.time).toMatchObject(pair.rows);
    expect(result.clockify.batches).toHaveLength(1);
  }
  expect((await (await member(owner)).json()).entries).toEqual(replay.entries);
});

test("editing a draft changes reservations atomically and keeps source details private", async () => {
  const owner = crypto.randomUUID();
  await member(owner, "set_issuer", { name: "Test", zone: "UTC" });
  const { clients } = await (
    await member(owner, "create_client", {
      name: "Example",
      currency: "USD",
      address: "Example address"
    })
  ).json();
  const client = clients[0].id;
  const { projects } = await (
    await member(owner, "create_project", {
      client,
      name: "Private project",
      color: "#eeeeee",
      budget: null,
      price: 2700
    })
  ).json();
  const entry = { project: projects[0].id, rate: projects[0].rates[0].id, memo: "Private memo", billable: true };
  for (const start of [3600, 7200]) await member(owner, "add_entry", { ...entry, start, end: start + 3600 });
  const { entries } = await (await member(owner)).json();
  const input = {
    client,
    instructions: "Transfer",
    description: "Consulting",
    due: "2099-01-01",
    entries: [{ id: entries[0].id, revision: 1 }]
  };
  const { invoices } = await (await member(owner, "save_invoice_draft", input)).json();
  const draft = { id: invoices[0].id, revision: 1 };
  const edit = { ...input, draft, entries: [{ id: entries[1].id, revision: 1, description: "Review" }] };
  expect(
    (await member(owner, "save_invoice_draft", { ...edit, entries: [...edit.entries, ...edit.entries] })).status
  ).toBe(400);
  expect((await (await member(owner)).json()).entries[0].invoice).toBe(draft.id);
  expect(
    (await member(owner, "save_invoice_draft", { ...edit, from: "2024-01-01", through: "2024-01-31" })).status
  ).toBe(400);
  const updated = await (await member(owner, "save_invoice_draft", edit)).json();
  expect(updated.entries[0].invoice).toBeUndefined();
  expect(updated.entries[1].invoice).toBe(draft.id);
  expect((await member(owner, "issue_invoice", { ...draft, revision: 2 })).status).toBe(200);
  const token = await grant(owner, { kind: "portal", client });
  const visible = await (await call("/api/portal", token, {})).json();
  expect(visible.invoices[0].lines[0].description).toBe("Review");
  expect(JSON.stringify(visible)).not.toContain(entries[1].id);
  expect(JSON.stringify(visible)).not.toContain("Private");
});

test("issuer prefixes follow the first word, not the time zone", async () => {
  const owner = crypto.randomUUID();
  const save = async (name: string, zone: string, prefix?: string) =>
    (await (await member(owner, "set_issuer", { name, zone, prefix })).json()).issuer;
  expect(await save("  Passo  works  ", "America/Sao_Paulo")).toEqual({
    name: "Passo  works",
    prefix: "PASSO",
    zone: "America/Sao_Paulo"
  });
  expect((await save("São-Paulo Labs", "UTC")).prefix).toBe("SAOPAULO");
  expect((await save("1234567890123456 Studio", "UTC")).prefix).toBe("123456789012345");
  expect((await save("株式会社", "UTC")).prefix).toBe("INV");
  await save("Example Studio", "UTC", "EX");
  expect((await save("Example Studio", "Europe/London")).prefix).toBe("EX");
  expect((await member(owner, "set_issuer", { name: "Example Studio", zone: "Not/A_Zone" })).status).toBe(400);
});

test("an owner cannot use another owner's project; disable and replay check current grants", async () => {
  const owner = crypto.randomUUID();
  const key = crypto.randomUUID();
  const fields = { name: "Example", address: "Address", currency: "USD" };
  const create = () => member(owner, "create_client", fields, key);
  await create();
  const { clients } = await (await create()).json();
  expect(clients).toHaveLength(1);
  expect((await member(owner, "create_client", { ...fields, name: "Other" }, key)).status).toBe(400);
  const project = { client: clients[0].id, name: "Test", price: 2700, color: "#111111", budget: null };
  expect((await member(crypto.randomUUID(), "create_project", project)).status).toBe(400);
  const { projects } = await (await member(owner, "create_project", project)).json();
  const ext = await grant(owner, { kind: "extension" });
  const operation = crypto.randomUUID();
  const start = {
    action: "start_timer",
    input: { project: projects[0].id, rate: projects[0].rates[0].id, memo: "Task", billable: true },
    operation
  };
  const send = () => call("/api/extension", ext, start);
  expect((await send()).status).toBe(200);
  const data = await (await send()).json();
  expect(data.entries).toHaveLength(1);
  expect(data.projects[0].rates[0]).not.toHaveProperty("price");
  expect((await call("/api/extension", ext, { ...start, operation: crypto.randomUUID() })).status).toBe(400);
  const { grants } = await (await member(owner)).json();
  await member(owner, "revoke", grants[0].id);
  expect((await send()).status).toBe(401);
});

async function mcpCode(owner: string, tools: string[]) {
  const verifier = crypto.randomUUID() + crypto.randomUUID();
  const code = await grant(owner, {
    kind: "mcp",
    client_id: "example",
    redirect_uri,
    code_challenge: await digest(verifier),
    tools
  });
  const exchange = (code_verifier: string) =>
    api(
      new Request(origin + "/token", {
        method: "POST",
        body: new URLSearchParams({
          code,
          code_verifier,
          client_id: "example",
          redirect_uri,
          resource: origin + "/mcp",
          grant_type: "authorization_code"
        })
      }),
      db,
      config
    );
  return { verifier, exchange };
}

test("MCP keeps existing create grants and redacts private data on reads, writes and replays", async () => {
  const owner = crypto.randomUUID();
  const { scopes_supported } = await (await call("/.well-known/oauth-protected-resource", "", {})).json();
  expect(scopes_supported).not.toContain("update_client");
  expect(scopes_supported).not.toContain("update_project");
  const { verifier, exchange } = await mcpCode(owner, [
    "list_clients",
    "list_projects",
    "create_client",
    "create_project"
  ]);
  const { access_token } = await (await exchange(verifier)).json();
  const list = await (await call("/mcp", access_token, { jsonrpc: "2.0", id: 2, method: "tools/list" })).json();
  const [, , createClient, createProject] = list.result.tools;
  expect(Object.keys(createClient.inputSchema.properties).sort()).toEqual(["address", "currency", "name", "operation"]);
  expect(Object.keys(createProject.inputSchema.properties).sort()).toEqual([
    "budget",
    "client",
    "color",
    "currency",
    "name",
    "operation",
    "price"
  ]);
  const invoke = async (tool: string, args: unknown) => (await rpc(access_token, tool, args)).json();
  const visible = async (tool: string, args: unknown) => {
    const { result } = await invoke(tool, args);
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
    return result.structuredContent.records;
  };
  const contact = {
    contact: "Private",
    email: "private@example.test",
    country: "Brasil",
    language: "Português",
    terms: 20,
    methods: ["Pix"]
  };
  const client = { name: "Client", currency: "USD", address: "Address", operation: crypto.randomUUID() };
  expect((await invoke("create_client", { ...client, ...contact })).error).toBeDefined();
  const created = await visible("create_client", client);
  expect(created).toEqual({ id: expect.any(String), name: client.name, currency: client.currency });
  const fields = { name: "Design", color: "#abcdef", budget: null };
  const create = { client: created.id, ...fields, price: 4000, operation: crypto.randomUUID() };
  expect((await invoke("create_project", { ...create, cost: 2500 })).error).toBeDefined();
  const project = await visible("create_project", create);
  expect(project).toEqual({
    ...fields,
    id: expect.any(String),
    client: created.id,
    billableByDefault: true,
    rates: [{ id: expect.any(String), name: "Standard", price: create.price }]
  });
  const w = await (await member(owner)).json();
  const profile = { ...w.clients[0], ...contact };
  const edit = { ...fields, id: project.id, revision: w.projects[0].revision, cycle: "monthly", cost: 2500 };
  expect((await invoke("update_client", { ...profile, operation: crypto.randomUUID() })).error).toBeDefined();
  expect((await invoke("update_project", { ...edit, operation: crypto.randomUUID() })).error).toBeDefined();
  expect((await member(owner, "update_client", profile)).status).toBe(200);
  const saved = await (await member(owner, "update_project", edit)).json();
  expect(await visible("list_clients", {})).toEqual([created]);
  expect(await visible("list_projects", {})).toEqual([project]);
  expect(await visible("list_clients", { offset: 1 })).toEqual([]);
  expect(await visible("list_projects", { offset: 1 })).toEqual([]);
  // Preserve the pre-editor input digests, even when a stored command result
  // contains more fields than the current grant allows.
  for (const [action, input, record] of [
    ["create_client", client, saved.clients[0]],
    ["create_project", create, saved.projects[0]]
  ]) {
    const { operation, ...original } = input;
    const { rows } = await pg.query(
      "update hours.operations set result=$3 where owner=$1 and operation=$2 returning digest",
      [owner, operation, record]
    );
    expect(rows).toEqual([{ digest: await digest(JSON.stringify([w.grants[0].id, action, original])) }]);
  }
  expect(await visible("create_client", client)).toEqual(created);
  expect(await visible("create_project", create)).toEqual(project);
});

test("PKCE tool grants, invoice locks, retries and private portal balances", async () => {
  const owner = crypto.randomUUID();
  await member(owner, "set_issuer", { name: "Example", prefix: "EX", zone: "UTC" });
  const { verifier, exchange } = await mcpCode(owner, ["get_billing_summary", "issue_invoice", "record_payment"]);
  expect((await exchange("bad")).status).toBe(400);
  const { access_token } = await (await exchange(verifier)).json();
  const discovery = await call("/mcp", access_token, { jsonrpc: "2.0", id: 2, method: "tools/list" });
  expect((await discovery.json()).result.tools.map((t: { name: string }) => t.name)).toEqual([
    "get_billing_summary",
    "issue_invoice",
    "record_payment"
  ]);
  expect((await exchange(verifier)).status).toBe(400);
  expect((await (await rpc(access_token, "get_timer", {})).json()).error).toBeDefined();
  const { clients } = await (
    await member(owner, "create_client", { name: "Client", currency: "USD", address: "Address" })
  ).json();
  const client = clients[0].id;
  const portal = await grant(owner, { kind: "portal", client });
  expect((await rpc(portal, "get_timer", {})).status).toBe(401);
  const view = async () => (await (await call("/api/portal", portal, {})).json()).invoices;
  const { projects } = await (
    await member(owner, "create_project", { client, name: "Test", price: 2700, color: "#eeeeee", budget: null })
  ).json();
  const { entries } = await (
    await member(owner, "add_entry", {
      project: projects[0].id,
      rate: projects[0].rates[0].id,
      memo: "Private",
      start: 100,
      end: 11022,
      billable: true
    })
  ).json();
  const draft = {
    client,
    entries: [{ id: entries[0].id, revision: 1 }],
    description: "Review",
    instructions: "Transfer",
    due: "2099-01-01"
  };
  const { invoices } = await (await member(owner, "save_invoice_draft", draft)).json();
  expect((await member(owner, "save_invoice_draft", draft)).status).toBe(400);
  expect(await view()).toEqual([]);
  const issue = { id: invoices[0].id, revision: 1, operation: crypto.randomUUID() };
  const execute = async (tool: string, input: unknown) =>
    (await (await rpc(access_token, tool, input)).json()).result?.structuredContent.records;
  expect(await execute("get_billing_summary", { client })).toMatchObject({
    issuedBalance: 0,
    privateDraftTotal: 8192,
    unreservedEstimate: 0
  });
  const result = await execute("issue_invoice", issue);
  expect(result.number).toMatch(/^EX-\d{4}-\d{2}-001$/);
  expect(await execute("issue_invoice", issue)).toEqual(result);
  const payment = {
    ...issue,
    revision: 2,
    operation: crypto.randomUUID(),
    amount: 1000,
    currency: "USD",
    method: "Bank",
    reference: "private-reference",
    date: new Date().toISOString().slice(0, 10)
  };
  expect(await execute("record_payment", { ...payment, amount: 9000 })).toBeUndefined();
  expect((await execute("record_payment", payment)).balance).toBe(7192);
  expect((await execute("record_payment", payment)).balance).toBe(7192);
  const visible = await view();
  expect(await execute("get_billing_summary", { client })).toMatchObject({
    issuedBalance: 7192,
    privateDraftTotal: 0,
    unreservedEstimate: 0
  });
  expect(visible[0].balance).toBe(7192);
  expect(JSON.stringify(visible)).not.toMatch(/Private|private-reference/);
  // A visitor cannot broaden the owner's grant by asking for another scope or client.
  const broaden = await (await call("/api/portal", portal, { client: "other", progress: true })).json();
  expect(broaden.client).toBe(client);
  expect(broaden.progress).toBeUndefined();
  const shared = await grant(owner, { kind: "portal", client, progress: true });
  expect((await call("/api/portal", portal, {})).status).toBe(401);
  const preview = await (await call("/api/portal", shared, {})).json();
  expect(preview.progress.projects).toMatchObject([
    { name: "Test", tasks: [{ description: "Review", seconds: 10922 }], estimate: { amount: 0 } }
  ]);
  expect(JSON.stringify(preview)).not.toMatch(/Private|private-reference|entryIds|clockify/);
  const { grants } = await (await member(owner)).json();
  await member(owner, "revoke", grants.find((g: { kind: string }) => g.kind === "portal").id);
  expect((await call("/api/portal", shared, {})).status).toBe(401);
});

test("invoice layout, workspace address and provider links survive issue and restore without publishing private fields", async () => {
  const owner = crypto.randomUUID();
  const setup = await (
    await member(owner, "start_workspace", {
      name: "Workspace",
      zone: "UTC",
      client: "Client",
      project: "Design",
      currency: "USD",
      price: 1800
    })
  ).json();
  await member(owner, "set_issuer", { name: "Issuer", zone: "UTC" });
  const profile = {
    revision: 0,
    address: "",
    country: "Brazil",
    billingAddress: { street: "Studio", unit: "", district: "", city: "Example", region: "", postalCode: "" }
  };
  const operation = crypto.randomUUID();
  for (let i = 0; i < 2; i++) {
    const saved = await (await member(owner, "set_billing_address", profile, operation)).json();
    expect(saved.billingProfile).toMatchObject({ revision: 1, address: "Studio\nExample\nBrazil" });
  }
  expect((await member(owner, "set_billing_address", profile)).status).toBe(400);
  expect((await (await member(crypto.randomUUID())).json()).billingProfile).toBeUndefined();
  const client = setup.clients[0].id;
  const project = setup.projects[0];
  for (const start of [3600, 7200]) {
    await member(owner, "add_entry", {
      project: project.id,
      rate: project.rates[0].id,
      memo: "Private memo",
      billable: true,
      start,
      end: start + 1
    });
  }
  const token = await grant(owner, { kind: "portal", client });
  const visible = async () => (await (await call("/api/portal", token, {})).json()).invoices;
  const workspace = await (await member(owner)).json();
  const ids = workspace.entries.map((entry: { id: string }) => entry.id) as string[];
  const rows = ids.map((id) => ({ id, seconds: 1, label: "Design", tags: "Hidden annotation" }));
  const display = {
    mode: "detailed",
    primary: "project",
    fields: ["project", "task", "description", "tags", "date", "user"].map((field) => ({
      field,
      visible: field === "project"
    })),
    rows
  };
  const link = {
    kind: "payment",
    provider: "Example Pay",
    template: "Pay online\n{link}",
    url: "https://pay.example.test/one",
    color: "#e79523"
  };
  const draft = {
    client,
    address: "Client office",
    issuerDetails: workspace.billingProfile.address,
    description: "Services",
    entries: ids.map((id) => ({ id, revision: 1 })),
    display,
    issueDate: "2024-02-29",
    due: "2024-03-10",
    order: ["note", "work", "instructions"],
    instructions: "",
    paymentLinks: [{ ...link, hidden: true, url: "https://pay.example.test/hidden" }, link],
    instructionIndex: 1
  };
  const save = (override: object) => member(owner, "save_invoice_draft", { ...draft, ...override });
  for (const wrong of [[rows[0]], [rows[0], rows[0]], [rows[0], { ...rows[1], seconds: 2 }]]) {
    expect((await save({ display: { ...display, rows: wrong } })).status).toBe(400);
  }
  for (const url of ["javascript:alert(1)", "https://user@example.test", "https://example.test/portal#private"]) {
    expect((await save({ paymentLinks: [{ ...link, url }] })).status).toBe(400);
  }
  expect((await save({ order: ["work", "work", "instructions"] })).status).toBe(400);
  const {
    invoices: [pending]
  } = await (await save({})).json();
  expect(pending.total).toBe(1);
  expect(await visible()).toEqual([]);
  expect(pending.paymentLinks[0].hidden).toBe(true);
  const issue = { id: pending.id, revision: 1, expectedNumber: "ISSUER-2024-02-001" };
  const key = crypto.randomUUID();
  const result = await (await member(owner, "issue_invoice", issue, key)).json();
  expect(result.counters).toEqual({ "2024-02": 1 });
  expect((await member(owner, "issue_invoice", issue, key)).status).toBe(200);
  expect((await member(owner, "issue_invoice", issue)).status).toBe(400);
  const [published] = await visible();
  expect(published).toMatchObject({
    issued: draft.issueDate,
    due: draft.due,
    total: 1,
    balance: 1,
    paymentLinks: [link],
    instructionIndex: 0,
    order: draft.order,
    lines: [
      { description: "Design", seconds: 1, amount: 1 },
      { description: "Design", seconds: 1, amount: 0 }
    ]
  });
  expect(JSON.stringify(published)).not.toMatch(/Private memo|Hidden annotation|entryIds|display/);
  for (const id of ids) expect(JSON.stringify(published)).not.toContain(id);
  const file = readWorkspaceFile(exportWorkspace(result));
  expect(file.workspace.billingProfile).toEqual(workspace.billingProfile);
  const issued = file.workspace.invoices[0];
  expect(issued.paymentLinks).toEqual([link]);
  expect(issued.instructionIndex).toBe(0);
  expect(issued.display?.rows[0]).toEqual({ id: ids[0], seconds: 1, label: "Design" });
  issued.display!.rows[0].seconds++;
  expect(() => readWorkspaceFile(JSON.stringify(file))).toThrow();
});
