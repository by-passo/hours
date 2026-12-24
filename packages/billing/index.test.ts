import { expect, test } from "vite-plus/test";
import type { Entry } from "../contracts/index.ts";
import { inPeriod } from "./index.ts";

test("a stopped session belongs to the billing period in which it started", () => {
  const session: Entry = {
    id: "session",
    revision: 1,
    project: "project",
    rate: "rate",
    memo: "Work",
    billable: true,
    start: Date.parse("2024-01-07T23:50:00Z") / 1000,
    end: Date.parse("2024-01-08T00:20:00Z") / 1000
  };
  expect(inPeriod(session, "UTC", "2024-01-01", "2024-01-07")).toBe(true);
  expect(inPeriod(session, "UTC", "2024-01-08", "2024-01-14")).toBe(false);
  expect(inPeriod({ ...session, end: null }, "UTC", "2024-01-01", "2024-01-07")).toBe(false);

  const localMidnight = {
    ...session,
    start: Date.parse("2024-01-08T02:50:00Z") / 1000,
    end: Date.parse("2024-01-08T03:20:00Z") / 1000
  };
  expect(inPeriod(localMidnight, "America/Sao_Paulo", "2024-01-01", "2024-01-07")).toBe(true);
  expect(inPeriod(localMidnight, "America/Sao_Paulo", "2024-01-08", "2024-01-14")).toBe(false);
  expect(inPeriod(localMidnight, "UTC", "2024-01-08", "2024-01-14")).toBe(true);
});
