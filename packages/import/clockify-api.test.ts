import { expect, test } from "vite-plus/test";
import { empty, schemas } from "../contracts/index.ts";
import { preparePdfs } from "./clockify-pdf.ts";
import { importClockify } from "./archive.ts";
import { readClockify, type ClockifyCheckpoint, type ClockifyPage } from "./clockify-api.ts";

const hourlyRate = { amount: 4200, currency: "USD" };
const project = { id: "p", clientId: "c", name: "Studio", archived: false, hourlyRate };
const entry = {
  id: "e",
  workspaceId: "w",
  userId: "u",
  projectId: "p",
  taskId: "t",
  description: "Wireframes",
  billable: true,
  hourlyRate: { ...hourlyRate, amount: 3500 },
  timeInterval: { start: "2024-02-03T10:15:00Z", end: "2024-02-03T10:45:05Z" }
};
const bill = {
  id: "i",
  number: "OLD-04",
  clientName: "One",
  issuedDate: "2024-02-04T08:00:00Z",
  status: "PARTIALLY_PAID",
  amount: 15000,
  balance: 3000,
  currency: "USD"
};
const pdf = "%PDF-1.7\n%\x80\xff\n1 0 obj\n<<>>\nendobj\n%%EOF\n";
const responses = {
  user: { id: "u", activeWorkspace: "w", name: "Owner", email: "owner@example.test" },
  workspaces: [
    { id: "w", name: "My workspace", hourlyRate },
    { id: "other", name: "Other" }
  ],
  "workspaces/w/clients": [
    { id: "c", name: "One", note: "not imported" },
    { id: "c2", name: "Empty" }
  ],
  "workspaces/w/projects": [project],
  "workspaces/w/user/u/time-entries": [
    entry,
    { ...entry, id: "running", timeInterval: { ...entry.timeInterval, end: null } }
  ],
  "workspaces/w/projects/p/tasks": [{ id: "t", name: "Design" }],
  "workspaces/w/invoices": { invoices: [bill], total: 1 },
  "workspaces/w/invoices/i": { id: "i", items: [{ timeEntryIds: ["e"] }] },
  "workspaces/w/invoices/i/export": btoa(pdf)
};

function read(overrides: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = { ...responses, ...overrides };
  const request: typeof fetch = async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input);
    expect(url.origin).toBe("https://api.clockify.me");
    expect(url.pathname.startsWith("/api/v1/")).toBe(true);
    expect(url.href).not.toContain("synthetic-credential");
    expect(options).toMatchObject({ method: "GET", credentials: "omit", redirect: "error", cache: "no-store" });
    expect(new Headers(options?.headers).get("X-Api-Key")).toBe("synthetic-credential");
    const page = url.searchParams.get("page");
    if (url.pathname.endsWith("/export")) expect(url.searchParams.get("userLocale")).toBe("en");
    const key = url.pathname.slice("/api/v1/".length) + (page && page !== "1" ? `:${page}` : "");
    const result = data[key];
    expect(result, key).toBeDefined();
    return result instanceof Response ? result : Response.json(result);
  };
  return readClockify("synthetic-credential", { request, signal: new AbortController().signal });
}

