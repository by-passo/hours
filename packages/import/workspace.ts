import {
  Invalid,
  isNewWorkspace,
  requireValid,
  workspaceData,
  workspaceFile,
  type ClockifyHistory,
  type Invoice,
  type RestoreInput,
  type Workspace,
  type WorkspaceFile
} from "../contracts/index.ts";
import { formatBillingAddress } from "../contracts/address.ts";
import { lineAmount } from "../billing/index.ts";
import { checkDisplay } from "../billing/presentation.ts";
import { containsPortalLink, hasPaymentInstructions, hasPortalCredential } from "../billing/instructions.ts";
import { checkedZone } from "../tracking/index.ts";
import { fillImportedTasks } from "./archive.ts";
import { reviewable } from "./overlaps.ts";

export const maxWorkspaceBytes = 8 * 1024 * 1024;
const invalidFile = "Choose an intact Passo Hours workspace JSON export.";

export function checkWorkspaceSize(bytes: number) {
  requireValid(bytes <= maxWorkspaceBytes, "Workspace files must be 8 MB or smaller.");
}

// Only a first visit or a skipped setup can receive a restore. A missing
// profile differs from revision zero: another tab may have finished setup.
export function restoreTarget(w: Workspace): RestoreInput["target"] {
  return { setup: w.profile ? (w.setupRevision ?? 0) : null, theme: w.theme.revision };
}

export function canRestore(w: Workspace) {
  return (
    !w.issuer.name &&
    !w.billingProfile &&
    !w.clients.length &&
    !w.projects.length &&
    !w.entries.length &&
    !w.invoices.length &&
    !w.clockify &&
    !Object.keys(w.counters).length
  );
}

function byId<T extends { id: string }>(items: T[]) {
  const records = new Map(items.map((item) => [item.id, item]));
  requireValid(records.size === items.length, "The workspace contains duplicate record IDs.");
  return records;
}

type Reservations = Map<string, { price: number; seconds: number }>;

function checkLines(invoice: Invoice, reserved: Reservations) {
  const error = "Invoice lines don’t match the reserved time and rates.";
  requireValid(reserved.size > 0 && reserved.size <= 500, error);
  checkDisplay(invoice.display, reserved);
  // Early invoices grouped solely by rate and kept the association only
  // on the time entry. Verify those totals without rewriting the document.
  const legacy = invoice.lines.every((line) => !line.entryIds && !line.description);
  requireValid(!legacy || !invoice.display, error);
  const groups = new Set<string>();
  let total = 0;
  for (const line of invoice.lines) {
    const key = JSON.stringify([line.price, line.description ?? invoice.description]);
    requireValid(!groups.has(key), error);
    groups.add(key);
    const ids = legacy
      ? Array.from(reserved.keys()).filter((id) => reserved.get(id)?.price === line.price)
      : line.entryIds;
    requireValid(ids, error);
    let seconds = 0;
    for (const id of ids) {
      const entry = reserved.get(id);
      requireValid(entry && entry.price === line.price, error);
      seconds += entry.seconds;
      reserved.delete(id);
    }
    requireValid(seconds === line.seconds && lineAmount(seconds, line.price) === line.amount, error);
    total += line.amount;
  }
  requireValid(!reserved.size && total === invoice.total, error);
}

