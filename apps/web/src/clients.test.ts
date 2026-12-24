import { afterAll, expect, test, vi } from "vite-plus/test";
import { empty, type Invoice } from "../../../packages/contracts/index.ts";
import { clientBalances } from "./clients.tsx";

vi.hoisted(() => vi.stubGlobal("qRuntimeQrl", true));
afterAll(() => vi.unstubAllGlobals());

test("client cards pair issued balances across years with only this week's available work", () => {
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
  const totals = clientBalances(w, monday + 3600);
  expect(totals.get("one")).toEqual({ currency: "USD", outstanding: 4321, unbilled: 1, label: "Unbilled this week" });
  expect(totals.get("two")).toMatchObject({ currency: "EUR", outstanding: 1234, unbilled: 0 });
  expect(totals.has("free")).toBe(false);
  w.projects[0].cycle = "monthly";
  expect(clientBalances(w, monday + 3600).get("one")).toMatchObject({ label: "Unbilled this month", unbilled: 51 });
});
