import {
  clockifyBatchLimit,
  type ImportTime,
  type Currency,
  type Entry,
  type ImportRow,
  type Workspace
} from "../../../packages/contracts/index.ts";
import { checkImport } from "../../../packages/import/archive.ts";
import { maxImportBase64 } from "../../../packages/contracts/invoice-pdf.ts";
import type { StagedPdf } from "../../../packages/import/clockify-pdf.ts";
import { projectColors } from "../../../packages/import/project-colors.ts";
import { joinedInterval, overlapGroups, reviewable, type Timed } from "../../../packages/import/overlaps.ts";
import type { ClockifyPreview } from "../../../packages/import/clockify-api.ts";
import { taskText } from "../../../packages/tracking/index.ts";

export type Conflicts = Map<string, ImportTime | Entry>;
export type OverlapGroup = {
  key: string;
  rows: Timed[];
  shared: number;
  tracked: Map<string, Entry>;
  previous?: ImportTime;
};
export type Decisions = Map<string, string[]>;
export type BulkChoice = "first" | "last" | "both" | "history";

// An unavailable choice leaves the group untouched for individual review.
export function bulkChoice({ rows, tracked }: OverlapGroup, action: BulkChoice) {
  if (action === "history") return [];
  if (action === "both")
    return rows.length === 2 && !tracked.size && joinedInterval(rows[0], rows[1]) ? rows.map(rowKey) : undefined;
  const id = rowKey(action === "first" ? rows[0] : rows.at(-1)!);
  return tracked.has(id) ? undefined : [id];
}

// Pack an entire overlap together whenever it fits in one command, even
// when the source returned the competing entries on different pages.
function nextBatch(fresh: ImportRow[], overlaps: Map<ImportTime, ImportTime | Entry>) {
  if (fresh.length <= clockifyBatchLimit) return { rows: fresh, remaining: [] };
  const together = new Map<ImportRow, ImportRow[]>();
  for (const group of overlapGroups(
    fresh.filter((r): r is Timed => r.kind === "time" && reviewable(r) && overlaps.has(r))
  )) {
    if (group.rows.length <= clockifyBatchLimit) {
      for (const row of group.rows) together.set(row, group.rows);
    }
  }
  const included = new Set<ImportRow>();
  for (const row of fresh) {
    if (included.has(row)) continue;
    const batch = together.get(row) ?? [row];
    if (included.size + batch.length > clockifyBatchLimit) break;
    for (const item of batch) included.add(item);
  }
  return { rows: fresh.filter((r) => included.has(r)), remaining: fresh.filter((r) => !included.has(r)) };
}

