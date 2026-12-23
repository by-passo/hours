import { expect, test } from "vite-plus/test";
import { empty, type ImportRow } from "../contracts/index.ts";
import { importClockify, reviewable } from "./archive.ts";

const account = { userId: "owner", workspaceId: "workspace" };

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
