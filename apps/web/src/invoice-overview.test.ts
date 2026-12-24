import { expect, test } from "vite-plus/test";
import { empty, type ClockifyHistory, type Invoice, type Workspace } from "../../../packages/contracts/index.ts";
import { draftAction } from "../../../packages/billing/index.ts";
import {
  allInvoices,
  availableWork,
  clockifyBills,
  invoiceActivity,
  invoiceOverview,
  invoiceState,
  workByClient
} from "./invoice-overview.ts";

const invoice: Invoice = {
  id: "invoice",
  revision: 1,
  client: "client",
  number: "TEST-2030-01-001",
  issued: "2030-01-31",
  due: "2030-02-05",
  description: "Services",
  instructions: "Instructions",
  currency: "USD",
  total: 12345,
  balance: 10001,
  lines: [],
  receipts: []
};

test("references show linked time, not invented invoices or balances, when invoice records are missing", () => {
  const time = {
    kind: "time",
    line: 2,
    id: "a",
    batch: "batch",
    revision: 1,
    client: "Studio",
    project: "Demo",
    memo: "Private",
    currency: "USD",
    billable: true,
    billing: "billed",
    start: 100,
    end: 160,
    seconds: 60,
    invoiceNumber: "0005",
    amount: 1000
  } as const;
  const history: ClockifyHistory = {
    source: "Workspace",
    batches: [],
    projects: [],
    invoices: [],
    time: [
      time,
      { ...time, id: "b", start: 160, end: 220 },
      { ...time, id: "c", client: "Another" },
      { ...time, id: "d", invoiceNumber: undefined },
      { ...time, id: "e", start: undefined, end: undefined }
    ]
  };
  const reports = clockifyBills(history);
  expect(reports).toEqual([
    { client: "Studio", number: "0005", currency: "USD", seconds: 120 },
    { client: "Another", number: "0005", currency: "USD", seconds: 60 }
  ]);
  const original = {
    kind: "invoices",
    line: 2,
    client: "Studio",
    number: "0005",
    issued: "2025-01-01",
    currency: "USD",
    total: 9000,
    balance: 2000,
    status: "Partial"
  } as const;
  history.invoices.push(original);
  const matched = clockifyBills(history);
  expect(matched).toHaveLength(2);
  expect(matched[0]).toMatchObject({ ...reports[0], invoice: original });
  expect(matched[1]).toEqual(reports[1]);
  expect(history.invoices).toEqual([original]);
});

test("charts split partial balances by issue date, never number, due date, receipt month or draft", () => {
  const invoices = [
    invoice,
    { ...invoice, balance: 0, client: "another" },
    { ...invoice, issued: "2030-12-01", balance: invoice.total },
    { ...invoice, issued: "2029-12-31" },
    { ...invoice, currency: "EUR" },
    { ...invoice, number: undefined, issued: undefined }
  ];
  const { months, paid, open } = invoiceActivity(invoices, "USD", "2030");
  expect(months).toHaveLength(12);
  expect(months[0]).toEqual({ open: 10001, paid: 14689, unbilled: 0 });
  expect(months[1]).toEqual({ open: 0, paid: 0, unbilled: 0 });
  expect(months[11]).toEqual({ open: 12345, paid: 0, unbilled: 0 });
  // The all-time totals must still include the prior year's outstanding balance.
  expect(open).toBe(32347);
  expect(paid).toBe(17033);
  expect(invoiceActivity(invoices, "EUR", "2030").open).toBe(10001);
});

const original = {
  kind: "invoices",
  line: 1,
  number: "OLD",
  client: "Studio",
  currency: "USD",
  status: "PARTIALLY_PAID",
  issued: "2024-06-15",
  total: 10000,
  balance: 3000
} as const;
const archive: ClockifyHistory = {
  source: "Workspace",
  batches: [],
  time: [],
  projects: [],
  invoices: [
    original,
    { ...original, number: "Second", status: "PAID", balance: 0, issued: "2024-03-01" },
    { ...original, number: "D", status: "Draft", issued: "2025-06-15" },
    { ...original, number: "V", status: "VOIDED", balance: 0 },
    { ...original, number: "Unknown", status: "Unrecognized" },
    { ...original, number: "Euro", status: "SENT", balance: 10000, currency: "EUR" }
  ]
};
const today = "2026-12-21";

test("an empty or time-only workspace still has a chart currency, without inventing invoice records", () => {
  const w: Workspace = {
    ...empty(),
    profile: { name: "Test", currency: "GBP" },
    clockify: { ...archive, invoices: [] }
  };
  const result = invoiceOverview(w, today, allInvoices);
  expect(result.currencies).toEqual(["GBP"]);
  expect(result.matches).toEqual([]);
  expect(invoiceOverview(empty(), today, allInvoices).currencies).toEqual(["USD"]);
});

