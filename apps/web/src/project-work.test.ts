import { expect, test } from "vite-plus/test";
import type { Entry, Invoice, Project } from "../../../packages/contracts/index.ts";
import { nextReview, projectCycle } from "../../../packages/billing/calendar.ts";
import { issuesInPeriod, projectGroups, projectWork } from "./project-work.ts";

const project: Project = {
  id: "project",
  client: "client",
  name: "Project",
  budget: null,
  color: "#123456",
  rates: [
    { id: "a", name: "Standard", price: 1800 },
    { id: "b", name: "Other", price: 1800 },
    { id: "c", name: "Premium", price: 7200 }
  ]
};

const monday = new Date(2026, 2, 9).getTime() / 1000;
function session(start: number, end: number | null, extra?: Partial<Entry>): Entry {
  return {
    id: String(start),
    project: project.id,
    revision: 1,
    rate: "a",
    billable: true,
    memo: "",
    start,
    end,
    ...extra
  };
}

test("all time counts toward the budget, but only available work is priced, once per price", () => {
  const entries = [
    session(monday, monday + 1),
    session(monday + 1, monday + 2, { rate: "b" }),
    session(monday + 2, monday + 5, { rate: "c" }),
    session(monday + 5, monday + 10, { billable: false }),
    session(monday + 10, monday + 12, { invoice: "draft" }),
    session(monday + 12, monday + 15, { invoice: "issued" }),
    session(monday + 15, monday + 20, { project: "another project", rate: "another rate" }),
    session(monday + 20, null)
  ];
  const work = projectWork(project, entries, monday + 25);
  expect(work.spent).toBe(20);
  expect(work.billable).toBe(15);
  expect(work.unbilled).toBe(7);
  expect(work.periods.at(-1)?.spent).toBe(20);
  expect(work.periods.at(-1)?.cumulativeValue).toBe(10);
});

test("a local Monday clips the weekly rows, not the original session or its billable seconds", () => {
  const entry = session(monday - 1, monday + 1);
  const work = projectWork(project, [entry], monday + 60);
  expect(work.periods.map((week) => week.spent)).toEqual([0, 0, 0, 1, 1]);
  expect(work.periods.map((week) => week.cumulativeValue)).toEqual([0, 0, 0, 1, 1]);
  expect(work.periods.at(-2)?.start).toBe(new Date(2026, 2, 2).getTime() / 1000);
  expect(work.periods.at(-1)?.rows).toEqual([{ entry, start: monday, seconds: 1 }]);
  expect(entry.start).toBe(monday - 1);
  expect(work.unbilled).toBe(1);
});

test("older weeks remain available without changing cumulative totals", () => {
  const start = new Date(2026, 1, 1, 12).getTime() / 1000;
  const entries = [session(start, start + 3600)];
  const recent = projectWork(project, entries, monday);
  expect(recent.periods.every((week) => !week.rows.length)).toBe(true);
  expect(recent.periods.every((week) => week.cumulativeValue === 1800 && week.cumulativeTime === 3600)).toBe(true);
  expect(recent.hasEarlier).toBe(true);
  const previous = projectWork(project, entries, monday, -5);
  expect(previous.hasEarlier).toBe(false);
  expect(previous.periods.reduce((sum, week) => sum + week.spent, 0)).toBe(3600);
  expect(previous.spent).toBe(recent.spent);
  expect(previous.unbilled).toBe(recent.unbilled);
});

test("a historical page carries in earlier seconds, not later time or rounded line amounts", () => {
  const start = new Date(2026, 0, 5).getTime() / 1000;
  const entries = [session(start - 1, start + 1), session(monday, monday + 3600)];
  const { periods, spent, unbilled } = projectWork(project, entries, monday + 3600, -5);
  expect(periods[0]).toMatchObject({ start, spent: 1, cumulativeTime: 2, cumulativeValue: 1 });
  expect(periods.at(-1)?.cumulativeValue).toBe(1);
  expect(spent).toBe(3602);
  expect(unbilled).toBe(1801);
});

test("task and owner breakdowns retain the original sessions and separate unassigned work", () => {
  const entries = [
    session(monday, monday + 1, { memo: "Research" }),
    session(monday + 1, monday + 2, { rate: "b", memo: "Research " }),
    session(monday + 2, monday + 62, { billable: false }),
    session(monday + 62, null, { memo: "Research" })
  ];
  const { rows } = projectWork(project, entries, monday + 63).periods.at(-1)!;
  const tasks = projectGroups(project, rows, false);
  expect(tasks).toMatchObject([
    { title: "", seconds: 60, amount: 0 },
    { title: "Research", seconds: 3, amount: 1 }
  ]);
  expect(tasks[1].sessions.map((row) => row.entry)).toEqual([entries[3], entries[1], entries[0]]);
  expect(projectGroups(project, rows, true)).toMatchObject([{ title: "Workspace owner", seconds: 63, amount: 1 }]);
});

function invoice(id: string, issued?: string): Invoice {
  return {
    id,
    revision: 1,
    client: "client",
    issued,
    number: issued && id,
    currency: "USD",
    total: 3600,
    balance: 3600,
    description: "Services",
    instructions: "",
    due: "2026-04-01",
    receipts: [],
    lines: [{ price: 1800, seconds: 7200, amount: 3600, entryIds: [id, "other"] }]
  };
}

test("project shares, draft reservations and issued dates are separate from available work", () => {
  const invoices = [invoice("draft"), invoice("earlier", "2026-02-28"), invoice("issued", "2026-03-09")];
  const entries = invoices.map(({ id }, i) => session(monday + i * 3600, monday + (i + 1) * 3600, { id, invoice: id }));
  entries.push(session(monday - 3600, monday, { id: "other", project: "other", invoice: "draft" }));
  const { bills, periods, unbilled } = projectWork(project, entries, monday + 10800, 0, invoices);
  expect(unbilled).toBe(0);
  expect(bills).toHaveLength(3);
  expect(bills.every((bill) => bill.seconds === 3600 && bill.amount === 1800)).toBe(true);
  expect(issuesInPeriod(bills, periods[4])).toEqual({ bills: [bills[2]], prior: false });
  expect(issuesInPeriod(bills, periods[3])).toEqual({ bills: [bills[1]], prior: true });
  expect(issuesInPeriod(bills, periods[0])).toEqual({ bills: [], prior: false });
});

test("project review dates skip the current boundary and retain the original fortnightly anchor", () => {
  expect(projectCycle(project)).toBe("weekly");
  expect(projectCycle({ ...project, rates: [] })).toBe("off");
  expect(projectCycle({ ...project, client: null })).toBe("off");
  expect(projectCycle({ ...project, cycle: "off" })).toBe("off");
  expect(nextReview("2026-12-20", { cycle: "weekly" })).toBe("2026-12-21");
  expect(nextReview("2026-12-21", { cycle: "weekly" })).toBe("2026-12-28");
  expect(nextReview("2026-12-31", { cycle: "monthly" })).toBe("2027-01-01");
  expect(nextReview("2026-12-21", { cycle: "fortnightly", anchor: "2026-12-07" })).toBe("2027-01-04");
  expect(nextReview("2026-03-04", { cycle: "fortnightly", anchor: "2026-03-31" })).toBe("2026-03-31");
  expect(nextReview("2026-03-04")).toBeUndefined();
});
