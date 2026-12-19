import { z } from "zod";
import { schemas, type Workspace, type Action } from "../contracts/index.ts";
import { lineAmount } from "../billing/index.ts";

const reads = [
  "get_timer",
  "list_clients",
  "list_projects",
  "list_time_entries",
  "list_invoices",
  "get_billing_summary"
] as const;
const writes = [
  "create_client",
  "create_project",
  "add_rate",
  "start_timer",
  "stop_timer",
  "switch_timer",
  "add_entry",
  "edit_entry",
  "save_invoice_draft",
  "issue_invoice",
  "discard_draft",
  "record_payment"
] as const;
export const tools = [...reads, ...writes];
const page = z.strictObject({ offset: z.int().nonnegative().default(0) });
const summary = z.strictObject({ client: z.uuid() });
function billingSummary(w: Workspace, client: string) {
  const record = w.clients.find((c) => c.id === client);
  if (!record) return null;
  const bills = w.invoices.filter((i) => i.client === client);
  const projects = w.projects.filter((p) => p.client === client);
  const rates = new Map(projects.flatMap((p) => p.rates.map((r) => [r.id, r.price] as const)));
  const seconds = new Map<number, number>();
  for (const e of w.entries) {
    const price = rates.get(e.rate);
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
  w: Workspace,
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
        const write = writes.some((n) => n === name);
        const schema = write
          ? schemas[name as Action].extend({ operation: z.uuid() })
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
  if (name === "get_timer") records = w.entries.find((e) => !e.end) ?? null;
  else if (name === "get_billing_summary") records = billingSummary(w, summary.parse(args).client);
  else if (
    name === "list_projects" ||
    name === "list_clients" ||
    name === "list_time_entries" ||
    name === "list_invoices"
  ) {
    const { offset } = page.parse(args);
    const data =
      name === "list_clients"
        ? w.clients.map(({ id, name, currency }) => ({ id, name, currency }))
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
    records = data.slice(offset, offset + 100);
  } else {
    const { operation, ...input } = args;
    records = await run(name, input, operation);
  }
  // Private session descriptions never become assistant context, even in
  // timer command results. Public billing descriptions are supplied separately.
  function visible(record: unknown) {
    if (!record || typeof record !== "object") return record;
    return Object.fromEntries(Object.entries(record).filter(([key]) => key !== "memo" && key !== "address"));
  }
  const structuredContent = {
    records: Array.isArray(records) ? records.map(visible) : visible(records),
    confirmedAt: new Date().toISOString()
  };
  return reply({ structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] });
}
