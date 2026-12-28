import { expect, test } from "vite-plus/test";
import { empty, type Invoice } from "../../../packages/contracts/index.ts";
import { clientActivity, clientRows } from "./client-activity.ts";

test("client rows pair issued balances across years with only this week's available work", () => {
  const w = empty();
  w.clients = [
    { id: "one", name: "One", currency: "USD", address: "" },
    { id: "two", name: "Two", currency: "EUR", address: "" },
    { id: "free", name: "Free", currency: null, address: "" }
  ];
  const invoice: Invoice = {
    id: "paid-in-part",
    revision: 1,
    client: "one",
    number: "TEST-2025-01-001",
    issued: "2025-01-31",
    due: "2025-02-10",
    description: "Services",
    instructions: "Instructions",
    currency: "USD",
    total: 7000,
    balance: 4321,
    lines: [],
    receipts: []
  };
  w.invoices = [
    invoice,
    { ...invoice, id: "draft", number: undefined, issued: undefined },
    { ...invoice, id: "other-currency", currency: "EUR" },
    { ...invoice, id: "other-client", currency: "EUR", client: "two", balance: 1234 }
  ];
  w.issuer.zone = "UTC";
  const monday = Date.parse("2026-12-21T00:00:00Z") / 1000;
  const rate = { id: "r", name: "Hourly", price: 1800 };
  w.projects = [{ id: "p", name: "Work", color: "#abcdef", client: "one", budget: null, rates: [rate] }];
  const entry = { project: "p", rate: "r", revision: 1, billable: true, memo: "" };
  w.entries = [
    { ...entry, id: "boundary", start: monday - 100, end: monday + 1 },
    { ...entry, id: "second", start: monday + 1, end: monday + 2 },
    { ...entry, id: "reserved", start: monday + 2, end: monday + 60, invoice: "draft" },
    { ...entry, id: "running", start: monday + 60, end: null }
  ];
  const [one, two, free] = clientRows(w, monday + 3600);
  expect(one.balance).toEqual({ currency: "USD", outstanding: 4321, unbilled: 1, label: "Unbilled this week" });
  expect(two.balance).toMatchObject({ currency: "EUR", outstanding: 1234, unbilled: 0 });
  expect(free.balance).toBeUndefined();
  const { periods, hasEarlier } = clientActivity(one, monday + 3600, w.issuer.zone);
  expect(periods.map((p) => p.tracked)).toEqual([0, 0, 0, 100, 3600]);
  expect(periods.map((p) => p.billed)).toEqual([0, 0, 0, 0, 0]);
  expect(hasEarlier).toBe(true);
  w.projects[0].cycle = "monthly";
  expect(clientRows(w, monday + 3600)[0].balance).toMatchObject({ label: "Unbilled this month", unbilled: 51 });
});

test("tracked time follows local period boundaries across projects, including unpriced and running work", () => {
  const w = empty();
  w.issuer.zone = "America/New_York";
  w.clients = [
    { id: "one", name: "One", currency: null, address: "" },
    { id: "two", name: "Two", currency: null, address: "" }
  ];
  const project = { name: "Work", color: "#abcdef", budget: null, rates: [] };
  w.projects = [
    { ...project, id: "a", client: "one" },
    { ...project, id: "b", client: "one" },
    { ...project, id: "c", client: "two" },
    { ...project, id: "d", client: null }
  ];
  const monday = Date.parse("2026-03-09T04:00:00Z") / 1000;
  const at = monday + 3600;
  const entry = { rate: null, revision: 1, billable: false, memo: "", start: monday - 60, end: monday + 60 };
  w.entries = [
    { ...entry, id: "overnight", project: "a" },
    { ...entry, id: "live", project: "b", start: monday + 3000, end: null },
    { ...entry, id: "elsewhere", project: "c", start: monday + 90, end: monday + 120 },
    { ...entry, id: "personal", project: "d", start: monday + 120, end: monday + 180 },
    { ...entry, id: "earlier", project: "a", start: monday - 40 * 86400, end: monday - 40 * 86400 + 9 }
  ];
  const [one, two] = clientRows(w, at);
  const activity = clientActivity(one, at, w.issuer.zone);
  expect(activity.cycle).toBe("weekly");
  expect(activity.periods.map((p) => p.tracked)).toEqual([0, 0, 0, 60, 660]);
  expect(activity.hasEarlier).toBe(true);
  const earlier = clientActivity(one, at, w.issuer.zone, -5);
  expect(earlier.hasEarlier).toBe(false);
  expect(earlier.periods.reduce((sum, p) => sum + p.tracked, 0)).toBe(9);
  expect(clientActivity(two, at, w.issuer.zone).periods.at(-1)?.tracked).toBe(30);
});

test("billed activity uses whole issued amounts by issue date and isolates private history from debt", () => {
  const w = empty();
  const at = Date.parse("2027-01-03T12:00:00Z") / 1000;
  w.issuer.zone = "UTC";
  w.clients = [
    { id: "one", name: "Studio", currency: "USD", address: "" },
    { id: "two", name: "Two", currency: "USD", address: "" }
  ];
  w.projects = [{ id: "p", client: "one", name: "Work", cycle: "monthly", color: "#abcdef", budget: null, rates: [] }];
  const bill: Invoice = {
    id: "partial",
    number: "A",
    issued: "2026-12-31",
    due: "2027-01-10",
    client: "one",
    revision: 1,
    currency: "USD",
    total: 8000,
    balance: 500,
    lines: [],
    receipts: [],
    description: "",
    instructions: ""
  };
  w.invoices = [
    bill,
    { ...bill, id: "paid", number: "B", issued: "2027-01-01", balance: 0 },
    { ...bill, id: "draft", number: undefined },
    { ...bill, id: "foreign", currency: "EUR" },
    { ...bill, id: "other", client: "two" }
  ];
  const past = {
    kind: "invoices",
    number: "H",
    line: 1,
    issued: "2026-12-15",
    client: "Studio",
    currency: "USD",
    status: "SENT",
    total: 1200,
    balance: 1200
  } as const;
  w.clockify = {
    source: "Workspace",
    batches: [],
    time: [],
    projects: [],
    invoices: [
      past,
      { ...past, status: "VOID" },
      { ...past, status: "DRAFT" },
      { ...past, status: "Unknown" },
      { ...past, issued: "2027-01-04" }
    ]
  };
  const [one] = clientRows(w, at);
  expect(one.balance?.outstanding).toBe(500);
  const { periods, cycle } = clientActivity(one, at, w.issuer.zone);
  expect(cycle).toBe("monthly");
  expect(periods.map((p) => p.billed)).toEqual([0, 0, 0, 9200, 8000]);
  expect(periods.map((p) => p.historical)).toEqual([0, 0, 0, 1200, 0]);
  w.clients[1].name = "Studio";
  expect(clientActivity(clientRows(w, at)[0], at, w.issuer.zone).periods[3].billed).toBe(8000);
});
