import { expect, test } from "vite-plus/test";
import { currency } from "../contracts/index.ts";
import { formatAmount, money, parseAmount } from "./money.ts";

test("an amount keeps the same minor units while the currency changes presentation", () => {
  for (const code of currency.options) {
    for (const amount of [1, 9, 100, 1225, 123456, 1000000000]) {
      expect(parseAmount(formatAmount(amount, code), code)).toBe(amount);
    }
  }
  expect(formatAmount(123456, "BRL")).toBe("1.234,56");
  expect(formatAmount(123456, "USD")).toBe("1,234.56");
  expect(formatAmount(123456, "GBP")).toBe("1,234.56");
  expect(formatAmount(123456, "EUR")).toBe("1.234,56");
  expect(money(123456, "BRL")).toMatch(/R\$\s1\.234,56/);
  expect(money(8000, "BRL", true)).toMatch(/R\$\s80$/);
});

test("accept either decimal key without guessing bad grouping or rounding away a cent", () => {
  for (const code of ["BRL", "USD"]) {
    for (const value of ["12.5", "12,5", " 12.50 "]) expect(parseAmount(value, code)).toBe(1250);
    expect(parseAmount(",09", code)).toBe(9);
    for (const value of ["", "0", "-1", "1e3", "1,2,3", "2.3456", "12..", "12,34.56", "12.34,56", "10000000.01"])
      expect(parseAmount(value, code)).toBeNull();
  }
  expect(parseAmount("1.234", "USD")).toBeNull();
  expect(parseAmount("1,234", "BRL")).toBeNull();
});
