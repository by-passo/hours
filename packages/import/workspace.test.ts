import { expect, test } from "vite-plus/test";
import { empty, type Workspace } from "../contracts/index.ts";
import { billing } from "../billing/index.ts";
import { exportWorkspace, maxWorkspaceBytes, readWorkspaceFile } from "./workspace.ts";

function sample(): Workspace {
  const w = empty();
  const client = crypto.randomUUID();
  const project = crypto.randomUUID();
  const rate = crypto.randomUUID();
  w.profile = { name: "Studio" };
  w.issuer = { name: "Studio", zone: "UTC", prefix: "STUDIO" };
  w.clients.push({ id: client, name: "Client", address: "Office", currency: "USD" });
  w.projects.push({
    id: project,
    name: "Project",
    client,
    color: "#123456",
    budget: null,
    rates: [{ id: rate, name: "Standard", price: 900 }]
  });
  const entry = {
    id: crypto.randomUUID(),
    project,
    rate,
    memo: "Work",
    billable: true,
    start: 100,
    end: 3700,
    revision: 1
  };
  w.entries.push(entry);
  billing(
    w,
    {
      action: "save_invoice_draft",
      input: {
        client,
        entries: [{ id: entry.id, revision: 1 }],
        description: "Work",
        due: "2024-01-15",
        instructions: "Manual"
      }
    },
    1704067200
  );
  const { id } = w.invoices[0];
  billing(w, { action: "issue_invoice", input: { id, revision: 1 } }, 1704067200);
  billing(
    w,
    {
      action: "record_payment",
      input: {
        id,
        revision: 2,
        amount: 400,
        reference: "one",
        method: "transfer",
        currency: "USD",
        date: "2024-01-01"
      }
    },
    1704067200
  );
  return w;
}

test("workspace JSON is versioned and reads earlier member downloads without transferring access", () => {
  const w = sample();
  const metadata = {
    accountId: crypto.randomUUID(),
    accountEmail: "sample@example.test",
    grants: [{ label: "Device" }],
    activity: [{ action: "x" }]
  };
  const file = exportWorkspace({ ...w, ...metadata });
  expect(JSON.parse(file)).toEqual({ format: "passo-hours", version: 1, exportedAt: expect.any(String), workspace: w });
  expect(readWorkspaceFile(file).workspace).toEqual(w);
  delete w.invoices[0].lines[0].entryIds;
  delete w.invoices[0].lines[0].description;
  expect(readWorkspaceFile(JSON.stringify({ ...w, ...metadata })).workspace).toEqual(w);
});

test("restore rejects malformed, unsupported, unsafe or inconsistent workspace files before upload", () => {
  expect(() => readWorkspaceFile("{")).toThrow();
  expect(() => readWorkspaceFile(" ".repeat(maxWorkspaceBytes + 1))).toThrow(/8 MB/);
  expect(() => readWorkspaceFile(JSON.stringify({ ...JSON.parse(exportWorkspace(sample())), version: 2 }))).toThrow(
    /version/i
  );
  expect(() => readWorkspaceFile(JSON.stringify({ ...sample(), version: 9 }))).toThrow();
  expect(() => readWorkspaceFile(JSON.stringify(empty()))).toThrow();
  const changes: ((w: Workspace) => void)[] = [
    (w) => {
      w.invoices[0].descriptionParts = [{ field: "time" }];
    },
    (w) => {
      w.invoices[0].description = "https://example.test/portal#private";
    },
    (w) => {
      w.entries[0].end = null;
    },
    (w) => {
      w.entries.push({ ...w.entries[0], id: crypto.randomUUID() });
    },
    (w) => {
      w.projects[0].rates[0].price++;
    },
    (w) => {
      w.clients.push(w.clients[0]);
    },
    (w) => {
      w.clients.length = 0;
    },
    (w) => {
      w.entries[0].invoice = crypto.randomUUID();
    },
    (w) => {
      w.invoices[0].lines[0].entryIds = [crypto.randomUUID()];
    },
    (w) => {
      w.invoices[0].total++;
    },
    (w) => {
      w.invoices[0].balance = 0;
    },
    (w) => {
      w.invoices[0].receipts[0].currency = "BRL";
    },
    (w) => {
      w.counters = {};
    },
    (w) => {
      w.invoices[0].number = "STUDIO-2024-01-002";
    }
  ];
  for (const change of changes) {
    const w = sample();
    change(w);
    expect(() => readWorkspaceFile(JSON.stringify(w))).toThrow();
  }
});

test("restoring a skipped setup keeps any personal and unpriced work non-billable", () => {
  const w = empty();
  w.profile = { name: "Workspace only" };
  w.issuer.zone = "America/Sao_Paulo";
  w.theme = { mode: "dark", revision: 4 };
  expect(readWorkspaceFile(exportWorkspace(w)).workspace).toEqual(w);
  const project = crypto.randomUUID();
  w.projects.push({
    id: project,
    client: null,
    name: "Personal",
    budget: null,
    color: "#abcdef",
    rates: [],
    cycle: "off"
  });
  w.entries.push({
    id: crypto.randomUUID(),
    revision: 1,
    project,
    memo: "",
    rate: null,
    billable: false,
    start: 1,
    end: 60
  });
  expect(readWorkspaceFile(exportWorkspace(w)).workspace).toEqual(w);
  w.entries[0].billable = true;
  expect(() => readWorkspaceFile(JSON.stringify(w))).toThrow();
});
