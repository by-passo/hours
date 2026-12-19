import { z } from "zod";

const text = z.string().trim().min(1).max(300);
const id = z.uuid();
const amount = z.int().positive().max(1_000_000_000);
const time = z.int().min(0).max(253402300799);
const target = { id, revision: z.int().positive() };
const work = { project: id, rate: id, memo: z.string().trim().max(500), billable: z.boolean() };
const rate = { name: text, price: amount };
export const schemas = {
  create_client: z.strictObject({ name: text, currency: z.enum(["USD", "BRL", "EUR", "GBP"]), address: text }),
  create_project: z.strictObject({
    client: id,
    name: text,
    color: z.string().regex(/^#[a-f\d]{6}$/i),
    budget: amount.nullable(),
    price: amount
  }),
  add_rate: z.strictObject({ project: id, ...rate }),
  start_timer: z.strictObject(work),
  stop_timer: z.strictObject(target),
  switch_timer: z.strictObject({ ...target, ...work }),
  add_entry: z.strictObject({ ...work, start: time, end: time }),
  edit_entry: z.strictObject({ ...target, ...work, start: time, end: time }),
  save_invoice_draft: z.strictObject({
    client: id,
    entries: z.array(z.strictObject(target)).min(1).max(500),
    description: text,
    due: z.iso.date(),
    instructions: text
  }),
  discard_draft: z.strictObject(target),
  issue_invoice: z.strictObject(target),
  record_payment: z.strictObject({
    ...target,
    amount,
    reference: text,
    method: text,
    date: z.iso.date(),
    currency: z.string().length(3)
  }),
  set_theme: z.strictObject({ mode: z.enum(["system", "light", "dark"]), revision: z.int().nonnegative() }),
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
export type Entry = Work & { id: string; revision: number; start: number; end: number | null; invoice?: string };
export type Client = z.infer<typeof schemas.create_client> & { id: string };
export type Project = Omit<z.infer<typeof schemas.create_project>, "price"> & {
  id: string;
  rates: { id: string; name: string; price: number }[];
};
export type Invoice = Omit<z.infer<typeof schemas.save_invoice_draft>, "entries"> & {
  id: string;
  revision: number;
  currency: string;
  total: number;
  balance: number;
  lines: { price: number; seconds: number; amount: number }[];
  number?: string;
  issued?: string;
  issuer?: string;
  recipient?: string;
  address?: string;
  receipts: z.infer<typeof schemas.record_payment>[];
};
export type Workspace = {
  issuer: Required<z.infer<typeof schemas.set_issuer>>;
  theme: z.infer<typeof schemas.set_theme>;
  clients: Client[];
  projects: Project[];
  entries: Entry[];
  invoices: Invoice[];
  counters: Record<string, number>;
};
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
  requireValid(record && (revision === undefined || revision === record.revision));
  return record;
}
