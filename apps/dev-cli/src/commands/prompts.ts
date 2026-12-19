import { isCancel, multiselect, select } from "@clack/prompts";
import { defaults, labels, selectServices, services, type App, type Options } from "../cli/options.ts";
import { timedSelect } from "../terminal/timed-select.ts";

export async function startup(options: Options, signal: AbortSignal) {
  const mode = await timedSelect({
    message: "What would you like to start?",
    initialValue: "defaults",
    options: [
      { value: "defaults", label: "Start defaults", hint: "workspace, WXT and local Supabase" },
      { value: "custom", label: "Select services", hint: "choose individual apps or just Supabase" },
      { value: "auth", label: options.auth ? "Start without sign-in" : "Start with email sign-in", hint: "both apps" }
    ],
    signal
  });
  if (isCancel(mode)) return;
  if (mode !== "custom") return { ...options, auth: mode === "auth" ? !options.auth : options.auth };
  const selection = await multiselect({
    message: "Select development services",
    options: services.map((value) => ({
      value,
      label: labels[value],
      hint:
        value === "web"
          ? "includes Supabase and MCP"
          : value === "supabase"
            ? "database, Studio and Mailpit"
            : "Chrome popup"
    })),
    initialValues: [...defaults],
    required: true,
    signal
  });
  if (!isCancel(selection)) return { ...options, services: selectServices(selection) };
}

export async function chooseRestart(apps: App[], signal: AbortSignal) {
  const selection = await multiselect({
    message: "Restart which apps?",
    options: apps.map((value) => ({ value, label: labels[value] })),
    initialValues: [...apps],
    required: true,
    signal
  });
  return isCancel(selection) ? [] : selection;
}

export async function chooseShutdown(signal: AbortSignal) {
  const mode = await select({
    message: "How should development stop?",
    initialValue: "apps",
    options: [
      { value: "apps", label: "Stop apps and keep Supabase running" },
      { value: "all", label: "Stop apps and local Supabase", hint: "also affects other Passo Hours sessions" },
      { value: "resume", label: "Continue development" }
    ],
    signal
  });
  return isCancel(mode) ? "resume" : mode;
}
