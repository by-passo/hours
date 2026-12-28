import { expect, test } from "vite-plus/test";
import { clockifyBatchLimit, empty, type ImportRow } from "../../../packages/contracts/index.ts";
import { maxPdfBase64 } from "../../../packages/contracts/invoice-pdf.ts";
import { importClockify } from "../../../packages/import/archive.ts";
import {
  bulkChoice,
  clientTree,
  confirmedRows,
  previewBatch,
  resolveOverlaps,
  trackerSelection,
  rowKey,
  summarize
} from "./import-review.ts";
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

test("PDFs follow their invoice batch and can fill missing copies without new records", () => {
  const w = empty();
  const invoice = {
    kind: "invoices",
    sourceId: "old",
    client: "Studio",
    currency: "USD",
    line: 1,
    number: "First",
    total: 500,
    balance: 0,
    status: "PAID",
    issued: "2024-01-01"
  } as const;
  const pdf = { sourceId: "old", data: btoa("%PDF-1.7\n%%EOF") };
  const draft = { ...preview, rows: [invoice], pdfs: [pdf] };
  expect(previewBatch(draft, w).pdfs).toEqual([pdf]);
  importClockify(w, draft, 1);
  expect(previewBatch(draft, w)).toMatchObject({ rows: [], skipped: 1, pdfs: [pdf] });
  expect(previewBatch(draft, { ...w, invoicePdfIds: ["old"] }).pdfs).toEqual([]);
  const later = { ...pdf, sourceId: "later" };
  const rows: ImportRow[] = Array.from({ length: clockifyBatchLimit }, (_, i) => ({
    kind: "clients",
    sourceId: String(i),
    client: "Client " + i,
    line: i + 2,
    currency: "USD"
  }));
  rows.push({ ...invoice, number: "Last", sourceId: later.sourceId });
  const batch = previewBatch({ ...draft, rows: [invoice, ...rows], pdfs: [pdf, later] }, w);
  expect(batch.pdfs).toEqual([pdf]);
  expect(batch.remainingPdfs).toEqual([later]);
});

test("large PDF sets keep each copy with its invoice through the last onboarding batch", () => {
  const w = empty();
  const data = new Blob(["A".repeat(maxPdfBase64)]);
  const pdfs = ["one", "two", "three"].map((sourceId) => ({ sourceId, data }));
  const rows: ImportRow[] = pdfs.map(({ sourceId }, index) => ({
    kind: "invoices",
    sourceId,
    client: "Studio",
    currency: "USD",
    line: index + 1,
    number: sourceId,
    total: 500,
    balance: 0,
    status: "PAID",
    issued: "2024-01-01"
  }));
  const first = previewBatch({ ...preview, rows, pdfs }, w);
  expect(first.rows).toEqual(rows.slice(0, 2));
  expect(first.pdfs).toEqual(pdfs.slice(0, 2));
  importClockify(w, { ...preview, rows: first.rows }, 1);
  const second = previewBatch({ ...preview, rows: first.remaining, pdfs: first.remainingPdfs }, w);
  expect(second.rows).toEqual(rows.slice(2));
  expect(second.pdfs).toEqual(pdfs.slice(2));
  expect(second.remainingPdfs).toEqual([]);
  expect(second.remaining).toEqual([]);
});

