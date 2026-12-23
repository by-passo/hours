import { parseArgs } from "node:util";

export const services = ["web", "extension", "supabase"] as const;
export type Service = (typeof services)[number];
export type App = Exclude<Service, "supabase">;
export const labels = { web: "Web workspace", extension: "WXT extension", supabase: "Local Supabase" };
export const defaults: Service[] = ["web", "extension"];

export function selectServices(selected: readonly Service[], excluded: readonly Service[] = []) {
  const active = new Set(selected.filter((name) => !excluded.includes(name)));
  if (active.has("web")) {
    if (excluded.includes("supabase")) throw new Error("The web workspace requires local Supabase.");
    active.add("supabase");
  }
  if (!active.size) throw new Error("Select at least one service.");
  return services.filter((name) => active.has(name));
}

function expand(values: string[]): Service[] {
  return values
    .flatMap((value) => value.split(","))
    .flatMap((part) => {
      const name = part.trim();
      if (name === "all") return [...services];
      const service = services.find((id) => id === name);
      if (!service) throw new Error(`Unknown service "${name}". Choose web, extension, supabase or all.`);
      return [service];
    });
}

export function parseOptions(args: string[], env = process.env) {
  const { values } = parseArgs({
    args: args[0] === "--" ? args.slice(1) : args,
    options: {
      help: { type: "boolean", short: "h" },
      defaults: { type: "boolean" },
      services: { type: "string", multiple: true },
      exclude: { type: "string", multiple: true },
      auth: { type: "boolean" },
      "keep-platforms": { type: "boolean" }
    }
  });
  if (values.services && values.defaults) throw new Error("Use either --services or --defaults, not both.");
  const selected = values.services ? expand(values.services) : defaults;
  const active = selectServices(selected, expand(values.exclude ?? []));
  if (values.auth && !active.includes("web")) throw new Error("--auth requires the web workspace.");
  return {
    services: active,
    help: Boolean(values.help),
    auth: values.auth ?? env.HOURS_LOCAL_AUTH === "1",
    keepPlatforms: Boolean(values["keep-platforms"]),
    prompt: !values.defaults && !values.services && !values.exclude && !values.auth
  };
}
export type Options = ReturnType<typeof parseOptions>;

export const help = `Passo Hours development

  pnpm dev                         Choose services; defaults after 5 seconds idle
  pnpm dev --defaults              Start web, WXT and local Supabase
  pnpm dev --services web          Workspace and MCP with local Supabase
  pnpm dev --services extension    WXT only (no Docker)
  pnpm dev --services supabase     Start or reuse Supabase, migrate and return
  pnpm dev --exclude extension     Start defaults except the named services
  pnpm dev --auth                  Start with email sign-in via Mailpit
  pnpm dev --keep-platforms        Skip the shutdown question and keep Supabase

  Services: web, extension, supabase, all. Lists can be repeated or comma-separated.
  On Linux a new app session replaces this checkout's web and WXT servers.
  Supabase and unrelated port listeners are left running.
  [r] restart apps   [s] restart selected   [a] switch web sign-in
  [u] show URLs      [h] toggle help        [q] or [Ctrl+C] stop
`;
