import { expect, test } from "vite-plus/test";
import { countryChoice, matchingCountries, suggestedCountry } from "./countries.ts";

test("country suggestions prefer the request, then a device zone, then an explicit locale region", () => {
  expect(suggestedCountry("PT", "America/Sao_Paulo", "en-US")).toBe("Portugal");
  expect(suggestedCountry(undefined, "America/Sao_Paulo", "en-US")).toBe("Brazil");
  expect(suggestedCountry("XX", "America/Los_Angeles", "pt-BR")).toBe("United States");
  expect(suggestedCountry("T1", "UTC", "en-GB")).toBe("United Kingdom");
  expect(suggestedCountry(undefined, "UTC", "pt")).toBe("");
  expect(suggestedCountry("unknown", "Etc/UTC", "unknown_locale")).toBe("");
});

test("countries can be searched by name, code and common local aliases", () => {
  expect(matchingCountries("uni").map((c) => c.label)).toEqual(
    expect.arrayContaining(["United States", "United Kingdom", "United Arab Emirates"])
  );
  expect(matchingCountries("brasil")[0]).toMatchObject({ id: "BR", label: "Brazil" });
  expect(matchingCountries("US")[0]).toMatchObject({ id: "US", label: "United States" });
  expect(countryChoice("Brasil")).toMatchObject({ id: "BR", label: "Brazil" });
  expect(countryChoice("Unrecognized existing country")).toMatchObject({ label: "Unrecognized existing country" });
  expect(matchingCountries("this country does not exist")).toEqual([]);
});
