import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { z } from "zod";
import { extensionDigest, extensionVersion } from "./extension-release.ts";

const origin = `https://${z.hostname().parse(process.env.PRODUCTION_DOMAIN)}`;
const base = JSON.parse(readFileSync("apps/extension/package.json", "utf8")).version;
const version = extensionVersion(base, process.env.GITHUB_RUN_NUMBER ?? "");
execFileSync("pnpm", ["--filter", "@hours/extension", "zip"], {
  env: { ...process.env, WXT_WORKSPACE_URL: origin, HOURS_EXTENSION_VERSION: version },
  stdio: "inherit"
});
const digest = extensionDigest("apps/extension/.output/chrome-mv3", origin, version);
const previous = execFileSync(
  "git",
  ["for-each-ref", "--sort=-version:refname", "--count=1", "--format=%(contents:subject)", "refs/tags/chrome-v*"],
  { encoding: "utf8" }
).trim();
const changed = previous !== digest;
appendFileSync(process.env.GITHUB_OUTPUT!, `changed=${changed}\nversion=${version}\ndigest=${digest}\n`);
if (!changed) console.log("Unchanged Chrome package. Skipping release.");
