import assert from "node:assert/strict";
import { chromium, type Locator } from "playwright";
import { createServer } from "vite-plus";
import { empty } from "../packages/contracts/index.ts";
import { qwikClient } from "../packages/ui/build.ts";

const workspace = {
  ...empty(),
  accountId: "choice-test",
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
  assert.deepEqual(errors, []);
  console.log("Select and search picker: hover keeps the committed option and check in place until activation.");
} finally {
  await browser.close();
  await server.close();
}
