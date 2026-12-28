import { expect, test } from "vite-plus/test";
import type { InvoiceDisplay } from "../contracts/invoice.ts";
import { documentLines } from "./presentation.ts";
import { draftAction } from "./index.ts";
import type { Invoice } from "../contracts/index.ts";

const lines = [
  { description: "Services", price: 1800, seconds: 3, entryIds: ["a", "b", "c"], amount: 2 },
  { description: "Services", price: 3600, seconds: 5, entryIds: ["d"], amount: 5 }
];
const display: InvoiceDisplay = {
  mode: "single",
  primary: "date",
  fields: [],
  rows: ["a", "b", "c", "d"].map((id, index) => ({
    id,
    seconds: index === 3 ? 5 : 1,
    label: index === 1 ? "Monday" : "Tuesday"
  }))
};

test("all display modes preserve historical rates and the same rounded cents", () => {
  const render = (mode: InvoiceDisplay["mode"]) =>
    documentLines({ description: "Services", lines, display: { ...display, mode } });
  expect(render("single")).toEqual([
    { description: "Services", price: 1800, prices: [1800, 3600], seconds: 8, amount: 7 }
  ]);
  expect(render("detailed").map((row) => row.amount)).toEqual([1, 0, 1, 5]);
  expect(render("grouped")).toMatchObject([
    { description: "Tuesday", prices: [1800, 3600], seconds: 7, amount: 7 },
    { description: "Monday", seconds: 1, amount: 0 }
  ]);
  const legacy = documentLines({ description: "Consulting", lines: [{ price: 3600, seconds: 5, amount: 5 }] });
  expect(legacy).toEqual([{ description: "Consulting", price: 3600, seconds: 5, amount: 5 }]);
});

test("a report link alone is not a payment option and future issues must wait for their day", () => {
  const draft: Invoice = {
    id: "draft",
    revision: 1,
    client: "client",
    description: "Services",
    issueDate: "2026-12-25",
    due: "2026-12-25",
    balance: 7,
    total: 7,
    currency: "USD",
    receipts: [],
    lines,
    instructions: "",
    paymentLinks: [
      { kind: "time", provider: "Hours", url: "https://example.test", template: "Report {link}", color: "#444444" }
    ]
  };
  expect(draftAction(draft, "Office", "2026-12-24")).toBe("Set payment");
  draft.paymentLinks!.push({ ...draft.paymentLinks![0], kind: "payment", hidden: true });
  expect(draftAction(draft, "Office", "2026-12-24")).toBe("Set payment");
  draft.instructions = "Transfer";
  expect(draftAction(draft, "Office", "2026-12-24")).toBe("Review issue date");
  expect(draftAction(draft, "Office", "2026-12-25")).toBeUndefined();
  draft.due = "2026-12-24";
  expect(draftAction(draft, "Office", "2026-12-25")).toBe("Update due date");
});
