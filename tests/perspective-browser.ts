import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer } from "vite-plus";
import { empty, type Workspace } from "../packages/contracts/index.ts";
import { qwikClient } from "../packages/ui/build.ts";

const monday = Date.UTC(2026, 11, 21) / 1000;
const w: Workspace & { accountId: string } = {
  ...empty(),
  accountId: "perspective-test",
  issuer: { name: "Example", prefix: "TEST", zone: "UTC" },
  clients: [
    { id: "c1", name: "Acme", currency: "USD", address: "Office" },
    { id: "c2", name: "Other", currency: "USD", address: "Office" }
  ],
  projects: [
    {
      id: "p1",
      client: "c1",
      name: "Alpha",
      color: "#abcdef",
      budget: null,
      rates: [{ id: "r", name: "Rate", price: 6000 }]
    },
    {
      id: "p2",
      client: "c1",
      name: "Beta",
      color: "#abcdef",
      budget: null,
      rates: [{ id: "r", name: "Rate", price: 6000 }]
    },
    {
      id: "p3",
      client: "c2",
      name: "Gamma",
      color: "#abcdef",
      budget: null,
      rates: [{ id: "r", name: "Rate", price: 6000 }]
    },
    { id: "p4", client: null, name: "Personal study", color: "#abcdef", budget: null, rates: [] }
  ],
  entries: [
    {
      id: "e1",
      project: "p1",
      memo: "Alpha work",
      start: monday,
      end: monday + 600,
      rate: "r",
      billable: true,
      revision: 1,
      invoice: "mixed"
    },
    {
      id: "e2",
      project: "p2",
      memo: "Beta work",
      start: monday + 600,
      end: monday + 1800,
      rate: "r",
      billable: true,
      revision: 1,
      invoice: "mixed"
    },
    {
      id: "e3",
      project: "p3",
      memo: "Gamma work",
      start: monday + 1800,
      end: monday + 3600,
      rate: "r",
      billable: true,
      revision: 1
    },
    {
      id: "e4",
      project: "p4",
      memo: "Personal work",
      start: monday + 3600,
      end: monday + 3900,
      rate: null,
      billable: false,
      revision: 1
    },
    {
      id: "e5",
      project: "p1",
      memo: "Unbilled Alpha",
      start: monday + 4000,
      end: monday + 4600,
      rate: "r",
      billable: true,
      revision: 1
    },
    {
      id: "e6",
      project: "p2",
      memo: "Unbilled Beta",
      start: monday + 86400 + 1000,
      end: monday + 86400 + 1600,
      rate: "r",
      billable: true,
      revision: 1
    }
  ],
  invoices: [
    {
      id: "mixed",
      revision: 1,
      client: "c1",
      number: "TEST-001",
      issued: "2026-12-21",
      due: "2027-01-01",
      description: "Combined work",
      instructions: "Bank",
      currency: "USD",
      total: 3000,
      balance: 3000,
      lines: [],
      receipts: []
    },
    {
      id: "unknown",
      revision: 1,
      client: "c1",
      number: "TEST-002",
      issued: "2026-12-22",
      due: "2027-01-01",
      description: "Unlinked work",
      instructions: "Bank",
      currency: "USD",
      total: 5000,
      balance: 5000,
      lines: [],
      receipts: []
    }
  ]
};

