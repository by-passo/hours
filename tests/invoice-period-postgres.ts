import assert from "node:assert/strict";
import postgres from "postgres";
import { startSupabase } from "../apps/dev-cli/src/runtime/supabase.ts";
import { execute, load, type Query } from "../apps/web/server/service.ts";

// Exercise the real local Postgres driver without retaining test records or
// touching an existing workspace. The thrown sentinel rolls back the transaction.
const { env } = await startSupabase({ progress: () => {} });
const sql = postgres(env.HOURS_DATABASE_URL, { max: 1, prepare: false, ssl: false });
const rollback = new Error("Roll back synthetic invoice-period test");
try {
  await sql.begin(async (tx) => {
    const query: Query = async (text, args) => Array.from(await tx.unsafe(text, args ?? []));
    const owner = crypto.randomUUID();
    const w = await load(query, owner, async () => true);
    const send = (action: string, input: unknown) =>
      execute(query, owner, "test", w, action, input, crypto.randomUUID());
    await send("start_workspace", {
      name: "Test",
      zone: "UTC",
      client: "Client",
      project: "Project",
      currency: "USD",
      price: 6000
    });
    await send("set_issuer", { name: "Test", zone: "UTC" });
    await send("set_billing_address", { revision: 0, address: "Studio" });
    const start = Date.parse("2024-01-07T23:50:00Z") / 1000;
    const end = Date.parse("2024-01-08T00:20:00Z") / 1000;
    await send("add_entry", {
      project: w.projects[0].id,
      rate: w.projects[0].rates[0].id,
      billable: true,
      memo: "Private",
      start,
      end
    });
    const entry = w.entries[0];
    const base = {
      client: w.clients[0].id,
      address: "Office",
      description: "Work",
      due: "2099-01-01",
      issuerDetails: w.billingProfile?.address,
      issueDate: "2024-01-09",
      instructions: "",
      paymentLinks: [
        {
          kind: "payment",
          provider: "Example",
          url: "https://pay.example.test/one",
          template: "Pay with Example\n{link}",
          color: "#ad377a"
        }
      ],
      entries: [{ id: entry.id, revision: entry.revision, description: "Work" }]
    };
    await assert.rejects(
      send("save_invoice_draft", { ...base, from: "2024-01-08", through: "2024-01-14" }),
      /period in which this session started/
    );
    const draft = (await send("save_invoice_draft", {
      ...base,
      from: "2024-01-01",
      through: "2024-01-07"
    })) as { id: string; revision: number; total: number };
    assert.equal(draft.total, 3000);
    assert.equal(w.entries[0].invoice, draft.id);
    await assert.rejects(
      send("save_invoice_draft", {
        ...base,
        from: "2024-01-01",
        through: "2024-01-07",
        entries: [{ id: entry.id, revision: w.entries[0].revision, description: "Work" }]
      }),
      /Work is not available/
    );
    const issued = (await send("issue_invoice", { id: draft.id, revision: draft.revision })) as {
      total: number;
      number?: string;
    };
    assert.equal(issued.total, 3000);
    assert.equal(issued.number, "TEST-2024-01-001");
    const stored = await load(query, owner, async () => true);
    assert.equal(stored.invoices[0].issuerDetails, "Studio");
    assert.deepEqual(stored.invoiceDescriptions, { [w.projects[0].id]: ["Work"] });
    assert.deepEqual(stored.invoices[0].paymentLinks, base.paymentLinks);
    assert.deepEqual([w.entries[0].start, w.entries[0].end], [start, end]);
    throw rollback;
  });
  throw new Error("The test transaction was not rolled back.");
} catch (error) {
  if (error !== rollback) throw error;
} finally {
  await sql.end();
}
console.log("Local Postgres: a crossing session is invoiced once and the test transaction rolled back.");
