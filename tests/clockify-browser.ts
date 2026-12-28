import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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
      log("08", 1, "Private research"),
      log("15", 2, "Private research"),
      {
        ...log("08", 2, "Alternative"),
        id: "alternative",
        timeInterval: { start: "2024-01-08T09:59:28Z", end: "2024-01-08T11:59:28Z" }
      },
      ...Array.from({ length: 7 }, (_, i) => ({ ...log(String(20 + i), 1, "Recurring work"), billable: false })),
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
  let exports = 0;
  const pdf = Buffer.from(`%PDF-1.7\n%\x80\xff invoice copy\n%${"a".repeat(8192)}\n%%EOF\n`, "latin1");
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
      if (url.pathname.endsWith("/invoices/bill/export")) {
        assert.equal(url.searchParams.get("userLocale"), "en");
        exports++;
        return route.fulfill({ contentType: "application/pdf", body: pdf });
      }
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
  assert.equal(await page.getByRole("combobox", { name: "Invoice PDFs" }).innerText(), "Include available PDFs");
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
  const overview = page.locator(".import-overview");
  const summary = page.getByRole("table", { name: "Import summary" });
  await summary.waitFor();
  await page.getByText(/1 invoice PDF ready to save/).waitFor();
  assert.equal(projects, 1);
  assert.equal(imports, 0);
  assert.equal(await key.count(), 0);
  assert(!(await page.evaluate((value) => JSON.stringify([localStorage, sessionStorage]).includes(value), marker)));
  assert.equal((await stagedRecords(page, marker)).leaked, false);
  assert.equal(await overview.getByRole("checkbox").count(), 0);
  assert.equal(await overview.getByText("Private old task").count(), 0);
  assert.equal(await page.getByText("Compare by client").count(), 0);
  await overview.getByText("To tracker · 1 entry").waitFor();
  await overview.getByText("02:00:00").waitFor();
  const confirm = button("Confirm unbilled hours & import");
  assert(await confirm.isDisabled());
  assert.equal(await page.getByRole("checkbox", { name: /I confirm the selected hours/ }).count(), 0);
  const trigger = page.getByRole("button", { name: /Review overlaps/ });
  const overlaps = page.getByRole("dialog", { name: "Overlapping time" });
  const groups = overlaps.getByRole("group");
  const pressed = async (entry: typeof trigger) => (await entry.getAttribute("aria-pressed")) === "true";
  await trigger.press("Enter");
  await groups.first().waitFor();
  await overlaps.getByText(/History only keeps the whole group in your private records/).waitFor();
  assert.equal(await groups.count(), 2);
  assert.equal(await overlaps.getByRole("radio").count(), 0);
  assert(!/\brow\b|Invoices →|Review held hours|2024-01-/i.test(await overlaps.innerText()));
  const winner = groups.first().getByRole("button", { name: /Private research/ });
  const alternative = groups.first().getByRole("button", { name: /Alternative/ });
  const both = groups.first().getByRole("button", { name: "Keep both" });
  await alternative.click();
  assert(await pressed(alternative));
  assert(!(await pressed(winner)));
  await winner.press("Space");
  assert(!(await pressed(alternative)));
  assert(await pressed(winner));
  const historyOnly = groups.first().getByRole("button", { name: "History only" });
  await historyOnly.click();
  assert(await pressed(historyOnly));
  assert(!(await pressed(winner)) && !(await pressed(alternative)));
  await both.click();
  assert(!(await pressed(historyOnly)));
  assert((await pressed(winner)) && (await pressed(alternative)));
  await groups.first().getByText("32s overlap · Counted once").waitFor();
  await button("Apply to all").click();
  await overlaps.getByText("All reviewed").waitFor();
  const screen = page.viewportSize()!;
  await page.setViewportSize({ width: 360, height: 640 });
  const sheet = overlaps.locator(".sheet-list");
  const done = overlaps.getByRole("button", { name: "Done" });
  const position = await done.boundingBox();
  const bulk = overlaps.getByRole("combobox", { name: "Which entries to keep" });
  const choicesMenu = overlaps.getByRole("listbox", { name: "Which entries to keep" });
  await bulk.press("Enter");
  await choicesMenu.getByRole("option", { name: "Keep both", selected: true }).waitFor();
  await bulk.press("End");
  await bulk.press("Escape");
  await choicesMenu.waitFor({ state: "hidden" });
  assert.equal(await bulk.innerText(), "Keep both");
  assert(await overlaps.isVisible());
  await sheet.evaluate((el) => (el.scrollTop = el.scrollHeight));
  assert(await sheet.evaluate((el) => el.scrollTop > 0 && el.scrollWidth <= el.clientWidth));
  assert.deepEqual(await done.boundingBox(), position);
  await page.setViewportSize(screen);
  assert.equal(await overlaps.locator('.sheet-entry[aria-pressed="true"]').count(), 4);
  await button("Done").click();
  await overview.getByText("06:59:28").waitFor();
  await trigger.click();
  await bulk.click();
  await choicesMenu.getByRole("option", { name: "History only" }).click();
  assert.equal(await bulk.innerText(), "History only");
  assert(await pressed(winner));
  await button("Apply to all").click();
  const archive = groups.last().getByRole("button", { name: "History only" });
  assert(await pressed(archive));
  assert(!(await pressed(winner)));
  await winner.click();
  await page.keyboard.press("Escape");
  await overlaps.waitFor({ state: "hidden" });
  assert(await trigger.evaluate((el) => document.activeElement === el));
  await overview.getByText("03:00:00").waitFor();
  assert(await confirm.isEnabled());
  const details = page.getByRole("dialog", { name: "Import details" });
  const table = details.getByRole("table", { name: "Imported records by client" });
  const review = button("Review details");
  const totals = details.locator(".import-totals");
  await summary.scrollIntoViewIfNeeded();
  const bounds = (await summary.getByText("Studio B").boundingBox())!;
  await page.mouse.click(bounds.x + 20, bounds.y + bounds.height / 2);
  await table.waitFor();
  const all = table.getByRole("checkbox", { name: /^Select all/ });
  const client = table.getByRole("checkbox", { name: /^Select client Studio B/ });
  const project = table.getByRole("checkbox", { name: /^Select project Design/ });
  const design = table.getByRole("button", { name: /^Design/ });
  for (const checkbox of [all, client, project]) assert(await checkbox.isChecked());
  await totals.getByText("03:00:00").waitFor();
  await all.press("Space");
  await totals.getByText("To tracker · 0 entries").waitFor();
  await project.check();
  assert.equal(await design.getAttribute("aria-expanded"), "false");
  assert(await all.isChecked());
  await table.getByRole("button", { name: "Studio B" }).click();
  await client.uncheck();
  assert(!(await all.isChecked()));
  await table.getByRole("button", { name: "Studio B" }).click();
  await design.click();
  const task = table.getByRole("checkbox", { name: /^Select task Private research/ });
  await task.check();
  assert.equal(await table.locator(".tree-log").count(), 0);
  assert.equal(await table.getByText("Planning").count(), 0);
  await table.getByRole("button", { name: "Private research" }).press("Space");
  await table.getByRole("button", { name: "Private old task" }).click();
  await table.locator(".tree-log").getByText("Already billed").waitFor();
  const choices = table.locator(".tree-log").getByRole("checkbox");
  assert.equal(await choices.count(), 2);
  assert(await choices.first().isChecked());
  await choices.first().uncheck();
  await totals.getByText("02:00:00").waitFor();
  await page.keyboard.press("Escape");
  await details.waitFor({ state: "hidden" });
  assert(await review.evaluate((el) => document.activeElement === el));
  assert(await confirm.isEnabled());
  // Rendering the count can precede the IndexedDB commit. Verify the saved selection before reloading.
  assert.equal((await stagedRecords(page, marker)).selected, 1);
  await page.reload();
  await overview.getByText("02:00:00").waitFor();
  await trigger.click();
  assert(await pressed(archive));
  await button("Done").click();
  await review.press("Enter");
  assert(!(await choices.first().isChecked()));
  await button("Done").click();
  await button("Back").click();
  await source.filter({ hasText: "Resume" }).click();
  await overview.getByText("02:00:00").waitFor();
  assert.equal(projects, 1);
  await trigger.click();
  assert(await pressed(archive));
  await button("Done").click();
  await review.click();
  for (const checkbox of [task, project, client, all])
    assert(await checkbox.evaluate((el: HTMLInputElement) => el.indeterminate));
  const repeated = table.getByRole("button", { name: /Recurring work.*7 entries/ });
  await repeated.click();
  const logs = table.locator(".tree-log");
  await logs.nth(9).waitFor();
  assert.equal(await table.getByText("Recurring work", { exact: false }).count(), 1);
  assert.equal(await logs.count(), 10);
  for (const name of ["Alternative", "First overlap", "Second overlap"])
    await table.getByRole("button", { name: new RegExp("^" + name) }).click();
  // A click can finish before Qwik has expanded the final task.
  await logs.nth(12).waitFor();
  assert.equal(await logs.count(), 13);
  await table.getByRole("button", { name: /^Invoices/ }).click();
  await table.getByRole("rowheader", { name: /^OLD / }).waitFor();
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: 360, height: 640 });
  const footer = (await totals.boundingBox())!;
  assert(footer.y + footer.height <= 640);
  const scroll = details.locator(".import-tree");
  await scroll.evaluate((el) => (el.scrollTop = el.scrollHeight));
  assert(await scroll.evaluate((el) => el.scrollTop > 0 && el.scrollWidth <= el.clientWidth));
  assert.deepEqual(await totals.boundingBox(), footer);
  await page.setViewportSize(viewport);
  await design.click();
  await project.press("Space");
  assert(await all.isChecked());
  assert.equal(await design.getAttribute("aria-expanded"), "false");
  assert.equal(imports, 0);
  await button("Done").click();
  await overview.getByText("03:00:00").waitFor();
  await trigger.click();
  assert(await pressed(winner));
  await button("Done").click();
  await confirm.click();
  await page.getByText(/Imported 16 records · 2 added to your tracker/).waitFor();
  assert.deepEqual(await stagedRecords(page, marker), { leaked: false, count: 0 });
  await button("Open invoices").click();
  await page.waitForURL(`${origin}/invoices`);
  await page.getByRole("button", { name: /^Filter by client:/ }).click();
  await page.getByRole("option", { name: /All clients/ }).click();
  const invoices = page.getByRole("table", { name: "Invoices", exact: true });
  await invoices.getByRole("button", { name: "View historical invoice OLD for Studio B" }).click();
  await invoices.getByRole("button", { name: "Download PDF" }).waitFor();
  assert.equal(projects, 1);
  assert.equal(imports, 1);
  assert.equal(exports, 1);
  await page.goto(`${origin}/import`);
  await source.click();
  await key.fill(marker);
  await button("Preview import").click();
  await page.getByText("0 new records · 16 duplicates skipped").waitFor();
  assert.equal(exports, 1);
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
  await invoices.getByRole("button", { name: "View historical invoice OLD for Studio B" }).click();
  await invoices.getByText(/01:00:00 linked/).waitFor();
  await page.setViewportSize({ width: 360, height: 760 });
  assert(await invoices.evaluate((element) => element.scrollWidth <= element.clientWidth));
  const download = page.waitForEvent("download");
  await invoices.getByRole("button", { name: "Download PDF" }).click();
  const copy = await download;
  assert.equal(copy.suggestedFilename(), "invoice-OLD.pdf");
  assert.deepEqual(await readFile(await copy.path()), pdf);
  await page.setViewportSize(viewport);
  assert(!/Clockify/i.test(await page.locator(".shell").innerText()));
  assert.equal(await page.getByText(/held hours|held import|review overlap/i).count(), 0);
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
    if (week === "08") {
      await button("Grouped").click();
      await page.getByRole("group", { name: "Then by" }).getByRole("button", { name: "Task" }).click();
      await page.getByRole("cell", { name: "Design · Private research" }).waitFor();
      await button("Review entries").click();
      const review = page.getByRole("dialog", { name: "Review entries" });
      await review.getByText("Private research", { exact: true }).waitFor();
      await review.getByRole("button", { name: "Edit task: Private research" }).click();
      await review.getByLabel("Task on this invoice").fill("Research");
      await review.getByRole("button", { name: "Done" }).click();
      await page.getByRole("cell", { name: "Design · Research" }).waitFor();
    }
    if (week === "08") {
      await button("Edit bill to").click();
      const recipient = page.getByRole("dialog", { name: /Bill to/ });
      await recipient.getByLabel("Street address").fill("Client address");
      await button("Save address").click();
      await recipient.waitFor({ state: "hidden" });
    }
    await button("Edit bill to").getByText("Client address").waitFor();
    const instructions = page.getByLabel("Payment instructions", { exact: true });
    const addInstruction = async (name: string) => {
      await page.getByRole("combobox", { name: "Add instruction" }).click();
      await page.getByRole("option", { name, exact: true }).click();
    };
    assert.equal(await instructions.inputValue(), "");
    await addInstruction("Payment link");
    const helper = page.locator(".instruction-dialog");
    const paymentUrl = `https://pay.example.test/${week}`;
    await helper.getByLabel("Payment URL").fill(paymentUrl);
    await helper.getByLabel("Provider name").fill("Studio Pay");
    await helper.getByLabel("Accepted methods").fill("Card or ACH");
    await button("Add link").click();
    await helper.waitFor({ state: "hidden" });
    await addInstruction("Pix link");
    await helper.getByLabel("Pix URL").fill(`https://pay.example.test/pix/${week}`);
    await helper.getByLabel("BRL per USD").fill("5.10");
    await helper.getByLabel("Rate date").fill("1/8/2024");
    await button("Add link").click();
    await helper.waitFor({ state: "hidden" });
    if (week === "08") {
      await addInstruction("Outstanding invoices link");
      await helper.getByLabel("Invoice summary URL").fill("https://reports.example.test/open");
    } else {
      await addInstruction("Time report link");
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
      await preview.getByRole("cell", { name: "Design · Research" }).waitFor();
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
    if (week === "08") await preview.getByRole("cell", { name: "Design · Research" }).waitFor();
    assert(!/Private|Planning/.test(await preview.innerText()));
    assert(!(await page.locator("body").innerText()).includes("Record payment"));
    assert.equal((await page.pdf({ preferCSSPageSize: true })).subarray(0, 5).toString(), "%PDF-");
    await page.emulateMedia({ media: "screen" });
    await button("Back to invoices").click();
  }
  await page.getByText("00:00:00 · 0 sessions").waitFor();
  assert(await button("New invoice").isDisabled());
  console.log("Passed: Clockify overlap decisions → private PDF download → two weekly invoices → print-only PDFs");
}