test("an import without billing clients shows read-only history and charts the latest issued year per currency", () => {
  const w = { ...empty(), clockify: archive };
  const result = invoiceOverview(w, today, allInvoices);
  expect(result.matches).toHaveLength(6);
  expect(result.attention).toBe(0);
  expect(result.open).toBe(2);
  expect(result.currencies).toEqual(["USD", "EUR"]);
  expect(result.clients.map((c) => c.label)).toEqual(["Studio · USD", "Studio · EUR"]);
  const usd = invoiceActivity(result.invoices, "USD", "2026");
  expect(usd.year).toBe("2024");
  expect(usd.months[5]).toEqual({ paid: 7000, open: 3000, unbilled: 0 });
  expect(usd).toMatchObject({ paid: 17000, open: 3000, historical: { paid: 17000, open: 3000 } });
  expect(invoiceActivity(result.invoices, "EUR", "2026")).toMatchObject({ open: 10000, paid: 0 });
  const scoped = { ...allInvoices, client: result.clients[0].id };
  expect(invoiceOverview(w, today, scoped).currencies).toEqual(["USD"]);
  expect(invoiceOverview(w, today, { ...scoped, filter: "paid" }).matches.map((r) => r.invoice.number)).toEqual([
    "Second"
  ]);
  expect(invoiceOverview(w, today, { ...scoped, filter: "open", search: "olD" }).matches[0].status).toBe("Partial");
  expect(invoiceOverview(w, today, { ...scoped, search: "void" }).matches[0].status).toBe("Void");
  expect(w.invoices).toEqual([]);
  expect(w.clients).toEqual([]);
});

test("one timeline mixes both kinds of invoice without making historical balances collectible", () => {
  const draft = { ...invoice, number: undefined, issued: undefined, instructions: "" };
  const current = { ...invoice, issued: "2024-05-01" };
  const w: Workspace = {
    ...empty(),
    clients: [{ id: "client", name: "Studio", currency: "USD", address: "Office" }],
    invoices: [current, draft],
    clockify: archive
  };
  const filters = { ...allInvoices, client: "client" };
  const result = invoiceOverview(w, today, { ...filters, search: "Studio" });
  expect(result.clients).toHaveLength(2);
  expect(result.matches).toHaveLength(7);
  expect(result.matches[0].invoice).toBe(draft);
  expect(result.attention).toBe(1);
  expect(result.open).toBe(2);
  const open = invoiceOverview(w, today, { ...filters, filter: "open" });
  expect(open.matches.map((r) => r.invoice)).toEqual([original, current]);
  const attention = invoiceOverview(w, today, { ...filters, filter: "attention" });
  expect(attention.matches.map((r) => r.action)).toEqual(["Set payment"]);
  expect(invoiceOverview(w, today, { ...filters, search: "OLD" }).matches.map((r) => r.invoice)).toEqual([original]);
  expect(invoiceOverview(w, today, { ...filters, search: "2024-05" }).matches.map((r) => r.invoice)).toEqual([current]);
  expect(invoiceOverview(w, today, { ...allInvoices, search: "eur" }).matches.map((r) => r.invoice.number)).toEqual([
    "Euro"
  ]);
  const activity = invoiceActivity(result.invoices, "USD", "2026");
  expect(activity).toMatchObject({ year: "2024", open: 13001, paid: 19344, historical: { open: 3000, paid: 17000 } });
  expect(activity.months[4]).toEqual({ open: 10001, paid: 2344, unbilled: 0 });
  expect(activity.months[5]).toEqual({ open: 3000, paid: 7000, unbilled: 0 });
  expect(w.invoices).toEqual([current, draft]);
  expect(w.clockify?.invoices[0]).toBe(original);
});

test("a single month keeps partial payments and historical shares in the selected currency only", () => {
  const current = { ...invoice, issued: original.issued };
  const result = invoiceActivity([current, ...archive.invoices], "USD", "2024");
  expect(result.months[5]).toEqual({ open: 13001, paid: 9344, unbilled: 0 });
  expect(result.historical.months[5]).toEqual({ open: 3000, paid: 7000 });
  expect(result.open - result.historical.open).toBe(current.balance);
  expect(result.paid - result.historical.paid).toBe(current.total - current.balance);
});

