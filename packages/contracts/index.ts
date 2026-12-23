import { z } from "zod";
import { billingAddress } from "./address.ts";
import { onboardingContext } from "./onboarding.ts";

const text = z.string().trim().min(1).max(300);
const id = z.uuid();
const amount = z.int().positive().max(1_000_000_000);
const time = z.int().min(0).max(253402300799);
const target = { id, revision: z.int().positive() };
const work = { project: id, rate: id.nullable(), memo: z.string().trim().max(500), billable: z.boolean() };
const rate = { name: text, price: amount };
export const currency = z.enum(["USD", "BRL", "EUR", "GBP"]);
const source = {
  line: z.int().positive(),
  sourceId: text.optional(),
  client: text,
  currency
};
const project = {
  ...source,
  project: text,
  price: z.int().nonnegative().max(1_000_000_000).optional(),
  unassigned: z.enum(["client", "project"]).optional()
};
const importedTime = z.strictObject({
  ...project,
  kind: z.literal("time"),
  memo: work.memo,
  task: text.optional(),
  person: text.optional(),
  invoiceNumber: text.optional(),
  start: time.optional(),
  end: time.optional(),
  seconds: z.int().positive(),
  billable: z.boolean(),
  billing: z.enum(["unknown", "billed", "unbilled"]),
  amount: z.int().nonnegative().optional(),
  confirmed: z.boolean().optional()
});
const importedClient = z.strictObject({ ...source, kind: z.literal("clients"), archived: z.boolean().optional() });
const importedProject = z.strictObject({ ...project, kind: z.literal("projects"), archived: z.boolean().optional() });
const importedInvoice = z.strictObject({
  ...source,
  kind: z.literal("invoices"),
  number: text,
  issued: z.iso.date(),
  total: z.int().nonnegative(),
  balance: z.int().nonnegative(),
  status: text
});
export const clockifyRegion = z.enum(["api", "euc1", "euw2", "use2", "apse2"]);
export type ClockifyRegion = z.infer<typeof clockifyRegion>;
const clockifyAccount = z.strictObject({ workspaceId: text, userId: text, region: clockifyRegion.optional() });
export const clockifyBatchLimit = 5000;
export const clockifyRow = z
  .discriminatedUnion("kind", [importedClient, importedTime, importedProject, importedInvoice])
  .refine(
    (row) =>
      // Older archives may lack IDs or contain duration-only summaries. New
      // imports must identify every source record and provide complete intervals.
      !!row.sourceId && (row.kind !== "time" || (row.start !== undefined && row.end !== undefined))
  );
