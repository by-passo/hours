import { chromium } from "playwright";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { createServer } from "vite-plus";
import { startSupabase } from "../apps/dev-cli/src/runtime/supabase.ts";
import { localWorkspace, localWorkspaceOrigins } from "../packages/contracts/local.ts";

// Exercise the hosted sign-in path with a disposable account, not the shared dev workspace.
const { env: local } = await startSupabase({ requireAuth: true });
const email = `hours-${crypto.randomUUID()}@example.test`;
async function readCode() {
  const query = new URLSearchParams({ query: `to:${email}` });
  const response = await fetch(`${local.VITE_MAILPIT_URL}/api/v1/search?${query}`);
  const [message] = (await response.json()).messages;
  assert.ok(message, "Missing Passo Hours email in Mailpit");
  const mail = await fetch(`${local.VITE_MAILPIT_URL}/api/v1/message/${message.ID}`);
  const code = (await mail.json()).Text.match(/\b\d{6}\b/)?.[0];
  assert.ok(code, "Expected a six-digit code in the local email template");
  return code;
}

const path = resolve("apps/extension/.output/chrome-mv3");
const manifest = JSON.parse(await readFile(`${path}/manifest.json`, "utf8"));
assert.equal(manifest.manifest_version, 3);
for (const key of ["content_scripts", "host_permissions", "permissions"]) assert.equal(manifest[key], undefined);
const id = createHash("sha256")
  .update(path)
  .digest("hex")
  .slice(0, 32)
  .replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
const browser = await chromium.launchPersistentContext("", {
  executablePath: process.env.CHROMIUM_PATH ?? chromium.executablePath(),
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
for (const p of [page, popup]) {
  p.on("pageerror", (e) => console.error(e.message));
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
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByText("Continue with email").click();
  const otp = page.getByLabel("One-time code");
  await otp.waitFor();
  await otp.fill(await readCode());
  await page.getByText("Verify", { exact: true }).click();
  const zone = page.getByRole("combobox", { name: "Billing time zone" });
  assert.equal(await zone.inputValue(), "Europe/London");
  await page.getByLabel("Business name").fill("Passo works");
  await page
    .getByLabel("Invoice prefix")
    .filter({ hasText: /^PASSO$/ })
    .waitFor();
  await zone.selectOption("America/Sao_Paulo");
  await page.getByText("Start fresh").click();
  await page.getByLabel("Client name").fill("Example client");
  await page.getByLabel("Billing address").fill("Example address");
  await page.getByText("Create client").click();
  await page.getByLabel("Project name").fill("Website");
  await page.getByLabel("Hourly rate").fill("27");
  await page.getByText("Create project").click();
  await page.getByText("Calendar", { exact: true }).waitFor();
  await page.getByText("Settings").click();
  assert.equal(await zone.inputValue(), "America/Sao_Paulo");
  await zone.selectOption("UTC");
  const saved = page.waitForResponse(
    (res) => res.url() === `${origin}/api/member` && res.request().postDataJSON()?.action === "set_issuer"
  );
  await page.getByText("Save issuer").click();
  assert.ok((await saved).ok());
  await page.getByText("Create pairing token").click();
  const pairing = await page.getByLabel("Copy now").inputValue();
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await popup.getByLabel("Workspace URL").fill(origin);
  await popup.getByLabel("Pairing token").fill(pairing);
  await popup.getByText("Connect", { exact: true }).click();
  await popup.getByLabel("Description").fill("Private task");
  await popup.getByText("Start timer").click();
  await popup.getByText("Stop timer").waitFor();
  await popup.reload();
  await popup.getByText("Stop timer").waitFor();
  await page.reload();
  await page
    .locator("time")
    .filter({ hasText: /00:00:0[2-9]/ })
    .waitFor();
  await page.getByText("Stop timer").click();
  await page.getByText("Resume").waitFor();
  await page.getByText("Invoices").click();
  await page.getByLabel("Public description").fill("Review");
  await page.getByLabel("Payment instructions").fill("Transfer");
  await page.getByLabel("Due date").fill("2099-01-01");
  await page.getByText("Save draft").click();
  await page.getByText("Issue invoice").click();
  await page.getByText(/PASSO-\d{4}-\d{2}-001/).waitFor();
  await page.getByText("Record payment").click();
  await page.getByLabel("Amount (USD)").fill("0.01");
  await page.getByLabel("Received").fill(new Date().toISOString().slice(0, 10));
  await page.getByLabel("Method").fill("Transfer");
  await page.getByLabel("Reference").fill("R1");
  await page.getByText("Record receipt").click();
  await page.getByText(/Partial/).waitFor();
  await page.getByText("Settings").click();
  assert.equal(await zone.inputValue(), "UTC");
  await page.getByText(/Create private link/).click();
  await page.goto(await page.getByLabel("Copy now").inputValue());
  await page.getByText(/Partial/).waitFor();
  assert(!(await page.locator("body").innerText()).includes("Private task"));
  console.log(
    "Passed: Supabase email OTP → setup → extension start/reopen → web stop → invoice → partial receipt → portal"
  );
} catch (error) {
  for (const p of [page, popup]) console.error((await p.locator("body").innerText()).slice(0, 400));
  throw error;
} finally {
  await browser.close();
  await server.close();
}
