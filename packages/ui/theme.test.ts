import { expect, test } from "vite-plus/test";
import { resolvedTheme } from "./theme.ts";

test("system follows the device while explicit choices override it", () => {
  expect(resolvedTheme("system", "dark")).toBe("dark");
  expect(resolvedTheme("system", "light")).toBe("light");
  expect(resolvedTheme("light", "dark")).toBe("light");
  expect(resolvedTheme("dark", "light")).toBe("dark");
});
