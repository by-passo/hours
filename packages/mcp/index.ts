import { z } from "zod";
import { billingClientProfile, schemas, type Client, type Project, type Workspace } from "../contracts/index.ts";
import { lineAmount } from "../billing/index.ts";

const reads = [
  "get_timer",
  "list_clients",
  "list_projects",
  "list_time_entries",
  "list_invoices",
  "get_billing_summary"
] as const;
// Existing grants cover the original create fields, not private editor settings.
// Use the same strict input boundary for discovery and execution.
const writes = {
  create_client: billingClientProfile.pick({ name: true, currency: true, address: true }),
  create_project: schemas.create_project.pick({
    client: true,
    name: true,
    color: true,
    budget: true,
    price: true,
    currency: true
  }),
  add_rate: schemas.add_rate,
  start_timer: schemas.start_timer,
  stop_timer: schemas.stop_timer,
  switch_timer: schemas.switch_timer,
  add_entry: schemas.add_entry,
  edit_entry: schemas.edit_entry,
  save_invoice_draft: schemas.save_invoice_draft
    .omit({
      descriptionParts: true,
      checkLinks: true,
      display: true,
      order: true,
      issueDate: true,
      paymentLinks: true,
      instructionIndex: true
    })
    .extend({
      description: schemas.save_invoice_draft.shape.description.min(1),
      instructions: schemas.save_invoice_draft.shape.instructions.min(1),
      address: schemas.save_invoice_draft.shape.address.unwrap().min(1).optional()
    }),
  issue_invoice: schemas.issue_invoice,
  discard_draft: schemas.discard_draft,
  record_payment: schemas.record_payment
};
type Write = keyof typeof writes;
function writeSchema(name: Write) {
  return writes[name].extend({ operation: z.uuid() });
}
export const tools = [...reads, ...(Object.keys(writes) as Write[])];
const page = z.strictObject({ offset: z.int().nonnegative().default(0) });
const summary = z.strictObject({ client: z.uuid() });
export type McpRead =
  | { name: "get_timer" }
  | { name: "get_billing_summary"; client: string }
  | { name: "list_clients" | "list_projects" | "list_time_entries" | "list_invoices"; offset: number; limit: number };
function billingSummary(w: Workspace, client: string) {
  const record = w.clients.find((c) => c.id === client);
  if (!record) return null;
  const bills = w.invoices.filter((i) => i.client === client);
  const projects = w.projects.filter((p) => p.client === client);
  const rates = new Map(projects.flatMap((p) => p.rates.map((r) => [r.id, r.price] as const)));
  const seconds = new Map<number, number>();
  for (const e of w.entries) {
    const price = e.rate && rates.get(e.rate);
    if (price && e.billable && e.end && !e.invoice) seconds.set(price, (seconds.get(price) ?? 0) + e.end - e.start);
  }
  return {
    client,
    currency: record.currency,
    issuedBalance: bills.reduce((sum, i) => sum + (i.number ? i.balance : 0), 0),
    privateDraftTotal: bills.reduce((sum, i) => sum + (!i.number ? i.total : 0), 0),
    unreservedSeconds: Array.from(seconds.values()).reduce((sum, s) => sum + s, 0),
    unreservedEstimate: Array.from(seconds).reduce((sum, [price, s]) => sum + lineAmount(s, price), 0)
  };
}
const rpc = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.number(), z.string()]).optional(),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).default({})
});
export async function handleMcp(
  body: unknown,
  read: (scope: McpRead) => Promise<Workspace>,
  allowed: string[],
  run: (name: string, input: unknown, operation: unknown) => Promise<unknown>
) {
  const { id, method, params } = rpc.parse(body);
  if (id === undefined) return new Response(null, { status: 202 });
  const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id, result });
  if (method === "initialize")
    return reply({
      protocolVersion: "2025-06-18",
      serverInfo: { name: "Passo Hours", version: "0.1.0" },
      capabilities: { tools: {} }
    });
  if (method === "ping") return reply({});
  const enabled = tools.filter((name) => allowed.includes(name));
  if (method === "tools/list")
    return reply({
      tools: enabled.map((name) => {
        const write = Object.hasOwn(writes, name);
        const schema = write
          ? writeSchema(name as Write)
          : name === "get_timer"
            ? z.strictObject({})
            : name === "get_billing_summary"
              ? summary
              : page;
        return {
          name,
          description: write
            ? `${name} immediately. Retry with identical operation UUID. Amounts in minor units, times in Unix seconds. Issuance publishes to client; recording payments moves no funds.`
            : name === "get_billing_summary"
              ? "For one client, separate debt from drafts and unreserved estimates in minor units. Excludes running timers and unsynced work."
              : "Read current workspace records, up to 100 per page.",
          inputSchema: z.toJSONSchema(schema)
        };
      })
    });
  if (method !== "tools/call")
    return Response.json({ jsonrpc: "2.0", id, error: { code: -32601, message: "Unknown method" } });
  const name = z.enum(enabled as (typeof tools)[number][]).parse(params.name);
  const args = z.record(z.string(), z.unknown()).parse(params.arguments ?? {});
  let records: unknown;
  if (name === "get_timer") records = (await read({ name })).entries.find((e) => !e.end) ?? null;
  else if (name === "get_billing_summary") {
    const { client } = summary.parse(args);
    records = billingSummary(await read({ name, client }), client);
  } else if (
    name === "list_projects" ||
    name === "list_clients" ||
    name === "list_time_entries" ||
    name === "list_invoices"
  ) {
    const { offset } = page.parse(args);
    const w = await read({ name, offset, limit: 100 });
    records =
      name === "list_clients"
        ? w.clients
        : name === "list_projects"
          ? w.projects
          : name === "list_time_entries"
            ? w.entries
            : w.invoices.map(({ id, revision, number, client, currency, total, balance, due }) => ({
                id,
                revision,
                number,
                client,
                currency,
                total,
                due,
                balance: number ? balance : 0
              }));
  } else {
    const { operation, ...input } = writeSchema(name).parse(args);
    records = await run(name, input, operation);
  }
  // Project reads, mutations and previously stored replay results must all
  // use the same projection before either MCP representation is serialized.
  function visible(record: unknown) {
    if (!record || typeof record !== "object") return record;
    if (name === "list_clients" || name === "create_client") {
      const { id, name, currency } = record as Client;
      return { id, name, currency };
    }
    if (name === "list_projects" || name === "create_project") {
      const { id, client, name, color, budget, billableByDefault, rates } = record as Project;
      return {
        id,
        client,
        name,
        color,
        budget,
        billableByDefault,
        rates: rates.map(({ id, name, price }) => ({ id, name, price }))
      };
    }
    // Never expose private session descriptions, even in timer command results.
    return Object.fromEntries(Object.entries(record).filter(([key]) => key !== "memo" && key !== "address"));
  }
  const structuredContent = {
    records: Array.isArray(records) ? records.map(visible) : visible(records),
    confirmedAt: new Date().toISOString()
  };
  return reply({ structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] });
}
