import { z } from "zod";

// A portal bookmark is an access credential, never a payment destination.
export const hasPortalCredential = (text: string) => /\/portal\/?(?:\?[^\s#]*)?#\S/i.test(text);

export function invoiceLink(text: string) {
  if (!/^https:\/\/[^\s\\]+$/i.test(text) || !URL.canParse(text)) return false;
  const url = new URL(text);
  return !url.username && !url.password && !hasPortalCredential(url.href);
}

export const invoiceFields = ["project", "task", "date", "user"] as const;
const field = z.enum(invoiceFields);
export type InvoiceField = z.infer<typeof field>;
function fieldOrder<const T extends readonly [string, ...string[]]>(fields: T) {
  return z
    .array(z.strictObject({ field: z.enum(fields), visible: z.boolean() }))
    .length(fields.length)
    .refine((items) => new Set(items.map((item) => item.field)).size === items.length);
}

// Price and elapsed time always come from the original reservations.
const row = z.strictObject({
  id: z.uuid(),
  seconds: z.int().positive(),
  label: z.string().trim().max(1500),
  // An optional invoice-only override of Task, never a second column.
  description: z.string().trim().max(500).optional()
});
const layout = z.strictObject({
  mode: z.enum(["single", "detailed", "grouped"]),
  primary: field,
  secondary: field.optional(),
  fields: fieldOrder(invoiceFields),
  rows: z.array(row).max(500)
});
export type InvoiceDisplay = z.infer<typeof layout>;

// Accept both previous layouts unchanged for saved workspaces and replay
// digests. Only the draft editor converts them to the current layout.
const taggedLayout = layout.extend({
  fields: fieldOrder([...invoiceFields, "tags"]),
  rows: z.array(row.extend({ tags: z.string().trim().max(160).optional() })).max(500)
});
const legacyLayout = taggedLayout.extend({
  primary: z.enum(["project", "user", "date"]),
  secondary: z.enum([...invoiceFields, "description"]).optional(),
  fields: fieldOrder([...invoiceFields, "tags", "description"])
});
export const invoiceDisplay = z
  .union([layout, taggedLayout, legacyLayout])
  .refine((value) => value.primary !== value.secondary);

export const paymentLink = z.strictObject({
  // Draft-only. Absence keeps previously reviewed links enabled.
  hidden: z.literal(true).optional(),
  kind: z.enum(["payment", "pix", "invoices", "time"]),
  provider: z.string().trim().min(1).max(60),
  url: z.string().trim().max(2048).refine(invoiceLink),
  // One explicit placeholder binds the PDF paragraph to the portal action.
  template: z
    .string()
    .trim()
    .max(1000)
    .refine((text) => text.split("{link}").length === 2 && !/https?:\/\//i.test(text)),
  color: z.string().regex(/^#[a-f\d]{6}$/i),
  icon: z
    .string()
    .max(9000)
    .regex(/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/)
    .optional()
});
export type PaymentLink = z.infer<typeof paymentLink>;

const section = z.enum(["work", "instructions", "note"]);
export type InvoiceSection = z.infer<typeof section>;
export const documentOrder = z
  .array(section)
  .length(3)
  .refine((items) => new Set(items).size === 3);
