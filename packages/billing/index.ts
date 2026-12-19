import { find, requireValid, type Workspace, type Command, type Invoice } from "../contracts/index.ts";
import { localDay } from "../tracking/index.ts";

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

export function lineAmount(seconds: number, price: number) {
  const cents = Number((BigInt(seconds) * BigInt(price) + 1800n) / 3600n);
  requireValid(Number.isSafeInteger(cents), "Amount too large.");
  return cents;
}
export function billing(w: Workspace, c: Command, now: number) {
  const today = localDay(now, w.issuer.zone);
  if (c.action === "save_invoice_draft") {
    const { entries, ...fields } = c.input;
    const client = find(w.clients, fields.client);
    const id = crypto.randomUUID();
    const grouped = new Map<number, number>();
    for (const source of entries) {
      const e = find(w.entries, source.id, source.revision);
      const project = find(w.projects, e.project);
      requireValid(e.end && !e.invoice && e.billable && project.client === client.id, "Work is not available.");
      const { price } = find(project.rates, e.rate);
      grouped.set(price, (grouped.get(price) ?? 0) + e.end - e.start);
      e.invoice = id;
      e.revision++;
    }
    const lines = Array.from(grouped, ([price, seconds]) => ({ price, seconds, amount: lineAmount(seconds, price) }));
    const total = lines.reduce((n, l) => n + l.amount, 0);
    requireValid(total > 0 && Number.isSafeInteger(total), "Invalid invoice total.");
    const draft: Invoice = {
      ...fields,
      id,
      lines,
      total,
      balance: total,
      revision: 1,
      currency: client.currency,
      receipts: []
    };
    w.invoices.unshift(draft);
    return { id, total, currency: client.currency, revision: 1 };
  }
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
    const client = find(w.clients, invoice.client);
    requireValid(w.issuer.name && invoice.due >= today, "Check issuer and due date.");
    const month = today.slice(0, 7);
    w.counters[month] = (w.counters[month] ?? 0) + 1;
    invoice.number = `${w.issuer.prefix}-${month}-${String(w.counters[month]).padStart(3, "0")}`;
    Object.assign(invoice, { issued: today, issuer: w.issuer.name, recipient: client.name, address: client.address });
  }
  const { id, number, balance, currency, total } = invoice;
  return { id, number, balance, currency, total, revision: ++invoice.revision };
}