function checkInvoices(w: Workspace, reservations: Map<string, Reservations>) {
  const payments = new Set<string>();
  const numbers = new Set(w.clockify?.invoices.map((i) => i.number));
  const sequences = new Map<string, Set<number>>();
  const error = "Check the invoice numbers, payment records and balances in this file.";
  for (const invoice of w.invoices) {
    const { number, issued, due, from, through, receipts } = invoice;
    requireValid(
      !containsPortalLink(invoice),
      "This file contains a private portal link in an invoice. Do not transfer it."
    );
    checkLines(invoice, reservations.get(invoice.id)!);
    requireValid((!from && !through) || (from && through && from <= through), error);
    if (number) {
      requireValid(
        issued &&
          due >= issued &&
          invoice.issuer &&
          invoice.recipient &&
          invoice.address &&
          invoice.description &&
          hasPaymentInstructions(invoice) &&
          !invoice.issueDate &&
          !invoice.descriptionParts &&
          !invoice.checkLinks &&
          invoice.lines.every((line) => line.description !== ""),
        error
      );
      const month = issued.slice(0, 7);
      const parts = /^([A-Z0-9]{1,15})-(\d{4}-\d{2})-(\d{3,})$/.exec(number);
      requireValid(parts && parts[2] === month && !numbers.has(number), error);
      numbers.add(number);
      const sequence = Number(parts[3]);
      const used = sequences.get(month) ?? new Set<number>();
      requireValid(
        sequence > 0 &&
          sequence <= w.counters[month] &&
          !used.has(sequence) &&
          String(sequence).padStart(3, "0") === parts[3],
        error
      );
      used.add(sequence);
      sequences.set(month, used);
    } else requireValid(!issued && !invoice.issuer && !invoice.recipient && !receipts.length, error);
    let balance = invoice.total;
    for (const receipt of receipts) {
      const key = JSON.stringify([receipt.method, receipt.reference]);
      requireValid(
        issued &&
          receipt.id === invoice.id &&
          receipt.currency === invoice.currency &&
          receipt.date >= issued &&
          !payments.has(key),
        error
      );
      payments.add(key);
      balance -= receipt.amount;
    }
    requireValid(balance === invoice.balance, error);
  }
  for (const [month, counter] of Object.entries(w.counters))
    requireValid(sequences.get(month)?.size === counter, error);
}

function checkHistory(history: ClockifyHistory, tracked: Set<string>, now: number) {
  const error = "The Clockify history is incomplete or inconsistent.";
  const remaining = new Map(history.batches.map((batch) => [batch.id, batch.time]));
  requireValid(remaining.size === history.batches.length, error);
  for (const kind of ["clients", "projects", "invoices"] as const) {
    const expected = history.batches.reduce((sum, batch) => sum + (batch[kind] ?? 0), 0);
    requireValid(expected === (history[kind]?.length ?? 0), error);
  }
  const sources = new Set<string>();
  for (const records of [history.time, history.projects, history.invoices, history.clients ?? []]) {
    for (const row of records) {
      if (!row.sourceId) continue;
      const key = `${row.kind}:${row.sourceId}`;
      requireValid(!sources.has(key), error);
      sources.add(key);
    }
  }
  for (const invoice of history.invoices) requireValid(invoice.balance <= invoice.total, error);
  for (const row of byId(history.time).values()) {
    const left = remaining.get(row.batch);
    requireValid(left && !!row.confirmed === tracked.has(row.id), error);
    remaining.set(row.batch, left - 1);
    if (row.confirmed) requireValid(reviewable(row), error);
    if (row.start !== undefined || row.end !== undefined)
      requireValid(
        row.start !== undefined && row.end !== undefined && row.end <= now && row.end - row.start === row.seconds,
        error
      );
  }
  for (const missing of remaining.values()) requireValid(missing === 0, error);
}

