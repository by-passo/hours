import { expect, test } from "vite-plus/test";
import { billingAddress, formatBillingAddress, parseLegacyAddress } from "./address.ts";

const address = {
  street: "8160 S State St",
  unit: "",
  district: "",
  city: "Midvale",
  region: "UT",
  postalCode: "84047"
};

test("format structured addresses without losing the existing invoice representation", () => {
  expect(formatBillingAddress(address, "United States")).toBe("8160 S State St\nMidvale, UT 84047\nUnited States");
  expect(formatBillingAddress({ ...address, unit: "Suite 200", district: "Centre" }, "United States")).toBe(
    "8160 S State St\nSuite 200\nCentre\nMidvale, UT 84047\nUnited States"
  );
  expect(
    formatBillingAddress({ street: "", unit: "", district: "", city: "", region: "", postalCode: "" }, "Brazil")
  ).toBe("");
  expect(billingAddress.safeParse({ ...address, privateNote: "no" }).success).toBe(false);
});

test("only split legacy US addresses when formatting reproduces the original exactly", () => {
  const original = "8160 S State St\nMidvale, UT 84047\nUnited States";
  expect(parseLegacyAddress(original, undefined)).toEqual({ address, country: "United States" });
  expect(parseLegacyAddress(original, "Canada")).toBeUndefined();
  expect(parseLegacyAddress("8160 S State St\nMidvale, UT 84047", "United States")).toBeUndefined();
  expect(parseLegacyAddress("123 Main Street, 2nd Floor\nSomewhere", "United States")).toBeUndefined();
  expect(parseLegacyAddress("Rua A\nSão Paulo, SP 01001-000\nBrazil", "Brazil")).toBeUndefined();
});
