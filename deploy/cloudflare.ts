import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";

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
if (!values.prebuilt) execFileSync("vp", ["build", "apps/web"], { stdio: "inherit" });
if (!existsSync("apps/web/dist/index.html")) throw new Error("Build the web app before deploying.");
if (values.bundle && !existsSync(values.bundle)) throw new Error("The validated Worker bundle is missing.");
const database = process.env.DATABASE_URL;
if (!values["dry-run"] && !database) throw new Error("Configure DATABASE_URL as an environment secret.");
let secretDirectory = "";
try {
  if (database) {
    // The file must never enter the checkout or deployment artifact.
    const temporaryRoot = realpathSync(process.env.RUNNER_TEMP || tmpdir());
    const fromWorkspace = relative(realpathSync("."), temporaryRoot);
    if (
      !fromWorkspace ||
      (fromWorkspace !== ".." && !fromWorkspace.startsWith(`..${sep}`) && !isAbsolute(fromWorkspace))
    )
      throw new Error("The deployment secret directory must be outside the workspace.");
    secretDirectory = mkdtempSync(join(temporaryRoot, "passo-hours-deploy-"));
    writeFileSync(join(secretDirectory, "secrets.json"), JSON.stringify({ DATABASE_URL: database }), { mode: 0o600 });
  }
  execFileSync(
    "wrangler",
    [
      "deploy",
      ...(values.bundle ? [values.bundle, "--no-bundle"] : []),
      "--config",
      "wrangler.jsonc",
      "--env",
      target,
      "--domain",
      env.HOURS_DOMAIN,
      ...Object.entries(vars).flatMap(([name, value]) => ["--var", `${name}:${value}`]),
      ...(database ? ["--secrets-file", join(secretDirectory, "secrets.json")] : []),
      ...(values.outdir ? ["--outdir", values.outdir] : []),
      ...(values["dry-run"] ? ["--dry-run"] : [])
    ],
    { stdio: "inherit" }
  );
} finally {
  if (secretDirectory) rmSync(secretDirectory, { recursive: true, force: true });
}
