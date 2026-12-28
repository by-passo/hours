import { afterAll, expect, test, vi } from "vite-plus/test";
import { empty } from "../../../packages/contracts/index.ts";
import { gettingStarted } from "./getting-started.tsx";
import { welcomeFor } from "./feature-welcome.tsx";

vi.hoisted(() => vi.stubGlobal("qRuntimeQrl", true));
afterAll(() => vi.unstubAllGlobals());

test("guidance follows the chosen goal and only completed workspace facts", () => {
  const w = empty();
  expect(gettingStarted(w)).toBeUndefined();
  w.profile = { name: "Studio", context: { goal: "invoicing" } };
  expect(welcomeFor(w, "Invoices")?.action).toBe("New client");
  expect(gettingStarted(w)).toMatchObject({ task: "Add a client", page: "Clients", completed: 0, total: 4 });
  w.clients = [{ id: "c", name: "Client", currency: "USD", address: "" }];
  expect(welcomeFor(w, "Invoices")?.action).toBe("New project");
  expect(gettingStarted(w)).toMatchObject({ task: "Create a billable project", page: "Projects", completed: 1 });
  w.projects = [
    {
      id: "p",
      name: "Project",
      client: "c",
      color: "#abcdef",
      budget: null,
      rates: [{ id: "r", name: "Standard", price: 100 }]
    }
  ];
  expect(gettingStarted(w)).toMatchObject({ task: "Track billable time", page: "Timesheet", completed: 2 });
  expect(welcomeFor(w, "Invoices")?.action).toBe("Open timesheet");
  w.entries = [{ id: "e", revision: 1, project: "p", rate: "r", memo: "", start: 10, end: 20, billable: true }];
  expect(gettingStarted(w)).toMatchObject({ task: "Create an invoice draft", page: "Invoices", completed: 3 });
  expect(welcomeFor(w, "Invoices")).toBeUndefined();
  w.invoices = [
    {
      id: "i",
      revision: 1,
      client: "c",
      currency: "USD",
      total: 100,
      balance: 100,
      due: "2026-01-01",
      description: "",
      instructions: "",
      lines: [],
      receipts: []
    }
  ];
  w.entries[0].invoice = "i";
  expect(welcomeFor(w, "Invoices")).toBeUndefined();
  expect(gettingStarted(w)).toMatchObject({ task: "Review your invoice draft", page: "Invoices", completed: 3 });
  w.invoices[0].number = "ISSUED-1";
  w.invoices[0].issued = "2026-01-01";
  expect(gettingStarted(w)).toBeUndefined();
});

test("tracking guidance waits for completed time and never appears for old workspaces by surprise", () => {
  const w = empty();
  w.profile = { name: "Studio" };
  expect(gettingStarted(w)).toBeUndefined();
  w.profile.context = { goal: "tracking" };
  expect(gettingStarted(w)).toMatchObject({ task: "Create a project", page: "Projects", completed: 0 });
  w.projects = [{ id: "p", name: "Project", client: null, color: "#abcdef", budget: null, rates: [] }];
  expect(gettingStarted(w)).toMatchObject({
    task: "Start a timer or add time manually",
    page: "Timesheet",
    completed: 1
  });
  w.entries = [{ id: "e", revision: 1, project: "p", rate: null, memo: "", start: 10, end: null, billable: false }];
  expect(gettingStarted(w)).toMatchObject({ task: "Stop your first timer", page: "Timesheet" });
  expect(welcomeFor(w, "Reports")?.description).toContain("running");
  w.entries[0].end = 20;
  expect(welcomeFor(w, "Reports")).toBeUndefined();
  expect(gettingStarted(w)).toBeUndefined();
});

test("history-only time leaves invoice guidance available and imported invoices open the dashboard", () => {
  const w = empty();
  w.profile = { name: "Studio", context: { goal: "importing" } };
  expect(gettingStarted(w)?.page).toBe("Import");
  const source = { line: 1, client: "Client", currency: "USD" as const };
  w.clockify = {
    source: "Clockify",
    batches: [{ id: "batch", created: 10, time: 1, projects: 0, invoices: 0, skipped: 0 }],
    projects: [],
    invoices: [],
    time: [
      {
        ...source,
        id: "e",
        revision: 1,
        batch: "batch",
        kind: "time",
        start: 10,
        end: 20,
        seconds: 10,
        memo: "",
        price: 100,
        project: "Project",
        billing: "unknown",
        billable: true
      }
    ]
  };
  expect(gettingStarted(w)).toBeUndefined();
  expect(welcomeFor(w, "Invoices")?.action).toBe("New client");
  w.clockify.time = [];
  w.clockify.invoices.push({
    ...source,
    kind: "invoices",
    issued: "2024-01-01",
    total: 100,
    balance: 0,
    status: "Paid",
    number: "OLD"
  });
  expect(welcomeFor(w, "Invoices")).toBeUndefined();
});
