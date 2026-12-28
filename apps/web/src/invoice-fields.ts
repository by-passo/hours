import type { Invoice } from "../../../packages/contracts/index.ts";
import { invoiceFields, type InvoiceDisplay, type InvoiceField } from "../../../packages/contracts/invoice.ts";
import { taskText } from "../../../packages/tracking/index.ts";
import type { WorkRow } from "./invoice-work.ts";

export const names: Record<InvoiceField, string> = {
  project: "Project",
  task: "Task",
  date: "Date",
  user: "Issuer"
};
export const initialDisplay: InvoiceDisplay = {
  mode: "single",
  primary: "project",
  // Including tracked text is an explicit choice in either multi-line format.
  fields: invoiceFields.map((field) => ({ field, visible: field === "project" || field === "date" })),
  rows: []
};

export function draftDisplay(display: Invoice["display"]): InvoiceDisplay {
  if (!display) return initialDisplay;
  // Older drafts let the owner position both Task and Description. Keep the
  // first enabled position, or the first of the two when both were hidden.
  const aliases = display.fields.filter(({ field }) => field === "task" || field === "description");
  const kept = aliases.find((item) => item.visible) ?? aliases[0];
  // Both old chips were on by default. Even if one session had approved
  // wording, that default isn't permission to publish the others' task text.
  const oldDefault =
    aliases.length === 2 &&
    aliases.every((item) => item.visible) &&
    (!display.rows.length || display.rows.some((row) => !row.description));
  const fields: InvoiceDisplay["fields"] = [];
  for (const item of display.fields) {
    if (item === kept) fields.push({ field: "task", visible: item.visible && !oldDefault });
    else if (item.field !== "task" && item.field !== "description" && item.field !== "tags")
      fields.push({ field: item.field, visible: item.visible });
  }
  const secondary = display.secondary === "description" ? "task" : display.secondary;
  const rows = display.rows.map(({ id, seconds, label, description }) => ({ id, seconds, label, description }));
  return { ...display, fields, secondary, rows };
}

export function lineFields(display: InvoiceDisplay): InvoiceField[] {
  if (display.mode === "single") return [];
  if (display.mode === "grouped") return display.secondary ? [display.primary, display.secondary] : [display.primary];
  return display.fields.filter((item) => item.visible).map((item) => item.field);
}

export function displaySelection(
  display: InvoiceDisplay,
  selected: WorkRow[],
  issuer: string,
  taskNames: Map<string, string>
): InvoiceDisplay {
  const fields = lineFields(display);
  const rows = selected.map(({ entry, name, day }) => {
    const description = taskNames.get(entry.id)?.trim() || undefined;
    // Only the selected fields enter the caption. Never use an imported
    // person's name or email for the solo issuer.
    const task = description || taskText(entry) || (display.mode === "grouped" ? "Untitled" : "");
    const values = { project: name, user: issuer, date: day, task };
    const label = fields
      .map((field) => values[field]?.trim())
      .filter(Boolean)
      .join(" · ");
    return {
      id: entry.id,
      seconds: entry.end! - entry.start,
      label: display.mode === "single" ? "" : label || "Services",
      description
    };
  });
  return { ...display, rows };
}
