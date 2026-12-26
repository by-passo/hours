import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { chromium, type Page } from "playwright";
import { createServer } from "vite-plus";
import { empty } from "../packages/contracts/index.ts";
import { qwikClient } from "../packages/ui/build.ts";
import type { Member } from "../apps/web/src/settings.tsx";

// Disposable client-only server and synthetic records; never touch the local workspace.
const w: Member = {
  ...empty(),
  accountId: "test-owner",
  grants: [],
  activity: [],
  profile: { name: "Sample studio", currency: "USD" },
  issuer: { name: "Sample studio", zone: "UTC", prefix: "SAMPLE" },
  projects: [{ id: "p", client: null, name: "Personal", color: "#557755", budget: null, rates: [] }],
  entries: [
    {
      id: "running",
      project: "p",
      memo: "Planning",
      start: Math.floor(Date.now() / 1000) - 60,
      end: null,
      rate: null,
      billable: false,
      revision: 1
    }
  ],
  clients: [
    { id: "one", revision: 1, name: "New client", currency: "USD", address: "" },
    {
      id: "two",
      revision: 1,
      name: "Legacy client",
      currency: "EUR",
      country: "Narnia",
      address: "An old building\nSomewhere unusual"
    },
    {
      id: "three",
      revision: 1,
      name: "US client",
      currency: "USD",
      country: "United States",
      address: "8160 S State St\nMidvale, UT 84047\nUnited States"
    },
    { id: "four", revision: 1, name: "Brazil client", currency: "BRL", address: "" }
  ]
};
const server = await createServer({
  ...qwikClient,
  root: "apps/web",
  configFile: false,
  cacheDir: "node_modules/.vite-client-editor-test",
  envDir: false,
  envPrefix: [],
  server: { host: "127.0.0.1", port: 0, hmr: false, cors: false }
});
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  // Exercise a real scrollbar gutter, including on the folded sidebar.
  ignoreDefaultArgs: ["--hide-scrollbars"],
  args: ["--disable-features=OverlayScrollbar"]
});
const errors: string[] = [];
const screenshot = (page: Page, name: string) =>
  process.env.DELTA_SCRATCH_DIR ? page.screenshot({ path: `${process.env.DELTA_SCRATCH_DIR}/${name}.png` }) : undefined;

async function watchTheme(page: Page) {
  await page.evaluate(() => {
    const state = window as unknown as { themeTransitions: number; themeAnimation: string };
    state.themeTransitions = 0;
    state.themeAnimation = "";
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = ((update: ViewTransitionUpdateCallback) => {
      state.themeTransitions++;
      const transition = start(update);
      void transition.ready
        .then(() => {
          state.themeAnimation = getComputedStyle(
            document.documentElement,
            "::view-transition-new(root)"
          ).animationName;
        })
        .catch(() => {});
      return transition;
    }) as typeof document.startViewTransition;
  });
}

