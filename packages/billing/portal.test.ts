import { expect, test } from "vite-plus/test";
import { empty, type Entry, type Invoice } from "../contracts/index.ts";
import { portalData } from "./portal.ts";

const at = Date.parse("2026-03-10T12:00:00Z") / 1000;
const monday = Date.parse("2026-03-09T04:00:00Z") / 1000; // First Monday after US spring-forward.

function workspace() {
  const w = empty();
  w.issuer = { name: "Studio", prefix: "ST", zone: "America/New_York" };
  w.clients.push(
    { id: "client", name: "Demo", address: "Private new address", currency: "USD" },
    { id: "another", name: "Other business", address: "", currency: "BRL" }
  );
  for (const id of ["Design", "Development", "Other"]) {
    w.projects.push({
      id,
      client: id === "Other" ? "another" : "client",
      name: id,
      budget: 2000,
      color: "#ffaacc",
      rates: [{ id: "secret-rate", name: "Private rate", price: 2000 }]
    });
  }
  const invoice: Invoice = {
    id: "published",
    revision: 2,
    number: "ST-01",
    client: "client",
    currency: "USD",
    issued: "2026-03-10",
    due: "2026-03-20",
    total: 2000,
    balance: 1500,
    description: "Approved service",
    instructions: "Pay by transfer",
    issuer: "Original studio",
    recipient: "Original recipient",
    address: "Original address",
    lines: [
      {
        entryIds: ["secret-entry-1", "secret-entry-2"],
        description: "Approved line",
        seconds: 3600,
        price: 2000,
        amount: 2000
      }
    ],
    receipts: [
      {
        date: "2026-03-10",
        amount: 500,
        reference: "Private receipt",
        method: "Bank",
        currency: "USD",
        id: "published",
        revision: 1
      }
    ]
  };
  w.invoices.push(
    invoice,
    { ...invoice, id: "draft", number: undefined, description: "Private draft" },
    { ...invoice, id: "other", client: "another", number: "Other invoice", currency: "BRL" }
  );
  function entry(n: number, project: string, start: number, end: number | null, invoice?: string): Entry {
    return {
      id: `secret-entry-${n}`,
      project,
      start,
      end,
      invoice,
      rate: "secret-rate",
      revision: 1,
      billable: true,
      memo: "Private memo"
    };
  }
  w.entries.push(
    entry(1, "Design", monday - 900, monday + 900, "published"),
    entry(2, "Development", monday + 900, monday + 2700, "published"),
    entry(3, "Design", monday + 2700, monday + 6300, "draft"),
    entry(4, "Design", monday + 6300, monday + 8100),
    entry(5, "Other", monday + 8100, monday + 9900),
    { ...entry(6, "Development", at - 600, at - 300), billable: false },
    entry(7, "Development", at - 180, null)
  );
  return w;
}

test("existing links expose issued snapshots but never grant access to project progress", () => {
  const data = portalData(workspace(), "client", at, false);
  expect(data.invoices).toHaveLength(1);
  expect(data.invoices[0]).toMatchObject({
    recipient: "Original recipient",
    address: "Original address",
    balance: 1500,
    receipts: [{ date: "2026-03-10", amount: 500 }]
  });
  expect(data.progress).toBeUndefined();
  expect(JSON.stringify(data)).not.toMatch(/Other|Private|secret|Design|Development|entryIds/);
});

test("shared progress aggregates only this client's billable work and never increases a multi-project invoice", () => {
  const data = portalData(workspace(), "client", at, true);
  expect(data.invoices).toHaveLength(1);
  expect(data.invoices[0].balance).toBe(1500);
  const { projects } = data.progress!;
  expect(projects[0].periods.slice(-2).map((p) => p.from)).toEqual(["2026-03-02", "2026-03-09"]);
  expect(projects).toHaveLength(2);
  expect(projects[0].hours).toEqual([0, 0, 0, 900, 2700]);
  expect(projects[0].estimate).toEqual({ seconds: 1800, amount: 1000, running: false });
  expect(projects[1].estimate).toEqual({ seconds: 180, amount: 100, running: true });
  expect(projects[1].hours.at(-1)).toBe(1980);
  expect(projects.flatMap((p) => p.tasks).reduce((total, t) => total + t.seconds, 0)).toBe(3600);
  expect(projects[0].tasks[0]).toMatchObject({ description: "Approved line", invoice: "ST-01" });
  expect(JSON.stringify(data)).not.toMatch(/Other|Private|secret|entryIds|revision|budget|cost/);
});

test("shared project charts keep a common axis without losing each project's schedule", () => {
  const w = workspace();
  w.projects[0].cycle = "monthly";
  const mixed = portalData(w, "client", at, true).progress!.projects;
  expect(mixed.map((p) => p.cycle)).toEqual(["weekly", "weekly"]);
  expect(mixed[0].detail?.hours).toEqual([0, 0, 0, 0, 3600]);
  expect(mixed[0].detail?.tasks).toMatchObject([{ period: 4, seconds: 1800 }]);
  w.projects[1].cycle = "monthly";
  const monthly = portalData(w, "client", at, true).progress!.projects;
  expect(monthly[0].cycle).toBe("monthly");
  expect(monthly[0].periods.at(-1)?.from).toBe("2026-03-01");
  expect(monthly[0].hours).toEqual(mixed[0].detail?.hours);
});

test("the portal Tasks list uses the frozen captions of the issued invoice", () => {
  const w = workspace();
  const invoice = w.invoices[0];
  invoice.lines[0].description = invoice.description;
  invoice.display = {
    mode: "grouped",
    primary: "task",
    fields: [],
    rows: [
      { id: "secret-entry-1", seconds: 1800, label: "Review" },
      { id: "secret-entry-2", seconds: 1800, label: "Research" }
    ]
  };
  const data = portalData(w, "client", at, true);
  const captions = data.invoices[0].lines.map((line) => line.description);
  expect(captions).toEqual(["Review", "Research"]);
  expect(data.progress!.projects.map((project) => project.tasks[0].description)).toEqual(captions);
  expect(JSON.stringify(data)).not.toMatch(/Private|secret|entryIds/);
});
