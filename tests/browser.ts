import { chromium } from "playwright";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { createServer } from "vite-plus";
import { startSupabase } from "../apps/dev-cli/src/runtime/supabase.ts";
import { localWorkspace, localWorkspaceOrigins } from "../packages/contracts/local.ts";
import { checkClockify } from "./clockify-browser.ts";
import { emailCode } from "./otp-email.ts";
import { checkWorkspaceRestore } from "./workspace-restore-browser.ts";

// Exercise the hosted sign-in path with a disposable account, not the shared dev workspace.
const { env: local } = await startSupabase({ requireAuth: true });
const email = `hours-${crypto.randomUUID()}@example.test`;
const seenEmails = new Set<string>();
async function readCode(recipient: string) {
  const query = new URLSearchParams({ query: `to:${recipient}` });
  const response = await fetch(`${local.VITE_MAILPIT_URL}/api/v1/search?${query}`);
  const [message] = (await response.json()).messages;
  assert.ok(message, "Missing Passo Hours email in Mailpit");
  assert(!seenEmails.has(message.ID), "Expected a new sign-in email");
  seenEmails.add(message.ID);
  const mail = await fetch(`${local.VITE_MAILPIT_URL}/api/v1/message/${message.ID}`);
  const body = await mail.json();
  assert.equal(body.Subject, "Your Passo Hours verification code");
  assert(body.HTML?.includes("Passo Hours") && !body.HTML.includes("/auth/v1/verify"));
  const code = emailCode(body);
  assert.ok(
    code,
    body.HTML?.includes("Passo Hours")
      ? "Expected a six-digit code in the delivered Passo Hours email"
      : "Local Supabase did not deliver the configured Passo Hours template"
  );
  return code;
}

const path = resolve("apps/extension/.output/chrome-mv3");
const manifest = JSON.parse(await readFile(`${path}/manifest.json`, "utf8"));
assert.equal(manifest.manifest_version, 3);
for (const key of ["content_scripts", "host_permissions"]) assert.equal(manifest[key], undefined);
assert.deepEqual(manifest.permissions, ["sidePanel"]);
assert.equal(manifest.side_panel.default_path, "sidepanel.html");
assert.equal(manifest.action.default_popup, undefined);
const id = createHash("sha256")
  .update(path)
  .digest("hex")
  .slice(0, 32)
  .replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
