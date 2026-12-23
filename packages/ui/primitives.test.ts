import { afterAll, expect, test, vi } from "vite-plus/test";
import { BudgetMeter, ProjectChip, SegmentedTabs } from "./primitives.tsx";
import { Check } from "./icon.tsx";
import regularCheck from "@phosphor-icons/core/regular/check.svg?inline";

// Use the same local QRLs as the client entrypoints without loading a browser dispatcher.
vi.hoisted(() => vi.stubGlobal("qRuntimeQrl", true));
afterAll(() => vi.unstubAllGlobals());

test("the shared checkmark uses the regular artwork", () => {
  expect(Check).toBe(regularCheck);
});

test("the budget meter caps its fill but reports the entire overrun", () => {
  const meter = BudgetMeter({ spent: 12 * 3600, budget: 10 * 3600 });
  expect(meter).toMatchObject({
    props: {
      role: "meter",
      "aria-valuemax": 36000,
      "aria-valuenow": 36000,
      "aria-valuetext": "12:00:00 of 10:00:00, 2 h over"
    },
    children: [{ children: { props: { style: { width: "100%" } } } }, "2 h over"]
  });
});

test("a missing budget is not an empty meter, and a single second still counts", () => {
  expect(BudgetMeter({ spent: 0, budget: null })).toMatchObject({ children: "No budget" });
  for (const [spent, balance] of [
    [3599, "00:00:01 remaining"],
    [3600, "0 h remaining"],
    [3601, "00:00:01 over"]
  ] as const) {
    expect(BudgetMeter({ spent, budget: 3600 })).toMatchObject({ children: expect.arrayContaining([balance]) });
  }
});

test("project chips preserve bright and dark fills and use the shared contrast pair", () => {
  for (const [color, foreground] of [
    ["#00ff00", "black"],
    ["#ffff00", "black"],
    ["#202020", "white"]
  ]) {
    const chip = ProjectChip({ project: { name: "Project", color } });
    expect(chip).toMatchObject({
      props: { style: { backgroundColor: color, color: foreground } },
      children: "Project"
    });
  }
});

test("the selected filter is the group's one tab stop, including after a filter disappears", () => {
  const items = [
    { value: "all", label: "All invoices" },
    { value: "open", label: "Open" }
  ];
  const props = { items, label: "Invoice filter", value: "open", onChange$: vi.fn() };
  expect(SegmentedTabs(props)).toMatchObject({
    props: { role: "group", "aria-label": "Invoice filter" },
    children: [
      { props: { "aria-pressed": false, tabIndex: -1, type: "button" } },
      { props: { "aria-pressed": true, tabIndex: 0, type: "button" } }
    ]
  });
  expect(SegmentedTabs({ ...props, items: [items[0]] })).toMatchObject({
    children: [{ props: { "aria-pressed": true, tabIndex: 0 } }]
  });
});
