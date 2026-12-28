import { expect, test } from "vite-plus/test";
import { dominantColor, paymentSite } from "./payment-brand.ts";

test("brand lookup keeps the registrable domain and never uses the checkout address", () => {
  expect(paymentSite("https://secure.pay.example.com.br:3000/invoice/42?client=abc#secret")).toEqual({
    domain: "example.com.br",
    provider: "Example"
  });
  expect(paymentSite("https://pay.higlobe.com/details")?.provider).toBe("HiGlobe");
  for (const value of [
    "plain text",
    "http://example.org",
    "https://user@example.org",
    "https://localhost",
    "https://127.0.0.1",
    "https://example.org/portal#private",
    "https://example.org/a\nhttps://example.org/b"
  ]) {
    expect(paymentSite(value)).toBeUndefined();
  }
});

test("the provider swatch combines similar shades and skips white or transparent backgrounds", () => {
  const blank = [255, 255, 255, 255, 10, 10, 10, 0];
  expect(dominantColor(new Uint8ClampedArray(blank))).toBeUndefined();
  const art = [244, 82, 168, 255, 248, 86, 170, 255, 45, 90, 170, 255];
  expect(dominantColor(new Uint8ClampedArray([...blank, ...blank, ...art]))).toBe("#f654a9");
});
