import { cancel, intro, outro } from "@clack/prompts";
import { runDevelopment } from "../commands/development.ts";
import { startup } from "../commands/prompts.ts";
import { help, parseOptions } from "./options.ts";

export async function runCli(args: string[], root: string) {
  const initial = parseOptions(args);
  if (initial.help) {
    process.stdout.write(help);
    return 0;
  }
  const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const controller = new AbortController();
  const { signal } = controller;
  let exitCode = 0;
  function stop(code: number) {
    if (signal.aborted) return;
    exitCode = code;
    controller.abort();
  }
  const interrupt = () => stop(130);
  const hangup = () => stop(129);
  const terminate = () => stop(143);
  const replaced = () => stop(0);
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", terminate);
  process.on("SIGUSR2", replaced);
  process.on("SIGHUP", hangup);
  if (interactive) process.stdin.on("end", hangup);
  try {
    if (interactive) intro("Passo Hours development");
    const options = interactive && initial.prompt ? await startup(initial, signal) : initial;
    if (!options || signal.aborted) {
      if (interactive) cancel("Development startup cancelled.");
      return exitCode;
    }
    await runDevelopment(root, options, interactive, controller);
    if (signal.aborted && signal.reason?.name !== "AbortError") throw signal.reason;
    if (interactive)
      outro(
        options.services.length === 1 && options.services[0] === "supabase" ? "Supabase ready" : "Development stopped"
      );
    return exitCode;
  } catch (error) {
    if (
      signal.aborted &&
      signal.reason?.name === "AbortError" &&
      error instanceof Error &&
      error.name === "AbortError"
    ) {
      return exitCode;
    }
    throw error;
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
    process.off("SIGUSR2", replaced);
    process.off("SIGHUP", hangup);
    process.stdin.off("end", hangup);
  }
}
