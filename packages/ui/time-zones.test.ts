import { expect, test } from "vite-plus/test";
import { describeZone, matchingZones, zoneOptions } from "./time-zones.ts";

test("pin the device once and support place names, accents, IANA IDs and offsets", () => {
  const sao = "America/Sao_Paulo";
  const options = zoneOptions("Europe/Paris", sao, new Date("2026-01-10T12:00:00Z"));
  expect(options[0]).toMatchObject({ id: sao, label: "São Paulo, Brazil", offset: "UTC-03:00" });
  expect(new Set(options.map((o) => o.id)).size).toBe(options.length);
  for (const query of ["São Paulo", "sao paulo", "America/Sao_Paulo", "Rio de Janeiro"]) {
    expect(matchingZones(options, query)[0].id).toBe(sao);
  }
  expect(matchingZones(options, "UTC")[0].id).toBe("UTC");
  expect(matchingZones(options, "France")[0].id).toBe("Europe/Paris");
  expect(matchingZones(options, "UTC+05:45")).toHaveLength(1);
  expect(matchingZones(options, "no such country")).toEqual([]);
});

test("offsets reflect daylight saving; the stored ID stays the same", () => {
  const id = "America/New_York";
  expect(describeZone(id, new Date("2026-01-10")).offset).toBe("UTC-05:00");
  expect(describeZone(id, new Date("2026-07-10")).offset).toBe("UTC-04:00");
});
