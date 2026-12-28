import assert from "node:assert/strict";
import { chromium, type Locator } from "playwright";
import { createServer } from "vite-plus";
import { billing } from "../packages/billing/index.ts";
import { empty, type Workspace } from "../packages/contracts/index.ts";
import { qwikClient } from "../packages/ui/build.ts";

// The issuer is already on leap day, while the viewer is still on Wednesday.
const now = Date.parse("2024-02-29T04:00:00Z");
const client = crypto.randomUUID();
const project = crypto.randomUUID();
const rate = crypto.randomUUID();
const workspace: Workspace & { accountId: string } = {
  ...empty(),
  accountId: "date-input-test",
  issuer: { name: "Example", prefix: "TEST", zone: "UTC" },
  clients: [{ id: client, name: "Client", currency: "USD", address: "Office", methods: ["Pix"], terms: 0 }],
  projects: [
    {
      id: project,
      client,
      name: "Project",
      color: "#abcdef",
      budget: null,
      rates: [{ id: rate, name: "Rate", price: 6000 }]
    }
  ],
  entries: ["Design", "Review"].map((memo, i) => ({
    id: crypto.randomUUID(),
    project,
    rate,
    revision: 1,
    memo,
    billable: true,
    start: now / 1000 - 7200 + 1800 * i + 12,
    end: now / 1000 - 6000 + 1800 * i + 34
  }))
};
const server = await createServer({
  ...qwikClient,
  root: "apps/web",
  configFile: false,
  cacheDir: "node_modules/.vite-date-input-test",
  envDir: false,
  envPrefix: [],
  server: { host: "127.0.0.1", port: 0, hmr: false, cors: false }
});
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  await server.listen();
  const page = await browser.newPage({ locale: "en-US", timezoneId: "America/Los_Angeles", reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.setFixedTime(now);
  await page.route("**/api/config", (route) => route.fulfill({ json: { clients: {} } }));
  let current = structuredClone(workspace);
  await page.route("**/api/member", (route) => {
    const { action, input } = route.request().postDataJSON();
    const savedDraft = action && billing(current, { action, input }, now / 1000);
    return route.fulfill({ json: { ...current, savedDraft } });
  });
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
  const valid = (input: Locator) => input.evaluate((el: HTMLInputElement) => el.checkValidity());
  const data = (name: string) =>
    page.getByLabel(name).evaluate((el: HTMLInputElement) => Object.fromEntries(new FormData(el.form!)));
  const picker = page.getByRole("dialog", { name: "Choose date", exact: true });
  const grid = picker.getByRole("grid");
  const cell = (name: string) => grid.getByRole("gridcell", { name, exact: true });
  const base = server.resolvedUrls!.local[0];
  await page.goto(`${base}invoices`);
  await button("New invoice").click();
  const from = page.getByLabel("From", { exact: true });
  const due = page.getByRole("combobox", { name: "Due date" });
  const issue = page.getByRole("combobox", { name: "Issue date" });
  const hints = page.locator(".invoice-date-hint time");
  const through = page.getByLabel("Through", { exact: true });
  await due.waitFor();
  assert.equal(await page.locator('input[type="date"], input[type="datetime-local"]').count(), 0);
  assert.equal(await due.innerText(), "On issue date");
  assert.equal(await hints.first().innerText(), "Thursday, Feb 29, 2024");
  assert.equal(await hints.first().evaluate((el) => getComputedStyle(el).animationName), "none");
  assert.equal(await from.getAttribute("placeholder"), "MM/DD/YYYY");
  assert.equal(await page.getByText("MM/DD/YYYY", { exact: true }).count(), 0);
  assert.equal(await from.inputValue(), "02/26/2024");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await due.click();
  await page.getByRole("option", { name: "10 days from today" }).click();
  await issue.click();
  await page.getByRole("option", { name: "Yesterday" }).click();
  await page.locator('.invoice-date-hint time[datetime="2024-03-09"]').waitFor();
  assert.equal(await hints.first().evaluate((el) => getComputedStyle(el).animationName), "date-arrive");
  assert.equal(
    await page
      .locator(".invoice-date-hint small > span")
      .first()
      .evaluate((el) => getComputedStyle(el).animationName),
    "date-leave"
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await issue.click();
  await page.getByRole("option", { name: "Custom date…" }).click();
  await cell("Thursday, February 29, 2024").click();
  await page.locator('.invoice-date-hint time[datetime="2024-03-10"]').waitFor();
  await due.click();
  await page.getByRole("option", { name: "On issue date" }).click();
  await due.click();
  await page.getByRole("option", { name: "Custom date…" }).click();
  assert(await grid.evaluate((el) => document.activeElement === el));
  assert.equal(await cell("Thursday, February 29, 2024").getAttribute("aria-current"), "date");
  assert(await cell("Wednesday, February 28, 2024").isDisabled());
  assert(await button("Previous month").isDisabled());
  await grid.press("ArrowLeft");
  await grid.press("PageDown");
  await grid.press("Enter");
  await page.locator('.invoice-date-hint time[datetime="2024-03-29"]').waitFor();
  assert(await button("Choose due date").evaluate((el) => document.activeElement === el));
  await from.fill("02/30/2024");
  assert(!(await valid(from)));
  await from.fill("");
  assert(await from.evaluate((el) => el.matches(":placeholder-shown")));
  await from.pressSequentially("2/26/2024", { delay: 20 });
  assert(await valid(from));
  await button("Choose due date").click();
  await cell("Sunday, March 31, 2024").click();
  await button("Choose due date").click();
  assert.equal(await cell("Sunday, March 31, 2024").getAttribute("aria-selected"), "true");
  await grid.press("PageDown");
  await grid.press("Space");
  await page.locator('.invoice-date-hint time[datetime="2024-04-30"]').waitFor();

  await from.fill("Dec 7, 2023");
  await button("Choose from").click();
  assert.equal(await from.inputValue(), "12/07/2023");
  assert.equal(await cell("Thursday, December 7, 2023").getAttribute("aria-selected"), "true");
  await grid.press("Escape");
  await from.fill("2023-12-08");
  assert.equal(await from.inputValue(), "12/08/2023");
  await button("This week").click();
  assert.equal(await from.inputValue(), "02/26/2024");

  const excluded = page.getByRole("checkbox", { name: /Include .*Design/ });
  await button("Review entries").click();
  await excluded.uncheck();
  await button("Done").click();
  await through.selectText();
  await through.pressSequentially("2024-02-29", { delay: 20 });
  await button("Review entries").click();
  assert(!(await excluded.isChecked()), "Partial typed dates must not reselect excluded work");
  await button("Done").click();
  await page.getByText("Draft saved", { exact: true }).waitFor();
  assert.equal(current.invoices[0].due, "2024-04-30");
  await through.fill("2024-03-01");
  assert(!(await valid(through)));
  await button("This week").click();
  assert.equal(await through.inputValue(), "02/29/2024");
  assert(await valid(through));
  for (const width of [1440, 1180, 1100, 390, 320]) {
    await page.setViewportSize({ width, height: 740 });
    const colorScheme = width > 1100 ? "light" : "dark";
    await page.emulateMedia({ colorScheme });
    await page.locator(`html[data-system-theme="${colorScheme}"]`).waitFor();
    await button("Choose through").click();
    assert(await button("Next month").isDisabled());
    assert(await cell("Friday, March 1, 2024").isDisabled());
    const box = (await picker.boundingBox())!;
    assert(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= 740);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await grid.press("ArrowLeft");
    await grid.press("Escape");
    assert.equal(await through.inputValue(), "02/29/2024");
  }
  await button("Pix link").click();
  const rateDate = page.getByLabel("Rate date");
  await rateDate.fill("2024-03-01");
  assert(!(await valid(rateDate)));
  await rateDate.fill("2024-02-28");
  assert.equal(await rateDate.inputValue(), "02/28/2024");
  assert.equal((await data("Rate date")).date, "2024-02-28");
  await rateDate.fill("2/2/");
  assert(!(await valid(rateDate)));
  assert.equal((await data("Rate date")).date, "");
  await rateDate.fill("2/29/2023");
  assert(!(await valid(rateDate)));
  assert.equal((await data("Rate date")).date, "");
  await rateDate.fill("2/29/2024");
  assert.equal((await data("Rate date")).date, "2024-02-29");
  await button("Choose rate date").click();
  await button("Clear date").click();
  assert.equal((await data("Rate date")).date, "");
  assert(await valid(rateDate));
  await button("Choose rate date").click();
  await cell("Thursday, February 29, 2024").click();
  assert.equal((await data("Rate date")).date, "2024-02-29");
  await button("Cancel").click();
  await button("Pix link").click();
  assert.equal(await rateDate.inputValue(), "");
  assert.equal((await data("Rate date")).date, "");
  assert(await valid(rateDate));
  await button("Cancel").click();

  await page.setViewportSize({ width: 1200, height: 800 });
  await issue.click();
  await page.getByRole("option", { name: "Tomorrow", exact: true }).click();
  await page.getByLabel("Payment instructions", { exact: true }).fill("Transfer");
  const form = page.getByRole("region", { name: "Invoice form" });
  await form.evaluate((el) => (el.scrollTop = el.scrollHeight));
  assert((await issue.boundingBox())!.y < (await form.boundingBox())!.y);
  await button("Create invoice").click();
  await page.getByRole("alert").filter({ hasText: "future issue date" }).waitFor();
  assert((await issue.boundingBox())!.y > (await form.boundingBox())!.y);
  await issue.click();
  await page.getByRole("option", { name: "Today", exact: true }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await button("Create invoice").click();
  await page.getByText("Record payment", { exact: true }).click();
  const received = page.getByLabel("Received");
  await received.fill("2024-02-28");
  assert(!(await valid(received)));
  await button("Choose received").click();
  assert.equal(await grid.getByRole("gridcell", { disabled: false }).count(), 1);
  await grid.press("Enter");
  assert.equal((await data("Received")).date, "2024-02-29");
  assert.equal(await received.inputValue(), "02/29/2024");

  current = structuredClone(workspace);
  await page.goto(`${base}projects`);
  await page.locator(".project-list-item").click();
  await button("Edit project").click();
  const cycle = page.getByRole("combobox", { name: "Billing cycle" });
  await cycle.click();
  await page.getByRole("option", { name: "Every 14 days" }).click();
  const review = page.getByLabel("First review date");
  assert(!(await valid(review)));
  await button("Choose first review date").click();
  await grid.press("Enter");
  assert.equal((await data("First review date")).anchor, "2024-02-29");
  await review.selectText();
  await review.pressSequentially("12/7/2026", { delay: 20 });
  assert(await review.evaluate((el) => el === document.activeElement));
  assert.equal((await data("First review date")).anchor, "2026-12-07");
  await review.press("Tab");
  assert.equal(await review.inputValue(), "12/07/2026");
  await review.fill("12/7/20");
  assert(!(await valid(review)));
  assert.equal((await data("First review date")).anchor, "");
  await button("Choose first review date").click();
  assert.equal(await grid.getByRole("gridcell", { selected: true }).count(), 0);
  await grid.press("Escape");

  await page.goto(`${base}tracker`);
  await button(/^Choose week:/).click();
  const week = page.getByRole("dialog", { name: "Choose week" });
  assert.equal(await week.getByRole("gridcell", { selected: true }).count(), 7);
  await week.getByRole("grid").press("Escape");
  await button("Manual entry").click();
  await page.getByLabel("Local start time").fill("09:30");
  await button("Choose local start date").click();
  assert.equal(await cell("Wednesday, February 28, 2024").getAttribute("aria-current"), "date");
  await grid.press("Enter");
  assert.equal((await data("Local start date")).start, "2024-02-28T09:30");
  assert.equal(await page.getByLabel("Local start date").inputValue(), "02/28/2024");
  await button("Cancel manual entry").click();
  await button("Day").click();
  await button("Edit Design").click();
  await button("Choose start date").click();
  await grid.press("Escape");
  assert.equal((await data("Start date")).start, "2024-02-28T18:00:12");
  const start = page.getByLabel("Start date", { exact: true });
  await start.selectText();
  await start.pressSequentially("2024-02-27", { delay: 20 });
  assert(await start.evaluate((el) => el === document.activeElement));
  assert.equal((await data("Start date")).start, "2024-02-27T18:00:12");
  await button("Choose end date").click();
  await grid.press("ArrowRight");
  await grid.press("Enter");
  assert.equal((await data("End date")).end, "2024-02-29T18:20:34");
  await page.getByLabel("End time", { exact: true }).fill("17:45:07");
  assert.equal((await data("End date")).end, "2024-02-29T17:45:07");
  await start.evaluate((el: HTMLInputElement) => el.form!.reset());
  assert.equal(await start.inputValue(), "02/28/2024");
  assert.equal((await data("End date")).end, "2024-02-28T18:20:34");
  assert.equal(await page.locator('input[type="date"], input[type="datetime-local"]').count(), 0);

  const br = await browser.newPage({ locale: "pt-BR", timezoneId: "America/Sao_Paulo", reducedMotion: "reduce" });
  br.setDefaultTimeout(5000);
  br.on("pageerror", (error) => errors.push(error.message));
  await br.clock.setFixedTime(now);
  await br.route("**/api/config", (route) => route.fulfill({ json: { clients: {} } }));
  await br.route("**/api/member", (route) => route.fulfill({ json: workspace }));
  await br.goto(`${base}tracker`);
  await br.getByRole("button", { name: "Manual entry", exact: true }).click();
  const day = br.getByLabel("Local start date");
  await br.getByLabel("Local start time").fill("09:30");
  assert.equal(await day.getAttribute("placeholder"), "DD/MM/YYYY");
  await day.pressSequentially("7/12/2026", { delay: 20 });
  const startValue = () => day.evaluate((el: HTMLInputElement) => new FormData(el.form!).get("start"));
  assert.equal(await startValue(), "2026-12-07T09:30");
  await br.getByRole("button", { name: "Choose local start date" }).click();
  assert.equal(await day.inputValue(), "07/12/2026");
  const brGrid = br.getByRole("dialog", { name: "Choose date" }).getByRole("grid");
  await brGrid.getByRole("gridcell", { name: "Monday, December 7, 2026", selected: true }).waitFor();
  await brGrid.press("ArrowRight");
  await brGrid.press("Enter");
  assert.equal(await day.inputValue(), "08/12/2026");
  assert.equal(await startValue(), "2026-12-08T09:30");
  await day.fill("7 Dec 2026");
  assert.equal(await startValue(), "2026-12-07T09:30");
  await day.fill("29/02/2023");
  assert(!(await valid(day)));
  assert.equal(await startValue(), "");
  await day.fill("2024-02-29");
  assert.equal(await day.inputValue(), "29/02/2024");
  assert.equal(await startValue(), "2024-02-29T09:30");
  await day.evaluate((el: HTMLInputElement) => el.form!.reset());
  assert.equal(await startValue(), "");
  assert.deepEqual(errors, []);
  console.log("Shared calendar: issuer and local days, date validation, keyboard, forms and native time passed.");
} finally {
  await browser.close();
  await server.close();
}
