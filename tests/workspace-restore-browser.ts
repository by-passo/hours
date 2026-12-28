import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { Page } from "playwright";

// Continue the cross-app journey so the download includes real reservations,
// a partial payment and the private archive from the synthetic Clockify import.
export async function checkWorkspaceRestore(page: Page, origin: string, readCode: (email: string) => Promise<string>) {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  async function downloadWorkspace() {
    const next = page.waitForEvent("download");
    await button("Export workspace JSON").click();
    const download = await next;
    assert.equal(download.suggestedFilename(), "passo-hours.json");
    return readFile(await download.path());
  }
  await button("Settings").click();
  const buffer = await downloadWorkspace();
  const exported = JSON.parse(buffer.toString());
  assert.equal(exported.version, 1);
  assert.equal(exported.workspace.invoices.length, 3);
  assert.equal(exported.workspace.clockify.time.length, 13);
  assert.deepEqual(
    exported.workspace.clockify.time
      .filter((r: { confirmed: boolean }) => r.confirmed)
      .map((r: { sourceId: string }) => r.sourceId),
    ["entry-08", "entry-15"]
  );
  assert(!/accountEmail|accountId|"grants"|"activity"/.test(buffer.toString()));
  await button("Sign out").click();
  await page.getByRole("link", { name: "Sign in" }).click();

  const recipient = `restore-${crypto.randomUUID()}@example.test`;
  await page.getByLabel("Email", { exact: true }).fill(recipient);
  await button("Continue with email").click();
  const otp = page.getByLabel("One-time code");
  await otp.waitFor();
  await otp.fill(await readCode(recipient));
  await button("Verify").click();
  await button("Restore from JSON").click();
  const dialog = page.getByRole("dialog", { name: "Restore workspace" });
  const file = dialog.getByLabel("Passo Hours JSON file");
  const confirm = dialog.getByRole("button", { name: "Restore workspace" });
  const upload = { name: "passo-hours.json", mimeType: "application/json", buffer };
  const restores: string[] = [];
  await page.route(`${origin}/api/member`, async (route) => {
    const command = route.request().postDataJSON();
    if (command.action !== "restore_workspace") return route.continue();
    restores.push(command.operation);
    if (restores.length === 1) {
      // Lose a successful response, not the write. A retry must reuse the
      // same operation instead of asking to overwrite the populated account.
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      return route.abort();
    }
    return route.continue();
  });
  await file.setInputFiles({ ...upload, buffer: Buffer.from("{}") });
  await dialog.getByRole("alert").waitFor();
  assert(await confirm.isDisabled());
  await file.setInputFiles(upload);
  await dialog.getByText("Passo studio").waitFor();
  await dialog.getByText("3 / 0", { exact: true }).waitFor();
  await dialog.getByText("13 entries · 1 invoice", { exact: true }).waitFor();
  await dialog.getByText(recipient).waitFor();
  for (const width of [320, 1100]) {
    await page.setViewportSize({ width, height: 760 });
    const colorScheme = width === 320 ? "dark" : "light";
    await page.emulateMedia({ colorScheme });
    await page.locator(`html[data-system-theme="${colorScheme}"]:not([data-theme-transition])`).waitFor();
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
    if (process.env.DELTA_SCRATCH_DIR)
      await page.screenshot({ path: `${process.env.DELTA_SCRATCH_DIR}/workspace-restore-${width}.png` });
  }
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await button("Restore from JSON").click();
  assert(await confirm.isDisabled());
  assert.equal(restores.length, 0);
  await file.setInputFiles(upload);
  await confirm.click();
  await dialog.getByText(/Couldn’t confirm the restore/).waitFor();
  await confirm.click();
  await page.getByText(/Workspace restored/).waitFor();
  await button("Dismiss notification").click();
  await page.getByText(/Workspace restored/).waitFor({ state: "hidden" });
  assert.equal(restores.length, 2);
  assert.equal(restores[0], restores[1]);
  await page.reload();
  await button("Settings").click();
  assert.equal(await button("Restore from JSON").count(), 0);
  const restored = JSON.parse((await downloadWorkspace()).toString()).workspace;
  for (const key of [
    "clients",
    "projects",
    "entries",
    "clockify",
    "invoices",
    "invoiceDescriptions",
    "issuer",
    "profile",
    "counters"
  ])
    assert.deepEqual(restored[key], exported.workspace[key]);
  await button("Profile").click();
  await page.getByText(recipient, { exact: true }).waitFor();
  await page.getByText("No connections.").waitFor();
  console.log("Passed: workspace export → local preview → restore with a lost response → matching records on reload");
}
