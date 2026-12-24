import { expect, test } from "vite-plus/test";
import { buildPaymentCopy, paymentDefaults } from "./payment-copy.ts";

const client = { currency: "USD", language: "English", methods: ["Higlobe", "Pix"] } as const;
const base = {
  payment: "https://pay.example.test/one",
  accepted: "Card, ACH or wire",
  pix: "https://pay.example.test/two"
};

test("the same client can have different invoice messages and no reused links or quote", () => {
  expect(paymentDefaults(client)).toMatchObject({ language: "en", payment: true, pix: true });
  const first = buildPaymentCopy("en", "USD", {
    ...base,
    invoices: "https://reports.example.test/open",
    rate: "5.10",
    date: "2026-08-10",
    source: "Example"
  });
  expect(first.indexOf("outstanding invoices")).toBeLessThan(first.indexOf(base.payment));
  expect(first).toContain("Card, ACH or wire");
  expect(first).toContain("Example");
  expect(first).toContain("5.10");
  expect(first).toContain("Aug 10, 2026");
  const second = buildPaymentCopy("en", "USD", { ...base, time: "https://reports.example.test/time" });
  expect(second).toMatch(/time tracked[\s\S]+reports\.example\.test\/time$/);
  expect(second).not.toMatch(/outstanding invoices|5\.10|Aug 10/);
});

test("Portuguese Pix link and direct transfer details are independent and editable", () => {
  expect(paymentDefaults({ currency: "BRL", language: "Português", methods: ["Pix"] })).toMatchObject({
    language: "pt",
    payment: false,
    pix: true
  });
  const transfer = { key: "example-key", keyType: "Random", recipient: "Studio", institution: "Test bank" };
  const text = buildPaymentCopy("pt", "BRL", { pix: base.pix, ...transfer });
  expect(text).toContain("via Pix");
  expect(text).toContain("Caso prefira");
  expect(text).toContain("Chave Pix (Random): example-key\nFavorecido: Studio\nInstituição: Test bank");
  expect(buildPaymentCopy("pt", "BRL", transfer)).not.toMatch(/Caso prefira|https:/);
  expect(buildPaymentCopy("pt", "BRL", { pix: base.pix })).not.toContain("Chave Pix");
});

test("invalid links, private portal credentials, incomplete transfer details and ambiguous quotes are rejected", () => {
  for (const payment of [
    "javascript:alert(1)",
    "http://example.test",
    "https://user@example.test",
    "https://example.test/portal#private"
  ]) {
    expect(() => buildPaymentCopy("en", "USD", { payment })).toThrow();
  }
  for (const input of [{ key: "key" }, { ...base, rate: "5" }, { ...base, date: "2026-08-10", rate: "0" }])
    expect(() => buildPaymentCopy("en", "USD", input)).toThrow();
});
