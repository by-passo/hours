import type { Cycle, Period, Schedule } from "../../../packages/billing/calendar.ts";
import { fullDate, periodLabel } from "../../../packages/billing/description.ts";
export { fullDate, periodLabel };

export const cycleLabels = {
  weekly: "Weekly · Mon",
  fortnightly: "Every 14 days",
  monthly: "Monthly · 1st",
  off: "Off · Manual"
} satisfies Record<Cycle, string>;

export function periodUnit(cycle: Schedule["cycle"]) {
  return { weekly: "week", fortnightly: "fortnight", monthly: "month" }[cycle];
}

export const rangeLabel = (first: Period, today: string, last = first) =>
  periodLabel({ from: first.from, through: last.through > today ? today : last.through });

export function timeLabel(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  if (!hours && !minutes) return seconds ? `${seconds}s` : "0h";
  return [hours && `${hours}h`, minutes && `${minutes}m`].filter(Boolean).join(" ");
}

const month = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
const monthYear = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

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
