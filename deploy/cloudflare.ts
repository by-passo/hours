import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { z } from "zod";
import { ensureHyperdrive } from "./hyperdrive.ts";

const { values } = parseArgs({
  options: {
    env: { type: "string" },
    "dry-run": { type: "boolean" },
    prebuilt: { type: "boolean" },
    outdir: { type: "string" },
    bundle: { type: "string" }
  }
});
const target = z.enum(["preview", "production"]).parse(values.env);
const env = z
  .object({
    HOURS_DOMAIN: z.hostname(),
    VITE_SUPABASE_URL: z.url({ protocol: /^https$/ }),
    VITE_SUPABASE_PUBLISHABLE_KEY: z.string().startsWith("sb_publishable_"),
    MCP_CLIENTS: z.string().default("{}")
  })
  .parse(process.env);
const clients = z.record(z.string(), z.url({ protocol: /^https$/ })).parse(JSON.parse(env.MCP_CLIENTS));
const vars = {
  ORIGIN: `https://${env.HOURS_DOMAIN}`,
  SUPABASE_URL: env.VITE_SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY: env.VITE_SUPABASE_PUBLISHABLE_KEY,
  MCP_CLIENTS: JSON.stringify(clients)
};
if (!values.prebuilt)
  execFileSync("vp", ["build", "apps/web"], { stdio: "inherit", env: { ...process.env, TARGET: target } });
if (!existsSync("apps/web/dist/index.html")) throw new Error("Build the web app before deploying.");
if (values.bundle && !existsSync(values.bundle)) throw new Error("The validated Worker bundle is missing.");
let configPath = "wrangler.jsonc";
if (!values["dry-run"]) {
  if (env.VITE_SUPABASE_URL !== `https://${process.env.SUPABASE_PROJECT_REF}.supabase.co`)
    throw new Error("Hyperdrive and Supabase Auth must use the same project.");
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  config.env[target].hyperdrive[0].id = await ensureHyperdrive(target, process.env);
  // Keep Wrangler's relative paths intact. Only the non-secret binding ID changes.
  configPath = `.wrangler-${randomUUID()}.json`;
  writeFileSync(configPath, JSON.stringify(config), { flag: "wx" });
}
try {
  execFileSync(
    "wrangler",
    [
      "deploy",
      ...(values.bundle ? [values.bundle, "--no-bundle"] : []),
      "--config",
      configPath,
      "--env",
      target,
      "--domain",
      env.HOURS_DOMAIN,
      ...Object.entries(vars).flatMap(([name, value]) => ["--var", `${name}:${value}`]),
      ...(values.outdir ? ["--outdir", values.outdir] : []),
      ...(values["dry-run"] ? ["--dry-run"] : [])
    ],
    { stdio: "inherit", env: { ...process.env, DATABASE_URL: undefined } }
  );
} finally {
  if (!values["dry-run"]) rmSync(configPath, { force: true });
}