test("ambiguous client names keep a separate historical filter and never select billable work", () => {
  const studio = { name: "Studio", currency: "USD", address: "" } as const;
  const w = {
    ...empty(),
    clients: [
      { id: "one", ...studio },
      { id: "two", ...studio }
    ],
    clockify: { ...archive, invoices: [original, { ...original, issued: "2025-02-16", number: "Next" }] }
  };
  const result = invoiceOverview(w, today, allInvoices);
  expect(result.clients).toHaveLength(3);
  expect(invoiceOverview(w, today, { ...allInvoices, client: "one" }).matches).toEqual([]);
  expect(invoiceOverview(w, today, { ...allInvoices, client: result.clients[2].id }).matches).toHaveLength(2);
  expect(invoiceActivity(result.invoices, "USD", "2026").year).toBe("2025");
  const prior = invoiceActivity(result.invoices, "USD", "2026", { year: "2024" });
  expect(prior.months[5]).toEqual({ open: 3000, paid: 7000, unbilled: 0 });
  expect(prior.months[1]).toEqual({ open: 0, paid: 0, unbilled: 0 });
  expect(prior.open).toBe(6000);
});

test("only issued balances can be overdue and a late partial invoice stays partial", () => {
  const today = "2030-02-06";
  const unpaid = { ...invoice, balance: invoice.total };
  expect(invoiceState(unpaid, invoice.due)).toBe("Open");
  expect(invoiceState(unpaid, today)).toBe("Late");
  expect(invoiceState(invoice, today)).toBe("Partial");
  expect(invoiceState({ ...invoice, balance: 0 }, today)).toBe("Paid");
  expect(invoiceState({ ...unpaid, number: undefined, issued: undefined }, today)).toBe("Draft");
});

test("attention is actionable only for a private draft and respects the fallback billing address", () => {
  const draft = { ...invoice, number: undefined, issued: undefined };
  expect(draftAction(draft, "", invoice.due)).toBe("Add address");
  expect(draftAction(draft, "Office", invoice.due)).toBeUndefined();
  expect(draftAction({ ...draft, address: "Office" }, "", "2030-02-06")).toBe("Update due date");
  expect(draftAction(invoice, "", "2030-02-06")).toBeUndefined();
});

test("the client chooser and editor agree on stopped, billable, unreserved sessions", () => {
  const project = {
    id: "p",
    name: "Project",
    client: "a",
    color: "#222222",
    rates: [{ id: "r", name: "Hourly", price: 3600 }],
    budget: null
  };
  const session = { id: "time", revision: 1, project: "p", start: 5, end: 8, rate: "r", billable: true, memo: "" };
  const w: Workspace = {
    ...empty(),
    clients: [
      { id: "a", name: "A", currency: "USD", address: "" },
      { id: "b", name: "B", currency: "EUR", address: "" }
    ],
    projects: [project, { ...project, id: "q", client: "b" }],
    entries: [
      session,
      { ...session, id: "running", end: null },
      { ...session, id: "free", billable: false },
      { ...session, id: "reserved", invoice: "draft" },
      { ...session, id: "locked", invoice: "other" },
      { ...session, id: "another", project: "q" }
    ]
  };
  expect(
    workByClient(w)
      .get("a")
      ?.map((r) => r.entry.id)
  ).toEqual(["time"]);
  expect(
    workByClient(w)
      .get("b")
      ?.map((r) => r.entry.id)
  ).toEqual(["another"]);
  expect(
    workByClient(w, "draft")
      .get("a")
      ?.map((r) => r.entry.id)
  ).toEqual(["time", "reserved"]);
  const available = availableWork(w, { client: "a" });
  expect(available).toMatchObject({ count: 1, seconds: 3 });
  expect(invoiceActivity([], "USD", today.slice(0, 4), { unbilled: available.unbilled })).toMatchObject({
    open: 0,
    paid: 0,
    unbilled: 3
  });
  expect(availableWork(w, { client: "historical" }).unbilled).toEqual([]);
});

