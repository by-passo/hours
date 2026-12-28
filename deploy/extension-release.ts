import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

export function extensionVersion(base: string, run: string) {
  const version = `${base}.${run}`;
  const parts = version.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^(0|[1-9]\d*)$/.test(part) || Number(part) > 65535) || run === "0")
    throw new Error("Expected a three-number extension version and a Chrome-compatible production run number.");
  return version;
}

// Compare the actual unpacked files. A change in shared controls can affect
// Chrome, but ZIP timestamps and the new run number alone must never trigger review.
export function extensionDigest(root: string, origin: string, version: string) {
  const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
  assert.equal(manifest.name, "Passo Hours");
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.version, version);
  assert.equal(manifest.side_panel.default_path, "sidepanel.html");
  assert.deepEqual(manifest.permissions, ["sidePanel"]);
  for (const key of ["content_scripts", "host_permissions", "optional_permissions", "optional_host_permissions"])
    assert.equal(manifest[key], undefined);
  delete manifest.version;
  let foundOrigin = false;
  const files = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => {
      assert(entry.isFile());
      const path = relative(root, join(entry.parentPath, entry.name));
      const bytes = path === "manifest.json" ? Buffer.from(JSON.stringify(manifest)) : readFileSync(join(root, path));
      if (path.endsWith(".js") && ['"', "'", "`"].some((quote) => bytes.includes(quote + origin + quote)))
        foundOrigin = true;
      return [path, createHash("sha256").update(bytes).digest("hex")];
    })
    .sort(([a], [b]) => a.localeCompare(b));
  assert(foundOrigin, "The side panel is missing the production workspace address.");
  return createHash("sha256").update(JSON.stringify(files)).digest("hex");
}