try {
  await server.listen();
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    colorScheme: "light",
    timezoneId: "America/Sao_Paulo",
    locale: "en-US"
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "geolocation", {
      get() {
        throw new Error("Client creation must not request location access");
      }
    });
  });
  page.setDefaultTimeout(5000);
  page.on("pageerror", (error) => errors.push(error.message));
  let requestCountry: string | undefined;
  await page.route("**/api/config", (route) => route.fulfill({ json: { clients: {}, country: requestCountry } }));
  await page.route("**/api/member", async (route) => {
    const command = route.request().postDataJSON();
    if (command.action === "create_client") {
      w.clients.push({ ...command.input, id: crypto.randomUUID(), revision: 1 });
    }
    if (command.action === "update_client") {
      const index = w.clients.findIndex((client) => client.id === command.input.id);
      const { enableBilling, ...profile } = command.input;
      if (!w.clients[index].currency && profile.currency) assert.equal(enableBilling, true);
      w.clients[index] = { ...profile, revision: profile.revision + 1 };
    }
    if (command.action === "set_theme") w.theme = { mode: command.input.mode, revision: w.theme.revision + 1 };
    await route.fulfill({ json: w });
  });
  const postalRequests: string[] = [];
  let releaseSlow = () => {};
  let notifySlow = () => {};
  const slowStarted = new Promise<void>((resolve) => (notifySlow = resolve));
  const slowGate = new Promise<void>((resolve) => (releaseSlow = resolve));
  await page.route("https://api.zippopotam.us/**", async (route) => {
    const url = route.request().url();
    postalRequests.push(url);
    assert.equal(route.request().headers().referer, undefined);
    if (url.endsWith("/11111")) {
      notifySlow();
      await slowGate;
    }
    const places = url.endsWith("/33333")
      ? [
          { "place name": "One", "state abbreviation": "UT" },
          { "place name": "Two", "state abbreviation": "UT" }
        ]
      : [
          {
            "place name": url.endsWith("/11111") ? "Old city" : url.endsWith("/22222") ? "Current city" : "Midvale",
            "state abbreviation": "UT"
          }
        ];
    try {
      await route.fulfill({ json: { places } });
    } catch {
      // A changed postal code aborts the earlier request.
    }
  });
  await page.route("https://viacep.com.br/**", (route) =>
    route.fulfill({
      json: {
        logradouro: "Praça da Sé",
        bairro: "Sé",
        localidade: "São Paulo",
        uf: "SP"
      }
    })
  );
  const origin = server.resolvedUrls!.local[0];
  await page.goto(`${origin}clients`);
  assert.equal(await page.title(), "[L] Passo Hours");
  const nav = page.getByRole("navigation", { name: "Workspace" });
  const clientsLink = nav.getByRole("button", { name: "Clients", exact: true });
  const reportsLink = nav.getByRole("button", { name: "Reports", exact: true });
  await clientsLink.waitFor();
  const linkStyle = (name: "Clients" | "Reports") =>
    nav.getByRole("button", { name, exact: true }).evaluate((el) => ({
      weight: getComputedStyle(el).fontWeight,
      marker: getComputedStyle(el).getPropertyValue("--nav-current").trim(),
      transition: getComputedStyle(el).transitionProperty
    }));
  await reportsLink.hover();
  assert.deepEqual(await linkStyle("Reports"), {
    weight: "550",
    marker: "0%",
    transition: "--ui-hover, --nav-current, font-weight"
  });
  assert.equal((await linkStyle("Clients")).weight, "650");

  const card = (name: string) => page.getByRole("region", { name, exact: true });
  const newClient = page.getByRole("button", { name: "New client", exact: true });
  const bill = page.getByRole("switch", { name: "Bill this client" });
  const details = page.getByRole("group", { name: "Billing details" });
  const name = page.getByLabel("Company or client name");
  await newClient.click();
  await name.fill("Community work");
  assert(!(await bill.isChecked()));
  assert(!(await details.isVisible()));
  const switchColor = () => bill.evaluate((el) => getComputedStyle(el).backgroundColor);
  const off = await switchColor();
  await screenshot(page, "client-simple");
  await bill.press("Space");
  await details.getByRole("button", { name: "Country: Brazil" }).waitFor();
  assert.notEqual(await switchColor(), off);
  await details.getByLabel("Billing contact name").fill("Accounts payable");
  await details.getByLabel("Billing email").fill("invalid");
  await details.getByLabel("Street address").fill("Sample street");
  await details.getByRole("button", { name: "Country: Brazil" }).click();
  await page.getByRole("combobox", { name: "Search countries" }).fill("Portugal");
  await page.getByRole("option", { name: "Portugal", exact: true }).click();
  await bill.uncheck();
  await bill.check();
  await details.getByRole("button", { name: "Country: Portugal" }).waitFor();
  assert.equal(await details.getByLabel("Billing email").inputValue(), "invalid");
  await bill.uncheck();
  await page.getByRole("button", { name: "Create client" }).click();
  const community = card("Community work");
  await community.getByText("Non-billable").waitFor();
  assert.deepEqual(w.clients.at(-1), {
    id: w.clients.at(-1)!.id,
    revision: 1,
    name: "Community work",
    currency: null,
    address: ""
  });
  assert.equal(await community.getByText("Add billing address").count(), 0);
  await community.getByRole("button", { name: "Edit Community work" }).click();
  await bill.check();
  await details.getByRole("button", { name: "Country: Brazil" }).waitFor();
  await details.getByRole("button", { name: "Country: Brazil" }).click();
  await page.getByRole("option", { name: "Not set", exact: true }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await community.getByText("USD", { exact: true }).waitFor();
  assert.equal(w.clients.at(-1)?.country, undefined);
  requestCountry = "GB";
  await page.reload();
  await newClient.click();
  await name.fill("Design studio");
  await bill.check();
  await details.getByRole("button", { name: "Country: United Kingdom" }).waitFor();
  await details.getByLabel("Billing contact name").fill("Finance team");
  await details.getByLabel("Billing email").fill("finance@example.test");
  await screenshot(page, "client-billing");
  await page.setViewportSize({ width: 360, height: 745 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.locator("html[data-system-theme=dark]").waitFor();
  await page.evaluate(() => document.activeViewTransition?.finished);
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await screenshot(page, "client-billing-narrow");
  await page.getByRole("button", { name: "Create client" }).click();
  await card("Design studio").getByText("United Kingdom · USD").waitFor();
  assert.equal(w.clients.at(-1)?.address, "");
  assert.equal(w.clients.at(-1)?.contact, "Finance team");
  assert.equal(w.clients.at(-1)?.email, "finance@example.test");
  assert.deepEqual(w.clients.at(-1)?.methods, ["Manual instructions"]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: "light" });
  await card("New client").getByRole("button", { name: "Add billing address" }).click();
  await page.getByRole("button", { name: "Country: Select country" }).waitFor();
  const street = page.getByLabel("Street address", { exact: true });
  await street.waitFor();
  await street.pressSequentially("8160 S State St", { delay: 20 });
  assert.equal(await street.inputValue(), "8160 S State St");
  await page.getByRole("button", { name: /^Country:/ }).click();
  const search = page.getByRole("combobox", { name: "Search countries" });
  await search.fill("uni");
  const list = page.getByRole("listbox", { name: "Countries" });
  await list.getByRole("option", { name: "United States", exact: true }).click();
  await page.getByRole("button", { name: "Country: United States" }).waitFor();
  assert.equal(postalRequests.length, 0, "Selecting a country must not look up an empty code");
  await page.getByRole("button", { name: "Country: United States" }).click();
  await search.fill("uni");
  const selected = list.getByRole("option", { name: "United States", exact: true });
  assert.equal(await selected.getAttribute("aria-selected"), "true");
  assert.equal(await list.getByRole("option").first().getAttribute("aria-selected"), "false");
  const geometry = await selected.evaluate((el) => {
    const tick = el.querySelector(".choice-check")!.getBoundingClientRect();
    const name = el.querySelector(".picker-name")!.getBoundingClientRect();
    return { tick: tick.x, name: name.x, shadow: getComputedStyle(el).boxShadow };
  });
  assert(geometry.tick < geometry.name && geometry.shadow === "none");
  const checkArtwork = await selected.locator(".choice-check .ph").evaluate(async (el) => {
    const uri = getComputedStyle(el).maskImage.match(/^url\(["']?(.*?)["']?\)$/)?.[1];
    return uri ? (await fetch(uri)).text() : "";
  });
  assert(checkArtwork.includes("M229.66") && !checkArtwork.includes("opacity="), "Picker must use the regular check");
  await search.press("Escape");
  const zip = page.getByLabel("ZIP / postal code");
  await zip.fill("84047-1234");
  await zip.press("Tab");
  await page.getByText(/Suggested Midvale, UT/).waitFor();
  await screenshot(page, "client-editor");
  assert.equal(await page.getByLabel("City", { exact: true }).inputValue(), "Midvale");
  assert.equal(await page.getByLabel("State / province / region").inputValue(), "UT");
  assert.equal(await street.inputValue(), "8160 S State St");
  assert.deepEqual(postalRequests, ["https://api.zippopotam.us/us/84047"]);
  await page.getByRole("combobox", { name: "When is payment due?" }).click();
  await page.getByRole("option", { name: "Custom…" }).click();
  await page.getByLabel("Days from issue date").fill("20");
  const checkboxArtwork = await page
    .locator('input[name="methods"]')
    .first()
    .evaluate(async (el) => {
      const uri = getComputedStyle(el, "::after").maskImage.match(/^url\(["']?(.*?)["']?\)$/)?.[1];
      return uri ? (await fetch(uri)).text() : "";
    });
  assert(checkboxArtwork.includes("M229.66"), "Checkboxes must use the regular check");
  await page.getByRole("button", { name: "Save changes" }).click();
  await card("New client").getByText("Due 20 days after issue", { exact: false }).waitFor();
  assert.equal(w.clients[0].address, "8160 S State St\nMidvale, UT 84047-1234\nUnited States");
  assert.equal(w.clients[0].billingAddress?.postalCode, "84047-1234");
  await page.reload();
  await card("New client").getByRole("button", { name: "Edit New client" }).click();
  assert.equal(await street.inputValue(), "8160 S State St");
  assert.equal(await page.getByLabel("Days from issue date").inputValue(), "20");
  await page.getByLabel("City", { exact: true }).fill("Owner’s city");
  await zip.fill("90210");
  await zip.press("Tab");
  await page.getByText(/Existing fields weren’t changed/).waitFor();
  assert.equal(await page.getByLabel("City", { exact: true }).inputValue(), "Owner’s city");
  await page.getByLabel("City", { exact: true }).fill("");
  await zip.fill("11111");
  await zip.press("Tab");
  await slowStarted;
  await zip.fill("22222");
  await zip.press("Tab");
  await page.getByText(/Suggested Current city, UT/).waitFor();
  releaseSlow();
  assert.equal(await page.getByLabel("City", { exact: true }).inputValue(), "Current city");
  await page.getByLabel("City", { exact: true }).fill("");
  await zip.fill("33333");
  await zip.press("Tab");
  await page.getByText("This postal code matches more than one place. Choose the city.").waitFor();
  await page.getByRole("combobox", { name: "Choose a city" }).click();
  await page.getByRole("option", { name: "Two, UT" }).click();
  assert.equal(await page.getByLabel("City", { exact: true }).inputValue(), "Two");
  const countBeforeManual = postalRequests.length;
  await zip.fill("44444");
  await page.getByRole("checkbox", { name: "Suggest an address from this code" }).uncheck();
  await page.waitForTimeout(250);
  await zip.press("Tab");
  assert.equal(postalRequests.length, countBeforeManual, "Manual entry must not contact a lookup provider");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();

  await card("Brazil client").getByRole("button", { name: "Add billing address" }).click();
  await page.getByRole("button", { name: /^Country:/ }).click();
  await search.fill("brasil");
  await list.getByRole("option", { name: "Brazil", exact: true }).click();
  await page.getByLabel("ZIP / postal code").fill("01001-000");
  await page.getByLabel("ZIP / postal code").press("Tab");
  await page.getByText(/Suggested São Paulo, SP/).waitFor();
  assert.equal(await street.inputValue(), "Praça da Sé");
  assert.equal(await page.getByLabel("District / neighborhood").inputValue(), "Sé");
  await street.fill("Praça da Sé, 100");
  await page.getByRole("button", { name: "Save changes" }).click();
  await card("Brazil client")
    .getByText(/Praça da Sé, 100/)
    .waitFor();
  assert.equal(w.clients[3].address, "Praça da Sé, 100\nSé\nSão Paulo, SP 01001-000\nBrazil");

  await card("Legacy client").getByRole("button", { name: "Edit Legacy client" }).click();
  assert.equal(await page.getByLabel("Existing billing address").inputValue(), "An old building\nSomewhere unusual");
  await page.getByLabel("Billing contact").fill("Another contact");
  await page.getByRole("button", { name: "Save changes" }).click();
  await card("Legacy client").getByText("Another contact").waitFor();
  assert.equal(w.clients[1].address, "An old building\nSomewhere unusual");
  assert.equal(w.clients[1].country, "Narnia");
  await card("Legacy client").getByRole("button", { name: "Edit Legacy client" }).click();
  await page.getByRole("button", { name: "Organize into fields" }).click();
  await page.getByRole("button", { name: "Keep existing address instead" }).click();
  assert.equal(await page.getByLabel("Existing billing address").inputValue(), "An old building\nSomewhere unusual");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await card("US client").getByRole("button", { name: "Edit US client" }).click();
  assert.equal(await street.inputValue(), "8160 S State St");
  assert.equal(await zip.inputValue(), "84047");
  await street.press("Control+b");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();

  // The scrollbar, including Settings, ends above the fixed account footer.
  await page.setViewportSize({ width: 1280, height: 360 });
  const sidebar = page.locator(".sidebar");
  const scroll = sidebar.locator(".sidebar-scroll");
  const stop = scroll.getByRole("button", { name: "Stop timer" });
  const settings = scroll.getByRole("button", { name: "Settings", exact: true });
  const owner = sidebar.locator(".workspace-owner");
  const profile = owner.getByRole("button", { name: "Profile settings" });
  const collapse = scroll.getByRole("button", { name: "Collapse sidebar", exact: true });
  const expand = scroll.getByRole("button", { name: "Expand sidebar", exact: true });
  const checkScroll = async (name: string) => {
    await scroll.evaluate((el) => (el.scrollTop = 0));
    assert(await scroll.evaluate((el) => el.scrollHeight > el.clientHeight && el.scrollWidth === el.clientWidth));
    assert(await sidebar.evaluate((el) => el.scrollHeight === el.clientHeight));
    const box = (await scroll.boundingBox())!;
    const footer = (await owner.boundingBox())!;
    const timer = (await stop.boundingBox())!;
    assert(timer.y >= box.y && timer.y + timer.height <= footer.y);
    assert(Math.abs(box.y + box.height - footer.y) < 1, "Scrollbar must end above the account");
    assert(Math.abs(footer.y + footer.height - page.viewportSize()!.height) < 1, "Account must stay at the bottom");
    assert(await profile.isVisible());
    assert.equal(await owner.evaluate((el) => getComputedStyle(el, "::before").backgroundImage), "none");
    assert.equal(await owner.evaluate((el) => getComputedStyle(el).borderTopStyle), "solid");
    assert.notEqual(await owner.evaluate((el) => getComputedStyle(el).borderTopColor), "rgba(0, 0, 0, 0)");
    await scroll.hover();
    await page.mouse.wheel(0, 90);
    await page.waitForFunction(() => document.querySelector(".sidebar-scroll")!.scrollTop > 0);
    assert.deepEqual(await owner.boundingBox(), footer);
    await screenshot(page, `${name}-scrolling`);
    await scroll.evaluate((el) => (el.scrollTop = el.scrollHeight));
    const link = (await settings.boundingBox())!;
    assert(link.y >= box.y && link.y + link.height < footer.y);
    assert.deepEqual(await owner.boundingBox(), footer);
    await screenshot(page, `${name}-bottom`);
    await settings.press("Tab");
    assert(await profile.evaluate((el) => el.matches(":focus-visible")));
  };

  assert.equal(await sidebar.getAttribute("data-folded"), "false", "Leave Ctrl+B to text editors");
  assert.equal(await collapse.getAttribute("aria-keyshortcuts"), "Control+B");
  assert.equal(await collapse.getAttribute("aria-expanded"), "true");
  await collapse.hover();
  const hint = page.getByRole("tooltip", { name: "Collapse sidebar (Ctrl+B)" });
  await hint.waitFor();
  const toggle = (await collapse.boundingBox())!;
  assert((await hint.boundingBox())!.x >= toggle.x + toggle.width, "The shortcut hint must not cover the timer");
  await page.keyboard.press("Escape");
  await checkScroll("sidebar");

  // Toggle from the main content, even when the toggle itself is scrolled out of view.
  const editClient = card("US client").getByRole("button", { name: "Edit US client" });
  await editClient.focus();
  await page.keyboard.press("Control+Shift+b");
  await page.keyboard.down("Control");
  await page.keyboard.down("b");
  await expand.waitFor();
  await page.keyboard.down("b"); // Auto-repeat must not toggle back.
  await page.keyboard.up("b");
  await page.keyboard.up("Control");
  assert(await editClient.evaluate((el) => document.activeElement === el));
  assert.equal(await expand.getAttribute("aria-expanded"), "false");
  assert((await sidebar.boundingBox())!.width < 100);
  await checkScroll("sidebar-folded");

  // Simulate a new session: the choice must outlive both the page and session storage.
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await expand.waitFor();
  await page.keyboard.press("Control+b");
  await collapse.waitFor();
  await page.reload();
  await collapse.click();
  await expand.waitFor();

  await page.setViewportSize({ width: 390, height: 820 });
  await page.reload();
  await settings.waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  assert(await expand.isHidden());
  assert(await settings.isVisible());
  assert(await clientsLink.getByText("Clients").isVisible());
  await page.keyboard.press("Control+b");
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await screenshot(page, "sidebar-mobile");

  await page.setViewportSize({ width: 1280, height: 800 });
  await expand.waitFor();

  // A second account starts expanded and can reopen its idle timer without changing the first account.
  const originalAccount = w.accountId;
  w.accountId = "another-owner";
  w.entries = [];
  await page.reload();
  await collapse.click();
  await expand.waitFor();
  await page.reload();
  await scroll.getByRole("button", { name: "Expand to start tracking" }).click();
  await collapse.waitFor();
  await page.reload();
  await collapse.waitFor();
  w.accountId = originalAccount;
  await page.reload();
  await expand.click();
  await collapse.waitFor();
  await page.reload();
  await collapse.waitFor();
  await profile.click();
  await page.getByRole("heading", { name: "Your profile" }).waitFor();
  await watchTheme(page);
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await page.locator("html[data-theme=dark]").waitFor();
  await page.waitForFunction(() => (window as unknown as { themeAnimation: string }).themeAnimation === "theme-reveal");
  await page.getByRole("button", { name: "System", exact: true }).click();
  await page.locator("html[data-theme=system]").waitFor();
  const beforeSystem = await page.evaluate(() => (window as unknown as { themeTransitions: number }).themeTransitions);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.locator("html[data-system-theme=dark]").waitFor();
  assert(
    (await page.evaluate(() => (window as unknown as { themeTransitions: number }).themeTransitions)) > beforeSystem
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  const beforeReduced = await page.evaluate(() => (window as unknown as { themeTransitions: number }).themeTransitions);
  await page.getByRole("button", { name: "Light", exact: true }).click();
  await page.locator("html[data-theme=light]").waitFor();
  assert.equal(
    await page.evaluate(() => (window as unknown as { themeTransitions: number }).themeTransitions),
    beforeReduced
  );
  // Block reads and writes: folding still works in memory.
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Storage unavailable", "SecurityError");
      }
    });
  });
  await page.reload();
  await collapse.click();
  await expand.waitFor();
  await page.keyboard.press("Control+b");
  await collapse.waitFor();
  console.log("Passed: client editing, legacy preservation, postal suggestions, picker, sidebar and web theme.");
} finally {
  await browser.close();
  await server.close();
}

// Verify the shared transition in the packaged MV3 side panel, not just a web mock.
const mode = process.env.EXTENSION_MODE === "chrome-mv3-dev" ? "chrome-mv3-dev" : "chrome-mv3";
const extension = resolve(`apps/extension/.output/${mode}`);
const id = createHash("sha256")
  .update(extension)
  .digest("hex")
  .slice(0, 32)
  .replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
const popupBrowser = await chromium.launchPersistentContext("", {
  // The native side panel requires full Chromium, not Playwright's headless shell.
  channel: "chromium",
  executablePath: process.env.CHROMIUM_PATH,
  // Test-only CDP action emulation, in a disposable browser profile.
  args: [
    `--disable-extensions-except=${extension}`,
    `--load-extension=${extension}`,
    "--enable-unsafe-extension-debugging"
  ]
});
try {
  const popup = await popupBrowser.newPage();
  popup.setDefaultTimeout(5000);
  popup.on("pageerror", (error) => errors.push(error.message));
  await popup.emulateMedia({ colorScheme: "light" });
  await popup.goto(`chrome-extension://${id}/sidepanel.html`);
  assert.equal(await popup.title(), mode === "chrome-mv3-dev" ? "[L] Passo Hours" : "Passo Hours");
  await popup.getByRole("button", { name: "Dark", exact: true }).waitFor();
  const manifest = await popup.evaluate(() =>
    (
      window as unknown as { chrome: { runtime: { getManifest(): Record<string, unknown> } } }
    ).chrome.runtime.getManifest()
  );
  if (mode === "chrome-mv3") {
    assert.deepEqual(manifest.permissions, ["sidePanel"]);
    assert.equal(manifest.host_permissions, undefined);
  } else {
    assert((manifest.permissions as string[]).includes("sidePanel"));
  }
  assert.equal(manifest.content_scripts, undefined);
  assert.deepEqual(manifest.side_panel, { default_path: "sidepanel.html" });
  await popup.waitForFunction(async () => {
    const api = (
      window as unknown as {
        chrome: { sidePanel: { getPanelBehavior(): Promise<{ openPanelOnActionClick: boolean }> } };
      }
    ).chrome;
    return (await api.sidePanel.getPanelBehavior()).openPanelOnActionClick;
  });
  await watchTheme(popup);
  await popup.getByRole("button", { name: "Dark", exact: true }).click();
  await popup.locator("html[data-theme=dark]").waitFor();
  await popup.waitForFunction(
    () => (window as unknown as { themeAnimation: string }).themeAnimation === "theme-reveal"
  );
  await popup.getByRole("button", { name: "System", exact: true }).click();
  await popup.locator("html[data-theme=system]").waitFor();
  await popup.emulateMedia({ colorScheme: "dark" });
  await popup.locator("html[data-system-theme=dark]").waitFor();

  // Trigger the real toolbar action on an unrelated tab. Chrome exposes
  // the native panel to CDP but not to Playwright's page list.
  const site = await popupBrowser.newPage();
  await site.goto("data:text/html,<title>Target page</title><p>Page unchanged</p>");
  await site.bringToFront();
  const cdp = await popupBrowser.browser()!.newBrowserCDPSession();
  const tabs = (await cdp.send("Target.getTargets", { filter: [{ type: "tab" }] })).targetInfos;
  const targetTab = tabs.find((target) => target.url === site.url());
  assert(targetTab, "Expected the unrelated browser tab");
  const known = new Set((await cdp.send("Target.getTargets")).targetInfos.map((target) => target.targetId));
  await cdp.send("Target.setDiscoverTargets", { discover: true });
  const opened = new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Chrome did not expose the side panel target")), 5000);
    const select = ({ targetInfo }: { targetInfo: { targetId: string; url: string } }) => {
      if (known.has(targetInfo.targetId) || !targetInfo.url.startsWith(`chrome-extension://${id}/`)) return;
      clearTimeout(timeout);
      resolve(targetInfo.targetId);
    };
    cdp.on("Target.targetCreated", select);
    cdp.on("Target.targetInfoChanged", select);
  });
  const side = await popup.evaluate(async () => {
    const api = (
      window as unknown as {
        chrome: {
          sidePanel: { getLayout(): Promise<{ side: string }> };
        };
      }
    ).chrome;
    return (await api.sidePanel.getLayout()).side;
  });
  assert.equal(side, "right", "A fresh Chrome profile should use the right-side default");
  await (cdp.send as (method: string, params: object) => Promise<unknown>)("Extensions.triggerAction", {
    id,
    targetId: targetTab.targetId
  });
  const popupTarget = await opened;
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: popupTarget, flatten: false });
  const measurement = new Promise<string>((resolve) =>
    cdp.on("Target.receivedMessageFromTarget", (event) => {
      if (event.sessionId !== sessionId) return;
      const message = JSON.parse(event.message);
      if (message.id === 11) resolve(message.result.result.value);
    })
  );
  await cdp.send("Target.sendMessageToTarget", {
    sessionId,
    message: JSON.stringify({
      id: 11,
      method: "Runtime.evaluate",
      params: {
        expression:
          "(async () => {if (!document.body) await new Promise(r => addEventListener('DOMContentLoaded', r, {once:true})); await new Promise((resolve,reject) => {const timer=setTimeout(() => reject(Error('Side panel did not receive a viewport')),3000); const check=() => {if(innerWidth>=280 && innerHeight>0){clearTimeout(timer);removeEventListener('resize',check);resolve()}};addEventListener('resize',check);check()}); return JSON.stringify({width:innerWidth,height:innerHeight,bodyWidth:document.body.clientWidth,bodyHeight:document.body.clientHeight})})()",
        returnByValue: true,
        awaitPromise: true
      }
    })
  });
  const dimensions = JSON.parse(await measurement);
  assert(
    dimensions.width >= 280 && dimensions.width <= 800,
    `Unexpected native panel size: ${JSON.stringify(dimensions)}`
  );
  assert.equal(dimensions.bodyWidth, dimensions.width);
  assert.equal(dimensions.bodyHeight, dimensions.height);
  assert(dimensions.height >= 480);
  const other = await popupBrowser.newPage();
  await other.goto("data:text/html,<title>Unrelated page</title><p>Page unchanged</p>");
  await other.bringToFront();
  assert((await cdp.send("Target.getTargets")).targetInfos.some((target) => target.targetId === popupTarget));
  assert.equal(await other.locator("p").innerText(), "Page unchanged");
  assert.equal(await site.locator("p").innerText(), "Page unchanged");
  await other.close();
  await cdp.send("Target.closeTarget", { targetId: popupTarget });
  await site.close();

  await popup.setViewportSize({ width: 420, height: 720 });
  const requested: { from: number; until: number }[] = [];
  let legacyPermission = false;
  let denseHistory = false;
  let releaseInitial = () => {};
  let notifyInitial = () => {};
  const started = new Promise<void>((resolve) => (notifyInitial = resolve));
  const gate = new Promise<void>((resolve) => (releaseInitial = resolve));
  await popup.route("https://fixture.invalid/api/extension", async (route) => {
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
    const { history } = route.request().postDataJSON();
    requested.push(history);
    const index = requested.length;
    if (index === 1) {
      notifyInitial();
      await gate;
    }
    if (index === 2) {
      await route.fulfill({ status: 503, headers: { "access-control-allow-origin": "*" } });
      return;
    }
    const start = history.until - 86_400 + 3600;
    await route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: {
        workspace: "Synthetic workspace",
        projects: [{ id: "p", name: "Project", color: "#557755", clientName: "Client", rates: [] }],
        entries: [
          {
            id: `entry-${index}`,
            project: "p",
            rate: null,
            start,
            end: start + 300,
            billable: false,
            revision: 1,
            memo: `Session ${index}`
          },
          ...(denseHistory
            ? Array.from({ length: 15 }, (_, i) => ({
                id: `dense-${i}`,
                project: "p",
                rate: null,
                start: history.from + 3600 + i * 600,
                end: history.from + 3900 + i * 600,
                billable: false,
                revision: 1,
                memo: `Dense session ${i}`
              }))
            : [])
        ],
        history: { ...history, hasEarlier: !legacyPermission && index < 4, canReadEarlier: !legacyPermission }
      }
    });
  });
  await popup.evaluate(() => {
    localStorage.server = "https://fixture.invalid";
    localStorage.device = "synthetic-device";
    localStorage.token = "synthetic-access";
  });
  await popup.reload();
  await started;
  await popup.getByText("Opening your workspace…").waitFor();
  const initialSize = await popup.locator("body").boundingBox();
  assert.deepEqual([initialSize!.width, initialSize!.height], [420, 720]);
  releaseInitial();
  const strip = popup.getByRole("group", { name: "Recent days" });
  await strip.waitFor();
  const finalSize = await popup.locator("body").boundingBox();
  assert.deepEqual([finalSize!.width, finalSize!.height], [420, 720], "Async loading changed the panel size");
  const dayButtons = strip.getByRole("button");
  assert.equal(await dayButtons.count(), 7);
  assert.match((await dayButtons.last().getAttribute("aria-label"))!, /^Today,/);
  const history = popup.getByRole("region", { name: "Entries by date" });
  await history.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await popup.getByText("Couldn’t load earlier days. Try again.").waitFor();
  await popup.getByRole("button", { name: "Retry", exact: true }).click();
  await popup.waitForFunction(() => document.querySelectorAll(".weekly-days section[data-day]").length === 14);
  assert.equal(requested[1].until, requested[0].from);
  assert.deepEqual(requested[2], requested[1], "Retry must fetch the same window");
  assert.match((await dayButtons.last().getAttribute("aria-label"))!, /^Today,/);
  await history.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await popup.waitForFunction(() => document.querySelectorAll(".weekly-days section[data-day]").length === 21);
  assert.equal(requested[3].until, requested[2].from);
  await popup.getByText("No earlier entries").waitFor();
  assert.match((await dayButtons.last().getAttribute("aria-label"))!, /^Today,/);
  await screenshot(popup, "popup-history");
  await popup.setViewportSize({ width: 320, height: 480 });
  const footer = (await popup.locator(".weekly > footer").boundingBox())!;
  assert(footer.x >= 0 && footer.x + footer.width <= 320 && footer.y + footer.height <= 480);
  await popup.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await popup.locator("#app > main").evaluate((el) => getComputedStyle(el).animationName), "none");
  legacyPermission = true;
  await popup.reload();
  await popup.getByText("Disconnect and reconnect to browse earlier history.").waitFor();
  assert.equal(await popup.getByRole("button", { name: "Load earlier days" }).count(), 0);
  await popup.setViewportSize({ width: 420, height: 720 });
  await dayButtons.first().click();
  assert.equal(await dayButtons.first().getAttribute("aria-pressed"), "true");
  const alignment = () =>
    history.evaluate((area) => {
      const last = Array.from(area.querySelectorAll<HTMLElement>("section[data-day]")).at(-1)!;
      return {
        distance: last.getBoundingClientRect().top - area.getBoundingClientRect().top,
        afterDay: area.scrollHeight - last.offsetTop - last.offsetHeight,
        scrollbar: getComputedStyle(area, "::-webkit-scrollbar").width,
        thumb: getComputedStyle(area, "::-webkit-scrollbar-thumb").borderRadius
      };
    });
  const shortDay = await alignment();
  assert(Math.abs(shortDay.distance) < 2, "A short last day must align with the top of the history viewport");
  assert(shortDay.afterDay > 100, "A short last day needs enough trailing space");
  assert.equal(shortDay.scrollbar, "10px");
  assert.equal(shortDay.thumb, "999px");
  await popup.emulateMedia({ colorScheme: "light" });
  await popup.locator("html[data-system-theme=light]").waitFor();
  assert.equal((await alignment()).scrollbar, "10px");
  denseHistory = true;
  await popup.reload();
  await popup.getByText("Disconnect and reconnect to browse earlier history.").waitFor();
  await dayButtons.first().click();
  const tallDay = await alignment();
  assert(Math.abs(tallDay.distance) < 2, "A tall last day must still align");
  assert(tallDay.afterDay < 100, "A tall last day should not gain unnecessary blank space");
  assert.deepEqual(errors, []);
  console.log(`Passed: ${mode} side panel, toolbar behavior, tab persistence, theme and paged history.`);
} finally {
  await popupBrowser.close();
}
