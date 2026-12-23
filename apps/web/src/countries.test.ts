import { expect, test } from "vite-plus/test";
import { countryChoice, matchingCountries } from "./countries.ts";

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