test("unbilled work uses issuer-local start months, original rates and the selected project, never issued debt", () => {
  const w = empty();
  w.issuer.zone = "America/New_York";
  w.clients = [
    { id: "a", name: "A", currency: "USD", address: "" },
    { id: "b", name: "B", currency: "USD", address: "" },
    { id: "c", name: "C", currency: "EUR", address: "" }
  ];
  const rates = [
    { id: "new", name: "Current", price: 7200 },
    { id: "old", name: "Old", price: 1800 }
  ];
  w.projects = ["a", "a", "b", "c"].map((client, i) => ({
    id: `p${i}`,
    name: `Project ${i}`,
    client,
    rates,
    budget: null,
    color: "#123456"
  }));
  const midnight = Date.parse("2031-01-01T05:00:00Z") / 1000;
  const session = { project: "p0", revision: 1, rate: "old", billable: true, memo: "" };
  w.entries = [
    { ...session, id: "crossing", start: midnight - 1800, end: midnight + 1800 },
    { ...session, id: "one", start: midnight + 1800, end: midnight + 1801 },
    { ...session, id: "two", start: midnight + 1801, end: midnight + 1802 },
    { ...session, id: "other", project: "p1", rate: "new", start: midnight + 1802, end: midnight + 3602 },
    { ...session, id: "client", project: "p2", start: midnight + 3602, end: midnight + 3603 },
    { ...session, id: "euros", project: "p3", start: midnight + 3603, end: midnight + 7203 }
  ];
  const { unbilled } = availableWork(w, allInvoices);
  const usd = invoiceActivity([invoice], "USD", "2031", { unbilled });
  expect(usd.years).toEqual(["2031", "2030"]);
  expect(usd.year).toBe("2031");
  expect(usd.months[0]).toEqual({ unbilled: 3602, open: 0, paid: 0 });
  expect(usd).toMatchObject({ unbilled: 5402, open: 10001, paid: 2344 });
  const earlier = invoiceActivity([invoice], "USD", "2031", { unbilled, year: "2030" });
  expect(earlier.months[11]).toEqual({ unbilled: 1800, open: 0, paid: 0 });
  expect(earlier.months[0]).toEqual({ unbilled: 0, open: 10001, paid: 2344 });
  expect(invoiceActivity([invoice], "EUR", "2031", { unbilled })).toMatchObject({ unbilled: 1800, open: 0, paid: 0 });
  const project = availableWork(w, { client: "a", project: "p0" });
  expect(project).toMatchObject({ count: 3, seconds: 3602 });
  expect(invoiceActivity([], "USD", "2031", { unbilled: project.unbilled }).unbilled).toBe(1801);
});

test("a project perspective shows whole linked invoices, never invents a historical project link", () => {
  const linked = { ...invoice, id: "linked", balance: 10001 };
  const other = { ...invoice, id: "other" };
  const unlinked = { ...invoice, id: "unlinked" };
  const entry = { id: "time", revision: 1, project: "p", start: 5, end: 8, rate: "r", billable: true, memo: "" };
  const w: Workspace = {
    ...empty(),
    clients: [{ id: "client", name: "Studio", currency: "USD", address: "Office" }],
    projects: [
      { id: "p", name: "First", client: "client", color: "#000000", rates: [], budget: null },
      { id: "q", name: "Second", client: "client", color: "#000000", rates: [], budget: null }
    ],
    entries: [
      { ...entry, invoice: "linked" },
      { ...entry, id: "another", project: "q", invoice: "linked" },
      { ...entry, id: "other-time", project: "q", invoice: "other" }
    ],
    invoices: [linked, other, unlinked],
    clockify: { ...archive, invoices: [original] }
  };
  const result = invoiceOverview(w, today, { ...allInvoices, client: "client", project: "p" });
  expect(result.matches.map((row) => row.invoice)).toEqual([linked]);
  expect(invoiceActivity(result.invoices, "USD", "2030").open).toBe(linked.balance);
  expect(result.unlinked).toBe(2);
});

test("a surviving invoice line can link an entry to a project without guessing by description", () => {
  const w: Workspace = {
    ...empty(),
    clients: [{ id: "client", name: "Studio", currency: "USD", address: "Office" }],
    projects: [{ id: "p", name: "First", client: "client", color: "#000000", rates: [], budget: null }],
    entries: [{ id: "e", revision: 1, project: "p", start: 5, end: 8, rate: null, billable: false, memo: "" }],
    invoices: [
      {
        ...invoice,
        lines: [{ description: "Different public name", price: 100, seconds: 3, amount: 1, entryIds: ["e"] }]
      }
    ]
  };
  expect(invoiceOverview(w, today, { ...allInvoices, client: "client", project: "p" }).matches).toHaveLength(1);
});

test("an omitted invoice with a missing entry link is counted even when another project is known", () => {
  const w: Workspace = {
    ...empty(),
    clients: [{ id: "client", name: "Studio", currency: "USD", address: "Office" }],
    projects: [{ id: "q", name: "Other", client: "client", color: "#000000", rates: [], budget: null }],
    entries: [
      {
        id: "e",
        revision: 1,
        project: "q",
        start: 5,
        end: 8,
        rate: null,
        billable: false,
        memo: "",
        invoice: invoice.id
      }
    ],
    invoices: [{ ...invoice, lines: [{ price: 100, seconds: 3, amount: 1, entryIds: ["missing"] }] }]
  };
  const result = invoiceOverview(w, today, { ...allInvoices, client: "client", project: "p" });
  expect(result.matches).toEqual([]);
  expect(result.unlinked).toBe(1);
});