const server = await createServer({
  ...qwikClient,
  root: "apps/web",
  configFile: false,
  cacheDir: "node_modules/.vite-perspective-test",
  envDir: false,
  envPrefix: [],
  server: { host: "127.0.0.1", port: 0, hmr: false, cors: false }
});
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  await server.listen();
  const page = await browser.newPage({ timezoneId: "UTC", viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime((monday + 2 * 86400) * 1000);
  await page.route("**/api/config", (route) => route.fulfill({ json: { clients: {} } }));
  await page.route("**/api/member", async (route) => {
    const body = route.request().postDataJSON() as { action?: string; input?: Record<string, unknown> };
    if (body?.action === "create_client") {
      w.clients.push({ ...body.input, id: "created-client", revision: 0 } as Workspace["clients"][number]);
    }
    if (body?.action === "create_project") {
      w.projects.push({
        id: "created-project",
        revision: 0,
        name: String(body.input?.name),
        client: typeof body.input?.client === "string" ? body.input.client : null,
        color: String(body.input?.color),
        budget: null,
        rates: []
      });
    }
    await route.fulfill({ json: w });
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
  const clientButton = () => button(/^Filter by client:/);
  const projectButton = () => button(/^Filter by project:/);
  async function choose(kind: "client" | "project", name: string) {
    await (kind === "client" ? clientButton() : projectButton()).click();
    const search = page.getByRole("combobox", { name: `Search ${kind}s` });
    await search.fill(name);
    await page
      .getByRole("listbox", { name: kind === "client" ? "Clients" : "Projects" })
      .getByRole("option", { name, exact: false })
      .click();
  }
  await page.goto(`${server.resolvedUrls!.local[0]}reports`);
  await button("Monday, 01:15:00").waitFor();
  await clientButton().click();
  const refreshingSearch = page.getByRole("combobox", { name: "Search clients" });
  await refreshingSearch.fill("Acm");
  const refresh = page.waitForResponse(
    (response) => response.url().endsWith("/api/member") && response.request().method() === "POST"
  );
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await refresh;
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.getByRole("option", { name: /Acme/ }).waitFor();
  assert.equal(await refreshingSearch.inputValue(), "Acm", "Refreshing records must preserve an open filter search");
  assert(await refreshingSearch.evaluate((el) => el === document.activeElement));
  await refreshingSearch.press("Escape");
  await choose("client", "Acme");
  await choose("project", "Alpha");
  await button("Monday, 00:20:00").waitFor();
  if (process.env.DELTA_SCRATCH_DIR)
    await page.screenshot({ path: `${process.env.DELTA_SCRATCH_DIR}/perspective-reports.png` });
  await button("Timesheet").click();
  await button("View Dec 21, 00:20:00").click();
  await page.getByText("Alpha work", { exact: true }).waitFor();
  assert.equal(await page.getByText("Beta work", { exact: true }).count(), 0);
  await button("Week").click();
  assert.equal(await page.getByRole("rowheader", { name: /Beta/ }).count(), 0);
  await page.getByRole("rowheader", { name: /Alpha/ }).waitFor();
  await button("Projects").click();
  await page.getByRole("heading", { name: "Alpha", exact: true }).waitFor();
  assert.equal(await page.getByText("Hourly", { exact: true }).count(), 0);
  await page
    .getByRole("navigation", { name: "Workspace" })
    .getByRole("button", { name: "Invoices", exact: true })
    .click();
  await page.getByText("Showing whole invoices", { exact: false }).waitFor();
  await page.getByText("TEST-001", { exact: true }).first().waitFor();
  assert.equal(await page.getByText("TEST-002", { exact: true }).count(), 0);
  await page.getByText("1 invoice has no reliable project link", { exact: false }).waitFor();
  if (process.env.DELTA_SCRATCH_DIR)
    await page.screenshot({ path: `${process.env.DELTA_SCRATCH_DIR}/perspective-invoices.png` });
  await button("New invoice").click();
  assert(await page.getByRole("checkbox", { name: "Include 2026-12-21 Alpha" }).isChecked());
  await page.getByRole("button", { name: "2026-12-21 – 2026-12-23" }).click();
  assert(await page.getByRole("checkbox", { name: "Include 2026-12-21 Alpha" }).isChecked());
  assert(!(await page.getByRole("checkbox", { name: "Include 2026-12-22 Beta" }).isChecked()));
  await button("Back to invoices").click();
  await page.reload();
  await projectButton().filter({ hasText: "Alpha" }).waitFor();
  await page.getByText("TEST-001", { exact: true }).first().waitFor();
  await choose("client", "Other");
  await projectButton().filter({ hasText: "All projects" }).waitFor();
  await button("Reports").click();
  await button("Monday, 00:30:00").waitFor();
  await choose("client", "Personal");
  await button("Monday, 00:05:00").waitFor();

  // The action stays after the results, remains available during a search,
  // and is reachable from the search box with the keyboard.
  await clientButton().click();
  const clientSearch = page.getByRole("combobox", { name: "Search clients" });
  await clientSearch.fill("missing");
  await page.getByText("No matching clients.").waitFor();
  await clientSearch.press("Tab");
  const addClient = button("Add client");
  assert(await addClient.evaluate((el) => el === document.activeElement));
  await addClient.press("Shift+Tab");
  assert(await clientSearch.evaluate((el) => el === document.activeElement));
  await clientSearch.press("Tab");
  await addClient.press("Tab");
  await clientSearch.waitFor({ state: "hidden" });
  await clientButton().click();
  await clientSearch.fill("missing");
  await clientSearch.press("Tab");
  await addClient.press("Enter");
  await page.getByRole("heading", { name: "New client" }).waitFor();
  await button("Cancel").click();
  await page.getByRole("heading", { name: "Reports", exact: true }).waitFor();
  await clientButton().filter({ hasText: "Personal" }).waitFor();
  await clientButton().click();
  await button("Add client").click();
  await page.getByLabel("Company or client name").fill("Created client");
  await button("Create client").click();
  await page.getByRole("heading", { name: "Reports", exact: true }).waitFor();
  await clientButton().filter({ hasText: "Created client" }).waitFor();
  await projectButton().click();
  await button("Add project").click();
  await page.getByRole("heading", { name: "New project" }).waitFor();
  await button("Cancel").click();
  await page.getByRole("heading", { name: "Reports", exact: true }).waitFor();
  await clientButton().filter({ hasText: "Created client" }).waitFor();
  await projectButton().click();
  await button("Add project").click();
  await page.getByLabel("Project name").fill("Created project");
  const billable = page.getByRole("switch", { name: "Billable by default" });
  if (await billable.isChecked()) await billable.click();
  await button("Create project").click();
  await page.getByRole("heading", { name: "Reports", exact: true }).waitFor();
  await projectButton().filter({ hasText: "Created project" }).waitFor();
  await button("Projects").click();
  await page.getByRole("heading", { name: "Created project", exact: true }).waitFor();
  await button("New project").click();
  await page.getByRole("heading", { name: "New project", exact: true }).waitFor();
  await button("Cancel").click();
  await page.getByRole("heading", { name: "Created project", exact: true }).waitFor();
  await projectButton().click();
  await page.getByRole("option", { name: "All projects", exact: true }).click();
  await page
    .getByRole("region", { name: "Projects" })
    .getByRole("button", { name: /Created project/ })
    .click();
  await page.getByRole("heading", { name: "Created project", exact: true }).waitFor();
  await button("Reports").click();

  // Header descriptions collapse only after scrolling and respect reduced motion.
  await page.setViewportSize({ width: 1100, height: 400 });
  await page.evaluate(() => window.scrollTo(0, 0));
  const header = page.locator(".perspective-header");
  await header.locator(".perspective-description").waitFor();
  await page.evaluate(() => window.scrollTo(0, 250));
  await page.waitForFunction(
    () => document.querySelector(".perspective-header")?.getAttribute("data-scrolled") === "true"
  );
  assert(Math.abs((await header.boundingBox())!.y) < 2, "The shared header stays visible on page scroll");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForFunction(
    () => document.querySelector(".perspective-header")?.getAttribute("data-scrolled") === "false"
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(
    await header.locator(".perspective-description").evaluate((el) => getComputedStyle(el).transitionDuration),
    "0s"
  );

  for (const mode of ["light", "dark"] as const) {
    w.theme.mode = mode;
    await page.reload();
    for (const width of [1016, 736, 390, 320]) {
      await page.setViewportSize({ width, height: 850 });
      assert(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        `${mode} ${width}px overflow`
      );
      await clientButton().focus();
      assert(await clientButton().evaluate((el) => el.matches(":focus-visible")));
      if (mode === "light" && width === 390 && process.env.DELTA_SCRATCH_DIR)
        await page.screenshot({ path: `${process.env.DELTA_SCRATCH_DIR}/perspective-mobile.png`, fullPage: true });
    }
  }
  assert.deepEqual(errors, []);
  console.log("Shared perspective: navigation, project invoices, creation, motion and responsive layouts passed.");
} finally {
  await browser.close();
  await server.close();
}
