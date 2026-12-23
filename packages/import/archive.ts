import {
  find,
  requireValid,
  type ArchivedTime,
  type ClockifyHistory,
  type ClockifyTime,
  type Command,
  type Entry,
  type ImportRow,
  type Workspace
} from "../contracts/index.ts";
import { standardName } from "../billing/rates.ts";

type Import = Extract<Command, { action: "import_clockify" }>["input"];
type Confirm = Extract<Command, { action: "confirm_unbilled" }>["input"];

export function reviewable(row: ClockifyTime) {
  return (
    row.billable &&
    !row.unassigned &&
    !row.invoiceNumber &&
    row.billing !== "billed" &&
    row.start !== undefined &&
    row.end !== undefined &&
    !!row.price
  );
}

// Half-open intervals: a session can start at the exact second another ends.
// A running timer occupies everything after its start. For overlapping source
// rows, hold both rather than picking a winner based on API pagination order.
export function overlappingTime(rows: ClockifyTime[], entries: Entry[]) {
  const conflicts = new Map<ClockifyTime, ClockifyTime | Entry>();
  const tracked = [...entries].sort((a, b) => a.start - b.start);
  type Timed = ClockifyTime & { start: number; end: number };
  const ordered = rows
    .filter((row): row is Timed => reviewable(row))
    .sort((a, b) => a.start - b.start || b.end - a.end);
  let index = 0;
  let furthest: Timed | undefined;
  for (const row of ordered) {
    if (furthest && row.start < furthest.end) {
      if (!conflicts.has(furthest)) conflicts.set(furthest, row);
      conflicts.set(row, furthest);
    }
    if (!furthest || row.end > furthest.end) furthest = row;
    while (index < tracked.length && (tracked[index].end ?? Infinity) <= row.start) index++;
    if (tracked[index]?.start < row.end) conflicts.set(row, tracked[index]);
  }
  return conflicts;
}

// Earlier imports can have no source ID. Still check them for conflicts when
// the same user returns with an API key.
function legacyKey(row: ImportRow) {
  if (row.kind === "invoices") return JSON.stringify([row.kind, row.number]);
  if (row.kind === "projects") return JSON.stringify([row.kind, row.client, row.currency, row.project]);
  if (row.kind === "time" && row.start !== undefined) return JSON.stringify([row.kind, row.start, row.end]);
}

function fingerprint(row: ImportRow) {
  // Omit transport metadata, review decisions and generated IDs on reimport.
  const fields = [
    "client",
    "project",
    "currency",
    "price",
    "unassigned",
    "archived",
    "number",
    "issued",
    "balance",
    "total",
    "status",
    "memo",
    "person",
    "task",
    "start",
    "end",
    "seconds",
    "billing",
    "billable",
    "invoiceNumber",
    "amount"
  ];
  return JSON.stringify(fields.map((key) => Reflect.get(row, key)));
}

export function checkImport(w: Workspace, { rows, source, account }: Import, now: number) {
  const history = w.clockify;
  requireValid(!history || history.source === source, "Use the original Clockify workspace for this import.");
  if (history?.account)
    requireValid(
      account.workspaceId === history.account.workspaceId && account.userId === history.account.userId,
      "Use the original Clockify workspace and user for this import."
    );
  let person = history?.person;
  const existing: ImportRow[] = history
    ? [...(history.clients ?? []), ...history.time, ...history.projects, ...history.invoices]
    : [];
  const seen = new Map<string, ImportRow>();
  for (const r of existing) {
    const key = r.sourceId ? `${r.kind}:${r.sourceId}` : legacyKey(r);
    if (key) seen.set(key, r);
  }
  const fresh: ImportRow[] = [];
  for (const row of rows) {
    const at = `Row ${row.line}: `;
    requireValid(row.sourceId, at + "missing Clockify ID.");
    const key = `${row.kind}:${row.sourceId}`;
    const previous = seen.get(key) ?? seen.get(legacyKey(row) ?? "");
    if (previous) {
      requireValid(
        fingerprint(previous) === fingerprint(row),
        at + "a previous record with this identity differs. Check your Clockify history."
      );
      continue;
    }
    if (row.kind === "time") {
      if (row.person) {
        requireValid(!person || person === row.person, at + "use the original Clockify user.");
        person = row.person;
      }
      requireValid(
        row.start !== undefined && row.end !== undefined && row.end <= now && row.end - row.start === row.seconds,
        at + "check the timestamps and duration."
      );
      requireValid(!row.confirmed || reviewable(row), at + "this time cannot be released for billing.");
    }
    if (row.kind === "invoices") {
      requireValid(row.balance <= row.total, at + "balance exceeds the original total.");
      requireValid(!w.invoices.some((i) => i.number === row.number), at + "invoice number already issued here.");
    }
    seen.set(key, row);
    fresh.push(row);
  }
  const time = fresh.filter((row) => row.kind === "time");
  const conflicts = overlappingTime([...time, ...(history?.time.filter((row) => !row.confirmed) ?? [])], w.entries);
  for (const row of time) {
    requireValid(
      !row.confirmed || !conflicts.has(row),
      `Row ${row.line} now overlaps another entry. Refresh the preview before confirming.`
    );
  }
  return { fresh, person, skipped: rows.length - fresh.length, conflicts };
}

