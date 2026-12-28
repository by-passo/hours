import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { extensionDigest, extensionVersion } from "./extension-release.ts";

test("a production run has a stable Chrome version across retries", () => {
  expect(extensionVersion("0.1.0", "7")).toBe("0.1.0.7");
  expect(extensionVersion("0.1.0", "8")).toBe("0.1.0.8");
  for (const run of ["", "01", "-1", "65536"]) expect(() => extensionVersion("0.1.0", run)).toThrow();
});

test("publish changes in shipped code, assets and permissions, ignoring only the CI build number", () => {
  const dir = mkdtempSync(join(tmpdir(), "hours-chrome-"));
  const origin = "https://hours.example.org";
  const manifest = {
    manifest_version: 3,
    name: "Passo Hours",
    permissions: ["sidePanel"],
    side_panel: { default_path: "sidepanel.html" },
    version: "0.1.0.1"
  };
  const save = (value: object) => writeFileSync(join(dir, "manifest.json"), JSON.stringify(value));
  try {
    save(manifest);
    writeFileSync(join(dir, "panel.js"), JSON.stringify(origin));
    const first = extensionDigest(dir, origin, manifest.version);
    manifest.version = "0.1.0.2";
    save(manifest);
    expect(extensionDigest(dir, origin, manifest.version)).toBe(first);
    writeFileSync(join(dir, "styles.css"), "body {}");
    expect(extensionDigest(dir, origin, manifest.version)).not.toBe(first);
    expect(() => extensionDigest(dir, "https://other.example", manifest.version)).toThrow();
    expect(() => extensionDigest(dir, origin, "0.1.0.1")).toThrow();
    for (const extra of [{ permissions: ["tabs"] }, { host_permissions: ["<all_urls>"] }, { content_scripts: [{}] }]) {
      save({ ...manifest, ...extra });
      expect(() => extensionDigest(dir, origin, manifest.version)).toThrow();
    }
  } finally {
    rmSync(dir, { recursive: true });
  }
});
