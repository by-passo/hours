import { expect, test } from "vite-plus/test";
import { empty, type ImportRow } from "../contracts/index.ts";
import { fillImportedTasks, importClockify } from "./archive.ts";
import { reviewable } from "./overlaps.ts";

const account = { userId: "owner", workspaceId: "workspace" };

test("released work uses the log description first and fills only untouched legacy blanks from the source task", () => {
  const w = empty();
  const rows: ImportRow[] = ["Research", "", "", ""].map((memo, i) => ({
    kind: "time",
    client: "Example",
    project: "Website",
    currency: "USD",
    line: i + 1,
    sourceId: String(i),
    start: i * 60,
    end: i * 60 + 60,
    seconds: 60,
    price: 3000,
    billable: true,
    billing: "unbilled",
    memo,
    task: "Planning",
    confirmed: true
  }));
  const input = { account, source: "Example", rows };
  importClockify(w, input, 1735689600);
  const names = () => w.entries.map((entry) => entry.memo);
  expect(names()).toEqual(["Research", "Planning", "Planning", "Planning"]);
  expect(w.clockify?.time[1].memo).toBe("");
  for (const entry of w.entries.slice(1)) entry.memo = "";
  w.entries[2].revision++; // Cleared by the owner.
  w.entries[3].revision++; // Reserved without an edit.
  w.entries[3].invoice = "draft";
  fillImportedTasks(w);
  expect(names()).toEqual(["Research", "Planning", "", "Planning"]);
  expect(importClockify(w, input, 1735689600).skipped).toBe(4);
});

test("Clockify references are historical evidence, not instructions to advance the counter", () => {
  const w = empty();
  const first = {
    kind: "invoices",
    client: "Example",
    currency: "USD",
    issued: "2024-01-02",
    line: 1,
    total: 10000,
    balance: 2000,
    status: "Partial"
  } as const;
  const rows = ["2024-01-004", "OTHER-2024-01-008", "2024-03-678", "custom-901"].map((number) => ({
    ...first,
    sourceId: `invoice-${number}`,
    number
  }));
  importClockify(w, { account, source: "Example", rows }, 1735689600);
  expect(w.counters).toEqual({});
  expect(w.invoices).toEqual([]);
  expect(w.clockify?.invoices.map((r) => r.number)).toEqual(rows.map((r) => r.number));
});

test("an active project can create a client, project and rate without creating time or invoices", () => {
  const w = empty();
  const design = {
    kind: "projects",
    sourceId: "design",
    client: "Studio",
    project: "Design",
    currency: "USD",
    price: 4000,
    line: 2
  } as const;
  const input = {
    account,
    source: "Test",
    rows: [
      design,
      { ...design, sourceId: "closed", project: "Closed", archived: true, line: 3 },
      { ...design, sourceId: "unpriced", project: "Unpriced", price: undefined, line: 4 }
    ]
  };
  importClockify(w, input, 1735689600);
  expect(importClockify(w, input, 1735689600).skipped).toBe(3);
  expect(w.clockify?.projects).toHaveLength(3);
  expect(w.clients).toMatchObject([{ name: "Studio", currency: "USD" }]);
  expect(w.projects).toMatchObject([{ name: "Design", client: w.clients[0].id, rates: [{ price: 4000 }] }]);
  expect(w.projects[0].rates[0].name).toBe("Standard");
  const revision = w.projects[0].revision;
  const setupRevision = w.setupRevision;
  const next = { ...design, sourceId: "second", price: 5500 };
  importClockify(w, { ...input, rows: [next] }, 1735689600);
  expect(w.projects[0].rates[1].name).toBe("Standard 2");
  expect(w.projects[0].revision).toBe((revision ?? 0) + 1);
  expect(w.setupRevision).toBe((setupRevision ?? 0) + 1);
  expect(w.entries).toEqual([]);
  expect(w.invoices).toEqual([]);
});

test("legacy summaries stay private and older invoices without source IDs are not duplicated", () => {
  const w = empty();
  const row: ImportRow = {
    kind: "time",
    client: "Client",
    project: "Project",
    memo: "Work",
    line: 2,
    seconds: 90,
    amount: 100,
    price: 4000,
    currency: "USD",
    billable: true,
    billing: "unbilled"
  };
  const bill = {
    kind: "invoices",
    client: "Client",
    currency: "USD",
    line: 2,
    issued: "2024-01-01",
    total: 100,
    balance: 0,
    status: "PAID",
    number: "old"
  } as const;
  w.clockify = {
    source: "Original",
    invoices: [bill],
    batches: [],
    projects: [],
    time: [{ ...row, id: "summary", batch: "legacy", revision: 1 }]
  };
  const input = { account, source: "Original", rows: [{ ...bill, sourceId: "bill" }] };
  expect(importClockify(w, input, 1735689600).skipped).toBe(1);
  expect(reviewable(w.clockify.time[0])).toBe(false);
  expect(w.entries).toEqual([]);
  expect(w.clockify.invoices).toHaveLength(1);
});

