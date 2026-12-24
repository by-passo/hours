import { expect, test } from "vite-plus/test";
import { chartPeriods, commonSchedule, periodOf, projectSchedule } from "./calendar.ts";
import type { Project } from "../contracts/index.ts";

const monthly = { cycle: "monthly" } as const;
const fortnightly = { cycle: "fortnightly", anchor: "2027-01-04" } as const;

test("billing periods are calendar intervals on both sides of the review boundary", () => {
  expect(periodOf("2024-03-31", monthly, -1)).toEqual({ from: "2024-02-01", through: "2024-02-29" });
  expect(periodOf("2026-12-31", fortnightly)).toEqual({ from: "2026-12-21", through: "2027-01-03" });
  expect(periodOf("2027-01-04", fortnightly)).toEqual({ from: "2027-01-04", through: "2027-01-17" });
  expect(periodOf("2027-01-04", fortnightly, -2).from).toBe("2026-12-07");
});

test("manual and mixed projects have no implicit invoice schedule, including out-of-phase fortnights", () => {
  const project: Project = {
    id: "p",
    name: "Test",
    color: "#ffffff",
    budget: null,
    client: "c",
    rates: [{ id: "a", price: 100, name: "Rate" }]
  };
  const everyOther = { ...project, cycle: "fortnightly", cycleAnchor: fortnightly.anchor } as const;
  expect(projectSchedule(project)).toEqual({ cycle: "weekly" });
  expect(projectSchedule({ ...project, cycle: "off" })).toBeUndefined();
  expect(commonSchedule([project, { ...project, ...monthly }])).toBeUndefined();
  expect(commonSchedule([everyOther, { ...everyOther, cycleAnchor: "2027-01-18" }])).toEqual(fortnightly);
  expect(commonSchedule([everyOther, { ...everyOther, cycleAnchor: "2027-01-11" }])).toBeUndefined();
});

test("monthly charts use the issuer's actual midnights across DST", () => {
  const at = Date.parse("2026-04-01T02:00Z") / 1000;
  const periods = chartPeriods(at, "America/New_York", monthly);
  expect(periods.at(-1)).toMatchObject({
    from: "2026-03-01",
    through: "2026-03-31",
    start: Date.parse("2026-03-01T05:00Z") / 1000,
    end: Date.parse("2026-04-01T04:00Z") / 1000
  });
  expect(chartPeriods(at, "America/New_York", monthly, -5).at(-1)?.end).toBe(periods[0].start);
});
