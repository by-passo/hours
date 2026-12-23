import { z } from "zod";

export type Target = "preview" | "production";
type TargetConfig = { domain: string; project: string; url: string };
type TargetConfigs = Record<Target, TargetConfig>;

const domain = z.hostname();
const projectRef = z.string().regex(/^[a-z]{20}$/);

export function validateTargets(config: TargetConfigs, target: Target): TargetConfig {
  for (const value of Object.values(config)) {
    if (!domain.safeParse(value.domain).success || !projectRef.safeParse(value.project).success)
      throw new Error("Configure valid preview and production domains and Supabase project references.");
    if (value.url !== `https://${value.project}.supabase.co`)
      throw new Error("Each Supabase URL must match its project reference.");
  }
  if (config.preview.domain.toLowerCase() === config.production.domain.toLowerCase())
    throw new Error("Preview and production require distinct domains.");
  if (config.preview.project === config.production.project)
    throw new Error("Preview and production require distinct Supabase projects.");
  return config[target];
}

// Supabase's direct host and shared pooler identify the project differently.
// Never include the connection string in validation messages.
export function databaseMatchesProject(database: string, project: string): boolean {
  try {
    const url = new URL(database);
    if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") return false;
    return (
      url.hostname === `db.${project}.supabase.co` ||
      (url.hostname.endsWith(".pooler.supabase.com") && decodeURIComponent(url.username) === `postgres.${project}`)
    );
  } catch {
    return false;
  }
}
