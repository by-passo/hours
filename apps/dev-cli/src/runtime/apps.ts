import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { stripVTControlCharacters } from "node:util";
import { localExtension, localWorkspace } from "../../../../packages/contracts/local.ts";
import { labels, type App } from "../cli/options.ts";

const addresses = { web: localWorkspace, extension: localExtension };
export function checkPort(app: App, url = addresses[app]) {
  return new Promise<void>((accept, reject) => {
    const probe = createServer();
    probe.once("error", (error: NodeJS.ErrnoException) => {
      const why = error.code === "EADDRINUSE" ? "already in use. Stop the other session first." : error.message;
      reject(new Error(`${labels[app]}: port ${url.port} is ${why}`));
    });
    probe.listen(Number(url.port), url.hostname, () => probe.close(() => accept()));
  });
}

export function appReady(app: App, line: string) {
  if (app === "extension") return line.includes("Built extension in ");
  return line.match(/\bLocal:\s+(\S+)/)?.[1] === localWorkspace.href;
}

interface LaunchOptions {
  root: string;
  signal: AbortSignal;
  write: (line: string) => void;
  fail: (error: Error) => void;
}

function launch(app: App, env: NodeJS.ProcessEnv, { root, signal, write, fail }: LaunchOptions) {
  const web = app === "web";
  const cwd = web ? root : resolve(root, "apps/extension");
  const bin = resolve(cwd, "node_modules/.bin", web ? "vp" : "wxt");
  const child = spawn(bin, web ? ["dev", "apps/web", "--clearScreen", "false"] : [], {
    cwd,
    env: { ...process.env, ...env, NO_COLOR: "1" },
    detached: true,
    stdio: ["ignore", "pipe", "pipe"]
  });
  let stopping = false;
  const closed = new Promise<void>((done) => child.once("close", () => done()));
  child.once("error", (error) => fail(new Error(`Cannot start ${labels[app]}: ${error.message}`)));
  child.once("exit", (code, reason) => {
    if (!stopping) fail(new Error(`${labels[app]} stopped unexpectedly (${reason ?? `exit ${code}`}).`));
  });

  const ready = new Promise<void>((accept, reject) => {
    const timeout = setTimeout(() => reject(new Error(`${labels[app]} did not become ready in 90s.`)), 90_000);
    const aborted = () => finish(signal.reason);
    function finish(error?: Error) {
      clearTimeout(timeout);
      signal.removeEventListener("abort", aborted);
      if (error) reject(error);
      else accept();
    }
    signal.addEventListener("abort", aborted, { once: true });
    for (const input of [child.stdout, child.stderr]) {
      createInterface({ input }).on("line", (raw) => {
        const line = stripVTControlCharacters(raw).trimEnd();
        if (!line.trim()) return;
        write(`[${app}] ${line}`);
        if (appReady(app, line)) finish();
      });
    }
  });

  // The launcher, bundler and helpers share a process group. Killing just the
  // shell wrapper can leave the actual listener behind after the terminal closes.
  function killGroup(reason: NodeJS.Signals) {
    if (!child.pid) return;
    try {
      process.kill(-child.pid, reason);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  }
  const terminate = () => killGroup("SIGTERM");
  process.once("exit", terminate);
  async function stop() {
    stopping = true;
    terminate();
    const deadline = setTimeout(() => killGroup("SIGKILL"), 4000);
    try {
      await closed;
    } finally {
      clearTimeout(deadline);
      process.off("exit", terminate);
    }
  }
  return { ready, stop };
}

export class Apps {
  private readonly running = new Map<App, ReturnType<typeof launch>>();
  private readonly options: LaunchOptions;

  constructor(options: LaunchOptions) {
    this.options = options;
  }

  async start(apps: App[], webEnv?: NodeJS.ProcessEnv) {
    this.options.signal.throwIfAborted();
    await Promise.all(
      apps.map((app) => {
        const child = launch(app, app === "web" ? (webEnv ?? {}) : {}, this.options);
        this.running.set(app, child);
        return child.ready;
      })
    );
  }

  async stop(apps = [...this.running.keys()]) {
    await Promise.all(
      apps.map(async (app) => {
        await this.running.get(app)?.stop();
        this.running.delete(app);
      })
    );
  }
}
