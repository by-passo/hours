import assert from "node:assert/strict";
import { chromium, type Locator } from "playwright";
import { createServer } from "vite-plus";
import { empty } from "../packages/contracts/index.ts";
import { qwikClient } from "../packages/ui/build.ts";

const workspace = {
  ...empty(),
  accountId: "choice-test",
  grants: [],
  activity: [],
  issuer: { name: "Example", prefix: "TEST", zone: "UTC" },
  clients: ["Acme", "Example"].map((name) => ({ id: crypto.randomUUID(), name, currency: "USD", address: "" }))
};
const server = await createServer({
  ...qwikClient,
  root: "apps/web",
  configFile: false,
  cacheDir: "node_modules/.vite-choice-test",
  envDir: false,
  envPrefix: [],
  server: { host: "127.0.0.1", port: 0, hmr: false, cors: false }
});
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  await server.listen();
  const page = await browser.newPage({ reducedMotion: "no-preference", colorScheme: "dark" });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/config", (route) => route.fulfill({ json: { clients: {} } }));
  await page.route("**/api/member", (route) => route.fulfill({ json: workspace }));
  const base = server.resolvedUrls!.local[0];
  const button = (name: string) => page.getByRole("button", { name, exact: true });

  async function checkHover(list: Locator, selected: string, targets: string[]) {
    const committed = list.getByRole("option", { name: selected, selected: true });
    const check = await committed.locator(".choice-check .ph").elementHandle();
    // Let the opening animation finish. Moving the cursor should not replay it
    // or replace the DOM node, even when the selected option's ID is "".
    await check.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));
    for (const name of targets) {
      const next = list.getByRole("option", { name, exact: true });
      await next.hover();
      await next.and(list.locator("[data-active]")).waitFor();
      assert.equal(await list.getByRole("option", { selected: true }).count(), 1);
      assert.equal(await committed.count(), 1);
      assert(
        await check.evaluate((el) => el.isConnected && getComputedStyle(el).opacity === "1"),
        `${selected} flashed`
      );
    }
  }

  await page.goto(`${base}clients`);
  await button("Edit Acme").click();
  const language = page.getByRole("combobox", { name: "Invoice language" });
  const options = page.getByRole("listbox", { name: "Invoice language" });
  await language.click();
  await checkHover(options, "Not set", ["English", "Português", "Not set", "Español"]);
  await language.press("Escape");
  assert.equal(await language.innerText(), "Not set");
  await language.click();
  await language.press("ArrowDown");
  await language.press("Enter");
  assert.equal(await language.innerText(), "English");
  await language.click();
  await checkHover(options, "English", ["Not set", "Deutsch"]);
  await options.getByRole("option", { name: "Not set" }).click();
  assert.equal(await language.innerText(), "Not set");

  await page.goto(`${base}tracker`);
  await button("Filter by client: All clients").click();
  const clients = page.getByRole("listbox", { name: "Clients" });
  await checkHover(clients, "All clients", ["Acme · USD", "Example · USD"]);
  await page.getByRole("combobox", { name: "Search clients" }).press("Enter");
  await button("Filter by client: Example · USD").waitFor();

  const add = button("Add client");
  await page.goto(`${base}settings/profile`);
  await button("Edit setup").click();
  await button("Continue").click();
  await button("Skip these questions").click();
  await button("Skip these questions").click();
  await page.getByRole("radio", { name: "Yes, for a client" }).check();
  await page
    .locator(".setup-project > .setup-reveal")
    .evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await button("Client: New client").click();
  await page.getByRole("option", { name: /Acme/ }).click();
  await button("Client: Acme").click();
  await page.getByRole("combobox", { name: "Search clients" }).fill("Unknown");
  await add.click();
  await page.getByLabel("Client name", { exact: true }).waitFor();

  const select = page.getByRole("combobox", { name: "Client", exact: true });
  const list = page.getByRole("listbox", { name: "Client", exact: true });
  workspace.clients = [];
  await page.goto(`${base}projects`);
  await button("New project").click();
  await select.click();
  await add.click();
  await page.getByLabel("Company or client name").waitFor();
  await button("Cancel").click();
  assert.equal(await select.innerText(), "Personal · No client");

  workspace.clients = Array.from({ length: 40 }, (_, i) => ({
    id: crypto.randomUUID(),
    name: `Customer ${i + 1}`,
    currency: "USD",
    address: ""
  }));
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto(`${base}projects`);
  await button("New project").click();
  await select.click();
  await list.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((anim) => anim.finished)));
  assert(await list.evaluate((el) => el.scrollHeight > el.clientHeight));
  await select.press("Home");
  assert(await list.evaluate((el) => el.scrollTop === 0));
  assert(await add.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight));
  if (process.env.DELTA_SCRATCH_DIR)
    await page.screenshot({ path: `${process.env.DELTA_SCRATCH_DIR}/project-select.png` });
  await select.press("Tab");
  assert(await add.evaluate((el) => el === document.activeElement));
  await add.press("Escape");
  await list.waitFor({ state: "hidden" });
  assert.equal(await select.innerText(), "Customer 40 · USD");
  await select.click();
  await select.press("Tab");
  await add.press("Tab");
  await list.waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
  console.log("Select and search picker: stable choices, keyboard and client actions passed.");
} finally {
  await browser.close();
  await server.close();
}
