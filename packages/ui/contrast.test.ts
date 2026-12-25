import { expect, test } from "vite-plus/test";
import { contrast, paymentPalette } from "./contrast.ts";

test("payment labels and matching invoice ink meet the theme's contrast buffer", () => {
  let lowest = Infinity;
  for (let n = 0; n < 4096; n++) {
    const seed = "#" + n.toString(16).padStart(3, "0").replace(/./g, "$&$&");
    for (const dark of [true, false]) {
      const { fill, foreground, accent } = paymentPalette(seed, dark);
      lowest = Math.min(lowest, contrast(fill, foreground), contrast(accent, dark ? "#302822" : "#f0ebe3"));
    }
  }
  expect(lowest).toBeGreaterThanOrEqual(4.85);
});