export type ClockifyAccount = z.infer<typeof clockifyAccount>;
export type ImportRow = z.infer<typeof clockifyRow>;
export type ClockifyTime = z.infer<typeof importedTime>;
export type ArchivedTime = ClockifyTime & { id: string; batch: string; revision: number };
export type ClockifyHistory = {
  source: string;
  account?: ClockifyAccount;
  person?: string;
  clients?: z.infer<typeof importedClient>[];
  time: ArchivedTime[];
  projects: z.infer<typeof importedProject>[];
  invoices: z.infer<typeof importedInvoice>[];
  batches: {
    id: string;
    created: number;
    time: number;
    clients?: number;
    projects: number;
    invoices: number;
    skipped: number;
  }[];
};
const theme = z.strictObject({ mode: z.enum(["system", "light", "dark"]), revision: z.int().nonnegative() });
const setup = z.strictObject({
  name: text,
  zone: text,
  currency: currency.optional(),
  client: text.optional(),
  project: text.optional(),
  price: amount.optional(),
  context: onboardingContext.optional()
});
const edit = { id, revision: z.int().nonnegative() };
// Preferences are display labels, not receiving accounts or payment links.
const methodName = z
  .string()
  .trim()
  .max(80)
  .regex(/^\p{L}[\p{L}\p{M} &()+/'-]*$/u);
const clientProfile = z.strictObject({
  name: text,
  currency,
  address: z.string().trim().max(500),
  billingAddress: billingAddress.optional(),
  country: text.optional(),
  contact: text.optional(),
  email: text.pipe(z.email()).optional(),
  language: text.optional(),
  terms: z.int().min(0).max(365).optional(),
  methods: z.array(methodName).max(30).optional()
});
const cycle = z.enum(["weekly", "fortnightly", "monthly", "off"]);
const projectFields = {
  name: text,
  color: z.string().regex(/^#[a-f\d]{6}$/i),
  budget: amount.nullable(),
  cycleAnchor: z.iso.date().optional(),
  cost: z.int().nonnegative().max(1_000_000_000).optional()
};
export const schemas = {
  start_workspace: setup,
  upsert_setup: setup.extend({
    revision: z.int().nonnegative(),
    clientId: id.optional(),
    projectId: id.optional(),
    theme: theme.optional()
  }),
  create_client: clientProfile,
  update_client: clientProfile.extend({ ...edit, currency: currency.nullable() }),
  import_clockify: z.strictObject({
    source: text,
    account: clockifyAccount,
    rows: z.array(clockifyRow).min(1).max(clockifyBatchLimit)
  }),
  confirm_unbilled: z.strictObject({ entries: z.array(z.strictObject(target)).min(1).max(500) }),
  create_project: z.strictObject({
    client: id.nullable(),
    ...projectFields,
    price: amount.optional(),
    currency: currency.optional(),
    cycle: cycle.optional()
  }),
  update_project: z.strictObject({
    ...edit,
    ...projectFields,
    cycle,
    billableByDefault: z.boolean().optional()
  }),
  add_rate: z.strictObject({ project: id, ...rate, currency: currency.optional() }),
  start_timer: z.strictObject(work),
  stop_timer: z.strictObject(target),
  switch_timer: z.strictObject({ ...target, ...work }),
  add_entry: z.strictObject({ ...work, start: time, end: time }),
  edit_entry: z.strictObject({ ...target, ...work, start: time, end: time }),
  save_invoice_draft: z.strictObject({
    client: id,
    entries: z
      .array(z.strictObject({ ...target, description: text.optional() }))
      .min(1)
      .max(500),
    description: text,
    due: z.iso.date(),
    instructions: z.string().trim().min(1).max(700),
    draft: z.strictObject(target).optional(),
    from: z.iso.date().optional(),
    through: z.iso.date().optional(),
    note: z.string().trim().max(700).optional(),
    issuerDetails: z.string().trim().max(500).optional(),
    address: z.string().trim().min(1).max(500).optional()
  }),
  discard_draft: z.strictObject(target),
  issue_invoice: z.strictObject({
    ...target,
    expectedNumber: text.optional()
  }),
  record_payment: z.strictObject({
    ...target,
    amount,
    reference: text,
    method: text,
    date: z.iso.date(),
    currency: z.string().length(3)
  }),
  set_theme: theme,
  set_issuer: z.strictObject({
    name: text,
    prefix: z
      .string()
      .regex(/^[A-Z0-9]{1,15}$/)
      .optional(),
    zone: text
  })
};
export type Action = keyof typeof schemas;
export type Command = { [K in Action]: { action: K; input: z.infer<(typeof schemas)[K]> } }[Action];
export type Work = z.infer<typeof schemas.start_timer>;
export type Entry = Work & {
  id: string;
  revision: number;
  start: number;
  end: number | null;
  invoice?: string;
};
export type Currency = z.infer<typeof currency>;
export type Client = Omit<z.infer<typeof schemas.create_client>, "currency"> & {
  id: string;
  revision?: number;
  currency: Currency | null;
};
export type BillingClient = Client & { currency: Currency };
export function hasCurrency(client: Client): client is BillingClient {
  return client.currency !== null;
}
export type Project = Omit<z.infer<typeof schemas.create_project>, "price" | "currency"> & {
  id: string;
  revision?: number;
  // Existing hourly projects predate this setting and default to billable.
  billableByDefault?: boolean;
  rates: { id: string; name: string; price: number }[];
};
export type InvoiceDraft = z.infer<typeof schemas.save_invoice_draft>;
export type Invoice = Omit<InvoiceDraft, "entries" | "draft"> & {
  id: string;
  revision: number;
  currency: string;
  total: number;
  balance: number;
  lines: { description?: string; price: number; seconds: number; amount: number; entryIds?: string[] }[];
  number?: string;
  issued?: string;
  issuer?: string;
  recipient?: string;
  address?: string;
  receipts: z.infer<typeof schemas.record_payment>[];
};
export type Workspace = {
  profile?: Pick<z.infer<typeof schemas.start_workspace>, "name" | "currency" | "context">;
  // Workspaces saved before setup was editable start at revision zero.
  setupRevision?: number;
  issuer: Required<z.infer<typeof schemas.set_issuer>>;
  theme: z.infer<typeof schemas.set_theme>;
  clients: Client[];
  projects: Project[];
  entries: Entry[];
  invoices: Invoice[];
  clockify?: ClockifyHistory;
  counters: Record<string, number>;
};
export function isNewWorkspace(w: Workspace) {
  return !w.profile && !w.issuer.name && !w.clients.length && !w.projects.length && !w.clockify;
}
// An account operation is never available as a workspace, extension or MCP command.
export const deleteAccountInput = z.strictObject({ email: z.email(), confirmation: z.literal("DELETE") });
export function deletionBlock(w: Workspace) {
  if (w.entries.some((entry) => entry.end === null)) return "Stop your running timer before deleting your account.";
  if (w.invoices.some((invoice) => invoice.number))
    return "Accounts with issued invoices can’t be deleted in this pilot.";
}
export function empty(): Workspace {
  return {
    issuer: { name: "", prefix: "", zone: "UTC" },
    theme: { mode: "system", revision: 0 },
    clients: [],
    projects: [],
    entries: [],
    invoices: [],
    counters: {}
  };
}
export class Invalid extends Error {}
export function requireValid(ok: unknown, message = "Record changed. Refresh and try again."): asserts ok {
  if (!ok) throw new Invalid(message);
}
export function find<T extends { id: string; revision?: number }>(records: T[], id: string, revision?: number): T {
  const record = records.find((r) => r.id === id);
  // Clients and projects saved before their editors existed start at revision zero.
  requireValid(record && (revision === undefined || revision === (record.revision ?? 0)));
  return record;
}
