import { expect, test, vi } from "vite-plus/test";
import { empty } from "../../../packages/contracts/index.ts";
import {
  allPerspective,
  clientChoices,
  chooseClient,
  chooseProject,
  forgetPerspective,
  normalizePerspective,
  personalClient,
  projectChoices,
  readPerspective,
  savePerspective
} from "./perspective.ts";

const workspace = () => ({
  ...empty(),
  clients: [
    { id: "c1", name: "Acme", currency: "USD" as const, address: "" },
    { id: "c2", name: "Other", currency: "EUR" as const, address: "" }
  ],
  projects: [
    { id: "p1", name: "Website", client: "c1", color: "#000000", budget: null, rates: [] },
    { id: "p2", name: "Identity", client: "c2", color: "#000000", budget: null, rates: [] },
    { id: "p3", name: "Study", client: null, color: "#000000", budget: null, rates: [] }
  ]
});

test("selecting a client and optional project keeps a consistent shared perspective", () => {
  const w = workspace();
  expect(chooseProject(w, allPerspective, "p1")).toEqual({ client: "c1", project: "p1" });
  expect(chooseClient({ client: "c1", project: "p1" }, "c1")).toEqual({ client: "c1", project: "p1" });
  expect(chooseClient({ client: "c1", project: "p1" }, "c2")).toEqual({ client: "c2", project: "" });
  expect(chooseProject(w, allPerspective, "p3")).toEqual({ client: personalClient, project: "p3" });
  expect(chooseProject(w, { client: "c1", project: "p1" }, "")).toEqual({ client: "c1", project: "" });
  expect(projectChoices(w, "c1").map((p) => p.id)).toEqual(["p1"]);
  expect(projectChoices(w, personalClient).map((p) => p.id)).toEqual(["p3"]);
  expect(projectChoices(w, "").map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
});

test("stale or mismatched stored selections are repaired without selecting another client", () => {
  const w = workspace();
  expect(normalizePerspective(w, { client: "c1", project: "gone" })).toEqual({ client: "c1", project: "" });
  expect(normalizePerspective(w, { client: "gone", project: "p1" })).toEqual(allPerspective);
  expect(normalizePerspective(w, { client: "c1", project: "p2" })).toEqual({ client: "c1", project: "" });
  expect(normalizePerspective(w, { client: "", project: "p1" })).toEqual({ client: "c1", project: "p1" });
});

test("historical-only clients remain available without pretending they are workspace clients", () => {
  const w = {
    ...workspace(),
    clockify: {
      source: "Example",
      batches: [],
      time: [],
      projects: [],
      invoices: [
        {
          kind: "invoices" as const,
          line: 1,
          client: "Archived",
          currency: "USD" as const,
          number: "OLD",
          issued: "2025-01-01",
          total: 100,
          balance: 0,
          status: "PAID"
        }
      ]
    }
  };
  const historical = clientChoices(w).find((client) => client.label.includes("Archived"))!;
  expect(historical).toBeDefined();
  expect(normalizePerspective(w, { client: historical.id, project: "" }).client).toBe(historical.id);
  expect(projectChoices(w, historical.id)).toEqual([]);
});

test("saved perspectives are scoped to the account and tolerate unavailable or invalid storage", () => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key)
  });
  try {
    const w = workspace();
    savePerspective("alice", { client: "c1", project: "p1" });
    expect(readPerspective("alice", w)).toEqual({ client: "c1", project: "p1" });
    expect(readPerspective("bob", w)).toEqual(allPerspective);
    values.set("hours:perspective:alice", "{bad json");
    expect(readPerspective("alice", w)).toEqual(allPerspective);
    savePerspective("alice", { client: "c1", project: "p1" });
    forgetPerspective("alice");
    expect(readPerspective("alice", w)).toEqual(allPerspective);
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("disabled");
      },
      setItem: () => {
        throw new Error("disabled");
      },
      removeItem: () => {
        throw new Error("disabled");
      }
    });
    expect(readPerspective("alice", w)).toEqual(allPerspective);
    expect(() => savePerspective("alice", allPerspective)).not.toThrow();
    expect(() => forgetPerspective("alice")).not.toThrow();
  } finally {
    vi.unstubAllGlobals();
  }
});
