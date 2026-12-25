import { z } from "zod";

// A portal bookmark is an access credential, never a payment destination.
export const hasPortalCredential = (text: string) => /\/portal\/?(?:\?[^\s#]*)?#\S/i.test(text);

export function invoiceLink(text: string) {
  if (!/^https:\/\/[^\s\\]+$/i.test(text) || !URL.canParse(text)) return false;
  const url = new URL(text);
  return !url.username && !url.password && !hasPortalCredential(url.href);
}

const field = z.enum(["project", "task", "description", "tags", "date", "user"]);
export type InvoiceField = z.infer<typeof field>;
export const invoiceDisplay = z
  .strictObject({
    mode: z.enum(["single", "detailed", "grouped"]),
    primary: z.enum(["project", "user", "date"]),
    secondary: field.exclude(["tags"]).optional(),
    fields: z
      .array(z.strictObject({ field, visible: z.boolean() }))
      .length(field.options.length)
      .refine((items) => new Set(items.map((item) => item.field)).size === items.length),
    // Only reviewed wording crosses the editor boundary. Price and elapsed
    // time always come from the original reservations.
    rows: z
      .array(
        z.strictObject({
          id: z.uuid(),
          seconds: z.int().positive(),
          label: z.string().trim().max(1500),
          description: z.string().trim().max(300).optional(),
          tags: z.string().trim().max(160).optional()
        })
      )
      .max(500)
  })
  .refine((value) => value.primary !== value.secondary);
export type InvoiceDisplay = z.infer<typeof invoiceDisplay>;

export const paymentLink = z.strictObject({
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
