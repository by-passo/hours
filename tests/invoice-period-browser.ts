import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer } from "vite-plus";
import { empty, type InvoiceDraft, type Workspace } from "../packages/contracts/index.ts";
import { portalData } from "../packages/billing/portal.ts";
import { billing } from "../packages/billing/index.ts";
import { qwikClient } from "../packages/ui/build.ts";

const client = crypto.randomUUID();
const project = crypto.randomUUID();
const rate = crypto.randomUUID();
const entry = crypto.randomUUID();
const w: Workspace & { accountId: string } = {
  ...empty(),
  accountId: "invoice-period-test",
  issuer: { name: "Example", prefix: "TEST", zone: "UTC" },
  clients: [
    { id: client, name: "Client", currency: "USD", address: "Office", language: "Português", methods: ["Pix"] }
  ],
  projects: [
    {
      id: project,
      name: "Project",
      client,
      color: "#abcdef",
      budget: null,
      rates: [{ id: rate, name: "Rate", price: 6000 }]
    }
  ],
  entries: [
    {
      id: entry,
      project,
      rate,
      revision: 1,
      memo: "Private work",
      billable: true,
      start: Date.parse("2026-12-20T23:50:00Z") / 1000,
      end: Date.parse("2026-12-21T00:20:00Z") / 1000
    }
  ]
};