test("Clockify reads only the active user's time, joins original invoice IDs and projects, and never persists a key", async () => {
  const snapshot = await read();
  expect(await preparePdfs(snapshot.pdfs!)).toEqual([{ sourceId: "i", data: btoa(pdf) }]);
  expect(snapshot.warnings.join()).toMatch(/running/i);
  expect(snapshot.rows.find((row) => row.kind === "time")).toMatchObject({
    client: "One",
    project: "Studio",
    task: "Design",
    seconds: 1805,
    price: 3500,
    invoiceNumber: "OLD-04",
    billing: "billed",
    sourceId: "e"
  });
  expect(snapshot.rows.find((row) => row.kind === "invoices")).toMatchObject({
    number: "OLD-04",
    issued: "2024-02-04",
    total: 15000,
    balance: 3000
  });
  expect(JSON.stringify(snapshot)).not.toMatch(/synthetic-credential|not imported/);
  const { account, source, rows } = snapshot;
  const input = schemas.import_clockify.parse({ account, source, rows });
  const w = empty();
  importClockify(w, input, 1735689600);
  expect(w.clients.map((c) => c.name)).toEqual(["One", "Empty"]);
  expect(w.projects[0].rates[0].price).toBe(4200);
  expect(w.entries).toEqual([]);
  expect(w.invoices).toEqual([]);
  expect(importClockify(w, input, 1735689600).skipped).toBe(rows.length);
  for (const different of [{ userId: "another" }, { workspaceId: "another" }])
    expect(() => importClockify(w, { ...input, account: { ...account, ...different } }, 1735689600)).toThrow(
      /original/
    );
});

test("invoice exports preserve binary bytes and a failed export never drops the invoice or its time links", async () => {
  const path = "workspaces/w/invoices/i/export";
  const bytes = Uint8Array.from(pdf, (char) => char.charCodeAt(0));
  const ready = await read({ [path]: new Response(bytes, { headers: { "Content-Type": "application/pdf" } }) });
  expect(await preparePdfs(ready.pdfs!)).toEqual([{ sourceId: "i", data: btoa(pdf) }]);
  for (const response of [
    new Response("denied", { status: 403 }),
    new Response("<html>private error</html>", { headers: { "Content-Type": "application/pdf" } }),
    new Response("%PDF-1.7\ntruncated"),
    new Response(bytes, { headers: { "Content-Length": "99999999" } })
  ]) {
    const preview = await read({ [path]: response });
    expect(preview.pdfs).toEqual([]);
    expect(preview.rows.find((row) => row.kind === "invoices")?.sourceId).toBe("i");
    expect(preview.rows.find((row) => row.kind === "time")?.invoiceNumber).toBe("OLD-04");
    expect(preview.warnings.join()).toMatch(/1 invoice PDF/);
    expect(JSON.stringify(preview)).not.toMatch(/private error|denied|truncated/);
  }
});

test("regular imports check the signed-in source and skip PDFs that are already archived", async () => {
  const calls: string[] = [];
  const request: typeof fetch = async (input) => {
    const path = new URL(input instanceof Request ? input.url : input).pathname.slice("/api/v1/".length);
    calls.push(path);
    return Response.json(responses[path as keyof typeof responses]);
  };
  const archive = { account: { workspaceId: "w", userId: "u" }, savedIds: ["i"] };
  const options = { signal: new AbortController().signal, request, archive };
  const result = await readClockify("dedicated", options);
  expect(result.rows.some((row) => row.kind === "invoices")).toBe(true);
  expect(result.pdfs).toEqual([]);
  expect(calls.some((path) => path.endsWith("/export"))).toBe(false);
  for (const account of [
    { workspaceId: "other", userId: "u" },
    { workspaceId: "w", userId: "other" }
  ]) {
    calls.length = 0;
    await expect(readClockify("dedicated", { ...options, archive: { ...archive, account } })).rejects.toThrow(
      /original Clockify/
    );
    expect(calls).toEqual(["user", "workspaces"]);
  }
  calls.length = 0;
  expect((await readClockify("dedicated", { ...options, archive: undefined, pdfMode: "skip" })).pdfs).toEqual([]);
  expect(calls.some((path) => path.endsWith("/export"))).toBe(false);
});

