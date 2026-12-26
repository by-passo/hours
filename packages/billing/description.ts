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
  return parts
    .map((part) => (typeof part === "string" ? part : fields[part.field]))
    .join("")
    .trim();
}