// Run the same checks before download, on local preview and again inside
// the owner's database transaction. Never replay issued invoices as commands.
function checkWorkspace(w: Workspace, now: number) {
  requireValid(!isNewWorkspace(w), "This file contains no workspace to restore.");
  checkedZone(w.issuer.zone);
  if (w.billingProfile) {
    const { address, billingAddress, country, revision } = w.billingProfile;
    requireValid(
      revision && address && (!billingAddress || formatBillingAddress(billingAddress, country) === address),
      "Check the workspace billing address in this file."
    );
  }
  const clients = byId(w.clients);
  const projects = byId(w.projects);
  const rates = new Map<string, { project: string; price: number }>();
  const error = "Check the clients, projects, rates and time entries in this file.";
  for (const project of projects.values()) {
    const client = project.client && clients.get(project.client);
    requireValid(!project.client || client, error);
    requireValid(client || !project.cycle || project.cycle === "off", error);
    requireValid(project.cycle !== "fortnightly" || project.cycleAnchor, error);
    requireValid(!project.billableByDefault || project.rates.length, error);
    requireValid((!project.rates.length && project.cost === undefined) || (client && client.currency), error);
    for (const rate of project.rates) {
      requireValid(!rates.has(rate.id), error);
      rates.set(rate.id, { project: project.id, price: rate.price });
    }
  }
  const invoices = byId(w.invoices);
  for (const [project, parts] of Object.entries(w.invoiceDescriptions ?? {})) {
    requireValid(
      projects.get(project)?.client && !parts.some((part) => typeof part === "string" && hasPortalCredential(part)),
      error
    );
  }
  const reservations = new Map<string, Reservations>();
  for (const invoice of invoices.values()) {
    requireValid(clients.get(invoice.client)?.currency === invoice.currency, error);
    reservations.set(invoice.id, new Map());
  }
  const entries = byId(w.entries);
  let lastEnd = 0;
  for (const e of [...entries.values()].sort((a, b) => a.start - b.start)) {
    requireValid(e.end !== null, "Stop the timer and export the workspace again before restoring.");
    const project = projects.get(e.project);
    const rate = e.rate && rates.get(e.rate);
    requireValid(project && (!e.rate || (rate && rate.project === project.id)) && (!e.billable || rate), error);
    requireValid(
      lastEnd <= e.start && e.start < e.end && e.end <= now,
      "Check for overlapping or invalid time entries."
    );
    lastEnd = e.end;
    if (e.invoice) {
      requireValid(rate && e.billable && invoices.get(e.invoice)?.client === project.client, error);
      reservations.get(e.invoice)!.set(e.id, { price: rate.price, seconds: e.end - e.start });
    }
  }
  if (w.clockify) checkHistory(w.clockify, new Set(entries.keys()), now);
  checkInvoices(w, reservations);
}

export function restoreWorkspace(w: Workspace, { file, target }: RestoreInput, now: number) {
  requireValid(canRestore(w), "Restore requires an empty workspace. No records were replaced.");
  const current = restoreTarget(w);
  requireValid(
    current.setup === target.setup && current.theme === target.theme,
    "Workspace setup changed. Review the file again."
  );
  checkWorkspaceSize(new TextEncoder().encode(JSON.stringify(file)).length);
  const data = file.workspace;
  checkWorkspace(data, now);
  fillImportedTasks(data);
  // Invalidate any setup and appearance editors left open on this account.
  Object.assign(w, data, {
    profile: data.profile,
    setupRevision: (w.setupRevision ?? 0) + 1,
    theme: { mode: data.theme.mode, revision: w.theme.revision + 1 }
  });
  return { restored: true };
}

export function exportWorkspace(w: Workspace) {
  // Explicit allowlist: a Member also contains account and access metadata.
  const parsed = workspaceData.strip().safeParse(w);
  requireValid(parsed.success, "The saved records don’t match this version of Passo Hours. No file was exported.");
  checkWorkspace(parsed.data, Math.floor(Date.now() / 1000));
  const file: WorkspaceFile = {
    format: "passo-hours",
    version: 1,
    exportedAt: new Date().toISOString(),
    workspace: parsed.data
  };
  const text = JSON.stringify(file);
  checkWorkspaceSize(new TextEncoder().encode(text).length);
  return text;
}

export function readWorkspaceFile(text: string): WorkspaceFile {
  checkWorkspaceSize(new TextEncoder().encode(text).length);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Invalid(invalidFile);
  }
  requireValid(raw && typeof raw === "object" && !Array.isArray(raw), invalidFile);
  if ("format" in raw && raw.format === "passo-hours" && "version" in raw)
    requireValid(raw.version === 1, "This version of Passo Hours can’t read that export version.");
  if (!("version" in raw) && !("format" in raw)) {
    // Old downloads were raw member responses. Discard access metadata
    // locally, before the file can be submitted to another installation.
    for (const field of ["accountId", "accountEmail", "grants", "activity"]) Reflect.deleteProperty(raw, field);
    raw = { format: "passo-hours", version: 1, workspace: raw };
  }
  const result = workspaceFile.safeParse(raw);
  requireValid(result.success, invalidFile);
  checkWorkspace(result.data.workspace, Math.floor(Date.now() / 1000));
  return result.data;
}
