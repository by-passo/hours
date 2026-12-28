import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer } from "vite-plus";
import { empty } from "../packages/contracts/index.ts";
import { importClockify } from "../packages/import/archive.ts";
import { qwikClient } from "../packages/ui/build.ts";
import type { Member } from "../apps/web/src/settings.tsx";

const website = "550e8400-e29b-41d4-a716-446655440000";
const server = await createServer({
  ...qwikClient,
  define: {
    ...qwikClient.define,
    "import.meta.env.VITE_UMAMI_URL": JSON.stringify("https://metrics.example"),
    "import.meta.env.VITE_UMAMI_WEBSITE_ID": JSON.stringify(website)
  },
  root: "apps/web",
  configFile: false,
  cacheDir: "node_modules/.vite-onboarding-test",
  envDir: false,
  envPrefix: [],
  server: { host: "127.0.0.1", port: 0, hmr: false, cors: false }
});
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
let w: Member = { ...empty(), accountId: "synthetic-owner", grants: [], activity: [] };
const sent: unknown[] = [];
const errors: string[] = [];
try {
  await server.listen();
  const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
  page.setDefaultTimeout(5000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/config", (route) => route.fulfill({ json: { clients: {} } }));
  await page.route("**/api/member", async (route) => {
    const command = route.request().postDataJSON();
    if (command.action === "start_workspace") {
      w.profile = { name: command.input.name, context: command.input.context };
      w.issuer.zone = command.input.zone;
    }
    if (command.action === "upsert_setup") {
      w.profile = { ...w.profile!, name: command.input.name, context: command.input.context };
      w.setupRevision = (w.setupRevision ?? 0) + 1;
    }
    if (command.action === "create_client") w.clients.push({ ...command.input, id: "synthetic-client", revision: 1 });
    if (command.action === "set_billing_address") w.billingProfile = { ...command.input, revision: 1 };
    if (command.action === "update_client") {
      const client = w.clients.find((item) => item.id === command.input.id)!;
      Object.assign(client, command.input, { revision: (client.revision ?? 0) + 1 });
    }
    await route.fulfill({ json: w });
  });
  await page.route("https://metrics.example/api/send", async (route) => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "POST, OPTIONS",
          "access-control-allow-headers": "*"
        }
      });
      return;
    }
    assert.equal(route.request().headers().referer, undefined);
    sent.push(route.request().postDataJSON());
    await route.fulfill({ json: { ok: true }, headers: { "access-control-allow-origin": "*" } });
  });
  const origin = server.resolvedUrls!.local[0];
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const welcome = page.locator(".feature-welcome");
  const invoiceSetup = page.locator('.notification-tray[aria-label="Invoice setup"]');
  async function checkWelcome(feature: string, title: string) {
    await welcome.getByRole("heading", { name: title, level: 1 }).waitFor();
    if (feature === "invoices") await invoiceSetup.waitFor();
    else await page.locator(".notification-tray").waitFor({ state: "hidden" });
    assert.equal(await page.getByRole("region", { name: "Getting started" }).count(), 0);
    assert.equal(await page.locator(".perspective-controls").count(), 0);
    for (const [width, scheme] of [
      [1280, "dark"],
      [320, "light"]
    ] as const) {
      await page.setViewportSize({ width, height: 680 });
      await page.emulateMedia({ colorScheme: scheme });
      await page.locator(`html[data-system-theme="${scheme}"]`).waitFor();
      await page.waitForFunction(() => !document.documentElement.hasAttribute("data-theme-transition"));
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (feature === "invoices") {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        const actions = (await welcome.locator(".welcome-actions").boundingBox())!;
        assert(actions.y + actions.height <= (await invoiceSetup.boundingBox())!.y);
      }
      if (process.env.DELTA_SCRATCH_DIR)
        await page.screenshot({
          path: `${process.env.DELTA_SCRATCH_DIR}/welcome-${feature}-${width}.png`,
          fullPage: true
        });
    }
    await page.setViewportSize({ width: 1100, height: 760 });
  }
  await page.goto(origin);
  await page.getByLabel("Workspace name", { exact: true }).fill("Sensitive studio name");
  await button("Continue").click();
  await page.getByRole("heading", { name: "Tell us about your work" }).waitFor();
  await page.getByRole("radio", { name: "2–9", exact: true }).check();
  await page.getByRole("radio", { name: "Design", exact: true }).check();
  for (const width of [320, 390, 736, 1100]) {
    await page.setViewportSize({ width, height: 760 });
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.locator(`html[data-system-theme="${scheme}"]`).waitFor();
      await page.waitForFunction(() => !document.documentElement.hasAttribute("data-theme-transition"));
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const contrast = await page.getByRole("radio", { name: "Design", exact: true }).evaluate((input) => {
        const style = getComputedStyle(input.closest("label")!);
        const luminance = (color: string) => {
          const rgb = color
            .match(/\d+/g)!
            .slice(0, 3)
            .map(Number)
            .map((c) => {
              const s = c / 255;
              return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
            });
          return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
        };
        const values = [luminance(style.color), luminance(style.backgroundColor)].sort((a, b) => a - b);
        return (values[1] + 0.05) / (values[0] + 0.05);
      });
      assert(contrast >= 4.5, `Selected option contrast failed at ${width}px in ${scheme}`);
      if (width === 390 && scheme === "dark" && process.env.DELTA_SCRATCH_DIR)
        await page.screenshot({ path: `${process.env.DELTA_SCRATCH_DIR}/onboarding-about.png`, fullPage: true });
    }
  }
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.emulateMedia({ colorScheme: "light" });
  await button("Continue").click();
  await page.getByRole("heading", { name: "What would you like to do first?" }).waitFor();
  await button("Back").click();
  assert(await page.getByRole("radio", { name: "2–9", exact: true }).isChecked());
  assert(await page.getByRole("radio", { name: "Design", exact: true }).isChecked());
  await button("Continue").click();
  await page.getByRole("radio", { name: /Invoice clients/ }).check();
  await page.getByRole("radio", { name: "A colleague or peer", exact: true }).check();
  if (process.env.DELTA_SCRATCH_DIR)
    await page.screenshot({ path: `${process.env.DELTA_SCRATCH_DIR}/onboarding-goal.png`, fullPage: true });
  const analytics = page.getByRole("checkbox", { name: "Share basic usage analytics" });
  assert.equal(await analytics.isChecked(), false);
  assert.deepEqual(sent, []);
  await analytics.check();
  await button("Continue").click();
  await button("Back").click();
  assert(await page.getByRole("radio", { name: /Invoice clients/ }).isChecked());
  assert(await page.getByRole("radio", { name: "A colleague or peer", exact: true }).isChecked());
  assert(await analytics.isChecked());
  await button("Continue").click();
  await button("Skip project").click();
  await page.locator(".setup-preview").getByText("2–9", { exact: true }).waitFor();
  await page.locator(".setup-preview").getByText("Design", { exact: true }).waitFor();
  await page.locator(".setup-preview").getByText("Invoice clients", { exact: true }).waitFor();
  const recorded = page.waitForRequest(
    (request) => request.url() === "https://metrics.example/api/send" && request.method() === "POST"
  );
  await button("Skip for now").click();
  await checkWelcome("invoices", "Turn billable hours into invoices");
  assert.equal(await page.locator(".invoice-dashboard").count(), 0);
  assert.equal(await welcome.getByText("Set up invoicing").count(), 0);
  await invoiceSetup.getByRole("button", { name: "Bill from" }).click();
  const address = page.getByRole("dialog", { name: /Bill from/ });
  await address.getByRole("button", { name: "Cancel" }).click();
  await address.waitFor({ state: "hidden" });
  await button("Dismiss invoice setup").click();
  await page.locator(".notification-tray").waitFor({ state: "detached" });
  const refresh = page.waitForResponse((response) => response.url().endsWith("/api/member"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await refresh;
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await invoiceSetup.count(), 0, "A background refresh must respect dismissal");
  assert.equal(page.url(), `${origin}invoices`);
  assert.deepEqual(w.profile?.context, {
    teamSize: "2-9",
    industry: "design",
    discovery: "colleague",
    goal: "invoicing"
  });
  const guide = page.getByRole("region", { name: "Getting started" });
  const imports = page.getByRole("dialog", { name: "Platform imports", exact: true });
  assert.equal(await button("Platform imports").count(), 0);
  await recorded;
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], {
    type: "event",
    payload: {
      website,
      url: "/product",
      name: "setup_completed",
      data: { teamSize: "2-9", industry: "design", discovery: "colleague", goal: "invoicing" }
    }
  });
  assert(!JSON.stringify(sent).includes("Sensitive studio name"));
  await button("New client").click();
  await page.getByLabel("Company or client name").waitFor();
  await button("Cancel").click();
  await welcome.getByRole("heading", { name: "Turn billable hours into invoices" }).waitFor();
  await invoiceSetup.waitFor();
  await button("Clients").click();
  await checkWelcome("clients", "Add your first client");
  await button("New client").click();
  await page.getByLabel("Company or client name").waitFor();
  await button("Cancel").click();
  await welcome.waitFor();
  await page.locator(".workspace-owner .profile-link").click();
  await page.getByRole("heading", { name: "Usage analytics" }).waitFor();
  await analytics.uncheck();
  await button("Edit setup").click();
  await button("Continue").click();
  assert(await page.getByRole("radio", { name: "2–9", exact: true }).isChecked());
  assert(await page.getByRole("radio", { name: "Design", exact: true }).isChecked());
  await button("Skip these questions").click();
  assert(await page.getByRole("radio", { name: /Invoice clients/ }).isChecked());
  await button("Skip these questions").click();
  await button("Skip project").click();
  await button("Save changes").click();
  await page.getByRole("heading", { name: "Usage analytics" }).waitFor();
  assert.deepEqual(w.profile?.context, {
    teamSize: "2-9",
    industry: "design",
    discovery: "colleague",
    goal: "invoicing"
  });
  await page
    .getByRole("navigation", { name: "Workspace" })
    .getByRole("button", { name: "Clients", exact: true })
    .click();
  await button("New client").click();
  await page.getByLabel("Company or client name").fill("Private client");
  await button("Create client").click();
  await page.getByRole("region", { name: "Private client", exact: true }).waitFor();
  assert.equal(await welcome.count(), 0);
  assert.equal(sent.length, 1, "Revocation must stop later analytics");
  await guide.getByRole("progressbar", { name: "1 of 4 steps complete" }).waitFor();
  async function trayLayout(name: string, width: number, height: number) {
    await page.setViewportSize({ width, height });
    await page
      .locator(".notification-tray")
      .evaluate(async (bar) => Promise.all(bar.getAnimations().map((animation) => animation.finished)));
    await page.waitForFunction(() => {
      const bar = document.querySelector(".notification-tray")!.getBoundingClientRect();
      const owner = document.querySelector(".workspace-owner")!.getBoundingClientRect();
      const content = document.querySelector("main")!.getBoundingClientRect();
      if (Math.abs(bar.bottom - innerHeight) > 1 || Math.abs(bar.right - content.right) > 1) return false;
      if (innerWidth < 735) return bar.left === 0;
      return Math.abs(bar.left - owner.right) <= 1 && Math.abs(owner.top - bar.top) <= 1;
    });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.env.DELTA_SCRATCH_DIR)
      await page.screenshot({ path: `${process.env.DELTA_SCRATCH_DIR}/tray-${name}.png` });
  }
  await trayLayout("expanded", 1180, 680);
  // The new page is already visible while the previous page's tray slides out.
  for (const [width, height] of [
    [1180, 680],
    [390, 844]
  ]) {
    await page.setViewportSize({ width, height });
    await guide.evaluate(async (bar) => Promise.all(bar.getAnimations().map((animation) => animation.finished)));
    await button("Reports").click();
    const title = welcome.getByRole("heading", { level: 1 });
    await title.waitFor();
    const firstTop = (await title.boundingBox())!.y;
    await page.locator(".notification-tray").waitFor({ state: "detached" });
    assert.equal((await title.boundingBox())!.y, firstTop, "The welcome heading must stay still as the tray exits");
    await button("Clients").click();
  }
  await page.setViewportSize({ width: 1180, height: 680 });
  await button("Collapse sidebar").click();
  await trayLayout("folded", 1180, 680);
  await button("Expand sidebar").click();
  await trayLayout("compact", 736, 540);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await trayLayout("phone", 320, 680);
  await page.setViewportSize({ width: 1100, height: 760 });
  await guide.getByRole("button", { name: "Import data" }).click();
  await imports.waitFor();
  if (process.env.DELTA_SCRATCH_DIR)
    await page.screenshot({ path: `${process.env.DELTA_SCRATCH_DIR}/import-modal.png` });
  assert.equal(page.url(), `${origin}clients`);
  await imports.getByRole("button", { name: /^Clockify/ }).click();
  await imports.getByLabel("Clockify API key", { exact: true }).waitFor();
  await page.setViewportSize({ width: 320, height: 630 });
  assert(await imports.evaluate((el) => el.scrollWidth <= el.clientWidth));
  assert(await imports.locator(".import-dialog-body").evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.keyboard.press("Escape");
  await imports.waitFor({ state: "hidden" });
  assert(await guide.getByRole("button", { name: "Import data" }).evaluate((el) => el === document.activeElement));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await guide.getByRole("button", { name: "Dismiss getting started" }).click();
  await page.locator(".notification-tray[inert]").waitFor({ state: "attached" });
  await guide.waitFor({ state: "hidden" });
  await page.reload();
  await page.getByRole("region", { name: "Private client", exact: true }).waitFor();
  assert.equal(await guide.count(), 0);
  await button("Settings").click();
  await button("Import from another platform").click();
  await imports.getByRole("button", { name: "Close imports" }).click();
  await imports.waitFor({ state: "hidden" });
  assert.equal(page.url(), `${origin}settings`);
  await page.getByRole("navigation").getByRole("button", { name: "Invoices" }).click();
  await welcome.getByRole("button", { name: "New project" }).click();
  await page.getByLabel("Project name").waitFor();
  await button("Cancel").click();
  await welcome.waitFor();
  await page.locator(".workspace-owner .profile-link").click();
  await analytics.check();
  await page.evaluate(() =>
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true })
  );
  await page
    .getByRole("navigation", { name: "Workspace" })
    .getByRole("button", { name: "Clients", exact: true })
    .click();
  await button("New client").click();
  await page.getByLabel("Company or client name").fill("Second private client");
  await button("Create client").click();
  await page.getByRole("region", { name: "Second private client", exact: true }).waitFor();
  assert.equal(sent.length, 1, "Global Privacy Control must block analytics even with consent");

  // A different account on the same browser is not opted in, and the direct
  // import route keeps the optional questions skippable and reversible.
  w = { ...empty(), accountId: "other-owner", grants: [], activity: [] };
  await page.goto(`${origin}import`);
  await page.getByLabel("Workspace name", { exact: true }).fill("Other studio");
  await button("Continue to import").click();
  await button("Skip these questions").click();
  assert.equal(await analytics.isChecked(), false);
  await button("Skip these questions").click();
  await page.getByRole("heading", { name: "Import from another platform" }).waitFor();
  assert.equal(await imports.count(), 0, "First-time onboarding keeps the full-page importer");
  await button("Back").click();
  await page.getByRole("heading", { name: "What would you like to do first?" }).waitFor();
  assert.equal(sent.length, 1);
  // First-time setup should save every available copy with the records.
  // A denied export never creates a second import task on the invoice page.
  const pdf = "%PDF-1.7\n%onboarding\n%%EOF\n";
  const invoice = {
    clientName: "Studio",
    currency: "USD",
    status: "PAID",
    issuedDate: "2024-01-01",
    amount: 1000,
    balance: 0
  };
  const exports: string[] = [];
  const provider = "https://api.clockify.me/api/v1/";
  await page.route(provider + "**", (route) => {
    const path = new URL(route.request().url()).pathname.slice("/api/v1/".length);
    if (path === "user") return route.fulfill({ json: { id: "owner", name: "Owner", activeWorkspace: "source" } });
    if (path === "workspaces") return route.fulfill({ json: [{ id: "source", name: "Original workspace" }] });
    if (path === "workspaces/source/invoices")
      return route.fulfill({ json: { invoices: ["ready", "denied"].map((id) => ({ ...invoice, id, number: id })) } });
    if (path.endsWith("/export")) {
      exports.push(path);
      return path.endsWith("/ready/export")
        ? route.fulfill({ contentType: "application/pdf", body: pdf })
        : route.fulfill({ status: 403 });
    }
    return route.fulfill({ json: [] });
  });
  let confirmations = 0;
  await page.route("**/api/member", async (route) => {
    const command = route.request().postDataJSON();
    if (command.action !== "import_clockify") return route.fallback();
    confirmations++;
    assert.deepEqual(command.input.pdfs, [{ sourceId: "ready", data: btoa(pdf) }]);
    importClockify(w, command.input, 1);
    w.invoicePdfIds = ["ready"];
    await route.fulfill({ json: w });
  });
  await button("Skip these questions").click();
  await page.getByRole("button", { name: /^Clockify/ }).click();
  await page.getByLabel("Clockify API key", { exact: true }).fill("synthetic-credential");
  await button("Preview import").click();
  await page.getByText(/1 invoice PDF unavailable/).waitFor();
  assert.equal(confirmations, 0);
  await button("Confirm import").click();
  await button("Open invoices").click();
  await button("View historical invoice ready for Studio").click();
  await button("Download PDF").waitFor();
  await button("View historical invoice denied for Studio").click();
  await button("Hide details").waitFor();
  assert.equal(await button("Download PDF").count(), 0);
  assert.equal(await page.getByRole("button", { name: /import.*pdf/i }).count(), 0);
  assert.equal(confirmations, 1);
  assert.equal(exports.length, 2);
  await page.unroute(provider + "**");
  w = {
    ...empty(),
    accountId: "fresh",
    grants: [],
    activity: [],
    profile: { name: "New studio", context: { goal: "tracking" } }
  };
  await page.goto(`${origin}projects`);
  await checkWelcome("projects", "Start your first project");
  await button("New project").click();
  await page.getByLabel("Project name").waitFor();
  await button("Cancel").click();
  await welcome.getByRole("button", { name: "Import from Clockify" }).click();
  await imports.getByRole("heading", { name: "Import from another platform" }).waitFor();
  await page.keyboard.press("Escape");
  await imports.waitFor({ state: "hidden" });
  await welcome.waitFor();
  await button("Reports").click();
  await checkWelcome("reports", "See where your time goes");
  await button("New project").click();
  await page.getByLabel("Project name").waitFor();
  await button("Cancel").click();
  await welcome.waitFor();
  assert.equal(page.url(), `${origin}reports`);
  w.projects.push({ id: "solo", name: "Personal", client: null, color: "#abcdef", budget: null, rates: [] });
  await page.reload();
  await welcome.getByRole("button", { name: "Open timesheet" }).click();
  await page.getByRole("heading", { name: "Timesheet", exact: true }).waitFor();
  await trayLayout("calendar", 1200, 740);
  const calendar = await page.locator(".work-calendar").boundingBox();
  assert(calendar && calendar.y + calendar.height <= (await guide.boundingBox())!.y);
  const frames = await guide.evaluate(async (bar) => {
    const grid = document.querySelector(".work-calendar")!;
    const samples = [];
    bar.querySelector<HTMLButtonElement>(".notification-dismiss")!.click();
    do {
      await new Promise(requestAnimationFrame);
      samples.push({
        calendar: grid.getBoundingClientRect().height,
        overflow: document.documentElement.scrollHeight - innerHeight
      });
    } while (bar.isConnected && samples.length < 120);
    return samples;
  });
  await page.locator(".notification-tray").waitFor({ state: "detached" });
  assert(
    frames.every((frame) => frame.overflow <= 0),
    "Dismissing the tray must not add a scrollbar"
  );
  assert(
    frames.some((frame) => frame.calendar > calendar.height && frame.calendar < frames.at(-1)!.calendar),
    "The calendar must reclaim the space during the exit"
  );
  w.entries.push({
    id: "entry",
    revision: 1,
    project: "solo",
    memo: "",
    start: 10,
    end: 20,
    billable: false,
    rate: null
  });
  await page.goto(`${origin}reports`);
  await button("Previous week").click();
  await page.getByRole("group", { name: "Report controls" }).waitFor();
  assert.equal(await welcome.count(), 0, "Historic time must keep week controls available");

  // Invoice setup takes the tray while the owner has details left to save.
  const longName = "A client with a very long company name";
  w = {
    ...empty(),
    accountId: "billing",
    grants: [],
    activity: [],
    profile: { name: "Studio", context: { goal: "invoicing" } },
    issuer: { name: "Studio", prefix: "TEST", zone: "UTC" },
    clients: [
      { id: "a", name: longName, currency: "USD", address: "" },
      { id: "b", name: "Beta", currency: "USD", address: "" },
      { id: "c", name: "Unbilled", currency: null, address: "" },
      { id: "d", name: "Complete", currency: "USD", address: "Office" }
    ],
    projects: [
      {
        id: "p",
        client: "b",
        name: "Work",
        color: "#abcdef",
        budget: null,
        rates: [{ id: "r", name: "Rate", price: 6000 }]
      }
    ],
    entries: [{ id: "e", project: "p", rate: "r", start: 10, end: 3610, memo: "", billable: true, revision: 1 }]
  };
  await page.goto(`${origin}invoices`);
  await page.locator(".invoice-dashboard").waitFor();
  await invoiceSetup.waitFor();
  assert.equal(await page.locator(".notification-tray").count(), 1);
  assert.equal(await page.locator("main").getByText("Set up invoicing").count(), 0);
  await trayLayout("billing", 1100, 760);
  await trayLayout("billing-compact", 736, 540);
  await trayLayout("billing-mobile", 320, 680);
  await button("Choose client: Bill to").click();
  const search = page.getByRole("combobox", { name: "Search billing clients" });
  await search.waitFor();
  assert.equal(await invoiceSetup.getByRole("option").count(), 2);
  await search.fill("beta");
  await search.press("Enter");
  const recipient = page.getByRole("dialog", { name: "Bill to · Beta" });
  await recipient.getByRole("button", { name: "Save address" }).click();
  await recipient.getByRole("alert").waitFor();
  await recipient.getByLabel("Street address").fill("Beta Street");
  await recipient.getByRole("button", { name: "Save address" }).click();
  await recipient.waitFor({ state: "hidden" });
  assert.equal(w.clients[1].address, "Beta Street");
  const single = button(`Bill to · ${longName}`);
  await single.waitFor();
  await trayLayout("billing-single", 320, 680);
  await trayLayout("billing-long", 736, 540);
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.getByRole("button", { name: /^Filter by client:/ }).click();
  await page.getByRole("option", { name: /Beta/ }).click();
  await single.waitFor({ state: "hidden" });
  await button("Bill from").click();
  await address.getByLabel("Street address").fill("Studio Street");
  await address.getByRole("button", { name: "Save address" }).click();
  await address.waitFor({ state: "hidden" });
  await guide.getByText("Create an invoice draft").waitFor();
  assert.equal(await invoiceSetup.count(), 0);
  await page.getByRole("button", { name: /^Filter by client:/ }).click();
  await page.getByRole("option", { name: /All clients/ }).click();
  await single.waitFor();
  assert.equal(await button("Bill from").count(), 0);
  await button("New invoice").click();
  await button("Back to invoices").waitFor();
  await page.locator(".notification-tray").waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
  console.log("Passed: onboarding answers, guidance, invoice setup, consent and privacy-scoped Umami events.");
} finally {
  await browser.close();
  await server.close();
}
