import { databaseMatchesProject, releaseTarget } from "./targets.ts";
import { z } from "zod";

const target = process.argv[2];
const selected = releaseTarget(target, process.env);
if (!process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.startsWith("sb_publishable_"))
  throw new Error("Configure the target's Supabase publishable key.");
try {
  z.record(z.string(), z.url({ protocol: /^https$/ })).parse(JSON.parse(process.env.MCP_CLIENTS || "{}"));
} catch {
  throw new Error("MCP_CLIENTS must map public client IDs to HTTPS callback URLs.");
}
if (!databaseMatchesProject(process.env.DATABASE_URL ?? "", selected.project))
  throw new Error("The Worker database secret must point to the selected Supabase project.");
for (const name of ["SUPABASE_ACCESS_TOKEN", "SUPABASE_DB_PASSWORD", "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"]) {
  if (!process.env[name]) throw new Error(`Configure ${name} for the ${target} environment.`);
}
console.log(`${target} release configuration and isolation checks passed.`);