function matchClient(w: Workspace, row: ImportRow) {
  const clients = w.clients.filter((c) => c.name === row.client && c.currency === row.currency);
  requireValid(clients.length <= 1, "Multiple clients match this name and currency. Resolve the duplicate first.");
  const client = clients[0] ?? { id: crypto.randomUUID(), name: row.client, address: "", currency: row.currency };
  if (!clients.length) w.clients.push(client);
  return client;
}

function matchProject(w: Workspace, row: ClockifyTime | ClockifyHistory["projects"][number]) {
  const client = matchClient(w, row);
  const projects = w.projects.filter((p) => p.client === client.id && p.name === row.project);
  requireValid(projects.length <= 1, "Multiple projects match this client and project name.");
  const project: Workspace["projects"][number] = projects[0] ?? {
    id: crypto.randomUUID(),
    client: client.id,
    name: row.project,
    color: "#ffc388",
    budget: null,
    rates: []
  };
  if (!projects.length) w.projects.push(project);
  const price = row.price;
  requireValid(price, "Confirm a positive hourly rate.");
  const rate = project.rates.find((r) => r.price === price) ?? {
    id: crypto.randomUUID(),
    name: standardName(project.rates),
    price
  };
  if (!project.rates.includes(rate)) {
    project.rates.push(rate);
    project.revision = (project.revision ?? 0) + 1;
    w.setupRevision = (w.setupRevision ?? 0) + 1;
  }
  return { project: project.id, rate: rate.id };
}

function release(w: Workspace, row: ArchivedTime) {
  const { start, end } = row;
  requireValid(
    !row.confirmed && reviewable(row) && start !== undefined && end !== undefined,
    "Only reviewed, uninvoiced detailed time with a price can be released."
  );
  requireValid(
    !w.entries.some((e) => e.start < end && (e.end ?? Infinity) > start),
    `Row ${row.line} overlaps tracked time. Keep it in history for review.`
  );
  const link = matchProject(w, row);
  w.entries.push({ ...link, id: row.id, start, end, memo: row.memo, billable: true, revision: 1 });
  row.confirmed = true;
  row.revision++;
}

export function confirmUnbilled(w: Workspace, input: Confirm) {
  requireValid(w.clockify, "No saved hours to review.");
  for (const entry of input.entries) release(w, find(w.clockify.time, entry.id, entry.revision));
  return { released: input.entries.length };
}

export function importClockify(w: Workspace, input: Import, now: number) {
  const { fresh, person, skipped } = checkImport(w, input, now);
  const history: ClockifyHistory = w.clockify ?? {
    source: input.source,
    batches: [],
    invoices: [],
    projects: [],
    time: []
  };
  history.person = person;
  if (fresh.length) history.account = input.account;
  const batch = { id: crypto.randomUUID(), created: now, clients: 0, time: 0, projects: 0, invoices: 0, skipped };
  for (const item of fresh) {
    batch[item.kind]++;
    if (item.kind === "time") {
      const row = { ...item, id: crypto.randomUUID(), batch: batch.id, revision: 1, confirmed: false };
      history.time.push(row);
      if (item.confirmed) release(w, row);
    } else if (item.kind === "clients") {
      (history.clients ??= []).push(item);
      if (!item.archived) matchClient(w, item);
    } else if (item.kind === "projects") {
      history.projects.push(item);
      if (item.price && !item.archived && !item.unassigned) matchProject(w, item);
    } else {
      // Original references are opaque. Never infer numbering or new debt from a migration.
      history.invoices.push(item);
    }
  }
  if (fresh.length) history.batches.unshift(batch);
  w.clockify = history;
  return batch;
}
