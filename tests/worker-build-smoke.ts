import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { once } from "node:events";
import { chromium } from "playwright";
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
  assert((await response.text()).includes(`<title>${title}</title>`));
  const unauthorized = await fetch(`${origin}/api/member`, { method: "POST", body: "{}" });
  assert.equal(unauthorized.status, 401);

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 740 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(6000);
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
    );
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
    await page.route(`${origin}/api/member`, (route) =>
      route.fulfill({ json: { ...empty(), accountId: "owner", grants: [], activity: [] } })
    );
    await google.tap();
    await page.getByRole("heading", { name: "Set up your issuer" }).waitFor();
    assert(exchanged);
    assert.equal(page.url(), consent);
  } finally {
    await browser.close();
  }
  console.log("Prebuilt Worker: local assets, sign-in screen and unauthenticated API guard passed.");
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
