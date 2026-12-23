import { afterAll, expect, test, vi } from "vite-plus/test";
import { empty, type Invoice } from "../../../packages/contracts/index.ts";
import { weekOf } from "../../../packages/billing/calendar.ts";
import { sheet } from "./invoice-editor.tsx";

vi.hoisted(() => vi.stubGlobal("qRuntimeQrl", true));
afterAll(() => vi.unstubAllGlobals());

test("a service week follows the issuer's calendar Monday to Sunday, including across New Year", () => {
  const week = { from: "2024-12-30", through: "2025-01-05" };
  expect(weekOf("2024-12-30")).toEqual(week);
  expect(weekOf("2025-01-05")).toEqual(week);
  expect(weekOf("2025-01-06").from).toBe("2025-01-06");
});

test("a settled invoice still prints its issued identities and public lines, without reservation or receipt data", () => {
  const w = empty();
  w.issuer.name = "New issuer";
  w.clients.push({ name: "New name", address: "New address", id: "client", currency: "USD" });
  const invoice: Invoice = {
    client: "client",
    id: "invoice",
    revision: 3,
    number: "TEST-2030-01-001",
    issuer: "Issued by",
    recipient: "Issued to",
    address: "Original address",
    issued: "2030-01-31",
    due: "2030-02-10",
    description: "Public services",
    instructions: "Instructions",
    total: 1000,
    balance: 0,
    currency: "USD",
    lines: [{ entryIds: ["reserved"], seconds: 3600, price: 1000, amount: 1000 }],
    receipts: []
  };
  const model = sheet(w, invoice);
  expect(model).toMatchObject({
    draft: false,
    issuer: "Issued by",
    recipient: "Issued to",
    address: "Original address",
    total: 1000
  });
  expect(model.lines).toEqual([{ description: "Public services", seconds: 3600, price: 1000, amount: 1000 }]);
  expect(model).not.toHaveProperty("receipts");
  expect(model).not.toHaveProperty("balance");
});