test("a changed time interval cannot turn the same Clockify ID into more billable work", () => {
  const w = empty();
  const row: ImportRow = {
    kind: "time",
    client: "Example",
    currency: "USD",
    project: "Site",
    memo: "Example",
    line: 2,
    sourceId: "entry",
    start: 600,
    end: 1500,
    seconds: 900,
    price: 3000,
    billing: "unbilled",
    billable: true,
    confirmed: true
  };
  importClockify(w, { account, source: "Example", rows: [row] }, 1735689600);
  expect(() =>
    importClockify(w, { account, source: "Example", rows: [{ ...row, start: 4200, end: 5100 }] }, 1735689600)
  ).toThrow(/differs/);
  expect(w.entries).toHaveLength(1);
});

test("only explicitly reviewed, mutually compatible imports can reach the tracker", () => {
  const input = { account, source: "Example" };
  const log = (sourceId: string, start: number, end: number, confirmed: boolean): ImportRow => ({
    kind: "time",
    sourceId,
    client: "Example",
    currency: "USD",
    project: "Design",
    memo: "",
    line: 1,
    start,
    end,
    seconds: end - start,
    price: 3000,
    billing: "unknown",
    billable: true,
    confirmed
  });
  const early = log("early", 0, 100, true);
  const middle = log("middle", 90, 110, false);
  const late = log("late", 100, 200, true);
  const rows = [middle, late, early];
  const w = empty();
  expect(() => importClockify(w, { ...input, rows }, 300)).toThrow(/overlap/i);
  const reviewedOverlaps = ["early", "late", "middle"];
  expect(() =>
    importClockify(w, { ...input, reviewedOverlaps, rows: [early, log("middle", 90, 110, true)] }, 300)
  ).toThrow(/overlap/i);
  expect(w.clockify).toBeUndefined();
  const choice = { ...input, rows, reviewedOverlaps: ["early", "late"] };
  importClockify(w, choice, 300);
  expect(w.entries.map((e) => e.start)).toEqual([100, 0]);
  expect(w.clockify?.time.map((r) => r.confirmed)).toEqual([false, true, true]);
  expect(importClockify(w, choice, 300).skipped).toBe(3);
  expect(() =>
    importClockify(w, { ...input, rows: [log("again", 190, 210, true)], reviewedOverlaps: ["again"] }, 300)
  ).toThrow(/overlap/i);
  expect(w.entries).toHaveLength(2);
});

test("keeping both clips only the tracker, preserves source intervals and assigns stable project colors", () => {
  const w = empty();
  const first = {
    kind: "time",
    client: "Example",
    project: "Research",
    currency: "USD",
    memo: "",
    price: 1200,
    line: 1,
    sourceId: "first",
    start: 0,
    end: 632,
    seconds: 632,
    billing: "unknown",
    billable: true,
    confirmed: true
  } as const;
  const second = { ...first, sourceId: "second", project: "Design", start: 600, end: 1200, seconds: 600, price: 3500 };
  const input = {
    account,
    source: "Example",
    rows: [second, first],
    reviewedOverlaps: ["first", "second"],
    joinedOverlaps: [["first", "second"] as [string, string]]
  };
  expect(() => importClockify(w, { ...input, joinedOverlaps: [["first", "missing"]] }, 2000)).toThrow(/overlap/i);
  expect(() => importClockify(w, { ...input, reviewedOverlaps: ["second"] }, 2000)).toThrow(/overlap/i);
  expect(() => importClockify(w, { ...input, rows: [first, { ...second, start: 10, end: 610 }] }, 2000)).toThrow(
    /overlap/i
  );
  expect(() => importClockify(w, { ...input, rows: [first, { ...first, sourceId: "second" }] }, 2000)).toThrow(
    /overlap/i
  );
  expect(w.clockify).toBeUndefined();
  importClockify(w, input, 2000);
  expect(w.entries).toMatchObject([
    { start: 600, end: 1200 },
    { start: 0, end: 600 }
  ]);
  expect(w.clockify?.time).toMatchObject([second, first]);
  expect(w.projects[0].color).not.toBe(w.projects[1].color);
  expect(w.projects.map((p) => p.rates[0].price)).toEqual([3500, 1200]);
  expect(importClockify(w, input, 2000).skipped).toBe(2);
  w.projects[0].color = "#123456";
  importClockify(
    w,
    { account, source: "Example", rows: [{ ...second, sourceId: "third", start: 1200, end: 1800 }] },
    2000
  );
  expect(w.projects[0].color).toBe("#123456");
  expect(w.projects).toHaveLength(2);
});