const browser = await chromium.launchPersistentContext("", {
  channel: "chromium",
  executablePath: process.env.CHROMIUM_PATH,
  locale: "en-US",
  timezoneId: "Europe/London",
  args: [`--disable-extensions-except=${path}`, `--load-extension=${path}`]
});
browser.setDefaultTimeout(5000);
Object.assign(process.env, local);
const server = await createServer({ root: "apps/web" });
// Exercise the localhost alias through sign-in, pairing, and the client link.
const origin = localWorkspaceOrigins[1];
const page = await browser.newPage();
const popup = await browser.newPage();
await page.bringToFront();
const clientErrors: string[] = [];
for (const p of [page, popup]) {
  p.on("pageerror", (e) => clientErrors.push(e.message));
  p.on("console", (m) => {
    if (m.type() === "error") console.error(m.text().slice(0, 300));
  });
}
try {
  await server.listen();
  const unauthorized = await fetch(`${localWorkspace.origin}/api/member`, {
    method: "POST",
    headers: { Authorization: "Bearer invalid" },
    body: "{}"
  });
  assert.equal(unauthorized.status, 401);
  await page.goto(origin);
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.waitForURL(`${origin}/tracker`);
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByText("Continue with email").click();
  const otp = page.getByLabel("One-time code");
  await page.locator('input[autocomplete="one-time-code"]:focus').waitFor();
  assert.equal(await otp.getAttribute("inputmode"), "numeric");
  await otp.fill("012");
  assert.equal(await otp.evaluate((el: HTMLInputElement) => el.checkValidity()), false);
  await otp.fill(" 012345 ");
  assert.equal(await otp.evaluate((el: HTMLInputElement) => el.checkValidity()), true);
  await otp.fill(await readCode(email));
  await page.getByText("Verify", { exact: true }).click();
  await page.getByLabel("Workspace name").waitFor();
  assert.equal(await page.getByRole("button", { name: /skip|close/i }).count(), 0);
  // A host's heading rule must not put pale text on paper or dark text on dark.
  await page.addStyleTag({
    content: `body h1 {color:white;-webkit-text-fill-color:white}
      html[data-theme=dark] body h1 {color:black;-webkit-text-fill-color:black}`
  });
  const welcomeInk = () =>
    page.getByRole("heading", { level: 1 }).evaluate((el) => getComputedStyle(el).webkitTextFillColor);
  await page.emulateMedia({ colorScheme: "light" });
  assert.equal(await welcomeInk(), "rgb(38, 25, 14)");
  const dark = page.getByRole("button", { name: "Dark", exact: true });
  const tooltip = page.getByRole("tooltip", { name: "Dark", exact: true });
  assert.equal(await dark.getAttribute("title"), null);
  await dark.hover();
  await tooltip.waitFor();
  await tooltip.hover();
  await page.keyboard.press("Escape");
  await tooltip.waitFor({ state: "hidden" });
  await page.mouse.move(0, 0);
  await page.getByRole("button", { name: "System", exact: true }).focus();
  await page.keyboard.press("End");
  await tooltip.waitFor();
  await page.locator("html[data-theme=dark]").waitFor();
  assert.equal(await welcomeInk(), "rgb(250, 247, 241)");
  assert.equal(await dark.getAttribute("aria-pressed"), "true");
  await page.keyboard.press("Home");
  await page.locator("html[data-theme=system]").waitFor();
  await page.goto(`${origin}/import`);
  await page.getByRole("button", { name: "Continue to import" }).waitFor();
  assert.equal(await page.locator("input[type=file]").count(), 0);
  await page.goto(origin);
  const openTracker = page.getByRole("link", { name: "Open tracker" });
  await openTracker.waitFor();
  assert.equal(page.url(), origin + "/");
  await openTracker.click();
  await page.waitForURL(`${origin}/tracker`);
  async function typeField(label: string, text: string) {
    const input = page.getByLabel(label, { exact: true });
    await input.click();
    // fill() fires just one input event and misses a remount after the first key.
    await page.keyboard.type(text, { delay: 35 });
    assert.equal(await input.inputValue(), text);
    assert(await input.evaluate((el) => el === document.activeElement), `${label} lost focus`);
  }
  await typeField("Workspace name", "Passo works");
  const zone = page.locator('input[name="zone"]');
  const zoneButton = page.getByRole("button", { name: /time zone:/i });
  const search = page.getByRole("combobox", { name: "Search time zones" });
  async function chooseZone(query: string, match: string) {
    await zoneButton.click();
    await search.pressSequentially(query, { delay: 35 });
    const list = page.getByRole("listbox", { name: "Time zones" });
    await list.getByRole("option").first().filter({ hasText: match }).waitFor();
    assert.equal(await search.inputValue(), query);
    await search.press("Enter");
    await search.waitFor({ state: "hidden" });
  }
  assert.equal(await zone.inputValue(), "Europe/London");
  await chooseZone("sao paulo", "São Paulo, Brazil");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  async function skipQuestions() {
    await button("Skip these questions").click();
    await button("Skip these questions").click();
  }
  await button("Import from another platform").click();
  await skipQuestions();
  await page.getByRole("heading", { name: "Import from another platform" }).waitFor();
  for (const name of ["Harvest", "Toggl Track", "FreshBooks", "Hubstaff", "Upwork"]) {
    assert(await button(`${name} Planned`).isDisabled());
  }
  assert(await page.getByRole("button", { name: /^Clockify/ }).isEnabled());
  await button("Back").click();
  await button("Back").click();
  await button("Back").click();
  await button("Continue").waitFor();
  assert.equal(await page.getByLabel("Workspace name", { exact: true }).inputValue(), "Passo works");
  await button("Continue").click();
  await skipQuestions();
  await button("Skip project").click();
  await page.getByText("Skip for now").waitFor();
  await button("Back").click();
  await typeField("Project name", "Website");
  await page.getByRole("radio", { name: "No, just for me" }).check();
  assert.equal(await page.getByRole("textbox", { name: "Client name" }).count(), 0);
  await page.getByRole("radio", { name: "Yes, for a client" }).check();
  await typeField("Client name", "Example client");
  await page.setViewportSize({ width: 1100, height: 480 });
  const appearance = page.locator(".setup .appearance");
  const form = await page.locator(".setup-card").boundingBox();
  for (const top of [0, 1000]) {
    await page.evaluate((y) => window.scrollTo(0, y), top);
    const rect = await appearance.boundingBox();
    assert(rect && form && rect.x + rect.width < form.x && rect.height > rect.width);
    assert(Math.abs(rect.y + rect.height / 2 - 240) < 1, "Appearance should stay centered while scrolling");
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  const rate = page.getByLabel("Hourly rate", { exact: true });
  await typeField("Hourly rate", "1234.56");
  await rate.press("Tab");
  assert.equal(await rate.inputValue(), "1,234.56");
  const currencyButton = page.getByRole("button", { name: /^Currency:/ });
  async function changeCurrency(query: string, code: string) {
    await currencyButton.click();
    const search = page.getByRole("combobox", { name: "Search currencies" });
    await search.pressSequentially(query, { delay: 30 });
    const results = page.getByRole("listbox", { name: "Currencies" });
    await results.getByRole("option").first().filter({ hasText: code }).waitFor();
    await search.press("Enter");
    await search.waitFor({ state: "hidden" });
    assert.equal(await page.locator('input[name="currency"]').inputValue(), code);
  }
  await changeCurrency("brazil", "BRL");
  assert.equal(await rate.inputValue(), "1.234,56");
  await rate.fill("27,00");
  await changeCurrency("usd", "USD");
  assert.equal(await rate.inputValue(), "27.00");
  // An animated reveal must not crop keyboard focus at its fieldset edge.
  await rate.focus();
  assert(
    await rate.evaluate((el) => {
      const box = el.parentElement!;
      const css = getComputedStyle(box);
      const room = parseFloat(css.outlineWidth) + parseFloat(css.outlineOffset);
      const bounds = box.getBoundingClientRect();
      for (let outer = box.parentElement; outer; outer = outer.parentElement) {
        if (getComputedStyle(outer).overflowX === "visible") continue;
        const clip = outer.getBoundingClientRect();
        if (bounds.left - room < clip.left || bounds.right + room > clip.right) return false;
      }
      return css.outlineStyle !== "none";
    })
  );
  const billable = page.getByRole("switch", { name: "Billable by default" });
  await billable.uncheck();
  await page.getByLabel("Hourly rate").waitFor({ state: "hidden" });
  await billable.check();
  await page.getByRole("combobox", { name: "Billing cycle" }).click();
  await page.getByRole("option", { name: "Every 14 days" }).click();
  await page.getByLabel("First review date").fill("12/21/2026");
  await button("Review setup").click();
  await page.getByText("Every 14 days · 2026-12-21").waitFor();
  await page.getByText("Create project").waitFor();
  await button("Import from another platform").click();
  await page.getByRole("heading", { name: "Import from another platform" }).waitFor();
  await button("Back").click();
  await page.getByRole("heading", { name: "Review your setup" }).waitFor();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await button("Review setup").waitFor();
  assert.equal(await page.getByLabel("Hourly rate").inputValue(), "27.00");
  assert.equal(await page.getByLabel("First review date").inputValue(), "12/21/2026");
  assert.equal(await zone.inputValue(), "America/Sao_Paulo");
  await button("Review setup").click();
  await page.getByText("Create project").click();
  await page.getByText("Calendar", { exact: true }).waitFor();
  // Jump to the next week using only the keyboard. Choosing a date moves
  // the calendar anchor, not the user's selected Timesheet view.
  const weekPicker = page.getByRole("button", { name: /^Choose week:/ });
  const range = await weekPicker.textContent();
  await weekPicker.press("Enter");
  const dateGrid = page.getByRole("dialog", { name: "Choose week" }).getByRole("grid");
  await dateGrid.waitFor();
  assert.equal(await dateGrid.getByRole("gridcell", { selected: true }).count(), 7);
  await dateGrid.press("ArrowDown");
  await dateGrid.press("Enter");
  await dateGrid.waitFor({ state: "hidden" });
  assert.notEqual(await weekPicker.textContent(), range);
  assert.equal(await button("Calendar").getAttribute("aria-pressed"), "true");
  await button("Today").click();
  assert.equal(await weekPicker.textContent(), range);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByText(/Existing records can’t be overwritten/).waitFor();
  assert.equal(await button("Restore from JSON").count(), 0);
  assert.equal(await page.getByRole("navigation").getByRole("button", { name: "MCP" }).count(), 0);
  const owner = page.locator(".workspace-owner");
  await owner.getByText("Workspace owner", { exact: true }).click();
  await page.getByRole("heading", { name: "MCP & connected apps" }).waitFor();
  assert.equal(page.url(), `${origin}/settings/profile`);
  const avatar = await owner.locator(".avatar").boundingBox();
  assert(avatar && avatar.width === avatar.height);
  assert.equal(await owner.getByRole("button").count(), 2, "Profile and sign out must be separate controls");
  await page.getByText(email, { exact: true }).waitFor();
  assert.equal(await button("Replay onboarding").count(), 0);
  await button("Edit setup").click();
  const workspaceName = page.getByLabel("Workspace name", { exact: true });
  assert.equal(await workspaceName.inputValue(), "Passo works");
  await workspaceName.fill("Unsaved");
  await button("Light").click();
  await button("Cancel").click();
  await button("Edit setup").click();
  assert.equal(await workspaceName.inputValue(), "Passo works");
  assert.equal(await page.locator("html").getAttribute("data-theme"), "system");
  await workspaceName.fill("Passo studio");
  await button("Continue").click();
  await skipQuestions();
  const projectName = page.getByLabel("Project name", { exact: true });
  assert.equal(await projectName.inputValue(), "Website");
  assert.equal(await page.getByLabel("Client name", { exact: true }).inputValue(), "Example client");
  assert.equal(await rate.inputValue(), "27.00");
  await projectName.fill("Updated website");
  await rate.fill("33.50");
  await button("Review changes").click();
  await page.locator(".setup-preview del").filter({ hasText: "Website" }).waitFor();
  await button("Back").click();
  await button("Review changes").waitFor();
  assert.equal(await rate.inputValue(), "33.50");
  await button("Review changes").click();
  await button("Save changes").click();
  await button("Edit setup").waitFor();
  await page.reload();
  await button("Edit setup").click();
  assert.equal(await workspaceName.inputValue(), "Passo studio");
  await button("Continue").click();
  await skipQuestions();
  assert.equal(await projectName.inputValue(), "Updated website");
  assert.equal(await rate.inputValue(), "33.50");
  await button("Skip project").click();
  await button("Save changes").click();
  await button("Delete account").click();
  await page.getByLabel("Confirm your email").fill("other@example.test");
  await page.getByLabel("Type DELETE to confirm").fill("DELETE");
  await button("Permanently delete account").click();
  await page.getByRole("alert").filter({ hasText: "signed-in email" }).waitFor();
  await button("Cancel").click();
  await page.goto(`${origin}/connections`);
  await button("Edit setup").waitFor();
  await button("Workspace").click();
  await page.getByLabel("Your name or business name").waitFor();
  assert.equal(await page.getByLabel("Your name or business name").inputValue(), "Passo studio");
  assert.equal(await zone.inputValue(), "America/Sao_Paulo");
  await page.getByLabel("Your name or business name").fill("Passo works");
  await page
    .getByLabel("Invoice prefix")
    .filter({ hasText: /^PASSO$/ })
    .waitFor();
  await chooseZone("UTC", "UTC");
  const saved = page.waitForResponse(
    (res) => res.url() === `${origin}/api/member` && res.request().postDataJSON()?.action === "set_issuer"
  );
  await page.getByText("Save issuer").click();
  assert.ok((await saved).ok());
  assert.equal(await page.getByText("Create pairing token").count(), 0);
  await popup.bringToFront();
  await popup.goto(`chrome-extension://${id}/sidepanel.html`);
  const preload = await popup.locator("link[rel=preload][as=font]").getAttribute("href");
  assert.match(preload ?? "", /^\/assets\/bricolage-grotesque-latin-wght-normal-[\w-]+\.woff2$/);
  const font = await popup.locator(".logo").evaluate(async (el) => {
    const family = getComputedStyle(el).fontFamily;
    await document.fonts.ready;
    return { family, loaded: document.fonts.check('500 14px "Bricolage Grotesque Variable"', "Passo Hours") };
  });
  assert.match(font.family, /Bricolage Grotesque/);
  assert(font.loaded);
  assert.equal(await popup.locator(".appearance .ph").count(), 3);
  assert.equal(await popup.locator("[title]").count(), 0);
  const popupColors = () => popup.locator("html").evaluate((el) => getComputedStyle(el).backgroundColor);
  await popup.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await popup.locator('html[data-system-theme="dark"]').waitFor();
  assert.equal(await popupColors(), "rgb(17, 16, 15)");
  await popup.getByRole("button", { name: "Light", exact: true }).click();
  await popup.locator('html[data-theme="light"]').waitFor();
  assert.equal(await popupColors(), "rgb(248, 246, 242)");
  await popup.reload();
  await popup.locator('html[data-theme="light"]').waitFor();
  assert.equal(await popup.getByLabel("Pairing token").count(), 0);
  assert(!(await popup.getByLabel("Server address").isVisible()));
  const opened = browser.waitForEvent("page");
  await popup.getByRole("button", { name: "Connect to Passo Hours", exact: true }).click();
  const approve = await opened;
  await approve.getByRole("heading", { name: "Connect the extension?" }).waitFor();
  assert.equal(approve.url(), `${origin}/connect-extension`);
  await approve.getByText("Passo studio", { exact: true }).waitFor();
  const extensionIcon = approve.getByRole("button", { name: "Allow connection" }).locator(".ph");
  assert.equal(await extensionIcon.getAttribute("aria-hidden"), "true");
  const puzzle = await readFile(
    new URL(import.meta.resolve("@phosphor-icons/core/duotone/puzzle-piece-duotone.svg")),
    "utf8"
  );
  assert(
    await extensionIcon.evaluate((element, expected) => {
      const uri = getComputedStyle(element).maskImage.match(/^url\(["']?(.*?)["']?\)$/)?.[1];
      if (!uri?.startsWith("data:image/svg+xml")) return false;
      const comma = uri.indexOf(",");
      const markup = uri.slice(0, comma).endsWith(";base64")
        ? atob(uri.slice(comma + 1))
        : decodeURIComponent(uri.slice(comma + 1));
      const paths = (svg: string) =>
        Array.from(new DOMParser().parseFromString(svg, "image/svg+xml").querySelectorAll("path"), (path) => [
          path.getAttribute("d"),
          path.getAttribute("opacity")
        ]);
      return JSON.stringify(paths(markup)) === JSON.stringify(paths(expected));
    }, puzzle),
    "The extension approval should use the puzzle-piece icon, not the MCP plug"
  );
  // The global side panel stays alive while the owner approves in another tab.
  await approve.reload();
  await approve.getByRole("button", { name: "Allow connection" }).click();
  await approve.getByText("Connection approved").waitFor();
  await approve.close();
  await popup.getByLabel("Task", { exact: true }).fill("Private task");
  const strip = popup.getByRole("group", { name: "Recent days" });
  assert.equal(await strip.getByRole("button").count(), 7);
  await popup.getByRole("region", { name: "Entries by date" }).waitFor();
  assert.equal(await popup.locator(".weekly header small").innerText(), "Passo studio");
  assert.equal(await popup.getByRole("combobox", { name: "Project" }).innerText(), "Updated website");
  assert.equal(await popupColors(), "rgb(248, 246, 242)");
  await popup.getByRole("button", { name: "System", exact: true }).click();
  await popup.locator('html[data-theme="system"]').waitFor();
  assert.equal(await popupColors(), "rgb(17, 16, 15)");
  await popup.emulateMedia({ colorScheme: "light" });
  await popup.locator('html[data-system-theme="light"]').waitFor();
  assert.equal(await popupColors(), "rgb(248, 246, 242)");
  await popup.getByRole("button", { name: "Dark", exact: true }).click();
  await popup.locator('html[data-theme="dark"]').waitFor();
  assert.equal(await popupColors(), "rgb(17, 16, 15)");
  const popupRate = popup.getByRole("combobox", { name: "Rate" });
  await popupRate.click();
  const rates = popup.getByRole("listbox", { name: "Rate" });
  await rates.waitFor();
  assert(!/[$€£]/.test(await rates.innerText()));
  await popupRate.press("End");
  await popupRate.press("Enter");
  await rates.waitFor({ state: "hidden" });
  await popupRate.click();
  await popupRate.press("Home");
  await popupRate.press("Enter");
  await rates.waitFor({ state: "hidden" });
  assert.equal(await popup.locator("select").count(), 0);
  await popup.getByRole("button", { name: "Start timer" }).click();
  await popup.getByRole("button", { name: "Stop timer" }).waitFor();
  await popup.reload();
  await popup.getByRole("button", { name: "Stop timer" }).waitFor();
  assert.equal(await popupColors(), "rgb(17, 16, 15)");
  assert.equal(await popup.getByRole("button", { name: "Disconnect" }).count(), 1);
  await page.bringToFront();
  await page.goto(`${origin}/tracker`);
  await page
    .locator("time")
    .filter({ hasText: /00:00:0[2-9]/ })
    .waitFor();
  assert.equal(await page.locator("html").getAttribute("data-theme"), "system");
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await page.locator('.sidebar[data-folded="true"]').waitFor();
  assert((await page.locator(".sidebar").boundingBox())!.width < 100);
  // The collapsed brand and the expand action occupy a single row.
  const heading = await page.locator(".sidebar-heading").boundingBox();
  const expand = button("Expand sidebar");
  const action = await expand.boundingBox();
  assert(heading && action && Math.abs(heading.y + heading.height / 2 - action.y - action.height / 2) < 8);
  await page.getByRole("navigation").getByRole("button", { name: "Invoices" }).hover();
  await page.getByRole("tooltip", { name: "Invoices", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Stop timer" }).click();
  await expand.click();
  // Escape belongs to the topmost control, not the entry behind the date picker.
  await page.locator(".work-event").first().press("Enter");
  const selectedEntry = page.getByRole("region", { name: "Selected entry" });
  await selectedEntry.waitFor();
  await weekPicker.click();
  await dateGrid.press("Escape");
  await dateGrid.waitFor({ state: "hidden" });
  assert(await selectedEntry.isVisible());
  await button("Close entry").click();
  await page.getByRole("button", { name: "Day", exact: true }).click();
  await page.getByRole("button", { name: "Resume" }).waitFor();
  await page.getByRole("button", { name: /^Choose day:/ }).click();
  await page.getByRole("dialog", { name: "Choose day" }).getByRole("grid").press("ArrowRight");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Resume" }).waitFor();
  const nav = page.getByRole("navigation");
  await nav.getByRole("button", { name: "Clients" }).click();
  const card = page.getByRole("region", { name: "Example client", exact: true });
  await card.getByRole("button", { name: "Edit Example client" }).click();
  await page.getByLabel("Street address").fill("Example address");
  await page.getByLabel("Billing contact").fill("Private billing contact");
  await page.getByRole("combobox", { name: "When is payment due?" }).click();
  await page.getByRole("option", { name: "Custom…" }).click();
  await page.getByLabel("Days from issue date").fill("20");
  await button("Save changes").click();
  await card.getByText("Private billing contact").waitFor();
  await card.getByRole("button", { name: "Project", exact: true }).click();
  assert.equal(await page.getByRole("combobox", { name: "Client" }).innerText(), "Example client · USD");
  await page.getByRole("combobox", { name: "Billing cycle" }).waitFor();
  await button("Cancel").click();
  await card.waitFor();
  assert.equal(await card.getByRole("button", { name: /Billing cycle/i }).count(), 0);
  await card.getByRole("button", { name: "Updated website", exact: true }).click();
  await button("Edit billing cycle: Every 14 days").click();
  await page.getByRole("heading", { name: "Edit project" }).waitFor();
  const firstReview = page.getByLabel("First review date");
  assert.equal(await firstReview.inputValue(), "12/21/2026");
  await firstReview.fill("12/24/2026");
  await button("Save changes").click();
  await button("Edit project").click();
  assert.equal(await firstReview.inputValue(), "12/24/2026");
  await page.getByRole("combobox", { name: "Billing cycle" }).click();
  await page.getByRole("option", { name: "Monthly · 1st" }).click();
  assert.equal(await firstReview.count(), 0);
  await page.getByLabel("Budget in hours").fill("80");
  await page.getByLabel(/Private cost per hour/).fill("10");
  await button("Save changes").click();
  await button("Edit project").waitFor();
  await button("Hours per month").click();
  assert.equal(await page.getByRole("combobox", { name: "Billing cycle" }).count(), 0);
  await page.reload();
  await page.getByText("Est. internal cost", { exact: true }).waitFor();
  await button("Edit billing cycle: Monthly · 1st").waitFor();
  await nav.getByRole("button", { name: "Clients" }).click();
  await card.getByText("Private billing contact").waitFor();
  assert.equal(await card.getByText("Monthly · 1st").count(), 0);
  await card.getByRole("button", { name: "Invoices" }).click();
  await page.getByRole("button", { name: "Filter by client: Example client · USD" }).waitFor();
  const invoiceSetup = page.getByRole("region", { name: "Invoice setup" });
  await invoiceSetup.getByRole("button", { name: "Bill from" }).click();
  const billing = page.getByRole("dialog", { name: /Bill from/ });
  await billing.getByLabel("Street address").fill("Business details");
  await button("Save address").click();
  await billing.waitFor({ state: "hidden" });
  await invoiceSetup.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "New invoice" }).click();
  await button("This month").waitFor();
  const description = page.getByLabel("Public description", { exact: true });
  await description.fill("Review · ");
  await description.press("Control+End");
  await button("Insert project").click();
  await page.getByText("Draft saved", { exact: true }).waitFor();
  await page.reload();
  await button("Set payment").click();
  await button("Edit bill to").getByText("Example address").waitFor();
  await button("Edit bill from").getByText("Business details").waitFor();
  await page.getByRole("combobox", { name: "Due date" }).getByText("20 days from today").waitFor();
  await page.getByLabel("Payment instructions", { exact: true }).fill("Transfer");
  await page.getByRole("combobox", { name: "Due date" }).click();
  await page.getByRole("option", { name: "30 days from today" }).click();
  await button("Back to invoices").click();
  await button("Review draft").click();
  await button("Edit draft").click();
  await description.locator("[data-field=project]").waitFor();
  await page.getByRole("article").getByText("Review · Updated website", { exact: true }).waitFor();
  page.once("dialog", (dialog) => dialog.accept());
  await button("Create invoice").click();
  await page
    .getByRole("article")
    .getByText(/PASSO-\d{4}-\d{2}-001/)
    .waitFor();
  await page.getByText("Record payment").click();
  await page.getByLabel("Amount (USD)").fill("0.01");
  await page.getByLabel("Received").fill(new Date().toISOString().slice(0, 10));
  await page.getByLabel("Method").fill("Transfer");
  await page.getByLabel("Reference").fill("R1");
  await page.getByText("Record receipt").click();
  await page.getByText(/Partial/).waitFor();
  await nav.getByRole("button", { name: "Projects" }).click();
  await page.getByRole("group", { name: "Breakdown" }).getByText("Invoices").click();
  await page.getByRole("button", { name: /^PASSO-/ }).click();
  await button("Back to project").click();
  await page.getByRole("heading", { name: "Updated website" }).waitFor();
  assert.equal(
    await page.getByRole("group", { name: "Breakdown" }).getByText("Invoices").getAttribute("aria-pressed"),
    "true"
  );
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  assert.equal(await zone.inputValue(), "UTC");
  await button("Profile").click();
  await page.getByText(/Accounts with issued invoices/).waitFor();
  assert.equal(await button("Delete account").count(), 0);
  await button("Revoke").click();
  await page.getByText("No connections.").waitFor();
  await popup.reload();
  await popup.getByRole("button", { name: "Connect to Passo Hours" }).waitFor();
  assert.equal(await popup.getByLabel("Task", { exact: true }).count(), 0);
  assert(await popup.evaluate(() => !localStorage.device && !localStorage.token));
  await button("Workspace").click();
  assert.equal(await page.getByText("Client portal").count(), 0);
  await page.getByRole("navigation").getByRole("button", { name: "Clients" }).click();
  const preview = page.getByRole("button", { name: /Preview portal/i });
  await preview.click();
  await page.getByRole("heading", { name: "Hours per month" }).waitFor();
  await button("Share portal").click();
  await button("Create private link").click();
  const link = await page.getByLabel("Private portal link").inputValue();
  const visitor = await browser.newPage();
  await visitor.goto(link);
  await visitor.getByText(/Partial/).waitFor();
  assert.equal(visitor.url(), `${origin}/portal`);
  await visitor.getByRole("heading", { name: "Work in progress" }).waitFor();
  assert(!/Private task|Private billing contact|internal cost/i.test(await visitor.locator("body").innerText()));
  await visitor.getByRole("button", { name: "Tasks", exact: true }).click();
  await visitor.getByText("Review · Updated website", { exact: true }).waitFor();
  await visitor.getByRole("button", { name: "View invoice" }).click();
  await visitor.getByRole("article").getByText("Transfer", { exact: true }).waitFor();
  assert.equal(await visitor.getByText("Record payment").count(), 0);
  await visitor.getByRole("button", { name: "Client overview" }).click();
  await visitor.getByRole("button", { name: "Dark", exact: true }).click();
  await visitor.locator('html[data-theme="dark"]').waitFor();
  assert.equal(await visitor.locator("html").getAttribute("data-theme"), "dark");
  assert.equal(await page.locator("html").getAttribute("data-theme"), "system");
  await button("Back to Clients").click();
  await preview.click();
  await button("Manage link").click();
  page.once("dialog", (dialog) => dialog.accept());
  await button("Revoke link").click();
  await button("Create private link").waitFor();
  await visitor.evaluate(() => window.dispatchEvent(new Event("focus")));
  await visitor.getByText("Portal unavailable.").waitFor();
  await visitor.close();
  console.log(
    "Passed: Supabase email OTP → setup → extension start/reopen → web stop → invoice → partial receipt → portal"
  );
  await checkClockify(page, origin);
  await checkWorkspaceRestore(page, origin, readCode);
  // The existing user's email comes from the magic_link template, not confirmation.
  await button("Sign out").click();
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await button("Continue with email").click();
  await otp.waitFor();
  await otp.fill(await readCode(email));
  await button("Verify").click();
  await button("Settings").click();
  await button("Profile").click();
  await page.getByText(email, { exact: true }).waitFor();
  console.log("Passed: returning sign-in with a fresh Passo Hours code");
  assert.deepEqual(clientErrors, []);
} catch (error) {
  for (const p of [page, popup]) console.error((await p.locator("body").innerText()).slice(0, 400));
  throw error;
} finally {
  await browser.close();
  await server.close();
}
