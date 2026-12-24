import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { artifactIdentity } from "./artifact-identity.ts";

test("artifact identity changes when the target, configuration, source or bundled bytes change", () => {
  const root = mkdtempSync(join(tmpdir(), "hours-artifact-"));
  try {
    mkdirSync(join(root, "apps/web/dist"), { recursive: true });
    mkdirSync(join(root, ".ci-build/worker"), { recursive: true });
    writeFileSync(join(root, "apps/web/dist/index.html"), "web");
    writeFileSync(join(root, ".ci-build/worker/worker.js"), "worker");
    const env = {
      HOURS_DOMAIN: "preview.hours.example",
      VITE_SUPABASE_URL: "https://example.supabase.co",
      VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_example"
    };
    const original = artifactIdentity(root, "preview", "0123456789abcdef0123456789abcdef01234567", env);
    expect(artifactIdentity(root, "production", original.commit, env)).not.toEqual(original);
    expect(artifactIdentity(root, "preview", "abcdef0123456789abcdef0123456789abcdef01", env)).not.toEqual(original);
    expect(artifactIdentity(root, "preview", original.commit, { ...env, HOURS_DOMAIN: "other.example" })).not.toEqual(
      original
    );
    writeFileSync(join(root, ".ci-build/worker/worker.js"), "modified worker");
    expect(artifactIdentity(root, "preview", original.commit, env)).not.toEqual(original);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
