import { databaseMatchesProject, validateTargets, type Target } from "./targets.ts";
import { z } from "zod";

const target = process.argv[2];
if (target !== "preview" && target !== "production") throw new Error("Choose preview or production.");
const config = (name: Target) => {
  const prefix = name.toUpperCase();
  return {
    domain: process.env[`${prefix}_DOMAIN`] ?? "",
    project: process.env[`${prefix}_SUPABASE_PROJECT_REF`] ?? "",
    url: process.env[`${prefix}_SUPABASE_URL`] ?? ""
  };
};
const selected = validateTargets({ preview: config("preview"), production: config("production") }, target);
if (
  process.env.HOURS_DOMAIN !== selected.domain ||
  process.env.VITE_SUPABASE_URL !== selected.url ||
  process.env.SUPABASE_PROJECT_REF !== selected.project
)
  throw new Error("The selected build configuration does not match the release target.");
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
