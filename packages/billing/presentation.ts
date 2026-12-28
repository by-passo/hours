import { requireValid, type Invoice } from "../contracts/index.ts";
import { lineAmount } from "./amount.ts";

export function checkDisplay(display: Invoice["display"], selected: Map<string, { seconds: number }>) {
  if (!display) return;
  const ids = new Set(display.rows.map((row) => row.id));
  requireValid(
    ids.size === selected.size &&
      ids.size === display.rows.length &&
      display.rows.every(
        (row) => selected.get(row.id)?.seconds === row.seconds && (display.mode === "single" || row.label)
      ),
    "Check the selected entries and their invoice labels."
  );
}

export type PublicLine = { description: string; seconds: number; price: number; amount: number; prices?: number[] };

// The portal Tasks list and the document must both use the reviewed caption,
// including any custom wording retained from an older billing line.
export function lineCaption(invoice: Pick<Invoice, "description" | "display">, line?: string, label?: string) {
  if (!invoice.display || invoice.display.mode === "single" || !label) return line ?? invoice.description;
  return line && line !== invoice.description ? `${label} · ${line}` : label;
}

// Keep billing lines intact for reservations, reporting and restore. A new
// layout only redistributes each already-rounded line across the printed rows.
export function documentLines(invoice: Pick<Invoice, "lines" | "description" | "display">): PublicLine[] {
  const { lines, description, display } = invoice;
  if (!display)
    return lines.map((line) => ({
      description: line.description ?? description,
      price: line.price,
      seconds: line.seconds,
      amount: line.amount
    }));
  const sources = new Map(lines.flatMap((line) => (line.entryIds ?? []).map((id) => [id, line] as const)));
  const running = new Map<Invoice["lines"][number], number>();
  const groups = new Map<string, PublicLine>();
  for (const row of display.rows) {
    const source = sources.get(row.id);
    if (!source) continue;
    const { price } = source;
    const { seconds } = row;
    const previous = running.get(source) ?? 0;
    const amount = lineAmount(previous + seconds, price) - lineAmount(previous, price);
    running.set(source, previous + seconds);
    const label = lineCaption(invoice, source.description, row.label);
    const key = display.mode === "detailed" ? row.id : label;
    const group = groups.get(key) ?? { description: label, price, seconds: 0, amount: 0 };
    group.seconds += seconds;
    group.amount += amount;
    if (price !== group.price) {
      group.prices ??= [group.price];
      if (!group.prices.includes(price)) group.prices.push(price);
    }
    groups.set(key, group);
  }
  return Array.from(groups.values());
}
