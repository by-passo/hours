import assert from "node:assert/strict";
import type { Page } from "playwright";

async function stagedRecords(page: Page, marker: string) {
  return page.evaluate(async (secret) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("passo-hours-imports");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const store = db.transaction("clockify").objectStore("clockify");
      const keys = store.getAllKeys();
      const values = store.getAll();
      await new Promise<void>((resolve, reject) => {
        store.transaction.oncomplete = () => resolve();
        store.transaction.onabort = () => reject(store.transaction.error);
      });
      const serialized = JSON.stringify([keys.result, values.result], (_, v) => (v instanceof Set ? [...v] : v));
      const view = values.result.find((record) => record.selected instanceof Set);
      return {
        leaked: serialized.includes(secret),
        count: keys.result.length,
        ...(view && { selected: view.selected.size })
      };
    } finally {
      db.close();
    }
  }, marker);
}

export async function checkClockify(page: Page, origin: string) {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const marker = crypto.randomUUID();
  const hourlyRate = { amount: 2000, currency: "USD" };
  const log = (day: string, hours: number, description: string) => ({
    id: `entry-${day}`,
    userId: "owner",
    description,
    projectId: "p",
    task: { id: "t", name: "Planning" },
    billable: true,
    hourlyRate,
    timeInterval: { start: `2024-01-${day}T09:00:00Z`, end: `2024-01-${day}T${9 + hours}:00:00Z` }
  });
  const data: Record<string, unknown> = {
    user: { id: "owner", name: "Example user", activeWorkspace: "source" },
    workspaces: [{ id: "source", name: "Example source", hourlyRate }],
    "workspaces/source/clients": [{ id: "client", name: "Studio B" }],
    "workspaces/source/projects": [{ id: "p", name: "Design", clientId: "client", hourlyRate }],
    "workspaces/source/user/owner/time-entries": [
      log("01", 1, "Private old task"),
      log("08", 1, "Private task one"),
      log("15", 2, "Private task two"),
      log("18", 1, "First overlap"),
      { ...log("18", 2, "Second overlap"), id: "second-overlap" }
    ],
    "workspaces/source/invoices": {
      invoices: [
        {
          id: "bill",
          clientName: "Studio B",
          number: "OLD",
          issuedDate: "2024-01-01T12:00:00Z",
          amount: 2000,
          balance: 0,
          currency: "USD",
          status: "PAID"
        }
      ],
      total: 1
    },
    "workspaces/source/invoices/bill": { id: "bill", items: [{ timeEntryIds: ["entry-01"] }] }
  };
  let invalid = true;
  let imports = 0;
  let leaked = false;
  let projects = 0;
  let resume!: () => void;
  const paused = new Promise<void>((resolve) => (resume = resolve));
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === "https://api.clockify.me") {
      assert.equal(req.method(), "GET");
      assert.equal(req.headers()["x-api-key"], marker);
      assert(!url.href.includes(marker));
      if (url.pathname.endsWith("/projects")) projects++;
      if (url.pathname.endsWith("/time-entries")) await paused;
      const response = data[url.pathname.slice("/api/v1/".length)];
      assert(response);
      return route.fulfill({ status: invalid ? 401 : 200, json: invalid ? { message: marker } : response });
    }
    leaked ||= JSON.stringify([req.url(), req.headers(), req.postData()]).includes(marker);
    if (url.pathname === "/api/member" && req.postDataJSON()?.action === "import_clockify") imports++;
    await route.continue();
  });
  await page.goto(`${origin}/import`);
  const importsDialog = page.getByRole("dialog", { name: "Platform imports", exact: true });
  await importsDialog.waitFor();
  const source = page.getByRole("button", { name: /^Clockify/ });
  await source.click();
  const key = page.getByLabel("Clockify API key", { exact: true });
  assert.equal(await key.getAttribute("type"), "password");
  assert.equal(await page.locator('input[type="file"]').count(), 0);
  assert(!/CSV|Ask my agent/.test(await page.locator(".clockify").innerText()));
  const help = button("How to get an API key");
  await help.press("Enter");
  const guide = page.getByRole("dialog", { name: "How to get an API key" });
  const screenshot = guide.locator("figure img");
  // The nested dialog is visible before Chromium starts its lazy image request.
  await screenshot.scrollIntoViewIfNeeded();
  await page.waitForFunction(
    () => document.querySelector<HTMLImageElement>(".import-guide-dialog[open] img")?.naturalWidth
  );
  await screenshot.evaluate((img: HTMLImageElement) => img.decode());
  assert.equal(await screenshot.evaluate((img: HTMLImageElement) => new URL(img.src).origin), origin);
  for (const name of ["Preferences → Advanced", "Open Advanced preferences"]) {
    const link = guide.getByRole("link", { name, exact: true });
    assert.equal(await link.getAttribute("href"), "https://app.clockify.me/user/preferences#advanced");
    assert.equal(await link.getAttribute("target"), "_blank");
  }
  const outputs = guide.getByRole("list", { name: "What you’ll get" });
  assert.equal(await outputs.getByRole("listitem").count(), 2);
  assert(
    await outputs.evaluate(
      (el) => el.getBoundingClientRect().top > el.closest("dialog")!.querySelector("ol")!.getBoundingClientRect().bottom
    )
  );
  await page.keyboard.press("Escape");
  await guide.waitFor({ state: "hidden" });
  assert(await importsDialog.isVisible());
  assert(await help.evaluate((el) => document.activeElement === el));
  await key.fill(marker);
  await button("Back").click();
  await source.click();
  assert.equal(await key.inputValue(), "");
  const region = page.getByRole("combobox", { name: "Clockify data region" });
  assert(!(await region.isVisible()));
  await page.getByText("Advanced", { exact: true }).click();
  assert.equal(await region.innerText(), "Automatic");
  await region.press("Enter");
  const list = page.getByRole("listbox", { name: "Clockify data region" });
  await list.waitFor();
  await region.press("End");
  await region.press("Escape");
  await list.waitFor({ state: "hidden" });
  assert.equal(await region.innerText(), "Automatic");
  assert(await region.evaluate((el) => el === document.activeElement));
  await region.click();
  await list.getByRole("option", { name: "Germany" }).click();
  assert.equal(await region.innerText(), "Germany");
  await region.press("Space");
  await region.press("Home");
  await region.press("Enter");
  await list.waitFor({ state: "hidden" });
  assert.equal(await region.innerText(), "Automatic");
  await key.fill(marker);
  await key.press("Enter");
  await page.getByRole("alert").filter({ hasText: "key" }).waitFor();
  assert.equal(await key.inputValue(), "");
  assert(!(await page.locator("body").innerText()).includes(marker));
  invalid = false;
  const reading = page.waitForRequest("**/user/owner/time-entries?*");
  await key.fill(marker);
  await button("Preview import").click();
  await reading;
  const progress = page.getByRole("progressbar", { name: "Clockify import progress" });
  assert.equal(await progress.getAttribute("value"), "35");
  assert.equal(await key.count(), 0);
  assert.deepEqual(await stagedRecords(page, marker), { leaked: false, count: 3 });
  await page.reload();
  resume();
  await button("Resume import").waitFor();
  assert.equal(await key.inputValue(), "");
  await key.fill(marker);
  await button("Resume import").click();
  const table = page.getByRole("table", { name: "Clockify records by client" });
  await table.waitFor();
  assert.equal(projects, 1);
  assert.equal(imports, 0);
  assert.equal(await key.count(), 0);
  assert(!(await page.evaluate((value) => JSON.stringify([localStorage, sessionStorage]).includes(value), marker)));
  assert.equal((await stagedRecords(page, marker)).leaked, false);
  assert.equal(await table.getByText("Private old task").count(), 0);
  const all = table.getByRole("checkbox", { name: /^Select all/ });
  const client = table.getByRole("checkbox", { name: /^Select client Studio B/ });
  const project = table.getByRole("checkbox", { name: /^Select project Design/ });
  const design = table.getByRole("button", { name: /^Design/ });
  for (const checkbox of [all, client, project]) assert(await checkbox.isChecked());
  await page.getByText(/2 entries selected · 03:00:00/).waitFor();
  await page.getByText("2 overlapping entries · History only").click();
  const conflicts = page.locator(".import-conflicts");
  assert.equal(await conflicts.getByText(/Overlaps row/).count(), 2);
  assert((await conflicts.innerText()).includes("2024-01-18"));
  await all.press("Space");
  await button("Confirm import · 0 to tracker").waitFor();
  await project.check();
  assert.equal(await design.getAttribute("aria-expanded"), "false");
  assert(await all.isChecked());
  await table.getByRole("button", { name: "Studio B" }).click();
  await client.uncheck();
  assert(!(await all.isChecked()));
  await table.getByRole("button", { name: "Studio B" }).click();
  await design.click();
  const task = table.getByRole("checkbox", { name: /^Select task Planning/ });
  await task.check();
  assert.equal(await table.getByText("Private task one").count(), 0);
  await table.getByRole("button", { name: "Planning" }).press("Space");
  await table.getByText("Private old task").waitFor();
  await table.getByText("Already billed").waitFor();
  const choices = table.locator(".tree-log").getByRole("checkbox");
  assert.equal(await choices.count(), 2);
  assert(await choices.first().isChecked());
  await choices.first().uncheck();
  await page.getByText(/1 entry selected · 02:00:00/).waitFor();
  // Rendering the count can precede the IndexedDB commit. Verify the saved selection before reloading.
  assert.equal((await stagedRecords(page, marker)).selected, 1);
  await page.reload();
  await page.getByText(/1 entry selected · 02:00:00/).waitFor();
  assert(!(await choices.first().isChecked()));
  await button("Back").click();
  await source.filter({ hasText: "Resume" }).click();
  await page.getByText(/1 entry selected · 02:00:00/).waitFor();
  assert.equal(projects, 1);
  for (const checkbox of [task, project, client, all])
    assert(await checkbox.evaluate((el: HTMLInputElement) => el.indeterminate));
  await design.click();
  await project.press("Space");
  assert(await all.isChecked());
  assert.equal(await design.getAttribute("aria-expanded"), "false");
  assert.equal(imports, 0);
  await button("Clear selection").click();
  await table.getByRole("button", { name: /^Invoices/ }).click();
  await table.getByRole("rowheader", { name: /^OLD / }).waitFor();
  await button("Confirm import · 0 to tracker").click();
  await page.getByText(/Imported 8 records/).waitFor();
  assert.deepEqual(await stagedRecords(page, marker), { leaked: false, count: 0 });
  await page.reload();
  await source.click();
  await key.fill(marker);
  await button("Preview import").click();
  await page.getByText("0 new rows · 8 duplicates skipped").waitFor();
  page.once("dialog", (dialog) => dialog.accept());
  await button("Discard preview").click();
  await source.waitFor();
  assert.deepEqual(await stagedRecords(page, marker), { leaked: false, count: 0 });
  await page.reload();
  await source.waitFor();
  await importsDialog.getByRole("button", { name: "Close imports" }).click();
  await importsDialog.waitFor({ state: "hidden" });
  // Native close hides the dialog before the close event updates history.
  await page.waitForURL(`${origin}/tracker`);
  assert.equal(imports, 1);
  assert.equal(leaked, false);
  console.log("Passed: masked key → mocked Clockify reads → expandable preview → confirmation → replay");

  await page.getByRole("navigation").getByRole("button", { name: "Invoices" }).click();
  await page.getByRole("button", { name: /^Filter by client:/ }).click();
  await page.getByRole("option", { name: /All clients/ }).click();
  const invoices = page.getByRole("table", { name: "Invoices", exact: true });
  await invoices.getByRole("button", { name: "View historical invoice OLD for Studio B" }).click();
  await invoices.getByText(/01:00:00 linked/).waitFor();
  assert(!/Clockify/i.test(await page.locator(".shell").innerText()));
  const history = page.locator(".invoice-held");
  await history.getByText("Review held hours (4)").click();
  const held = history.getByRole("checkbox");
  await held.first().waitFor();
  assert.equal(await held.count(), 4);
  assert.equal(await history.getByText("Private old task").count(), 0);
  await held.nth(2).check();
  assert(await held.last().isDisabled());
  await held.nth(2).uncheck();
  assert(await held.last().isEnabled());
  await held.first().press("Space");
  await button("I verified this entry is unbilled · Release to tracker").waitFor();
  await held.nth(1).check();
  await button("I verified these 2 entries are unbilled · Release to tracker").click();
  await page.getByRole("button", { name: /^Filter by client:/ }).click();
  await page.getByRole("option", { name: "Studio B · USD" }).click();
  await page.getByText("03:00:00 · 2 sessions").waitFor();
  await page.getByRole("button", { name: /Jan 2024.*\$60\.00 unbilled/ }).waitFor();
  for (const [week, sequence, total] of [
    ["08", "002", "20.00"],
    ["15", "003", "40.00"]
  ]) {
    await button("New invoice").click();
    await button("All weeks").click();
    await page.getByLabel("With work only").check();
    await page
      .getByRole("dialog", { name: "All weeks" })
      .getByRole("button", { name: new RegExp(`Jan ${Number(week)}\\D`) })
      .click();
    const description = page.getByLabel("Public description", { exact: true });
    if (week === "15") await description.filter({ hasText: "Consulting week 08" }).waitFor();
    await description.fill(`Consulting week ${week}`);
    await button("Payment").click();
    if (week === "08") {
      await button("Edit bill to").click();
      const recipient = page.getByRole("dialog", { name: /Bill to/ });
      await recipient.getByLabel("Street address").fill("Client address");
      await button("Save address").click();
      await recipient.waitFor({ state: "hidden" });
    }
    await button("Edit bill to").getByText("Client address").waitFor();
    const instructions = page.getByLabel("Payment instructions", { exact: true });
    assert.equal(await instructions.inputValue(), "");
    await button("Payment link").click();
    const helper = page.locator(".instruction-dialog");
    const paymentUrl = `https://pay.example.test/${week}`;
    await helper.getByLabel("Payment URL").fill(paymentUrl);
    await helper.getByLabel("Provider name").fill("Studio Pay");
    await helper.getByLabel("Accepted methods").fill("Card or ACH");
    await button("Add link").click();
    await helper.waitFor({ state: "hidden" });
    await button("Pix link").click();
    await helper.getByLabel("Pix URL").fill(`https://pay.example.test/pix/${week}`);
    await helper.getByLabel("BRL per USD").fill("5.10");
    await helper.getByLabel("Rate date").fill("1/8/2024");
    await button("Add link").click();
    await helper.waitFor({ state: "hidden" });
    if (week === "08") {
      await button("Outstanding invoices link").click();
      await helper.getByLabel("Invoice summary URL").fill("https://reports.example.test/open");
    } else {
      await button("Time report link").click();
      await helper.getByLabel("Time report URL").fill("https://reports.example.test/time");
    }
    if (process.env.DELTA_SCRATCH_DIR && week === "08")
      await page.screenshot({ path: `${process.env.DELTA_SCRATCH_DIR}/payment-instructions.png` });
    await button("Add link").click();
    await helper.waitFor({ state: "hidden" });
    // The dialog closes before Qwik renders the new instructions in the editor and preview.
    const preview = page.getByRole("article", { name: "Invoice preview" });
    await preview.getByRole("link", { name: paymentUrl, exact: true }).waitFor();
    await preview.getByRole("link").nth(2).waitFor();
    const copy = await preview.locator(".paper-instructions-region").innerText();
    assert(copy.includes("5.10") && copy.includes("Card or ACH"));
    assert(copy.includes("Jan 8, 2024"), "A typed US quote date must reach the invoice as January 8");
    assert.equal(copy.includes("outstanding invoices"), week === "08");
    assert.equal(copy.includes("time tracked"), week === "15");
    await preview.getByText(`Consulting week ${week}`).waitFor();
    assert(!/Private/.test(await preview.innerText()));
    if (week === "08") {
      await button("Back to invoices").click();
      await page.getByRole("button", { name: /Jan 2024.*\$40\.00 unbilled/ }).waitFor();
      await button("Review draft").click();
      await button("Edit draft").click();
      await button("Payment").click();
      assert.equal(await preview.locator(".paper-instructions-region").innerText(), copy);
      await button("Add a note to the client").click();
      await page.getByLabel("Note to client", { exact: true }).fill("Reviewed handoff");
      await button("Done").click();
      await preview.getByText("Reviewed handoff").waitFor();
    }
    page.once("dialog", (dialog) => dialog.accept());
    await button("Create invoice").click();
    await preview.getByText(new RegExp(`PASSO-\\d{4}-\\d{2}-${sequence}`)).waitFor();
    assert((await preview.innerText()).includes(total));
    assert.equal(await preview.getByRole("link").count(), 3);
    await button("Print / Save as PDF").waitFor();
    await page.emulateMedia({ media: "print" });
    assert(!(await page.locator("body").innerText()).includes("Record payment"));
    assert.equal((await page.pdf({ preferCSSPageSize: true })).subarray(0, 5).toString(), "%PDF-");
    await page.emulateMedia({ media: "screen" });
    await button("Back to invoices").click();
  }
  await page.getByText("00:00:00 · 0 sessions").waitFor();
  assert(await button("New invoice").isDisabled());
  console.log("Passed: Clockify private archive → release held time → two weekly invoices → print-only PDFs");
}
