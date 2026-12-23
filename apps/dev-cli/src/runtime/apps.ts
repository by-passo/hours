import { execFile, spawn } from "node:child_process";
import { readFile, readlink } from "node:fs/promises";
import { createServer } from "node:net";
import { basename, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { promisify, stripVTControlCharacters } from "node:util";
import { localExtension, localWorkspace } from "../../../../packages/contracts/local.ts";
import { labels, type App } from "../cli/options.ts";

const addresses = { web: localWorkspace, extension: localExtension };
const webArgs = ["dev", "apps/web", "--clearScreen", "false"];
export const sessionTitle = "passo-hours-dev";

function sendSignal(pid: number, reason: NodeJS.Signals) {
  try {
    process.kill(pid, reason);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

// Linux start ticks distinguish an earlier process from a reused PID. A zombie
// has no open sockets and may outlive its terminal until its parent reaps it.
async function started(pid: number) {
  const stat = await readFile(`/proc/${pid}/stat`, "utf8").catch(() => "");
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return fields[0] === "Z" ? undefined : Number(fields[19]) || undefined;
}

type Previous = { pid: number; launcher: boolean; members: Map<number, number> };

async function previous(root: string, signal: AbortSignal) {
  // Limit discovery to this user. Only inspect argv for detached app leaders
  // in this checkout, never environment variables or a process found by port.
  const { stdout } = await promisify(execFile)("ps", ["-u", String(process.getuid!()), "-o", "pid=,sid=,pgid=,comm="], {
    signal
  });
  const matches: Previous[] = [];
  const current = process.title === sessionTitle ? await started(process.pid) : undefined;
  const processes = stdout
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/));
  for (const [id, sid, , name] of processes) {
    const pid = Number(id);
    const launcher = name === sessionTitle;
    if (!(pid > 1) || pid === process.pid || (!launcher && pid !== Number(sid))) continue;
    const cwd = await readlink(`/proc/${pid}/cwd`).catch(() => "");
    const web = cwd === root;
    if (!web && cwd !== resolve(root, launcher ? "apps/dev-cli" : "apps/extension")) continue;
    const start = await started(pid);
    if (!start) continue;
    const [bin, script, ...args] = (await readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => ""))
      .replace(/\0+$/, "")
      .split("\0");
    if (launcher) {
      if (bin !== sessionTitle) continue;
      // Two menus can be open together. Never let an older invocation tear
      // down the winning session's child groups.
      if (current && (start > current || (start === current && pid > process.pid)))
        throw new Error("A newer Passo Hours session has already started.");
    } else {
      const target = web ? "vite-plus/bin/vp" : "wxt/bin/wxt.mjs";
      if (basename(bin) !== "node" || !script || resolve(cwd, script) !== resolve(cwd, "node_modules", target))
        continue;
      if (args.join("\0") !== (web ? webArgs : []).join("\0")) continue;
    }
    // A helper may still be closing the listening socket after its leader exits.
    // The CLI itself shares the terminal group, so only track it individually.
    const members = new Map([[pid, start]]);
    if (!launcher) {
      for (const [child, , group] of processes) {
        if (group !== id || child === id) continue;
        const ticks = await started(Number(child));
        if (ticks) members.set(Number(child), ticks);
      }
    }
    matches.push({ pid, members, launcher });
  }
  return matches;
}

async function retire({ pid, members, launcher }: Previous, signal: AbortSignal) {
  signal.throwIfAborted();
  async function alive() {
    for (const [member, start] of members) {
      if ((await started(member)) === start) return true;
    }
    return false;
  }
  if (!(await alive())) return;
  // Ask a live CLI to run its normal cleanup. For an orphan, signal the
  // entire detached app group, including Vite/WXT helpers.
  sendSignal(launcher ? pid : -pid, launcher ? "SIGUSR2" : "SIGTERM");
  const deadline = Date.now() + 4500;
  let forced = false;
  while (await alive()) {
    if (Date.now() > deadline + 1000) throw new Error("The previous Passo Hours session did not shut down.");
    if (!launcher && !forced && Date.now() > deadline) {
      sendSignal(-pid, "SIGKILL");
      forced = true;
    }
    await delay(50, undefined, { signal });
  }
}

export async function replaceDevelopment(root: string, signal: AbortSignal, progress: (message: string) => void) {
  if (process.platform !== "linux") return;
  const found = await previous(resolve(root), signal);
  if (!found.length) return;
  progress("Replacing the previous Passo Hours session");
  await Promise.all(found.filter((p) => p.launcher).map((p) => retire(p, signal)));
  await Promise.all(found.filter((p) => !p.launcher).map((p) => retire(p, signal)));
}

export function checkPort(app: App, url = addresses[app]) {
  return new Promise<void>((accept, reject) => {
    const probe = createServer();
    probe.once("error", (error: NodeJS.ErrnoException) => {
      const why = error.code === "EADDRINUSE" ? "in use by another process. It was left running." : error.message;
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
  const child = spawn(bin, web ? webArgs : [], {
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
    if (child.pid) sendSignal(-child.pid, reason);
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
