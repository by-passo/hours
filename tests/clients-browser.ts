import assert from "node:assert/strict";
import { chromium, type Locator } from "playwright";
import { createServer } from "vite-plus";
import { empty } from "../packages/contracts/index.ts";
import { qwikClient } from "../packages/ui/build.ts";

const monday = Date.UTC(2026, 11, 21) / 1000;
const week = 7 * 86400;
const w = empty();
w.profile = { name: "Sample studio", currency: "USD" };
w.issuer = { name: "Sample studio", zone: "UTC", prefix: "STUDIO" };
w.clients = [
  { id: "one", name: "Juniper Studio", currency: "USD", address: "", country: "United States" },
  {
    id: "two",
    name: "Northwood Press",
    currency: "BRL",
    address: "Sample street, 24",
    language: "Português",
    terms: 7,
    methods: ["Pix"]
  },
  { id: "three", name: "Community Arts Cooperative", currency: null, address: "" }
];
const rates = [{ id: "r", name: "Design", price: 5000 }];
w.projects = [
  { id: "a", client: "one", name: "Website", color: "#ffc78e", rates, budget: null },
  { id: "b", client: "one", name: "Branding", color: "#add3eb", rates, budget: null },
  { id: "c", client: "two", name: "Illustration", color: "#bfe0cb", rates, budget: null }
];
for (const [i, hours] of [3, 5, 8, 4, 7, 6].entries()) {
  const start = monday + (i - 5) * week;
  const entry = { start, end: start + hours * 3600, memo: "", billable: true, rate: "r", revision: 1 };
  w.entries.push(
    { ...entry, id: `first-${i}`, project: i % 2 ? "a" : "b" },
    { ...entry, id: `second-${i}`, project: "c", start: start + 86400, end: start + 86400 + (10 - hours) * 3600 }
  );
  w.invoices.push({
    id: `bill-${i}`,
    number: `STUDIO-${i}`,
    client: "one",
    currency: "USD",
    issued: new Date(start * 1000).toISOString().slice(0, 10),
    due: "2027-01-02",
    revision: 1,
    description: "Design",
    instructions: "",
    lines: [],
    receipts: [],
    total: hours * 5000,
    balance: i === 5 ? 12500 : 0
  });
}

function tabStyle(group: Locator) {
  return group.evaluate((el) => {
    const style = getComputedStyle(el);
    const active = getComputedStyle(el.querySelector('button[aria-pressed="true"]')!);
    return {
      frame: [style.padding, style.gap, style.border, style.borderRadius, style.backgroundColor],
      button: [
        active.padding,
        active.minHeight,
        active.fontSize,
        active.borderRadius,
        active.backgroundColor,
        active.boxShadow
      ]
    };
  });
}

