import { expect, test } from "vite-plus/test";
import { importClockify } from "../../../packages/import/archive.ts";
import { empty } from "../../../packages/contracts/index.ts";
import { invoiceDisplay, type InvoiceDisplay } from "../../../packages/contracts/invoice.ts";
import { documentLines } from "../../../packages/billing/presentation.ts";
import { displaySelection, draftDisplay, initialDisplay } from "./invoice-fields.ts";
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

test("grouping by project then task prints the same tasks as Review entries", () => {
  const rows = example().slice(0, 4);
  const display = displaySelection({ ...initialDisplay, mode: "grouped", secondary: "task" }, rows, "Owner", new Map());
  const lines = [
    { price: 1800, seconds: 1202, amount: 601, entryIds: ["1", "2", "4"] },
    { price: 7200, seconds: 3600, amount: 7200, entryIds: ["3"] }
  ];
  expect(documentLines({ display, description: "Work", lines })).toMatchObject([
    { description: "Alpha · Design", seconds: 3602, amount: 7201, prices: [1800, 7200] },
    { description: "Alpha · Review", seconds: 1200, amount: 600 }
  ]);
});

test("only visible, nonempty fields are joined and an invoice override replaces the tracked task once", () => {
  const rows = example().slice(0, 2);
  rows[1].entry.memo = " ";
  const layout: InvoiceDisplay = { ...initialDisplay, mode: "detailed" };
  const details = new Map([["1", "  Reviewed text  "]]);
  const labels = () => displaySelection(layout, rows, "Owner", details).rows.map((row) => row.label);
  expect(labels()).toEqual(["Alpha · 2026-11-29", "Alpha · 2026-11-29"]);
  layout.fields = layout.fields.map((item) => ({ ...item, visible: item.field !== "user" }));
  expect(labels()).toEqual(["Alpha · Reviewed text · 2026-11-29", "Alpha · 2026-11-29"]);
  layout.fields.reverse();
  details.clear();
  expect(labels()).toEqual(["2026-11-29 · Design · Alpha", "2026-11-29 · Alpha"]);
  layout.primary = "task";
  layout.mode = "grouped";
  expect(labels()).toEqual(["Design", "Untitled"]);
  layout.mode = "single";
  expect(JSON.stringify(displaySelection(layout, rows, "Owner", details))).not.toContain("Design");
});

test("old draft fields merge in place without rewriting saved or already issued labels", () => {
  const fields = ["task", "date", "description", "tags", "project", "user"].map((field) => ({
    field,
    visible: field !== "task"
  }));
  const id = crypto.randomUUID();
  const old = invoiceDisplay.parse({
    mode: "grouped",
    primary: "project",
    secondary: "description",
    fields,
    rows: [{ id, label: "Alpha · No description", seconds: 1 }]
  });
  const layout = draftDisplay(old);
  expect(layout.secondary).toBe("task");
  expect(layout.fields.map((item) => item.field)).toEqual(["date", "task", "project", "user"]);
  expect(layout.fields[1].visible).toBe(true);
  expect(invoiceDisplay.parse(layout)).toEqual(layout);
  expect(invoiceDisplay.safeParse({ ...layout, fields: layout.fields.slice(1) }).success).toBe(false);
  expect(invoiceDisplay.safeParse({ ...layout, primary: "task" }).success).toBe(false);
  expect(displaySelection(layout, example(), "Owner", new Map()).rows[0].label).toBe("Alpha · Design");
  expect(old.fields).toEqual(fields);
  const lines = [{ price: 1800, seconds: 1, amount: 1, entryIds: [id] }];
  expect(documentLines({ display: old, description: "Work", lines })[0].description).toBe("Alpha · No description");
  const defaults = invoiceDisplay.parse({
    ...old,
    mode: "detailed",
    fields: fields.map(({ field }) => ({ field, visible: true }))
  });
  const detailed = draftDisplay(defaults);
  expect(detailed.fields.find((item) => item.field === "task")?.visible).toBe(false);
  expect(displaySelection(detailed, example(), "Owner", new Map()).rows[0].label).not.toContain("Design");
  const reviewed = { id: crypto.randomUUID(), label: "Approved", description: "Approved", seconds: 1 };
  const mixed = draftDisplay({ ...defaults, rows: [reviewed, ...defaults.rows] });
  expect(mixed.fields.find((item) => item.field === "task")?.visible).toBe(false);
  expect(mixed.rows[0].description).toBe("Approved");
  const complete = draftDisplay({ ...defaults, rows: [reviewed] });
  expect(complete.fields.find((item) => item.field === "task")?.visible).toBe(true);
});

test("the editor retires tags without changing previous invoice snapshots or losing a task override", () => {
  const id = crypto.randomUUID();
  const fields = ["project", "task", "tags", "date", "user"].map((field) => ({ field, visible: true }));
  const rows = [{ id, label: "Design · Approved", description: "Design", tags: "Approved", seconds: 1 }];
  const old = invoiceDisplay.parse({ mode: "detailed", primary: "task", fields, rows });
  const layout = draftDisplay(old);
  expect(layout.fields).toEqual(fields.filter((item) => item.field !== "tags"));
  expect(layout.rows[0].description).toBe("Design");
  expect(layout.rows[0]).not.toHaveProperty("tags");
  expect(invoiceDisplay.parse(layout)).toEqual(layout);
  expect(old.rows).toEqual(rows);
  expect(invoiceDisplay.safeParse({ ...layout, rows }).success).toBe(false);
});

test("tasks combine stopped time, not gaps, and keep historical rates and source IDs", () => {
  const rows = example();
  const groups = groupTasks(rows);
  expect(groups.map((g) => g.seconds)).toEqual([3602, 1200, 10]);
  expect(groups[0].amount).toBe(7201);
  expect(groups[0].sessions.map((r) => r.entry.id)).toEqual(["1", "2", "3"]);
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

test("a joined session bills the adjusted time and doesn't report removed seconds as rounding", () => {
  const w = empty();
  const first = {
    kind: "time",
    line: 1,
    client: "Example",
    project: "Site",
    memo: "Design",
    currency: "USD",
    price: 3600,
    start: 0,
    end: 632,
    seconds: 632,
    amount: 632,
    billable: true,
    billing: "unknown",
    confirmed: true,
    sourceId: "first"
  } as const;
  const second = {
    ...first,
    line: 2,
    start: 600,
    end: 1200,
    seconds: 600,
    amount: 600,
    sourceId: "second"
  };
  importClockify(
    w,
    {
      account: { workspaceId: "w", userId: "u" },
      source: "Test",
      rows: [first, second],
      reviewedOverlaps: ["first", "second"],
      joinedOverlaps: [["first", "second"]]
    },
    1200
  );
  const work = available(w, w.clients[0].id);
  expect(groupTasks(work)[0]).toMatchObject({ seconds: 1200, amount: 1200 });
  expect(work.map((row) => row.original)).toEqual([undefined, 600]);
});
