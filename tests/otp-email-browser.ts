import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

// Offline preview, independent of the running app, Supabase and any mailbox.
const sample = "042681";
const html = (await readFile("supabase/templates/otp.html", "utf8")).replace("{{ .Token }}", sample);
const inline = html.replace(/<style>[\s\S]*?<\/style>/, "").replace(/(?:-webkit-)?user-select: all;/g, "");
const unstyled = inline.replace(/\sstyle="[^"]*"/g, "");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage({ offline: true, javaScriptEnabled: false });
  page.setDefaultTimeout(3000);
  let requests = 0;
  page.on("request", () => requests++);

  for (const [name, content] of Object.entries({ light: html, dark: html, inline, unstyled })) {
    await page.emulateMedia({ colorScheme: name === "dark" ? "dark" : "light" });
    for (const width of [320, 736]) {
      const preview = `${name}-${width}`;
      await page.setViewportSize({ width, height: 480 });
      await page.setContent(content);
      await page.screenshot({ path: `.local/otp-email/${preview}.png`, fullPage: true });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), preview);
      await page.getByText(sample, { exact: true }).dblclick();
      assert.equal(await page.evaluate(() => window.getSelection()?.toString()), sample, preview);
    }
  }
  assert.equal(requests, 0);
  console.log("Verified fit and code selection. Review synthetic previews in .local/otp-email/.");
} finally {
  await browser.close();
}
