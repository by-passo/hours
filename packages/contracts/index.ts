import { z } from "zod";
import { billingAddress } from "./address.ts";
import { invoiceDisplay, paymentLink, documentOrder } from "./invoice.ts";
import { invoicePdf, maxImportBase64 } from "./invoice-pdf.ts";
import { onboardingContext } from "./onboarding.ts";

const text = z.string().trim().min(1).max(300);
const id = z.uuid();
const amount = z.int().positive().max(1_000_000_000);
const time = z.int().min(0).max(253402300799);
const target = { id, revision: z.int().positive() };
export const savedDraftTarget = z.object(target);
// Task is the time entry's description. Keep the existing memo key across
// tracking commands, stored entries, exports and operation replays.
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
  // Original Clockify metadata, kept for source review and duplicate checks.
  task: text.optional(),
  unresolvedTaskId: text.optional(),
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
export type ImportTime = z.infer<typeof importedTime>;
export type ClockifyTime = ImportTime;
const count = z.int().nonnegative();
const archivedTime = importedTime.extend({ ...target, batch: id });
const clockifyHistory = z.strictObject({
  source: text,
  account: clockifyAccount.optional(),
  person: text.optional(),
  clients: z.array(importedClient).optional(),
  time: z.array(archivedTime),
  projects: z.array(importedProject),
  invoices: z.array(importedInvoice),
  batches: z.array(
    z.strictObject({
      id,
      created: time,
      time: count,
      clients: count.optional(),
      projects: count,
      invoices: count,
      skipped: count
    })
  )
});
export type ArchivedTime = z.infer<typeof archivedTime>;
export type ClockifyHistory = z.infer<typeof clockifyHistory>;
const theme = z.strictObject({ mode: z.enum(["system", "light", "dark"]), revision: z.int().nonnegative() });
const cycle = z.enum(["weekly", "fortnightly", "monthly", "off"]);
const cycleAnchor = z.iso.date().optional();
const setup = z.strictObject({
  name: text,
  zone: text,
  currency: currency.optional(),
  client: text.optional(),
  project: text.optional(),
  price: amount.optional(),
  cycle: cycle.optional(),
  cycleAnchor,
  context: onboardingContext.optional()
});
const edit = { id, revision: z.int().nonnegative() };
// Preferences are display labels, not receiving accounts or payment links.
const methodName = z
  .string()
  .trim()
  .max(80)
  .regex(/^\p{L}[\p{L}\p{M} &()+/'-]*$/u);
export const billingClientProfile = z.strictObject({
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
const projectFields = {
  name: text,
  color: z.string().regex(/^#[a-f\d]{6}$/i),
  budget: amount.nullable(),
  cycleAnchor,
  cost: z.int().nonnegative().max(1_000_000_000).optional()
};
export const instructionLimit = 4000;
// Editable pieces stay private. Public documents use the reviewed plain text.
const descriptionPart = z.union([
  z.string().max(300),
  z.strictObject({ field: z.enum(["project", "period", "client", "time"]), visible: z.boolean().optional() })
]);
export type DescriptionPart = z.infer<typeof descriptionPart>;
const descriptionParts = z.array(descriptionPart).max(300);
const commands = {
  start_workspace: setup,
  upsert_setup: setup.extend({
    revision: z.int().nonnegative(),
    clientId: id.optional(),
    projectId: id.optional(),
    theme: theme.optional()
  }),
  create_client: z.union([
    billingClientProfile,
    z.strictObject({ name: text, currency: z.null(), address: z.literal("") })
  ]),
  update_client: billingClientProfile.extend({
    ...edit,
    currency: currency.nullable(),
    enableBilling: z.literal(true).optional()
  }),
  import_clockify: z
    .strictObject({
      source: text,
      account: clockifyAccount,
      rows: z.array(clockifyRow).max(clockifyBatchLimit),
      pdfs: z.array(invoicePdf).max(clockifyBatchLimit).optional(),
      reviewedOverlaps: z.array(text).max(clockifyBatchLimit).optional(),
      joinedOverlaps: z
        .array(z.tuple([text, text]))
        .max(clockifyBatchLimit / 2)
        .optional()
    })
    .refine(
      ({ rows, pdfs = [] }) =>
        (rows.length > 0 || pdfs.length > 0) &&
        new Set(pdfs.map((file) => file.sourceId)).size === pdfs.length &&
        pdfs.reduce((size, file) => size + file.data.length, 0) <= maxImportBase64
    ),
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
    // While editing, the private draft can precede its public copy and payment details.
    description: z.string().trim().max(300),
    descriptionParts: descriptionParts.optional(),
    display: invoiceDisplay.optional(),
    order: documentOrder.optional(),
    issueDate: z.iso.date().optional(),
    due: z.iso.date(),
    paymentLinks: z.array(paymentLink).max(12).optional(),
    instructionIndex: z.int().min(0).max(12).optional(),
    instructions: z.string().trim().max(instructionLimit),
    instructionLanguage: z.enum(["en", "pt"]).optional(),
    checkLinks: z.literal(true).optional(),
    draft: z.strictObject(target).optional(),
    from: z.iso.date().optional(),
    through: z.iso.date().optional(),
    note: z.string().trim().max(700).optional(),
    issuerDetails: z.string().trim().max(500).optional(),
    address: z.string().trim().max(500).optional()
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
  set_billing_address: z.strictObject({
    revision: count,
    address: z.string().trim().max(500),
    billingAddress: billingAddress.optional(),
    country: text.optional()
  }),
  set_issuer: z.strictObject({
    name: text,
    prefix: z
      .string()
      .regex(/^[A-Z0-9]{1,15}$/)
      .optional(),
    zone: text
  })
};
// Portable records, not the member API response. Reuse command constraints for
// saved fields while retaining legacy records without revisions or line IDs.
const clientRecord = commands.update_client.omit({ enableBilling: true }).partial({ revision: true });
const projectRecord = commands.create_project.omit({ price: true, currency: true }).extend({
  id,
  revision: count.optional(),
  // Existing hourly projects predate this setting and default to billable.
  billableByDefault: z.boolean().optional(),
  rates: z.array(z.strictObject({ id, ...rate }))
});
const entryRecord = commands.edit_entry.extend({ end: time.nullable(), invoice: id.optional() });
const invoiceRecord = commands.save_invoice_draft.omit({ entries: true, draft: true }).extend({
  ...target,
  currency: commands.record_payment.shape.currency,
  total: z.int().positive(),
  balance: count,
  lines: z
    .array(
      z.strictObject({
        description: commands.save_invoice_draft.shape.description.optional(),
        price: amount,
        seconds: z.int().positive(),
        amount: count,
        entryIds: z.array(id).min(1).max(500).optional()
      })
    )
    .min(1)
    .max(500),
  number: text.optional(),
  issued: z.iso.date().optional(),
  issuer: text.optional(),
  recipient: text.optional(),
  receipts: z.array(commands.record_payment)
});
export const workspaceData = z.strictObject({
  profile: setup.pick({ name: true, currency: true, context: true }).optional(),
  // Workspaces saved before setup was editable start at revision zero.
  setupRevision: count.optional(),
  billingProfile: commands.set_billing_address.optional(),
  issuer: z.union([
    commands.set_issuer.required(),
    z.strictObject({ name: z.literal(""), prefix: z.literal(""), zone: text })
  ]),
  theme,
  clients: z.array(clientRecord),
  projects: z.array(projectRecord),
  entries: z.array(entryRecord),
  invoices: z.array(invoiceRecord),
  // The last work description issued for each individual project.
  invoiceDescriptions: z.record(id, descriptionParts).optional(),
  clockify: clockifyHistory.optional(),
  counters: z.record(z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), z.int().positive())
});
export const workspaceFile = z.strictObject({
  format: z.literal("passo-hours"),
  version: z.literal(1),
  exportedAt: z.iso.datetime().optional(),
  workspace: workspaceData
});
export const schemas = {
  ...commands,
  restore_workspace: z.strictObject({
    file: workspaceFile,
    target: z.strictObject({ setup: count.nullable(), theme: count }),
    confirm: z.literal(true)
  })
};
export type WorkspaceFile = z.infer<typeof workspaceFile>;
export type RestoreInput = z.infer<typeof schemas.restore_workspace>;
export type Action = keyof typeof schemas;
export type Command = { [K in Action]: { action: K; input: z.infer<(typeof schemas)[K]> } }[Action];
export type Work = z.infer<typeof schemas.start_timer>;
export type Entry = z.infer<typeof entryRecord>;
export type Currency = z.infer<typeof currency>;
export type Client = z.infer<typeof clientRecord>;
export type BillingClient = Client & { currency: Currency };
export function hasCurrency(client: Client): client is BillingClient {
  return client.currency !== null;
}
export type Project = z.infer<typeof projectRecord>;
export type InvoiceDraft = z.infer<typeof schemas.save_invoice_draft>;
export type Invoice = z.infer<typeof invoiceRecord>;
export type Workspace = z.infer<typeof workspaceData>;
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
