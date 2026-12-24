import { expect, test } from "vite-plus/test";
import { clockifyBatchLimit, empty, type ImportRow } from "../../../packages/contracts/index.ts";
import { importClockify } from "../../../packages/import/archive.ts";
import { clientTree, confirmedRows, previewBatch, rowKey, summarize } from "./import-review.ts";
import { setChecked } from "./selection.ts";

const preview = { source: "Studio", user: "Owner", warnings: [], account: { userId: "u", workspaceId: "w" } };
const time = {
  kind: "time",
  sourceId: "entry",
  line: 1,
  project: "Website",
  client: "Studio",
  currency: "USD",
  start: 0,
  end: 3600,
  seconds: 3600,
  price: 4000,
  memo: "Notes",
  task: "Design",
  billable: true,
  billing: "unknown"
} as const;

test("the preview separates client currencies and excludes legacy summary rows from task hours", () => {
  const rows: ImportRow[] = [
    time,
    { ...time, sourceId: "second", start: 3600, end: 7200 },
    { ...time, sourceId: undefined, start: undefined, end: undefined },
    { ...time, sourceId: "other", currency: "EUR" },
    { kind: "clients", sourceId: "empty", client: "Empty", currency: "USD", line: 2 },
    {
      kind: "invoices",
      sourceId: "bill",
      client: "Studio",
      currency: "EUR",
      line: 3,
      number: "Test",
      total: 500,
      balance: 200,
      status: "Open",
      issued: "2024-01-01"
    }
  ];
  const tree = clientTree(rows);
  expect(tree).toHaveLength(3);
  const usd = tree.find((c) => c.name === "Studio" && c.currency === "USD")!;
  expect(usd.projects.get("Website")?.tasks.get("Design")?.seconds).toBe(7200);
  expect(usd.invoices).toEqual([]);
  expect(tree.find((c) => c.currency === "EUR")?.balance).toBe(200);
  expect(summarize(rows)).toMatchObject({ clients: 3, projects: 2, entries: 3, seconds: 10800 });
});

test("duplicate removal never transfers a release decision to another entry", () => {
  const w = empty();
  const other = { ...time, start: 3600, end: 7200, sourceId: "other", billing: "unbilled" } as const;
  const billed = { ...time, start: 7200, end: 10800, sourceId: "billed", invoiceNumber: "A" };
  importClockify(w, { ...preview, rows: [time] }, 1735689600);
  const replay = previewBatch({ ...preview, rows: [time, other, billed] }, w);
  expect(replay.skipped).toBe(1);
  expect(summarize(replay.rows).explicit).toEqual([rowKey(other)]);
  expect(
    confirmedRows(replay.rows, new Set([rowKey(time), rowKey(billed)])).some(
      (row) => row.kind === "time" && row.confirmed
    )
  ).toBe(false);
});

test("branch selection includes hidden tasks and untasked logs but never changes another client or locked time", () => {
  const rows: ImportRow[] = [
    time,
    { ...time, sourceId: "layout", task: "Layout", billing: "unbilled" },
    { ...time, sourceId: "misc", task: undefined },
    { ...time, sourceId: "mobile", project: "Mobile" },
    { ...time, sourceId: "other", currency: "EUR" },
    { ...time, sourceId: "invoiced", invoiceNumber: "A" },
    { ...time, sourceId: "billed", billing: "billed" },
    { ...time, sourceId: "free", billable: false },
    { ...time, sourceId: "unpriced", price: 0 },
    { ...time, sourceId: "unassigned", unassigned: "client" }
  ];
  const client = clientTree(rows).find((c) => c.currency === "USD" && c.eligible.length)!;
  const project = client.projects.get("Website")!;
  const task = project.tasks.get("Design")!;
  expect(task.eligible).toEqual(["time:entry"]);
  expect(project.eligible).toEqual(["time:entry", "time:layout", "time:misc"]);
  expect(client.eligible).toEqual([...project.eligible, "time:mobile"]);

  const initial = new Set(summarize(rows).eligible.map(rowKey));
  expect(initial.size).toBe(5);
  const withoutClient = setChecked(initial, client.eligible, false);
  expect([...withoutClient]).toEqual(["time:other"]);
  const withProject = setChecked(withoutClient, project.eligible, true);
  const withoutTask = setChecked(withProject, task.eligible, false);
  const records = confirmedRows(rows, withoutTask);
  expect(records).toHaveLength(rows.length);
  expect(records.filter((r) => r.kind === "time" && r.confirmed).map(rowKey)).toEqual([
    "time:layout",
    "time:misc",
    "time:other"
  ]);
  expect(initial.size).toBe(5);
});

test("large previews retain later records for a separate confirmation", () => {
  const rows = Array.from({ length: clockifyBatchLimit + 1 }, (_, i) => ({
    ...time,
    sourceId: `log-${i}`,
    start: 3600 * i,
    end: 3600 * (i + 1)
  }));
  const result = previewBatch({ ...preview, rows }, empty());
  expect(result.rows).toHaveLength(clockifyBatchLimit);
  expect(result.remaining).toEqual([rows.at(-1)]);
});

test("row 309 and competing Clockify logs stay in history without blocking the rest of the batch", () => {
  const w = empty();
  const tracked = {
    id: "existing",
    project: "p",
    rate: null,
    billable: false,
    revision: 1,
    memo: "",
    start: 100,
    end: 200
  };
  w.entries.push(tracked, { ...tracked, id: "running", start: 900, end: null });
  const log = (line: number, start: number, end: number) => ({
    ...time,
    line,
    sourceId: String(line),
    start,
    end,
    seconds: end - start
  });
  const input = [
    log(309, 120, 160),
    log(310, 200, 300),
    log(311, 330, 350),
    log(312, 300, 400),
    log(313, 370, 390),
    log(314, 400, 900),
    log(315, 950, 990),
    log(316, 330, 350)
  ];
  const { rows, conflicts, error } = previewBatch({ ...preview, rows: input }, w);
  expect(error).toBe("");
  expect(conflicts.size).toBe(6);
  expect(conflicts.get("time:309")).toMatchObject({ id: "existing" });
  expect(conflicts.get("time:311")).toMatchObject({ line: 312 });
  expect(conflicts.get("time:315")).toMatchObject({ id: "running" });
  expect(summarize(rows, conflicts).eligible.map(rowKey)).toEqual(["time:310", "time:314"]);
  expect(clientTree(rows, conflicts)[0].eligible).toEqual(["time:310", "time:314"]);
  const records = confirmedRows(rows, new Set(rows.map(rowKey)), conflicts);
  importClockify(w, { ...preview, rows: records }, 1735689600);
  expect(w.clockify?.time).toHaveLength(8);
  expect(w.entries).toHaveLength(4);
  expect(w.clockify?.time.filter((r) => r.confirmed).map((r) => r.line)).toEqual([310, 314]);
  expect(previewBatch({ ...preview, rows: input }, w).skipped).toBe(8);
});
