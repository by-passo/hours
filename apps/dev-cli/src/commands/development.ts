import { type App, type Options, labels } from "../cli/options.ts";
import { captureKeyboard, type Action } from "../lifecycle/keyboard.ts";
import { Apps, checkPort, replaceDevelopment, sessionTitle } from "../runtime/apps.ts";
import { startSupabase, stopSupabase, type Backend } from "../runtime/supabase.ts";
import { DevelopmentView } from "../terminal/view.ts";
import { chooseRestart, chooseShutdown } from "./prompts.ts";

async function readAction(interactive: boolean, signal: AbortSignal) {
  signal.throwIfAborted();
  let release: (() => void) | undefined;
  let cancel: () => void;
  try {
    return await new Promise<Action>((done) => {
      cancel = () => done("quit");
      signal.addEventListener("abort", cancel, { once: true });
      if (interactive) release = captureKeyboard(done);
    });
  } finally {
    signal.removeEventListener("abort", cancel!);
    release?.();
  }
}

export async function runDevelopment(
  root: string,
  options: Options,
  interactive: boolean,
  controller: AbortController
) {
  const { signal } = controller;
  const view = new DevelopmentView(interactive);
  const apps = options.services.filter((name): name is App => name !== "supabase");
  const session = new Apps({
    root,
    signal,
    write: (line) => view.write(line),
    fail: (error) => controller.abort(error)
  });
  let backend: Backend | undefined;
  let stopBackend = false;

  async function launch(selected: App[], restart = false) {
    // While starting or restarting, only accept cancellation. Prompts and
    // concurrent restarts cannot share raw input with an operation in flight.
    const release = interactive
      ? captureKeyboard((action) => {
          if (action === "quit") controller.abort();
        })
      : undefined;
    const names = selected.map((app) => labels[app]).join(" and ");
    try {
      await view.operation(restart ? `Restarting ${names}` : "Checking development services", async (progress) => {
        if (restart) await session.stop(selected);
        else if (selected.length) {
          process.title = sessionTitle;
          await replaceDevelopment(root, signal, progress);
        }
        signal.throwIfAborted();
        await Promise.all(selected.map((name) => checkPort(name)));
        if (!backend && options.services.includes("supabase")) {
          backend = await startSupabase({ requireAuth: options.auth, signal, progress });
        }
        if (selected.length) {
          progress(`Starting ${names}`);
          await session.start(selected, backend?.env);
        }
      });
      signal.throwIfAborted();
      view.urls(apps, backend);
    } finally {
      release?.();
    }
  }

  try {
    await launch(apps);
    if (!apps.length) return;
    while (!signal.aborted) {
      view.controls(apps, backend);
      const action = await readAction(interactive, signal);
      if (signal.aborted) break;
      if (action === "quit") {
        if (backend && !options.keepPlatforms) {
          const choice = await view.prompt(() => chooseShutdown(signal));
          if (choice === "resume") continue;
          stopBackend = choice === "all";
        }
        break;
      }
      if (action === "h") view.toggleHelp();
      if (action === "u") view.urls(apps, backend);
      if (action === "r") await launch(apps, true);
      if (action === "s") {
        const selected = await view.prompt(() => chooseRestart(apps, signal));
        if (selected.length) await launch(selected, true);
      }
      if (action === "a" && backend && apps.includes("web")) {
        backend.env.VITE_LOCAL_AUTH = backend.env.VITE_LOCAL_AUTH === "1" ? "0" : "1";
        await launch(["web"], true);
      }
    }
  } finally {
    view.hide();
    if (apps.length) await view.operation("Stopping apps", () => session.stop());
    if (stopBackend) await view.operation("Stopping local Supabase", stopSupabase);
    else if (backend) view.write("Supabase is still running. Stop it with pnpm supabase:stop.");
  }
}
