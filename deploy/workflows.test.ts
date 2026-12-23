import { readFileSync } from "node:fs";
import { expect, test } from "vite-plus/test";

const read = (name: string) => readFileSync(`.github/workflows/${name}.yml`, "utf8");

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

test("release verifies target and exact artifact before migrations or deployment", () => {
  const release = read("release");
  const artifact = release.indexOf("node deploy/artifact.ts verify");
  const target = release.indexOf("node deploy/validate-release.ts");
  const migration = release.indexOf("supabase db push");
  const worker = release.indexOf("pnpm run deploy --env");
  expect(artifact).toBeGreaterThan(-1);
  expect(target).toBeGreaterThan(artifact);
  expect(migration).toBeGreaterThan(target);
  expect(worker).toBeGreaterThan(migration);
  expect(release).toContain("environment: ${{ inputs.target }}");
  expect(release).toContain("github.ref == 'refs/heads/main'");
  expect(release).toContain("github.ref == 'refs/heads/production'");
  expect(release).toContain("--prebuilt --bundle .ci-build/worker/worker.js");
  expect(release).not.toContain("secrets: inherit");
  for (const name of ["DATABASE_URL", "SUPABASE_ACCESS_TOKEN", "SUPABASE_DB_PASSWORD", "CLOUDFLARE_API_TOKEN"]) {
    expect(read("deploy-preview")).toContain(`${name}: \${{ secrets.${name} }}`);
    expect(read("deploy-production")).toContain(`${name}: \${{ secrets.${name} }}`);
  }
});
