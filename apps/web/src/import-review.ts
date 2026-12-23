import {
  clockifyBatchLimit,
  type ClockifyTime,
  type Currency,
  type Entry,
  type ImportRow,
  type Workspace
} from "../../../packages/contracts/index.ts";
import { checkImport, reviewable } from "../../../packages/import/archive.ts";
import type { ClockifyPreview } from "../../../packages/import/clockify-api.ts";

export type Conflicts = Map<string, ClockifyTime | Entry>;

export function previewBatch(preview: ClockifyPreview | undefined, w: Workspace) {
  const conflicts: Conflicts = new Map();
  const empty = { rows: [], skipped: 0, remaining: [], error: "", conflicts };
  if (!preview?.rows.length) return empty;
  try {
    const { fresh, skipped, conflicts: overlaps } = checkImport(w, preview, Math.floor(Date.now() / 1000));
    const rows = fresh.slice(0, clockifyBatchLimit);
    for (const row of rows) {
      if (row.kind !== "time") continue;
      const other = overlaps.get(row);
      if (other) conflicts.set(rowKey(row), other);
    }
    return { rows, skipped, remaining: fresh.slice(clockifyBatchLimit), error: "", conflicts };
  } catch (e) {
    return { ...empty, error: (e as Error).message };
  }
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

export function setChecked(selected: Set<string>, keys: string[], checked: boolean) {
  const next = new Set(selected);
  for (const key of keys) {
    if (checked) next.add(key);
    else next.delete(key);
  }
  return next;
}

export function selectable(row: ClockifyTime, conflicts?: Conflicts) {
  return reviewable(row) && !conflicts?.has(rowKey(row));
}

export function confirmedRows(rows: ImportRow[], selected: Set<string>, conflicts?: Conflicts) {
  return rows.map((row) =>
    row.kind === "time" ? { ...row, confirmed: selectable(row, conflicts) && selected.has(rowKey(row)) } : row
  );
}

export function summarize(rows: ImportRow[], conflicts?: Conflicts) {
  const clients = new Set<string>();
  const projects = new Set<string>();
  const balances = new Map<string, number>();
  const eligible: ClockifyTime[] = [];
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
    if (!selectable(row, conflicts)) continue;
    eligible.push(row);
    if (row.billing === "unbilled") explicit.push(rowKey(row));
  }
  return { clients: clients.size, projects: projects.size, invoices, balances, entries, seconds, eligible, explicit };
}

export function breakdown(rows: ImportRow[]) {
  const groups = new Map<
    string,
    { name: string; currency: string; seconds: number; balance: number; amount: number; missing: boolean }
  >();
  for (const row of rows) {
    if (row.kind === "projects" || row.kind === "clients") continue;
    const name =
      row.kind === "invoices"
        ? `${row.client} · Original balances`
        : `${row.client} / ${row.project} · ${row.start === undefined ? "Summary" : row.billing === "billed" ? "Previously billed" : "Detailed"}`;
    const key = JSON.stringify([row.client, name, row.currency]);
    const group = groups.get(key) ?? {
      name,
      currency: row.currency,
      seconds: 0,
      balance: 0,
      amount: 0,
      missing: false
    };
    if (row.kind === "time") {
      group.seconds += row.seconds;
      group.missing ||= row.amount === undefined;
      group.amount += row.amount ?? 0;
    } else {
      group.amount += row.total;
      group.balance += row.balance;
    }
    groups.set(key, group);
  }
  return [...groups.values()];
}

type ProjectBranch = {
  seconds: number;
  project?: Extract<ImportRow, { kind: "projects" }>;
  tasks: Map<string, { rows: ClockifyTime[]; seconds: number; eligible: string[] }>;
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
};

export function clientTree(rows: ImportRow[], conflicts?: Conflicts) {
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
        balance: 0
      };
      clients.set(key, client);
    }
    if (row.kind === "clients") {
      client.archived = row.archived;
    } else if (row.kind === "invoices") {
      client.invoices.push(row);
      client.balance += row.balance;
    } else {
      let branch = client.projects.get(row.project);
      if (!branch) {
        branch = { seconds: 0, tasks: new Map(), eligible: [], count: 0 };
        client.projects.set(row.project, branch);
      }
      if (row.kind === "projects") {
        branch.project = row;
        continue;
      }
      const task = row.task ?? "";
      const logs = branch.tasks.get(task) ?? { rows: [], seconds: 0, eligible: [] };
      logs.rows.push(row);
      branch.count++;
      // Branches act on the same entries as their leaves, even while collapsed.
      if (selectable(row, conflicts)) {
        const id = rowKey(row);
        client.eligible.push(id);
        branch.eligible.push(id);
        logs.eligible.push(id);
      }
      // A Summary CSV is for comparison. Never add it to detailed hours.
      if (row.start !== undefined) {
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
