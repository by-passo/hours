import type { DescriptionPart } from "../contracts/index.ts";
import { duration } from "../tracking/index.ts";
import type { Period } from "./calendar.ts";

export const fullDate = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

export function periodLabel({ from, through }: Partial<Period>) {
  if (!from || !through || from > through) return "";
  return fullDate.formatRange(new Date(from), new Date(through));
}

type Values = Partial<Period> & { project: string; client: string; seconds: number };

export function descriptionText(parts: DescriptionPart[], values: Values) {
  const fields = { ...values, period: periodLabel(values), time: duration(values.seconds) };
  let text = "";
  let hasField = false;
  for (const [index, part] of parts.entries()) {
    if (typeof part === "string") {
      // The default template joins fields with a middle dot. Suppress a
      // stranded joiner when a chip is off, preserving all other typed text.
      if (part === " · " && typeof parts[index - 1] === "object" && typeof parts[index + 1] === "object") continue;
      text += part;
      hasField = false;
    } else if (part.visible !== false) {
      if (hasField && parts[index - 1] === " · ") text += " · ";
      text += fields[part.field];
      hasField = true;
    }
  }
  return text.trim();
}
