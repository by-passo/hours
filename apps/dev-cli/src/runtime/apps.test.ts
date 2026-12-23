import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test, expect, vi } from "vite-plus/test";
import { Apps, appReady, checkPort, replaceDevelopment, sessionTitle } from "./apps.ts";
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

test.runIf(process.platform === "linux")("replacement reclaims both app groups in just this checkout", async () => {
  const root = await mkdtemp(join(tmpdir(), "hours-replace-"));
  const other = await mkdtemp(join(tmpdir(), "hours-other-"));
  const sessions: Apps[] = [];
  const ports: URL[] = [];
  const signal = new AbortController().signal;
  try {
    for (const dir of [root, other]) {
      const session = new Apps({
        root: dir,
        signal,
        fail: vi.fn(),
        write(line) {
          const match = line.match(/listener:(\d+)/);
          if (match) ports.push(new URL(`http://127.0.0.1:${match[1]}`));
        }
      });
      sessions.push(session);
      for (const app of ["web", "extension"] as const) {
        const modules = join(dir, app === "web" ? "" : "apps/extension", "node_modules");
        const bin = app === "web" ? "vp" : "wxt";
        const script = app === "web" ? "vite-plus/bin/vp" : "wxt/bin/wxt.mjs";
        const ready = app === "web" ? `Local: ${localWorkspace.href}` : "Built extension in 1 ms";
        await mkdir(join(modules, ".bin"), { recursive: true });
        await mkdir(join(modules, script, ".."), { recursive: true });
        await writeFile(join(modules, ".bin", bin), `#!/bin/sh\nexec node "${modules}/${script}" "$@"`, {
          mode: 0o755
        });
        await writeFile(
          join(modules, script),
          `
          import { spawn } from "node:child_process";
          spawn(process.execPath, ["-e", \`
            const socket = require("node:net").createServer();
            process.once("SIGTERM", () => setTimeout(() => socket.close(), 150));
            socket.listen(0, "127.0.0.1", () => {
              console.log("listener:" + socket.address().port);
              console.log("${ready}");
            });
          \`], { stdio: "inherit" });`
        );
        await session.start([app]);
      }
    }
    expect(ports).toHaveLength(4);
    await replaceDevelopment(root, signal, vi.fn());
    await checkPort("web", ports[0]);
    await checkPort("extension", ports[1]);
    await expect(checkPort("web", ports[2])).rejects.toThrow("in use");
    await expect(checkPort("extension", ports[3])).rejects.toThrow("in use");
  } finally {
    await Promise.all(sessions.map((s) => s.stop()));
    await Promise.all([root, other].map((dir) => rm(dir, { recursive: true, force: true })));
  }
});

test.runIf(process.platform === "linux")(
  "replacement requests clean shutdown even before the app ports are bound",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "hours-launch-"));
    const child = spawn(
      process.execPath,
      [
        "-e",
        `
    process.title = ${JSON.stringify(sessionTitle)};
    const timer = setInterval(() => {}, 60000);
    process.once("SIGUSR2", () => clearInterval(timer));
    console.log("ready");`
      ],
      { cwd: root }
    );
    const exit = once(child, "exit");
    try {
      await once(child.stdout, "data");
      await replaceDevelopment(root, new AbortController().signal, vi.fn());
      expect(await exit).toEqual([0, null]);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await rm(root, { recursive: true, force: true });
    }
  }
);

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
