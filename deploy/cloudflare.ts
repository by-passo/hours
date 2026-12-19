import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { z } from "zod";

const { values } = parseArgs({ options: { "dry-run": { type: "boolean" } } });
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
execFileSync("vp", ["build", "apps/web"], { stdio: "inherit" });
execFileSync(
  "wrangler",
  [
    "deploy",
    "--domain",
    env.HOURS_DOMAIN,
    ...Object.entries(vars).flatMap(([name, value]) => ["--var", `${name}:${value}`]),
    ...(values["dry-run"] ? ["--dry-run"] : [])
  ],
  { stdio: "inherit" }
);
