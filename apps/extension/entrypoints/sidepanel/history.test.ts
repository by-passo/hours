import { expect, test } from "vite-plus/test";
import type { Entry } from "../../../../packages/contracts/index.ts";
import { historyRange, popupDays, stripDays } from "./history.ts";

const local = (month: number, day: number) => new Date(2026, month - 1, day).getTime() / 1000;
const monday = local(3, 2);
const tuesday = local(3, 3);

function session(start: number, end: number | null, extra?: Partial<Entry>): Entry {
  return {
    id: String(start),
    revision: 1,
    start,
    end,
    project: "one",
    rate: "standard",
    billable: true,
    memo: "Review",
    ...extra
  };
}

test("the initial seven days end with today, never future days", () => {
  const at = tuesday + 8;
  const range = historyRange(at);
  const overnight = session(monday - 15, tuesday + 7);
  const days = popupDays([overnight], at, range.from);
  expect(days).toHaveLength(7);
  expect(days.at(-1)).toMatchObject({ start: tuesday, today: true, seconds: 7 });
  expect(days.at(-2)).toMatchObject({ start: monday, today: false, seconds: tuesday - monday });
  expect(days.at(-2)!.groups[0].parts).toEqual([{ entry: overnight, start: monday, end: tuesday }]);
  expect(overnight.start).toBe(monday - 15);
  expect(range.until).toBe(local(3, 4));
  expect(historyRange(at, range.from).until).toBe(range.from);
});

test.each([
  [3, 8],
  [11, 1]
])("rolling days around the DST weekend on %i/%i use local midnights", (month, date) => {
  const sunday = local(month, date);
  const next = local(month, date + 1);
  const active = session(sunday - 40, null);
  const at = next - 1;
  const days = popupDays([active], at, historyRange(at).from);
  expect(days.at(-1)!.end).toBe(next);
  expect(days.at(-2)!.seconds).toBe(40);
  expect(days.at(-1)!.seconds).toBe(next - sunday - 1);
  const following = popupDays([active], next, historyRange(next).from);
  expect(following.at(-1)!.groups[0].seconds).toBe(0);
  expect(popupDays([active], next + 11, historyRange(next).from).at(-1)!.seconds).toBe(11);
  expect(popupDays([session(sunday, next)], next, historyRange(next).from).at(-1)!.groups).toEqual([]);
});

test("matching titled sessions group newest first without filling gaps", () => {
  const entries = [
    session(monday, monday + 9),
    session(monday + 20, monday + 22, { memo: " Review " }),
    session(monday + 22, monday + 23, { project: "two" }),
    session(monday + 23, monday + 24, { rate: "alternate" }),
    session(monday + 24, monday + 25, { billable: false }),
    session(monday + 25, monday + 26, { memo: "  " }),
    session(monday + 26, monday + 27, { memo: "" }),
    session(monday + 27, null)
  ];
  const day = popupDays(entries, monday + 30, historyRange(monday + 30).from).at(-1)!;
  expect(day.seconds).toBe(19);
  expect(day.groups).toHaveLength(7);
  expect(day.groups[0].parts[0].entry).toBe(entries[7]);
  expect(day.groups[6].seconds).toBe(11);
  expect(day.groups[6].parts.map((part) => part.entry)).toEqual([entries[1], entries[0]]);
});

test("older windows stay contiguous and the strip keeps today pinned on the right", () => {
  const at = tuesday + 8;
  const first = historyRange(at);
  const older = historyRange(at, first.from);
  const days = popupDays([], at, older.from);
  expect(days).toHaveLength(14);
  expect(stripDays(days, days.at(-1)!.start).map((d) => d.start)).toEqual(days.slice(-7).map((d) => d.start));
  const selected = days[1];
  const strip = stripDays(days, selected.start);
  expect(strip).toHaveLength(7);
  expect(strip).toContain(selected);
  expect(strip.at(-1)?.start).toBe(tuesday);
  expect(strip.slice(0, -1).every((day) => day.start < tuesday)).toBe(true);
});
