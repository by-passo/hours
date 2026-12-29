import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { once } from "node:events";
import { chromium, type Route } from "playwright";
import { empty } from "../packages/contracts/index.ts";

const target = process.argv[2];
if (target !== "preview" && target !== "production") throw new Error("Choose preview or production.");
const reservation = createServer();
reservation.listen(0, "127.0.0.1");
await once(reservation, "listening");
const address = reservation.address();
assert(address && typeof address !== "string");
const origin = `http://127.0.0.1:${address.port}`;
await new Promise<void>((resolveClose, reject) =>
  reservation.close((error) => (error ? reject(error) : resolveClose()))
);

const worker = spawn(
  resolve("node_modules/.bin/wrangler"),
  [
    "dev",
    ".ci-build/worker/worker.js",
    "--no-bundle",
    "--config",
    "wrangler.jsonc",
    "--env",
    target,
    "--local",
    "--ip",
    "127.0.0.1",
    "--port",
    String(address.port),
    "--inspector-port",
    "0",
    "--show-interactive-dev-session=false",
    "--var",
    `ORIGIN:${origin}`,
    "--var",
    "SUPABASE_URL:https://project.example.com",
    "--var",
    "SUPABASE_PUBLISHABLE_KEY:sb_publishable_example",
    "--var",
    "MCP_CLIENTS:{}"
  ],
  {
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      WRANGLER_SEND_METRICS: "false",
      CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: "postgres://test:test@127.0.0.1:5432/postgres"
    }
  }
);
let output = "";
try {
  await new Promise<void>((resolveReady, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Worker did not start:\n${output}`)), 30_000);
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      if (/Ready on http:\/\//.test(output)) {
        clearTimeout(timeout);
        resolveReady();
      }
    };
    worker.stdout.on("data", read);
    worker.stderr.on("data", read);
    worker.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    worker.once("exit", (code) => {
      clearTimeout(timeout);
      reject(new Error(`Worker exited early (${code}):\n${output}`));
    });
  });
  const response = await fetch(origin);
  assert.equal(response.status, 200);
  const title = target === "preview" ? "[P] Passo Hours" : "Passo Hours";
  const landing = await response.text();
  assert(landing.includes(`<title>${title} · Time tracking and invoicing for freelancers</title>`));
  assert(landing.includes("Coming soon"));
  assert(landing.includes('href="/privacy"'));
  assert(response.headers.get("cache-control")?.includes("no-transform"));
  assert.equal(response.headers.get("x-robots-tag"), target === "production" ? null : "noindex, nofollow");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert(response.headers.get("content-security-policy")?.includes("frame-ancestors 'none'"));
  for (const [path, language, heading] of [
    ["/privacy", "en", "Privacy policy"],
    ["/privacy/pt-br", "pt-BR", "Política de privacidade"]
  ]) {
    const policy = await fetch(origin + path, { redirect: "manual" });
    assert.equal(policy.status, 200, path);
    assert.equal(policy.headers.get("x-robots-tag"), response.headers.get("x-robots-tag"));
    assert(policy.headers.get("cache-control")?.includes("no-transform"));
    const html = await policy.text();
    assert(html.includes(`<html lang="${language}">`));
    assert(html.includes(`<h1>${heading}</h1>`));
    assert(html.includes('href="mailto:privacy@passo.works"'));
    assert(html.includes(`rel="canonical" href="https://${process.env.HOURS_DOMAIN}${path}"`));
    assert(!html.includes("<script"), "The privacy notice must work independently of the app and Auth");
  }
  for (const path of ["/tracker", "/invoices", "/portal", "/auth/callback", "/authorize", "/connect-extension"]) {
    const app = await fetch(origin + path, { headers: { "Sec-Fetch-Mode": "navigate" } });
    assert.equal(app.status, 200, path);
    assert.equal(app.headers.get("x-robots-tag"), "noindex, nofollow", path);
    assert.equal(app.headers.get("referrer-policy"), "no-referrer", path);
    assert(app.headers.get("cache-control")?.includes("no-transform"), path);
    assert(!(await app.text()).includes("Coming soon"), path);
  }
  const unauthorized = await fetch(`${origin}/api/member`, { method: "POST", body: "{}" });
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.headers.get("x-robots-tag"), "noindex, nofollow");

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 740 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(6000);
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
    );
    await page.goto(origin);
    await page.getByRole("heading", { name: "Coming soon." }).waitFor();
    assert.equal(
      await page.locator('link[rel="canonical"]').getAttribute("href"),
      `https://${process.env.HOURS_DOMAIN}/`
    );
    for (const [width, colorScheme] of [
      [320, "dark"],
      [1280, "light"]
    ] as const) {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.DELTA_SCRATCH_DIR)
        await page.screenshot({ path: `${process.env.DELTA_SCRATCH_DIR}/landing-${width}.png`, fullPage: true });
    }
    await page.setViewportSize({ width: 320, height: 740 });
    await page.getByRole("link", { name: "Privacy policy" }).tap();
    for (const [heading, link, colorScheme] of [
      ["Privacy policy", "Português", "light"],
      ["Política de privacidade", "English", "dark"]
    ] as const) {
      await page.emulateMedia({ colorScheme });
      await page.getByRole("heading", { level: 1, name: heading }).waitFor();
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.DELTA_SCRATCH_DIR)
        await page.screenshot({ path: `${process.env.DELTA_SCRATCH_DIR}/policy-${colorScheme}.png` });
      await page.getByRole("link", { name: link }).tap();
    }
    await page.getByRole("link", { name: "Passo Hours", exact: true }).tap();
    await page.setViewportSize({ width: 375, height: 740 });
    await page.getByRole("link", { name: "Sign in" }).tap();
    await page.getByLabel("Email", { exact: true }).waitFor();
    assert.equal(page.url(), `${origin}/tracker`);
    assert.equal(await page.getByRole("link", { name: "Privacy policy" }).getAttribute("href"), "/privacy");
    const consent = `${origin}/authorize?client_id=example&state=private`;
    await page.goto(consent);
    await page.getByLabel("Email", { exact: true }).waitFor();
    assert.equal(await page.title(), title);
    const google = page.getByRole("button", { name: "Continue with Google" });
    await page.keyboard.press("Tab");
    assert(await google.evaluate((el) => el.matches(":focus-visible") && getComputedStyle(el).outlineStyle !== "none"));
    assert.equal(
      await google.evaluate((el) => getComputedStyle(el).getPropertyValue("-webkit-tap-highlight-color")),
      "rgba(0, 0, 0, 0)"
    );

    // Drive the bundled Supabase client, but never contact a live provider or API.
    let callback = "error=access_denied&error_description=private";
    await page.route("**/auth/v1/authorize?*", (route) =>
      route.fulfill({ status: 302, headers: { location: `${origin}/auth/callback?${callback}` } })
    );
    const authorization = page.waitForRequest("**/auth/v1/authorize?*");
    await google.tap();
    const params = new URL((await authorization).url()).searchParams;
    assert.equal(params.get("provider"), "google");
    assert.equal(params.get("redirect_to"), `${origin}/auth/callback`);
    assert.equal(params.get("code_challenge_method")?.toLowerCase(), "s256");
    await page
      .getByRole("status")
      .getByText(/Google sign-in/)
      .waitFor();
    assert.equal(page.url(), consent);

    callback = "code=synthetic";
    let exchanged = false;
    await page.route("**/auth/v1/token?grant_type=pkce", async (route) => {
      const body = route.request().postDataJSON();
      exchanged = body.auth_code === "synthetic" && !!body.code_verifier;
      await route.fulfill({
        json: {
          access_token: "fixture",
          refresh_token: "refresh",
          expires_in: 3600,
          token_type: "bearer",
          user: { id: "owner" }
        }
      });
    });
    let memberReads = 0;
    await page.route(`${origin}/api/member`, (route) => {
      if (++memberReads === 1) return route.fulfill({ status: 503 });
      return route.fulfill({ json: { ...empty(), accountId: "owner", grants: [], activity: [] } });
    });
    await google.tap();
    await page.getByRole("heading", { name: "Set up your issuer" }).waitFor();
    assert(exchanged);
    assert.equal(memberReads, 2);
    assert.equal(page.url(), consent);
    // An active session must never redirect a policy reader into the workspace.
    await page.goto(`${origin}/privacy`);
    await page.getByRole("heading", { level: 1, name: "Privacy policy" }).waitFor();
    await page.setViewportSize({ width: 320, height: 740 });
    await page.getByRole("link", { name: "Passo Hours", exact: true }).tap();
    const tracker = page.getByRole("link", { name: "Open tracker" });
    await tracker.waitFor();
    assert.equal(page.url(), origin + "/");
    assert.equal(await tracker.getAttribute("href"), "/tracker");
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.env.DELTA_SCRATCH_DIR)
      await page.screenshot({ path: `${process.env.DELTA_SCRATCH_DIR}/landing-signed-in.png`, fullPage: true });
    await tracker.tap();
    await page.waitForURL(`${origin}/tracker`);
    await page.getByLabel("Workspace name").waitFor();
    await page.goBack();
    await tracker.waitFor();
    assert.equal(page.url(), origin + "/");
    // An owner following a client bookmark must still see the portal, never the tracker.
    let portalReads = 0;
    let pending: Route | undefined;
    await page.route(`${origin}/api/portal`, (route) => {
      assert.deepEqual(route.request().postDataJSON(), {});
      portalReads++;
      const auth = route.request().headers().authorization;
      if (auth === "Bearer waiting") {
        pending = route;
        return;
      }
      if (auth === "Bearer replacement")
        return route.fulfill({
          json: { issuer: "Studio", client: "second", name: "Second", currency: "USD", invoices: [] }
        });
      assert.equal(auth, "Bearer synthetic");
      if (portalReads === 1) return route.fulfill({ status: 503 });
      if (portalReads === 2)
        return route.fulfill({
          json: { issuer: "Studio", client: "test", name: "Demo", currency: "USD", invoices: [] }
        });
      return route.fulfill({ status: 401 });
    });
    await page.goto(`${origin}/portal#synthetic`);
    await page.getByText("Demo · Total due").waitFor();
    assert.equal(portalReads, 2);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.getByText("Portal unavailable.").waitFor();
    assert.equal(portalReads, 3);
    assert.equal(await page.getByText("Demo · Total due").count(), 0);
    assert.equal(await page.evaluate(() => sessionStorage.getItem("portal")), null);
    assert.equal(page.url(), `${origin}/portal`);
    // Following another private link in the same tab changes only the fragment.
    const openReplacement = async () => {
      await page.goto(`${origin}/portal#replacement`);
      await page.getByText("Second · Total due").waitFor();
      assert.equal(page.url(), `${origin}/portal`);
    };
    await openReplacement();
    const started = page.waitForRequest(`${origin}/api/portal`);
    await page.goto(`${origin}/portal#waiting`);
    await started;
    await page.getByText("Opening portal…").waitFor();
    assert.equal(await page.getByText("Second · Total due").count(), 0);
    assert(pending);
    await openReplacement();
    // A delayed denial for the previous link must not clear the current session.
    const denied = page.waitForResponse((r) => r.url() === `${origin}/api/portal` && r.status() === 401);
    await pending.fulfill({ status: 401 });
    await (await denied).finished();
    await page.reload();
    await page.getByText("Second · Total due").waitFor();
    await page.goto(`${origin}/portal#synthetic`);
    await page.getByText("Portal unavailable.").waitFor();
    assert.equal(await page.getByText("Second · Total due").count(), 0);
    assert.equal(await page.evaluate(() => sessionStorage.getItem("portal")), null);
    assert.equal(page.url(), `${origin}/portal`);
    const readsBeforeReload = portalReads;
    await page.reload();
    await page.getByText("Open the latest private link you received.").waitFor();
    assert.equal(portalReads, readsBeforeReload);
    // Locally cached sessions can outlive server access. Offer sign-in again without a redirect loop.
    await page.route(`${origin}/api/member`, (route) => route.fulfill({ status: 401 }));
    await page.goto(origin);
    await tracker.tap();
    await page.waitForURL(`${origin}/tracker`);
    await page.getByLabel("Email", { exact: true }).waitFor();
  } finally {
    await browser.close();
  }
  console.log(
    "Prebuilt Worker: homepage, privacy notices, tracker link, sign-in, session recovery and API guard passed."
  );
} finally {
  if (worker.pid && worker.exitCode === null) {
    const exited = once(worker, "exit").catch(() => {});
    try {
      process.kill(-worker.pid, "SIGTERM");
    } catch {
      worker.kill("SIGTERM");
    }
    await exited;
  }
}
