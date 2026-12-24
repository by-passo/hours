import type { Cycle, Period, Schedule } from "../../../packages/billing/calendar.ts";

export const cycleLabels = {
  weekly: "Weekly · Mon",
  fortnightly: "Every 14 days",
  monthly: "Monthly · 1st",
  off: "Off · Manual"
} satisfies Record<Cycle, string>;

export function periodUnit(cycle: Schedule["cycle"]) {
  return { weekly: "week", fortnightly: "fortnight", monthly: "month" }[cycle];
}

const month = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
const monthYear = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
export const fullDate = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

export function periodLabel({ from, through }: Period) {
  if (!from || !through || from > through) return "";
  return fullDate.formatRange(new Date(from), new Date(through));
}

export function chartDate(from: string, cycle: Schedule["cycle"]) {
  return (cycle === "monthly" ? month : day).format(new Date(from));
}

export function relativePeriod(from: string, cycle: Schedule["cycle"], ago: number) {
  const unit = periodUnit(cycle);
  if (ago < 2) return `${ago ? "Last" : "This"} ${unit}`;
  if (cycle === "monthly") return monthYear.format(new Date(from));
  if (ago < 5) return `${ago} ${unit}s ago`;
  const prefix = cycle === "weekly" ? "Week of" : "Fortnight of";
  return `${prefix} ${fullDate.format(new Date(from))}`;
}
