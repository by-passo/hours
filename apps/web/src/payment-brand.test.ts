import { expect, test } from "vite-plus/test";
import { dominantColor } from "./payment-brand.ts";

test("the provider swatch combines similar shades and skips white or transparent backgrounds", () => {
  const blank = [255, 255, 255, 255, 10, 10, 10, 0];
  expect(dominantColor(new Uint8ClampedArray(blank))).toBeUndefined();
  const art = [244, 82, 168, 255, 248, 86, 170, 255, 45, 90, 170, 255];
  expect(dominantColor(new Uint8ClampedArray([...blank, ...blank, ...art]))).toBe("#f654a9");
});