test("an export quota preserves completed files, while a cancelled request never finishes the preview", async () => {
  const invoices = [bill, { ...bill, number: "Later", id: "later" }, { ...bill, number: "Last", id: "last" }];
  const controller = new AbortController();
  let cancel = false;
  const request: typeof fetch = async (input) => {
    const path = new URL(input instanceof Request ? input.url : input).pathname.slice("/api/v1/".length);
    if (path.endsWith("/time-entries")) return Response.json([]);
    if (path.endsWith("/invoices")) return Response.json({ invoices });
    if (path.endsWith("/later/export")) {
      if (cancel) controller.abort();
      return new Response("private", { status: 429 });
    }
    return Response.json(responses[path as keyof typeof responses]);
  };
  const options = { request, signal: controller.signal };
  const preview = await readClockify("dedicated", options);
  expect(await preparePdfs(preview.pdfs!)).toEqual([{ sourceId: "i", data: btoa(pdf) }]);
  expect(preview.warnings.join()).toMatch(/2 invoice PDFs unavailable/);
  expect(preview.warnings.join()).not.toMatch(/retry from Invoices/i);
  expect(preview.rows.filter((row) => row.kind === "invoices")).toHaveLength(3);
  expect(JSON.stringify(preview)).not.toContain("private");
  cancel = true;
  await expect(readClockify("dedicated", options)).rejects.toMatchObject({ name: "AbortError" });
});

test("pagination, hydrated tasks and archived projects work without invoice access; billable is not unbilled", async () => {
  const snapshot = await read({
    "workspaces/w/projects": Response.json([project], { headers: { "Total-Count": "2" } }),
    "workspaces/w/projects:2": [{ ...project, id: "old", name: "Archive", archived: true }],
    "workspaces/w/user/u/time-entries": [{ ...entry, project, task: { id: "t", name: "Layout" }, hourlyRate: null }],
    "workspaces/w/invoices": new Response("", { status: 403 })
  });
  expect(snapshot.rows).toContainEqual(expect.objectContaining({ kind: "projects", archived: true }));
  const time = snapshot.rows.find((r) => r.kind === "time");
  expect(time).toMatchObject({ task: "Layout", billing: "unknown" });
  expect(time?.price).toBeUndefined();
  expect(snapshot.warnings.join()).toMatch(/invoice/i);
});

test("an unresolved Clockify task ID never supplies the tracked task", async () => {
  const snapshot = await read({
    "workspaces/w/user/u/time-entries": [{ ...entry, description: "" }],
    "workspaces/w/projects/p/tasks": [],
    "workspaces/w/invoices": { invoices: [], total: 0 }
  });
  const time = snapshot.rows.find((row) => row.kind === "time")!;
  expect(time.task).toBeUndefined();
  const input = schemas.import_clockify.parse({
    source: snapshot.source,
    account: snapshot.account,
    rows: [{ ...time, confirmed: true }]
  });
  const w = empty();
  importClockify(w, input, 1735689600);
  expect(w.entries[0].memo).toBe("");
  const old = w.clockify!.time[0];
  old.task = entry.taskId;
  delete old.unresolvedTaskId;
  expect(importClockify(w, input, 1735689600).skipped).toBe(1);
});

test("resuming rechecks identity but reuses completed pages without retaining credentials", async () => {
  const saved = new Map<string, ClockifyPage>();
  const checkpoint: ClockifyCheckpoint = {
    load: async (path) => saved.get(path),
    save: async (path, page) => {
      saved.set(path, page);
    }
  };
  const calls: string[] = [];
  let interrupted = true;
  const request: typeof fetch = async (input) => {
    const path = new URL(input instanceof Request ? input.url : input).pathname.slice("/api/v1/".length);
    calls.push(path);
    if (interrupted && path.endsWith("/user/u/time-entries")) throw new Error("offline");
    return Response.json(responses[path as keyof typeof responses]);
  };
  const steps: number[] = [];
  const options = {
    signal: new AbortController().signal,
    request,
    checkpoint: async () => checkpoint,
    progress: (_: string, completed?: number) => {
      if (completed !== undefined) steps.push(completed);
    }
  };
  await expect(readClockify("synthetic-credential", options)).rejects.toThrow("offline");
  expect(JSON.stringify([...saved])).not.toMatch(/synthetic-credential|not imported|owner@example.test/);
  expect(saved.size).toBe(2);
  calls.length = steps.length = 0;
  interrupted = false;
  const result = await readClockify("replacement-credential", options);
  expect(calls.slice(0, 3)).toEqual(["user", "workspaces", "workspaces/w/user/u/time-entries"]);
  expect(result.rows).toHaveLength(5);
  expect(steps).toEqual([...steps].sort((a, b) => a - b));
  expect(steps.at(-1)).toBe(100);
});

