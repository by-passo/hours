import { expect, test } from "vite-plus/test";
import { empty } from "../../../packages/contracts/index.ts";
import { available, groupTasks, invoicePeriods, previousDescriptions, startingRange } from "./invoice-work.ts";

function example() {
  const w = empty();
  w.issuer.zone = "UTC";
  const rates = [
    { id: "a", name: "A", price: 1800 },
    { id: "b", name: "B", price: 7200 }
  ];
  w.projects = ["Alpha", "Beta"].map((name) => ({
    name,
    id: name,
    client: "c",
    color: "#ffffff",
    budget: null,
    rates
  }));
  const start = Date.parse("2026-11-29T12:00Z") / 1000;
  const entry = { project: "Alpha", revision: 1, memo: "Design", rate: "a", billable: true };
  w.entries = [
    { ...entry, id: "1", start, end: start + 1 },
    { ...entry, id: "2", start: start + 1, end: start + 2, memo: "Design " },
    { ...entry, id: "3", start: start + 2, end: start + 3602, rate: "b" },
    { ...entry, id: "4", start: start + 3602, end: start + 4802, memo: "Review" },
    { ...entry, id: "5", start: start + 4802, end: start + 4812, project: "Beta" }
  ];
  return available(w, "c");
}

test("tasks combine stopped time, not gaps, and keep historical rates and source IDs", () => {
  const rows = example();
  const groups = groupTasks(rows);
  expect(groups.map((g) => g.seconds)).toEqual([3602, 1200, 10]);
  expect(groups[0].amount).toBe(7201);
  expect(groups[0].sessions.map((r) => r.entry.id)).toEqual(["1", "2", "3"]);
  expect(groupTasks(rows.map((row, i) => ({ ...row, task: i === 0 ? "Task" : "" })))).toHaveLength(4);
});

test("earlier workspaces use the latest issued text linked to just that project and client", () => {
  const w = empty();
  w.entries = example().map(({ entry }, i) => ({ ...entry, invoice: ["one", "two", "draft", "both", "both"][i] }));
  const bill = {
    client: "c",
    revision: 1,
    balance: 0,
    total: 100,
    currency: "USD" as const,
    due: "2026-12-31",
    lines: [],
    receipts: [],
    instructions: "One time only"
  };
  w.invoices = [
    { ...bill, id: "draft", description: "Unfinished" },
    { ...bill, id: "both", number: "A-2026-12-011", issued: "2026-12-20", description: "Combined" },
    { ...bill, id: "one", number: "A-2026-12-009", issued: "2026-12-19", description: "Earlier" },
    { ...bill, id: "two", number: "A-2026-12-010", issued: "2026-12-19", description: "Latest" }
  ];
  expect(previousDescriptions(w, "c")).toEqual(new Map([["Alpha", ["Latest"]]]));
  expect(previousDescriptions(w, "other").size).toBe(0);
  w.invoices[3].description = "Pay via https://example.test/old";
  expect(previousDescriptions(w, "c").size).toBe(0);
});

test("period browser starts with today even without work and represents gaps and manual ranges", () => {
  const rows = example();
  const today = "2026-12-23";
  const weekly = { cycle: "weekly" } as const;
  const periods = invoicePeriods(weekly, today, "2026-11-28", rows);
  expect(periods.map((p) => p.seconds)).toEqual([0, 0, 0, 0, 4812]);
  expect(periods[0]).toMatchObject({ from: "2026-12-21", through: today, label: "This week" });
  expect(periods[1].label).toBe("Last week");
  expect(startingRange(rows, today, weekly)).toEqual({ from: "2026-11-23", through: "2026-11-29" });
  expect(startingRange(rows, today)).toEqual({ from: "2026-11-29", through: "2026-11-29" });
  const months = invoicePeriods({ cycle: "monthly" }, today, "2026-11-28", rows);
  expect(months[1]).toMatchObject({ through: "2026-11-30", label: "Last month", seconds: 4812 });
  expect(invoicePeriods({ cycle: "fortnightly", anchor: "2026-12-07" }, today, today, [])[0]).toMatchObject({
    from: "2026-12-21",
    through: today,
    label: "This fortnight"
  });
});
