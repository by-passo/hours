import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer } from "vite-plus";
import { empty } from "../packages/contracts/index.ts";
import { qwikClient } from "../packages/ui/build.ts";

const monday = Date.UTC(2026, 11, 21);
const day = 86_400_000;
const dates = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const longName = "Juniper Design and Illustration Cooperative";
const w = empty();
w.clients = [
  { id: "one", name: "Oak", currency: null, address: "" },
  { id: "two", name: longName, currency: null, address: "" }
];
for (const [i, client] of [null, "one", "two"].entries()) {
  const id = `project-${i}`;
  const start = monday / 1000 + i * 3600;
  w.projects.push({ id, client, name: id, color: "#abcdef", budget: null, rates: [] });
  w.entries.push({
    id,
    project: id,
    memo: id,
    start,
    end: start + (i + 1) * 600,
    rate: null,
    billable: false,
    revision: 1
  });
}

// Serve only the client on a disposable loopback port. Never load the web
// configuration (including its Supabase middleware) or a developer's .env.
const server = await createServer({
  ...qwikClient,
  root: "apps/web",
  configFile: false,
  cacheDir: "node_modules/.vite-reports-test",
  envDir: false,
  envPrefix: [],
  server: { host: "127.0.0.1", port: 0, hmr: false, cors: false }
});
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  // A hidden or overlay scrollbar would mask width changes between pages.
  ignoreDefaultArgs: ["--hide-scrollbars"],
  args: ["--disable-features=OverlayScrollbar"]
});
try {
  await server.listen();
  const page = await browser.newPage({ timezoneId: "UTC" });
  page.setDefaultTimeout(4000);
  await page.clock.setFixedTime(monday + 2 * day);
  await page.route("**/api/config", (route) => route.fulfill({ json: { clients: {} } }));
  await page.route("**/api/member", (route) => route.fulfill({ json: w }));
  const url = `${server.resolvedUrls!.local[0]}reports`;
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
  const previous = button("Previous week");
  const next = button("Next week");
  const today = button("Today");
  const filter = button(/^Filter by client: /);
  const range = page.locator(".work-report-range");
  const checkWeek = async (offset: number) => {
    const start = monday + offset * 7 * day;
    await range.filter({ hasText: dates.formatRange(start, start + 6 * day) }).waitFor();
  };

  for (const mode of ["light", "dark"] as const) {
    w.theme.mode = mode;
    await page.goto(url);
    await checkWeek(0);
    await page.evaluate(() => document.fonts.ready);
    for (const width of [1016, 736, 390, 320]) {
      await page.setViewportSize({ width, height: 850 });
      const boxes = () => Promise.all([previous, next, today, filter].map((control) => control.boundingBox()));
      const initial = await boxes();
      // Locator.click() would follow a moving target and hide this regression.
      // Finish with a burst of clicks without waiting for intervening renders.
      let week = 0;
      for (const delta of [1, 1, 1, -1, -1, -1, -1, -1, 3]) {
        const box = initial[delta < 0 ? 0 : 1];
        assert.ok(box);
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { clickCount: Math.abs(delta) });
        week += delta;
        await checkWeek(week);
        assert.deepEqual(await boxes(), initial, `${mode} ${width}px, week ${week}`);
      }
      await today.click();
      await checkWeek(0);
      assert.deepEqual(await boxes(), initial);

      await page.keyboard.press("Shift+Tab");
      assert.ok(await next.evaluate((el) => el.matches(":focus-visible")));
      await page.keyboard.press("Enter");
      await checkWeek(1);
      await page.keyboard.press("Tab");
      await page.keyboard.press("Space");
      await checkWeek(0);
      await button("Monday, 01:00:00").click();
      await button("Clear day").waitFor();
      await filter.focus();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Shift+Tab");
      assert.ok(
        await filter.evaluate((el) => el.matches(":focus-visible") && getComputedStyle(el).outlineStyle !== "none")
      );
      await page.keyboard.press("Enter");
      const search = page.getByRole("combobox", { name: "Search clients" });
      await search.waitFor();
      await page.keyboard.type("missing");
      await page.getByText("No matching clients.").waitFor();
      await page.keyboard.press("Escape");
      await search.waitFor({ state: "hidden" });
      await page.keyboard.press("Enter");
      await search.waitFor();
      await page.keyboard.type("jUnIp");
      assert.equal(await search.inputValue(), "jUnIp");
      const list = page.getByRole("listbox", { name: "Clients" });
      await list.getByRole("option", { name: longName, exact: true }).waitFor();
      await page.keyboard.press("Enter");
      await button(`Filter by client: ${longName}`).waitFor();
      await button("Monday, 00:30:00").waitFor();
      assert.equal(await button("Clear day").count(), 0);
      assert.deepEqual(await boxes(), initial);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.keyboard.press("Space");
      await search.waitFor();
      await page.keyboard.type("All clients");
      await page.keyboard.press("Enter");
      await button("Filter by client: All clients").waitFor();
      await button("Monday, 01:00:00").waitFor();
    }
  }

  w.clients = [];
  w.projects = w.projects.slice(0, 1);
  w.entries = w.entries.slice(0, 1);
  await page.goto(url);
  await button("Monday, 00:10:00").waitFor();
  assert.equal(await filter.count(), 1, "The shared client picker remains available for adding a client");
  const mainWidth = () => page.locator(".shell > main").evaluate((el) => el.getBoundingClientRect().width);
  const short = await mainWidth();
  await button("Timesheet").click();
  const header = page.locator(".work-head button").nth(3);
  await header.waitFor();
  assert.equal(await mainWidth(), short, "A tall calendar must not shift the workspace");
  const amount = header.locator("b");
  await header.scrollIntoViewIfNeeded();
  const before = await amount.boundingBox();
  await header.hover();
  await header.evaluate(async (el) =>
    Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished))
  );
  assert.deepEqual(await amount.boundingBox(), before, "Hovering a day must not move its total");
  // On a short desktop the calendar, not a second track at the page edge,
  // should scroll. Keep the day headings and toolbar visible.
  for (const width of [1254, 810]) {
    await page.setViewportSize({ width, height: 655 });
    const calendar = page.getByRole("region", { name: "Weekly time calendar" });
    const position = await header.boundingBox();
    assert(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight));
    await calendar.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    assert(await calendar.evaluate((el) => el.scrollTop > 0));
    assert.equal((await header.boundingBox())?.y, position?.y);
  }
  console.log("Reports: stationary navigation, client filter, personal time and calendar layout passed.");
} finally {
  await browser.close();
  await server.close();
}