export function previewBatch(preview: ClockifyPreview | undefined, w: Workspace & { invoicePdfIds?: string[] }) {
  const conflicts: Conflicts = new Map();
  const groups: OverlapGroup[] = [];
  const empty = {
    rows: [],
    skipped: 0,
    remaining: [],
    pdfs: [],
    remainingPdfs: [],
    error: "",
    conflicts,
    groups,
    colors: new Map<string, string>()
  };
  if (!preview || (!preview.rows.length && !preview.pdfs?.length)) return empty;
  try {
    const { source, account, rows: records } = preview;
    const {
      fresh,
      skipped,
      conflicts: overlaps
    } = checkImport(w, { source, account, rows: records }, Math.floor(Date.now() / 1000));
    const batch = nextBatch(fresh, overlaps);
    // Keep each invoice and its file in the same transaction. Crossing the
    // request limit defers the pair within this import, never to the dashboard.
    const saved = new Set(w.invoicePdfIds);
    const invoiceIds = new Set([
      ...(w.clockify?.invoices.map((invoice) => invoice.sourceId) ?? []),
      ...batch.rows.filter((row) => row.kind === "invoices").map((row) => row.sourceId)
    ]);
    const deferred = new Set(batch.remaining.filter((row) => row.kind === "invoices").map((row) => row.sourceId));
    const pdfs: StagedPdf[] = [];
    const remainingPdfs: StagedPdf[] = [];
    let size = 0;
    for (const file of preview.pdfs ?? []) {
      if (saved.has(file.sourceId)) continue;
      const bytes = typeof file.data === "string" ? file.data.length : file.data.size;
      if (deferred.has(file.sourceId)) remainingPdfs.push(file);
      else if (invoiceIds.has(file.sourceId)) {
        if (size + bytes > maxImportBase64 || pdfs.length >= clockifyBatchLimit) {
          deferred.add(file.sourceId);
          remainingPdfs.push(file);
        } else {
          pdfs.push(file);
          size += bytes;
        }
      }
    }
    const later = (row: ImportRow) => row.kind === "invoices" && deferred.has(row.sourceId);
    const rows = batch.rows.filter((row) => !later(row));
    const remaining = [...batch.rows.filter(later), ...batch.remaining];
    const disputed: Timed[] = [];
    for (const row of rows) {
      if (row.kind !== "time" || !reviewable(row)) continue;
      const other = overlaps.get(row);
      if (!other) continue;
      conflicts.set(rowKey(row), other);
      disputed.push(row);
    }
    for (const group of overlapGroups(disputed)) {
      const tracked = new Map<string, Entry>();
      for (const row of group.rows) {
        const other = overlaps.get(row)!;
        if (!("kind" in other)) tracked.set(rowKey(row), other);
      }
      // Invalidate cached decisions when an entry disappears or a live
      // tracker session changes. Never use a position in the file as an ID.
      const other = overlaps.get(group.rows[0])!;
      const previous = group.rows.length === 1 && "kind" in other ? other : undefined;
      const key = JSON.stringify([
        group.rows.map(rowKey),
        Array.from(tracked, ([id, entry]) => [id, entry.id, entry.revision]),
        previous && rowKey(previous)
      ]);
      groups.push({ ...group, tracked, key, previous });
    }
    return {
      rows,
      skipped,
      remaining,
      pdfs,
      remainingPdfs,
      error: "",
      conflicts,
      groups,
      colors: projectColors(w, rows)
    };
  } catch (e) {
    return { ...empty, error: (e as Error).message };
  }
}

export function resolveOverlaps(groups: OverlapGroup[], decisions: Decisions) {
  const allowed = new Set<string>();
  const unresolved = new Set<string>();
  let pending = 0;
  for (const group of groups) {
    if (group.tracked.size === group.rows.length) continue;
    const choice = decisions.get(group.key);
    const ids = new Set(choice);
    const picked = group.rows.filter((row) => ids.has(rowKey(row)));
    const pair = group.rows.length === 2 && picked.length === 2 && joinedInterval(picked[0], picked[1]);
    if (
      !choice ||
      picked.length !== ids.size ||
      picked.some(
        (row, index) => group.tracked.has(rowKey(row)) || (!pair && index > 0 && picked[index - 1].end > row.start)
      )
    ) {
      pending++;
      for (const row of group.rows) if (!group.tracked.has(rowKey(row))) unresolved.add(rowKey(row));
      continue;
    }
    for (const id of ids) allowed.add(id);
  }
  return { pending, allowed, unresolved };
}

// Detail checkboxes can deselect one side after a join. Recompute the
// actual tracker duration and command together so the remaining side is whole.
export function trackerSelection(eligible: ImportTime[], selected: Set<string>, groups: OverlapGroup[]) {
  const chosen = eligible.filter((row) => selected.has(rowKey(row)));
  const active = new Set(chosen.map(rowKey));
  const joinedOverlaps: [string, string][] = [];
  const adjusted = new Map<string, number>();
  let seconds = chosen.reduce((sum, row) => sum + row.seconds, 0);
  for (const { rows } of groups) {
    if (rows.length !== 2 || !rows.every((row) => active.has(rowKey(row)))) continue;
    const [first, second] = rows;
    const interval = joinedInterval(first, second);
    if (!interval) continue;
    joinedOverlaps.push([first.sourceId!, second.sourceId!]);
    const kept = interval.end - interval.start;
    adjusted.set(rowKey(first), kept);
    seconds -= first.seconds - kept;
  }
  return { chosen, seconds, joinedOverlaps, adjusted };
}

export function count(n: number, singular: string, plural = `${singular}s`) {
  return `${n} ${n === 1 ? singular : plural}`;
}

// A replay can remove rows while the owner is reviewing them. An array index
// could then apply their confirmation to an entirely different session.
export function rowKey(row: ImportRow) {
  const legacy = "id" in row && typeof row.id === "string" ? row.id : row.kind === "invoices" ? row.number : row.line;
  return `${row.kind}:${row.sourceId ?? legacy}`;
}

