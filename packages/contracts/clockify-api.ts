import { z } from "zod";

// Project only fields used by the importer. Never stage addresses, cost rates,
// membership lists, invoice notes or payment instructions from the JSON data.
// Separately requested PDF exports may contain these details and stay private.
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const name = z.string().trim().min(1).max(300);
const named = { id, name };
const record = { id, workspaceId: id.nullish() };
const rate = z.object({ amount: z.int().nonnegative(), currency: z.string() }).nullish();
const client = z.object({ ...named, ...record, currencyCode: z.string().nullish(), archived: z.boolean().optional() });
const project = z.object({
  ...named,
  ...record,
  clientId: id.nullish(),
  clientName: z.string().nullish(),
  client: z.object(named).nullish(),
  hourlyRate: rate,
  archived: z.boolean().optional()
});
const task = z.object(named);
const instant = z.iso.datetime({ offset: true });
const time = z.object({
  ...record,
  userId: id.nullish(),
  projectId: id.nullish(),
  project: project.nullish(),
  taskId: id.nullish(),
  task: task.nullish(),
  description: z.string().nullish(),
  timeInterval: z.object({ start: instant, end: instant.nullish() }),
  billable: z.boolean(),
  hourlyRate: rate,
  invoiced: z.boolean().nullish(),
  invoiceId: id.nullish()
});
const invoice = z.object({
  ...record,
  number: name,
  clientName: name,
  currency: z.string(),
  issuedDate: z.union([instant, z.iso.date()]),
  amount: z.int().nonnegative(),
  balance: z.int().nonnegative(),
  status: name
});

export const clockifyApi = {
  user: z.object({ ...named, email: z.string().nullish(), activeWorkspace: id.nullish() }),
  workspaces: z.array(
    z.object({
      ...named,
      dataRegion: z.string().nullish().catch(undefined),
      subdomain: z.object({ name: z.string().nullish() }).nullish(),
      hourlyRate: rate,
      currencies: z.array(z.object({ code: z.string(), isDefault: z.boolean() })).nullish(),
      workspaceSettings: z.object({ invoicingEnabled: z.boolean().optional() }).nullish()
    })
  ),
  client,
  project,
  task,
  time,
  invoice,
  invoicePage: z.object({ invoices: z.array(invoice), total: z.int().nonnegative().optional() }),
  invoiceDetail: z.object({
    ...record,
    items: z.array(z.object({ timeEntryIds: z.array(id).nullish() })).nullish()
  })
};