// Exercise independent rows without connecting to a developer's workspace.
const server = await createServer({
  ...qwikClient,
  root: "apps/web",
  configFile: false,
  cacheDir: "node_modules/.vite-clients-test",
  envDir: false,
  envPrefix: [],
  server: { host: "127.0.0.1", port: 0, hmr: false, cors: false }
});
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  await server.listen();
  const page = await browser.newPage({ timezoneId: "UTC", locale: "en-US" });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.setFixedTime(new Date("2026-12-25T12:00:00Z"));
  await page.route("**/api/config", (route) => route.fulfill({ json: { clients: {} } }));
  await page.route("**/api/member", (route) => route.fulfill({ json: w }));
  const row = page.getByRole("region", { name: "Juniper Studio" });
  const other = page.getByRole("region", { name: "Northwood Press" });
  const free = page.getByRole("region", { name: "Community Arts Cooperative" });
  const button = (name: string) => row.getByRole("button", { name, exact: true });
  const otherTime = other.getByRole("button", { name: "Time tracked", exact: true });
  const otherBilled = other.getByRole("button", { name: "Billed", exact: true });
  const chart = row.locator(".client-chart");
  const save = async (name: string) => {
    if (process.env.DELTA_SCRATCH_DIR) await page.screenshot({ path: `${process.env.DELTA_SCRATCH_DIR}/${name}.png` });
  };

  for (const mode of ["dark", "light"] as const) {
    w.theme.mode = mode;
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${server.resolvedUrls!.local[0]}clients`);
    await chart.locator("strong").filter({ hasText: "30h" }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await button("Time tracked").getAttribute("aria-pressed"), "true");
    const tabs = row.getByRole("group", { name: "Chart for Juniper Studio" });
    const desktop = await tabStyle(tabs);
    assert.equal(await chart.locator(".project-bar").count(), 5);
    assert.equal(await chart.locator(".project-point").count(), 5);
    assert.equal(await chart.locator("polyline").evaluate((el: SVGPolylineElement) => el.points.length), 5);
    const first = (await row.boundingBox())!;
    const second = (await other.boundingBox())!;
    assert.equal(first.y + first.height, second.y);
    assert.equal(first.width, second.width);
    assert((await chart.boundingBox())!.x > first.x + first.width / 3);
    await save(`clients-${mode}`);

    const perWeek = button("Per week");
    const running = button("Running total");
    assert.equal(await perWeek.getAttribute("aria-pressed"), "true");
    assert.equal(await running.getAttribute("aria-pressed"), "true");
    await running.press("Space");
    await chart.locator("polyline").waitFor({ state: "detached" });
    assert.equal(await chart.locator(".project-point").count(), 0);
    assert.equal(await chart.locator(".project-bar").count(), 5);
    assert.equal(await running.getAttribute("aria-pressed"), "false");
    assert(await perWeek.isDisabled());
    assert.equal(await other.locator("polyline").count(), 1);
    await button("Nov 30 · 08:00:00 · Time tracked").waitFor();
    await save(`clients-bars-${mode}`);

    await button("Time tracked").focus();
    await page.keyboard.press("ArrowRight");
    await chart.getByText("$1,500.00", { exact: true }).waitFor();
    assert(await button("Billed").evaluate((el) => el.matches(":focus-visible")));
    assert.equal(await otherTime.getAttribute("aria-pressed"), "true");
    assert.equal(await running.getAttribute("aria-pressed"), "false");
    await running.click();
    const period = button("Nov 30 · $400.00 · Billed · $650.00 running total");
    await period.click();
    await chart.getByRole("status").filter({ hasText: "$400.00 · Billed · $650.00 running total" }).waitFor();
    await perWeek.click();
    await chart.locator(".project-bar").first().waitFor({ state: "detached" });
    assert.equal(await chart.locator(".project-point").count(), 5);
    assert.equal(await perWeek.getAttribute("aria-pressed"), "false");
    assert(await running.isDisabled());
    assert.equal(await button("Nov 30 · $650.00 running total").getAttribute("aria-pressed"), "true");
    await save(`clients-total-${mode}`);
    await button("Earlier weeks").click();
    await chart.getByText("$150.00", { exact: true }).waitFor();
    assert.equal(await chart.locator(".project-bar").count(), 0);
    assert(await button("Earlier weeks").isDisabled());
    await button("Later weeks").click();
    await perWeek.press("Enter");
    await period.waitFor();
    assert.equal(await period.getAttribute("aria-pressed"), "false");
    assert(await button("Later weeks").isDisabled());
    await page.mouse.move(0, 0);
    await save(`clients-billed-${mode}`);

    const before = await otherBilled.boundingBox();
    await otherBilled.click();
    await other.getByText("No invoices issued in this period").waitFor();
    assert.deepEqual(await otherBilled.boundingBox(), before, "Switching to an empty chart moved the tabs");
    await otherTime.click();
    await other.locator(".client-chart strong").waitFor();

    for (const width of [1016, 736, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const summary = (await row.locator(".client-summary").boundingBox())!;
      const plot = (await chart.boundingBox())!;
      if (width >= 1016) assert(plot.x >= summary.x + summary.width);
      else assert(plot.y >= summary.y + summary.height);
      await save(`clients-${width}-${mode}`);
    }
    await button("Time tracked").click();
    await chart.locator("strong").filter({ hasText: "30h" }).waitFor();
    await free.getByText("No time tracked in this period").waitFor();
    await free.getByRole("button", { name: "Billed", exact: true }).click();
    await free.getByText("Billing is off for this client").waitFor();
    await otherBilled.click();
    await other.getByText("No invoices issued in this period").waitFor();
    const mobile = await tabStyle(tabs);
    await page.setViewportSize({ width: 1280, height: 800 });
    await free.scrollIntoViewIfNeeded();
    await save(`clients-empty-${mode}`);

    for (const [path, name] of [
      ["invoices", "Chart currency"],
      ["timesheet", "Timesheet view"]
    ]) {
      await page.goto(server.resolvedUrls!.local[0] + path);
      const group = page.getByRole("group", { name, exact: true });
      assert.deepEqual(await tabStyle(group), desktop, name);
      await page.setViewportSize({ width: 320, height: 900 });
      assert.deepEqual(await tabStyle(group), mobile, name);
      await page.setViewportSize({ width: 1280, height: 800 });
    }
  }
  assert.deepEqual(errors, []);
  console.log("Client rows, activity charts, keyboard navigation and responsive layouts passed.");
} finally {
  await browser.close();
  await server.close();
}
