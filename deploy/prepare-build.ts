import { appendFileSync } from "node:fs";

const target = process.argv[2];
if (target !== "pr" && target !== "preview" && target !== "production") throw new Error("Unknown build target.");

const backend = {
  SUPABASE_PROJECT_REF: process.env.SUPABASE_PROJECT_REF,
  SUPABASE_URL: process.env.VITE_SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY: process.env.VITE_SUPABASE_PUBLISHABLE_KEY
};
const missing = Object.entries({ DOMAIN: process.env.HOURS_DOMAIN, ...backend })
  .filter(([, value]) => !value?.trim())
  .map(([key]) => `${target.toUpperCase()}_${key}`);

// A hostname can be reserved before the preview database exists. Never
// fill individual gaps in a real build or publish a validation-only bundle.
if (target === "pr" || (target === "preview" && Object.values(backend).every((value) => !value))) {
  if (target === "preview") {
    const message = `Preview not deployed. Running validation only. Configure ${missing.join(", ")} and the remaining release settings in docs/ci-cd.md.`;
    console.log(`::warning::${message}`);
    appendFileSync(process.env.GITHUB_STEP_SUMMARY!, `${message}\n`);
  }
  appendFileSync(
    process.env.GITHUB_ENV!,
    `HOURS_DOMAIN=preview.hours.example
VITE_SUPABASE_URL=https://project.example.com
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_example
VITE_UMAMI_URL=
VITE_UMAMI_WEBSITE_ID=
`
  );
} else if (missing.length) {
  console.error(`::error::Missing GitHub Actions variables: ${missing.join(", ")}. See docs/ci-cd.md.`);
  process.exitCode = 1;
} else {
  appendFileSync(process.env.GITHUB_OUTPUT!, "release=true\n");
}
