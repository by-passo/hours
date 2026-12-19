import { createServer } from "node:net";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test, expect, vi } from "vite-plus/test";
import { Apps, appReady, checkPort } from "./apps.ts";
import { localWorkspace } from "../../../../packages/contracts/local.ts";

test("only the selected server's ready message counts; WXT should finish its first build", () => {
  expect(appReady("extension", "Started dev server @ http://127.0.0.1:5241")).toBe(false);
  expect(appReady("extension", "✔ Built extension in 247 ms")).toBe(true);
  expect(appReady("web", "Local: http://127.0.0.1:3000/")).toBe(false);
  expect(appReady("web", `➜  Local:   ${localWorkspace.origin}/`)).toBe(true);
});

test("a port conflict is reported without disturbing the listener", async () => {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No port");
    await expect(checkPort("web", new URL(`http://127.0.0.1:${address.port}`))).rejects.toThrow(String(address.port));
    expect(server.listening).toBe(true);
  } finally {
    server.close();
  }
});

test("a failed launch cancels the session instead of waiting for the readiness timeout", async () => {
  const controller = new AbortController();
  const session = new Apps({
    root: join(tmpdir(), crypto.randomUUID()),
    signal: controller.signal,
    write: vi.fn(),
    fail: (error) => controller.abort(error)
  });
  try {
    await expect(session.start(["web"])).rejects.toThrow("Cannot start Web workspace");
  } finally {
    await session.stop();
  }
});

test("restart and shutdown release descendant listeners, not just the launcher", async () => {
  const root = await mkdtemp(join(tmpdir(), "hours-cli-"));
  const bin = join(root, "apps/extension/node_modules/.bin");
  const ports: number[] = [];
  const controller = new AbortController();
  const fail = vi.fn((error: Error) => controller.abort(error));
  const session = new Apps({
    root,
    fail,
    signal: controller.signal,
    write(line) {
      const match = line.match(/listener:(\d+)/);
      if (match) ports.push(Number(match[1]));
    }
  });
  // Like a bundler helper, the actual listener is a grandchild of the CLI.
  const helper = `
    const server = require("node:net").createServer();
    server.listen(0, "127.0.0.1", () => {
      console.log("listener:" + server.address().port);
      console.log("Built extension in 1 ms");
    });`;
  try {
    await mkdir(bin, { recursive: true });
    await writeFile(
      join(bin, "wxt"),
      `#!/usr/bin/env node
      require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(helper)}], {stdio: "inherit"});`,
      { mode: 0o755 }
    );
    for (let i = 0; i < 2; i++) {
      await session.start(["extension"]);
      await session.stop();
      expect(ports).toHaveLength(i + 1);
      await checkPort("extension", new URL(`http://127.0.0.1:${ports[i]}`));
    }
    expect(fail).not.toHaveBeenCalled();
  } finally {
    await session.stop();
    await rm(root, { recursive: true, force: true });
  }
});
