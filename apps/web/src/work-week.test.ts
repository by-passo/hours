import { afterAll, expect, test, vi } from "vite-plus/test";
import { empty, type Entry, type Workspace } from "../../../packages/contracts/index.ts";
import { inputSeconds, inputTime } from "./work-entries.tsx";
import { calendarLayout, dayGroups, reportTotals, workWeek } from "./work-week.tsx";

vi.hoisted(() => vi.stubGlobal("qRuntimeQrl", true));
afterAll(() => vi.unstubAllGlobals());

const monday = new Date(2026, 2, 2).getTime() / 1000;
const sunday = new Date(2026, 2, 8).getTime() / 1000;
const next = new Date(2026, 2, 9).getTime() / 1000;
function session(start: number, end: number | null, extra?: Partial<Entry>): Entry {
  return {
    id: String(start),
    start,
    end,
    project: "a",
    rate: "standard",
    billable: true,
    memo: "Research",
    revision: 1,
    ...extra
  };
}
function workspace(entries: Entry[]): Workspace {
  const clients = [
    { id: "one", name: "One", currency: "USD", address: "" },
    { id: "two", name: "Two", currency: "EUR", address: "" },
    { id: "three", name: "Three", currency: "USD", address: "" }
  ] as const;
  const projects = ["a", "b", "c", "d"].map((id, i) => ({
    id,
    client: clients[i % clients.length].id,
    name: id,
    color: "#abcdef",
    budget: null,
    rates: [
      { id: "standard", name: "Standard", price: 1800 },
      { id: "other", name: "Other", price: 1800 }
    ]
  }));
  return { ...empty(), clients: [...clients], projects, entries };
}

test("week and day boundaries split elapsed seconds without changing the editable session", () => {
  const across = session(sunday - 10, next + 20);
  const w = workspace([session(monday - 1, monday), session(monday, monday + 1), across]);
  const week = workWeek(w, sunday, next + 30);
  expect(week.days.map((d) => d.seconds)).toEqual([1, 0, 0, 0, 0, 10, next - sunday]);
  expect(week.seconds).toBe(next - sunday + 11);
  expect(week.days[6].parts[0]).toMatchObject({ start: sunday, end: next, entry: across });
  expect(workWeek(w, next, next + 30).seconds).toBe(20);
  expect(across.start).toBe(sunday - 10);
  expect(across.end).toBe(next + 20);
});

test("personal and unpriced client sessions count as time, not unbilled money", () => {
  const w = workspace([
    session(monday, monday + 600, { billable: false, rate: null }),
    session(monday + 600, monday + 1000, { project: "b", billable: false, rate: null })
  ]);
  w.projects[0].client = null;
  w.projects[0].rates = [];
  w.projects[1].rates = [];
  w.clients = [{ ...w.clients[1], currency: null }];
  const { days, seconds } = workWeek(w, monday, monday + 1000);
  expect(seconds).toBe(1000);
  expect(days[0].parts.find((part) => part.project.id === "a")).toMatchObject({ rate: null, client: null });
  expect(reportTotals(w.clients, days)).toEqual({ billable: new Map(), unbilled: [] });
  expect(workWeek(w, monday, monday + 1000, { client: "two" }).seconds).toBe(400);
});

test("client and project perspectives apply to time and report totals, including personal projects", () => {
  const w = workspace([
    session(monday, monday + 600),
    session(monday + 600, monday + 1000, { project: "d" }),
    session(monday + 1000, monday + 1200, { project: "b", billable: false, rate: null })
  ]);
  w.projects[1].client = null;
  w.projects[1].rates = [];
  expect(workWeek(w, monday, monday + 1200, { client: "one" }).seconds).toBe(1000);
  expect(workWeek(w, monday, monday + 1200, { client: "one", project: "d" }).seconds).toBe(400);
  expect(workWeek(w, monday, monday + 1200, { client: null }).seconds).toBe(200);
  expect(workWeek(w, monday, monday + 1200, { project: "missing" }).seconds).toBe(0);
});