const server = await createServer({
  ...qwikClient,
  root: "apps/web",
  configFile: false,
  cacheDir: "node_modules/.vite-invoice-period-test",
  envDir: false,
  envPrefix: [],
  server: { host: "127.0.0.1", port: 0, hmr: false, cors: false }
});
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  await server.listen();
  const page = await browser.newPage({ locale: "pt-BR", timezoneId: "UTC", viewport: { width: 1100, height: 800 } });
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(Date.parse("2026-12-23T12:00:00Z"));
  await page.route("**/api/config", (route) => route.fulfill({ json: { clients: {} } }));
  let current = structuredClone(w);
  const saves: InvoiceDraft[] = [];
  const applied = new Map<string, unknown>();
  let loseResponse = false;
  await page.route("**/api/member", async (route) => {
    const { action, input, operation } = route.request().postDataJSON();
    if (action === "payment_icon") {
      assert.equal(input.includes("/"), false);
      return route.fulfill({
        json: {
          icon: await page.evaluate(() => {
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 32;
            const context = canvas.getContext("2d")!;
            context.fillStyle = "#ec519a";
            context.fillRect(0, 0, 32, 32);
            return canvas.toDataURL();
          })
        }
      });
    }
    if (action && !applied.has(operation)) {
      if (action === "save_invoice_draft") saves.push(input);
      const result = billing(current, { action, input }, Date.parse("2026-12-23T12:00:00Z") / 1000);
      applied.set(operation, result);
      if (loseResponse) {
        loseResponse = false;
        return route.abort();
      }
    }
    return route.fulfill({ json: { ...current, savedDraft: applied.get(operation) } });
  });
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && message.text().includes("QWIK ERROR")) errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
  await page.goto(`${server.resolvedUrls!.local[0]}invoices`);
  const activity = page.getByRole("region", { name: "Invoice activity in USD" });
  await activity.getByRole("button", { name: /Dec 2026.*\$30\.00 unbilled.*\$0\.00 open.*\$0\.00 paid/ }).waitFor();
  assert.equal(await activity.getByText("No billing activity", { exact: false }).count(), 0);
  await button("New invoice").click();
  const form = page.getByRole("region", { name: "Invoice form" });
  const live = page.getByRole("region", { name: "Live invoice preview" });
  const header = page.locator(".invoice-editor .perspective-header");
  const work = page.getByRole("region", { name: "Work", exact: true });
  const payment = page.getByRole("region", { name: "Payment", exact: true });
  await live.getByRole("article").waitFor();
  const clientPicker = header.getByRole("button", { name: "Filter by client: Client · USD" });
  const projectPicker = header.getByRole("button", { name: "Filter by project: Project", exact: true });
  assert(await clientPicker.isDisabled());
  assert(await projectPicker.isDisabled());
  assert.equal(await button("PDF preview").count(), 0);
  const workBox = (await work.boundingBox())!;
  const previewBox = (await live.boundingBox())!;
  assert(previewBox.x >= workBox.x + workBox.width);
  assert.equal(previewBox.y, 0);
  assert.equal(previewBox.height, page.viewportSize()!.height);
  const headerBox = (await header.boundingBox())!;
  assert(Math.abs(headerBox.x + headerBox.width - previewBox.x) <= 1);
  assert.equal(await header.getByRole("button").count(), 2, "Only the client and project filters stay in the header");
  const dock = page.getByRole("group", { name: "Invoice actions" });
  const create = dock.getByRole("button", { name: "Create invoice" });
  const chips = dock.getByRole("group", { name: "Invoice sections" });
  const chipBox = (await chips.boundingBox())!;
  assert((await create.boundingBox())!.x > chipBox.x + chipBox.width);
  const initialDock = (await dock.boundingBox())!;
  assert(initialDock.x > headerBox.x && initialDock.x + initialDock.width < previewBox.x);
  assert(initialDock.y > previewBox.height - 120 && initialDock.y + initialDock.height < previewBox.height);
  assert(!(await header.innerText()).includes("$30.00"));
  assert.equal(await page.locator(".invoice-editor footer").count(), 0);
  const headerTop = (await header.boundingBox())!.y;
  const sheetTop = (await live.getByRole("article").boundingBox())!.y;
  assert(sheetTop > 0 && sheetTop <= 24, "A short A4 sheet starts at the preview's top padding");
  const divider = page.getByRole("separator", { name: "Resize invoice preview" });
  await divider.hover();
  assert.equal(await divider.evaluate((el) => getComputedStyle(el).cursor), "col-resize");
  const gripMotion = () => divider.evaluate((el) => getComputedStyle(el, "::after").transitionDuration);
  assert.notEqual(await gripMotion(), "0s");
  const dragDivider = async (distance: number) => {
    const box = (await divider.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + distance, y, { steps: 5 });
    await page.mouse.up();
    const bounds = (await live.boundingBox())!;
    const head = (await header.boundingBox())!;
    assert(Math.abs(head.x + head.width - bounds.x) < 1);
    assert.equal((await live.getByRole("article").boundingBox())!.y, sheetTop, "Resizing keeps the top edge fixed");
    const actions = (await dock.boundingBox())!;
    assert(actions.x >= head.x && actions.x + actions.width <= bounds.x);
    return bounds.width;
  };
  assert.equal(Math.round(await dragDivider(320)), 280, "The preview cannot collapse");
  await dragDivider(-480);
  assert((await form.boundingBox())!.width >= 380, "The form must stay usable");
  const resized = await dragDivider(55);
  assert(resized > previewBox.width + 20);
  const waitForPreviewShare = (ratio: number) =>
    page.waitForFunction((share) => {
      const editor = document.querySelector(".invoice-editor")!;
      const preview = document.querySelector(".invoice-live")!;
      return Math.abs(preview.clientWidth - share * editor.clientWidth) < 1;
    }, ratio);
  const ratio = resized / (resized + (await header.boundingBox())!.width);
  await page.setViewportSize({ width: 850, height: 800 });
  assert(await divider.isHidden());
  await page.setViewportSize({ width: 1440, height: 800 });
  await waitForPreviewShare(ratio);
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.evaluate(() => sessionStorage.clear());
  current.accountId = "another-owner";
  await page.reload();
  await button("New invoice").click();
  await divider.waitFor();
  assert(Math.abs((await live.boundingBox())!.width - previewBox.width) < 1);
  current.accountId = w.accountId;
  await page.reload();
  await button("New invoice").click();
  await divider.waitFor();
  assert(Math.abs((await live.boundingBox())!.width - resized) < 1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await gripMotion(), "0s");
  await divider.press("ArrowLeft");
  assert((await live.boundingBox())!.width > resized);
  await divider.press("End");
  assert.equal(Math.round((await live.boundingBox())!.width), 280);
  await divider.dblclick();
  assert(Math.abs((await live.boundingBox())!.width - previewBox.width) < 1);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await button("Payment").click();
  await page.waitForFunction(() => document.querySelector(".invoice-inputs")!.scrollTop > 0);
  await chips.getByRole("button", { name: "Payment", pressed: true }).waitFor();
  assert.equal((await header.boundingBox())!.y, headerTop);
  assert(Math.abs((await live.boundingBox())!.y - previewBox.y) < 2);
  assert((await clientPicker.isVisible()) && (await projectPicker.isVisible()));
  assert((await payment.isVisible()) && (await work.isVisible()));
  await form.evaluate((el) => (el.scrollTop = el.scrollHeight));
  assert.equal((await dock.boundingBox())!.y, initialDock.y);
  const paymentBox = (await payment.boundingBox())!;
  assert(paymentBox.y + paymentBox.height < initialDock.y, "The entire payment section clears the floating dock");
  await button("Work").click();
  await page.waitForFunction(() => document.querySelector(".invoice-inputs")!.scrollTop === 0);
  assert.equal(await button("This week").count(), 0);
  assert.equal(await button("Save draft").count(), 0);
  assert.equal(saves.length, 0);
  await button("Last week").click();
  await page.getByText("One session starts in this period and ends later.", { exact: false }).waitFor();
  assert.equal(await page.locator(".invoice-task").count(), 0);
  await button("Review entries").click();
  assert(await page.getByRole("checkbox", { name: "Include 2026-12-20 Project" }).isChecked());
  await button("Done").click();
  await page.getByText("1 selected · 00:30:00", { exact: true }).waitFor();
  const from = page.getByLabel("From", { exact: true });
  const through = page.getByLabel("Through", { exact: true });
  assert.equal(await from.inputValue(), "14/12/2026");
  assert.equal(await through.inputValue(), "20/12/2026");
  await through.fill("23/12/2026");
  await from.fill("21/12/2026");
  await page.getByText("One session started before this period", { exact: false }).waitFor();
  await button("Review entries").click();
  assert.equal(await page.getByRole("checkbox", { name: "Include 2026-12-20 Project" }).count(), 0);
  await button("Done").click();
  assert.equal(await button("Last week").getAttribute("aria-pressed"), "false");
  await from.fill("14/12/2026");
  await through.fill("20/12/2026");
  assert.equal(await button("Last week").getAttribute("aria-pressed"), "true");
  await button("All weeks").click();
  const periods = page.getByRole("dialog", { name: "All weeks" });
  assert(await periods.getByRole("button", { name: /This week.*No available work/ }).isDisabled());
  await periods.getByRole("button", { name: /Last week.*00:30:00/ }).click();
  const description = page.getByRole("textbox", { name: "Public description" });
  const waitForDescription = (value: string) =>
    page.waitForFunction((text) => document.querySelector(".description-output p")?.textContent === text, value);
  assert.equal(await description.locator("[data-field]").count(), 2);
  await description.fill("Work");
  await page.getByText("Draft saved", { exact: true }).waitFor();
  assert.equal(current.invoices.length, 1);
  assert.equal(current.invoices[0].instructions, "");
  assert.equal(current.invoices[0].number, undefined);
  await button("Create invoice").click();
  await page.getByRole("alert").filter({ hasText: "payment instructions" }).waitFor();
  await description.press("Control+End");
  await button("Insert time").click();
  await waitForDescription("Work00:30:00");
  await description.press("ArrowLeft");
  await description.press("Enter");
  await waitForDescription("Work\n00:30:00");
  await description.press("Control+End");
  await description.press("Backspace");
  assert.equal(await description.locator("[data-field]").count(), 0);
  await waitForDescription("Work");
  await description.fill("Services");
  await button("Insert time").dragTo(description, { targetPosition: { x: 220, y: 20 } });
  await waitForDescription("Services00:30:00");
  await description.locator("[data-field=time]").dragTo(description, { targetPosition: { x: 11, y: 20 } });
  await waitForDescription("00:30:00Services");
  await description.press("Control+Home");
  await description.press("Enter");
  await description.press("Control+Home");
  await description.press("A");
  await waitForDescription("A\n00:30:00Services");
  await description.fill("Work");
  await button("Insert time").dragTo(live.locator(".paper-work-region"));
  await waitForDescription("Work00:30:00");
  await description.fill("Work");
  await button("Payment").click();
  const instructions = page.getByLabel("Payment instructions", { exact: true });
  assert.equal(await button("Português").getAttribute("aria-pressed"), "true");
  await button("Pix link").click();
  const dialog = page.locator(".instruction-dialog");
  await dialog.getByLabel("Pix URL").pressSequentially("https://pay.example.test/one", { delay: 15 });
  await dialog.getByLabel("BRL per USD").fill("5.10");
  await dialog.getByLabel("Rate date").fill("10/12/2026");
  await dialog.locator(".provider-icon img").waitFor();
  assert.equal(await dialog.getByLabel("BRL per USD").inputValue(), "5.10");
  assert.equal(await dialog.getByLabel("Rate date").inputValue(), "10/12/2026");
  await page.setViewportSize({ width: 355, height: 740 });
  await dialog.evaluate((el) => el.scrollTo(0, 0));
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  if (process.env.DELTA_SCRATCH_DIR)
    await page.screenshot({ path: `${process.env.DELTA_SCRATCH_DIR}/payment-narrow.png` });
  await page.setViewportSize({ width: 1100, height: 800 });
  await button("Add link").click();
  await dialog.waitFor({ state: "hidden" });
  await live.getByRole("link").waitFor();
  await button("Direct Pix transfer").click();
  await dialog.getByLabel("Pix key").fill("test-key");
  await dialog.getByLabel("Recipient").fill("Example Studio");
  await dialog.getByLabel("Institution").fill("Test bank");
  await button("Insert instructions").click();
  await dialog.waitFor({ state: "hidden" });
  await live.getByText(/Favorecido: Example Studio/).waitFor();
  const pix = await instructions.inputValue();
  assert.match(pix, /Pix[\s\S]*Favorecido: Example Studio/);
  await instructions.press("Control+Home");
  await instructions.pressSequentially("Personalized note");
  await instructions.press("Enter");
  await live.getByText(/Personalized note/).waitFor();
  await page.getByText("Draft saved", { exact: true }).waitFor();
  const prefix = "Personalized note\n";
  assert.equal(await instructions.evaluate((el: HTMLTextAreaElement) => el.selectionStart), prefix.length);
  assert.equal(await instructions.inputValue(), prefix + pix);
  assert.equal(saves.at(-1)?.instructions, prefix + pix);
  await button("Time report link").click();
  await dialog.getByLabel("Time report URL").fill("https://example.test/portal#private");
  await button("Add link").click();
  await dialog.getByRole("alert").waitFor();
  await dialog.getByLabel("Time report URL").fill("https://reports.example.test/hours");
  await button("Add link").click();
  await dialog.waitFor({ state: "hidden" });
  await live.getByRole("link").nth(1).waitFor();
  const copy = await instructions.inputValue();
  assert.equal(copy, prefix + pix);
  assert.equal(await page.locator(".payment-preview .provider-icon img").count(), 2);
  assert.equal(
    await page
      .locator(".payment-preview .payment-button")
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgb(236, 81, 154)"
  );
  const payments = live.locator(".paper-payment a");
  await form.locator(".payment-preview").last().dragTo(live.locator(".paper-payment").nth(1));
  await live.locator(".paper-payment").nth(1).getByText("https://reports.example.test/hours").waitFor();
  assert.equal(await payments.last().textContent(), "https://pay.example.test/one");
  await live.getByRole("button", { name: "Move Pagar com Pix up" }).click();
  await live.locator(".paper-payment").nth(1).getByText("https://pay.example.test/one").waitFor();
  await live.getByRole("button", { name: "Edit Ver relatório de horas" }).click();
  const template = dialog.getByLabel("PDF description");
  await template.fill("Relatório");
  await button("Save link").click();
  await dialog.getByRole("alert").waitFor();
  await template.fill("Relatório de horas · {link}");
  await button("Save link").click();
  await dialog.waitFor({ state: "hidden" });
  await live.getByText("Relatório de horas ·", { exact: false }).waitFor();
  assert(
    await live
      .getByRole("button", { name: "Edit Ver relatório de horas" })
      .evaluate((el) => el === document.activeElement),
    "Closing the template returns focus to the edit button"
  );
  await live.getByRole("button", { name: "Move payment instructions up" }).click();
  await live.locator(".paper-instructions-region + .paper-note-region").waitFor();
  const article = page.getByRole("article");
  await article.getByText("Instruções de pagamento").waitFor();
  assert.equal(await article.getByRole("link").count(), 2);
  await page.emulateMedia({ media: "print" });
  assert((await article.innerText()).includes("Office"));
  assert(!(await article.innerText()).includes("Add a note"));
  await page.emulateMedia({ media: null });
  if (process.env.DELTA_SCRATCH_DIR)
    await page.screenshot({ path: `${process.env.DELTA_SCRATCH_DIR}/invoice-methods.png` });
  if (process.env.DELTA_SCRATCH_DIR)
    await page.pdf({ path: `${process.env.DELTA_SCRATCH_DIR}/sample-payment.pdf`, preferCSSPageSize: true });
  await button("Work").click();
  await button("Review entries").click();
  await page.getByRole("checkbox", { name: /^Include 2026/ }).uncheck();
  await button("Done").click();
  await button("Payment").click();
  await button(/^I checked the links/).waitFor();
  await button("Work").click();
  await button("Review entries").click();
  await page.getByRole("checkbox", { name: /^Include 2026/ }).check();
  await button("Done").click();
  await button("Payment").click();
  assert.equal(await instructions.inputValue(), copy);
  await page.getByText("Draft saved", { exact: true }).waitFor();
  const payload = saves.at(-1)!;
  assert.deepEqual(payload.order, ["work", "instructions", "note"]);
  assert.equal(payload.paymentLinks?.[1]?.template, "Relatório de horas · {link}");
  assert.equal(payload.instructions, copy);
  assert.equal(payload.instructionLanguage, "pt");
  assert.deepEqual(
    { from: payload.from, through: payload.through, entries: payload.entries },
    {
      from: "2026-12-14",
      through: "2026-12-20",
      entries: [{ id: entry, revision: 2 }]
    }
  );
  assert.equal(payload.description, "Work");
  assert.equal(current.invoices.length, 1);
  loseResponse = true;
  await button("Add a note to the client").click();
  const note = page.getByLabel("Note to client", { exact: true });
  await note.pressSequentially("Last-minute edit", { delay: 20 });
  assert.equal(await note.inputValue(), "Last-minute edit");
  assert(await note.evaluate((el) => el === document.activeElement));
  await button("Retry save").click();
  await page.getByText("Draft saved", { exact: true }).waitFor();
  assert.equal(current.invoices.length, 1);
  page.once("dialog", (dialog) => dialog.dismiss());
  await button("Create invoice").click();
  assert.equal(current.invoices[0].number, undefined);
  await page.getByLabel("Note to client", { exact: true }).fill("Confirmed note");
  await button("View PDF output").click();
  await live.getByText("Confirmed note").waitFor();
  assert.equal(await live.locator(".invoice-paper button, .invoice-paper textarea").count(), 0);
  page.once("dialog", (dialog) => dialog.accept());
  await button("Create invoice").click();
  await article.getByText("TEST-2026-12-001").waitFor();
  await article.getByText("Confirmed note").waitFor();
  assert.equal(current.invoices.length, 1);

  const published = portalData(current, client, Date.parse("2026-12-23T12:00Z") / 1000, false);
  const visitor = await browser.newPage({ viewport: { width: 360, height: 780 } });
  visitor.setDefaultTimeout(5000);
  await visitor.route("**/api/config", (route) => route.fulfill({ json: { clients: {} } }));
  await visitor.route("**/api/portal", (route) => route.fulfill({ json: published }));
  await visitor.goto(`${server.resolvedUrls!.local[0]}portal#synthetic`);
  assert.equal(await visitor.title(), "[L] Passo Hours");
  const actions = visitor.getByRole("group", { name: "Links for TEST-2026-12-001" });
  await actions.getByRole("link", { name: "Pagar com Pix" }).waitFor();
  assert.deepEqual(await actions.getByRole("link").allTextContents(), ["Pagar com Pix", "Ver relatório de horas"]);
  assert.equal(
    await actions.getByRole("link").first().getAttribute("href"),
    published.invoices[0].paymentLinks![0].url
  );
  assert(await visitor.evaluate(() => document.body.scrollWidth <= innerWidth));
  await visitor.getByRole("button", { name: "How to pay" }).click();
  await visitor.getByRole("article").getByText("Confirmed note").waitFor();
  assert.equal(await actions.getByRole("link").count(), 2);
  assert.equal(await visitor.getByRole("article").getByRole("link").count(), 2);
  await visitor.locator(".paper-instructions-region + .paper-note-region").waitFor();
  await visitor.getByRole("article").getByText("Relatório de horas ·", { exact: false }).waitFor();
  // A receipt may make the original fixed-amount payment link stale.
  // Keep the reference button and preserve both URLs on the issued sheet.
  const publishedBill = published.invoices[0];
  publishedBill.balance -= 500;
  publishedBill.receipts.push({ date: publishedBill.issued, amount: 500 });
  await visitor.reload();
  await visitor.getByText("Partial").waitFor();
  assert.deepEqual(await actions.getByRole("link").allTextContents(), ["Ver relatório de horas"]);
  await visitor.getByRole("button", { name: "How to pay" }).click();
  await visitor.getByRole("article").getByText("Confirmed note").waitFor();
  assert.equal(await visitor.getByRole("article").getByRole("link").count(), 2);
  await visitor.close();

  // A second bill reuses only the work text. Issued notes, destinations,
  // payment instructions and per-entry details belong to the previous bill.
  const start = Date.parse("2026-12-22T10:00Z") / 1000;
  current.entries.push({ ...w.entries[0], id: crypto.randomUUID(), start, end: start + 3600 });
  await page.reload();
  const beforeReuse = saves.length;
  await button("New invoice").click();
  await waitForDescription("Work");
  const publicDetails = page.getByRole("region", { name: "Client-facing invoice details" });
  await publicDetails.getByText(/From this project’s last invoice/).waitFor();
  assert.equal(await description.innerText(), "Work");
  assert.equal(await publicDetails.getByLabel("Payment instructions", { exact: true }).inputValue(), "");
  assert.equal(await live.getByRole("link").count(), 0);
  assert(!(await live.innerText()).includes("Confirmed note"));
  assert.equal(saves.length, beforeReuse);
  await description.fill("Consulting ");
  await description.press("Control+End");
  await button("Insert time").click();
  await waitForDescription("Consulting 01:00:00");
  await instructions.fill("This bill only");
  page.once("dialog", (dialog) => dialog.accept());
  await button("Create invoice").click();
  await article.getByText("TEST-2026-12-002").waitFor();
  current.entries.push({ ...w.entries[0], id: crypto.randomUUID(), start: start + 3600, end: start + 4500 });
  await page.reload();
  await button("New invoice").click();
  await waitForDescription("Consulting 00:15:00");
  assert.equal(await description.locator("[data-field=time]").count(), 1);
  assert.equal(await instructions.inputValue(), "");
  await description.fill("My own draft");
  await button("Back to invoices").click();
  await button("Set payment").click();
  await waitForDescription("My own draft");
  await button("Back to invoices").click();

  const add = (date: string, minutes: number, memo: string, price = rate) => {
    const start = Date.parse(date) / 1000;
    w.entries.push({ ...w.entries[0], id: crypto.randomUUID(), memo, rate: price, start, end: start + minutes * 60 });
  };
  const other = crypto.randomUUID();
  w.projects[0].name = "Website redesign";
  w.projects[0].rates.push({ id: other, name: "Other", price: 9000 });
  add("2026-12-21T10:00Z", 40, "Review");
  add("2026-12-21T12:00Z", 30, "Implementation");
  add("2026-12-22T09:00Z", 60, "Implementation", other);
  add("2026-12-22T13:30Z", 15, "Planning");
  add("2026-12-10T13:30Z", 165, "Review");
  add("2026-11-28T13:30Z", 45, "Review");
  add("2026-11-16T12:30Z", 35, "Review");
  add("2026-11-16T14:00Z", 90, "Planning");
  add("2026-11-19T14:00Z", 125, "Planning");
  add("2026-11-04T12:30Z", 50, "Review");
  async function openEditor() {
    if (await description.count()) await page.getByText("Draft saved", { exact: true }).waitFor();
    current = structuredClone(w);
    await page.goto(`${server.resolvedUrls!.local[0]}invoices`);
    await button("New invoice").click();
    await description.waitFor();
  }
  const screenshot = async (name: string) => {
    if (process.env.DELTA_SCRATCH_DIR)
      await page.screenshot({
        path: `${process.env.DELTA_SCRATCH_DIR}/${name}.png`,
        fullPage: true,
        animations: "disabled"
      });
  };
  await page.setViewportSize({ width: 1560, height: 940 });
  await openEditor();
  const shortcuts = page.locator(".period-shortcuts button:visible");
  assert.deepEqual(await shortcuts.allTextContents(), ["This week", "Last week", "2 weeks ago", "4 weeks ago"]);
  assert.equal(await button("This week").getAttribute("aria-pressed"), "true");
  assert.equal(await through.inputValue(), "23/12/2026");
  // December 7 is ambiguous without a locale. Typing, the calendar and
  // period shortcuts must agree with the issuer-local dates saved by the API.
  await from.fill("7/12/2026");
  await through.fill("13/12/2026");
  await button("Choose from").click();
  const calendar = page.getByRole("dialog", { name: "Choose date" });
  assert.equal(await calendar.getByRole("gridcell", { selected: true }).innerText(), "7");
  assert.equal(await from.inputValue(), "07/12/2026");
  assert.equal(await button("2 weeks ago").getAttribute("aria-pressed"), "true");
  await calendar.getByRole("grid").press("ArrowRight");
  await calendar.getByRole("grid").press("Enter");
  // The date field updates before the editor renders the new shortcut state.
  await page.getByRole("button", { name: "2 weeks ago", exact: true, pressed: false }).waitFor();
  assert.equal(await from.inputValue(), "08/12/2026");
  await page.getByText("Draft saved", { exact: true }).waitFor();
  assert.equal(saves.at(-1)?.from, "2026-12-08");
  assert.equal(saves.at(-1)?.through, "2026-12-13");
  await button("This week").click();
  assert.equal(await from.inputValue(), "21/12/2026");
  assert.equal(await through.inputValue(), "23/12/2026");
  await button("Review entries").click();
  const tasks = page.getByRole("region", { name: "Billable work" });
  assert.equal(await tasks.getByRole("textbox").count(), 0);
  assert.deepEqual(await tasks.locator(".task-info strong").allTextContents(), [
    "Implementation",
    "Review",
    "Planning"
  ]);
  const implementation = tasks.getByRole("button", { name: /Implementation/ });
  await implementation.click();
  assert.equal(await tasks.locator(".task-session").count(), 2);
  const group = tasks.getByRole("checkbox", { name: /Implementation/ });
  const firstSession = tasks.getByRole("checkbox", { name: /Include session/ }).first();
  await firstSession.uncheck();
  await tasks.locator("input:indeterminate").waitFor();
  assert(await group.evaluate((el) => (el as HTMLInputElement).indeterminate));
  await tasks.locator(".invoice-task").first().getByText("$90.00", { exact: true }).waitFor();
  await group.check();
  await tasks
    .getByRole("checkbox", { name: /Include session/, checked: true })
    .nth(1)
    .waitFor();
  await button("Done").click();
  await page.getByText("4 selected · 02:25:00").waitFor();
  await live.locator(".invoice-total").getByText("$175.00", { exact: true }).waitFor();
  for (const [width, height] of [
    [1560, 940],
    [1440, 720],
    [1280, 650],
    [1100, 800]
  ]) {
    await page.setViewportSize({ width, height });
    // At these sizes the default split is 42%. ResizeObserver can still
    // be applying the previous viewport's form width when Playwright returns.
    await waitForPreviewShare(0.42);
    const paper = (await article.boundingBox())!;
    assert(paper.y >= 0 && paper.y + paper.height <= height, `A4 page should fit ${width}×${height}`);
    assert(Math.abs(paper.height - (paper.width * 297) / 210) < 1, JSON.stringify(paper));
    assert(await live.evaluate((el) => el.scrollHeight <= el.clientHeight + 1));
    assert(await header.evaluate((el) => el.scrollWidth <= el.clientWidth));
  }
  await page.setViewportSize({ width: 1560, height: 940 });
  await screenshot("invoice-tasks");
  const display = page.getByRole("combobox", { name: "Display time" });
  await display.click();
  await page.getByRole("option", { name: /Detailed/ }).click();
  const lines = live.locator("tbody tr");
  await lines.nth(3).waitFor();
  assert.equal(await lines.count(), 4);
  assert(!/Implementation|Review|Planning/.test(await article.innerText()));
  await page.getByRole("checkbox", { name: "User", exact: true }).check();
  await button("Review entries").click();
  const entryDetails = tasks.locator(".entry-public").first();
  await entryDetails.locator("summary").click();
  await entryDetails.getByLabel("Entry description").pressSequentially("Public review", { delay: 20 });
  await entryDetails.getByLabel("Tags").fill("Release");
  await button("Done").click();
  await live.getByText(/Public review/).waitFor();
  assert(!(await article.innerText()).includes("Release"));
  await page.getByRole("checkbox", { name: "Tags", exact: true }).check();
  await live.getByText(/Public review · Release/).waitFor();
  await screenshot("invoice-detailed");
  await page.locator(".field-pill").last().dragTo(page.locator(".field-pill").first());
  await page.locator(".field-pill").first().getByText("User").waitFor();
  assert.match(await lines.first().innerText(), /^Example · Website redesign/);
  await display.click();
  await page.getByRole("option", { name: /Grouped/ }).click();
  await page.getByRole("combobox", { name: "Then by" }).click();
  await page.getByRole("option", { name: "Date", exact: true }).click();
  await lines.nth(1).waitFor();
  assert.equal(await lines.count(), 2);
  await live.locator(".invoice-total").getByText("$175.00", { exact: true }).waitFor();
  await display.click();
  await page.getByRole("option", { name: /Single item/ }).click();
  await lines.nth(1).waitFor({ state: "hidden" });
  await screenshot("invoice-single");
  await button("Last week").hover();
  assert.notEqual(await button("Last week").evaluate((el) => getComputedStyle(el).transitionDuration), "0s");
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await button("Last week").evaluate((el) => getComputedStyle(el).transitionDuration), "0s");
  await button("All weeks").click();
  await periods.getByText("Last week").waitFor();
  assert.equal(await periods.evaluate((el) => getComputedStyle(el).animationName), "none");
  await screenshot("invoice-calendar");
  await periods.getByRole("button", { name: /Week of Nov 16/ }).click();
  await button("Week of Nov 16, 2026").waitFor();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  assert.equal(await button("Week of Nov 16, 2026").getAttribute("aria-pressed"), "true");
  assert.equal(await from.inputValue(), "16/11/2026");
  await button("This week").click();
  await description.fill("Services: ");
  await description.press("Control+End");
  await button("Insert time").click();
  await button("Payment").click();
  await button("Work").click();
  assert.equal(await description.locator("[data-field=time]").count(), 1);
  await button("Review entries").click();
  await group.uncheck();
  await button("Done").click();
  await waitForDescription("Services: 00:55:00");
  await article.getByText("Services: 00:55:00").waitFor();
  assert(!/Implementation|Review|Planning/.test(await article.innerText()));
  await button("Work").click();
  await button("Review entries").click();
  await group.check();
  await button("Done").click();
  await button("Payment").click();
  await chips.getByRole("button", { name: "Payment", pressed: true }).waitFor();
  await page.waitForFunction(() => {
    const root = document.querySelector(".invoice-inputs")!;
    const payment = root.querySelector('[aria-label="Payment"]')!;
    return (
      root.scrollHeight - root.scrollTop - root.clientHeight < 2 ||
      Math.abs(payment.getBoundingClientRect().top - root.getBoundingClientRect().top) < 2
    );
  });
  await instructions.fill("Line of payment details\n".repeat(95) + "Last line of the preview");
  await live.getByText(/Last line of the preview/).waitFor();
  const scrollBefore = await form.evaluate((el) => el.scrollTop);
  await live.evaluate((el) => (el.scrollTop = el.scrollHeight));
  assert(await live.evaluate((el) => el.scrollTop > 0));
  assert.equal(await form.evaluate((el) => el.scrollTop), scrollBefore);
  const pdf = await page.pdf({ preferCSSPageSize: true });
  assert((pdf.toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length >= 2);
  await instructions.fill("Transfer");
  await button("Work").click();
  await page.waitForFunction(() => document.querySelector(".invoice-inputs")!.scrollTop === 0);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 850 });
    assert(await page.locator(".invoice-editor").evaluate((el) => el.clientHeight === innerHeight));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert(await divider.isHidden());
    assert(await header.evaluate((el) => el.scrollWidth <= el.clientWidth));
    const action = (await create.boundingBox())!;
    const sections = (await chips.boundingBox())!;
    assert(action.x > sections.x + sections.width);
    assert(Math.abs(action.y + action.height / 2 - sections.y - sections.height / 2) < 2);
    assert(
      await shortcuts.evaluateAll(
        (els) => els.length >= 2 && new Set(els.map((el) => el.getBoundingClientRect().y)).size === 1
      )
    );
    await screenshot(`invoice-${width}`);
    await button("All weeks").click();
    await periods.getByText("Last week").waitFor();
    assert(await periods.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await page.keyboard.press("Escape");
    await periods.waitFor({ state: "hidden" });
    assert(await button("All weeks").evaluate((el) => document.activeElement === el));
    await page.locator(".invoice-editor").evaluate((el) => el.scrollIntoView());
    await page.locator(".invoice-panes").evaluate((el) => (el.scrollTop = el.scrollHeight));
    const sheet = (await article.boundingBox())!;
    assert(Math.abs(sheet.height - (sheet.width * 297) / 210) < 1);
    const bottomDock = (await dock.boundingBox())!;
    assert(bottomDock.y + bottomDock.height <= 850);
    assert(sheet.y >= headerTop && sheet.y + sheet.height < bottomDock.y, "The stacked preview clears the dock");
    await button("Work").click();
    await page.waitForFunction(() => document.querySelector(".invoice-panes")!.scrollTop === 0);
  }
  await page.setViewportSize({ width: 1100, height: 800 });
  w.theme.mode = "dark";
  w.projects[0].cycle = "monthly";
  await openEditor();
  await button("Last month").click();
  assert.equal(await from.inputValue(), "01/11/2026");
  assert.equal(await through.inputValue(), "30/11/2026");
  await button("All months").click();
  await page.getByRole("dialog", { name: "All months" }).getByText("This month").waitFor();
  await screenshot("invoice-months");
  await page.keyboard.press("Escape");
  await page.getByText("Draft saved", { exact: true }).waitFor();
  w.projects[0].cycle = "fortnightly";
  w.projects[0].cycleAnchor = "2026-12-14";
  await openEditor();
  await button("This fortnight").click();
  assert.equal(await from.inputValue(), "14/12/2026");
  assert.equal(await through.inputValue(), "23/12/2026");
  await screenshot("invoice-fortnight");
  w.projects[0].cycle = "off";
  await openEditor();
  assert.equal(await page.getByRole("group", { name: "Billing periods" }).count(), 0);
  await from.fill("22/12/2026");
  await page.getByText("2 selected · 01:15:00").waitFor();
  // Immediate workspace navigation must flush pending edits, not just the form's Back button.
  await description.fill("Saved before navigation");
  await button("Projects").click();
  await page.getByRole("heading", { name: "Projects", exact: true, level: 1 }).waitFor();
  assert.equal(current.invoices.length, 1);
  assert.equal(current.invoices[0].description, "Saved before navigation");
  assert.equal(current.invoices[0].number, undefined);
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Invoices" }).click();
  await button("Set payment").click();
  await page.getByRole("heading", { name: "Edit draft" }).waitFor();
  await button("Work").click();
  await button("Review entries").click();
  await button("Clear selection").click();
  await button("Done").click();
  await page.getByText(/Draft not saved/).waitFor();
  page.once("dialog", (dialog) => dialog.dismiss());
  await button("Clients").click();
  await page.getByRole("heading", { name: "Edit draft" }).waitFor();
  await button("Review entries").click();
  await button("Select all").click();
  await button("Done").click();
  await page.getByText("Draft saved", { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Invoice editor: billing cycles, grouped sessions, description pieces, Portuguese instructions and total changes passed."
  );
} finally {
  await browser.close();
  await server.close();
}
