import { expect, test } from "vite-plus/test";
import { workspaceOrigin } from "./extension.ts";
import { localWorkspaceOrigins } from "./local.ts";

test("popup connections pin one HTTPS server or an exact dev origin, never a redirect or a secret URL", () => {
  for (const url of [...localWorkspaceOrigins, "https://studio.example:8443"]) {
    expect(workspaceOrigin(url + "/")).toEqual(url);
  }
  for (const url of [
    "not a URL",
    "https://a@example.com",
    "http://studio.example",
    "http://localhost:80",
    "https://example.com/?token=x",
    "https://example.com/#x",
    "https://example.com/workspace",
    "file:///tmp/index.html",
    `blob:${localWorkspaceOrigins[1]}/`
  ]) {
    expect(workspaceOrigin(url)).toBeUndefined();
  }
});
