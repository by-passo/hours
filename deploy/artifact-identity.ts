import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Target } from "./targets.ts";

function hashes(root: string, directory: string): [string, string][] {
  return readdirSync(join(root, directory), { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry): [string, string][] => {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) return hashes(root, path);
      if (!entry.isFile()) throw new Error("The deployment artifact contains a non-file.");
      return [
        [
          path,
          createHash("sha256")
            .update(readFileSync(join(root, path)))
            .digest("hex")
        ]
      ];
    });
}

export function artifactIdentity(root: string, target: Target, commit: string, env: NodeJS.ProcessEnv) {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error("Expected a full commit SHA.");
  for (const name of ["HOURS_DOMAIN", "VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY"]) {
    if (!env[name]) throw new Error(`Missing public build configuration: ${name}.`);
  }
  if (!existsSync(join(root, "apps/web/dist/index.html")) || !existsSync(join(root, ".ci-build/worker/worker.js")))
    throw new Error("The web build or Worker bundle is missing.");
  return {
    version: 1,
    target,
    commit,
    domain: env.HOURS_DOMAIN,
    supabaseUrl: env.VITE_SUPABASE_URL,
    supabaseKey: env.VITE_SUPABASE_PUBLISHABLE_KEY,
    umamiUrl: env.VITE_UMAMI_URL ?? "",
    umamiWebsiteId: env.VITE_UMAMI_WEBSITE_ID ?? "",
    files: [...hashes(root, "apps/web/dist"), ...hashes(root, ".ci-build/worker")]
  };
}
