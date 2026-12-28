import {
  find,
  requireValid,
  type Workspace,
  type Command,
  type Entry,
  type Invoice,
  type InvoiceDraft
} from "../contracts/index.ts";
import { localDay } from "../tracking/index.ts";
import { lineAmount } from "./amount.ts";
import { descriptionText } from "./description.ts";
import { checkDisplay } from "./presentation.ts";
import { containsPortalLink, hasPaymentInstructions, visiblePayments } from "./instructions.ts";

export { lineAmount } from "./amount.ts";

export function invoicePrefix(name: string, current: Workspace["issuer"]) {
  // A time zone change alone must not replace a previously chosen prefix.
  const trimmed = name.trim();
  if (current.prefix && trimmed === current.name) return current.prefix;
  const [first] = trimmed.split(/\s+/, 1);
  return (
    first
      .normalize("NFKD")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 15) || "INV"
  );
}

// A single client's completed work. As on a draft with one public
// description, combine seconds at each historical price before rounding.
export function estimateWork(rows: { entry: Entry; price: number }[]) {
  const prices = new Map<number, number>();
  let seconds = 0;
  for (const { entry, price } of rows) {
    const elapsed = entry.end! - entry.start;
    seconds += elapsed;
    prices.set(price, (prices.get(price) ?? 0) + elapsed);
  }
  let amount = 0;
  for (const [price, elapsed] of prices) amount += lineAmount(elapsed, price);
  return { seconds, amount, prices: [...prices.keys()] };
}

export function nextNumber(w: Workspace, today: string) {
  const month = today.slice(0, 7);
  const sequence = (w.counters[month] ?? 0) + 1;
  return { month, sequence, number: `${w.issuer.prefix}-${month}-${String(sequence).padStart(3, "0")}` };
}

export function inPeriod(e: Entry, zone: string, from: string, through: string) {
  // Bill the whole stopped session in the period where it began. Calendar
  // reports still place its seconds on the days they were actually worked.
  const day = localDay(e.start, zone);
  return e.end !== null && day >= from && day <= through;
}

// Both the interactive preview and the server resolve prices from historical
// work. Group only identical public lines; private memos never supply defaults.
export function draftTotals(w: Workspace, input: InvoiceDraft) {
  const groups = new Map<string, { description: string; price: number; seconds: number; entryIds: string[] }>();
  const ids = new Map<string, { seconds: number }>();
  const { from, through } = input;
  requireValid((!from && !through) || (from && through && from <= through), "Check the service dates.");
  for (const source of input.entries) {
    const e = find(w.entries, source.id, source.revision);
    const project = find(w.projects, e.project);
    requireValid(
      e.end &&
        !ids.has(e.id) &&
        (!e.invoice || e.invoice === input.draft?.id) &&
        e.billable &&
        e.rate &&
        project.client === input.client,
      "Work is not available."
    );
    if (from && through)
      requireValid(inPeriod(e, w.issuer.zone, from, through), "Choose the period in which this session started.");
    const { price } = find(project.rates, e.rate);
    const description = source.description || input.description;
    const key = JSON.stringify([description, price]);
    const group = groups.get(key) ?? { description, price, seconds: 0, entryIds: [] };
    group.seconds += e.end - e.start;
    group.entryIds.push(e.id);
    groups.set(key, group);
    ids.set(e.id, { seconds: e.end - e.start });
  }
  checkDisplay(input.display, ids);
  const lines = Array.from(groups.values(), (line) => ({ ...line, amount: lineAmount(line.seconds, line.price) })).sort(
    (a, b) => b.seconds - a.seconds
  );
  const total = lines.reduce((sum, line) => sum + line.amount, 0);
  requireValid(Number.isSafeInteger(total), "Amount too large.");
  return { lines, total };
}

export function draftAction(i: Invoice, clientAddress: string, today: string) {
  if (i.number) return;
  if (!i.description) return "Add description";
  if (!(i.address ?? clientAddress)) return "Add address";
  if (!hasPaymentInstructions(i)) return "Set payment";
  if (i.checkLinks) return "Review links";
  if (i.issueDate && i.issueDate > today) return "Review issue date";
  if (i.due < (i.issueDate ?? today)) return "Update due date";
}

function saveDraft(w: Workspace, input: InvoiceDraft, today: string) {
  const { entries, draft, ...fields } = input;
  requireValid(!containsPortalLink(input), "Remove the private portal link before saving.");
  const client = find(w.clients, fields.client);
  requireValid(client.currency, "Set a currency and rate before billing.");
  const old = draft && find(w.invoices, draft.id, draft.revision);
  requireValid(
    !old || (!old.number && old.client === client.id && old.currency === client.currency),
    "Only a private draft for the same client can be updated."
  );
  requireValid(!fields.through || fields.through <= today, "The service period cannot end in the future.");
  const { lines, total } = draftTotals(w, input);
  requireValid(total > 0, "Select work with a positive total.");
  const id = old?.id ?? crypto.randomUUID();
  const selected = new Set(entries.map((e) => e.id));
  for (const e of w.entries) {
    if (selected.has(e.id) && e.invoice !== id) {
      e.invoice = id;
      e.revision++;
    } else if (e.invoice === id && !selected.has(e.id)) {
      delete e.invoice;
      e.revision++;
    }
  }
  const invoice: Invoice = {
    ...fields,
    id,
    lines,
    total,
    balance: total,
    revision: (old?.revision ?? 0) + 1,
    currency: client.currency,
    receipts: []
  };
  if (old) w.invoices[w.invoices.indexOf(old)] = invoice;
  else w.invoices.unshift(invoice);
  return { id, total, currency: client.currency, revision: invoice.revision };
}

