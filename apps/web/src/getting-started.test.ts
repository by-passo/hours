import { afterAll, expect, test, vi } from "vite-plus/test";
import { empty } from "../../../packages/contracts/index.ts";
import { gettingStarted } from "./getting-started.tsx";

vi.hoisted(() => vi.stubGlobal("qRuntimeQrl", true));
afterAll(() => vi.unstubAllGlobals());

test("guidance follows the chosen goal and only completed workspace facts", () => {
  const w = empty();
  expect(gettingStarted(w)).toBeUndefined();
  w.profile = { name: "Studio", context: { goal: "invoicing" } };
  expect(gettingStarted(w)).toMatchObject({ task: "Add a client", page: "Clients", completed: 0, total: 4 });
  w.clients = [{ id: "c", name: "Client", currency: "USD", address: "" }];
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
  w.entries = [{ id: "e", revision: 1, project: "p", rate: "r", memo: "", start: 10, end: 20, billable: true }];
  expect(gettingStarted(w)).toMatchObject({ task: "Create an invoice draft", page: "Invoices", completed: 3 });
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
  expect(gettingStarted(w)).toMatchObject({ task: "Start tracking time", page: "Timesheet", completed: 1 });
  w.entries = [{ id: "e", revision: 1, project: "p", rate: null, memo: "", start: 10, end: null, billable: false }];
  expect(gettingStarted(w)).toMatchObject({ task: "Stop your first timer", page: "Timesheet" });
  w.entries[0].end = 20;
  expect(gettingStarted(w)).toBeUndefined();
});
