import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";
import { api } from "../apps/web/server/api.ts";
import { digest, type Database } from "../apps/web/server/service.ts";
import worker from "../apps/web/server/worker.ts";
import { lineAmount } from "../packages/billing/index.ts";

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
const config = { origin, clients: { example: redirect_uri }, user: async (token: string) => token };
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
  const local = { ...config, user: async () => owner };
  const post = (path: string) => new Request(origin + path, { method: "POST", body: "{}" });
  expect((await api(post("/api/member"), db, local)).status).toBe(200);
  for (const path of ["/api/portal", "/api/extension", "/mcp"]) {
    expect((await api(post(path), db, local)).status).toBe(401);
  }
  const hosted = await worker.fetch(post("/api/member"), {
    ORIGIN: origin,
    SUPABASE_URL: "https://supabase.example",
    SUPABASE_PUBLISHABLE_KEY: "",
    DATABASE_URL: "",
    ASSETS: { fetch: async () => new Response(null, { status: 404 }) }
  });
  expect(hosted.status).toBe(401);
});

test("round only after adding exact seconds", () => {
  expect(lineAmount(3 * 3600 + 122, 2700)).toBe(8192);
  expect(lineAmount(1, 1800)).toBe(1);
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
test("PKCE tool grants, invoice locks, retries and private portal balances", async () => {
  const owner = crypto.randomUUID();
  const verifier = crypto.randomUUID() + crypto.randomUUID();
  await member(owner, "set_issuer", { name: "Example", prefix: "EX", zone: "UTC" });
  const code = await grant(owner, {
    kind: "mcp",
    client_id: "example",
    redirect_uri,
    code_challenge: await digest(verifier),
    tools: ["get_billing_summary", "issue_invoice", "record_payment"]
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
  await grant(owner, { kind: "portal", client });
  expect((await call("/api/portal", portal, {})).status).toBe(401);
});