export function selectable(row: ImportTime, conflicts?: Conflicts, allowed?: Set<string>) {
  return reviewable(row) && (!conflicts?.has(rowKey(row)) || !!allowed?.has(rowKey(row)));
}

export function confirmedRows(rows: ImportRow[], selected: Set<string>, conflicts?: Conflicts, allowed?: Set<string>) {
  return rows.map((row) =>
    row.kind === "time" ? { ...row, confirmed: selectable(row, conflicts, allowed) && selected.has(rowKey(row)) } : row
  );
}

export function summarize(rows: ImportRow[], conflicts?: Conflicts, allowed?: Set<string>) {
  const clients = new Set<string>();
  const projects = new Set<string>();
  const balances = new Map<string, number>();
  const eligible: ImportTime[] = [];
  const explicit: string[] = [];
  let entries = 0;
  let seconds = 0;
  let invoices = 0;
  for (const row of rows) {
    if (!("unassigned" in row && row.unassigned)) clients.add(JSON.stringify([row.client, row.currency]));
    if (row.kind === "clients") continue;
    if (row.kind === "invoices") {
      invoices++;
      balances.set(row.currency, (balances.get(row.currency) ?? 0) + row.balance);
      continue;
    }
    if (row.unassigned !== "project") projects.add(JSON.stringify([row.client, row.currency, row.project]));
    if (row.kind !== "time" || row.start === undefined) continue;
    entries++;
    seconds += row.seconds;
    if (!selectable(row, conflicts, allowed)) continue;
    eligible.push(row);
    if (row.billing === "unbilled") explicit.push(rowKey(row));
  }
  return { clients: clients.size, projects: projects.size, invoices, balances, entries, seconds, eligible, explicit };
}

type Logs = { rows: ImportTime[]; seconds: number; eligible: string[] };
type ProjectBranch = {
  seconds: number;
  project?: Extract<ImportRow, { kind: "projects" }>;
  tasks: Map<string, Logs>;
  billed: number;
  eligible: string[];
  count: number;
};
type ClientBranch = {
  key: string;
  name: string;
  currency: Currency;
  archived?: boolean;
  projects: Map<string, ProjectBranch>;
  invoices: Extract<ImportRow, { kind: "invoices" }>[];
  eligible: string[];
  seconds: number;
  balance: number;
  invoiced: number;
};

export function clientTree(rows: ImportRow[], conflicts?: Conflicts, allowed?: Set<string>) {
  const clients = new Map<string, ClientBranch>();
  for (const row of rows) {
    const key = JSON.stringify([row.client, row.currency, "unassigned" in row && !!row.unassigned]);
    let client = clients.get(key);
    if (!client) {
      client = {
        key,
        name: row.client,
        currency: row.currency,
        projects: new Map(),
        invoices: [],
        eligible: [],
        seconds: 0,
        balance: 0,
        invoiced: 0
      };
      clients.set(key, client);
    }
    if (row.kind === "clients") {
      client.archived = row.archived;
    } else if (row.kind === "invoices") {
      client.invoices.push(row);
      client.balance += row.balance;
      client.invoiced += row.total;
    } else {
      let branch = client.projects.get(row.project);
      if (!branch) {
        branch = { seconds: 0, billed: 0, tasks: new Map(), eligible: [], count: 0 };
        client.projects.set(row.project, branch);
      }
      if (row.kind === "projects") {
        branch.project = row;
        continue;
      }
      const task = taskText(row);
      const logs = branch.tasks.get(task) ?? { rows: [], seconds: 0, eligible: [] };
      logs.rows.push(row);
      branch.count++;
      // Branches act on the same entries as their leaves, even while collapsed.
      if (selectable(row, conflicts, allowed)) {
        const id = rowKey(row);
        client.eligible.push(id);
        branch.eligible.push(id);
        logs.eligible.push(id);
      }
      // A Summary CSV is for comparison. Never add it to detailed hours.
      if (row.start !== undefined) {
        if (row.billing === "billed" || row.invoiceNumber) branch.billed += row.seconds;
        logs.seconds += row.seconds;
        branch.seconds += row.seconds;
        client.seconds += row.seconds;
      }
      branch.tasks.set(task, logs);
    }
  }
  return Array.from(clients.values()).sort(
    (a, b) => a.name.localeCompare(b.name) || a.currency.localeCompare(b.currency)
  );
}