test("unassigned work stays private and never creates a placeholder client or project", async () => {
  const { source, rows, account } = await read({
    "workspaces/w/projects": [],
    "workspaces/w/clients": [],
    "workspaces/w/user/u/time-entries": [{ ...entry, taskId: null, projectId: null }],
    "workspaces/w/invoices": { invoices: [], total: 0 }
  });
  const w = empty();
  const [row] = rows;
  if (row.kind !== "time") throw new Error("Expected a time entry.");
  expect(() => importClockify(w, { source, account, rows: [{ ...row, confirmed: true }] }, 1735689600)).toThrow(
    /cannot be released/
  );
  importClockify(w, { source, account, rows }, 1735689600);
  expect(w.clockify?.time).toHaveLength(1);
  expect(w.projects).toEqual([]);
  expect(w.clients).toEqual([]);
});

test("an ambiguous source, foreign entries and incomplete pages never produce a partial preview", async () => {
  await expect(read({ user: { id: "u", name: "Owner" } })).rejects.toThrow(/active workspace/);
  await expect(read({ "workspaces/w/user/u/time-entries": [{ ...entry, userId: "another" }] })).rejects.toThrow(/user/);
  await expect(
    read({
      "workspaces/w/projects": Response.json([project], { headers: { "Last-Page": "false" } }),
      "workspaces/w/projects:2": [project]
    })
  ).rejects.toThrow(/repeat/i);
});

test("authentication errors, rate limits and malformed responses never echo provider content", async () => {
  for (const [status, reason] of [
    [401, /key/],
    [429, /limit/],
    [500, /Clockify/],
    [200, /Clockify/]
  ] as const) {
    const result = read({ user: new Response("synthetic-credential", { status }) });
    await expect(result).rejects.toThrow(reason);
    await expect(result).rejects.not.toThrow("synthetic-credential");
  }
});

test("automatic routing uses a known workspace region, with explicit overrides taking priority", async () => {
  async function hosts(region?: "api" | "use2", previousRegion?: "apse2", hint = "EU") {
    const requests: string[] = [];
    const request: typeof fetch = async (input) => {
      const url = new URL(input instanceof Request ? input.url : input);
      requests.push(url.hostname);
      if (url.pathname.endsWith("/user")) return Response.json(responses.user);
      if (url.pathname.endsWith("/workspaces"))
        return Response.json([
          { ...responses.workspaces[0], dataRegion: hint, workspaceSettings: { invoicingEnabled: false } }
        ]);
      return Response.json([]);
    };
    const result = await readClockify("synthetic-credential", {
      request,
      signal: new AbortController().signal,
      region,
      previousRegion
    });
    expect(result.account.region).toBe(requests.at(-1)!.split(".")[0]);
    return requests;
  }
  expect(await hosts()).toEqual(["api.clockify.me", "api.clockify.me", ...Array(3).fill("euc1.clockify.me")]);
  expect(await hosts("api")).toEqual(Array(5).fill("api.clockify.me"));
  expect(await hosts("use2", "apse2")).toEqual(Array(5).fill("use2.clockify.me"));
  expect(await hosts(undefined, "apse2", "")).toEqual(Array(5).fill("apse2.clockify.me"));
  expect(await hosts(undefined, undefined, "https://unknown.example.test")).toEqual(Array(5).fill("api.clockify.me"));
});