test("the first second of a running timer is visible without adding time to reports or adjacent days", () => {
  const w = workspace([session(monday, null)]);
  const live = workWeek(w, monday, monday);
  expect(live.days[0].parts).toHaveLength(1);
  expect(live.seconds).toBe(0);
  expect(workWeek(w, monday - 1, monday).days[6].parts).toHaveLength(0);
  expect(workWeek(w, monday, monday, { completedOnly: true }).days[0].parts).toHaveLength(0);
});

test("an unchanged local input preserves seconds and the original instant through a repeated hour", () => {
  const early = new Date(2026, 10, 1, 1, 30).getTime() / 1000;
  for (const original of [early, early + 3600, early + 3619]) {
    const input = inputTime(original);
    expect(inputSeconds(original % 60 === 0 ? input.slice(0, 16) : input, original)).toBe(original);
  }
});

test("only like, titled intervals on a day group; separate stops never count the gaps", () => {
  const entries = [
    session(monday, monday + 5),
    session(monday + 15, monday + 20, { memo: " Research " }),
    session(monday + 20, monday + 25, { memo: " " }),
    session(monday + 25, monday + 30, { memo: "" }),
    session(monday + 30, monday + 35, { project: "d" }),
    session(monday + 35, monday + 40, { rate: "other" }),
    session(monday + 40, monday + 45, { billable: false }),
    session(monday + 45, monday + 50, { invoice: "draft" }),
    session(monday + 50, monday + 55, { invoice: "issued" }),
    session(monday + 55, null)
  ];
  const [day] = workWeek(workspace(entries), monday, monday + 60).days;
  expect(day.seconds).toBe(50);
  const groups = dayGroups(day.parts);
  expect(groups).toHaveLength(9);
  expect(groups.find((g) => g.length > 1)?.map((part) => part.entry.id)).toEqual([entries[1].id, entries[0].id]);
});

test("calendar opens at working hours and expands both ends for short, adjacent and overnight sessions", () => {
  const blank = calendarLayout(workWeek(workspace([]), monday, monday).days);
  expect(blank.hours).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16]);
  const w = workspace([session(monday + 1, monday + 3), session(monday + 3, monday + 4), session(next - 5, next + 2)]);
  const { hours, columns } = calendarLayout(workWeek(w, monday, next + 10).days);
  expect(hours).toHaveLength(24);
  expect(columns[0].map((b) => b.lane)).toEqual([0, 1]);
  expect(columns[6][0].top + columns[6][0].height).toBeLessThanOrEqual(hours.length * 59.1);
});

test("reports exclude running work and round aggregated seconds by client and price, not by session or currency", () => {
  const w = workspace([
    session(monday, monday + 1),
    session(monday + 1, monday + 2, { project: "d", rate: "other" }),
    session(monday + 2, monday + 3, { project: "c" }),
    session(monday + 3, monday + 5, { invoice: "draft" }),
    session(monday + 5, monday + 7, { invoice: "issued" }),
    session(monday + 7, monday + 15, { project: "b" }),
    session(monday + 15, monday + 20, { billable: false }),
    session(monday + 20, null)
  ]);
  const week = workWeek(w, monday, monday + 25, { completedOnly: true });
  expect(week.seconds).toBe(20);
  const report = reportTotals(w.clients, week.days);
  expect(report.billable).toEqual(
    new Map([
      ["USD", 4],
      ["EUR", 4]
    ])
  );
  expect(report.unbilled.map(({ seconds, amount }) => [seconds, amount])).toEqual([
    [2, 1],
    [8, 4],
    [1, 1]
  ]);
  const filtered = workWeek(w, monday, monday + 25, { completedOnly: true, client: "two" });
  expect(filtered.seconds).toBe(8);
  expect(reportTotals([w.clients[1]], filtered.days).billable).toEqual(new Map([["EUR", 4]]));
});
