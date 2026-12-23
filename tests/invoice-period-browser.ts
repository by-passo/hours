import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer } from "vite-plus";
import { empty, type Workspace } from "../packages/contracts/index.ts";
import { qwikClient } from "../packages/ui/build.ts";

const client = crypto.randomUUID();
const project = crypto.randomUUID();
const rate = crypto.randomUUID();
const entry = crypto.randomUUID();
const w: Workspace & { accountId: string } = {
  ...empty(),
  accountId: "invoice-period-test",
  issuer: { name: "Example", prefix: "TEST", zone: "UTC" },
  clients: [{ id: client, name: "Client", currency: "USD", address: "Office" }],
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
  const page = await browser.newPage({ timezoneId: "UTC", viewport: { width: 1100, height: 800 } });
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(Date.parse("2026-12-23T12:00:00Z"));
  await page.route("**/api/config", (route) => route.fulfill({ json: { clients: {} } }));
  await page.route("**/api/member", (route) => route.fulfill({ json: w }));
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto(`${server.resolvedUrls!.local[0]}invoices`);
  await button("New invoice").click();
  await button("2026-12-14 – 2026-12-20").click();
  await page.getByText("One session starts in this period and ends later.", { exact: false }).waitFor();
  assert(await page.getByRole("checkbox", { name: "Include 2026-12-20 Project" }).isChecked());
  await page.getByText("1 selected · 00:30:00", { exact: true }).waitFor();
  await page.getByLabel("Through", { exact: true }).fill("2026-12-23");
  await page.getByLabel("From", { exact: true }).fill("2026-12-21");
  await page.getByText("One session started before this period", { exact: false }).waitFor();
  assert.equal(await page.getByRole("checkbox", { name: "Include 2026-12-20 Project" }).count(), 0);
  await button("2026-12-14 – 2026-12-20").click();
  await page.getByLabel("Public description").fill("Work");
  await button("Payment").click();
  await page.getByLabel("Payment instructions").fill("Bank transfer");
  const saved = page.waitForRequest(
    (request) => request.url().endsWith("/api/member") && request.postDataJSON()?.action === "save_invoice_draft"
  );
  await button("Save draft").click();
  const payload = (await saved).postDataJSON().input;
  assert.deepEqual(
    { from: payload.from, through: payload.through, entries: payload.entries },
    {
      from: "2026-12-14",
      through: "2026-12-20",
      entries: [{ id: entry, revision: 1, description: "Work" }]
    }
  );
  assert.deepEqual(errors, []);
  console.log("Invoice periods: crossing session appears and is billed once in its start week.");
} finally {
  await browser.close();
  await server.close();
}
