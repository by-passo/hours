import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";

const read = (name: string) => readFileSync(`.github/workflows/${name}.yml`, "utf8");

test("only production can package a changed side panel and opt into store submission after the web release", () => {
  const production = read("deploy-production");
  expect(production).toContain("needs: release");
  expect(production).toContain("node deploy/package-extension.ts");
  expect(production).toContain("steps.chrome.outputs.changed == 'true' && vars.CHROME_STORE_ENABLED == 'true'");
  expect(production).toContain("CHROME_API_VERSION: v2");
  expect(production.indexOf("wxt submit")).toBeLessThan(production.indexOf("git/refs"));
  for (const workflow of ["ci", "validation", "deploy-preview", "release"]) {
    expect(read(workflow)).not.toContain("CHROME_SERVICE_ACCOUNT_PRIVATE_KEY");
    expect(read(workflow)).not.toContain("wxt submit");
  }
});

function prepare(target: string, settings: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hours-build-"));
  const files = {
    GITHUB_ENV: join(dir, "env"),
    GITHUB_OUTPUT: join(dir, "output"),
    GITHUB_STEP_SUMMARY: join(dir, "summary")
  };
  try {
    for (const path of Object.values(files)) writeFileSync(path, "");
    const result = spawnSync(process.execPath, ["deploy/prepare-build.ts", target], {
      encoding: "utf8",
      env: { ...files, ...settings }
    });
    return {
      status: result.status,
      log: result.stdout + result.stderr,
      env: readFileSync(files.GITHUB_ENV, "utf8"),
      output: readFileSync(files.GITHUB_OUTPUT, "utf8"),
      summary: readFileSync(files.GITHUB_STEP_SUMMARY, "utf8")
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a preview without a backend runs the PR checks even when its domain is already set", () => {
  const pr = prepare("pr");
  expect(pr.status).toBe(0);
  expect(pr.env).toContain("HOURS_DOMAIN=preview.hours.example");
  expect(pr.env).toContain("VITE_SUPABASE_URL=https://project.example.com");
  expect(pr.env).toContain("VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_example");
  expect(pr.output).not.toContain("release=true");
  expect(pr.log).not.toContain("::warning::");
  for (const domain of ["", "hours-preview.passo.works"]) {
    const preview = prepare("preview", {
      HOURS_DOMAIN: domain,
      VITE_SUPABASE_URL: "",
      VITE_SUPABASE_PUBLISHABLE_KEY: ""
    });
    expect(preview.status).toBe(0);
    expect(preview.env).toBe(pr.env);
    expect(preview.output).not.toContain("release=true");
    expect(preview.summary).toContain("Preview not deployed");
    expect(preview.summary).toContain("PREVIEW_SUPABASE_PROJECT_REF");
    expect(preview.summary.includes("PREVIEW_DOMAIN")).toBe(!domain);
    expect(preview.log).toContain("::warning::");
  }
});

test("partial preview configuration and missing production settings never get test defaults", () => {
  for (const result of [
    prepare("preview", { HOURS_DOMAIN: "hours-preview.example", SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst" }),
    prepare("preview", { SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst" }),
    prepare("production")
  ]) {
    expect(result.status).not.toBe(0);
    expect(result.env).toBe("");
    expect(result.output).not.toContain("release=true");
    expect(result.log).toContain("SUPABASE_URL");
    expect(result.log).toContain("SUPABASE_PUBLISHABLE_KEY");
  }
  const noDomain = prepare("preview", { VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fixture" });
  expect(noDomain.status).not.toBe(0);
  expect(noDomain.log).toContain("PREVIEW_DOMAIN");
  expect(noDomain.log).not.toContain("sb_publishable_fixture");
});

test("configured branches use their own public settings and only upload tested assets", () => {
  for (const target of ["preview", "production"]) {
    const result = prepare(target, {
      HOURS_DOMAIN: `${target}.example.org`,
      SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst",
      VITE_SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
      VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fixture"
    });
    expect(result.status).toBe(0);
    expect(result.output).toContain("release=true");
    expect(result.env).toBe("");
    expect(read(`deploy-${target}`)).toContain("if: needs.validation.outputs.artifact-id != ''");
  }
  const validation = read("validation");
  expect(validation).toContain("node deploy/prepare-build.ts");
  expect(validation).toContain("value: ${{ jobs.build.outputs.artifact-id }}");
  expect(validation).toContain("artifact-id: ${{ steps.upload.outputs.artifact-id }}");
  expect(validation.match(/if: steps\.config\.outputs\.release == 'true'/g)).toHaveLength(2);
});

test("only protected branch pushes trigger releases, after all validation", () => {
  for (const [file, branch, target] of [
    ["deploy-preview", "main", "preview"],
    ["deploy-production", "production", "production"]
  ]) {
    const text = read(file);
    expect(text).toContain(`branches: [${branch}]`);
    expect(text).toContain(`target: ${target}`);
    expect(text).toContain("needs: validation");
    expect(text).toContain("uses: ./.github/workflows/release.yml");
    expect(text).not.toContain("workflow_dispatch:");
  }
  const pr = read("ci");
  expect(pr).toContain("pull_request:");
  expect(pr).toContain("branches: [main, production]");
  expect(pr).not.toContain("pull_request_target:");
  expect(pr).not.toContain("secrets.");
  expect(pr).not.toContain("release.yml");
  const validation = read("validation");
  expect(validation).toContain("needs: [quality, unit, browser, build]");
  expect(validation).toContain("pnpm check");
  expect(validation).toContain("pnpm test:browser");
  expect(validation).toContain("pnpm test");
});

test("the disposable CI stack loads the email templates after its gateway starts", () => {
  const workflow = read("validation");
  const start = workflow.indexOf("pnpm supabase:start");
  const restart = workflow.indexOf("docker restart supabase_auth_passo-hours");
  expect(start).toBeGreaterThan(-1);
  expect(restart).toBeGreaterThan(start);
  expect(workflow.indexOf("pnpm test:browser")).toBeGreaterThan(restart);
});

test("release verifies target and exact artifact before migrations or deployment", () => {
  const release = read("release");
  const artifact = release.indexOf("node deploy/artifact.ts verify");
  const target = release.indexOf("node deploy/validate-release.ts");
  const link = release.indexOf("pnpm exec supabase link");
  const backup = release.indexOf("node deploy/backup.ts");
  const auth = release.indexOf("node deploy/configure-auth.ts");
  const migration = release.indexOf("supabase db push");
  const worker = release.indexOf("pnpm run deploy --env");
  expect(artifact).toBeGreaterThan(-1);
  expect(target).toBeGreaterThan(artifact);
  expect(link).toBeGreaterThan(target);
  expect(backup).toBeGreaterThan(link);
  const gate = release.slice(link, backup);
  expect(gate).toContain("if: inputs.target == 'production'");
  expect(gate).toContain("secrets.R2_BACKUP_TOKEN");
  expect(gate).not.toContain("continue-on-error");
  expect(auth).toBeGreaterThan(backup);
  expect(migration).toBeGreaterThan(auth);
  expect(worker).toBeGreaterThan(migration);
  expect(release).toContain("environment: ${{ inputs.target }}");
  expect(release).toContain("github.ref == 'refs/heads/main'");
  expect(release).toContain("github.ref == 'refs/heads/production'");
  expect(release).toContain("--prebuilt --bundle .ci-build/worker/worker.js");
  expect(release).not.toContain("secrets: inherit");
  for (const key of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]) {
    expect(release).toContain(`${key}: \${{ secrets.${key} }}`);
    expect(read("validation")).not.toContain(key);
    expect(read("ci")).not.toContain(key);
  }
  for (const name of ["DATABASE_URL", "SUPABASE_ACCESS_TOKEN", "SUPABASE_DB_PASSWORD", "CLOUDFLARE_API_TOKEN"]) {
    expect(read("deploy-preview")).toContain(`${name}: \${{ secrets.${name} }}`);
    expect(read("deploy-production")).toContain(`${name}: \${{ secrets.${name} }}`);
  }
});