test("the preview separates client currencies and excludes legacy summary rows from task hours", () => {
  const rows: ImportRow[] = [
    time,
    { ...time, sourceId: "second", start: 3600, end: 7200, task: "Other source name" },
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
  expect(usd.projects.get("Website")?.tasks.get("Notes")?.seconds).toBe(7200);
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
    { ...time, sourceId: "layout", memo: "", task: "Layout", billing: "unbilled" },
    { ...time, sourceId: "misc", memo: "", task: undefined },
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
  const task = project.tasks.get("Notes")!;
  expect(project.tasks.get("Layout")?.eligible).toEqual(["time:layout"]);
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

test("review brings each overlap together once and never selects a winner by order", () => {
  const first = { ...time, start: 0, end: 92, seconds: 92 };
  const next = { ...time, sourceId: "next", start: 60, end: 120, seconds: 60 };
  const adjacent = { ...time, sourceId: "after", start: 120, end: 180, seconds: 60 };
  const result = previewBatch({ ...preview, rows: [next, adjacent, first] }, empty());
  expect(result.groups).toHaveLength(1);
  const [group] = result.groups;
  expect(group.rows).toEqual([first, next]);
  expect(group.shared).toBe(32);
  const selected = new Set(result.rows.map(rowKey));
  const chosen = resolveOverlaps(result.groups, new Map([[group.key, [rowKey(next)]]]));
  expect(chosen.pending).toBe(0);
  expect(chosen.allowed).toEqual(new Set(["time:next"]));
  const records = confirmedRows(result.rows, selected, result.conflicts, chosen.allowed);
  expect(records.filter((r) => r.kind === "time" && r.confirmed).map(rowKey)).toEqual(["time:next", "time:after"]);
  expect(resolveOverlaps(result.groups, new Map([[group.key, []]]))).toMatchObject({ pending: 0, allowed: new Set() });
  const both = resolveOverlaps(result.groups, new Map([[group.key, ["time:entry", "time:next"]]]));
  expect(both.pending).toBe(0);
  const eligible = summarize(result.rows, result.conflicts, both.allowed).eligible;
  expect(trackerSelection(eligible, selected, result.groups)).toMatchObject({
    seconds: 180,
    joinedOverlaps: [["entry", "next"]]
  });
  selected.delete("time:next");
  expect(trackerSelection(eligible, selected, result.groups)).toMatchObject({ seconds: 152, joinedOverlaps: [] });
  const equal = previewBatch({ ...preview, rows: [first, { ...first, sourceId: "next" }] }, empty());
  expect(resolveOverlaps(equal.groups, new Map([[equal.groups[0].key, ["time:entry", "time:next"]]]))).toMatchObject({
    pending: 1,
    allowed: new Set()
  });
  const w = empty();
  importClockify(w, { ...preview, rows: [{ ...next, sourceId: "tracked", confirmed: true }] }, 200);
  const changed = previewBatch({ ...preview, rows: result.rows }, w);
  expect(resolveOverlaps(changed.groups, new Map([[group.key, [rowKey(next)]]])).allowed.size).toBe(0);
});

test("a batch boundary does not separate the entries in an overlap", () => {
  const rows = Array.from({ length: clockifyBatchLimit }, (_, i) => ({
    ...time,
    sourceId: String(i),
    start: i * 3600,
    end: (i + 1) * 3600
  }));
  rows.push({ ...rows[rows.length - 1], sourceId: "same" });
  const result = previewBatch({ ...preview, rows }, empty());
  expect(result.rows).toHaveLength(clockifyBatchLimit - 1);
  expect(result.remaining).toEqual(rows.slice(-2));
});

test("repeated descriptions share a task and keep their individual prices and eligibility", () => {
  const rows = [
    time,
    { ...time, sourceId: "second", memo: " Notes ", task: "Other name", price: 2000, billing: "billed" as const },
    { ...time, sourceId: "other", memo: "Layout" },
    { ...time, sourceId: "other-task", memo: "", task: undefined }
  ];
  const branch = clientTree(rows)[0].projects.get("Website")!;
  const notes = branch.tasks.get("Notes")!;
  expect(notes.rows.map((entry) => entry.price)).toEqual([4000, 2000]);
  expect(notes.eligible).toEqual([rowKey(time)]);
  expect(notes.seconds).toBe(7200);
  expect(branch.billed).toBe(3600);
  expect(branch.seconds).toBe(14400);
  expect(branch.tasks.get("")!.rows).toHaveLength(1);
});

test("apply to all skips incompatible pairs and never releases tracked entries", () => {
  const w = empty();
  const entry = (start: number, end: number) => ({
    ...time,
    sourceId: start + "-" + end,
    start,
    end,
    seconds: end - start
  });
  const rows = [entry(0, 20), entry(15, 22), entry(25, 35), entry(27, 33), entry(40, 50), entry(45, 55)];
  w.entries.push({
    id: "live",
    project: "p",
    rate: null,
    billable: false,
    revision: 1,
    memo: "",
    start: 53,
    end: null
  });
  const { groups } = previewBatch({ ...preview, rows }, w);
  expect(groups.map((g) => bulkChoice(g, "both"))).toEqual([[rowKey(rows[0]), rowKey(rows[1])], undefined, undefined]);
  expect(groups.map((g) => bulkChoice(g, "last"))).toEqual([[rowKey(rows[1])], [rowKey(rows[3])], undefined]);
  expect(groups.map((g) => bulkChoice(g, "history"))).toEqual([[], [], []]);
  expect(groups.map((g) => bulkChoice(g, "first"))).toEqual([[rowKey(rows[0])], [rowKey(rows[2])], [rowKey(rows[4])]]);
});

test("the preview uses the same project colors as imported work, even for matching project names", () => {
  const w = empty();
  const project = {
    kind: "projects",
    sourceId: "project",
    line: 1,
    client: "Studio",
    project: "Website",
    price: 1000,
    currency: "USD"
  } as const;
  importClockify(w, { ...preview, rows: [project] }, 10000);
  w.projects[0].color = "#123456";
  const source = {
    ...preview,
    rows: [
      time,
      { ...project, sourceId: "other-project", client: "Example" },
      { ...project, sourceId: "new-currency", currency: "BRL" as const },
      { ...time, sourceId: "log-only", project: "Brand", start: 3600, end: 7200 }
    ]
  };
  const { colors, rows } = previewBatch(source, w);
  expect(colors.size).toBe(4);
  expect(new Set(colors.values()).size).toBe(4);
  expect(w.projects).toHaveLength(1);
  importClockify(w, { ...preview, rows: confirmedRows(rows, new Set([rowKey(source.rows[3])])) }, 10000);
  expect(w.projects.map((p) => p.color)).toEqual([...colors.values()]);
  expect(w.projects[0].color).toBe("#123456");
});

test("joining sessions with the same start gives the shorter session its complete interval", () => {
  const w = empty();
  const source = { ...preview, rows: [time, { ...time, sourceId: "short", end: 600, seconds: 600 }] };
  const { groups, rows, conflicts } = previewBatch(source, w);
  const allowed = new Set(rows.map(rowKey));
  const tracker = trackerSelection(summarize(rows, conflicts, allowed).eligible, allowed, groups);
  expect(tracker.seconds).toBe(3600);
  importClockify(
    w,
    {
      ...preview,
      rows: confirmedRows(rows, allowed, conflicts, allowed),
      reviewedOverlaps: ["entry", "short"],
      joinedOverlaps: tracker.joinedOverlaps
    },
    3600
  );
  expect(w.entries).toMatchObject([
    { start: 600, end: 3600 },
    { start: 0, end: 600 }
  ]);
});