export function billing(w: Workspace, c: Command, now: number) {
  const today = localDay(now, w.issuer.zone);
  if (c.action === "save_invoice_draft") return saveDraft(w, c.input, today);
  if (c.action !== "issue_invoice" && c.action !== "record_payment" && c.action !== "discard_draft")
    throw new Error("Not a billing command");
  const invoice = find(w.invoices, c.input.id, c.input.revision);
  if (c.action === "record_payment") {
    const p = c.input;
    requireValid(
      invoice.number &&
        p.currency === invoice.currency &&
        p.amount <= invoice.balance &&
        p.date <= today &&
        p.date >= invoice.issued!,
      "Check payment date, amount and currency."
    );
    requireValid(
      !w.invoices.some((i) => i.receipts.some((r) => r.reference === p.reference && r.method === p.method)),
      "Already recorded."
    );
    invoice.receipts.push(p);
    invoice.balance -= p.amount;
  } else {
    requireValid(!invoice.number, "Already issued.");
    if (c.action === "discard_draft") {
      for (const e of w.entries)
        if (e.invoice === invoice.id) {
          delete e.invoice;
          e.revision++;
        }
      w.invoices.splice(w.invoices.indexOf(invoice), 1);
      return { id: invoice.id, discarded: true };
    }
    requireValid(!containsPortalLink(invoice), "Remove the private portal link before issuing.");
    const client = find(w.clients, invoice.client);
    const address = invoice.address ?? client.address;
    requireValid(
      !draftAction(invoice, client.address, today),
      "Complete the draft and review payment links before issuing."
    );
    requireValid(
      w.issuer.name && client.currency === invoice.currency,
      "Check issuer, client address, currency and due date."
    );
    const reserved = w.entries.filter((e) => e.invoice === invoice.id);
    const current = draftTotals(w, {
      ...invoice,
      draft: invoice,
      entries: reserved.map((e) => ({
        id: e.id,
        revision: e.revision,
        description: invoice.lines.find((l) => l.entryIds?.includes(e.id))?.description
      }))
    });
    requireValid(
      current.total === invoice.total &&
        reserved.length &&
        current.lines.length === invoice.lines.length &&
        current.lines.every((line) =>
          invoice.lines.some(
            (saved) =>
              line.price === saved.price &&
              line.seconds === saved.seconds &&
              line.description === (saved.description ?? invoice.description) &&
              line.amount === saved.amount
          )
        ),
      "The reserved work has changed. Review this draft."
    );
    const issued = invoice.issueDate ?? today;
    const next = nextNumber(w, issued);
    requireValid(
      !c.input.expectedNumber || c.input.expectedNumber === next.number,
      "The next invoice number changed. Refresh and review before issuing."
    );
    requireValid(
      !w.clockify?.invoices.some((old) => old.number === next.number),
      "That number is already in the invoice archive."
    );
    w.counters[next.month] = next.sequence;
    invoice.number = next.number;
    // Remember issuance order even for backdated invoices. A combined bill
    // does not supply a description for any one of its projects.
    const project = reserved[0].project;
    if (reserved.every((entry) => entry.project === project)) {
      const parts = invoice.descriptionParts;
      const values = {
        project: find(w.projects, project).name,
        client: client.name,
        from: invoice.from,
        through: invoice.through,
        seconds: invoice.lines.reduce((total, line) => total + line.seconds, 0)
      };
      // A legacy or stale template might not match what the owner reviewed.
      const descriptions = (w.invoiceDescriptions ??= {});
      descriptions[project] =
        parts && descriptionText(parts, values) === invoice.description ? parts : [invoice.description];
    }
    delete invoice.descriptionParts;
    delete invoice.issueDate;
    if (invoice.paymentLinks) Object.assign(invoice, visiblePayments(invoice));
    // Optional working copy fields may be hidden by the owner. Retain only
    // the captions that actually appeared in the reviewed document.
    if (invoice.display)
      invoice.display.rows = invoice.display.rows.map(({ id, seconds, label }) => ({ id, seconds, label }));
    Object.assign(invoice, { issued, issuer: w.issuer.name, recipient: client.name, address });
  }
  const { id, number, balance, currency, total } = invoice;
  return { id, number, balance, currency, total, revision: ++invoice.revision };
}
